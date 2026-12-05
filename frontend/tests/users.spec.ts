import { test, expect, Page } from '@playwright/test';
import { enableRealMode } from './helpers';

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

async function setupUsersApi(page: Page, options?: { failGetUsers?: boolean }) {
  const admin = { id: 1, username: 'admin', email: 'admin@example.com', role: 'admin', is_active: true };
  const usersList = [
    { id: '1', name: 'Admin User', username: 'admin', role: 'admin', status: 'active' },
    { id: '2', name: 'Operator User', username: 'operator', role: 'user', status: 'active' },
  ];
  const updateRequests: Array<{ userId: string; body: Record<string, unknown> }> = [];

  await enableRealMode(page);
  await page.addInitScript(profile => {
    sessionStorage.setItem('auth_header', 'Bearer users-contract-session');
    sessionStorage.setItem('user_profile', JSON.stringify({ ...profile, id: String(profile.id) }));
    localStorage.setItem('language', 'en');
  }, admin);

  await page.route(/.*(18080|:8000)\/.*/, async route => {
    const req = route.request();
    const method = req.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 200, headers: CORS_HEADERS });
    const url = new URL(req.url());
    if (url.pathname === '/users/me') return route.fulfill({ status: 200, headers: CORS_HEADERS, json: admin });
    if (url.pathname === '/auth/stream-token') {
      return route.fulfill({ status: 200, headers: CORS_HEADERS, json: { token: 't', expires_in: 3600 } });
    }
    if (url.pathname === '/users' && method === 'GET') {
      if (options?.failGetUsers) {
        return route.fulfill({ status: 500, headers: CORS_HEADERS, json: { detail: 'Database error' } });
      }
      return route.fulfill({ status: 200, headers: CORS_HEADERS, json: { users: usersList } });
    }
    if (url.pathname.startsWith('/users/') && method === 'PUT') {
      const userId = url.pathname.split('/')[2];
      const body = req.postDataJSON() as Record<string, unknown>;
      updateRequests.push({ userId, body });
      const target = usersList.find(u => u.id === userId);
      if (target) {
        if (typeof body.role === 'string') target.role = body.role;
        if (typeof body.status === 'string') target.status = body.status;
        return route.fulfill({ status: 200, headers: CORS_HEADERS, json: target });
      }
      return route.fulfill({ status: 404, headers: CORS_HEADERS, json: { detail: 'User not found' } });
    }
    return route.fulfill({ status: 200, headers: CORS_HEADERS, json: {} });
  });
  await page.routeWebSocket('**/ws/**', () => {});

  return { updateRequests };
}

test.describe('Quản trị Người dùng & Phân quyền Tài khoản (Users Management Page)', () => {
  test('[TC_USR_002] USR_01: Admin truy cập /dashboard/users hiển thị danh sách người dùng từ API thật', async ({ page }) => {
    await setupUsersApi(page);
    await page.goto('/dashboard/users');
    await expect(page).toHaveURL(/.*\/dashboard\/users/);

    const header = page.locator('h1, h2, h3').first();
    await expect(header).toBeVisible();

    const table = page.locator('table');
    await expect(table.first()).toBeVisible();
    await expect(page.locator('table tbody tr')).toHaveCount(2);

    const roleHeader = page.locator('th:has-text("Role"), th:has-text("Vai trò")');
    await expect(roleHeader.first()).toBeVisible();
  });

  test('[TC_USR_003] USR_03: Nút chuyển đổi trạng thái Hoạt động / Khóa tài khoản (Active/Blocked) và bảo vệ dòng tài khoản (You)', async ({ page }) => {
    await setupUsersApi(page);
    await page.goto('/dashboard/users');
    const statusBadges = page.locator('table [data-status="active"], table [data-status="blocked"]');
    await expect(statusBadges.first()).toBeVisible();

    const selfRow = page.locator('table tbody tr').filter({ hasText: '(You)' });
    await expect(selfRow).toBeVisible();
    await expect(selfRow.locator('select')).toBeDisabled();
    await expect(selfRow.locator('button').first()).toBeDisabled();
    await expect(selfRow.locator('button').nth(1)).toBeDisabled();
  });

  test('[TC_USR_004] USR_04: Admin thay đổi vai trò (Role), khóa tài khoản khác và hiển thị lỗi khi API trả về 409 Conflict', async ({ page }) => {
    const admin = { id: 1, username: 'admin_boss', email: 'boss@example.com', role: 'admin', is_active: true };
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    const usersList = [
      { id: '1', name: 'Admin Boss', username: 'admin_boss', role: 'admin', status: 'active' },
      { id: '2', name: 'Member Two', username: 'member_two', role: 'user', status: 'active' },
    ];
    let failWith409 = false;

    await enableRealMode(page);
    await page.addInitScript(profile => {
      sessionStorage.setItem('auth_header', 'Bearer users-mgmt-session');
      sessionStorage.setItem('user_profile', JSON.stringify({ ...profile, id: String(profile.id) }));
      localStorage.setItem('language', 'en');
    }, admin);

    await page.route(/.*(18080|:8000)\/.*/, async route => {
      const method = route.request().method();
      if (method === 'OPTIONS') return route.fulfill({ status: 200, headers });
      const url = new URL(route.request().url());
      if (url.pathname === '/users/me') return route.fulfill({ status: 200, headers, json: admin });
      if (url.pathname === '/auth/stream-token') return route.fulfill({ status: 200, headers, json: { token: 't', expires_in: 3600 } });
      if (url.pathname === '/users' && method === 'GET') {
        return route.fulfill({ status: 200, headers, json: { users: usersList } });
      }
      if (url.pathname === '/users/2' && method === 'PUT') {
        if (failWith409) {
          return route.fulfill({ status: 409, headers, json: { detail: 'Account must verify its email first' } });
        }
        const body = route.request().postDataJSON();
        if (body.role) usersList[1].role = body.role;
        if (body.status) usersList[1].status = body.status;
        return route.fulfill({ status: 200, headers, json: usersList[1] });
      }
      return route.fulfill({ status: 200, headers, json: {} });
    });
    await page.routeWebSocket('**/ws/**', () => {});

    await page.goto('/dashboard/users');
    const memberRow = page.locator('table tbody tr').filter({ hasText: 'member_two' });
    await expect(memberRow).toBeVisible();

    await memberRow.locator('select').selectOption('admin');
    await expect(memberRow.locator('select')).toHaveValue('admin');

    await memberRow.locator('button').first().click();
    await expect(memberRow.locator('[data-status="blocked"]')).toBeVisible();

    failWith409 = true;
    await memberRow.locator('button').first().click();
    await expect(page.getByText('Account must verify its email first')).toBeVisible();
  });

  test('[TC_USR_007] USR_05: Hiển thị thông báo lỗi trên giao diện khi GET /users trả về HTTP 500', async ({ page }) => {
    await setupUsersApi(page, { failGetUsers: true });
    await page.goto('/dashboard/users');

    const errorBox = page.locator('div.bg-red-50.text-red-600');
    await expect(errorBox).toBeVisible({ timeout: 5000 });
    await expect(errorBox).toContainText(/Error|Lỗi/i);
  });
});
