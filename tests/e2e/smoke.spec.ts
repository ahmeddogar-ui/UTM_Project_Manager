import { test, expect, Page } from '@playwright/test';

/**
 * Route sweep as a genuine ASSOCIATE.
 *
 * This is the highest-value automated pass in the suite: production has never
 * had an associate account (HANDOFF-2 §7), so every `is_team_lead()` branch in
 * every policy has been short-circuited to true for the entire life of the app.
 * These pages have literally never rendered for a non-privileged user.
 */

const ROUTES = [
  '/big-events',
  '/small-events',
  '/projects',
  '/tasks',
  '/all-tasks',
  '/my-tasks',
  '/my-work',
  '/members',
  '/groups',
  '/calendar',
  '/notification-settings',
  '/recently-deleted',
];

type Problem = { route: string; kind: string; detail: string };
const problems: Problem[] = [];

function watch(page: Page, route: string) {
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const t = m.text();
      // React DevTools nag and favicon noise are not app bugs.
      if (/Download the React DevTools|favicon/i.test(t)) return;
      problems.push({ route, kind: 'console.error', detail: t.slice(0, 300) });
    }
  });
  page.on('pageerror', (e) =>
    problems.push({ route, kind: 'uncaught', detail: String(e.message).slice(0, 300) })
  );
  page.on('response', (r) => {
    if (r.status() >= 500) problems.push({ route, kind: 'http' + r.status(), detail: r.url().slice(0, 200) });
  });
}

for (const route of ROUTES) {
  test(`associate can load ${route}`, async ({ page }) => {
    watch(page, route);

    const res = await page.goto(route, { waitUntil: 'domcontentloaded' });
    expect(res, `no response for ${route}`).toBeTruthy();

    // Not bounced to login or access-denied: the account is active with a
    // people row, so any redirect here is an authorization bug.
    await page.waitForTimeout(2500);
    expect(page.url(), `${route} redirected to ${page.url()}`).not.toContain('/login');
    expect(page.url(), `${route} redirected to access-denied`).not.toContain('/access-denied');

    // Next.js error overlay / error boundary
    const body = await page.locator('body').innerText().catch(() => '');
    expect(body, `${route} rendered an error page`).not.toMatch(
      /Application error|Unhandled Runtime Error|This page could not be found/i
    );
  });
}

test.afterAll(async () => {
  if (problems.length) {
    console.log('\n──────── CONSOLE / NETWORK PROBLEMS ────────');
    for (const p of problems) console.log(`[${p.route}] ${p.kind}: ${p.detail}`);
    console.log('────────────────────────────────────────────\n');
  }
});
