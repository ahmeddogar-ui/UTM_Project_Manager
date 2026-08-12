-- =============================================================================
-- created_by: who made this row.
--
-- Every content table records created_at (when) but nothing records who. The
-- only place authorship currently exists is the push notification body
-- ("Frosh created by Ahmed"), which is assembled in the browser from
-- state.currentUserName, sent through the request, and then discarded -- so the
-- fact evaporates the moment the notification is delivered.
--
-- Creator access is NOT a substitute. createSmallEvent/createProject insert the
-- creator into event_individual_access/project_individual_access with
-- relationship='owner', but that is access, not authorship: it is mutable,
-- ownership can legitimately be handed to someone else, and until the
-- delete-then-insert fix in this same batch the permission drawer was silently
-- rewriting those rows on unrelated saves. Authorship needs its own column.
--
-- ── Deliberate decisions ────────────────────────────────────────────────────
--
-- NULLABLE, no backfill. Every row that exists today gets NULL and stays NULL
-- forever -- who created them is genuinely unrecoverable. Not a gap to fix
-- later: any backfill would be a guess. The UI must treat NULL as "unknown"
-- permanently. This column only pays off for rows created from here on, which
-- is acceptable precisely because UTMSU has not rolled out on this yet.
--
-- ON DELETE SET NULL, not CASCADE. Deleting a person must never delete the
-- events and projects they made.
--
-- SET BY TRIGGER, not by the client. The insert paths in lib/store.tsx could
-- simply pass state.currentPersonId, but the browser can send whatever it
-- likes, which would make this a hint rather than a fact. The trigger
-- overwrites whatever arrives with current_person_id() -- the same auth.uid()
-- -> people.id helper the RLS policies use -- so a client cannot forge
-- authorship even by crafting the request by hand. Worth the extra few lines:
-- a provenance column that can be spoofed is worse than none, because it looks
-- authoritative.
--
-- NOT USED FOR PERMISSIONS. Nothing here touches RLS. The access model
-- (*_individual_access + groups) already works, and conflating authorship with
-- authority would mean a project could not be handed to someone else without
-- lying about who created it.
-- =============================================================================

alter table big_events    add column if not exists created_by text references people(id) on delete set null;
alter table small_events  add column if not exists created_by text references people(id) on delete set null;
alter table projects      add column if not exists created_by text references people(id) on delete set null;
alter table tasks         add column if not exists created_by text references people(id) on delete set null;
alter table project_items add column if not exists created_by text references people(id) on delete set null;

-- Stamps created_by from the session, ignoring whatever the client sent.
--
-- current_person_id() returns NULL when there is no session (or the auth user
-- has no linked people row). NULL is the honest answer there -- better an
-- unknown creator than a wrong one -- and the column is nullable to allow it.
create or replace function set_created_by()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  new.created_by := current_person_id();
  return new;
end;
$$;

drop trigger if exists big_events_set_created_by on big_events;
create trigger big_events_set_created_by
  before insert on big_events
  for each row execute function set_created_by();

drop trigger if exists small_events_set_created_by on small_events;
create trigger small_events_set_created_by
  before insert on small_events
  for each row execute function set_created_by();

drop trigger if exists projects_set_created_by on projects;
create trigger projects_set_created_by
  before insert on projects
  for each row execute function set_created_by();

drop trigger if exists tasks_set_created_by on tasks;
create trigger tasks_set_created_by
  before insert on tasks
  for each row execute function set_created_by();

drop trigger if exists project_items_set_created_by on project_items;
create trigger project_items_set_created_by
  before insert on project_items
  for each row execute function set_created_by();
