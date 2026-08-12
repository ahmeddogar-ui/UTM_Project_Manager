-- Verifies the constraints added by 20260720000003 actually reject bad values.
-- Every write below is expected to fail; the DO block always rolls back.
do $$
declare
  r text := E'\n';
  cyc_a uuid; cyc_b uuid; root text;
begin
  begin
    update tasks set status = 'NOPE' where id = 'QA_T01_20260719';
    r := r || 'tasks bad status        : ACCEPTED  <-- FAIL' || E'\n';
  exception when check_violation then
    r := r || 'tasks bad status        : rejected' || E'\n';
  end;

  begin
    update tasks set status = '' where id = 'QA_T01_20260719';
    r := r || 'tasks empty status      : ACCEPTED  <-- FAIL' || E'\n';
  exception when check_violation then
    r := r || 'tasks empty status      : rejected' || E'\n';
  end;

  begin
    update big_events set priority = 'urgent-ish'
      where id = (select id from big_events limit 1);
    r := r || 'big_events bad priority : ACCEPTED  <-- FAIL' || E'\n';
  exception when check_violation then
    r := r || 'big_events bad priority : rejected' || E'\n';
  end;

  begin
    update people set role = null where id = 'MBR-002';
    r := r || 'people.role = NULL      : ACCEPTED  <-- FAIL' || E'\n';
  exception when not_null_violation then
    r := r || 'people.role = NULL      : rejected' || E'\n';
  end;

  -- BUG-006: build A -> B, then try to close the loop with B -> A.
  select id into root from projects limit 1;
  insert into project_items (root_project_id, item_type, name, status)
    values (root, 'subproject', 'QA_ cycle A', 'Not started') returning id into cyc_a;
  insert into project_items (root_project_id, parent_item_id, item_type, name, status)
    values (root, cyc_a, 'subproject', 'QA_ cycle B', 'Not started') returning id into cyc_b;

  begin
    update project_items set parent_item_id = cyc_b where id = cyc_a;
    r := r || 'project_items A<->B     : ACCEPTED  <-- FAIL' || E'\n';
  exception when others then
    r := r || 'project_items A<->B     : rejected' || E'\n';
  end;

  begin
    update project_items set parent_item_id = cyc_a where id = cyc_a;
    r := r || 'project_items self-parent: ACCEPTED  <-- FAIL' || E'\n';
  exception when others then
    r := r || 'project_items self-parent: rejected' || E'\n';
  end;

  r := r || 'next_group_id()         : ' || next_group_id() || E'\n';

  raise exception E'CONSTRAINTS %', r;
end $$;
