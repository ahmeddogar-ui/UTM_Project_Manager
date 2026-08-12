-- =============================================================================
-- Fix: big_events.start_date / small_events.start_date (and the paired
-- end_date columns) were not consistently ISO, contrary to what Phase 0
-- recorded. Two write paths disagreed:
--
--   - NewEventDrawer.tsx (creation): writes straight from a native
--     <input type="date"> value, unconverted -- always ISO (YYYY-MM-DD).
--   - big-events/[id]/page.tsx and small-events/[id]/page.tsx (inline edit
--     on the detail page): ran the same native <input type="date"> value
--     through inputToDate(), which reformatted it to DD/MM/YYYY before
--     writing. Confirmed identical in both files.
--
-- EventsTable.tsx's own sort/overdue logic (parseDateNum/parseDateObj) only
-- ever handled DD/MM/YYYY (str.split('/')), so it was already silently
-- broken for freshly-created (ISO) events before this fix.
--
-- The reminder cron (Phase 7) matches on exact text equality against a
-- computed ISO date. Any event whose date was edited post-creation would
-- silently and permanently stop matching -- not "no events due today," but
-- "this event can never be found again," with no error. Decision: normalize
-- to ISO everywhere (app code fixed in the same change as this migration:
-- EventsTable.tsx now parses ISO, inputToDate() on both detail pages no
-- longer reformats to DD/MM/YYYY).
--
-- This migration is the one-time data-side half: convert any existing
-- DD/MM/YYYY rows (written via the detail-page edit path before this fix)
-- back to ISO. Deterministic, not a fuzzy match -- every row matching the
-- DD/MM/YYYY shape converts unambiguously via to_date/to_char, unlike the
-- Phase 2 name-based backfills. Preview before running:
--
--   select id, start_date, end_date from big_events
--   where start_date like '%/%' or end_date like '%/%';
--   select id, start_date, end_date from small_events
--   where start_date like '%/%' or end_date like '%/%';
-- =============================================================================

update big_events
set start_date = to_char(to_date(start_date, 'DD/MM/YYYY'), 'YYYY-MM-DD')
where start_date like '%/%';

update big_events
set end_date = to_char(to_date(end_date, 'DD/MM/YYYY'), 'YYYY-MM-DD')
where end_date like '%/%';

update small_events
set start_date = to_char(to_date(start_date, 'DD/MM/YYYY'), 'YYYY-MM-DD')
where start_date like '%/%';

update small_events
set end_date = to_char(to_date(end_date, 'DD/MM/YYYY'), 'YYYY-MM-DD')
where end_date like '%/%';
