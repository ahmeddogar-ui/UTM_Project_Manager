-- Realistic scenario: "I'm a collaborator on an event and I tick a task's status."
-- QA_ASSOC is a COLLABORATOR (not owner) on QA_SE2. The task belongs to QA_TWIN.
-- tasks_select lets a collaborator SEE every task on the event.
-- tasks_update does NOT let them change one they don't own.
-- This is the single most common shape of "my change didn't save".
do $$
declare
  ev text := 'QA_SE2_20260719';
  assoc text := 'QA_ASSOC_20260719';
  twin  text := 'QA_TWIN_20260719';
  an text; tn text;
begin
  select name into an from people where id = assoc;
  select name into tn from people where id = twin;

  insert into small_events(id,name,priority,status,start_date,end_date)
    values (ev,'QA_20260719 Collab Event','Medium','In progress','2026-07-20','2026-07-30')
    on conflict (id) do nothing;

  -- associate = collaborator, twin = owner
  insert into event_individual_access(event_id,event_type,person_name,person_id,relationship)
    values (ev,'small',an,assoc,'collaborator'), (ev,'small',tn,twin,'owner')
    on conflict do nothing;

  -- a task the collaborator can see but must not be able to edit
  insert into tasks(id,task,event_id,owner_id,owner,status,due_date)
    values ('QA_T30_20260719','QA_ Task owned by someone else',ev,twin,tn,'Not started','2026-07-28')
    on conflict (id) do nothing;

  -- a task they DO own on the same event, as the control case
  insert into tasks(id,task,event_id,owner_id,owner,status,due_date)
    values ('QA_T31_20260719','QA_ Task I own (control)',ev,assoc,an,'Not started','2026-07-29')
    on conflict (id) do nothing;

  raise notice 'seed2 done';
end $$;
