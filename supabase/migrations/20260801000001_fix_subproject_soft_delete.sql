-- =============================================================================
-- Defects #1 and #5 (testing/PROJECTS.md): deleting a subproject.
--
-- ── #1: it does not work at all ─────────────────────────────────────────────
--
--   soft_delete_entity('subproject', '<uuid>')
--     → 42883: operator does not exist: uuid = text
--
-- The branch ended with:
--     update tasks ... where parent_project_item_id = p_id
-- p_id is text; 20260720000005 retyped tasks.parent_project_item_id to uuid.
-- Postgres cannot compare them, the statement aborts, and NOTHING is deleted --
-- not the subproject, not its tasks. The line above it casts correctly
-- (id::text = p_id); this one was missed.
--
-- This is the same uuid-vs-text trap 20260716000007 fixed in
-- rearm_reminder_on_date_change. Both were introduced by retyping a column
-- without re-reading its consumers.
--
-- ── #5: it would still strand nested items ──────────────────────────────────
--
-- Even with the cast repaired, the branch swept project_items BY ID (the
-- subproject itself) and tasks by parent, but never the child project_items
-- whose parent_item_id is the subproject. A subproject holding a sub-subproject
-- would leave that child live under a deleted parent -- reachable from nothing,
-- attached to a row that is gone.
--
-- Both are fixed here by walking the item subtree and sweeping every level,
-- plus every task hanging off any level, into the one batch. Sweeping into a
-- single batch is what makes restore_deleted_batch() bring the whole subtree
-- back together -- it already restores project_items and tasks by batch, so no
-- change is needed there.
--
-- The walk is bounded by the recursion itself; project_items_no_cycle
-- (20260720000003) guarantees the parent chain is acyclic, so it terminates.
--
-- Every other branch is byte-identical to 20260716000016.
-- =============================================================================

create or replace function soft_delete_entity(p_type text, p_id text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_batch  uuid := gen_random_uuid();
  v_person text := current_person_id();
  v_root   uuid;
  v_ids    uuid[];
begin
  if v_person is null then
    raise exception 'Not authenticated.';
  end if;
  if not can_delete_entity(p_type, p_id) then
    raise exception 'You do not have permission to delete this.';
  end if;

  if p_type = 'big_event' then
    update big_events set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where event_id = p_id and deleted_at is null;

  elsif p_type = 'small_event' then
    update small_events set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where event_id = p_id and deleted_at is null;

  elsif p_type = 'project' then
    update projects set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;
    update project_items set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where root_project_id = p_id and deleted_at is null;
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where project_id = p_id and deleted_at is null;

  elsif p_type = 'subproject' then
    -- Fail with something a human can read rather than a raw cast error.
    begin
      v_root := p_id::uuid;
    exception when invalid_text_representation then
      raise exception 'subproject id must be a uuid, got: %', p_id;
    end;

    -- The subproject and every descendant item beneath it.
    with recursive subtree as (
      select id from project_items where id = v_root
      union all
      select child.id
      from project_items child
      join subtree parent on child.parent_item_id = parent.id
    )
    select array_agg(id) into v_ids from subtree;

    update project_items set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = any(v_ids) and deleted_at is null;

    -- Tasks hanging off ANY level of the subtree, not just the top one.
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where parent_project_item_id = any(v_ids) and deleted_at is null;

  elsif p_type = 'task' then
    update tasks set deleted_at = now(), deleted_by = v_person, deleted_batch = v_batch
      where id = p_id and deleted_at is null;

  else
    raise exception 'Unknown entity type: %', p_type;
  end if;

  return v_batch;
end;
$$;

grant execute on function soft_delete_entity to authenticated;
