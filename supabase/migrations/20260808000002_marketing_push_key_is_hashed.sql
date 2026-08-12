-- Corrects a design flaw in 20260808000001.
--
-- THE FLAW: that migration generated the shared key inside the database with
-- gen_random_bytes(), and stored it in a table with RLS and no policies — so
-- nothing could read it back. The key was unrecoverable the moment it was
-- written, which makes it useless: the caller (EmPortal) needs the plaintext.
--
-- Generating secrets inside a migration is the mistake. The operator generates
-- the secret, keeps the plaintext out of version control entirely, and the
-- database stores only what it needs to VERIFY it — a hash.
--
-- So: `key` becomes `key_hash`, holding sha256(plaintext) as hex. The literal
-- below is a hash and is safe in git — it cannot be reversed into the key.
-- The plaintext lives in exactly two places, neither of them this repository:
--   * MARKETING_PUSH_KEY, a Cloudflare Worker secret on this app
--   * PM_PUSH_KEY, the same value in EmPortal's own environment
--
-- ROTATION: generate a new random value, update this row with its sha256, and
-- set the new plaintext on both deployments. Nothing else changes.

-- The old table only ever held one auto-generated, unreadable row. Nothing has
-- read it and nothing can, so there is no data to preserve.
drop function if exists public.get_push_subscriptions_for_email(text, text);
drop function if exists public.delete_push_subscription_keyed(text, text);
drop table if exists public.internal_service_keys;

create table public.internal_service_keys (
  name       text primary key,
  key_hash   text not null,
  created_at timestamptz not null default now()
);

alter table public.internal_service_keys enable row level security;

-- Deliberately NO policies. RLS with zero policies denies every client role,
-- including anon and authenticated. The SECURITY DEFINER functions below run as
-- the owner and bypass RLS, so they are the only readers that exist. Storing a
-- hash rather than the key means even a future policy mistake leaks nothing
-- usable. Do not add a policy here.

comment on table public.internal_service_keys is
  'sha256 hashes of shared secrets for session-less server-to-server callers. '
  'Never stores plaintext. Unreadable by any client role; only SECURITY DEFINER '
  'functions can see it.';

-- ── read a person''s devices, by email, for a keyed caller ────────────────
-- Why the key is verified in SQL and not only at the HTTP layer: the anon key
-- is public — it ships in the client bundle. Without this check, anyone could
-- call this function straight through PostgREST and pull any person's push
-- endpoint plus their p256dh/auth encryption keys, knowing only an email.
--
-- Email is matched in normalised form: 20260801000004 lowercases and trims
-- people.email and enforces uniqueness on it, because `=` on text is
-- case-sensitive and a capitalised row silently matched nothing.
--
-- 'revoked' is excluded so removing someone from the PM tool also stops
-- EmPortal's notifications reaching them, with no action needed on their side.
-- 'pending' is allowed through, matching getMarketingUser()'s existing rule.
create or replace function public.get_push_subscriptions_for_email(
  p_key   text,
  p_email text
)
returns setof public.push_subscriptions
language sql security definer set search_path = public as $$
  select s.*
  from public.push_subscriptions s
  join public.people p on p.id = s.person_id
  where p.email = lower(btrim(p_email))
    and p.status <> 'revoked'
    and exists (
      select 1 from public.internal_service_keys k
      where k.name = 'marketing_push'
        and k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')
    );
$$;

-- ── prune a dead endpoint, for a keyed caller ────────────────────────────
-- Called after a 404/410 from the push service (RFC 8030), meaning the
-- subscription is permanently gone. Without this, dead rows accumulate and are
-- retried on every send forever.
create or replace function public.delete_push_subscription_keyed(
  p_key      text,
  p_endpoint text
)
returns void
language sql security definer set search_path = public as $$
  delete from public.push_subscriptions
  where endpoint = p_endpoint
    and exists (
      select 1 from public.internal_service_keys k
      where k.name = 'marketing_push'
        and k.key_hash = encode(extensions.digest(p_key, 'sha256'), 'hex')
    );
$$;

grant execute on function public.get_push_subscriptions_for_email to anon;
grant execute on function public.delete_push_subscription_keyed to anon;

-- sha256 of the key issued to EmPortal on 2026-08-08. A hash, not a secret.
insert into public.internal_service_keys (name, key_hash)
values ('marketing_push', 'a8446376fb2cd282e9eee2d3d7a5caae4d41d82c6716a7aa4a218b627d002a5e');
