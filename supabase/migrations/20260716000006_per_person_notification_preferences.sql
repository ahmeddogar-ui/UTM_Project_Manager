-- =============================================================================
-- Per-person notification preferences, replacing the global admin-only config.
--
-- notification_config (20260705000004) was one org-wide row per
-- (entity_type, reason), editable only by admins. That made "how much notice do
-- I want" a decision one person made for forty, and it hid the settings page
-- behind an admin gate most members could not even see. Notification volume is
-- a personal-tolerance question, so it moves to the person.
--
-- ── Shape ───────────────────────────────────────────────────────────────────
--
-- CATEGORY, not entity_type. Members do not think in big_event vs small_event
-- vs subproject -- they think events, projects, tasks. The mapping is:
--
--     big_event, small_event  -> 'event'
--     project, subproject     -> 'project'
--     task                    -> 'task'
--
-- notification_category() below is the single place that mapping lives.
--
-- 'created' and 'assigned' collapse into ONE toggle (notify_assigned). From the
-- recipient's side they are the same event -- work landed on me -- and differ
-- only in whether it landed at creation or later. Two checkboxes for one idea
-- is a settings page nobody reads. The distinct reasons survive in
-- notification_log, where they are the dedup key, so nothing about exactly-once
-- delivery changes.
--
-- ── No rows are seeded, deliberately ────────────────────────────────────────
--
-- A person with no row gets the defaults via coalesce() at every read site:
-- notified, three days' notice. So this migration needs no backfill, new people
-- need no provisioning, and a row only ever exists for someone who actually
-- changed something. The defaults live in the coalesce calls below and in the
-- table DEFAULTs, which are kept identical.
-- =============================================================================

create table public.notification_preferences (
  person_id            text    not null references public.people(id) on delete cascade,
  category             text    not null check (category in ('event', 'project', 'task')),
  notify_assigned      boolean not null default true,
  notify_reminder      boolean not null default true,
  reminder_offset_days integer not null default 3 check (reminder_offset_days between 0 and 30),
  updated_at           timestamptz not null default now(),
  primary key (person_id, category)
);

alter table public.notification_preferences enable row level security;

-- Yours and only yours, in every direction. Unlike notification_config there is
-- no admin exception: an admin has no business reading, let alone setting, how
-- much notice someone else wants.
create policy "notification_preferences_select" on public.notification_preferences
  for select using (current_person_id() = person_id);
create policy "notification_preferences_insert" on public.notification_preferences
  for insert with check (current_person_id() = person_id);
create policy "notification_preferences_update" on public.notification_preferences
  for update using (current_person_id() = person_id) with check (current_person_id() = person_id);
create policy "notification_preferences_delete" on public.notification_preferences
  for delete using (current_person_id() = person_id);

-- ── notification_kill_switch ────────────────────────────────────────────────
-- The one thing global config was genuinely good for: an incident lever.
--
-- If a notification path starts misfiring, per-person preferences are no help --
-- the only remedy would be a redeploy while forty phones buzz. This is one row
-- per category that an admin can flip to stop a category org-wide, instantly.
--
-- Deliberately asymmetric: an admin can turn a category OFF for everyone, but
-- CANNOT turn it on against someone's preference. Effective delivery is always
--
--     kill_switch AND person's own preference
--
-- so this can only ever subtract. It carries no offset and no per-person
-- fields, because an admin has no business deciding how much notice someone
-- else wants -- that was the whole problem with notification_config.
--
-- Readable by everyone (the settings page greys out a row an admin has
-- disabled, rather than lying that it is on); writable by admins only.
create table public.notification_kill_switch (
  category         text primary key check (category in ('event', 'project', 'task')),
  assigned_enabled boolean not null default true,
  reminder_enabled boolean not null default true,
  updated_at       timestamptz not null default now(),
  updated_by       text references public.people(id)
);

alter table public.notification_kill_switch enable row level security;

-- No insert/delete policy for any client role -- the three rows are seeded here
-- and the settings page only ever updates them.
create policy "kill_switch_select" on public.notification_kill_switch
  for select using (true);
create policy "kill_switch_update_admin" on public.notification_kill_switch
  for update using (is_admin()) with check (is_admin());

insert into public.notification_kill_switch (category) values
  ('event'), ('project'), ('task')
on conflict (category) do nothing;

-- ── notification_category ───────────────────────────────────────────────────
-- The one place entity_type -> category lives. Everything else calls this, so
-- adding an entity type later means editing one function.
create or replace function public.notification_category(p_entity_type text)
returns text
language sql
immutable
as $$
  select case p_entity_type
    when 'big_event'   then 'event'
    when 'small_event' then 'event'
    when 'project'     then 'project'
    when 'subproject'  then 'project'
    when 'task'        then 'task'
    else null
  end;
$$;

-- ── people_wanting_notification ─────────────────────────────────────────────
-- Filters a candidate recipient list down to those who actually want this kind
-- of notification. SECURITY DEFINER because the caller (the person doing the
-- assigning) cannot read anyone else's preferences under RLS -- and must not be
-- able to; they only get back a filtered list of ids, never the preferences
-- themselves.
--
-- A missing row means defaults, hence the left join + coalesce rather than an
-- inner join, which would silently notify nobody until they visited the
-- settings page.
create or replace function public.people_wanting_notification(
  p_person_ids text[],
  p_entity_type text,
  p_reason text  -- 'assigned' | 'reminder'
)
returns table (person_id text)
language sql
security definer
stable
set search_path = public
as $$
  select ids.id
  from unnest(coalesce(p_person_ids, array[]::text[])) as ids(id)
  left join notification_preferences np
    on np.person_id = ids.id
   and np.category = notification_category(p_entity_type)
  left join notification_kill_switch ks
    on ks.category = notification_category(p_entity_type)
  where case p_reason
    -- kill switch AND personal preference: an admin can only subtract.
    -- coalesce on the kill switch too, so a missing row fails open rather than
    -- silently muting a whole category.
    when 'assigned' then coalesce(ks.assigned_enabled, true) and coalesce(np.notify_assigned, true)
    when 'reminder' then coalesce(ks.reminder_enabled, true) and coalesce(np.notify_reminder, true)
    else true
  end;
$$;

grant execute on function public.people_wanting_notification to authenticated, anon;

-- ── get_due_event_reminders_v2 ──────────────────────────────────────────────
-- Per-person windows. The old version took one window computed from the global
-- offset; with each person choosing their own notice period, "the window" no
-- longer exists -- an event 5 days out is due for a reminder for the person who
-- asked for 7 days' notice and not for the person who asked for 3. So the
-- filter moves inside, per (event, person) pair.
--
-- Takes only p_today: the caller no longer knows enough to compute a window.
-- Returns one row per (event, person) rather than the old owner/collaborator
-- array shape, since each row now carries its own eligibility decision.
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

-- ── get_due_task_reminders_v2 ───────────────────────────────────────────────
-- Same per-person treatment for tasks. get_task_assignees (20260716000002)
-- already resolves owner_id plus group expansion, so it is reused rather than
-- restated.
create or replace function public.get_due_task_reminders_v2(p_today date)
returns table (
  task_id   text,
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
  where t.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and t.due_date::date >= p_today
    and t.status not in ('Done', 'N/A')
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and t.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_task_reminders_v2 to anon, authenticated;

-- ── get_my_notification_preferences ─────────────────────────────────────────
-- The settings page's read. Returns all three categories whether or not a row
-- exists, so the UI always renders three rows and never has to know that "no
-- row" means "defaults".
create or replace function public.get_my_notification_preferences()
returns table (
  category             text,
  notify_assigned      boolean,
  notify_reminder      boolean,
  reminder_offset_days integer,
  assigned_locked_off  boolean,
  reminder_locked_off  boolean
)
language sql
security definer
stable
set search_path = public
as $$
  select
    c.category,
    coalesce(np.notify_assigned, true),
    coalesce(np.notify_reminder, true),
    coalesce(np.reminder_offset_days, 3),
    -- The kill switch is surfaced separately rather than folded into the
    -- toggle. The page must show the person's own setting AND tell them an
    -- admin has this category switched off org-wide -- silently rendering
    -- their preference as "off" would be a lie about what they chose, and
    -- flipping it back on would look broken.
    not coalesce(ks.assigned_enabled, true),
    not coalesce(ks.reminder_enabled, true)
  from (values ('event'), ('project'), ('task')) as c(category)
  left join notification_preferences np
    on np.person_id = current_person_id() and np.category = c.category
  left join notification_kill_switch ks on ks.category = c.category;
$$;

grant execute on function public.get_my_notification_preferences to authenticated;

-- ── set_my_notification_preference ──────────────────────────────────────────
-- Upsert for one category. Self-guarded on current_person_id() so it cannot be
-- used to write someone else's row even though it runs SECURITY DEFINER --
-- same pattern as upsert_drive_token (20260630000004).
create or replace function public.set_my_notification_preference(
  p_category text,
  p_notify_assigned boolean,
  p_notify_reminder boolean,
  p_reminder_offset_days integer
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person_id text := current_person_id();
begin
  if v_person_id is null then
    return;
  end if;

  insert into notification_preferences
    (person_id, category, notify_assigned, notify_reminder, reminder_offset_days, updated_at)
  values
    (v_person_id, p_category, p_notify_assigned, p_notify_reminder, p_reminder_offset_days, now())
  on conflict (person_id, category) do update
    set notify_assigned      = excluded.notify_assigned,
        notify_reminder      = excluded.notify_reminder,
        reminder_offset_days = excluded.reminder_offset_days,
        updated_at           = now();
end;
$$;

grant execute on function public.set_my_notification_preference to authenticated;

-- ── set_kill_switch ─────────────────────────────────────────────────────────
-- Admin-only, and guarded here rather than relying solely on the table's RLS,
-- so the check is visible at the call site. Returns false for a non-admin
-- instead of raising, letting the UI report a refusal rather than a crash.
create or replace function public.set_kill_switch(
  p_category text,
  p_assigned_enabled boolean,
  p_reminder_enabled boolean
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    return false;
  end if;

  update notification_kill_switch
  set assigned_enabled = p_assigned_enabled,
      reminder_enabled = p_reminder_enabled,
      updated_at = now(),
      updated_by = current_person_id()
  where category = p_category;

  return true;
end;
$$;

grant execute on function public.set_kill_switch to authenticated;

-- ── get_kill_switch ─────────────────────────────────────────────────────────
-- The admin panel's read. Everyone may read the switch (the settings page needs
-- it to explain a greyed-out row), so no admin guard here -- the guard is on
-- writing.
create or replace function public.get_kill_switch()
returns table (
  category         text,
  assigned_enabled boolean,
  reminder_enabled boolean
)
language sql
security definer
stable
set search_path = public
as $$
  select category, assigned_enabled, reminder_enabled
  from notification_kill_switch
  order by category;
$$;

grant execute on function public.get_kill_switch to authenticated;

-- notification_config is now unread by any code path. Left in place rather than
-- dropped: it holds the old global settings, and dropping a table is not worth
-- doing in the same change that stops reading it. Safe to drop once this has
-- been live for a while.
comment on table public.notification_config is
  'SUPERSEDED by notification_preferences (per-person). No code reads this as of 20260716000006. Safe to drop.';
