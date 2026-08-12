-- =============================================================================
-- Add a narrow self-link policy to people for first-time login.
--
-- Problem: people_update requires is_admin(), which internally does
--   SELECT role FROM people WHERE auth_user_id = auth.uid()
-- On a first login, auth_user_id IS NULL in the people row, so is_admin()
-- finds no matching row and returns false — making the update that would SET
-- auth_user_id impossible. Classic chicken-and-egg.
--
-- Fix: a second, strictly narrower policy that permits exactly one operation:
-- a person linking their own auth_user_id when it is currently NULL, setting
-- status to 'active' and leaving every other column (critically: role)
-- unchanged. The existing people_update (is_admin()) is untouched.
-- =============================================================================

-- Helper used in WITH CHECK to read the OLD value of role for the row being
-- updated. Because WITH CHECK only sees the NEW (proposed) row, we need an
-- out-of-band read to get the pre-update value. Using SECURITY DEFINER
-- bypasses RLS on the subquery (avoiding any bootstrap problem where the
-- policy that guards SELECT might itself be in question) and STABLE allows
-- the planner to call it once per updated row.
-- SET search_path is required on every SECURITY DEFINER function to prevent
-- search_path-injection attacks.
create or replace function people_role_before_self_link(p_id text)
returns text
language sql
security definer
stable
set search_path = public
as $$
  select role from people where id = p_id;
$$;

-- The carve-out policy. Both USING and WITH CHECK must pass for the update
-- to be permitted; failing either silently blocks the write.
--
-- USING (evaluated against the OLD row — the row as it currently exists):
--   1. auth.role() = 'authenticated'    — caller holds a valid session
--   2. auth_user_id is null             — this row has never been linked yet
--   3. status != 'revoked'              — pre-revoked accounts cannot self-link
--   4. email = auth.jwt() ->> 'email'  — the row's email matches the caller's
--                                         verified Google email from the JWT;
--                                         prevents targeting a stranger's row
--
-- WITH CHECK (evaluated against the NEW row — what the update would produce):
--   1. auth_user_id = auth.uid()        — must be set to the caller's own UUID,
--                                         not an arbitrary third-party UUID
--   2. status = 'active'                — must flip to active, not any other value
--   3. role = people_role_before_self_link(id)
--                                       — role must equal the OLD value; any
--                                         attempt to escalate role (e.g. to
--                                         'admin' or 'team_lead') causes this
--                                         check to return false and silently
--                                         blocks the entire update
create policy "people_self_link" on people for update
using (
  auth.role() = 'authenticated'
  and auth_user_id is null
  and status != 'revoked'
  and email = auth.jwt() ->> 'email'
)
with check (
  auth_user_id = auth.uid()
  and status = 'active'
  and role = people_role_before_self_link(id)
);
