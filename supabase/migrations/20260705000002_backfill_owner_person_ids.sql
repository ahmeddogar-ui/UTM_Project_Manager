-- One-time backfill of person_id / owner_id / owner_group_id columns from
-- their existing free-text name counterparts, for rows created before the
-- app started writing ids directly at selection time.
--
-- Rule for every table below: populate the id column ONLY when the
-- free-text name matches exactly one row in people (or groups). Zero
-- matches or more than one match (ambiguous name, e.g. two people sharing
-- a first name) are left NULL rather than guessed at. Run the paired
-- preview SELECTs (see PHASE2_BACKFILL_PREVIEW.sql / the ACTION REQUIRED
-- block) BEFORE this migration to see exactly which rows will not resolve.

-- ── big_event_owners.person_id ──────────────────────────────────────────
with matches as (
  select beo.id as row_id, p.id as person_id,
         count(*) over (partition by beo.id) as match_count
  from public.big_event_owners beo
  join public.people p on p.name = beo.person_name
  where beo.person_id is null
)
update public.big_event_owners beo
set person_id = m.person_id
from matches m
where beo.id = m.row_id and m.match_count = 1;

-- ── project_item_owners.person_id ───────────────────────────────────────
with matches as (
  select pio.id as row_id, p.id as person_id,
         count(*) over (partition by pio.id) as match_count
  from public.project_item_owners pio
  join public.people p on p.name = pio.person_name
  where pio.person_id is null
)
update public.project_item_owners pio
set person_id = m.person_id
from matches m
where pio.id = m.row_id and m.match_count = 1;

-- ── tasks.owner_id ───────────────────────────────────────────────────────
with matches as (
  select t.id as row_id, p.id as person_id,
         count(*) over (partition by t.id) as match_count
  from public.tasks t
  join public.people p on p.name = t.owner
  where t.owner is not null and t.owner_id is null
)
update public.tasks t
set owner_id = m.person_id
from matches m
where t.id = m.row_id and m.match_count = 1;

-- ── tasks.owner_group_id ─────────────────────────────────────────────────
with matches as (
  select t.id as row_id, g.id as group_id,
         count(*) over (partition by t.id) as match_count
  from public.tasks t
  join public.groups g on g.name = t.owner_group
  where t.owner_group is not null and t.owner_group_id is null
)
update public.tasks t
set owner_group_id = m.group_id
from matches m
where t.id = m.row_id and m.match_count = 1;
