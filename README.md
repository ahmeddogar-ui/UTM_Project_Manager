<img src="public/UTM_Students'_Union_logo.png" alt="UTMSU logo" width="72" align="left">

# UTMSU Project Management Portal

A workspace for the University of Toronto Mississauga Students' Union: events,
projects, tasks, the people who own them, and reminders before things are due.
Built to replace the union's shared spreadsheets.

<br clear="left">

**Live demo:** not public yet. The production site holds real union data and is
limited to members. A separate demo with fictional data is in progress.

---

## Highlights

- **Every permission check happens in Postgres.** All 35 tables have row-level
  security, with 85 policies in total. The browser asks for rows and only gets
  back the ones the signed-in person may see.
  *Source: `pg_policies` on a fresh local database built from the migrations.*
- **Writes that are silently blocked get caught.** Postgres answers a forbidden
  update by changing zero rows and raising no error, which looks like success.
  Every edit in the client checks the affected-row count. If no rows changed,
  it undoes the edit on screen and tells the user.
  *Source: `lib/store.tsx`, the write guard near line 1028.*
- **The whole database rebuilds from 80 migrations.** That's about 12,100
  lines of SQL, covering the schema, policies, 84 functions, 14 triggers and one
  scheduled job. It applies to an empty database with one command.
  *Source: `supabase db reset` on Supabase CLI 2.109, run locally.*
- **270 Playwright tests in 19 files.** The permission tests sign in as each
  role and check what that role can't do, instead of checking that a button is
  hidden. The database-layer suite passes locally: 136 passed, 10 skipped, in
  about 2 seconds.
  *Source: `npx playwright test --list`, and `--project=api` against local Supabase.*

## Features

**Everyone**
- **My Work:** a quick personal task list. Type a title to add a task, drag to
  reorder, and open more fields only when you need them.
- **Calendar:** your own private calendar feed that you can subscribe to from
  Google Calendar or Apple Calendar.
- **Notifications:** push alerts for new assignments and upcoming due dates,
  with per-person settings and no alerts between midnight and 9am (Toronto time).

**Editors and associates**
- Big events, small events, and projects, where projects can hold subprojects
  to any depth. Each has owners, collaborators, tasks, resources and a status.
- Tasks assigned to a person or to a whole group.
- Groups of people that can be given access to anything. Adding someone to a
  group gives them that access straight away.
- Google Drive files attached to events and projects with the Drive picker.
- Moving a subproject to a different project.
- Viewing the design requests raised for an event in the union's separate
  marketing app.

**Admins**
- The member roster and roles.
- An org-wide switch that turns notifications off.
- Recently Deleted: deleted items can be restored for 30 days. Restoring an
  event brings its tasks back too.

**Volunteers**
- Volunteers see only the work they're assigned to, but they see all of it:
  being assigned one task on an event shows them the whole event. They can edit
  their own tasks and nothing else.

## Roles

| Role | What they can do |
|---|---|
| Admin | Everything, plus the member roster and the notification switch |
| Editor | See and edit everything; create and delete events, projects and groups |
| Associate | Everything an editor can do, except delete |
| Volunteer | See what they're assigned to; edit only their own tasks |

## Tech stack

- **Frontend:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS,
  Radix UI primitives (from shadcn/ui), `@hello-pangea/dnd` for drag and drop
- **Backend:** Next.js route handlers for push, calendar feeds, Drive linking
  and marketing lookups
- **Database and auth:** Supabase (Postgres, Auth with Google sign-in,
  PostgREST), row-level security, `SECURITY DEFINER` functions, `pg_cron`
- **Notifications:** Web Push with VAPID, written on Web Crypto alone so it runs
  on Workers
- **Hosting:** Cloudflare Workers via OpenNext
- **Testing:** Playwright, for API-level and browser tests

## Run it locally

You need Node 18+ and Docker running (for local Supabase).

```bash
npm ci
npx supabase start              # local Postgres + Auth in Docker
npx supabase db reset           # applies all 80 migrations to the local database
cp .env.example .env.local      # paste the API URL and anon key that `supabase start` printed
npm run dev                     # http://localhost:3000
```

Sign-in uses Google OAuth, so the login page needs a Google client set up in
Supabase Auth. `.env.example` lists every variable the code reads.

Checks:

```bash
npm run typecheck
npm run lint
npm run build
PW_API_ONLY=1 npx playwright test --project=api   # needs tests/.qa-env.json, see tests/provision-qa-users.mjs
```

## Architecture

```
app/(app)/            Signed-in pages: events, projects, tasks, groups, my-work, calendar
app/api/              Route handlers: push, calendar feeds, Drive linking, marketing lookups
app/marketing/        Passes requests through to the separate marketing app at /marketing
components/           UI, split by feature (components/ui holds the Radix primitives)
lib/store.tsx         Client state, optimistic writes, and a copy of the permission rules
lib/webpush.ts        Web Push encryption and VAPID signing on Web Crypto
supabase/migrations/  Schema, RLS policies, SQL functions, scheduled jobs
tests/e2e/            Playwright suites run as real signed-in users for each role
```

The main design choice is that **permissions live in the database, not the
app**. The UI uses the same rules only to decide which buttons to show. If a
button is shown by mistake, the write still fails at the database.
[ARCHITECTURE.md](ARCHITECTURE.md) explains this and the other decisions in
more detail.

## Testing

- **Database and permission layer** (`--project=api`): 146 tests. On a fresh
  local database, 136 passed and 10 were skipped, because those 10 need the dev
  server running.
- **Browser layer** (the `associate` and `lead` projects): drives the real UI
  as signed-in users. It needs the dev server and a Chromium install from
  Playwright.
- Some tests are labelled `DOCUMENTED GAP`. They describe known behaviour that
  hasn't been fixed yet, such as the database accepting a blank project name,
  rather than pretending that behaviour is correct.

## Known trade-offs

- The client loads each entity type in full, with no pagination. That's fine at
  a students' union's size, but it won't scale far beyond that.
- Linking a Drive file sets it to "anyone with the link can view".
- Reminders run four times a day, not hourly. A reminder can wait up to about
  12 hours.
- There's no CI pipeline. Checks run locally.

## License and credits

MIT. See [LICENSE](LICENSE).

- The marketing request tracker at `/marketing` (EmPortal) is a separate
  application built by Raahim. This repo only passes requests through to it and
  reads request titles.
- The core Web Push encryption in `lib/webpush.ts` started as Raahim's EmPortal
  code and was ported here.
- UI primitives come from [shadcn/ui](https://ui.shadcn.com). The first
  scaffold was generated with Bolt.new.
