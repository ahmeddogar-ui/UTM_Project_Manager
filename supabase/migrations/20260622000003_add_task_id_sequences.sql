-- =============================================================================
-- Add database sequences for tasks and component_tasks ID generation.
--
-- Both tables have `id text PRIMARY KEY` with no DEFAULT, so the client must
-- supply the id on every INSERT. The previous client-side approach used a
-- tempId (t<timestamp> / c<timestamp>) and relied on the DB returning the
-- real id — but since the column has no default, Postgres just rejects the
-- insert with a NOT NULL violation instead of generating one.
--
-- Convention follows the rest of the schema:
--   tasks           → T-NNN   (e.g. T-001, T-042)
--   component_tasks → CT-NNN  (e.g. CT-001, CT-007)
--
-- Start values: both tables have zero rows (all previous inserts were
-- rejected by RLS / the NOT NULL constraint), so both sequences start at 1.
-- =============================================================================

create sequence task_id_seq start 1;
create sequence component_task_id_seq start 1;

-- ---------------------------------------------------------------------------
-- RPC-callable functions.
-- SECURITY DEFINER so the authenticated role can call nextval without needing
-- explicit USAGE grants on the sequences.
-- SET search_path prevents search-path injection on SECURITY DEFINER functions.
-- ---------------------------------------------------------------------------

create or replace function next_task_id()
returns text
language sql
security definer
volatile
set search_path = public
as $$
  select 'T-' || lpad(nextval('task_id_seq')::text, 3, '0');
$$;

create or replace function next_component_task_id()
returns text
language sql
security definer
volatile
set search_path = public
as $$
  select 'CT-' || lpad(nextval('component_task_id_seq')::text, 3, '0');
$$;
