-- BUG-008 (complete) — convert due_date from text to a real date type.
--
-- 20260720000004 normalised the values to ISO and added a CHECK on the *shape*,
-- which stopped format drift but still accepted impossible-yet-well-formed
-- dates like '2026-02-31' (matches ^\d{4}-\d{2}-\d{2}$, not a real day). A true
-- `date` column rejects those and sorts chronologically instead of
-- lexicographically.
--
-- Transparent to the application. Every read/write already uses the
-- 'YYYY-MM-DD' string form: <input type="date"> emits it, the store passes it
-- straight through, and PostgREST serialises a `date` column back as exactly
-- that string. So no frontend change is required alongside this -- strings in,
-- strings out, same shape.
--
-- Verified castable before writing: 0 rows in tasks or project_items have a
-- due_date that fails ::date (tests/qa-sql/probe-date-castable.sql). The ALTER
-- is still atomic, so were one to slip in, the whole migration rolls back
-- rather than half-converting.

do $$
begin
  -- The shape CHECKs from 000004 become redundant once the column is a real
  -- date (a date always renders as YYYY-MM-DD), and a CHECK that references the
  -- column can block the type change. Drop them first.
  if exists (select 1 from pg_constraint where conname = 'tasks_due_date_iso') then
    execute 'alter table public.tasks drop constraint tasks_due_date_iso';
  end if;
  if exists (select 1 from pg_constraint where conname = 'project_items_due_date_iso') then
    execute 'alter table public.project_items drop constraint project_items_due_date_iso';
  end if;

  execute 'alter table public.tasks
    alter column due_date type date using nullif(due_date, '''')::date';
  execute 'alter table public.project_items
    alter column due_date type date using nullif(due_date, '''')::date';
end $$;
