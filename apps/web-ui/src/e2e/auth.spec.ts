/**
 * E2E — Authentication flow
 */

import { test, expect } from '@playwright/test';

const BASE = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173';

test.describe('Authentication', () => {
  test.beforeEach(async ({ page }) => {
    // Clear session storage before each test
    await page.goto(`${BASE}/login`);
    await page.evaluate(() => sessionStorage.clear());
  });

  test('unauthenticated user is redirected to /login', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await expect(page).toHaveURL(/\/login/);
  });

  test('login page renders form elements', async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await expect(page.getByTestId('login-form')).toBeVisible();
    await expect(page.getByTestId('email-input')).toBeVisible();
    await expect(page.getByTestId('password-input')).toBeVisible();
    await expect(page.getByTestId('login-submit')).toBeVisible();
  });

  test('submit button is disabled with empty fields', async ({ page }) => {
    await page.goto(`${BASE}/login`);
    await expect(page.getByTestId('login-submit')).toBeDisabled();
  });

  test('shows error message on invalid credentials (mocked API)', async ({ page }) => {
    // Intercept the login endpoint
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Invalid email or password' }),
      }),
    );

    await page.goto(`${BASE}/login`);
    await page.getByTestId('email-input').fill('bad@saks.com');
    await page.getByTestId('password-input').fill('wrongpass');
    await page.getByTestId('login-submit').click();

    await expect(page.getByRole('alert')).toContainText('Invalid email or password');
  });

  test('successful login redirects to /chat', async ({ page }) => {
    await page.route('**/api/v1/auth/login', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'usr-1',
            email: 'associate@saks.test',
            displayName: 'Test Associate',
            roleId: 'associate',
            storeId: 'store-001',
            permissions: ['products:read', 'policies:read'],
          },
          tokens: {
            accessToken: 'fake-access-token',
            refreshToken: 'fake-refresh-token',
            expiresIn: 3600,
          },
        }),
      }),
    );

    await page.goto(`${BASE}/login`);
    await page.getByTestId('email-input').fill('associate@saks.test');
    await page.getByTestId('password-input').fill('TestPass123!');
    await page.getByTestId('login-submit').click();

    await expect(page).toHaveURL(/\/chat/);
  });
});
