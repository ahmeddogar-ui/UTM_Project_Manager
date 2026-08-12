-- Fixture for testing BUG-004 through the UI.
--
-- Creates a clean small event with no pre-existing access, and TWO people who
-- deliberately share a display name. The existing QA accounts were unusable for
-- this: QA_TWIN already owns QA_SE2, so adding them was a no-op and the test
-- could not tell "wrote nothing" from "wrote the wrong id".
--
-- The two people have no auth_user_id -- they never sign in, they only need to
-- exist as pickable rows. role is NOT NULL as of 20260720000003, so it is set.
--
-- Idempotent: safe to re-run. Removed by teardown-duplicate-name-fixture.sql.
-- Wrapped in a DO block because `supabase db query` rejects multi-command
-- scripts ("cannot insert multiple commands into a prepared statement").
do $$
declare
  n_people int; n_event int; n_access int;
begin
  insert into people (id, name, email, role, status)
  values
    ('QA_DUP_A_20260720', 'QA_Duplicate Name', 'qa.dup.a@utmsu.ca', 'associate', 'active'),
    ('QA_DUP_B_20260720', 'QA_Duplicate Name', 'qa.dup.b@utmsu.ca', 'associate', 'active')
  on conflict (id) do update
    set name = excluded.name, role = excluded.role, status = excluded.status;

  insert into small_events (id, name, status, priority, start_date, end_date)
  values ('QA_ACCESS_EVT_20260720', 'QA_ Access identity fixture', 'Not started', 'Medium',
          '2026-08-01', '2026-08-02')
  on conflict (id) do update set name = excluded.name;

  -- Start with no access rows, so a test can assert on exactly what it adds.
  delete from event_individual_access where event_id = 'QA_ACCESS_EVT_20260720';

  select count(*) into n_people from people where id like 'QA_DUP\_%\_20260720';
  select count(*) into n_event from small_events where id = 'QA_ACCESS_EVT_20260720';
  select count(*) into n_access from event_individual_access where event_id = 'QA_ACCESS_EVT_20260720';

  raise notice 'dup_people=% fixture_event=% access_rows=%', n_people, n_event, n_access;
end $$;
