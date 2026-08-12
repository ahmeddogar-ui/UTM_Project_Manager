-- =============================================================================
-- Fix: big_events_update and projects_update silently deny writes for users
-- whose event_individual_access / project_individual_access row has
-- person_id = NULL (created before the auth_user_id backfill or with a missing
-- person_id at insert time).
--
-- Root cause: the USING clause checked eia.person_id = current_person_id().
-- When person_id IS NULL on the EIA/PIA row, SQL NULL = NULL is always false,
-- so the policy matched 0 rows and the update silently wrote nothing.
-- Supabase returns { error: null, count: 0 } in this case — no exception.
--
-- Fix: replace the person_id equality check with a JOIN on people via
-- auth_user_id (the ground truth), which matches on either person_id OR
-- person_name. This covers both old rows (person_id NULL, person_name set)
-- and new rows (both columns populated).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- big_events: update
-- ---------------------------------------------------------------------------
drop policy if exists "big_events_update" on big_events;

create policy "big_events_update" on big_events for update
using (
  is_team_lead()
  or exists (
    select 1 from event_individual_access eia
    join people p on (p.id = eia.person_id or p.name = eia.person_name)
    where eia.event_id = big_events.id
    and eia.event_type = 'big'
    and eia.relationship = 'owner'
    and p.auth_user_id = auth.uid()
  )
);

-- ---------------------------------------------------------------------------
-- projects: update
-- ---------------------------------------------------------------------------
drop policy if exists "projects_update" on projects;

create policy "projects_update" on projects for update
using (
  is_team_lead()
  or exists (
    select 1 from project_individual_access pia
    join people p on (p.id = pia.person_id or p.name = pia.person_name)
    where pia.project_id = projects.id
    and pia.relationship = 'owner'
    and p.auth_user_id = auth.uid()
  )
);
