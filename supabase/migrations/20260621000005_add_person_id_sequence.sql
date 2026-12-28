-- =============================================================================
-- Add a database sequence for people ID generation.
--
-- Existing rows use hand-written kebab-case slugs (jordan-example, test-normal).
-- New rows inserted via the Members UI will use the MBR-NNN format, which
-- cannot collide with any existing slug-style id.
--
-- Start value: 1 (no existing MBR-NNN rows to account for).
-- =============================================================================

create sequence people_id_seq start 1;

-- ---------------------------------------------------------------------------
-- RPC-callable function.
-- SECURITY DEFINER so the authenticated role can call nextval without needing
-- explicit USAGE grants on the sequence.
-- SET search_path prevents search-path injection on SECURITY DEFINER functions.
-- ---------------------------------------------------------------------------

create or replace function next_person_id()
returns text
language sql
security definer
volatile
set search_path = public
as $$
  select 'MBR-' || lpad(nextval('people_id_seq')::text, 3, '0');
$$;
