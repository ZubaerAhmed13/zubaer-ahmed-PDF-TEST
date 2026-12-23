import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Playwright cannot reliably intercept fetches handled by a service worker.
// Mocked Auth/API tests isolate the network from the PWA; offline caching is
// certified separately by the dedicated release tests.
test.use({ serviceWorkers: 'block' });

const backend = 'https://ruefkvkavvycposzahit.supabase.co';
const userId = '11111111-1111-4111-8111-111111111111';
const home = '/zubaer-ahmed-PDF-TEST/';

test('manual account sync restores only favourites and recent tools without PDF transfer', async ({ page, context }) => {
  const requests: { method: string; url: string; body: string | null }[] = [];
  let stored: { favorite_tools: string[]; recent_tools: string[] } | null = null;

  await context.route(backend + '/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const headers = {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, POST, OPTIONS',
      'access-control-allow-headers': 'apikey, authorization, content-type, prefer',
      'content-type': 'application/json'
    };
    requests.push({ method, url: request.url(), body: request.postData() });
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
    } else if (url.pathname === '/auth/v1/token') {
      await route.fulfill({ status: 200, headers, body: JSON.stringify({
        access_token: 'mock-access-token',
        refresh_token: 'mock-refresh-token',
        expires_in: 3600,
        user: { id: userId, email: 'test@example.com' }
      }) });
    } else if (url.pathname === '/rest/v1/docflow_preferences' && method === 'POST') {
      expect(request.headers().prefer).toContain('resolution=merge-duplicates');
      expect(request.headers().authorization).toBe('Bearer mock-access-token');
      const body = request.postDataJSON() as Record<string, unknown>;
      expect(body.user_id).toBe(userId);
      expect(Object.keys(body).sort()).toEqual(['favorite_tools', 'recent_tools', 'updated_at', 'user_id']);
      stored = { favorite_tools: body.favorite_tools as string[], recent_tools: body.recent_tools as string[] };
      await route.fulfill({ status: 204, headers });
    } else if (url.pathname === '/rest/v1/docflow_preferences' && method === 'GET') {
      const row = stored && { ...stored, recent_tools: [...stored.recent_tools, 'unknown-tool', 'rotate'] };
      await route.fulfill({ status: 200, headers, body: JSON.stringify(row ? [row] : []) });
    } else if (url.pathname === '/auth/v1/logout') {
      await route.fulfill({ status: 204, headers });
    } else {
      await route.fulfill({ status: 404, headers, body: '{}' });
    }
  });

  await page.goto(home);
  const favorite = page.getByRole('button', { name: 'Favorite Combine files' });
  await favorite.focus();
  await favorite.press('Space');
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await expect(favorite).toBeFocused();
  await page.locator('[data-card-tool="rotate"]').click();
  await expect(page.getByRole('heading', { name: 'Rotate PDF' })).toBeVisible();
  await page.goto(home);
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: 'Recent tools' }).getByRole('link', { name: 'Rotate PDF' })).toBeVisible();
  expect(requests).toHaveLength(0);

  const openSync = page.getByRole('button', { name: 'Cloud sync' });
  await openSync.click();
  const dialog = page.getByRole('dialog', { name: 'Cloud preferences' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Not signed in')).toBeVisible();
  await dialog.getByLabel('Cloud account email').fill('test@example.com');
  await dialog.getByLabel('Cloud account password').fill('example-password-123');
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(dialog.getByText('Signed in as test@example.com')).toBeVisible();

  await dialog.getByRole('button', { name: 'Save preferences to cloud' }).click();
  await expect(dialog.getByText('Preferences saved to your private DocFlow project.')).toBeVisible();
  expect(stored).toEqual({ favorite_tools: ['merge'], recent_tools: ['rotate'] });

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(openSync).toBeFocused();
  await page.evaluate(() => localStorage.removeItem('docflow.recent-tools.v1'));
  await page.reload();
  await favorite.click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByRole('navigation', { name: 'Recent tools' })).toHaveCount(0);

  await openSync.click();
  await dialog.getByRole('button', { name: 'Restore cloud preferences' }).click();
  await expect(dialog.getByText('Cloud favorites and recent tools restored on this device.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(favorite).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('navigation', { name: 'Favorites' }).getByRole('link', { name: 'Combine files' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Recent tools' }).getByRole('link')).toHaveText(['Rotate PDF']);

  await openSync.click();
  await dialog.getByRole('button', { name: 'Sign out' }).click();
  await expect(dialog.getByText('Not signed in')).toBeVisible();

  const applicationPayloads = requests.filter((x) => x.url.includes('/rest/v1/') && x.body);
  expect(applicationPayloads).toHaveLength(1);
  const serialized = JSON.stringify(applicationPayloads);
  expect(serialized).not.toContain('example-password-123');
  expect(serialized).not.toContain('PDF-');
  expect(serialized).not.toContain('filename');
});

test('cloud preferences remain discoverable on mobile without requiring sign-in', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  await page.goto(home);
  await page.getByRole('link', { name: 'More', exact: true }).click();
  await page.getByRole('button', { name: 'Cloud sync' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cloud preferences' });
  await expect(dialog.getByText(/Keep working locally without signing in/)).toBeVisible();
  const audit = await new AxeBuilder({ page }).include('dialog[open]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze();
  expect(audit.violations.map(({ id, nodes }) => ({ id, targets: nodes.map(node => node.target) }))).toEqual([]);
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Cloud sync' })).toBeFocused();
  await page.getByRole('link', { name: 'Tools', exact: true }).click();
  await page.locator('[data-card-tool="rotate"]').click();
  await expect(page.getByRole('heading', { name: 'Rotate PDF' })).toBeVisible();
});

test('email-confirmation callback validates identity and removes URL tokens', async ({ page }) => {
  const requested: string[] = [];
  await page.route(backend + '/**', async (route) => {
    requested.push(route.request().url());
    const headers = {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'GET, OPTIONS',
      'access-control-allow-headers': 'authorization, apikey'
    };
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
    } else {
      await route.fulfill({
        status: 200, headers,
        body: JSON.stringify({ id: userId, email: 'confirmed@example.com' })
      });
    }
  });
  await page.goto(home + '#access_token=temporary-test-token&refresh_token=temporary-refresh&expires_in=3600&type=signup');
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('docflow.cloud-session.v1'))).toContain('confirmed@example.com');
  expect(requested.some((url) => url.includes('/auth/v1/user'))).toBe(true);
  await page.getByRole('button', { name: 'Cloud sync' }).click();
  await expect(page.getByRole('dialog', { name: 'Cloud preferences' }).getByText('Signed in as confirmed@example.com')).toBeVisible();
});
