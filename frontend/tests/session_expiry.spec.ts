import { test, expect } from '@playwright/test';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

test.describe('Session Expiry (HTTP 401) & /auth/callback Redirects', () => {
  for (const routePath of ['/dashboard', '/dashboard/cameras', '/dashboard/history']) {
    test(`clears session and redirects to /login when backend returns 401 on ${routePath}`, async ({ page }) => {
      await page.addInitScript(() => {
        localStorage.removeItem('force_mock');
        if (!sessionStorage.getItem('seeded_expired_session_once')) {
          sessionStorage.setItem('seeded_expired_session_once', '1');
          sessionStorage.setItem('auth_header', 'Bearer expired-session-token');
          sessionStorage.setItem(
            'user_profile',
            JSON.stringify({ id: 1, username: 'expired_user', email: 'exp@gmail.com', role: 'user', is_active: true }),
          );
        }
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

      await page.goto(routePath);
      await expect(page).toHaveURL(/\/login/, { timeout: 10000 });

      const stored = await page.evaluate(() => ({
        authHeader: sessionStorage.getItem('auth_header'),
        userProfile: sessionStorage.getItem('user_profile'),
      }));
      expect(stored.authHeader).toBeNull();
      expect(stored.userProfile).toBeNull();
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
