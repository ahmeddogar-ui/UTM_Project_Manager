-- BUG-005 — tasks could reference parents that do not exist.
--
-- ============================================================================
-- What actually happened, and why the orphans exist
-- ============================================================================
-- Six tasks pointed at events/projects that are gone from the database
-- entirely -- not soft-deleted, absent:
--
--   T-001 "Test Small Task"  -> SE-003          owner Ahmed Testing
--   T-002 "7"                -> SE-003          owner Ahmed Testing
--   T-031 "Test Task"        -> BE-012          owner Test Normal
--   CT-005 "q"               -> BE-011          no owner
--   cceeecce-…  "xxx"        -> P-001           no owner
--   QA_T21_20260719          -> QA_NO_SUCH_EVENT (QA seed)
--
-- The owner confirmed these were deleted through the UI yet survived in the
-- database. That is consistent with when they were created (22 Jun - 12 Jul):
-- soft delete only landed on 16 Jul in 20260716000016. Before it, deleting an
-- event was a hard DELETE, and with no foreign key the child tasks were simply
-- left behind -- invisible in the UI because their parent page no longer
-- existed, but still live rows underneath.
--
-- The current delete path is NOT affected: soft delete puts an event's tasks in
-- the same deleted_batch, and purge_deleted_batch deletes from tasks before the
-- parent tables. This migration makes the guarantee structural rather than
-- dependent on every delete path remembering to do it.
--
-- ============================================================================
-- Why this is not simply "add three foreign keys"
-- ============================================================================
-- QA_REPORT recommends foreign keys on all three parent columns. Two of them
-- cannot take one as the schema stands:
--
--   tasks.event_id   -> big_events.id OR small_events.id. A foreign key
--                       references exactly one table, so no FK can express
--                       this. Enforced with triggers instead.
--   tasks.project_id -> projects.id. Both text. Straightforward FK.
--   tasks.parent_project_item_id (text) -> project_items.id (uuid). Type
--                       mismatch, so it could never have had an FK. Both live
--                       values are valid uuids resolving to an existing item,
--                       so the column can be retyped safely.

do $$
declare
  v_n int;
begin

-- === 1. Remove the orphans (approved by the owner) ==========================
-- Scoped by the same predicate used to find them, so this deletes exactly the
-- rows that have no reachable parent and nothing else.
delete from tasks t
 where (t.event_id is not null
        and not exists (select 1 from big_events b where b.id = t.event_id)
        and not exists (select 1 from small_events s where s.id = t.event_id))
    or (t.project_id is not null
        and not exists (select 1 from projects p where p.id = t.project_id));

get diagnostics v_n = row_count;
raise notice 'deleted % orphaned task(s)', v_n;

-- === 2. project_id: a real foreign key ======================================
-- ON DELETE CASCADE matches what purge_deleted_batch already does by hand.
if not exists (select 1 from pg_constraint where conname = 'tasks_project_id_fkey') then
  execute $c$ alter table public.tasks
    add constraint tasks_project_id_fkey
    foreign key (project_id) references public.projects(id) on delete cascade $c$;
end if;

-- === 3. parent_project_item_id: retype to uuid, then a real foreign key =====
-- Verified before running: both non-null values match the uuid shape and
-- resolve to an existing project_items row, so the cast cannot fail.
if (select data_type from information_schema.columns
     where table_schema = 'public' and table_name = 'tasks'
       and column_name = 'parent_project_item_id') = 'text' then
  execute $c$ alter table public.tasks
    alter column parent_project_item_id type uuid using parent_project_item_id::uuid $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'tasks_parent_project_item_id_fkey') then
  execute $c$ alter table public.tasks
    add constraint tasks_parent_project_item_id_fkey
    foreign key (parent_project_item_id) references public.project_items(id) on delete cascade $c$;
end if;

-- === 4. event_id: trigger-enforced, because no FK can span two tables =======
--
-- Two halves, mirroring what a foreign key would give:
--   a) reject a task naming an event that does not exist  (the FK check)
--   b) clean up children when an event is hard-deleted    (ON DELETE CASCADE)
execute $c$
create or replace function public.tasks_check_event_parent()
returns trigger
language plpgsql
as $fn$
begin
  if new.event_id is null then
    return new;
  end if;
  if not exists (select 1 from big_events   where id = new.event_id)
 and not exists (select 1 from small_events where id = new.event_id) then
    raise exception 'tasks.event_id % matches no big_events or small_events row', new.event_id
      using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$fn$ $c$;

execute $c$ drop trigger if exists tasks_event_parent_exists on public.tasks $c$;
execute $c$
create trigger tasks_event_parent_exists
before insert or update of event_id on public.tasks
for each row execute function public.tasks_check_event_parent() $c$;

-- The cascade half. Fires on hard delete only -- soft delete is an UPDATE and
-- is already handled by the deleted_batch mechanism, which must keep working so
-- that restore can reassemble the set.
execute $c$
create or replace function public.events_cascade_delete_tasks()
returns trigger
language plpgsql
as $fn$
begin
  delete from tasks where event_id = old.id;
  return old;
end;
$fn$ $c$;

execute $c$ drop trigger if exists big_events_cascade_tasks on public.big_events $c$;
execute $c$
create trigger big_events_cascade_tasks
after delete on public.big_events
for each row execute function public.events_cascade_delete_tasks() $c$;

execute $c$ drop trigger if exists small_events_cascade_tasks on public.small_events $c$;
execute $c$
create trigger small_events_cascade_tasks
after delete on public.small_events
for each row execute function public.events_cascade_delete_tasks() $c$;

end $$;
