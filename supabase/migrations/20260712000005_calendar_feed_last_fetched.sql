-- =============================================================================
-- Subscription detection.
--
-- Whether someone has subscribed lives entirely inside their Google account.
-- There is no API to ask Google "is this person subscribed to this feed?", and
-- nothing in our database knows either -- clicking the Add button tells us
-- nothing, because the subscription is created on Google's side, not ours.
--
-- The one observable signal is that once a person subscribes, Google's servers
-- start fetching the feed URL on a schedule. So: record when a token was last
-- fetched. A token that has never been fetched has never been subscribed to.
-- A token fetched recently is live.
--
-- This is a heuristic, not a fact. It goes stale in one direction -- if someone
-- unsubscribes, the fetches simply stop, and we cannot distinguish that from
-- "Google has not gotten around to it yet" until enough time has passed. The
-- UI is written to be honest about that rather than to claim certainty.
--
-- touch_calendar_feed() is anon-callable because the feed route has no session
-- (see the header of 20260712000003). It is safe for the same reason
-- calendar_feed_by_token() is: it is keyed on the secret token, so a caller can
-- only ever touch a row whose token they already hold, and it writes a
-- timestamp and nothing else.
-- =============================================================================

alter table public.calendar_feeds
  add column if not exists last_fetched_at timestamptz;

create or replace function touch_calendar_feed(p_token text)
returns void
language sql
security definer
volatile
set search_path = public
as $$
  update calendar_feeds
  set last_fetched_at = now()
  where token = p_token;
$$;

grant execute on function touch_calendar_feed(text) to anon, authenticated;
