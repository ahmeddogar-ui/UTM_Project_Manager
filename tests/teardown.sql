-- Removes every row this QA pass created. Safe to run repeatedly.
-- Nothing here touches a row that is not QA_-prefixed.
--
-- Run with:
--   supabase db query --db-url "<percent-encoded PGURL>" -f tests/teardown.sql
--
-- The QA auth users must be deleted separately (auth.users is managed by
-- GoTrue): see scratchpad/teardown-qa-users.mjs, or delete
-- qa.assoc/qa.lead/qa.twin.20260719@utmsu.ca in the Supabase dashboard.
do $$
declare
  n int; r text := E'\n';
begin
  delete from tasks_due_date_backup where task_id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'tasks_due_date_backup      : ' || n || E'\n';

  delete from project_item_owners where item_id in
    (select id from project_items where name like 'QA!_%' escape '!');
  get diagnostics n = row_count; r := r || 'project_item_owners        : ' || n || E'\n';

  -- children first (parent_item_id cascades, but be explicit)
  delete from project_items where name like 'QA!_%' escape '!'
     or root_project_id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'project_items              : ' || n || E'\n';

  delete from tasks where id like 'QA!_%' escape '!'
     or event_id like 'QA!_%' escape '!' or project_id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'tasks                      : ' || n || E'\n';

  delete from event_individual_access where event_id like 'QA!_%' escape '!'
     or person_id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'event_individual_access    : ' || n || E'\n';

  delete from project_individual_access where project_id like 'QA!_%' escape '!'
     or person_id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'project_individual_access  : ' || n || E'\n';

  delete from event_visibility where event_id like 'QA!_%' escape '!';
  delete from project_visibility where project_id like 'QA!_%' escape '!';
  delete from group_members where person_id like 'QA!_%' escape '!'
     or group_id like 'QA!_%' escape '!';
  delete from groups where id like 'QA!_%' escape '!';

  delete from small_events where id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'small_events               : ' || n || E'\n';

  delete from big_events where id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'big_events                 : ' || n || E'\n';

  delete from projects where id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'projects                   : ' || n || E'\n';

  delete from notification_log where person_id like 'QA!_%' escape '!'
     or entity_id like 'QA!_%' escape '!';
  delete from notification_preferences where person_id like 'QA!_%' escape '!';
  delete from push_subscriptions where person_id like 'QA!_%' escape '!';
  delete from calendar_feeds where person_id like 'QA!_%' escape '!';

  delete from people where id like 'QA!_%' escape '!';
  get diagnostics n = row_count; r := r || 'people (QA accounts)       : ' || n || E'\n';

  raise notice 'QA teardown %', r;
end $$;
