import { test, expect } from '@playwright/test';
import {
  newUser,
  fillRegister,
  submitRegister,
  loginUI,
  logoutUI,
  forgotPasswordUI,
  enableRealMode,
  REAL_USER,
  hasRealUserCredentials,
  hasRealUserEmail,
} from './helpers';

const AUTH_CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
};

// ============================================================================
// 1. KIỂM THỬ ĐĂNG KÝ TÀI KHOẢN (REGISTER - /register)
// ============================================================================
test.describe('1. Đăng ký tài khoản (Register)', () => {
  let signupBodies: Array<Record<string, unknown>> = [];

  test.beforeEach(async ({ page }) => {
    signupBodies = [];
    await enableRealMode(page);
    await page.route(/.*(18080|:8000)\/auth\/signup/, async route => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 200, headers: AUTH_CORS_HEADERS });
      }
      const body = route.request().postDataJSON() as Record<string, unknown>;
      signupBodies.push(body);
      return route.fulfill({
        status: 200,
        headers: AUTH_CORS_HEADERS,
        json: { id: 101, username: body.username },
      });
    });
  });

  test('[TC_REG_007] REG_01: Đăng ký thành công -> Gửi POST /auth/signup và chuyển sang màn hình xác thực OTP', async ({ page }) => {
    const u = newUser();
    await submitRegister(page, u);

    // Chờ chuyển hướng sang /verify-otp với target email
    await expect(page).toHaveURL(new RegExp(`/verify-otp\\?target=.*`), { timeout: 10000 });
    await expect(page.locator('h2')).toContainText(/Xác thực OTP|Verify OTP/i);
    expect(signupBodies).toEqual([
      { username: u.username, email: u.email.toLowerCase(), password: u.password },
    ]);
  });

  test('[TC_REG_008] REG_02: Để trống tất cả các trường -> Nút Đăng ký bị vô hiệu hóa (disabled)', async ({ page }) => {
    await page.goto('/register');
    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeDisabled();
  });

  test('[TC_REG_009] REG_03: Username quá ngắn (< 3 ký tự) -> Báo lỗi', async ({ page }) => {
    const u = newUser();
    await submitRegister(page, { ...u, username: 'ab' });

    await expect(page.locator('p.text-red-600').first()).toContainText(/3 ký tự|3 characters/i);
    expect(signupBodies).toHaveLength(0);
  });

  test('[TC_REG_010] REG_04: Username chứa ký tự đặc biệt -> Báo lỗi', async ({ page }) => {
    const u = newUser();
    await submitRegister(page, { ...u, username: 'user@#$' });

    await expect(page.locator('p.text-red-600').first()).toContainText(/ký tự đặc biệt|special characters/i);
    expect(signupBodies).toHaveLength(0);
  });

  test('[TC_REG_011] REG_05: Email không đúng định dạng Gmail -> Báo lỗi validation', async ({ page }) => {
    const u = newUser();
    await submitRegister(page, { ...u, email: 'invalid_user@notgmail.com' });

    await expect(page.locator('p.text-red-600').first()).toContainText(/Gmail/i);
    expect(signupBodies).toHaveLength(0);
  });

  test('[TC_REG_012] REG_07: Mật khẩu xác nhận không khớp -> Nút Đăng ký bị vô hiệu hóa (disabled)', async ({ page }) => {
    const u = newUser();
    await fillRegister(page, { ...u, confirmPassword: 'DifferentPassword123' });
    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeDisabled();
  });

  test('[TC_REG_013] REG_09: Password Requirements hiển thị checklist 4 điều kiện khi nhập mật khẩu', async ({ page }) => {
    await page.goto('/register');
    await page.fill('#password', 'a');
    const checklist = page.getByText(/Yêu cầu mật khẩu|Password requirements/i);
    await expect(checklist.first()).toBeVisible();
  });

  test('[TC_REG_014] REG_10: Password Strength Meter phản ánh độ mạnh của mật khẩu theo thời gian thực', async ({ page }) => {
    await page.goto('/register');
    const passInput = page.locator('#password');
    await passInput.fill('abc');
    await expect(page.getByText(/^(Yếu|Weak)$/i).first()).toBeVisible();
    await passInput.fill('Abcdefgh1');
    await expect(page.getByText(/^(Mạnh|Strong)$/i).first()).toBeVisible();
  });

  test('[TC_REG_015] REG_11: Nút Đăng ký được kích hoạt (enabled) khi mật khẩu hợp lệ và xác nhận khớp', async ({ page }) => {
    const u = newUser();
    await fillRegister(page, u);
    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeEnabled();
  });

  test('[TC_REG_016] REG_08: Chưa tích đồng ý điều khoản (Terms) -> Báo lỗi', async ({ page }) => {
    const u = newUser();
    await submitRegister(page, u, false);

    await expect(page.locator('p.text-red-600').first()).toContainText(/điều khoản|terms/i);
    expect(signupBodies).toHaveLength(0);
  });
});

// ============================================================================
// 2. KIỂM THỬ XÁC THỰC MÃ OTP (VERIFY OTP - /verify-otp)
// ============================================================================
test.describe('2. Xác thực OTP (Verify OTP)', () => {
  let verifyBodies: Array<{ email?: string; otp?: string }> = [];

  test.beforeEach(async ({ page }) => {
    verifyBodies = [];
    await enableRealMode(page);
    await page.route(/.*(18080|:8000)\/auth\/verify-otp/, async route => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 200, headers: AUTH_CORS_HEADERS });
      }
      const body = route.request().postDataJSON() as { email?: string; otp?: string };
      verifyBodies.push(body);
      if (body.otp === '123456') {
        return route.fulfill({ status: 200, headers: AUTH_CORS_HEADERS, json: { message: 'Account verified' } });
      }
      return route.fulfill({ status: 400, headers: AUTH_CORS_HEADERS, json: { detail: 'Invalid OTP' } });
    });
  });

  test('[TC_OTP_005] OTP_02: Giao diện hiển thị đủ 6 ô số, gửi POST /auth/verify-otp và chuyển về /login?verified=true', async ({ page }) => {
    const u = newUser();
    await page.goto(`/verify-otp?target=${encodeURIComponent(u.email)}`);

    const otpInputs = page.locator('input[type="text"]');
    await expect(otpInputs).toHaveCount(6);

    const [localPart, domain] = u.email.split('@');
    await expect(page.locator('p span.font-semibold')).toHaveText(
      `${localPart.charAt(0)}***@${domain}`
    );

    for (let i = 0; i < 5; i++) {
      await otpInputs.nth(i).fill(String(i + 1));
      await expect(otpInputs.nth(i)).toHaveValue(String(i + 1));
    }
    await otpInputs.nth(5).fill('6');
    await expect(page).toHaveURL(/\/login\?verified=true$/, {
      timeout: 10000,
    });
    expect(verifyBodies).toEqual([{ email: u.email.toLowerCase(), otp: '123456' }]);
  });

  test('[TC_OTP_006] OTP_03: Hiển thị bộ đếm thời gian hết hạn mã OTP', async ({ page }) => {
    const u = newUser();
    await page.goto(`/verify-otp?target=${encodeURIComponent(u.email)}`);

    const timerText = page.locator('div:has-text("Mã hết hạn sau"), div:has-text("expires"), div:has-text("Hết hạn")');
    await expect(timerText.first()).toBeVisible();
  });

  test('[TC_OTP_007] OTP_04: Nhập mã OTP sai báo lỗi, quá 5 lần bị khóa (429), nhấn Gửi lại mã mở khóa và xác thực thành công', async ({ page }) => {
    await enableRealMode(page);
    let mode: 'invalid' | 'locked' | 'ok' = 'invalid';
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    await page.route(/.*(18080|:8000)\/auth\/(verify-otp|resend-otp)/, async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 200, headers });
        return;
      }
      if (route.request().url().includes('/resend-otp')) {
        mode = 'ok';
        await route.fulfill({ status: 200, headers, json: { message: 'OTP sent' } });
        return;
      }
      if (mode === 'invalid') {
        await route.fulfill({ status: 400, headers, json: { detail: 'Invalid OTP' } });
      } else if (mode === 'locked') {
        await route.fulfill({ status: 429, headers, json: { detail: 'Too many attempts. Please request a new code.' } });
      } else {
        await route.fulfill({ status: 200, headers, json: { message: 'Account verified' } });
      }
    });

    await page.goto('/verify-otp?target=otpcheck@gmail.com');
    const otpInputs = page.locator('input[type="text"]');
    await expect(otpInputs).toHaveCount(6);

    // 1. Nhập sai OTP -> Hiển thị lỗi
    for (let i = 0; i < 6; i++) await otpInputs.nth(i).fill('1');
    await expect(page.locator('div.bg-red-50')).toBeVisible();

    // 2. Nhập sai lần nữa gặp HTTP 429 -> Khóa nhập OTP và hiển thị nút Gửi lại mã
    mode = 'locked';
    await otpInputs.first().fill('2');
    const resendBtn = page.getByRole('button', { name: /Gửi lại mã|Resend/i });
    await expect(resendBtn).toBeVisible();

    // 3. Nhấn Gửi lại mã -> mở khóa ô OTP, nhập mã đúng -> Điều hướng về /login?verified=true
    await resendBtn.click();
    await expect(otpInputs.first()).toHaveValue('');
    for (let i = 0; i < 6; i++) await otpInputs.nth(i).fill(String(i + 1));
    await expect(page).toHaveURL(/\/login\?verified=true/, { timeout: 10000 });
  });
});

// ============================================================================
// 3. KIỂM THỬ ĐĂNG NHẬP (LOGIN - /login)
// ============================================================================
test.describe('3. Đăng nhập (Login)', () => {
  test('[TC_LOGIN_009] LOG_02: Để trống trường -> Báo lỗi yêu cầu nhập đầy đủ', async ({ page }) => {
    await page.goto('/login');
    await page.click('button[type="submit"]');

    await expect(page.locator('p.text-red-600').first()).toBeVisible();
  });

  test('[TC_LOGIN_010] LOG_03: Mật khẩu dưới 8 ký tự -> Báo lỗi', async ({ page }) => {
    await page.goto('/login');
    await page.fill('#identifier', 'admin');
    await page.fill('#password', '12345');
    await page.click('button[type="submit"]');

    await expect(page.locator('p.text-red-600').first()).toBeVisible();
  });

  test('[TC_LOGIN_011] LOG_04: Sai mật khẩu -> Gửi Authorization Basic và báo lỗi không chính xác', async ({ page }) => {
    await enableRealMode(page);
    let authHeaderSeen = '';
    await page.route(/.*(18080|:8000)\/auth\/login/, async route => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 200, headers: AUTH_CORS_HEADERS });
      }
      authHeaderSeen = route.request().headers()['authorization'] || '';
      return route.fulfill({ status: 401, headers: AUTH_CORS_HEADERS, json: { detail: 'Incorrect username or password' } });
    });
    await loginUI(page, 'admin', 'WrongPassword123', false, false);

    const alert = page.locator('div.bg-red-50, div.text-red-600');
    await expect(alert.first()).toContainText(/không chính xác|sai|invalid|incorrect/i, { timeout: 5000 });
    expect(authHeaderSeen).toMatch(/^Basic /);
    await expect(page).toHaveURL(/.*\/login/);
  });

  test('[TC_LOGIN_012] LOG_05: Tài khoản không tồn tại -> Báo lỗi bảo mật chung (anti-enumeration)', async ({ page }) => {
    await enableRealMode(page);
    let authHeaderSeen = '';
    await page.route(/.*(18080|:8000)\/auth\/login/, async route => {
      if (route.request().method() === 'OPTIONS') {
        return route.fulfill({ status: 200, headers: AUTH_CORS_HEADERS });
      }
      authHeaderSeen = route.request().headers()['authorization'] || '';
      return route.fulfill({ status: 401, headers: AUTH_CORS_HEADERS, json: { detail: 'Incorrect username or password' } });
    });
    await loginUI(page, 'non_existing_user_999', 'Password123', false, false);

    const alert = page.locator('div.bg-red-50, div.text-red-600');
    await expect(alert.first()).toContainText(/không chính xác|sai|invalid|incorrect/i, { timeout: 5000 });
    expect(authHeaderSeen).toMatch(/^Basic /);
  });

  test('[TC_LOGIN_013] LOG_11: Bị giới hạn tốc độ đăng nhập (429 Rate Limit) -> Khóa nút đăng nhập và hiển thị đếm ngược', async ({ page }) => {
    await enableRealMode(page);
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'retry-after': '45' };
    await page.route(/.*(18080|:8000)\/auth\/login/, async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 200, headers });
        return;
      }
      await route.fulfill({ status: 429, headers, json: { detail: 'LOGIN_RATE_LIMITED' } });
    });

    await loginUI(page, 'ratelimited_user', 'Password123', false, false);
    await expect(page.getByRole('status')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
  });

  test('[TC_LOGIN_014] LOG_12: Tài khoản bị khóa (403 Account blocked) hoặc chưa xác thực (403 Account not verified) hiển thị thông báo lỗi phù hợp', async ({ page }) => {
    await enableRealMode(page);
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
    let detail = 'Account blocked';
    await page.route(/.*(18080|:8000)\/auth\/login/, async (route) => {
      if (route.request().method() === 'OPTIONS') {
        await route.fulfill({ status: 200, headers });
        return;
      }
      await route.fulfill({ status: 403, headers, json: { detail } });
    });

    await loginUI(page, 'blocked_user', 'Password123', false, false);
    const alert = page.locator('div.bg-red-50, div.text-red-600').first();
    await expect(alert).toContainText(/khóa|blocked/i);

    detail = 'Account not verified';
    await loginUI(page, 'pending@gmail.com', 'Password123', false, false);
    await expect(alert).toContainText(/chưa.*kích hoạt|chưa.*xác thực|not verified/i);
    await expect(page).toHaveURL(/.*\/login/);
  });

  test('[TC_LOGIN_015] LOG_06: Bật/tắt hiển thị mật khẩu (Eye Toggle)', async ({ page }) => {
    await page.goto('/login');
    const passInput = page.locator('#password');
    const eyeBtn = page.locator('button:has(svg.lucide-eye), button:has(svg.lucide-eye-off)');

    await passInput.fill('SecretPassword123');
    await expect(passInput).toHaveAttribute('type', 'password');

    // Bấm hiện mật khẩu
    await eyeBtn.first().click();
    await expect(passInput).toHaveAttribute('type', 'text');
  });

  test('[TC_LOGIN_016] LOG_07: Ghi nhớ đăng nhập (Remember me) lưu username vào localStorage và tự điền lại khi quay về /login', async ({ page }) => {
    await page.goto('/login');
    await page.fill('#identifier', 'rememberedUser');
    await page.fill('#password', 'Password123');
    await page.check('#remember-me');
    await page.click('button[type="submit"]');

    // Kiểm tra localStorage và tự điền lại khi mở lại /login
    const saved = await page.evaluate(() => localStorage.getItem('remembered_username'));
    expect(saved).toBe('rememberedUser');
    await page.goto('/login');
    await expect(page.locator('#identifier')).toHaveValue('rememberedUser');
  });

  test('[TC_LOGIN_017] LOG_08: Click link "Quên mật khẩu?" -> Chuyển đến /forgot-password', async ({ page }) => {
    await page.goto('/login');
    await page.click('a[href="/forgot-password"]');

    await expect(page).toHaveURL(/.*\/forgot-password/);
  });

  test('[TC_LOGIN_018] LOG_09: Bấm link "Quay lại trang chủ" từ trang đăng nhập', async ({ page }) => {
    await page.goto('/login');
    await page.click('a[href="/"]');

    await expect(page).toHaveURL('/');
  });
});

test.use({ trace: 'off', screenshot: 'off', video: 'off' });

// ============================================================================
// 4. KIỂM THỬ ĐĂNG XUẤT (LOGOUT)
// ============================================================================
test.describe('4. Đăng xuất (Logout)', () => {
  test.skip(!hasRealUserCredentials, 'Set E2E_USERNAME and E2E_PASSWORD (with local BACKEND_URL) to run real-backend logout test');
  test('[TC_LOGIN_019] OUT_02: Sau khi đăng xuất, sessionStorage được dọn dẹp sạch', async ({ page }) => {
    await loginUI(page, REAL_USER.username, REAL_USER.password);
    await expect(page).toHaveURL(/.*\/dashboard/);

    await logoutUI(page);

    // Kiểm tra sessionStorage đã bị xóa thông tin user
    const profile = await page.evaluate(() => sessionStorage.getItem('user_profile'));
    expect(profile).toBeNull();
  });
});

// ============================================================================
// 5. KIỂM THỬ QUÊN VÀ ĐẶT LẠI MẬT KHẨU (FORGOT & RESET PASSWORD)
// ============================================================================
test.describe('5. Quên & Đặt lại mật khẩu (Forgot & Reset Password)', () => {
  test('[TC_RST_009] FGT_01: Để trống email và blur -> Nút gửi bị disabled và báo lỗi', async ({ page }) => {
    await page.goto('/forgot-password');
    // Khi email trống, nút submit bị disabled theo logic bảo vệ
    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeDisabled();

    // Focus vào input email rồi click ra ngoài để kích hoạt onBlur
    await page.locator('#email').click();
    await page.locator('h2').click();
    await expect(page.locator('p.text-red-600, p:has(svg.lucide-alert-circle)').first()).toBeVisible();
  });

  test('[TC_RST_010] FGT_02: Nhập email sai định dạng -> Báo lỗi email không hợp lệ', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.locator('#email').fill('not-an-email');
    await page.locator('h2').click();

    await expect(page.locator('p.text-red-600, p:has(svg.lucide-alert-circle)').first()).toBeVisible();
  });

  test('[TC_RST_011] FGT_04: Link "Quay lại đăng nhập" từ trang Quên mật khẩu', async ({ page }) => {
    await page.goto('/forgot-password');
    await page.click('a[href="/login"]');

    await expect(page).toHaveURL(/.*\/login/);
  });

  test('[TC_RST_012] FGT_05: Vào thẳng /reset-password khi chưa có phiên -> Chuyển hướng về /forgot-password', async ({ page }) => {
    await page.goto('/reset-password');
    await page.evaluate(() => sessionStorage.removeItem('resetEmail'));
    await page.reload();

    await expect(page).toHaveURL(/.*\/forgot-password/);
  });

  test.describe('Real Backend Forgot Password', () => {
    test.skip(!hasRealUserEmail, 'Set E2E_EMAIL (with local BACKEND_URL) to run real-backend forgot-password test');

    test('[TC_RST_013] FGT_06: Chế độ Real Backend: Gửi yêu cầu quên mật khẩu thành công -> Điều hướng sang /reset-password (Commit 654c4c0)', async ({ page }) => {
      await enableRealMode(page);
      await forgotPasswordUI(page, REAL_USER.email);

      // Sau khi Real Backend phản hồi 200 OK, form hiển thị thông báo thành công và chuyển sang /reset-password
      await expect(page).toHaveURL(/.*\/reset-password/, { timeout: 10000 });
    });
  });

  test('[TC_RST_014] RST_01: Màn hình /reset-password hiển thị đầy đủ 6 ô OTP, bộ đếm thời gian và email đã che mờ', async ({ page }) => {
    await page.goto('/forgot-password');
    // Khởi tạo phiên hợp lệ trong sessionStorage
    await page.evaluate(() => {
      sessionStorage.setItem('resetEmail', 'admin@fireguard.ai');
      sessionStorage.setItem('resetExpiresAt', (Date.now() + 120000).toString());
      sessionStorage.setItem('resetAttempts', '5');
    });
    await page.goto('/reset-password');

    // Kiểm tra email bị che mờ
    await expect(page.locator('text=ad***@fireguard.ai')).toBeVisible();

    // Kiểm tra đủ 6 ô nhập OTP
    const otpInputs = page.locator('input[inputmode="numeric"]');
    await expect(otpInputs).toHaveCount(6);

    // Kiểm tra bộ đếm thời gian còn hiệu lực
    const timer = page.locator('span.font-mono');
    await expect(timer.first()).toBeVisible();
  });

  test('[TC_RST_015] RST_02: Nhập sai mã OTP -> Báo lỗi mã không hợp lệ và số lần thử giảm', async ({ page }) => {
    await page.route('**/auth/verify-reset-otp', async (route) => {
      await route.fulfill({ status: 400, json: { detail: "INVALID_OTP" } });
    });
    await page.goto('/forgot-password');
    await page.evaluate(() => {
      sessionStorage.setItem('resetEmail', 'reset-test@example.com');
      sessionStorage.setItem('resetExpiresAt', (Date.now() + 120000).toString());
      sessionStorage.setItem('resetAttempts', '5');
    });
    await page.goto('/reset-password');

    // Nhập mã OTP sai
    const otpInputs = page.locator('input[inputmode="numeric"]');
    for (let i = 0; i < 6; i++) {
      await otpInputs.nth(i).fill('9');
    }

    // Kiểm tra thông báo lỗi hiển thị
    const errorAlert = page.locator('div.bg-red-50');
    await expect(errorAlert.first()).toBeVisible({ timeout: 5000 });
  });

  test('[TC_RST_016] RST_04: Giai đoạn 2 - Kiểm tra validation quy tắc mật khẩu mới (BUG-010)', async ({ page }) => {
    await page.route('**/auth/verify-reset-otp', async (route) => {
      await route.fulfill({ status: 200, json: { message: "OTP verified", expires_in: 600 } });
    });
    await page.goto('/forgot-password');
    await page.evaluate(() => {
      sessionStorage.setItem('resetEmail', 'reset-test@example.com');
      sessionStorage.setItem('resetExpiresAt', (Date.now() + 120000).toString());
      sessionStorage.setItem('resetAttempts', '5');
    });
    await page.goto('/reset-password');

    const otpInputs = page.locator('input[inputmode="numeric"]');
    for (let i = 0; i < 6; i++) {
      await otpInputs.nth(i).fill(String(i + 1));
    }

    await expect(page.locator('#new-password')).toBeVisible({ timeout: 5000 });
    const newPass = page.locator('#new-password');
    const confirmPass = page.locator('#confirm-password');
    const submitBtn = page.locator('button[type="submit"]');

    // 1. Mật khẩu yếu (< 8 ký tự) -> bị vô hiệu hóa
    await newPass.fill('Abc1');
    await confirmPass.fill('Abc1');
    await expect(submitBtn).toBeDisabled();

    // 2. Thiếu chữ số -> bị vô hiệu hóa
    await newPass.fill('Abcdefgh');
    await confirmPass.fill('Abcdefgh');
    await expect(submitBtn).toBeDisabled();

    // 3. Thiếu chữ hoa -> bị vô hiệu hóa
    await newPass.fill('abcdefgh1');
    await confirmPass.fill('abcdefgh1');
    await expect(submitBtn).toBeDisabled();

    // 4. Vượt quá giới hạn 72 bytes -> bị vô hiệu hóa
    const overLimit = 'A1a' + 'x'.repeat(70);
    await newPass.fill(overLimit);
    await confirmPass.fill(overLimit);
    await expect(submitBtn).toBeDisabled();

    // 5. Mật khẩu hợp lệ có ký tự đặc biệt (chính sách BUG-010 cho phép ký tự đặc biệt) -> được kích hoạt
    await newPass.fill('Abc12345!@#');
    await confirmPass.fill('Abc12345!@#');
    await expect(submitBtn).toBeEnabled();

    // 6. Hợp lệ nhưng chưa nhập confirmPassword -> nút vẫn disabled
    await newPass.fill('NewSecurePass123');
    await confirmPass.fill('');
    await expect(submitBtn).toBeDisabled();
  });

  test('[TC_RST_017] RST_05: Giai đoạn 2 - Mật khẩu xác nhận không khớp -> Báo lỗi', async ({ page }) => {
    await page.route('**/auth/verify-reset-otp', async (route) => {
      await route.fulfill({ status: 200, json: { message: "OTP verified", expires_in: 600 } });
    });
    await page.goto('/forgot-password');
    await page.evaluate(() => {
      sessionStorage.setItem('resetEmail', 'reset-test@example.com');
      sessionStorage.setItem('resetExpiresAt', (Date.now() + 120000).toString());
      sessionStorage.setItem('resetAttempts', '5');
    });
    await page.goto('/reset-password');

    const otpInputs = page.locator('input[inputmode="numeric"]');
    for (let i = 0; i < 6; i++) {
      await otpInputs.nth(i).fill(String(i + 1));
    }

    await expect(page.locator('#new-password')).toBeVisible({ timeout: 5000 });
    await page.locator('#new-password').fill('NewSecurePass123');
    await page.locator('#confirm-password').fill('DifferentPass123');
    await page.locator('h2').click(); // blur

    // Hiển thị thông báo mật khẩu xác nhận không khớp
    await expect(page.locator('p.text-red-600')).toBeVisible();
    await expect(page.locator('button[type="submit"]')).toBeDisabled();
  });

  test('[TC_RST_018] RST_06: Giai đoạn 2 - Đổi mật khẩu thành công -> Chuyển về /login?resetSuccess=true', async ({ page }) => {
    await page.route('**/auth/verify-reset-otp', async (route) => {
      await route.fulfill({ status: 200, json: { message: "OTP verified", expires_in: 600 } });
    });
    await page.route('**/auth/reset-password', async (route) => {
      await route.fulfill({ status: 200, json: { message: "Password has been reset" } });
    });
    await page.goto('/forgot-password');
    await page.evaluate(() => {
      sessionStorage.setItem('resetEmail', 'reset-test@example.com');
      sessionStorage.setItem('resetExpiresAt', (Date.now() + 120000).toString());
      sessionStorage.setItem('resetAttempts', '5');
    });
    await page.goto('/reset-password');

    const otpInputs = page.locator('input[inputmode="numeric"]');
    for (let i = 0; i < 6; i++) {
      await otpInputs.nth(i).fill(String(i + 1));
    }

    await expect(page.locator('#new-password')).toBeVisible({ timeout: 5000 });
    await page.locator('#new-password').fill('NewSecurePass123');
    await page.locator('#confirm-password').fill('NewSecurePass123');

    const submitBtn = page.locator('button[type="submit"]');
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    // Chuyển hướng về trang đăng nhập với cờ resetSuccess
    await expect(page).toHaveURL(/.*\/login\?resetSuccess=true/, { timeout: 10000 });
  });
});
