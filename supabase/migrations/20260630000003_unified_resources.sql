-- =============================================================================
-- Unify resources + project_resources into a single polymorphic table.
--
-- entity_type discriminates between big_event / small_event / project.
-- entity_id  is the text PK of the corresponding row in big_events,
--            small_events, or projects — no native FK (polymorphic pattern,
--            same as the existing resources.event_id column which also has
--            no FK).
--
-- resource_type and drive_* columns are present now so a future Drive task
-- does not require a second schema migration. All rows created by this
-- migration have resource_type = 'link' (the default) and drive_* null.
--
-- Old tables (resources, project_resources) are left intact as a rollback
-- safety net. They are no longer read or written by the application.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Create the table
-- ---------------------------------------------------------------------------
create table public.unified_resources (
  id                  uuid        primary key default gen_random_uuid(),
  entity_type         text        not null
                                    check (entity_type in ('big_event', 'small_event', 'project')),
  entity_id           text        not null,
  label               text,
  url                 text,
  resource_type       text        not null default 'link'
                                    check (resource_type in ('link', 'drive_file')),
  drive_file_id       text,
  drive_file_name     text,
  drive_mime_type     text,
  drive_icon_url      text,
  drive_web_view_link text,
  created_at          timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Enable RLS
-- ---------------------------------------------------------------------------
alter table public.unified_resources enable row level security;

-- ---------------------------------------------------------------------------
-- 3. SELECT policy
--    admin / team_lead: unconditional bypass via is_team_lead().
--    associates via event entities: visible if individually granted access
--      (event_individual_access, any relationship) OR if a member of a group
--      that has been granted visibility (event_visibility + group_members).
--    associates via project entities: same shape using project_individual_access
--      and project_visibility + group_members.
--
--    The entity_type → event_type mapping ('big_event' → 'big',
--    'small_event' → 'small') is done inline with a CASE expression,
--    consistent with the existing resources.event_type discriminator values.
--
--    No security definer helper is needed here — unified_resources does not
--    reference itself and neither access table references it back, so there
--    is no 42P17 recursion cycle. is_team_lead() and current_person_id() are
--    the existing security definer functions defined in migration
--    20260620000003 / 20260620000006 and are reused exactly as-is.
-- ---------------------------------------------------------------------------
create policy "unified_resources_select" on public.unified_resources
for select using (
  is_team_lead()

  -- event entities (big_event / small_event)
  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and (
      exists (
        select 1 from event_individual_access eia
        where eia.event_id   = unified_resources.entity_id
          and eia.event_type = case
                                 when unified_resources.entity_type = 'big_event' then 'big'
                                 else 'small'
                               end
          and eia.person_id  = current_person_id()
      )
      or exists (
        select 1 from event_visibility ev
        join group_members gm on gm.group_id = ev.group_id
        where ev.event_id   = unified_resources.entity_id
          and ev.event_type = case
                                when unified_resources.entity_type = 'big_event' then 'big'
                                else 'small'
                              end
          and gm.person_id  = current_person_id()
      )
    )
  )

  -- project entities
  or (
    unified_resources.entity_type = 'project'
    and (
      exists (
        select 1 from project_individual_access pia
        where pia.project_id = unified_resources.entity_id
          and pia.person_id  = current_person_id()
      )
      or exists (
        select 1 from project_visibility pv
        join group_members gm on gm.group_id = pv.group_id
        where pv.project_id = unified_resources.entity_id
          and gm.person_id  = current_person_id()
      )
    )
  )
);

-- ---------------------------------------------------------------------------
-- 4. WRITE policy (insert / update / delete)
--    admin / team_lead: unconditional bypass via is_team_lead().
--    associates: only individual-access rows with relationship = 'owner'.
--    Group-visibility grants collaborator-level access only; collaborators
--    can view resources but cannot create, modify, or delete them.
--    The group-visibility branch is deliberately absent from this policy.
-- ---------------------------------------------------------------------------
create policy "unified_resources_write" on public.unified_resources
for all
using (
  is_team_lead()

  -- event entities: must be an individually-named owner
  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and exists (
      select 1 from event_individual_access eia
      where eia.event_id     = unified_resources.entity_id
        and eia.event_type   = case
                                 when unified_resources.entity_type = 'big_event' then 'big'
                                 else 'small'
                               end
        and eia.person_id    = current_person_id()
        and eia.relationship = 'owner'
    )
  )

  -- project entities: must be an individually-named owner
  or (
    unified_resources.entity_type = 'project'
    and exists (
      select 1 from project_individual_access pia
      where pia.project_id   = unified_resources.entity_id
        and pia.person_id    = current_person_id()
        and pia.relationship = 'owner'
    )
  )
)
with check (
  is_team_lead()

  or (
    unified_resources.entity_type in ('big_event', 'small_event')
    and exists (
      select 1 from event_individual_access eia
      where eia.event_id     = unified_resources.entity_id
        and eia.event_type   = case
                                 when unified_resources.entity_type = 'big_event' then 'big'
                                 else 'small'
                               end
        and eia.person_id    = current_person_id()
        and eia.relationship = 'owner'
    )
  )

  or (
    unified_resources.entity_type = 'project'
    and exists (
      select 1 from project_individual_access pia
      where pia.project_id   = unified_resources.entity_id
        and pia.person_id    = current_person_id()
        and pia.relationship = 'owner'
    )
  )
);

-- ---------------------------------------------------------------------------
-- 5. Data migration
--
--    resources.event_type values in use: 'big' → 'big_event',
--    'small' → 'small_event'. The ELSE branch handles any unexpected
--    value safely by falling back to 'big_event'; this should not occur
--    given current data but prevents the migration from failing.
--
--    project_resources: migrated unconditionally. If the table is empty
--    (currently 0 rows) the INSERT is a safe no-op.
-- ---------------------------------------------------------------------------

insert into public.unified_resources (id, entity_type, entity_id, label, url, resource_type, created_at)
select
  id,
  case event_type
    when 'big'   then 'big_event'
    when 'small' then 'small_event'
    else              'big_event'
  end,
  event_id,
  label,
  url,
  'link',
  coalesce(created_at, now())
from public.resources;

insert into public.unified_resources (id, entity_type, entity_id, label, url, resource_type, created_at)
select
  id,
  'project',
  project_id,
  label,
  url,
  'link',
  coalesce(created_at, now())
from public.project_resources;
