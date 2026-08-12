-- =============================================================================
-- ⚠ REGRESSION FIX — apply promptly. Restores project-linked task access that
-- 20260716000009/000010 removed.
--
-- ── What happened ───────────────────────────────────────────────────────────
--
-- 20260630000002_unify_tasks_table.sql merged component_tasks and project_items
-- into `tasks`, and rewrote tasks_select / tasks_update to branch on BOTH
-- parents: event-linked tasks (event_id) and project-linked tasks (project_id).
--
-- 20260716000009 rebuilt those two policies from the 20260622000002 text, which
-- predates the unification and knows only about event_id. The project branches
-- were silently dropped. 20260716000010 then carried the same truncated
-- definitions forward.
--
-- Net effect while those two were live: a task with project_id set and event_id
-- null was visible only to is_team_lead(), the task's own assignee, or a member
-- of its owning group. Project owners and project collaborators lost sight of
-- -- and the ability to edit -- every project task not personally assigned to
-- them. Silent in both directions: no error, the rows simply were not returned.
--
-- Admins and team leads short-circuit on is_team_lead() and saw nothing wrong.
--
-- ── What this migration does ────────────────────────────────────────────────
--
-- Rebuilds both policies as the union of:
--   * the event/project branch structure from 20260630000002 (restored), and
--   * the group + owner_id + can_see work from 20260716000009/000010 (kept).
--
-- The project group branch also gains `pv.can_see`, which it never had -- the
-- unification migration predates that fix, so restoring its text verbatim would
-- have reopened the can_see hole on project tasks.
--
-- is_task_owner / owner_id / owner / owner_group_id are hoisted OUT of the
-- parent branches to the top level. In 20260630000002 the assignee checks sat
-- nested inside the event and project arms, so a task with neither parent (an
-- orphan, or one created before a parent was attached) was uneditable even by
-- the person it was assigned to. Ownership of a task does not depend on what it
-- hangs off.
--
-- No data is touched: policy definitions only.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- tasks: select
-- ---------------------------------------------------------------------------
drop policy if exists "tasks_select" on tasks;

create policy "tasks_select" on tasks for select
using (
  is_team_lead()

  -- event-linked
  or (tasks.event_id is not null and (
    exists (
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
  ))

  -- project-linked (restored)
  or (tasks.project_id is not null and (
    exists (
      select 1 from project_individual_access pia
      where pia.project_id = tasks.project_id
      and pia.person_id = current_person_id()
    )
    or exists (
      select 1 from project_visibility pv
      join group_members gm on gm.group_id = pv.group_id
      where pv.project_id = tasks.project_id
      and pv.can_see
      and gm.person_id = current_person_id()
    )
  ))

  -- assignee, regardless of parent
  or is_task_owner(tasks.id)
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);

-- ---------------------------------------------------------------------------
-- tasks: update
-- ---------------------------------------------------------------------------
drop policy if exists "tasks_update" on tasks;

create policy "tasks_update" on tasks for update
using (
  is_team_lead()

  -- owner of the parent event may edit any task under it
  or (tasks.event_id is not null and exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  ))

  -- owner of the parent project may edit any task under it (restored)
  or (tasks.project_id is not null and exists (
    select 1 from project_individual_access pia
    where pia.project_id = tasks.project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  ))

  -- assignee, regardless of parent
  or is_task_owner(tasks.id)
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);
