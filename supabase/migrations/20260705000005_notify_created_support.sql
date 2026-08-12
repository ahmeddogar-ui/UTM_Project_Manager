-- =============================================================================
-- Phase 6 support: two problems discovered while wiring the notify-created
-- route that Deliverable 10's plain request-scoped `.from()` queries cannot
-- solve, plus a one-time backfill for a schema gap found in the same pass.
--
-- 1. notification_config's RLS (Phase 5) is admin-only for SELECT. The
--    notify-created route runs as the *acting* person, who is very often
--    not an admin (e.g. a team_lead creating a big_event). A plain
--    `.from('notification_config').select()` under that session returns
--    zero rows, which the route's own fallback rule ("missing row -> send
--    nothing") would then misread as "notifications disabled" for every
--    creation performed by a non-admin. get_notification_config() bypasses
--    RLS to read just the fields the route needs, narrower than exposing
--    the whole admin-only table to every authenticated caller.
--
-- 2. The recipient-resolution queries in Deliverable 10 read
--    event_individual_access / project_individual_access / group_members,
--    whose SELECT policies (20260620000009_rls_policy_rewrite.sql and
--    later) only ever allow a caller to see their OWN row unless they are
--    team_lead/admin. A non-team_lead project owner creating a subproject,
--    for example, cannot see the parent project's other collaborators
--    under their own session, so a same-session query would silently
--    return an empty recipient list. get_creation_recipients() bypasses
--    RLS to resolve the full recipient set server-side, in one place,
--    returning only person_id + relationship -- never a row dump.
--
-- 3. group_members.person_id (added in 20260620000004_add_person_id_fk_columns.sql)
--    is populated by that migration's one-time backfill but never written by
--    the app going forward (GroupDrawer/addGroup/updateGroup only tracked
--    person_name until this phase's application-code fix). Any group
--    created or edited since that backfill ran has NULL person_id on some
--    or all of its rows. The app-code fix stops the bleeding for new writes;
--    this re-runs the same exact-name backfill as a safety net for rows
--    written in the gap between the two migrations.
-- =============================================================================

-- Safety-net backfill: same exact-name match as 20260620000004. Run the
-- SELECT below first to review which rows won't resolve before trusting
-- this to have caught everyone:
--   select gm.group_id, gm.person_name from group_members gm
--   where gm.person_id is null;
update group_members gm
set person_id = p.id
from people p
where gm.person_id is null
  and gm.person_name = p.name;

-- get_notification_config(): the (entity_type, reason) row's send-gating
-- fields, readable by any authenticated caller regardless of admin status.
-- Deliberately narrow -- omits reminder_offset_days (not needed by Phase 6;
-- Phase 7's cron reads config through its own anon-grant function instead,
-- since the cron route has no session at all).
create or replace function get_notification_config(p_entity_type text, p_reason text)
returns table (
  enabled boolean,
  notify_owner boolean,
  notify_collaborator boolean
)
language sql
security definer
stable
set search_path = public
as $$
  select enabled, notify_owner, notify_collaborator
  from notification_config
  where entity_type = p_entity_type and reason = p_reason;
$$;

grant execute on function get_notification_config to authenticated;

-- get_creation_recipients(): resolves the owner/collaborator person_ids for
-- one just-created entity, bypassing the per-row RLS that would otherwise
-- hide other people's access rows from the acting (non-team_lead) caller.
-- Mirrors the exact per-type queries confirmed in WEBPUSH.md Deliverable 10.
-- Caller (the notify-created route) filters by relationship against the
-- notification_config row's notify_owner/notify_collaborator flags -- this
-- function does not know about config, it only resolves who *could* be
-- notified for the given entity.
create or replace function get_creation_recipients(p_entity_type text, p_entity_id text)
returns table (
  person_id text,
  relationship text
)
language sql
security definer
stable
set search_path = public
as $$
  select person_id, 'owner'::text
  from big_event_owners
  where p_entity_type = 'big_event'
    and big_event_id = p_entity_id
    and person_id is not null

  union all
  select person_id, 'collaborator'::text
  from event_individual_access
  where p_entity_type = 'big_event'
    and event_id = p_entity_id
    and event_type = 'big'
    and relationship = 'collaborator'
    and person_id is not null

  union all
  select person_id, 'owner'::text
  from small_event_owners
  where p_entity_type = 'small_event'
    and small_event_id = p_entity_id
    and person_id is not null

  union all
  select person_id, 'collaborator'::text
  from event_individual_access
  where p_entity_type = 'small_event'
    and event_id = p_entity_id
    and event_type = 'small'
    and relationship = 'collaborator'
    and person_id is not null

  union all
  select person_id, relationship
  from project_individual_access
  where p_entity_type = 'project'
    and project_id = p_entity_id
    and relationship in ('owner', 'collaborator')
    and person_id is not null

  -- project_items.id / project_item_owners.item_id are uuid, unlike every
  -- other entity_id here (custom text ids). UNION ALL evaluates every
  -- branch regardless of p_entity_type, so casting p_entity_id::uuid would
  -- throw "invalid input syntax for type uuid" whenever this function is
  -- called for a non-subproject entity_type (e.g. a text task id like
  -- 'T-045'). Cast the uuid column to text instead -- that direction never
  -- fails -- rather than casting the text parameter to uuid.
  union all
  select person_id, 'owner'::text
  from project_item_owners
  where p_entity_type = 'subproject'
    and item_id::text = p_entity_id
    and person_id is not null

  -- Subprojects inherit the parent project's collaborators, never its
  -- owners -- a live, confirmed decision (WEBPUSH.md Deliverable 10): a
  -- project owner is not notified of subproject creation unless they are
  -- also directly an owner/collaborator on the subproject itself.
  union all
  select pia.person_id, 'collaborator'::text
  from project_individual_access pia
  join project_items pi on pi.root_project_id = pia.project_id
  where p_entity_type = 'subproject'
    and pi.id::text = p_entity_id
    and pia.relationship = 'collaborator'
    and pia.person_id is not null

  union all
  select owner_id, 'owner'::text
  from tasks
  where p_entity_type = 'task'
    and id = p_entity_id
    and owner_id is not null

  union all
  select gm.person_id, 'owner'::text
  from tasks t
  join group_members gm on gm.group_id = t.owner_group_id
  where p_entity_type = 'task'
    and t.id = p_entity_id
    and t.owner_group_id is not null
    and gm.person_id is not null;
$$;

grant execute on function get_creation_recipients to authenticated;
