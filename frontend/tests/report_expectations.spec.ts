import { test, expect } from '@playwright/test';

const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };

test('[TC_CAM_019] tên camera hiển thị dưới dạng văn bản thuần ở cả dạng lưới và bảng, kể cả tên dài', async ({ page }) => {
  const name = '<script>window.cameraNameExecuted=true</script>';
  const longName = 'A'.repeat(255);
  await page.addInitScript(() => {
    sessionStorage.setItem('auth_header', 'Bearer fixture');
    sessionStorage.setItem('user_profile', JSON.stringify({ id: 1, username: 'review', role: 'admin', is_active: true }));
  });
  await page.route(/.*(18080|:8000)\/.*/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const p = new URL(route.request().url()).pathname;
    const json = p === '/users/me' ? { id: 1, username: 'review', role: 'admin', is_active: true }
      : p === '/auth/stream-token' ? { token: 'fixture', expires_in: 3600 }
      : p === '/cameras' ? { cameras: [name, longName].map((name, i) => ({ id: i + 1, name, source: '0', is_active: false })) } : {};
    return route.fulfill({ status: 200, headers, json });
  });
  await page.routeWebSocket('**/ws/**', () => {});
  await page.goto('/dashboard/cameras');
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByText(longName, { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Table', exact: true }).click();
  await expect(page.getByRole('cell', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('cell', { name: longName, exact: true })).toBeVisible();
  expect(await page.evaluate(() => 'cameraNameExecuted' in window)).toBe(false);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    await page.evaluate(() => window.innerWidth),
  );
});

test('[TC_RST_019] tải lại trang ở bước 2 đặt lại mật khẩu yêu cầu nhập lại OTP và không lưu OTP', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('resetEmail', 'reset@example.com'));
  let verified = 0;
  await page.route(/.*(18080|:8000)\/.*/, route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 200, headers });
    const verify = new URL(route.request().url()).pathname === '/auth/verify-reset-otp';
    if (verify) verified++;
    return route.fulfill({ status: verify ? 200 : 401, headers, json: verify ? { expires_in: 300 } : { detail: 'Not authenticated' } });
  });
  await page.goto('/reset-password');
  const digits = page.locator('input[maxlength="1"]');
  await expect(digits).toHaveCount(6);
  for (let i = 0; i < 6; i++) await digits.nth(i).fill(String(i + 1));
  await expect(page.locator('input[type="password"]').first()).toBeVisible();
  expect(verified).toBe(1);
  expect(await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }))).not.toContain('123456');
  expect(page.url()).not.toContain('123456');
  await page.reload();
  await expect(page.locator('input[maxlength="1"]')).toHaveCount(6);
  await expect(page.locator('input[type="password"]')).toHaveCount(0);
});
