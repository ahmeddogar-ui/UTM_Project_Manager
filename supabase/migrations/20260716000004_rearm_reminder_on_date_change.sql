-- =============================================================================
-- Re-arm a reminder when the date it was about changes.
--
-- notification_log guarantees exactly-once per (person, entity_type, entity_id,
-- reason). That is what stops a frequently-running cron from spamming, but on
-- its own it is too strong: it dedupes against the ENTITY, not against the DATE
-- the reminder was about.
--
-- So: an event on the 20th reminds everyone on the 17th ("in 3 days"). Someone
-- then moves it to the 27th. Every owner already has a ('big_event', BE-012,
-- 'event_3d') log row, so the reminder can never fire again -- the event
-- silently arrives with nobody reminded. The same applies to a task whose due
-- date is pushed back. This is a large part of why reminders feel unreliable:
-- the failure is invisible, and only happens to rescheduled items.
--
-- Fix: when the date column actually changes, drop the reminder log rows for
-- that entity. The next cron run then treats it as unreminded and sends once,
-- which re-creates the rows and restores the exactly-once guarantee against the
-- NEW date.
--
-- This is deliberately not a violation of "never remind twice": the second
-- reminder is about a different date. An item whose date never moves is still
-- reminded exactly once, ever. An item that is rescheduled is reminded once per
-- schedule -- which is the only honest reading of what a reminder is for.
--
-- Bounded by construction: a re-arm only sends on the next cron run, so even
-- someone editing a date repeatedly cannot generate more than one reminder per
-- cron interval.
--
-- Only 'assigned' and 'created' rows are left alone -- those are about the
-- entity existing, not about when it happens.
-- =============================================================================

-- Generic: the date column and the notification_log reason differ per table,
-- so both are passed as trigger arguments rather than writing three near
-- identical functions. to_jsonb(old/new) ->> col reads the column by name.
create or replace function rearm_reminder_on_date_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entity_type text := TG_ARGV[0];
  v_date_col    text := TG_ARGV[1];
  v_reason      text := TG_ARGV[2];
  v_old_date    text;
  v_new_date    text;
begin
  v_old_date := to_jsonb(old) ->> v_date_col;
  v_new_date := to_jsonb(new) ->> v_date_col;

  -- `is distinct from` rather than `<>` so a null -> date transition (a date
  -- being set for the first time) also arms the reminder.
  if v_old_date is distinct from v_new_date then
    delete from notification_log
    where entity_type = v_entity_type
      and entity_id = new.id
      and reason = v_reason;
  end if;

  return new;
end;
$$;

drop trigger if exists big_events_rearm_reminder on big_events;
create trigger big_events_rearm_reminder
  after update on big_events
  for each row execute function rearm_reminder_on_date_change('big_event', 'start_date', 'event_3d');

drop trigger if exists small_events_rearm_reminder on small_events;
create trigger small_events_rearm_reminder
  after update on small_events
  for each row execute function rearm_reminder_on_date_change('small_event', 'start_date', 'event_3d');

drop trigger if exists tasks_rearm_reminder on tasks;
create trigger tasks_rearm_reminder
  after update on tasks
  for each row execute function rearm_reminder_on_date_change('task', 'due_date', 'task_reminder');
