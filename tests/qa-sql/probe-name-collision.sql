-- PROBE 2: duplicate display name -> cross-account task access.
-- T-029 has owner_id = MBR-015 (Caroline Gombalova, status=revoked).
-- MBR-016 is a DIFFERENT person with the SAME name (Caroline Gombalova, active).
-- tasks_select/tasks_update still contain `owner = current_person_name()`.
-- Question: can MBR-016 see and UPDATE a task belonging to MBR-015?
-- Always rolls back.
do $$
declare
  v_uid uuid;
  r text := E'\n';
  can_see int;
  can_upd int;
  nm text;
begin
  select auth_user_id into v_uid from people where id = 'MBR-016';

  update people set role = 'associate' where id = 'MBR-016';

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  nm := current_person_name();

  -- visibility of a task owned by the OTHER person with the same name
  select count(*) into can_see from tasks where id = 'T-029';

  -- attempt an actual UPDATE through RLS; count rows affected
  with u as (
    update tasks set notes = notes where id = 'T-029' returning 1
  ) select count(*) into can_upd from u;

  r := r || 'acting as           : ' || coalesce(current_person_id(),'?') || E'\n';
  r := r || 'current_person_name : ' || coalesce(nm,'?') || E'\n';
  r := r || 'is_team_lead        : ' || is_team_lead()::text || E'\n';
  r := r || 'T-029 owner_id      : MBR-015 (a DIFFERENT, revoked person)' || E'\n';
  r := r || 'T-029 SELECT rows   : ' || can_see::text || '   (1 = leaked)' || E'\n';
  r := r || 'T-029 UPDATE rows   : ' || can_upd::text || '   (1 = can modify someone else''s task)' || E'\n';

  raise exception E'PROBE2 RESULT %', r;
end $$;
