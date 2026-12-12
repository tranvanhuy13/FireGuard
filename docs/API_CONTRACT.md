# Giao Kèo API (API Contract) giữa Frontend và Backend

Tài liệu này phản ánh chính xác cấu trúc API thực tế của Backend (nhánh `origin/authentication`), giao thức xác thực HTTP Basic Auth, cơ chế Stream Token, và liệt kê các tính năng còn thiếu cần Backend triển khai tiếp theo.

> **Cập nhật phân quyền:** Xem [AUTHORIZATION.md](AUTHORIZATION.md) để biết quyền `user`/`admin`, các API `/users` đã triển khai, cơ chế khóa tài khoản và token media hiện tại. Các mục tính năng còn thiếu bên dưới là mô tả lịch sử; không dùng chúng để phủ nhận API đã được bổ sung.

---

## 1. Các API Đã Được Backend Hỗ Trợ & Frontend Kết Nối Thành Công

> **Quy tắc xác thực chung:**
> - Backend sử dụng **HTTP Basic Authentication** (`Authorization: Basic base64(username:password)`).
> - Mọi endpoint (trừ các endpoint Public) đều bắt buộc gửi kèm header này. Nếu tài khoản chưa kích hoạt (`is_active = 0`), backend trả về `403 Forbidden` (`detail: "Account not verified"`).
> - Trình duyệt không thể tự gửi header Authorization cho thẻ `<img src>` và WebSocket, do đó client phải lấy mã **Stream Token** qua endpoint `/auth/stream-token`.

### 1.1. Xác thực & Tài khoản (Authentication)

#### 1.1.1. Đăng ký tài khoản (Sign Up)
- **Method:** `POST`
- **Path:** `/auth/signup`
- **Auth:** Public
- **Request Body:**
  ```json
  {
    "username": "user123",
    "email": "user@gmail.com",
    "password": "Password123"
  }
  ```
- **Quy tắc kiểm tra phía Backend:**
  - `username` chỉ chứa chữ và số. Mật khẩu cho phép ký tự đặc biệt, tối thiểu 8 ký tự, tối đa 72 byte UTF-8; không tự cắt hoặc trim mật khẩu.
  - `email` bắt buộc phải là địa chỉ Gmail hợp lệ (kết thúc bằng `@gmail.com`).
  - Tài khoản mới tạo sẽ có `is_active = 0` và tự động gửi mã OTP xác thực qua email.
- **Response thành công (HTTP 200):**
  ```json
  {
    "id": 1,
    "username": "user123"
  }
  ```
- **Mã lỗi:**
  - `400`: `"Username must not contain special characters"`
  - `400`: `PASSWORD_TOO_LONG` (vượt 72 byte UTF-8), `PASSWORD_INVALID` (ký tự NUL).
  - `400`: `"Please use a valid Gmail address (example@gmail.com)."`
  - `400`: `"Username already registered"`
  - `400`: `"Email already registered"`
  - `502`: `"Could not send OTP email"` (Lỗi gửi SMTP)

#### 1.1.2. Xác thực OTP kích hoạt tài khoản
- **Method:** `POST`
- **Path:** `/auth/verify-otp`
- **Auth:** Public
- **Request Body:**
  ```json
  {
    "email": "user@gmail.com",
    "otp": "123456"
  }
  ```
- **Response thành công (HTTP 200):**
  ```json
  {
    "message": "Account verified"
  }
  ```
- **Mã lỗi:**
  - `400`: `"Invalid OTP"`
  - `400`: `"OTP has expired"`
  - `429`: `"Too many attempts. Please request a new code."` từ lần sai thứ 5; mã cũ bị hủy và tiếp tục bị khóa đến khi cấp mã mới. Thời gian gửi được giữ lại để bảo toàn cooldown.
  - `400`: `"Account already verified"`
  - `404`: `"Account not found"`

#### 1.1.3. Gửi lại mã OTP (Resend OTP)
- **Method:** `POST`
- **Path:** `/auth/resend-otp`
- **Auth:** Public
- **Request Body:**
  ```json
  {
    "email": "user@gmail.com"
  }
  ```
- **Response thành công (HTTP 200):**
  ```json
  {
    "message": "OTP sent"
  }
  ```
- **Mã lỗi & Rate Limit:**
  - `429`: `"Please wait {wait}s before requesting a new code."` (Frontend tự động đếm ngược theo số giây trả về).
  - `400`: `"Account already verified"`
  - `404`: `"Account not found"`
  - `502`: `"Could not send OTP email"`

#### 1.1.4. Đăng nhập (Login)
- **Method:** `GET`
- **Path:** `/auth/login`
- **Auth:** `Authorization: Basic base64(identifier:password)` (trong đó `identifier` có thể là `username` hoặc `email`)
- **Lưu ý nghiệp vụ:**
  - Backend đã hỗ trợ đăng nhập bằng **username hoặc email** (nếu chuỗi identifier chứa ký tự `@`, backend sẽ tự động tìm kiếm người dùng theo email).
  - Header HTTP Basic Auth gửi lên dạng `Basic base64(identifier:password)`.
  - Frontend chỉ loại bỏ khoảng trắng đầu/cuối của tên đăng nhập/email; mật khẩu được gửi nguyên vẹn.
  - Khi thông tin đăng nhập không chính xác, backend trả về `401 Unauthorized`, Frontend hiển thị thông báo: `"Sai tên đăng nhập/email hoặc mật khẩu."`.
  - Sau khi đăng nhập thành công, Frontend cập nhật đối tượng người dùng vào `AuthContext`, lưu `user_profile` và `auth_header` vào `sessionStorage` (để hỗ trợ F5 tải lại trang mượt mà), sau đó dùng `router.replace` chuyển hướng theo tham số `redirect` (chỉ chấp nhận đường dẫn nội bộ hợp lệ bắt đầu bằng `/`, không chứa `//` hay `http:`).
- **Response thành công (HTTP 200):**
  ```json
  {
    "id": 1,
    "username": "user123",
    "email": "user@gmail.com",
    "is_active": true
  }
  ```
- **Mã lỗi:**
  - `401`: `"Incorrect username or password"` (Frontend hiển thị: `"Sai tên đăng nhập/email hoặc mật khẩu."`)
  - `403`: `"Account not verified"` (Frontend tự động chuyển hướng sang `/verify-otp`)

#### 1.1.5. Lấy thông tin tài khoản hiện tại (Current User)
- **Method:** `GET`
- **Path:** `/users/me`
- **Auth:** `Authorization: Basic base64(username:password)`
- **Response thành công (HTTP 200):**
  ```json
  {
    "id": 1,
    "username": "user123",
    "email": "user@gmail.com",
    "is_active": true
  }
  ```

#### 1.1.6. Lấy Stream Token cho Camera & WebSocket
- **Method:** `GET`
- **Path:** `/auth/stream-token`
- **Auth:** `Authorization: Basic base64(username:password)`
- **Response thành công (HTTP 200):**
  ```json
  {
    "token": "username:expires_timestamp:hmac_signature",
    "expires_in": 3600
  }
  ```
- **Ghi chú bảo mật:**
  - Token có thời hạn 3600 giây (1 giờ).
  - Frontend tự động xin token mới trước khi hết hạn (hoặc khi gặp lỗi) trong bộ nhớ React context.
  - Tuyệt đối không lưu token vào `localStorage` hay ghi ra `console`.

---

### 1.2. Luồng Video Stream & WebSocket Cảnh Báo

#### 1.2.1. Luồng Camera Video Stream
- **Method:** `GET`
- **Path:** `/video_feed/{camera_id}?token={stream_token}`
- **Response:** `multipart/x-mixed-replace; boundary=frame` (MJPEG stream)
- **Fallback:** `/video_feed?token={stream_token}` (Luồng camera mặc định đầu tiên)
- **Mã lỗi:** `401` nếu token không hợp lệ hoặc đã hết hạn.

#### 1.2.2. WebSocket nhận cảnh báo thời gian thực
- **Protocol:** `WS`
- **Path:** `/ws/alerts?token={stream_token}`
- **Dữ liệu nhận (Alert JSON):**
  ```json
  {
    "id": 1,
    "timestamp": "2026-10-14 10:15:30",
    "type": "Fire",
    "confidence": 0.94,
    "snapshot": "snapshots/cam1_20261014101530.jpg"
  }
  ```
- **Đóng kết nối:** Nếu token sai hoặc hết hạn, WebSocket đóng với mã `1008 (WS_1008_POLICY_VIOLATION)`. Frontend sẽ tự động lấy token mới và tái kết nối.

---

### 1.3. Quản Lý Camera

#### 1.3.1. Danh sách Camera
- **Method:** `GET`
- **Path:** `/cameras`
- **Auth:** Basic Auth
- **Response mẫu:**
  ```json
  {
    "cameras": [
      {
        "id": 1,
        "name": "Cổng chính",
        "source": "0",
        "is_active": true,
        "status": "connected"
      }
    ]
  }
  ```

#### 1.3.2. Thêm Camera mới
- **Method:** `POST`
- **Path:** `/cameras`
- **Auth:** Basic Auth
- **Request Body:**
  ```json
  {
    "source": "http://192.168.1.100/mjpeg",
    "name": "Kho hàng B"
  }
  ```
- **Response:** `{"status": "ok", "id": 2, "message": "Camera added"}`

#### 1.3.3. Xóa Camera
- **Method:** `DELETE`
- **Path:** `/cameras/{camera_id}`
- **Auth:** Basic Auth
- **Response:** `{"status": "ok", "message": "Camera removed"}`

#### 1.3.4. Bật / Tắt Camera
- **Method:** `POST`
- **Path:** `/cameras/{camera_id}/toggle?active=true` (hoặc `active=false`)
- **Auth:** Basic Auth
- **Phân quyền người dùng (RBAC):**
  - **Mọi vai trò** (`admin`, `user`) sau khi đăng nhập đều có quyền thấy và sử dụng công tắc bật/tắt camera trên cả Dashboard (`CameraGrid`, `VideoFeed`) và trang Quản lý Camera (`/dashboard/cameras`).
- **Hành vi phía Frontend:**
  - **Xác nhận khi tắt:** Khi người dùng chuyển công tắc camera từ BẬT sang TẮT, Frontend bắt buộc hiển thị hộp thoại xác nhận: *"Tắt camera sẽ ngừng phát hiện cháy ở camera này. Bạn có chắc không?"*. Khi bật lại camera, hệ thống thực hiện ngay và không yêu cầu xác nhận.
  - **Xử lý lỗi và hoàn tác trạng thái (Rollback on Error):** Gọi `POST /cameras/{id}/toggle?active=...`. Nếu xảy ra lỗi `401` (hết phiên), `403` (không có quyền) hoặc lỗi mất kết nối mạng, Frontend hiển thị thông báo tiếng Việt tương ứng và **lập tức gạt công tắc về lại đúng trạng thái thực tế ban đầu** của camera, ngăn chặn hoàn toàn việc giao diện bị lệch so với dữ liệu backend.
- **Response:** `{"status": "ok", "message": "Camera enabled"}`

---

### 1.4. Bảng Ma Trận Phân Quyền (RBAC Matrix)

Bảng đối chiếu quyền hạn chi tiết giữa 2 vai trò người dùng trong hệ thống FireGuard (vai trò `operator` và `viewer` cũ đã được gộp thành `user`):

| Tính năng / Hành động | User (Người dùng) | Admin (Quản trị viên) | Quy tắc nghiệp vụ |
| :--- | :---: | :---: | :--- |
| **Bật / Tắt camera (Toggle ON/OFF)** | ✅ | ✅ | **Mọi vai trò đã đăng nhập đều dùng được**, hỏi xác nhận khi TẮT, tự động hoàn tác khi lỗi |
| **Xem Camera & Live Stream** | ✅ | ✅ | Xem luồng MJPEG thời gian thực |
| **Thêm / Chỉnh sửa / Xóa Camera** | ❌ | ✅ | Chỉ Admin được CRUD camera |
| **Phân tích video tải lên (Video Analysis)** | ✅ | ✅ | User và Admin được tải video lên để AI phân tích |
| **Xác nhận / Báo động sai (Alert Review)** | ✅ | ✅ | User và Admin có quyền xử lý cảnh báo sự cố |
| **Xem lịch sử & sự kiện cảnh báo** | ✅ | ✅ | Tất cả vai trò đều xem được lịch sử sự kiện |
| **Quản lý thông báo cá nhân/nhóm** | ✅ | ✅ | Cấu hình tài khoản, nhóm và quy tắc nhận cảnh báo |
| **Cài đặt hệ thống AI (AI Settings)** | ❌ | ✅ | Chỉ Admin được chỉnh ngưỡng phát hiện cháy/khói |
| **Quản lý danh sách người dùng** | ❌ | ✅ | Chỉ Admin được xem, phân quyền và khóa tài khoản |
| **Nhật ký thao tác hệ thống (Audit Logs)** | ❌ | ✅ | Chỉ Admin được truy cập nhật ký bảo mật |

---

### 1.5. Cảnh Báo, Thống Kê & Lịch Sử

#### 1.5.1. Danh sách cảnh báo gần đây (Alerts)
- **Method:** `GET`
- **Path:** `/alerts`
- **Auth:** Basic Auth
- **Response mẫu:**
  ```json
  {
    "alerts": [
      {
        "id": 1,
        "timestamp": "2026-10-14 10:15:30",
        "type": "Fire",
        "confidence": 0.94,
        "snapshot": "snapshots/event_1.jpg"
      }
    ]
  }
  ```

#### 1.5.2. Thống kê theo ngày (Stats)
- **Method:** `GET`
- **Path:** `/stats?timeframe=month&source=all`
- **Auth:** Bearer session; Basic tương thích cho client cũ. Dữ liệu giới hạn theo tài khoản.
- **Query:** `timeframe=week|month` (mặc định `week`), `source=camera|video|all` (mặc định `camera`). Giá trị không hợp lệ trả 422.
- Dashboard mặc định chọn `all`. Trả đúng 7/30 ngày lịch gồm hôm nay, bổ sung ngày không có sự kiện bằng 0. Dùng ngày theo timestamp local của server đang lưu; không đổi dữ liệu cũ.
- `fireCount` và `smokeCount` là số lượng thực tế theo loại. `today_count` không bị giới hạn bởi 50 cảnh báo gần nhất.
- **Response mẫu (rút gọn danh sách ngày):**
  ```json
  {
    "stats": [
      {"date": "2026-12-12", "count": 5, "fireCount": 3, "smokeCount": 2}
    ],
    "today_count": 5,
    "source": "all",
    "timeframe": "month"
  }
  ```

#### 1.5.3. Lịch sử cảnh báo (History)
- **Method:** `GET`
- **Path:** `/history?limit=50&offset=0`
- **Auth:** Basic Auth
- **Response mẫu:**
  ```json
  {
    "events": [
      {
        "id": 1,
        "timestamp": "2026-10-14 10:15:30",
        "type": "Smoke",
        "confidence": 0.88,
        "snapshot_path": "snapshots/event_1.jpg"
      }
    ]
  }
  ```
- *(Ghi chú: Frontend chuẩn hóa `snapshot_path` đồng bộ với `snapshot`).*

---

### 1.6. Cài Đặt Hệ Thống & Kiểm Tra Cảnh Báo

#### 1.6.1. Xem Cài Đặt
- **Method:** `GET`
- **Path:** `/settings`
- **Auth:** Basic Auth
- **Response mẫu:**
  ```json
  {
    "settings": {
      "telegram_bot_token": "********",
      "zalo_oa_secret_key": "********",
      "fire_threshold": "75",
      "smoke_threshold": "70"
    }
  }
  ```
  *(Các khóa bí mật được backend che bằng `********`).*

#### 1.6.2. Lưu Từng Cài Đặt
- **Method:** `POST`
- **Path:** `/settings`
- **Auth:** Basic Auth
- **Request Body:**
  ```json
  {
    "key": "fire_threshold",
    "value": "80"
  }
  ```
- **Response:** `{"status": "ok", "message": "Setting saved"}`

#### 1.6.3. Bắn Cảnh Báo Thử Nghiệm (Test Notification)
- **Method:** `POST`
- **Path:** `/test-notification`
- **Auth:** Basic Auth
- **Response:** `{"status": "ok|partial|error", "channels": {"zalo": {...}, "telegram": {...}}, "message": "..."}`. HTTP 200 reports completion of the test action, not guaranteed delivery; inspect each channel. The action requires admin and bypasses camera cooldown.

---

### 1.7. Phân Tích Video Tải Lên (Video Analysis)

- **Tải lên & phân tích:** `POST /video-analysis` (Multipart Form: `file`, `sample_fps`) -> `{"job_id": "uuid"}`
- **Danh sách tiến trình:** `GET /video-analysis` -> `{"jobs": [...]}`
- **Chi tiết tiến trình:** `GET /video-analysis/{job_id}` -> `{"id", "status", "progress", "result"}`
- **Hủy phân tích:** `POST /video-analysis/{job_id}/cancel` -> `{"status": "ok", "message": "Cancelling"}`

---

## 2. Cần Backend Làm (Các API Còn Thiếu)

Hiện tại các tính năng sau chưa có API trên backend. Khi sử dụng chế độ API thật (`NEXT_PUBLIC_USE_MOCK_AUTH=false` và `NEXT_PUBLIC_USE_MOCK_DATA=false`), frontend hiển thị thông báo **"Tính năng chưa được kích hoạt trên máy chủ"** thay vì giả lập thành công:

### 2.1. Phân Quyền & Vai Trò Người Dùng (RBAC Role Field)
- **Hiện trạng:** Bảng `users` và schema `/users/me` chỉ có `is_active: bool`, hoàn toàn **chưa có trường `role`**. Frontend hiện phải mặc định role là `"user"` (không giả lập quyền cao).

- **Cần Backend bổ sung:**
  - Cột `role` (`"admin"` | `"user"`) trong database `users` (vai trò `operator`/`viewer` cũ đã được gộp và đổi tên thành `user`; nếu backend trả về `viewer`, `operator` hoặc giá trị khác, frontend tự chuẩn hóa về `user`).
  - Trả về trường `role` trong response của `GET /auth/login` và `GET /users/me`.

### 2.2. Quản Lý Danh Sách Người Dùng (Users Management)
- **Hiện trạng:** Chưa có API quản lý người dùng.

- **Cần Backend bổ sung:**
  - `GET /users`: Danh sách tất cả người dùng (hỗ trợ phân trang, tìm kiếm).
  - `PUT /users/{id}`: Thay đổi vai trò `role` của người dùng.
  - `PUT /users/{id}/status`: Khóa hoặc kích hoạt lại người dùng (`is_active: 0/1`).

### 2.3. Nhật Ký Thao Tác Hệ Thống (Audit Logs)
- **Endpoint:** `GET /audit-log?limit=200&offset=0`
- **Quyền:** Chỉ Quản trị viên (`admin`).
- **Hiện trạng:** Backend đã cung cấp endpoint trả về danh sách lịch sử thao tác hệ thống dạng JSON:
  ```json
  {
    "logs": [
      {
        "id": 1,
        "timestamp": "2026-10-29T08:50:00+00:00",
        "username": "admin",
        "role": "admin",
        "action": "camera.toggle",
        "target": "camera:1",
        "detail": "on"
      }
    ]
  }
  ```
- **Xử lý phía Frontend:**
  - Ánh xạ trường: `username` -> `user`, `detail` -> `details`, `id` (số) -> chuỗi.
  - Các trường mở rộng phía client chưa có trong DB (`result`, `ip`, `userAgent`): hiển thị `"-"`, ẩn bộ lọc kết quả khi chạy ở chế độ thực tế (`!isMockData`) để phản ánh trung thực dữ liệu backend.




### 2.4. Quên & Đặt Lại Mật Khẩu (Forgot & Reset Password Flow)
- `POST /auth/forgot-password`: Nhận `{ "email": str }`; trả thông báo chung và gửi mã nếu tài khoản đã xác thực tồn tại.
- `POST /auth/verify-reset-otp`: Nhận `{ "email": str, "otp": str }`; xác thực mã và trả về `{ "message": str, "expires_in": int }`. Có tối đa 5 lần nhập sai.
- `POST /auth/reset-password`: Nhận `{ "email": str, "otp": str, "new_password": str }`; kiểm tra lại mã trước khi đổi mật khẩu. Mật khẩu có tối thiểu 8 ký tự, tối đa 72 byte UTF-8 và cho phép ký tự đặc biệt. Mật khẩu trùng mật khẩu hiện tại bị từ chối với `400 PASSWORD_REUSED`; trường hợp này giữ OTP để nhập lại mật khẩu khác. Đổi thành công vô hiệu OTP.

### 2.5. Đăng Xuất (Logout API)
- **Hiện trạng:** HTTP Basic Auth là stateless nên phía backend chưa có endpoint đăng xuất. Frontend hiện tại chỉ xóa thông tin phiên ở client memory và `sessionStorage`.
- **Cần Backend bổ sung (khuyến nghị):**
  - `POST /auth/logout`: Thu hồi ngay lập tức stream token của phiên đăng nhập đó.

### 2.6. Đăng Nhập Mạng Xã Hội (Google / Facebook OAuth 2.0)
- **Hiện trạng:** Chưa có tích hợp OAuth 2.0 với Google và Facebook.

- **Cần Backend bổ sung:**
  - `GET /auth/google`, `GET /auth/google/callback`
  - `GET /auth/facebook`, `GET /auth/facebook/callback`
  - `POST /auth/disconnect`: Ngắt liên kết mạng xã hội của tài khoản.

### 2.7. Xác Nhận / Báo Động Sai Cảnh Báo (Alert Review Status)
- **Hiện trạng:** Bảng `events` trong cơ sở dữ liệu backend chưa có trường `status` và `handler`. Cảnh báo chỉ được lưu cố định.

- **Cần Backend bổ sung:**
  - `PUT /alerts/{id}`: Nhận `{ "status": "confirmed" | "false_alarm", "handler": str }` để cập nhật trạng thái xử lý sự cố.

### 2.8. Cập Nhật Hàng Loạt Cấu Hình AI (Bulk Settings Update)
- **Hiện trạng:** Backend chỉ có `POST /settings` lưu từng cặp `{ "key": str, "value": str }`.
- **Cần Backend bổ sung (khuyến nghị):**
  - `PUT /settings`: Nhận một JSON object chứa nhiều cấu hình cùng lúc để giảm số lượng request HTTP.

### 2.9. Account-owned Zalo / Telegram notification recipients

These endpoints are registered in the backend and persist to MySQL.

| Endpoint | Verified user | Admin |
| --- | --- | --- |
| `GET /notifications/{kind}` | Yes | Yes |
| `POST /notifications/{kind}` | Yes | Yes |
| `PUT /notifications/{kind}/{id}` | Own only | Own only |
| `DELETE /notifications/{kind}/{id}` | Own only | Own only |
| `POST /notifications/{kind}/{id}/test` | Own only | Own only |

`kind` is `accounts` or `groups`. Create/update body:
`{"channel":"telegram","friendlyName":"Team","chatId":"-123456","active":true}`.
Channels are `zalo` or `telegram`; recipient lists and all CRUD/test operations
are scoped to the authenticated account. Foreign or unassigned IDs return 404.
Ownership is derived from authentication, never from the request body.
Creation returns 201 with the saved recipient. Listing returns
`{"accounts":[...]}` or `{"groups":[...]}`. Invalid input returns 422; duplicate
channel/chat ID or the 20-per-channel capacity limit within one account returns 409. Missing/invalid
credentials return 401, blocked/unverified users or insufficient roles return 403.
Saving never sends a test message. Rules APIs remain unimplemented.

`GET /settings` requires authentication and returns only the alarm sound preference
for regular users. `POST /settings` permits users to change only that preference;
bot/system configuration requires admin. `POST /test-notification` requires admin.

### Basic authentication throttling

HTTP Basic failures share a SQLite budget across protected routes, including upload authentication before body parsing. The fifth failure for an account within 60 seconds returns `429` with `{"detail":"LOGIN_RATE_LIMITED"}` and a `Retry-After` seconds header. Username/email aliases share the account budget; a separate 50-failure IP budget covers changing identifiers. Concurrent authentication checks reserve capacity and successful checks release their own reservations. Signed media requests are unaffected. See [authorization](AUTHORIZATION.md) for worker/proxy setup and cooldown semantics.
