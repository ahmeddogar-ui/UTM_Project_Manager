-- PROBE 3: data-integrity guards the frontend assumes exist. All rolled back.
-- Uses QA_ prefixed ids per the QA data convention.
do $$
declare
  r text := E'\n';
  ok text;
  batch uuid;
  n int;
  itemA uuid; itemB uuid;
begin
  -- 3a. Are status / priority validated at all? Frontend Kanban groups by status.
  begin
    insert into tasks(id, task, status, owner_id)
      values ('QA_20260719_T1','QA_20260719 status probe','NOT_A_REAL_STATUS','MBR-001');
    ok := 'ACCEPTED  <-- no CHECK constraint';
  exception when others then ok := 'rejected ('||sqlerrm||')';
  end;
  r := r || '3a tasks.status = "NOT_A_REAL_STATUS"      : ' || ok || E'\n';

  begin
    insert into big_events(id, name, status, priority)
      values ('QA_20260719_BE1','QA_20260719 probe','☠️ bogus','also-bogus');
    ok := 'ACCEPTED  <-- no CHECK constraint';
  exception when others then ok := 'rejected';
  end;
  r := r || '3b big_events.status/priority arbitrary    : ' || ok || E'\n';

  -- 3c. Orphan task: event_id pointing at an event that does not exist (no FK).
  begin
    insert into tasks(id, task, event_id) values ('QA_20260719_T2','QA_20260719 orphan','BE-DOES-NOT-EXIST');
    ok := 'ACCEPTED  <-- no FK on tasks.event_id';
  exception when others then ok := 'rejected';
  end;
  r := r || '3c tasks.event_id -> nonexistent event     : ' || ok || E'\n';

  begin
    insert into tasks(id, task, project_id) values ('QA_20260719_T3','QA_20260719 orphan2','PRJ-NOPE');
    ok := 'ACCEPTED  <-- no FK on tasks.project_id';
  exception when others then ok := 'rejected';
  end;
  r := r || '3d tasks.project_id -> nonexistent project : ' || ok || E'\n';

  -- 3e. Date columns are text. Is a garbage date accepted?
  begin
    insert into tasks(id, task, due_date) values ('QA_20260719_T4','QA_20260719 baddate','not-a-date');
    ok := 'ACCEPTED  <-- due_date is text, unvalidated';
  exception when others then ok := 'rejected';
  end;
  r := r || '3e tasks.due_date = "not-a-date"           : ' || ok || E'\n';

  -- 3f. Duplicate display name into the SAME event (unique is on person_name).
  begin
    insert into event_individual_access(event_id,event_type,person_name,person_id,relationship)
      values ('SE-009','small','Caroline Gombalova','MBR-016','collaborator');
    insert into event_individual_access(event_id,event_type,person_name,person_id,relationship)
      values ('SE-009','small','Caroline Gombalova','MBR-015','collaborator');
    ok := 'both inserted';
  exception when unique_violation then
    ok := 'UNIQUE VIOLATION <-- 2nd person of same name CANNOT be granted access';
  when others then ok := 'other: '||sqlerrm;
  end;
  r := r || '3f two people, same name, same event       : ' || ok || E'\n';

  -- 3g. Same for group membership.
  begin
    insert into group_members(group_id,person_name,person_id)
      select id,'Caroline Gombalova','MBR-016' from groups limit 1;
    insert into group_members(group_id,person_name,person_id)
      select id,'Caroline Gombalova','MBR-015' from groups limit 1;
    ok := 'both inserted';
  exception when unique_violation then
    ok := 'UNIQUE VIOLATION <-- 2nd person of same name CANNOT join the group';
  when others then ok := 'other: '||sqlerrm;
  end;
  r := r || '3g two people, same name, same group       : ' || ok || E'\n';

  -- 3h. project_items parent cycle -> infinite recursion in a tree render.
  begin
    insert into project_items(root_project_id,name) select id,'QA_20260719 A' from projects limit 1 returning id into itemA;
    insert into project_items(root_project_id,name,parent_item_id) select root_project_id,'QA_20260719 B',itemA from project_items where id=itemA returning id into itemB;
    update project_items set parent_item_id = itemB where id = itemA;
    ok := 'ACCEPTED  <-- A is parent of B and B is parent of A';
  exception when others then ok := 'rejected ('||sqlerrm||')';
  end;
  r := r || '3h project_items parent cycle A<->B        : ' || ok || E'\n';

  -- 3i. is_team_lead() when role is NULL (role column is nullable).
  begin
    update people set role = null where id = 'MBR-001';
    ok := 'no error on null role';
  exception when others then ok := 'rejected: '||sqlerrm;
  end;
  r := r || '3i people.role = NULL allowed              : ' || ok || E'\n';

  -- 3j. can_see default differs between the two visibility tables.
  r := r || '3j event_visibility.can_see  default       : ' ||
       (select coalesce(column_default,'?') from information_schema.columns
         where table_name='event_visibility' and column_name='can_see') || E'\n';
  r := r || '3k project_visibility.can_see default      : ' ||
       (select coalesce(column_default,'?') from information_schema.columns
         where table_name='project_visibility' and column_name='can_see') ||
       '   <-- inconsistent with event_visibility' || E'\n';

  raise exception E'PROBE3 RESULT %', r;
end $$;
