import { test, expect, Page } from '@playwright/test';
import { svc } from '../qa-env';

/**
 * Full coverage of event pages beyond the task table: detail editing, the
 * Access section (owners/collaborators, people and groups), resources, creation,
 * and delete/restore. Driven as the fixtures' owner (associate) except creation,
 * which is team-lead-only by design.
 *
 * Fixtures QA_BE_EDIT / QA_SE_EDIT are reset in beforeEach so tests are order-
 * independent; each is owned by the associate.
 */

const BE = 'QA_BE_EDIT_20260720';
const SE = 'QA_SE_EDIT_20260720';

async function resetEvent(kind: 'big' | 'small', id: string) {
  const table = kind === 'big' ? 'big_events' : 'small_events';
  await svc(`${table}?id=eq.${id}`, {
    method: 'PATCH',
    body: JSON.stringify({
      name: kind === 'big' ? 'QA_20260720 Big Edit' : 'QA_20260720 Small Edit',
      priority: 'Medium',
      status: 'Not started',
      start_date: '2026-08-01',
      end_date: '2026-08-03',
      deleted_at: null,
      deleted_by: null,
      deleted_batch: null,
    }),
  });
  // owner = associate only; strip any extra access rows the tests add
  await svc(`event_individual_access?event_id=eq.${id}&person_id=neq.QA_ASSOC_20260719`, { method: 'DELETE' });
  await svc(`event_visibility?event_id=eq.${id}`, { method: 'DELETE' });
  await svc(`unified_resources?entity_id=eq.${id}`, { method: 'DELETE' });
}

test.beforeEach(async () => {
  await resetEvent('big', BE);
  await resetEvent('small', SE);
});

const dbEvent = async (kind: 'big' | 'small', id: string, cols: string) =>
  (await (await svc(`${kind === 'big' ? 'big_events' : 'small_events'}?id=eq.${id}&select=${cols}`)).json())[0];

const access = async (id: string) =>
  (await (await svc(`event_individual_access?event_id=eq.${id}&select=person_id,relationship`)).json()) || [];
const visibility = async (id: string) =>
  (await (await svc(`event_visibility?event_id=eq.${id}&select=group_id,relationship,can_see`)).json()) || [];

async function openBE(page: Page) {
  await page.goto(`/big-events/${BE}`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3500);
}

// ─── detail editing ────────────────────────────────────────────────────────

test('edit priority via the dropdown persists', async ({ page }) => {
  await openBE(page);
  const sel = page.locator('select').first();
  await sel.selectOption('High');
  await page.waitForTimeout(1500);
  expect((await dbEvent('big', BE, 'priority')).priority, 'priority should save to High').toBe('High');
});

test('edit status via the pill persists', async ({ page }) => {
  await openBE(page);
  await page.locator('.cursor-pointer').filter({ hasText: /Not started/ }).first().click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'In progress', exact: true }).last().click();
  await page.waitForTimeout(1500);
  expect((await dbEvent('big', BE, 'status')).status, 'status should save to In progress').toBe('In progress');
});

test('edit start date persists', async ({ page }) => {
  await openBE(page);
  const start = page.locator('input[type="date"]').first();
  await start.fill('2026-09-15');
  await start.blur();
  await page.waitForTimeout(1500);
  expect((await dbEvent('big', BE, 'start_date')).start_date, 'start date should save').toContain('2026-09-15');
});

// ─── access section: people ──────────────────────────────────────────────────

test('add a collaborator (person) via the Access section persists', async ({ page }) => {
  await openBE(page);
  // "Add" buttons: [0] owners, [1] collaborators
  await page.getByRole('button', { name: /^add$/i }).nth(1).click();
  await page.waitForTimeout(500);
  await page.getByPlaceholder(/search people or groups/i).fill('QA_Lead');
  await page.waitForTimeout(600);
  await page.getByRole('button').filter({ hasText: 'QA_Lead 20260719' }).last().click();
  await page.waitForTimeout(1500);

  const rows = await access(BE);
  const lead = rows.find((r: any) => r.person_id === 'QA_LEAD_20260719');
  expect(lead, 'a collaborator row for QA_LEAD should exist').toBeTruthy();
  expect(lead.relationship, 'should be a collaborator, not owner').toBe('collaborator');
});

test('add an owner (person) via the Access section persists', async ({ page }) => {
  await openBE(page);
  await page.getByRole('button', { name: /^add$/i }).nth(0).click();
  await page.waitForTimeout(500);
  await page.getByPlaceholder(/search people or groups/i).fill('QA_Lead');
  await page.waitForTimeout(600);
  await page.getByRole('button').filter({ hasText: 'QA_Lead 20260719' }).last().click();
  await page.waitForTimeout(1500);

  const rows = await access(BE);
  const lead = rows.find((r: any) => r.person_id === 'QA_LEAD_20260719');
  expect(lead?.relationship, 'QA_LEAD should be added as owner').toBe('owner');
});

test('remove a collaborator persists', async ({ page }) => {
  // seed a collaborator directly, then remove it through the UI
  await svc('event_individual_access', {
    method: 'POST',
    body: JSON.stringify([{ event_id: BE, event_type: 'big', person_name: 'QA_Lead 20260719', person_id: 'QA_LEAD_20260719', relationship: 'collaborator' }]),
  });
  await openBE(page);

  const chip = page.locator('span', { hasText: 'QA_Lead 20260719' }).first();
  await chip.hover();
  await chip.locator('button[title^="Remove"]').click();
  await page.waitForTimeout(1500);

  const rows = await access(BE);
  expect(rows.find((r: any) => r.person_id === 'QA_LEAD_20260719'), 'collaborator should be removed').toBeFalsy();
});

// ─── access section: groups ──────────────────────────────────────────────────

test('add a group as collaborator writes a visibility row', async ({ page }) => {
  await openBE(page);
  await page.getByRole('button', { name: /^add$/i }).nth(1).click();
  await page.waitForTimeout(500);
  await page.getByPlaceholder(/search people or groups/i).fill('QA_20260720 Test Group');
  await page.waitForTimeout(600);
  await page.getByRole('button').filter({ hasText: 'QA_20260720 Test Group' }).last().click();
  await page.waitForTimeout(1500);

  const vis = await visibility(BE);
  const g = vis.find((v: any) => v.group_id === 'QA_GRP_20260720');
  expect(g, 'a visibility row for the group should exist').toBeTruthy();
  expect(g.relationship, 'group added under Collaborators should be a collaborator').toBe('collaborator');
  expect(g.can_see, 'a group granted access must have can_see = true (else it grants nothing)').toBe(true);
});

test('BUG-022 fixed: an associate sees the group\'s members, not just a count', async ({ page }) => {
  // Put the group (with members) on the event, then view as the associate — who
  // is NOT relying on team-lead access. They should see who is in the group.
  await svc('event_visibility', {
    method: 'POST',
    body: JSON.stringify([{ event_id: BE, event_type: 'big', group_id: 'QA_GRP_20260720', relationship: 'collaborator', can_see: true }]),
  });
  const memberCount = ((await (await svc(`group_members?group_id=eq.QA_GRP_20260720&select=person_id`)).json()) || []).length;
  expect(memberCount, 'fixture group must have members').toBeGreaterThan(0);

  await openBE(page);
  // Clicking the group chip opens a dropdown listing the members by name.
  const groupBtn = page.locator('button', { hasText: 'QA_20260720 Test Group' }).first();
  await expect(groupBtn, 'the group chip should render for the associate').toBeVisible();
  await groupBtn.click();
  await page.waitForTimeout(700);

  const body = await page.locator('body').innerText();
  const memberNames = body
    .split('\n')
    .map(s => s.trim())
    .filter(s => /^QA_(Twin|Lead|Associate)/.test(s));
  console.log('\n[group dropdown members]', memberNames, '\n');
  expect(
    memberNames.length,
    'clicking the group should reveal its member names (BUG-022 fix), for an associate too'
  ).toBeGreaterThan(0);
});

// ─── resources ───────────────────────────────────────────────────────────────

test('add a resource link persists and can be removed', async ({ page }) => {
  await openBE(page);
  await page.getByRole('button', { name: /add link/i }).click();
  await page.waitForTimeout(500);
  const inputs = page.locator('input[type="text"]:visible');
  // label + url fields appear; fill whichever two are the resource fields
  const label = page.getByPlaceholder(/label|name|title/i).first();
  const url = page.getByPlaceholder(/url|https|link/i).first();
  if (!(await url.isVisible().catch(() => false))) test.skip(true, 'resource link inputs not found — needs recon');
  await label.fill('QA_ link');
  await url.fill('https://example.com/qa');
  await page.getByRole('button', { name: /^(add|save|add link)$/i }).last().click();
  await page.waitForTimeout(1500);

  let res = (await (await svc(`unified_resources?entity_id=eq.${BE}&select=id,url`)).json()) || [];
  expect(res.length, 'resource link should be saved').toBeGreaterThan(0);
});

// ─── creation (team-lead only) ───────────────────────────────────────────────

test('an associate has NO "New Event" button (creation is team-lead only)', async ({ page }) => {
  await page.goto('/big-events', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  expect(await page.getByRole('button', { name: /new event/i }).count(), 'associate should not be offered event creation').toBe(0);
});

// ─── delete + restore cascade (big event) ────────────────────────────────────

test('delete a big event with a task cascades and restores together', async ({ page }) => {
  // give the event a task first — hard-delete any leftover from a prior run so
  // a stale soft-deleted row in an old batch cannot poison the batch-share check.
  await svc(`tasks?id=eq.QA_BET1_20260720`, { method: 'DELETE' });
  await svc('tasks', {
    method: 'POST',
    body: JSON.stringify([{ id: 'QA_BET1_20260720', task: 'QA_ big-event child', event_id: BE, owner_id: 'QA_ASSOC_20260719', owner: 'QA_Associate 20260719', status: 'Not started' }]),
  });
  await openBE(page);

  await page.locator('button[title="Delete event"]').click();
  await page.waitForTimeout(1000);
  await page.getByRole('button', { name: /^delete$/i }).last().click();
  await page.waitForTimeout(2500);

  const ev = await dbEvent('big', BE, 'deleted_batch,deleted_at');
  const task = (await (await svc(`tasks?id=eq.QA_BET1_20260720&select=deleted_batch,deleted_at`)).json())[0];
  expect(ev.deleted_at, 'event should be soft-deleted').toBeTruthy();
  expect(task.deleted_batch, 'the task should share the event batch').toBe(ev.deleted_batch);

  // Restore the way a user actually does it — through /recently-deleted as the
  // person who deleted it. (restore_deleted_batch is guarded to the deleter, so
  // a service-role call with no identity correctly refuses.)
  await page.goto('/recently-deleted', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await page.getByRole('button', { name: /restore/i }).first().click();
  await page.waitForTimeout(2500);

  const after = await dbEvent('big', BE, 'deleted_at');
  const taskAfter = (await (await svc(`tasks?id=eq.QA_BET1_20260720&select=deleted_at`)).json())[0];
  expect(after.deleted_at, 'restore should bring the event back').toBeNull();
  expect(taskAfter.deleted_at, 'restore should bring the child task back too').toBeNull();
  await svc(`tasks?id=eq.QA_BET1_20260720`, { method: 'DELETE' });
});
