<p align="center">
  <img src="public/UTM_Students'_Union_logo.png" width="120" alt="UTMSU logo">
</p>
<h1 align="center">UTMSU Project Management Portal</h1>
<p align="center">Events, projects and tasks for the University of Toronto Mississauga Students' Union: who owns what, and what's due next.<br>
Built to move the union's project and team tracking off spreadsheets.</p>
<p align="center"><b>Live demo: not public yet.</b> The production site holds real union data and is for members only.<br>
To try it, <a href="#run-it-locally">run it locally</a>.</p>

![Clicking from the events list into an event and its tasks, then into a project with subprojects](docs/screenshots/tour.gif)

*Running locally with the demo data. Every name and event shown is invented.*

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

**An event.** Owners and collaborators can be people or whole groups. Files,
dates and the event's tasks sit on one page.

![The Orientation Week event page: owners, groups, files and six tasks](docs/screenshots/event-detail.png)

**A project with subprojects.** Projects nest to any depth, and each level has
its own owners, milestone and tasks.

![The Food Bank Expansion project with two subprojects](docs/screenshots/project-subprojects.png)

**Members and roles.** Admins add people and pick one of four roles. New
members stay pending until they first sign in with Google.

![The Members page listing admins, editors, associates and volunteers](docs/screenshots/members-roles.png)

**The same list, as a volunteer.** An admin sees every event. This volunteer
is assigned one task on Orientation Week, so that's the only event Postgres
returns for them.

![Big Events as a volunteer: only Orientation Week is listed](docs/screenshots/volunteer-view.png)

## Tech stack

- **Frontend:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Radix UI
- **Backend:** Next.js route handlers, for push, calendar feeds and Drive linking
- **Database:** PostgreSQL on Supabase, with row-level security, SQL functions and `pg_cron`
- **Auth:** Supabase Auth with Google sign-in
- **Infrastructure:** Cloudflare Workers (via OpenNext), Web Push (VAPID)
- **Testing:** Playwright

## Run it locally

Needs Node 18+ and Docker running.

```sh
npm ci
npx supabase start            # local Postgres and Auth in Docker
npx supabase db reset         # applies all 80 migrations and loads the demo data
cp .env.example .env.local    # add the API URL and anon key that `supabase start` printed
npm run dev                   # http://localhost:3000
```

Signing in needs a Google OAuth client. That, the demo accounts, the tests and
every environment variable are in [docs/development.md](docs/development.md).
To deploy, see [docs/deployment.md](docs/deployment.md).

## Architecture

```
Browser ──supabase-js──► PostgREST ──► Postgres (row-level security on every table)
                                          ▲
Route handlers on Cloudflare Workers ─────┘   push, calendar feeds, Drive linking
```

The browser reads and writes Postgres directly, and Postgres decides which rows
each person may see or change. The route handlers only do what the browser
can't, such as holding a secret or sending a push notification. The main
choices:

- **Permissions live in the database.** All 35 tables have row-level
  security, with 85 policies. The app holds no service-role key, and the UI
  uses the same rules only to decide which buttons to show.
- **A write that changes 0 rows counts as a failure.** Postgres refuses a
  forbidden update by changing nothing and raising no error, so every edit
  checks the row count and rolls back on screen.
- **Deletes are soft and grouped.** An event and its tasks share one batch,
  restore together, and are purged by a nightly job after 30 days.
- **Each notification goes out at most once.** A unique key per person, item
  and reason prevents duplicates. A delivery that reached no device is retried.
- **Web Push is built on Web Crypto alone**, because the usual Node library
  doesn't run on Cloudflare Workers.

| Path | Contents |
| --- | --- |
| [app/(app)/](<app/(app)/>) | Signed-in pages: events, projects, tasks, groups, My Work, calendar |
| [app/api/](app/api/) | Route handlers: push, calendar feeds, Drive linking, marketing lookups |
| [components/](components/) | UI, split by feature |
| [lib/store.tsx](lib/store.tsx) | Client state, optimistic writes and the 0-row check |
| [lib/webpush.ts](lib/webpush.ts) | Web Push encryption and VAPID signing |
| [supabase/migrations/](supabase/migrations/) | 80 migrations: schema, policies, SQL functions, scheduled jobs |
| [supabase/seed.sql](supabase/seed.sql) | Demo data, all fictional |
| [tests/e2e/](tests/e2e/) | Playwright suites |

[ARCHITECTURE.md](ARCHITECTURE.md) explains each decision in more detail.

## Testing

270 Playwright tests in 19 files.

- **Database and permission layer (146 tests).** These sign in as each role
  and check, through the API, what that role can and can't reach. On a fresh
  clone with a fresh local database: 136 passed, 10 skipped (those need the
  dev server), in about 2 seconds.
- **Browser layer (122 tests).** These drive the real UI as signed-in users.
  They need the dev server and Playwright's Chromium.
- Tests marked `DOCUMENTED GAP` record known behaviour that hasn't been fixed
  yet, such as the database accepting a blank project name.

Code coverage isn't measured, there are no load tests, and there's no CI. See
[docs/development.md](docs/development.md#tests) to run them.

## Known limitations

- **No public demo.** Sign-in is Google-only, and the deployed site holds real data.
- **No pagination.** The client loads each list in full. That's fine at a
  students' union's size but won't scale much further.
- **Linked Drive files become "anyone with the link can view"**, so everyone
  with access to the event can open them.
- **Reminders run four times a day**, so one can wait up to about 12 hours.

## License

[MIT](LICENSE). UI primitives come from [shadcn/ui](https://ui.shadcn.com)
(MIT), and the first scaffold was generated with Bolt.new. The marketing app
served at `/marketing` is a separate project built by Raahim, and the core of
`lib/webpush.ts` comes from his code.
