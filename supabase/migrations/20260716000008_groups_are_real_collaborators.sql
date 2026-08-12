-- =============================================================================
-- Make a group collaborator behave exactly like adding each member by hand.
--
-- Today a group attached to an event via event_visibility gets read access
-- through RLS -- and nothing else. get_creation_recipients, calendar_feed and
-- the reminder functions all read event_individual_access / *_owners, which are
-- person-only. So "the Marketing Team is on Frosh" means Marketing can find it
-- if they go looking. Nobody is told, it is on nobody's calendar, and nobody is
-- reminded. Collaborator is a hollow title for a group.
--
-- This teaches the three resolvers to look THROUGH a group to its members, so
-- group membership grants the same notifications, calendar entries and
-- reminders as being named individually.
--
-- ── Why expansion at read time, not copied rows ─────────────────────────────
--
-- The shortcut would be to insert one event_individual_access row per member
-- when a group is picked. That is wrong: it snapshots membership at click time.
-- Someone who leaves Marketing next month stays attached to every event
-- Marketing was ever added to, forever, with no trace of why. Resolving
-- group_members on every read means membership is always current -- add someone
-- to a group and they appear on its events; remove them and they are gone.
--
-- ── can_see ─────────────────────────────────────────────────────────────────
--
-- These functions honour `event_visibility.can_see` / `project_visibility.can_see`.
-- The RLS policies (20260620000009) do NOT -- `can_see` appears in none of
-- them, so a group unchecked in the permissions drawer keeps its read access.
-- That is a real bug, flagged separately; it is not reproduced here. The
-- consequence in the meantime is conservative and safe: an unchecked group can
-- still see the event, but is not notified about it.
--
-- No RLS is touched by this migration. Group read access already works; only
-- the notification and calendar layers were blind to it.
-- =============================================================================

-- ── get_creation_recipients ─────────────────────────────────────────────────
-- Adds group branches to every entity type. Rebuilt in full rather than
-- patched: the union is one statement and a partial edit would be unreadable.
-- Person branches are unchanged from 20260705000005.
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
  -- ── big_event ──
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

  -- NEW: members of any group given sight of this event are collaborators in
  -- every sense that matters, so they are resolved the same way.
  union all
  select gm.person_id, 'collaborator'::text
  from event_visibility ev
  join group_members gm on gm.group_id = ev.group_id
  where p_entity_type = 'big_event'
    and ev.event_id = p_entity_id
    and ev.event_type = 'big'
    and ev.can_see
    and gm.person_id is not null

  -- ── small_event ──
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
  select gm.person_id, 'collaborator'::text
  from event_visibility ev
  join group_members gm on gm.group_id = ev.group_id
  where p_entity_type = 'small_event'
    and ev.event_id = p_entity_id
    and ev.event_type = 'small'
    and ev.can_see
    and gm.person_id is not null

  -- ── project ──
  union all
  select person_id, relationship
  from project_individual_access
  where p_entity_type = 'project'
    and project_id = p_entity_id
    and relationship in ('owner', 'collaborator')
    and person_id is not null

  union all
  select gm.person_id, 'collaborator'::text
  from project_visibility pv
  join group_members gm on gm.group_id = pv.group_id
  where p_entity_type = 'project'
    and pv.project_id = p_entity_id
    and pv.can_see
    and gm.person_id is not null

  -- ── subproject ──
  -- project_items.id is uuid, unlike every other entity_id here. UNION ALL
  -- evaluates every branch regardless of p_entity_type, so casting p_entity_id
  -- to uuid would throw for a text id like 'T-045'. Cast the uuid column to
  -- text instead -- that direction never fails.
  union all
  select person_id, 'owner'::text
  from project_item_owners
  where p_entity_type = 'subproject'
    and item_id::text = p_entity_id
    and person_id is not null

  -- Subprojects inherit the parent project's collaborators, never its owners --
  -- a live, confirmed decision (WEBPUSH.md Deliverable 10).
  union all
  select pia.person_id, 'collaborator'::text
  from project_individual_access pia
  join project_items pi on pi.root_project_id = pia.project_id
  where p_entity_type = 'subproject'
    and pi.id::text = p_entity_id
    and pia.relationship = 'collaborator'
    and pia.person_id is not null

  -- ...and, now, the parent project's visibility groups, on the same rule.
  union all
  select gm.person_id, 'collaborator'::text
  from project_visibility pv
  join project_items pi on pi.root_project_id = pv.project_id
  join group_members gm on gm.group_id = pv.group_id
  where p_entity_type = 'subproject'
    and pi.id::text = p_entity_id
    and pv.can_see
    and gm.person_id is not null

  -- ── task ──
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

-- ── calendar_feed ───────────────────────────────────────────────────────────
-- Same treatment: a group given sight of an event now puts that event on every
-- member's calendar, exactly as naming them individually would. Rebuilt in full
-- (see 20260712000003 for the original and its full rationale).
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
  -- small events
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

  -- big events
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

  -- tasks (owned directly, or via a group the person belongs to)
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

  -- project items (subprojects / project tasks)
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
      where pio.item_id = pi.id and pio.person_id = p_person_id
    );
$$;

revoke execute on function calendar_feed(text) from public, anon, authenticated;

-- ── get_due_event_reminders_v2 ──────────────────────────────────────────────
-- Group members now get event reminders, on their own notice period and their
-- own on/off toggle, exactly as if named individually. Rebuilt in full (see
-- 20260716000006 for the per-person rationale).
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
    select e.id, e.kind, e.name, e.start_on, beo.person_id
    from ev e
    join big_event_owners beo on beo.big_event_id = e.id
    where e.kind = 'big' and beo.person_id is not null

    union

    select e.id, e.kind, e.name, e.start_on, seo.person_id
    from ev e
    join small_event_owners seo on seo.small_event_id = e.id
    where e.kind = 'small' and seo.person_id is not null

    union

    select e.id, e.kind, e.name, e.start_on, eia.person_id
    from ev e
    join event_individual_access eia
      on eia.event_id = e.id and eia.event_type = e.kind
    where eia.relationship = 'collaborator' and eia.person_id is not null

    union

    -- NEW: everyone in a group that can see this event.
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

-- No server-side resolver for the UI's "who is under this umbrella" display:
-- the client store already loads every group with its members (loadData in
-- lib/store.tsx), so the drawer expands the group from state it already holds.
-- A function here would be a second source of truth and an extra round trip for
-- data already in memory.
