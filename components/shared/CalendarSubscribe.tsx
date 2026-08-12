'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  Copy,
  Check,
  Monitor,
  CheckCircle2,
  Unlink,
  Clock,
  Loader2,
  RotateCw,
  AlertTriangle,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';

/**
 * The design problem here is time, not layout.
 *
 * A subscribed ICS calendar does not show up in Google for several hours, and
 * there is no signal we can send to speed that up -- Google polls on its own
 * schedule. Users read that silence as a broken feature and give up.
 *
 * Three things address that, in order of how much they matter:
 *
 *   1. The delay is STRUCTURAL, not fine print. It is step 2 of a three-step
 *      timeline, at full size, with an ETA badge. You cannot skim past it.
 *   2. Clicking "Add" immediately moves the page into a `pending` state, so the
 *      UI visibly changes even though nothing observable has happened yet. The
 *      click is remembered in localStorage -- the server genuinely cannot know
 *      the person clicked, because the subscription is created inside Google.
 *   3. In `pending`, the page polls for Google's first fetch and flips itself to
 *      `synced` without a reload, so the person who leaves the tab open sees it
 *      resolve on its own.
 *
 * `pending` is a claim about the user's action, not about Google's. The copy is
 * careful never to assert the subscription succeeded -- only that we are waiting
 * to see it -- because the one thing worse than no feedback is confident wrong
 * feedback.
 */

type SyncState = 'idle' | 'pending' | 'synced';

const POLL_INTERVAL_MS = 30_000;

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 2) return 'just now';
  if (mins < 60) return `${mins} minutes ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

function Step({
  n,
  state,
  title,
  eta,
  children,
}: {
  n: number;
  state: 'done' | 'current' | 'upcoming';
  title: string;
  eta?: string;
  children: React.ReactNode;
}) {
  return (
    <li className={`cal-step cal-step-${state}`}>
      <div className="cal-step-marker" aria-hidden="true">
        {state === 'done' ? <Check className="w-3.5 h-3.5" strokeWidth={3} /> : n}
      </div>
      <div>
        <div className="cal-step-title">
          {title}
          {eta && (
            <span className="cal-step-eta">
              <Clock className="w-3 h-3" strokeWidth={2.5} />
              {eta}
            </span>
          )}
          <span className="sr-only">
            {state === 'done' ? '(complete)' : state === 'current' ? '(in progress)' : '(not started)'}
          </span>
        </div>
        <div className="cal-step-body">{children}</div>
      </div>
    </li>
  );
}

export function CalendarSubscribe({
  token: initialToken,
  lastFetchedAt,
}: {
  token: string | null;
  lastFetchedAt: string | null;
}) {
  const [token, setToken] = useState(initialToken);
  const [fetchedAt, setFetchedAt] = useState(lastFetchedAt);
  const [origin, setOrigin] = useState('');
  const [clickedAdd, setClickedAdd] = useState(false);
  const [copied, setCopied] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const storageKey = token ? `utmsu-calendar-added:${token}` : null;

  // The feed URL must be absolute -- Google fetches it from its own servers, so
  // a relative path is meaningless. Resolved after mount so the page is correct
  // on localhost and in production without an env var to keep in sync.
  useEffect(() => {
    setOrigin(window.location.origin);
    if (storageKey && window.localStorage.getItem(storageKey)) setClickedAdd(true);
  }, [storageKey]);

  const checkForSync = useCallback(async () => {
    const supabase = createClient();
    const { data } = await supabase.from('calendar_feeds').select('last_fetched_at').maybeSingle();
    if (data?.last_fetched_at) setFetchedAt(data.last_fetched_at as string);
    return data?.last_fetched_at ?? null;
  }, []);

  // While waiting on Google, resolve the page without making the user reload.
  useEffect(() => {
    if (fetchedAt || !clickedAdd) return;
    const id = setInterval(checkForSync, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [fetchedAt, clickedAdd, checkForSync]);

  if (!token) {
    return (
      <div className="cal-card cal-card-pad">
        <div className="cal-callout cal-callout-red">
          <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b91c1c' }} />
          <div>
            <p style={{ fontSize: 13, fontWeight: 500, color: '#991b1b' }}>
              Couldn&apos;t generate your calendar link
            </p>
            <p style={{ fontSize: 12.5, color: '#b91c1c', marginTop: 4, lineHeight: 1.55 }}>
              Your account isn&apos;t linked to a member record yet. Ask an admin to check your
              profile, then reload this page.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const feedUrl = origin ? `${origin}/api/calendar/${token}` : '';
  // Google's cid= must be handed a webcal:// URL. Given a plain https one it
  // rejects the calendar outright ("Unable to add this calendar"), even though
  // the URL serves valid iCalendar. Google fetches over https regardless -- the
  // scheme is only a signal that this is a feed to subscribe to.
  const webcalUrl = feedUrl.replace(/^https?:\/\//, 'webcal://');
  const googleUrl = webcalUrl
    ? `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcalUrl)}`
    : '';

  const isLocalhost = origin.includes('localhost') || origin.includes('127.0.0.1');
  const state: SyncState = fetchedAt ? 'synced' : clickedAdd ? 'pending' : 'idle';

  const handleAddClick = () => {
    if (storageKey) window.localStorage.setItem(storageKey, String(Date.now()));
    setClickedAdd(true);
  };

  const handleCopy = async () => {
    if (!feedUrl) return;
    await navigator.clipboard.writeText(feedUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCheckNow = async () => {
    setChecking(true);
    setError(null);
    const found = await checkForSync();
    setChecking(false);
    if (!found) {
      setError(
        "Google hasn't fetched your calendar yet. This is normal — it usually takes a few hours. You can close this page; it'll keep working."
      );
    }
  };

  const handleDisconnect = async () => {
    if (
      !confirm(
        'Disconnect this calendar?\n\nYour UTMSU items will disappear from Google within a few hours. The empty calendar stays in your Google sidebar until you remove it there — we have no way to delete it for you.'
      )
    ) {
      return;
    }
    setRotating(true);
    setError(null);
    const supabase = createClient();
    const { data, error: rpcError } = await supabase.rpc('rotate_calendar_token');
    setRotating(false);
    if (rpcError || typeof data !== 'string') {
      console.error('[CalendarSubscribe] rotate_calendar_token failed:', rpcError);
      setError('Could not disconnect. Please try again.');
      return;
    }
    if (storageKey) window.localStorage.removeItem(storageKey);
    setToken(data);
    setFetchedAt(null);
    setClickedAdd(false);
  };

  // Once Google has fetched the feed, all three steps are complete -- step 3
  // ("stays in sync") is not a pending task the user is waiting on, it is a
  // property of the setup that is now true. Leaving it amber implied there was
  // still something left to happen.
  const stepState = (step: 1 | 2 | 3): 'done' | 'current' | 'upcoming' => {
    if (state === 'synced') return 'done';
    if (state === 'pending') return step === 1 ? 'done' : step === 2 ? 'current' : 'upcoming';
    return step === 1 ? 'current' : 'upcoming';
  };

  return (
    <div className="space-y-4">
      {/* ── Primary action / status ─────────────────────────────────────── */}
      <section className="cal-card cal-card-pad" aria-live="polite">
        <div className="flex justify-end" style={{ marginBottom: -8 }}>
          <span className={`cal-pill cal-pill-${state}`}>
            <span className={`cal-dot cal-dot-${state}`} aria-hidden="true" />
            {state === 'idle' && 'Not added'}
            {state === 'pending' && 'Waiting on Google'}
            {state === 'synced' && 'Connected'}
          </span>
        </div>

        {state === 'idle' && (
          <>
            <h2 style={{ fontSize: 15, fontWeight: 600, color: '#111827', letterSpacing: '-0.01em' }}>
              Put your UTMSU work on your calendar
            </h2>
            <p
              style={{
                fontSize: 13,
                color: '#6b7280',
                marginTop: 6,
                lineHeight: 1.6,
                maxWidth: '60ch',
              }}
            >
              Events you own or collaborate on, and tasks with a due date, appear as all-day items.
              Finished work disappears on its own.
            </p>

            <div className="flex flex-wrap items-center gap-3 mt-6">
              <a
                href={googleUrl || undefined}
                target="_blank"
                rel="noopener noreferrer"
                onClick={handleAddClick}
                className="cal-btn-lg cal-btn-primary cal-focus"
              >
                <Calendar className="w-4 h-4" />
                Add to Google Calendar
              </a>
              <span
                className="inline-flex items-center gap-1.5"
                style={{ fontSize: 12.5, color: '#92400e', fontWeight: 500 }}
              >
                <Clock className="w-3.5 h-3.5" />
                Then wait a few hours — that part is normal
              </span>
            </div>
          </>
        )}

        {state === 'pending' && (
          <>
            <div className="flex items-start gap-3">
              <Loader2
                className="w-5 h-5 flex-shrink-0 animate-spin"
                style={{ color: '#d97706', marginTop: 1 }}
                aria-hidden="true"
              />
              <div style={{ flex: 1, minWidth: 0 }}>
                <h2
                  style={{ fontSize: 15, fontWeight: 600, color: '#111827', letterSpacing: '-0.01em' }}
                >
                  Waiting for Google to fetch your calendar
                </h2>
                <p style={{ fontSize: 13, color: '#6b7280', marginTop: 6, lineHeight: 1.6 }}>
                  You&apos;ve added it. Google now has to come and collect it, on its own schedule.
                </p>
              </div>
            </div>

            <div className="cal-callout cal-callout-amber mt-5">
              <Clock className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b45309' }} />
              <div>
                <p style={{ fontSize: 13.5, fontWeight: 600, color: '#92400e', lineHeight: 1.5 }}>
                  This usually takes a few hours. Nothing is broken.
                </p>
                <p style={{ fontSize: 12.5, color: '#b45309', marginTop: 5, lineHeight: 1.6 }}>
                  Your calendar will look empty in Google until its first fetch — that is expected and
                  there is nothing you can do to hurry it. You don&apos;t need to add it again, and
                  you don&apos;t need to keep this page open. It will appear.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 mt-5">
              <button
                onClick={handleCheckNow}
                disabled={checking}
                className="btn-secondary cal-focus inline-flex items-center gap-1.5"
                style={{ fontSize: 12.5, padding: '7px 12px' }}
              >
                <RotateCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
                {checking ? 'Checking…' : 'Check again'}
              </button>
              <span style={{ fontSize: 12, color: '#9ca3af' }}>
                Checking automatically every 30 seconds
              </span>
            </div>

            {error && (
              <p
                style={{ fontSize: 12.5, color: '#b45309', marginTop: 12, lineHeight: 1.6 }}
                role="status"
              >
                {error}
              </p>
            )}
          </>
        )}

        {state === 'synced' && (
          <>
            <div className="flex items-start gap-3">
              <CheckCircle2
                className="w-5 h-5 flex-shrink-0"
                style={{ color: '#16a34a', marginTop: 1 }}
                aria-hidden="true"
              />
              <div>
                <h2
                  style={{ fontSize: 15, fontWeight: 600, color: '#111827', letterSpacing: '-0.01em' }}
                >
                  Your calendar is connected
                </h2>
                <p style={{ fontSize: 13, color: '#6b7280', marginTop: 6, lineHeight: 1.6 }}>
                  Google last picked it up <strong style={{ color: '#374151' }}>{timeAgo(fetchedAt!)}</strong>. Look for{' '}
                  <strong style={{ color: '#374151' }}>UTMSU Project Manager</strong> under{' '}
                  <strong style={{ color: '#374151' }}>Other calendars</strong> in the left-hand list.
                </p>
              </div>
            </div>

            <div className="cal-callout cal-callout-slate mt-5">
              <Clock className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#6b7280' }} />
              <p style={{ fontSize: 12.5, color: '#4b5563', lineHeight: 1.6 }}>
                Changes aren&apos;t instant. When work is assigned to you, or a date moves, it can
                take a few hours to show up here — Google decides when to re-check. That delay is
                normal and doesn&apos;t mean anything is wrong.
              </p>
            </div>
          </>
        )}

        {isLocalhost && state !== 'synced' && (
          <div className="cal-callout cal-callout-red mt-5">
            <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#b91c1c' }} />
            <p style={{ fontSize: 12.5, color: '#991b1b', lineHeight: 1.6 }}>
              <strong>This won&apos;t work from localhost.</strong> Google fetches the calendar from
              its own servers and can&apos;t reach your machine. Use the deployed site.
            </p>
          </div>
        )}
      </section>

      {/* ── How it works: the delay, made structural ─────────────────────── */}
      <section className="cal-card cal-card-pad">
        <h3 className="section-label" style={{ marginBottom: 20 }}>
          How this works
        </h3>
        <ol className="cal-steps">
          <Step n={1} state={stepState(1)} title="You add the calendar">
            One click. It lands under <strong>Other calendars</strong> in Google — not under
            &quot;My calendars&quot;.
          </Step>
          <Step n={2} state={stepState(2)} title="Google fetches it" eta="a few hours">
            {state === 'synced' ? (
              <>
                Google has fetched your calendar. It will keep re-checking on its own schedule —{' '}
                <strong style={{ color: '#92400e' }}>
                  which is why later changes take a few hours to appear.
                </strong>
              </>
            ) : (
              <>
                <strong style={{ color: '#92400e' }}>
                  This is the slow part, and it&apos;s normal.
                </strong>{' '}
                Google collects subscribed calendars on its own schedule and won&apos;t be rushed.
                Until it does, your calendar looks empty. That is not a bug, and adding it a second
                time won&apos;t speed it up.
              </>
            )}
          </Step>
          <Step n={3} state={stepState(3)} title="It stays in sync by itself">
            New assignments appear, moved dates move, finished work disappears. You never touch it
            again — but every update runs on the same few-hour delay.
          </Step>
        </ol>
      </section>

      {/* ── Other apps ───────────────────────────────────────────────────── */}
      <section className="cal-card cal-card-pad">
        <h3 className="section-label" style={{ marginBottom: 12 }}>
          Apple Calendar, Outlook, or another app
        </h3>

        <label htmlFor="cal-feed-url" className="sr-only">
          Your private calendar feed URL
        </label>
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <input
            id="cal-feed-url"
            readOnly
            value={feedUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="cal-focus"
            style={{
              flex: 1,
              minWidth: 0,
              fontSize: 12,
              fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
              padding: '9px 12px',
              border: '1px solid #e5e7eb',
              borderRadius: 8,
              color: '#4b5563',
              backgroundColor: '#f9fafb',
            }}
          />
          <button
            onClick={handleCopy}
            className="btn-secondary cal-focus inline-flex items-center justify-center gap-1.5"
            style={{ fontSize: 12.5, padding: '9px 14px', borderRadius: 8 }}
          >
            {copied ? (
              <Check className="w-3.5 h-3.5" style={{ color: '#16a34a' }} />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>

        <div className="cal-callout cal-callout-slate mt-4">
          <Monitor className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: '#6b7280' }} />
          <p style={{ fontSize: 12.5, color: '#4b5563', lineHeight: 1.6 }}>
            <strong style={{ color: '#374151' }}>Set this up on a computer.</strong> The Google
            Calendar app on iPhone and Android can&apos;t add a subscribed calendar. Once it&apos;s
            added, it syncs to your phone automatically.
          </p>
        </div>

        <p style={{ fontSize: 12, color: '#9ca3af', marginTop: 12, lineHeight: 1.6 }}>
          Treat this link like a password — anyone who has it can see everything you&apos;re assigned
          to.
        </p>
      </section>

      {/* ── Disconnect / reset ───────────────────────────────────────────────
          Always available, never conditional on state. It is the only reset
          this page has: it mints a new token, which invalidates the old feed
          URL and forces Google to treat a re-add as a brand new subscription
          (and therefore fetch it fresh, rather than serve its cached copy).
          Hiding it when the page thinks you are not subscribed would make it
          unreachable in exactly the situation where you most need it -- when
          the page's idea of your state is wrong. */}
      <section className="cal-card" style={{ padding: '16px 24px' }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p style={{ fontSize: 13, fontWeight: 500, color: '#374151' }}>
              Disconnect and reset link
            </p>
            <p
              style={{ fontSize: 12, color: '#9ca3af', marginTop: 2, lineHeight: 1.5, maxWidth: '52ch' }}
            >
              Invalidates your link and empties the calendar in Google. Use this to start over — the
              next time you add it, Google fetches it fresh instead of reusing its cached copy. You
              still have to remove the old, empty calendar in Google yourself.
            </p>
          </div>
          <button
            onClick={handleDisconnect}
            disabled={rotating}
            className="btn-secondary cal-focus inline-flex items-center gap-1.5 flex-shrink-0"
            style={{ fontSize: 12.5, padding: '7px 12px' }}
          >
            <Unlink className="w-3.5 h-3.5" />
            {rotating ? 'Disconnecting…' : 'Disconnect'}
          </button>
        </div>
      </section>
    </div>
  );
}
