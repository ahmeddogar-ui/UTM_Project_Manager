-- color and initials were stored values requiring manual entry per
-- person. With 30-40 real users being onboarded, deriving these from
-- name/id at render time avoids manual entry and guarantees
-- consistency (same person always renders the same color/initials)
-- without risk of two people being assigned the same color by hand.
alter table people
  drop column if exists color,
  drop column if exists initials;
