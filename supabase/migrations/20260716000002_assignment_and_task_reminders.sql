-- =============================================================================
-- Two gaps in the notification system, both of which meant the most important
-- moments were silent.
--
-- 1. ASSIGNMENT ('assigned')
--    Only ('task','created') existed, fired by createTask. But the normal way a
--    task gets an owner is: add a blank row inline (addTask -- notifies nobody,
--    it has no owner yet), then pick an owner from the dropdown
--    (updateTaskOwner / updateTaskOwnerGroup -- notified nobody at all). So the
--    common flow sent zero notifications, and every REassignment was silent
--    too, since 'created' only fires once at creation.
--
--    Being handed work is the moment that matters, so it gets its own reason
--    rather than being folded into 'created' -- an admin can turn one off
--    without losing the other, and the copy differs ("Assigned to you" vs
--    "New Task").
--
-- 2. TASK DUE REMINDERS ('task_reminder')
--    get_due_event_reminders only ever looked at big_events/small_events, and
--    the cron route said so explicitly ("Scope: events only"). A task due
--    tomorrow pinged nobody. Tasks are the shorter-fused of the two, and the
--    calendar feed cannot cover this (Google polls it on a multi-hour delay),
--    so push is the only timely channel.
--
-- notify_collaborator stays null on both new rows: tasks have no collaborator
-- concept in this schema (no collaborator relationship table for tasks), so
-- null means "not applicable", distinct from false ("an admin turned it off").
-- Same convention as the existing ('task','created') row.
-- =============================================================================

insert into public.notification_config
  (entity_type, reason, enabled, notify_owner, notify_collaborator, reminder_offset_days)
values
  ('task', 'assigned', true, true, null, null),
  ('task', 'task_reminder', true, true, null, 3)
on conflict (entity_type, reason) do nothing;

-- ── get_task_assignees ───────────────────────────────────────────────────────
-- Resolves who to notify when a task's owner changes: the direct owner_id, or
-- every member of owner_group_id when the task is assigned to a group.
--
-- SECURITY DEFINER for the same reason as get_creation_recipients: the acting
-- user is frequently not a team_lead and cannot see other people's rows under
-- their own RLS, but the notification still has to reach them. Returns only
-- person_ids -- never a row dump.
create or replace function public.get_task_assignees(p_task_id text)
returns table (person_id text)
language sql
security definer
stable
set search_path = public
as $$
  select t.owner_id
  from tasks t
  where t.id = p_task_id
    and t.owner_id is not null

  union

  select gm.person_id
  from tasks t
  join group_members gm on gm.group_id = t.owner_group_id
  where t.id = p_task_id
    and t.owner_group_id is not null
    and gm.person_id is not null;
$$;

grant execute on function public.get_task_assignees to authenticated;

-- ── clear_stale_task_assignment_log ──────────────────────────────────────────
-- notification_log enforces exactly-once per (person, entity_type, entity_id,
-- reason), which is what stops a retry from double-sending. For 'assigned' that
-- guarantee is too strong on its own: reassigning a task away from someone and
-- later back to them would find their old ('assigned') row still present and
-- silently skip the notification -- they would never be told they own it again.
--
-- So when a task's owner changes, drop the 'assigned' log rows for everyone who
-- is NOT in the new assignee set. People still assigned keep their row (saving
-- the drawer twice with the same owner must not re-notify); people removed lose
-- theirs, so a future reassignment notifies them properly.
create or replace function public.clear_stale_task_assignment_log(
  p_task_id text,
  p_current_person_ids text[]
)
returns void
language sql
security definer
volatile
set search_path = public
as $$
  delete from notification_log
  where entity_type = 'task'
    and entity_id = p_task_id
    and reason = 'assigned'
    and not (person_id = any(coalesce(p_current_person_ids, array[]::text[])));
$$;

grant execute on function public.clear_stale_task_assignment_log to authenticated;

-- ── get_due_task_reminders ───────────────────────────────────────────────────
-- The task-shaped twin of get_due_event_reminders. Same contract: called by the
-- session-less cron route with an anon-key client, so it must be
-- SECURITY DEFINER and granted to anon (gated by CRON_SECRET at the app layer,
-- exactly like the events one).
--
-- due_date is text and, since 20260712000001, ISO. The regex guard means a
-- single malformed row can never break the whole reminder run.
--
-- Done/N/A tasks are excluded -- reminding someone about finished work is
-- noise, and matches the calendar feed's rule.
-- Takes a WINDOW (from..to), not a single target date. See the header of
-- get_due_event_reminders_range below for why exact-date matching was wrong.
-- Returns due_on so the caller can state the true number of days remaining
-- instead of parroting the configured offset.
create or replace function public.get_due_task_reminders(p_from date, p_to date)
returns table (task_id text, person_id text, title text, url_path text, due_on date)
language sql
security definer
stable
set search_path = public
as $$
  select
    t.id,
    a.person_id,
    coalesce(nullif(t.task, ''), 'Untitled Task') as title,
    case
      when t.event_id is not null and exists (select 1 from big_events b where b.id = t.event_id)
        then '/big-events/' || t.event_id
      when t.event_id is not null
        then '/small-events/' || t.event_id
      when t.project_id is not null
        then '/projects/' || t.project_id
      else '/my-work'
    end as url_path,
    t.due_date::date
  from tasks t
  cross join lateral get_task_assignees(t.id) a
  where t.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and t.due_date::date between p_from and p_to
    and t.status not in ('Done', 'N/A');
$$;

grant execute on function public.get_due_task_reminders to anon, authenticated;

-- ── get_due_event_reminders_range ────────────────────────────────────────────
-- Fixes a silent hole in get_due_event_reminders, which matched
-- `start_date = p_target_date` exactly -- i.e. only events landing precisely
-- N days out on the exact day the cron happened to run.
--
-- Two consequences, both bad:
--
--   1. MISSED REMINDERS. An event created on the 6th starting on the 8th, with
--      a 3-day offset, is never reminded at all: on the 6th the cron looks for
--      the 9th, on the 7th it looks for the 10th. The 8th is never a target.
--      Anything created inside its own reminder window silently gets nothing.
--   2. WRONG WORDING. The route said "starts in {offsetDays} days" using the
--      CONFIGURED offset rather than the real gap, so a reminder that fired
--      late still claimed "3 days" when the event was 2 days out.
--
-- Fix: scan the whole window (today .. today+offset) and return start_on so the
-- caller can compute the true remaining days. notification_log's exactly-once
-- guarantee per (person, entity, reason) is what keeps this to ONE reminder per
-- event per person -- the first cron run that sees it in the window sends, and
-- every later run is deduped. That guarantee is why widening the match is safe.
--
-- The original single-date function is left in place, unused, rather than
-- dropped: it is granted to anon and something outside this repo could be
-- calling it.
create or replace function public.get_due_event_reminders_range(p_from date, p_to date)
returns table (
  event_id text,
  event_kind text,
  owner_id text,
  collaborator_ids text[],
  title text,
  start_on date
)
language sql
security definer
stable
set search_path = public
as $$
  with big_due as (
    select id, name, start_date::date as start_on
    from public.big_events
    where start_date ~ '^\d{4}-\d{2}-\d{2}$'
      and start_date::date between p_from and p_to
      and status not in ('Done', 'N/A')
  ),
  big_owner_ids as (
    select bd.id as event_id, beo.person_id as owner_id
    from big_due bd
    left join public.big_event_owners beo
      on beo.big_event_id = bd.id and beo.person_id is not null
  ),
  big_collab_ids as (
    select event_id, array_agg(distinct person_id) as collaborator_ids
    from public.event_individual_access
    where event_type = 'big' and relationship = 'collaborator' and person_id is not null
    group by event_id
  ),
  small_due as (
    select id, name, start_date::date as start_on
    from public.small_events
    where start_date ~ '^\d{4}-\d{2}-\d{2}$'
      and start_date::date between p_from and p_to
      and status not in ('Done', 'N/A')
  ),
  small_owner_ids as (
    select sd.id as event_id, seo.person_id as owner_id
    from small_due sd
    left join public.small_event_owners seo
      on seo.small_event_id = sd.id and seo.person_id is not null
  ),
  small_collab_ids as (
    select event_id, array_agg(distinct person_id) as collaborator_ids
    from public.event_individual_access
    where event_type = 'small' and relationship = 'collaborator' and person_id is not null
    group by event_id
  )
  select boi.event_id, 'big'::text, boi.owner_id,
         coalesce(bc.collaborator_ids, array[]::text[]),
         bd.name, bd.start_on
  from big_owner_ids boi
  join big_due bd on bd.id = boi.event_id
  left join big_collab_ids bc on bc.event_id = boi.event_id

  union all

  select soi.event_id, 'small'::text, soi.owner_id,
         coalesce(sc.collaborator_ids, array[]::text[]),
         sd.name, sd.start_on
  from small_owner_ids soi
  join small_due sd on sd.id = soi.event_id
  left join small_collab_ids sc on sc.event_id = soi.event_id;
$$;

grant execute on function public.get_due_event_reminders_range to anon, authenticated;

-- ── get_reminder_config ──────────────────────────────────────────────────────
-- get_event_reminder_config() hardcodes `reason = 'event_reminder'`, so it
-- cannot see the new ('task','task_reminder') row -- calling it for tasks
-- returns zero rows and the reminder would silently never fire.
--
-- This is the same function with reason as a parameter. Granted to anon for the
-- same reason as the original: the cron route has no session at all, and is
-- gated by CRON_SECRET at the application layer rather than by DB auth.
--
-- The original is left in place and untouched -- it is granted to anon and may
-- have callers outside this repo.
create or replace function public.get_reminder_config(p_entity_type text, p_reason text)
returns table (
  enabled boolean,
  reminder_offset_days integer
)
language sql
security definer
stable
set search_path = public
as $$
  select enabled, reminder_offset_days
  from notification_config
  where entity_type = p_entity_type and reason = p_reason;
$$;

grant execute on function public.get_reminder_config to anon, authenticated;
