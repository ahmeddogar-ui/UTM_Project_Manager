-- current_person_id(): maps the logged-in auth.users UUID to the
-- corresponding row in people. Every other table is keyed off
-- people.id, not auth.users.id, so RLS policies call this instead
-- of repeating the join everywhere.
create or replace function current_person_id()
returns text
language sql
security definer
stable
as $$
  select id from people where auth_user_id = auth.uid();
$$;

-- is_admin(): true if the logged-in user's people row has role = 'admin'.
-- Used inside RLS policies to grant admins a bypass over
-- group-membership checks.
create or replace function is_admin()
returns boolean
language sql
security definer
stable
as $$
  select coalesce(
    (select role = 'admin' from people where auth_user_id = auth.uid()),
    false
  );
$$;