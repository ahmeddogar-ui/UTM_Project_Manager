import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { sendPushToPerson } from '@/lib/push';

// Reminders for events (by start date) and tasks (by due date).
//
// Each person chooses their own notice period, so this route no longer computes
// "the window" -- it can't. An event 5 days out is due for a reminder for
// someone who asked for 7 days' notice and not for someone who asked for 3.
// That decision now lives per (item, person) inside
// get_due_event_reminders_v2 / get_due_task_reminders_v2, which also apply each
// person's on/off toggle. This route just passes today's date and sends what
// comes back.
//
// notification_log's exactly-once guarantee per (person, entity, reason) is
// what keeps an hourly cron to one reminder per person per item.

// Reminders may only be sent from this hour onward, Toronto local time. Quiet
// hours are therefore midnight -> 09:00, and the sending window is 09:00 ->
// midnight.
//
// Why a guard exists at all: an item becomes reminder-eligible the instant the
// date rolls over, so the first run to see it after midnight would deliver at
// 1am. Without this, 1am is not an edge case, it is the DEFAULT delivery time
// for every item created in advance.
//
// ⚠ The production schedule is NOT hourly, whatever the note below says. As of
// 2026-08-04 the `push-reminders` pg_cron job is `0 13,17,21,1 * * *` — four
// runs a day at 01:00 / 13:00 / 17:00 / 21:00 UTC. Two consequences:
//
//   * A reminder can wait up to ~12 hours (a 21:00 Toronto run, then nothing
//     until 09:00). Something created just after a run is not "broken", it is
//     waiting for the next slot.
//   * Those four UTC hours are 21:00 / 09:00 / 13:00 / 17:00 in EDT — all
//     inside the send window. In EST they become 20:00 / 08:00 / 12:00 /
//     16:00, and the 08:00 one falls BELOW this bound and is silently skipped.
//     So the schedule quietly loses a quarter of its runs every winter, which
//     is exactly the DST drift this guard was put in the route to avoid.
//     Fixing that means moving the UTC hours at the schedule, or lowering the
//     bound — not changing this file's logic.
//
// Why the window ends at midnight rather than in the evening: the 1am problem
// is caused by the date rollover, not by the hour being late. Blocking
// 00:00-09:00 removes it entirely while leaving the evening open, so an event
// created at 10pm still gets its reminder the same evening rather than being
// held overnight.
//
// Why it lives here rather than in the cron schedule: cron schedules are UTC,
// so an "evening" schedule silently shifts an hour twice a year at DST. Intl
// with America/Toronto never does. It can also be bypassed for testing (see
// `force`), which a schedule cannot.
const SEND_FROM_HOUR = 9;

interface DueEventRow {
  event_id: string;
  event_kind: 'big' | 'small';
  person_id: string;
  title: string;
  start_on: string;
}

interface DueTaskRow {
  task_id: string;
  person_id: string;
  title: string;
  url_path: string;
  due_on: string;
}

interface DueProjectItemRow {
  item_id: string;
  person_id: string;
  title: string;
  url_path: string;
  due_on: string;
}

function todayInToronto(): string {
  // en-CA formats as YYYY-MM-DD, matching the ISO text the date columns use.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function hourInToronto(): number {
  // hourCycle 'h23' is pinned rather than using hour12:false. They agree on
  // most engines, but hour12:false leaves the cycle locale-dependent and can
  // yield "24" for midnight under an h24 locale -- an hour that never compares
  // correctly against the bound below. h23 always means 00..23.
  return Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'America/Toronto',
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(new Date())
  );
}

function daysBetweenISO(fromISO: string, toISO: string): number {
  // Both anchored at UTC midnight on purpose: UTC has no DST, so the gap is
  // always an exact multiple of a day. Local-time construction would give 47 or
  // 49 hours across a DST boundary and lean on the rounding to recover.
  const [fy, fm, fd] = fromISO.split('-').map(Number);
  const [ty, tm, td] = toISO.split('-').map(Number);
  const from = Date.UTC(fy, fm - 1, fd);
  const to = Date.UTC(ty, tm - 1, td);
  return Math.round((to - from) / 86400000);
}

/** "today" / "tomorrow" / "in N days" -- always the truth, never the config. */
function whenPhrase(days: number): string {
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/**
 * "Thursday, Jul 16" from a plain ISO calendar date.
 *
 * timeZone MUST be 'UTC' here, counter-intuitive as that looks in a file that
 * otherwise thinks in Toronto. The date is built at UTC midnight, so rendering
 * it in America/Toronto would show 8pm the PREVIOUS evening -- every date in
 * every reminder would be one day early.
 */
function formatDayAndDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'UTC',
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  }).format(new Date(Date.UTC(y, m - 1, d)));
}

export async function POST(request: NextRequest) {
  // No session at all -- guarded only by CRON_SECRET at the application layer,
  // then an anon-key client for the rest of the request.
  const authHeader = request.headers.get('Authorization');
  if (!process.env.CRON_SECRET || authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  // { "force": true } bypasses quiet hours, for testing at any hour. It cannot
  // bypass the dedup -- that still needs a notification_log delete -- so it can
  // only ever send something that was genuinely going to be sent anyway.
  const body = await request.json().catch(() => ({}));
  const force = body?.force === true;

  const hour = hourInToronto();
  // Does not wrap midnight, so this is a single comparison.
  if (hour < SEND_FROM_HOUR && !force) {
    // Not an error: the cron fires hourly and a third of runs land before 9am.
    // Reported explicitly so a quiet-hour run is never mistaken for a run that
    // found nothing.
    return NextResponse.json({ ok: true, skipped: 'quiet_hours', hour });
  }

  const supabase = createSupabaseClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  // found = eligible for someone right now; sent = reached at least one device.
  //
  // `sent` used to count sendPushToPerson claiming a notification_log slot,
  // which it did whether or not anything was delivered -- so a run that reached
  // nobody at all still reported a healthy non-zero `sent`, and the failure was
  // unobservable from here. It now counts real deliveries (see lib/push.ts).
  //
  // So a gap between the two means one of: already reminded and deduped, no
  // device registered for that person, or the push service refused. The server
  // log distinguishes them; anything but the first is retried on the next run.
  let eventsFound = 0;
  let eventsSent = 0;
  let tasksFound = 0;
  let tasksSent = 0;
  let projectsFound = 0;
  let projectsSent = 0;

  try {
    const today = todayInToronto();

    // ── Events ────────────────────────────────────────────────────────────
    const { data: eventRows, error: eventError } = await supabase.rpc('get_due_event_reminders_v2', {
      p_today: today,
    });
    if (eventError) {
      console.error('[push/cron] get_due_event_reminders_v2 failed:', eventError);
    } else {
      const rows = (eventRows as DueEventRow[] | null) ?? [];
      eventsFound = rows.length;
      const results = await Promise.all(
        rows.map((row) =>
          sendPushToPerson(
            supabase,
            row.person_id,
            {
              title: 'Upcoming Event',
              // Both the gap and the actual day: "in 2 days" answers how
              // urgent, "Thursday, Jul 16" answers when to plan around -- and
              // survives being read a day after it arrived.
              body: `${row.title} starts ${whenPhrase(daysBetweenISO(today, row.start_on))} — ${formatDayAndDate(row.start_on)}`,
              url: `${row.event_kind === 'big' ? '/big-events' : '/small-events'}/${row.event_id}`,
            },
            {
              entityType: row.event_kind === 'big' ? 'big_event' : 'small_event',
              entityId: row.event_id,
              // reason stays 'event_3d' despite the offset being per-person and
              // configurable: it is the dedup key in notification_log, and
              // renaming it would make every already-reminded event look unsent
              // and fire again.
              reason: 'event_3d',
            }
          )
        )
      );
      eventsSent = results.filter(Boolean).length;
    }

    // ── Tasks ─────────────────────────────────────────────────────────────
    const { data: taskRows, error: taskError } = await supabase.rpc('get_due_task_reminders_v2', {
      p_today: today,
    });
    if (taskError) {
      console.error('[push/cron] get_due_task_reminders_v2 failed:', taskError);
    } else {
      const rows = (taskRows as DueTaskRow[] | null) ?? [];
      tasksFound = rows.length;
      const results = await Promise.all(
        rows.map((row) =>
          sendPushToPerson(
            supabase,
            row.person_id,
            {
              title: 'Task Due',
              body: `${row.title} is due ${whenPhrase(daysBetweenISO(today, row.due_on))} — ${formatDayAndDate(row.due_on)}`,
              url: row.url_path,
            },
            { entityType: 'task', entityId: row.task_id, reason: 'task_reminder' }
          )
        )
      );
      tasksSent = results.filter(Boolean).length;
    }

    // ── Project items (subprojects / project tasks) ───────────────────────
    // The 'project' category's reminders. Nothing has a due_date yet, so this
    // returns zero rows today -- deliberately wired up anyway, so the first
    // person to set one is reminded with no further code.
    const { data: itemRows, error: itemError } = await supabase.rpc('get_due_project_item_reminders_v2', {
      p_today: today,
    });
    if (itemError) {
      console.error('[push/cron] get_due_project_item_reminders_v2 failed:', itemError);
    } else {
      const rows = (itemRows as DueProjectItemRow[] | null) ?? [];
      projectsFound = rows.length;
      const results = await Promise.all(
        rows.map((row) =>
          sendPushToPerson(
            supabase,
            row.person_id,
            {
              title: 'Project Deadline',
              body: `${row.title} is due ${whenPhrase(daysBetweenISO(today, row.due_on))} — ${formatDayAndDate(row.due_on)}`,
              url: row.url_path,
            },
            { entityType: 'subproject', entityId: row.item_id, reason: 'project_item_reminder' }
          )
        )
      );
      projectsSent = results.filter(Boolean).length;
    }

    return NextResponse.json({
      ok: true,
      today,
      hour,
      forced: force,
      events: { found: eventsFound, sent: eventsSent },
      tasks: { found: tasksFound, sent: tasksSent },
      projects: { found: projectsFound, sent: projectsSent },
    });
  } catch (error) {
    console.error('[push/cron] POST error:', error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
