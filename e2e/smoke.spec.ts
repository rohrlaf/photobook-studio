import { test, expect } from '@playwright/test';

test.describe('Photobook Studio — Smoke Tests', () => {
  test('app loads and shows header', async ({ page }) => {
    await page.goto('/');
    
    // Header should be visible
    await expect(page.locator('header')).toBeVisible();
    
    // App logo should be present in header
    await expect(page.locator('header h1')).toBeVisible();
  });

  test('browser mode banner is shown when not in Tauri', async ({ page }) => {
    await page.goto('/');
    
    // In Playwright (browser context), we should see the browser mode banner
    await expect(page.getByText('Browser mode')).toBeVisible();
  });

  test('projects view is the default view', async ({ page }) => {
    await page.goto('/');
    
    // "Your Photobooks" heading should be visible
    await expect(page.getByRole('heading', { name: 'Your Photobooks' })).toBeVisible();
  });

  test('navigation tabs are present', async ({ page }) => {
    await page.goto('/');
    
    // Projects nav tab should be visible (uses role="tab" for proper ARIA)
    await expect(page.getByRole('tab', { name: 'Projects' })).toBeVisible();
  });
});
