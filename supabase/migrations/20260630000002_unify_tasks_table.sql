-- =============================================================================
-- Unify all task types into the tasks table.
--
-- Previously three separate tables held tasks:
--   tasks           → small-event and big-event tasks (via event_id)
--   component_tasks → big-event component/sub-tasks
--   project_items   → project tasks (item_type = 'task')
--
-- After this migration:
--   tasks           → all tasks from all sources
--   event_id        → set for event-linked tasks (nullable)
--   project_id      → set for project-linked tasks (new column)
--   parent_project_item_id → set for tasks nested under a subproject (new column)
--
-- component_tasks and project_items (task rows) are left intact for safety
-- but the application no longer reads from them for task display.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Schema: make event_id nullable, add project columns
-- ---------------------------------------------------------------------------
ALTER TABLE tasks ALTER COLUMN event_id DROP NOT NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS project_id text;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS parent_project_item_id text;

-- ---------------------------------------------------------------------------
-- 2. Migrate component_tasks → tasks
--    IDs: component tasks use CT-XXX format; no conflict with T-XXX tasks.
-- ---------------------------------------------------------------------------
INSERT INTO tasks (id, event_id, task, owner, owner_group, due_date, status, notes, created_at)
SELECT
  ct.id,
  ct.big_event_id,
  ct.name,
  ct.owner,
  ct.owner_group,
  ct.due,
  ct.status,
  '',
  COALESCE(ct.created_at, now())
FROM component_tasks ct
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 3. Migrate project_items (task rows) → tasks
--    IDs: project items use UUIDs; no conflict with T-XXX or CT-XXX.
--    owners: project items support multiple owners via project_item_owners;
--            tasks have a single owner text column — take the first owner.
-- ---------------------------------------------------------------------------
INSERT INTO tasks (id, project_id, parent_project_item_id, task, owner, due_date, status, notes, created_at)
SELECT
  pi.id,
  pi.root_project_id,
  pi.parent_item_id,
  pi.name,
  (SELECT pio.person_name FROM project_item_owners pio WHERE pio.item_id = pi.id LIMIT 1),
  pi.due_date,
  pi.status,
  COALESCE(pi.description, ''),
  COALESCE(pi.created_at, now())
FROM project_items pi
WHERE pi.item_type = 'task'
ON CONFLICT (id) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. RLS policies — rewrite tasks_* to support project-linked tasks
-- ---------------------------------------------------------------------------

-- tasks: select
drop policy if exists "tasks_select" on tasks;
create policy "tasks_select" on tasks for select
using (
  is_team_lead()
  -- event-linked: visible via group membership or individual access
  or (tasks.event_id is not null and (
    exists (
      select 1 from event_visibility ev
      join group_members gm on gm.group_id = ev.group_id
      where ev.event_id = tasks.event_id
      and gm.person_id = current_person_id()
    )
    or exists (
      select 1 from event_individual_access eia
      where eia.event_id = tasks.event_id
      and eia.person_id = current_person_id()
    )
  ))
  -- project-linked: visible via project individual or group access
  or (tasks.project_id is not null and (
    exists (
      select 1 from project_individual_access pia
      where pia.project_id = tasks.project_id
      and pia.person_id = current_person_id()
    )
    or exists (
      select 1 from project_visibility pv
      join group_members gm on gm.group_id = pv.group_id
      where pv.project_id = tasks.project_id
      and gm.person_id = current_person_id()
    )
  ))
  -- task owner or assigned person can always see their task
  or is_task_owner(tasks.id)
  or tasks.owner = current_person_name()
);

-- tasks: insert
drop policy if exists "tasks_insert" on tasks;
create policy "tasks_insert" on tasks for insert
with check (
  is_team_lead()
  or (tasks.event_id is not null and exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  ))
  or (tasks.project_id is not null and exists (
    select 1 from project_individual_access pia
    where pia.project_id = tasks.project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  ))
);

-- tasks: update
drop policy if exists "tasks_update" on tasks;
create policy "tasks_update" on tasks for update
using (
  is_team_lead()
  or (tasks.event_id is not null and (
    exists (
      select 1 from event_individual_access eia
      where eia.event_id = tasks.event_id
      and eia.person_id = current_person_id()
      and eia.relationship = 'owner'
    )
    or is_task_owner(tasks.id)
    or tasks.owner = current_person_name()
  ))
  or (tasks.project_id is not null and (
    exists (
      select 1 from project_individual_access pia
      where pia.project_id = tasks.project_id
      and pia.person_id = current_person_id()
      and pia.relationship = 'owner'
    )
    or tasks.owner = current_person_name()
  ))
);

-- tasks: delete
drop policy if exists "tasks_delete" on tasks;
create policy "tasks_delete" on tasks for delete
using (
  is_team_lead()
  or (tasks.event_id is not null and exists (
    select 1 from event_individual_access eia
    where eia.event_id = tasks.event_id
    and eia.person_id = current_person_id()
    and eia.relationship = 'owner'
  ))
  or (tasks.project_id is not null and exists (
    select 1 from project_individual_access pia
    where pia.project_id = tasks.project_id
    and pia.person_id = current_person_id()
    and pia.relationship = 'owner'
  ))
);
