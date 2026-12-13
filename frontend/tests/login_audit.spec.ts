import { test, expect } from '@playwright/test';

test.use({ video: 'off', ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });

for (const language of ['vi', 'en'] as const) {
  test(`[TC_AUD_016] hành động đăng nhập được dịch đúng trong bảng, bộ lọc và CSV (${language})`, async ({ page }) => {
    await page.addInitScript(lang => {
      localStorage.setItem('language', lang);
      sessionStorage.setItem('auth_header', 'Bearer offline-session');
      sessionStorage.setItem('user_profile', JSON.stringify({ id: '1', username: 'admin', role: 'admin' }));
    }, language);
    await page.route(/.*(18080|:8000)\/.*/, async route => {
      const path = new URL(route.request().url()).pathname;
      let body: unknown = {};
      if (path === '/users/me') body = { id: 1, username: 'admin', role: 'admin', is_active: true };
      if (path === '/auth/stream-token') body = { token: 'offline', expires_in: 3600 };
      if (path === '/audit-log') body = { logs: [{ id: 1, username: 'admin', timestamp: '2026-12-03T00:00:00Z', action: 'user.login', target: 'user:admin' }], total: 1, max_id: 1 };
      await route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    });
    await page.routeWebSocket('**/ws/**', () => {});
    await page.goto('/dashboard/audit-log');
    const label = language === 'vi' ? 'Đăng nhập' : 'Login';
    await expect(page.getByRole('cell', { name: label, exact: true })).toBeVisible();
    await expect(page.locator('option[value="user.login"]')).toHaveText(label);
    const request = page.waitForRequest(r => r.url().includes('/audit-log?') && new URL(r.url()).searchParams.get('action') === 'user.login');
    await page.locator('select').filter({ has: page.locator('option[value="user.login"]') }).selectOption('user.login');
    await request;
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /^(Export|Xuất) CSV$/ }).click();
    const { readFile } = await import('node:fs/promises');
    expect(await readFile((await (await download).path())!, 'utf8')).toContain(label);
  });
}
