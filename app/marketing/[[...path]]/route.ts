import { proxyMarketing as proxy } from '@/lib/marketing-proxy';
import { IS_DEMO } from '@/lib/demo';

// The public demo has no marketing app behind it (lib/demo.ts).
const proxyMarketing: typeof proxy = IS_DEMO ? async () => new Response('Not found', { status: 404 }) : proxy;

// Serves Raahim's EmPortal under this app's address at /marketing.
//
// WHY A ROUTE HANDLER AND NOT MIDDLEWARE:
// The first version did this in middleware.ts. It failed in production with
// `Error in routingHandler TypeError: Invalid URL string` — OpenNext's router
// post-processes whatever middleware returns, looking for its own rewrite/next
// headers, and a plain proxied Response is not something it can interpret.
// Middleware is for redirecting, rewriting and header work; returning an
// arbitrary upstream body from it is outside what the adapter supports.
//
// A route handler is ordinary Next code. It returns a Response the way every
// other API route does, and the adapter treats it identically.
//
// An optional catch-all `[[...path]]` so this claims `/marketing` itself as well
// as everything beneath it — including `/marketing/_next/static/*`, which is how
// Raahim's JS and CSS reach the browser once he sets `basePath: '/marketing'`.
//
// Never prerendered: every request is per-user and proxied.
export const dynamic = 'force-dynamic';

// One handler per method. Next requires them named individually; there is no
// catch-all export. HEAD is included because browsers and link previewers use
// it, and OPTIONS so CORS preflights reach his app rather than 405ing here.
export const GET = proxyMarketing;
export const POST = proxyMarketing;
export const PUT = proxyMarketing;
export const PATCH = proxyMarketing;
export const DELETE = proxyMarketing;
export const HEAD = proxyMarketing;
export const OPTIONS = proxyMarketing;
