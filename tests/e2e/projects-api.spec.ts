import { test, expect } from '@playwright/test';
import { get, insert, patch, del, rpc, rows, isRlsRefusal, deletedCount, patchedCount, PID, NAME } from '../qa-rest';

/**
 * PROJECTS AND SUBPROJECTS — database and permission layer.
 *
 * TESTING_LOG.md calls projects "a real gap": both pages load, and essentially
 * nothing else was ever exercised. They are also the most structurally complex
 * entity in the app — a project owns a tree of project_items, each of which may
 * be a subproject holding more items and tasks, with owners attachable at the
 * project level (people or groups) AND at the individual item level.
 *
 * Runs against PRODUCTION. Every row is QA_P8_-prefixed and removed in afterAll.
 * See tests/qa-rest.ts for what each identity proves.
 */

const S = 'QA_P8';
const PRJ = `${S}_PRJ`;        // main fixture project
const PRJ2 = `${S}_PRJ2`;      // second project, for cross-tree checks
const GRP = `${S}_GRP`;        // group used for group-granted access

/** project_items ids are uuids, so they are collected rather than named. */
const madeItems: string[] = [];

async function wipe() {
  // Soft-deleted rows must be restored before they can be removed: every
  // *_delete policy is written over live rows, so a DELETE simply does not see
  // a row whose deleted_at is set. Skipping this leaves QA residue in
  // production that no later run can clear, and makes soft-delete tests fail on
  // their second run with a stale batch id rather than a real defect.
  const trash = (await rpc('lead', 'get_my_recently_deleted')).json || [];
  for (const t of trash) {
    if (String(t.entity_id).startsWith(S)) {
      await rpc('lead', 'restore_deleted_batch', { p_batch: t.batch });
    }
  }

  await del('lead', `tasks?id=like.${S}*`);
  await del('lead', `tasks?project_id=like.${S}*`);
  await del('lead', `project_item_owners?item_id=in.(${madeItems.join(',') || '00000000-0000-0000-0000-000000000000'})`);
  await del('lead', `project_items?root_project_id=like.${S}*`);
  await del('lead', `project_visibility?project_id=like.${S}*`);
  await del('lead', `project_individual_access?project_id=like.${S}*`);
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
  await del('lead', `projects?id=like.${S}*`);
  madeItems.length = 0;
}

/** Create a project_item and remember it for teardown. */
async function makeItem(fields: Record<string, unknown>) {
  const r = await insert('lead', 'project_items', {
    root_project_id: PRJ,
    parent_item_id: null,
    item_type: 'subproject',
    name: `${S} item`,
    ...fields,
  });
  const id = r.json?.[0]?.id;
  if (id) madeItems.push(id);
  return { r, id };
}

const itemsOf = (projectId: string) =>
  rows('lead', `project_items?root_project_id=eq.${projectId}&select=id,name,item_type,parent_item_id,deleted_at,deleted_batch`);

test.beforeAll(async () => {
  await wipe();
  await insert('lead', 'projects', [
    { id: PRJ, name: `${S} Main Project` },
    { id: PRJ2, name: `${S} Other Project` },
  ]);
  await insert('lead', 'groups', { id: GRP, name: `${S} Project Group` });
  await insert('lead', 'group_members', { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc });
});

test.afterAll(async () => {
  await wipe();
});

// ───────────────────────────────────────────────────────────────────────────
// 1. Permission matrix
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · permission matrix', () => {
  test('anon cannot read projects', async () => {
    expect((await rows('anon', 'projects?select=id')).length, 'the anon key must not enumerate projects').toBe(0);
  });

  test('anon cannot read project items', async () => {
    expect((await rows('anon', 'project_items?select=id')).length, 'nor the work inside them').toBe(0);
  });

  test('anon cannot create a project', async () => {
    const r = await insert('anon', 'projects', { id: `${S}_ANON`, name: 'anon' });
    expect(r.ok, 'anon must not write').toBe(false);
    expect((await rows('lead', `projects?id=eq.${S}_ANON&select=id`)).length).toBe(0);
  });

  test('an associate with no grant cannot see the project (baseline)', async () => {
    const seen = await rows('assoc', `projects?id=eq.${PRJ}&select=id`);
    expect(seen.length, 'without this baseline every access test below is meaningless').toBe(0);
  });

  test('an associate cannot create a project', async () => {
    const r = await insert('assoc', 'projects', { id: `${S}_ASSOC`, name: 'associate' });
    expect(isRlsRefusal(r), `expected an RLS refusal, got ${r.status} ${r.text}`).toBe(true);
  });

  test('an associate cannot create a project item', async () => {
    const r = await insert('assoc', 'project_items', { root_project_id: PRJ, item_type: 'task', name: 'associate item' });
    expect(isRlsRefusal(r), `expected an RLS refusal, got ${r.status} ${r.text}`).toBe(true);
  });

  test('an associate cannot delete a project', async () => {
    const n = await deletedCount('assoc', `projects?id=eq.${PRJ2}`);
    expect(n, 'an associate must not be able to delete a project').toBe(0);
    expect((await rows('lead', `projects?id=eq.${PRJ2}&select=id`)).length, 'it must survive').toBe(1);
  });

  test('a team lead can create, rename and delete a project', async () => {
    const id = `${S}_CRUD`;
    const created = await insert('lead', 'projects', { id, name: `${S} crud` });
    expect(created.status, `create should succeed: ${created.text}`).toBe(201);
    expect(await patchedCount('lead', `projects?id=eq.${id}`, { name: `${S} crud renamed` }), 'rename one row').toBe(1);
    expect(await deletedCount('lead', `projects?id=eq.${id}`), 'delete one row').toBe(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 2. Id generation (BUG-001)
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · id generation', () => {
  test('next_project_id() returns a P-NNN identifier', async () => {
    const r = await rpc('lead', 'next_project_id');
    expect(r.ok, `next_project_id should be callable: ${r.text}`).toBe(true);
    expect(String(r.json)).toMatch(/^P-\d{3,}$/);
  });

  test('consecutive calls never collide (BUG-001: was a count-based id)', async () => {
    const a = String((await rpc('lead', 'next_project_id')).json);
    const b = String((await rpc('lead', 'next_project_id')).json);
    expect(a, `two calls must not return the same id (${a})`).not.toBe(b);
    expect(parseInt(b.slice(2), 10), 'and should increase').toBeGreaterThan(parseInt(a.slice(2), 10));
  });

  test('the primary key rejects a duplicate project id', async () => {
    const r = await insert('lead', 'projects', { id: PRJ, name: 'duplicate' });
    expect(r.code, 'a duplicate id must raise a unique violation').toBe('23505');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 3. The subproject tree
// ───────────────────────────────────────────────────────────────────────────

test.describe('subprojects · tree integrity', () => {
  test('a subproject can hold an item, and an item can hold a nested subproject', async () => {
    const { id: sub } = await makeItem({ name: `${S} sub`, item_type: 'subproject' });
    const { r: child } = await makeItem({ name: `${S} child`, item_type: 'task', parent_item_id: sub });
    expect(child.status, `a child item should attach to its subproject: ${child.text}`).toBe(201);

    const { r: nested } = await makeItem({ name: `${S} nested sub`, item_type: 'subproject', parent_item_id: sub });
    expect(nested.status, 'subprojects should nest arbitrarily deep').toBe(201);
  });

  test('an item cannot be its own parent', async () => {
    const { id } = await makeItem({ name: `${S} self parent` });
    const r = await patch('lead', `project_items?id=eq.${id}`, { parent_item_id: id });
    expect(r.code, 'the cycle trigger must reject a self-parent').toBe('P0001');
    expect(r.message).toContain('cannot be its own parent');
  });

  test('a two-node parent cycle is rejected (BUG-006)', async () => {
    const { id: a } = await makeItem({ name: `${S} cycle A` });
    const { id: b } = await makeItem({ name: `${S} cycle B`, parent_item_id: a });
    const r = await patch('lead', `project_items?id=eq.${a}`, { parent_item_id: b });
    expect(r.code, 'A -> B -> A would make the tree renderer spin forever').toBe('P0001');
  });

  test('a three-node parent cycle is rejected', async () => {
    const { id: a } = await makeItem({ name: `${S} deep A` });
    const { id: b } = await makeItem({ name: `${S} deep B`, parent_item_id: a });
    const { id: c } = await makeItem({ name: `${S} deep C`, parent_item_id: b });
    const r = await patch('lead', `project_items?id=eq.${a}`, { parent_item_id: c });
    expect(r.code, 'the trigger walks the whole ancestor chain, not just one hop').toBe('P0001');
  });

  test('a parent that does not exist is rejected', async () => {
    const { r } = await makeItem({ name: `${S} bad parent`, parent_item_id: '00000000-0000-0000-0000-000000000000' });
    expect(r.code, 'parent_item_id must reference a real item').toBe('23503');
  });

  test('an item must belong to a project that exists', async () => {
    // Fixed in 20260801000002. project_visibility.group_id had exactly this
    // hole and it was closed in 20260716000011; root_project_id was never given
    // the same treatment. An item whose project is absent is unreachable from
    // every page in the app and invisible to every cleanup path.
    const r = await insert('lead', 'project_items', {
      root_project_id: `${S}_NO_SUCH_PROJECT`,
      item_type: 'task',
      name: `${S} orphan by root`,
    });
    if (r.status === 201) madeItems.push(r.json[0].id);
    await del('lead', `project_items?root_project_id=eq.${S}_NO_SUCH_PROJECT`);
    expect(r.code, 'root_project_id should reference a real project').toBe('23503');
  });

  test('deleting a project takes its items with it', async () => {
    // The ON DELETE CASCADE added in 20260801000002. Note this is the HARD
    // delete path; the normal one is soft delete, which never reaches the FK.
    const id = `${S}_ORPHANER`;
    await insert('lead', 'projects', { id, name: `${S} orphaner` });
    const child = await insert('lead', 'project_items', { root_project_id: id, item_type: 'task', name: `${S} soon orphaned` });
    if (child.status === 201) madeItems.push(child.json[0].id);

    await del('lead', `projects?id=eq.${id}`);
    const left = await rows('lead', `project_items?root_project_id=eq.${id}&select=id`);
    await del('lead', `project_items?root_project_id=eq.${id}`);
    expect(left.length, 'a hard-deleted project must not strand its items').toBe(0);
  });

  test('item_type only accepts values the app can render', async () => {
    // CHECK added in 20260801000002. lib/store.tsx casts item_type to
    // 'task' | 'subproject'; anything else renders as neither — not a row in
    // the item list, not a subproject node.
    const { r, id } = await makeItem({ name: `${S} bad type`, item_type: 'nonsense' });
    if (id) await del('lead', `project_items?id=eq.${id}`);
    expect(r.code, 'an unrenderable item_type should be rejected').toBe('23514');
  });

  test('an item may be parented to an item in a DIFFERENT project', async () => {
    // Documented rather than asserted as a bug: root_project_id and
    // parent_item_id are independent columns and nothing ties them together.
    // The tree renderer groups by root_project_id, so such a row appears under
    // one project while its parent lives in another.
    const other = await insert('lead', 'project_items', { root_project_id: PRJ2, item_type: 'subproject', name: `${S} foreign parent` });
    if (other.status === 201) madeItems.push(other.json[0].id);
    const { r } = await makeItem({ name: `${S} cross-project child`, parent_item_id: other.json[0].id });
    expect(r.status, 'currently permitted — recorded so the behaviour is a decision, not a surprise').toBe(201);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 4. Constraints
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · constraints', () => {
  test('a project rejects an invalid status', async () => {
    const r = await insert('lead', 'projects', { id: `${S}_BADST`, name: 'x', status: 'Nonsense' });
    expect(r.code, 'projects_status_valid must hold').toBe('23514');
  });

  test('an item rejects an invalid status', async () => {
    const { r } = await makeItem({ name: `${S} bad status`, status: 'Nonsense' });
    expect(r.code, 'project_items_status_valid must hold').toBe('23514');
  });

  test('an item rejects an invalid priority', async () => {
    const { r } = await makeItem({ name: `${S} bad priority`, priority: 'Urgent' });
    expect(r.code, 'project_items_priority_valid must hold').toBe('23514');
  });

  test('an item rejects a non-date due_date (real date type since 20260720000008)', async () => {
    const { r } = await makeItem({ name: `${S} bad date`, due_date: '31/12/2026' });
    expect(r.status, `DD/MM/YYYY must not be storable: ${r.text}`).toBeGreaterThanOrEqual(400);
  });

  test('an item accepts a valid ISO due_date', async () => {
    const { r } = await makeItem({ name: `${S} good date`, due_date: '2026-12-31' });
    expect(r.status, `ISO dates are the only accepted form: ${r.text}`).toBe(201);
    expect(r.json[0].due_date).toBe('2026-12-31');
  });

  test('every status the UI offers is accepted', async () => {
    for (const status of ['Not started', 'In progress', 'Done', 'Blocked', 'N/A']) {
      const { r, id } = await makeItem({ name: `${S} status ${status}`, status });
      expect(r.status, `the UI offers "${status}" so the database must accept it: ${r.text}`).toBe(201);
      if (id) await del('lead', `project_items?id=eq.${id}`);
    }
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 5. Access resolution
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · access resolution', () => {
  test.beforeEach(async () => {
    await del('lead', `project_individual_access?project_id=eq.${PRJ}`);
    await del('lead', `project_visibility?project_id=eq.${PRJ}`);
  });

  test('an individual collaborator can see the project', async () => {
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' });
    expect((await rows('assoc', `projects?id=eq.${PRJ}&select=id`)).length, 'a named collaborator should see it').toBe(1);
  });

  test('a collaborator cannot edit the project', async () => {
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' });
    const n = await patchedCount('assoc', `projects?id=eq.${PRJ}`, { name: 'collaborator rename' });
    expect(n, 'collaborator means read, not write').toBe(0);
  });

  test('a volunteer named as owner still cannot edit the project', async () => {
    // Since 20260811000001 the role decides before ownership does: a volunteer
    // (the `assoc` account) edits nothing but their own tasks, whatever they own.
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'owner' });
    const n = await patchedCount('assoc', `projects?id=eq.${PRJ}`, { current_milestone: `${S} owner edit` });
    expect(n, 'ownership must not lift a volunteer past their role').toBe(0);
    await patch('lead', `projects?id=eq.${PRJ}`, { current_milestone: '' });
  });

  test('a group collaborator grant reaches the group’s members', async () => {
    await insert('lead', 'project_visibility', { project_id: PRJ, group_id: GRP, relationship: 'collaborator', can_see: true });
    expect((await rows('assoc', `projects?id=eq.${PRJ}&select=id`)).length, 'group access must work on projects too').toBe(1);
  });

  test('can_see = false on a project group revokes access', async () => {
    await insert('lead', 'project_visibility', { project_id: PRJ, group_id: GRP, relationship: 'collaborator', can_see: false });
    expect((await rows('assoc', `projects?id=eq.${PRJ}&select=id`)).length, 'unchecking must actually revoke').toBe(0);
  });

  test('a volunteer in an owning group still cannot edit the project', async () => {
    // Since 20260811000001 the role decides before ownership does: a volunteer
    // (the `assoc` account) edits nothing but their own tasks, whatever they own.
    await insert('lead', 'project_visibility', { project_id: PRJ, group_id: GRP, relationship: 'owner', can_see: true });
    const n = await patchedCount('assoc', `projects?id=eq.${PRJ}`, { current_milestone: `${S} group owner edit` });
    expect(n, 'group ownership must not lift a volunteer past their role').toBe(0);
    await patch('lead', `projects?id=eq.${PRJ}`, { current_milestone: '' });
  });

  test('project items are visible to anyone who can see the project', async () => {
    const { id } = await makeItem({ name: `${S} visible item`, item_type: 'task' });
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' });
    const seen = await rows('assoc', `project_items?id=eq.${id}&select=id`);
    expect(seen.length, 'a collaborator must be able to read the work inside the project').toBe(1);
  });

  test('BY DESIGN: a plain collaborator cannot update a project item', async () => {
    // This is the "project item status is not persisting" report from the
    // original bug log. It is the policy behaving as designed — a collaborator
    // edits only what is assigned to them — not a write bug. Pinned so the
    // question stays a product one.
    const { id } = await makeItem({ name: `${S} collaborator target`, item_type: 'task' });
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' });
    const n = await patchedCount('assoc', `project_items?id=eq.${id}`, { status: 'Done' });
    expect(n, 'a collaborator is denied project_items_update by design').toBe(0);
  });

  test('a volunteer who owns the project still cannot update its items', async () => {
    // Since 20260811000001 the role decides before ownership does: a volunteer
    // (the `assoc` account) edits nothing but their own tasks, whatever they own.
    const { id } = await makeItem({ name: `${S} owner target`, item_type: 'task' });
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'owner' });
    const n = await patchedCount('assoc', `project_items?id=eq.${id}`, { status: 'Done' });
    expect(n, 'project_items_update starts with not is_volunteer()').toBe(0);
  });

  test('a volunteer assigned a project item still cannot update it', async () => {
    // Since 20260811000001 the role decides before ownership does: a volunteer
    // (the `assoc` account) edits nothing but their own tasks, whatever they own.
    const { id } = await makeItem({ name: `${S} item-owned`, item_type: 'task' });
    await insert('lead', 'project_item_owners', { item_id: id, person_id: PID.assoc, person_name: NAME.assoc });
    await insert('lead', 'project_individual_access', { project_id: PRJ, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' });
    const n = await patchedCount('assoc', `project_items?id=eq.${id}`, { status: 'In progress' });
    expect(n, 'project_items_update starts with not is_volunteer()').toBe(0);
  });

  test('a non-member cannot update an item assigned to someone else', async () => {
    const { id } = await makeItem({ name: `${S} someone elses item`, item_type: 'task' });
    await insert('lead', 'project_item_owners', { item_id: id, person_id: PID.assoc, person_name: NAME.assoc });
    const n = await patchedCount('twin', `project_items?id=eq.${id}`, { status: 'Done' });
    expect(n, 'item assignment must not leak write access').toBe(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 6. Soft delete and restore
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · soft delete and restore', () => {
  test('deleting a project sweeps its items and tasks into one batch', async () => {
    const id = `${S}_SD`;
    await insert('lead', 'projects', { id, name: `${S} soft delete` });
    const item = await insert('lead', 'project_items', { root_project_id: id, item_type: 'subproject', name: `${S} sd item` });
    madeItems.push(item.json[0].id);
    await insert('lead', 'tasks', { id: `${S}_SD_T`, task: `${S} sd task`, project_id: id, status: 'Not started' });

    const batch = (await rpc('lead', 'soft_delete_entity', { p_type: 'project', p_id: id })).json;
    expect(batch, 'the delete should return a batch id').toBeTruthy();

    // A soft-deleted row is hidden by its own SELECT policy — from everyone,
    // including whoever deleted it. get_my_recently_deleted() is the only read
    // path, which is exactly what /recently-deleted uses.
    const trash = (await rpc('lead', 'get_my_recently_deleted')).json || [];
    const entry = trash.find((t: any) => t.entity_id === id);
    expect(entry, 'the project should appear in the deleter’s trash').toBeTruthy();
    expect(entry.entity_type, 'typed as a project').toBe('project');
    expect(entry.batch, 'under the batch the delete returned').toBe(batch);
    expect(Number(entry.child_count), 'with its item and its task counted as children').toBeGreaterThanOrEqual(2);

    expect((await rows('lead', `projects?id=eq.${id}&select=id`)).length, 'and drop out of the normal read path').toBe(0);

    const restored = await rpc('lead', 'restore_deleted_batch', { p_batch: batch });
    expect(restored.json, 'the batch should restore').toBe(true);
    expect((await rows('lead', `projects?id=eq.${id}&select=deleted_at`))[0].deleted_at, 'project back').toBeNull();
    expect((await rows('lead', `project_items?id=eq.${item.json[0].id}&select=deleted_at`))[0].deleted_at, 'items back').toBeNull();
    expect((await rows('lead', `tasks?id=eq.${S}_SD_T&select=deleted_at`))[0].deleted_at, 'tasks back').toBeNull();

    await del('lead', `tasks?id=eq.${S}_SD_T`);
    await del('lead', `project_items?root_project_id=eq.${id}`);
    await del('lead', `projects?id=eq.${id}`);
  });

  // A soft-deleted row cannot be read back: every *_select policy filters
  // `deleted_at is null`, so the row vanishes from PostgREST entirely — even
  // for the person who deleted it. Observing a soft delete therefore means
  // watching the row DISAPPEAR from the live listing and APPEAR in the trash,
  // never reading its deleted_at.
  const isLive = async (table: string, id: string) =>
    (await rows('lead', `${table}?id=eq.${id}&select=id`)).length === 1;

  const trashFor = async (batch: string) =>
    ((await rpc('lead', 'get_my_recently_deleted')).json || []).find((t: any) => t.batch === batch);

  test('a subproject can be deleted at all', async () => {
    // Regression test for the defect fixed in 20260801000001. The branch ended
    // with `where parent_project_item_id = p_id`; p_id is text and
    // 20260720000005 retyped that column to uuid, so Postgres raised
    // 42883 "operator does not exist: uuid = text", the statement aborted, and
    // NOTHING was deleted — not the subproject, not its tasks. Same trap
    // 20260716000007 fixed in rearm_reminder_on_date_change.
    const { id: sub } = await makeItem({ name: `${S} deletable sub`, item_type: 'subproject' });
    expect(await isLive('project_items', sub), 'precondition: the subproject exists').toBe(true);

    const r = await rpc('lead', 'soft_delete_entity', { p_type: 'subproject', p_id: sub });
    expect(r.ok, `deleting a subproject should succeed: ${r.text}`).toBe(true);
    expect(String(r.json), 'and return a batch id').toMatch(/^[0-9a-f-]{36}$/);

    expect(await isLive('project_items', sub), 'the subproject should drop out of the live listing').toBe(false);
    const entry = await trashFor(String(r.json));
    expect(entry, 'and appear in the deleter’s trash').toBeTruthy();
    expect(entry.entity_type, 'typed as a subproject').toBe('subproject');

    // Restorable, which also proves it was soft-deleted rather than destroyed.
    expect((await rpc('lead', 'restore_deleted_batch', { p_batch: r.json })).json, 'the batch should restore').toBe(true);
    expect(await isLive('project_items', sub), 'and the subproject should come back').toBe(true);
  });

  test('a subproject id that is not a uuid fails with a readable message', async () => {
    const r = await rpc('lead', 'soft_delete_entity', { p_type: 'subproject', p_id: 'not-a-uuid' });
    expect(r.ok, 'a bad id should be rejected').toBe(false);
    expect(r.message ?? r.text, 'and say so in words, not as a raw cast error').toContain('must be a uuid');
  });

  test('deleting a subproject takes the tasks nested under it', async () => {
    const { id: sub } = await makeItem({ name: `${S} sub with tasks`, item_type: 'subproject' });
    await insert('lead', 'tasks', { id: `${S}_SUB_T`, task: `${S} nested task`, project_id: PRJ, parent_project_item_id: sub, status: 'Not started' });

    expect(await isLive('tasks', `${S}_SUB_T`), 'precondition: the task is live').toBe(true);

    const batch = (await rpc('lead', 'soft_delete_entity', { p_type: 'subproject', p_id: sub })).json;
    expect(await isLive('tasks', `${S}_SUB_T`), 'a task under a deleted subproject must go with it').toBe(false);

    await rpc('lead', 'restore_deleted_batch', { p_batch: batch });
    expect(await isLive('tasks', `${S}_SUB_T`), 'and come back with it, in the same batch').toBe(true);
    await del('lead', `tasks?id=eq.${S}_SUB_T`);
  });

  test('deleting a subproject takes the items nested under it', async () => {
    // The second defect fixed in 20260801000001: even with the uuid comparison
    // repaired, the branch swept project_items by id and tasks by parent but
    // never the child project_items whose parent_item_id is the subproject.
    const { id: sub } = await makeItem({ name: `${S} parent sub`, item_type: 'subproject' });
    const { id: child } = await makeItem({ name: `${S} stranded child`, item_type: 'task', parent_item_id: sub });

    expect(await isLive('project_items', child), 'precondition: the child is live').toBe(true);

    const batch = (await rpc('lead', 'soft_delete_entity', { p_type: 'subproject', p_id: sub })).json;
    expect(await isLive('project_items', child), 'child items must not survive their deleted subproject').toBe(false);

    await rpc('lead', 'restore_deleted_batch', { p_batch: batch });
    expect(await isLive('project_items', child), 'and must return with it').toBe(true);
  });

  test('deleting a subproject sweeps the WHOLE subtree into one batch', async () => {
    // Three levels plus a task at the bottom: the recursive walk has to reach
    // all of it, and everything must land in one batch so restore brings the
    // subtree back together rather than in pieces.
    const { id: top } = await makeItem({ name: `${S} depth top`, item_type: 'subproject' });
    const { id: mid } = await makeItem({ name: `${S} depth mid`, item_type: 'subproject', parent_item_id: top });
    const { id: leaf } = await makeItem({ name: `${S} depth leaf`, item_type: 'task', parent_item_id: mid });
    await insert('lead', 'tasks', { id: `${S}_DEEP_T`, task: `${S} deep task`, project_id: PRJ, parent_project_item_id: mid, status: 'Not started' });

    const batch = (await rpc('lead', 'soft_delete_entity', { p_type: 'subproject', p_id: top })).json;
    expect(batch, 'the delete should return a batch id').toBeTruthy();

    for (const [label, id] of [['top', top], ['middle', mid], ['leaf', leaf]] as const) {
      expect(await isLive('project_items', id), `the ${label} item should have been swept`).toBe(false);
    }
    expect(await isLive('tasks', `${S}_DEEP_T`), 'a task nested two levels down should be swept too').toBe(false);

    // One batch, not four: the trash shows a single entry with the rest as
    // children, which is what makes it restorable as one thing.
    const entry = await trashFor(String(batch));
    expect(entry, 'the whole subtree should appear as ONE trash entry').toBeTruthy();
    expect(Number(entry.child_count), 'with the other three rows counted as its children').toBe(3);

    // And it must all come back together.
    expect((await rpc('lead', 'restore_deleted_batch', { p_batch: batch })).json, 'the batch should restore').toBe(true);
    for (const [label, id] of [['top', top], ['middle', mid], ['leaf', leaf]] as const) {
      expect(await isLive('project_items', id), `${label} restored`).toBe(true);
    }
    expect(await isLive('tasks', `${S}_DEEP_T`), 'and the nested task restored').toBe(true);
    await del('lead', `tasks?id=eq.${S}_DEEP_T`);
  });

  test('a soft-deleted project is hidden from someone who could otherwise see it', async () => {
    const id = `${S}_HIDDEN`;
    await insert('lead', 'projects', { id, name: `${S} hidden` });
    await insert('lead', 'project_individual_access', { project_id: id, person_id: PID.assoc, person_name: NAME.assoc, relationship: 'collaborator' });
    expect((await rows('assoc', `projects?id=eq.${id}&select=id`)).length, 'precondition: visible').toBe(1);

    await rpc('lead', 'soft_delete_entity', { p_type: 'project', p_id: id });
    expect((await rows('assoc', `projects?id=eq.${id}&select=id`)).length, 'deleted projects must drop out of view').toBe(0);

    await del('lead', `project_individual_access?project_id=eq.${id}`);
    await del('lead', `projects?id=eq.${id}`);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 7. Tasks under projects
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · tasks', () => {
  test('a task pointing at a nonexistent project is rejected (BUG-005)', async () => {
    const r = await insert('lead', 'tasks', { id: `${S}_BADP`, task: 'x', project_id: `${S}_NO_SUCH`, status: 'Not started' });
    expect(r.code, 'tasks.project_id gained a foreign key in 20260720000005').toBe('23503');
  });

  test('a task pointing at a nonexistent event is rejected', async () => {
    const r = await insert('lead', 'tasks', { id: `${S}_BADE`, task: 'x', event_id: `${S}_NO_SUCH`, status: 'Not started' });
    expect(r.status, `event_id is guarded by trigger, not FK: ${r.text}`).toBeGreaterThanOrEqual(400);
  });

  test('a task under a project item is accepted', async () => {
    const { id } = await makeItem({ name: `${S} task host`, item_type: 'subproject' });
    const r = await insert('lead', 'tasks', { id: `${S}_ITEMT`, task: `${S} item task`, project_id: PRJ, parent_project_item_id: id, status: 'Not started' });
    expect(r.status, `a task should attach to a subproject: ${r.text}`).toBe(201);
    await del('lead', `tasks?id=eq.${S}_ITEMT`);
  });

  test('DOCUMENTED: a task with no parent at all is allowed', async () => {
    // The integrity work validates a parent IF one is named; it does not
    // require one. addTask() always supplies a parent, so this is only
    // reachable through the API.
    const r = await insert('lead', 'tasks', { id: `${S}_NOPARENT`, task: `${S} parentless`, status: 'Not started' });
    expect(r.status, 'no constraint requires a parent').toBe(201);
    await del('lead', `tasks?id=eq.${S}_NOPARENT`);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 8. Names and input boundaries
// ───────────────────────────────────────────────────────────────────────────

test.describe('projects · name and input handling', () => {
  test('unicode, emoji and RTL names round-trip on a project', async () => {
    const name = 'Projet Événement 🎪 مشروع 学生会';
    const id = `${S}_UNI`;
    await insert('lead', 'projects', { id, name });
    expect((await rows('lead', `projects?id=eq.${id}&select=name`))[0].name, 'stored byte-for-byte').toBe(name);
    await del('lead', `projects?id=eq.${id}`);
  });

  test('a SQL-ish item name is stored literally', async () => {
    const name = `Robert'); DROP TABLE project_items;--`;
    const { r, id } = await makeItem({ name });
    expect(r.json[0].name, 'stored as text, never executed').toBe(name);
    if (id) await del('lead', `project_items?id=eq.${id}`);
  });

  test('a 2000-character item name is not truncated', async () => {
    const name = 'P'.repeat(2000);
    const { r, id } = await makeItem({ name });
    expect(r.json[0].name.length, 'name is unbounded text').toBe(2000);
    if (id) await del('lead', `project_items?id=eq.${id}`);
  });

  test('DOCUMENTED GAP: the database accepts a blank project name', async () => {
    const id = `${S}_BLANK`;
    const r = await insert('lead', 'projects', { id, name: '' });
    expect(r.status, 'no CHECK exists; the drawer is the only guard').toBe(201);
    await del('lead', `projects?id=eq.${id}`);
  });
});
