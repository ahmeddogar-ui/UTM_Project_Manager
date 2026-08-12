-- Access parity probe for BUG-003 (20260720000002).
--
-- Counts what a GENUINE associate can see and write, so the same numbers can be
-- compared before and after the policy rewrite. The point of the migration is
-- that these must not change for legitimate access -- only the name-collision
-- leak (T-029 for MBR-016) should go from 1 to 0.
--
-- Runs as QA_ASSOC_20260719, which is already an associate, so unlike the older
-- probes this does not demote anyone. Always rolls back regardless.
do $$
declare
  v_uid uuid;
  r text := E'\n';
  n_big int; n_small int; n_proj int; n_tasks int;
  n_task_upd int;
  leak_sel int; leak_upd int;
  v_caroline_uid uuid;
begin
  select auth_user_id into v_uid from people where id = 'QA_ASSOC_20260719';

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  select count(*) into n_big   from big_events;
  select count(*) into n_small from small_events;
  select count(*) into n_proj  from projects;
  select count(*) into n_tasks from tasks;

  -- Writable tasks: a no-op update through RLS, counting rows that pass.
  with u as (update tasks set notes = notes returning 1)
  select count(*) into n_task_upd from u;

  r := r || 'as QA_ASSOC (associate, is_team_lead=' || is_team_lead()::text || ')' || E'\n';
  r := r || '  big_events   SELECT : ' || n_big::text   || E'\n';
  r := r || '  small_events SELECT : ' || n_small::text || E'\n';
  r := r || '  projects     SELECT : ' || n_proj::text  || E'\n';
  r := r || '  tasks        SELECT : ' || n_tasks::text || E'\n';
  r := r || '  tasks        UPDATE : ' || n_task_upd::text || E'\n';

  -- The leak itself, as the second Caroline. Must be 0/0 after the migration.
  --
  -- Order matters and cost me a false "still leaking" reading: the demotion has
  -- to happen while still running as the superuser. Once set_config has put the
  -- session into the authenticated role, `update people` is itself subject to
  -- RLS and silently affects zero rows -- leaving MBR-016 a team_lead, so
  -- is_team_lead() short-circuits and every count comes back 1 whether the bug
  -- is fixed or not. Reset the role explicitly before touching people.
  perform set_config('role', 'postgres', true);
  select auth_user_id into v_caroline_uid from people where id = 'MBR-016';
  update people set role = 'associate' where id = 'MBR-016';

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_caroline_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  select count(*) into leak_sel from tasks where id = 'T-029';
  with u as (update tasks set notes = notes where id = 'T-029' returning 1)
  select count(*) into leak_upd from u;

  r := r || 'as MBR-016 (name-twin of T-029''s owner MBR-015)' || E'\n';
  r := r || '  T-029 SELECT rows   : ' || leak_sel::text || '   (want 0)' || E'\n';
  r := r || '  T-029 UPDATE rows   : ' || leak_upd::text || '   (want 0)' || E'\n';

  raise exception E'PARITY %', r;
end $$;
