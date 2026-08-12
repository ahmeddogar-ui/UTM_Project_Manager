-- =============================================================================
-- Defect #4 (testing/PROJECTS.md): project_items.root_project_id has no
-- foreign key, plus the item_type gap recorded alongside it.
--
-- ⚠ THIS MIGRATION DELETES ROWS. Preview first — and preview it correctly:
--
--   select pi.id, pi.name, pi.root_project_id, pi.item_type, pi.deleted_at
--   from project_items pi
--   left join projects p on p.id = pi.root_project_id
--   where p.id is null;
--
-- ── APPLIED 2026-08-01: it deleted 4 rows, not the 2 the preview showed ─────
--
-- Recorded because the discrepancy is instructive, not incidental. The preview
-- was run through PostgREST as a signed-in team lead, and project_items_select
-- filters `deleted_at is null` (20260716000016). An RLS-scoped preview
-- therefore CANNOT SEE soft-deleted rows: it reported the 2 live orphans, while
-- the migration — which runs unrestricted — found 2 more that were sitting
-- soft-deleted in someone's trash, still pointing at the same absent project.
--
-- All four had root_project_id = 'P-001', a project no longer in the table. The
-- two visible ones were:
--
--   62c9175e-9bf1-4f44-bbeb-b98fabea4bca  "W"    subproject
--   cceeecce-42a7-44c2-afd7-0f5603298d90  "xxx"  task
--
-- Any preview of a table carrying deleted_at must be run with a role that
-- bypasses RLS, or it will understate what a migration is about to do.
--
-- All four were inert. Every page reaches items through their root project, so
-- an item whose project is absent is unreachable from the entire UI. The two
-- soft-deleted ones were unrestorable in practice for the same reason: restore
-- would have produced an item attached to a project that does not exist.
--
-- (One is already familiar: 20260720000005's header lists
-- "cceeecce-… 'xxx' -> P-001" among the orphaned TASKS it deleted for BUG-005.
-- The task was cleaned up then; the project_item of the same lineage was not,
-- because nobody was looking at project_items.)
--
-- ── Why this hole existed ───────────────────────────────────────────────────
--
-- event_visibility.group_id has always been `references groups(id) on delete
-- cascade`. Its project counterpart got the same treatment in 20260716000011.
-- project_items.root_project_id -- the column the whole projects UI hangs off --
-- was never given one, so:
--
--   * an item can name a project that does not exist, and the insert succeeds;
--   * hard-deleting a project strands its entire tree, forever.
--
-- Both are proved by tests in tests/e2e/projects-api.spec.ts.
--
-- ── Why ON DELETE CASCADE ───────────────────────────────────────────────────
--
-- Deliberately different from tasks.owner_group_id, which is left strict so a
-- task cannot silently lose its assignee. An item has no meaning without its
-- project -- it is not a thing someone can be left holding -- so cascading is
-- the honest behaviour. The normal delete path is soft delete, which does not
-- reach this constraint at all; the cascade is the backstop for hard deletes.
-- =============================================================================

do $$
declare
  v_n int;
begin

-- ── 1. Remove the orphans ──────────────────────────────────────────────────
-- Owners first: project_item_owners references the item, and its rows are just
-- as unreachable.
delete from project_item_owners
 where item_id in (
   select pi.id from project_items pi
   left join projects p on p.id = pi.root_project_id
   where p.id is null
 );
get diagnostics v_n = row_count;
raise notice 'deleted % orphaned project_item_owners row(s)', v_n;

-- Children before parents so parent_item_id never dangles mid-statement.
delete from project_items pi
 where not exists (select 1 from projects p where p.id = pi.root_project_id);
get diagnostics v_n = row_count;
raise notice 'deleted % orphaned project_item(s)', v_n;

-- ── 2. The foreign key ─────────────────────────────────────────────────────
if not exists (
  select 1 from pg_constraint
  where conname = 'project_items_root_project_id_fkey'
    and conrelid = 'public.project_items'::regclass
) then
  alter table public.project_items
    add constraint project_items_root_project_id_fkey
    foreign key (root_project_id) references public.projects(id) on delete cascade;
  raise notice 'added project_items_root_project_id_fkey';
end if;

-- ── 3. item_type must be something the app can render ──────────────────────
-- status and priority both carry CHECK constraints (20260720000003); item_type
-- did not, so 'nonsense' inserted happily. lib/store.tsx casts the column to
-- 'task' | 'subproject', so any other value renders as neither -- not a row in
-- the item list, not a node in the subproject tree.
--
-- Verified 2026-08-01: the only values present are 'subproject' and 'task', so
-- this validates without touching data.
if not exists (
  select 1 from pg_constraint
  where conname = 'project_items_item_type_valid'
    and conrelid = 'public.project_items'::regclass
) then
  alter table public.project_items
    add constraint project_items_item_type_valid
    check (item_type in ('task', 'subproject'));
  raise notice 'added project_items_item_type_valid';
end if;

-- ── 4. Index the columns the tree walk uses ────────────────────────────────
-- The new FK and the recursive subtree walk in soft_delete_entity both filter
-- on these; negligible at 6 rows, free to add now rather than at scale.
create index if not exists project_items_root_project_id_idx
  on public.project_items (root_project_id);
create index if not exists project_items_parent_item_id_idx
  on public.project_items (parent_item_id);

end $$;
