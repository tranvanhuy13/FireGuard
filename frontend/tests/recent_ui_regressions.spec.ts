import { test, expect, type Page } from '@playwright/test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

async function setupMockSession(page: Page, language: 'en' | 'vi' = 'en', role: 'admin' | 'user' = 'admin') {
  const actor = {
    id: 1,
    username: 'qa_admin',
    email: 'qa_admin@gmail.com',
    role,
    is_active: true,
    status: 'active',
  };

  await page.addInitScript(
    ({ profile, lang }) => {
      sessionStorage.setItem('auth_header', 'Bearer ui-regression-session');
      sessionStorage.setItem('user_profile', JSON.stringify(profile));
      localStorage.setItem('language', lang);
    },
    { profile: actor, lang: language },
  );

  await page.route(/.*(18080|:8000)\/.*/, async route => {
    const method = route.request().method();
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
    const pathname = new URL(route.request().url()).pathname;

    if (pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS, json: actor });
    if (pathname === '/auth/stream-token') {
      return route.fulfill({ status: 200, headers: CORS, json: { token: 'stream-tok', expires_in: 3600 } });
    }
    if (pathname === '/users') {
      return route.fulfill({
        status: 200,
        headers: CORS,
        json: {
          users: [
            { id: 1, username: 'qa_admin', email: 'qa_admin@gmail.com', role: 'admin', status: 'active' },
            { id: 2, username: 'pending_op', email: 'pending@gmail.com', role: 'user', status: 'pending' },
            { id: 3, username: 'blocked_op', email: 'blocked@gmail.com', role: 'user', status: 'blocked' },
          ],
        },
      });
    }
    if (pathname === '/cameras') {
      return route.fulfill({
        status: 200,
        headers: CORS,
        json: {
          cameras: [
            { id: 1, name: 'Main Gate', source: '0', is_active: true, status: 'connected' },
            { id: 2, name: 'Warehouse', source: '1', is_active: false, status: 'inactive' },
          ],
        },
      });
    }
    if (pathname === '/notifications/accounts') {
      return route.fulfill({ status: 200, headers: CORS, json: { accounts: [] } });
    }
    if (pathname === '/notifications/groups') {
      return route.fulfill({ status: 200, headers: CORS, json: { groups: [] } });
    }
    if (pathname === '/audit-log') {
      return route.fulfill({
        status: 200,
        headers: CORS,
        json: {
          logs: [
            {
              id: 101,
              timestamp: '2026-12-01T10:00:00Z',
              username: 'qa_admin',
              action: 'user.password_change',
              target: 'qa_admin',
              ip_address: '127.0.0.1',
              result: 'success',
            },
          ],
          total: 1,
          limit: 20,
          offset: 0,
        },
      });
    }
    if (pathname === '/stats') {
      return route.fulfill({
        status: 200,
        headers: CORS,
        json: {
          stats: [
            { date: '2026-11-29', fireCount: 2, smokeCount: 1 },
            { date: '2026-11-30', fireCount: 1, smokeCount: 3 },
          ],
        },
      });
    }
    if (pathname === '/alerts') {
      return route.fulfill({ status: 200, headers: CORS, json: { alerts: [] } });
    }
    if (pathname === '/settings') {
      return route.fulfill({ status: 200, headers: CORS, json: { settings: { alarm_sound_enabled: 'true' } } });
    }
    return route.fulfill({ status: 200, headers: CORS, json: {} });
  });

  await page.routeWebSocket('**/ws/**', () => {});
}

test.describe('Recent UI Regressions (PR #86 - #93 & Audit Log 4-column layout)', () => {
  test('UsersPage renders localized status labels, data-status attributes, and localized role options', async ({ page }) => {
    await setupMockSession(page, 'vi', 'admin');
    await page.goto('/dashboard/users');

    await expect(page.locator('[data-status="active"]')).toHaveText('Đang hoạt động');
    await expect(page.locator('[data-status="pending"]')).toHaveText('Chờ kích hoạt');
    await expect(page.locator('[data-status="blocked"]')).toHaveText('Bị khóa');

    const roleSelect = page.locator('select').first();
    await expect(roleSelect.locator('option[value="admin"]')).not.toHaveText('');
    await expect(roleSelect.locator('option[value="user"]')).not.toHaveText('');
  });

  test('CamerasPage power toggle omits ON/OFF prefix while keeping role="switch" and aria-checked', async ({ page }) => {
    await setupMockSession(page, 'en', 'admin');
    await page.goto('/dashboard/cameras');

    const activeSwitch = page.getByRole('switch', { name: /Main Gate/i });
    const inactiveSwitch = page.getByRole('switch', { name: /Warehouse/i });

    await expect(activeSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(inactiveSwitch).toHaveAttribute('aria-checked', 'false');
    await expect(activeSwitch).not.toContainText('ON ·');
    await expect(inactiveSwitch).not.toContainText('OFF ·');
  });

  test('NotificationsPage omits legacy browser import, shows systemConfigHint, and uses distinct account/group placeholders', async ({ page }) => {
    await setupMockSession(page, 'en', 'admin');
    await page.goto('/dashboard/notifications');

    await expect(page.getByRole('button', { name: /Import my existing browser recipients/i })).toHaveCount(0);

    // Account modal placeholder
    await page.getByRole('button', { name: /Add Account/i }).click();
    const accountPlaceholder = await page.locator('input[type="text"]').first().getAttribute('placeholder');
    await page.getByRole('button', { name: /Cancel/i }).click();

    // Group modal placeholder
    await page.getByRole('button', { name: /Notification Groups/i }).click();
    await page.getByRole('button', { name: /Create Group/i }).click();
    const groupPlaceholder = await page.locator('input[type="text"]').first().getAttribute('placeholder');
    await page.getByRole('button', { name: /Cancel/i }).click();

    expect(accountPlaceholder).toBeTruthy();
    expect(groupPlaceholder).toBeTruthy();
    expect(accountPlaceholder).not.toEqual(groupPlaceholder);

    // System configuration hint
    await page.getByRole('button', { name: /System Configuration/i }).click();
    await expect(page.getByText(/environment variables take priority/i)).toBeVisible();
  });

  test('AuditLogPage renders 4-column table and localized PR #91 action label', async ({ page }) => {
    await setupMockSession(page, 'en', 'admin');
    await page.goto('/dashboard/audit-log');

    await expect(page.locator('thead th')).toHaveCount(4);
    await expect(page.getByRole('cell', { name: 'Change Password' })).toBeVisible();
  });

  test('Dashboard CameraGrid and StatsChart adapt to container dimensions (PR #86, #87)', async ({ page }) => {
    await setupMockSession(page, 'en', 'admin');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/dashboard');

    const inactiveTile = page.locator('#cam-container-2');
    await expect(inactiveTile).toBeVisible();
    const inactiveText = inactiveTile.getByText(/Camera is inactive/i);

    // At standard desktop height (>=100px tile), inactive label is visible and clear of the 32px header
    const tileBox = await inactiveTile.boundingBox();
    const textBox = await inactiveText.boundingBox();
    expect(tileBox && tileBox.height >= 100).toBe(true);
    expect(textBox).not.toBeNull();
    if (tileBox && textBox) {
      expect(textBox.y).toBeGreaterThanOrEqual(tileBox.y + 32);
    }

    // StatsChart inline legend (Fire / Smoke) is visible on wide panel and hides when narrowed below 480px
    const chartTitle = page.getByText(/Activity over last 7\/30 days|Hoạt động 7\/30 ngày qua/i);
    await expect(chartTitle).toBeVisible();
    const chartContainer = chartTitle.locator('xpath=ancestor::div[contains(@class, "@container")][1]');
    const fireLegend = chartContainer.getByText(/Fire Detected|Phát hiện lửa/i);

    await chartContainer.evaluate(el => {
      (el as HTMLElement).style.width = '700px';
    });
    await expect(fireLegend).toBeVisible();

    await chartContainer.evaluate(el => {
      (el as HTMLElement).style.width = '400px';
    });
    await expect(fireLegend).toBeHidden();
  });
});
