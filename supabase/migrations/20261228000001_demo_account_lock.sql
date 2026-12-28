-- =============================================================================
-- Locks the shared demo accounts on a public demo deployment.
--
-- A public demo signs every visitor in as one of four shared accounts
-- (*.demo@example.org, created by supabase/seed.sql). Without this, the first
-- visitor could rename the admin, demote it, revoke it or change its password,
-- and the demo would be broken for everyone after them.
--
-- One flag, one check:
--   * The flag is a row in demo_lock. No row means no lock, so this migration
--     changes nothing on a deployment that never inserts one. The demo data
--     inserts it.
--   * The check is protect_demo_accounts(). It refuses to change the name,
--     email, role or status of a demo person, or to delete one, and refuses
--     to change a demo login's email or password.
--
-- Everything else stays editable: visitors can still create events, edit
-- tasks and add other members, which is the point of a demo.
-- =============================================================================

create table if not exists public.demo_lock (
  locked boolean primary key default true check (locked)
);

-- No policies and no grants: nothing outside the database reads or writes it.
alter table public.demo_lock enable row level security;

create or replace function public.protect_demo_accounts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_message constant text :=
    'This is a shared demo account, so its name, email, role, status and password can''t be changed.';
begin
  if not exists (select 1 from public.demo_lock) then
    return coalesce(new, old);
  end if;

  if lower(old.email) like '%.demo@example.org' then
    if tg_op = 'DELETE' then
      raise exception using message = v_message, errcode = '42501';
    end if;

    if tg_table_schema = 'auth' then
      if new.email is distinct from old.email
         or new.encrypted_password is distinct from old.encrypted_password then
        raise exception using message = v_message, errcode = '42501';
      end if;
    elsif new.name   is distinct from old.name
       or new.email  is distinct from old.email
       or new.role   is distinct from old.role
       or new.status is distinct from old.status then
      raise exception using message = v_message, errcode = '42501';
    end if;
  end if;

  return coalesce(new, old);
end;
$$;

drop trigger if exists protect_demo_accounts on public.people;
create trigger protect_demo_accounts
  before update or delete on public.people
  for each row execute function public.protect_demo_accounts();

drop trigger if exists protect_demo_accounts on auth.users;
create trigger protect_demo_accounts
  before update or delete on auth.users
  for each row execute function public.protect_demo_accounts();
