-- =============================================================================
-- REVERT for 20260716000009 (group tasks + owner_id) and
--           20260716000010 (honour can_see).
--
-- ⚠ THIS FILE LIVES OUTSIDE supabase/migrations/ ON PURPOSE.
-- `supabase db push` applies everything in migrations/ in filename order. A
-- revert placed there would be applied immediately after the migrations it
-- undoes, silently cancelling them. Run this file by hand, only if needed.
--
-- Restores all eight policies to their exact pre-fix definitions:
--
--   tasks_select              ← 20260622000002
--   tasks_update              ← 20260622000002
--   big_events_select         ← 20260622000001
--   small_events_select       ← 20260622000001
--   projects_select           ← 20260620000009
--   project_items_select      ← 20260621000003
--   resources_select          ← 20260620000009
--   project_resources_select  ← 20260620000009
--
-- Reverting is safe at any time and loses nothing: the two migrations changed
-- policy definitions only, never data, so there is no state to reconcile.
--
-- Note this restores the bugs along with the old behaviour -- group-assigned
-- tasks go back to being invisible, renamed people go back to losing their
-- tasks, and `can_see` goes back to being ignored. It is an escape hatch, not
-- a resting place.
--
-- Wrapped in a transaction so a partial revert is impossible.
--
-- AFTER RUNNING THIS: delete the two rows from the migration ledger, or the
-- CLI will consider them applied and skip them on the next push:
--
--   delete from supabase_migrations.schema_migrations
--   where version in ('20260716000009', '20260716000010');
-- =============================================================================

begin;

-- ---------------------------------------------------------------------------
-- tasks: select ← 20260622000002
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
-- tasks: update ← 20260622000002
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

-- ---------------------------------------------------------------------------
-- big_events: select ← 20260622000001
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

-- ---------------------------------------------------------------------------
-- small_events: select ← 20260622000001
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
-- projects: select ← 20260620000009
-- ---------------------------------------------------------------------------
drop policy if exists "projects_select" on projects;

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

-- ---------------------------------------------------------------------------
-- project_items: select ← 20260621000003
-- ---------------------------------------------------------------------------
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

-- ---------------------------------------------------------------------------
-- resources: select ← 20260620000009
-- ---------------------------------------------------------------------------
drop policy if exists "resources_select" on resources;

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

-- ---------------------------------------------------------------------------
-- project_resources: select ← 20260620000009
-- ---------------------------------------------------------------------------
drop policy if exists "project_resources_select" on project_resources;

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

commit;
