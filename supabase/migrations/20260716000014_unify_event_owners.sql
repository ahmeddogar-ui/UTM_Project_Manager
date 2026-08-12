-- =============================================================================
-- Unify event ownership onto event_individual_access.
--
-- ⚠ THIS MIGRATION CREATES ROWS. It backfills event_individual_access from the
-- two owner tables. event_individual_access is snapshotted first (see step 0);
-- nothing is deleted and the source tables are left untouched.
--
-- ── The bug being fixed ─────────────────────────────────────────────────────
--
-- Events carry TWO owner representations, and they feed opposite halves of the
-- system:
--
--   big_event_owners / small_event_owners   →  get_creation_recipients,
--                                              calendar_feed,
--                                              get_due_event_reminders_v2
--
--   event_individual_access (relationship   →  big_events_update,
--   = 'owner')                                 small_events_update,
--                                              big_events_select, and
--                                              essentially every other policy
--
-- So an owner recorded in big_event_owners is notified about the event, gets it
-- on their calendar, and receives reminders -- while being unable to open or
-- edit it. Precisely inverted: told about a thing they have no access to.
--
-- big_event_owners is the worse of the two. Grepping every migration, it is
-- referenced only by 20260620000009 to enable RLS and define its own
-- select/write policies. No big_events_select or big_events_update has ever
-- consulted it. Being a big-event owner has never granted anything.
-- small_event_owners at least appears in small_events_select, so small-event
-- owners could read but not write.
--
-- The application never closed the gap either: updateBigEvent writes only
-- big_event_owners (lib/store.tsx), so anyone made an owner after creation got
-- no event_individual_access row at all. The single person with real access was
-- whoever created the event, because creation inserts that row explicitly.
--
-- ── Why unify rather than patch ─────────────────────────────────────────────
--
-- Teaching the policies to ALSO read the owner tables would work and would keep
-- two sources of truth for one fact, guaranteeing they drift again the first
-- time anything writes one without the other -- which is exactly how this bug
-- arose.
--
-- Projects already demonstrate the fix: projects.owners derives from
-- project_individual_access, the same table the project policies read. One
-- table, one answer, no split. Events are brought to that shape.
--
-- ── What happens to the old tables ──────────────────────────────────────────
--
-- big_event_owners and small_event_owners are NOT dropped. After this migration
-- nothing reads them, but keeping them costs nothing and means the backfill can
-- be re-derived if anything looks wrong. Drop them in a later migration once
-- this has run in production for a while.
-- =============================================================================


-- ── 0. Snapshot ─────────────────────────────────────────────────────────────
-- Only event_individual_access is modified. Restoring it plus re-running the
-- resolver definitions from 20260716000013 fully reverts this migration.
create table if not exists event_individual_access_backup_000014 as
select * from event_individual_access;


-- ── 1. Backfill: small_event_owners → event_individual_access ───────────────
-- small_event_owners is (small_event_id, person_id NOT NULL) with no name
-- column, so the display name is resolved from people. UNIQUE on
-- event_individual_access is (event_id, person_name), so a person already
-- present as a collaborator is PROMOTED to owner rather than duplicated.

insert into event_individual_access (event_id, event_type, person_name, person_id, relationship)
select seo.small_event_id, 'small', p.name, p.id, 'owner'
from small_event_owners seo
join people p on p.id = seo.person_id
on conflict (event_id, person_name) do update
  set relationship = 'owner',
      person_id = coalesce(event_individual_access.person_id, excluded.person_id);


-- ── 2. Backfill: big_event_owners → event_individual_access ────────────────
-- big_event_owners is (big_event_id, person_name) with a person_id added later
-- and left nullable. Identity is resolved from person_id first, falling back to
-- an exact name match. The lateral LIMIT 1 keeps one person per source row --
-- without it, a row matching on both columns could fan out into duplicates.

with resolved as (
  select
    beo.big_event_id as event_id,
    coalesce(p.name, beo.person_name) as person_name,
    p.id as person_id
  from big_event_owners beo
  left join lateral (
    select pp.id, pp.name
    from people pp
    where pp.id = beo.person_id
       or (beo.person_id is null and pp.name = beo.person_name)
    limit 1
  ) p on true
)
insert into event_individual_access (event_id, event_type, person_name, person_id, relationship)
select event_id, 'big', person_name, person_id, 'owner'
from resolved
on conflict (event_id, person_name) do update
  set relationship = 'owner',
      person_id = coalesce(event_individual_access.person_id, excluded.person_id);


-- ── 3. Repoint the resolvers ────────────────────────────────────────────────
-- These three read the owner tables. They now read event_individual_access, so
-- notification, calendar and reminder recipients are drawn from the same table
-- that decides access. Rebuilt from their 20260716000013 definitions with only
-- the owner branches changed.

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
  -- big_event: owners AND collaborators now come from one table
  select person_id, relationship
  from event_individual_access
  where p_entity_type = 'big_event'
    and event_id = p_entity_id
    and event_type = 'big'
    and relationship in ('owner', 'collaborator')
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

  -- small_event
  union all
  select person_id, relationship
  from event_individual_access
  where p_entity_type = 'small_event'
    and event_id = p_entity_id
    and event_type = 'small'
    and relationship in ('owner', 'collaborator')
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

  -- project (already unified on project_individual_access)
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

  -- subproject
  union all
  select person_id, 'owner'::text
  from project_item_owners
  where p_entity_type = 'subproject'
    and item_id::text = p_entity_id
    and person_id is not null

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

  -- task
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


-- calendar_feed: the event branches previously tested *_owners for ownership and
-- event_individual_access only for `relationship = 'collaborator'`. Both roles
-- now come from event_individual_access, so the relationship filter is dropped
-- -- an owner and a collaborator both belong on the calendar.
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
        select 1 from event_individual_access eia
        where eia.event_id = se.id
          and eia.event_type = 'small'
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
        select 1 from event_individual_access eia
        where eia.event_id = be.id
          and eia.event_type = 'big'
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


-- get_due_event_reminders_v2: same treatment. The two owner-table joins collapse
-- into the single event_individual_access branch, which now carries both roles.
create or replace function public.get_due_event_reminders_v2(p_today date)
returns table (
  event_id   text,
  event_kind text,
  person_id  text,
  title      text,
  start_on   date
)
language sql
security definer
stable
set search_path = public
as $$
  with ev as (
    select id, coalesce(nullif(name, ''), 'Untitled Event') as name,
           start_date::date as start_on, 'big'::text as kind
    from big_events
    where start_date ~ '^\d{4}-\d{2}-\d{2}$'
      and start_date::date >= p_today
      and status not in ('Done', 'N/A')
    union all
    select id, coalesce(nullif(name, ''), 'Untitled Event'),
           start_date::date, 'small'::text
    from small_events
    where start_date ~ '^\d{4}-\d{2}-\d{2}$'
      and start_date::date >= p_today
      and status not in ('Done', 'N/A')
  ),
  recips as (
    select e.id, e.kind, e.name, e.start_on, eia.person_id
    from ev e
    join event_individual_access eia
      on eia.event_id = e.id and eia.event_type = e.kind
    where eia.relationship in ('owner', 'collaborator')
      and eia.person_id is not null

    union

    select e.id, e.kind, e.name, e.start_on, gm.person_id
    from ev e
    join event_visibility evis
      on evis.event_id = e.id and evis.event_type = e.kind
    join group_members gm on gm.group_id = evis.group_id
    where evis.can_see and gm.person_id is not null
  )
  select r.id, r.kind, r.person_id, r.name, r.start_on
  from recips r
  left join notification_preferences np
    on np.person_id = r.person_id and np.category = 'event'
  left join notification_kill_switch ks on ks.category = 'event'
  where coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and r.start_on <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_event_reminders_v2 to anon, authenticated;


-- ── 4. Verification ─────────────────────────────────────────────────────────
-- Every former owner should now hold an event_individual_access owner row.
-- Both queries should return 0.
--
--   select count(*) from big_event_owners beo
--   where not exists (
--     select 1 from event_individual_access eia
--     where eia.event_id = beo.big_event_id and eia.event_type = 'big'
--       and eia.relationship = 'owner'
--       and (eia.person_id = beo.person_id or eia.person_name = beo.person_name)
--   );
--
--   select count(*) from small_event_owners seo
--   where not exists (
--     select 1 from event_individual_access eia
--     where eia.event_id = seo.small_event_id and eia.event_type = 'small'
--       and eia.relationship = 'owner' and eia.person_id = seo.person_id
--   );
