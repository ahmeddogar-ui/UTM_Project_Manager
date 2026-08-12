-- BUG-004 verification: two people sharing a display name must be able to hold
-- access independently, and removing one must not remove the other.
--
-- MBR-015 and MBR-016 are both "Caroline Gombalova". Before 20260720000006 the
-- second insert below raised a unique violation, so the second Caroline could
-- not be added to an event at all.
--
-- Always rolls back.
do $$
declare
  r text := E'\n';
  ev text;
  n_after_both int;
  n_after_remove_one int;
  survivor text;
  n_group int;
  gid text;
begin
  select id into ev from small_events where deleted_at is null limit 1;

  -- Both Carolines onto one event.
  insert into event_individual_access (event_id, event_type, person_id, person_name, relationship)
    values (ev, 'small', 'MBR-015', 'Caroline Gombalova', 'collaborator');
  begin
    insert into event_individual_access (event_id, event_type, person_id, person_name, relationship)
      values (ev, 'small', 'MBR-016', 'Caroline Gombalova', 'collaborator');
    r := r || 'both same-named on one event : accepted' || E'\n';
  exception when unique_violation then
    r := r || 'both same-named on one event : UNIQUE VIOLATION  <-- FAIL' || E'\n';
  end;

  select count(*) into n_after_both from event_individual_access
   where event_id = ev and person_name = 'Caroline Gombalova';
  r := r || 'rows present for that name   : ' || n_after_both::text || '   (want 2)' || E'\n';

  -- Remove ONE of them the way the app now does it: by person_id.
  delete from event_individual_access
   where event_id = ev and person_id = 'MBR-015';

  select count(*) into n_after_remove_one from event_individual_access
   where event_id = ev and person_name = 'Caroline Gombalova';
  select person_id into survivor from event_individual_access
   where event_id = ev and person_name = 'Caroline Gombalova';

  r := r || 'after removing MBR-015       : ' || n_after_remove_one::text || '   (want 1)' || E'\n';
  r := r || 'survivor is                  : ' || coalesce(survivor,'<none>') || '   (want MBR-016)' || E'\n';

  -- The same shape on group_members, which had the same name-based key.
  select id into gid from groups limit 1;
  if gid is not null then
    insert into group_members (group_id, person_id, person_name)
      values (gid, 'MBR-015', 'Caroline Gombalova');
    begin
      insert into group_members (group_id, person_id, person_name)
        values (gid, 'MBR-016', 'Caroline Gombalova');
      r := r || 'both same-named in one group : accepted' || E'\n';
    exception when unique_violation then
      r := r || 'both same-named in one group : UNIQUE VIOLATION  <-- FAIL' || E'\n';
    end;
    select count(*) into n_group from group_members
     where group_id = gid and person_name = 'Caroline Gombalova';
    r := r || 'group rows for that name     : ' || n_group::text || '   (want 2)' || E'\n';
  end if;

  -- And the duplicate must still be rejected: same PERSON twice on one event.
  begin
    insert into event_individual_access (event_id, event_type, person_id, person_name, relationship)
      values (ev, 'small', 'MBR-016', 'Caroline Gombalova', 'collaborator');
    r := r || 'same person twice            : ACCEPTED  <-- FAIL' || E'\n';
  exception when unique_violation then
    r := r || 'same person twice            : rejected (correct)' || E'\n';
  end;

  raise exception E'DUPLICATE-NAMES %', r;
end $$;
