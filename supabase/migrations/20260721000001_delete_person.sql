-- "Revoke access" becomes a real delete: the member's row is removed so they
-- disappear from the members list, instead of lingering with a `revoked` badge.
-- Functionally identical to revoke — no `people` row means the middleware sends
-- them to /access-denied — but the list stays clean.
--
-- A plain DELETE FROM people is blocked by several foreign keys that have no
-- ON DELETE rule (event_individual_access.person_id, group_members.person_id,
-- the *_owners tables, tasks.owner_id, and the deleted_by / updated_by audit
-- columns). This SECURITY DEFINER function clears those first, then deletes.
-- Cascading FKs (calendar_feeds, push_subscriptions, notification_log/
-- preferences, drive_tokens) are removed automatically by the final delete.
--
-- Admin-guarded, mirroring the people_delete RLS policy (is_admin()).

create or replace function delete_person(p_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_admin() then
    raise exception 'Only admins can remove members.';
  end if;
  if p_id = current_person_id() then
    raise exception 'You cannot remove your own account.';
  end if;

  -- access / membership / ownership rows that reference the person
  delete from event_individual_access   where person_id = p_id;
  delete from project_individual_access  where person_id = p_id;
  delete from group_members              where person_id = p_id;
  delete from small_event_owners         where person_id = p_id;
  delete from big_event_owners           where person_id = p_id;
  delete from task_owners                where person_id = p_id;
  delete from component_task_owners      where person_id = p_id;
  delete from project_item_owners        where person_id = p_id;

  -- tasks they own become unassigned rather than blocking the delete
  update tasks set owner_id = null, owner = null where owner_id = p_id;

  -- audit columns with no ON DELETE rule
  update tasks         set deleted_by = null where deleted_by = p_id;
  update big_events    set deleted_by = null where deleted_by = p_id;
  update small_events  set deleted_by = null where deleted_by = p_id;
  update projects      set deleted_by = null where deleted_by = p_id;
  update project_items set deleted_by = null where deleted_by = p_id;
  update notification_config      set updated_by = null where updated_by = p_id;
  update notification_kill_switch set updated_by = null where updated_by = p_id;
  -- created_by columns are ON DELETE SET NULL already, handled by the delete.

  delete from people where id = p_id;
end;
$$;

grant execute on function delete_person(text) to authenticated;
