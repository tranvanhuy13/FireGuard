/* eslint-disable */
import { apiClient, isMockAuth, ApiError, getAuthHeader, setAuthHeader, clearAuthSession } from "./client";

export interface User {
  id: string;
  username: string;
  fullName: string;
  email: string;
  role: "admin" | "user";
  is_active?: boolean;
  avatarUrl?: string;
  phone?: string;
}

export const api = {
  login: async (credentials: { identifier: string; password: string }): Promise<{ user: User; token: string }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (typeof window !== 'undefined') {
            const usersStr = localStorage.getItem('mockUsers');
            let users = [];
            if (usersStr) {
              users = JSON.parse(usersStr);
            } else {
              // Seed default users
              users = [
                { id: "1", username: "admin", email: "admin@fireguard.ai", password: "admin123", fullName: "Admin User", role: "admin" },
                { id: "2", username: "user", email: "user@fireguard.ai", password: "user123", fullName: "Standard User", role: "user" }
              ];
              localStorage.setItem('mockUsers', JSON.stringify(users));
            }

            const trimmedIdentifier = credentials.identifier.trim();
            const user = users.find((u: any) => 
              (u.username.toLowerCase() === trimmedIdentifier.toLowerCase() || u.email.toLowerCase() === trimmedIdentifier.toLowerCase()) && 
              u.password === credentials.password
            );

            if (user) {
              const normalizedRole: "admin" | "user" = user.role === "admin" ? "admin" : "user";
              const userProfile: User = { id: user.id, username: user.username, fullName: user.fullName, email: user.email, role: normalizedRole, is_active: true };
              localStorage.setItem('mockRole', normalizedRole);
              localStorage.setItem('mockUsername', user.username);
              localStorage.setItem('mockUserFull', JSON.stringify(user));
              if (typeof window !== 'undefined') {
                sessionStorage.setItem('user_profile', JSON.stringify(userProfile));
              }
              resolve({
                user: userProfile,
                token: "mock-jwt-token",
              });
            } else {
              reject(new ApiError("invalidCredentials", 401));
            }
          }
        }, 500)
      );
    }

    const trimmedIdentifier = credentials.identifier.trim();
    const rawCreds = `${trimmedIdentifier}:${credentials.password}`;
    const basicHeader = "Basic " + (typeof window !== 'undefined' ? btoa(unescape(encodeURIComponent(rawCreds))) : Buffer.from(rawCreds).toString('base64'));

    try {
      const res = await apiClient<{
        access_token?: string;
        id: number;
        username: string;
        email: string;
        is_active: boolean;
        role: "admin" | "user";
        full_name?: string;
        fullName?: string;
        phone?: string;
        avatar_url?: string;
        avatarUrl?: string;
      }>("/auth/login", {
        method: "GET",
        timeout: 30000,
        headers: {
          Authorization: basicHeader,
        },
      });

      // Session saved in memory and sessionStorage only
      const sessionHeader = res.access_token ? `Bearer ${res.access_token}` : basicHeader;
      setAuthHeader(sessionHeader);
      const user: User = {
        id: String(res.id),
        username: res.username,
        fullName: res.fullName || res.full_name || res.username,
        email: res.email,
        role: res.role === "admin" ? "admin" : "user",
        is_active: res.is_active,
        phone: res.phone || "",
        avatarUrl: res.avatarUrl || res.avatar_url || "",
      };

      if (typeof window !== 'undefined') {
        sessionStorage.setItem('user_profile', JSON.stringify(user));
      }

      return { user, token: sessionHeader };
    } catch (err: any) {
      if (err instanceof ApiError) {
        if (err.status === 429) {
          throw new ApiError("loginRateLimited", 429, err.data);
        }
        if (err.status === 401) {
          throw new ApiError("invalidCredentials", 401);
        }
        if (err.message === "Account blocked") {
          throw new ApiError("accountBlocked", 403);
        }
        if (err.message === "Account not verified") {
          throw new ApiError("accountNotVerified", 403, { email: credentials.identifier });
        }
      }
      throw err;
    }
  },

  register: async (data: { username: string; email: string; password: string }): Promise<{ message: string }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (typeof window !== 'undefined') {
            const usersStr = localStorage.getItem('mockUsers');
            let users = [];
            if (usersStr) {
              users = JSON.parse(usersStr);
            } else {
              users = [
                { id: "1", username: "admin", email: "admin@fireguard.ai", password: "admin123", fullName: "Admin User", role: "admin" },
                { id: "2", username: "user", email: "user@fireguard.ai", password: "user123", fullName: "Standard User", role: "user" }
              ];
            }

            const exists = users.some((u: any) => u.username === data.username || u.email === data.email);
            if (exists) {
              reject(new ApiError("emailExists", 400));
            } else {
              const newUser = {
                id: Date.now().toString(),
                username: data.username,
                email: data.email,
                password: data.password,
                fullName: data.username,
                role: "user"
              };
              users.push(newUser);
              localStorage.setItem('mockUsers', JSON.stringify(users));
              resolve({ message: "Registration successful" });
            }
          }
        }, 500)
      );
    }

    await apiClient<{ id: number; username: string }>("/auth/signup", {
      method: "POST",
      body: JSON.stringify({
        username: data.username.trim(),
        email: data.email.trim().toLowerCase(),
        password: data.password,
      }),
    });
    return { message: "Registration successful" };
  },

  verifyOtp: async (data: { email: string; otp: string }): Promise<{ message: string }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (data.otp === "123456") {
            resolve({ message: "Account verified" });
          } else {
            reject(new ApiError("invalidOtp", 400));
          }
        }, 500)
      );
    }

    return apiClient<{ message: string }>("/auth/verify-otp", {
      method: "POST",
      body: JSON.stringify({
        email: data.email.trim().toLowerCase(),
        otp: data.otp.trim(),
      }),
    });
  },

  resendOtp: async (data: { email: string }): Promise<{ message: string }> => {
    if (isMockAuth) {
      return new Promise((resolve) =>
        setTimeout(() => {
          resolve({ message: "OTP sent" });
        }, 500)
      );
    }

    return apiClient<{ message: string }>("/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify({
        email: data.email.trim().toLowerCase(),
      }),
    });
  },

  me: async (): Promise<{ user: User }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) =>
        setTimeout(() => {
          if (typeof window !== 'undefined') {
            const userStr = localStorage.getItem('mockUserFull');
            if (userStr) {
              const u = JSON.parse(userStr);
              resolve({
                user: {
                  id: u.id,
                  username: u.username,
                  fullName: u.fullName || u.username,
                  email: u.email,
                  role: u.role === "admin" ? "admin" : "user",
                  is_active: true,
                },
              });
              return;
            }
          }
          reject(new ApiError("UNAUTHORIZED", 401));
        }, 500)
      );
    }

    const authHeader = getAuthHeader();
    if (!authHeader) {
      throw new ApiError("UNAUTHORIZED", 401);
    }

    const res = await apiClient<{
      id: number;
      username: string;
      email: string;
      is_active: boolean;
      role?: string;
      full_name?: string;
      fullName?: string;
      phone?: string;
      avatar_url?: string;
      avatarUrl?: string;
    }>("/users/me");
    const user: User = {
      id: String(res.id),
      username: res.username,
      fullName: res.fullName || res.full_name || res.username,
      email: res.email,
      role: res.role === "admin" ? "admin" : "user",
      is_active: res.is_active,
      phone: res.phone || "",
      avatarUrl: res.avatarUrl || res.avatar_url || "",
    };

    if (typeof window !== 'undefined') {
      sessionStorage.setItem('user_profile', JSON.stringify(user));
    }

    return { user };
  },

  updateProfile: async (data: {
    fullName?: string;
    phone?: string;
    avatarUrl?: string;
  }): Promise<{ user: User; message: string }> => {
    if (isMockAuth) {
      if (typeof window !== "undefined") {
        const userStr = sessionStorage.getItem("user_profile");
        if (userStr) {
          const current = JSON.parse(userStr);
          const updated: User = {
            ...current,
            fullName: data.fullName ?? current.fullName,
            phone: data.phone ?? current.phone,
            avatarUrl: data.avatarUrl ?? current.avatarUrl,
          };
          sessionStorage.setItem("user_profile", JSON.stringify(updated));
          return { user: updated, message: "Lưu thông tin thành công!" };
        }
      }
      return {
        user: { id: "1", username: "admin", fullName: data.fullName || "Admin", email: "admin@fireguard.ai", role: "admin", phone: data.phone, avatarUrl: data.avatarUrl },
        message: "Lưu thông tin thành công!"
      };
    }

    const res = await apiClient<{
      id: number;
      username: string;
      email: string;
      role: "admin" | "user";
      is_active: boolean;
      full_name?: string;
      fullName?: string;
      phone?: string;
      avatar_url?: string;
      avatarUrl?: string;
      message?: string;
    }>("/users/me", {
      method: "PUT",
      body: JSON.stringify({
        fullName: data.fullName,
        phone: data.phone,
        avatarUrl: data.avatarUrl,
      }),
    });

    const user: User = {
      id: String(res.id),
      username: res.username,
      fullName: res.fullName || res.full_name || res.username,
      email: res.email,
      role: res.role === "admin" ? "admin" : "user",
      is_active: res.is_active,
      phone: res.phone || "",
      avatarUrl: res.avatarUrl || res.avatar_url || "",
    };

    if (typeof window !== "undefined") {
      sessionStorage.setItem("user_profile", JSON.stringify(user));
    }

    return { user, message: res.message || "Lưu thông tin thành công!" };
  },

  changePassword: async (data: {
    currentPassword: string;
    newPassword: string;
  }): Promise<{ message: string }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (data.currentPassword === data.newPassword) {
            reject(new ApiError("Mật khẩu mới không được trùng mật khẩu cũ", 400));
          } else {
            resolve({ message: "Đổi mật khẩu thành công!" });
          }
        }, 500);
      });
    }

    return apiClient<{ message: string }>("/users/change-password", {
      method: "POST",
      body: JSON.stringify({
        currentPassword: data.currentPassword,
        newPassword: data.newPassword,
      }),
    });
  },

  getStreamToken: async (): Promise<{ token: string; expires_in: number }> => {
    if (isMockAuth) {
      return { token: "mock-stream-token", expires_in: 3600 };
    }
    return apiClient<{ token: string; expires_in: number }>("/auth/stream-token");
  },

  logout: async (): Promise<{ message: string }> => {
    if (isMockAuth && typeof window !== 'undefined') {
      localStorage.removeItem('mockRole');
      localStorage.removeItem('mockUsername');
      localStorage.removeItem('mockUserFull');
    }
    clearAuthSession();
    return { message: "Logged out" };
  },

  disconnect: async (provider: string): Promise<{ message: string }> => {
    if (isMockAuth) {
      return new Promise((resolve) => setTimeout(() => resolve({ message: "Disconnected" }), 500));
    }
    throw new ApiError("FEATURE_NOT_IMPLEMENTED", 501, { detail: "Tính năng chưa được kích hoạt trên máy chủ" });
  },

  forgotPassword: async (email: string): Promise<{ message: string; cooldown?: number }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (typeof window !== 'undefined') {
            const lastSent = sessionStorage.getItem('mockForgotLastSent');
            const now = Date.now();
            if (lastSent && now - parseInt(lastSent) < 5000) {
              const waitSec = Math.ceil((5000 - (now - parseInt(lastSent))) / 1000);
              return reject(new ApiError("TOO_MANY_REQUESTS", 429, { retryAfter: waitSec }));
            }
            sessionStorage.setItem('mockForgotLastSent', now.toString());
            resolve({ 
              message: "neutralNotice",
              cooldown: 30
            });
          } else {
            resolve({ message: "neutralNotice" });
          }
        }, 500);
      });
    }
    return apiClient<{ message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email: email.trim().toLowerCase() }),
    });
  },

  verifyResetOtp: async (data: { email: string; otp: string }): Promise<{ expiresIn: number }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (typeof window !== 'undefined') {
            const lockedUntil = parseInt(sessionStorage.getItem('resetLockedUntil') || '0', 10);
            const now = Date.now();

            if (lockedUntil > now) {
              const remainingSec = Math.ceil((lockedUntil - now) / 1000);
              return reject(new ApiError("TOO_MANY_ATTEMPTS", 429, { remainingSec }));
            }

            const expiresAt = parseInt(sessionStorage.getItem('resetExpiresAt') || '0', 10);
            if (expiresAt > 0 && now > expiresAt) {
              return reject(new ApiError("OTP_EXPIRED", 400));
            }

            let attempts = parseInt(sessionStorage.getItem('resetAttempts') || '5', 10);

            if (data.otp !== '123456') {
              attempts -= 1;
              sessionStorage.setItem('resetAttempts', Math.max(0, attempts).toString());

              if (attempts <= 0) {
                const lockTime = now + 5 * 60 * 1000; // Lock 5 minutes
                sessionStorage.setItem('resetLockedUntil', lockTime.toString());
                return reject(new ApiError("TOO_MANY_ATTEMPTS", 429, { remainingSec: 300 }));
              }

              return reject(new ApiError("INVALID_OTP", 400, { remainingAttempts: attempts }));
            }

            resolve({ expiresIn: 300 });
          } else {
            resolve({ expiresIn: 300 });
          }
        }, 500);
      });
    }
    const result = await apiClient<{ expires_in: number }>("/auth/verify-reset-otp", {
      method: "POST",
      body: JSON.stringify({
        email: data.email.trim().toLowerCase(),
        otp: data.otp.trim(),
      }),
    });
    return { expiresIn: result.expires_in };
  },

  resetPassword: async (data: { email: string; otp: string; newPassword: string }): Promise<{ message: string }> => {
    if (isMockAuth) {
      return new Promise((resolve, reject) => {
        setTimeout(() => {
          if (typeof window !== 'undefined') {
            if (data.otp !== "123456") {
              return reject(new ApiError("INVALID_RESET_TOKEN", 400));
            }

            // Success: update password in mockUsers if user exists
            const targetEmail = (data.email || sessionStorage.getItem('resetEmail') || "").toLowerCase();
            const usersStr = localStorage.getItem('mockUsers');
            if (!usersStr || !targetEmail) {
              return reject(new ApiError("ACCOUNT_NOT_FOUND", 404));
            }
            let users: Array<{ email: string; password: string }>;
            try {
              users = JSON.parse(usersStr);
            } catch {
              return reject(new ApiError("MOCK_USER_DATA_INVALID", 500));
            }
            if (!Array.isArray(users) ||
                users.some((user) => !user || typeof user.email !== "string" || typeof user.password !== "string")) {
              return reject(new ApiError("MOCK_USER_DATA_INVALID", 500));
            }
            const userIndex = users.findIndex((user) => user.email.toLowerCase() === targetEmail);
            if (userIndex === -1) {
              return reject(new ApiError("ACCOUNT_NOT_FOUND", 404));
            }
            if (users[userIndex].password === data.newPassword) {
              return reject(new ApiError("PASSWORD_REUSED", 400));
            }
            users[userIndex].password = data.newPassword;
            localStorage.setItem('mockUsers', JSON.stringify(users));

            resolve({ message: "RESET_SUCCESS" });
          } else {
            resolve({ message: "RESET_SUCCESS" });
          }
        }, 500);
      });
    }
    return apiClient<{ message: string }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({
        email: data.email.trim().toLowerCase(),
        otp: data.otp.trim(),
        new_password: data.newPassword,
      }),
    });
  },
};

export const authApi = api;
