-- Add real foreign-key columns to people.id alongside the existing
-- free-text person_name columns. person_name is left in place —
-- nothing currently reading/writing it breaks. RLS policies will be
-- written against the new *_id columns, not the name columns, because
-- name strings are not a reliable identity check (not unique, not
-- guaranteed consistent casing/spelling).

alter table group_members
  add column person_id text references people(id);

alter table event_individual_access
  add column person_id text references people(id);

alter table project_individual_access
  add column person_id text references people(id);

alter table project_item_owners
  add column person_id text references people(id);

alter table project_owners
  add column person_id text references people(id);

alter table big_event_owners
  add column person_id text references people(id);

-- Backfill by matching name text. This assumes people.name values
-- match person_name values exactly (same casing, same spelling).
-- Run the verification query below BEFORE trusting this backfill —
-- do not assume it matched everyone correctly.

update group_members gm
set person_id = p.id
from people p
where gm.person_name = p.name;

update event_individual_access ea
set person_id = p.id
from people p
where ea.person_name = p.name;

update project_individual_access pa
set person_id = p.id
from people p
where pa.person_name = p.name;

update project_item_owners pio
set person_id = p.id
from people p
where pio.person_name = p.name;

update project_owners po
set person_id = p.id
from people p
where po.person_name = p.name;

update big_event_owners beo
set person_id = p.id
from people p
where beo.person_name = p.name;
