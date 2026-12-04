import { test, expect, Page } from '@playwright/test';
import { enableRealMode } from './helpers';

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

async function setupAuditApi(page: Page) {
  const admin = { id: 1, username: 'audit_admin', email: 'admin@example.com', role: 'admin', is_active: true };
  const sampleLogs = [
    { id: 1, timestamp: '2026-11-26T10:00:00Z', username: 'alice', action: 'camera.add', target: 'camera:1' },
    { id: 2, timestamp: '2026-11-25T10:00:00Z', username: 'bob', action: 'user.update', target: 'user:2' },
  ];
  const recordedQueries: Array<{ action: string; sort: string; direction: string }> = [];

  await enableRealMode(page);
  await page.addInitScript(profile => {
    sessionStorage.setItem('auth_header', 'Bearer audit-contract-session');
    sessionStorage.setItem('user_profile', JSON.stringify(profile));
    localStorage.setItem('language', 'en');
  }, admin);

  await page.route(/.*(18080|:8000)\/.*/, async route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
    const url = new URL(route.request().url());
    if (url.pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS_HEADERS, json: admin });
    if (url.pathname === '/auth/stream-token') {
      return route.fulfill({ status: 200, headers: CORS_HEADERS, json: { token: 't', expires_in: 3600 } });
    }
    if (url.pathname === '/audit-log') {
      const action = url.searchParams.get('action') || '';
      const sort = url.searchParams.get('sort') || 'timestamp';
      const direction = url.searchParams.get('direction') || 'desc';
      const offset = Number(url.searchParams.get('offset') || 0);
      const limit = Number(url.searchParams.get('limit') || 10);
      recordedQueries.push({ action, sort, direction });

      let filtered = sampleLogs.filter(l => !action || l.action === action);
      filtered = [...filtered].sort((a, b) => {
        const cmp = String(a[sort as keyof typeof a] ?? '').localeCompare(String(b[sort as keyof typeof b] ?? ''));
        return direction === 'asc' ? cmp : -cmp;
      });
      return route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        json: { logs: filtered.slice(offset, offset + limit), total: filtered.length, max_id: 2 },
      });
    }
    return route.fulfill({ status: 200, headers: CORS_HEADERS, json: {} });
  });
  await page.routeWebSocket('**/ws/**', () => {});

  return { recordedQueries };
}

test.describe('Nhật ký Kiểm toán Hệ thống (Audit Log Page)', () => {
  test('[TC_AUD_001] AUD_01: Admin truy cập /dashboard/audit-log hiển thị bảng nhật ký và lọc theo hành động hoạt động đúng', async ({ page }) => {
    const { recordedQueries } = await setupAuditApi(page);
    await page.goto('/dashboard/audit-log');
    await expect(page).toHaveURL(/.*\/dashboard\/audit-log/);

    const header = page.locator('h1, h2, h3').first();
    await expect(header).toBeVisible();
    await expect(page.locator('button:has-text("Export"), button:has-text("Xuất")').first()).toBeVisible();

    const actionSelect = page.locator('select').first();
    await expect(actionSelect).toBeVisible();
    await expect(page.getByRole('table').getByText('alice', { exact: true })).toBeVisible();
    await expect(page.getByRole('table').getByText('bob', { exact: true })).toBeVisible();

    await actionSelect.selectOption('camera.add');
    await expect(actionSelect).toHaveValue('camera.add');
    await expect(page.getByRole('table').getByText('alice', { exact: true })).toBeVisible();
    await expect(page.getByRole('table').getByText('bob', { exact: true })).toHaveCount(0);
    expect(recordedQueries.some(q => q.action === 'camera.add')).toBe(true);

    // Date range inputs (<input type="date">) must both be visible and accept date values
    const dateInputs = page.locator('input[type="date"]');
    await expect(dateInputs).toHaveCount(2);
    await dateInputs.nth(0).fill('2026-12-01');
    await dateInputs.nth(1).fill('2026-12-03');
    await expect(dateInputs.nth(0)).toHaveValue('2026-12-01');
    await expect(dateInputs.nth(1)).toHaveValue('2026-12-03');
  });

  test('[TC_AUD_002] AUD_02: Bảng nhật ký hỗ trợ sắp xếp các cột khi click vào tiêu đề cột và đảo thứ tự dữ liệu', async ({ page }) => {
    const { recordedQueries } = await setupAuditApi(page);
    await page.goto('/dashboard/audit-log');
    const firstHeader = page.locator('table thead th').first();
    await expect(firstHeader).toBeVisible();

    await expect(page.locator('table tbody tr').first()).toContainText('alice');
    await firstHeader.click();
    await expect(page.locator('table tbody tr').first()).toContainText('bob');
    expect(recordedQueries.some(q => q.sort === 'timestamp' && q.direction === 'asc')).toBe(true);
  });

  test('[TC_AUD_003] AUD_03: Điều khiển phân trang (Pagination) chuyển trang Next/Previous và đổi số dòng hiển thị (10 -> 25)', async ({ page }) => {
    await enableRealMode(page);
    const admin = { id: 1, username: 'audit_admin', email: 'admin@example.com', role: 'admin', is_active: true };
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    const allLogs = Array.from({ length: 25 }, (_, i) => ({
      id: i + 1,
      timestamp: '2026-11-26T00:00:00Z',
      username: `operator-${i + 1}`,
      action: 'camera.add',
      target: `camera:${i + 1}`,
    }));

    await page.addInitScript(profile => {
      sessionStorage.setItem('auth_header', 'Bearer audit-page-session');
      sessionStorage.setItem('user_profile', JSON.stringify(profile));
      localStorage.setItem('language', 'en');
    }, admin);

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
      const url = new URL(route.request().url());
      if (url.pathname === '/users/me') return route.fulfill({ status: 200, headers, json: admin });
      if (url.pathname === '/auth/stream-token') return route.fulfill({ status: 200, headers, json: { token: 't', expires_in: 3600 } });
      if (url.pathname === '/audit-log') {
        const offset = Number(url.searchParams.get('offset') || 0);
        const limit = Number(url.searchParams.get('limit') || 10);
        return route.fulfill({ status: 200, headers, json: { logs: allLogs.slice(offset, offset + limit), total: 25, max_id: 25 } });
      }
      return route.fulfill({ status: 200, headers, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/dashboard/audit-log');
    await expect(page.getByText('Page 1 of 3')).toBeVisible();
    await expect(page.getByText('operator-1', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(page.getByText('Page 2 of 3')).toBeVisible();
    await expect(page.getByText('operator-11', { exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'Previous', exact: true }).click();
    await expect(page.getByText('Page 1 of 3')).toBeVisible();

    await page.locator('select').last().selectOption('25');
    await expect(page.getByText('Page 1 of 1')).toBeVisible();
    await expect(page.getByText('operator-25', { exact: true })).toBeVisible();
  });

  test('[TC_AUD_004] AUD_04: Bảng nhật ký hiển thị đúng 4 cột đều nhau (w-1/4) và không còn dòng mở rộng chi tiết', async ({ page }) => {
    await setupAuditApi(page);
    await page.goto('/dashboard/audit-log');
    const tableHeaders = page.locator('table thead th');
    await expect(tableHeaders).toHaveCount(4);
    for (let i = 0; i < 4; i++) {
      await expect(tableHeaders.nth(i)).toHaveClass(/w-1\/4/);
    }
  });

  test('[TC_AUD_005] AUD_05: Hiển thị trạng thái lỗi và nút Thử lại (Retry) khi API /audit-log gặp sự cố 500', async ({ page }) => {
    await enableRealMode(page);
    const admin = { id: 1, username: 'audit_admin', email: 'admin@example.com', role: 'admin', is_active: true };
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    let shouldFail = true;

    await page.addInitScript(profile => {
      sessionStorage.setItem('auth_header', 'Bearer audit-error-session');
      sessionStorage.setItem('user_profile', JSON.stringify(profile));
      localStorage.setItem('language', 'en');
    }, admin);

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
      const url = new URL(route.request().url());
      if (url.pathname === '/users/me') return route.fulfill({ status: 200, headers, json: admin });
      if (url.pathname === '/auth/stream-token') return route.fulfill({ status: 200, headers, json: { token: 't', expires_in: 3600 } });
      if (url.pathname === '/audit-log') {
        if (shouldFail) return route.fulfill({ status: 500, headers, json: { detail: 'DB outage' } });
        return route.fulfill({
          status: 200,
          headers,
          json: { logs: [{ id: 1, timestamp: '2026-11-26T00:00:00Z', username: 'audit_admin', action: 'camera.add', target: 'camera:1' }], total: 1, max_id: 1 },
        });
      }
      return route.fulfill({ status: 200, headers, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/dashboard/audit-log');
    const retryBtn = page.getByRole('button', { name: /Retry|Thử lại/i });
    await expect(retryBtn).toBeVisible();

    shouldFail = false;
    await retryBtn.click();
    await expect(page.getByRole('table').getByText('audit_admin')).toBeVisible();
  });
});
