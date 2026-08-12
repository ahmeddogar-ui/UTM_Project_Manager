-- =============================================================================
-- Reminders for the 'project' category.
--
-- The settings page had a dead row: Projects showed an "assigned" toggle but no
-- reminder, because the projects table has no date column at all -- there was
-- genuinely nothing to remind anyone about.
--
-- But project_items DOES have due_date, and project_items are what the UI calls
-- subprojects and project tasks. Those are the dated, ownable things inside a
-- project, and they are exactly what a project-category reminder should be
-- about. So the row becomes real rather than staying a disabled placeholder.
--
-- Every project_items.due_date is currently null -- nobody sets them yet. That
-- is fine and is the point: the plumbing is in place, so the first person who
-- sets one gets reminded, with no further code. A toggle wired to nothing would
-- have been a lying UI; this one does what it says the moment there is data.
--
-- If projects themselves ever gain a due date, extend this function with a
-- second union branch. Nothing else has to change: the category, the
-- preferences, the UI and the cron already exist.
-- =============================================================================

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
  select
    pi.id::text,
    pio.person_id,
    coalesce(nullif(pi.name, ''), 'Untitled Item'),
    '/projects/' || pi.root_project_id,
    pi.due_date::date
  from project_items pi
  join project_item_owners pio on pio.item_id = pi.id
  left join notification_preferences np
    on np.person_id = pio.person_id and np.category = 'project'
  left join notification_kill_switch ks on ks.category = 'project'
  where pi.due_date ~ '^\d{4}-\d{2}-\d{2}$'
    and pi.due_date::date >= p_today
    and pi.status not in ('Done', 'N/A')
    and pio.person_id is not null
    and coalesce(ks.reminder_enabled, true)
    and coalesce(np.notify_reminder, true)
    -- Each person's own notice period, same as events and tasks.
    and pi.due_date::date <= p_today + coalesce(np.reminder_offset_days, 3);
$$;

grant execute on function public.get_due_project_item_reminders_v2 to anon, authenticated;

-- ── rearm_reminder_on_date_change, corrected for uuid ids ───────────────────
-- 20260716000004's version compares `entity_id = new.id`. That works for
-- big_events / small_events / tasks, whose ids are text, but project_items.id
-- is uuid -- and notification_log.entity_id is text, so attaching the original
-- trigger to project_items would throw "operator does not exist: text = uuid"
-- on every update to a project item. Not a reminder bug: an every-single-edit
-- bug.
--
-- Reading the id out of to_jsonb(new) instead makes it text regardless of the
-- column's real type, which is the same reason the date columns are read that
-- way. Redefined here rather than in a separate migration so the fix lands with
-- the trigger that needs it; the three existing triggers pick it up
-- automatically, unchanged in behaviour.
create or replace function rearm_reminder_on_date_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entity_type text := TG_ARGV[0];
  v_date_col    text := TG_ARGV[1];
  v_reason      text := TG_ARGV[2];
  v_old_date    text;
  v_new_date    text;
  v_id          text;
begin
  v_old_date := to_jsonb(old) ->> v_date_col;
  v_new_date := to_jsonb(new) ->> v_date_col;
  v_id       := to_jsonb(new) ->> 'id';

  -- `is distinct from` rather than `<>` so a null -> date transition (a date
  -- being set for the first time) also arms the reminder.
  if v_old_date is distinct from v_new_date then
    delete from notification_log
    where entity_type = v_entity_type
      and entity_id = v_id
      and reason = v_reason;
  end if;

  return new;
end;
$$;

-- Re-arm on date change, same as big_events / small_events / tasks got in
-- 20260716000004. Without this, moving a subproject's due date would leave the
-- old notification_log row in place and the reminder could never fire again
-- against the new date.
drop trigger if exists project_items_rearm_reminder on project_items;
create trigger project_items_rearm_reminder
  after update on project_items
  for each row execute function rearm_reminder_on_date_change('subproject', 'due_date', 'project_item_reminder');
