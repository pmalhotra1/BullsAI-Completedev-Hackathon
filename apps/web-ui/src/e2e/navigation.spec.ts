/**
 * E2E — Navigation, layout, and RBAC guards
 */

import { test, expect, type Page } from '@playwright/test';

const BASE = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173';

async function injectAuthState(page: Page, permissions: string[] = ['products:read']) {
  await page.goto(`${BASE}/login`);
  await page.evaluate((perms) => {
    sessionStorage.setItem(
      'saks-auth',
      JSON.stringify({
        state: {
          user: {
            id: 'usr-1',
            email: 'user@saks.test',
            displayName: 'Test User',
            roleId: 'associate',
            storeId: 'store-001',
            permissions: perms,
          },
          accessToken: 'fake-token',
          refreshToken: 'fake-refresh',
          expiresAt: Date.now() + 3_600_000,
        },
        version: 0,
      }),
    );
  }, permissions);
}

test.describe('Navigation', () => {
  test.beforeEach(async ({ page }) => {
    await injectAuthState(page);
    await page.route('**/api/v1/conversations*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [], total: 0 }) }),
    );
  });

  test('header is visible on chat page', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await expect(page.getByText('SAKS Knowledge')).toBeVisible();
  });

  test('sidebar is visible on desktop', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${BASE}/chat`);
    await expect(page.getByTestId('sidebar')).toBeVisible();
  });

  test('can navigate to history page', async ({ page }) => {
    await page.route('**/api/v1/conversations*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [], total: 0 }) }),
    );
    await page.goto(`${BASE}/chat`);
    await page.getByRole('link', { name: /History/i }).click();
    await expect(page).toHaveURL(/\/history/);
    await expect(page.getByTestId('history-page')).toBeVisible();
  });

  test('admin link not visible for associate role', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await expect(page.getByRole('link', { name: /Admin/i })).not.toBeVisible();
  });

  test('admin link visible for dept. manager', async ({ page }) => {
    await injectAuthState(page, ['users:manage', 'audit:read']);
    await page.goto(`${BASE}/chat`);
    await expect(page.getByRole('link', { name: /Admin/i })).toBeVisible();
  });
});

test.describe('User menu', () => {
  test.beforeEach(async ({ page }) => {
    await injectAuthState(page);
    await page.route('**/api/v1/conversations*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [], total: 0 }) }),
    );
    await page.route('**/api/v1/auth/logout', (route) =>
      route.fulfill({ status: 204 }),
    );
  });

  test('user menu shows user display name', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await page.getByTestId('user-menu-trigger').click();
    await expect(page.getByText('Test User')).toBeVisible();
  });

  test('logout redirects to /login', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await page.getByTestId('user-menu-trigger').click();
    await page.getByTestId('logout-btn').click();
    await expect(page).toHaveURL(/\/login/);
  });
});

test.describe('RBAC redirect', () => {
  test('associate redirected away from /admin', async ({ page }) => {
    await injectAuthState(page, ['products:read']);
    await page.route('**/api/v1/conversations*', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ conversations: [], total: 0 }) }),
    );
    await page.goto(`${BASE}/admin`);
    // Should redirect to /chat since associate lacks audit:read / users:read
    await expect(page).toHaveURL(/\/chat/);
  });
});
