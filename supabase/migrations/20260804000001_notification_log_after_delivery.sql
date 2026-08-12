-- =============================================================================
-- A notification that never left the building must not count as sent.
--
-- notification_log gives an exactly-once guarantee per
-- (person, entity_type, entity_id, reason). sendPushToPerson claims that slot
-- BEFORE it tries to deliver, and never gives it back:
--
--   log_notification_attempt(...)   -- slot claimed
--   if (!isNewAttempt) return       -- already sent, skip
--   deliverPushToPerson(...)        -- result discarded entirely
--
-- So the slot is burned by outcomes that delivered nothing at all:
--
--   * the person had no push_subscriptions row yet (the common one -- they had
--     not clicked "Enable notifications", or their subscription had just been
--     pruned after rotating). deliverPushToPerson returns early on an empty
--     list, having sent nothing, and the log row stands.
--   * the push service answered 403 (VAPID key mismatch), 429, or 5xx.
--   * sendWebPush threw -- a network blip, a crypto failure.
--
-- In every one of those cases the person is permanently marked as notified.
-- Enabling notifications afterwards does not help: the row is keyed on the
-- entity, and the reminder for that event will never be reconsidered.
--
-- It is also why the problem is invisible. The cron route reports `sent` from
-- sendPushToPerson's return value, which is "I claimed the slot", not "it
-- arrived" -- so a run that delivered nothing whatsoever reports a healthy
-- non-zero `sent`.
--
-- This adds the function needed to release the slot. lib/push.ts calls it when
-- a delivery reached zero devices, so the next run tries again.
-- =============================================================================

-- Mirrors clear_stale_assignment_log (20260716000005) in shape, trust model and
-- grants: SECURITY DEFINER because notification_log has no client-writable
-- policy at all (only a "read your own" SELECT), and the caller is routinely
-- acting on behalf of somebody else.
--
-- Scoped to one exact (person, entity, reason) row rather than taking a set, so
-- the blast radius is a single unsent notification. The worst a crafted call can
-- do is let one notification be re-attempted -- and the routes decide who is
-- eligible to receive anything, so it cannot conjure a recipient.
create or replace function public.clear_notification_attempt(
  p_person_id   text,
  p_entity_type text,
  p_entity_id   text,
  p_reason      text
)
returns void
language sql
security definer
volatile
set search_path = public
as $$
  delete from notification_log
  where person_id   = p_person_id
    and entity_type = p_entity_type
    and entity_id   = p_entity_id
    and reason      = p_reason;
$$;

-- anon as well as authenticated: the reminder cron (app/api/push/cron) runs with
-- no session at all and an anon-key client, and it is the caller that most needs
-- to release a slot -- it is the one sending to people who may have no device
-- registered. (log_notification_attempt itself is reachable from anon only via
-- PostgreSQL's default EXECUTE-to-PUBLIC; this is explicit so the pair cannot
-- drift into a state where a slot can be claimed but not released.)
grant execute on function public.clear_notification_attempt to authenticated, anon;


-- ── Repairing what the old behaviour already burnt ──────────────────────────
--
-- The code fix stops NEW slots being burnt. It cannot un-burn the rows already
-- written, and those are permanent: anyone marked notified while they had no
-- device registered will never be told about that entity.
--
-- The repair is deliberately NOT run by this migration, because its effect is
-- to push real notifications to real phones and that should be a decision
-- somebody makes on purpose, at a time of their choosing -- not a side effect
-- of a deploy.
--
-- ── Preview: how much of the log is provably undelivered ──────────────────
--
--   select nl.reason, count(*) as burnt_rows, count(distinct nl.person_id) as people
--   from notification_log nl
--   where not exists (
--     select 1 from push_subscriptions ps where ps.person_id = nl.person_id
--   )
--   group by nl.reason
--   order by burnt_rows desc;
--
-- Every row that matches was recorded as sent to a person who has no device on
-- record at all, so it cannot have been delivered to anything.
--
-- ── The repair ─────────────────────────────────────────────────────────────
--
--   delete from notification_log nl
--   where not exists (
--     select 1 from push_subscriptions ps where ps.person_id = nl.person_id
--   );
--
-- ── What that actually causes ──────────────────────────────────────────────
--
-- Less than it looks. Only the hourly cron re-scans; the 'created' and
-- 'assigned' notifications are fired by a route at the moment of the change and
-- are never replayed, so deleting their rows re-sends nothing at all.
--
-- The cron's resolvers only return items that are still in the future, still
-- not Done, and still inside each person's own notice window -- so the burst is
-- bounded by "genuinely upcoming work", which is exactly what these people
-- should have been told about and were not.
--
-- Run it AFTER the client fixes are deployed (public/sw.js and
-- PushSubscribeButton), and after at least one person has re-registered a
-- device. Running it first simply re-burns the same rows on the next cron run,
-- because delivery would again reach nobody.
