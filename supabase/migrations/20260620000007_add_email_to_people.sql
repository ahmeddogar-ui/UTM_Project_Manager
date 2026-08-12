-- people had no email column despite the entire onboarding flow
-- depending on matching auth.users.email against a person's email
-- on first login. Add it now, before any real rows are inserted.
alter table people
  add column email text not null,
  add constraint people_email_unique unique (email);
