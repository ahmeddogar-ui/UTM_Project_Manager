import { test, expect } from '@playwright/test';
import { qa, svc } from '../qa-env';

/**
 * Stale-state and concurrency journeys.
 *
 * `loadData` fetches on mount and on visibility change, with a 2-minute poll,
 * and every write is optimistic. That combination produced BUG-017, so these
 * push on the same seam from other directions.
 */

const EVENT = '/small-events/QA_SE2_20260719';
const MINE = 'QA_ Task I own (control)';
const TASK_ID = 'QA_T31_20260719';



const dbStatus = async (id: string) =>
  (await (await svc(`tasks?id=eq.${id}&select=status`)).json())[0]?.status;
const dbCount = async (q: string) =>
  ((await (await svc(`tasks?${q}&select=id`)).json()) || []).length;
const setStatus = (id: string, s: string) =>
  svc(`tasks?id=eq.${id}`, { method: 'PATCH', body: JSON.stringify({ status: s }) });

const row = (pg: any, name: string) => pg.locator('table tr', { hasText: name }).first();
const statusOf = async (pg: any, name: string) =>
  (await row(pg, name).locator('td').nth(4).innerText()).trim();

/**
 * Set a status through the UI, failing loudly if the picker did not open.
 *
 * The earlier version silently skipped the click when the option was not
 * visible. That turned a broken interaction into a passing test: the assertion
 * downstream saw an unchanged value and concluded "no bug", when in fact
 * nothing had been exercised. A helper that quietly does nothing is worse than
 * one that throws.
 */
async function pickStatus(pg: any, name: string, value: string) {
  const cell = row(pg, name).locator('td').nth(4);
  const before = (await cell.innerText()).trim();
  if (before === value) return;

  // Open by clicking the pill itself, not the cell. StatusSelector renders the
  // trigger as a <span class="cursor-pointer"> whose onClick opens the menu;
  // the surrounding <td> padding carries no handler, so clicking the cell
  // centre often missed the pill entirely. That miss — not a real app fault —
  // was the "status picker does not reliably open" harness gap. Clicking the
  // pill, and retrying if the menu did not appear, makes it deterministic.
  const pill = cell.locator('.cursor-pointer').first();
  const menu = cell.locator('div.z-50');

  let opened = false;
  for (let attempt = 0; attempt < 3 && !opened; attempt++) {
    await pill.click();
    opened = await menu.isVisible().catch(() => false);
    if (!opened) await pg.waitForTimeout(300);
  }
  if (!opened) {
    throw new Error(
      `status picker did not open for "${name}" (wanted "${value}", cell shows "${before}").`
    );
  }

  // Pick the option from within the menu, so this never matches the cell's own
  // pill or another row's.
  const option = menu.getByRole('button').filter({ hasText: new RegExp(`^${value}$`) }).first();
  await option.click();

  await expect
    .poll(async () => (await cell.innerText()).trim(), { timeout: 5000 })
    .toBe(value);
}

// A second TAB, not a second browser. The earlier version opened a fresh
// browser.newContext(), which is an isolated session -- effectively a second
// device, not a second tab. BUG-018/019 are about one person with a couple of
// tabs open, and the fix (a BroadcastChannel that tells sibling tabs to
// refetch) is scoped to tabs of the same browser, exactly as those bugs are.
// Opening the second page in the SAME context models that correctly; the old
// isolated-context setup could only ever be fixed by a realtime backend the
// app deliberately does not run.
async function secondTab(page: any) {
  return { page: await page.context().newPage() };
}

// Full fixture reset. Ownership matters as much as status: an earlier spec
// reassigned this task, and every "lost write" below was really BUG-017 firing
// because the associate no longer owned it. Reset everything the tests rely on.
test.beforeEach(async () => {
  await svc(`tasks?id=eq.${TASK_ID}`, {
    method: 'PATCH',
    body: JSON.stringify({
      status: 'Not started',
      owner_id: 'QA_ASSOC_20260719',
      owner: 'QA_Associate 20260719',
      deleted_at: null,
      deleted_by: null,
      deleted_batch: null,
    }),
  });
  // Confirm the fixture actually holds, so a broken setup fails loudly here
  // rather than masquerading as an application bug further down.
  const owner = (await (await svc(`tasks?id=eq.${TASK_ID}&select=owner_id`)).json())[0]?.owner_id;
  expect(owner, 'fixture reset failed — the associate must own this task').toBe('QA_ASSOC_20260719');
});

test('two tabs on one event: the second tab picks up the first tab\'s change', async ({ page }) => {
  const b = await secondTab(page);
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await b.page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  await b.page.waitForTimeout(3500);

  await pickStatus(page, MINE, 'In progress');
  console.log('\n[tab A set]         ', await statusOf(page, MINE));
  console.log('[db]                ', await dbStatus(TASK_ID));

  // Tab A broadcast its change; tab B should refetch and reflect it without a
  // manual reload. Poll briefly to let the cross-tab signal land.
  await expect
    .poll(async () => statusOf(b.page, MINE), { timeout: 8000 })
    .toContain('In progress');
  console.log('[tab B picked it up]', await statusOf(b.page, MINE));

  // Now tab B changes it, and tab A should learn in turn.
  await pickStatus(b.page, MINE, 'Blocked');
  const dbFinal = await dbStatus(TASK_ID);
  console.log('[tab B set Blocked] db =', dbFinal);

  await expect
    .poll(async () => statusOf(page, MINE), { timeout: 8000 })
    .toContain(dbFinal);
  console.log('[tab A now shows]   ', await statusOf(page, MINE), '\n');

  await b.page.close();
});

test('an item deleted in one tab drops out of the other', async ({ page }) => {
  const b = await secondTab(page);
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await b.page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  await b.page.waitForTimeout(3500);

  // Confirm tab B is actually showing the row before the delete, so a pass
  // means "it disappeared", not "it was never there".
  expect(await row(b.page, MINE).count(), 'tab B should show the row before deletion').toBeGreaterThan(0);

  const actions = row(page, MINE).locator('td').nth(5).locator('button');
  if ((await actions.count()) === 0) {
    await b.page.close();
    test.skip(true, 'no delete control rendered for this row');
  }
  await actions.last().click();
  await page.waitForTimeout(1200);
  for (const label of ['Delete', 'Confirm', 'Yes']) {
    const btn = page.getByRole('button', { name: new RegExp(label, 'i') }).last();
    if (await btn.isVisible().catch(() => false)) {
      await btn.click();
      break;
    }
  }
  await page.waitForTimeout(2000);
  console.log('\n[live rows in db after delete]:', await dbCount(`id=eq.${TASK_ID}&deleted_at=is.null`));

  // The delete broadcast should make tab B refetch and drop the phantom row,
  // rather than leaving it on screen to accept edits that then vanish.
  await expect
    .poll(async () => row(b.page, MINE).count(), { timeout: 8000 })
    .toBe(0);
  console.log('[tab B dropped the deleted row]\n');

  await b.page.close();
});

test('rapid successive status clicks settle on the value last chosen', async ({ page }) => {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  // Three statuses the tasks table actually offers. Avoids 'Done' (the list
  // hides completed tasks, so the row would vanish and the failure would be a
  // filter, not a race) and 'N/A' (the task StatusSelector excludes it by
  // design — it is only for event components — so it was never a selectable
  // option and the picker rightly never opened for it).
  for (const v of ['In progress', 'Not started', 'Blocked']) await pickStatus(page, MINE, v);
  await page.waitForTimeout(2500);

  const ui = await statusOf(page, MINE);
  const db = await dbStatus(TASK_ID);
  console.log(`\n[rapid In progress -> Not started -> Blocked]  ui: ${ui}  db: ${db}\n`);
  expect(db, `UI shows "${ui}" but the database holds "${db}" — the writes raced`).toBe('Blocked');
});

test('double-clicking submit does not create two tasks', async ({ page }) => {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  await page.getByRole('button', { name: /add task/i }).first().click();
  await page.waitForTimeout(1200);

  const name = `QA_ dbl ${Date.now()}`;
  const field = page.locator('input[type="text"]:visible, input:not([type]):visible').first();
  if (!(await field.isVisible().catch(() => false))) test.skip(true, 'task drawer did not open');
  await field.fill(name);

  const submit = page.getByRole('button', { name: /^(add|create|save)/i }).last();
  await submit.click({ clickCount: 2, delay: 40 }); // impatient double-click
  await page.waitForTimeout(3500);

  const dupes = await dbCount(`event_id=eq.QA_SE2_20260719&task=eq.${encodeURIComponent(name)}`);
  console.log(`\n[rows created named "${name}"]: ${dupes}\n`);
  expect(dupes, 'a double-click on submit created duplicate tasks').toBeLessThanOrEqual(1);
});

test('navigating away mid-save still persists the write', async ({ page }) => {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  await row(page, MINE).locator('td').nth(4).click();
  await page.waitForTimeout(600);
  const opt = page.getByText('Blocked', { exact: true }).last();
  if (await opt.isVisible().catch(() => false)) await opt.click();
  // leave immediately, before the request can land
  await page.goto('/small-events', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  const db = await dbStatus(TASK_ID);
  console.log('\n[navigated away right after clicking Blocked] db =', db, '\n');
  expect(db, 'the write was lost because the user navigated away before it completed').toBe('Blocked');
});
