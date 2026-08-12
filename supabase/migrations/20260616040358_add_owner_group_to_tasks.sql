ALTER TABLE tasks ADD COLUMN IF NOT EXISTS owner_group text;
ALTER TABLE component_tasks ADD COLUMN IF NOT EXISTS owner_group text;
