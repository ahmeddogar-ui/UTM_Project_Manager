/*
# UTMSU Events — Full Schema

## Summary
Creates all tables required for the UTMSU Events internal project management tool.
No authentication is required; all data is shared within the team (single-tenant).
Policies grant full CRUD access to both anon and authenticated roles.

## Tables

### people
Stores each team member with display info (initials, avatar color).

### groups
Named groups used for event visibility control (e.g. "Board", "Events Team").

### group_members
Join table: which person names belong to each group.

### big_events
Multi-component events (e.g. orientation, month-long campaigns).
Owners are stored in a separate join table (big_event_owners).

### big_event_owners
Join table: which person names are owners of a big event.

### small_events
Single-owner standalone events with a task list.

### tasks
Checklist items attached to a small event.

### component_tasks
Logistics-tracking rows attached to a big event
(room booking, graphics, food, bussing, etc.)

### event_visibility
Per-event, per-group visibility flag. Controls which groups can see each event.

## Security
RLS is enabled on every table. Policies use USING (true) because this is an
intentionally shared, single-tenant internal tool with no user authentication.
All anon + authenticated clients may read, insert, update, and delete any row.
*/

-- ─── people ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS people (
  id   text PRIMARY KEY,
  name text NOT NULL,
  initials text NOT NULL,
  color    text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE people ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "people_select" ON people;
DROP POLICY IF EXISTS "people_insert" ON people;
DROP POLICY IF EXISTS "people_update" ON people;
DROP POLICY IF EXISTS "people_delete" ON people;
CREATE POLICY "people_select" ON people FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "people_insert" ON people FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "people_update" ON people FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "people_delete" ON people FOR DELETE TO anon, authenticated USING (true);

-- ─── groups ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS groups (
  id   text PRIMARY KEY,
  name text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "groups_select" ON groups;
DROP POLICY IF EXISTS "groups_insert" ON groups;
DROP POLICY IF EXISTS "groups_update" ON groups;
DROP POLICY IF EXISTS "groups_delete" ON groups;
CREATE POLICY "groups_select" ON groups FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "groups_insert" ON groups FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "groups_update" ON groups FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "groups_delete" ON groups FOR DELETE TO anon, authenticated USING (true);

-- ─── group_members ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS group_members (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id    text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  person_name text NOT NULL,
  UNIQUE (group_id, person_name)
);

ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "gm_select" ON group_members;
DROP POLICY IF EXISTS "gm_insert" ON group_members;
DROP POLICY IF EXISTS "gm_update" ON group_members;
DROP POLICY IF EXISTS "gm_delete" ON group_members;
CREATE POLICY "gm_select" ON group_members FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "gm_insert" ON group_members FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "gm_update" ON group_members FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "gm_delete" ON group_members FOR DELETE TO anon, authenticated USING (true);

-- ─── big_events ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS big_events (
  id           text PRIMARY KEY,
  name         text NOT NULL DEFAULT '',
  priority     text NOT NULL DEFAULT 'Medium',
  status       text NOT NULL DEFAULT 'Not started',
  start_date   text,
  end_date     text,
  planning_doc text NOT NULL DEFAULT '',
  budget       text NOT NULL DEFAULT '',
  created_at   timestamptz DEFAULT now()
);

ALTER TABLE big_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "be_select" ON big_events;
DROP POLICY IF EXISTS "be_insert" ON big_events;
DROP POLICY IF EXISTS "be_update" ON big_events;
DROP POLICY IF EXISTS "be_delete" ON big_events;
CREATE POLICY "be_select" ON big_events FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "be_insert" ON big_events FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "be_update" ON big_events FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "be_delete" ON big_events FOR DELETE TO anon, authenticated USING (true);

-- ─── big_event_owners ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS big_event_owners (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  big_event_id  text NOT NULL REFERENCES big_events(id) ON DELETE CASCADE,
  person_name   text NOT NULL,
  UNIQUE (big_event_id, person_name)
);

ALTER TABLE big_event_owners ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "beo_select" ON big_event_owners;
DROP POLICY IF EXISTS "beo_insert" ON big_event_owners;
DROP POLICY IF EXISTS "beo_update" ON big_event_owners;
DROP POLICY IF EXISTS "beo_delete" ON big_event_owners;
CREATE POLICY "beo_select" ON big_event_owners FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "beo_insert" ON big_event_owners FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "beo_update" ON big_event_owners FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "beo_delete" ON big_event_owners FOR DELETE TO anon, authenticated USING (true);

-- ─── small_events ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS small_events (
  id           text PRIMARY KEY,
  name         text NOT NULL DEFAULT '',
  priority     text NOT NULL DEFAULT 'Medium',
  owner        text,
  status       text NOT NULL DEFAULT 'Not started',
  start_date   text,
  end_date     text,
  planning_doc text NOT NULL DEFAULT '',
  budget       text NOT NULL DEFAULT '',
  created_at   timestamptz DEFAULT now()
);

ALTER TABLE small_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "se_select" ON small_events;
DROP POLICY IF EXISTS "se_insert" ON small_events;
DROP POLICY IF EXISTS "se_update" ON small_events;
DROP POLICY IF EXISTS "se_delete" ON small_events;
CREATE POLICY "se_select" ON small_events FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "se_insert" ON small_events FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "se_update" ON small_events FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "se_delete" ON small_events FOR DELETE TO anon, authenticated USING (true);

-- ─── tasks ────────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS tasks (
  id         text PRIMARY KEY,
  event_id   text NOT NULL,
  task       text NOT NULL DEFAULT '',
  owner      text,
  due_date   text,
  status     text NOT NULL DEFAULT 'Not started',
  notes      text NOT NULL DEFAULT '',
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS tasks_event_id_idx ON tasks(event_id);

ALTER TABLE tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tasks_select" ON tasks;
DROP POLICY IF EXISTS "tasks_insert" ON tasks;
DROP POLICY IF EXISTS "tasks_update" ON tasks;
DROP POLICY IF EXISTS "tasks_delete" ON tasks;
CREATE POLICY "tasks_select" ON tasks FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "tasks_insert" ON tasks FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "tasks_update" ON tasks FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "tasks_delete" ON tasks FOR DELETE TO anon, authenticated USING (true);

-- ─── component_tasks ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS component_tasks (
  id            text PRIMARY KEY,
  big_event_id  text NOT NULL REFERENCES big_events(id) ON DELETE CASCADE,
  name          text NOT NULL DEFAULT '',
  owner         text,
  due           text,
  status        text NOT NULL DEFAULT 'Not started',
  location      text NOT NULL DEFAULT '',
  room_booking  text NOT NULL DEFAULT 'Not started',
  graphics      text NOT NULL DEFAULT 'Not started',
  newsletter    text NOT NULL DEFAULT 'Not started',
  food          text NOT NULL DEFAULT 'Not started',
  bussing       text NOT NULL DEFAULT 'N/A',
  created_at    timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS ct_big_event_id_idx ON component_tasks(big_event_id);

ALTER TABLE component_tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ct_select" ON component_tasks;
DROP POLICY IF EXISTS "ct_insert" ON component_tasks;
DROP POLICY IF EXISTS "ct_update" ON component_tasks;
DROP POLICY IF EXISTS "ct_delete" ON component_tasks;
CREATE POLICY "ct_select" ON component_tasks FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "ct_insert" ON component_tasks FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "ct_update" ON component_tasks FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "ct_delete" ON component_tasks FOR DELETE TO anon, authenticated USING (true);

-- ─── event_visibility ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS event_visibility (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id    text NOT NULL,
  event_type  text NOT NULL, -- 'big' or 'small'
  group_id    text NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  can_see     boolean NOT NULL DEFAULT false,
  UNIQUE (event_id, group_id)
);

CREATE INDEX IF NOT EXISTS ev_event_id_idx ON event_visibility(event_id);

ALTER TABLE event_visibility ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "ev_select" ON event_visibility;
DROP POLICY IF EXISTS "ev_insert" ON event_visibility;
DROP POLICY IF EXISTS "ev_update" ON event_visibility;
DROP POLICY IF EXISTS "ev_delete" ON event_visibility;
CREATE POLICY "ev_select" ON event_visibility FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "ev_insert" ON event_visibility FOR INSERT TO anon, authenticated WITH CHECK (true);
CREATE POLICY "ev_update" ON event_visibility FOR UPDATE TO anon, authenticated USING (true) WITH CHECK (true);
CREATE POLICY "ev_delete" ON event_visibility FOR DELETE TO anon, authenticated USING (true);
