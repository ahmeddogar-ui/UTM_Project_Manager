-- =============================================================================
-- The four-role system: admin, editor, associate, volunteer.
--
-- ── What changed, in one table ──────────────────────────────────────────────
--
--   admin      unchanged. Everything, plus the roster and the kill switch.
--   editor     the old team_lead, renamed. Everything except the two admin
--              powers. This is a pure rename: no capability moved.
--   associate  PROMOTED. Was "sees nothing until granted". Now: everything an
--              editor can do EXCEPT delete. They may create events, projects,
--              groups and tasks, edit anything, and manage access lists. The
--              only thing they may delete is a task assigned to them.
--   volunteer  NEW, and it inherits the old associate's floor: sees nothing
--              org-wide. What it adds is reach -- being assigned a task on an
--              event or project now exposes the WHOLE of that event or project
--              to them (its other tasks, its resources, its subprojects, its
--              access lists) rather than the single task. They create nothing
--              and edit nothing except tasks assigned to them, which they may
--              also delete.
--
-- ── The privilege grant this migration performs, stated plainly ─────────────
--
-- Every existing `associate` row is left as `associate` and therefore GAINS
-- org-wide read and write on the moment this runs. That was the explicit
-- instruction. If the intent was instead to preserve today's behaviour for
-- those people, the one-line alternative is:
--
--     update people set role = 'volunteer' where role = 'associate';
--
-- run BEFORE the constraint swap below. It is not run here.
--
-- ── The delete line ─────────────────────────────────────────────────────────
--
-- "Associates cannot delete anything" is enforced as: they cannot delete
-- *things* -- events, projects, subprojects, groups, components, resources, or
-- tasks belonging to other people. They CAN still edit anything, including
-- access lists and group membership, because removing a chip from an owners
-- list is an edit of the event, not the destruction of an entity.
--
-- A consequence worth naming: 20260716000015 gave "an owner may delete what
-- they own" to everybody. After this migration that sentence is true only for
-- admins and editors, because every other role is barred from deleting outright
-- -- an associate who owns an event may rename it, re-scope it and hand it to
-- someone else, but not remove it.
--
-- ── Personal tasks ──────────────────────────────────────────────────────────
--
-- A task with no event, no project and no subproject is now legal: it belongs
-- to one person and is invisible to everyone else, admins included. This is
-- what makes zero-friction capture in My Work possible -- a title is enough,
-- and the task can be attached to a real event or project later by an ordinary
-- update. The columns were already nullable and no constraint required a
-- parent; what was missing was the policy branches, which are added below.
--
-- Because `is_org_member()` would otherwise hand every admin, editor and
-- associate sight of everyone's private list, tasks_select is restructured
-- around a CASE: parentless rows resolve on ownership alone and never fall
-- through to the org-wide branch.
--
-- ── Recursion safety ────────────────────────────────────────────────────────
--
-- can_see_event() and can_see_project() are read from inside the policies on
-- the access tables they consult, which is the exact cycle 20260621000002 and
-- 20260622000002 were written to break. Both are SECURITY DEFINER and so read
-- with RLS bypassed, the same technique is_event_owner() already uses.
-- =============================================================================


-- ── 1. The roles themselves ─────────────────────────────────────────────────
-- The check constraint was created inline in 20260620000006, so its name is
-- whatever Postgres generated. Dropped by lookup rather than by guess: naming
-- it wrong would leave the old three-value constraint in force beside the new
-- one and every 'volunteer' insert would fail with no clue why.

do $$
declare r record;
begin
  for r in
    select con.conname as name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public'
      and rel.relname = 'people'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%role%'
      and pg_get_constraintdef(con.oid) ilike '%team_lead%'
  loop
    execute format('alter table public.people drop constraint %I', r.name);
  end loop;
end $$;

update people set role = 'editor' where role = 'team_lead';

alter table public.people drop constraint if exists people_role_valid;
alter table public.people
  add constraint people_role_valid
  check (role in ('admin', 'editor', 'associate', 'volunteer'));

-- Least privilege for anyone added without an explicit role. The roster UI
-- always sends one, so this only governs direct inserts and future code.
alter table public.people alter column role set default 'volunteer';


-- ── 2. Role predicates ──────────────────────────────────────────────────────
--
-- Three gates, and every policy below uses exactly one of them:
--
--   is_editor()      admin + editor      -- may destroy things
--   is_org_member()  + associate         -- may see, create and edit anything
--   is_volunteer()   volunteer           -- barred from originating anything
--
-- is_team_lead() survives as an alias of is_org_member() because roughly forty
-- live policies in migrations this one does not touch still call it, and every
-- one of those is a select/insert/update where an associate now belongs. Each
-- policy where the distinction matters -- all of the deletes -- is rewritten
-- below to say is_editor() explicitly rather than relying on the alias.

create or replace function is_editor()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select role in ('admin', 'editor')
       from people
      where auth_user_id = auth.uid()
        and status <> 'revoked'),
    false
  );
$$;

create or replace function is_org_member()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select role in ('admin', 'editor', 'associate')
       from people
      where auth_user_id = auth.uid()
        and status <> 'revoked'),
    false
  );
$$;

create or replace function is_volunteer()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select role = 'volunteer'
       from people
      where auth_user_id = auth.uid()
        and status <> 'revoked'),
    false
  );
$$;

-- Legacy name, new meaning. Kept so untouched policies keep working; see the
-- note above. The revoked-account exclusion from 20260801000003 is preserved.
create or replace function is_team_lead()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_org_member();
$$;


-- ── 3. Assignment reach ─────────────────────────────────────────────────────
--
-- "A volunteer sees everything about an event or project they are assigned to."
-- Sight of the parent event has been granted to assignees since
-- 20260716000016; what was never granted was sight of everything *else* under
-- it. These two answer that, and they are deliberately not gated on role --
-- an assignee of any role gets the same reach, and for admins, editors and
-- associates it is redundant because they already see everything.

create or replace function is_assigned_within_event(check_event_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select check_event_id is not null and (
    exists (
      select 1 from tasks t
      where t.event_id = check_event_id
        and t.deleted_at is null
        and (t.owner_id = current_person_id()
             or t.owner = current_person_name()
             or is_in_group(t.owner_group_id))
    )
    or exists (
      select 1 from component_tasks ct
      join component_task_owners cto on cto.component_task_id = ct.id
      where ct.big_event_id = check_event_id
        and cto.person_id = current_person_id()
    )
  );
$$;

create or replace function is_assigned_within_project(check_project_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select check_project_id is not null and exists (
    select 1 from tasks t
    left join project_items pi on pi.id = t.parent_project_item_id
    where t.deleted_at is null
      and (t.project_id = check_project_id or pi.root_project_id = check_project_id)
      and (t.owner_id = current_person_id()
           or t.owner = current_person_name()
           or is_in_group(t.owner_group_id))
  );
$$;

-- The item flavour, for policies that hold an item id rather than a project id.
create or replace function is_assigned_within_project_item(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select check_item_id is not null and exists (
    select 1 from project_items pi
    where pi.id = check_item_id
      and is_assigned_within_project(pi.root_project_id)
  );
$$;


-- ── 4. "Can I see this parent at all?" ──────────────────────────────────────
--
-- Used by the access-list policies, which until now answered "is_team_lead()
-- or person_id = me". That meant a collaborator on an event could not read the
-- event's own owners list -- the chips rendered empty for exactly the people
-- who most needed to know who to ask. Widening it is required anyway for the
-- volunteer reach above, so both are fixed in one place.
--
-- SECURITY DEFINER: these read the very tables whose policies call them.

create or replace function can_see_event(check_event_id text, check_event_type text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_org_member() or (check_event_id is not null and (
    exists (
      select 1 from event_individual_access eia
      where eia.event_id = check_event_id
        and eia.event_type = check_event_type
        and eia.person_id = current_person_id()
    )
    or exists (
      select 1 from event_visibility ev
      join group_members gm on gm.group_id = ev.group_id
      where ev.event_id = check_event_id
        and ev.event_type = check_event_type
        and ev.can_see
        and gm.person_id = current_person_id()
    )
    or is_assigned_within_event(check_event_id)
  ));
$$;

create or replace function can_see_project(check_project_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_org_member() or (check_project_id is not null and (
    exists (
      select 1 from project_individual_access pia
      where pia.project_id = check_project_id
        and pia.person_id = current_person_id()
    )
    or exists (
      select 1 from project_visibility pv
      join group_members gm on gm.group_id = pv.group_id
      where pv.project_id = check_project_id
        and pv.can_see
        and gm.person_id = current_person_id()
    )
    or has_project_item_access(check_project_id)
    or is_assigned_within_project(check_project_id)
  ));
$$;


-- ── 5. Personal tasks ───────────────────────────────────────────────────────
-- One predicate, so the four task policies cannot disagree about what
-- "personal" means.

create or replace function is_personal_task(
  check_event_id text,
  check_project_id text,
  check_item_id uuid
)
returns boolean
language sql
immutable
as $$
  select check_event_id is null and check_project_id is null and check_item_id is null;
$$;


-- ── 6. Tasks ────────────────────────────────────────────────────────────────
-- base: 20260805000001 for all four.

drop policy if exists tasks_select on public.tasks;
create policy tasks_select on public.tasks
for select using (
  deleted_at is null
  and case
    -- Private. Never falls through to the org-wide branch: an admin does not
    -- read your personal list.
    when is_personal_task(event_id, project_id, parent_project_item_id) then
      owner_id = current_person_id()
      or (owner_id is null and created_by = current_person_id())
    else
      is_org_member()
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
      -- The volunteer reach: a sibling task on an event or project I hold an
      -- assignment somewhere inside.
      or is_assigned_within_event(tasks.event_id)
      or is_assigned_within_project(tasks.project_id)
      or is_assigned_within_project_item(tasks.parent_project_item_id)
  end
);

drop policy if exists tasks_insert on public.tasks;
create policy tasks_insert on public.tasks
for insert with check (
  case
    -- Anyone may keep a private list, volunteers included: it creates nothing
    -- anybody else can see, so it is not "making something new" in the sense
    -- volunteers are barred from. owner_id may be left null -- created_by is
    -- stamped from the session and carries the ownership in that case.
    when is_personal_task(event_id, project_id, parent_project_item_id) then
      coalesce(owner_id, current_person_id()) = current_person_id()
    else
      not is_volunteer()
      and (
        is_org_member()
        or can_write_task_parent(tasks.event_id, tasks.project_id)
        or can_write_task_parent_item(tasks.parent_project_item_id)
      )
  end
);

-- USING answers "may I touch the row as it stands", WITH CHECK "may the row
-- land where I am putting it". They differ here for one reason: attaching a
-- personal task to a real event is an update whose old row is personal and
-- whose new row is not, and the new parent must be one I can actually reach --
-- otherwise a task could be pushed into an event I cannot see.
drop policy if exists tasks_update on public.tasks;
create policy tasks_update on public.tasks
for update using (
  case
    when is_personal_task(event_id, project_id, parent_project_item_id) then
      owner_id = current_person_id()
      or (owner_id is null and created_by = current_person_id())
    else
      (not is_volunteer() and (
        is_org_member()
        or can_write_task_parent(event_id, project_id)
        or can_write_task_parent_item(parent_project_item_id)
      ))
      or is_task_owner(id)
      or (owner_id = current_person_id())
      or is_in_group(owner_group_id)
  end
)
with check (
  case
    when is_personal_task(event_id, project_id, parent_project_item_id) then
      coalesce(owner_id, current_person_id()) = current_person_id()
    else
      (not is_volunteer() and (
        is_org_member()
        or can_write_task_parent(event_id, project_id)
        or can_write_task_parent_item(parent_project_item_id)
      ))
      or (
        -- An assignee moving their own task: allowed, but only into a parent
        -- that is already visible to them.
        (owner_id = current_person_id() or is_in_group(owner_group_id))
        and (
          (event_id is not null and (
            can_see_event(event_id, 'big') or can_see_event(event_id, 'small')))
          or (project_id is not null and can_see_project(project_id))
          or can_see_project_item(parent_project_item_id)
        )
      )
  end
);

-- The one delete a non-editor keeps: a task that is theirs. Note what is gone
-- -- can_write_task_parent() no longer appears, so owning the parent event no
-- longer implies deleting other people's tasks on it unless you are an editor.
drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
for delete using (
  is_editor()
  or is_task_owner(id)
  or (owner_id = current_person_id())
  or (owner = current_person_name())
  or is_in_group(owner_group_id)
  or (
    is_personal_task(event_id, project_id, parent_project_item_id)
    and created_by = current_person_id()
  )
);


-- ── 7. Events ───────────────────────────────────────────────────────────────
-- base: 20260716000016 for select, 20260620000009 for insert/update,
-- 20260716000015 for delete. The select bodies are unchanged apart from the
-- gate function; the assignment branch they already carried is what let an
-- assignee see the parent, and it still does.

drop policy if exists "big_events_insert" on big_events;
create policy "big_events_insert" on big_events for insert
with check (is_org_member());

drop policy if exists "small_events_insert" on small_events;
create policy "small_events_insert" on small_events for insert
with check (is_org_member());

drop policy if exists "big_events_update" on big_events;
create policy "big_events_update" on big_events for update
using (not is_volunteer() and (is_org_member() or is_event_owner(big_events.id, 'big')));

drop policy if exists "small_events_update" on small_events;
create policy "small_events_update" on small_events for update
using (not is_volunteer() and (is_org_member() or is_event_owner(small_events.id, 'small')));

drop policy if exists "big_events_delete" on big_events;
create policy "big_events_delete" on big_events for delete
using (is_editor());

drop policy if exists "small_events_delete" on small_events;
create policy "small_events_delete" on small_events for delete
using (is_editor());


-- ── 8. Projects and subprojects ─────────────────────────────────────────────

drop policy if exists "projects_select" on projects;
create policy "projects_select" on projects for select
using (
  projects.deleted_at is null
  and (
    is_org_member()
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
    or is_assigned_within_project(projects.id)
  )
);

drop policy if exists "projects_insert" on projects;
create policy "projects_insert" on projects for insert
with check (is_org_member());

drop policy if exists "projects_update" on projects;
create policy "projects_update" on projects for update
using (not is_volunteer() and (is_org_member() or is_project_owner(projects.id)));

drop policy if exists "projects_delete" on projects;
create policy "projects_delete" on projects for delete
using (is_editor());

drop policy if exists "project_items_select" on project_items;
create policy "project_items_select" on project_items for select
using (
  project_items.deleted_at is null
  and (
    is_org_member()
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
    or is_assigned_within_project(project_items.root_project_id)
  )
);

drop policy if exists "project_items_insert" on project_items;
create policy "project_items_insert" on project_items for insert
with check (
  not is_volunteer()
  and (
    is_org_member()
    or exists (
      select 1 from project_individual_access pia
      where pia.project_id = project_items.root_project_id
        and pia.person_id = current_person_id()
        and pia.relationship = 'owner'
    )
    or is_project_owner_via_group(project_items.root_project_id)
    or can_write_project_item(project_items.parent_item_id)
  )
);

drop policy if exists "project_items_update" on project_items;
create policy "project_items_update" on project_items for update
using (
  not is_volunteer()
  and (is_org_member() or can_write_project_item(project_items.id))
);

drop policy if exists "project_items_delete" on project_items;
create policy "project_items_delete" on project_items for delete
using (is_editor());


-- ── 9. Access lists ─────────────────────────────────────────────────────────
-- base: 20260620000009 for select, 20260716000015 for write.
--
-- Select widens from "a lead, or my own row" to "anyone who can see the thing",
-- which is what makes the owners/collaborators chips render for collaborators
-- and for volunteers with an assignment inside. Write keeps the owner rule and
-- adds the volunteer bar.

drop policy if exists "event_individual_access_select" on event_individual_access;
create policy "event_individual_access_select" on event_individual_access for select
using (
  is_org_member()
  or person_id = current_person_id()
  or can_see_event(event_individual_access.event_id, event_individual_access.event_type)
);

drop policy if exists "event_visibility_select" on event_visibility;
create policy "event_visibility_select" on event_visibility for select
using (
  is_org_member()
  or is_in_group(event_visibility.group_id)
  or can_see_event(event_visibility.event_id, event_visibility.event_type)
);

drop policy if exists "project_individual_access_select" on project_individual_access;
create policy "project_individual_access_select" on project_individual_access for select
using (
  is_org_member()
  or person_id = current_person_id()
  or can_see_project(project_individual_access.project_id)
);

drop policy if exists "project_visibility_select" on project_visibility;
create policy "project_visibility_select" on project_visibility for select
using (
  is_org_member()
  or is_in_group(project_visibility.group_id)
  or can_see_project(project_visibility.project_id)
);

drop policy if exists "event_individual_access_write" on event_individual_access;
create policy "event_individual_access_write" on event_individual_access for all
using (
  not is_volunteer()
  and (is_org_member() or is_event_owner(event_individual_access.event_id, event_individual_access.event_type))
)
with check (
  not is_volunteer()
  and (is_org_member() or is_event_owner(event_individual_access.event_id, event_individual_access.event_type))
);

drop policy if exists "event_visibility_write" on event_visibility;
create policy "event_visibility_write" on event_visibility for all
using (
  not is_volunteer()
  and (is_org_member() or is_event_owner(event_visibility.event_id, event_visibility.event_type))
)
with check (
  not is_volunteer()
  and (is_org_member() or is_event_owner(event_visibility.event_id, event_visibility.event_type))
);

drop policy if exists "project_individual_access_write" on project_individual_access;
create policy "project_individual_access_write" on project_individual_access for all
using (
  not is_volunteer()
  and (is_org_member() or is_project_owner(project_individual_access.project_id))
)
with check (
  not is_volunteer()
  and (is_org_member() or is_project_owner(project_individual_access.project_id))
);

drop policy if exists "project_visibility_write" on project_visibility;
create policy "project_visibility_write" on project_visibility for all
using (
  not is_volunteer()
  and (is_org_member() or is_project_owner(project_visibility.project_id))
)
with check (
  not is_volunteer()
  and (is_org_member() or is_project_owner(project_visibility.project_id))
);

drop policy if exists "project_item_owners_write" on project_item_owners;
create policy "project_item_owners_write" on project_item_owners for all
using (
  not is_volunteer()
  and (is_org_member() or can_write_project_item(project_item_owners.item_id))
)
with check (
  not is_volunteer()
  and (is_org_member() or can_write_project_item(project_item_owners.item_id))
);


-- ── 10. Groups ──────────────────────────────────────────────────────────────
-- base: 20260620000009. Associates run groups; only editors may destroy one.
-- Adding and removing MEMBERS stays an edit, available to associates: it is the
-- same act as adding or removing an access chip, and the group survives it.

drop policy if exists "groups_insert" on groups;
create policy "groups_insert" on groups for insert
with check (is_org_member());

drop policy if exists "groups_update" on groups;
create policy "groups_update" on groups for update
using (is_org_member());

drop policy if exists "groups_delete" on groups;
create policy "groups_delete" on groups for delete
using (is_editor());

drop policy if exists "group_members_insert" on group_members;
create policy "group_members_insert" on group_members for insert
with check (is_org_member());

drop policy if exists "group_members_update" on group_members;
create policy "group_members_update" on group_members for update
using (is_org_member());

drop policy if exists "group_members_delete" on group_members;
create policy "group_members_delete" on group_members for delete
using (is_org_member());


-- ── 11. Components ──────────────────────────────────────────────────────────
-- base: 20260622000002 / 20260720000002. Only the gate changes on insert and
-- delete; select and update are left exactly as they are, because both already
-- resolve through event access rather than through role alone.

drop policy if exists "component_tasks_insert" on component_tasks;
create policy "component_tasks_insert" on component_tasks for insert
with check (
  not is_volunteer()
  and (
    is_org_member()
    or exists (
      select 1 from event_individual_access eia
      where eia.event_id = component_tasks.big_event_id
        and eia.event_type = 'big'
        and eia.person_id = current_person_id()
        and eia.relationship = 'owner'
    )
    or is_event_owner_via_group(component_tasks.big_event_id, 'big')
  )
);

drop policy if exists "component_tasks_delete" on component_tasks;
create policy "component_tasks_delete" on component_tasks for delete
using (is_editor());


-- ── 12. Resources ───────────────────────────────────────────────────────────
-- base: 20260805000001, which had one FOR ALL policy covering insert, update
-- and delete together. It has to be split: an associate may attach and relabel
-- a resource but not remove one, and a single policy cannot tell the three
-- commands apart. The insert/update body is the old one verbatim plus the
-- volunteer bar; the delete body is is_editor() plus the same ownership rules,
-- so an editor-owned event still behaves as before.

drop policy if exists "unified_resources_select" on public.unified_resources;
create policy "unified_resources_select" on public.unified_resources
for select using (
  is_org_member()

  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and (
      can_see_event(
        unified_resources.entity_id,
        case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
      )
    )
  )

  or (unified_resources.entity_type = 'project' and can_see_project(unified_resources.entity_id))

  or (
    unified_resources.entity_type = 'subproject'
    and exists (
      select 1 from project_items pi
      where pi.id::text = unified_resources.entity_id
        and (
          can_see_project_item(pi.id)
          or can_see_project(pi.root_project_id)
        )
    )
  )
);

drop policy if exists "unified_resources_write" on public.unified_resources;

create policy "unified_resources_insert" on public.unified_resources
for insert with check (
  not is_volunteer() and (
    is_org_member()
    or (
      unified_resources.entity_type in ('big_event', 'small_event')
      and is_event_owner(
            unified_resources.entity_id,
            case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end)
    )
    or (unified_resources.entity_type = 'project' and is_project_owner(unified_resources.entity_id))
    or (
      unified_resources.entity_type = 'subproject'
      and exists (
        select 1 from project_items pi
        where pi.id::text = unified_resources.entity_id
          and can_write_project_item(pi.id)
      )
    )
  )
);

create policy "unified_resources_update" on public.unified_resources
for update using (
  not is_volunteer() and (
    is_org_member()
    or (
      unified_resources.entity_type in ('big_event', 'small_event')
      and is_event_owner(
            unified_resources.entity_id,
            case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end)
    )
    or (unified_resources.entity_type = 'project' and is_project_owner(unified_resources.entity_id))
    or (
      unified_resources.entity_type = 'subproject'
      and exists (
        select 1 from project_items pi
        where pi.id::text = unified_resources.entity_id
          and can_write_project_item(pi.id)
      )
    )
  )
);

create policy "unified_resources_delete" on public.unified_resources
for delete using (is_editor());


-- ── 13. The delete gate the UI actually goes through ────────────────────────
--
-- Every delete in the application is a soft delete, and soft delete is an
-- UPDATE performed by a SECURITY DEFINER function -- so the *_delete policies
-- above are defence in depth, and THIS is the check that runs. 20260716000016
-- built it that way deliberately so the two could not drift; keeping them in
-- agreement is therefore this migration's job too.

create or replace function can_delete_entity(p_type text, p_id text)
returns boolean
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if is_editor() then return true; end if;

  -- Associates and volunteers: one exception, and it is the same one for both.
  -- A task that is mine -- assigned to me, assigned to a group I am in, or a
  -- personal task I created.
  if p_type = 'task' then
    return exists (
      select 1 from tasks t
      where t.id = p_id
        and (
          is_task_owner(t.id)
          or t.owner_id = current_person_id()
          or t.owner = current_person_name()
          or is_in_group(t.owner_group_id)
          or (
            is_personal_task(t.event_id, t.project_id, t.parent_project_item_id)
            and t.created_by = current_person_id()
          )
        )
    );
  end if;

  return false;
end;
$$;


-- ── 14. Per-person task order ───────────────────────────────────────────────
--
-- My Work is drag-to-reorder, and the order has to be private: the same task
-- appears in one person's list and in the event's own table, and dragging it in
-- the former must not reshuffle the latter for everybody. A join table keyed on
-- (person, task) is the only arrangement that gives each person their own
-- sequence without touching the task row at all.
--
-- position is a float so an insertion between two neighbours is one write of
-- their midpoint rather than a renumbering of the list.

create table if not exists public.my_task_order (
  person_id  text not null references public.people(id) on delete cascade,
  task_id    text not null references public.tasks(id)  on delete cascade,
  position   double precision not null,
  updated_at timestamptz not null default now(),
  primary key (person_id, task_id)
);

create index if not exists my_task_order_person_idx
  on public.my_task_order (person_id, position);

alter table public.my_task_order enable row level security;

drop policy if exists my_task_order_own on public.my_task_order;
create policy my_task_order_own on public.my_task_order
for all
using (person_id = current_person_id())
with check (person_id = current_person_id());

grant select, insert, update, delete on public.my_task_order to authenticated;
