-- BUG-004 — access uniqueness was keyed on display name, not identity.
--
-- Production has two people called "Caroline Gombalova" (MBR-015, MBR-016).
-- With the keys below written on person_name:
--
--   event_individual_access   UNIQUE (event_id, person_name)
--   project_individual_access PRIMARY KEY (project_id, person_name)
--   group_members             UNIQUE (group_id, person_name)
--   big_event_owners          UNIQUE (big_event_id, person_name)
--
-- ...the second person of a duplicated name could not be granted access at all:
-- the insert hit a uniqueness violation, and the UI surfaced it as a failed
-- save, or swallowed it entirely via ON CONFLICT DO NOTHING. The QA pass saw
-- this as an event reporting "No owners" when an owner had definitely been
-- added -- the UI was right, the data was wrong.
--
-- The application half of this fix matters more than the database half and
-- landed alongside it. AccessSection resolved ids with
-- `people.find(p => p.name === n)?.id`, which returns the FIRST match -- so
-- identity was already lost in the browser before any write happened. Re-keying
-- the constraints WITHOUT that change would have been worse than the bug:
-- instead of failing loudly on a duplicate, it would have silently granted
-- access to the wrong person of the two. The two halves only make sense
-- together.
--
-- Verified against production before writing this:
--   - 0 rows with a null person_id across all five access tables
--     (42 event_individual_access, 12 project_individual_access, 2 group_members,
--      3 big_event_owners, 6 small_event_owners)
--   - 0 rows would collide under the new person_id-based keys
-- So this re-key neither drops nor merges any existing grant.
--
-- Constraints are dropped by pg_constraint lookup rather than by guessed name.
-- HANDOFF-2 §5 records a bug where a guessed name silently matched nothing and
-- left the old constraint in force -- which here would mean the old name-based
-- uniqueness quietly surviving and the bug appearing unfixed.

do $$
declare
  v_name text;
begin

-- === event_individual_access ================================================
select conname into v_name from pg_constraint
 where conrelid = 'public.event_individual_access'::regclass
   and contype = 'u'
   and pg_get_constraintdef(oid) like '%person_name%';
if v_name is not null then
  execute format('alter table public.event_individual_access drop constraint %I', v_name);
  raise notice 'dropped name-based constraint %', v_name;
end if;

execute $c$ alter table public.event_individual_access
  alter column person_id set not null $c$;

if not exists (select 1 from pg_constraint
                where conrelid = 'public.event_individual_access'::regclass
                  and conname = 'event_individual_access_event_person_key') then
  execute $c$ alter table public.event_individual_access
    add constraint event_individual_access_event_person_key
    unique (event_id, event_type, person_id) $c$;
end if;

-- === project_individual_access ==============================================
-- This one is the PRIMARY KEY, so it is replaced rather than merely dropped.
select conname into v_name from pg_constraint
 where conrelid = 'public.project_individual_access'::regclass
   and contype = 'p';
if v_name is not null then
  execute format('alter table public.project_individual_access drop constraint %I', v_name);
  raise notice 'dropped name-based primary key %', v_name;
end if;

execute $c$ alter table public.project_individual_access
  alter column person_id set not null $c$;

if not exists (select 1 from pg_constraint
                where conrelid = 'public.project_individual_access'::regclass
                  and contype = 'p') then
  execute $c$ alter table public.project_individual_access
    add primary key (project_id, person_id) $c$;
end if;

-- === group_members ==========================================================
select conname into v_name from pg_constraint
 where conrelid = 'public.group_members'::regclass
   and contype = 'u'
   and pg_get_constraintdef(oid) like '%person_name%';
if v_name is not null then
  execute format('alter table public.group_members drop constraint %I', v_name);
  raise notice 'dropped name-based constraint %', v_name;
end if;

if not exists (select 1 from pg_constraint
                where conrelid = 'public.group_members'::regclass
                  and conname = 'group_members_group_person_key') then
  execute $c$ alter table public.group_members
    add constraint group_members_group_person_key
    unique (group_id, person_id) $c$;
end if;

-- === big_event_owners =======================================================
-- Legacy: 20260716000014 unified event owners onto event_individual_access and
-- no policy has ever read this table. Re-keyed anyway rather than left as the
-- one name-keyed table still standing, so nothing reintroduces the pattern by
-- copying it.
select conname into v_name from pg_constraint
 where conrelid = 'public.big_event_owners'::regclass
   and contype = 'u'
   and pg_get_constraintdef(oid) like '%person_name%';
if v_name is not null then
  execute format('alter table public.big_event_owners drop constraint %I', v_name);
  raise notice 'dropped name-based constraint %', v_name;
end if;

if not exists (select 1 from pg_constraint
                where conrelid = 'public.big_event_owners'::regclass
                  and conname = 'big_event_owners_event_person_key') then
  execute $c$ alter table public.big_event_owners
    add constraint big_event_owners_event_person_key
    unique (big_event_id, person_id) $c$;
end if;

end $$;
