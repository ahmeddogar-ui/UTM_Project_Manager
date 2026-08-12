import { NextResponse } from 'next/server';

// The VAPID public key, over the wire.
//
// Only exists for the service worker. Everything else reads
// NEXT_PUBLIC_VAPID_PUBLIC_KEY straight out of the bundle, but a service worker
// is not part of that bundle -- it is a static file served from public/, so no
// build-time substitution reaches it. When it needs to re-subscribe after the
// browser rotates a subscription (see public/sw.js) it has to ask.
//
// Public by design and not a secret: it is the `applicationServerKey` every
// browser subscription is created with, and it is already shipped to every
// client in the JS bundle. The PRIVATE half never leaves the server.
//
// No session check, deliberately. `pushsubscriptionchange` can fire when no
// page is open and the session cookie may be stale; refusing here would strand
// the very case this exists to repair. The key is public, so there is nothing
// to protect.
// Read the key at request time, not build time. Next prerenders this route
// statically otherwise, which bakes in whatever the value was during `next
// build` -- and on Cloudflare the deploy sets secrets on the Worker AFTER the
// build, so a static response would freeze the 503 below forever. The
// Cache-Control header keeps the browser from asking more than once a day, so
// nothing is lost by rendering it per request.
export const dynamic = 'force-dynamic';

export async function GET() {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY?.trim();
  if (!key) {
    console.error('[push/vapid-public-key] NEXT_PUBLIC_VAPID_PUBLIC_KEY is not set');
    return NextResponse.json({ error: 'Push is not configured.' }, { status: 503 });
  }
  return NextResponse.json(
    { key },
    // Immutable for a day: the key changes only on a deliberate rotation, and
    // this is fetched from a service worker that may have no network patience.
    { headers: { 'Cache-Control': 'public, max-age=86400' } }
  );
}
