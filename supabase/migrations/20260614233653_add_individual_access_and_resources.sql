/*
# Add individual event access and resources tables

1. New Tables
   - `event_individual_access`: stores per-person event visibility grants
     - `id` (uuid, primary key)
     - `event_id` (text, not null) — references a big or small event
     - `event_type` (text, not null) — 'big' or 'small'
     - `person_name` (text, not null) — name of individually granted person
     - UNIQUE on (event_id, person_name)
   - `resources`: URL-linked resources attached to events
     - `id` (uuid, primary key)
     - `event_id` (text, not null)
     - `event_type` (text, not null) — 'big' or 'small'
     - `label` (text, not null) — display name for the resource
     - `url` (text, not null) — the resource URL
     - `created_at` (timestamp)

2. Security
   - RLS enabled on both tables
   - anon + authenticated can fully CRUD (single-tenant, no auth)

3. Notes
   - Individual access is additive to group access: a user can see an event
     if they belong to an access-granted group OR are individually granted access
*/

CREATE TABLE IF NOT EXISTS event_individual_access (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  event_type text NOT NULL,
  person_name text NOT NULL,
  UNIQUE (event_id, person_name)
);

ALTER TABLE event_individual_access ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_event_individual_access" ON event_individual_access;
CREATE POLICY "anon_select_event_individual_access" ON event_individual_access FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_event_individual_access" ON event_individual_access;
CREATE POLICY "anon_insert_event_individual_access" ON event_individual_access FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_event_individual_access" ON event_individual_access;
CREATE POLICY "anon_update_event_individual_access" ON event_individual_access FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_event_individual_access" ON event_individual_access;
CREATE POLICY "anon_delete_event_individual_access" ON event_individual_access FOR DELETE
  TO anon, authenticated USING (true);


CREATE TABLE IF NOT EXISTS resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id text NOT NULL,
  event_type text NOT NULL,
  label text NOT NULL,
  url text NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE resources ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "anon_select_resources" ON resources;
CREATE POLICY "anon_select_resources" ON resources FOR SELECT
  TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "anon_insert_resources" ON resources;
CREATE POLICY "anon_insert_resources" ON resources FOR INSERT
  TO anon, authenticated WITH CHECK (true);

DROP POLICY IF EXISTS "anon_update_resources" ON resources;
CREATE POLICY "anon_update_resources" ON resources FOR UPDATE
  TO anon, authenticated USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "anon_delete_resources" ON resources;
CREATE POLICY "anon_delete_resources" ON resources FOR DELETE
  TO anon, authenticated USING (true);
