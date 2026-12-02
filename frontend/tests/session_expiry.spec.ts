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

test.describe('Mid-session HTTP 401 Expiry (after page render)', () => {
  test('clears session and redirects to /login when polling returns 401 on /dashboard', async ({ page }) => {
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

  test('clears session and redirects to /login when action returns 401 on /dashboard/cameras', async ({ page }) => {
    let expireApi = false;
    await seedSessionOnce(page, 'seeded_active_cameras_once', 'Bearer active-session-token');
    page.on('dialog', dialog => dialog.dismiss());

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS, json: ACTIVE_USER });
      if (pathname === '/auth/stream-token') {
        return route.fulfill({ status: 200, headers: CORS, json: { token: 'valid-stream-token', expires_in: 3600 } });
      }
      if (expireApi && (pathname === '/cameras' || pathname === '/cameras/1/toggle')) {
        return route.fulfill({ status: 401, headers: CORS, json: { detail: 'Session expired' } });
      }
      if (pathname === '/cameras') {
        return route.fulfill({
          status: 200,
          headers: CORS,
          json: { cameras: [{ id: 1, name: 'Garage Cam', source: '0', is_active: false, status: 'disconnected' }] },
        });
      }
      return route.fulfill({ status: 200, headers: CORS, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/dashboard/cameras');
    await expect(page).toHaveURL(/\/dashboard\/cameras$/);
    await expect(page.getByText('Garage Cam', { exact: true })).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => sessionStorage.getItem('auth_header'))).toBe('Bearer active-session-token');

    const toggle401Promise = page.waitForResponse(
      res =>
        res.request().method() === 'POST' &&
        new URL(res.url()).pathname === '/cameras/1/toggle' &&
        res.status() === 401,
    );
    expireApi = true;
    await page.getByRole('switch', { name: /Garage Cam/ }).click();

    const toggleResponse = await toggle401Promise;
    expect(toggleResponse.status()).toBe(401);
    await assertSessionClearedAndRedirected(page, '/dashboard/cameras');
  });

  test('clears session and redirects to /login when filter request returns 401 on /dashboard/history', async ({ page }) => {
    let expireApi = false;
    await seedSessionOnce(page, 'seeded_active_history_once', 'Bearer active-session-token');

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS, json: ACTIVE_USER });
      if (pathname === '/auth/stream-token') {
        return route.fulfill({ status: 200, headers: CORS, json: { token: 'valid-stream-token', expires_in: 3600 } });
      }
      if (expireApi && pathname === '/history') {
        return route.fulfill({ status: 401, headers: CORS, json: { detail: 'Session expired' } });
      }
      if (pathname === '/history') {
        return route.fulfill({
          status: 200,
          headers: CORS,
          json: {
            events: [
              {
                id: 1,
                camera_id: 1,
                camera_name: 'Lobby Cam',
                type: 'fire',
                confidence: 0.94,
                timestamp: '2026-11-09T12:00:00Z',
                status: 'new',
                snapshot_path: null,
              },
            ],
            total: 1,
            max_id: 1,
          },
        });
      }
      return route.fulfill({ status: 200, headers: CORS, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/dashboard/history');
    await expect(page).toHaveURL(/\/dashboard\/history$/);
    await expect(page.getByText('Lobby Cam', { exact: true })).toBeVisible({ timeout: 10000 });
    expect(await page.evaluate(() => sessionStorage.getItem('auth_header'))).toBe('Bearer active-session-token');

    const history401Promise = page.waitForResponse(
      res =>
        res.request().method() === 'GET' &&
        new URL(res.url()).pathname === '/history' &&
        res.status() === 401,
    );
    expireApi = true;
    await page.locator('select').first().selectOption('fire');

    const historyResponse = await history401Promise;
    expect(historyResponse.status()).toBe(401);
    await assertSessionClearedAndRedirected(page, '/dashboard/history');
  });
});

test.describe('Initial-load HTTP 401 Expiry & /auth/callback Redirects', () => {
  for (const routePath of ['/dashboard', '/dashboard/cameras', '/dashboard/history']) {
    test(`clears expired session and redirects to /login on initial load of ${routePath}`, async ({ page }) => {
      await seedSessionOnce(page, 'seeded_expired_session_once', 'Bearer expired-session-token', {
        id: 1,
        username: 'expired_user',
        email: 'exp@gmail.com',
        role: 'user',
        is_active: true,
      });

      await page.route(/.*(18080|:8000)\/.*/, async route => {
        if (route.request().method() === 'OPTIONS') {
          return route.fulfill({ status: 200, headers: CORS });
        }
        return route.fulfill({
          status: 401,
          headers: CORS,
          json: { detail: 'Session expired' },
        });
      });
      await page.routeWebSocket('**/ws/**', () => {});

      const me401Promise = page.waitForResponse(
        res =>
          res.request().method() === 'GET' &&
          new URL(res.url()).pathname === '/users/me' &&
          res.status() === 401,
      );

      await page.goto(routePath);
      const meResponse = await me401Promise;
      expect(meResponse.status()).toBe(401);
      await assertSessionClearedAndRedirected(page, routePath);
    });
  }

  test('/auth/callback redirects to /login when /users/me fails with 401', async ({ page }) => {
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

  test('/auth/callback redirects to /login without calling /users/me when no session exists', async ({ page }) => {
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

  test('/auth/callback redirects to /dashboard when /users/me succeeds', async ({ page }) => {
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
