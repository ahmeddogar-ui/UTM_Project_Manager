-- BUG-008 (date format) and BUG-009 (can_see default mismatch).
--
-- ============================================================================
-- BUG-008 — due_date is text and accepts anything
-- ============================================================================
-- Migration 20260712000001 normalised the existing rows to ISO and the drawers
-- stopped writing DD/MM/YYYY, but nothing ever prevented it coming back. It
-- came back: `T-032` ("Boat cruise - Book tickets", owner Lois Ogunnubi, live,
-- not deleted) holds '22/07/2026'. That is a REAL production row, not QA seed
-- data -- the QA pass only found the three QA_ rows and recorded this class as
-- hypothetical.
--
-- Why it matters beyond tidiness: due_date is text, so it sorts
-- lexicographically. '22/07/2026' sorts before every '2026-..' value, so that
-- task lands at the top of any due-date sort, and any resolver doing a string
-- comparison against an ISO bound misreads it.
--
-- This migration modifies FOUR existing rows. Three are QA_ seed data. The
-- fourth, T-032, is real -- the first existing production row any of these QA
-- sessions has changed. The conversion is unambiguous (22 cannot be a month),
-- and the previous value is recorded here so it can be reversed by hand:
--
--     T-032.due_date  '22/07/2026'  ->  '2026-07-22'
--
-- Values that cannot be interpreted at all ('not-a-date', '') become NULL,
-- which is what "no due date" already means everywhere in the app.

do $$
declare
  v_n int;
begin

-- DD/MM/YYYY -> ISO. Anchored, and the day/month ranges are checked so a
-- genuinely ambiguous or out-of-range value falls through to the NULL branch
-- below rather than being silently mangled.
update tasks
   set due_date = substring(due_date from 7 for 4) || '-'
               || substring(due_date from 4 for 2) || '-'
               || substring(due_date from 1 for 2)
 where due_date ~ '^\d{2}/\d{2}/\d{4}$'
   and substring(due_date from 1 for 2)::int between 1 and 31
   and substring(due_date from 4 for 2)::int between 1 and 12;

get diagnostics v_n = row_count;
raise notice 'converted % DD/MM/YYYY due_date value(s) to ISO', v_n;

-- Anything still not ISO is uninterpretable; NULL is the honest representation.
update tasks set due_date = null
 where due_date is not null and due_date !~ '^\d{4}-\d{2}-\d{2}$';

get diagnostics v_n = row_count;
raise notice 'nulled % uninterpretable due_date value(s)', v_n;

update project_items set due_date = null
 where due_date is not null and due_date !~ '^\d{4}-\d{2}-\d{2}$';

-- The constraint checks shape only, not that the date is real: '2026-02-31'
-- matches the pattern. Converting the column to `date` is the complete fix and
-- is the right end state, but it is a typed schema change with app-side
-- consequences (every read currently expects a string) and belongs in its own
-- migration with the frontend change alongside it. This stops the format drift,
-- which is the part that is actively wrong today.
if not exists (select 1 from pg_constraint where conname = 'tasks_due_date_iso') then
  execute $c$ alter table public.tasks add constraint tasks_due_date_iso
    check (due_date is null or due_date ~ '^\d{4}-\d{2}-\d{2}$') $c$;
end if;

if not exists (select 1 from pg_constraint where conname = 'project_items_due_date_iso') then
  execute $c$ alter table public.project_items add constraint project_items_due_date_iso
    check (due_date is null or due_date ~ '^\d{4}-\d{2}-\d{2}$') $c$;
end if;

-- ============================================================================
-- BUG-009 — can_see defaults disagree between the two visibility tables
-- ============================================================================
--   event_visibility.can_see    DEFAULT false
--   project_visibility.can_see  DEFAULT true
--
-- Identical gestures gave opposite results: an insert that omits the column
-- grants nothing on an event and full access on a project. This is also the
-- candidate mechanism behind the unverified "groups auto-added by default on
-- create" report (UNV-04), which was observed on projects and not on events.
--
-- Aligned to false -- deny by default -- rather than to true. A default that
-- silently grants access is the one that fails dangerously, and there is no
-- code path relying on the true default: all four insert/upsert sites in
-- lib/store.tsx (1014, 1078, 1458, 1509, 2009) pass can_see explicitly, so this
-- changes no current behaviour. It only closes the trap for future callers.
execute $c$ alter table public.project_visibility alter column can_see set default false $c$;

end $$;
