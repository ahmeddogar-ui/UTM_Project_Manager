-- =============================================================================
-- Phase 5: Global notification configuration.
--
-- A single, org-wide row per (entity_type, reason) controlling whether that
-- notification fires at all, whether owner/collaborator are included, and
-- (for event reminders) how many days before the start date the reminder
-- fires. Admin-visible and admin-editable only -- not a per-person setting,
-- not general-transparency. Read by both the Phase 6 creation-trigger route
-- and the Phase 7 reminder cron before they send anything.
--
-- notify_collaborator is left null for the 'task' row: tasks have no
-- collaborator concept in this codebase (no collaborator relationship table
-- for tasks), so null means "not applicable," distinct from false ("admin
-- turned it off"). No UI control renders for it either -- see the settings
-- page.
--
-- Uses is_admin(), the existing RLS helper from
-- 20260620000003_add_rls_helper_functions.sql (role = 'admin' on the
-- caller's people row). Reused as-is, not reinvented.
-- =============================================================================

create table public.notification_config (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null,   -- 'project' | 'subproject' | 'task' | 'big_event' | 'small_event'
  reason text not null,        -- 'created' | 'event_reminder'
  enabled boolean not null default true,
  notify_owner boolean not null default true,
  notify_collaborator boolean,  -- null for 'task': no collaborator concept, not applicable
  reminder_offset_days integer,  -- null for 'created' rows; only meaningful for 'event_reminder' rows
  updated_at timestamptz not null default now(),
  updated_by text references public.people(id),
  unique (entity_type, reason)
);

alter table public.notification_config enable row level security;

-- Admin-only, both directions. No insert/delete policy for any client role --
-- rows are seeded once by this migration; the settings page only updates
-- existing rows, it never adds or removes entity_type/reason combinations.
create policy "notification_config_select_admin"
  on public.notification_config for select using (is_admin());

create policy "notification_config_update_admin"
  on public.notification_config for update using (is_admin());

-- Seed rows: one per active entity_type/reason combination, matching the
-- current hardcoded scope decisions in WEBPUSH.md's "Notification behavior"
-- section. This seed data IS that spec, now represented as data instead of
-- code. No row for ('task', 'event_reminder') or
-- ('project'/'subproject', 'event_reminder') -- deliberately absent, not
-- disabled (see migration header note and WEBPUSH.md Deliverable 12).
insert into public.notification_config (entity_type, reason, enabled, notify_owner, notify_collaborator, reminder_offset_days) values
  ('project', 'created', true, true, true, null),
  ('subproject', 'created', true, true, true, null),
  ('task', 'created', true, true, null, null),
  ('big_event', 'created', true, true, true, null),
  ('big_event', 'event_reminder', true, true, true, 3),
  ('small_event', 'created', true, true, true, null),
  ('small_event', 'event_reminder', true, true, true, 3);
