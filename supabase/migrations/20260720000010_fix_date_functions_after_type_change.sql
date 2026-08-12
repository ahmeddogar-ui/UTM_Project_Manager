-- BUG-023: the BUG-008 migration (20260720000008) converted tasks.due_date and
-- project_items.due_date from text to a real `date` type, but did NOT update the
-- SQL functions that still ran a TEXT regex on those columns:
--     ... and X.due_date ~ '^\d{4}-\d{2}-\d{2}$'
-- Against a `date` column that is `date ~ unknown`, which throws
-- "operator does not exist: date ~ unknown" and aborts the whole function.
--
-- Three functions were broken in production as a result:
--   * calendar_feed              -> the ICS calendar feed errored; Google served
--                                   stale cached entries, so calendars looked
--                                   "working" but were dead.
--   * get_due_task_reminders_v2  -> task due-date reminders stopped firing.
--   * get_due_project_item_reminders_v2 -> project-item reminders stopped firing.
-- (Event reminders were unaffected: events.start_date is still text.)
--
-- Fix: a `date` column is either a valid date or NULL, so the text shape-check is
-- both meaningless and broken. Each `X.due_date ~ '^\d{4}-\d{2}-\d{2}$'` becomes
-- `X.due_date is not null`. The event start_date/end_date regexes are left alone
-- (those columns are still text). Bodies below are the live definitions with only
-- that substitution applied.

-- ─── calendar_feed ───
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
$function$
;

-- ─── get_due_task_reminders_v2 ───
CREATE OR REPLACE FUNCTION public.get_due_task_reminders_v2(p_today date)
 RETURNS TABLE(task_id text, person_id text, title text, url_path text, due_on date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    and t.due_date is not null
    and t.due_date::date >= p_today
    and t.status not in ('Done', 'N/A')
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and t.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$function$
;

-- ─── get_due_project_item_reminders_v2 ───
CREATE OR REPLACE FUNCTION public.get_due_project_item_reminders_v2(p_today date)
 RETURNS TABLE(item_id text, person_id text, title text, url_path text, due_on date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  where r.due_date is not null
    and r.due_date::date >= p_today
    and r.status not in ('Done','N/A')
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    and r.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$function$
;

