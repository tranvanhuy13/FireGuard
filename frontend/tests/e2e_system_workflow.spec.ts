import { test, expect } from '@playwright/test';
import { REAL_USER, loginUI } from './helpers';

test.describe('E2E Quy trình Hoạt động Toàn diện Hệ thống (End-to-End System Workflow)', () => {
  test.beforeEach(async ({ page }) => {
    // Đăng nhập hệ thống với tài khoản quản trị thực tế
    await loginUI(page, REAL_USER.username, REAL_USER.password);
    await expect(page).toHaveURL(/.*\/dashboard/, { timeout: 15000 });
  });

  test('[TC_SYS_002] Xác thực Dashboard KPIs, Topbar và thông tin phiên quản trị viên', async ({ page }) => {
    // Kiểm tra hiển thị tiêu đề và thanh điều hướng
    await expect(page.locator('h2, h1').filter({ hasText: /Dashboard|Bảng điều khiển/i }).first()).toBeVisible({ timeout: 10000 });
    
    // Kiểm tra các khối chỉ số KPI tổng quan
    await expect(page.getByText(/TOTAL CAMERAS|TỔNG CAMERA/i).first()).toBeVisible();
    await expect(page.getByText(/ACTIVE CAMERAS|CAMERA HOẠT ĐỘNG/i).first()).toBeVisible();
    
    // Kiểm tra Topbar hiển thị vai trò Admin
    const userRoleBadge = page.locator('a[href*="profile"], header').filter({ hasText: /Admin/i }).first();
    await expect(userRoleBadge).toBeVisible();
  });
});
