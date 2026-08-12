-- =============================================================================
-- tasks.due_date has the same DD/MM/YYYY-vs-ISO split that
-- 20260705000007_normalize_event_dates_to_iso.sql fixed for big_events and
-- small_events. That migration only covered the two event tables; tasks was
-- left behind and the app has kept writing the old format since. Two write
-- paths disagree, exactly as they did for events:
--
--   - NewTaskDrawer.tsx / NewComponentDrawer.tsx (creation): ran the native
--     <input type="date"> value through isoToDDMMYYYY() before calling
--     createTask -- always DD/MM/YYYY.
--   - store.tsx updateTaskDueDate (inline edit in TasksTable): writes the
--     native <input type="date"> value straight through -- always ISO.
--
-- So the column is currently a mix of both. TasksTable.ddmmyyyyToISO()
-- tolerates either on read ("if (!str.includes('/')) return str"), which is
-- why this has gone unnoticed -- but anything doing exact text comparison
-- against a computed ISO date silently fails on half the rows. The calendar
-- feed (calendar_feed()) does exactly that, and so would any future task
-- reminder cron, which is the same trap 20260705000007 documented.
--
-- Decision: normalize to ISO, matching the events fix. The app-code half
-- lands in the same change (both drawers now pass the ISO value straight to
-- createTask instead of reformatting it).
--
-- This rewrites existing data in place, so it is written to be reversible and
-- to refuse anything it cannot convert unambiguously:
--
--   1. Originals are snapshotted into tasks_due_date_backup first. Restoring
--      is a one-liner (at the bottom of this file, commented out).
--
--   2. The match is an anchored regex, not `like '%/%'`. to_date() is lenient,
--      not strict: to_date('2026/07/20', 'DD/MM/YYYY') does not raise, it
--      silently returns a garbage date. A loose match would therefore convert
--      an unexpected format into a plausible-looking wrong day with no error
--      and no way back. Anything not matching DD/MM/YYYY exactly is left
--      alone, and the assertion below fails the migration if such a row
--      exists, rather than quietly skipping it.
--
-- Preview before running:
--
--   select id, due_date from tasks where due_date like '%/%';
-- =============================================================================

create table if not exists tasks_due_date_backup (
  task_id  text primary key,
  due_date text,
  backed_up_at timestamptz not null default now()
);

insert into tasks_due_date_backup (task_id, due_date)
select id, due_date from tasks where due_date like '%/%'
on conflict (task_id) do nothing;

-- Refuse to run if any slash-bearing date is not exactly DD/MM/YYYY -- that
-- would mean a format this migration was not written for, and converting it
-- blindly would corrupt it.
do $$
declare
  v_bad int;
begin
  select count(*) into v_bad
  from tasks
  where due_date like '%/%'
    and due_date !~ '^\d{1,2}/\d{1,2}/\d{4}$';

  if v_bad > 0 then
    raise exception
      'tasks.due_date has % row(s) with an unrecognised slash format. Inspect them before migrating: select id, due_date from tasks where due_date like ''%%/%%'' and due_date !~ ''^\d{1,2}/\d{1,2}/\d{4}$'';',
      v_bad;
  end if;
end $$;

update tasks
set due_date = to_char(to_date(due_date, 'DD/MM/YYYY'), 'YYYY-MM-DD')
where due_date ~ '^\d{1,2}/\d{1,2}/\d{4}$';

-- Rollback, if ever needed:
--
--   update tasks t
--   set due_date = b.due_date
--   from tasks_due_date_backup b
--   where b.task_id = t.id;
