-- =============================================================================
-- Owners get full control of what they own.
--
-- Until now "owner" meant: edit the entity and the tasks under it. It did NOT
-- mean delete it, and it did NOT mean decide who else can reach it -- both of
-- those were is_team_lead() only. So the person responsible for an event had to
-- ask a team lead to add a collaborator to it, and could not remove it.
--
-- After this migration an owner -- named individually or reached through a
-- group -- can do anything a team lead can do TO THAT ENTITY: edit it, delete
-- it, and manage its owners, collaborators and groups. Team lead remains the
-- gate for creating entities and for touching things you do not own.
--
-- Tasks get the same treatment: the person a task is assigned to may delete it,
-- not merely edit it.
--
-- ── Recursion safety ────────────────────────────────────────────────────────
--
-- "Can this person manage access to X" has to be answered from inside the
-- policies ON the access tables themselves, which is a direct self-reference
-- and would recurse instantly (42P17). Both checks therefore go through
-- SECURITY DEFINER helpers that read with RLS bypassed -- the same technique
-- 20260621000002/000003 used to break the earlier cycles.
--
-- is_event_owner also folds in the null-person_id join from 20260622000004:
-- access rows predating the id backfill match on person_name, and omitting that
-- here would silently deny those owners exactly as the original bug did.
--
-- No data is modified. Policy definitions and two helpers only.
-- =============================================================================


-- ── Helpers ─────────────────────────────────────────────────────────────────

create or replace function is_event_owner(check_event_id text, check_event_type text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select
    exists (
      select 1 from event_individual_access eia
      join people p on (p.id = eia.person_id or p.name = eia.person_name)
      where eia.event_id = check_event_id
        and eia.event_type = check_event_type
        and eia.relationship = 'owner'
        and p.auth_user_id = auth.uid()
    )
    or exists (
      select 1 from event_visibility ev
      join group_members gm on gm.group_id = ev.group_id
      where ev.event_id = check_event_id
        and ev.event_type = check_event_type
        and ev.relationship = 'owner'
        and ev.can_see
        and gm.person_id = current_person_id()
    );
$$;

create or replace function is_project_owner(check_project_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select
    exists (
      select 1 from project_individual_access pia
      join people p on (p.id = pia.person_id or p.name = pia.person_name)
      where pia.project_id = check_project_id
        and pia.relationship = 'owner'
        and p.auth_user_id = auth.uid()
    )
    or exists (
      select 1 from project_visibility pv
      join group_members gm on gm.group_id = pv.group_id
      where pv.project_id = check_project_id
        and pv.relationship = 'owner'
        and pv.can_see
        and gm.person_id = current_person_id()
    );
$$;


-- ── 1. Deleting what you own ────────────────────────────────────────────────
-- base: 20260620000009 (is_team_lead() only for all three).
--
-- These were the sharpest edge of the mismatch: the delete buttons in
-- EventsTable and the projects list are not gated by role at all, so every
-- associate saw a red trash icon on everything visible to them. Clicking it
-- removed the row optimistically, RLS refused the delete without raising an
-- error, and the entity reappeared on the next reload.

drop policy if exists "big_events_delete" on big_events;
create policy "big_events_delete" on big_events for delete
using (is_team_lead() or is_event_owner(big_events.id, 'big'));

drop policy if exists "small_events_delete" on small_events;
create policy "small_events_delete" on small_events for delete
using (is_team_lead() or is_event_owner(small_events.id, 'small'));

drop policy if exists "projects_delete" on projects;
create policy "projects_delete" on projects for delete
using (is_team_lead() or is_project_owner(projects.id));


-- ── 2. Managing access to what you own ──────────────────────────────────────
-- base: 20260620000009 (is_team_lead() only for all four).
--
-- An owner deciding who else works on their event is the whole point of being
-- an owner. Note the asymmetry that remains deliberately: you must already be
-- an owner to grant ownership, so this cannot be used to climb into something
-- you were not already responsible for.

drop policy if exists "event_individual_access_write" on event_individual_access;
create policy "event_individual_access_write" on event_individual_access for all
using (
  is_team_lead()
  or is_event_owner(event_individual_access.event_id, event_individual_access.event_type)
)
with check (
  is_team_lead()
  or is_event_owner(event_individual_access.event_id, event_individual_access.event_type)
);

drop policy if exists "event_visibility_write" on event_visibility;
create policy "event_visibility_write" on event_visibility for all
using (
  is_team_lead()
  or is_event_owner(event_visibility.event_id, event_visibility.event_type)
)
with check (
  is_team_lead()
  or is_event_owner(event_visibility.event_id, event_visibility.event_type)
);

drop policy if exists "project_individual_access_write" on project_individual_access;
create policy "project_individual_access_write" on project_individual_access for all
using (
  is_team_lead()
  or is_project_owner(project_individual_access.project_id)
)
with check (
  is_team_lead()
  or is_project_owner(project_individual_access.project_id)
);

drop policy if exists "project_visibility_write" on project_visibility;
create policy "project_visibility_write" on project_visibility for all
using (
  is_team_lead()
  or is_project_owner(project_visibility.project_id)
)
with check (
  is_team_lead()
  or is_project_owner(project_visibility.project_id)
);


-- ── 3. Tasks ────────────────────────────────────────────────────────────────
-- base: 20260716000013. The assignee could already edit their task; now they
-- can delete it too. Consistent with events and projects: the person
-- responsible for a thing controls it.

drop policy if exists "tasks_delete" on tasks;
create policy "tasks_delete" on tasks for delete
using (
  is_team_lead()
  or can_write_task_parent(tasks.event_id, tasks.project_id)
  or is_task_owner(tasks.id)
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);


-- ── 4. Subproject owners ────────────────────────────────────────────────────
-- base: 20260716000013. project_items_delete granted only to project owners;
-- the person who owns the subproject itself could edit but not remove it.

drop policy if exists "project_items_delete" on project_items;
create policy "project_items_delete" on project_items for delete
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_items.root_project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  )
  or is_project_owner_via_group(project_items.root_project_id)
  or is_project_item_owner(project_items.id)
);
