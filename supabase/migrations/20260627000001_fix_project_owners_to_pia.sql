-- =============================================================================
-- Fix confirmed project_owners / project_individual_access disconnect.
--
-- project_owners has zero effect on RLS — access to projects, project_items,
-- and project_resources is gated entirely by project_individual_access.
-- Three specific rows were confirmed missing or wrong via SQL audit:
--
--   1. P-002 / Ayesha Syed (MBR-010): no row in project_individual_access at all.
--   2. P-003 / Adam El-Falou: row exists but relationship = 'collaborator', should be 'owner'.
--   3. P-003 / Dana Al-Habash (MBR-004): no row in project_individual_access at all.
--
-- After this migration the application stops writing to project_owners and
-- reads project.owners from project_individual_access WHERE relationship = 'owner'.
-- =============================================================================

-- 1. Ayesha Syed — new owner row on P-002
INSERT INTO project_individual_access (project_id, person_name, person_id, relationship)
VALUES ('P-002', 'Ayesha Syed', 'MBR-010', 'owner');

-- 2. Adam El-Falou — promote existing collaborator row to owner on P-003
UPDATE project_individual_access
SET relationship = 'owner'
WHERE project_id = 'P-003'
  AND person_name = 'Adam El-Falou';

-- 3. Dana Al-Habash — new owner row on P-003
INSERT INTO project_individual_access (project_id, person_name, person_id, relationship)
VALUES ('P-003', 'Dana Al-Habash', 'MBR-004', 'owner');
