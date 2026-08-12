-- Read-path fixture on its OWN event (QA_RP), isolated from the workflow/
-- stale-state fixtures on QA_SE2 so those don't get disturbed.
-- Varied so sort/filter actually has something to chew on: mixed statuses,
-- owners, groups, null due dates, overdue, this-week, far-future, and a
-- deliberately ambiguous set for stable-sort checking.
do $$
declare
  ev text := 'QA_RP_20260720';
  assoc text := 'QA_ASSOC_20260719';
  lead text := 'QA_LEAD_20260719';
  an text; ln text;
begin
  select name into an from people where id = assoc;
  select name into ln from people where id = lead;

  insert into small_events(id,name,priority,status,start_date,end_date)
    values (ev,'QA_20260720 Read-path Event','Medium','In progress','2026-07-20','2026-08-30')
    on conflict (id) do nothing;
  insert into event_individual_access(event_id,event_type,person_name,person_id,relationship)
    values (ev,'small',an,assoc,'owner')
    on conflict do nothing;

  insert into tasks(id,task,event_id,owner_id,owner,status,due_date) values
    -- name sort: A/B/a/b for case handling; owner varies; due varies
    ('QA_RP01_20260720','banana',      ev,assoc,an,'Not started','2026-07-25'),
    ('QA_RP02_20260720','Apple',       ev,assoc,an,'In progress','2026-07-19'),  -- overdue (yesterday)
    ('QA_RP03_20260720','cherry',      ev,lead, ln,'Done',       '2026-07-22'),  -- done: hidden unless showCompleted
    ('QA_RP04_20260720','Date fruit',  ev,assoc,an,'Blocked',    null),          -- null due
    ('QA_RP05_20260720','elderberry',  ev,lead, ln,'Not started','2026-12-31'),  -- far future
    ('QA_RP06_20260720','fig',         ev,assoc,an,'N/A',        '2026-07-24'),   -- this week
    ('QA_RP07_20260720','Grape',       ev,null, null,'Not started','2026-07-23'), -- UNASSIGNED
    ('QA_RP08_20260720','honeydew',    ev,lead, ln,'In progress',null),           -- null due
    ('QA_RP09_20260720','Apple',       ev,assoc,an,'Not started','2026-07-25'),   -- dup name+due of nothing, tie-break
    ('QA_RP10_20260720','apple',       ev,lead, ln,'Not started','2026-07-25')    -- case tie with 09
  on conflict (id) do nothing;

  raise notice 'read-path seed done';
end $$;
