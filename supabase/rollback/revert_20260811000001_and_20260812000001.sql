-- =============================================================================
-- ROLLBACK for 20260811000001 (four roles) and 20260812000001 (moves, marketing
-- links, calendar link targets).
--
-- NOT a migration. Never placed in supabase/migrations. Run by hand, against a
-- database that has both of those applied, when the four-role system has to be
-- undone:
--
--   psql "<connection string>" -f supabase/rollback/revert_20260811000001_and_20260812000001.sql
--
-- ── What this can and cannot restore ────────────────────────────────────────
--
-- Policy definitions and functions: restored exactly, from the migrations that
-- defined them before 20260811000001.
--
-- ROLES CANNOT BE RESTORED EXACTLY, because the rename is lossy. Before the
-- migration a person was admin, team_lead or associate. After it they may be
-- admin, editor, associate or volunteer, and 'associate' means something
-- different on each side of the line. The mapping used here:
--
--   editor     -> team_lead    exact inverse of the rename
--   volunteer  -> associate    exact inverse: volunteer WAS the old associate
--   associate  -> associate    NOT an inverse. The new associate is an editor
--                              who cannot delete; the old one saw nothing until
--                              granted. Anybody promoted to associate AFTER the
--                              migration is demoted hard by this rollback.
--   admin      -> admin        unchanged
--
-- Check the roster before running:
--     select role, count(*) from people group by role;
-- If any row says 'associate', decide deliberately whether that person should
-- come back as 'team_lead' or as 'associate'. This script cannot know.
--
-- ── Data dropped ────────────────────────────────────────────────────────────
--
-- my_task_order            per-person My Work ordering. Cosmetic; regenerated
--                          by dragging again.
-- entity_marketing_requests  which marketing request belongs to which event.
--                          NOT recoverable -- the marketing database has no
--                          copy of it. Export first if it matters:
--     \copy (select * from entity_marketing_requests) to 'links.csv' csv header
-- marketing_link_context   transient intent rows, safe to lose.
-- =============================================================================

begin;

-- ── 1. Roles ────────────────────────────────────────────────────────────────

alter table public.people drop constraint if exists people_role_valid;

update people set role = 'team_lead' where role = 'editor';
update people set role = 'associate' where role = 'volunteer';

alter table public.people alter column role set default 'associate';

alter table public.people
  add constraint people_role_check
  check (role in ('admin', 'team_lead', 'associate'));


-- ── 2. Role predicates ──────────────────────────────────────────────────────
-- is_team_lead() returns to its pre-rename meaning (20260801000003).

create or replace function is_team_lead()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select role in ('admin', 'team_lead') from people
      where auth_user_id = auth.uid()
        and status <> 'revoked'),
    false
  );
$$;

-- The new predicates are NOT dropped here. Every delete policy still references
-- is_editor() at this point, and Postgres refuses to drop a function a policy
-- depends on. They go at the very end, once section 8 has replaced the last
-- policy that mentions them. (Found by running this script: the first version
-- dropped them here and failed with 2BP01 across eight policies.)


-- ── 3. Tasks ────────────────────────────────────────────────────────────────
-- base: 20260805000001. Note the personal-task branches are gone, so a
-- parentless task becomes invisible to everyone but a lead, and unwritable.
-- Attach or delete them before rolling back if they matter:
--     select id, task, owner_id from tasks
--      where event_id is null and project_id is null
--        and parent_project_item_id is null and deleted_at is null;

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

-- base: 20260716000015 -- the assignee AND the parent's owner could delete.
drop policy if exists tasks_delete on public.tasks;
create policy tasks_delete on public.tasks
for delete using (
  is_team_lead()
  or can_write_task_parent(tasks.event_id, tasks.project_id)
  or is_task_owner(tasks.id)
  or tasks.owner_id = current_person_id()
  or tasks.owner = current_person_name()
  or is_in_group(tasks.owner_group_id)
);


-- ── 4. Events ───────────────────────────────────────────────────────────────
-- base: 20260620000009 for insert/update, 20260716000015 for delete.

drop policy if exists "big_events_insert" on big_events;
create policy "big_events_insert" on big_events for insert with check (is_team_lead());

drop policy if exists "small_events_insert" on small_events;
create policy "small_events_insert" on small_events for insert with check (is_team_lead());

drop policy if exists "big_events_update" on big_events;
create policy "big_events_update" on big_events for update
using (is_team_lead() or is_event_owner(big_events.id, 'big'));

drop policy if exists "small_events_update" on small_events;
create policy "small_events_update" on small_events for update
using (is_team_lead() or is_event_owner(small_events.id, 'small'));

drop policy if exists "big_events_delete" on big_events;
create policy "big_events_delete" on big_events for delete
using (is_team_lead() or is_event_owner(big_events.id, 'big'));

drop policy if exists "small_events_delete" on small_events;
create policy "small_events_delete" on small_events for delete
using (is_team_lead() or is_event_owner(small_events.id, 'small'));


-- ── 5. Projects and subprojects ─────────────────────────────────────────────
-- base: 20260805000001 for selects, 20260716000015/16 for the rest.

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

drop policy if exists "projects_insert" on projects;
create policy "projects_insert" on projects for insert with check (is_team_lead());

drop policy if exists "projects_update" on projects;
create policy "projects_update" on projects for update
using (is_team_lead() or is_project_owner(projects.id));

drop policy if exists "projects_delete" on projects;
create policy "projects_delete" on projects for delete
using (is_team_lead() or is_project_owner(projects.id));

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

drop policy if exists "project_items_update" on project_items;
create policy "project_items_update" on project_items for update
using (is_team_lead() or can_write_project_item(project_items.id));

drop policy if exists "project_items_delete" on project_items;
create policy "project_items_delete" on project_items for delete
using (is_team_lead() or can_write_project_item(project_items.id));

drop policy if exists "project_item_owners_write" on project_item_owners;
create policy "project_item_owners_write" on project_item_owners for all
using (is_team_lead() or can_write_project_item(project_item_owners.item_id))
with check (is_team_lead() or can_write_project_item(project_item_owners.item_id));


-- ── 6. Access lists ─────────────────────────────────────────────────────────
-- base: 20260620000009 for selects, 20260716000015 for writes.

drop policy if exists "event_individual_access_select" on event_individual_access;
create policy "event_individual_access_select" on event_individual_access for select
using (is_team_lead() or person_id = current_person_id());

drop policy if exists "event_visibility_select" on event_visibility;
create policy "event_visibility_select" on event_visibility for select
using (
  is_team_lead()
  or exists (
    select 1 from group_members
    where group_members.group_id = event_visibility.group_id
      and group_members.person_id = current_person_id()
  )
);

drop policy if exists "project_individual_access_select" on project_individual_access;
create policy "project_individual_access_select" on project_individual_access for select
using (is_team_lead() or person_id = current_person_id());

drop policy if exists "project_visibility_select" on project_visibility;
create policy "project_visibility_select" on project_visibility for select
using (
  is_team_lead()
  or exists (
    select 1 from group_members
    where group_members.group_id = project_visibility.group_id
      and group_members.person_id = current_person_id()
  )
);

drop policy if exists "event_individual_access_write" on event_individual_access;
create policy "event_individual_access_write" on event_individual_access for all
using (is_team_lead() or is_event_owner(event_individual_access.event_id, event_individual_access.event_type))
with check (is_team_lead() or is_event_owner(event_individual_access.event_id, event_individual_access.event_type));

drop policy if exists "event_visibility_write" on event_visibility;
create policy "event_visibility_write" on event_visibility for all
using (is_team_lead() or is_event_owner(event_visibility.event_id, event_visibility.event_type))
with check (is_team_lead() or is_event_owner(event_visibility.event_id, event_visibility.event_type));

drop policy if exists "project_individual_access_write" on project_individual_access;
create policy "project_individual_access_write" on project_individual_access for all
using (is_team_lead() or is_project_owner(project_individual_access.project_id))
with check (is_team_lead() or is_project_owner(project_individual_access.project_id));

drop policy if exists "project_visibility_write" on project_visibility;
create policy "project_visibility_write" on project_visibility for all
using (is_team_lead() or is_project_owner(project_visibility.project_id))
with check (is_team_lead() or is_project_owner(project_visibility.project_id));


-- ── 7. Groups and components ────────────────────────────────────────────────
-- base: 20260620000009.

drop policy if exists "groups_insert" on groups;
create policy "groups_insert" on groups for insert with check (is_team_lead());
drop policy if exists "groups_update" on groups;
create policy "groups_update" on groups for update using (is_team_lead());
drop policy if exists "groups_delete" on groups;
create policy "groups_delete" on groups for delete using (is_team_lead());

drop policy if exists "group_members_insert" on group_members;
create policy "group_members_insert" on group_members for insert with check (is_team_lead());
drop policy if exists "group_members_update" on group_members;
create policy "group_members_update" on group_members for update using (is_team_lead());
drop policy if exists "group_members_delete" on group_members;
create policy "group_members_delete" on group_members for delete using (is_team_lead());

drop policy if exists "component_tasks_insert" on component_tasks;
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

drop policy if exists "component_tasks_delete" on component_tasks;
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


-- ── 8. Resources ────────────────────────────────────────────────────────────
-- The three split policies collapse back into the single FOR ALL from
-- 20260805000001.

drop policy if exists "unified_resources_insert" on public.unified_resources;
drop policy if exists "unified_resources_update" on public.unified_resources;
drop policy if exists "unified_resources_delete" on public.unified_resources;

drop policy if exists "unified_resources_select" on public.unified_resources;
create policy "unified_resources_select" on public.unified_resources
for select using (
  is_team_lead()
  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and (
      exists (
        select 1 from event_individual_access eia
        where eia.event_id = unified_resources.entity_id
          and eia.event_type = case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
          and eia.person_id = current_person_id())
      or exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id = unified_resources.entity_id
          and ev.event_type = case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end
          and gm.person_id = current_person_id())
    )
  )
  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id = current_person_id())
      or exists (
        select 1 from project_visibility pv
        join group_members gm on gm.group_id = pv.group_id
        where pv.project_id = unified_resources.entity_id
          and gm.person_id = current_person_id())
    )
  )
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
              and pia.person_id = current_person_id())
          or exists (
            select 1 from project_visibility pv
            join group_members gm on gm.group_id = pv.group_id
            where pv.project_id = pi.root_project_id and pv.can_see
              and gm.person_id = current_person_id())
        )
    )
  )
);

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
          and eia.relationship = 'owner')
      or is_event_owner_via_group(unified_resources.entity_id,
           case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end)
    )
  )
  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id = current_person_id()
          and pia.relationship = 'owner')
      or is_project_owner_via_group(unified_resources.entity_id)
    )
  )
  or (
    unified_resources.entity_type = 'subproject'
    and exists (
      select 1 from project_items pi
      where pi.id::text = unified_resources.entity_id
        and can_write_project_item(pi.id))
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
          and eia.relationship = 'owner')
      or is_event_owner_via_group(unified_resources.entity_id,
           case when unified_resources.entity_type = 'big_event' then 'big' else 'small' end)
    )
  )
  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id = current_person_id()
          and pia.relationship = 'owner')
      or is_project_owner_via_group(unified_resources.entity_id)
    )
  )
  or (
    unified_resources.entity_type = 'subproject'
    and exists (
      select 1 from project_items pi
      where pi.id::text = unified_resources.entity_id
        and can_write_project_item(pi.id))
  )
);


-- ── 9. The delete gate ──────────────────────────────────────────────────────
-- base: 20260716000016.

create or replace function can_delete_entity(p_type text, p_id text)
returns boolean
language plpgsql
security definer
stable
set search_path = public
as $$
begin
  if is_team_lead() then return true; end if;

  if p_type = 'big_event'   then return is_event_owner(p_id, 'big');   end if;
  if p_type = 'small_event' then return is_event_owner(p_id, 'small'); end if;
  if p_type = 'project'     then return is_project_owner(p_id);        end if;

  if p_type = 'task' then
    return exists (
      select 1 from tasks t
      where t.id = p_id
        and (
          can_write_task_parent(t.event_id, t.project_id)
          or is_task_owner(t.id)
          or t.owner_id = current_person_id()
          or t.owner = current_person_name()
          or is_in_group(t.owner_group_id)
        )
    );
  end if;

  if p_type = 'subproject' then
    return exists (
      select 1 from project_items pi
      where pi.id::text = p_id
        and (
          is_project_owner_via_group(pi.root_project_id)
          or is_project_item_owner(pi.id)
          or exists (
            select 1 from project_individual_access pia
            where pia.project_id = pi.root_project_id
              and pia.person_id = current_person_id()
              and pia.relationship = 'owner'
          )
        )
    );
  end if;

  return false;
end;
$$;


-- ── 10. Calendar feed ───────────────────────────────────────────────────────
-- base: 20260720000010 -- project items and subproject tasks address the root
-- project again.

CREATE OR REPLACE FUNCTION public.calendar_feed(p_person_id text)
 RETURNS TABLE(uid text, kind text, title text, starts_on date, ends_on date, url_path text)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select 'se-' || se.id, 'small_event', coalesce(nullif(se.name,''),'Untitled Event'),
         se.start_date::date,
         coalesce(case when se.end_date ~ '^\d{4}-\d{2}-\d{2}$' then se.end_date::date end, se.start_date::date),
         '/small-events/' || se.id
  from small_events se
  where se.deleted_at is null
    and se.start_date ~ '^\d{4}-\d{2}-\d{2}$' and se.status not in ('Done','N/A')
    and (
      exists (select 1 from event_individual_access eia
              where eia.event_id = se.id and eia.event_type = 'small' and eia.person_id = p_person_id)
      or exists (select 1 from event_visibility ev
                 join group_members gm on gm.group_id = ev.group_id
                 where ev.event_id = se.id and ev.event_type = 'small' and ev.can_see
                   and gm.person_id = p_person_id)
    )
  union all
  select 'be-' || be.id, 'big_event', coalesce(nullif(be.name,''),'Untitled Event'),
         be.start_date::date,
         coalesce(case when be.end_date ~ '^\d{4}-\d{2}-\d{2}$' then be.end_date::date end, be.start_date::date),
         '/big-events/' || be.id
  from big_events be
  where be.deleted_at is null
    and be.start_date ~ '^\d{4}-\d{2}-\d{2}$' and be.status not in ('Done','N/A')
    and (
      exists (select 1 from event_individual_access eia
              where eia.event_id = be.id and eia.event_type = 'big' and eia.person_id = p_person_id)
      or exists (select 1 from event_visibility ev
                 join group_members gm on gm.group_id = ev.group_id
                 where ev.event_id = be.id and ev.event_type = 'big' and ev.can_see
                   and gm.person_id = p_person_id)
    )
  union all
  select 't-' || t.id, 'task', coalesce(nullif(t.task,''),'Untitled Task'),
         t.due_date::date, t.due_date::date,
         case
           when t.event_id is not null and exists (select 1 from big_events b where b.id = t.event_id)
             then '/big-events/' || t.event_id
           when t.event_id is not null then '/small-events/' || t.event_id
           when t.project_id is not null then '/projects/' || t.project_id
           else '/my-work'
         end
  from tasks t
  where t.deleted_at is null
    and t.due_date is not null and t.status not in ('Done','N/A')
    and (t.owner_id = p_person_id
         or exists (select 1 from group_members gm
                    where gm.group_id = t.owner_group_id and gm.person_id = p_person_id))
  union all
  select 'pi-' || pi.id::text, 'project_item', coalesce(nullif(pi.name,''),'Untitled Item'),
         pi.due_date::date, pi.due_date::date, '/projects/' || pi.root_project_id
  from project_items pi
  where pi.deleted_at is null
    and pi.due_date is not null and pi.status not in ('Done','N/A')
    and exists (
      select 1 from project_item_owners pio
      left join group_members gm on gm.group_id = pio.group_id
      where pio.item_id = pi.id and (pio.person_id = p_person_id or gm.person_id = p_person_id)
    );
$function$;

revoke execute on function calendar_feed(text) from public, anon, authenticated;


-- ── 11. Drop what 20260812000001 added ──────────────────────────────────────

drop function if exists move_project_item(uuid, uuid, text);
drop table if exists public.marketing_link_context;
drop table if exists public.entity_marketing_requests;
drop table if exists public.my_task_order;


-- ── 12. The role predicates, last ───────────────────────────────────────────
-- Safe only now: every policy that referenced them has been replaced above.

drop function if exists is_editor();
drop function if exists is_org_member();
drop function if exists is_volunteer();
drop function if exists is_assigned_within_event(text);
drop function if exists is_assigned_within_project(text);
drop function if exists is_assigned_within_project_item(uuid);
drop function if exists can_see_event(text, text);
drop function if exists can_see_project(text);
drop function if exists is_personal_task(text, text, uuid);

commit;

-- Verify afterwards:
--   select role, count(*) from people group by role;             -- three roles only
--   select proname from pg_proc where proname in
--     ('is_editor','is_org_member','is_volunteer','move_project_item');  -- empty
--   select tablename from pg_tables where tablename in
--     ('my_task_order','entity_marketing_requests');              -- empty
