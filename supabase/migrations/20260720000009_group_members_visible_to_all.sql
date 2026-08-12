-- BUG-022: a group added to an event showed "0 members" to anyone who was not
-- in that group (RLS hid the membership), even though the group had members and
-- the access grant worked. A team lead saw the real count; an associate saw 0.
--
-- Fix: let any authenticated user read group membership, matching the policies
-- already in force on `groups` and `people` — both of which are
-- `auth.role() = 'authenticated'`. Since every authenticated user can already
-- see all people (name, email, role) and all group names, exposing which people
-- are in which group adds negligible information and is consistent with the rest
-- of the model. It is also strictly simpler and safer than the previous policy:
-- it drops the `is_in_group()` call (which itself reads group_members), removing
-- a self-referential path.
--
-- Trade-off, stated plainly: this makes ALL group memberships visible to every
-- signed-in member, not only groups they share an event with. That is the
-- simplest solution and was the one requested; a narrower "only groups on events
-- you can see" policy would need a recursive subquery and carry the RLS-recursion
-- risk this codebase has been bitten by before.
--
-- Idempotent: drops the policy by name if present, then recreates it.

do $$
begin
  drop policy if exists group_members_select on public.group_members;

  create policy group_members_select on public.group_members
    for select
    using (auth.role() = 'authenticated');
end $$;
