import { redirect } from 'next/navigation';

/**
 * `/` decides nothing itself — middleware.ts already knows whether the caller
 * has a session and a valid people row, and it runs before this renders.
 *
 * This used to be a client component that pushed to /login from a useEffect,
 * which is the "have to click sign in twice" bug: an already-signed-in person
 * opening the bare domain PAINTED THE LOGIN PAGE first, and only afterwards did
 * middleware bounce them on to /big-events. A click landing in that window
 * started an OAuth round-trip racing the redirect, so the button looked dead.
 * manifest.json set start_url to "/", so the installed app hit this every
 * single launch.
 *
 * Middleware intercepts "/" outright now; this is the fallback for the case
 * where it does not run — and being server-side, nothing paints first.
 */
export default function Home() {
  redirect('/login');
}
