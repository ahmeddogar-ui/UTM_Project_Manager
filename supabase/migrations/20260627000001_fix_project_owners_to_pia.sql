-- =============================================================================
-- Fix confirmed project_owners / project_individual_access disconnect.
--
-- project_owners has zero effect on RLS — access to projects, project_items,
-- and project_resources is gated entirely by project_individual_access.
-- Three specific rows were confirmed missing or wrong via SQL audit:
--
--   1. P-002 / Sam Example (MBR-010): no row in project_individual_access at all.
--   2. P-003 / Jordan Example: row exists but relationship = 'collaborator', should be 'owner'.
--   3. P-003 / Dana Example (MBR-004): no row in project_individual_access at all.
--
-- After this migration the application stops writing to project_owners and
-- reads project.owners from project_individual_access WHERE relationship = 'owner'.
-- =============================================================================

-- These repair rows that existed only in the production database. Each one is
-- guarded on its project existing, so a fresh database (local development, a
-- new environment) applies this migration as a no-op instead of failing on a
-- foreign key.

-- 1. Sam Example — new owner row on P-002
INSERT INTO project_individual_access (project_id, person_name, person_id, relationship)
SELECT 'P-002', 'Sam Example', 'MBR-010', 'owner'
WHERE EXISTS (SELECT 1 FROM projects WHERE id = 'P-002');

-- 2. Jordan Example — promote existing collaborator row to owner on P-003
UPDATE project_individual_access
SET relationship = 'owner'
WHERE project_id = 'P-003'
  AND person_name = 'Jordan Example';

-- 3. Dana Example — new owner row on P-003
INSERT INTO project_individual_access (project_id, person_name, person_id, relationship)
SELECT 'P-003', 'Dana Example', 'MBR-004', 'owner'
WHERE EXISTS (SELECT 1 FROM projects WHERE id = 'P-003');
