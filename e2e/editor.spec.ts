import { test, expect } from '@playwright/test';

test.describe('Editor — Toolbar & Controls', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    // Wait for app to load
    await expect(page.locator('header')).toBeVisible();
  });

  test('editor toolbar has all control groups', async ({ page }) => {
    // This test requires a project to be loaded — skip if not in Tauri
    // In browser mode, we can only test the shell
    const editorTab = page.getByRole('tab', { name: 'Editor' });
    const isVisible = await editorTab.isVisible().catch(() => false);
    if (!isVisible) {
      test.skip();
      return;
    }
  });

  test('photo panel filter defaults to "all"', async ({ page }) => {
    // In browser mode without a project, we can't test the editor
    // This test will be expanded when we have test fixtures
    test.skip();
  });
});

test.describe('Editor — Undo/Redo', () => {
  test('undo/redo buttons reflect history state', async ({ page }) => {
    await page.goto('/');
    // Skip in browser mode — needs Tauri + loaded project
    test.skip();
  });
});

test.describe('Editor — Photo Panel', () => {
  test('placed photos show page number overlay', async ({ page }) => {
    await page.goto('/');
    test.skip();
  });

  test('clicking placed photo jumps to page', async ({ page }) => {
    await page.goto('/');
    test.skip();
  });
});
