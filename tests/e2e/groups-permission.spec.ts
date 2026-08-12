import { test, expect } from '@playwright/test';
import { insert, del, rows, PID, NAME } from '../qa-rest';

/**
 * GROUPS — what an associate sees. Runs under the `associate` project.
 *
 * The page-level gate and the database policy are two different things, and
 * both have to hold: the gate keeps the UI honest, RLS keeps the data safe
 * (groups-api.spec.ts covers the second). A UI-only gate would still leave the
 * write reachable; an RLS-only gate would show an associate a page of buttons
 * that silently do nothing.
 */

const S = 'QA_G8PERM';

test.beforeAll(async () => {
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
  await insert('lead', 'groups', { id: `${S}_G`, name: `${S} Visible Group` });
  await insert('lead', 'group_members', { group_id: `${S}_G`, person_id: PID.twin, person_name: NAME.twin });
});

test.afterAll(async () => {
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
});

test('an associate is refused the groups page, with an explanation and a way out', async ({ page }) => {
  await page.goto('/groups', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  await expect(
    page.getByText(/don't have permission to manage groups/i),
    'an associate should be told plainly, not shown an empty page'
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /go to big events/i }), 'and offered somewhere to go').toBeVisible();
});

test('an associate is not offered group creation or editing controls', async ({ page }) => {
  await page.goto('/groups', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);

  expect(await page.getByRole('button', { name: /new group/i }).count(), 'no create button').toBe(0);
  expect(await page.locator('button[title="Edit group"]').count(), 'no edit buttons').toBe(0);
  expect(await page.locator('button[title="Delete group"]').count(), 'no delete buttons').toBe(0);
});

test('the refusal is a gate, not a data leak: no group names are rendered', async ({ page }) => {
  await page.goto('/groups', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(3000);
  await expect(
    page.getByText(`${S} Visible Group`),
    'the page must not render the group list behind the refusal message'
  ).toHaveCount(0);
});
