import { test, expect, attachScreenshot } from './lib/fixtures';

test('Framework and business errors retain readable error pages', async ({ page }) => {
  await test.step('Open a missing route and show a framework 404 without business details', async (step) => {
    const response = await page.goto('/missing-route-for-error-test');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Error: 404', exact: true })).toBeVisible();
    await expect(page.getByText('未找到', { exact: true })).toBeVisible();
    await expect(page.locator('small')).not.toBeEmpty();
    await attachScreenshot(step, page);
  });

  await test.step('Open a missing article and show a 404 with business details', async (step) => {
    const response = await page.goto('/a/absent');
    expect(response?.status()).toBe(404);
    await expect(page.getByRole('heading', { name: 'Error: 404', exact: true })).toBeVisible();
    await expect(page.getByText('未找到', { exact: true })).toBeVisible();
    await expect(page.locator('small')).toContainText('不存在');
    await attachScreenshot(step, page);
  });
});
