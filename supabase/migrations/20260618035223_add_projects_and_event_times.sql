-- Projects
CREATE TABLE projects (
  id text PRIMARY KEY,
  name text NOT NULL DEFAULT '',
  current_milestone text DEFAULT '',
  description text DEFAULT '',
  status text NOT NULL DEFAULT 'Not started',
  created_at timestamptz DEFAULT now()
);
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_projects" ON projects FOR SELECT TO anon USING (true);
CREATE POLICY "insert_projects" ON projects FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_projects" ON projects FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_projects" ON projects FOR DELETE TO anon USING (true);

-- Project owners
CREATE TABLE project_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  person_name text NOT NULL
);
ALTER TABLE project_owners ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_project_owners" ON project_owners FOR SELECT TO anon USING (true);
CREATE POLICY "insert_project_owners" ON project_owners FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_project_owners" ON project_owners FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_project_owners" ON project_owners FOR DELETE TO anon USING (true);

-- Project items (tasks and subprojects)
CREATE TABLE project_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  root_project_id text NOT NULL,
  parent_item_id uuid REFERENCES project_items(id) ON DELETE CASCADE,
  item_type text NOT NULL DEFAULT 'task',
  name text NOT NULL DEFAULT '',
  description text DEFAULT '',
  due_date text,
  status text NOT NULL DEFAULT 'Not started',
  created_at timestamptz DEFAULT now()
);
ALTER TABLE project_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_project_items" ON project_items FOR SELECT TO anon USING (true);
CREATE POLICY "insert_project_items" ON project_items FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_project_items" ON project_items FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_project_items" ON project_items FOR DELETE TO anon USING (true);

-- Project item owners
CREATE TABLE project_item_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES project_items(id) ON DELETE CASCADE,
  person_name text NOT NULL
);
ALTER TABLE project_item_owners ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_project_item_owners" ON project_item_owners FOR SELECT TO anon USING (true);
CREATE POLICY "insert_project_item_owners" ON project_item_owners FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_project_item_owners" ON project_item_owners FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_project_item_owners" ON project_item_owners FOR DELETE TO anon USING (true);

-- Project resources
CREATE TABLE project_resources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id text NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  label text NOT NULL DEFAULT '',
  url text NOT NULL DEFAULT '',
  created_at timestamptz DEFAULT now()
);
ALTER TABLE project_resources ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_project_resources" ON project_resources FOR SELECT TO anon USING (true);
CREATE POLICY "insert_project_resources" ON project_resources FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_project_resources" ON project_resources FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_project_resources" ON project_resources FOR DELETE TO anon USING (true);

-- Project visibility
CREATE TABLE project_visibility (
  project_id text REFERENCES projects(id) ON DELETE CASCADE,
  group_id text NOT NULL,
  can_see boolean NOT NULL DEFAULT true,
  PRIMARY KEY (project_id, group_id)
);
ALTER TABLE project_visibility ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_project_visibility" ON project_visibility FOR SELECT TO anon USING (true);
CREATE POLICY "insert_project_visibility" ON project_visibility FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_project_visibility" ON project_visibility FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_project_visibility" ON project_visibility FOR DELETE TO anon USING (true);

-- Project individual access
CREATE TABLE project_individual_access (
  project_id text REFERENCES projects(id) ON DELETE CASCADE,
  person_name text NOT NULL,
  PRIMARY KEY (project_id, person_name)
);
ALTER TABLE project_individual_access ENABLE ROW LEVEL SECURITY;
CREATE POLICY "select_project_individual_access" ON project_individual_access FOR SELECT TO anon USING (true);
CREATE POLICY "insert_project_individual_access" ON project_individual_access FOR INSERT TO anon WITH CHECK (true);
CREATE POLICY "update_project_individual_access" ON project_individual_access FOR UPDATE TO anon USING (true) WITH CHECK (true);
CREATE POLICY "delete_project_individual_access" ON project_individual_access FOR DELETE TO anon USING (true);

-- Add time fields to events
ALTER TABLE big_events ADD COLUMN IF NOT EXISTS start_time text;
ALTER TABLE big_events ADD COLUMN IF NOT EXISTS end_time text;
ALTER TABLE small_events ADD COLUMN IF NOT EXISTS start_time text;
ALTER TABLE small_events ADD COLUMN IF NOT EXISTS end_time text;
