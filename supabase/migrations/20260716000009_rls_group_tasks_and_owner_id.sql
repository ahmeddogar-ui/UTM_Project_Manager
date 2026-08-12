-- =============================================================================
-- RLS fix, part 1 of 2: group-assigned tasks + owner_id-based task access.
--
-- This migration is PURELY ADDITIVE. Every change is a new `or` branch on an
-- existing USING clause. A new `or` branch can only ever grant access that was
-- previously denied -- it is structurally incapable of revoking access from
-- anyone. Nothing here writes, alters or deletes a single row.
--
-- The revoking half (honouring `can_see`) is deliberately kept out of this file
-- and lives in 20260716000010. See that migration's header for why.
--
-- ── BUG 1: group-assigned tasks are unusable ────────────────────────────────
--
-- `tasks.owner_group_id` appears in NO RLS policy. The app has written it since
-- 20260705000002 (backfill) and writes it live from `updateTaskOwnerGroup` /
-- `addTask` in lib/store.tsx. But assign a task to a group and its members can
-- neither see nor update it -- the column may as well not exist as far as the
-- security layer is concerned. Meanwhile 20260716000008 already expanded
-- owner_group_id for notifications and calendar, so a member is currently told
-- about a task, gets it on their calendar, clicks through, and finds nothing.
--
-- ── BUG 2: task access is matched on a name string, not an id ───────────────
--
-- Policies compare `tasks.owner = current_person_name()`. Rename a person in
-- the members page and every task they own silently becomes invisible to them,
-- with no error and no trace. `tasks.owner_id` has existed since
-- 20260705000001 and is populated, but no policy reads it.
--
-- The fix ADDS an `owner_id` check rather than REPLACING the name check.
-- Replacing would be a regression: the backfill in 20260705000002 only set
-- owner_id where the free-text name matched exactly one person, deliberately
-- leaving ambiguous and unmatched rows NULL. Those rows still depend on the
-- name path. Keeping both means the id check fixes the rename case while the
-- name check continues to cover rows the backfill could not resolve. The name
-- comparison is the fallback now, not the mechanism.
--
-- ── Recursion safety ────────────────────────────────────────────────────────
--
-- This codebase has three migrations that exist solely to untangle policies
-- that recursed into each other (20260621000002, 20260621000003, 20260622000002).
-- Every one of those cycles came from the same cause: an inline `exists (select
-- ... from <paired owners table>)` in a USING clause, which re-triggers the
-- other table's policy, which queries back.
--
-- This migration introduces no inline subquery on a new table. The group check
-- goes through `is_in_group()` -- a SECURITY DEFINER helper from 20260621000002
-- that reads group_members with RLS bypassed, and is already live in
-- `group_members_select`. `owner_id` / `owner` are plain column comparisons on
-- the row being checked and reference no table at all. There is no new edge in
-- the policy graph, so no new cycle is possible.
--
-- `is_in_group(null)` evaluates to false (the inner `where group_id = null`
-- matches nothing), so tasks with no owning group are unaffected.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- tasks: select
-- Base: 20260622000002. Added: owner_id, owner_group_id.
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
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);

-- ---------------------------------------------------------------------------
-- tasks: update
-- Base: 20260622000002. Added: owner_id, owner_group_id.
--
-- A group member getting UPDATE here is the intended product behaviour, not an
-- overreach: it is exactly the access an individually-assigned owner already
-- has, which is the whole premise of assigning a task to a group.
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
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);

-- ---------------------------------------------------------------------------
-- big_events: select
-- Base: 20260622000001. Added: owner_id + owning-group to the tasks branch.
--
-- 20260622000001 established that having a task assigned to you on an event
-- grants sight of the parent event -- otherwise the task is reachable by id but
-- invisible in the UI. That branch matched on name only. It now also matches on
-- owner_id and on the owning group, so a group-assigned task surfaces its
-- parent event exactly as an individually-assigned one does.
--
-- Querying `tasks` from inside big_events_select does not recurse: tasks_select
-- references event_visibility, event_individual_access, is_task_owner and
-- is_in_group -- never big_events. This subquery on tasks is also not new; it
-- has been live since 20260622000001 and only gains `or` terms here.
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
-- Base: 20260622000001. Added: owner_id + owning-group to the tasks branch.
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
    and (
      t.owner = current_person_name()
      or t.owner_id = current_person_id()
      or is_in_group(t.owner_group_id)
    )
  )
);
