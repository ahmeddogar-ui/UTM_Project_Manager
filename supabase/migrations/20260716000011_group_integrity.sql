-- =============================================================================
-- Group integrity: close the two holes that let groups rot silently.
--
-- ⚠ UNLIKE 20260716000009/000010, THIS MIGRATION DELETES ROWS. Both deletions
-- target rows that are already inert -- they grant nothing and are read by
-- nothing -- but preview them before applying:
--
--   -- ghost memberships (expected: 0 rows)
--   select gm.group_id, g.name, gm.person_name
--   from group_members gm left join groups g on g.id = gm.group_id
--   where gm.person_id is null;
--
--   -- orphaned project visibility (expected: 1 row, P-002)
--   select pv.project_id, pv.group_id
--   from project_visibility pv
--   left join groups g on g.id = pv.group_id
--   where g.id is null;
--
-- ── HOLE 1: ghost group members ─────────────────────────────────────────────
--
-- `group_members.person_id` was added nullable by 20260620000004 and backfilled
-- by exact name match, deliberately leaving unmatched rows NULL. The app then
-- kept the hole open: addGroup/updateGroup in lib/store.tsx wrote
-- `person_id: ... ?? null`, so any member whose name did not resolve was stored
-- as a name with no identity.
--
-- Such a row is a ghost. It renders in the group card with an avatar, and it
-- grants absolutely nothing -- every mechanism that resolves a group (the RLS
-- policies, get_creation_recipients, calendar_feed, all three reminder
-- functions, is_in_group) joins on person_id. The member appears to be in the
-- group, and silently receives no access, no notifications, no calendar
-- entries, and no reminders. Nothing surfaces the discrepancy.
--
-- person_name is kept as display text, but it is no longer permitted to be the
-- only thing on the row.
--
-- ── HOLE 2: project_visibility.group_id has no foreign key ──────────────────
--
-- `event_visibility.group_id` is `references groups(id) on delete cascade`
-- (20260614231955). Its project counterpart, added separately in
-- 20260618035223, is a bare `text not null` -- no reference at all. So deleting
-- a group leaves its project_visibility rows behind forever, pointing at an id
-- that no longer resolves. They accumulate invisibly and are indistinguishable
-- from live grants without a join to `groups`.
-- =============================================================================

-- ── 1. Ghost memberships ────────────────────────────────────────────────────

-- Last-chance backfill: resolve by name where it is unambiguous. `count(*) = 1`
-- guards against two people sharing a name -- guessing identity is worse than
-- dropping the row, since a wrong guess grants a real person real access.
with resolvable as (
  select gm.id as row_id, p.id as person_id,
         count(*) over (partition by gm.id) as match_count
  from group_members gm
  join people p on p.name = gm.person_name
  where gm.person_id is null
)
update group_members gm
set person_id = r.person_id
from resolvable r
where gm.id = r.row_id and r.match_count = 1;

-- Anything still unresolved cannot be attached to a person and therefore was
-- never granting anything. Drop it.
delete from group_members where person_id is null;

alter table group_members
  alter column person_id set not null;

-- Belt and braces: the same person twice in one group would double every
-- notification fan-out, since recipients are unioned per membership row. The
-- original UNIQUE was on (group_id, person_name), which stopped duplicate
-- names but not duplicate people.
create unique index if not exists group_members_group_person_uniq
  on group_members (group_id, person_id);

-- ── 2. project_visibility.group_id foreign key ──────────────────────────────

-- Orphans must go before the constraint can be validated. These reference
-- groups that no longer exist, so they grant nothing to nobody.
delete from project_visibility pv
where not exists (select 1 from groups g where g.id = pv.group_id);

alter table project_visibility
  drop constraint if exists project_visibility_group_id_fkey;

alter table project_visibility
  add constraint project_visibility_group_id_fkey
  foreign key (group_id) references groups(id) on delete cascade;

-- Note on tasks.owner_group_id: deliberately left with NO cascade. A task
-- silently losing its assignee because someone deleted a group is exactly the
-- kind of invisible change this migration exists to prevent. The application
-- unassigns owned tasks explicitly in deleteGroup(), after showing the user
-- what will be affected; the strict foreign key stays as the backstop that
-- makes any other path fail loudly instead of quietly.
