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
        // Do not re-create the expired session after a full redirect to login.
        if (sessionStorage.getItem('expiry_fixture_seeded')) return;
        sessionStorage.setItem('expiry_fixture_seeded', '1');
        sessionStorage.setItem('auth_header', 'Bearer expired-session-token');
        sessionStorage.setItem(
          'user_profile',
          JSON.stringify({ id: 1, username: 'expired_user', email: 'exp@gmail.com', role: 'user', is_active: true }),
        );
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
      sessionStorage.clear();
    });
    await page.route(/.*(18080|:8000)\/users\/me$/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS });
      return route.fulfill({ status: 401, headers: CORS, json: { detail: 'Not authenticated' } });
    });

    await page.goto('/auth/callback');
    await expect(page).toHaveURL(/\/login/, { timeout: 10000 });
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
