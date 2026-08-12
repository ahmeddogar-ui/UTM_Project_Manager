# UTMSU Project Management Portal

A workspace for running a students' union: events, projects, tasks, the people
who own them, and the notifications that keep everyone honest about deadlines.
Built for the University of Toronto Mississauga Students' Union to replace a set
of shared spreadsheets.

**Stack:** Next.js 14 (App Router) · TypeScript · Supabase (Postgres + Auth) ·
Tailwind · Playwright · Cloudflare Workers

---

## What it does

- **Events and projects.** Big events, small events, and projects that nest into
  subprojects at any depth. Each carries owners, collaborators, tasks, resources
  and a status.
- **Tasks.** Assigned to a person or a whole group, with due dates, reminders and
  a personal list that is private to its owner.
- **Groups.** Named lists of people that can be granted access to anything.
  Membership resolves live, so adding somebody to a group grants them everything
  that group can reach, immediately.
- **My Work.** A Google Tasks-style list: inline task capture where a title is
  the entire form, drag-to-reorder, and optional metadata behind progressive
  disclosure.
- **Notifications.** Web push (VAPID) for assignments, creations and due-date
  reminders, with per-person preferences and an org-wide kill switch.
- **Calendar feeds.** A personal authenticated ICS feed per member, subscribable
  from Google Calendar or Apple Calendar.
- **Google Drive.** Attach Drive files to any event or project through the Drive
  picker, with per-user OAuth tokens held server-side.
- **Soft delete.** Deletions are reversible for 30 days, grouped so restoring an
  event brings its tasks back with it.

## The interesting part: permissions live in the database

Access control is **not** implemented in the application layer. Every table
carries row-level security policies, and the client simply asks for rows —
Postgres returns only the ones the signed-in person is entitled to. The UI
computes the same predicates purely to decide which buttons to draw.

Four roles stack on top of a per-entity ownership model:

| Role | Reach |
|---|---|
| **Admin** | Everything, plus the member roster and the notification kill switch |
| **Editor** | Sees and edits everything; creates and deletes events, projects and groups |
| **Associate** | Everything an editor can do **except delete** |
| **Volunteer** | Sees only what they are assigned — but all of it. One task on an event exposes that whole event; they create nothing and edit only their own tasks |

Two consequences worth calling out, because they drove most of the design:

- **A hidden button is a courtesy, not a control.** If a control were shown by
  mistake, the write still fails at the database.
- **Postgres answers a forbidden update by changing zero rows, not by raising an
  error** — which looks identical to success over the wire. Every write in the
  client goes through a guard that checks the affected-row count, rolls the
  optimistic update back on screen, and says so.

77 migrations, each one written to be readable: what changed, what it was based
on, and why the obvious alternative was wrong.

## Architecture

```
app/(app)/          Authenticated pages — events, projects, tasks, groups, my-work
app/api/            Route handlers — push, calendar feeds, Drive linking
components/         UI, split by feature; components/ui is shadcn/Radix
lib/store.tsx       Client state, optimistic writes, and the permission mirror
supabase/migrations 77 migrations: schema, RLS policies, SECURITY DEFINER helpers
marketing/          A second app mounted at /marketing (Prisma + Pusher)
tests/e2e/          17 Playwright suites, run against real role-scoped sessions
```

The permission tests are the ones I would point at first: they sign in as each
role and assert what that role genuinely cannot reach, rather than asserting
that a button is missing.

## Running it

```bash
npm install
cp .env.example .env.local     # fill in Supabase + VAPID keys
npm run dev
```

```bash
npm run typecheck              # tsc --noEmit
npm run lint
npx playwright test            # needs tests/.qa-env.json, see tests/
npm run cf:deploy              # build and deploy to Cloudflare Workers
```

Database migrations are applied with the Supabase CLI:

```bash
npx supabase db push
```

## Notes

Built and maintained as the sole developer on the project. The `marketing/`
directory is a second application — a design-request tracker — mounted under the
same domain and sharing one identity, so a member signs in once.

Internal working documents, QA reports and handover notes are kept in the
private repository this snapshot was taken from.
