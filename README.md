<p align="center">
  <img src="public/UTM_Students'_Union_logo.png" width="120" alt="UTMSU logo">
</p>
<h1 align="center">UTMSU Project Management Portal</h1>
<p align="center">The University of Toronto Mississauga Students' Union's events, projects and tasks in one place, connected to Google.<br>
Sign in with Google, attach files from Google Drive, and see everything assigned to you in Google Calendar.</p>
<p align="center">
  <img src="docs/brand/google.svg" height="22" alt=""> <b>Google Sign-In</b>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <img src="docs/brand/googlecalendar.svg" height="22" alt=""> <b>Google Calendar</b>
  &nbsp;&nbsp;·&nbsp;&nbsp;
  <img src="docs/brand/googledrive.svg" height="22" alt=""> <b>Google Drive</b>
</p>
<p align="center">Built to move the union's project and team tracking off spreadsheets.</p>
<h3 align="center"><a href="https://utmsu-pm-demo.azrael-dogar.workers.dev">Try the live demo →</a></h3>
<p align="center">One click, no sign-up: pick a role on the landing page. The demo holds only invented data.</p>

![Opening an event with its Google Drive files, then adding your work to Google Calendar](docs/screenshots/tour.gif)

*The demo data. Every name, event and file shown is invented.*

<table>
  <tr>
    <td width="33%" valign="top"><b>Sign in with Google</b><br>No new password. Members use the Google account they already have.</td>
    <td width="33%" valign="top"><b>Your work in Google Calendar</b><br>One click adds a private calendar of everything assigned to you, and it stays in sync.</td>
    <td width="33%" valign="top"><b>Files from Google Drive</b><br>Pick a Doc, Sheet or Slides deck with the Drive picker and it's attached to the event for everyone on it.</td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/google-sign-in.png" alt="The sign-in page with a Sign in with Google button"></td>
    <td><img src="docs/screenshots/google-calendar.png" alt="The Calendar page with an Add to Google Calendar button"></td>
    <td><img src="docs/screenshots/event-detail.png" alt="An event page with three Google Drive files attached"></td>
  </tr>
</table>

## Features

**Works with Google**
- Sign in with a Google account. Only people on the member roster get in.
- Add every event and task assigned to you to Google Calendar in one click. Apple Calendar and Outlook work through the same private link.
- Attach Google Drive files to events and projects with the Drive picker. They show with their Docs, Sheets or Slides icon.

**Plan events and projects as a team**
- Big events, small events, and projects that nest into subprojects to any depth.
- Make people or whole groups the owners or collaborators of an event. Add someone to a group and they get access to everything the group has.
- Assign a task to one person or a whole group, and move a subproject to another project.
- Start a design request for an event in the union's marketing app from the event's page, and see its requests there.

**Stay on top of deadlines**
- My Work: one list of everything assigned to you. Type a title to add a task, then drag to reorder.
- Push notifications for new assignments and upcoming due dates, with no alerts between midnight and 9am.
- Undo a delete for 30 days. Restoring an event brings its tasks back.

**Everyone sees what they need**
- Four roles: admins run the roster, editors create and delete, associates edit but can't delete.
- Volunteers see only the work they're assigned to.

## Screenshots

**An event, with its Google Drive files.** Owners and collaborators can be people
or whole groups. Files, dates and the event's tasks sit on one page.

![The Orientation Week event page: owners, groups, three Google Drive files and six tasks](docs/screenshots/event-detail.png)

**Google Calendar.** One click subscribes Google Calendar to a private feed of
your events and tasks. Finished work drops off on its own.

![The Calendar page: Add to Google Calendar, and how syncing works](docs/screenshots/google-calendar.png)

**A project with subprojects.** Projects nest to any depth, and each level has
its own owners, milestone and tasks.

![The Food Bank Expansion project with two subprojects](docs/screenshots/project-subprojects.png)

**Members and roles.** Admins add people and pick one of four roles. New
members stay pending until they first sign in with Google.

![The Members page listing admins, editors, associates and volunteers](docs/screenshots/members-roles.png)

**The same events list, as a volunteer.** An admin sees every event. This
volunteer is assigned one task on Orientation Week, so that's the only event
they see.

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

- **The demo runs without push notifications or the Drive picker**, which need their own keys, and the marketing app isn't connected. Anything visitors add stays until the demo data is reloaded.
- **Not built for phones.** It works on a phone, but the sidebar takes up much of the screen.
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
Google, Google Calendar and Google Drive are trademarks of Google LLC; the
icons in `docs/brand/` come from [Simple Icons](https://simpleicons.org) (CC0).
