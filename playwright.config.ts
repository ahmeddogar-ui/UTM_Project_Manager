import { defineConfig, devices } from '@playwright/test';
import fs from 'node:fs';

// Next loads .env.local for the app, but the Playwright process is separate and
// auth.setup.ts needs the same URL + anon key to mint sessions.
for (const line of fs.readFileSync('.env.local', 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
}

/**
 * QA suite for the UTMSU PM tool.
 *
 * Runs against a LOCAL dev server pointed at the PRODUCTION Supabase project
 * (there is no staging and no Docker for `supabase start`). Consequences that
 * shape every test here:
 *
 *  - Tests must never mutate rows they did not create. Anything written is
 *    QA_-prefixed and removed by scratchpad/teardown.sql.
 *  - Auth is Google-OAuth-only in the UI, so sessions are minted directly with
 *    @supabase/ssr in auth.setup.ts rather than driven through the login page.
 *  - workers: 1 — concurrent writes against one shared production database
 *    produce false failures that look like app bugs.
 */
export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  timeout: 60_000,
  expect: { timeout: 10_000 },

  use: {
    baseURL: 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },

  projects: [
    { name: 'setup', testMatch: /auth\.setup\.ts/ },
    {
      // Database + permission layer. Talks to PostgREST as real signed-in users
      // and never opens a browser, so it needs neither the dev server nor a
      // minted storageState. Run alone with: PW_API_ONLY=1 npx playwright test --project=api
      name: 'api',
      testMatch: /(.*-api|avatar-render)\.spec\.ts/,
    },
    {
      name: 'associate',
      use: { ...devices['Desktop Chrome'], storageState: 'tests/.auth/associate.json' },
      dependencies: ['setup'],
      // groups.spec.ts and avatar-render.spec.ts belong to other projects.
      // Without excluding them here, naming a file explicitly on the command
      // line runs it under EVERY project that would accept it — so the
      // team-lead group UI got driven as an associate and failed 23 times on
      // /access-denied, which reads as an app fault rather than a config one.
      testIgnore: /(auth\.setup|.*-api\.spec|avatar-render\.spec|groups\.spec)\.ts/,
    },
    {
      // Group management is team-lead-gated (app/(app)/groups/page.tsx), so the
      // group UI cannot be driven by the associate project at all.
      name: 'lead',
      testMatch: /groups\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], storageState: 'tests/.auth/lead.json' },
      dependencies: ['setup'],
    },
  ],

  // The API project needs no server; skipping it keeps that run fast.
  webServer: process.env.PW_API_ONLY
    ? undefined
    : {
        command: 'npm run dev',
        url: 'http://localhost:3000/login',
        reuseExistingServer: true,
        timeout: 120_000,
      },
});
