import { test, expect } from '@playwright/test';
import {
  newUser,
  basicAuth,
  apiLogin,
  apiCurrentUser,
  REAL_USER,
  hasRealUserConfig,
  BACKEND_URL,
} from './helpers';

test.use({ baseURL: BACKEND_URL, trace: 'off', screenshot: 'off', video: 'off' });

test.describe('Bảo mật & Validation API Xác thực (FireGuard Backend)', () => {
  test.skip(!hasRealUserConfig, 'Set E2E_USERNAME, E2E_EMAIL, and E2E_PASSWORD (with local BACKEND_URL) to run real-backend API security tests');

  // --------------------------------------------------------------------------
  // 1. API ĐĂNG KÝ (/auth/signup)
  // --------------------------------------------------------------------------
  test.describe('API /auth/signup', () => {
    test('[TC_REG_001] đăng ký: username chứa ký tự đặc biệt -> 400', async ({ request }) => {
      const u = newUser();
      const res = await request.post('/auth/signup', {
        data: { username: 'user@#$%', email: u.email, password: u.password },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('special characters');
    });

    test('[TC_REG_002] đăng ký: mật khẩu quá ngắn (< 8 ký tự) -> 400', async ({ request }) => {
      const u = newUser();
      const res = await request.post('/auth/signup', {
        data: { username: u.username, email: u.email, password: '123' },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('at least 8 characters');
    });

    test('[TC_REG_003] đăng ký: email không phải Gmail (@gmail.com) -> 400', async ({ request }) => {
      const u = newUser();
      const res = await request.post('/auth/signup', {
        data: { username: u.username, email: `${u.username}@yahoo.com`, password: u.password },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('Gmail');
    });

    test('[TC_REG_004] đăng ký: thiếu trường bắt buộc -> 422 Unprocessable Entity', async ({ request }) => {
      const res = await request.post('/auth/signup', {
        data: { username: 'onlyuser' },
      });
      expect(res.status()).toBe(422);
    });

    test('[TC_REG_005] đăng ký: username đã tồn tại -> 400 Username already registered', async ({ request }) => {
      const u = newUser();
      const res = await request.post('/auth/signup', {
        data: { username: REAL_USER.username, email: u.email, password: 'Password123' },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('Username already registered');
    });

    test('[TC_REG_006] đăng ký: email đã tồn tại -> 400 Email already registered', async ({ request }) => {
      const u = newUser();
      const res = await request.post('/auth/signup', {
        data: { username: u.username, email: REAL_USER.email, password: 'Password123' },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('Email already registered');
    });
  });

  // --------------------------------------------------------------------------
  // 2. API XÁC THỰC OTP (/auth/verify-otp)
  // --------------------------------------------------------------------------
  test.describe('API /auth/verify-otp', () => {
    test('[TC_OTP_001] xác thực OTP: tài khoản không tồn tại -> 404', async ({ request }) => {
      const res = await request.post('/auth/verify-otp', {
        data: { email: 'nonexistent_account_999@gmail.com', otp: '123456' },
      });
      expect(res.status()).toBe(404);
      const data = await res.json();
      expect(data.detail).toContain('Account not found');
    });

    test('[TC_OTP_002] xác thực OTP: tài khoản đã kích hoạt -> 400 Account already verified', async ({ request }) => {
      const res = await request.post('/auth/verify-otp', {
        data: { email: REAL_USER.email, otp: '123456' },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('Account already verified');
    });
  });

  // --------------------------------------------------------------------------
  // 3. API GỬI LẠI OTP (/auth/resend-otp)
  // --------------------------------------------------------------------------
  test.describe('API /auth/resend-otp', () => {
    test('[TC_OTP_003] gửi lại OTP: tài khoản không tồn tại -> 404', async ({ request }) => {
      const res = await request.post('/auth/resend-otp', {
        data: { email: 'unknown_mail_999@gmail.com' },
      });
      expect(res.status()).toBe(404);
    });

    test('[TC_OTP_004] gửi lại OTP: tài khoản đã kích hoạt -> 400 Account already verified', async ({ request }) => {
      const res = await request.post('/auth/resend-otp', {
        data: { email: REAL_USER.email },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('Account already verified');
    });
  });

  // --------------------------------------------------------------------------
  // 4. API ĐĂNG NHẬP HTTP BASIC AUTH (/auth/login)
  // --------------------------------------------------------------------------
  test.describe('API /auth/login (HTTP Basic Auth)', () => {
    test('[TC_LOGIN_001] đăng nhập không gửi header Authorization -> 401', async ({ request }) => {
      const res = await request.get('/auth/login');
      expect(res.status()).toBe(401);
    });

    test('[TC_LOGIN_002] đăng nhập sai username hoặc password -> 401 Unauthorized', async ({ request }) => {
      const res = await apiLogin(request, 'wronguser', 'wrongpass');
      expect(res.status()).toBe(401);
      const data = await res.json();
      expect(data.detail).toContain('Incorrect username or password');
    });

    test('[TC_LOGIN_003] đăng nhập thành công bằng Username -> 200 OK', async ({ request }) => {
      const res = await apiLogin(request, REAL_USER.username, REAL_USER.password);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.username).toBe(REAL_USER.username);
      expect(data.email).toBe(REAL_USER.email);
      expect(data.is_active).toBe(1);
    });

    test('[TC_LOGIN_004] đăng nhập thành công bằng Email (Commit 56bb42f) -> 200 OK', async ({ request }) => {
      const res = await apiLogin(request, REAL_USER.email, REAL_USER.password);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.username).toBe(REAL_USER.username);
      expect(data.email).toBe(REAL_USER.email);
      expect(data.is_active).toBe(1);
    });
  });

  // --------------------------------------------------------------------------
  // 5. API THÔNG TIN TÀI KHOẢN (/users/me) & STREAM TOKEN (/auth/stream-token)
  // --------------------------------------------------------------------------
  test.describe('API /users/me & /auth/stream-token', () => {
    test('[TC_LOGIN_005] gọi /users/me khi chưa xác thực -> 401', async ({ request }) => {
      const res = await request.get('/users/me');
      expect(res.status()).toBe(401);
    });

    test('[TC_LOGIN_006] gọi /users/me sau khi xác thực thành công -> 200 OK', async ({ request }) => {
      const res = await apiCurrentUser(request, REAL_USER.username, REAL_USER.password);
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.username).toBe(REAL_USER.username);
    });

    test('[TC_LOGIN_007] lấy stream token khi chưa xác thực -> 401', async ({ request }) => {
      const res = await request.get('/auth/stream-token');
      expect(res.status()).toBe(401);
    });

    test('[TC_LOGIN_008] lấy stream token sau khi xác thực thành công -> 200 OK', async ({ request }) => {
      const res = await request.get('/auth/stream-token', {
        headers: basicAuth(REAL_USER.username, REAL_USER.password),
      });
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.token).toBeDefined();
      expect(data.expires_in).toBe(3600);
    });
  });

  // --------------------------------------------------------------------------
  // 6. API QUÊN MẬT KHẨU (/auth/forgot-password)
  // --------------------------------------------------------------------------
  test.describe('API /auth/forgot-password (Commit 654c4c0)', () => {
    test('[TC_RST_001] gửi email đã đăng ký -> 200 OK (Generic response)', async ({ request }) => {
      const res = await request.post('/auth/forgot-password', {
        data: { email: REAL_USER.email },
      });
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.message).toContain('If that account exists');
    });

    test('[TC_RST_002] gửi email chưa đăng ký -> 200 OK (Generic response chống liệt kê tài khoản)', async ({ request }) => {
      const res = await request.post('/auth/forgot-password', {
        data: { email: 'unknown_account_999@gmail.com' },
      });
      expect(res.status()).toBe(200);
      const data = await res.json();
      expect(data.message).toContain('If that account exists');
    });

    test('[TC_RST_003] thiếu trường email -> 422 Unprocessable Entity', async ({ request }) => {
      const res = await request.post('/auth/forgot-password', {
        data: {},
      });
      expect(res.status()).toBe(422);
    });
  });

  // --------------------------------------------------------------------------
  // 7. API XÁC THỰC RESET OTP (/auth/verify-reset-otp)
  // --------------------------------------------------------------------------
  test.describe('API /auth/verify-reset-otp (Commit 654c4c0)', () => {
    test('[TC_RST_004] xác thực OTP tài khoản không tồn tại -> 400 Invalid or expired code', async ({ request }) => {
      const res = await request.post('/auth/verify-reset-otp', {
        data: { email: 'nonexistent_user_999@gmail.com', otp: '123456' },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('Invalid or expired code');
    });

    test('[TC_RST_005] thiếu trường bắt buộc -> 422 Unprocessable Entity', async ({ request }) => {
      const res = await request.post('/auth/verify-reset-otp', {
        data: { email: REAL_USER.email },
      });
      expect(res.status()).toBe(422);
    });
  });

  // --------------------------------------------------------------------------
  // 8. API ĐẶT LẠI MẬT KHẨU (/auth/reset-password)
  // --------------------------------------------------------------------------
  test.describe('API /auth/reset-password (Commit 654c4c0)', () => {
    test('[TC_RST_006] đặt lại mật khẩu với OTP không hợp lệ -> 400', async ({ request }) => {
      const res = await request.post('/auth/reset-password', {
        data: {
          email: REAL_USER.email,
          otp: '123456',
          new_password: 'Password123!@#',
        },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toBe('INVALID_OTP');
    });

    test('[TC_RST_007] đặt lại mật khẩu ngắn dưới 8 ký tự -> 400', async ({ request }) => {
      const res = await request.post('/auth/reset-password', {
        data: {
          email: REAL_USER.email,
          otp: '123456',
          new_password: 'Pass1',
        },
      });
      expect(res.status()).toBe(400);
      const data = await res.json();
      expect(data.detail).toContain('at least 8 characters');
    });

    test('[TC_RST_008] thiếu trường bắt buộc -> 422 Unprocessable Entity', async ({ request }) => {
      const res = await request.post('/auth/reset-password', {
        data: { email: REAL_USER.email },
      });
      expect(res.status()).toBe(422);
    });
  });
});