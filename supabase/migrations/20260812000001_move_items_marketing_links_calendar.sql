-- =============================================================================
-- Three unrelated additions that happen to land together.
--
--   1. move_project_item()  -- a subproject can be dragged anywhere, including
--                              into a different project, the way a folder moves.
--   2. entity_marketing_requests / marketing_link_context
--                           -- an event or project can show the marketing
--                              requests raised for it, linked automatically.
--   3. calendar_feed()      -- two link targets corrected so a task inside a
--                              subproject points at that subproject.
--
-- ── A boundary worth stating ────────────────────────────────────────────────
--
-- The marketing request data lives in a DIFFERENT database (Neon), owned by a
-- different codebase. Nothing here references it: `request_id` is plain text
-- with no foreign key, because a foreign key cannot span two databases and
-- pretending otherwise would produce a constraint that silently never fires.
-- The join is resolved in the application, which reads the marketing database
-- read-only. That is the entire contact surface, deliberately.
-- =============================================================================


-- ── 1. Moving a subproject ──────────────────────────────────────────────────
--
-- Re-parenting is three writes that must not come apart: the item's own
-- parent_item_id, its root_project_id, and the root_project_id of every
-- descendant beneath it. Doing that from the client would mean a burst of
-- individual updates, each one separately refusable by RLS, with no way back
-- if the fourth one failed. One function, one transaction.
--
-- SECURITY DEFINER for the same reason soft_delete_entity is: the permission
-- question ("may I take it out of here, and may I put it in there") is asked
-- once, explicitly, rather than being inferred from whether a row update
-- happened to survive a policy.
--
-- Two permissions, not one. Moving is both a removal and an insertion, and the
-- destination is frequently something the mover has different rights over --
-- so the check is: may I write the item, AND may I write where it is going.

create or replace function move_project_item(
  p_item_id             uuid,
  p_new_parent_item_id  uuid,   -- null: top level of the destination project
  p_new_root_project_id text    -- null: keep the project it is already in
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item        project_items%rowtype;
  v_target_root text;
begin
  if current_person_id() is null then
    raise exception 'Not authenticated.';
  end if;

  -- Volunteers do not restructure anything, whatever they own. Checked before
  -- ownership, matching every other write path since 20260811000001.
  if is_volunteer() then
    raise exception 'You do not have permission to move this.';
  end if;

  select * into v_item from project_items
   where id = p_item_id and deleted_at is null;
  if not found then
    raise exception 'That subproject no longer exists.';
  end if;

  if not (is_org_member() or can_write_project_item(p_item_id)) then
    raise exception 'You do not have permission to move this.';
  end if;

  -- Resolve where it is going, and check the right to put something there.
  if p_new_parent_item_id is not null then
    select root_project_id into v_target_root
      from project_items
     where id = p_new_parent_item_id and deleted_at is null;
    if v_target_root is null then
      raise exception 'That destination no longer exists.';
    end if;
    if not (is_org_member() or can_write_project_item(p_new_parent_item_id)) then
      raise exception 'You do not have permission to move it there.';
    end if;
  else
    v_target_root := coalesce(p_new_root_project_id, v_item.root_project_id);
    if not exists (select 1 from projects where id = v_target_root and deleted_at is null) then
      raise exception 'That project no longer exists.';
    end if;
    if not (
      is_org_member()
      or exists (
        select 1 from project_individual_access pia
        where pia.project_id = v_target_root
          and pia.person_id = current_person_id()
          and pia.relationship = 'owner'
      )
      or is_project_owner_via_group(v_target_root)
    ) then
      raise exception 'You do not have permission to move it there.';
    end if;
  end if;

  -- The cycle guard. Dropping a folder inside itself is the one move that
  -- corrupts the tree rather than merely being wrong: the lineage walk would
  -- never terminate, and every function built on it -- access checks included
  -- -- walks that lineage.
  if p_new_parent_item_id = p_item_id then
    raise exception 'A subproject cannot be moved inside itself.';
  end if;
  if p_new_parent_item_id is not null and exists (
    select 1 from project_item_lineage(p_new_parent_item_id) anc
    where anc.item_id = p_item_id
  ) then
    raise exception 'A subproject cannot be moved inside one of its own subprojects.';
  end if;

  -- Nothing to do, and saying so is better than writing an identical row and
  -- reporting a successful move that changed nothing.
  if v_item.parent_item_id is not distinct from p_new_parent_item_id
     and v_item.root_project_id = v_target_root then
    return false;
  end if;

  update project_items
     set parent_item_id  = p_new_parent_item_id,
         root_project_id = v_target_root
   where id = p_item_id;

  -- Descendants keep their shape and change address. root_project_id is
  -- denormalised onto every item (20260801000002 made it a real foreign key),
  -- so a cross-project move that skipped this would leave children pointing at
  -- the project they used to be in -- which is exactly the orphan state that
  -- migration was written to clean up.
  if v_target_root <> v_item.root_project_id then
    with recursive descendants as (
      select id from project_items
       where parent_item_id = p_item_id and deleted_at is null
      union all
      select child.id from project_items child
        join descendants d on child.parent_item_id = d.id
       where child.deleted_at is null
    )
    update project_items
       set root_project_id = v_target_root
     where id in (select id from descendants);
  end if;

  return true;
end;
$$;

grant execute on function move_project_item to authenticated;


-- ── 2. Marketing requests against an event or project ───────────────────────

create table if not exists public.entity_marketing_requests (
  id          uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('big_event','small_event','project','subproject')),
  entity_id   text not null,
  -- A cuid in the marketing database. No foreign key: different database.
  request_id  text not null,
  linked_by   text references public.people(id) on delete set null,
  linked_at   timestamptz not null default now(),
  unique (entity_type, entity_id, request_id)
);

create index if not exists entity_marketing_requests_entity_idx
  on public.entity_marketing_requests (entity_type, entity_id);

alter table public.entity_marketing_requests enable row level security;

-- Reading follows the entity: if you can see the event, you can see that a
-- request exists for it. Whether you can open that request is the marketing
-- application's own question, asked on its own side.
drop policy if exists entity_marketing_requests_select on public.entity_marketing_requests;
create policy entity_marketing_requests_select on public.entity_marketing_requests
for select using (
  case entity_type
    when 'big_event'   then can_see_event(entity_id, 'big')
    when 'small_event' then can_see_event(entity_id, 'small')
    when 'project'     then can_see_project(entity_id)
    when 'subproject'  then can_see_project_item(entity_id::uuid)
    else false
  end
);

-- Linking is deliberately NOT an edit of the event. Anyone who can see the
-- thing may attach a request to it, volunteers included -- they are the people
-- most likely to raise one, and refusing them would leave a request stranded
-- with no way to show it where it belongs.
drop policy if exists entity_marketing_requests_insert on public.entity_marketing_requests;
create policy entity_marketing_requests_insert on public.entity_marketing_requests
for insert with check (
  linked_by = current_person_id()
  and case entity_type
    when 'big_event'   then can_see_event(entity_id, 'big')
    when 'small_event' then can_see_event(entity_id, 'small')
    when 'project'     then can_see_project(entity_id)
    when 'subproject'  then can_see_project_item(entity_id::uuid)
    else false
  end
);

-- Unlinking is an edit of the event, and is gated like one -- with the
-- exception that you may always detach something you attached yourself.
drop policy if exists entity_marketing_requests_delete on public.entity_marketing_requests;
create policy entity_marketing_requests_delete on public.entity_marketing_requests
for delete using (
  linked_by = current_person_id()
  or (
    not is_volunteer()
    and case entity_type
      when 'big_event'   then is_org_member() or is_event_owner(entity_id, 'big')
      when 'small_event' then is_org_member() or is_event_owner(entity_id, 'small')
      when 'project'     then is_org_member() or is_project_owner(entity_id)
      when 'subproject'  then is_org_member() or can_write_project_item(entity_id::uuid)
      else false
    end
  )
);

grant select, insert, delete on public.entity_marketing_requests to authenticated;


-- The automatic half.
--
-- The marketing request form belongs to another codebase and cannot be asked to
-- carry an event id through it. So the intent is recorded here instead: "this
-- person pressed Create request while looking at Frosh Week". When the event
-- page next loads, the application looks for requests that person created after
-- that moment and attaches them.
--
-- One row per person, replaced rather than appended: only the most recent
-- intent can be acted on, so an abandoned attempt cannot sit in a queue and
-- capture something unrelated a week later. The application ignores rows older
-- than its own window (30 minutes) and deletes the row once it has matched.
create table if not exists public.marketing_link_context (
  person_id   text primary key references public.people(id) on delete cascade,
  entity_type text not null check (entity_type in ('big_event','small_event','project','subproject')),
  entity_id   text not null,
  opened_at   timestamptz not null default now()
);

alter table public.marketing_link_context enable row level security;

drop policy if exists marketing_link_context_own on public.marketing_link_context;
create policy marketing_link_context_own on public.marketing_link_context
for all
using (person_id = current_person_id())
with check (person_id = current_person_id());

grant select, insert, update, delete on public.marketing_link_context to authenticated;


-- ── 3. Calendar feed: two link targets ──────────────────────────────────────
-- base: 20260720000010, which is the live definition. Only the url_path
-- expressions change; every filter and every visibility rule is preserved
-- verbatim.
--
-- What was wrong: a task inside a subproject fell through to
-- '/projects/<root>' or, if it carried no project_id, to '/my-work' -- so
-- clicking it in Google Calendar landed you on a page that does not contain it.
-- Project items pointed at their root project for the same reason. Both now
-- address the item directly, which is a real route (projects/[id] resolves
-- items as well as projects since 20260805000001).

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
           when t.parent_project_item_id is not null
             then '/projects/' || t.parent_project_item_id::text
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
         pi.due_date::date, pi.due_date::date, '/projects/' || pi.id::text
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
