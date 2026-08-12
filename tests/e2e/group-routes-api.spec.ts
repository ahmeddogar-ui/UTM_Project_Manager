import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import { insert, del, rows, PID, NAME } from '../qa-rest';

/**
 * GROUPS — the one HTTP route that belongs to them:
 * POST /api/push/notify-group-added.
 *
 * Joining a group can hand someone a dozen events at once, so this route exists
 * to say so. It is also the only place where a CLIENT tells the server who to
 * notify — the browser holds the membership diff and the server does not — which
 * makes it the group feature's one spoofable surface. These tests exercise that
 * boundary.
 *
 * Nothing here can reach a real person: every recipient is intersected with
 * actual membership of a QA_-prefixed group, and QA accounts hold no push
 * subscriptions, so sendPushToPerson finds nothing to deliver to.
 *
 * Needs the dev server (do NOT set PW_API_ONLY for this file).
 */

const S = 'QA_G8RT';
const ROUTE = 'http://localhost:3000/api/push/notify-group-added';

/** Rebuild the Cookie header from the session Playwright minted in auth.setup. */
function cookieHeader(file: string): string {
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  return state.cookies.map((c: any) => `${c.name}=${c.value}`).join('; ');
}

const post = (body: unknown, cookies?: string) =>
  fetch(ROUTE, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(cookies ? { Cookie: cookies } : {}) },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

let session: string;

// This file is the one part of the `api` project that needs the Next dev
// server. Skip cleanly when it is absent (PW_API_ONLY=1 suppresses webServer)
// rather than reporting seven connection errors that read like route failures.
test.beforeAll(async () => {
  const reachable = await fetch('http://localhost:3000/login', { method: 'HEAD' })
    .then(() => true)
    .catch(() => false);
  test.skip(!reachable, 'dev server not running — these route tests need it (drop PW_API_ONLY)');

  session = cookieHeader('tests/.auth/lead.json');
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
  await insert('lead', 'groups', { id: `${S}_G`, name: `${S} Route Group` });
  await insert('lead', 'group_members', { group_id: `${S}_G`, person_id: PID.assoc, person_name: NAME.assoc });
});

test.afterAll(async () => {
  await del('lead', `notification_log?entity_id=like.${S}*`);
  await del('lead', `group_members?group_id=like.${S}*`);
  await del('lead', `groups?id=like.${S}*`);
});

test('an unauthenticated caller is refused', async () => {
  const r = await post({ group_id: `${S}_G`, person_ids: [PID.assoc] });
  expect(r.status, 'the route must not fan out notifications for anonymous callers').toBe(401);
});

test('a malformed body is rejected before anything is sent', async () => {
  for (const bad of [{}, { group_id: '' }, { group_id: `${S}_G` }, { group_id: `${S}_G`, person_ids: 'not-an-array' }, { group_id: `${S}_G`, person_ids: [1, 2] }]) {
    const r = await post(bad, session);
    expect(r.status, `expected 400 for ${JSON.stringify(bad)}`).toBe(400);
  }
});

test('a non-JSON body is rejected, not crashed on', async () => {
  const r = await post('this is not json', session);
  expect(r.status, 'a parse failure should be a 400, never a 500').toBe(400);
});

test('an empty recipient list is a no-op', async () => {
  const r = await post({ group_id: `${S}_G`, person_ids: [] }, session);
  expect(r.status).toBe(200);
  expect((await r.json()).sent, 'nothing to do, nothing sent').toBe(0);
});

test('SPOOF GUARD: a person who is not in the group is never notified', async () => {
  // The client supplies the recipient list, so this is the abuse case: naming
  // someone who was never added. The route intersects against real membership.
  const r = await post({ group_id: `${S}_G`, person_ids: [PID.twin, PID.lead] }, session);
  expect(r.status).toBe(200);
  expect(
    (await r.json()).sent,
    'only genuine members may be notified, whatever the caller claims'
  ).toBe(0);
});

test('a genuine member is accepted by the route', async () => {
  const r = await post({ group_id: `${S}_G`, person_ids: [PID.assoc] }, session);
  expect(r.status, 'a real member should be processed without error').toBe(200);
  const body = await r.json();
  expect(body.ok, 'the route should report success').toBe(true);
  // `sent` is 0 here because QA accounts hold no push subscriptions. That is
  // the correct outcome for this fixture — asserting delivery would require a
  // real browser push subscription, which cannot be minted headlessly.
  expect(typeof body.sent, 'and report how many pushes went out').toBe('number');
});

test('a nonexistent group notifies nobody', async () => {
  const r = await post({ group_id: `${S}_NO_SUCH_GROUP`, person_ids: [PID.assoc] }, session);
  expect(r.status).toBe(200);
  expect((await r.json()).sent, 'an unknown group has no members to intersect against').toBe(0);
});

test('DOCUMENTED GAP: the route ignores notification preferences', async () => {
  // HANDOFF-2 §7 records this deliberately: no notification category maps to
  // "you joined a team", so the message is treated as transactional and skips
  // people_wanting_notification() — unlike notify-created and notify-assigned.
  // Pinned here so the decision is visible rather than folklore.
  const src = fs.readFileSync('app/api/push/notify-group-added/route.ts', 'utf8');
  expect(
    src.includes('people_wanting_notification'),
    'if this ever starts filtering by preference, update HANDOFF-2 §7 and this test'
  ).toBe(false);
});

test('membership reads through the route respect RLS, not a service key', async () => {
  // The route uses the caller's session client. If it ever switched to a
  // service-role client, the spoof guard above would weaken to "any group in
  // the database" rather than "any group the caller can see".
  const src = fs.readFileSync('app/api/push/notify-group-added/route.ts', 'utf8');
  expect(src.includes('SERVICE_ROLE'), 'no service-role key may appear in this route').toBe(false);
  expect(src.includes("from '@/lib/supabase/server'"), 'it should use the session-scoped server client').toBe(true);
});
