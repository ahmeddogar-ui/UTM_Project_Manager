-- =============================================================================
-- Fix infinite recursion (42P17) in group_members_select RLS policy.
--
-- Root cause: the original policy queried group_members from inside its own
-- USING clause. Postgres re-applies the same policy to every subquery on the
-- same table, so the inner SELECT triggers the outer policy, which triggers
-- another inner SELECT, etc. → infinite recursion.
--
-- Fix: a SECURITY DEFINER helper function that reads group_members with
-- elevated privileges, bypassing RLS on its internal query and breaking the
-- cycle. SET search_path is required on every SECURITY DEFINER function to
-- prevent search_path-injection attacks.
-- =============================================================================

create or replace function is_in_group(check_group_id text)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from group_members
    where group_id = check_group_id
    and person_id = current_person_id()
  );
$$;

-- Drop the broken self-referential policy and replace it with one that
-- delegates the membership check to the SECURITY DEFINER function above.
drop policy if exists "group_members_select" on group_members;

create policy "group_members_select" on group_members for select
using (
  is_team_lead()
  or is_in_group(group_id)
);
