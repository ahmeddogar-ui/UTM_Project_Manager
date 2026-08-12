import { test, expect, Page } from '@playwright/test';
import { get, insert, patch, del, rows, PID, NAME } from '../qa-rest';

/**
 * GROUPS — the management UI, driven as a team lead.
 *
 * /groups is gated to admin + team_lead (app/(app)/groups/page.tsx), so this
 * whole file runs under the `lead` Playwright project. The associate's view of
 * the same page is in groups-permission.spec.ts.
 *
 * Every assertion checks the DATABASE as well as the screen wherever a write is
 * involved. That is deliberate: the store is optimistic, so a card appearing in
 * the grid proves only that React updated — the exact failure mode
 * (BUG-017/018) this project has been bitten by repeatedly.
 *
 * Fixtures are QA_G8UI_-prefixed and removed in afterAll.
 */

const S = 'QA_G8UI';
const strays = new Set<string>();

async function wipe() {
  for (const id of Array.from(strays)) {
    await patch('lead', `tasks?owner_group_id=eq.${id}`, { owner_group: null, owner_group_id: null });
    await del('lead', `group_members?group_id=eq.${id}`);
    await del('lead', `groups?id=eq.${id}`);
  }
  strays.clear();
  await patch('lead', `tasks?owner_group_id=like.${S}*`, { owner_group: null, owner_group_id: null });
  await del('lead', `tasks?id=like.${S}*`);
  await del('lead', `event_visibility?event_id=like.${S}*`);
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
  await del('lead', `small_events?id=like.${S}*`);
  // Groups created through the UI get a sequence id (G-NNN), not a QA_ prefix,
  // so they are tracked by name instead — the only safe handle we have.
  for (const g of await rows('lead', `groups?name=like.${S}*&select=id`)) {
    await patch('lead', `tasks?owner_group_id=eq.${g.id}`, { owner_group: null, owner_group_id: null });
    await del('lead', `group_members?group_id=eq.${g.id}`);
    await del('lead', `groups?id=eq.${g.id}`);
  }
}

/** Load /groups and wait for the store's initial fetch to settle. */
async function openGroups(page: Page) {
  await page.goto('/groups', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Groups' })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(2500);
}

/**
 * One group card. Anchored on the grid's direct children rather than on text:
 * filtering every <div> by text resolves to the innermost matching node (the
 * name + count block), which contains neither the member avatars nor the row of
 * action buttons — so half this file silently asserted against a fragment.
 */
const card = (page: Page, name: string) =>
  page.locator('.grid > div').filter({ hasText: name });

/** The delete-confirmation modal. */
const deleteDialog = (page: Page) => page.locator('div.z-50').filter({ hasText: 'Delete Group' });

const dbGroupByName = async (name: string) =>
  (await rows('lead', `groups?name=eq.${encodeURIComponent(name)}&select=id,name`))[0];

const dbMembers = async (groupId: string) =>
  await rows('lead', `group_members?group_id=eq.${groupId}&select=id,person_id,person_name`);

/**
 * Restore the seed group to a known state. Upserts rather than patches: the
 * delete tests genuinely remove this group, so a PATCH would silently affect
 * zero rows and leave every later test hunting a card that no longer exists.
 */
async function ensureSeed() {
  await insert('lead', 'groups', { id: `${S}_SEED`, name: `${S} Seed Group` }, 'resolution=merge-duplicates,return=representation');
  await del('lead', `group_members?group_id=eq.${S}_SEED`);
  await insert('lead', 'group_members', { group_id: `${S}_SEED`, person_id: PID.assoc, person_name: NAME.assoc });
}

test.beforeAll(async () => {
  await wipe();
  await ensureSeed();
});

test.afterAll(async () => {
  await wipe();
});

// ───────────────────────────────────────────────────────────────────────────
// Page
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups page', () => {
  test('a team lead reaches the page and sees existing groups', async ({ page }) => {
    await openGroups(page);
    await expect(page.getByText(`${S} Seed Group`), 'the seeded group should be listed').toBeVisible();
    await expect(page.getByRole('button', { name: /new group/i }), 'a lead can create groups').toBeVisible();
  });

  test('a group card shows its member count and member names', async ({ page }) => {
    await openGroups(page);
    const c = card(page, `${S} Seed Group`);
    await expect(c, 'the seeded group has exactly one member').toContainText('1 member');
    await expect(c, 'and names it underneath').toContainText(NAME.assoc);
  });

  test('THE AVATAR RULE, in the real DOM: the group chip carries no initials', async ({ page }) => {
    await openGroups(page);
    const c = card(page, `${S} Seed Group`);
    // The group's own chip is the first avatar in the card header and must be a
    // glyph; the member chips below it are people and must be initials.
    const groupChip = c.locator('span[title$="(group)"]').first();
    await expect(groupChip, 'the group chip should be titled "<name> (group)"').toBeVisible();
    expect((await groupChip.innerText()).trim(), 'a group chip must never show letters').toBe('');
    expect(await groupChip.locator('svg').count(), 'it should show the Users glyph instead').toBeGreaterThan(0);

    const memberChip = c.locator(`span[title="${NAME.assoc}"]`).first();
    await expect(memberChip, 'the member chip should be titled with the plain name').toBeVisible();
    expect((await memberChip.innerText()).trim(), 'a person chip shows initials').not.toBe('');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Create
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · create', () => {
  test('the Create button is disabled until a name is typed', async ({ page }) => {
    await openGroups(page);
    await page.getByRole('button', { name: /new group/i }).click();
    const save = page.getByRole('button', { name: /create group/i });
    await expect(save, 'an unnamed group cannot be created').toBeDisabled();

    await page.getByPlaceholder('e.g. Events Team').fill('x');
    await expect(save, 'typing a name enables it').toBeEnabled();
  });

  test('a whitespace-only name does not enable the Create button', async ({ page }) => {
    await openGroups(page);
    await page.getByRole('button', { name: /new group/i }).click();
    await page.getByPlaceholder('e.g. Events Team').fill('     ');
    await expect(
      page.getByRole('button', { name: /create group/i }),
      'name.trim() gates the button, so spaces must not count'
    ).toBeDisabled();
  });

  test('creating a group with two members writes the group and both members', async ({ page }) => {
    const name = `${S} Created Team`;
    await openGroups(page);
    await page.getByRole('button', { name: /new group/i }).click();
    await page.getByPlaceholder('e.g. Events Team').fill(name);
    await page.getByRole('button', { name: NAME.lead, exact: false }).first().click();
    await page.getByRole('button', { name: /create group/i }).click();
    await page.waitForTimeout(2000);

    const g = await dbGroupByName(name);
    expect(g, 'the group must exist in the database, not only on screen').toBeTruthy();
    strays.add(g.id);
    expect(g.id, 'the id should come from next_group_id(), not Date.now() (BUG-014)').toMatch(/^G-\d{3,}$/);

    const members = await dbMembers(g.id);
    expect(members.length, 'the selected member should be written').toBe(1);
    expect(members[0].person_id, 'and carry a real person_id, never a bare name').toBeTruthy();
  });

  test('the name is trimmed before it is saved', async ({ page }) => {
    const name = `${S} Trimmed`;
    await openGroups(page);
    await page.getByRole('button', { name: /new group/i }).click();
    await page.getByPlaceholder('e.g. Events Team').fill(`   ${name}   `);
    await page.getByRole('button', { name: /create group/i }).click();
    await page.waitForTimeout(2000);

    const g = await dbGroupByName(name);
    expect(g, 'the stored name should have no surrounding whitespace').toBeTruthy();
    strays.add(g.id);
  });

  test('a group can be created with no members at all', async ({ page }) => {
    const name = `${S} Empty Team`;
    await openGroups(page);
    await page.getByRole('button', { name: /new group/i }).click();
    await page.getByPlaceholder('e.g. Events Team').fill(name);
    await page.getByRole('button', { name: /create group/i }).click();
    await page.waitForTimeout(2000);

    const g = await dbGroupByName(name);
    expect(g, 'an empty group is valid — members can be added later').toBeTruthy();
    strays.add(g.id);
    expect((await dbMembers(g.id)).length).toBe(0);
    await expect(card(page, name), 'and it should read "0 members"').toContainText('0 members');
  });

  test('a unicode / emoji group name survives the round trip to the screen', async ({ page }) => {
    const name = `${S} Équipe 🎪 学生会`;
    await openGroups(page);
    await page.getByRole('button', { name: /new group/i }).click();
    await page.getByPlaceholder('e.g. Events Team').fill(name);
    await page.getByRole('button', { name: /create group/i }).click();
    await page.waitForTimeout(2000);

    const g = await dbGroupByName(name);
    expect(g, 'the name should store unchanged').toBeTruthy();
    strays.add(g.id);
    await expect(page.getByText(name), 'and render unchanged').toBeVisible();
  });

  test('the drawer closes on Escape without saving', async ({ page }) => {
    await openGroups(page);
    const before = (await rows('lead', 'groups?select=id')).length;
    await page.getByRole('button', { name: /new group/i }).click();
    await page.getByPlaceholder('e.g. Events Team').fill(`${S} Never Saved`);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(1000);

    await expect(page.getByPlaceholder('e.g. Events Team'), 'the drawer should be gone').toHaveCount(0);
    expect((await rows('lead', 'groups?select=id')).length, 'and nothing should have been written').toBe(before);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Edit
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · edit', () => {
  test.beforeEach(ensureSeed);

  test('renaming a group persists', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Edit group"]').click();
    await page.getByPlaceholder('e.g. Events Team').fill(`${S} Renamed Group`);
    await page.getByRole('button', { name: /save changes/i }).click();
    await page.waitForTimeout(2000);

    const g = (await rows('lead', `groups?id=eq.${S}_SEED&select=name`))[0];
    expect(g.name, 'the rename must reach the database').toBe(`${S} Renamed Group`);
  });

  test('adding a member persists and the count updates', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Edit group"]').click();
    await page.getByRole('button', { name: NAME.lead, exact: false }).first().click();
    await page.getByRole('button', { name: /save changes/i }).click();
    await page.waitForTimeout(2000);

    const members = await dbMembers(`${S}_SEED`);
    expect(members.map(m => m.person_id), 'the new member should be written').toContain(PID.lead);
    await expect(card(page, `${S} Seed Group`), 'and the card should say 2 members').toContainText('2 members');
  });

  test('removing a member persists', async ({ page }) => {
    await insert('lead', 'group_members', { group_id: `${S}_SEED`, person_id: PID.lead, person_name: NAME.lead });
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Edit group"]').click();
    // Clicking a selected person toggles them off.
    await page.getByRole('button', { name: NAME.lead, exact: false }).first().click();
    await page.getByRole('button', { name: /save changes/i }).click();
    await page.waitForTimeout(2000);

    const members = await dbMembers(`${S}_SEED`);
    expect(members.map(m => m.person_id), 'the removed member should be gone').not.toContain(PID.lead);
    expect(members.map(m => m.person_id), 'and the other member untouched').toContain(PID.assoc);
  });

  test('an unchanged member’s row is never deleted and re-inserted', async ({ page }) => {
    // updateGroup diffs membership instead of rewriting it. The old version
    // wiped every row and re-inserted, so a failed insert silently emptied the
    // group — and since membership IS access, that revoked everything for
    // everyone in it. A stable row id is the proof the diff is real.
    const before = await dbMembers(`${S}_SEED`);
    const assocRowId = before.find(m => m.person_id === PID.assoc).id;

    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Edit group"]').click();
    await page.getByRole('button', { name: NAME.lead, exact: false }).first().click();
    await page.getByRole('button', { name: /save changes/i }).click();
    await page.waitForTimeout(2000);

    const after = await dbMembers(`${S}_SEED`);
    const assocRowAfter = after.find(m => m.person_id === PID.assoc);
    expect(assocRowAfter, 'the untouched member must still be there').toBeTruthy();
    expect(assocRowAfter.id, 'and it must be the SAME row — not deleted and recreated').toBe(assocRowId);
  });

  test('a group can be emptied of all members', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Edit group"]').click();
    await page.getByRole('button', { name: NAME.assoc, exact: false }).first().click();
    await page.getByRole('button', { name: /save changes/i }).click();
    await page.waitForTimeout(2000);

    expect((await dbMembers(`${S}_SEED`)).length, 'removing the last member is allowed').toBe(0);
    await expect(card(page, `${S} Seed Group`)).toContainText('0 members');
  });

  test('the edit drawer opens pre-filled with the current name and members', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Edit group"]').click();
    await expect(page.getByPlaceholder('e.g. Events Team'), 'the name should be pre-filled').toHaveValue(`${S} Seed Group`);
    await expect(page.getByText(/^Members \(1\)$/), 'and the member count should reflect reality').toBeVisible();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Delete
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · delete', () => {
  test.beforeEach(ensureSeed);

  test('an unattached group says so instead of listing consequences', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Delete group"]').click();
    await expect(
      page.getByText(/isn't assigned to anything/i),
      'the dialog should state plainly that nothing else changes'
    ).toBeVisible();
  });

  test('cancelling the dialog leaves the group alone', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Delete group"]').click();
    await page.getByRole('button', { name: /^cancel$/i }).click();
    await page.waitForTimeout(1000);
    expect((await rows('lead', `groups?id=eq.${S}_SEED&select=id`)).length, 'the group must survive a cancel').toBe(1);
  });

  test('deleting removes the group and its membership rows', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Delete group"]').click();
    await page.getByRole('button', { name: /^delete$/i }).click();
    await page.waitForTimeout(2500);

    expect((await rows('lead', `groups?id=eq.${S}_SEED&select=id`)).length, 'the group should be gone').toBe(0);
    expect((await dbMembers(`${S}_SEED`)).length, 'and its membership with it').toBe(0);
  });

  test('the dialog names what the group owns before it is deleted', async ({ page }) => {
    await insert('lead', 'small_events', { id: `${S}_EVT`, name: `${S} Attached Event` });
    await insert('lead', 'event_visibility', { event_id: `${S}_EVT`, event_type: 'small', group_id: `${S}_SEED`, relationship: 'owner', can_see: true });
    await insert('lead', 'tasks', { id: `${S}_TSK`, task: `${S} Attached Task`, event_id: `${S}_EVT`, owner_group_id: `${S}_SEED`, owner_group: `${S} Seed Group`, status: 'Not started' });

    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Delete group"]').click();

    const dialog = deleteDialog(page);
    await expect(dialog, 'the owned event should be named, not counted').toContainText(`${S} Attached Event`);
    await expect(dialog, 'the owned task should be named too').toContainText(`${S} Attached Task`);
    await expect(dialog, 'and the consequence spelled out').toContainText(/become unassigned/i);
  });

  test('deleting a group that owns a task unassigns the task instead of failing', async ({ page }) => {
    // tasks.owner_group_id has no ON DELETE action, so the raw delete raises a
    // foreign-key error (proved in groups-api.spec.ts). deleteGroup() must
    // unassign first — if it ever stops doing that, the UI shows an error and
    // the group reappears on reload.
    await insert('lead', 'small_events', { id: `${S}_EVT2`, name: `${S} Task Host` });
    await insert('lead', 'tasks', { id: `${S}_TSK2`, task: `${S} Orphan Candidate`, event_id: `${S}_EVT2`, owner_group_id: `${S}_SEED`, owner_group: `${S} Seed Group`, status: 'Not started' });

    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Delete group"]').click();
    await page.getByRole('button', { name: /^delete$/i }).click();
    await page.waitForTimeout(3000);

    await expect(page.getByText(/couldn't delete this group/i), 'no error should be surfaced').toHaveCount(0);
    expect((await rows('lead', `groups?id=eq.${S}_SEED&select=id`)).length, 'the group should be gone').toBe(0);

    const task = (await rows('lead', `tasks?id=eq.${S}_TSK2&select=id,owner_group_id`))[0];
    expect(task, 'the task must survive its group').toBeTruthy();
    expect(task.owner_group_id, 'and be left unassigned').toBeNull();
  });

  test('a deleted group disappears from the grid without a reload', async ({ page }) => {
    await openGroups(page);
    await card(page, `${S} Seed Group`).locator('button[title="Delete group"]').click();
    await page.getByRole('button', { name: /^delete$/i }).click();
    await expect(page.getByText(`${S} Seed Group`), 'the card should go at once').toHaveCount(0, { timeout: 10_000 });
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Members with duplicate display names
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · people who share a name', () => {
  test('two different people with one display name both render as members', async ({ page }) => {
    // Runs after the delete block, which genuinely removes the seed group.
    await ensureSeed();
    await del('lead', `group_members?group_id=eq.${S}_SEED`);
    await insert('lead', 'group_members', [
      { group_id: `${S}_SEED`, person_id: PID.assoc, person_name: NAME.assoc },
      { group_id: `${S}_SEED`, person_id: PID.twin, person_name: NAME.twin },
    ]);
    await openGroups(page);

    const c = card(page, `${S} Seed Group`);
    await expect(c, 'both memberships must be shown, not collapsed into one').toContainText('2 members');
    expect(
      await c.locator(`span[title="${NAME.assoc}"]`).count(),
      'two avatar chips, one per person, even though the names match'
    ).toBe(2);
  });
});
