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
            { date: '2026-11-29', count: 3, fireCount: 2, smokeCount: 1 },
            { date: '2026-11-30', count: 4, fireCount: 1, smokeCount: 3 },
          ],
          today_count: 0,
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

test.describe('Kiểm thử hồi quy giao diện gần đây (PR #86 - #93 & Audit Log 4 cột)', () => {
  test('[TC_USR_001] trang UsersPage hiển thị đúng nhãn trạng thái, thuộc tính data-status và tùy chọn vai trò theo ngôn ngữ', async ({ page }) => {
    await setupMockSession(page, 'vi', 'admin');
    await page.goto('/dashboard/users');

    await expect(page.locator('[data-status="active"]')).toHaveText('Đang hoạt động');
    await expect(page.locator('[data-status="pending"]')).toHaveText('Chờ kích hoạt');
    await expect(page.locator('[data-status="blocked"]')).toHaveText('Bị khóa');

    const roleSelect = page.locator('select').first();
    await expect(roleSelect.locator('option[value="admin"]')).not.toHaveText('');
    await expect(roleSelect.locator('option[value="user"]')).not.toHaveText('');
  });

  test('[TC_CAM_018] CameraGrid và StatsChart trên Dashboard tự co giãn theo kích thước khung chứa (PR #86, #87)', async ({ page }) => {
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
    const chartTitle = page.getByRole('heading', { name: /Last 7 Days Activity|Hoạt động 7 ngày qua/i });
    await expect(chartTitle).toBeVisible();
    const chartContainer = chartTitle.locator('xpath=ancestor::div[contains(@class, "@container")][1]');
    const fireLegend = chartContainer.getByText(/Fire Detected|Phát hiện (lửa|cháy)/i);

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
