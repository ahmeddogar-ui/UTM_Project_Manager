-- BUG-012: does the admin-only members PAGE actually restrict the people DATA?
--
-- app/(app)/members/page.tsx returns a permission notice unless the viewer is
-- an admin. That gate is client-side React. The question this probe settles is
-- whether the `people` row-level policy agrees with it -- because PostgREST
-- exposes the table directly to anyone holding a session, with no involvement
-- from the page component at all.
--
-- Runs as QA_ASSOC_20260719, a genuine associate. Always rolls back.
do $$
declare
  v_uid uuid;
  r text := E'\n';
  n_rows int;
  n_emails int;
  n_admins int;
  sample text;
  pol text;
begin
  select policyname || ' USING ' || coalesce(qual,'') into pol
    from pg_policies
   where schemaname = 'public' and tablename = 'people' and cmd = 'SELECT'
   limit 1;

  select auth_user_id into v_uid from people where id = 'QA_ASSOC_20260719';

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  select count(*) into n_rows   from people;
  select count(*) into n_emails from people where email is not null;
  select count(*) into n_admins from people where role = 'admin';

  select string_agg(email, ', ') into sample
    from (select email from people where email is not null order by id limit 3) s;

  r := r || 'acting as       : ' || coalesce(current_person_id(),'?')
         || '  (associate, is_team_lead=' || is_team_lead()::text || ')' || E'\n';
  r := r || 'policy          : ' || coalesce(pol,'<none>') || E'\n';
  r := r || 'people rows     : ' || n_rows::text   || E'\n';
  r := r || 'emails readable : ' || n_emails::text || E'\n';
  r := r || 'admins listed   : ' || n_admins::text || '   (roles readable -> who to target)' || E'\n';
  r := r || 'sample emails   : ' || coalesce(sample,'<none>') || E'\n';

  raise exception E'PEOPLE-EXPOSURE %', r;
end $$;
