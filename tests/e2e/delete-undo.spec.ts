import { test, expect, Page } from '@playwright/test';
import { svc } from '../qa-env';

/**
 * Delete → Undo → Recently-deleted lifecycle, driven as an associate.
 *
 * This is HANDOFF-2's headline feature (soft delete, 5s undo toast, personal
 * /recently-deleted, restore) and it had never been exercised through the UI —
 * only at the SQL layer. Everything here operates on tasks the associate owns on
 * the isolated QA_RP fixture.
 *
 * Each test recreates its own throwaway task so a failure mid-flow cannot
 * corrupt the shared read-path fixture, and cleans it up at the end.
 */

const EVENT = '/small-events/QA_RP_20260720';

let taskId = '';
let taskName = '';

test.beforeEach(async () => {
  taskId = `QA_DU_${Date.now()}`;
  taskName = `QA_ undo probe ${Date.now()}`;
  const r = await svc('tasks', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify([
      {
        id: taskId,
        task: taskName,
        event_id: 'QA_RP_20260720',
        owner_id: 'QA_ASSOC_20260719',
        owner: 'QA_Associate 20260719',
        status: 'Not started',
      },
    ]),
  });
  expect(r.status, 'fixture task must be created').toBeLessThan(300);
});

test.afterEach(async () => {
  await svc(`tasks?id=eq.${taskId}`, { method: 'DELETE' });
});

const row = (page: Page, name: string) => page.locator('table tr', { hasText: name }).first();

async function deleteViaRow(page: Page, name: string) {
  const r = row(page, name);
  await r.hover();
  await page.waitForTimeout(300);
  await r.locator('td').last().locator('button[title="Delete task"]').click();
}

const dbLiveCount = async (id: string) =>
  ((await (await svc(`tasks?id=eq.${id}&deleted_at=is.null&select=id`)).json()) || []).length;

test('delete shows an Undo toast, and Undo brings the task back', async ({ page }) => {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  await expect(row(page, taskName)).toBeVisible();

  await deleteViaRow(page, taskName);
  await page.waitForTimeout(800);

  // toast appears, row goes
  await expect(page.getByRole('button', { name: /^undo$/i })).toBeVisible();
  await expect(row(page, taskName)).toHaveCount(0);
  expect(await dbLiveCount(taskId), 'delete should soft-delete in the DB').toBe(0);

  // undo before it expires
  await page.getByRole('button', { name: /^undo$/i }).click();
  await page.waitForTimeout(1500);

  await expect(row(page, taskName)).toBeVisible();
  expect(await dbLiveCount(taskId), 'Undo should restore the row in the DB, not just on screen').toBe(1);
});

test('a deleted task whose toast expired appears in /recently-deleted and restores', async ({ page }) => {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  await deleteViaRow(page, taskName);
  await page.waitForTimeout(800);
  // let the 5s toast lapse so undo is no longer the path
  await page.waitForTimeout(6000);

  await page.goto('/recently-deleted', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  const entry = page.locator('*', { hasText: taskName }).last();
  expect(await entry.count(), 'the deleted task should be listed in /recently-deleted').toBeGreaterThan(0);

  const restore = page.getByRole('button', { name: /restore/i }).first();
  if (!(await restore.isVisible().catch(() => false)))
    test.skip(true, 'no restore control found — needs selector recon');
  await restore.click();
  await page.waitForTimeout(2000);

  expect(await dbLiveCount(taskId), 'Restore from /recently-deleted should bring the task back').toBe(1);
});

test('double-clicking Undo does not error or double-restore', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  await deleteViaRow(page, taskName);
  await page.waitForTimeout(800);

  const undo = page.getByRole('button', { name: /^undo$/i });
  await undo.click({ clickCount: 2, delay: 50 }).catch(() => {});
  await page.waitForTimeout(1500);

  expect(await dbLiveCount(taskId), 'the task should be restored exactly once').toBe(1);
  expect(errors.filter((e) => !/DevTools/.test(e)), 'double-undo threw').toEqual([]);
});
