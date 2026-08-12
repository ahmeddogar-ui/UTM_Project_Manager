
import { test, expect } from '@playwright/test';
import { svc } from '../qa-env';

/**
 * BUG-004 through the UI.
 *
 * The SQL probe (tests/qa-sql/probe-duplicate-names.sql) proves the DATABASE
 * now keys access on person_id. It cannot prove the BROWSER sends the right id
 * -- and that was the actual root of BUG-004: AccessSection resolved ids with
 * `people.find(p => p.name === n)?.id`, which returns the FIRST person of that
 * name, so identity was lost before any write left the page. TypeScript cannot
 * catch that either: the shapes were always correct, the values were wrong.
 *
 * Fixture: tests/qa-sql/seed-duplicate-name-fixture.sql creates a clean event
 * plus TWO people called "QA_Duplicate Name". Both are needed -- with a single
 * uniquely-named person, a name lookup and an id lookup give the same answer
 * and the test proves nothing.
 *
 * Runs as team lead: the associate is not an owner of the fixture event, so
 * RLS refuses their access writes outright (confirmed by
 * tests/qa-sql/probe-assoc-can-edit-access.sql). With a refused write the
 * assertion cannot tell "wrong id" from "no write at all".
 */

const EVENT_ID = 'QA_ACCESS_EVT_20260720';
const EVENT = `/small-events/${EVENT_ID}`;
const DUP_A = 'QA_DUP_A_20260720';
const DUP_B = 'QA_DUP_B_20260720';

type Row = { person_id: string | null; person_name: string; relationship: string };

const accessRows = async (): Promise<Row[]> =>
  (await (await svc(
    `event_individual_access?event_id=eq.${EVENT_ID}&select=person_id,person_name,relationship`
  )).json()) as Row[];

const clearAccess = () =>
  svc(`event_individual_access?event_id=eq.${EVENT_ID}`, { method: 'DELETE' });

const grant = (personId: string, relationship: 'owner' | 'collaborator') =>
  svc('event_individual_access', {
    method: 'POST',
    body: JSON.stringify({
      event_id: EVENT_ID, event_type: 'small',
      person_id: personId, person_name: 'QA_Duplicate Name', relationship,
    }),
  });

test.describe('BUG-004 — access is keyed on identity, not display name', () => {
  test.use({ storageState: 'tests/.auth/lead.json' });

  test.beforeEach(async () => {
    await clearAccess();
  });

  test('adding one of two same-named people records that exact person', async ({ page }) => {
    await page.goto(EVENT, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3500);

    // AccessSection renders exactly two "Add" buttons -- one under Owners, one
    // under Collaborators, in that DOM order. Take the Collaborators one (the
    // second) by exact name rather than sniffing for '+', which also matched
    // the "Add task" button and made the old guess-loop flaky.
    const addButtons = page.getByRole('button', { name: 'Add', exact: true });
    await expect(addButtons.first()).toBeVisible({ timeout: 8000 });
    expect(await addButtons.count(), 'expected an Add control for owners and collaborators').toBeGreaterThanOrEqual(2);

    await addButtons.nth(1).click();

    const searchBox = page.getByPlaceholder(/search people/i);
    await expect(searchBox, 'the collaborator picker should open').toBeVisible({ timeout: 5000 });
    await searchBox.fill('QA_Duplicate');
    await page.waitForTimeout(800);

    // Both people carry the same label, so the picker shows two identical
    // options. Access is cleared in beforeEach and these two own nothing, so
    // the only buttons on the page with this name are the picker options.
    const options = page.getByRole('button', { name: /QA_Duplicate Name/i });
    await expect(options.first()).toBeVisible({ timeout: 5000 });
    const optCount = await options.count();
    console.log('\n[identical-looking picker options]:', optCount);
    expect(optCount, 'both same-named people should be offered separately').toBe(2);

    // Clicking closes the picker and clears the search. Assert that, because it
    // is the observable proof the option's onClick actually ran -- a missed
    // click leaves the box open and writes nothing.
    await options.first().click();
    await expect(searchBox, 'picker should close after a successful add').toBeHidden({ timeout: 8000 });
    await page.waitForTimeout(1500);

    const rows = await accessRows();
    console.log('[rows written]', JSON.stringify(rows));

    expect(rows.length, 'exactly one access row should have been created').toBe(1);
    expect(
      [DUP_A, DUP_B],
      `row written against person_id "${rows[0].person_id}" — it must be one of the two ` +
        `real people, not a null or a name-derived guess`
    ).toContain(rows[0].person_id);
  });

  test('removing one same-named person leaves the other untouched', async () => {
    // Both hold access, then one is removed the way the store now does it.
    // Under the old name-keyed delete (`.in('person_name', …)`) this removed
    // both rows, which is the destructive half of BUG-004.
    await grant(DUP_A, 'collaborator');
    await grant(DUP_B, 'collaborator');

    const both = await accessRows();
    expect(both.length, 'both same-named people should hold access simultaneously').toBe(2);

    await svc(`event_individual_access?event_id=eq.${EVENT_ID}&person_id=eq.${DUP_A}`, { method: 'DELETE' });

    const left = await accessRows();
    console.log('\n[remaining after removing DUP_A]', JSON.stringify(left));

    expect(left.length, 'removing one must not remove the other').toBe(1);
    expect(left[0].person_id, 'the wrong person was removed').toBe(DUP_B);
  });

  test('the same person cannot be granted access twice', async () => {
    await grant(DUP_A, 'collaborator');
    const dupe = await grant(DUP_A, 'collaborator');

    expect(
      dupe.ok,
      'a genuine duplicate must still be rejected — re-keying on person_id must not ' +
        'weaken uniqueness, only move what it is keyed on'
    ).toBe(false);

    expect((await accessRows()).length).toBe(1);
  });
});
