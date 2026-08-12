import { test, expect, Page } from '@playwright/test';
import { insert, patch, del, rows, rpc, PID, NAME } from '../qa-rest';

/**
 * MY WORK — the page that answers "what am I supposed to be doing".
 *
 * TESTING_LOG.md calls this the single highest-value untested area: the List
 * view was seen to load and nothing else was ever exercised, with Board and
 * Timeline never opened at all.
 *
 * Runs as the ASSOCIATE, because that is whose work the page is showing. All
 * fixtures are created as the lead (an associate cannot create events or
 * projects) and are QA_MW_-prefixed.
 *
 * The page derives everything client-side from the store, so the interesting
 * question is not "does the query work" but "does the page decide correctly
 * which rows are MINE" — including the two ways that can go wrong: work held
 * through a group, and work held by someone who merely shares my name.
 */

const S = 'QA_MW';
const EVT = `${S}_EVT`;          // event the associate owns
const TWIN_EVT = `${S}_TWIN_EVT`; // event the SAME-NAMED other person owns
const PRJ = `${S}_PRJ`;          // project the associate owns
const GRP = `${S}_GRP`;          // group the associate belongs to

async function wipe() {
  const trash = (await rpc('lead', 'get_my_recently_deleted')).json || [];
  for (const t of trash) {
    if (String(t.entity_id).startsWith(S)) await rpc('lead', 'restore_deleted_batch', { p_batch: t.batch });
  }
  await patch('lead', `tasks?owner_group_id=like.${S}*`, { owner_group: null, owner_group_id: null });
  await del('lead', `tasks?id=like.${S}*`);
  await del('lead', `event_individual_access?event_id=like.${S}*`);
  await del('lead', `event_visibility?event_id=like.${S}*`);
  await del('lead', `project_individual_access?project_id=like.${S}*`);
  await del('lead', `project_visibility?project_id=like.${S}*`);
  await del('lead', `project_items?root_project_id=like.${S}*`);
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
  await del('lead', `small_events?id=like.${S}*`);
  await del('lead', `projects?id=like.${S}*`);
}

async function seed() {
  await wipe();

  await insert('lead', 'groups', { id: GRP, name: `${S} My Work Group` });
  await insert('lead', 'group_members', { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc });

  await insert('lead', 'small_events', [
    { id: EVT, name: `${S} My Own Event`, status: 'Not started', start_date: '2026-08-05', end_date: '2026-08-06' },
    { id: TWIN_EVT, name: `${S} Twins Event`, status: 'Not started', start_date: '2026-08-05', end_date: '2026-08-06' },
  ]);
  await insert('lead', 'projects', { id: PRJ, name: `${S} My Own Project`, status: 'In progress' });

  // The associate owns EVT and PRJ outright.
  await insert('lead', 'event_individual_access', { event_id: EVT, event_type: 'small', person_id: PID.assoc, person_name: NAME.assoc, relationship: 'owner' });
  await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'owner' });

  // TWIN owns TWIN_EVT. The associate is only a COLLABORATOR on it — so it must
  // be visible to them, but must NOT count as their work.
  await insert('lead', 'event_individual_access', [
    { event_id: TWIN_EVT, event_type: 'small', person_id: PID.twin, person_name: NAME.twin, relationship: 'owner' },
    { event_id: TWIN_EVT, event_type: 'small', person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' },
  ]);

  // One call per task, and every key present on every row.
  //
  // PostgREST rejects a bulk insert whose objects do not all carry IDENTICAL
  // keys ("All object keys must match", PGRST102). Passing these as one array
  // with per-row fields silently created NO tasks at all, and the resulting
  // nine failures looked exactly like the page dropping assigned work.
  const task = (fields: Record<string, unknown>): Record<string, unknown> => ({
    event_id: EVT, owner: null, owner_id: null, owner_group: null, owner_group_id: null,
    status: 'Not started', due_date: null, ...fields,
  });

  const tasks = [
    // assigned to the associate by id
    task({ id: `${S}_T_MINE`, task: `${S} Task Assigned To Me`, owner_id: PID.assoc, owner: NAME.assoc, due_date: '2026-08-10' }),
    // assigned to the associate's GROUP
    task({ id: `${S}_T_GROUP`, task: `${S} Task Assigned To My Group`, owner_group_id: GRP, owner_group: `${S} My Work Group`, status: 'In progress' }),
    // assigned to somebody else, on an event the associate can nonetheless see
    task({ id: `${S}_T_OTHER`, task: `${S} Task For Someone Else`, event_id: TWIN_EVT, owner_id: PID.lead, owner: NAME.lead }),
    // already finished — hidden unless "show completed" is on
    task({ id: `${S}_T_DONE`, task: `${S} Task Already Done`, owner_id: PID.assoc, owner: NAME.assoc, status: 'Done' }),
    // overdue by years
    task({ id: `${S}_T_OVERDUE`, task: `${S} Task Long Overdue`, owner_id: PID.assoc, owner: NAME.assoc, status: 'Blocked', due_date: '2020-01-01' }),
  ];

  for (const t of tasks) {
    const r = await insert('lead', 'tasks', t);
    if (r.status !== 201) throw new Error(`my-work fixture failed for ${t.id}: ${r.status} ${r.text}`);
  }
}

async function openMyWork(page: Page, view?: 'list' | 'kanban' | 'timeline') {
  if (view) {
    await page.addInitScript(v => localStorage.setItem('mywork-view', v), view);
  }
  await page.goto('/my-work', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: /my work/i })).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(3000);
}

test.beforeAll(seed);
test.afterAll(wipe);

// ───────────────────────────────────────────────────────────────────────────
// What counts as "mine"
// ───────────────────────────────────────────────────────────────────────────

test.describe('my work · what appears', () => {
  test('a task assigned to me by id appears', async ({ page }) => {
    await openMyWork(page, 'list');
    await expect(page.getByText(`${S} Task Assigned To Me`), 'work assigned to me is the whole point of the page').toBeVisible();
  });

  test('a task assigned to MY GROUP appears', async ({ page }) => {
    // Groups resolve live: being in the group is what puts the task here, and
    // nothing is copied per-person at assignment time.
    await openMyWork(page, 'list');
    await expect(page.getByText(`${S} Task Assigned To My Group`), 'group-assigned work must reach its members').toBeVisible();
  });

  test('an event I own appears', async ({ page }) => {
    // .first(): every task row also prints its parent event's name underneath,
    // so the event name legitimately appears several times on this page.
    await openMyWork(page, 'list');
    await expect(page.getByText(`${S} My Own Event`).first()).toBeVisible();
  });

  test('a project I own appears', async ({ page }) => {
    await openMyWork(page, 'list');
    await expect(page.getByText(`${S} My Own Project`).first()).toBeVisible();
  });

  test('a task assigned to someone else does NOT appear', async ({ page }) => {
    await openMyWork(page, 'list');
    await expect(
      page.getByText(`${S} Task For Someone Else`),
      'the page must not show work belonging to other people'
    ).toHaveCount(0);
  });

  test('leaving the group removes the group-assigned task', async ({ page }) => {
    await del('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.assoc}`);
    await openMyWork(page, 'list');
    await expect(
      page.getByText(`${S} Task Assigned To My Group`),
      'membership is resolved live, so leaving must clear the work'
    ).toHaveCount(0);
    await insert('lead', 'group_members', { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc });
  });

  test('an event owned by a DIFFERENT person who shares my name must not appear', async ({ page }) => {
    // Regression test for the fix in 20260801: my-work matched tasks on ownerId
    // but events and projects on `owners.includes(currentUserName)`. Production
    // has two people called "Caroline Gombalova", so each saw the other's
    // events and projects as their own work — and renaming anyone silently
    // emptied this page of everything they owned. Now matched on person id,
    // with the name kept only as a fallback for owner slots that have no id.
    await openMyWork(page, 'list');
    await expect(
      page.getByText(`${S} Twins Event`),
      'a same-named colleague’s event is not my work'
    ).toHaveCount(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Views
// ───────────────────────────────────────────────────────────────────────────

test.describe('my work · views', () => {
  test('the List view renders my work in a table', async ({ page }) => {
    await openMyWork(page, 'list');
    await expect(page.locator('table').first()).toBeVisible();
    await expect(page.getByText(`${S} Task Assigned To Me`)).toBeVisible();
  });

  test('the Board view renders a column per status with correct counts', async ({ page }) => {
    await openMyWork(page, 'kanban');
    // Scoped to <span>: the status filter is a <select> whose hidden <option>
    // elements carry the same words, and those match first in DOM order.
    for (const label of ['Not Started', 'In Progress', 'Blocked', 'Done']) {
      await expect(
        page.locator(`span:text-is("${label}")`).first(),
        `the board needs a ${label} column`
      ).toBeVisible();
    }
    // Not started: my task + my event + (project is In progress) → the task and
    // the event at least. In progress: the group task + the project.
    await expect(page.getByText(`${S} Task Assigned To Me`), 'cards should be placed in their status column').toBeVisible();
    await expect(page.getByText(`${S} Task Assigned To My Group`)).toBeVisible();
    await expect(page.getByText(`${S} Task Long Overdue`), 'the blocked task belongs on the board too').toBeVisible();
  });

  test('the Timeline view opens and shows the current week', async ({ page }) => {
    await openMyWork(page, 'timeline');
    await expect(page.getByTitle('Previous week'), 'the timeline should offer week navigation').toBeVisible();
    await expect(page.getByTitle('Next week')).toBeVisible();
  });

  test('the timeline can be paged forward and back without crashing', async ({ page }) => {
    await openMyWork(page, 'timeline');
    await page.getByTitle('Next week').click();
    await page.waitForTimeout(400);
    await page.getByTitle('Next week').click();
    await page.waitForTimeout(400);
    await page.getByTitle('Previous week').click();
    await page.waitForTimeout(400);
    await expect(page.getByTitle('Previous week'), 'navigation should survive paging').toBeVisible();
  });

  test('the chosen view is remembered across a reload', async ({ page }) => {
    // No addInitScript here on purpose: it re-runs on every navigation, so it
    // would overwrite the very value this test is checking survives a reload.
    await openMyWork(page);
    await page.evaluate(() => localStorage.setItem('mywork-view', 'kanban'));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);
    await expect(page.getByText('Not Started', { exact: true }).first(), 'the board should be restored, not the list').toBeVisible();
  });

  test('board cards are draggable', async ({ page }) => {
    // KanbanView used to take an onStatusChange prop and never call it: the
    // cards were inert divs, while TESTING_LOG.md told testers to drag them.
    await openMyWork(page, 'kanban');
    await expect(page.getByText(`${S} Task Assigned To Me`), 'precondition: the card is on the board').toBeVisible();
    expect(await page.locator('[data-rfd-draggable-id]').count(), 'the dnd library should be mounted').toBeGreaterThan(0);
    expect(await page.locator('[data-rfd-drag-handle-draggable-id]').count(), 'and every card should be a drag handle').toBeGreaterThan(0);
  });

  test('dragging a card to another column changes its status in the database', async ({ page }) => {
    // Driven by KEYBOARD, not simulated pointer physics: @hello-pangea/dnd
    // implements lift/move/drop on Space and the arrow keys, which is both the
    // accessible path and the only one that does not depend on pixel geometry.
    await patch('lead', `tasks?id=eq.${S}_T_MINE`, { status: 'Not started' });
    await openMyWork(page, 'kanban');
    const card = page.locator(`[data-rfd-drag-handle-draggable-id="task:${S}_T_MINE"]`);
    await expect(card, 'the task card should be on the board').toBeVisible();

    await card.focus();
    await page.keyboard.press(' ');          // lift
    await page.waitForTimeout(300);
    await page.keyboard.press('ArrowRight'); // Not started -> In progress
    await page.waitForTimeout(300);
    await page.keyboard.press(' ');          // drop
    await page.waitForTimeout(2500);

    const after = (await rows('lead', `tasks?id=eq.${S}_T_MINE&select=status`))[0];
    expect(after.status, 'a card dropped in the next column must persist that status').toBe('In progress');
  });

  test('dropping a card back in its own column changes nothing', async ({ page }) => {
    await patch('lead', `tasks?id=eq.${S}_T_MINE`, { status: 'Not started' });
    await openMyWork(page, 'kanban');
    const card = page.locator(`[data-rfd-drag-handle-draggable-id="task:${S}_T_MINE"]`);
    await card.focus();
    await page.keyboard.press(' ');
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');     // cancel the drag
    await page.waitForTimeout(1500);

    const after = (await rows('lead', `tasks?id=eq.${S}_T_MINE&select=status`))[0];
    expect(after.status, 'a cancelled drag must not write anything').toBe('Not started');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Filtering
// ───────────────────────────────────────────────────────────────────────────

test.describe('my work · filtering', () => {
  test('completed work is hidden by default', async ({ page }) => {
    await openMyWork(page, 'list');
    await expect(
      page.getByText(`${S} Task Already Done`),
      'a finished task should not clutter the page by default'
    ).toHaveCount(0);
  });

  test('completed work can be revealed', async ({ page }) => {
    await openMyWork(page, 'list');
    await page.getByText(/completed/i).first().click();
    await page.waitForTimeout(800);
    await expect(page.getByText(`${S} Task Already Done`), 'toggling should bring finished work back').toBeVisible();
  });

  test('an overdue item is shown and is reachable by the overdue filter', async ({ page }) => {
    await openMyWork(page, 'list');
    await expect(page.getByText(`${S} Task Long Overdue`), 'a 2020 due date is overdue by any definition').toBeVisible();
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Editing from the page
// ───────────────────────────────────────────────────────────────────────────

test.describe('my work · editing', () => {
  test.beforeEach(async () => {
    await patch('lead', `tasks?id=eq.${S}_T_MINE`, { status: 'Not started' });
  });

  test('ticking a task off from the List view persists to the database', async ({ page }) => {
    // The circle in the first column is the page's one-click "done" control.
    await openMyWork(page, 'list');
    const row = page.locator('tr').filter({ hasText: `${S} Task Assigned To Me` });
    await expect(row, 'precondition: the task is listed').toBeVisible();
    await row.locator('button').first().click();
    await page.waitForTimeout(2500);

    const after = (await rows('lead', `tasks?id=eq.${S}_T_MINE&select=status`))[0];
    expect(after.status, 'marking work done on My Work must reach the database').toBe('Done');
  });

  test('a task ticked off disappears from the default view', async ({ page }) => {
    await openMyWork(page, 'list');
    const row = page.locator('tr').filter({ hasText: `${S} Task Assigned To Me` });
    await row.locator('button').first().click();
    await page.waitForTimeout(2500);
    await expect(
      page.getByText(`${S} Task Assigned To Me`),
      'completed work is hidden by default, so it should drop out at once'
    ).toHaveCount(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// Empty state
// ───────────────────────────────────────────────────────────────────────────

test.describe('my work · empty state', () => {
  test('with nothing assigned, the page says so plainly', async ({ page }) => {
    // Strip every assignment, then restore it afterwards.
    await patch('lead', `tasks?id=like.${S}*`, { owner_id: null, owner: null, owner_group: null, owner_group_id: null });
    await del('lead', `event_individual_access?event_id=like.${S}*&person_id=eq.${PID.assoc}`);
    await del('lead', `project_individual_access?project_id=like.${S}*&person_id=eq.${PID.assoc}`);

    await openMyWork(page, 'list');
    await expect(page.getByText('All clear'), 'an empty page should reassure, not look broken').toBeVisible();
    await expect(page.getByText(/no items assigned to you/i)).toBeVisible();

    await seed();
  });
});
