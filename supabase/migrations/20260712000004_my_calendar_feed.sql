-- =============================================================================
-- my_calendar_feed(): the caller's own feed rows, for showing them on the
-- Add to Calendar page.
--
-- Without this, the page can offer a subscribe button but cannot tell the
-- person what they are subscribing to -- and an empty calendar and a broken
-- calendar look exactly the same from the outside. That ambiguity is the whole
-- reason this exists: seeing "you have no dated work assigned to you right
-- now" is a completely different experience from staring at an empty Google
-- Calendar wondering whether the integration is broken.
--
-- Takes no arguments on purpose. calendar_feed(p_person_id) stays revoked from
-- authenticated (see 20260712000003) -- if this took a person_id, any logged-in
-- member could read any other member's assignments. current_person_id() means
-- the caller can only ever see their own.
-- =============================================================================

create or replace function my_calendar_feed()
returns table (
  uid       text,
  kind      text,
  title     text,
  starts_on date,
  ends_on   date,
  url_path  text
)
language sql
security definer
stable
set search_path = public
as $$
  select * from calendar_feed(current_person_id());
$$;

grant execute on function my_calendar_feed to authenticated;
