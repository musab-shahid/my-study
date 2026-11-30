import { expect, test } from '@playwright/test';

test('executes NumPy in the local module worker without a CDN runtime', async ({ page }) => {
  const response = await page.goto('/e2e/fixtures/python-worker-smoke.html');
  expect(response?.status()).toBe(200);
  await expect(page).toHaveTitle('Python worker smoke test');
  await expect(page.locator('body')).toHaveAttribute('data-status', 'success', {
    timeout: 60_000,
  });
  await expect(page.locator('#result')).toHaveText('2.0');
});
