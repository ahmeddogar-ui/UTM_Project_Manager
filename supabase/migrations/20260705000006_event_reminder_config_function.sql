-- =============================================================================
-- Phase 7 support: the cron route has no session at all (anon key,
-- CRON_SECRET checked at the application layer) -- it cannot call
-- get_notification_config() from Phase 6, which is granted to
-- `authenticated` only. This is the same admin-only-RLS problem Phase 6 hit,
-- one step further down: not just "non-admin caller" but "no caller
-- identity whatsoever."
--
-- get_event_reminder_config() is deliberately narrower than
-- get_notification_config(): it hardcodes reason = 'event_reminder' (the
-- only reason the cron ever needs) and returns only `enabled` and
-- `reminder_offset_days` -- not notify_owner/notify_collaborator, since
-- Deliverable 11's reminder path notifies owner + every collaborator
-- unconditionally once a row clears the enabled/offset check (no
-- owner/collaborator toggle applies to reminders, unlike the 'created'
-- path). Granted to `anon`, matching get_due_event_reminders' existing
-- anon grant (20260705000003) -- both are reachable with no session,
-- gated only by the cron route's own CRON_SECRET check, not DB auth.
-- =============================================================================

create or replace function get_event_reminder_config(p_entity_type text)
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
  where entity_type = p_entity_type and reason = 'event_reminder';
$$;

grant execute on function get_event_reminder_config to anon;
