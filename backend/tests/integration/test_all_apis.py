import base64
import os
import sys

import pytest
from tests.integration_mode import require_integration

require_integration()
pytestmark = pytest.mark.integration

from httpx import ASGITransport, AsyncClient

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
sys.path.insert(0, BACKEND_DIR)
os.chdir(BACKEND_DIR)

from app.auth.utils import get_password_hash
from app.db.engine import get_connection
from main import app


def _basic_auth(username: str, password: str) -> dict[str, str]:
    token = base64.b64encode(f"{username}:{password}".encode("utf-8")).decode("ascii")
    return {"Authorization": f"Basic {token}"}


USER_HEADERS = _basic_auth("vyvy", "vyvy12345678")
ADMIN_HEADERS = _basic_auth("autotest_admin", "AdminPass123!")


@pytest.fixture
def admin_account():
    conn = get_connection()
    try:
        conn.execute("DELETE FROM users WHERE username = 'autotest_admin' OR email = 'autotest_admin@gmail.com'")
        conn.execute(
            """
            INSERT INTO users (username, email, hashed_password, is_active, is_blocked, role, otp_attempts)
            VALUES (?, ?, ?, 1, 0, 'admin', 0)
            """,
            ("autotest_admin", "autotest_admin@gmail.com", get_password_hash("AdminPass123!")),
        )
        conn.commit()
    finally:
        conn.close()
    yield ADMIN_HEADERS
    conn = get_connection()
    try:
        conn.execute("DELETE FROM users WHERE username = 'autotest_admin'")
        conn.commit()
    finally:
        conn.close()


@pytest.mark.asyncio
async def test_root_and_snapshot_auth_and_404():
    """1. Kiểm tra API Root và Snapshot (401 khi chưa đăng nhập, 404 khi file không tồn tại)."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/")
        assert res.status_code == 200
        assert res.json().get("status") == "ok"

        res_unauth = await client.get("/snapshots/non_existent_file_9999.jpg")
        assert res_unauth.status_code == 401

        res_snapshot = await client.get("/snapshots/non_existent_file_9999.jpg", headers=USER_HEADERS)
        assert res_snapshot.status_code == 404
        assert res_snapshot.json().get("detail") == "Snapshot not found"


@pytest.mark.asyncio
async def test_cameras_crud_and_toggle():
    """2. Kiểm tra toàn diện luồng Quản lý Camera có xác thực (GET, POST, PUT, TOGGLE, DELETE, 404)."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.get("/cameras", headers=USER_HEADERS)
        assert res.status_code == 200
        data = res.json()
        assert "cameras" in data
        assert isinstance(data["cameras"], list)

        new_cam_payload = {
            "source": "http://192.168.1.200/mjpeg",
            "name": "Camera AutoTest",
            "is_active": False,
        }
        res_add = await client.post("/cameras", json=new_cam_payload, headers=USER_HEADERS)
        assert res_add.status_code == 200
        add_data = res_add.json()
        assert add_data.get("status") == "ok"
        cam_id = add_data.get("id")
        assert cam_id is not None

        try:
            res_put = await client.put(
                f"/cameras/{cam_id}",
                json={"name": "Camera AutoTest Updated", "is_active": False},
                headers=USER_HEADERS,
            )
            assert res_put.status_code == 200
            assert res_put.json().get("status") == "ok"

            res_put_404 = await client.put(
                "/cameras/999999",
                json={"name": "Non-existent", "is_active": False},
                headers=USER_HEADERS,
            )
            assert res_put_404.status_code == 404
            assert res_put_404.json().get("detail") == "Camera not found"

            res_toggle_off = await client.post(f"/cameras/{cam_id}/toggle?active=false", headers=USER_HEADERS)
            assert res_toggle_off.status_code == 200
            assert "disabled" in res_toggle_off.json().get("message", "")

            res_toggle_on = await client.post(f"/cameras/{cam_id}/toggle?active=true", headers=USER_HEADERS)
            assert res_toggle_on.status_code == 200
            assert "enabled" in res_toggle_on.json().get("message", "")

            res_toggle_404 = await client.post("/cameras/999999/toggle?active=true", headers=USER_HEADERS)
            assert res_toggle_404.status_code == 404
            assert res_toggle_404.json().get("detail") == "Camera not found"
        finally:
            res_del = await client.delete(f"/cameras/{cam_id}", headers=USER_HEADERS)
            assert res_del.status_code == 200
            assert res_del.json().get("status") == "ok"

        res_del_404 = await client.delete("/cameras/999999", headers=USER_HEADERS)
        assert res_del_404.status_code == 404
        assert res_del_404.json().get("detail") == "Camera not found"


@pytest.mark.asyncio
async def test_alerts_stats_and_history():
    """3. Kiểm tra các API Cảnh báo (/alerts), Thống kê (/stats), Lịch sử (/history) có xác thực."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res_alerts = await client.get("/alerts", headers=USER_HEADERS)
        assert res_alerts.status_code == 200
        assert isinstance(res_alerts.json().get("alerts"), list)

        res_stats = await client.get("/stats", headers=USER_HEADERS)
        assert res_stats.status_code == 200
        assert isinstance(res_stats.json().get("stats"), list)

        res_history = await client.get("/history", headers=USER_HEADERS)
        assert res_history.status_code == 200
        assert isinstance(res_history.json().get("events"), list)

        res_history_paged = await client.get("/history?limit=10&offset=0", headers=USER_HEADERS)
        assert res_history_paged.status_code == 200
        assert "events" in res_history_paged.json()


@pytest.mark.asyncio
async def test_settings_and_notification(admin_account):
    """4. Kiểm tra Cài đặt hệ thống (/settings) với quyền Admin, masking token và /test-notification."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Lưu token thật rồi kiểm tra masking trên GET /settings
        res_seed = await client.post(
            "/settings",
            json={"key": "telegram_bot_token", "value": "integration_secret_token"},
            headers=admin_account,
        )
        assert res_seed.status_code == 200

        res_get = await client.get("/settings", headers=admin_account)
        assert res_get.status_code == 200
        settings = res_get.json().get("settings", {})
        assert isinstance(settings, dict)
        assert settings.get("telegram_bot_token") == "********"

        res_save = await client.post(
            "/settings",
            json={"key": "autotest_setting_key", "value": "true"},
            headers=admin_account,
        )
        assert res_save.status_code == 200
        assert res_save.json().get("status") == "ok"

        res_skip = await client.post(
            "/settings",
            json={"key": "telegram_bot_token", "value": "********"},
            headers=admin_account,
        )
        assert res_skip.status_code == 200
        assert res_skip.json().get("status") == "skipped"

        res_notif = await client.post("/test-notification", headers=admin_account)
        assert res_notif.status_code == 200
        assert "channels" in res_notif.json()


@pytest.mark.asyncio
async def test_otp_verification_edge_cases():
    """5. Kiểm tra các trường hợp đặc biệt của API Xác thực OTP (/auth/verify-otp & /auth/resend-otp)."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res_not_found = await client.post(
            "/auth/verify-otp",
            json={"email": "notfounduser99999@gmail.com", "otp": "123456"},
        )
        assert res_not_found.status_code == 404
        assert "Account not found" in res_not_found.json().get("detail", "")

        res_already_active = await client.post(
            "/auth/verify-otp",
            json={"email": "vynguyen30082005@gmail.com", "otp": "123456"},
        )
        assert res_already_active.status_code == 400
        assert "Account already verified" in res_already_active.json().get("detail", "")

        res_resend_404 = await client.post(
            "/auth/resend-otp",
            json={"email": "notfounduser99999@gmail.com"},
        )
        assert res_resend_404.status_code == 404

        res_resend_active = await client.post(
            "/auth/resend-otp",
            json={"email": "vynguyen30082005@gmail.com"},
        )
        assert res_resend_active.status_code == 400
        assert "Account already verified" in res_resend_active.json().get("detail", "")


@pytest.mark.asyncio
async def test_edge_case_camera_source_preserved():
    """6. Trường hợp biên: Kiểm tra thêm camera với luồng HTTP giữ nguyên source URL."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post(
            "/cameras",
            json={"source": "http://192.168.1.100/mjpeg", "name": "Camera HTTP Ngoai Vi", "is_active": False},
            headers=USER_HEADERS,
        )
        assert res.status_code == 200
        cam_id = res.json().get("id")
        try:
            cams_res = await client.get("/cameras", headers=USER_HEADERS)
            cam = next((c for c in cams_res.json().get("cameras", []) if c["id"] == cam_id), None)
            assert cam is not None
            assert cam["source"] == "http://192.168.1.100/mjpeg"
        finally:
            await client.delete(f"/cameras/{cam_id}", headers=USER_HEADERS)


@pytest.mark.asyncio
async def test_edge_case_protected_endpoints_require_auth():
    """7. Trường hợp biên bảo mật: Các endpoint nghiệp vụ bắt buộc trả 401 khi chưa xác thực."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for path in ("/settings", "/cameras", "/alerts", "/stats", "/history"):
            res = await client.get(path)
            assert res.status_code == 401, f"Expected 401 for unauthenticated GET {path}"
        assert (await client.post("/test-notification")).status_code == 401


@pytest.mark.asyncio
async def test_edge_case_settings_strict_bounds(admin_account):
    """8. Trường hợp biên: Kiểm tra validation chặt chẽ của các giá trị cấu hình AI."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        for key, bad_val in (
            ("fire_threshold", "150"),
            ("fire_threshold", "-5"),
            ("persistence", "3.5"),
            ("cooldown", "5000"),
            ("smoke_threshold", "not_a_number"),
        ):
            res = await client.post("/settings", json={"key": key, "value": bad_val}, headers=admin_account)
            assert res.status_code == 400


@pytest.mark.asyncio
async def test_edge_case_signup_password_boundaries():
    """9. Trường hợp biên mật khẩu khi đăng ký: từ chối null byte và mật khẩu quá 72 byte UTF-8."""
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res_null = await client.post(
            "/auth/signup",
            json={"username": "validuser123", "email": "validuser123@gmail.com", "password": "Bad\x00Pass123"},
        )
        assert res_null.status_code == 400

        res_long = await client.post(
            "/auth/signup",
            json={"username": "validuser124", "email": "validuser124@gmail.com", "password": "é" * 37},
        )
        assert res_long.status_code == 400
