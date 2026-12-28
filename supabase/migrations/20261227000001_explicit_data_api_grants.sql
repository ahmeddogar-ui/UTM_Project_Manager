-- =============================================================================
-- State the Data API grants explicitly.
--
-- Every earlier migration relied on a platform default: a table, sequence or
-- function created in `public` was automatically granted to anon,
-- authenticated and service_role. Supabase has since removed that default --
-- new projects, and the local stack started with `supabase start`, expose
-- nothing until it is granted. On such a database every query the app makes is
-- refused with 42501 before RLS is even consulted, and the reminder cron
-- (which runs on the anon key) cannot reach the push functions it calls.
--
-- On the hosted project created under the old default this migration is a
-- no-op, with one deliberate exception (section 4).
--
-- RLS is unchanged by any of this: a grant lets a role ask, the policies still
-- decide which rows it gets.
-- =============================================================================

grant usage on schema public to anon, authenticated, service_role;

-- ── 1. Tables and sequences: signed-in users and the service role ───────────
-- anon is deliberately left out. Every session-less entry point is a
-- SECURITY DEFINER function, so no anon request ever needs to read a table.
grant select, insert, update, delete on all tables in schema public to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- ── 2. Functions: signed-in users and the service role ──────────────────────
-- The RLS helper predicates (is_editor, can_see_event, ...) run as the caller
-- inside policies, so authenticated must be able to execute them.
grant execute on all functions in schema public to authenticated, service_role;

-- ── 3. The session-less callers ─────────────────────────────────────────────
-- app/api/push/cron, app/api/calendar/[token] and app/api/marketing-push use
-- the anon key. Most of what they call was granted to anon explicitly where it
-- was created; these three, called through lib/push.ts during cron delivery,
-- were reachable only through the old default.
do $$
declare f regprocedure;
begin
  for f in
    select p.oid::regprocedure
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('log_notification_attempt',
                         'get_push_subscriptions_for_person',
                         'delete_push_subscription')
  loop
    execute format('grant execute on function %s to anon', f);
  end loop;
end $$;

-- ── 4. Re-assert what must stay closed ──────────────────────────────────────
-- calendar_feed(text) takes a person id and returns that person's feed. Only
-- the token-checking wrapper may be called from outside (20260712000003);
-- section 2 would otherwise have re-opened it.
revoke execute on function calendar_feed(text) from public, anon, authenticated;

-- purge_expired_deletions() permanently deletes every soft-deleted row older
-- than p_days and checks nothing about its caller. 20260716000016 says it is
-- "deliberately NOT granted to authenticated", but under the old default every
-- function created in `public` was granted to anon and authenticated anyway,
-- which makes it callable with the public anon key. Check a given project with:
--   select has_function_privilege('anon', 'purge_expired_deletions(int)', 'execute');
-- It is meant to run only from pg_cron, which runs as the
-- database owner and needs no grant. This revoke is the one change this
-- migration makes on the hosted project.
revoke execute on function purge_expired_deletions(int) from public, anon, authenticated;
