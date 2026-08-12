-- =============================================================================
-- purge_deleted_batch reported success unconditionally.
--
-- Found by testing against the real database: purging a batch id that does not
-- exist returned true.
--
--   select purge_deleted_batch('00000000-0000-4000-8000-000000000fff');  -- true
--
-- The function ran five DELETEs and then `return true` regardless of whether
-- any of them matched. Every caller therefore believed it had worked. In the
-- recently-deleted page that means "Delete forever" reports success, closes the
-- dialog, and the row is still there on the next refresh -- for a batch
-- belonging to someone else, for one already purged, or for a stale id from a
-- tab left open.
--
-- restore_deleted_batch already counted its rows and returned honestly; this
-- brings purge in line with it.
--
-- No data is modified. One function redefined.
-- =============================================================================

create or replace function purge_deleted_batch(p_batch uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_person text := current_person_id();
  v_total  int  := 0;
  v_n      int;
begin
  if v_person is null then raise exception 'Not authenticated.'; end if;

  -- Children before parents so foreign keys hold.
  delete from tasks where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from project_items where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from big_events where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from small_events where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  delete from projects where deleted_batch = p_batch and deleted_by = v_person;
  get diagnostics v_n = row_count; v_total := v_total + v_n;

  -- False means nothing matched: wrong batch, already purged, or not yours.
  return v_total > 0;
end;
$$;

grant execute on function purge_deleted_batch to authenticated;
