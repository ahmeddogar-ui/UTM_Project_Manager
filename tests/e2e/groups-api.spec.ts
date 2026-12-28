import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { call, get, insert, patch, del, rpc, rows, isRlsRefusal, deletedCount, patchedCount, PID, NAME } from '../qa-rest';

/**
 * GROUPS — database and permission layer.
 *
 * Everything a group *is* lives here: two tables, four RLS policies each, a
 * handful of foreign keys, and the SECURITY DEFINER resolvers that turn a
 * group into actual access, notifications and calendar entries. The React
 * layer is a thin editor over this; if any of it is wrong, no amount of UI
 * testing will save it.
 *
 * Runs against PRODUCTION Supabase (there is no staging). Every row written
 * here is QA_G8_-prefixed and removed in afterAll. Nothing touches a row this
 * suite did not create.
 *
 * Identities (see tests/qa-rest.ts):
 *   lead  — team_lead. Passes is_team_lead(), so it can never prove a boundary,
 *           only arrange and observe.
 *   assoc — genuine associate. This is the identity that proves permissions.
 *   twin  — second associate sharing assoc's DISPLAY NAME. Present because a
 *           name does not identify a person (BUG-004) and group membership has
 *           historically been written by name.
 *   anon  — anon key, no session.
 */

// Not `serial`: these tests share a database but not state, and under serial a
// single failure skips everything after it — which hides results rather than
// reporting them. workers:1 + fullyParallel:false (playwright.config.ts) already
// makes execution sequential and deterministic.

const S = 'QA_G8';
const GRP = `${S}_GRP`;       // main fixture group
const GRP2 = `${S}_GRP2`;     // second group, for isolation checks
const SE = `${S}_SE`;         // small event the group is attached to
const SE2 = `${S}_SE2`;       // second event, for can_see = false
const PRJ = `${S}_PRJ`;       // project, for project_visibility cascade
const TASK = `${S}_TASK`;     // task owned by the group

/** Ids created ad hoc by individual tests; removed in afterAll. */
const strays: { table: string; id: string }[] = [];
const trackGroup = (id: string) => strays.push({ table: 'groups', id });

async function wipe() {
  // Order matters: children before parents, and tasks before groups because
  // tasks.owner_group_id deliberately has no ON DELETE action.
  await patch('lead', `tasks?owner_group_id=like.${S}*`, { owner_group: null, owner_group_id: null });
  await del('lead', `tasks?id=like.${S}*`);
  await del('lead', `event_visibility?group_id=like.${S}*`);
  await del('lead', `event_visibility?event_id=like.${S}*`);
  await del('lead', `project_visibility?group_id=like.${S}*`);
  await del('lead', `project_visibility?project_id=like.${S}*`);
  await del('lead', `event_individual_access?event_id=like.${S}*`);
  await del('lead', `project_individual_access?project_id=like.${S}*`);
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
  await del('lead', `small_events?id=like.${S}*`);
  await del('lead', `big_events?id=like.${S}*`);
  await del('lead', `projects?id=like.${S}*`);
  for (const s of strays) {
    await patch('lead', `tasks?owner_group_id=eq.${s.id}`, { owner_group: null, owner_group_id: null });
    await del('lead', `group_members?group_id=eq.${s.id}`);
    await del('lead', `${s.table}?id=eq.${s.id}`);
  }
  strays.length = 0;
}

/** Rebuild the canonical fixture set. Idempotent. */
async function seed() {
  await wipe();
  await insert('lead', 'groups', [
    { id: GRP, name: `${S} Events Team` },
    { id: GRP2, name: `${S} Other Team` },
  ]);
  await insert('lead', 'group_members', [
    { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc },
  ]);
  await insert('lead', 'small_events', [
    { id: SE, name: `${S} group-granted event` },
    { id: SE2, name: `${S} revoked-group event` },
  ]);
  await insert('lead', 'projects', [{ id: PRJ, name: `${S} group project` }]);
}

test.beforeAll(async () => {
  await seed();
});

test.afterAll(async () => {
  await wipe();
});

// ───────────────────────────────────────────────────────────────────────────
// 1. Permission matrix — who may manage groups
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · permission matrix', () => {
  test('anon cannot read groups', async () => {
    const r = await get('anon', 'groups?select=id');
    expect(Array.isArray(r.json) ? r.json.length : 0, 'the anon key must not enumerate groups').toBe(0);
  });

  test('anon cannot read group membership', async () => {
    const r = await get('anon', 'group_members?select=person_id');
    expect(Array.isArray(r.json) ? r.json.length : 0, 'the anon key must not enumerate who is in which group').toBe(0);
  });

  test('anon cannot create a group', async () => {
    const r = await insert('anon', 'groups', { id: `${S}_ANON`, name: 'anon should fail' });
    expect(r.ok, 'anon must not be able to create a group').toBe(false);
    const left = await rows('lead', `groups?id=eq.${S}_ANON&select=id`);
    expect(left.length, 'no group row may survive an anon insert').toBe(0);
  });

  test('an associate CAN read groups (grouping is not secret)', async () => {
    const r = await rows('assoc', `groups?id=eq.${GRP}&select=id,name`);
    expect(r.length, 'an associate should see group names').toBe(1);
  });

  test('an associate CAN read the membership of a group they are not in (BUG-022)', async () => {
    // assoc is a member of GRP but NOT of GRP2. Before 20260720000009 the RLS
    // policy hid membership from non-members, so the UI showed "0 members" and
    // the group looked empty to everyone outside it.
    await insert('lead', 'group_members', { group_id: GRP2, person_id: PID.twin, person_name: NAME.twin });
    const seen = await rows('assoc', `group_members?group_id=eq.${GRP2}&select=person_id`);
    expect(seen.length, 'a non-member must still be able to see who is in a group').toBe(1);
  });

  test('an associate cannot create a group', async () => {
    const r = await insert('assoc', 'groups', { id: `${S}_ASSOC`, name: 'associate should fail' });
    expect(isRlsRefusal(r), `expected an RLS refusal, got ${r.status} ${r.text}`).toBe(true);
    expect((await rows('lead', `groups?id=eq.${S}_ASSOC&select=id`)).length, 'no row may be created').toBe(0);
  });

  test('an associate cannot rename a group', async () => {
    // A refused UPDATE returns 200 with zero rows, not an error — so assert on
    // the row count actually affected, then re-read the name.
    const n = await patchedCount('assoc', `groups?id=eq.${GRP}`, { name: 'hijacked' });
    expect(n, 'an associate must not be able to rename a group').toBe(0);
    const after = await rows('lead', `groups?id=eq.${GRP}&select=name`);
    expect(after[0].name, 'the name must be unchanged').toBe(`${S} Events Team`);
  });

  test('an associate cannot delete a group', async () => {
    const n = await deletedCount('assoc', `groups?id=eq.${GRP2}`);
    expect(n, 'an associate must not be able to delete a group').toBe(0);
    expect((await rows('lead', `groups?id=eq.${GRP2}&select=id`)).length, 'the group must survive').toBe(1);
  });

  test('an associate cannot add themselves to a group', async () => {
    // The escalation that matters: group membership grants access, so a member
    // who can add themselves to a group can grant themselves that access.
    const r = await insert('assoc', 'group_members', { group_id: GRP2, person_id: PID.assoc, person_name: NAME.assoc });
    expect(isRlsRefusal(r), `expected an RLS refusal, got ${r.status} ${r.text}`).toBe(true);
    const left = await rows('lead', `group_members?group_id=eq.${GRP2}&person_id=eq.${PID.assoc}&select=person_id`);
    expect(left.length, 'an associate must not be able to grant themselves group access').toBe(0);
  });

  test('an associate cannot remove someone from a group', async () => {
    const n = await deletedCount('assoc', `group_members?group_id=eq.${GRP2}&person_id=eq.${PID.twin}`);
    expect(n, 'an associate must not be able to remove a member').toBe(0);
    expect(
      (await rows('lead', `group_members?group_id=eq.${GRP2}&person_id=eq.${PID.twin}`)).length,
      'the membership row must survive'
    ).toBe(1);
  });

  test('a team lead can create, rename and delete a group', async () => {
    const id = `${S}_CRUD`;
    trackGroup(id);
    const created = await insert('lead', 'groups', { id, name: `${S} crud` });
    expect(created.status, `create should succeed: ${created.text}`).toBe(201);

    const renamed = await patchedCount('lead', `groups?id=eq.${id}`, { name: `${S} crud renamed` });
    expect(renamed, 'rename should affect exactly one row').toBe(1);
    expect((await rows('lead', `groups?id=eq.${id}&select=name`))[0].name).toBe(`${S} crud renamed`);

    const removed = await deletedCount('lead', `groups?id=eq.${id}`);
    expect(removed, 'delete should affect exactly one row').toBe(1);
    expect((await rows('lead', `groups?id=eq.${id}`)).length, 'the group should be gone').toBe(0);
  });

  test('a team lead can add and remove members', async () => {
    const added = await insert('lead', 'group_members', { group_id: GRP, person_id: PID.twin, person_name: NAME.twin });
    expect(added.status, `add should succeed: ${added.text}`).toBe(201);
    const removed = await deletedCount('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.twin}`);
    expect(removed, 'remove should affect exactly one row').toBe(1);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 2. Identity generation (BUG-014)
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · id generation', () => {
  test('next_group_id() returns a G-NNN identifier', async () => {
    const r = await rpc('lead', 'next_group_id');
    expect(r.ok, `next_group_id should be callable: ${r.text}`).toBe(true);
    expect(String(r.json), 'id should be G- followed by zero-padded digits').toMatch(/^G-\d{3,}$/);
  });

  test('consecutive calls never collide (BUG-014: was group-${Date.now()})', async () => {
    const a = String((await rpc('lead', 'next_group_id')).json);
    const b = String((await rpc('lead', 'next_group_id')).json);
    const c = String((await rpc('lead', 'next_group_id')).json);
    expect(new Set([a, b, c]).size, `three calls must yield three ids, got ${a} ${b} ${c}`).toBe(3);
    const n = (s: string) => parseInt(s.slice(2), 10);
    expect(n(b), 'ids should increase monotonically').toBeGreaterThan(n(a));
    expect(n(c), 'ids should increase monotonically').toBeGreaterThan(n(b));
  });

  test('a generated id does not collide with an existing group', async () => {
    const id = String((await rpc('lead', 'next_group_id')).json);
    trackGroup(id);
    const r = await insert('lead', 'groups', { id, name: `${S} generated id` });
    expect(r.status, `a freshly generated id must be free to use: ${r.text}`).toBe(201);
    await del('lead', `groups?id=eq.${id}`);
  });

  test('the primary key rejects a duplicate id', async () => {
    const r = await insert('lead', 'groups', { id: GRP, name: 'duplicate' });
    expect(r.code, 'a duplicate group id must raise a unique violation').toBe('23505');
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 3. Membership integrity
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · membership integrity', () => {
  test('a member row without person_id is rejected (no ghost members)', async () => {
    // 20260716000011. A row with only a name renders in the UI as a member and
    // grants nothing at all — every resolver joins on person_id.
    const r = await insert('lead', 'group_members', { group_id: GRP, person_name: 'Nobody Real' });
    expect(r.code, 'person_id must be NOT NULL').toBe('23502');
  });

  test('the same person cannot be added to one group twice', async () => {
    const r = await insert('lead', 'group_members', { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc });
    expect(r.code, 'duplicate membership must be rejected (it doubles notification fan-out)').toBe('23505');
  });

  test('two DIFFERENT people who share a display name can both be members (BUG-004)', async () => {
    // The original schema had UNIQUE (group_id, person_name), which would make
    // this impossible — production has two people called "Alex Example".
    const r = await insert('lead', 'group_members', { group_id: GRP, person_id: PID.twin, person_name: NAME.twin });
    expect(r.status, `a same-named second person must be addable: ${r.text}`).toBe(201);

    const members = await rows('lead', `group_members?group_id=eq.${GRP}&select=person_id,person_name`);
    const names = new Set(members.map(m => m.person_name));
    expect(members.length, 'both people should be members').toBe(2);
    expect(names.size, 'and they should genuinely share one display name').toBe(1);

    await del('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.twin}`);
  });

  test('membership referencing a nonexistent person is rejected', async () => {
    const r = await insert('lead', 'group_members', { group_id: GRP, person_id: `${S}_NO_SUCH`, person_name: 'Ghost' });
    expect(r.code, 'person_id must be a real people row').toBe('23503');
  });

  test('membership referencing a nonexistent group is rejected', async () => {
    const r = await insert('lead', 'group_members', { group_id: `${S}_NO_SUCH_GRP`, person_id: PID.assoc, person_name: NAME.assoc });
    expect(r.code, 'group_id must be a real groups row').toBe('23503');
  });

  test('deleting a group removes its membership rows (cascade)', async () => {
    const id = `${S}_CASC`;
    trackGroup(id);
    await insert('lead', 'groups', { id, name: `${S} cascade` });
    await insert('lead', 'group_members', { group_id: id, person_id: PID.assoc, person_name: NAME.assoc });
    await del('lead', `groups?id=eq.${id}`);
    const left = await rows('lead', `group_members?group_id=eq.${id}&select=person_id`);
    expect(left.length, 'membership rows must not outlive their group').toBe(0);
  });

  test('removing one member leaves the others untouched', async () => {
    const id = `${S}_MULTI`;
    trackGroup(id);
    await insert('lead', 'groups', { id, name: `${S} multi` });
    await insert('lead', 'group_members', [
      { group_id: id, person_id: PID.assoc, person_name: NAME.assoc },
      { group_id: id, person_id: PID.twin, person_name: NAME.twin },
      { group_id: id, person_id: PID.lead, person_name: NAME.lead },
    ]);
    await del('lead', `group_members?group_id=eq.${id}&person_id=eq.${PID.twin}`);
    const left = await rows('lead', `group_members?group_id=eq.${id}&select=person_id`);
    expect(left.map(m => m.person_id).sort(), 'only the named member should go').toEqual([PID.assoc, PID.lead].sort());
    await del('lead', `groups?id=eq.${id}`);
  });

  test('the same person can belong to several groups at once', async () => {
    await insert('lead', 'group_members', { group_id: GRP2, person_id: PID.assoc, person_name: NAME.assoc });
    const memberships = await rows('lead', `group_members?person_id=eq.${PID.assoc}&group_id=like.${S}*&select=group_id`);
    expect(memberships.length, 'membership is per-group, not exclusive').toBeGreaterThanOrEqual(2);
    await del('lead', `group_members?group_id=eq.${GRP2}&person_id=eq.${PID.assoc}`);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 4. Name handling and input boundaries
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · name and input handling', () => {
  const roundTrip = async (label: string, name: string) => {
    const id = `${S}_N_${label}`;
    trackGroup(id);
    const r = await insert('lead', 'groups', { id, name });
    expect(r.status, `insert should succeed for ${label}: ${r.text}`).toBe(201);
    const back = await rows('lead', `groups?id=eq.${id}&select=name`);
    expect(back[0].name, `${label} should round-trip byte-for-byte`).toBe(name);
    await del('lead', `groups?id=eq.${id}`);
  };

  test('unicode, accents and emoji round-trip unchanged', async () => {
    await roundTrip('uni', 'Équipe Événements — 学生会 🎪🎯');
  });

  test('right-to-left text round-trips unchanged', async () => {
    await roundTrip('rtl', 'فريق الفعاليات');
  });

  test('quotes, backslashes and SQL-ish payloads are stored literally', async () => {
    await roundTrip('sql', `Robert'); DROP TABLE groups;-- "quoted" \\ backslash`);
  });

  test('tabs and newlines round-trip unchanged', async () => {
    await roundTrip('ws', 'Line one\tTabbed\nLine two');
  });

  test('a very long name (2000 chars) is accepted and not truncated', async () => {
    const id = `${S}_N_long`;
    trackGroup(id);
    const name = 'G'.repeat(2000);
    const r = await insert('lead', 'groups', { id, name });
    expect(r.status, `long names should be accepted (name is unbounded text): ${r.text}`).toBe(201);
    const back = await rows('lead', `groups?id=eq.${id}&select=name`);
    expect(back[0].name.length, 'the name must not be silently truncated').toBe(2000);
    await del('lead', `groups?id=eq.${id}`);
  });

  test('DOCUMENTED GAP: the database accepts a blank group name', async () => {
    // GroupDrawer disables the save button on an empty name, so the UI is the
    // only thing preventing this. Asserted as the current contract so that if a
    // CHECK is ever added, this test tells you the UI guard is now redundant.
    const id = `${S}_N_blank`;
    trackGroup(id);
    const r = await insert('lead', 'groups', { id, name: '' });
    expect(r.status, 'no CHECK constraint exists on groups.name').toBe(201);
    await del('lead', `groups?id=eq.${id}`);
  });

  test('DOCUMENTED GAP: two groups may share one name', async () => {
    // Nothing in the schema makes a group name unique. Two identically named
    // groups are indistinguishable in every picker in the app.
    const a = `${S}_N_dupa`, b = `${S}_N_dupb`;
    trackGroup(a); trackGroup(b);
    await insert('lead', 'groups', { id: a, name: `${S} Same Name` });
    const r = await insert('lead', 'groups', { id: b, name: `${S} Same Name` });
    expect(r.status, 'group names are not unique').toBe(201);
    await del('lead', `groups?id=in.(${a},${b})`);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 5. Access grants, cascades, and the deliberate non-cascade
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · access grants and deletion', () => {
  test('a group cannot be attached to one event twice', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    const dup = await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'owner', can_see: true });
    expect(dup.code, 'one group can hold only one relationship per event').toBe('23505');
    await del('lead', `event_visibility?event_id=eq.${SE}&group_id=eq.${GRP}`);
  });

  test('can_see defaults to false — a bare visibility row grants nothing', async () => {
    const r = await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator' });
    expect(r.json[0].can_see, 'the default must be deny').toBe(false);
    await del('lead', `event_visibility?event_id=eq.${SE}&group_id=eq.${GRP}`);
  });

  test('a group can be attached as an owner, not only a collaborator', async () => {
    const r = await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'owner', can_see: true });
    expect(r.status, `groups became ownable in 20260716000013: ${r.text}`).toBe(201);
    await del('lead', `event_visibility?event_id=eq.${SE}&group_id=eq.${GRP}`);
  });

  test('deleting a group removes its event access rows (cascade)', async () => {
    const id = `${S}_EVC`;
    trackGroup(id);
    await insert('lead', 'groups', { id, name: `${S} ev cascade` });
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: id, relationship: 'collaborator', can_see: true });
    await del('lead', `groups?id=eq.${id}`);
    const left = await rows('lead', `event_visibility?group_id=eq.${id}&select=event_id`);
    expect(left.length, 'orphan event grants must not survive the group').toBe(0);
  });

  test('deleting a group removes its project access rows (cascade added in 20260716000011)', async () => {
    const id = `${S}_PVC`;
    trackGroup(id);
    await insert('lead', 'groups', { id, name: `${S} pv cascade` });
    const made = await insert('lead', 'project_visibility', { project_id: PRJ, group_id: id, relationship: 'collaborator', can_see: true });
    expect(made.status, `project_visibility fixture should insert: ${made.text}`).toBe(201);
    await del('lead', `groups?id=eq.${id}`);
    const left = await rows('lead', `project_visibility?group_id=eq.${id}&select=project_id`);
    expect(left.length, 'project grants must not outlive the group either').toBe(0);
  });

  test('project_visibility rejects a nonexistent project', async () => {
    const r = await insert('lead', 'project_visibility', { project_id: `${S}_NO_PRJ`, group_id: GRP, relationship: 'collaborator', can_see: true });
    expect(r.code, 'project_id must reference a real project').toBe('23503');
  });

  test('deleting a group that OWNS a task is blocked by the database', async () => {
    // Deliberate: tasks.owner_group_id has no ON DELETE action, so a task
    // cannot silently lose its assignee. deleteGroup() must unassign first.
    await insert('lead', 'tasks', { id: TASK, task: `${S} group-owned task`, event_id: SE, owner_group_id: GRP, owner_group: `${S} Events Team`, status: 'Not started' });
    const r = await del('lead', `groups?id=eq.${GRP}`);
    expect(r.code, 'the FK must refuse, loudly, rather than orphan the task').toBe('23503');
    expect((await rows('lead', `groups?id=eq.${GRP}`)).length, 'the group must still exist').toBe(1);
  });

  test('the app order (unassign, then delete) succeeds and leaves the task intact', async () => {
    // Mirrors lib/store.tsx deleteGroup(): unassign owned tasks, drop members,
    // delete the group.
    const id = `${S}_DELSEQ`;
    trackGroup(id);
    await insert('lead', 'groups', { id, name: `${S} delete sequence` });
    await insert('lead', 'group_members', { group_id: id, person_id: PID.assoc, person_name: NAME.assoc });
    await insert('lead', 'tasks', { id: `${S}_DELSEQ_T`, task: `${S} orphan candidate`, event_id: SE, owner_group_id: id, owner_group: `${S} delete sequence`, status: 'Not started' });

    await patch('lead', `tasks?owner_group_id=eq.${id}`, { owner_group: null, owner_group_id: null });
    await del('lead', `group_members?group_id=eq.${id}`);
    const gone = await deletedCount('lead', `groups?id=eq.${id}`);
    expect(gone, 'the group should now delete cleanly').toBe(1);

    const task = await rows('lead', `tasks?id=eq.${S}_DELSEQ_T&select=id,owner_group_id,task`);
    expect(task.length, 'the task must survive its group').toBe(1);
    expect(task[0].owner_group_id, 'and be left unassigned rather than deleted').toBeNull();
    await del('lead', `tasks?id=eq.${S}_DELSEQ_T`);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 6. What a group actually grants — the functional core
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · access resolution (does membership actually grant anything)', () => {
  test.beforeEach(async () => {
    // Tasks are cleared too, and that is not incidental: *_select grants
    // visibility of an event to anyone holding a task on it, including via
    // is_in_group(owner_group_id). A leftover group-owned task therefore grants
    // event access by a completely different route and would quietly invalidate
    // every grant/revoke assertion below.
    await patch('lead', `tasks?event_id=in.(${SE},${SE2})`, { owner_group: null, owner_group_id: null });
    await del('lead', `tasks?event_id=in.(${SE},${SE2})`);
    await del('lead', `event_visibility?event_id=in.(${SE},${SE2})`);
    await del('lead', `event_individual_access?event_id=in.(${SE},${SE2})`);
    await del('lead', `group_members?group_id=eq.${GRP}`);
    await insert('lead', 'group_members', { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc });
  });

  test('an event with no grant at all is invisible to an associate (baseline)', async () => {
    const seen = await rows('assoc', `small_events?id=eq.${SE}&select=id`);
    expect(seen.length, 'without this baseline, every test below is meaningless').toBe(0);
  });

  test('a group collaborator grant makes the event visible to its members', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    const seen = await rows('assoc', `small_events?id=eq.${SE}&select=id`);
    expect(seen.length, 'a group member should see an event granted to their group').toBe(1);
  });

  test('a NON-member of the granted group still cannot see the event', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    const seen = await rows('twin', `small_events?id=eq.${SE}&select=id`);
    expect(seen.length, 'access must follow membership, not merely the existence of a grant').toBe(0);
  });

  test('can_see = false revokes access even though the row still exists (20260716000010)', async () => {
    await insert('lead', 'event_visibility', { event_id: SE2, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: false });
    const seen = await rows('assoc', `small_events?id=eq.${SE2}&select=id`);
    expect(seen.length, 'unchecking a group in the permission drawer must actually revoke').toBe(0);
  });

  test('flipping can_see back to true restores access', async () => {
    await insert('lead', 'event_visibility', { event_id: SE2, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: false });
    await patch('lead', `event_visibility?event_id=eq.${SE2}&group_id=eq.${GRP}`, { can_see: true });
    const seen = await rows('assoc', `small_events?id=eq.${SE2}&select=id`);
    expect(seen.length, 'the grant should be live, not cached').toBe(1);
  });

  test('a group COLLABORATOR cannot edit the event', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    const n = await patchedCount('assoc', `small_events?id=eq.${SE}`, { name: 'collaborator edit attempt' });
    expect(n, 'collaborator means read, not write').toBe(0);
    const name = (await rows('lead', `small_events?id=eq.${SE}&select=name`))[0].name;
    expect(name, 'the event name must be unchanged').toBe(`${S} group-granted event`);
  });

  test('a volunteer in an owning group still cannot edit the event (20260811000001)', async () => {
    // Since 20260811000001 the role decides before ownership does: a volunteer
    // (the `assoc` account) edits nothing but their own tasks, whatever they own.
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'owner', can_see: true });
    const n = await patchedCount('assoc', `small_events?id=eq.${SE}`, { status: 'In progress' });
    expect(n, 'group ownership must not lift a volunteer past their role').toBe(0);
    await patch('lead', `small_events?id=eq.${SE}`, { status: 'Not started' });
  });

  test('removing a member revokes their access immediately (membership is live, never snapshotted)', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    expect((await rows('assoc', `small_events?id=eq.${SE}&select=id`)).length, 'precondition: access granted').toBe(1);

    await del('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.assoc}`);
    const after = await rows('assoc', `small_events?id=eq.${SE}&select=id`);
    expect(after.length, 'leaving the group must revoke access with no cleanup step').toBe(0);
  });

  test('adding a member grants access immediately', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    expect((await rows('twin', `small_events?id=eq.${SE}&select=id`)).length, 'precondition: no access').toBe(0);

    await insert('lead', 'group_members', { group_id: GRP, person_id: PID.twin, person_name: NAME.twin });
    const after = await rows('twin', `small_events?id=eq.${SE}&select=id`);
    expect(after.length, 'joining a group should hand over its access at once').toBe(1);
    await del('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.twin}`);
  });

  test('deleting the group revokes access to everything it granted', async () => {
    const id = `${S}_REVOKE`;
    trackGroup(id);
    await insert('lead', 'groups', { id, name: `${S} revoke` });
    await insert('lead', 'group_members', { group_id: id, person_id: PID.assoc, person_name: NAME.assoc });
    await insert('lead', 'event_visibility', { event_id: SE2, event_type: 'small', group_id: id, relationship: 'collaborator', can_see: true });
    expect((await rows('assoc', `small_events?id=eq.${SE2}&select=id`)).length, 'precondition: access granted').toBe(1);

    await del('lead', `group_members?group_id=eq.${id}`);
    await del('lead', `groups?id=eq.${id}`);
    const after = await rows('assoc', `small_events?id=eq.${SE2}&select=id`);
    expect(after.length, 'deleting a group must take its access with it').toBe(0);
  });

  test('a task assigned to a group is visible to its members (20260716000009)', async () => {
    // Was the highest-severity pre-existing bug: owner_group_id appeared in NO
    // RLS policy, so a task assigned to a group was invisible to the people
    // meant to do it.
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    await del('lead', `tasks?id=eq.${TASK}`);
    await insert('lead', 'tasks', { id: TASK, task: `${S} group-assigned task`, event_id: SE, owner_group_id: GRP, owner_group: `${S} Events Team`, status: 'Not started' });

    const seen = await rows('assoc', `tasks?id=eq.${TASK}&select=id,task`);
    expect(seen.length, 'a group-assigned task must be visible to group members').toBe(1);
  });

  test('a task assigned to a group is editable by its members', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    await del('lead', `tasks?id=eq.${TASK}`);
    await insert('lead', 'tasks', { id: TASK, task: `${S} group-assigned task`, event_id: SE, owner_group_id: GRP, owner_group: `${S} Events Team`, status: 'Not started' });

    const n = await patchedCount('assoc', `tasks?id=eq.${TASK}`, { status: 'In progress' });
    expect(n, 'the people assigned the work must be able to mark it done').toBe(1);
  });

  test('a group-assigned task grants visibility of its parent event', async () => {
    // Discovered by this suite: with no event_visibility row at all, a member of
    // the group that owns a task on the event can still see the event. That is
    // the `tasks t ... is_in_group(t.owner_group_id)` branch of
    // small_events_select doing its job — you cannot do a task without seeing
    // what it belongs to. Locked down because it is a second, non-obvious path
    // to event access that a future policy rewrite could drop silently.
    await insert('lead', 'tasks', { id: TASK, task: `${S} lone group task`, event_id: SE, owner_group_id: GRP, owner_group: `${S} Events Team`, status: 'Not started' });
    const grants = await rows('lead', `event_visibility?event_id=eq.${SE}&select=group_id`);
    expect(grants.length, 'precondition: the event itself carries no group grant').toBe(0);

    const seen = await rows('assoc', `small_events?id=eq.${SE}&select=id`);
    expect(seen.length, 'holding a group-assigned task must reveal the parent event').toBe(1);
  });

  test('a task assigned to a group is NOT editable by a non-member', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    await del('lead', `tasks?id=eq.${TASK}`);
    await insert('lead', 'tasks', { id: TASK, task: `${S} group-assigned task`, event_id: SE, owner_group_id: GRP, owner_group: `${S} Events Team`, status: 'Not started' });

    const n = await patchedCount('twin', `tasks?id=eq.${TASK}`, { status: 'Done' });
    expect(n, 'group assignment must not leak write access to everyone').toBe(0);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 7. Groups as first-class collaborators: notifications and calendar
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · notification and calendar resolution', () => {
  test.beforeEach(async () => {
    // Tasks are cleared too, and that is not incidental: *_select grants
    // visibility of an event to anyone holding a task on it, including via
    // is_in_group(owner_group_id). A leftover group-owned task therefore grants
    // event access by a completely different route and would quietly invalidate
    // every grant/revoke assertion below.
    await patch('lead', `tasks?event_id=in.(${SE},${SE2})`, { owner_group: null, owner_group_id: null });
    await del('lead', `tasks?event_id=in.(${SE},${SE2})`);
    await del('lead', `event_visibility?event_id=in.(${SE},${SE2})`);
    await del('lead', `event_individual_access?event_id=in.(${SE},${SE2})`);
    await del('lead', `group_members?group_id=eq.${GRP}`);
    await insert('lead', 'group_members', { group_id: GRP, person_id: PID.assoc, person_name: NAME.assoc });
  });

  test('get_creation_recipients resolves a group to its individual members', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    const r = await rpc('lead', 'get_creation_recipients', { p_entity_type: 'small_event', p_entity_id: SE });
    const ids = (r.json || []).map((x: any) => x.person_id);
    expect(ids, 'a group collaborator must be notified exactly like a named person').toContain(PID.assoc);
  });

  test('every member of the group is resolved, not just the first', async () => {
    await insert('lead', 'group_members', { group_id: GRP, person_id: PID.twin, person_name: NAME.twin });
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    const r = await rpc('lead', 'get_creation_recipients', { p_entity_type: 'small_event', p_entity_id: SE });
    const ids = (r.json || []).map((x: any) => x.person_id);
    expect(ids, 'first member resolved').toContain(PID.assoc);
    expect(ids, 'second member resolved — two people sharing a name must both appear').toContain(PID.twin);
  });

  test('a can_see = false group is NOT notified', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: false });
    const r = await rpc('lead', 'get_creation_recipients', { p_entity_type: 'small_event', p_entity_id: SE });
    const ids = (r.json || []).map((x: any) => x.person_id);
    expect(ids, 'a revoked group must not receive notifications').not.toContain(PID.assoc);
  });

  test('a member removed from the group stops being a recipient', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    await del('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.assoc}`);
    const r = await rpc('lead', 'get_creation_recipients', { p_entity_type: 'small_event', p_entity_id: SE });
    const ids = (r.json || []).map((x: any) => x.person_id);
    expect(ids, 'recipients are resolved live from membership').not.toContain(PID.assoc);
  });

  test("a group-granted event appears in the member's calendar feed", async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    await patch('lead', `small_events?id=eq.${SE}`, { start_date: '2026-09-10', end_date: '2026-09-11' });

    const r = await rpc('assoc', 'my_calendar_feed');
    expect(r.ok, `my_calendar_feed should be callable by the signed-in person: ${r.text}`).toBe(true);
    // calendar_feed emits uid = '<kind-prefix><id>' and url_path; there is no
    // bare entity_id column.
    const uids = (r.json || []).map((x: any) => x.uid);
    expect(uids, 'group access must produce calendar entries, like individual access').toContain(`se-${SE}`);

    const entry = (r.json || []).find((x: any) => x.uid === `se-${SE}`);
    expect(entry.kind, 'the entry should be typed as a small event').toBe('small_event');
    expect(entry.title, 'and carry the event name, not a placeholder').toBe(`${S} group-granted event`);
    expect(entry.starts_on, 'with the date that was set on the event').toBe('2026-09-10');
    expect(entry.url_path, 'and a link back into the app').toBe(`/small-events/${SE}`);
  });

  test('a can_see = false group produces no calendar entry', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: false });
    await patch('lead', `small_events?id=eq.${SE}`, { start_date: '2026-09-10', end_date: '2026-09-11' });
    const r = await rpc('assoc', 'my_calendar_feed');
    const uids = (r.json || []).map((x: any) => x.uid);
    expect(uids, 'a revoked group must not leak into the calendar').not.toContain(`se-${SE}`);
  });

  test('a member removed from the group loses the calendar entry', async () => {
    await insert('lead', 'event_visibility', { event_id: SE, event_type: 'small', group_id: GRP, relationship: 'collaborator', can_see: true });
    await patch('lead', `small_events?id=eq.${SE}`, { start_date: '2026-09-10', end_date: '2026-09-11' });
    expect(
      ((await rpc('assoc', 'my_calendar_feed')).json || []).map((x: any) => x.uid),
      'precondition: the entry is present'
    ).toContain(`se-${SE}`);

    await del('lead', `group_members?group_id=eq.${GRP}&person_id=eq.${PID.assoc}`);
    const after = ((await rpc('assoc', 'my_calendar_feed')).json || []).map((x: any) => x.uid);
    expect(after, 'leaving the group must drop the calendar entry on the next fetch').not.toContain(`se-${SE}`);
  });
});

// ───────────────────────────────────────────────────────────────────────────
// 8. Revoked accounts
// ───────────────────────────────────────────────────────────────────────────

test.describe('groups · revoked accounts', () => {
  test('SECURITY: every RLS helper excludes revoked people', async () => {
    // Regression test for 20260801000003.
    //
    // current_person_id(), is_admin() and is_team_lead() used to resolve a
    // person by auth_user_id and read only `role` — never `status`. Revocation
    // was therefore enforced in exactly one place, middleware.ts, which guards
    // UI routes and nothing else: a revoked account with a live token could
    // still write through PostgREST (verified on 2026-08-01, before the fix).
    //
    // Asserted structurally as well as at runtime because the runtime half can
    // only run while an account is actually revoked, and only an admin can set
    // people.status.
    const sql = fs.readFileSync('supabase/migrations/20260801000003_revocation_is_a_real_boundary.sql', 'utf8');
    for (const fn of ['current_person_id()', 'is_admin()', 'is_team_lead()']) {
      const start = sql.indexOf(`function ${fn}`);
      expect(start, `${fn} should be redefined by the migration`).toBeGreaterThan(-1);
      const body = sql.slice(start, sql.indexOf('$$;', start));
      expect(body, `${fn} must exclude revoked people`).toContain("status <> 'revoked'");
    }
    // Pending is NOT excluded: middleware.ts treats pending as valid, and the
    // database has to agree with it.
    expect(sql, 'pending accounts must keep working').not.toContain("status = 'active'");
  });

  test('SECURITY: a revoked team lead cannot write groups through the API', async () => {
    // The runtime half. Skips unless the fixture is genuinely revoked — only an
    // admin can set people.status, so the suite cannot arrange this itself.
    const status = (await get('lead', `people?id=eq.${PID.lead}&select=status`)).json[0].status;
    test.skip(status !== 'revoked', `QA lead is currently '${status}'; this proof needs an admin to revoke it`);

    const id = `${S}_REVOKED_WRITE`;
    trackGroup(id);
    const created = await insert('lead', 'groups', { id, name: `${S} written by a revoked account` });
    expect(isRlsRefusal(created), `a revoked account must be refused, got ${created.status} ${created.text}`).toBe(true);
    expect((await rows('lead', `groups?id=eq.${id}&select=id`)).length, 'and no row may survive').toBe(0);
  });
});
