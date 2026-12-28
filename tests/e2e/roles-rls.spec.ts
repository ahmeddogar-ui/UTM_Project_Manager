import { test, expect } from '@playwright/test';
import fs from 'node:fs';

/**
 * RLS verification for the four-role system (20260811000001) and the marketing
 * link tables (20260812000001).
 *
 * ── Why this file refuses to run by default ─────────────────────────────────
 *
 * Every other spec in this suite points at whatever `tests/.qa-env.json` names,
 * and that file currently names the PRODUCTION project. These tests write rows,
 * flip roles and attempt deletions on purpose -- that is the only way to prove a
 * policy holds -- so running them against production would corrupt live data
 * while claiming to validate it.
 *
 * They therefore require an explicit, separate target:
 *
 *   TEST_SUPABASE_URL   the isolated project / branch
 *   TEST_ANON_KEY       its anon key
 *   TEST_SERVICE_ROLE   its service-role key (fixtures need to bypass RLS)
 *
 * and they hard-fail if that URL matches the one in .qa-env.json. Skipping is
 * deliberate: a green run against no database would be a lie, and a red one
 * would train people to ignore it.
 */

const TEST_URL = process.env.TEST_SUPABASE_URL ?? '';
const ANON = process.env.TEST_ANON_KEY ?? '';
const SERVICE = process.env.TEST_SERVICE_ROLE ?? '';

function productionUrl(): string | null {
  try {
    return JSON.parse(fs.readFileSync('tests/.qa-env.json', 'utf8')).SUPABASE_URL ?? null;
  } catch {
    return null;
  }
}

const configured = Boolean(TEST_URL && ANON && SERVICE);

test.beforeAll(() => {
  if (!configured) return;
  const prod = productionUrl();
  // The guard that makes the rest of this file safe to write.
  expect(
    TEST_URL,
    'TEST_SUPABASE_URL points at the project in tests/.qa-env.json. These tests mutate data; give them an isolated database.',
  ).not.toBe(prod);
});

test.describe('four-role RLS', () => {
  test.skip(!configured, 'Set TEST_SUPABASE_URL / TEST_ANON_KEY / TEST_SERVICE_ROLE to an isolated database.');

  const rest = (path: string, token: string, init: RequestInit = {}) =>
    fetch(`${TEST_URL}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: ANON,
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Prefer: 'return=representation',
        ...(init.headers ?? {}),
      },
    });

  const signIn = async (email: string, password: string) => {
    const r = await fetch(`${TEST_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const body = await r.json();
    expect(body.access_token, `sign-in failed for ${email}: ${JSON.stringify(body)}`).toBeTruthy();
    return body.access_token as string;
  };

  // ── The role ladder itself ────────────────────────────────────────────────

  test('the check constraint accepts the four roles and rejects team_lead', async () => {
    for (const role of ['admin', 'editor', 'associate', 'volunteer']) {
      const r = await rest(`people?id=eq.__probe_${role}`, SERVICE, {
        method: 'POST',
        body: JSON.stringify({ id: `__probe_${role}`, name: `probe ${role}`, email: `probe.${role}@example.test`, role, status: 'active' }),
      });
      expect(r.status, `role '${role}' should be accepted`).toBeLessThan(300);
    }
    const legacy = await rest('people', SERVICE, {
      method: 'POST',
      body: JSON.stringify({ id: '__probe_legacy', name: 'probe legacy', email: 'probe.legacy@example.test', role: 'team_lead', status: 'active' }),
    });
    expect(legacy.status, "'team_lead' must no longer be a legal role").toBeGreaterThanOrEqual(400);

    await rest('people?id=like.__probe_*', SERVICE, { method: 'DELETE' });
  });

  // ── Personal tasks: the privacy claim ─────────────────────────────────────

  test('a personal task is invisible to everyone but its owner, admins included', async () => {
    const owner = await signIn(process.env.TEST_VOLUNTEER_EMAIL!, process.env.TEST_PASSWORD!);
    const admin = await signIn(process.env.TEST_ADMIN_EMAIL!, process.env.TEST_PASSWORD!);

    const created = await rest('tasks', owner, {
      method: 'POST',
      body: JSON.stringify({ id: `T_RLS_${Date.now()}`, task: 'private probe', status: 'Not started' }),
    });
    expect(created.status, 'every role may keep a private list').toBeLessThan(300);
    const [task] = await created.json();

    const mine = await rest(`tasks?id=eq.${task.id}`, owner).then(r => r.json());
    expect(mine, 'the owner sees their own personal task').toHaveLength(1);

    const theirs = await rest(`tasks?id=eq.${task.id}`, admin).then(r => r.json());
    expect(theirs, 'an admin must NOT see somebody else\'s personal task').toHaveLength(0);

    await rest(`tasks?id=eq.${task.id}`, SERVICE, { method: 'DELETE' });
  });

  // ── Deleting is editors-only ──────────────────────────────────────────────

  test('an associate cannot delete an event they own', async () => {
    const associate = await signIn(process.env.TEST_ASSOCIATE_EMAIL!, process.env.TEST_PASSWORD!);
    const id = `SE_RLS_${Date.now()}`;

    const made = await rest('small_events', associate, {
      method: 'POST',
      body: JSON.stringify({ id, name: 'delete probe', status: 'Not started', priority: 'Medium' }),
    });
    expect(made.status, 'associates may create events').toBeLessThan(300);

    // Soft delete is the path the UI takes, and can_delete_entity is its gate.
    const rpc = await fetch(`${TEST_URL}/rest/v1/rpc/soft_delete_entity`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${associate}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_type: 'small_event', p_id: id }),
    });
    expect(rpc.status, 'an associate must be refused the delete').toBeGreaterThanOrEqual(400);

    // Still there, and still theirs.
    const rows = await rest(`small_events?id=eq.${id}`, associate).then(r => r.json());
    expect(rows, 'the refused delete must not have removed anything').toHaveLength(1);

    await rest(`small_events?id=eq.${id}`, SERVICE, { method: 'DELETE' });
  });

  test('a volunteer cannot create an event even when org-wide reads are open', async () => {
    const volunteer = await signIn(process.env.TEST_VOLUNTEER_EMAIL!, process.env.TEST_PASSWORD!);
    const r = await rest('small_events', volunteer, {
      method: 'POST',
      body: JSON.stringify({ id: `SE_VOL_${Date.now()}`, name: 'should fail', status: 'Not started', priority: 'Medium' }),
    });
    // RLS refuses an insert outright rather than writing zero rows.
    expect(r.status, 'volunteers originate nothing').toBeGreaterThanOrEqual(400);
  });

  // ── Marketing links follow the entity ─────────────────────────────────────

  test('a marketing link is unreadable by someone who cannot see the entity', async () => {
    const admin = await signIn(process.env.TEST_ADMIN_EMAIL!, process.env.TEST_PASSWORD!);
    const volunteer = await signIn(process.env.TEST_VOLUNTEER_EMAIL!, process.env.TEST_PASSWORD!);
    const eventId = `BE_LINK_${Date.now()}`;

    await rest('big_events', SERVICE, {
      method: 'POST',
      body: JSON.stringify({ id: eventId, name: 'link probe', status: 'Not started', priority: 'Medium' }),
    });
    const made = await rest('entity_marketing_requests', admin, {
      method: 'POST',
      body: JSON.stringify({ entity_type: 'big_event', entity_id: eventId, request_id: 'REQ-PROBE', linked_by: process.env.TEST_ADMIN_PERSON_ID }),
    });
    expect(made.status).toBeLessThan(300);

    const seen = await rest(`entity_marketing_requests?entity_id=eq.${eventId}`, volunteer).then(r => r.json());
    expect(seen, 'a volunteer with no grant on the event sees no link for it').toHaveLength(0);

    await rest(`entity_marketing_requests?entity_id=eq.${eventId}`, SERVICE, { method: 'DELETE' });
    await rest(`big_events?id=eq.${eventId}`, SERVICE, { method: 'DELETE' });
  });

  // ── move_project_item ─────────────────────────────────────────────────────

  test('move_project_item refuses a cycle', async () => {
    const admin = await signIn(process.env.TEST_ADMIN_EMAIL!, process.env.TEST_PASSWORD!);
    const parentId = process.env.TEST_SUBPROJECT_ID;
    test.skip(!parentId, 'needs a seeded subproject id');

    const r = await fetch(`${TEST_URL}/rest/v1/rpc/move_project_item`, {
      method: 'POST',
      headers: { apikey: ANON, Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_item_id: parentId, p_new_parent_item_id: parentId, p_new_root_project_id: null }),
    });
    expect(r.status, 'moving an item inside itself must raise, not corrupt the tree').toBeGreaterThanOrEqual(400);
  });
});
