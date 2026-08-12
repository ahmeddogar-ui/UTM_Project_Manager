// Serves Raahim's EmPortal under this app's own address at /marketing.
//
// Wired up by app/marketing/[[...path]]/route.ts, which exports this as its
// handler for every HTTP method.
//
// WHY NOT MIDDLEWARE: the first version ran here from middleware.ts and failed
// in production with `Error in routingHandler TypeError: Invalid URL string`.
// OpenNext's router post-processes whatever middleware returns, looking for its
// own rewrite/next headers, and cannot interpret an arbitrary proxied Response.
// A route handler returns a Response exactly like any other API route does.
//
// WHY NOT A SEPARATE WORKER: the tidiest version is a second Worker with a
// Cloudflare route claiming /marketing/*, leaving this app untouched. Routes
// only exist on real zones, and this app runs on utmsu-pm.azrael-dogar.workers.dev
// — path routes cannot be attached to a workers.dev hostname. See
// docs/MARKETING_MOUNT.md for the swap once utmsu.ca is set up.
//
// REQUIRES `basePath: '/marketing'` ON RAAHIM'S SIDE. Without it his HTML asks
// for its own JS/CSS at /_next/..., which resolves against this app instead and
// comes back wrong — pages render blank with no error. Nothing here can fix
// that; the paths are baked into the HTML upstream.

const UPSTREAM =
  process.env.MARKETING_UPSTREAM || 'https://emportal.raahimsphone.workers.dev';

/**
 * Forwards a /marketing request upstream and returns the response as-is.
 *
 * The path is passed through UNCHANGED: Raahim's app runs with basePath
 * '/marketing', so it expects to see the prefix. Stripping it would 404
 * everything.
 *
 * Deliberately does NOT check the PM-tool session. EmPortal owns its own login,
 * and gating here would mean signing in twice to reach the same page.
 */
export async function proxyMarketing(request: Request): Promise<Response> {
  const url = new URL(request.url);

  try {
    const target = new URL(url.pathname + url.search, UPSTREAM);
    const upstreamRequest = new Request(target, request);

    // fetch() overwrites Host with the upstream's, so his app would otherwise
    // believe it is served at workers.dev. These let him recover the real host;
    // the Location rewriting below covers the case where he doesn't use them.
    upstreamRequest.headers.set('X-Forwarded-Host', url.host);
    upstreamRequest.headers.set('X-Forwarded-Proto', url.protocol.replace(':', ''));

    // NOT POSSIBLE: overriding Host here to make the upstream believe it is
    // served from our origin. Measured 2026-08-09 — Cloudflare derives Host
    // from the fetch URL and discards the header, so the upstream still sees
    // its own hostname. That is why the OAuth round trip cannot be fixed from
    // this side alone; see docs/MARKETING_MOUNT.md.

    rewriteOriginHeaders(upstreamRequest.headers, url.origin);

    const response = await fetch(upstreamRequest, {
      // Manual, so 3xx reaches the rewriting below instead of being resolved
      // here — otherwise a sign-in redirect would land the browser on the
      // upstream address and it would never learn the corrected one.
      redirect: 'manual',
    });

    if (response.status >= 500) {
      console.error('[marketing-proxy] upstream returned', response.status);
      return unavailable(response.status);
    }

    const headers = new Headers(response.headers);
    rewriteLocation(headers, url.origin);
    rewriteCookies(headers, url.origin);

    if (shouldRewriteBody(headers)) {
      const rewritten = rewriteUpstreamRefs(await response.text(), url.origin);

      // Both are now wrong: fetch() has already decompressed the body, and the
      // length has changed. Leaving either in place truncates or corrupts the
      // response. Dropping them lets the runtime recompute.
      headers.delete('Content-Length');
      headers.delete('Content-Encoding');

      return new Response(rewritten, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    }

    // Everything else streams, so large attachment uploads and downloads are
    // never buffered in this Worker.
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (err) {
    console.error('[marketing-proxy] forward failed:', err);
    return unavailable(502);
  }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Present this origin as the upstream's on the way UP, so EmPortal's own CSRF
 * check passes.
 *
 * src/auth.config.ts rejects any non-GET whose Origin differs from the origin
 * it computes for itself:
 *
 *     if (unsafeMethod && origin && origin !== nextUrl.origin) return false;
 *
 * Proxied, the browser sends this app's origin while EmPortal still believes it
 * is at workers.dev, so every POST/PATCH/PUT/DELETE is refused — saving,
 * chatting, uploading, editing, deleting, and the sign-in POST itself. That last
 * one is why signing in through the PM tool never sticks.
 *
 * ONLY rewritten when it already equals this origin. That distinction is the
 * whole security value: a genuine same-origin request is translated, while a
 * cross-site forgery carrying some other Origin is passed through untouched for
 * EmPortal to reject exactly as it would if it were serving the request itself.
 * Rewriting unconditionally would disable his CSRF protection through the proxy.
 *
 * A same-origin request with no Origin header at all is left alone — his check
 * already tolerates that (`origin &&`), matching browsers that omit it.
 */
function rewriteOriginHeaders(headers: Headers, selfOrigin: string): void {
  if (headers.get('Origin') === selfOrigin) {
    // DELETE rather than rewrite. Setting it to the upstream origin is the
    // obvious move and it is what this did first, but Origin is a restricted
    // header and Cloudflare discards writes to it the same way it discards
    // Host (measured for Host on 2026-08-09) -- so his check kept seeing this
    // app's origin and refusing every write.
    //
    // Removing it satisfies the same check by a different route. His guard is:
    //
    //     if (unsafeMethod && origin && origin !== nextUrl.origin) return false;
    //
    // `origin &&` means an absent Origin is explicitly tolerated -- that branch
    // exists for non-browser clients that omit it, and it is the behaviour a
    // same-origin request gets on his site directly.
    //
    // Still only when it ALREADY matches this origin. A cross-site forgery
    // carrying some other Origin is left untouched for him to reject exactly as
    // he would if serving the request himself.
    headers.delete('Origin');
  }

  const referer = headers.get('Referer');
  if (referer && referer.startsWith(selfOrigin)) {
    headers.set('Referer', UPSTREAM + referer.slice(selfOrigin.length));
  }
}

/**
 * Replace every reference to the upstream origin with this one, in both plain
 * and percent-encoded form.
 *
 * The encoded form is the one that actually matters. His sign-in redirect is:
 *
 *   /login?callbackUrl=https%3A%2F%2Femportal.raahimsphone.workers.dev%2Fmarketing
 *
 * The path is already relative, so a naive startsWith() check sees nothing to
 * do — but the origin is sitting inside the query string, and that is where the
 * browser gets sent after authenticating. Without this, anyone who reached
 * EmPortal through the PM tool is silently handed off to workers.dev the moment
 * they sign in, and never comes back.
 *
 * Percent-encoding case varies by producer (%3A vs %3a), hence the `i` flag;
 * hostnames are case-insensitive anyway.
 */
function rewriteUpstreamRefs(value: string, selfOrigin: string): string {
  const withPlain = value.split(UPSTREAM).join(selfOrigin);
  const encodedUpstream = escapeRegex(encodeURIComponent(UPSTREAM));
  return withPlain.replace(
    new RegExp(encodedUpstream, 'gi'),
    encodeURIComponent(selfOrigin)
  );
}

/**
 * Whether this response's body needs upstream references rewritten.
 *
 * WHY BODIES AT ALL: Auth.js advertises its own absolute URLs in JSON. Proxied,
 * /marketing/api/auth/providers still returned:
 *
 *   "signinUrl": "https://emportal.raahimsphone.workers.dev/marketing/api/auth/signin/google"
 *
 * so clicking "Sign in with Google" navigated the browser off this domain onto
 * his. The session cookie was then set there, and returning to the PM tool there
 * was no session — sign in again, every single time. Rewriting headers and
 * cookies alone could never fix that, because the address was in the payload.
 *
 * NARROW ON PURPOSE. Only JSON and HTML, which are small and are where
 * self-referential URLs live. Scripts, stylesheets, images and attachments are
 * left streaming: they are content-hashed and large, rewriting them would mean
 * buffering every asset and could corrupt binary payloads.
 */
function shouldRewriteBody(headers: Headers): boolean {
  const type = headers.get('Content-Type') ?? '';
  return type.includes('application/json') || type.includes('text/html');
}

/**
 * Redirects from his app point at the upstream — both as the Location itself
 * and as a callbackUrl inside it. Rewrite both so the browser stays here.
 *
 * Deliberately done on this side rather than asking him to honour
 * X-Forwarded-Host: tested 2026-08-08, his app returns an identical callbackUrl
 * with and without that header, so header-based host derivation is not in play
 * (most likely AUTH_URL is pinned in his environment). Rewriting here means the
 * behaviour is correct with no configuration on his side — and it follows
 * whichever host the visitor actually arrived on, because a direct visit to his
 * site never passes through this proxy at all.
 */
function rewriteLocation(headers: Headers, selfOrigin: string): void {
  const location = headers.get('Location');
  if (!location) return;
  headers.set('Location', rewriteUpstreamRefs(location, selfOrigin));
}

/**
 * Two fixes on the way out:
 *
 * 1. Drop any explicit Domain=. Without it the browser scopes the cookie to
 *    this origin, which is correct. Left in place, a workers.dev Domain would
 *    be rejected outright and his session would silently not persist.
 *
 * 2. Rewrite upstream references in the VALUE. Auth.js stores the post-login
 *    destination in a cookie of its own:
 *
 *      Set-Cookie: __Secure-authjs.callback-url=https%3A%2F%2Femportal…
 *
 *    Fixing only the Location header would still leave that cookie pointing at
 *    workers.dev, and it wins later in the flow.
 */
function rewriteCookies(headers: Headers, selfOrigin: string): void {
  const cookies = headers.getSetCookie?.() ?? [];
  if (cookies.length === 0) return;
  headers.delete('Set-Cookie');
  for (const cookie of cookies) {
    const withoutDomain = cookie.replace(/;\s*Domain=[^;]*/gi, '');
    headers.append('Set-Cookie', rewriteUpstreamRefs(withoutDomain, selfOrigin));
  }
}

/**
 * Shown when EmPortal is down. Because this is served from the PM tool's own
 * address, an unhandled upstream failure would otherwise read to users as the
 * PM tool being broken.
 */
function unavailable(status: number): Response {
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Marketing Requests unavailable</title>
<style>
  :root { color-scheme: light dark; }
  body {
    margin: 0; min-height: 100vh; display: grid; place-items: center;
    font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif;
    background: #f8fafc; color: #0f172a; padding: 24px;
  }
  .card { max-width: 32rem; text-align: center; }
  h1 { font-size: 1.375rem; margin: 0 0 .5rem; }
  p { margin: 0 0 1.5rem; color: #475569; }
  a {
    display: inline-block; padding: .625rem 1.25rem; border-radius: .5rem;
    background: #0f172a; color: #fff; text-decoration: none; font-weight: 500;
  }
  @media (prefers-color-scheme: dark) {
    body { background: #0f172a; color: #f8fafc; }
    p { color: #94a3b8; }
    a { background: #f8fafc; color: #0f172a; }
  }
</style>
</head>
<body>
  <div class="card">
    <h1>Marketing Requests is temporarily unavailable</h1>
    <p>This section is maintained separately and is not responding right now.
       The rest of the PM tool is unaffected.</p>
    <a href="/big-events">Back to the PM tool</a>
  </div>
</body>
</html>`;

  return new Response(html, {
    status: 503,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Upstream-Status': String(status),
    },
  });
}
