-- =============================================================================
-- FULL TEST SUITE — everything built this session.
--
-- Run AFTER `supabase db push` (000013 + 000014) and BEFORE trusting the deploy.
--
-- HOW TO USE
--   Work top to bottom. Each test states its EXPECTED result. Anything else is
--   a failure worth stopping on.
--   Every test that writes is wrapped in begin/rollback, so nothing persists.
--   Sections A-C are read-only. Section D writes then rolls back. Section E is
--   the only part that needs the app open in a browser.
--
-- SETUP — fill these in once, from section A0, and reuse throughout.
--   :assoc_auth   an ASSOCIATE's auth_user_id (never an admin -- is_team_lead()
--                 short-circuits every policy and makes all of these pass)
--   :assoc_person that person's people.id
--   :group_id     a group :assoc_person belongs to
-- =============================================================================


-- =============================================================================
-- A. SETUP AND SCHEMA INTEGRITY  (read-only)
-- =============================================================================

-- A0. Pick a test subject. Use one with a group; note all three values.
select p.id as assoc_person, p.auth_user_id as assoc_auth,
       gm.group_id, g.name as group_name
from people p
join group_members gm on gm.person_id = p.id
join groups g on g.id = gm.group_id
where p.role = 'associate' and p.auth_user_id is not null
limit 5;

-- A1. Migrations applied. EXPECT 6 rows.
select version from supabase_migrations.schema_migrations
where version in ('20260716000009','20260716000010','20260716000011',
                  '20260716000012','20260716000013','20260716000014')
order by version;

-- A2. Ghost members impossible. EXPECT person_id NOT NULL = 'NO'.
select column_name, is_nullable
from information_schema.columns
where table_name = 'group_members' and column_name = 'person_id';

-- A3. project_visibility FK now exists. EXPECT 1 row, delete_rule = CASCADE.
select tc.constraint_name, rc.delete_rule
from information_schema.table_constraints tc
join information_schema.referential_constraints rc on rc.constraint_name = tc.constraint_name
where tc.table_name = 'project_visibility' and tc.constraint_type = 'FOREIGN KEY';

-- A4. Groups may now be owners. EXPECT both check clauses to mention 'owner'.
select con.conname, pg_get_constraintdef(con.oid) as definition
from pg_constraint con
join pg_class rel on rel.oid = con.conrelid
where rel.relname in ('event_visibility','project_visibility')
  and con.contype = 'c' and pg_get_constraintdef(con.oid) like '%relationship%';

-- A5. Subprojects can be group-owned. EXPECT group_id column + the not-both check.
select column_name from information_schema.columns
where table_name = 'project_item_owners' and column_name = 'group_id';

-- A6. Owner unification backfill complete. EXPECT 0 and 0.
select
  (select count(*) from big_event_owners beo
   where not exists (
     select 1 from event_individual_access eia
     where eia.event_id = beo.big_event_id and eia.event_type = 'big'
       and eia.relationship = 'owner'
       and (eia.person_id = beo.person_id or eia.person_name = beo.person_name))) as big_missing,
  (select count(*) from small_event_owners seo
   where not exists (
     select 1 from event_individual_access eia
     where eia.event_id = seo.small_event_id and eia.event_type = 'small'
       and eia.relationship = 'owner' and eia.person_id = seo.person_id)) as small_missing;

-- A7. Backup table exists (the revert path for 000014). EXPECT >= 1 row.
select count(*) as backup_rows from event_individual_access_backup_000014;

-- A8. Policies carry the expected fixes.
--     EXPECT group_fix + ownerid_fix true on tasks_select/tasks_update;
--     cansee_fix true on every group-visibility select policy.
select tablename, policyname,
       qual like '%owner_group_id%' as group_fix,
       qual like '%owner_id%'       as ownerid_fix,
       qual like '%can_see%'        as cansee_fix,
       qual like '%project_id%'     as project_branch
from pg_policies
where schemaname = 'public'
  and policyname in ('tasks_select','tasks_update','tasks_insert','tasks_delete',
                     'big_events_select','big_events_update',
                     'small_events_select','small_events_update',
                     'projects_select','projects_update','project_items_select')
order by tablename, policyname;

-- A9. The helper functions from 000013 exist. EXPECT 4 rows.
select proname from pg_proc
where proname in ('is_event_owner_via_group','is_project_owner_via_group',
                  'can_write_task_parent','is_project_item_owner')
order by proname;


-- =============================================================================
-- B. NO RECURSION  (read-only, but must run as the associate)
--
-- 42P17 "infinite recursion detected" is the failure mode this codebase keeps
-- hitting -- it surfaces on SELECT, not on the migration, so a clean push
-- proves nothing.
-- =============================================================================

-- B1. EXPECT 9 rows of counts, any values including 0. FAIL = 42P17.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-assoc_auth"}';

  select 'tasks' as relation, count(*) from tasks
  union all select 'big_events',           count(*) from big_events
  union all select 'small_events',         count(*) from small_events
  union all select 'projects',             count(*) from projects
  union all select 'project_items',        count(*) from project_items
  union all select 'project_item_owners',  count(*) from project_item_owners
  union all select 'unified_resources',    count(*) from unified_resources
  union all select 'group_members',        count(*) from group_members
  union all select 'event_visibility',     count(*) from event_visibility;
rollback;


-- =============================================================================
-- C. THE ORIGINAL THREE RLS BUGS  (read-only)
-- =============================================================================

-- C1. BUG 1 — group-assigned tasks are visible to group members.
--     Find a group-owned task first; EXPECT >= 1 row here to have something to test.
select t.id as task_id, t.task, g.name as group_name, gm.person_id, p.auth_user_id
from tasks t
join groups g on g.id = t.owner_group_id
join group_members gm on gm.group_id = t.owner_group_id
join people p on p.id = gm.person_id
where t.owner_group_id is not null
limit 5;

--     Then: EXPECT 1 row. Pre-000009 this returned 0.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-a-member-auth-of-that-group"}';
  select id, task, owner_group_id from tasks where id = 'PASTE-task_id';
rollback;

-- C2. BUG 2 — access survives a rename. The rename is rolled back.
--     Pick a task with a non-null owner_id and use that owner.
--     EXPECT 1 row. Pre-000009 this returned 0 because the policy compared the
--     task's stored owner TEXT against the changed name.
begin;
  update people set name = name || ' (probe)' where id = 'PASTE-owner-person-id';
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-that-persons-auth"}';
  select id, task, owner, owner_id from tasks where id = 'PASTE-their-task-id';
rollback;   -- name restored here

-- C3. BUG 3 — can_see is honoured. EXPECT 0 rows for an unchecked group's member.
--     If query 1a in rls_fix_verification.sql returned nothing, this has no
--     data to exercise; create one in section D6 instead.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-member-of-unchecked-group"}';
  select id from big_events where id = 'PASTE-event-id';
  select id from small_events where id = 'PASTE-event-id';
rollback;

-- C4. REGRESSION 000012 — project-linked tasks visible through project access.
--     EXPECT visible_total > mine_directly. If they are equal, the project
--     branch is not granting and 000012 did not apply.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-assoc_auth"}';
  select count(*) filter (where owner_id = 'PASTE-assoc_person') as mine_directly,
         count(*) as visible_total
  from tasks where project_id is not null;
rollback;


-- =============================================================================
-- D. GROUP OWNERSHIP AND OWNER UNIFICATION  (writes, all rolled back)
--
-- These create the conditions they test, so they work even on data where
-- nobody has set anything up yet. NOTHING PERSISTS -- every block rolls back.
-- =============================================================================

-- D1. A group owner can UPDATE the event. EXPECT 1 row returned by the update.
--     Substitute a real big_events.id, your :group_id and a member's auth id.
begin;
  insert into event_visibility (event_id, event_type, group_id, can_see, relationship)
  values ('PASTE-big-event-id', 'big', 'PASTE-group_id', true, 'owner')
  on conflict (event_id, group_id) do update
    set can_see = true, relationship = 'owner';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-group-member-auth"}';

  -- EXPECT 1 row. 0 rows = the policy denied it (RLS returns no error, just
  -- silence -- which is exactly how these bugs stayed hidden).
  update big_events set budget = budget where id = 'PASTE-big-event-id'
  returning id;
rollback;

-- D2. A group owner can create a task under the owned event. EXPECT 1 row.
begin;
  insert into event_visibility (event_id, event_type, group_id, can_see, relationship)
  values ('PASTE-big-event-id', 'big', 'PASTE-group_id', true, 'owner')
  on conflict (event_id, group_id) do update
    set can_see = true, relationship = 'owner';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-group-member-auth"}';

  insert into tasks (id, event_id, task, status)
  values ('TEST-TASK-1', 'PASTE-big-event-id', 'probe', 'Not started')
  returning id;
rollback;

-- D3. A group COLLABORATOR still cannot. EXPECT 0 rows — this is the guard that
--     proves ownership is what grants write, not mere attachment.
begin;
  insert into event_visibility (event_id, event_type, group_id, can_see, relationship)
  values ('PASTE-big-event-id', 'big', 'PASTE-group_id', true, 'collaborator')
  on conflict (event_id, group_id) do update
    set can_see = true, relationship = 'collaborator';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-group-member-auth"}';

  update big_events set budget = budget where id = 'PASTE-big-event-id'
  returning id;
rollback;

-- D4. Event owners can now EDIT — the bug where big_event_owners granted
--     nothing. EXPECT 1 row.
begin;
  insert into event_individual_access (event_id, event_type, person_name, person_id, relationship)
  select 'PASTE-big-event-id', 'big', p.name, p.id, 'owner' from people p where p.id = 'PASTE-assoc_person'
  on conflict (event_id, person_name) do update set relationship = 'owner';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-assoc_auth"}';

  update big_events set budget = budget where id = 'PASTE-big-event-id'
  returning id;
rollback;

-- D5. small_events_update null-person_id fix (the one 20260622000004 missed).
--     A row with person_name but NO person_id must still grant. EXPECT 1 row.
begin;
  insert into event_individual_access (event_id, event_type, person_name, person_id, relationship)
  select 'PASTE-small-event-id', 'small', p.name, null, 'owner' from people p where p.id = 'PASTE-assoc_person'
  on conflict (event_id, person_name) do update set relationship = 'owner', person_id = null;

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-assoc_auth"}';

  update small_events set budget = budget where id = 'PASTE-small-event-id'
  returning id;
rollback;

-- D6. can_see revocation, self-contained. EXPECT first select 1 row, second 0.
begin;
  insert into event_visibility (event_id, event_type, group_id, can_see, relationship)
  values ('PASTE-big-event-id', 'big', 'PASTE-group_id', true, 'collaborator')
  on conflict (event_id, group_id) do update set can_see = true, relationship = 'collaborator';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-group-member-auth"}';
  select 'with can_see' as phase, count(*) from big_events where id = 'PASTE-big-event-id';
rollback;

begin;
  insert into event_visibility (event_id, event_type, group_id, can_see, relationship)
  values ('PASTE-big-event-id', 'big', 'PASTE-group_id', false, 'collaborator')
  on conflict (event_id, group_id) do update set can_see = false;

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-group-member-auth"}';
  select 'without can_see' as phase, count(*) from big_events where id = 'PASTE-big-event-id';
rollback;

-- D7. Subproject owned by a group is visible to members. EXPECT 1 row.
begin;
  insert into project_item_owners (item_id, person_name, group_id)
  select 'PASTE-project-item-uuid', g.name, g.id from groups g where g.id = 'PASTE-group_id';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-group-member-auth"}';
  select id, name from project_items where id = 'PASTE-project-item-uuid';
rollback;

-- D8. Resolvers agree with access — the split this session removed. A group
--     owner must appear as a notification recipient AND on the calendar.
--     EXPECT the member's id present in both results.
begin;
  insert into event_visibility (event_id, event_type, group_id, can_see, relationship)
  values ('PASTE-big-event-id', 'big', 'PASTE-group_id', true, 'owner')
  on conflict (event_id, group_id) do update set can_see = true, relationship = 'owner';

  select 'recipients' as src, person_id, relationship
  from get_creation_recipients('big_event', 'PASTE-big-event-id');

  select 'calendar' as src, uid, title
  from calendar_feed('PASTE-group-member-person-id')
  where uid = 'be-PASTE-big-event-id';
rollback;

-- D9. project_item_owners cannot claim to be both a person and a group.
--     EXPECT an error: violates check constraint "project_item_owners_not_both".
begin;
  insert into project_item_owners (item_id, person_name, person_id, group_id)
  values ('PASTE-project-item-uuid', 'x', 'PASTE-assoc_person', 'PASTE-group_id');
rollback;

-- D10. Deleting a group cascades its visibility rows and leaves no orphans.
--      EXPECT 0 after delete. (Rolled back -- the group survives.)
begin;
  delete from tasks where owner_group_id = 'PASTE-group_id';  -- mirrors deleteGroup()
  delete from group_members where group_id = 'PASTE-group_id';
  delete from groups where id = 'PASTE-group_id';
  select count(*) as orphaned_visibility from project_visibility where group_id = 'PASTE-group_id';
rollback;


-- =============================================================================
-- E. CLIENT-FACING — do these in the browser, signed in as the ASSOCIATE
--
-- The database tests above prove the policies. These prove the UI reflects
-- them, which is a separate failure mode: a control the UI hides but RLS
-- allows, or vice versa, looks like nothing is wrong from either side alone.
-- =============================================================================
--
--  E1. Group avatars read as groups, not people. On a task assigned to a group,
--      the owner cell shows a bordered tinted chip with a people glyph -- NOT a
--      coloured square with initials. Both appear in the same column elsewhere;
--      they must be distinguishable at a glance.
--
--  E2. Detail page access editing. Open an event you own. The Owners and
--      Collaborators fields both list people AND groups, and both accept
--      additions and removals. There is NO lock icon on the list rows any more
--      (the permission drawer is gone).
--
--  E3. Owner added post-creation can actually edit. Add an associate as owner,
--      sign in as them, change the event's status. It must save -- this is the
--      bug where owners were notified about events they could not open.
--
--  E4. Group as owner. Add a group as owner of an event. A member of that group,
--      signed in, sees the event AND can edit it. Remove the group; access goes.
--
--  E5. Group deletion warning. Attach a group to an event and a task, then click
--      delete on the group. The dialog must NAME the affected event and task
--      before you confirm, splitting owned from collaborating. Cancel.
--      Then check a group with NO attachments says so plainly.
--
--  E6. Group membership edit is not destructive. Edit a group, add one person,
--      save. The existing members must still be there (this path used to delete
--      every row and re-insert, so a failed insert emptied the group).
--
--  E7. Group-add notification. Add someone to a group that is on several events.
--      They receive exactly ONE push naming the group and the totals -- not one
--      per event.
--
--  E8. my-work / my-tasks. A group-assigned task appears for a group member.
--      Then rename that person in Members and confirm it STILL appears -- this
--      matched on display name before and silently emptied both pages.
--
--  E9. Team lead reaches Groups. Sign in as a team_lead: the Groups link is in
--      the sidebar and the page loads. Members stays admin-only.
--
--  E10. Subproject group owner. Assign a group to a subproject; a member sees it.
-- =============================================================================
