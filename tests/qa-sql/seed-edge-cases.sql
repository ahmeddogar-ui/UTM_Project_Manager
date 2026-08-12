-- QA seed: data states engineered to expose frontend bugs.
-- Everything is QA_ prefixed and removed by teardown.sql.
-- Deliberately MODEST in volume: admins/team_leads see all rows via
-- is_team_lead(), so this lands in real users' UI until torn down.
do $$
declare
  ev  text := 'QA_SE_20260719';
  bev text := 'QA_BE_20260719';
  prj text := 'QA_PRJ_20260719';
  assoc text := 'QA_ASSOC_20260719';
  twin  text := 'QA_TWIN_20260719';
  aname text;
  root uuid;
begin
  select name into aname from people where id = assoc;

  -- ── entities owned by the QA associate ────────────────────────────────────
  insert into small_events(id,name,priority,status,start_date,end_date)
    values (ev,'QA_20260719 Small Event','High','In progress','2026-07-20','2026-07-25')
    on conflict (id) do nothing;

  insert into big_events(id,name,priority,status,start_date,end_date)
    values (bev,'QA_20260719 Big Event','Medium','Not started','2026-08-01','2026-08-03')
    on conflict (id) do nothing;

  insert into projects(id,name,status,description)
    values (prj,'QA_20260719 Project','In progress','QA seed project')
    on conflict (id) do nothing;

  insert into event_individual_access(event_id,event_type,person_name,person_id,relationship)
    values (ev,'small',aname,assoc,'owner'), (bev,'big',aname,assoc,'owner')
    on conflict do nothing;

  insert into project_individual_access(project_id,person_name,person_id,relationship)
    values (prj,aname,assoc,'owner')
    on conflict do nothing;

  -- ── tasks: one per hostile input class ────────────────────────────────────
  insert into tasks(id,task,event_id,owner_id,owner,status,due_date,notes) values
    ('QA_T01_20260719','',                                    ev,assoc,aname,'Not started','2026-07-21',''),
    ('QA_T02_20260719','   ',                                 ev,assoc,aname,'Not started','2026-07-21',''),
    ('QA_T03_20260719',repeat('A',10000),                     ev,assoc,aname,'Not started','2026-07-21',''),
    ('QA_T04_20260719','QA_ 🎉🔥 emoji ☠️ zwj 👨‍👩‍👧‍👦',        ev,assoc,aname,'In progress','2026-07-22',''),
    ('QA_T05_20260719','QA_ عربي اختبار النص الطويل',          ev,assoc,aname,'In progress','2026-07-22',''),
    ('QA_T06_20260719','QA_ 中文测试 日本語 한국어',              ev,assoc,aname,'Complete','2026-07-23',''),
    ('QA_T07_20260719','QA_ <script>alert(1)</script>',        ev,assoc,aname,'Not started','2026-07-23',''),
    ('QA_T08_20260719','QA_ <img src=x onerror=alert(2)>',     ev,assoc,aname,'Not started','2026-07-23',''),
    ('QA_T09_20260719','QA_ https://example.com/a?b=1&c=2#d',  ev,assoc,aname,'Not started','2026-07-24',''),
    ('QA_T10_20260719','QA_ **bold** _it_ `code` # H1',        ev,assoc,aname,'Not started','2026-07-24',''),
    ('QA_T11_20260719','QA_ tab	newline test',                ev,assoc,aname,'Not started','2026-07-24',''),
    ('QA_T12_20260719','QA_ quote'' dquote" backslash\ pct%',  ev,assoc,aname,'Not started','2026-07-24',''),
    -- date edge cases
    ('QA_T13_20260719','QA_ null due date',                    ev,assoc,aname,'Not started',null,''),
    ('QA_T14_20260719','QA_ legacy DD/MM/YYYY',                ev,assoc,aname,'Not started','25/12/2026',''),
    ('QA_T15_20260719','QA_ garbage date',                     ev,assoc,aname,'Not started','not-a-date',''),
    ('QA_T16_20260719','QA_ far past',                         ev,assoc,aname,'Not started','1900-01-01',''),
    ('QA_T17_20260719','QA_ far future',                       ev,assoc,aname,'Not started','2999-12-31',''),
    ('QA_T18_20260719','QA_ empty-string date',                ev,assoc,aname,'Not started','',''),
    -- unknown enum-ish states the Kanban has no column for
    ('QA_T19_20260719','QA_ unknown status',                   ev,assoc,aname,'QA_BOGUS_STATUS','2026-07-25',''),
    ('QA_T20_20260719','QA_ empty status',                     ev,assoc,aname,'','2026-07-25',''),
    -- broken optional relationships
    ('QA_T21_20260719','QA_ orphan event ref',      'QA_NO_SUCH_EVENT',assoc,aname,'Not started','2026-07-25',''),
    ('QA_T22_20260719','QA_ no parent at all',                null,assoc,aname,'Not started','2026-07-25',''),
    -- duplicate-name collision pair (same owner NAME, different owner_id)
    ('QA_T23_20260719','QA_ owned by twin by id',              ev,twin, aname,'Not started','2026-07-26',''),
    -- long notes / markdown body
    ('QA_T24_20260719','QA_ long notes',                       ev,assoc,aname,'Not started','2026-07-26',repeat('lorem ipsum ',500))
  on conflict (id) do nothing;

  -- ── project items: deep nesting + an orphaned subtree ─────────────────────
  insert into project_items(root_project_id,name,status,due_date)
    values (prj,'QA_ root item','Not started','2026-07-28') returning id into root;
  insert into project_items(root_project_id,parent_item_id,name,status)
    values (prj,root,'QA_ child L2','In progress');

  raise notice 'seed complete';
end $$;
