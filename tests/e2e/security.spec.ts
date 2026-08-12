import { test, expect, request } from '@playwright/test';
import fs from 'node:fs';

/**
 * Data-exposure regressions, driven straight at PostgREST — no browser.
 *
 * These use the ANON key only, with no session. The anon key is public by
 * design (it ships in the client bundle), so anything reachable here is
 * reachable by anyone on the internet who opens devtools.
 */

const URL_ = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const ANON = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const anonGet = async (path: string) => {
  const ctx = await request.newContext();
  const res = await ctx.get(`${URL_}/rest/v1/${path}`, { headers: { apikey: ANON } });
  const body = await res.json().catch(() => null);
  await ctx.dispose();
  return { status: res.status(), body };
};

test.describe('BUG-001 — tables with RLS disabled are world-readable', () => {
  /**
   * Migration leftovers `tasks_due_date_backup` (20260712000001) and
   * `event_individual_access_backup_000014` (20260716000014) were created
   * without RLS and carry the default anon/authenticated grants, so they are
   * fully exposed. The second one contains the whole event access graph:
   * event_id, person_id, person_name, relationship.
   */
  for (const table of ['tasks_due_date_backup', 'event_individual_access_backup_000014']) {
    test(`${table} is not readable without authentication`, async () => {
      const { body } = await anonGet(`${table}?select=*`);
      const rows = Array.isArray(body) ? body.length : 0;
      expect(
        rows,
        `${table} returned ${rows} rows to an unauthenticated caller. ` +
          `Fix: ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY; ` +
          `or drop the table if the backup is no longer needed.`
      ).toBe(0);
    });
  }

  test('unauthenticated INSERT into tasks_due_date_backup is rejected', async () => {
    const ctx = await request.newContext();
    const res = await ctx.post(`${URL_}/rest/v1/tasks_due_date_backup`, {
      headers: { apikey: ANON, 'Content-Type': 'application/json' },
      data: [{ task_id: 'QA_ANON_PROBE_20260719', due_date: 'x' }],
    });
    const status = res.status();
    // Clean up if the write unexpectedly succeeded, so the probe leaves no trace.
    if (status < 300) {
      await ctx.delete(`${URL_}/rest/v1/tasks_due_date_backup?task_id=eq.QA_ANON_PROBE_20260719`, {
        headers: { apikey: ANON },
      });
    }
    await ctx.dispose();
    expect(status, 'an unauthenticated caller was able to INSERT into production').toBeGreaterThanOrEqual(400);
  });
});

test.describe('RLS controls that are working (guard against regression)', () => {
  for (const table of ['people', 'tasks', 'big_events', 'small_events', 'projects', 'groups']) {
    test(`${table} is not readable without authentication`, async () => {
      const { body } = await anonGet(`${table}?select=*`);
      const rows = Array.isArray(body) ? body.length : 0;
      expect(rows, `${table} leaked ${rows} rows to anon`).toBe(0);
    });
  }
});
