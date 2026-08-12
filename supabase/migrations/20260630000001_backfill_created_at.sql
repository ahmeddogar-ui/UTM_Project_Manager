-- Backfill NULL created_at on all four core tables with June 30 2026 1pm UTC
UPDATE big_events   SET created_at = '2026-06-30 13:00:00+00' WHERE created_at IS NULL;
UPDATE small_events SET created_at = '2026-06-30 13:00:00+00' WHERE created_at IS NULL;
UPDATE tasks        SET created_at = '2026-06-30 13:00:00+00' WHERE created_at IS NULL;
UPDATE projects     SET created_at = '2026-06-30 13:00:00+00' WHERE created_at IS NULL;

-- Lock the column to NOT NULL so future rows can never be null either
ALTER TABLE big_events   ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE big_events   ALTER COLUMN created_at SET DEFAULT now();

ALTER TABLE small_events ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE small_events ALTER COLUMN created_at SET DEFAULT now();

ALTER TABLE tasks        ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE tasks        ALTER COLUMN created_at SET DEFAULT now();

ALTER TABLE projects     ALTER COLUMN created_at SET NOT NULL;
ALTER TABLE projects     ALTER COLUMN created_at SET DEFAULT now();
