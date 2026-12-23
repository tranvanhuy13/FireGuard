================================================================================
                        FIREGUARD - HƯỚNG DẪN CÀI ĐẶT & TRIỂN KHAI
================================================================================

1. GIỚI THIỆU CHUNG
--------------------------------------------------------------------------------
FireGuard là hệ thống web giám sát camera và phân tích video thời gian thực
nhằm phát hiện sớm lửa (fire) và khói (smoke) bằng mô hình AI (YOLO), hiển thị
cảnh báo trực quan và gửi thông báo qua Telegram / Zalo.

Thành phần công nghệ chính:
- Frontend : Next.js 16, React 19, TypeScript, Tailwind CSS 4
- Backend  : Python 3.12, FastAPI, Uvicorn (REST, WebSocket, MJPEG)
- AI/Video : Ultralytics YOLO, PyTorch, OpenCV (trọng số backend/best.pt)
- Database : MySQL 8+ (TLS), SQLAlchemy, PyMySQL, Alembic
- Lưu trữ  : Hệ thống file cục bộ; tùy chọn S3/MinIO hoặc Google Cloud Storage
- Triển khai: Chạy trực tiếp (Native) hoặc Docker Compose + Caddy


2. YÊU CẦU MÔI TRƯỜNG & CÔNG CỤ CÀI ĐẶT
--------------------------------------------------------------------------------
Trước khi cài đặt, máy chạy cần có:
- Git
- Python 3.12
- Node.js 22+ và npm
- Cơ sở dữ liệu MySQL 8+ hỗ trợ kết nối TLS (kèm file chứng chỉ CA, ví dụ Aiven
  MySQL CA)
- (Tùy chọn) Docker Desktop / Docker Engine kèm Docker Compose v2 nếu triển khai
  bằng container

Kiểm tra nhanh trên PowerShell (Windows):
  git --version
  py -3.12 --version
  node --version
  npm --version


3. CẤU TRÚC THƯ MỤC MÃ NGUỒN
--------------------------------------------------------------------------------
FireGuard/
  backend/              Mã nguồn API FastAPI, xử lý AI, database migrations
    app/                Các module nghiệp vụ (auth, cameras, detection, ...)
    migrations/         Các file Alembic migration
    scripts/            Script khởi tạo dữ liệu, phân quyền, bảo trì
    best.pt             Trọng số mô hình phát hiện lửa/khói
    .env.local.example  Mẫu cấu hình biến môi trường backend
    requirements.txt    Danh sách thư viện Python
    main.py             Điểm vào ứng dụng ASGI
  frontend/             Mã nguồn giao diện Next.js
    src/                App Router, components, API client, locales
    package.json        Danh sách thư viện và script Node.js
  deploy/               Cấu hình Docker Compose, Caddy và file mẫu môi trường
  start.bat             Script khởi chạy nhanh Backend + Frontend trên Windows
  readme.txt            Tài liệu hướng dẫn cài đặt & triển khai này

Lưu ý giảm dung lượng gói nộp:
Khi clone mới từ GitHub, các thư mục nặng hoặc nhạy cảm như backend/venv/,
frontend/node_modules/, .env.local, certs/, snapshots/ và dữ liệu tạm không
nằm trong mã nguồn. Không đính kèm các thư mục cài đặt phụ thuộc hoặc công cụ
bên ngoài vào file nén .rar khi nộp.


4. HƯỚNG DẪN TẢI MÃ NGUỒN TỪ GITHUB
--------------------------------------------------------------------------------
Chạy lệnh sau để clone mã nguồn sạch từ GitHub:

  git clone https://github.com/tranvanhuy13/FireGuard.git
  cd FireGuard


5. CÀI ĐẶT VÀ CẤU HÌNH BACKEND
--------------------------------------------------------------------------------
Bước 5.1: Tạo môi trường ảo Python và cài thư viện
Mở PowerShell tại thư mục gốc FireGuard:

  cd backend
  py -3.12 -m venv venv
  .\venv\Scripts\python.exe -m pip install --upgrade pip
  .\venv\Scripts\python.exe -m pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
  .\venv\Scripts\python.exe -m pip install -r requirements.txt

(Lưu ý: Lệnh trên cài PyTorch bản CPU. Nếu máy có GPU NVIDIA/CUDA, hãy cài
phiên bản PyTorch/CUDA tương ứng. Trên Linux/macOS dùng `python3 -m venv venv`
và gọi `./venv/bin/python`.)

Bước 5.2: Tạo file cấu hình môi trường backend/.env.local
Tại thư mục backend/:

  Copy-Item .env.local.example .env.local
  New-Item -ItemType Directory -Force certs

Tải chứng chỉ CA của MySQL (ví dụ Aiven CA) và lưu tại:
  backend\certs\aiven-ca.pem

Tạo một chuỗi secret ngẫu nhiên cho STREAM_TOKEN_SECRET / AUTH_SESSION_SECRET:
  .\venv\Scripts\python.exe -c "import secrets; print(secrets.token_hex(32))"

Mở file backend\.env.local và cập nhật các thông số chính:
  MODEL_PATH=best.pt
  MYSQL_HOST=<địa-chỉ-mysql-host>
  MYSQL_PORT=<cổng-mysql>
  MYSQL_DATABASE=fireguard
  MYSQL_USER=<tên-người-dùng-mysql>
  MYSQL_PASSWORD="<mật-khẩu-mysql>"
  MYSQL_SSL_CA=certs/aiven-ca.pem
  DB_POOL_SIZE=5
  DB_MAX_OVERFLOW=5
  DB_POOL_TIMEOUT=10
  DB_POOL_RECYCLE=300
  AUTH_DEV_MODE=true
  CORS_ORIGINS=http://localhost:3000,http://127.0.0.1:3000
  STREAM_TOKEN_SECRET=<chuỗi-secret-vừa-tạo>
  AUTH_SESSION_SECRET=<chuỗi-secret-vừa-tạo>

Ghi chú cấu hình tùy chọn:
- Email OTP: Khi AUTH_DEV_MODE=true và để trống GMAIL_ADDRESS /
  GMAIL_APP_PASSWORD / BREVO_API_KEY, mã OTP sẽ được ghi ra log của backend để
  tiện kiểm thử cục bộ. Khi triển khai thực tế, đặt AUTH_DEV_MODE=false và cấu
  hình Gmail App Password hoặc Brevo API key.
- Thông báo Telegram / Zalo: Có thể cấu hình TELEGRAM_BOT_TOKEN,
  TELEGRAM_ENABLED=true, ZALO_BOT_TOKEN, ZALO_ENABLED=true trong .env.local
  hoặc cấu hình trong trang Settings của tài khoản Admin.
- Lưu trữ ảnh (S3 / MinIO / GCS): Mặc định chạy local lưu ảnh trực tiếp vào
  thư mục backend/snapshots/. Nếu dùng S3/Supabase/MinIO hoặc GCS, điền thêm
  các biến S3_* hoặc GCS_BUCKET tương ứng.

Bước 5.3: Kiểm tra model và chạy database migration
Tại thư mục backend/:

  Test-Path best.pt
  .\venv\Scripts\python.exe -c "from ultralytics import YOLO; m=YOLO('best.pt'); print(m.names)"
  .\venv\Scripts\python.exe -m alembic upgrade head

(Tùy chọn) Nếu khởi tạo database mới hoàn toàn và muốn tạo dữ liệu cấu hình/
camera mặc định:
  .\venv\Scripts\python.exe -m scripts.provisioning.seed_mysql


6. CÀI ĐẶT VÀ CẤU HÌNH FRONTEND
--------------------------------------------------------------------------------
Mở một cửa sổ PowerShell mới tại thư mục gốc FireGuard:

  cd frontend
  npm ci

Tạo file frontend\.env.local với nội dung:
  NEXT_PUBLIC_API_URL=http://localhost:8000
  NEXT_PUBLIC_WS_URL=ws://localhost:8000
  NEXT_PUBLIC_USE_MOCK=false
  NEXT_PUBLIC_USE_MOCK_AUTH=false
  NEXT_PUBLIC_USE_MOCK_DATA=false

(Lưu ý: Các biến NEXT_PUBLIC_* được nhúng vào mã trình duyệt. Nếu thay đổi các
biến này khi build production, cần chạy lại `npm run build`.)


7. HƯỚNG DẪN CHẠY CHƯƠNG TRÌNH
--------------------------------------------------------------------------------
Cách A: Chạy thủ công (khuyên dùng khi phát triển & kiểm tra log)

1. Chạy Backend (Terminal 1, tại thư mục backend/):
   .\venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8000

   Kiểm tra backend hoạt động:
   - Trang chính / health: http://127.0.0.1:8000/health/ready
   - Tài liệu API (Swagger): http://localhost:8000/docs

2. Chạy Frontend (Terminal 2, tại thư mục frontend/):
   npm run dev

   Truy cập ứng dụng web tại: http://localhost:3000

Cách B: Chạy nhanh bằng file start.bat (trên Windows)
Sau khi đã tạo xong backend\.env.local, certs\aiven-ca.pem và frontend\.env.local,
có thể nhấp đúp hoặc chạy `start.bat` ở thư mục gốc để mở đồng thời Backend
(port 8000) và Frontend (port 3000).


8. TRIỂN KHAI BẰNG DOCKER COMPOSE (TÙY CHỌN)
--------------------------------------------------------------------------------
Nếu triển khai toàn bộ stack (MinIO, Backend, Frontend, Caddy) bằng Docker:

1. Tạo file môi trường bên ngoài thư mục repo (tại thư mục gốc FireGuard):
   New-Item -ItemType Directory -Force "$HOME/.fireguard"
   Copy-Item deploy/local.env.example "$HOME/.fireguard/local.env"

2. Chỉnh sửa "$HOME/.fireguard/local.env": điền đầy đủ thông tin MYSQL_*,
   MYSQL_SSL_CA_HOST_PATH (đường dẫn tuyệt đối tới file CA trên máy host),
   MODEL_SEED (đường dẫn tuyệt đối tới file best.pt), thông số MinIO/S3 và
   thay thế toàn bộ các giá trị `change-me`.

3. Khởi chạy stack:
   docker compose -f deploy/docker-compose.local.yml --env-file "$HOME/.fireguard/local.env" up -d --build

4. Truy cập:
   - Ứng dụng web (qua Caddy): http://localhost:8080
   - MinIO Console: http://localhost:9101

5. Dừng hệ thống:
   docker compose -f deploy/docker-compose.local.yml --env-file "$HOME/.fireguard/local.env" down


9. TẠO TÀI KHOẢN VÀ SỬ DỤNG CƠ BẢN
--------------------------------------------------------------------------------
1. Mở http://localhost:3000, chọn Đăng ký (Register) với username, email
   @gmail.com và mật khẩu tối thiểu 8 ký tự.
2. Lấy mã OTP từ email (hoặc từ log terminal backend nếu bật AUTH_DEV_MODE=true)
   để xác minh tài khoản, sau đó đăng nhập.
3. Cấp quyền Admin cho tài khoản (tại thư mục backend/):
   .\venv\Scripts\python.exe -m scripts.provisioning.set_role <TEN_TAI_KHOAN> admin
   Sau khi chạy lệnh, đăng xuất và đăng nhập lại trên web để cập nhật quyền.
4. Thêm camera (webcam cục bộ dùng nguồn `0`, hoặc nhập URL camera mạng) và
   bật camera để theo dõi phát hiện lửa/khói thời gian thực, hoặc tải video lên
   tại mục phân tích video.


10. KHẮC PHỤC SỰ CỐ THƯỜNG GẶP
--------------------------------------------------------------------------------
- Lỗi kết nối MySQL / TLS: Kiểm tra lại MYSQL_HOST, MYSQL_PORT, tài khoản,
  tường lửa/IP allowlist và đường dẫn đúng của file backend\certs\aiven-ca.pem.
- Lỗi thiếu model hoặc sai đường dẫn: Đảm bảo file backend\best.pt tồn tại;
  nếu shell PowerShell còn lưu biến cũ, chạy:
  Remove-Item Env:MODEL_PATH -ErrorAction SilentlyContinue
- Frontend hiển thị dữ liệu giả (mock): Kiểm tra các cờ NEXT_PUBLIC_USE_MOCK*
  trong frontend\.env.local đều là `false`, mở DevTools Console chạy
  `localStorage.removeItem('force_mock')` và tải lại trang.
- Không nhận được OTP: Kiểm tra log backend khi AUTH_DEV_MODE=true, hoặc kiểm
  tra lại Gmail App Password / Brevo API key khi tắt dev mode.

================================================================================
