import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { findPersonByEmail, personHasAccess } from '@/lib/auth/person';

// ONE AUTH SYSTEM: the PM tool's Supabase session.
//
// /marketing used to require a second, EmPortal-owned NextAuth login on top of
// this. Identity is now unified — a valid Supabase session (+ a non-revoked
// people row) is all that's needed anywhere, including /marketing. The marketing
// section resolves that session to its own User via getMarketingUser().
//
// Paths that require a signed-in person with a non-revoked `people` row. Any path
// equal to one of these or starting with one + '/' is protected.
//
// Most belong to the app/(app)/ route group — parenthesised groups are invisible
// in the URL, so these are the real pathnames. '/marketing' is the exception: it
// sits *outside* (app) so EmPortal's UI takes over the full page with no PM-tool
// chrome, but it is gated identically.
//
// API routes are intentionally absent: middleware answers with a 302 to /login,
// which is wrong for a fetch(). Every route under /api/marketing/* calls
// getMarketingUser() and returns a 401 itself.
// '/marketing' is deliberately NOT here any more. It is no longer this app's
// page — it is forwarded to Raahim's separate deployment, which owns its own
// login. Gating it here would mean signing in twice to reach the same screen.
const PROTECTED_PATHS = [
  '/big-events',
  '/small-events',
  '/projects',
  '/tasks',
  '/groups',
  '/members',
  '/my-tasks',
  '/my-work',
  '/all-tasks',
  '/notification-settings',
];

function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PATHS.some(
    p => pathname === p || pathname.startsWith(p + '/')
  );
}

export async function middleware(request: NextRequest) {
  // ── Session refresh ───────────────────────────────────────────────────────
  // supabaseResponse is mutated by setAll() when Supabase writes refreshed
  // tokens back to cookies. It must be returned (or have its Set-Cookie
  // headers copied onto any redirect) so the browser receives the new tokens.
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // getUser() validates the JWT server-side and refreshes the session when
  // needed. Do not replace with getSession() — getSession() only reads the
  // cookie without server-side validation, so an expired token would pass.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Build a redirect response that also carries any refreshed session cookies
  // so the token stays valid on the request that lands after the redirect.
  // getSetCookie() returns the raw Set-Cookie strings with all attributes
  // (httpOnly, secure, sameSite, path, maxAge) preserved.
  function redirectTo(destination: string): NextResponse {
    const url = request.nextUrl.clone();
    url.pathname = destination;
    const res = NextResponse.redirect(url);
    supabaseResponse.headers.getSetCookie().forEach(cookie => {
      res.headers.append('Set-Cookie', cookie);
    });
    return res;
  }

  // ── Guard 1: no session on a protected route → /login ────────────────────
  if (!user && isProtectedPath(pathname)) {
    return redirectTo('/login');
  }

  // ── Guard 0: the root decides here, before anything renders ──────────────
  // app/page.tsx used to be a client component that pushed to /login from a
  // useEffect, so a signed-in person opening the bare domain saw the login page
  // paint before being bounced onward — and a click in that window raced the
  // redirect. That is the "click sign in twice" report. Deciding here means the
  // browser is told where to go in the first response and never paints a page
  // the caller was not meant to see.
  if (!user && pathname === '/') {
    return redirectTo('/login');
  }

  // ── Guards 0/2/3: session exists → check people row ──────────────────────
  if (user) {
    // Matched via the shared helper: the address is normalised to lowercase in
    // the database (20260801000004) and compared in that form, because `=` on
    // text is case-sensitive and Google always lowercases what it returns.
    // A capitalised row used to match nothing here and in the OAuth callback,
    // locking its owner out of the app entirely.
    const person = await findPersonByEmail(supabase, user.email);
    const hasAccess = personHasAccess(person);

    // Guard 0: root → wherever this caller actually belongs.
    if (pathname === '/') {
      return redirectTo(hasAccess ? '/big-events' : '/access-denied');
    }

    // Guard 2: protected route, no valid people row → /access-denied
    if (isProtectedPath(pathname) && !hasAccess) {
      return redirectTo('/access-denied');
    }

    // Guard 3: /login with a valid active account → skip the login page
    if (pathname === '/login' && hasAccess) {
      return redirectTo('/big-events');
    }
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except static files and images. (No /api/auth
     * exclusion any more — NextAuth is gone.) sw.js and manifest.json are
     * excluded because the browser fetches them without credentials and a
     * redirect would break PWA install.
     *
     * `marketing` is excluded too: that subtree is proxied to Raahim's separate
     * deployment by app/marketing/[[...path]]/route.ts, and it owns its own
     * login. Letting middleware run there would spend a Supabase getUser()
     * round-trip on every one of his page's assets to reach a route that
     * ignores the result. See docs/MARKETING_MOUNT.md.
     */
    '/((?!marketing|_next/static|_next/image|favicon.ico|sw.js|manifest.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|webmanifest)$).*)',
  ],
};
