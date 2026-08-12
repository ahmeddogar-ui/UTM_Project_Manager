-- Are the QA accounts wired correctly, and what do the helper functions return
-- for each of them? Distinguishes "app bug" from "my test data is wrong".
do $$
declare
  r text := E'\n';
  rec record;
  v_pid text; v_nm text; v_tl bool; v_own bool; n_tasks int; n_eia int;
begin
  for rec in select id, name, role, status, auth_user_id from people
             where id like 'QA!_%' escape '!' order by id loop
    perform set_config('request.jwt.claims',
      json_build_object('sub', rec.auth_user_id::text, 'role','authenticated')::text, true);
    perform set_config('role','authenticated', true);

    v_pid := current_person_id();
    v_nm  := current_person_name();
    v_tl  := is_team_lead();
    v_own := is_event_owner('QA_SE2_20260719','small');
    select count(*) into n_tasks from tasks where event_id = 'QA_SE2_20260719';
    select count(*) into n_eia from event_individual_access where event_id = 'QA_SE2_20260719';

    perform set_config('role','postgres', true);

    r := r || rpad(rec.id,20) || 'role=' || rpad(coalesce(rec.role,'?'),11)
           || 'auth=' || case when rec.auth_user_id is null then 'NULL' else 'set' end
           || '  current_person_id=' || rpad(coalesce(v_pid,'NULL'),20)
           || ' is_team_lead=' || rpad(v_tl::text,6)
           || ' is_owner=' || rpad(v_own::text,6)
           || ' tasks=' || n_tasks || ' eia=' || n_eia || E'\n';
  end loop;

  r := r || E'\nGROUND TRUTH (as postgres, RLS bypassed):' || E'\n';
  select count(*) into n_tasks from tasks where event_id='QA_SE2_20260719';
  select count(*) into n_eia from event_individual_access where event_id='QA_SE2_20260719';
  r := r || '  tasks on QA_SE2=' || n_tasks || '  eia rows=' || n_eia || E'\n';

  raise exception E'PROBE4 %', r;
end $$;
