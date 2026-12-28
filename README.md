<p align="center">
  <img src="public/UTM_Students'_Union_logo.png" width="120" alt="UTMSU logo">
</p>
<h1 align="center">UTMSU Project Management Portal</h1>
<p align="center">Events, projects and tasks for the University of Toronto Mississauga Students' Union: who owns what, and what's due next.<br>
Built to move the union's project and team tracking off spreadsheets.</p>
<p align="center"><b>Live demo: not public yet.</b> The production site holds real union data and is for members only.<br>
To try it, <a href="#run-it-locally">run it locally</a>.</p>

![Clicking from the events list into an event and its tasks, then into a project with subprojects](docs/screenshots/tour.gif)

## Highlights

- **Access control lives in the database.** All 35 tables have row-level
  security, with 85 policies. The app holds no service-role key, so a bug in
  the UI can't reveal or change data the user isn't allowed to touch.
- **Blocked writes don't pass as successes.** Postgres answers a forbidden
  update by changing 0 rows and raising no error. Every edit checks the row
  count and rolls back on screen if nothing changed.
- **The whole database rebuilds from 80 migrations** on an empty local
  Postgres with one command: schema, policies, 84 SQL functions, 14 triggers
  and a scheduled cleanup job.
- **146 permission tests run as real signed-in users** for each role, against
  a fresh local database: 136 pass and 10 need the dev server, in about 2 seconds.

## Features

**Admins**
- Manage the member roster and each person's role.
- Turn notifications off for everyone with one switch.
- Restore anything deleted in the last 30 days. Restoring an event brings its tasks back.

**Editors**
- Create, edit and delete events, projects and groups.
- Nest projects inside projects to any depth, and move a subproject to another project.
- Assign tasks to a person or to a whole group.
- Attach Google Drive files to events and projects.
- See the design requests raised for an event in the union's separate marketing app.

**Associates**
- Everything an editor can do, except delete.

**Volunteers**
- See only the events and projects they're assigned to, and edit only their own tasks.

**Everyone**
- A personal task list (My Work): type a title to add a task, then drag to reorder.
- A private calendar feed for Google Calendar or Apple Calendar.
- Push notifications for new assignments and upcoming due dates, with no alerts from midnight to 9am Toronto time.

## Screenshots

All names and data are fictional (`supabase/seed.sql`).

| | |
| --- | --- |
| **An event: owners, groups, files and tasks**<br>![Orientation Week event page](docs/screenshots/event-detail.png) | **A project with subprojects**<br>![Food Bank Expansion project page](docs/screenshots/project-subprojects.png) |
| **Members and their roles**<br>![Members page with four roles](docs/screenshots/members-roles.png) | **The same events list, as a volunteer sees it: only their event**<br>![Big Events as a volunteer, showing one event](docs/screenshots/volunteer-view.png) |

## Tech stack

- **Frontend:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Radix UI
- **Backend:** Next.js route handlers, for push, calendar feeds and Drive linking
- **Database:** PostgreSQL on Supabase, with row-level security, SQL functions and `pg_cron`
- **Auth:** Supabase Auth with Google sign-in
- **Infrastructure:** Cloudflare Workers (via OpenNext), Web Push (VAPID)
- **Testing:** Playwright

## Try it

There's no public demo yet. The production site holds real union data and
only lets in members signed in with Google. To try it, run it locally (below).

## Run it locally

Needs Node 18+ and Docker running.

```sh
npm ci
npx supabase start            # local Postgres and Auth in Docker
npx supabase db reset         # applies all 80 migrations and loads the fictional demo data
cp .env.example .env.local    # add the API URL and anon key that `supabase start` printed
npm run dev                   # http://localhost:3000
```

Signing in needs a Google OAuth client. That, the tests, and every environment
variable are covered in [docs/development.md](docs/development.md). To deploy,
see [docs/deployment.md](docs/deployment.md).

## Architecture and design decisions

The browser talks to Postgres directly through Supabase. Next.js route
handlers on Cloudflare Workers only do what the browser can't: send push
notifications, serve calendar feeds and link Drive files. The main choices:

- **Postgres decides who can see and change each row.** The UI uses the same
  rules only to decide which buttons to show.
- **A write that changes 0 rows counts as a failure**, so the UI never shows a
  change the database refused.
- **Deletes are soft and grouped.** An event and its tasks share one batch,
  restore together, and are purged by a nightly job after 30 days.
- **Each notification goes out at most once.** A unique key per person, item and
  reason prevents duplicates, and a delivery that reached no device is retried.
- **Web Push is built on Web Crypto alone**, because the usual Node library
  doesn't run on Cloudflare Workers.

[ARCHITECTURE.md](ARCHITECTURE.md) explains each decision in more detail.

## Performance and testing

**Tests:** 270 Playwright tests in 19 files.

- **Database and permission layer:** 146 tests. These sign in as each role
  through the API and check what that role can and can't reach. On a fresh
  clone with a fresh local database: 136 passed, 10 skipped (those need the
  dev server).
- **Browser layer:** 122 tests drive the real UI as signed-in users. They
  need the dev server and Playwright's Chromium (see
  [docs/development.md](docs/development.md#tests)).
- Tests marked `DOCUMENTED GAP` record known behaviour that hasn't been fixed
  yet, such as the database accepting a blank project name.

Code coverage isn't measured, and there are no load tests.

## Known trade-offs

- **No pagination.** The client loads each list in full, which is fine at a
  students' union's size but won't scale much further.
- **Linked Drive files become "anyone with the link can view"**, so everyone
  with access to the event can open them.
- **Reminders run four times a day**, so one can wait up to about 12 hours.
- **No CI.** Tests run locally.

## License

[MIT](LICENSE). UI primitives come from [shadcn/ui](https://ui.shadcn.com)
(MIT), and the first scaffold was generated with Bolt.new. The marketing app
served at `/marketing` is a separate project built by Raahim, and the core of
`lib/webpush.ts` comes from his code.
