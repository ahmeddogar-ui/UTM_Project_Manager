-- =============================================================================
-- Groups as owners, groups on subprojects, and the small_events_update fix.
--
-- Reverses the decision recorded in the handoff ("groups as OWNERS -- decided
-- against"). That call rested on accountability diffusion and a supposed clash
-- with the planned workload view. Neither survives live resolution: ownership
-- expands to named people on every read, so the workload view resolves exactly
-- as it does for individuals, and "who owns this" still answers with people.
--
-- The real cost is different and worth stating plainly: owner means write access
-- to the entity AND everything under it. Making a fifteen-person group an owner
-- of an event hands fifteen people edit rights on every task under that event.
-- That is the intended grant, not a side effect -- but it is a big one.
--
-- ── Live resolution, not expansion ──────────────────────────────────────────
--
-- A group owner is stored as ONE row (event_visibility / project_visibility with
-- relationship = 'owner') and expanded to members at read time. The alternative
-- -- writing one owner row per member at click time -- was rejected: it
-- destroys the group reference, so the entity can no longer show that the group
-- owns it, someone joining the group later inherits nothing, and someone leaving
-- keeps ownership forever. It would also mean a group attached as collaborator
-- resolves live while the same group attached as owner is frozen, which is two
-- meanings for one gesture.
--
-- ── Recursion safety ────────────────────────────────────────────────────────
--
-- Group ownership is resolved through three SECURITY DEFINER helpers rather
-- than inline EXISTS. Every recursion incident in this codebase
-- (20260621000002, 20260621000003, 20260622000002) came from an inline subquery
-- in a USING clause re-triggering another table's policy. Definer functions read
-- with RLS bypassed, so they add no edge to the policy graph and no cycle is
-- possible.
--
-- ── Policy chain traced before rewriting ────────────────────────────────────
--
-- Each policy below is rebuilt from its genuinely-current definition, confirmed
-- by grepping every `create policy` across all migrations -- not from the most
-- obvious one. 20260716000009 was written from a superseded version of
-- tasks_select and silently dropped the project branches added by
-- 20260630000002; 20260716000012 repaired that. The bases here are:
--
--   big_events_update          20260622000004
--   small_events_update        20260620000009
--   projects_update            20260622000004
--   tasks_insert / _delete     20260630000002
--   tasks_update               20260716000012
--   project_items_*            20260620000009
--   unified_resources_write    20260630000003
--   project_item_owners_*      20260620000009
--
-- `resources` / `project_resources` are deliberately NOT touched: the app reads
-- only `unified_resources` (lib/store.tsx), so those tables and their policies
-- are dead.
--
-- No data is modified. Schema additions and policy definitions only.
-- =============================================================================


-- ── 1. Allow 'owner' on the visibility tables ───────────────────────────────
-- 20260620000006 pinned both to `check (relationship = 'collaborator')`, which
-- is what made group ownership impossible at the storage layer.

-- Dropped by lookup, not by guessed name. 20260620000006 created these as
-- INLINE column checks, so their names are whatever Postgres generated. A
-- `drop constraint if exists <guess>` that guesses wrong does nothing AND SAYS
-- NOTHING -- the migration would appear to succeed while the old
-- `relationship = 'collaborator'` check stayed in force, and every attempt to
-- make a group an owner would fail at runtime instead of here.
do $$
declare r record;
begin
  for r in
    select rel.relname as tbl, con.conname as name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public'
      and rel.relname in ('event_visibility', 'project_visibility')
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%relationship%'
  loop
    execute format('alter table public.%I drop constraint %I', r.tbl, r.name);
  end loop;
end $$;

alter table event_visibility add constraint event_visibility_relationship_check
  check (relationship in ('owner', 'collaborator'));

alter table project_visibility add constraint project_visibility_relationship_check
  check (relationship in ('owner', 'collaborator'));


-- ── 2. Groups on subprojects ────────────────────────────────────────────────
-- project_item_owners is a join table (an item may have several owners), so the
-- group goes on the join row rather than as a single column on project_items --
-- unlike tasks, which carry one owner_group_id because a task has exactly one
-- assignee.

alter table project_item_owners
  add column if not exists group_id text references groups(id) on delete cascade;

-- Not an XOR: legacy rows carry person_name with a null person_id, so requiring
-- exactly one populated column would reject them. This only forbids a row that
-- claims to be both a person and a group.
alter table project_item_owners drop constraint if exists project_item_owners_not_both;
alter table project_item_owners add constraint project_item_owners_not_both
  check (person_id is null or group_id is null);

create index if not exists project_item_owners_group_idx
  on project_item_owners (group_id) where group_id is not null;


-- ── 3. Ownership helpers ────────────────────────────────────────────────────
-- can_see is required alongside relationship = 'owner'. An owner row with
-- can_see = false is contradictory, and honouring can_see uniformly means
-- unchecking a group in the drawer still revokes, exactly as 20260716000010
-- established. The application writes can_see = true whenever it writes an
-- owner row.

create or replace function is_event_owner_via_group(check_event_id text, check_event_type text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from event_visibility ev
    join group_members gm on gm.group_id = ev.group_id
    where ev.event_id = check_event_id
      and ev.event_type = check_event_type
      and ev.relationship = 'owner'
      and ev.can_see
      and gm.person_id = current_person_id()
  );
$$;

create or replace function is_project_owner_via_group(check_project_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from project_visibility pv
    join group_members gm on gm.group_id = pv.group_id
    where pv.project_id = check_project_id
      and pv.relationship = 'owner'
      and pv.can_see
      and gm.person_id = current_person_id()
  );
$$;

-- Tasks hang off either an event or a project, so "may I write here" needs both
-- parents considered. Kept as one helper so the tasks policies stay readable.
create or replace function can_write_task_parent(check_event_id text, check_project_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select
    (check_event_id is not null and (
      exists (
        select 1 from event_individual_access eia
        where eia.event_id = check_event_id
          and eia.person_id = current_person_id()
          and eia.relationship = 'owner'
      )
      or exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id = check_event_id
          and ev.relationship = 'owner'
          and ev.can_see
          and gm.person_id = current_person_id()
      )
    ))
    or (check_project_id is not null and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = check_project_id
          and pia.person_id = current_person_id()
          and pia.relationship = 'owner'
      )
      or is_project_owner_via_group(check_project_id)
    ));
$$;

-- Rebuilt to see through a group. Signature unchanged, so every policy already
-- calling it (project_items_select from 20260621000003, project_items_update
-- from 20260620000009) gains subproject group ownership with no edit.
create or replace function is_project_item_owner(check_item_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from project_item_owners pio
    left join group_members gm on gm.group_id = pio.group_id
    where pio.item_id = check_item_id
      and (
        pio.person_id = current_person_id()
        or gm.person_id = current_person_id()
      )
  );
$$;


-- ── 4. Event and project update policies ────────────────────────────────────

-- base: 20260622000004. That migration replaced `eia.person_id =
-- current_person_id()` with a join on people via auth_user_id, because rows with
-- a null person_id silently denied the write. Preserved verbatim here.
drop policy if exists "big_events_update" on big_events;

create policy "big_events_update" on big_events for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    join people p on (p.id = eia.person_id or p.name = eia.person_name)
    where eia.event_id = big_events.id
    and eia.event_type = 'big'
    and eia.relationship = 'owner'
    and p.auth_user_id = auth.uid()
  )
  or is_event_owner_via_group(big_events.id, 'big')
);

-- base: 20260620000009 -- and it never received the 20260622000004 fix. Its two
-- siblings were repaired; this one was missed, so a small-event owner whose
-- access row has a null person_id has been silently unable to edit their own
-- event ever since. Fixed here to match, since leaving one of three inconsistent
-- is how the bug survived this long.
drop policy if exists "small_events_update" on small_events;

create policy "small_events_update" on small_events for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    join people p on (p.id = eia.person_id or p.name = eia.person_name)
    where eia.event_id = small_events.id
    and eia.event_type = 'small'
    and eia.relationship = 'owner'
    and p.auth_user_id = auth.uid()
  )
  or is_event_owner_via_group(small_events.id, 'small')
);

-- base: 20260622000004
drop policy if exists "projects_update" on projects;

create policy "projects_update" on projects for update
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    join people p on (p.id = pia.person_id or p.name = pia.person_name)
    where pia.project_id = projects.id
    and pia.relationship = 'owner'
    and p.auth_user_id = auth.uid()
  )
  or is_project_owner_via_group(projects.id)
);


-- ── 5. Task policies ────────────────────────────────────────────────────────
-- An owner of the parent may create, edit and delete any task under it. That is
-- what owner has always meant for individuals; group owners inherit it.

-- base: 20260630000002
drop policy if exists "tasks_insert" on tasks;

create policy "tasks_insert" on tasks for insert
with check (
  is_team_lead()
  or can_write_task_parent(tasks.event_id, tasks.project_id)
);

-- base: 20260716000012 (which restored the project branches lost in 000009)
drop policy if exists "tasks_update" on tasks;

create policy "tasks_update" on tasks for update
using (
  is_team_lead()
  or can_write_task_parent(tasks.event_id, tasks.project_id)
  or is_task_owner(tasks.id)
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);

-- base: 20260630000002
drop policy if exists "tasks_delete" on tasks;

create policy "tasks_delete" on tasks for delete
using (
  is_team_lead()
  or can_write_task_parent(tasks.event_id, tasks.project_id)
);


-- ── 6. Project item policies ────────────────────────────────────────────────
-- base: 20260620000009 for insert/update/delete. project_items_select is left
-- alone: its 20260716000010 definition already calls is_project_item_owner,
-- which is now group-aware, so subproject group owners gain read access without
-- the policy changing.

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
);

drop policy if exists "project_items_update" on project_items;

create policy "project_items_update" on project_items for update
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
);


-- ── 7. project_item_owners ──────────────────────────────────────────────────
-- base: 20260620000009. Needs group awareness on both sides: a group-owner row
-- must be readable by its members, and a project owner (individual or via group)
-- must be able to manage the assignment rows.

drop policy if exists "project_item_owners_select" on project_item_owners;

create policy "project_item_owners_select" on project_item_owners for select
using (
  is_team_lead()
  or person_id = current_person_id()
  or is_in_group(project_item_owners.group_id)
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

drop policy if exists "project_item_owners_write" on project_item_owners;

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
  or exists (
    select 1 from project_items pit
    where pit.id = project_item_owners.item_id
    and is_project_owner_via_group(pit.root_project_id)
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
  or exists (
    select 1 from project_items pit
    where pit.id = project_item_owners.item_id
    and is_project_owner_via_group(pit.root_project_id)
  )
);


-- ── 8. unified_resources_write ──────────────────────────────────────────────
-- base: 20260630000003. Its header stated that group visibility grants
-- collaborator-level access only and that the group branch was "deliberately
-- absent". True when written; no longer true. A group owner writes resources
-- exactly as an individual owner does. Group COLLABORATORS still cannot -- that
-- part of the original reasoning stands.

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
);


-- ── 9. Resolvers ────────────────────────────────────────────────────────────

-- get_creation_recipients: the group branches hard-coded 'collaborator'. With
-- group ownership the stored relationship is the truth, so it is read through.
-- Subproject group owners are added as a new branch.
create or replace function get_creation_recipients(p_entity_type text, p_entity_id text)
returns table (
  person_id text,
  relationship text
)
language sql
security definer
stable
set search_path = public
as $$
  select person_id, 'owner'::text
  from big_event_owners
  where p_entity_type = 'big_event'
    and big_event_id = p_entity_id
    and person_id is not null

  union all
  select person_id, 'collaborator'::text
  from event_individual_access
  where p_entity_type = 'big_event'
    and event_id = p_entity_id
    and event_type = 'big'
    and relationship = 'collaborator'
    and person_id is not null

  union all
  select gm.person_id, ev.relationship
  from event_visibility ev
  join group_members gm on gm.group_id = ev.group_id
  where p_entity_type = 'big_event'
    and ev.event_id = p_entity_id
    and ev.event_type = 'big'
    and ev.can_see
    and gm.person_id is not null

  union all
  select person_id, 'owner'::text
  from small_event_owners
  where p_entity_type = 'small_event'
    and small_event_id = p_entity_id
    and person_id is not null

  union all
  select person_id, 'collaborator'::text
  from event_individual_access
  where p_entity_type = 'small_event'
    and event_id = p_entity_id
    and event_type = 'small'
    and relationship = 'collaborator'
    and person_id is not null

  union all
  select gm.person_id, ev.relationship
  from event_visibility ev
  join group_members gm on gm.group_id = ev.group_id
  where p_entity_type = 'small_event'
    and ev.event_id = p_entity_id
    and ev.event_type = 'small'
    and ev.can_see
    and gm.person_id is not null

  union all
  select person_id, relationship
  from project_individual_access
  where p_entity_type = 'project'
    and project_id = p_entity_id
    and relationship in ('owner', 'collaborator')
    and person_id is not null

  union all
  select gm.person_id, pv.relationship
  from project_visibility pv
  join group_members gm on gm.group_id = pv.group_id
  where p_entity_type = 'project'
    and pv.project_id = p_entity_id
    and pv.can_see
    and gm.person_id is not null

  -- subproject: individually-named owners
  union all
  select person_id, 'owner'::text
  from project_item_owners
  where p_entity_type = 'subproject'
    and item_id::text = p_entity_id
    and person_id is not null

  -- subproject: NEW -- owners attached as a group
  union all
  select gm.person_id, 'owner'::text
  from project_item_owners pio
  join group_members gm on gm.group_id = pio.group_id
  where p_entity_type = 'subproject'
    and pio.item_id::text = p_entity_id
    and pio.group_id is not null
    and gm.person_id is not null

  union all
  select pia.person_id, 'collaborator'::text
  from project_individual_access pia
  join project_items pi on pi.root_project_id = pia.project_id
  where p_entity_type = 'subproject'
    and pi.id::text = p_entity_id
    and pia.relationship = 'collaborator'
    and pia.person_id is not null

  union all
  select gm.person_id, pv.relationship
  from project_visibility pv
  join project_items pi on pi.root_project_id = pv.project_id
  join group_members gm on gm.group_id = pv.group_id
  where p_entity_type = 'subproject'
    and pi.id::text = p_entity_id
    and pv.can_see
    and gm.person_id is not null

  union all
  select owner_id, 'owner'::text
  from tasks
  where p_entity_type = 'task'
    and id = p_entity_id
    and owner_id is not null

  union all
  select gm.person_id, 'owner'::text
  from tasks t
  join group_members gm on gm.group_id = t.owner_group_id
  where p_entity_type = 'task'
    and t.id = p_entity_id
    and t.owner_group_id is not null
    and gm.person_id is not null;
$$;

grant execute on function get_creation_recipients to authenticated;

-- calendar_feed: only the project_items branch changes -- a subproject owned by
-- a group now appears on every member's calendar. The event branches already
-- resolve group members through *_visibility regardless of relationship, so
-- group-owned events were covered the moment ownership became storable.
create or replace function calendar_feed(p_person_id text)
returns table (
  uid       text,
  kind      text,
  title     text,
  starts_on date,
  ends_on   date,
  url_path  text
)
language sql
security definer
stable
set search_path = public
as $$
  select
    'se-' || se.id,
    'small_event',
    coalesce(nullif(se.name, ''), 'Untitled Event'),
    se.start_date::date,
    coalesce(
      case when se.end_date ~ '^\d{4}-\d{2}-\d{2}$' then se.end_date::date end,
      se.start_date::date
    ),
    '/small-events/' || se.id
  from small_events se
  where se.start_date ~ '^\d{4}-\d{2}-\d{2}$'
    and se.status not in ('Done', 'N/A')
    and (
      exists (
        select 1 from small_event_owners o
        where o.small_event_id = se.id and o.person_id = p_person_id
      )
      or exists (
        select 1 from event_individual_access eia
        where eia.event_id = se.id
          and eia.event_type = 'small'
          and eia.relationship = 'collaborator'
          and eia.person_id = p_person_id
      )
      or exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id = se.id
          and ev.event_type = 'small'
          and ev.can_see
          and gm.person_id = p_person_id
      )
    )

  union all

  select
    'be-' || be.id,
    'big_event',
    coalesce(nullif(be.name, ''), 'Untitled Event'),
    be.start_date::date,
    coalesce(
      case when be.end_date ~ '^\d{4}-\d{2}-\d{2}$' then be.end_date::date end,
      be.start_date::date
    ),
    '/big-events/' || be.id
  from big_events be
  where be.start_date ~ '^\d{4}-\d{2}-\d{2}$'
    and be.status not in ('Done', 'N/A')
    and (
      exists (
        select 1 from big_event_owners o
        where o.big_event_id = be.id and o.person_id = p_person_id
      )
      or exists (
        select 1 from event_individual_access eia
        where eia.event_id = be.id
          and eia.event_type = 'big'
          and eia.relationship = 'collaborator'
          and eia.person_id = p_person_id
      )
      or exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id = be.id
          and ev.event_type = 'big'
          and ev.can_see
          and gm.person_id = p_person_id
      )
    )

  union all

  select
    't-' || t.id,
    'task',
    coalesce(nullif(t.task, ''), 'Untitled Task'),
    t.due_date::date,
    t.due_date::date,
    case
      when t.event_id is not null and exists (select 1 from big_events b where b.id = t.event_id)
        then '/big-events/' || t.event_id
      when t.event_id is not null
        then '/small-events/' || t.event_id
      when t.project_id is not null
        then '/projects/' || t.project_id
      else '/my-work'
    end
  from tasks t
  where t.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and t.status not in ('Done', 'N/A')
    and (
      t.owner_id = p_person_id
      or exists (
        select 1 from group_members gm
        where gm.group_id = t.owner_group_id
          and gm.person_id = p_person_id
      )
    )

  union all

  select
    'pi-' || pi.id::text,
    'project_item',
    coalesce(nullif(pi.name, ''), 'Untitled Item'),
    pi.due_date::date,
    pi.due_date::date,
    '/projects/' || pi.root_project_id
  from project_items pi
  where pi.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and pi.status not in ('Done', 'N/A')
    and exists (
      select 1 from project_item_owners pio
      left join group_members gm on gm.group_id = pio.group_id
      where pio.item_id = pi.id
        and (pio.person_id = p_person_id or gm.person_id = p_person_id)
    );
$$;

revoke execute on function calendar_feed(text) from public, anon, authenticated;

-- get_due_project_item_reminders_v2: a subproject owned by a group now reminds
-- every member, each on their own notice period and their own toggle. base:
-- 20260716000007. The person_id column is resolved from either side of the join,
-- so the per-person preference lookup below is unchanged.
create or replace function public.get_due_project_item_reminders_v2(p_today date)
returns table (
  item_id   text,
  person_id text,
  title     text,
  url_path  text,
  due_on    date
)
language sql
security definer
stable
set search_path = public
as $$
  with recips as (
    select pi.id as pid, pio.person_id as rp, pi.name, pi.root_project_id, pi.due_date, pi.status
    from project_items pi
    join project_item_owners pio on pio.item_id = pi.id
    where pio.person_id is not null

    union

    select pi.id, gm.person_id, pi.name, pi.root_project_id, pi.due_date, pi.status
    from project_items pi
    join project_item_owners pio on pio.item_id = pi.id
    join group_members gm on gm.group_id = pio.group_id
    where pio.group_id is not null and gm.person_id is not null
  )
  select
    r.pid::text,
    r.rp,
    coalesce(nullif(r.name, ''), 'Untitled Item'),
    '/projects/' || r.root_project_id,
    r.due_date::date
  from recips r
  left join notification_preferences np
    on np.person_id = r.rp and np.category = 'project'
  left join notification_kill_switch ks on ks.category = 'project'
  where r.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and r.due_date::date >= p_today
    and r.status not in ('Done', 'N/A')
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and r.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_project_item_reminders_v2 to anon, authenticated;
