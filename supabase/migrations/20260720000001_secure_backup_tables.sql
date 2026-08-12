-- BUG-001: two migration backup tables were created without RLS and carry the
-- default anon/authenticated grants, leaving them world-readable AND writable.
-- The anon key ships in the client bundle, so this was reachable by anyone:
--
--   ANON GET  event_individual_access_backup_000014  -> 200, 32 rows
--   ANON GET  tasks_due_date_backup                  -> 200, 10 rows
--   ANON POST tasks_due_date_backup                  -> 201 (accepted)
--
-- event_individual_access_backup_000014 holds the whole event access graph:
-- event_id, person_id, person_name, relationship.
--
-- Enabling RLS with NO policies denies every role that respects RLS, which is
-- exactly right for a backup: nothing in the application reads these (verified
-- by grep across app/, lib/, components/, hooks/, marketing/ — they appear only
-- in the two migrations that created them). postgres and service_role bypass
-- RLS, so the data stays recoverable by an admin.
--
-- Chosen over DROP deliberately: this is reversible and preserves the backups.
-- Once 20260712000001 and 20260716000014 are confirmed settled, dropping both
-- tables is the cleaner end state.
--
-- Idempotent: ENABLE ROW LEVEL SECURITY is a no-op if already enabled.

do $$
begin
  if to_regclass('public.tasks_due_date_backup') is not null then
    execute 'alter table public.tasks_due_date_backup enable row level security';
    execute 'revoke all on public.tasks_due_date_backup from anon, authenticated';
  end if;

  if to_regclass('public.event_individual_access_backup_000014') is not null then
    execute 'alter table public.event_individual_access_backup_000014 enable row level security';
    execute 'revoke all on public.event_individual_access_backup_000014 from anon, authenticated';
  end if;
end $$;
