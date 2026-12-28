# Deployment

The app runs on Cloudflare Workers, built with OpenNext. The database is a
hosted Supabase project.

## Database

```sh
npx supabase link --project-ref <your-project-ref>
npx supabase db push        # applies any migrations the hosted project hasn't run
```

Two things the migrations don't set up:

- **The Google sign-in provider.** Enable it in Supabase Auth.
- **The reminder schedule.** Something has to call
  `POST /api/push/cron` with the header `Authorization: Bearer <CRON_SECRET>`.
  Any scheduler works, such as a `pg_cron` job.

The nightly purge of deleted items is set up by the migrations.

## App

```sh
npm run cf:deploy           # opennextjs-cloudflare build, then deploy (wrangler.jsonc)
```

Set the environment variables listed in [development.md](development.md#environment-variables):

- **The `NEXT_PUBLIC_*` variables** are baked into the client code at build
  time, so they must be set in the environment that runs the build.
- **The others** are runtime secrets, set with `npx wrangler secret put <NAME>`.

`npm run cf:preview` builds the app and runs it on the Workers runtime locally.
