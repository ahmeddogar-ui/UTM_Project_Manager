-- Add auth linkage and access-control fields to people
alter table people
  add column auth_user_id uuid references auth.users(id),
  add column status text not null default 'pending'
    check (status in ('pending', 'active', 'revoked')),
  add column role text
    check (role in ('admin', 'associate'));

-- Prevent two people rows from ever linking to the same Google identity
create unique index people_auth_user_id_idx on people(auth_user_id);
