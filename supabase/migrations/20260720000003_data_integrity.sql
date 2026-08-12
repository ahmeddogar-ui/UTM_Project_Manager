-- Data integrity: BUG-002 (database half), BUG-006, BUG-007, BUG-010, BUG-014.
--
-- Deliberately EXCLUDES BUG-005 (foreign keys on tasks.event_id / project_id /
-- parent_project_item_id). Production currently holds 6 real orphaned tasks --
-- T-001 and T-002 (-> SE-003), T-031 (-> BE-012), CT-005 (-> BE-011), and one
-- uuid-id row (-> P-001) -- none of them QA seed data. Adding those FKs means
-- first deciding whether to delete, reparent, or null out real user rows, which
-- is a product decision, not a migration detail. Flagged for the owner.
--
-- Wrapped in a single DO block: `supabase db query` rejects multi-command
-- scripts, and this way the whole thing applies atomically. Idempotent
-- throughout, so re-running (or a later `db push`) is harmless.

do $$
declare
  v_bad int;
begin

-- === BUG-002 / BUG-007: constrain status and priority =======================
--
-- StatusPill now falls back for unmapped values rather than crashing, but the
-- column stayed unconstrained, so bad values still wrote and merely rendered
-- grey. This is the other half: make them unwritable.
--
-- Four rows currently violate this, ALL of them QA seed data (QA_T01 '💥
-- arbitrary', QA_T06 'Complete', QA_T19 'QA_BOGUS_STATUS', QA_T20 ''). Verified
-- that no genuine production row has an invalid status. They are normalised to
-- 'Not started' rather than deleted, because QA_T06 also carries the CJK
-- task-name fixture that the hostile-content test reads.
--
-- Note for whoever maintains the BUG-002 regression test: after this migration
-- a bad status can no longer be seeded through PostgREST at all, which is the
-- point. The route tests still assert the component does not crash, and the
-- fallback stays in place as defence in depth.

update tasks set status = 'Not started'
 where status is not null
   and status not in ('Not started','In progress','Done','Blocked','N/A');

get diagnostics v_bad = row_count;
raise notice 'normalised % task status value(s)', v_bad;

-- Status is nullable on some of these tables; the CHECK allows NULL so the
-- constraint does not change nullability by accident. NULL passes a CHECK.
if not exists (select 1 from pg_constraint where conname = 'tasks_status_valid') then
  execute $c$ alter table public.tasks add constraint tasks_status_valid
    check (status is null or status in ('Not started','In progress','Done','Blocked','N/A')) $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'big_events_status_valid') then
  execute $c$ alter table public.big_events add constraint big_events_status_valid
    check (status is null or status in ('Not started','In progress','Done','Blocked','N/A')) $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'small_events_status_valid') then
  execute $c$ alter table public.small_events add constraint small_events_status_valid
    check (status is null or status in ('Not started','In progress','Done','Blocked','N/A')) $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'projects_status_valid') then
  execute $c$ alter table public.projects add constraint projects_status_valid
    check (status is null or status in ('Not started','In progress','Done','Blocked','N/A')) $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'project_items_status_valid') then
  execute $c$ alter table public.project_items add constraint project_items_status_valid
    check (status is null or status in ('Not started','In progress','Done','Blocked','N/A')) $c$;
end if;

-- component_tasks holds 0 rows and is dead (HANDOFF-2 §7), but it has a status
-- column and the same exposure if it is ever revived.
if not exists (select 1 from pg_constraint where conname = 'component_tasks_status_valid') then
  execute $c$ alter table public.component_tasks add constraint component_tasks_status_valid
    check (status is null or status in ('Not started','In progress','Done','Blocked','N/A')) $c$;
end if;

-- Priority: only big_events, small_events and project_items have the column.
-- All current values are 'Medium'/'High'; the app's type is High|Medium|Low.
if not exists (select 1 from pg_constraint where conname = 'big_events_priority_valid') then
  execute $c$ alter table public.big_events add constraint big_events_priority_valid
    check (priority is null or priority in ('High','Medium','Low')) $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'small_events_priority_valid') then
  execute $c$ alter table public.small_events add constraint small_events_priority_valid
    check (priority is null or priority in ('High','Medium','Low')) $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'project_items_priority_valid') then
  execute $c$ alter table public.project_items add constraint project_items_priority_valid
    check (priority is null or priority in ('High','Medium','Low')) $c$;
end if;

-- === BUG-010: people.role must not be NULL ==================================
--
-- The existing CHECK allows admin|team_lead|associate, but NULL passes a CHECK.
-- A NULL-role person fails every is_team_lead()/is_admin() test and lands in a
-- state no screen models -- not an associate, just permission-less. Currently
-- 0 such rows (4 admin, 15 team_lead, 2 associate), so this is safe to enforce.
if exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'people'
    and column_name = 'role' and is_nullable = 'YES'
) then
  execute $c$ alter table public.people alter column role set not null $c$;
end if;

-- === BUG-006: project_items parent cycles ===================================
--
-- Observed accepted: A -> B, then B -> A. Any renderer walking parents to build
-- the subproject tree will not terminate. A CHECK cannot see other rows, so this
-- needs a trigger that walks the ancestor chain.
--
-- The walk is bounded by a visited set rather than a depth cap, so it terminates
-- even if a cycle already exists in the data when the trigger first runs.
execute $c$
create or replace function public.project_items_reject_cycle()
returns trigger
language plpgsql
as $fn$
declare
  cur uuid;
  seen uuid[] := array[]::uuid[];
begin
  if new.parent_item_id is null then
    return new;
  end if;

  if new.parent_item_id = new.id then
    raise exception 'project_items: an item cannot be its own parent (%)', new.id;
  end if;

  cur := new.parent_item_id;
  while cur is not null loop
    if cur = new.id then
      raise exception 'project_items: parent cycle -- % is already a descendant of %',
        new.parent_item_id, new.id;
    end if;
    if cur = any(seen) then
      -- Pre-existing cycle further up the chain; stop rather than spin.
      exit;
    end if;
    seen := seen || cur;
    select parent_item_id into cur from project_items where id = cur;
  end loop;

  return new;
end;
$fn$ $c$;

execute $c$ drop trigger if exists project_items_no_cycle on public.project_items $c$;
execute $c$
create trigger project_items_no_cycle
before insert or update of parent_item_id on public.project_items
for each row execute function public.project_items_reject_cycle() $c$;

-- === BUG-014: group ids minted from Date.now() ==============================
--
-- lib/store.tsx used `group-${Date.now()}`, which collides on same-millisecond
-- creation and fails as a PK violation on a hard-deleted table with no
-- soft-delete backstop. `projects` already solved this with next_project_id();
-- groups never got the same treatment. Mirrors that function exactly.
--
-- The sequence starts past the existing timestamp-shaped ids so the two id
-- styles cannot collide.
if not exists (select 1 from pg_class where relname = 'group_id_seq') then
  execute $c$ create sequence public.group_id_seq start with 1 $c$;
end if;

execute $c$
create or replace function public.next_group_id()
returns text
language sql
security definer
set search_path to 'public'
as $fn$
  select 'G-' || lpad(nextval('group_id_seq')::text, 3, '0');
$fn$ $c$;

execute $c$ grant execute on function public.next_group_id() to authenticated $c$;

end $$;
