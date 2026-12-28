# Architecture and design decisions

The README covers what the app does. This page explains how it works and why
it was built this way.

## Overview

```
Browser (Next.js client, lib/store.tsx)
   │  supabase-js, using the signed-in user's JWT
   ▼
Supabase: PostgREST → Postgres (RLS on every table)
   ▲
   │  service role, server-side only
Next.js route handlers on Cloudflare Workers (app/api/*)
   ├─ Web Push to the browser push services (lib/webpush.ts)
   ├─ ICS calendar feeds (app/api/calendar/[token])
   ├─ Google Drive linking (app/api/resources/link-drive)
   └─ /marketing: passes requests to the separate EmPortal app, and reads
      request titles from its database (lib/marketing-proxy.ts, lib/marketing-db.ts)
```

Most reads and writes go straight from the browser to Postgres through
PostgREST. The route handlers exist only for work the browser can't do: holding
a secret, sending push messages, or serving a calendar feed to Google Calendar.

## 1. Permissions are enforced by row-level security

All 35 public tables have RLS, with 85 policies. The policies call small
`SECURITY DEFINER` helper functions, for example:
- `is_admin`, `is_editor`, `is_volunteer`
- `is_event_owner_via_group`, `can_see_project`, `can_write_task_parent`

Wrapping the checks in these functions means a policy on one table can look
things up in other tables without setting off those tables' own policies,
which would otherwise loop back on each other.

The client has a copy of the same rules in `lib/store.tsx`, used only to decide
which controls to draw. The database makes the real decision, so a UI mistake
can't turn into a data leak.

The roles are in `20260811000001_roles_editor_associate_volunteer.sql`.
Volunteer reach works "upward": being assigned one task on an event makes the
whole event visible, through `is_assigned_within_event` and
`is_assigned_within_project`.

## 2. Writes that change zero rows count as failures

When an update or delete is blocked by RLS, Postgres changes zero rows and
returns no error. To the client that looks the same as success. Every
optimistic write in `lib/store.tsx` asks for the changed rows back and treats an
empty result as a refusal. It then rolls the screen back to the previous state
and shows an error toast.

## 3. Soft delete in batches

Deleting an event, project or task sets `deleted_at` and `deleted_batch`
through `soft_delete_entity`. Everything removed by one action, such as an
event and its tasks, shares a batch ID:
- `restore_deleted_batch` brings the whole batch back.
- A `pg_cron` job (`purge-expired-deletions`, daily at 03:00) removes batches
  older than 30 days.
- The RLS policies hide soft-deleted rows, so the rest of the app needs no
  special handling.

## 4. Notifications are sent at most once

`notification_log` has a unique key on `(person_id, entity_type, entity_id,
reason)`. Before sending, `lib/push.ts` claims that slot through
`log_notification_attempt`, so a run that repeats can't notify anyone twice.
If the message reached zero devices, it releases the slot with
`clear_notification_attempt` and the next run tries again.

Reminder windows are calculated per person in SQL
(`get_due_task_reminders_v2`, `get_due_event_reminders_v2`), because each
person picks their own notice period. The route handler adds a quiet-hours
check in Toronto time, so nothing arrives between midnight and 9am.

## 5. Web Push without Node

The `web-push` npm package depends on Node's crypto, which Cloudflare Workers
doesn't have. `lib/webpush.ts` does the same job on Web Crypto alone:
- encrypts the message with `aes128gcm` (RFC 8291)
- signs each request with a VAPID ES256 JWT (RFC 8292)

That removed the last Node-only dependency and let the app move to Workers. The
core of this file came from Raahim's EmPortal app.

## 6. The marketing app is a separate service

The union's design-request tracker is a separate app with its own database. It
appears at `/marketing` through a route handler, not middleware: OpenNext's
router can't pass an arbitrary proxied response through middleware.

To show request titles on events, `lib/marketing-db.ts` reads that database
directly:
- It is read-only by design.
- It lists in one place the few columns it depends on.
- If `DATABASE_URL` isn't set, it returns an empty list, so the rest of the
  app keeps working.

## 7. Explicit grants for the Data API

Supabase stopped automatically granting new tables and functions to the API
roles. `20261227000001_explicit_data_api_grants.sql` therefore grants access
explicitly:
- **Signed-in users** get access to tables and functions.
- **Anonymous users** get no table access. The anon-key routes (reminder cron,
  calendar feed) call only `SECURITY DEFINER` functions granted to them by name.
- **Removed:** anonymous and signed-in users can no longer call
  `calendar_feed(text)` or `purge_expired_deletions(int)`.

With this migration, the full set of migrations can build a working database
from empty.
