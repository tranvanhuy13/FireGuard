import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test.use({ video: 'off', ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });

for (const language of ['vi', 'en'] as const) {
  test(`audit target labels and CSV (${language})`, async ({ page }) => {
    const recipient = '0123456789abcdef0123456789ab81f4';
    const targets = ['user:vyvy', 'alert:46', 'camera:1', recipient, 'unknown:42'];
    const labels = language === 'vi'
      ? ['Người dùng: vyvy', 'Cảnh báo #46', 'Camera #1', 'Người nhận (…81f4)', 'unknown:42']
      : ['User: vyvy', 'Alert #46', 'Camera #1', 'Recipient (…81f4)', 'unknown:42'];
    await page.addInitScript(lang => {
      localStorage.setItem('language', lang);
      sessionStorage.setItem('auth_header', 'Bearer offline-session');
      sessionStorage.setItem('user_profile', JSON.stringify({ id: '1', username: 'admin', role: 'admin' }));
    }, language);
    await page.route('http://127.0.0.1:18080/**', async route => {
      const url = new URL(route.request().url());
      let body: unknown = {};
      if (url.pathname === '/users/me') body = { id: 1, username: 'admin', role: 'admin', is_active: true };
      if (url.pathname === '/auth/stream-token') body = { token: 'offline-media', expires_in: 3600 };
      if (url.pathname === '/audit-log') body = {
        logs: targets.map((target, i) => ({ id: i + 1, username: 'admin', timestamp: '2026-11-22T00:00:00Z',
          action: 'camera.add', target, detail: 'acknowledged' })), total: targets.length, max_id: targets.length,
      };
      await route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' } });
    });
    await page.goto('/dashboard/audit-log');
    for (let i = 0; i < labels.length; i++) {
      const cell = page.getByRole('cell', { name: labels[i], exact: true });
      await expect(cell).toBeVisible();
      await expect(cell).toHaveAttribute('title', targets[i]);
    }
    await page.getByRole('cell', { name: labels[3], exact: true }).hover();
    await expect(page.getByRole('columnheader')).toHaveCount(4);
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /^(Export|Xuất) CSV$/i }).click();
    const download = await downloadPromise;
    const csv = await readFile((await download.path())!, 'utf8');
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(6);
    for (const line of lines) expect(line.split(',')).toHaveLength(4);
    for (const label of labels) expect(csv).toContain(label);
  });
}
