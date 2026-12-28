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

## The public demo

The demo is a separate deployment with its own database, holding only the
fictional data in `supabase/seed.sql`. `wrangler.jsonc` names its Worker
`utmsu-pm-demo`, so it never replaces another deployment.

1. **Create a Supabase project** for the demo. In Authentication → Providers →
   Email, turn off **Allow new users to sign up**. The demo accounts already
   exist, and nobody else needs one.
2. **Load the schema and the demo data:**

   ```sh
   npx supabase login
   npx supabase link --project-ref <demo-project-ref>
   npx supabase db push --include-seed
   ```

   The seed ends by turning on the demo account lock
   (`20261228000001_demo_account_lock.sql`).
3. **Create `.env.production.local`** (gitignored) with the demo project's URL
   and anon key, and the demo flag:

   ```sh
   NEXT_PUBLIC_SUPABASE_URL=https://<demo-project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<demo anon key>
   NEXT_PUBLIC_DEMO_MODE=true
   ```

4. **Deploy:** `npx wrangler login`, then `npm run cf:deploy`.

With `NEXT_PUBLIC_DEMO_MODE=true`, the login page becomes a landing page with
**Explore the live demo** (the admin) and **Explore as …** for the other roles
(`components/DemoLanding.tsx`). Push notifications and the Drive picker need
their own keys and stay off in the demo. The marketing link, panels and `/marketing`
route are switched off too (`lib/demo.ts`), since the demo has no marketing
app behind it.

A free Supabase project pauses after a week without visits. Restore it from the
Supabase dashboard if the demo stops signing in.
