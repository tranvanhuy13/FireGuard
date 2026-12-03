import { test, expect } from '@playwright/test';
import { BACKEND_URL, basicAuth, REAL_USER } from './helpers';

test.describe('Cảnh báo qua Telegram & Zalo (Notification Channels & Settings)', () => {
  const headers = basicAuth(REAL_USER.username, REAL_USER.password);

  async function mockNotificationPage(page: import('@playwright/test').Page, role: 'admin' | 'user' = 'admin') {
    const actor = { id: 1, username: 'notif_actor', email: 'notif@example.com', role, is_active: true };
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    await page.addInitScript(profile => {
      sessionStorage.setItem('auth_header', 'Bearer notif-ui-session');
      sessionStorage.setItem('user_profile', JSON.stringify(profile));
      localStorage.setItem('language', 'en');
    }, actor);

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: cors });
      const path = new URL(route.request().url()).pathname;
      if (path === '/users/me') return route.fulfill({ status: 200, headers: cors, json: actor });
      if (path === '/auth/stream-token') return route.fulfill({ status: 200, headers: cors, json: { token: 't', expires_in: 3600 } });
      if (path === '/notifications/accounts' && method === 'GET') {
        return route.fulfill({
          status: 200,
          headers: cors,
          json: { accounts: [{ id: 'acc-1', channel: 'telegram', friendlyName: 'Fire Response Team', chatId: '-100123456', active: true }] },
        });
      }
      if (path === '/notifications/groups' && method === 'GET') {
        return route.fulfill({ status: 200, headers: cors, json: { groups: [] } });
      }
      if (path === '/notifications/accounts/acc-1/test' && method === 'POST') {
        return route.fulfill({ status: 200, headers: cors, json: { status: 'sent' } });
      }
      return route.fulfill({ status: 200, headers: cors, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});
  }

  test('[TC_NOTIF_004] NOTIF_02: Hiển thị và kích hoạt nút Test cảnh báo thử nghiệm cho người nhận trên giao diện', async ({ page }) => {
    await mockNotificationPage(page, 'admin');
    await page.goto('/dashboard/notifications');

    const testBtn = page.getByRole('button', { name: /^(Test|Thử nghiệm|Kiểm tra)$/ });
    await expect(testBtn).toBeVisible();
    await expect(testBtn).toBeEnabled();
    await testBtn.click();

    await expect(page.getByRole('status').filter({ hasText: /TEST/i })).toBeVisible();
  });

  test('[TC_NOTIF_005] NOTIF_04: Endpoint POST /test-notification trả về cấu trúc kết quả theo từng kênh (200 OK)', async ({ request }) => {
    const res = await request.post(`${BACKEND_URL}/test-notification`, { headers });
    expect(res.status()).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('channels');
    const channelStatuses = Object.values(data.channels || {}).map(
      (c: unknown) => (c as { status?: string })?.status === 'sent',
    );
    if (channelStatuses.length > 0 && channelStatuses.every(Boolean)) {
      expect(data.status).toBe('ok');
    } else if (channelStatuses.some(Boolean)) {
      expect(data.status).toBe('partial');
    } else {
      expect(data.status).toBe('error');
    }
  });

  test('[TC_NOTIF_006] NOTIF_05: Masking bảo mật cho Bot Tokens Telegram và Zalo tại /settings', async ({ request }) => {
    const sentinel = 'autotest_secret_token_should_be_masked';
    const initialRes = await request.get(`${BACKEND_URL}/settings`, { headers });
    expect(initialRes.status()).toBe(200);
    const initialSettings = (await initialRes.json()).settings || {};

    const keysToSeed = ['telegram_bot_token', 'zalo_bot_token', 'zalo_oa_secret_key'] as const;
    const emptyKeys = keysToSeed.filter(key => !initialSettings[key]);

    try {
      // Seed at least one isolated key (and any currently unset bot token keys) without overwriting existing real tokens
      const targetKeys = emptyKeys.length > 0 ? emptyKeys : (['zalo_oa_secret_key'] as const);
      for (const key of targetKeys) {
        const seedRes = await request.post(`${BACKEND_URL}/settings`, {
          headers,
          data: { key, value: sentinel },
        });
        expect(seedRes.status()).toBe(200);
      }

      const res = await request.get(`${BACKEND_URL}/settings`, { headers });
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data).toHaveProperty('settings');
      const settings = data.settings;

      expect(settings.telegram_bot_token).toBe('********');
      expect(settings.zalo_bot_token).toBe('********');
      expect(settings.zalo_oa_secret_key).toBe('********');
      expect(JSON.stringify(settings)).not.toContain(sentinel);
    } finally {
      for (const key of emptyKeys) {
        await request.post(`${BACKEND_URL}/settings`, {
          headers,
          data: { key, value: '' },
        });
      }
    }
  });
});
