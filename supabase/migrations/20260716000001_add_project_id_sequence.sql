-- =============================================================================
-- Add a database sequence for project ID generation.
--
-- Same bug, same fix as 20260621000004 (big_event_id_seq / small_event_id_seq)
-- and 20260622000003 (task ids) -- projects were simply missed at the time.
--
-- Problem: createProject computed its id client-side as
-- `existingIds.length + 1` against state.projects, which is that browser's
-- snapshot from page load. Two people creating a project both see 5 existing
-- projects, both compute P-006, and the second insert violates the primary
-- key. The insert error was never surfaced, while the optimistic setState had
-- already added P-006 locally -- so the second person's project looked created
-- and silently vanished on their next refresh.
--
-- Fix: a Postgres sequence, whose nextval() is atomic by definition, exposed
-- through a SECURITY DEFINER function callable via supabase.rpc().
--
-- Start value: computed from the highest existing P-NNN so the sequence can
-- never collide with a row already in the table.
-- =============================================================================

do $$
declare
  max_project int;
begin
  -- ^P-[0-9]+$ skips any malformed ids that would break the ::int cast.
  select coalesce(max(split_part(id, '-', 2)::int), 0)
  into   max_project
  from   projects
  where  id ~ '^P-[0-9]+$';

  execute format('create sequence if not exists project_id_seq start %s', max_project + 1);

  raise notice 'project_id_seq starts at %', max_project + 1;
end $$;

-- SECURITY DEFINER so the authenticated role can call nextval() without an
-- explicit USAGE grant on the sequence. SET search_path guards against
-- search-path injection. Mirrors next_big_event_id() / next_small_event_id().
create or replace function next_project_id()
returns text
language sql
security definer
volatile
set search_path = public
as $$
  select 'P-' || lpad(nextval('project_id_seq')::text, 3, '0');
$$;

grant execute on function next_project_id to authenticated;
