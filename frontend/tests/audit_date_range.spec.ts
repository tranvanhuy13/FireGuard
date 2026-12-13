import { test, expect } from '@playwright/test';

test.use({ video: 'off', ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });

for (const language of ['vi', 'en'] as const) {
  test(`[TC_AUD_015] nhãn khoảng ngày audit, giới hạn ngày, request và đặt lại (${language})`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-04T12:00:00'));
    await page.addInitScript(lang => {
      localStorage.setItem('language', lang);
      sessionStorage.setItem('auth_header', 'Bearer offline-session');
      sessionStorage.setItem('user_profile', JSON.stringify({ id: '1', username: 'admin', role: 'admin' }));
    }, language);
    const queries: URLSearchParams[] = [];
    await page.route(/.*(18080|:8000)\/.*/, async route => {
      const url = new URL(route.request().url());
      let body: unknown = {};
      if (url.pathname === '/users/me') body = { id: 1, username: 'admin', role: 'admin', is_active: true };
      if (url.pathname === '/auth/stream-token') body = { token: 'offline', expires_in: 3600 };
      if (url.pathname === '/audit-log') {
        queries.push(url.searchParams);
        body = { logs: [], total: 0, max_id: 0 };
      }
      await route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    });
    await page.routeWebSocket('**/ws/**', () => {});
    await page.goto('/dashboard/audit-log');
    const from = page.getByLabel(language === 'vi' ? 'Từ ngày' : 'From date', { exact: true });
    const to = page.getByLabel(language === 'vi' ? 'Đến ngày' : 'To date', { exact: true });
    await expect(from).toBeVisible();
    await expect(to).toBeVisible();
    await expect(from).toHaveAttribute('max', '2026-12-04');
    await expect(to).toHaveAttribute('max', '2026-12-04');
    await from.fill('2026-12-03');
    await expect(to).toHaveAttribute('min', '2026-12-03');
    await to.fill('2026-12-04');
    await expect.poll(() => queries.at(-1)?.get('date_from')).toBe(new Date('2026-12-03T00:00:00').toISOString());
    await expect.poll(() => queries.at(-1)?.get('date_to')).toBe(new Date('2026-12-05T00:00:00').toISOString());
    // Direct input still cannot put an invalid range into application state.
    await from.fill('2026-12-05');
    await expect(from).toHaveValue('2026-12-03');
    await to.fill('2026-12-02');
    await expect(to).toHaveValue('2026-12-04');
    await from.fill('2026-12-04');
    await expect(from).toHaveValue('2026-12-04');
    await to.fill('2026-12-05');
    await expect(to).toHaveValue('2026-12-04');
    await from.fill('');
    await expect(to).not.toHaveAttribute('min');
    await to.fill('');
    await expect(from).toHaveValue('');
    await expect(to).toHaveValue('');
    // Returning to a recent query can use pageCache; export verifies the active filters.
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: /^(Export|Xuất) CSV$/ }).click();
    await download;
    expect(queries.at(-1)?.has('date_from')).toBe(false);
    expect(queries.at(-1)?.has('date_to')).toBe(false);
    await from.fill('2026-12-03');
    await to.fill('2026-12-03');
    await expect(from).toHaveAttribute('max', '2026-12-03');
    await page.getByRole('button', { name: language === 'vi' ? 'Xóa bộ lọc' : 'Clear Filters', exact: true }).first().click();
    await expect(from).toHaveValue('');
    await expect(to).toHaveValue('');
    await expect(from).toHaveAttribute('max', '2026-12-04');
  });
}
