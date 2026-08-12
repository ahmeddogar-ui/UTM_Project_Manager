-- =============================================================================
-- Add database sequences for big_event and small_event ID generation.
--
-- Problem: client-side ID generation (existingIds.length + 1) is not safe
-- under concurrent access — two sessions can independently compute the same
-- next ID before either insert reaches Postgres.
--
-- Fix: two Postgres sequences (big_event_id_seq, small_event_id_seq) whose
-- nextval() is atomic by design, and two SECURITY DEFINER functions that
-- format the result into the existing BE-001 / SE-001 style and are callable
-- from the client via supabase.rpc().
--
-- Start values: computed dynamically from the highest existing ID in each
-- table so the sequence never produces a value that collides with a row
-- already in the database.
-- =============================================================================

do $$
declare
  max_big   int;
  max_small int;
begin
  -- Extract the numeric suffix from any existing BE-NNN / SE-NNN rows.
  -- The filter ^BE-[0-9]+$ / ^SE-[0-9]+$ skips any malformed IDs that
  -- would cause the cast to fail.
  select coalesce(max(split_part(id, '-', 2)::int), 0)
  into   max_big
  from   big_events
  where  id ~ '^BE-[0-9]+$';

  select coalesce(max(split_part(id, '-', 2)::int), 0)
  into   max_small
  from   small_events
  where  id ~ '^SE-[0-9]+$';

  execute format('create sequence big_event_id_seq start %s', max_big + 1);
  execute format('create sequence small_event_id_seq start %s', max_small + 1);

  raise notice 'big_event_id_seq   starts at %', max_big + 1;
  raise notice 'small_event_id_seq starts at %', max_small + 1;
end $$;

-- ---------------------------------------------------------------------------
-- RPC-callable functions.
-- SECURITY DEFINER so the authenticated role can call nextval without needing
-- explicit USAGE grants on the sequences.
-- SET search_path prevents search-path injection on SECURITY DEFINER functions.
-- ---------------------------------------------------------------------------

create or replace function next_big_event_id()
returns text
language sql
security definer
volatile
set search_path = public
as $$
  select 'BE-' || lpad(nextval('big_event_id_seq')::text, 3, '0');
$$;

create or replace function next_small_event_id()
returns text
language sql
security definer
volatile
set search_path = public
as $$
  select 'SE-' || lpad(nextval('small_event_id_seq')::text, 3, '0');
$$;
