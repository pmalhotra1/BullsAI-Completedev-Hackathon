/**
 * E2E — Chat page interactions
 */

import { test, expect, type Page } from '@playwright/test';

const BASE = process.env['PLAYWRIGHT_BASE_URL'] ?? 'http://localhost:5173';

// ─── Helper: mock auth + inject token into sessionStorage ─────────────────────

async function authenticatePage(page: Page) {
  // Intercept any auth/me call
  await page.route('**/api/v1/auth/me', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: 'usr-1',
        email: 'associate@saks.test',
        displayName: 'Test Associate',
        roleId: 'associate',
        storeId: 'store-001',
        permissions: ['products:read', 'policies:read'],
      }),
    }),
  );

  // Inject auth state directly into sessionStorage to bypass login UI
  await page.goto(`${BASE}/login`);
  await page.evaluate(() => {
    sessionStorage.setItem(
      'saks-auth',
      JSON.stringify({
        state: {
          user: {
            id: 'usr-1',
            email: 'associate@saks.test',
            displayName: 'Test Associate',
            roleId: 'associate',
            storeId: 'store-001',
            permissions: ['products:read', 'policies:read'],
          },
          accessToken: 'fake-access-token',
          refreshToken: 'fake-refresh-token',
          expiresAt: Date.now() + 3_600_000,
        },
        version: 0,
      }),
    );
  });
}

test.describe('Chat page', () => {
  test.beforeEach(async ({ page }) => {
    await authenticatePage(page);

    // Mock conversations list (empty)
    await page.route('**/api/v1/conversations*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ conversations: [], total: 0 }),
      }),
    );
  });

  test('renders query input and send button', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await expect(page.getByTestId('query-input')).toBeVisible();
    await expect(page.getByTestId('send-btn')).toBeVisible();
  });

  test('shows empty state with suggested queries', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await expect(page.getByText('SAKS Knowledge Assistant')).toBeVisible();
    // At least one suggested query button
    await expect(page.getByText(/return policy/i).first()).toBeVisible();
  });

  test('send button is disabled when input is empty', async ({ page }) => {
    await page.goto(`${BASE}/chat`);
    await expect(page.getByTestId('send-btn')).toBeDisabled();
  });

  test('sends a query and shows user + assistant messages', async ({ page }) => {
    await page.route('**/api/v1/query', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: 'sess-123',
          messageId: 'msg-asst-1',
          answer: 'The return policy allows 30-day returns.',
          handledBy: 'policy',
          confidenceScore: 0.92,
          safetyLevel: 'safe',
          blocked: false,
          sources: [],
          processingTimeMs: 150,
        }),
      }),
    );

    await page.goto(`${BASE}/chat`);
    await page.getByTestId('query-input').fill('What is the return policy?');
    await page.getByTestId('send-btn').click();

    await expect(page.getByTestId('message-user')).toContainText('What is the return policy?');
    await expect(page.getByTestId('message-assistant')).toContainText('30-day returns');
  });

  test('shows safety alert when response is blocked', async ({ page }) => {
    await page.route('**/api/v1/query', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: 'sess-456',
          messageId: 'msg-asst-2',
          answer: '',
          handledBy: 'fallback',
          confidenceScore: 0,
          safetyLevel: 'blocked',
          blocked: true,
          blockReason: 'Query violates safety policy.',
          sources: [],
          processingTimeMs: 50,
        }),
      }),
    );

    await page.goto(`${BASE}/chat`);
    await page.getByTestId('query-input').fill('harmful query');
    await page.getByTestId('send-btn').click();

    await expect(page.getByTestId('safety-alert-blocked')).toBeVisible();
    await expect(page.getByRole('alert')).toContainText('Blocked');
  });

  test('pressing Enter sends the message', async ({ page }) => {
    await page.route('**/api/v1/query', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          sessionId: 'sess-789',
          messageId: 'msg-3',
          answer: 'I can help with that.',
          handledBy: 'product',
          confidenceScore: 0.8,
          safetyLevel: 'safe',
          blocked: false,
          sources: [],
          processingTimeMs: 100,
        }),
      }),
    );

    await page.goto(`${BASE}/chat`);
    await page.getByTestId('query-input').fill('Product availability?');
    await page.getByTestId('query-input').press('Enter');

    await expect(page.getByTestId('message-user')).toContainText('Product availability?');
  });
});

test.describe('Chat — sidebar', () => {
  test('new chat button starts a fresh session', async ({ page }) => {
    await authenticatePage(page);
    await page.route('**/api/v1/conversations*', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ conversations: [], total: 0 }),
      }),
    );

    await page.goto(`${BASE}/chat`);
    // Click "New Chat" in sidebar (desktop)
    const newChatBtn = page.getByTestId('new-chat-btn');
    await expect(newChatBtn).toBeVisible();
    await newChatBtn.click();

    // Should remain on /chat with empty state
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByText('SAKS Knowledge Assistant')).toBeVisible();
  });
});
