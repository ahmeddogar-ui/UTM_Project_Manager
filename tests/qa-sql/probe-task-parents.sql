-- Verifies 20260720000005: tasks can no longer reference a parent that is not
-- there, and hard-deleting an event takes its tasks with it.
-- Every write below rolls back.
do $$
declare
  r text := E'\n';
  n_orphans int;
  ev text;
  n_after int;
begin
  select count(*) into n_orphans from tasks t
   where (t.event_id is not null
          and not exists (select 1 from big_events b where b.id = t.event_id)
          and not exists (select 1 from small_events s where s.id = t.event_id))
      or (t.project_id is not null
          and not exists (select 1 from projects p where p.id = t.project_id));
  r := r || 'orphans remaining        : ' || n_orphans::text || '   (want 0)' || E'\n';

  begin
    insert into tasks (id, event_id, task, status)
      values ('QA_FK_PROBE_1', 'BE-DOES-NOT-EXIST', 'QA_ probe', 'Not started');
    r := r || 'task -> missing event    : ACCEPTED  <-- FAIL' || E'\n';
  exception when foreign_key_violation then
    r := r || 'task -> missing event    : rejected' || E'\n';
  end;

  begin
    insert into tasks (id, project_id, task, status)
      values ('QA_FK_PROBE_2', 'PRJ-NOPE', 'QA_ probe', 'Not started');
    r := r || 'task -> missing project  : ACCEPTED  <-- FAIL' || E'\n';
  exception when foreign_key_violation then
    r := r || 'task -> missing project  : rejected' || E'\n';
  end;

  -- The cascade half: a hard delete of an event must remove its tasks, which is
  -- the failure that produced T-001/T-002/T-031/CT-005 in the first place.
  insert into small_events (id, name, status)
    values ('QA_CASCADE_SE', 'QA_ cascade probe', 'Not started') returning id into ev;
  insert into tasks (id, event_id, task, status)
    values ('QA_CASCADE_T', ev, 'QA_ child task', 'Not started');

  delete from small_events where id = ev;
  select count(*) into n_after from tasks where id = 'QA_CASCADE_T';
  r := r || 'child task after delete  : ' || n_after::text || '   (want 0)' || E'\n';

  raise exception E'TASK-PARENTS %', r;
end $$;
