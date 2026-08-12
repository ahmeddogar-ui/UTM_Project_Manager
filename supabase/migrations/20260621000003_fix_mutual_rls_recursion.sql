-- =============================================================================
-- Fix three two-table mutual-recursion cycles in RLS policies.
--
-- The previous migration fixed the direct self-reference on group_members.
-- This migration fixes three additional cycles where table A's SELECT policy
-- queries table B, and table B's SELECT policy queries table A back.
--
-- CYCLE 1: component_tasks ↔ component_task_owners
--   component_tasks_select   → EXISTS (SELECT ... FROM component_task_owners)
--   component_task_owners_select → EXISTS (SELECT ... FROM component_tasks)
--
-- CYCLE 2: tasks ↔ task_owners
--   tasks_select        → EXISTS (SELECT ... FROM task_owners)
--   task_owners_select  → EXISTS (SELECT ... FROM tasks)
--
-- CYCLE 3: project_items ↔ project_item_owners
--   project_items_select       → EXISTS (SELECT ... FROM project_item_owners)
--   project_item_owners_select → EXISTS (SELECT ... FROM project_items)
--
-- Fix strategy: for each cycle, create a SECURITY DEFINER helper that reads
-- the "owners" side of the pair without triggering RLS, then replace the
-- parent table's SELECT policy to call that helper instead of the bare EXISTS.
-- This breaks the downward leg of each cycle; the upward leg (owners → parent)
-- keeps working because the parent's SELECT policy no longer recurses.
-- SET search_path is required on every SECURITY DEFINER function.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- CYCLE 1 helpers: component_tasks ↔ component_task_owners
-- ---------------------------------------------------------------------------

create or replace function is_component_task_owner(check_task_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from component_task_owners
    where component_task_id = check_task_id
    and person_id = current_person_id()
  );
$$;

drop policy if exists "component_tasks_select" on component_tasks;

create policy "component_tasks_select" on component_tasks for select
using (
  is_team_lead()
  or exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = component_tasks.big_event_id
    and ev.event_type = 'big'
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = component_tasks.big_event_id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
  )
  or is_component_task_owner(component_tasks.id)
);

-- ---------------------------------------------------------------------------
-- CYCLE 2 helpers: tasks ↔ task_owners
-- ---------------------------------------------------------------------------

create or replace function is_task_owner(check_task_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from task_owners
    where task_id = check_task_id
    and person_id = current_person_id()
  );
$$;

drop policy if exists "tasks_select" on tasks;

create policy "tasks_select" on tasks for select
using (
  is_team_lead()
  or exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = tasks.event_id
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
  )
  or is_task_owner(tasks.id)
);

-- ---------------------------------------------------------------------------
-- CYCLE 3 helpers: project_items ↔ project_item_owners
-- ---------------------------------------------------------------------------

create or replace function is_project_item_owner(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from project_item_owners
    where item_id = check_item_id
    and person_id = current_person_id()
  );
$$;

drop policy if exists "project_items_select" on project_items;

create policy "project_items_select" on project_items for select
using (
  is_team_lead()
  or exists (
    select 1 from project_visibility pv
    join group_members gm on gm.group_id = pv.group_id
    where pv.project_id = project_items.root_project_id
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_items.root_project_id
    and pia.person_id = current_person_id()
  )
  or is_project_item_owner(project_items.id)
);
