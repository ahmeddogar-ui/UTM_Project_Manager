import { test, expect } from '@playwright/test';

/**
 * AUTH ROUTING — where each entry point sends you.
 *
 * The OAuth round-trip itself cannot be scripted (that is Google's consent
 * screen), but everything either side of it can be, and that is where the
 * "click sign in twice" bug lived: `/` was a CLIENT component that pushed to
 * /login from a useEffect, so an already-signed-in person watched the login
 * page paint before middleware bounced them onward. A click landing in that
 * window raced the redirect and looked like a dead button. manifest.json's
 * start_url was `/`, so the installed app did it on every launch.
 *
 * These tests assert the thing that actually mattered: a signed-in caller must
 * NEVER be shown the login page, and the decision must arrive in the first
 * response rather than after a render.
 *
 * Runs under the `associate` project, so the browser context carries a real
 * session. The signed-out cases clear it explicitly.
 */

test.describe('auth routing · signed in', () => {
  test('the root sends a signed-in person straight to their work', async ({ page }) => {
    const response = await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/big-events/);

    // The redirect chain must not have gone through the login page at all.
    const chain: string[] = [];
    for (let r = response?.request().redirectedFrom(); r; r = r.redirectedFrom()) {
      chain.push(r.url());
    }
    expect(chain.some(u => u.includes('/login')), `redirect chain: ${chain.join(' → ')}`).toBe(false);
  });

  test('the root never renders the login page, even for an instant', async ({ page }) => {
    // The old client-side push painted /login before redirecting. If that ever
    // comes back, the sign-in button will exist at some point during load.
    let sawLoginButton = false;
    page.on('domcontentloaded', async () => {
      const count = await page.getByRole('button', { name: /sign in with google/i }).count().catch(() => 0);
      if (count > 0) sawLoginButton = true;
    });

    await page.goto('/', { waitUntil: 'networkidle' });
    expect(sawLoginButton, 'a signed-in person must never see the sign-in button').toBe(false);
  });

  test('visiting /login while signed in bounces to the app', async ({ page }) => {
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/big-events/);
  });

  test('the PWA start_url opens the app, not the login page', async ({ page }) => {
    // manifest.json start_url used to be "/", which is what made the installed
    // app flash the login page on every launch.
    const manifest = await page.request.get('/manifest.json');
    const json = await manifest.json();
    expect(json.start_url, 'the installed app should open on real content').toBe('/big-events');
    expect(json.scope, 'an explicit scope keeps OAuth navigations inside the app').toBe('/');
  });
});

test.describe('auth routing · signed out', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('the root sends a signed-out visitor to the login page', async ({ page }) => {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('button', { name: /sign in with google/i })).toBeVisible();
  });

  test('a protected page sends a signed-out visitor to the login page', async ({ page }) => {
    await page.goto('/my-work', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login/);
  });

  test('the login page explains a failed sign-in instead of looking untouched', async ({ page }) => {
    // /auth/callback redirects here with ?error=… . Before this, a refused
    // sign-in produced a page identical to a fresh one, which is what makes
    // "I clicked sign in and nothing happened" impossible to act on.
    await page.goto('/login?error=auth_failed', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toContainText(/couldn’t verify that sign-in/i);
  });

  test('an unknown error code still says something', async ({ page }) => {
    await page.goto('/login?error=something_unmapped', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('alert')).toContainText(/sign-in failed/i);
  });

  test('the callback refuses a request with no code', async ({ page }) => {
    const r = await page.goto('/auth/callback', { waitUntil: 'domcontentloaded' });
    await expect(page, 'no code means no session — back to login, explained').toHaveURL(/\/login\?error=missing_code/);
    expect(r?.status()).toBeLessThan(400);
  });

  test('the callback passes a Google error through instead of swallowing it', async ({ page }) => {
    // A cancelled consent, or an embedded webview Google refuses to serve.
    await page.goto('/auth/callback?error=access_denied', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login\?error=access_denied/);
    await expect(page.getByRole('alert')).toContainText(/cancelled/i);
  });

  test('a bad code fails closed, without a session', async ({ page }) => {
    await page.goto('/auth/callback?code=not-a-real-code', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(/\/login\?error=auth_failed/);

    // And must not have left a half-authenticated session behind.
    const cookies = await page.context().cookies();
    const authCookie = cookies.find(c => c.name.includes('auth-token'));
    expect(authCookie, 'a failed exchange must not leave a session cookie').toBeFalsy();
  });
});
