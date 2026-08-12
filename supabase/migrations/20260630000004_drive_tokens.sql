-- =============================================================================
-- Phase 2: Drive token storage.
--
-- Stores per-person Google Drive OAuth tokens so a team_lead/admin's Drive
-- grant (from the isolated drive-connect flow) can be reused by future
-- server-side Drive API calls without re-prompting for consent every time.
--
-- person_id is text, not uuid — matches the established people.id type used
-- by every other FK in this codebase (e.g. task_owners.person_id,
-- component_task_owners.person_id).
--
-- This codebase has no service-role client anywhere (no
-- SUPABASE_SERVICE_ROLE_KEY env var exists). Every privileged operation is
-- instead a SECURITY DEFINER SQL function (current_person_id(), is_team_lead(),
-- people_role_before_self_link()). Token writes follow that same convention:
-- RLS denies client insert/update/delete outright, and the only write path is
-- through upsert_drive_token() / delete_drive_token() below, each of which is
-- self-row-guarded so a caller can only ever touch their own person_id.
-- =============================================================================

create table public.drive_tokens (
  person_id     text        not null references public.people(id) on delete cascade,
  access_token  text        not null,
  refresh_token text        not null,
  expires_at    timestamptz not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  primary key (person_id)
);

alter table public.drive_tokens enable row level security;

-- A person can only see their own token row. No client insert/update/delete
-- policy exists — all writes go through the SECURITY DEFINER functions below.
create policy "drive_tokens_select" on public.drive_tokens
for select using (
  current_person_id() = person_id
);

-- get_drive_token(): reads the full token row for a given person, bypassing
-- RLS. Used by server-side route handlers (Drive API calls, token refresh).
-- Same security-definer bypass pattern as current_person_id() / is_team_lead().
create or replace function get_drive_token(p_person_id text)
returns table (
  person_id text,
  access_token text,
  refresh_token text,
  expires_at timestamptz
)
language sql
security definer
stable
set search_path = public
as $$
  select person_id, access_token, refresh_token, expires_at
  from drive_tokens
  where person_id = p_person_id;
$$;

-- upsert_drive_token(): writes/refreshes a person's token row, bypassing RLS.
-- Self-row guarded: silently no-ops if p_person_id does not match the
-- caller's own current_person_id(), so this cannot be used to write another
-- person's row even though it runs with elevated privilege.
create or replace function upsert_drive_token(
  p_person_id text,
  p_access_token text,
  p_refresh_token text,
  p_expires_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_person_id != current_person_id() then
    return;
  end if;

  insert into drive_tokens (person_id, access_token, refresh_token, expires_at, updated_at)
  values (p_person_id, p_access_token, p_refresh_token, p_expires_at, now())
  on conflict (person_id) do update
    set access_token  = excluded.access_token,
        refresh_token = excluded.refresh_token,
        expires_at    = excluded.expires_at,
        updated_at    = now();
end;
$$;

-- delete_drive_token(): removes a person's token row, bypassing RLS. Called
-- when a refresh attempt fails with invalid_grant (dead refresh token), so
-- the stale row doesn't linger. Same self-row guard as upsert_drive_token().
create or replace function delete_drive_token(p_person_id text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_person_id != current_person_id() then
    return;
  end if;

  delete from drive_tokens where person_id = p_person_id;
end;
$$;
