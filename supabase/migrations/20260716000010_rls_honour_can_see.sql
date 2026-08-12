-- =============================================================================
-- RLS fix, part 2 of 2: make RLS honour `can_see`.
--
-- ⚠ THIS MIGRATION REVOKES ACCESS. It is the only one of the three RLS fixes
-- that takes anything away, which is why it is a separate file from
-- 20260716000009. Run the preview queries at the bottom of this header BEFORE
-- applying it. Nothing here writes, alters or deletes a row -- "revokes" means
-- policy evaluation, not data loss.
--
-- ── The bug ─────────────────────────────────────────────────────────────────
--
-- `event_visibility` and `project_visibility` both carry a `can_see` boolean.
-- Unchecking a group in the permission drawer does NOT delete the row -- see
-- `updateEventVisibility` / `updateProjectVisibility` in lib/store.tsx, which
-- upsert `can_see: false` and keep the row in place.
--
-- But `can_see` appears in no RLS policy. Every group branch reads:
--
--     join group_members gm on gm.group_id = ev.group_id
--
-- ...so the row's mere EXISTENCE is the grant. Unchecking a group in the UI
-- reports success, flips the checkbox, persists `false`, and revokes nothing.
-- The group keeps full read access to the event or project indefinitely.
--
-- That is a silent security failure in the direction that matters: an admin
-- believes they have removed access and they have not.
--
-- ── Why the two tables have different defaults (and why it doesn't matter) ───
--
-- `event_visibility.can_see` defaults to FALSE (20260614231955) while
-- `project_visibility.can_see` defaults to TRUE (20260618035223). That
-- inconsistency would be alarming if any code path relied on the default --
-- a false default plus this fix would revoke every event group at once.
--
-- It does not. Every insert and upsert of these rows in lib/store.tsx passes
-- `can_see` explicitly from the drawer's checkbox state (createSmallEvent,
-- createBigEvent, createProject, updateEventVisibility, updateProjectVisibility).
-- No row is created by letting the default apply. The preview queries below
-- confirm this against real data before you commit to it.
--
-- ── What this does NOT change ───────────────────────────────────────────────
--
-- `event_visibility_select` / `project_visibility_select` are left alone. Those
-- govern who may read the sharing configuration itself, not who may read the
-- content, and the permission drawer needs them to render the umbrella. The
-- grant that leaks is the content grant, and that is what is closed here.
--
-- `component_tasks` and its policies are untouched. That table is dead (no page
-- reads it; big-event "tasks" are `tasks` rows with an event_id) and editing it
-- would widen the blast radius for no behavioural gain.
--
-- ── Recursion safety ────────────────────────────────────────────────────────
--
-- Every change here is `and <table>.can_see` appended to a join that already
-- exists. No new table is referenced by any policy. The policy dependency graph
-- is byte-for-byte identical to before -- only row filtering changes -- so this
-- migration cannot introduce a cycle.
--
-- ── PREVIEW BEFORE APPLYING ─────────────────────────────────────────────────
--
--   select event_id, event_type, group_id from event_visibility where not can_see;
--   select project_id, group_id from project_visibility where not can_see;
--
-- Each returned row is a group that loses access the moment this is applied.
-- Empty result = this migration is a no-op and ships freely. Non-empty = read
-- them first and confirm each one SHOULD have been revoked, because somebody
-- may have been quietly relying on the bug.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- tasks: select
-- Base: 20260716000009. Added: ev.can_see on the group branch.
-- ---------------------------------------------------------------------------
drop policy if exists "tasks_select" on tasks;

create policy "tasks_select" on tasks for select
using (
  is_team_lead()
  or exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = tasks.event_id
    and ev.can_see
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
  )
  or is_task_owner(tasks.id)
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);

-- ---------------------------------------------------------------------------
-- big_events: select
-- Base: 20260716000009. Added: ev.can_see on the group branch.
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
    and ev.can_see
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
    and (
      t.owner = current_person_name()
      or t.owner_id = current_person_id()
      or is_in_group(t.owner_group_id)
    )
  )
  or exists (
    select 1 from component_tasks ct
    where ct.big_event_id = big_events.id
    and ct.owner = current_person_name()
  )
);

-- ---------------------------------------------------------------------------
-- small_events: select
-- Base: 20260716000009. Added: ev.can_see on the group branch.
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
    and ev.can_see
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
    and (
      t.owner = current_person_name()
      or t.owner_id = current_person_id()
      or is_in_group(t.owner_group_id)
    )
  )
);

-- ---------------------------------------------------------------------------
-- projects: select
-- Base: 20260620000009. Added: pv.can_see on the group branch.
-- ---------------------------------------------------------------------------
drop policy if exists "projects_select" on projects;

create policy "projects_select" on projects for select
using (
  is_team_lead()
  or exists (
    select 1 from project_visibility pv
    join group_members gm on gm.group_id = pv.group_id
    where pv.project_id = projects.id
    and pv.can_see
    and gm.person_id = current_person_id()
  )
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = projects.id
    and pia.person_id = current_person_id()
  )
);

-- ---------------------------------------------------------------------------
-- project_items: select
-- Base: 20260621000003. Added: pv.can_see on the group branch.
-- ---------------------------------------------------------------------------
drop policy if exists "project_items_select" on project_items;

create policy "project_items_select" on project_items for select
using (
  is_team_lead()
  or exists (
    select 1 from project_visibility pv
    join group_members gm on gm.group_id = pv.group_id
    where pv.project_id = project_items.root_project_id
    and pv.can_see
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
-- resources: select
-- Base: 20260620000009. Added: ev.can_see on the group branch.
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
    and ev.can_see
    and gm.person_id = current_person_id()
  )
);

-- ---------------------------------------------------------------------------
-- project_resources: select
-- Base: 20260620000009. Added: pv.can_see on the group branch.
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
    and pv.can_see
    and gm.person_id = current_person_id()
  )
);
