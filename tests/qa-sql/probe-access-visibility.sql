-- PROBE 1: can a non-team-lead OWNER see the access list they may edit?
-- Single DO block (CLI allows one command). Ends in RAISE EXCEPTION so the
-- role demotion is ALWAYS rolled back, even on partial failure.
do $$
declare
  v_uid uuid;
  r text := E'\n';
  n_visible int;
  names text;
  can_write bool;
  sees_event int;
  is_own bool;
  tl bool;
begin
  select auth_user_id into v_uid from people where id = 'MBR-002';

  update people set role = 'associate' where id = 'MBR-002';

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  tl        := is_team_lead();
  is_own    := is_event_owner('SE-009','small');
  can_write := tl or is_own;

  select count(*), string_agg(person_name, ', ')
    into n_visible, names
    from event_individual_access where event_id = 'SE-009';

  select count(*) into sees_event from small_events where id = 'SE-009';

  r := r || 'acting as      : ' || coalesce(current_person_id(),'?') || E'\n';
  r := r || 'is_team_lead   : ' || tl::text || E'\n';
  r := r || 'is_event_owner : ' || is_own::text || E'\n';
  r := r || 'can edit access: ' || can_write::text || '   (write policy / UI canEdit)' || E'\n';
  r := r || 'event visible  : ' || sees_event::text || E'\n';
  r := r || 'ACCESS ROWS VISIBLE: ' || n_visible::text || '  of 3 actual' || E'\n';
  r := r || 'names visible  : ' || coalesce(names,'(none)') || E'\n';

  raise exception E'PROBE1 RESULT %', r;
end $$;
