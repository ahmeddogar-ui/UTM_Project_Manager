-- =============================================================================
-- Fix: associates assigned to tasks via tasks.owner / component_tasks.owner
-- cannot see those tasks (or their parent events) because:
--
--   1. The tasks_select / component_tasks_select RLS policies check only the
--      task_owners / component_task_owners join tables. Those tables are never
--      written to by the application — ownership is tracked via the text columns
--      tasks.owner and component_tasks.owner instead.
--
--   2. The small_events_select / big_events_select policies do not check for
--      the existence of tasks assigned to the current user, so the parent event
--      is also invisible to an assigned associate.
--
-- Fix strategy:
--   a. Add current_person_name() — resolves the current user's display name
--      from people.id so RLS can compare against the text owner columns.
--   b. Extend tasks_select and tasks_update with an owner-name check.
--   c. Extend component_tasks_select and component_tasks_update similarly.
--   d. Extend small_events_select and big_events_select so that having any
--      assigned task on the event grants visibility to the parent event itself.
-- =============================================================================

create or replace function current_person_name()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select name from people where id = current_person_id();
$$;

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
  or exists (
    select 1 from task_owners t_o
    where t_o.task_id = tasks.id
    and t_o.person_id = current_person_id()
  )
  or tasks.owner = current_person_name()
);

-- ---------------------------------------------------------------------------
-- tasks: update — assigned user can update their own task (e.g. set status)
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
  or exists (
    select 1 from task_owners t_o
    where t_o.task_id = tasks.id
    and t_o.person_id = current_person_id()
  )
  or tasks.owner = current_person_name()
);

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
  or exists (
    select 1 from component_task_owners cto
    where cto.component_task_id = component_tasks.id
    and cto.person_id = current_person_id()
  )
  or component_tasks.owner = current_person_name()
);

-- ---------------------------------------------------------------------------
-- component_tasks: update — assigned user can update their own component task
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
  or exists (
    select 1 from component_task_owners cto
    where cto.component_task_id = component_tasks.id
    and cto.person_id = current_person_id()
  )
  or component_tasks.owner = current_person_name()
);

-- ---------------------------------------------------------------------------
-- small_events: select — visible if user has any task assigned on the event
-- ---------------------------------------------------------------------------
drop policy if exists "small_events_select" on small_events;

create policy "small_events_select" on small_events for select
using (
  is_team_lead()
  or exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = small_events.id
    and ev.event_type = 'small'
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = small_events.id
    and eia.event_type = 'small'
    and eia.person_id = current_person_id()
  )
  or exists (
    select 1 from small_event_owners seo
    where seo.small_event_id = small_events.id
    and seo.person_id = current_person_id()
  )
  or exists (
    select 1 from tasks t
    where t.event_id = small_events.id
    and t.owner = current_person_name()
  )
);

-- ---------------------------------------------------------------------------
-- big_events: select — visible if user has any task assigned on the event
-- ---------------------------------------------------------------------------
drop policy if exists "big_events_select" on big_events;

create policy "big_events_select" on big_events for select
using (
  is_team_lead()
  or exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = big_events.id
    and ev.event_type = 'big'
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = big_events.id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
  )
  or exists (
    select 1 from component_tasks ct
    join component_task_owners cto on cto.component_task_id = ct.id
    where ct.big_event_id = big_events.id
    and cto.person_id = current_person_id()
  )
  or exists (
    select 1 from tasks t
    where t.event_id = big_events.id
    and t.owner = current_person_name()
  )
  or exists (
    select 1 from component_tasks ct
    where ct.big_event_id = big_events.id
    and ct.owner = current_person_name()
  )
);
