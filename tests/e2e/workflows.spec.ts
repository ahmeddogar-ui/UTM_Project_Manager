import { test, expect } from '@playwright/test';
import { qa, svc } from '../qa-env';

/**
 * Realistic workflows. Table layout confirmed by inspection:
 *   [0] complete checkbox  [1] task  [2] owner  [3] due  [4] status  [5] actions
 */

const EVENT = '/small-events/QA_SE2_20260719';
const MINE = 'QA_ Task I own (control)';        // QA_T31, owned by the associate
const NAME_COLLIDE = 'QA_ Task owned by someone else'; // QA_T30, owner_id=TWIN, owner string = associate's name
const NOT_MINE = 'QA_ Not mine - clean case';   // QA_T32, cleanly owned by TWIN


/** Reassign a task server-side, simulating another user acting concurrently. */
async function reassign(taskId: string, ownerId: string, ownerName: string) {
  const r = await fetch(`${qa.SUPABASE_URL}/rest/v1/tasks?id=eq.${taskId}`, {
    method: 'PATCH',
    headers: {
      apikey: qa.SERVICE_ROLE, Authorization: `Bearer ${qa.SERVICE_ROLE}`,
      'Content-Type': 'application/json', Prefer: 'return=representation',
    },
    body: JSON.stringify({ owner_id: ownerId, owner: ownerName }),
  });
  if (!r.ok) throw new Error('reassign failed: ' + (await r.text()));
}

const row = (page: any, name: string) => page.locator('table tr', { hasText: name }).first();
const statusOf = async (page: any, name: string) =>
  (await row(page, name).locator('td').nth(4).innerText()).trim();

test('WORKFLOW: your task is reassigned while you have the page open, then you tick its status', async ({ page }) => {
  // Baseline: the associate owns QA_T31, and its status is a known value that
  // differs from the one we are about to select. Without pinning the status,
  // a previous spec could leave it already equal to the target, and this test
  // would pass without ever exercising the bug.
  await svc('tasks?id=eq.QA_T31_20260719', {
    method: 'PATCH',
    body: JSON.stringify({
      status: 'Not started',
      owner_id: 'QA_ASSOC_20260719',
      owner: 'QA_Associate 20260719',
      deleted_at: null,
    }),
  });

  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  console.log('\n[1] status on load        :', await statusOf(page, MINE));

  // Meanwhile, someone else reassigns it. The open page knows nothing about this.
  await reassign('QA_T31_20260719', 'QA_TWIN_20260719', 'QA_Twin Owner 20260719');
  console.log('[2] reassigned server-side to the twin (page still open, stale)');

  // The user clicks the status pill, as they were about to anyway.
  await row(page, MINE).locator('td').nth(4).click();
  await page.waitForTimeout(800);
  const opt = page.getByText('In progress', { exact: true }).last();
  if (await opt.isVisible().catch(() => false)) await opt.click();
  await page.waitForTimeout(2000);

  const afterClick = await statusOf(page, MINE);
  console.log('[3] status after click    :', afterClick);

  // Any error surfaced to the user?
  const bodyText = await page.locator('body').innerText();
  const toldTheUser = /couldn.t save|failed|error|denied|permission/i.test(bodyText);
  console.log('[4] error shown to user?  :', toldTheUser);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
  const afterReload = await statusOf(page, MINE);
  console.log('[5] status after reload   :', afterReload, '\n');

  const accepted = afterClick.includes('In progress');
  const persisted = afterReload.includes('In progress');

  expect(
    accepted && !persisted && !toldTheUser,
    accepted && !persisted && !toldTheUser
      ? 'CONFIRMED silent data loss: the UI showed "In progress", nothing warned the user, ' +
        'and the value was gone after reload. updateTaskStatus (store.tsx:736) checks `error`, ' +
        'but an RLS denial returns error=null with zero rows affected, so the rollback never runs.'
      : `accepted=${accepted} persisted=${persisted} warned=${toldTheUser}`
  ).toBe(false);
});

test('BUG-003 via UI: edit controls appear on a task owned by someone else, due to a name match', async ({ page }) => {
  await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);

  const collide = await row(page, NAME_COLLIDE).locator('td').nth(5).locator('button, svg').count();
  const clean = await row(page, NOT_MINE).locator('td').nth(5).locator('button, svg').count();

  console.log(`\n[actions on task owned by twin, name collides] : ${collide}`);
  console.log(`[actions on task owned by twin, name differs ] : ${clean}\n`);

  expect(
    collide,
    `The associate is shown ${collide} action control(s) on a task whose owner_id is ` +
      `QA_TWIN_20260719. The only difference from the clean case (${clean} controls) is that ` +
      `tasks.owner happens to hold their display name. Same root cause as BUG-003.`
  ).toBe(clean);
});
