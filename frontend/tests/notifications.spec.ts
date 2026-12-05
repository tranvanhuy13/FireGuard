import { test, expect, type APIRequestContext } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BACKEND_URL, basicAuth, REAL_USER, hasRealUserCredentials } from './helpers';

const SECRET_KEYS = ['telegram_bot_token', 'zalo_bot_token', 'zalo_oa_secret_key'] as const;
const VALID_CHANNEL_STATUSES = new Set([
  'sent',
  'failed',
  'unconfigured',
  'disabled',
  'cancelled',
  'cooldown',
]);

function resolvePythonBin(): string {
  const candidates = [
    process.env.PYTHON_BIN,
    path.resolve(__dirname, '../../backend/venv/Scripts/python.exe'),
    path.resolve(__dirname, '../../backend/venv/bin/python'),
  ].filter((p): p is string => Boolean(p));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'python';
}

function assertValidTestNotificationPayload(data: unknown) {
  expect(typeof data).toBe('object');
  expect(data).not.toBeNull();
  expect(Array.isArray(data)).toBe(false);
  const record = data as Record<string, unknown>;

  expect(record).toHaveProperty('channels');
  expect(typeof record.channels).toBe('object');
  expect(record.channels).not.toBeNull();
  expect(Array.isArray(record.channels)).toBe(false);

  const entries = Object.entries(record.channels as Record<string, unknown>);
  for (const [channelName, result] of entries) {
    expect(channelName.trim().length).toBeGreaterThan(0);
    expect(typeof result).toBe('object');
    expect(result).not.toBeNull();
    expect(Array.isArray(result)).toBe(false);
    const status = (result as Record<string, unknown>).status;
    expect(typeof status).toBe('string');
    expect(VALID_CHANNEL_STATUSES.has(status as string)).toBe(true);
  }

  const sentCount = entries.filter(([, result]) => (result as { status: string }).status === 'sent').length;
  if (entries.length > 0 && sentCount === entries.length) {
    expect(record.status).toBe('ok');
  } else if (sentCount > 0) {
    expect(record.status).toBe('partial');
  } else {
    expect(record.status).toBe('error');
  }
}

async function startRealSettingsFastApiServer(initialStore: Record<string, string>) {
  const backendDir = path.resolve(__dirname, '../../backend');
  const pythonBin = resolvePythonBin();
  const script = [
    'import json, socket, sys',
    'from types import SimpleNamespace',
    'from fastapi import FastAPI',
    'import uvicorn',
    'import app.settings.routes as settings_routes',
    'initial = json.loads(sys.argv[1])',
    'store = dict(initial)',
    'post_log = []',
    'settings_routes.database = SimpleNamespace(',
    '    get_all_settings=lambda: dict(store),',
    '    get_setting=lambda k, default="": store.get(k, default),',
    '    set_setting=lambda k, v: (post_log.append({"key": k, "value": v}), store.__setitem__(k, v)),',
    ')',
    'settings_routes.notification = SimpleNamespace(configuration_status=lambda _uid: ({}, {}))',
    'app = FastAPI()',
    'app.dependency_overrides[settings_routes.get_current_user] = lambda: SimpleNamespace(id=1, username="autobot", role="admin")',
    'app.include_router(settings_routes.router)',
    '@app.get("/__test_state")',
    'def _test_state(): return {"store": store, "post_log": post_log}',
    'sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)',
    'sock.bind(("127.0.0.1", 0))',
    'port = sock.getsockname()[1]',
    'sock.close()',
    'print(f"PORT:{port}", flush=True)',
    'uvicorn.run(app, host="127.0.0.1", port=port, log_level="error")',
  ].join('\n');

  const proc = spawn(pythonBin, ['-c', script, JSON.stringify(initialStore)], {
    cwd: backendDir,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  proc.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const port = await new Promise<number>((resolve, reject) => {
    let stdout = '';
    const timer = setTimeout(() => reject(new Error(`FastAPI settings server timed out. stderr=${stderr}`)), 10000);
    proc.stdout.on('data', chunk => {
      stdout += chunk.toString();
      const match = /PORT:(\d+)/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        resolve(Number(match[1]));
      }
    });
    proc.on('exit', code => {
      clearTimeout(timer);
      reject(new Error(`FastAPI settings server exited (${code}): ${stderr}`));
    });
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      const probe = await fetch(`${baseUrl}/__test_state`);
      if (probe.ok) break;
    } catch {
      // wait for uvicorn to start listening
    }
    await new Promise(r => setTimeout(r, 50));
  }

  return {
    baseUrl,
    getState: async (request: APIRequestContext) => {
      const stateRes = await request.get(`${baseUrl}/__test_state`);
      expect(stateRes.status()).toBe(200);
      return (await stateRes.json()) as {
        store: Record<string, string>;
        post_log: Array<{ key: string; value: string }>;
      };
    },
    close: async () => {
      proc.kill();
    },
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
  const realBackendHeaders = basicAuth(REAL_USER.username, REAL_USER.password);
  const isolatedHeaders = basicAuth('autobot', 'isolated-test');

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

  test.describe('Real Backend Notification Endpoint', () => {
    test.skip(!hasRealUserCredentials, 'Set E2E_USERNAME and E2E_PASSWORD (with local BACKEND_URL) to run real-backend notification test');

    test('[TC_NOTIF_005] NOTIF_04: Endpoint POST /test-notification trả về cấu trúc kết quả theo từng kênh (200 OK)', async ({ request }) => {
      const res = await request.post(`${BACKEND_URL}/test-notification`, { headers: realBackendHeaders });
      expect(res.status()).toBe(200);
      const data = await res.json();
      assertValidTestNotificationPayload(data);
    });
  });

  test('[TC_NOTIF_006] NOTIF_05: Masking bảo mật cho Bot Tokens Telegram và Zalo tại /settings', async ({ request }) => {
    const sentinel = 'autotest_secret_token_should_be_masked';

    // Case 1: Mixed state (some keys empty, one pre-configured) via real FastAPI app.settings.routes
    const initialPartial = {
      telegram_bot_token: '',
      zalo_bot_token: 'existing-zalo-secret-do-not-overwrite',
      zalo_oa_secret_key: '',
    };
    const partialServer = await startRealSettingsFastApiServer(initialPartial);
    try {
      await runSafeMaskingCheck(request, partialServer.baseUrl, isolatedHeaders, sentinel);
      const state = await partialServer.getState(request);
      expect(state.store).toEqual(initialPartial);
      expect(state.post_log.some(entry => entry.key === 'zalo_bot_token')).toBe(false);
    } finally {
      await partialServer.close();
    }

    // Case 2: All 3 keys configured -> real FastAPI /settings masks secrets, skips '********' placeholder writes, preserves state
    const initialFull = {
      telegram_bot_token: 'existing-tg-secret',
      zalo_bot_token: 'existing-zalo-secret',
      zalo_oa_secret_key: 'existing-oa-secret',
    };
    const fullServer = await startRealSettingsFastApiServer(initialFull);
    try {
      await runSafeMaskingCheck(request, fullServer.baseUrl, isolatedHeaders, sentinel);
      const skipRes = await request.post(`${fullServer.baseUrl}/settings`, {
        headers: isolatedHeaders,
        data: { key: 'telegram_bot_token', value: '********' },
      });
      expect(skipRes.status()).toBe(200);
      expect((await skipRes.json()).status).toBe('skipped');

      const state = await fullServer.getState(request);
      expect(state.post_log).toHaveLength(0);
      expect(state.store).toEqual(initialFull);
    } finally {
      await fullServer.close();
    }
  });
});
