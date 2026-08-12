-- =============================================================================
-- Subprojects get the project permission model.
--
-- Until now a subproject was a second-class thing. It had owners, but "owner"
-- meant much less than it does on a project:
--
--   | on a project          | owner can | on a subproject | owner could |
--   |-----------------------|-----------|-----------------|-------------|
--   | edit it               | yes       |                 | yes         |
--   | delete it             | yes       |                 | yes         |
--   | manage its access     | yes       |                 | NO          |
--   | create children in it | yes       |                 | NO          |
--   | write tasks under it  | yes       |                 | NO          |
--   | have collaborators    | yes       |                 | NO          |
--   | pass control to       |           |                 |             |
--   |   its descendants     | yes       |                 | NO          |
--
-- Every "NO" above is a policy that consulted only the ROOT project. So an
-- associate who owned a subproject could rename it and delete it, but could not
-- add an owner to it, could not create a sub-subproject inside it, and could
-- not add a single task to it -- while a project owner could do all three to a
-- project. That is not a smaller grant, it is an incoherent one.
--
-- This migration makes "owner of a subproject" mean exactly what "owner of a
-- project" means, one level down, and adds the collaborator role that
-- subprojects never had.
--
-- ── The three ideas ─────────────────────────────────────────────────────────
--
-- 1. project_item_owners becomes an ACCESS table, not an owner table.
--    It already holds person rows and group rows side by side; it gains a
--    `relationship` column ('owner' | 'collaborator') exactly like
--    project_individual_access and project_visibility. Existing rows default to
--    'owner', so nothing anyone holds today changes.
--
-- 2. Access flows DOWN the item tree.
--    Owning a subproject grants control of everything nested beneath it, at any
--    depth -- which is what owning a project has always meant. The helpers walk
--    the parent chain rather than looking at one row. project_items_no_cycle
--    (20260720000003) guarantees that chain is acyclic, so the walk terminates.
--
-- 3. A subproject grant is ADDITIVE, never subtractive.
--    Everyone who can see a project still sees every subproject under it --
--    that branch of project_items_select is untouched. A subproject grant only
--    ever ADDS someone: it can reach a person with no access to the parent
--    project at all, who then sees that subproject, its tasks and its
--    descendants, but NOT the project's own tasks and NOT its sibling
--    subprojects. They also gain sight of the parent project row itself, so the
--    subproject is reachable by navigation rather than only by URL -- the same
--    courtesy tasks_select already extends to the parent of an assigned task.
--
-- ── What this does not change ───────────────────────────────────────────────
--
-- Creating a top-level project still requires a team lead. Ownership is about
-- things that already exist; that is unchanged, and a subproject owner still
-- cannot create a new PROJECT.
-- =============================================================================


-- ── 1. Schema ───────────────────────────────────────────────────────────────

-- The role column. NOT NULL DEFAULT 'owner' is what makes this migration
-- non-breaking: every row that exists today is an owner row and stays one.
alter table public.project_item_owners
  add column if not exists relationship text not null default 'owner';

alter table public.project_item_owners
  drop constraint if exists project_item_owners_relationship_check;
alter table public.project_item_owners
  add constraint project_item_owners_relationship_check
  check (relationship in ('owner', 'collaborator'));

create index if not exists project_item_owners_item_idx
  on public.project_item_owners (item_id);

-- Parity item: a project has a free-text "where is this up to" line and a
-- subproject did not, so the subprojects table on a project page had a
-- Current Milestone column that could only ever render an em-dash.
alter table public.project_items
  add column if not exists current_milestone text;

-- Parity item: resources. entity_type gained a fourth value. The constraint was
-- declared inline in 20260630000003, so it carries a generated name -- looked up
-- rather than guessed, because dropping the wrong constraint here would silently
-- remove the check entirely.
do $$
declare
  v_name text;
begin
  select conname into v_name
  from pg_constraint
  where conrelid = 'public.unified_resources'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) ilike '%entity_type%';

  if v_name is not null then
    execute format('alter table public.unified_resources drop constraint %I', v_name);
  end if;
end $$;

alter table public.unified_resources
  add constraint unified_resources_entity_type_check
  check (entity_type in ('big_event', 'small_event', 'project', 'subproject'));


-- ── 2. Helpers ──────────────────────────────────────────────────────────────
-- All SECURITY DEFINER, so a policy on project_items or project_item_owners may
-- call one that reads those same tables without tripping 42P17 -- the pattern
-- established in 20260621000003 and relied on ever since.

-- An item and every ancestor above it, nearest first. This is the whole of the
-- "control flows down the tree" idea; every helper below is a filter over it.
create or replace function project_item_lineage(check_item_id uuid)
returns table (item_id uuid)
language sql
security definer
stable
set search_path = public
as $$
  with recursive lineage as (
    select pi.id, pi.parent_item_id
    from project_items pi
    where pi.id = check_item_id
    union all
    select parent.id, parent.parent_item_id
    from project_items parent
    join lineage l on parent.id = l.parent_item_id
  )
  select lineage.id from lineage;
$$;

-- Rebuilt twice over: it now filters on relationship (so a collaborator is not
-- mistaken for an owner) and walks the lineage (so owning a parent subproject
-- owns its children). Signature unchanged, so existing callers -- including
-- can_delete_entity's subproject branch (20260716000016) -- inherit both.
create or replace function is_project_item_owner(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select check_item_id is not null and exists (
    select 1
    from project_item_lineage(check_item_id) anc
    join project_item_owners pio on pio.item_id = anc.item_id
    left join group_members gm on gm.group_id = pio.group_id
    where pio.relationship = 'owner'
      and (pio.person_id = current_person_id() or gm.person_id = current_person_id())
  );
$$;

-- Either role, at any level of the lineage. This is what a subproject grant
-- buys someone who has no access to the parent project.
create or replace function can_see_project_item(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select check_item_id is not null and exists (
    select 1
    from project_item_lineage(check_item_id) anc
    join project_item_owners pio on pio.item_id = anc.item_id
    left join group_members gm on gm.group_id = pio.group_id
    where pio.person_id = current_person_id() or gm.person_id = current_person_id()
  );
$$;

-- "May I change this subproject, its access, its children and its tasks?"
-- One place, so the five policies that ask it cannot drift apart. An owner of
-- the root project keeps the authority they already had over everything in it.
create or replace function can_write_project_item(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select check_item_id is not null and (
    is_project_item_owner(check_item_id)
    or exists (
      select 1 from project_items pi
      where pi.id = check_item_id
        and (
          exists (
            select 1 from project_individual_access pia
            where pia.project_id = pi.root_project_id
              and pia.person_id = current_person_id()
              and pia.relationship = 'owner'
          )
          or is_project_owner_via_group(pi.root_project_id)
        )
    )
  );
$$;

-- Does an item-level grant anywhere under this project reach me? Only used to
-- let the parent project's NAME through, so a subproject shared with an
-- outsider is reachable by navigating rather than only by pasting a URL.
-- Checks direct grants only: a grant on a descendant is itself a direct grant
-- on some item under the same root, so walking the lineage here would find
-- nothing new at real cost.
create or replace function has_project_item_access(check_project_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from project_items pi
    join project_item_owners pio on pio.item_id = pi.id
    left join group_members gm on gm.group_id = pio.group_id
    where pi.root_project_id = check_project_id
      and pi.deleted_at is null
      and (pio.person_id = current_person_id() or gm.person_id = current_person_id())
  );
$$;


-- ── 3. project_items ────────────────────────────────────────────────────────

-- base: 20260716000016. The three project-level branches are preserved verbatim
-- -- anyone who can see the project still sees every item in it. The final
-- branch widens from is_project_item_owner to can_see_project_item, which is
-- what admits a subproject collaborator and anyone granted an ancestor.
drop policy if exists "project_items_select" on project_items;
create policy "project_items_select" on project_items for select
using (
  project_items.deleted_at is null
  and (
    is_team_lead()
    or exists (
      select 1 from project_visibility pv
      join group_members gm on gm.group_id = pv.group_id
      where pv.project_id = project_items.root_project_id and pv.can_see
        and gm.person_id = current_person_id()
    )
    or exists (
      select 1 from project_individual_access pia
      where pia.project_id = project_items.root_project_id
        and pia.person_id = current_person_id()
    )
    or can_see_project_item(project_items.id)
  )
);

-- base: 20260716000013. New final branch: an owner of the parent subproject may
-- create a child inside it. This is the gap that made "owner" hollow -- you
-- could rename and delete a subproject but not put anything in it.
--
-- parent_item_id is null for a subproject created directly under the project,
-- and can_write_project_item(null) is false, so the top level still requires
-- project ownership. Exactly as before.
drop policy if exists "project_items_insert" on project_items;
create policy "project_items_insert" on project_items for insert
with check (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    where pia.project_id = project_items.root_project_id
      and pia.person_id = current_person_id()
      and pia.relationship = 'owner'
  )
  or is_project_owner_via_group(project_items.root_project_id)
  or can_write_project_item(project_items.parent_item_id)
);

-- base: 20260716000013. Collapsed into can_write_project_item, which resolves
-- the same three sources plus ancestor ownership.
drop policy if exists "project_items_update" on project_items;
create policy "project_items_update" on project_items for update
using (
  is_team_lead()
  or can_write_project_item(project_items.id)
);

-- base: 20260716000015, which had already granted delete to an item's own
-- owner. Ancestor owners join them.
drop policy if exists "project_items_delete" on project_items;
create policy "project_items_delete" on project_items for delete
using (
  is_team_lead()
  or can_write_project_item(project_items.id)
);


-- ── 4. project_item_owners ──────────────────────────────────────────────────
-- base: 20260716000013.

-- Anyone who can see the item can read who it is shared with. Necessary and
-- sufficient: the access chips on the detail page are unrenderable otherwise,
-- and every person named here is already visible on the people roster.
drop policy if exists "project_item_owners_select" on project_item_owners;
create policy "project_item_owners_select" on project_item_owners for select
using (
  is_team_lead()
  or person_id = current_person_id()
  or is_in_group(project_item_owners.group_id)
  or can_see_project_item(project_item_owners.item_id)
  or exists (
    select 1 from project_items pit
    join project_individual_access pia on pia.project_id = pit.root_project_id
    where pit.id = project_item_owners.item_id
      and pia.person_id = current_person_id()
  )
  or exists (
    select 1 from project_items pit
    where pit.id = project_item_owners.item_id
      and is_project_owner_via_group(pit.root_project_id)
  )
);

-- The change that gives "owner" its meaning: an owner of a subproject may now
-- manage that subproject's own access list, the way a project owner manages a
-- project's. Previously this was root-project owners only, so the person put in
-- charge of a subproject could not hand it to anybody.
drop policy if exists "project_item_owners_write" on project_item_owners;
create policy "project_item_owners_write" on project_item_owners for all
using (
  is_team_lead()
  or can_write_project_item(project_item_owners.item_id)
)
with check (
  is_team_lead()
  or can_write_project_item(project_item_owners.item_id)
);


-- ── 5. tasks ────────────────────────────────────────────────────────────────
-- base: 20260720000002 for select, 20260716000013 for the write trio.
--
-- A task inside a subproject carries parent_project_item_id. Every task policy
-- resolved its parent through can_write_task_parent(event_id, project_id),
-- which knows about events and ROOT projects and nothing else -- so a
-- subproject owner could not add a task to their own subproject, could not edit
-- one, and could not delete one. The new branch closes that, and it is the same
-- helper the item policies use, so "owner" means one thing throughout.

create or replace function can_write_task_parent_item(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select can_write_project_item(check_item_id);
$$;

drop policy if exists tasks_select on public.tasks;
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
    or can_see_project_item(tasks.parent_project_item_id)
    or is_task_owner(id)
    or (owner_id = current_person_id())
    or is_in_group(owner_group_id)
  )
);

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
for insert with check (
  is_team_lead()
  or can_write_task_parent(tasks.event_id, tasks.project_id)
  or can_write_task_parent_item(tasks.parent_project_item_id)
);

drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks
for update using (
  is_team_lead()
  or can_write_task_parent(event_id, project_id)
  or can_write_task_parent_item(parent_project_item_id)
  or is_task_owner(id)
  or (owner_id = current_person_id())
  or is_in_group(owner_group_id)
);

drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
for delete using (
  is_team_lead()
  or can_write_task_parent(event_id, project_id)
  or can_write_task_parent_item(parent_project_item_id)
  or is_task_owner(id)
  or (owner_id = current_person_id())
  or is_in_group(owner_group_id)
);


-- ── 6. projects ─────────────────────────────────────────────────────────────
-- base: 20260716000016.
--
-- Sight of the parent, and nothing more. This admits the project ROW -- its
-- name, so the breadcrumb and the projects list have something to render -- to
-- someone whose only grant is on a subproject inside it. It grants nothing
-- else: projects_update is untouched, the project's own tasks stay invisible
-- (tasks_select still wants a project-level row), and sibling subprojects stay
-- invisible (project_items_select is per item).
--
-- Precedent: tasks_select has always let an assignee see the parent event of a
-- task assigned to them, for the same reason -- an unreachable parent makes the
-- thing you were given unreachable too.
drop policy if exists "projects_select" on projects;
create policy "projects_select" on projects for select
using (
  projects.deleted_at is null
  and (
    is_team_lead()
    or exists (
      select 1 from project_visibility pv
      join group_members gm on gm.group_id = pv.group_id
      where pv.project_id = projects.id and pv.can_see
        and gm.person_id = current_person_id()
    )
    or exists (
      select 1 from project_individual_access pia
      where pia.project_id = projects.id and pia.person_id = current_person_id()
    )
    or has_project_item_access(projects.id)
  )
);


-- ── 7. unified_resources ────────────────────────────────────────────────────
-- base: 20260630000003, plus a fourth entity type.
--
-- entity_id for a subproject is the item's uuid as text, matching how
-- soft_delete_entity and get_creation_recipients already address items.

drop policy if exists "unified_resources_select" on public.unified_resources;
create policy "unified_resources_select" on public.unified_resources
for select using (
  is_team_lead()

  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and (
      exists (
        select 1 from event_individual_access eia
        where eia.event_id   = unified_resources.entity_id
          and eia.event_type = case
                                 when unified_resources.entity_type = 'big_event' then 'big'
                                 else 'small'
                               end
          and eia.person_id  = current_person_id()
      )
      or exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id   = unified_resources.entity_id
          and ev.event_type = case
                                when unified_resources.entity_type = 'big_event' then 'big'
                                else 'small'
                              end
          and gm.person_id  = current_person_id()
      )
    )
  )

  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id  = current_person_id()
      )
      or exists (
        select 1 from project_visibility pv
        join group_members gm on gm.group_id = pv.group_id
        where pv.project_id = unified_resources.entity_id
          and gm.person_id  = current_person_id()
      )
    )
  )

  -- A subproject's resources follow the subproject: anyone who can see the item
  -- can see them, which includes everyone who can see the parent project.
  or (
    unified_resources.entity_type = 'subproject'
    and exists (
      select 1 from project_items pi
      where pi.id::text = unified_resources.entity_id
        and (
          can_see_project_item(pi.id)
          or exists (
            select 1 from project_individual_access pia
            where pia.project_id = pi.root_project_id
              and pia.person_id = current_person_id()
          )
          or exists (
            select 1 from project_visibility pv
            join group_members gm on gm.group_id = pv.group_id
            where pv.project_id = pi.root_project_id and pv.can_see
              and gm.person_id = current_person_id()
          )
        )
    )
  )
);

-- base: 20260716000013, NOT 20260630000003. That distinction matters: the 13
-- version added the `is_event_owner_via_group` / `is_project_owner_via_group`
-- branches, so ownership held through a group carries the right to manage
-- resources. Rebuilding this policy from the original file -- which the first
-- draft of this migration did -- would silently have revoked that from every
-- group owner, with no error and no visible symptom until somebody tried to
-- attach a link. Both branches are preserved verbatim below.
drop policy if exists "unified_resources_write" on public.unified_resources;
create policy "unified_resources_write" on public.unified_resources
for all
using (
  is_team_lead()

  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and (
      exists (
        select 1 from event_individual_access eia
        where eia.event_id = unified_resources.entity_id
          and eia.event_type = case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
          and eia.person_id = current_person_id()
          and eia.relationship = 'owner'
      )
      or is_event_owner_via_group(
           unified_resources.entity_id,
           case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
         )
    )
  )

  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id = current_person_id()
          and pia.relationship = 'owner'
      )
      or is_project_owner_via_group(unified_resources.entity_id)
    )
  )

  -- Owner-only, matching the branches above: a collaborator may read resources
  -- and may not touch them. can_write_project_item already resolves ownership
  -- held through a group, and through an ancestor subproject.
  or (
    unified_resources.entity_type = 'subproject'
    and exists (
      select 1 from project_items pi
      where pi.id::text = unified_resources.entity_id
        and can_write_project_item(pi.id)
    )
  )
)
with check (
  is_team_lead()

  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and (
      exists (
        select 1 from event_individual_access eia
        where eia.event_id = unified_resources.entity_id
          and eia.event_type = case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
          and eia.person_id = current_person_id()
          and eia.relationship = 'owner'
      )
      or is_event_owner_via_group(
           unified_resources.entity_id,
           case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
         )
    )
  )

  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id = current_person_id()
          and pia.relationship = 'owner'
      )
      or is_project_owner_via_group(unified_resources.entity_id)
    )
  )

  or (
    unified_resources.entity_type = 'subproject'
    and exists (
      select 1 from project_items pi
      where pi.id::text = unified_resources.entity_id
        and can_write_project_item(pi.id)
    )
  )
);


-- ── 8. Resolvers: deliberately NOT touched ──────────────────────────────────
--
-- SECURITY DEFINER functions bypass every policy above, so each one reading
-- project_item_owners had to be considered. All three are correct as they
-- stand, and the reasoning matters because the first draft of this migration
-- got it wrong in a way worth recording.
--
-- calendar_feed and get_due_project_item_reminders_v2 both test
-- project_item_owners with NO relationship filter. That is exactly right after
-- this migration: get_due_event_reminders_v2 sends to `relationship in
-- ('owner','collaborator')` and the calendar's event branches include
-- collaborators too, so subproject collaborators receiving reminders and
-- calendar entries IS the parity being aimed at. Adding a filter would have
-- made subprojects stricter than events, which is the whole problem here.
--
-- ⚠ The first draft ALSO rewrote get_due_project_item_reminders_v2 to add
-- `deleted_at is null` and de-duplicate group recipients, believing both were
-- missing. Both were already fixed -- by 20260720000010, which this draft had
-- not read. Worse, it was rebased on the pre-20260720000008 body and so
-- reintroduced `due_date ~ '^\d{4}-\d{2}-\d{2}$'` against a column that is now
-- a real `date`. That is the SAME uuid-vs-text class of error as
-- 20260801000001, from the same cause: editing a function from an old
-- migration file instead of its current definition. The push failed loudly
-- with `operator does not exist: date ~ unknown` and the transaction rolled
-- back, which is the only reason it is a footnote rather than an outage.
--
-- get_creation_recipients reports every project_item_owners row as 'owner'
-- regardless of the new column. Left alone on purpose: the value is used only
-- as a label on the push, every recipient it returns is genuinely entitled to
-- the notification, and 20260716000014 explicitly warns against redefining
-- that function wholesale. Correcting the label is filed in CLOSEOUT instead.

grant execute on function project_item_lineage(uuid)      to anon, authenticated;
grant execute on function can_see_project_item(uuid)      to anon, authenticated;
grant execute on function can_write_project_item(uuid)    to anon, authenticated;
grant execute on function can_write_task_parent_item(uuid) to anon, authenticated;
grant execute on function has_project_item_access(text)   to anon, authenticated;
