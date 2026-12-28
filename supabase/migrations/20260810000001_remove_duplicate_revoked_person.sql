-- =============================================================================
-- Remove MBR-015: a revoked duplicate whose email breaks every UPDATE to the
-- people table.
--
-- ── How this was found ──────────────────────────────────────────────────────
--
-- 20260811000001 renames team_lead to editor with a plain
-- `update people set role = 'editor' where role = 'team_lead'`. On production
-- that statement fails:
--
--   ERROR: new row for relation "people" violates check constraint
--          "people_email_normalised"
--   Failing row: (MBR-015, Alex Example, ..., revoked, editor,
--                 Alex@utmsu.ca)
--
-- The row's email is not lower-cased, so it violates the constraint added by
-- 20260801000004. It has been in that state since that migration ran: the
-- normalisation UPDATE there did not reach it, and nothing has updated the row
-- since. The constraint is only re-checked when a row is written, so the
-- violation sat dormant -- and any future migration that touches every person,
-- for any reason, would have hit the same wall.
--
-- ── Why it cannot simply be lower-cased ─────────────────────────────────────
--
--   MBR-015  Alex Example  Alex@utmsu.ca  revoked, no linked account
--   MBR-016  Alex Example  alex@utmsu.ca  active,  linked
--
-- These are the two rows behind BUG-004. Lower-casing MBR-015 would collide
-- with MBR-016 on the unique index on people.email.
--
-- ── What is removed ─────────────────────────────────────────────────────────
--
-- MBR-015 at the time of writing: revoked, no auth_user_id, zero tasks, zero
-- event access rows, zero project access rows, zero item ownership -- and one
-- group membership, which goes with it. The live Alex is MBR-016 and is
-- untouched.
--
-- The cleanup below is delete_person() (20260721000001) inlined. That function
-- cannot be called from a migration: it opens with `if not is_admin()`, and a
-- migration runs with no auth.uid(), so is_admin() is false.
--
-- ── Guarded ─────────────────────────────────────────────────────────────────
--
-- Every statement is conditional on this exact row still existing, still being
-- revoked, and still holding the colliding address. On any database without
-- that specific defect -- including a fresh one -- this migration does nothing
-- at all. It will not delete a person somebody has since re-activated.
-- =============================================================================

do $$
declare
  v_id text := 'MBR-015';
begin
  if not exists (
    select 1 from people
    where id = v_id
      and status = 'revoked'
      and email = 'Alex@utmsu.ca'
  ) then
    raise notice 'MBR-015 is absent, active, or already normalised - nothing to do';
    return;
  end if;

  -- Access, membership and ownership rows that reference the person.
  delete from event_individual_access  where person_id = v_id;
  delete from project_individual_access where person_id = v_id;
  delete from group_members             where person_id = v_id;
  delete from small_event_owners        where person_id = v_id;
  delete from big_event_owners          where person_id = v_id;
  delete from task_owners               where person_id = v_id;
  delete from component_task_owners     where person_id = v_id;
  delete from project_item_owners       where person_id = v_id;

  -- Anything they were assigned becomes unassigned rather than blocking.
  update tasks set owner_id = null, owner = null where owner_id = v_id;

  -- Audit columns with no ON DELETE rule of their own.
  update tasks         set deleted_by = null where deleted_by = v_id;
  update big_events    set deleted_by = null where deleted_by = v_id;
  update small_events  set deleted_by = null where deleted_by = v_id;
  update projects      set deleted_by = null where deleted_by = v_id;
  update project_items set deleted_by = null where deleted_by = v_id;
  update notification_config      set updated_by = null where updated_by = v_id;
  update notification_kill_switch set updated_by = null where updated_by = v_id;

  delete from people where id = v_id;

  raise notice 'removed duplicate revoked person %', v_id;
end $$;


-- Any other row in the same dormant state would break the next migration that
-- touches the table, exactly as this one did. Normalising is safe here because
-- the only colliding pair was the one dealt with above; if a future collision
-- exists this raises rather than silently picking a winner.
do $$
declare
  v_collisions int;
begin
  select count(*) into v_collisions
  from (
    select lower(trim(email)) as e
    from people
    where email is not null and email <> ''
    group by lower(trim(email))
    having count(*) > 1
  ) dupes;

  if v_collisions > 0 then
    raise exception
      'Cannot normalise emails: % address(es) would collide. Resolve the duplicates first.',
      v_collisions;
  end if;

  update people
     set email = lower(trim(email))
   where email is not null
     and email <> ''
     and email <> lower(trim(email));
end $$;
