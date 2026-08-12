-- Can the QA associate actually grant access on QA_SE2_20260719?
--
-- The UI rendered an "add" control for them, but the write produced zero rows.
-- That is either RLS correctly refusing (in which case the UI gate is looser
-- than the policy) or a regression in the write path. This distinguishes them.
-- Always rolls back.
do $$
declare
  v_uid uuid;
  r text := E'\n';
  n_owner_rows int;
  n_inserted int;
  is_owner boolean;
begin
  select auth_user_id into v_uid from people where id = 'QA_ASSOC_20260719';

  select count(*) into n_owner_rows from event_individual_access
   where event_id = 'QA_SE2_20260719' and relationship = 'owner';

  select exists (
    select 1 from event_individual_access
     where event_id = 'QA_SE2_20260719'
       and person_id = 'QA_ASSOC_20260719'
       and relationship = 'owner'
  ) into is_owner;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_uid::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  r := r || 'is_team_lead                 : ' || is_team_lead()::text || E'\n';
  r := r || 'owner rows on the event      : ' || n_owner_rows::text || E'\n';
  r := r || 'associate is an owner        : ' || is_owner::text || E'\n';

  with i as (
    insert into event_individual_access (event_id, event_type, person_id, person_name, relationship)
    values ('QA_SE2_20260719', 'small', 'QA_TWIN_20260719', 'QA_Twin Owner 20260719', 'collaborator')
    returning 1
  ) select count(*) into n_inserted from i;

  r := r || 'associate INSERT rows        : ' || n_inserted::text
         || '   (0 = RLS refused, so the UI control should not be there)' || E'\n';

  raise exception E'ASSOC-ACCESS %', r;
exception
  when insufficient_privilege or check_violation then
    raise exception E'ASSOC-ACCESS % associate INSERT : REFUSED with an error', r;
end $$;
