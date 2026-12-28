import { test, expect } from '@playwright/test';

/**
 * The public demo's landing page (components/DemoLanding.tsx). Only built
 * when NEXT_PUBLIC_DEMO_MODE=true, so this skips on an ordinary dev server.
 *   NEXT_PUBLIC_DEMO_MODE=true npx playwright test tests/e2e/demo-landing.spec.ts --project=associate
 */

test.use({ storageState: { cookies: [], origins: [] } });

test.describe('demo landing page', () => {
  test.skip(process.env.NEXT_PUBLIC_DEMO_MODE !== 'true', 'demo mode is off');

  test('one click signs a visitor in as the demo admin', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('button', { name: 'Sign in with Google' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Explore the live demo' }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    await page.goto('/members');
    await expect(page.getByText('Priya Raman').first()).toBeVisible();
  });

  test('Explore as Volunteer opens the volunteer’s limited view', async ({ page }) => {
    await page.goto('/login');
    await page.getByRole('button', { name: 'Explore as Volunteer' }).click();
    await page.waitForURL((url) => !url.pathname.startsWith('/login'));
    await page.goto('/big-events');
    await expect(page.getByText('1 event')).toBeVisible();
  });
});
