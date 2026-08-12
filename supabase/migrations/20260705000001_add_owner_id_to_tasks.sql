-- tasks.owner is free text. Every other owner table (big_event_owners,
-- project_owners, project_item_owners, small_event_owners) already has a
-- real person_id column, but tasks never got the equivalent for its single
-- free-text owner column.
--
-- owner_group_id already exists (added in
-- 20260620000005_add_task_event_owner_tables.sql) but has never been
-- written by the application. That is a separate, pre-existing gap fixed
-- by application code changes, not a new column — left alone here.
alter table public.tasks
  add column if not exists owner_id text references public.people(id);
