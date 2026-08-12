-- BUG-003 — remove every name-based branch from the access policies.
--
-- Two people sharing a display name get each other's data. `MBR-015` and
-- `MBR-016` are both "Caroline Gombalova"; acting as MBR-016 demoted to
-- associate, `T-029` (owner_id = MBR-015) returned 1 row on SELECT and 1 row on
-- UPDATE. Proof: tests/qa-sql/probe-name-collision.sql.
--
-- The session that fixed "task permissions match a name, not an id" ADDED the
-- owner_id branch but LEFT the owner-name branch in place, so the original bug
-- survived behind a working one. It is dormant today only because all 18
-- accounts are admin or team_lead and is_team_lead() short-circuits first.
--
-- SCOPE: 10 policies, in two patterns. HANDOFF-3 §4 documents six and
-- QA_REPORT eight; both miss the two component_tasks policies. The list below
-- comes from pg_policies on production, not from the migration history:
--
--   A. `owner = current_person_name()`      7 policies
--      tasks_select, tasks_update, tasks_delete, big_events_select,
--      small_events_select, component_tasks_select, component_tasks_update
--   B. `p.name = <table>.person_name` join  3 policies
--      big_events_update, small_events_update, projects_update
--
-- Verified safe before writing this, against production:
--   - 50 of 50 tasks with an owner also have owner_id  -> pattern A grants
--     nothing that the owner_id branch does not already grant.
--   - 0 rows in event_individual_access or project_individual_access have a
--     null person_id -> pattern B's name half is load-bearing for no one.
-- So this revokes no legitimate access. That check is the whole reason this is
-- safe to do in one migration; HANDOFF-2 §6 documents a production regression
-- from rewriting policies without it. Parity is asserted either side of the
-- change by tests/qa-sql/probe-access-parity.sql.
--
-- Each policy below is reproduced from its LIVE definition (pg_policies, not
-- the migration files -- see HANDOFF-2 §6) with only the name branch removed.
-- Everything else -- group branches, can_see, deleted_at, the dead
-- is_task_owner()/is_component_task_owner() calls (BUG-013) -- is left exactly
-- as it was. Removing dead code is a separate change with a separate risk
-- profile and does not belong in a policy rewrite.
--
-- Wrapped in a single DO block for two reasons: `supabase db query` rejects
-- multi-command scripts ("cannot insert multiple commands into a prepared
-- statement"), and a DO block is one statement, so this applies atomically --
-- a failure part-way cannot leave the policy set half-rewritten.

do $$
begin

-- === Pattern A: tasks =======================================================

execute $p$ drop policy if exists tasks_select on public.tasks $p$;
execute $p$
create policy tasks_select on public.tasks
for select using (
  (deleted_at is null) and (
    is_team_lead()
    or ((event_id is not null) and (
      (exists (
        select 1 from event_visibility ev
          join group_members gm on (gm.group_id = ev.group_id)
        where ev.event_id = tasks.event_id and ev.can_see
          and gm.person_id = current_person_id()))
      or (exists (
        select 1 from event_individual_access eia
        where eia.event_id = tasks.event_id
          and eia.person_id = current_person_id()))))
    or ((project_id is not null) and (
      (exists (
        select 1 from project_individual_access pia
        where pia.project_id = tasks.project_id
          and pia.person_id = current_person_id()))
      or (exists (
        select 1 from project_visibility pv
          join group_members gm on (gm.group_id = pv.group_id)
        where pv.project_id = tasks.project_id and pv.can_see
          and gm.person_id = current_person_id()))))
    or is_task_owner(id)
    or (owner_id = current_person_id())
    or is_in_group(owner_group_id)
  )
) $p$;

execute $p$ drop policy if exists tasks_update on public.tasks $p$;
execute $p$
create policy tasks_update on public.tasks
for update using (
  is_team_lead()
  or can_write_task_parent(event_id, project_id)
  or is_task_owner(id)
  or (owner_id = current_person_id())
  or is_in_group(owner_group_id)
) $p$;

execute $p$ drop policy if exists tasks_delete on public.tasks $p$;
execute $p$
create policy tasks_delete on public.tasks
for delete using (
  is_team_lead()
  or can_write_task_parent(event_id, project_id)
  or is_task_owner(id)
  or (owner_id = current_person_id())
  or is_in_group(owner_group_id)
) $p$;

-- === Pattern A: events ======================================================

-- The trailing component_tasks branch is dropped outright rather than rekeyed:
-- component_tasks has no owner_id column, so `ct.owner = current_person_name()`
-- was its only individual-owner path and there is nothing to rewrite it to. The
-- table holds 0 rows and nothing in the app writes it (HANDOFF-2 §7 lists it as
-- dead), so this grants and revokes nothing today. Anyone reviving that table
-- needs an owner_id column and a new branch here.
execute $p$ drop policy if exists big_events_select on public.big_events $p$;
execute $p$
create policy big_events_select on public.big_events
for select using (
  (deleted_at is null) and (
    is_team_lead()
    or (exists (
      select 1 from event_visibility ev
        join group_members gm on (gm.group_id = ev.group_id)
      where ev.event_id = big_events.id and ev.event_type = 'big' and ev.can_see
        and gm.person_id = current_person_id()))
    or (exists (
      select 1 from event_individual_access eia
      where eia.event_id = big_events.id and eia.event_type = 'big'
        and eia.person_id = current_person_id()))
    or (exists (
      select 1 from component_tasks ct
        join component_task_owners cto on (cto.component_task_id = ct.id)
      where ct.big_event_id = big_events.id
        and cto.person_id = current_person_id()))
    or (exists (
      select 1 from tasks t
      where t.event_id = big_events.id
        and ((t.owner_id = current_person_id()) or is_in_group(t.owner_group_id))))
  )
) $p$;

execute $p$ drop policy if exists small_events_select on public.small_events $p$;
execute $p$
create policy small_events_select on public.small_events
for select using (
  (deleted_at is null) and (
    is_team_lead()
    or (exists (
      select 1 from event_visibility ev
        join group_members gm on (gm.group_id = ev.group_id)
      where ev.event_id = small_events.id and ev.event_type = 'small' and ev.can_see
        and gm.person_id = current_person_id()))
    or (exists (
      select 1 from event_individual_access eia
      where eia.event_id = small_events.id and eia.event_type = 'small'
        and eia.person_id = current_person_id()))
    or (exists (
      select 1 from small_event_owners seo
      where seo.small_event_id = small_events.id
        and seo.person_id = current_person_id()))
    or (exists (
      select 1 from tasks t
      where t.event_id = small_events.id
        and ((t.owner_id = current_person_id()) or is_in_group(t.owner_group_id))))
  )
) $p$;

-- === Pattern A: component_tasks (dead table, fixed for consistency) =========

execute $p$ drop policy if exists component_tasks_select on public.component_tasks $p$;
execute $p$
create policy component_tasks_select on public.component_tasks
for select using (
  is_team_lead()
  or (exists (
    select 1 from event_visibility ev
      join group_members gm on (gm.group_id = ev.group_id)
    where ev.event_id = component_tasks.big_event_id and ev.event_type = 'big'
      and gm.person_id = current_person_id()))
  or (exists (
    select 1 from event_individual_access eia
    where eia.event_id = component_tasks.big_event_id and eia.event_type = 'big'
      and eia.person_id = current_person_id()))
  or is_component_task_owner(id)
) $p$;

execute $p$ drop policy if exists component_tasks_update on public.component_tasks $p$;
execute $p$
create policy component_tasks_update on public.component_tasks
for update using (
  is_team_lead()
  or (exists (
    select 1 from event_individual_access eia
    where eia.event_id = component_tasks.big_event_id and eia.event_type = 'big'
      and eia.person_id = current_person_id() and eia.relationship = 'owner'))
  or is_component_task_owner(id)
) $p$;

-- === Pattern B: the p.name join in the three _update policies ===============

execute $p$ drop policy if exists big_events_update on public.big_events $p$;
execute $p$
create policy big_events_update on public.big_events
for update using (
  is_team_lead()
  or (exists (
    select 1 from event_individual_access eia
      join people p on (p.id = eia.person_id)
    where eia.event_id = big_events.id and eia.event_type = 'big'
      and eia.relationship = 'owner' and p.auth_user_id = auth.uid()))
  or is_event_owner_via_group(id, 'big')
) $p$;

execute $p$ drop policy if exists small_events_update on public.small_events $p$;
execute $p$
create policy small_events_update on public.small_events
for update using (
  is_team_lead()
  or (exists (
    select 1 from event_individual_access eia
      join people p on (p.id = eia.person_id)
    where eia.event_id = small_events.id and eia.event_type = 'small'
      and eia.relationship = 'owner' and p.auth_user_id = auth.uid()))
  or is_event_owner_via_group(id, 'small')
) $p$;

execute $p$ drop policy if exists projects_update on public.projects $p$;
execute $p$
create policy projects_update on public.projects
for update using (
  is_team_lead()
  or (exists (
    select 1 from project_individual_access pia
      join people p on (p.id = pia.person_id)
    where pia.project_id = projects.id
      and pia.relationship = 'owner' and p.auth_user_id = auth.uid()))
  or is_project_owner_via_group(id)
) $p$;

end $$;
