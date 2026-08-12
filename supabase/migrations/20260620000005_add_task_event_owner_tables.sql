-- tasks, component_tasks, and small_events currently store ownership
-- as free-text columns (owner, owner_group) instead of real links.
-- Since a task/event can have multiple owners, a single owner_id
-- column is the wrong shape — this follows the same join-table
-- pattern already used by project_owners, project_item_owners, and
-- big_event_owners.
--
-- owner_group is different: a group is a single entity per task
-- (not multiple), so it gets a plain foreign-key column, not a join
-- table — same shape as event_visibility.group_id / project_visibility.group_id,
-- which are already correct as plain columns.

-- tasks
create table task_owners (
  id uuid primary key default gen_random_uuid(),
  task_id text references tasks(id) not null,
  person_id text references people(id) not null
);

alter table tasks
  add column owner_group_id text references groups(id);

-- component_tasks
create table component_task_owners (
  id uuid primary key default gen_random_uuid(),
  component_task_id text references component_tasks(id) not null,
  person_id text references people(id) not null
);

alter table component_tasks
  add column owner_group_id text references groups(id);

-- small_events
create table small_event_owners (
  id uuid primary key default gen_random_uuid(),
  small_event_id text references small_events(id) not null,
  person_id text references people(id) not null
);

-- No backfill needed — all three tables and their owner/owner_group
-- text columns are currently empty (no real data yet). The old
-- owner / owner_group text columns are left in place for now and
-- should be removed once the application code is migrated to write
-- to the new tables/columns instead.
