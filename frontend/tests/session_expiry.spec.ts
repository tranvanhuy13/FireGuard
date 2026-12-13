import { test, expect, type Page } from '@playwright/test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

const ACTIVE_USER = {
  id: 1,
  username: 'active_user',
  email: 'active@gmail.com',
  role: 'user',
  is_active: true,
};

async function seedSessionOnce(page: Page, guardKey: string, token: string, profile = ACTIVE_USER) {
  await page.addInitScript(
    ({ key, authToken, user }) => {
      localStorage.removeItem('force_mock');
      if (!sessionStorage.getItem(key)) {
        sessionStorage.setItem(key, '1');
        sessionStorage.setItem('auth_header', authToken);
        sessionStorage.setItem('user_profile', JSON.stringify(user));
      }
    },
    { key: guardKey, authToken: token, user: profile },
  );
}

async function assertSessionClearedAndRedirected(page: Page, expectedRedirectPath?: string) {
  await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
  if (expectedRedirectPath) {
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(expectedRedirectPath);
  }
  const stored = await page.evaluate(() => ({
    authHeader: sessionStorage.getItem('auth_header'),
    userProfile: sessionStorage.getItem('user_profile'),
  }));
  expect(stored.authHeader).toBeNull();
  expect(stored.userProfile).toBeNull();
}

test.describe('Hết hạn HTTP 401 giữa phiên (sau khi trang đã render)', () => {
  test('[TC_LOGIN_024] xóa phiên và chuyển hướng về /login khi polling trả về 401 trên /dashboard', async ({ page }) => {
    let expireApi = false;
    await seedSessionOnce(page, 'seeded_active_dashboard_once', 'Bearer active-session-token');

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS, json: ACTIVE_USER });
      if (pathname === '/auth/stream-token') {
        return route.fulfill({ status: 200, headers: CORS, json: { token: 'valid-stream-token', expires_in: 3600 } });
      }
      if (expireApi && (pathname === '/cameras' || pathname === '/alerts')) {
        return route.fulfill({ status: 401, headers: CORS, json: { detail: 'Session expired' } });
      }
      if (pathname === '/cameras') {
        return route.fulfill({
          status: 200,
          headers: CORS,
          json: { cameras: [{ id: 1, name: 'Dashboard Cam 1', source: '0', is_active: false, status: 'disconnected' }] },
        });
      }
      if (pathname === '/alerts') {
        return route.fulfill({
          status: 200,
          headers: CORS,
          json: {
            alerts: [
              {
                id: 10,
                timestamp: '2026-11-09T12:00:00Z',
                type: 'fire',
                confidence: 0.92,
                status: 'new',
                camera_name: 'Dashboard Cam 1',
              },
            ],
          },
        });
      }
      if (pathname === '/stats') return route.fulfill({ status: 200, headers: CORS, json: { stats: [] } });
      return route.fulfill({ status: 200, headers: CORS, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/dashboard');
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByText('Dashboard Cam 1').first()).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => sessionStorage.getItem('auth_header'))).toBe('Bearer active-session-token');

    const expiredResponsePromise = page.waitForResponse(
      res => ['/cameras', '/alerts'].includes(new URL(res.url()).pathname) && res.status() === 401,
      { timeout: 10000 },
    );
    expireApi = true;

    const expiredResponse = await expiredResponsePromise;
    expect(expiredResponse.status()).toBe(401);
    await assertSessionClearedAndRedirected(page, '/dashboard');
  });
});

test.describe('Hết hạn HTTP 401 lúc tải trang & điều hướng /auth/callback', () => {

  test('[TC_LOGIN_025] /auth/callback chuyển hướng về /login khi /users/me trả về lỗi 401', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem('force_mock');
      if (!sessionStorage.getItem('seeded_expired_cb_once')) {
        sessionStorage.setItem('seeded_expired_cb_once', '1');
        sessionStorage.setItem('auth_header', 'Bearer expired-callback-token');
      }
    });
    let meRequests = 0;
    let seenAuthHeader: string | undefined;
    await page.route(/.*(18080|:8000)\/users\/me$/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      if (route.request().method() === 'GET') {
        meRequests += 1;
        seenAuthHeader = route.request().headers()['authorization'];
      }
      return route.fulfill({ status: 401, headers: CORS, json: { detail: 'Not authenticated' } });
    });

    const meResponsePromise = page.waitForResponse(
      res =>
        res.request().method() === 'GET' &&
        new URL(res.url()).pathname === '/users/me' &&
        res.status() === 401,
    );

    await page.goto('/auth/callback');
    const meResponse = await meResponsePromise;
    expect(meResponse.status()).toBe(401);
    expect(meRequests).toBeGreaterThan(0);
    expect(seenAuthHeader).toBe('Bearer expired-callback-token');

    await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
    const remainingAuth = await page.evaluate(() => sessionStorage.getItem('auth_header'));
    expect(remainingAuth).toBeNull();
  });

  test('[TC_LOGIN_026] /auth/callback chuyển hướng về /login mà không gọi /users/me khi chưa có phiên', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.removeItem('force_mock');
      sessionStorage.clear();
    });
    let meRequests = 0;
    await page.route(/.*(18080|:8000)\/users\/me$/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      meRequests += 1;
      return route.fulfill({ status: 401, headers: CORS, json: { detail: 'Not authenticated' } });
    });

    await page.goto('/auth/callback');
    await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
    expect(meRequests).toBe(0);
  });

  test('[TC_LOGIN_027] /auth/callback chuyển hướng về /dashboard khi /users/me thành công', async ({ page }) => {
    const actor = { id: 1, username: 'cb_user', email: 'cb@gmail.com', role: 'user', is_active: true };
    await page.addInitScript(profile => {
      localStorage.removeItem('force_mock');
      sessionStorage.setItem('auth_header', 'Bearer valid-cb-session');
      sessionStorage.setItem('user_profile', JSON.stringify(profile));
    }, actor);
    await page.route(/.*(18080|:8000)\/.*/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS, json: actor });
      if (pathname === '/auth/stream-token') {
        return route.fulfill({ status: 200, headers: CORS, json: { token: 'tok', expires_in: 3600 } });
      }
      if (pathname === '/cameras') return route.fulfill({ status: 200, headers: CORS, json: { cameras: [] } });
      if (pathname === '/alerts') return route.fulfill({ status: 200, headers: CORS, json: { alerts: [] } });
      if (pathname === '/stats') return route.fulfill({ status: 200, headers: CORS, json: { stats: [] } });
      return route.fulfill({ status: 200, headers: CORS, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/auth/callback');
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 10000 });
  });
});
