-- Lets EmPortal (Raahim's separate deployment, served at /marketing) send
-- OS-level push through this app's pipe.
--
-- WHY A BRIDGE: a browser allows one notification permission and one service
-- worker per origin, and the PM tool owns both. EmPortal therefore cannot hold
-- its own subscriptions on this domain — it asks us to deliver instead. It calls
-- POST /api/marketing-push with a recipient EMAIL (the only identifier both
-- systems share; no id mapping or migration required on either side).
--
-- WHY NEW FUNCTIONS: the existing get_push_subscriptions_for_person /
-- delete_push_subscription are granted to `authenticated`, and this caller is a
-- server with no session at all. Same situation as the reminder cron
-- (20260705000003), which solved it with an anon-granted SECURITY DEFINER
-- function guarded only by CRON_SECRET at the application layer.
--
-- WHERE THIS DEVIATES FROM THAT PRECEDENT, AND WHY: the anon key is public — it
-- ships in the client bundle. An anon-granted function returning push
-- subscriptions would let anyone on the internet pull any person's endpoint plus
-- their p256dh/auth payload-encryption keys, just by knowing an email address.
-- get_due_event_reminders leaks far less and was an acceptable trade; this is
-- not. So these two functions take the shared key as an argument and verify it
-- in SQL. The HTTP bearer check in the route protects the endpoint; this
-- protects direct PostgREST access with the public anon key. Both are needed.
--
-- This still adds no service-role key. The codebase's convention (see
-- 20260630000004) is intact.

-- ── key storage ──────────────────────────────────────────────────────────
create table public.internal_service_keys (
  name       text primary key,
  key        text not null,
  created_at timestamptz not null default now()
);

alter table public.internal_service_keys enable row level security;

-- Deliberately NO policies. RLS with zero policies denies every client role
-- outright, including anon and authenticated. The SECURITY DEFINER functions
-- below run as the owner and bypass RLS, so they are the only readers that
-- exist. Do not add a policy here.

comment on table public.internal_service_keys is
  'Shared secrets for session-less server-to-server callers. Unreadable by any '
  'client role; only SECURITY DEFINER functions can see it. Rotate by UPDATEing '
  'the row and redeploying the caller with the new value.';

-- ── read a person''s devices, by email, for a keyed caller ────────────────
-- Email is matched in normalised form: 20260801000004 lowercases and trims
-- people.email and enforces uniqueness on it, because `=` on text is
-- case-sensitive and a capitalised row silently matched nothing.
--
-- 'revoked' is excluded so removing someone from the PM tool also stops
-- EmPortal's notifications reaching them, without EmPortal needing to know.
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
      where k.name = 'marketing_push' and k.key = p_key
    );
$$;

-- ── prune a dead endpoint, for a keyed caller ────────────────────────────
-- Called after a 404/410 from the push service (RFC 8030), which means the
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
      where k.name = 'marketing_push' and k.key = p_key
    );
$$;

grant execute on function public.get_push_subscriptions_for_email to anon;
grant execute on function public.delete_push_subscription_keyed to anon;

-- ── generate and store the key ───────────────────────────────────────────
-- gen_random_bytes needs pgcrypto; Supabase ships it in the `extensions`
-- schema. Read the value out afterwards and give it to Raahim:
--
--   select key from internal_service_keys where name = 'marketing_push';
--
-- It is also the MARKETING_PUSH_KEY env var on this app's Worker. The two must
-- match — the route sends this same value to the functions above.
insert into public.internal_service_keys (name, key)
values ('marketing_push', encode(extensions.gen_random_bytes(32), 'hex'))
on conflict (name) do nothing;
