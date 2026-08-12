-- BUG-011 verification: the kill switch is admin-only for reads, but the
-- SECURITY DEFINER path the notification code uses still sees it.
-- Always rolls back.
do $$
declare
  v_uid uuid;
  r text := E'\n';
  n_direct int;
  n_via_definer int;
begin
  select auth_user_id into v_uid from people where id = 'QA_ASSOC_20260719';
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  -- Direct table read as an associate -- must now be empty.
  select count(*) into n_direct from notification_kill_switch;
  r := r || 'associate direct SELECT   : ' || n_direct::text || '   (want 0)' || E'\n';

  -- The definer function the notify-* routes rely on -- must still work.
  select count(*) into n_via_definer from get_kill_switch();
  r := r || 'via get_kill_switch()     : ' || n_via_definer::text || '   (want > 0, path intact)' || E'\n';

  raise exception E'KILL-SWITCH %', r;
end $$;
