-- Removes the fixture created by seed-duplicate-name-fixture.sql.
-- Wrapped in a DO block (supabase db query rejects multi-command scripts).
do $$
begin
  delete from event_individual_access where event_id = 'QA_ACCESS_EVT_20260720';
  delete from small_events where id = 'QA_ACCESS_EVT_20260720';
  delete from group_members where person_id in ('QA_DUP_A_20260720', 'QA_DUP_B_20260720');
  delete from people where id in ('QA_DUP_A_20260720', 'QA_DUP_B_20260720');
  raise notice 'duplicate-name fixture removed';
end $$;
