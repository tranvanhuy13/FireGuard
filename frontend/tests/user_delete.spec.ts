import { test, expect } from '@playwright/test';

test.use({ video: 'off', ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });

for (const language of ['en', 'vi'] as const) {
  test(`[TC_USR_008] admin xác nhận xóa tài khoản, giữ nguyên dòng khi lỗi và thử lại (${language})`, async ({ page }) => {
    const actor = { id: 1, username: 'admin', email: 'admin@example.com', role: 'admin', is_active: true };
    let users = [
      { id: '1', username: 'admin', name: 'Administrator', role: 'admin', status: 'active' },
      { id: '2', username: 'member', name: 'Member', role: 'user', status: 'active' },
    ];
    let requests = 0;
    await page.addInitScript(({ actor, language }) => {
      sessionStorage.setItem('auth_header', 'Bearer isolated-test-session');
      sessionStorage.setItem('user_profile', JSON.stringify(actor));
      localStorage.setItem('language', language);
    }, { actor, language });
    await page.route(/.*(18080|:8000)\/.*/, async route => {
      const path = new URL(route.request().url()).pathname;
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ headers });
      if (path === '/users/me') return route.fulfill({ headers, json: actor });
      if (path === '/auth/stream-token') return route.fulfill({ headers, json: { token: 'test', expires_in: 3600 } });
      if (path === '/users') return route.fulfill({ headers, json: { users } });
      if (path === '/users/2' && route.request().method() === 'DELETE') {
        requests++;
        expect(route.request().headers().authorization).toBe('Bearer isolated-test-session');
        if (requests === 1) return route.fulfill({ status: 503, headers, json: { detail: 'Unavailable' } });
        users = users.filter(user => user.id !== '2');
        return route.fulfill({ headers, json: { status: 'ok' } });
      }
      return route.fulfill({ headers, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});
    await page.goto('/dashboard/users');
    const label = language === 'vi' ? 'Xóa người dùng' : 'Delete user';
    await expect(page.getByRole('button', { name: `${label}: admin`, exact: true })).toBeDisabled();
    const remove = page.getByRole('button', { name: `${label}: member`, exact: true });
    await remove.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('member');
    await dialog.getByRole('button', { name: language === 'vi' ? 'Hủy' : 'Cancel', exact: true }).click();
    expect(requests).toBe(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await remove.click();
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await expect(dialog.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('cell', { name: 'member', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: label, exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('cell', { name: 'member', exact: true })).toHaveCount(0);
    expect(requests).toBe(2);
    await page.reload();
    await expect(page.getByRole('cell', { name: 'Administrator', exact: false })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'member', exact: true })).toHaveCount(0);
  });
}
