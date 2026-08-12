-- =========================================================================
-- RLS POLICY REWRITE
-- Replaces every existing USING (true) policy with real access control.
--
-- Model:
--   - admin / team_lead: full bypass, see and edit everything.
--   - associate: sees nothing until they are an owner or collaborator
--     on a specific event/project, via individual grant or via being
--     a member of a group that's been granted collaborator access.
--   - owner (relationship): can create/edit/assign any task under the
--     event/project they own.
--   - collaborator (relationship): can see all tasks under the event/
--     project, but can only edit tasks they personally appear in via
--     task_owners / component_task_owners / small_event_owners.
-- =========================================================================

alter table people enable row level security;
alter table groups enable row level security;
alter table group_members enable row level security;
alter table big_events enable row level security;
alter table small_events enable row level security;
alter table component_tasks enable row level security;
alter table tasks enable row level security;
alter table task_owners enable row level security;
alter table component_task_owners enable row level security;
alter table small_event_owners enable row level security;
alter table big_event_owners enable row level security;
alter table projects enable row level security;
alter table project_items enable row level security;
alter table project_owners enable row level security;
alter table project_item_owners enable row level security;
alter table project_resources enable row level security;
alter table resources enable row level security;
alter table event_visibility enable row level security;
alter table event_individual_access enable row level security;
alter table project_visibility enable row level security;
alter table project_individual_access enable row level security;

-- Drop every existing policy on public schema tables before adding
-- the real ones, so this migration is safe to re-run.
do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- =========================================================================
-- PEOPLE
-- =========================================================================
create policy "people_select" on people for select
using (auth.role() = 'authenticated');

create policy "people_insert" on people for insert
with check (is_admin());

create policy "people_update" on people for update
using (is_admin());

create policy "people_delete" on people for delete
using (is_admin());

-- =========================================================================
-- GROUPS
-- =========================================================================
create policy "groups_select" on groups for select
using (auth.role() = 'authenticated');

create policy "groups_insert" on groups for insert
with check (is_team_lead());

create policy "groups_update" on groups for update
using (is_team_lead());

create policy "groups_delete" on groups for delete
using (is_team_lead());

-- =========================================================================
-- GROUP_MEMBERS
-- =========================================================================
create policy "group_members_select" on group_members for select
using (
  is_team_lead()
  or exists (
    select 1 from group_members gm2
    where gm2.group_id = group_members.group_id
    and gm2.person_id = current_person_id()
  )
);

create policy "group_members_insert" on group_members for insert
with check (is_team_lead());

create policy "group_members_update" on group_members for update
using (is_team_lead());

create policy "group_members_delete" on group_members for delete
using (is_team_lead());

-- =========================================================================
-- EVENT_VISIBILITY / EVENT_INDIVIDUAL_ACCESS
-- =========================================================================
create policy "event_visibility_select" on event_visibility for select
using (
  is_team_lead()
  or exists (
    select 1 from group_members
    where group_members.group_id = event_visibility.group_id
    and group_members.person_id = current_person_id()
  )
);

create policy "event_visibility_write" on event_visibility for all
using (is_team_lead())
with check (is_team_lead());

create policy "event_individual_access_select" on event_individual_access for select
using (
  is_team_lead()
  or person_id = current_person_id()
);

create policy "event_individual_access_write" on event_individual_access for all
using (is_team_lead())
with check (is_team_lead());

-- =========================================================================
-- PROJECT_VISIBILITY / PROJECT_INDIVIDUAL_ACCESS
-- =========================================================================
create policy "project_visibility_select" on project_visibility for select
using (
  is_team_lead()
  or exists (
    select 1 from group_members
    where group_members.group_id = project_visibility.group_id
    and group_members.person_id = current_person_id()
  )
);

create policy "project_visibility_write" on project_visibility for all
using (is_team_lead())
with check (is_team_lead());

create policy "project_individual_access_select" on project_individual_access for select
using (
  is_team_lead()
  or person_id = current_person_id()
);

create policy "project_individual_access_write" on project_individual_access for all
using (is_team_lead())
with check (is_team_lead());

-- =========================================================================
-- BIG_EVENTS
-- =========================================================================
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
);

create policy "big_events_insert" on big_events for insert
with check (is_team_lead());

create policy "big_events_update" on big_events for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = big_events.id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

create policy "big_events_delete" on big_events for delete
using (is_team_lead());

-- =========================================================================
-- SMALL_EVENTS
-- =========================================================================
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
);

create policy "small_events_insert" on small_events for insert
with check (is_team_lead());

create policy "small_events_update" on small_events for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = small_events.id
    and eia.event_type = 'small'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

create policy "small_events_delete" on small_events for delete
using (is_team_lead());

-- =========================================================================
-- COMPONENT_TASKS (children of big_events)
-- =========================================================================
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
);

create policy "component_tasks_insert" on component_tasks for insert
with check (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = component_tasks.big_event_id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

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
);

create policy "component_tasks_delete" on component_tasks for delete
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = component_tasks.big_event_id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

-- =========================================================================
-- TASKS (children of big_events or small_events, via event_id)
-- =========================================================================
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
);

create policy "tasks_insert" on tasks for insert
with check (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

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
);

create policy "tasks_delete" on tasks for delete
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

-- =========================================================================
-- TASK_OWNERS / COMPONENT_TASK_OWNERS / SMALL_EVENT_OWNERS / BIG_EVENT_OWNERS
-- =========================================================================
create policy "task_owners_select" on task_owners for select
using (
  is_team_lead()
  or person_id = current_person_id()
  or exists (
    select 1 from tasks t
    join event_individual_access eia on eia.event_id = t.event_id
    where t.id = task_owners.task_id
    and eia.person_id = current_person_id()
  )
);

create policy "task_owners_write" on task_owners for all
using (
  is_team_lead()
  or exists (
    select 1 from tasks t
    join event_individual_access eia on eia.event_id = t.event_id
    where t.id = task_owners.task_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
)
with check (
  is_team_lead()
  or exists (
    select 1 from tasks t
    join event_individual_access eia on eia.event_id = t.event_id
    where t.id = task_owners.task_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

create policy "component_task_owners_select" on component_task_owners for select
using (
  is_team_lead()
  or person_id = current_person_id()
  or exists (
    select 1 from component_tasks ct
    join event_individual_access eia on eia.event_id = ct.big_event_id and eia.event_type = 'big'
    where ct.id = component_task_owners.component_task_id
    and eia.person_id = current_person_id()
  )
);

create policy "component_task_owners_write" on component_task_owners for all
using (
  is_team_lead()
  or exists (
    select 1 from component_tasks ct
    join event_individual_access eia on eia.event_id = ct.big_event_id and eia.event_type = 'big'
    where ct.id = component_task_owners.component_task_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
)
with check (
  is_team_lead()
  or exists (
    select 1 from component_tasks ct
    join event_individual_access eia on eia.event_id = ct.big_event_id and eia.event_type = 'big'
    where ct.id = component_task_owners.component_task_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

create policy "small_event_owners_select" on small_event_owners for select
using (
  is_team_lead()
  or person_id = current_person_id()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = small_event_owners.small_event_id
    and eia.event_type = 'small'
    and eia.person_id = current_person_id()
  )
);

create policy "small_event_owners_write" on small_event_owners for all
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = small_event_owners.small_event_id
    and eia.event_type = 'small'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
)
with check (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = small_event_owners.small_event_id
    and eia.event_type = 'small'
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

create policy "big_event_owners_select" on big_event_owners for select
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = big_event_owners.big_event_id
    and eia.event_type = 'big'
    and eia.person_id = current_person_id()
  )
);

create policy "big_event_owners_write" on big_event_owners for all
using (is_team_lead())
with check (is_team_lead());

-- =========================================================================
-- PROJECTS / PROJECT_ITEMS / PROJECT_OWNERS / PROJECT_ITEM_OWNERS
-- =========================================================================
create policy "projects_select" on projects for select
using (
  is_team_lead()
  or exists (
    select 1 from project_visibility pv
    join group_members gm on gm.group_id = pv.group_id
    where pv.project_id = projects.id
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = projects.id
    and pia.person_id = current_person_id()
  )
);

create policy "projects_insert" on projects for insert
with check (is_team_lead());

create policy "projects_update" on projects for update
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = projects.id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
);

create policy "projects_delete" on projects for delete
using (is_team_lead());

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
  or exists (
    select 1 from project_item_owners pio
    where pio.item_id = project_items.id
    and pio.person_id = current_person_id()
  )
);

create policy "project_items_insert" on project_items for insert
with check (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_items.root_project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
);

create policy "project_items_update" on project_items for update
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_items.root_project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
  or exists (
    select 1 from project_item_owners pio
    where pio.item_id = project_items.id
    and pio.person_id = current_person_id()
  )
);

create policy "project_items_delete" on project_items for delete
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_items.root_project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
);

create policy "project_owners_select" on project_owners for select
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_owners.project_id
    and pia.person_id = current_person_id()
  )
);

create policy "project_owners_write" on project_owners for all
using (is_team_lead())
with check (is_team_lead());

create policy "project_item_owners_select" on project_item_owners for select
using (
  is_team_lead()
  or person_id = current_person_id()
  or exists (
    select 1 from project_items pit
    join project_individual_access pia on pia.project_id = pit.root_project_id
    where pit.id = project_item_owners.item_id
    and pia.person_id = current_person_id()
  )
);

create policy "project_item_owners_write" on project_item_owners for all
using (
  is_team_lead()
  or exists (
    select 1 from project_items pit
    join project_individual_access pia on pia.project_id = pit.root_project_id
    where pit.id = project_item_owners.item_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
)
with check (
  is_team_lead()
  or exists (
    select 1 from project_items pit
    join project_individual_access pia on pia.project_id = pit.root_project_id
    where pit.id = project_item_owners.item_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
);

-- =========================================================================
-- RESOURCES / PROJECT_RESOURCES
-- =========================================================================
create policy "resources_select" on resources for select
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = resources.event_id
    and eia.event_type = resources.event_type
    and eia.person_id = current_person_id()
  )
  or exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = resources.event_id
    and ev.event_type = resources.event_type
    and gm.person_id = current_person_id()
  )
);

create policy "resources_write" on resources for all
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = resources.event_id
    and eia.event_type = resources.event_type
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
)
with check (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = resources.event_id
    and eia.event_type = resources.event_type
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  )
);

create policy "project_resources_select" on project_resources for select
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_resources.project_id
    and pia.person_id = current_person_id()
  )
  or exists (
    select 1 from project_visibility pv
    join group_members gm on gm.group_id = pv.group_id
    where pv.project_id = project_resources.project_id
    and gm.person_id = current_person_id()
  )
);

create policy "project_resources_write" on project_resources for all
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_resources.project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
)
with check (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_resources.project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
);
