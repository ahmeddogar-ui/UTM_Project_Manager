-- =============================================================================
-- Fix: 20260622000001 re-introduced inline subqueries into four policies that
-- 20260621000003 had already fixed with SECURITY DEFINER helpers, recreating
-- the same mutual-recursion cycles.
--
-- Broken by 20260622000001:
--   component_tasks_select   -- inline component_task_owners EXISTS
--   component_tasks_update   -- inline component_task_owners EXISTS
--   tasks_select             -- inline task_owners EXISTS
--   tasks_update             -- inline task_owners EXISTS
--
-- Cycles (confirmed by "infinite recursion detected" at runtime):
--   component_tasks_select/update  ↔  component_task_owners_select
--   tasks_select/update            ↔  task_owners_select
--
-- Fix: replace the inline EXISTS with the SECURITY DEFINER helpers already
-- defined in 20260621000003 (is_component_task_owner, is_task_owner).
-- The current_person_name() owner check added in 20260622000001 is preserved.
--
-- Not touched (confirmed clean):
--   component_tasks_insert / _delete  -- EIA only, no cycle
--   tasks_insert / _delete            -- EIA only, no cycle
--   project_items write policies      -- chain already terminates via
--                                        is_project_item_owner() SECURITY DEFINER
-- =============================================================================

-- ---------------------------------------------------------------------------
-- component_tasks: select
-- ---------------------------------------------------------------------------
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
  or component_tasks.owner = current_person_name()
);

-- ---------------------------------------------------------------------------
-- component_tasks: update
-- ---------------------------------------------------------------------------
drop policy if exists "component_tasks_update" on component_tasks;

create policy "component_tasks_update" on component_tasks for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = component_tasks.big_event_id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
  or is_component_task_owner(component_tasks.id)
  or component_tasks.owner = current_person_name()
);

-- ---------------------------------------------------------------------------
-- tasks: select
-- ---------------------------------------------------------------------------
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
  or tasks.owner = current_person_name()
);

-- ---------------------------------------------------------------------------
-- tasks: update
-- ---------------------------------------------------------------------------
drop policy if exists "tasks_update" on tasks;

create policy "tasks_update" on tasks for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
  or is_task_owner(tasks.id)
  or tasks.owner = current_person_name()
);
