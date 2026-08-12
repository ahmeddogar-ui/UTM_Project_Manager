-- =============================================================================
-- Generalise assignment notifications from tasks to every entity.
--
-- 20260716000002 added an 'assigned' notification, but only for tasks. Being
-- added as an owner or collaborator on an EVENT or PROJECT is the same event
-- from the person's point of view -- work just landed on them -- and it sent
-- nothing at all. Only creation notified, so anyone added after the fact was
-- never told.
--
-- No new resolver is needed: get_creation_recipients(entity_type, entity_id)
-- from 20260705000005 already resolves owners + collaborators for every type
-- (big_event, small_event, project, subproject, task -- including expanding a
-- task's owner_group through group_members). Reused as-is.
--
-- ── On removal stopping reminders ───────────────────────────────────────────
-- Nothing is needed for that. get_due_event_reminders_range and
-- get_due_task_reminders both resolve recipients from the owner/access tables
-- at scan time, so a person removed from an event simply is not returned and
-- gets no further reminders. Removal already works because the reminder query
-- reads live state rather than a stored recipient list.
-- =============================================================================

-- ── clear_stale_assignment_log ──────────────────────────────────────────────
-- The entity-agnostic replacement for clear_stale_task_assignment_log
-- (20260716000002), which only handled entity_type = 'task'.
--
-- notification_log enforces exactly-once per (person, entity_type, entity_id,
-- reason). For 'assigned' that is too strong on its own: remove someone from an
-- event and add them back later, and their old 'assigned' row is still there,
-- so the re-add sends nothing -- they are never told they own it again.
--
-- So when an entity's people change, drop the 'assigned' rows for everyone NOT
-- in the new set. People still assigned keep their row (saving a drawer twice
-- with the same people must not re-notify); people removed lose theirs, so a
-- future re-add notifies them properly.
create or replace function public.clear_stale_assignment_log(
  p_entity_type text,
  p_entity_id text,
  p_current_person_ids text[]
)
returns void
language sql
security definer
volatile
set search_path = public
as $$
  delete from notification_log
  where entity_type = p_entity_type
    and entity_id = p_entity_id
    and reason = 'assigned'
    and not (person_id = any(coalesce(p_current_person_ids, array[]::text[])));
$$;

grant execute on function public.clear_stale_assignment_log to authenticated;

-- ── notification_config rows for the newly-covered types ────────────────────
-- ('task','assigned') already exists from 20260716000002. The rest are new.
--
-- notify_collaborator is true here, unlike the task row where it is null:
-- events and projects genuinely have a collaborator relationship
-- (event_individual_access / project_individual_access), so an admin can
-- meaningfully choose whether collaborators are told. Tasks have no such
-- concept, which is why null ("not applicable") remains correct there.
insert into public.notification_config
  (entity_type, reason, enabled, notify_owner, notify_collaborator, reminder_offset_days)
values
  ('big_event', 'assigned', true, true, true, null),
  ('small_event', 'assigned', true, true, true, null),
  ('project', 'assigned', true, true, true, null),
  ('subproject', 'assigned', true, true, true, null)
on conflict (entity_type, reason) do nothing;
