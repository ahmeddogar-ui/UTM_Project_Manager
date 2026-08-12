-- =============================================================================
-- Migrate small_events.owner (single text column) to the small_event_owners
-- join table, enabling multiple owners per small event.
--
-- The application now reads and writes owners exclusively via small_event_owners.
-- The small_events.owner column is left in place (not dropped) for safety but
-- will no longer be read or written by the application after this migration.
-- =============================================================================

INSERT INTO small_event_owners (small_event_id, person_id)
SELECT se.id, p.id
FROM small_events se
JOIN people p ON p.name = se.owner
WHERE se.owner IS NOT NULL;
