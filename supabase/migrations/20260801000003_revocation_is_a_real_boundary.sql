-- =============================================================================
-- Defect #2 (testing/GROUPS.md): revoking someone does not revoke anything at
-- the data layer.
--
-- current_person_id(), is_admin() and is_team_lead() resolve a person by
-- auth_user_id and read only `role`. None of them consults `people.status`. So
-- revocation is enforced in exactly ONE place -- middleware.ts, which guards UI
-- routes -- and nowhere in the database.
--
-- Verified on 2026-08-01, before this migration: while all five QA accounts
-- were status='revoked', the QA team lead created, renamed and deleted groups
-- through PostgREST without obstruction. Revoking someone removes their ability
-- to load a page. It does not remove their ability to write, and any live
-- refresh token keeps working until it expires.
--
-- ⚠ BLAST RADIUS: every RLS policy in this schema calls at least one of these
-- three functions. This is a two-line change with schema-wide reach. Preview
-- who it affects before applying:
--
--   select id, name, role, status, auth_user_id is not null as can_sign_in
--   from people where status = 'revoked';
--
-- Expected (verified 2026-08-01): 1 row -- MBR-015 "Caroline Gombalova",
-- team_lead, revoked, auth_user_id IS NULL. They cannot sign in at all, so this
-- migration changes nothing for any live user today. It changes what revocation
-- MEANS from here on.
--
-- ── Why 'revoked' and not "only active" ─────────────────────────────────────
--
-- `status` is one of pending / active / revoked. A PENDING person is someone
-- added to the roster who has not yet linked their Google account -- they are
-- expected to work the moment they log in, and middleware.ts already treats
-- pending as valid ("hasAccess = person !== null && person.status !== 'revoked'").
-- Excluding only 'revoked' keeps the database and the middleware saying the
-- same thing, which is the whole point.
--
-- ── What this does NOT close ────────────────────────────────────────────────
--
-- people_select, groups_select and group_members_select are all
-- `auth.role() = 'authenticated'` -- they do not go through these helpers, so a
-- revoked account holding a valid token can still READ the roster, group names
-- and group membership. Deliberately left alone here:
--
--   * middleware.ts must read the caller's own people row to discover they are
--     revoked; blocking that read makes the row look absent instead, and the
--     redirect logic would be relying on a coincidence;
--   * it is a separate decision, and BUG-012 already recorded roster exposure
--     to any authenticated user as accepted.
--
-- Everything scoped to identity -- every owner, collaborator, group-membership
-- and assignment check, and every SECURITY DEFINER entry point that starts with
-- `if current_person_id() is null then raise` -- is closed by this migration.
--
-- ── Rollback ───────────────────────────────────────────────────────────────
-- Re-run the three definitions from 20260620000003 and 20260620000006 without
-- the status predicate. No data is modified by this migration.
-- =============================================================================

-- current_person_id() is the root: current_person_name(), is_in_group() and
-- every policy comparing person_id = current_person_id() resolve through it, so
-- they all inherit this without needing to change.
create or replace function current_person_id()
returns text
language sql
security definer
stable
set search_path = public
as $$
  select id from people
  where auth_user_id = auth.uid()
    and status <> 'revoked';
$$;

create or replace function is_admin()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select role = 'admin' from people
      where auth_user_id = auth.uid()
        and status <> 'revoked'),
    false
  );
$$;

create or replace function is_team_lead()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select coalesce(
    (select role in ('admin', 'team_lead') from people
      where auth_user_id = auth.uid()
        and status <> 'revoked'),
    false
  );
$$;
