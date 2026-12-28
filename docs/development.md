# Development

## Prerequisites

- Node 18 or later
- Docker, running (the Supabase CLI runs Postgres and Auth in containers)

The Supabase CLI is a dev dependency, so `npx supabase` uses the pinned version.

## Database

```sh
npx supabase start     # starts local Postgres, Auth and the API; prints the API URL and keys
npx supabase db reset  # drops the local database and applies every migration in supabase/migrations
```

`db reset` is the quickest way back to a clean database. It only affects the
local containers. It also loads `supabase/seed.sql`: fictional people, groups,
events, projects and tasks, with dates relative to today. The four `*.demo@example.org`
accounts listed at the top of that file have the local-only password
`demo-password`.

## Environment variables

Copy `.env.example` to `.env.local`. Only the first two are needed to run the
app locally. The rest turn on optional features.

| Variable | Needed for |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Everything. Use the API URL from `supabase start` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Everything. Use the anon key from `supabase start` |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Push notifications |
| `CRON_SECRET` | The reminder endpoint, `POST /api/push/cron` |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID`, `NEXT_PUBLIC_GOOGLE_API_KEY`, `NEXT_PUBLIC_GOOGLE_APP_ID` | The Google Drive picker |
| `MARKETING_UPSTREAM`, `MARKETING_PUSH_KEY` | The `/marketing` proxy and its push endpoint |
| `DATABASE_URL` | Showing marketing requests on events and projects. Read-only |

## Signing in

The login page offers Google sign-in only. To use it locally:

1. Create an OAuth client in the Google Cloud console.
2. Enable the Google provider in Supabase Auth with that client's ID and secret.
3. Add a row for yourself in the `people` table. Signed-in users with no row
   are sent to `/access-denied`.

## Checks

```sh
npm run typecheck
npm run lint
npm run build
```

## Tests

The tests are Playwright suites. They sign in with email and password straight
against Supabase (`tests/e2e/auth.setup.ts`), because Google sign-in can't be
scripted.

1. **Create `tests/.qa-env.json`.** It's gitignored. It needs:
   - `SUPABASE_URL`, `ANON` and `SERVICE_ROLE`, from `supabase start`
   - a shared `password`
   - a `users` list matching the accounts in `tests/provision-qa-users.mjs`
2. **Create the test accounts:** `node tests/provision-qa-users.mjs`
3. **Run a suite:**

   | Suite | Command | Needs |
   | --- | --- | --- |
   | Database and permissions | `PW_API_ONLY=1 npx playwright test --project=api` | No browser or server |
   | Everything | `npx playwright test` | Starts `npm run dev`. First run `npx playwright install chromium` |

Run the tests against a local database only. They create and delete rows.
