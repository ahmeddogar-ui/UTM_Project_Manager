import { NextRequest } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';

// Google Calendar fetches this URL from its own servers: no cookie, no
// session, no Authorization header. The token in the path is the only
// credential, so the query runs through calendar_feed_by_token(), the one
// anon-callable wrapper that requires it (see 20260712000003_calendar_feed.sql).
// An unknown token returns an empty calendar, not a 404 -- a rotated link
// should stop showing work, not start showing errors in someone's sidebar.

export const dynamic = 'force-dynamic';

interface FeedRow {
  uid: string;
  kind: string;
  title: string;
  starts_on: string; // ISO date, YYYY-MM-DD
  ends_on: string;   // ISO date, inclusive
  url_path: string;
}

const KIND_LABEL: Record<string, string> = {
  big_event: 'Event',
  small_event: 'Event',
  task: 'Task due',
  project_item: 'Due',
};

// RFC 5545 §3.3.11: backslash, semicolon and comma are the escapable
// characters in a TEXT value, and newlines become a literal \n.
function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n');
}

// RFC 5545 §3.1: lines are folded at 75 octets, continuation lines starting
// with a single space. Folding on octets rather than characters matters --
// an event named with an emoji or an accent would otherwise be split mid
// codepoint and render as mojibake.
function foldLine(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const char of line) {
    const charBytes = new TextEncoder().encode(char).length;
    // 74 leaves room for the leading space every continuation line carries.
    const limit = chunks.length === 0 ? 75 : 74;
    if (currentBytes + charBytes > limit) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += charBytes;
  }
  if (current) chunks.push(current);

  return chunks.join('\r\n ');
}

function toICSDate(iso: string): string {
  return iso.replace(/-/g, '');
}

// DTEND on an all-day VEVENT is EXCLUSIVE: a one-day event on the 14th is
// DTSTART=20260714, DTEND=20260715. Getting this wrong is the classic ICS
// bug -- it renders every event a day short, and single-day events vanish.
function exclusiveEnd(inclusiveISO: string): string {
  const [y, m, d] = inclusiveISO.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  date.setUTCDate(date.getUTCDate() + 1);
  return toICSDate(date.toISOString().slice(0, 10));
}

function icsTimestamp(): string {
  return new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export async function GET(
  request: NextRequest,
  { params }: { params: { token: string } }
) {
  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  // Some calendar clients will only accept a subscription URL that looks like a
  // calendar file, so /api/calendar/<token>.ics has to resolve to the same feed
  // as /api/calendar/<token>. The suffix is cosmetic -- strip it before the
  // token is used as a lookup key.
  const token = params.token.replace(/\.ics$/i, '');

  let rows: FeedRow[] = [];
  const { data, error } = await supabase.rpc('calendar_feed_by_token', {
    p_token: token,
  });

  if (error) {
    console.error('[calendar] calendar_feed_by_token failed:', error);
  } else {
    rows = (data as FeedRow[] | null) ?? [];
  }

  // Record the fetch, so the Add to Calendar page can tell whether a calendar
  // client is actually polling this feed.
  //
  // Only a browser *navigating* to the URL is excluded -- someone pasting the
  // link to peek at it has not subscribed to anything, and counting it would
  // make the page claim the calendar was added when it was not. Sec-Fetch-Dest
  // is the reliable signal: browsers set it to "document" on navigation, and a
  // server-side fetcher like Google's sends no Sec-Fetch-* headers at all.
  //
  // An earlier version sniffed the Accept header for text/html instead. That
  // was wrong in the dangerous direction: any client sending a browser-ish
  // Accept was silently discarded, so a real subscription could go unrecorded
  // and leave the page stuck on "waiting for Google" forever. Prefer a false
  // positive (a peek counted as a subscription) over a false negative (a real
  // subscription ignored) -- the first is cosmetic, the second breaks the page.
  if (request.headers.get('sec-fetch-dest') !== 'document') {
    const { error: touchError } = await supabase.rpc('touch_calendar_feed', { p_token: token });
    if (touchError) console.error('[calendar] touch_calendar_feed failed:', touchError);
  }

  const origin = new URL(request.url).origin;
  const stamp = icsTimestamp();

  // Two names on purpose. X-WR-CALNAME is the de-facto standard every client
  // actually reads; NAME is the RFC 7986 replacement that newer ones prefer.
  // Google reads neither in the "Add calendar?" dialog -- it has not fetched
  // the feed at that point, so it falls back to displaying the raw URL -- but
  // it may adopt the name after the first successful sync. Setting both is the
  // most we can do from this side; the calendar's display name ultimately
  // belongs to the subscriber, not to us.
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//UTMSU//PM Tool//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'NAME:UTMSU Project Manager',
    'X-WR-CALNAME:UTMSU Project Manager',
    'X-WR-CALDESC:Events and deadlines assigned to you in the UTMSU PM tool',
    'DESCRIPTION:Events and deadlines assigned to you in the UTMSU PM tool',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];

  for (const row of rows) {
    const label = KIND_LABEL[row.kind] ?? 'Item';
    lines.push(
      'BEGIN:VEVENT',
      `UID:${row.uid}@utmsu-pm`,
      `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${toICSDate(row.starts_on)}`,
      `DTEND;VALUE=DATE:${exclusiveEnd(row.ends_on)}`,
      foldLine(`SUMMARY:${escapeText(row.title)}`),
      foldLine(`DESCRIPTION:${escapeText(`${label} — open in the UTMSU PM tool:\n${origin}${row.url_path}`)}`),
      foldLine(`URL:${origin}${row.url_path}`),
      'TRANSP:TRANSPARENT',
      'END:VEVENT'
    );
  }

  lines.push('END:VCALENDAR');

  return new Response(lines.join('\r\n') + '\r\n', {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}
