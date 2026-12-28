-- =============================================================================
-- Soft delete, personal undo, and a 30-day recovery window.
--
-- Deleting has been permanent and instant since the beginning: every delete in
-- lib/store.tsx is a hard DELETE with no confirmation and, until 20260716000015,
-- no error check either. There is no way back from a misclick.
--
-- This is the pattern every comparable tool converged on (Monday, Asana, Notion,
-- Linear): the row is hidden immediately, kept for a retention window, then
-- purged for real. The short undo toast is a convenience on top; the window is
-- what actually saves you, because the accident is usually noticed days later.
--
-- ── Scope: personal ─────────────────────────────────────────────────────────
--
-- Recently-deleted is per-person: you see only what YOU deleted and only you can
-- restore it. That keeps the page from becoming a directory of every entity
-- name in the org for people who were never allowed to see them.
--
-- The trade-off, stated plainly because it is real: if the person who deleted
-- something leaves or forgets, nobody -- including an admin -- can restore it
-- through the UI. It is still in the table until the purge, recoverable by hand.
--
-- ── Why the filter lives in RLS ─────────────────────────────────────────────
--
-- `deleted_at is null` is added to the SELECT policies rather than to the ~15
-- queries in loadData. A missed query would silently resurrect deleted rows in
-- one corner of the UI, and that is exactly the class of bug this codebase keeps
-- producing. In the policy it is impossible to forget: every client read is
-- filtered by construction.
--
-- SECURITY DEFINER functions bypass RLS, so those need the filter written by
-- hand -- calendar_feed and the three reminder functions are updated at the
-- bottom of this file. That is a bounded, listed set rather than a scattered
-- one. (get_creation_recipients is deliberately left alone -- see the note
-- where the resolvers are rebuilt.)
--
-- ── Deleting is an UPDATE now ───────────────────────────────────────────────
--
-- Which means the *_delete policies no longer govern it -- the *_update ones
-- would. Those are a different (broader) set, so soft deletion goes through a
-- SECURITY DEFINER function that re-checks the DELETE permission explicitly.
-- Relying on update and delete policies happening to match today would break
-- silently the first time either changes.
-- =============================================================================


-- ── 0. Foreign keys that would block a purge ────────────────────────────────
--
-- Purging is a real DELETE, so anything still referencing the row blocks it.
-- Two join tables reference their parent with no ON DELETE action:
--
--   small_event_owners.small_event_id -> small_events(id)   (20260620000005)
--   task_owners.task_id               -> tasks(id)          (20260620000005)
--
-- small_event_owners still holds rows (it is the pre-20260716000014 owner
-- table), so without this the first attempt to permanently delete a small event
-- -- from the trash button or from the nightly purge -- fails on a foreign key
-- violation. task_owners is dead and empty, fixed here for the same reason
-- rather than leaving one of the pair inconsistent.
--
-- Every other child (big_event_owners, project_items, project_item_owners,
-- project_visibility, project_resources) already cascades.

-- Dropped by lookup rather than by guessed name. These were created inline
-- (`references small_events(id)`), so the name is whatever Postgres generated.
-- Guessing wrong would leave the original no-cascade constraint in place while
-- adding a second one beside it -- purges would still fail, and nothing here
-- would have complained.
do $$
declare r record;
begin
  for r in
    select rel.relname as tbl, con.conname as name
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public'
      and con.contype = 'f'
      and (
        (rel.relname = 'small_event_owners' and pg_get_constraintdef(con.oid) ilike '%small_events(id)%')
        or (rel.relname = 'task_owners' and pg_get_constraintdef(con.oid) ilike '%tasks(id)%')
      )
  loop
    execute format('alter table public.%I drop constraint %I', r.tbl, r.name);
  end loop;
end $$;

alter table small_event_owners
  add constraint small_event_owners_small_event_id_fkey
  foreign key (small_event_id) references small_events(id) on delete cascade;

alter table task_owners
  add constraint task_owners_task_id_fkey
  foreign key (task_id) references tasks(id) on delete cascade;


-- ── 1. Columns ──────────────────────────────────────────────────────────────
-- deleted_batch groups a parent with the children it took down, so the trash
-- shows one entry ("Frosh Week") instead of the event plus nine tasks, and
-- restoring brings the whole set back together.

do $$
declare t text;
begin
  foreach t in array array['big_events','small_events','projects','tasks','project_items']
  loop
    execute format('alter table public.%I add column if not exists deleted_at timestamptz', t);
    execute format('alter table public.%I add column if not exists deleted_by text references public.people(id)', t);
    execute format('alter table public.%I add column if not exists deleted_batch uuid', t);
    execute format('create index if not exists %I on public.%I (deleted_at) where deleted_at is not null', t || '_deleted_idx', t);
  end loop;
end $$;


-- ── 2. Hide deleted rows from every client read ─────────────────────────────
-- Each policy is its current definition with one clause added. Bases:
--   big_events_select / small_events_select   20260716000010
--   tasks_select                              20260716000012
--   projects_select / project_items_select    20260716000010

drop policy if exists "big_events_select" on big_events;
create policy "big_events_select" on big_events for select
using (
  big_events.deleted_at is null
  and (
    is_team_lead()
    or exists (
      select 1 from event_visibility ev
      join group_members gm on gm.group_id = ev.group_id
      where ev.event_id = big_events.id and ev.event_type = 'big'
        and ev.can_see and gm.person_id = current_person_id()
    )
    or exists (
      select 1 from event_individual_access eia
      where eia.event_id = big_events.id and eia.event_type = 'big'
        and eia.person_id = current_person_id()
    )
    or exists (
      select 1 from component_tasks ct
      join component_task_owners cto on cto.component_task_id = ct.id
      where ct.big_event_id = big_events.id and cto.person_id = current_person_id()
    )
    or exists (
      select 1 from tasks t
      where t.event_id = big_events.id
        and (t.owner = current_person_name()
             or t.owner_id = current_person_id()
             or is_in_group(t.owner_group_id))
    )
    or exists (
      select 1 from component_tasks ct
      where ct.big_event_id = big_events.id and ct.owner = current_person_name()
    )
  )
);

drop policy if exists "small_events_select" on small_events;
create policy "small_events_select" on small_events for select
using (
  small_events.deleted_at is null
  and (
    is_team_lead()
    or exists (
      select 1 from event_visibility ev
      join group_members gm on gm.group_id = ev.group_id
      where ev.event_id = small_events.id and ev.event_type = 'small'
        and ev.can_see and gm.person_id = current_person_id()
    )
    or exists (
      select 1 from event_individual_access eia
      where eia.event_id = small_events.id and eia.event_type = 'small'
        and eia.person_id = current_person_id()
    )
    or exists (
      select 1 from small_event_owners seo
      where seo.small_event_id = small_events.id and seo.person_id = current_person_id()
    )
    or exists (
      select 1 from tasks t
      where t.event_id = small_events.id
        and (t.owner = current_person_name()
             or t.owner_id = current_person_id()
             or is_in_group(t.owner_group_id))
    )
  )
);

drop policy if exists "tasks_select" on tasks;
create policy "tasks_select" on tasks for select
using (
  tasks.deleted_at is null
  and (
    is_team_lead()
    or (tasks.event_id is not null and (
      exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id = tasks.event_id and ev.can_see
          and gm.person_id = current_person_id()
      )
      or exists (
        select 1 from event_individual_access eia
        where eia.event_id = tasks.event_id and eia.person_id = current_person_id()
      )
    ))
    or (tasks.project_id is not null and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = tasks.project_id and pia.person_id = current_person_id()
      )
      or exists (
        select 1 from project_visibility pv
        join group_members gm on gm.group_id = pv.group_id
        where pv.project_id = tasks.project_id and pv.can_see
          and gm.person_id = current_person_id()
      )
    ))
    or is_task_owner(tasks.id)
    or tasks.owner_id = current_person_id()
    or tasks.owner = current_person_name()
    or is_in_group(tasks.owner_group_id)
  )
);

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
  )
);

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
    or is_project_item_owner(project_items.id)
  )
);


-- ── 3. Permission check, matching the DELETE policies ───────────────────────
-- Mirrors 20260716000015 exactly. Kept separate so the soft-delete function and
-- the delete policies cannot drift apart unnoticed.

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


-- ── 4. Soft delete ──────────────────────────────────────────────────────────
-- Returns the batch id so the client can offer Undo on exactly what it removed.
-- Children are swept into the same batch: a deleted event takes its tasks with
-- it, and restoring the event brings them back.

create or replace function soft_delete_entity(p_type text, p_id text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch  uuid := gen_random_uuid();
  v_person text := current_person_id();
begin
  if v_person is null then
    raise exception 'Not authenticated.';
  end if;
  if not can_delete_entity(p_type, p_id) then
    raise exception 'You do not have permission to delete this.';
  end if;

  if p_type = 'big_event' then
    update big_events set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where event_id = p_id and deleted_at is null;

  elsif p_type = 'small_event' then
    update small_events set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where event_id = p_id and deleted_at is null;

  elsif p_type = 'project' then
    update projects set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;
    update project_items set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where root_project_id = p_id and deleted_at is null;
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where project_id = p_id and deleted_at is null;

  elsif p_type = 'subproject' then
    update project_items set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id::text = p_id and deleted_at is null;
    -- tasks nested under the subproject go with it
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where parent_project_item_id = p_id and deleted_at is null;

  elsif p_type = 'task' then
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;

  else
    raise exception 'Unknown entity type: %', p_type;
  end if;

  return v_batch;
end;
$$;

grant execute on function soft_delete_entity to authenticated;


-- ── 5. Restore and purge ────────────────────────────────────────────────────
-- Both guard on deleted_by: a batch belongs to whoever deleted it, so only they
-- can bring it back or destroy it early. Restoring clears the whole batch, which
-- is what makes "restore the event" also restore its tasks.

create or replace function restore_deleted_batch(p_batch uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person text := current_person_id();
  v_found  int  := 0;
  v_n      int;
begin
  if v_person is null then raise exception 'Not authenticated.'; end if;

  update big_events set deleted_at = null, deleted_by = null, deleted_batch = null
    where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_found := v_found + v_n;

  update small_events set deleted_at = null, deleted_by = null, deleted_batch = null
    where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_found := v_found + v_n;

  update projects set deleted_at = null, deleted_by = null, deleted_batch = null
    where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_found := v_found + v_n;

  update project_items set deleted_at = null, deleted_by = null, deleted_batch = null
    where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_found := v_found + v_n;

  update tasks set deleted_at = null, deleted_by = null, deleted_batch = null
    where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_found := v_found + v_n;

  return v_found > 0;
end;
$$;

grant execute on function restore_deleted_batch to authenticated;

create or replace function purge_deleted_batch(p_batch uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person text := current_person_id();
begin
  if v_person is null then raise exception 'Not authenticated.'; end if;

  -- Children first: tasks and items reference their parents.
  delete from tasks         where deleted_batch = p_batch and deleted_by = v_person;
  delete from project_items where deleted_batch = p_batch and deleted_by = v_person;
  delete from big_events    where deleted_batch = p_batch and deleted_by = v_person;
  delete from small_events  where deleted_batch = p_batch and deleted_by = v_person;
  delete from projects      where deleted_batch = p_batch and deleted_by = v_person;
  return true;
end;
$$;

grant execute on function purge_deleted_batch to authenticated;


-- ── 6. The trash listing ────────────────────────────────────────────────────
-- One row per batch, described by its root. child_count is what the UI shows as
-- "and 9 tasks", so a deleted event reads as a single recoverable thing.

create or replace function get_my_recently_deleted()
returns table (
  batch        uuid,
  entity_type  text,
  entity_id    text,
  name         text,
  deleted_at   timestamptz,
  child_count  bigint
)
language sql
security definer
stable
set search_path = public
as $$
  with roots as (
    select deleted_batch, 'big_event'::text as t, id::text, coalesce(nullif(name,''),'Untitled Event') as n, deleted_at
    from big_events where deleted_batch is not null and deleted_by = current_person_id()
    union all
    select deleted_batch, 'small_event', id::text, coalesce(nullif(name,''),'Untitled Event'), deleted_at
    from small_events where deleted_batch is not null and deleted_by = current_person_id()
    union all
    select deleted_batch, 'project', id::text, coalesce(nullif(name,''),'Untitled Project'), deleted_at
    from projects where deleted_batch is not null and deleted_by = current_person_id()
    union all
    select deleted_batch, 'subproject', id::text, coalesce(nullif(name,''),'Untitled Item'), deleted_at
    from project_items where deleted_batch is not null and deleted_by = current_person_id()
    union all
    select deleted_batch, 'task', id::text, coalesce(nullif(task,''),'Untitled Task'), deleted_at
    from tasks where deleted_batch is not null and deleted_by = current_person_id()
  ),
  -- The root of a batch is whichever entity type sits highest in the hierarchy:
  -- deleting an event creates task rows in the same batch, and the event is the
  -- thing the user actually deleted.
  ranked as (
    select *, row_number() over (
      partition by deleted_batch
      order by case t
        when 'project' then 1 when 'big_event' then 2 when 'small_event' then 3
        when 'subproject' then 4 else 5 end
    ) as rk,
    count(*) over (partition by deleted_batch) as total
    from roots
  )
  select deleted_batch, t, id, n, deleted_at, total - 1
  from ranked
  where rk = 1
  order by deleted_at desc;
$$;

grant execute on function get_my_recently_deleted to authenticated;


-- ── 7. Keep deleted rows out of the resolvers ───────────────────────────────
-- These are SECURITY DEFINER and so bypass the policies above. Without this a
-- deleted event would keep sending reminders and sitting on calendars.

create or replace function public.get_due_event_reminders_v2(p_today date)
returns table (event_id text, event_kind text, person_id text, title text, start_on date)
language sql security definer stable set search_path = public
as $$
  with ev as (
    select id, coalesce(nullif(name,''),'Untitled Event') as name,
           start_date::date as start_on, 'big'::text as kind
    from big_events
    where deleted_at is null and start_date ~ '^\d{4}-\d{2}-\d{2}$'
      and start_date::date >= p_today and status not in ('Done','N/A')
    union all
    select id, coalesce(nullif(name,''),'Untitled Event'), start_date::date, 'small'::text
    from small_events
    where deleted_at is null and start_date ~ '^\d{4}-\d{2}-\d{2}$'
      and start_date::date >= p_today and status not in ('Done','N/A')
  ),
  recips as (
    select e.id, e.kind, e.name, e.start_on, eia.person_id
    from ev e
    join event_individual_access eia on eia.event_id = e.id and eia.event_type = e.kind
    where eia.relationship in ('owner','collaborator') and eia.person_id is not null
    union
    select e.id, e.kind, e.name, e.start_on, gm.person_id
    from ev e
    join event_visibility evis on evis.event_id = e.id and evis.event_type = e.kind
    join group_members gm on gm.group_id = evis.group_id
    where evis.can_see and gm.person_id is not null
  )
  select r.id, r.kind, r.person_id, r.name, r.start_on
  from recips r
  left join notification_preferences np on np.person_id = r.person_id and np.category = 'event'
  left join notification_kill_switch ks on ks.category = 'event'
  where coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and r.start_on <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_event_reminders_v2 to anon, authenticated;

-- Body taken verbatim from 20260716000006 with ONE clause added:
-- `t.deleted_at is null`. It resolves assignees through get_task_assignees(),
-- which already handles the individual/group cases; hand-rolling that join here
-- would replace a working resolver with an untested copy that could drift from
-- it silently.
create or replace function public.get_due_task_reminders_v2(p_today date)
returns table (task_id text, person_id text, title text, url_path text, due_on date)
language sql security definer stable set search_path = public
as $$
  select
    t.id,
    a.person_id,
    coalesce(nullif(t.task, ''), 'Untitled Task'),
    case
      when t.event_id is not null and exists (select 1 from big_events b where b.id = t.event_id)
        then '/big-events/' || t.event_id
      when t.event_id is not null
        then '/small-events/' || t.event_id
      when t.project_id is not null
        then '/projects/' || t.project_id
      else '/my-work'
    end,
    t.due_date::date
  from tasks t
  cross join lateral get_task_assignees(t.id) a
  left join notification_preferences np
    on np.person_id = a.person_id and np.category = 'task'
  left join notification_kill_switch ks on ks.category = 'task'
  where t.deleted_at is null
    and t.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and t.due_date::date >= p_today
    and t.status not in ('Done', 'N/A')
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and t.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_task_reminders_v2 to anon, authenticated;

create or replace function public.get_due_project_item_reminders_v2(p_today date)
returns table (item_id text, person_id text, title text, url_path text, due_on date)
language sql security definer stable set search_path = public
as $$
  with recips as (
    select pi.id as pid, pio.person_id as rp, pi.name, pi.root_project_id, pi.due_date, pi.status
    from project_items pi
    join project_item_owners pio on pio.item_id = pi.id
    where pi.deleted_at is null and pio.person_id is not null
    union
    select pi.id, gm.person_id, pi.name, pi.root_project_id, pi.due_date, pi.status
    from project_items pi
    join project_item_owners pio on pio.item_id = pi.id
    join group_members gm on gm.group_id = pio.group_id
    where pi.deleted_at is null and pio.group_id is not null and gm.person_id is not null
  )
  select r.pid::text, r.rp, coalesce(nullif(r.name,''),'Untitled Item'),
         '/projects/' || r.root_project_id, r.due_date::date
  from recips r
  left join notification_preferences np on np.person_id = r.rp and np.category = 'project'
  left join notification_kill_switch ks on ks.category = 'project'
  where r.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and r.due_date::date >= p_today
    and r.status not in ('Done','N/A')
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and r.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_project_item_reminders_v2 to anon, authenticated;

-- calendar_feed: same treatment. Rebuilt from 20260716000014 with deleted_at
-- guards on all four branches.
create or replace function calendar_feed(p_person_id text)
returns table (uid text, kind text, title text, starts_on date, ends_on date, url_path text)
language sql security definer stable set search_path = public
as $$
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
    and t.due_date ~ '^\d{4}-\d{2}-\d{2}$' and t.status not in ('Done','N/A')
    and (t.owner_id = p_person_id
         or exists (select 1 from group_members gm
                    where gm.group_id = t.owner_group_id and gm.person_id = p_person_id))
  union all
  select 'pi-' || pi.id::text, 'project_item', coalesce(nullif(pi.name,''),'Untitled Item'),
         pi.due_date::date, pi.due_date::date, '/projects/' || pi.root_project_id
  from project_items pi
  where pi.deleted_at is null
    and pi.due_date ~ '^\d{4}-\d{2}-\d{2}$' and pi.status not in ('Done','N/A')
    and exists (
      select 1 from project_item_owners pio
      left join group_members gm on gm.group_id = pio.group_id
      where pio.item_id = pi.id and (pio.person_id = p_person_id or gm.person_id = p_person_id)
    );
$$;

revoke execute on function calendar_feed(text) from public, anon, authenticated;

-- get_creation_recipients is deliberately NOT redefined here.
--
-- A deleted entity is invisible, so nothing in the UI can assign to one -- the
-- filter would guard a path that does not exist. Rewriting it to add that guard
-- meant restructuring the big_event/small_event branches, and replacing a
-- working resolver to defend against an unreachable case is how the
-- tasks_select regression happened earlier in this batch. Its 20260716000014
-- definition stands.


-- ── 8. Purge after 30 days ──────────────────────────────────────────────────
-- Children before parents, same as purge_deleted_batch, so foreign keys hold.

create or replace function purge_expired_deletions(p_days int default 30)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cutoff timestamptz := now() - make_interval(days => p_days);
  v_total  int := 0;
  v_n      int;
begin
  delete from tasks where deleted_at is not null and deleted_at < v_cutoff;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from project_items where deleted_at is not null and deleted_at < v_cutoff;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from big_events where deleted_at is not null and deleted_at < v_cutoff;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from small_events where deleted_at is not null and deleted_at < v_cutoff;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from projects where deleted_at is not null and deleted_at < v_cutoff;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  return v_total;
end;
$$;

-- Daily at 03:00 UTC. Deliberately NOT granted to authenticated -- this is the
-- one delete path with no undo, so it runs only from cron.
--
-- Unscheduled first so the migration is safe to re-run: cron.schedule with an
-- existing name behaves differently across pg_cron versions (replace on newer,
-- error on older), and an error here would roll back the whole migration.
-- pg_cron is enabled from the dashboard on the hosted project; this makes the
-- migration self-sufficient on a fresh database. A no-op where it already exists.
create extension if not exists pg_cron;

do $$
begin
  perform cron.unschedule('purge-expired-deletions');
exception
  when others then null;  -- not scheduled yet, which is the normal first run
end $$;

select cron.schedule(
  'purge-expired-deletions',
  '0 3 * * *',
  $$select purge_expired_deletions(30);$$
);
