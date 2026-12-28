import { test, expect } from '@playwright/test';
import { qa } from '../qa-env';

/**
 * The shared demo accounts (supabase/seed.sql) are locked by
 * 20261228000001_demo_account_lock.sql once a demo_lock row exists.
 *
 * These calls use the service role, which bypasses row-level security, so a
 * refusal here can only come from the lock itself, not from a missing
 * permission. Skipped on a database without the demo data.
 */

const ADMIN = 'admin.demo@example.org';
const MESSAGE = 'This is a shared demo account';

const headers = {
  apikey: qa.SERVICE_ROLE,
  Authorization: `Bearer ${qa.SERVICE_ROLE}`,
  'Content-Type': 'application/json',
  Prefer: 'return=representation',
};
const rest = (path: string, init: RequestInit = {}) =>
  fetch(`${qa.SUPABASE_URL}/rest/v1/${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });

async function demoAdmin(): Promise<{ id: string; auth_user_id: string; name: string } | undefined> {
  const res = await rest(`people?email=eq.${encodeURIComponent(ADMIN)}&select=id,auth_user_id,name`);
  return (await res.json())[0];
}

test.describe('demo account lock', () => {
  test.beforeAll(async () => {
    test.skip(!(await demoAdmin()), 'no demo data on this database (supabase/seed.sql not loaded)');
  });

  for (const [field, value] of [
    ['name', 'Renamed by a visitor'],
    ['role', 'volunteer'],
    ['status', 'revoked'],
    ['email', 'someone@example.org'],
  ] as const) {
    test(`refuses to change a demo account's ${field}`, async () => {
      const admin = (await demoAdmin())!;
      const res = await rest(`people?id=eq.${admin.id}`, { method: 'PATCH', body: JSON.stringify({ [field]: value }) });
      expect(res.status).toBe(403);
      expect((await res.json()).message).toContain(MESSAGE);
      expect((await demoAdmin())!.name).toBe(admin.name);
    });
  }

  test('refuses to delete a demo account', async () => {
    const admin = (await demoAdmin())!;
    const res = await rest(`people?id=eq.${admin.id}`, { method: 'DELETE' });
    expect(res.status).toBe(403);
    expect(await demoAdmin()).toBeTruthy();
  });

  test("refuses to change a demo login's password", async () => {
    const admin = (await demoAdmin())!;
    const res = await fetch(`${qa.SUPABASE_URL}/auth/v1/admin/users/${admin.auth_user_id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ password: 'a-new-password-123' }),
    });
    expect(res.ok).toBe(false);

    const signIn = await fetch(`${qa.SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: qa.ANON, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: ADMIN, password: 'demo-password' }),
    });
    expect(signIn.status).toBe(200);
  });

  test('still allows changing a member who is not a demo account', async () => {
    const res = await rest(`people?email=eq.hannah.weiss%40example.org`, {
      method: 'PATCH',
      body: JSON.stringify({ role: 'editor' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toHaveLength(1);
  });
});
