-- =============================================================================
-- Schema drift reconciliation.
--
-- lib/store.tsx has written tasks.project_id and tasks.parent_project_item_id
-- since projects shipped (createTask/addTask set them conditionally), and the
-- Task type in the store declares both. No migration in this directory ever
-- adds them -- they were applied out-of-band, so the migration history alone
-- cannot rebuild a working database.
--
-- calendar_feed() (next migration) resolves a task's deep link through
-- project_id, so it needs the column to provably exist rather than to exist
-- by luck. IF NOT EXISTS makes this a no-op against any database where the
-- out-of-band change was already applied, and repairs any that missed it.
--
-- Types match what the app writes: project_id is a text project id
-- ('PRJ-001'-style, like every other id here), parent_project_item_id is a
-- uuid because project_items.id is uuid (unlike every other entity).
-- =============================================================================

alter table tasks
  add column if not exists project_id text references projects(id) on delete cascade;

alter table tasks
  add column if not exists parent_project_item_id uuid references project_items(id) on delete cascade;

create index if not exists tasks_project_id_idx on tasks(project_id);
