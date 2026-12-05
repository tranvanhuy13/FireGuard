import { test, expect, Page } from '@playwright/test';
import { enableRealMode, loginUI, REAL_USER, hasRealUserCredentials } from './helpers';

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

async function setupProfileApi(
  page: Page,
  options?: { failProfileSave?: boolean },
) {
  const profileState = {
    id: 1,
    username: 'admin',
    email: 'admin@fireguard.ai',
    role: 'admin' as const,
    is_active: true,
    full_name: 'Admin User',
    fullName: 'Admin User',
    phone: '',
    avatar_url: '',
    avatarUrl: '',
  };

  const profileUpdateBodies: Array<Record<string, unknown>> = [];
  const passwordBodies: Array<Record<string, unknown>> = [];

  await enableRealMode(page);
  await page.addInitScript(profile => {
    sessionStorage.setItem('auth_header', 'Bearer profile-contract-session');
    sessionStorage.setItem('user_profile', JSON.stringify({
      id: String(profile.id),
      username: profile.username,
      fullName: profile.fullName,
      email: profile.email,
      role: profile.role,
      is_active: profile.is_active,
      phone: profile.phone,
      avatarUrl: profile.avatarUrl,
    }));
  }, profileState);

  await page.route(/.*(18080|:8000)\/.*/, async route => {
    const req = route.request();
    const method = req.method();
    if (method === 'OPTIONS') {
      return route.fulfill({ status: 200, headers: CORS_HEADERS });
    }
    const url = new URL(req.url());

    if (url.pathname === '/users/me' && method === 'GET') {
      return route.fulfill({ status: 200, headers: CORS_HEADERS, json: profileState });
    }
    if (url.pathname === '/users/me' && (method === 'PUT' || method === 'PATCH')) {
      const body = req.postDataJSON() as Record<string, unknown>;
      profileUpdateBodies.push(body);
      if (options?.failProfileSave) {
        return route.fulfill({
          status: 500,
          headers: CORS_HEADERS,
          json: { detail: 'Profile save outage' },
        });
      }
      if (typeof body.fullName === 'string') {
        profileState.fullName = body.fullName;
        profileState.full_name = body.fullName;
      }
      if (typeof body.phone === 'string') {
        profileState.phone = body.phone;
      }
      if (typeof body.avatarUrl === 'string') {
        profileState.avatarUrl = body.avatarUrl;
        profileState.avatar_url = body.avatarUrl;
      }
      return route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        json: { ...profileState, message: 'Profile updated successfully' },
      });
    }
    if ((url.pathname === '/users/change-password' || url.pathname === '/users/me/password') && (method === 'POST' || method === 'PUT')) {
      const body = req.postDataJSON() as { currentPassword?: string; newPassword?: string };
      passwordBodies.push(body);
      if (body.currentPassword === body.newPassword) {
        return route.fulfill({
          status: 400,
          headers: CORS_HEADERS,
          json: { detail: 'Mật khẩu mới không được trùng mật khẩu cũ' },
        });
      }
      return route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        json: { message: 'Password changed successfully' },
      });
    }
    if (url.pathname === '/auth/stream-token') {
      return route.fulfill({ status: 200, headers: CORS_HEADERS, json: { token: 't', expires_in: 3600 } });
    }
    return route.fulfill({ status: 200, headers: CORS_HEADERS, json: {} });
  });
  await page.routeWebSocket('**/ws/**', () => {});

  return { profileUpdateBodies, passwordBodies };
}

test.describe('Hồ sơ Người dùng & Dọn dẹp Tài khoản Liên kết (Profile Page)', () => {
  test('[TC_PRO_001] PRO_01: Truy cập /dashboard/profile hiển thị thông tin người dùng và vai trò', async ({ page }) => {
    await setupProfileApi(page);
    await page.goto('/dashboard/profile');
    await expect(page).toHaveURL(/.*\/dashboard\/profile/);
    await expect(page.locator('h1, h2, h3').first()).toBeVisible();

    const usernameField = page.locator('input[value="admin"]');
    await expect(usernameField).toBeVisible();
  });

  test('[TC_PRO_002] PRO_03: Nhập sai số điện thoại hiển thị thông báo lỗi, sửa đúng gửi PUT /users/me và lưu thành công', async ({ page }) => {
    const { profileUpdateBodies } = await setupProfileApi(page);
    await page.goto('/dashboard/profile');
    await expect(page).toHaveURL(/.*\/dashboard\/profile/);

    const phoneInput = page.locator('input[type="tel"]');
    await expect(phoneInput).toBeVisible();

    // 1. Nhập số điện thoại sai định dạng (chứa dấu gạch ngang)
    await phoneInput.fill('091-234-5678');
    await phoneInput.blur();

    const phoneError = page.getByText(/Số điện thoại không hợp lệ|Invalid phone number/);
    await expect(phoneError).toBeVisible();

    const saveButton = page.locator('button[type="submit"]:has-text("Lưu"), button[type="submit"]:has-text("Save")');
    await expect(saveButton).toBeEnabled();

    // 2. Sửa lại thành số điện thoại hợp lệ (9-11 chữ số)
    await phoneInput.fill('0912345678');
    await phoneInput.blur();
    await expect(phoneError).toHaveCount(0);

    // 3. Bấm nút Lưu thông tin và kiểm tra HTTP PUT /users/me + thông báo thành công
    await saveButton.click();
    const successMsg = page.locator('form').getByText(/thành công|successfully/i);
    await expect(successMsg).toBeVisible({ timeout: 5000 });
    expect(profileUpdateBodies.length).toBe(1);
    expect(profileUpdateBodies[0].phone).toBe('0912345678');
  });

  test('[TC_PRO_003] PRO_04: Phân tích giá trị biên (BVA) độ dài số điện thoại (8 số: lỗi, 9-11 số: hợp lệ, 12 số: lỗi)', async ({ page }) => {
    await setupProfileApi(page);
    await page.goto('/dashboard/profile');
    const phoneInput = page.locator('input[type="tel"]');
    const phoneError = page.getByText(/Số điện thoại không hợp lệ|Invalid phone number/);

    // Biên dưới - 1: 8 chữ số -> lỗi
    await phoneInput.fill('09123456');
    await phoneInput.blur();
    await expect(phoneError).toBeVisible();

    // Biên dưới (min): 9 chữ số -> hợp lệ
    await phoneInput.fill('091234567');
    await phoneInput.blur();
    await expect(phoneError).toHaveCount(0);

    // Biên trên (max): 11 chữ số -> hợp lệ
    await phoneInput.fill('09123456789');
    await phoneInput.blur();
    await expect(phoneError).toHaveCount(0);

    // Biên trên + 1: 12 chữ số -> lỗi
    await phoneInput.fill('091234567890');
    await phoneInput.blur();
    await expect(phoneError).toBeVisible();
  });

  test('[TC_PRO_004] PRO_05: XSS & Ký tự đặc biệt trong ô số điện thoại bị chặn bởi validation', async ({ page }) => {
    await setupProfileApi(page);
    await page.goto('/dashboard/profile');
    const phoneInput = page.locator('input[type="tel"]');
    const phoneError = page.getByText(/Số điện thoại không hợp lệ|Invalid phone number/);

    await phoneInput.fill('<script>alert(1)</script>');
    await phoneInput.blur();
    await expect(phoneError).toBeVisible();

    await phoneInput.fill("0912'; DROP TABLE users;--");
    await phoneInput.blur();
    await expect(phoneError).toBeVisible();
  });

  test('[TC_PRO_005] PRO_06: Đổi mật khẩu trên trang Profile: chặn mật khẩu trùng mật khẩu cũ, xác nhận không khớp, và gửi API đổi thành công', async ({ page }) => {
    const { passwordBodies } = await setupProfileApi(page);
    await page.goto('/dashboard/profile');
    const passwordInputs = page.locator('form').nth(1).locator('input[type="password"]');
    await expect(passwordInputs).toHaveCount(3);

    const currentPwd = passwordInputs.nth(0);
    const newPwd = passwordInputs.nth(1);
    const confirmPwd = passwordInputs.nth(2);
    const submitPwdBtn = page.locator('form').nth(1).locator('button[type="submit"]');

    // 1. Mật khẩu mới trùng mật khẩu hiện tại -> báo lỗi và nút lưu bị khóa
    await currentPwd.fill('AdminPass123');
    await newPwd.fill('AdminPass123');
    await confirmPwd.fill('AdminPass123');
    await expect(page.getByText(/không được trùng mật khẩu cũ|cannot be the same/i)).toBeVisible();
    await expect(submitPwdBtn).toBeDisabled();

    // 2. Xác nhận mật khẩu mới không khớp -> báo lỗi và nút lưu bị khóa
    await newPwd.fill('NewAdminPass123');
    await confirmPwd.fill('MismatchPass123');
    await expect(page.getByText(/không khớp|does not match/i)).toBeVisible();
    await expect(submitPwdBtn).toBeDisabled();

    // 3. Nhập hợp lệ và khớp -> nút lưu được mở khóa và gọi API POST /users/change-password
    await confirmPwd.fill('NewAdminPass123');
    await expect(submitPwdBtn).toBeEnabled();
    await submitPwdBtn.click();
    await expect(page.getByText(/Đổi mật khẩu thành công|Password updated successfully/i)).toBeVisible({ timeout: 5000 });
    expect(passwordBodies).toEqual([
      { currentPassword: 'AdminPass123', newPassword: 'NewAdminPass123' },
    ]);
  });

  test('[TC_PRO_006] PRO_07: Kiểm tra validation tải ảnh đại diện (chặn file không phải ảnh) và chuyển đổi giao diện Sáng / Tối', async ({ page }) => {
    await setupProfileApi(page);
    await page.goto('/dashboard/profile');

    // 1. Tải file không phải định dạng ảnh -> hiển thị thông báo lỗi định dạng
    const fileInput = page.locator('input[type="file"]');
    await fileInput.setInputFiles({
      name: 'malicious.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
    await expect(page.getByText(/JPG, PNG, WEBP/i).nth(1)).toBeVisible();

    // 2. Chuyển đổi giao diện Dark / Light
    const darkBtn = page.locator('button').filter({ hasText: /Chế độ Tối|Dark Mode/i }).first();
    await darkBtn.click();
    await expect(page.locator('html')).toHaveClass(/dark/);

    const lightBtn = page.locator('button').filter({ hasText: /Chế độ Sáng|Light Mode/i }).first();
    await lightBtn.click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('[TC_PRO_020] PRO_09: Hiển thị thông báo lỗi trên giao diện khi API PUT /users/me trả về HTTP 500', async ({ page }) => {
    await setupProfileApi(page, { failProfileSave: true });
    await page.goto('/dashboard/profile');

    const phoneInput = page.locator('input[type="tel"]');
    await phoneInput.fill('0912345678');
    const saveButton = page.locator('button[type="submit"]:has-text("Lưu"), button[type="submit"]:has-text("Save")');
    await saveButton.click();

    await expect(page.getByText('Profile save outage')).toBeVisible({ timeout: 5000 });
  });
});

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test.describe('Hồ sơ Người dùng — Real Backend E2E (không bật mock)', () => {
  test.skip(!hasRealUserCredentials, 'Set E2E_USERNAME and E2E_PASSWORD (with local BACKEND_URL) to run real-backend profile test');
  test('[TC_PRO_007] PRO_08: Đăng nhập thật và đổi mật khẩu với mật khẩu hiện tại sai nhận lỗi thật từ backend', async ({ page }) => {
    await enableRealMode(page);
    await loginUI(page, REAL_USER.username, REAL_USER.password);
    await page.waitForURL(/.*\/dashboard/, { timeout: 15000 });

    await page.goto('/dashboard/profile');
    await expect(page).toHaveURL(/.*\/dashboard\/profile/);

    const passwordInputs = page.locator('input[type="password"]');
    await expect(passwordInputs).toHaveCount(3);
    await passwordInputs.nth(0).fill('WrongCurrentPass999');
    await passwordInputs.nth(1).fill('NewValidPass123');
    await passwordInputs.nth(2).fill('NewValidPass123');

    const [response] = await Promise.all([
      page.waitForResponse(res => res.url().includes('/users/change-password') && res.request().method() === 'POST'),
      page.locator('button[type="submit"]').filter({ hasText: /Đổi mật khẩu|Update Password|Change Password/i }).click(),
    ]);

    expect(response.status()).toBe(400);
    await expect(page.getByText(/không chính xác|incorrect|failed|thất bại/i).first()).toBeVisible({ timeout: 5000 });
    await expect(page).toHaveURL(/.*\/dashboard\/profile/);
  });
});
