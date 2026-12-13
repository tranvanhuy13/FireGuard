import { test, expect, testAccount } from './fixtures/login';

test.use({ video: 'off', ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}) });

test.describe('Kiểm thử lỗi điều hướng và trạng thái đăng nhập (Login Redirect Bug)', () => {
  test('[TC_LOGIN_020] Kiểm tra lưu trữ auth_header (Bearer session token) trong sessionStorage', async ({ page }) => {
    await page.goto('/login');
    await page.fill('#identifier', testAccount.username);
    await page.fill('#password', testAccount.password);
    await page.click('button[type="submit"]');

    await expect(page).toHaveURL(/.*\/dashboard/, { timeout: 10000 });

    // Kiểm tra sessionStorage có lưu auth_header (Bearer session token hoặc Basic fallback)
    const authHeader = await page.evaluate(() => sessionStorage.getItem('auth_header'));
    expect(authHeader).not.toBeNull();
    expect(authHeader).toMatch(/^(Bearer|Basic) \S+/);
  });

  test('[TC_LOGIN_021] Kiểm tra đăng nhập bằng Email thành công với backend cô lập', async ({ page }) => {
    await page.goto('/login');
    // Nhập email vào ô Tên đăng nhập hoặc Email
    await page.fill('#identifier', testAccount.email);
    await page.fill('#password', testAccount.password);
    await page.click('button[type="submit"]');

    await expect(page).toHaveURL(/.*\/dashboard/, { timeout: 10000 });

    // Kiểm tra sessionStorage có lưu auth_header thành công
    const authHeader = await page.evaluate(() => sessionStorage.getItem('auth_header'));
    expect(authHeader).not.toBeNull();
    expect(authHeader).toMatch(/^(Bearer|Basic) \S+/);
  });

  test('[TC_LOGIN_022] Chống Open Redirect khi tham số ?redirect trỏ ra domain ngoài và giữ redirect nội bộ hợp lệ', async ({ page }) => {
    await page.goto('/login?redirect=https://evil.example.com/phishing');
    await page.fill('#identifier', testAccount.username);
    await page.fill('#password', testAccount.password);
    await page.click('button[type="submit"]');

    // URL độc hại bên ngoài phải bị chặn và đưa về /dashboard mặc định
    await expect(page).toHaveURL(/\/dashboard$/, { timeout: 10000 });
  });

  for (const [name, redirect, destination] of [
    ['truy vấn nội bộ (internal query)', '/dashboard/history?search=https://camera.local:8080/feed#entry', '/dashboard/history?search=https://camera.local:8080/feed#entry'],
    ['ký tự điều khiển (control character)', '/\t/evil.example', '/dashboard'],
    ['chuẩn hóa authority (normalized authority)', '/a/..//evil.example', '/dashboard'],
  ]) {
    test(`[TC_LOGIN_054] kiểm tra hợp lệ redirect: ${name}`, async ({ page }) => {
      await page.goto(`/login?redirect=${encodeURIComponent(redirect)}`);
      await page.fill('#identifier', testAccount.username);
      await page.fill('#password', testAccount.password);
      await page.click('button[type="submit"]');
      await expect(page).toHaveURL(new URL(destination, test.info().project.use.baseURL!).href);
      expect(new URL(page.url()).origin).toBe(new URL(test.info().project.use.baseURL!).origin);
    });
  }

  test('[TC_LOGIN_023] Tự động xóa phiên và chuyển hướng về /login?redirect=... khi API trả về 401 (mất phiên đăng nhập)', async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded_expired_once')) {
        sessionStorage.setItem('seeded_expired_once', '1');
        sessionStorage.setItem('auth_header', 'Bearer expired-or-revoked-session-token');
        sessionStorage.setItem('user_profile', JSON.stringify({ id: '99', username: 'expired_user', role: 'user' }));
      }
    });

    await page.goto('/dashboard/history');

    // Khi token không hợp lệ (Backend trả 401), client tự động xóa sessionStorage và chuyển về /login kèm redirect
    await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard%2Fhistory/, { timeout: 10000 });
    const remainingAuth = await page.evaluate(() => sessionStorage.getItem('auth_header'));
    expect(remainingAuth).toBeNull();
  });
});
