import { test, expect, Page } from '@playwright/test';

/**
 * Read-path: sorting, filtering, the completed toggle. Driven as an associate
 * against an isolated fixture event (QA_RP) so it never disturbs the
 * workflow/stale-state fixtures on QA_SE2.
 *
 * Locators are the ones proven in tests/recon.mjs: the sortable headers are
 * <button>s inside positional <th>s (col 1 = TASK, 3 = DUE), and filter options
 * are plain buttons in an open menu. Text-anchored (`^…$`) filters matched
 * nothing because the option buttons carry an icon alongside the label.
 */

const EVENT = '/small-events/QA_RP_20260720';

const NAME_COL = 1;
const DUE_COL = 3;

async function column(page: Page, col: number): Promise<string[]> {
  const out: string[] = [];
  const rows = await page.locator('table tr').count();
  for (let i = 1; i < rows; i++) {
    const tds = page.locator('table tr').nth(i).locator('td');
    if ((await tds.count()) < 5) continue;
    out.push((await tds.nth(col).innerText()).trim());
  }
  return out;
}

const sortButton = (page: Page, thIndex: number) =>
  page.locator('table tr').first().locator('th').nth(thIndex).locator('button');

async function open(page: Page) {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  // Wait for the seeded rows to actually render rather than a flat sleep: a cold
  // dev-server route compile on the first navigation of a run can exceed a fixed
  // timeout, which showed up as an empty table on whichever test ran first.
  // 'banana' is always present and never Done, so it shows regardless of the
  // completed toggle's default.
  await page.locator('table tr').filter({ hasText: 'banana' }).first().waitFor({ timeout: 25000 });
  await page.waitForTimeout(500);
}

const isNull = (d: string) => /Add date/.test(d);

test('default view keeps Done tasks visible (struck through), not hidden', async ({ page }) => {
  await open(page);
  const n = await column(page, NAME_COL);
  console.log('\n[default rows]', n);
  // Behaviour change: marking Done strikes a task through but no longer removes
  // it. Only "clearing" (the round checkbox) hides a task. cherry is Done and
  // must still be on the list.
  expect(n, 'cherry is Done but stays visible now').toContain('cherry');
  expect(n.length, 'all 10 seeded tasks show by default').toBe(10);
});

test('Show completed toggle hides/reveals Done tasks (detail page defaults to shown)', async ({ page }) => {
  await open(page);
  // Detail pages default the toggle ON, so cherry (Done) is visible.
  expect(await column(page, NAME_COL), 'cherry (Done) is shown by default on a detail page').toContain('cherry');

  // Uncheck "Show completed" → the Done task is hidden.
  await page.getByText('Show completed', { exact: false }).click();
  await page.waitForTimeout(800);
  expect(await column(page, NAME_COL), 'unchecking Show completed hides the Done task').not.toContain('cherry');

  // Re-check → it comes back (struck through, still there).
  await page.getByText('Show completed', { exact: false }).click();
  await page.waitForTimeout(600);
  expect(await column(page, NAME_COL), 'checking it again reveals the Done task').toContain('cherry');
});

test('BUG: descending due-date sort ranks tasks with NO due date above real deadlines', async ({ page }) => {
  await open(page);

  await sortButton(page, DUE_COL).click(); // ascending
  await page.waitForTimeout(700);
  const asc = await column(page, DUE_COL);
  console.log('\n[due asc] ', asc);
  const ascReal = asc.filter((d) => !isNull(d));
  const firstNullAsc = asc.findIndex(isNull);
  // ascending is correct: nulls sink to the bottom
  expect(firstNullAsc === -1 || firstNullAsc >= ascReal.length, 'ascending should put nulls last').toBe(true);

  await sortButton(page, DUE_COL).click(); // descending
  await page.waitForTimeout(700);
  const desc = await column(page, DUE_COL);
  console.log('[due desc]', desc, '\n');

  const firstNullDesc = desc.findIndex(isNull);
  const realAfterNull = desc.slice(firstNullDesc + 1).some((d) => !isNull(d));

  expect(
    realAfterNull,
    'Descending due-date sort places tasks with no due date ABOVE dated tasks. A user ' +
      'sorting deadlines descending sees undated tasks masquerading as the furthest-out. ' +
      'TasksTable sort negates the whole comparator for desc (sortDir === "desc" ? -cmp), ' +
      'which flips the null tie-break too. Fix: always sink nulls, independent of direction.'
  ).toBe(false);
});

test('name sort is case-insensitive and alphabetical (control — expected to pass)', async ({ page }) => {
  await open(page);
  await sortButton(page, NAME_COL).click();
  await page.waitForTimeout(700);
  const n = (await column(page, NAME_COL)).map((s) => s.toLowerCase());
  console.log('\n[name asc]', n, '\n');
  // localeCompare groups case-insensitively; compare against a locale sort, not
  // the default ASCII sort (which would wrongly expect all-caps first).
  const expected = [...n].sort((a, b) => a.localeCompare(b));
  expect(n, 'name column should be locale-alphabetical').toEqual(expected);
});

test('BUG: the status filter cannot select N/A', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /all statuses/i }).click();
  await page.waitForTimeout(600);

  // Read every option label in the open menu. Proven by recon to be exactly
  // ["Not started","In progress","Done","Blocked"] — no N/A.
  const labels = await page.locator('button, label, [role=menuitem]').allInnerTexts();
  const statusLabels = labels
    .map((s) => s.trim())
    .filter((s) => ['Not started', 'In progress', 'Done', 'Blocked', 'N/A'].includes(s));
  const unique = [...new Set(statusLabels)];
  console.log('\n[status filter options]', unique, '\n');

  expect(
    unique,
    'The Status filter omits "N/A". TasksTable.tsx:61 defines its own 4-item STATUS_OPTIONS ' +
      'instead of the canonical 5-item list exported by StatusPill. A task set to N/A can ' +
      'never be filtered to, and selecting any other status hides it.'
  ).toContain('N/A');
});

test('owner filter can isolate unassigned tasks', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /all owners/i }).click();
  await page.waitForTimeout(400);
  const unassigned = page.getByText(/unassigned/i).last();
  if (!(await unassigned.isVisible().catch(() => false)))
    test.skip(true, 'no explicit Unassigned option in the owner filter');
  await unassigned.click();
  await page.waitForTimeout(600);

  const n = await column(page, NAME_COL);
  console.log('\n[owner=Unassigned]', n, '\n');
  expect(n, 'Grape is the only unassigned task').toEqual(['Grape']);
});
