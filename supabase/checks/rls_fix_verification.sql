-- =============================================================================
-- Verification for 20260716000009 + 20260716000010.
--
-- Run these in the Supabase SQL editor. Every query in STEP 1 and STEP 2 is a
-- read -- no writes anywhere in this file. Do not paste the whole file at once;
-- work through it a step at a time and read the output before continuing.
-- =============================================================================


-- =============================================================================
-- STEP 1 -- BLAST RADIUS. Run BEFORE pushing anything.
-- =============================================================================

-- 1a. Who loses access when 20260716000010 lands? Each row is a group that can
--     currently see something it was explicitly unchecked out of. Empty result
--     means 000010 is a behavioural no-op and can ship without ceremony.
select 'event' as scope, event_id as entity, event_type, group_id
from event_visibility where not can_see
union all
select 'project', project_id, null, group_id
from project_visibility where not can_see;

-- 1b. Same thing counted, with the names spelled out, so the rows above are
--     legible rather than a wall of ids.
select g.name as group_name, ev.event_type, ev.event_id,
       (select count(*) from group_members gm where gm.group_id = g.id) as members_affected
from event_visibility ev
join groups g on g.id = ev.group_id
where not ev.can_see
order by members_affected desc;

-- 1c. Sanity check on the default-value worry: are there visibility rows that
--     look like they were created by letting the column default apply rather
--     than by an explicit drawer toggle? event_visibility.can_see defaults to
--     FALSE, so a bulk of false rows on events that clearly ARE shared would be
--     a red flag. Compare the two counts.
select
  (select count(*) from event_visibility where can_see)       as event_can_see_true,
  (select count(*) from event_visibility where not can_see)   as event_can_see_false,
  (select count(*) from project_visibility where can_see)     as project_can_see_true,
  (select count(*) from project_visibility where not can_see) as project_can_see_false;

-- 1d. Who GAINS access from 20260716000009? Tasks assigned to a group have been
--     invisible to their assignees; these are the rows that become usable.
select t.id, t.task, g.name as owning_group,
       (select count(*) from group_members gm where gm.group_id = t.owner_group_id) as newly_able_to_see
from tasks t
join groups g on g.id = t.owner_group_id
where t.owner_group_id is not null;

-- 1e. Tasks that depend on the name-matching fallback, i.e. rows the backfill
--     could not resolve. These are why 000009 ADDS an owner_id check instead of
--     replacing the name check -- swapping outright would revoke exactly these.
select id, task, owner
from tasks
where owner is not null and owner_id is null;


-- =============================================================================
-- STEP 2 -- RECURSION PROBE. Run AFTER each push.
--
-- The failure this codebase keeps hitting is 42P17 "infinite recursion detected
-- in policy for relation ...". It surfaces on SELECT, not on the DDL, so the
-- migration will apply cleanly and the damage only shows when a user reads.
-- These probes read every table whose policy was touched.
--
-- Run as a real non-admin associate -- an admin short-circuits on is_team_lead()
-- and would pass even if the rest of the policy is broken.
-- =============================================================================

-- 2a. Find a suitable test subject: an associate who is in at least one group.
select p.id, p.name, p.auth_user_id, count(gm.group_id) as groups
from people p
join group_members gm on gm.person_id = p.id
where p.role = 'associate' and p.auth_user_id is not null
group by p.id, p.name, p.auth_user_id
having count(gm.group_id) > 0
limit 5;

-- 2b. Impersonate that person and read every affected table. Paste their
--     auth_user_id into the claims below. Wrapped in a transaction with an
--     explicit rollback: `set local` reverts and nothing here persists anyway.
--
--     PASS  = eight row counts come back, of any size including zero.
--     FAIL  = 42P17 infinite recursion, on any one of them.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-AUTH-USER-ID-HERE"}';

  select 'tasks'             as relation, count(*) from tasks
  union all select 'big_events',          count(*) from big_events
  union all select 'small_events',        count(*) from small_events
  union all select 'projects',            count(*) from projects
  union all select 'project_items',       count(*) from project_items
  union all select 'resources',           count(*) from resources
  union all select 'project_resources',   count(*) from project_resources
  union all select 'group_members',       count(*) from group_members;
rollback;


-- =============================================================================
-- STEP 3 -- BEHAVIOURAL CHECKS. Run after 20260716000009.
--
-- Counts alone prove only the absence of recursion. These prove the fixes
-- actually do the thing they were written to do.
-- =============================================================================

-- 3a. BUG 1 -- group-assigned tasks are now visible to group members.
--     Pick a task id from query 1d, and the auth_user_id of one of its group's
--     members. Before 000009 this returns 0 rows; after, it returns 1.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-GROUP-MEMBER-AUTH-USER-ID"}';
  select id, task, owner_group_id from tasks where id = 'PASTE-TASK-ID';
rollback;

-- 3b. BUG 2 -- access survives a rename. Non-destructive proof: rename inside a
--     transaction, confirm the person still sees their task, then roll the
--     rename back. The UPDATE never commits.
--
--     Pick a task with a non-null owner_id and use its owner.
begin;
  update people set name = name || ' (rename probe)'
  where id = 'PASTE-PERSON-ID';

  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-THAT-PERSONS-AUTH-USER-ID"}';

  -- Expect 1 row. Pre-000009 this returns 0, because the policy compared the
  -- task's stored owner text against the now-changed name.
  select id, task, owner, owner_id from tasks where id = 'PASTE-THEIR-TASK-ID';
rollback;   -- the rename is undone here; people.name is untouched

-- 3c. BUG 3 -- unchecking a group actually revokes. Run after 20260716000010,
--     using an event_id / group_id pair from query 1a and a member of that
--     group. Expect 0 rows. Before 000010 it returns the event.
begin;
  set local role authenticated;
  set local request.jwt.claims = '{"sub":"PASTE-UNCHECKED-GROUP-MEMBER-AUTH-USER-ID"}';
  select id, name from big_events where id = 'PASTE-EVENT-ID';
  select id, name from small_events where id = 'PASTE-EVENT-ID';
rollback;


-- =============================================================================
-- IF ANYTHING FAILS
--
-- Run supabase/rollback/revert_20260716000009_and_000010.sql, then clear the
-- ledger rows named in its header. Reverting costs nothing -- these migrations
-- changed policy definitions only, so there is no data state to reconcile.
-- =============================================================================
