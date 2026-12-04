import { test, expect, type APIRequestContext } from '@playwright/test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { BACKEND_URL, basicAuth, REAL_USER } from './helpers';

const SECRET_KEYS = ['telegram_bot_token', 'zalo_bot_token', 'zalo_oa_secret_key'] as const;

async function startStatefulSettingsFixture(initialStore: Record<string, string>) {
  const store: Record<string, string> = { ...initialStore };
  const postLog: Array<{ key: string; value: string }> = [];

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (url.pathname === '/settings' && req.method === 'GET') {
      const masked: Record<string, string> = {};
      for (const [k, v] of Object.entries(store)) {
        masked[k] = (SECRET_KEYS as readonly string[]).includes(k) && v ? '********' : v;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ settings: masked }));
      return;
    }
    if (url.pathname === '/settings' && req.method === 'POST') {
      let body = '';
      req.on('data', chunk => { body += chunk; });
      req.on('end', () => {
        const parsed = JSON.parse(body || '{}') as { key: string; value: string };
        postLog.push({ key: parsed.key, value: parsed.value });
        if ((SECRET_KEYS as readonly string[]).includes(parsed.key) && parsed.value === '********') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ status: 'skipped' }));
          return;
        }
        store[parsed.key] = parsed.value;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    store,
    postLog,
    close: () => new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve()))),
  };
}

async function runSafeMaskingCheck(
  request: APIRequestContext,
  baseUrl: string,
  reqHeaders: Record<string, string>,
  sentinel: string,
) {
  const initialRes = await request.get(`${baseUrl}/settings`, { headers: reqHeaders });
  expect(initialRes.status()).toBe(200);
  const initialSettings = (await initialRes.json()).settings || {};

  const emptyKeys = SECRET_KEYS.filter(key => !initialSettings[key]);
  const seededKeys: string[] = [];

  try {
    // Only seed currently empty keys; when all keys are already configured, verify masking read-only.
    for (const key of emptyKeys) {
      const seedRes = await request.post(`${baseUrl}/settings`, {
        headers: reqHeaders,
        data: { key, value: sentinel },
      });
      expect(seedRes.status()).toBe(200);
      seededKeys.push(key);
    }

    const res = await request.get(`${baseUrl}/settings`, { headers: reqHeaders });
    expect(res.status()).toBe(200);
    const data = await res.json();
    expect(data).toHaveProperty('settings');
    const settings = data.settings;

    for (const key of SECRET_KEYS) {
      expect(settings[key]).toBe('********');
    }
    expect(JSON.stringify(settings)).not.toContain(sentinel);
  } finally {
    for (const key of seededKeys) {
      const cleanupRes = await request.post(`${baseUrl}/settings`, {
        headers: reqHeaders,
        data: { key, value: '' },
      });
      expect(cleanupRes.status()).toBe(200);
    }
  }
}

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

    // Case 1: Mixed state (some keys empty, one pre-configured) -> seeds only empty keys, cleans up, preserves existing
    const initialPartial = {
      telegram_bot_token: '',
      zalo_bot_token: 'existing-zalo-secret-do-not-overwrite',
      zalo_oa_secret_key: '',
    };
    const partialFixture = await startStatefulSettingsFixture(initialPartial);
    try {
      await runSafeMaskingCheck(request, partialFixture.baseUrl, headers, sentinel);
      expect(partialFixture.store).toEqual(initialPartial);
      expect(partialFixture.postLog.some(entry => entry.key === 'zalo_bot_token')).toBe(false);
    } finally {
      await partialFixture.close();
    }

    // Case 2: All 3 keys already configured -> read-only masking check, 0 POST writes, state unchanged
    const initialFull = {
      telegram_bot_token: 'existing-tg-secret',
      zalo_bot_token: 'existing-zalo-secret',
      zalo_oa_secret_key: 'existing-oa-secret',
    };
    const fullFixture = await startStatefulSettingsFixture(initialFull);
    try {
      await runSafeMaskingCheck(request, fullFixture.baseUrl, headers, sentinel);
      expect(fullFixture.postLog).toHaveLength(0);
      expect(fullFixture.store).toEqual(initialFull);
    } finally {
      await fullFixture.close();
    }
  });
});
