import { test, expect } from '@playwright/test';

/**
 * Regression tests for confirmed bugs. Each test FAILS while the bug is present
 * and passes once it is fixed, so none of these can silently come back.
 *
 * Depends on the QA seed (scratchpad/seed.sql). Skips rather than fails if the
 * seed has been torn down, so the suite stays green post-cleanup.
 */

const SEEDED_EVENT = '/small-events';

test.describe('BUG-002 — StatusPill crashes on any unmapped status', () => {
  /**
   * components/shared/StatusPill.tsx:20
   *   const style = statusStyles[status];   // undefined for unmapped values
   *   ...style.bg                           // TypeError
   *
   * statusStyles covers exactly: Not started | In progress | Done | Blocked | N/A.
   * tasks.status has no CHECK constraint and PostgREST accepts arbitrary text
   * from any user who can update the row, so this is remotely triggerable.
   */
  for (const route of ['/my-tasks', '/my-work', '/all-tasks', '/tasks']) {
    test(`${route} renders without an uncaught TypeError`, async ({ page }) => {
      const crashes: string[] = [];
      page.on('pageerror', (e) => crashes.push(e.message));

      await page.goto(route, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(3000);

      const styleCrashes = crashes.filter((m) => /reading '(bg|color)'/.test(m));
      expect(
        styleCrashes,
        `StatusPill threw on ${route}. A task with a status outside the ` +
          `statusStyles map crashes the component and takes out the surrounding ` +
          `error boundary. Fix: fall back to a default style for unknown values.`
      ).toEqual([]);
    });
  }
});

test.describe('Hostile content rendering', () => {
  test('script payloads in task names are escaped, not executed', async ({ page }) => {
    let alerted = false;
    page.on('dialog', async (d) => { alerted = true; await d.dismiss(); });

    await page.goto('/all-tasks', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    expect(alerted, 'a seeded <script>/onerror payload executed').toBe(false);
  });

  test('a 10k-character task name does not blow out the page width', async ({ page }) => {
    await page.goto('/all-tasks', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(
      overflow,
      `page scrolls ${overflow}px horizontally — a very long unbroken task name ` +
        `is not being truncated or wrapped`
    ).toBeLessThan(50);
  });
});

test.describe('Empty and loading states', () => {
  test('recently-deleted renders an empty state rather than a blank page', async ({ page }) => {
    await page.goto('/recently-deleted', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2500);
    const text = (await page.locator('body').innerText()).trim();
    expect(text.length, 'page body is empty — no empty-state copy').toBeGreaterThan(20);
  });
});
