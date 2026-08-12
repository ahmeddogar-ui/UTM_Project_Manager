-- Web Push infrastructure: subscription storage, idempotent send log, and
-- the SECURITY DEFINER functions that let the Node send module and the
-- session-less cron route do cross-person work without a service-role key
-- (this codebase deliberately has none — see drive_tokens migration
-- 20260630000004 for the established convention this follows).
--
-- Everything is keyed on people.id (text), never auth.users.id, matching
-- every other table in this schema. current_person_id() (20260620000003)
-- is the existing helper that maps auth.uid() -> people.id.

-- ── push_subscriptions ───────────────────────────────────────────────────
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  person_id text not null references public.people(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table public.push_subscriptions enable row level security;

create policy "own subscriptions - select"
  on public.push_subscriptions for select using (current_person_id() = person_id);
create policy "own subscriptions - insert"
  on public.push_subscriptions for insert with check (current_person_id() = person_id);
create policy "own subscriptions - update"
  on public.push_subscriptions for update
  using (current_person_id() = person_id) with check (current_person_id() = person_id);
create policy "own subscriptions - delete"
  on public.push_subscriptions for delete using (current_person_id() = person_id);

-- ── notification_log ─────────────────────────────────────────────────────
-- entity_id is text: unifies uuid PKs (projects, project_items) and
-- client-generated string/int-style ids (big_events, small_events, tasks).
create table public.notification_log (
  id uuid primary key default gen_random_uuid(),
  person_id text not null references public.people(id) on delete cascade,
  entity_type text not null,   -- 'project' | 'subproject' | 'task' | 'big_event' | 'small_event'
  entity_id text not null,
  reason text not null,        -- 'created' | 'event_3d' — no 'due_3d': task reminders are out of scope
  created_at timestamptz not null default now(),
  unique (person_id, entity_type, entity_id, reason)
);

alter table public.notification_log enable row level security;

create policy "own log - select"
  on public.notification_log for select using (current_person_id() = person_id);
-- No insert/update/delete policy for any client role. Writes only via
-- log_notification_attempt() below.

-- ── SECURITY DEFINER functions ───────────────────────────────────────────
-- drive_tokens (20260630000004) is the established convention this matches:
-- language sql/plpgsql, security definer, set search_path = public. Note
-- that migration itself never adds an explicit GRANT statement — new
-- functions get PostgreSQL's default EXECUTE-to-PUBLIC grant, which is what
-- makes them callable via the anon/authenticated PostgREST roles at all.
-- We grant explicitly below anyway, since one of these functions (the
-- due-reminders scan) specifically needs anon (no-session, cron) access and
-- the others don't — being explicit documents that split instead of relying
-- on an implicit default. Flagging this as a deliberate, minor divergence
-- from drive_tokens' literal style, not a silent one.

-- 1. Idempotent log write for an arbitrary person_id. Returns true if this
--    was a new (person_id, entity_type, entity_id, reason) — false if
--    already logged (unique_violation), meaning "already sent, skip".
create or replace function public.log_notification_attempt(
  p_person_id text, p_entity_type text, p_entity_id text, p_reason text
) returns boolean
language plpgsql security definer set search_path = public as $$
begin
  insert into public.notification_log (person_id, entity_type, entity_id, reason)
  values (p_person_id, p_entity_type, p_entity_id, p_reason);
  return true;
exception when unique_violation then
  return false;
end;
$$;

-- 2. Read another person's push subscriptions (needed because the caller
--    is usually notifying someone other than themselves).
create or replace function public.get_push_subscriptions_for_person(p_person_id text)
returns setof public.push_subscriptions
language sql security definer set search_path = public as $$
  select * from public.push_subscriptions where person_id = p_person_id;
$$;

-- 3. Delete a dead subscription by endpoint, regardless of whose it is
--    (called after a 404/410 from the push service, on someone else's row).
create or replace function public.delete_push_subscription(p_endpoint text)
returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions where endpoint = p_endpoint;
$$;

-- 4. Cross-person 3-day-reminder scan for big_events + small_events only.
--    No task equivalent: task reminders are out of scope for this version.
--    Reachable via anon-key RPC with no session (the cron route has none) —
--    gated only by the calling route's CRON_SECRET check, not by DB auth.
--    Returns one row per (event, owner) pair; an event with zero resolved
--    owners still returns one row with owner_id = null so its collaborators
--    are not silently skipped. Per the recipient-resolution decision:
--      owner        = big_event_owners / small_event_owners . person_id
--      collaborator = event_individual_access WHERE relationship = 'collaborator'
--    (event_individual_access rows with relationship = 'owner' — the
--    auto-granted creator — are deliberately NOT treated as collaborators
--    here, to avoid double-counting against the dedicated owners table.)
create or replace function public.get_due_event_reminders(p_target_date date)
returns table(event_id text, event_kind text, owner_id text, collaborator_ids text[], title text)
language sql security definer set search_path = public as $$
  with big_due as (
    select id, name from public.big_events where start_date = p_target_date::text
  ),
  big_owner_ids as (
    select bd.id as event_id, beo.person_id as owner_id
    from big_due bd
    left join public.big_event_owners beo
      on beo.big_event_id = bd.id and beo.person_id is not null
  ),
  big_collab_ids as (
    select event_id, array_agg(distinct person_id) as collaborator_ids
    from public.event_individual_access
    where event_type = 'big' and relationship = 'collaborator' and person_id is not null
    group by event_id
  ),
  small_due as (
    select id, name from public.small_events where start_date = p_target_date::text
  ),
  small_owner_ids as (
    select sd.id as event_id, seo.person_id as owner_id
    from small_due sd
    left join public.small_event_owners seo
      on seo.small_event_id = sd.id and seo.person_id is not null
  ),
  small_collab_ids as (
    select event_id, array_agg(distinct person_id) as collaborator_ids
    from public.event_individual_access
    where event_type = 'small' and relationship = 'collaborator' and person_id is not null
    group by event_id
  )
  select boi.event_id, 'big'::text as event_kind, boi.owner_id,
         coalesce(bc.collaborator_ids, array[]::text[]) as collaborator_ids,
         bd.name as title
  from big_owner_ids boi
  join big_due bd on bd.id = boi.event_id
  left join big_collab_ids bc on bc.event_id = boi.event_id
  union all
  select soi.event_id, 'small'::text as event_kind, soi.owner_id,
         coalesce(sc.collaborator_ids, array[]::text[]) as collaborator_ids,
         sd.name as title
  from small_owner_ids soi
  join small_due sd on sd.id = soi.event_id
  left join small_collab_ids sc on sc.event_id = soi.event_id;
$$;

grant execute on function public.log_notification_attempt to authenticated;
grant execute on function public.get_push_subscriptions_for_person to authenticated;
grant execute on function public.delete_push_subscription to authenticated;
grant execute on function public.get_due_event_reminders to anon;
