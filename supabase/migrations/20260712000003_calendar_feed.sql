-- =============================================================================
-- Calendar feed: "everything assigned to me", as an ICS subscription.
--
-- Each person gets a secret feed URL (/api/calendar/<token>). Google Calendar
-- fetches that URL from its own servers with no cookie and no Supabase
-- session, so the token in the path IS the authentication -- there is nothing
-- else to authenticate with.
--
-- That constraint drives the function split below:
--
--   calendar_feed(p_person_id)      -- the real query. EXECUTE revoked from
--                                      anon and authenticated, so it is NOT
--                                      callable from outside the database.
--   calendar_feed_by_token(p_token) -- anon-callable wrapper. Resolves token
--                                      -> person, then calls the above.
--
-- The wrapper is the only public entry point, and it cannot be used to read
-- anyone else's feed without their secret token. This deliberately does not
-- follow get_due_event_reminders()'s pattern (anon-callable, taking the
-- lookup key directly, gated only at the application layer) -- that shape
-- would let any anon caller read any person's assignments by passing their
-- person_id, which is fine for a cron-only function but not for one whose
-- whole job is to be fetched from the public internet.
--
-- calendar_feed() is keyed on person_id, not token, on purpose: a future
-- server-side sync (writing these same rows into Google Calendar directly via
-- the service account) needs "give me person X's items" and can reuse this
-- function untouched. The delivery mechanism is meant to be swappable; the
-- query is the asset.
--
-- Scope -- what lands on a calendar, and how a person is attached to it:
--
--   small_events   start_date  small_event_owners
--                              + event_individual_access (collaborator)
--   big_events     start_date  big_event_owners
--                              + event_individual_access (collaborator)
--   tasks          due_date    tasks.owner_id
--                              + tasks.owner_group_id -> group_members
--   project_items  due_date    project_item_owners
--
-- Group-owned tasks expand through group_members -- otherwise every member of
-- a team-assigned task would see nothing. This mirrors get_creation_recipients().
--
-- component_tasks is deliberately absent: it is dead. No page reads it, and
-- the "tasks" shown on a big event are plain tasks rows carrying event_id
-- (NewComponentDrawer calls createTask, not createComponent).
--
-- projects are absent because the projects table has no date column.
--
-- Completed work disappears: status not in ('Done','N/A'). No sync needed --
-- the feed is regenerated from the database on every fetch, so marking
-- something Done removes it on Google's next poll, and a reassignment moves
-- it between calendars with no delete to propagate.
-- =============================================================================

-- ─── calendar_feeds ──────────────────────────────────────────────────────────
-- One secret token per person. Same shape and same write discipline as
-- drive_tokens: RLS lets a person read only their own row, there is no client
-- insert/update/delete policy at all, and the only write path is through the
-- SECURITY DEFINER functions below, each self-guarded against current_person_id().
create table public.calendar_feeds (
  person_id  text        not null references public.people(id) on delete cascade,
  token      text        not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (person_id)
);

alter table public.calendar_feeds enable row level security;

create policy "calendar_feeds_select" on public.calendar_feeds
for select using (
  current_person_id() = person_id
);

-- new_calendar_token(): 64 hex chars (~244 bits of randomness) from two v4
-- uuids. Deliberately avoids gen_random_bytes(), which lives in pgcrypto and
-- would add an extension dependency this schema does not otherwise have --
-- gen_random_uuid() is already used as a column default throughout.
create or replace function new_calendar_token()
returns text
language sql
volatile
as $$
  select replace(gen_random_uuid()::text, '-', '')
      || replace(gen_random_uuid()::text, '-', '');
$$;

-- get_or_create_calendar_token(): returns the caller's feed token, minting one
-- on first use. Idempotent -- calling it twice returns the same token, so the
-- page can call it on every render without churning the URL out from under a
-- calendar that is already subscribed.
create or replace function get_or_create_calendar_token()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person_id text := current_person_id();
  v_token     text;
begin
  if v_person_id is null then
    return null;
  end if;

  select token into v_token from calendar_feeds where person_id = v_person_id;
  if v_token is not null then
    return v_token;
  end if;

  insert into calendar_feeds (person_id, token)
  values (v_person_id, new_calendar_token())
  on conflict (person_id) do nothing;

  select token into v_token from calendar_feeds where person_id = v_person_id;
  return v_token;
end;
$$;

-- rotate_calendar_token(): mints a fresh token, invalidating the old URL.
-- The escape hatch for a leaked link -- anyone holding the old URL can read
-- the person's assignments until it is rotated.
create or replace function rotate_calendar_token()
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person_id text := current_person_id();
  v_token     text;
begin
  if v_person_id is null then
    return null;
  end if;

  insert into calendar_feeds (person_id, token)
  values (v_person_id, new_calendar_token())
  on conflict (person_id) do update
    set token = new_calendar_token(),
        updated_at = now();

  select token into v_token from calendar_feeds where person_id = v_person_id;
  return v_token;
end;
$$;

-- ─── calendar_feed ───────────────────────────────────────────────────────────
-- Dates are text columns, normalised to ISO (20260705000007 for events,
-- 20260712000001 for tasks). Rows are matched against an explicit ISO shape
-- before casting: a single malformed date must not raise and take the whole
-- feed down with it -- a bad row silently not appearing is the safe failure.
--
-- ends_on is inclusive here (the last day the item occupies). The ICS route
-- is responsible for adding the +1 day that DTEND requires, since DTEND on an
-- all-day VEVENT is exclusive.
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

-- Not reachable from the outside. The only caller is the wrapper below (and,
-- later, a server-side sync). See the header comment.
revoke execute on function calendar_feed(text) from public, anon, authenticated;

-- ─── calendar_feed_by_token ──────────────────────────────────────────────────
-- The public entry point, called by GET /api/calendar/<token> with an anon-key
-- client. Returns nothing for an unknown token rather than raising, so a
-- rotated or bogus URL yields an empty calendar instead of a 500.
create or replace function calendar_feed_by_token(p_token text)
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
  select f.*
  from calendar_feeds cf
  cross join lateral calendar_feed(cf.person_id) f
  where cf.token = p_token;
$$;

grant execute on function calendar_feed_by_token(text) to anon, authenticated;
grant execute on function get_or_create_calendar_token to authenticated;
grant execute on function rotate_calendar_token to authenticated;
