"""Offline unit tests closing high/medium backend coverage gaps (excluding Video Analysis)."""

import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
import unittest
from unittest.mock import AsyncMock, MagicMock, Mock, patch

import sqlalchemy as sa
from fastapi import FastAPI, WebSocketDisconnect
from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool

BACKEND_DIR = Path(__file__).resolve().parents[2]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.auth.dependencies import get_current_user, get_db  # noqa: E402
from app.auth.utils import get_password_hash  # noqa: E402
from app.db.engine import Connection  # noqa: E402
from app.db.schema import metadata  # noqa: E402
from app.events import streaming as event_streaming  # noqa: E402
from app.users.routes import router as users_router  # noqa: E402


class TestUsersAliasAndRoleEdges(unittest.TestCase):
    def setUp(self):
        self.engine = sa.create_engine(
            "sqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        metadata.create_all(self.engine)
        hashed = get_password_hash("OldPassword123")
        with self.engine.begin() as conn:
            conn.execute(
                metadata.tables["users"].insert(),
                [
                    {
                        "id": 1,
                        "username": "admin_one",
                        "email": "admin1@gmail.com",
                        "hashed_password": hashed,
                        "is_active": 1,
                        "is_blocked": 0,
                        "role": "admin",
                        "full_name": "Admin One",
                        "phone": "0912345678",
                    },
                    {
                        "id": 2,
                        "username": "member_two",
                        "email": "member2@gmail.com",
                        "hashed_password": hashed,
                        "is_active": 1,
                        "is_blocked": 0,
                        "role": "user",
                        "full_name": "Member Two",
                        "phone": "",
                    },
                ],
            )

        self.actor = SimpleNamespace(
            id=1,
            username="admin_one",
            email="admin1@gmail.com",
            role="admin",
            is_active=True,
            is_blocked=False,
            full_name="Admin One",
            phone="0912345678",
            avatar_url="",
            hashed_password=hashed,
        )
        self.app = FastAPI()
        self.app.include_router(users_router, prefix="/users")
        self.app.dependency_overrides[get_current_user] = lambda: self.actor

        def override_db():
            conn = Connection(self.engine.connect())
            try:
                yield conn
            finally:
                conn.close()

        self.app.dependency_overrides[get_db] = override_db
        self._patches = [
            patch.object(Connection, "begin_serialized", lambda conn_self, name="auth", **kwargs: conn_self.rollback()),
            patch("app.users.routes.log_action"),
        ]
        for p in self._patches:
            self.mock_started = p.start()
        self.log_action_mock = self._patches[1].target
        self.client = TestClient(self.app)

    def tearDown(self):
        self.client.close()
        for p in reversed(self._patches):
            p.stop()
        self.engine.dispose()

    def test_patch_users_me_updates_profile_and_rejects_invalid_phone(self):  # [TC_PRO_021]
        ok_res = self.client.patch(
            "/users/me",
            json={"full_name": "Admin Updated", "phone": "0988777666", "avatar_url": "https://example.com/a.png"},
        )
        self.assertEqual(ok_res.status_code, 200)
        body = ok_res.json()
        self.assertEqual(body["fullName"], "Admin Updated")
        self.assertEqual(body["phone"], "0988777666")
        self.assertEqual(body["avatarUrl"], "https://example.com/a.png")

        with self.engine.connect() as conn:
            row = conn.execute(sa.text("SELECT full_name, phone, avatar_url FROM users WHERE id = 1")).fetchone()
            self.assertEqual(tuple(row), ("Admin Updated", "0988777666", "https://example.com/a.png"))

        bad_res = self.client.patch("/users/me", json={"phone": "abc-123"})
        self.assertEqual(bad_res.status_code, 400)
        self.assertIn("Số điện thoại không hợp lệ", bad_res.json()["detail"])

    def test_put_users_me_password_validation_and_success(self):  # [TC_PRO_022]
        with patch("app.users.routes.log_action") as log_mock:
            missing_cur = self.client.put("/users/me/password", json={"newPassword": "BrandNewPassword123"})
            self.assertEqual(missing_cur.status_code, 400)

            missing_new = self.client.put("/users/me/password", json={"currentPassword": "OldPassword123"})
            self.assertEqual(missing_new.status_code, 400)

            wrong_cur = self.client.put(
                "/users/me/password",
                json={"currentPassword": "WrongPassword123", "newPassword": "BrandNewPassword123"},
            )
            self.assertEqual(wrong_cur.status_code, 400)

            reused = self.client.put(
                "/users/me/password",
                json={"currentPassword": "OldPassword123", "newPassword": "OldPassword123"},
            )
            self.assertEqual(reused.status_code, 400)

            # Use legacy `password` + `new_password` aliases on PUT /users/me/password
            ok = self.client.put(
                "/users/me/password",
                json={"password": "OldPassword123", "new_password": "BrandNewPassword123"},
            )
            self.assertEqual(ok.status_code, 200)
            self.assertEqual(ok.json()["message"], "Password changed successfully")
            log_mock.assert_called_once_with(self.actor, "user.password_change", "user:admin_one")

class TestAlertWebSocketStreaming(unittest.TestCase):
    def test_websocket_endpoint_reauthorizes_after_timeout_and_disconnects_on_expiry(self):  # [TC_SYS_046]
        ws = MagicMock()
        ws.receive_text = AsyncMock(side_effect=asyncio.TimeoutError())
        mgr = SimpleNamespace(connect=AsyncMock(), disconnect=Mock())
        auth_mock = AsyncMock(side_effect=[True, False])

        async def fake_wait_for(coro, timeout=None):
            return await coro

        with patch.object(event_streaming, "runtime", SimpleNamespace(manager=mgr)), \
             patch("app.events.streaming.authorize_websocket", auth_mock), \
             patch("app.events.streaming.asyncio.wait_for", side_effect=fake_wait_for):
            asyncio.run(event_streaming.websocket_endpoint(ws, token="ok-then-expired"))

        mgr.connect.assert_awaited_once_with(ws)
        self.assertEqual(auth_mock.await_count, 2)
        mgr.disconnect.assert_called_once_with(ws)

    def test_websocket_endpoint_disconnects_cleanly_on_client_disconnect(self):  # [TC_SYS_047]
        ws = MagicMock()
        ws.receive_text = AsyncMock(side_effect=WebSocketDisconnect(code=1000))
        mgr = SimpleNamespace(connect=AsyncMock(), disconnect=Mock())

        async def fake_wait_for(coro, timeout=None):
            return await coro

        with patch.object(event_streaming, "runtime", SimpleNamespace(manager=mgr)), \
             patch("app.events.streaming.authorize_websocket", AsyncMock(return_value=True)), \
             patch("app.events.streaming.asyncio.wait_for", side_effect=fake_wait_for):
            asyncio.run(event_streaming.websocket_endpoint(ws, token="valid"))

        mgr.connect.assert_awaited_once_with(ws)
        mgr.disconnect.assert_called_once_with(ws)


class TestBootstrapLifespan(unittest.TestCase):
    def test_lifespan_sets_callbacks_and_runs_ordered_shutdown(self):  # [TC_SYS_048]
        from app import bootstrap

        cam_mgr = SimpleNamespace(alert_callback=None, shutdown=Mock())
        vid_mgr = SimpleNamespace(alert_callback=None, shutdown=Mock())
        fake_runtime = SimpleNamespace(main_loop=None, camera_manager=cam_mgr, video_analyzer=vid_mgr)

        async def run():
            with patch.object(bootstrap, "runtime", fake_runtime), \
                 patch("app.db.engine.dispose_engine") as dispose_mock:
                async with bootstrap.lifespan(FastAPI()):
                    self.assertIs(fake_runtime.main_loop, asyncio.get_running_loop())
                    self.assertIs(cam_mgr.alert_callback, bootstrap.broadcast_alert)
                    self.assertIs(vid_mgr.alert_callback, bootstrap.broadcast_alert)
                vid_mgr.shutdown.assert_called_once()
                cam_mgr.shutdown.assert_called_once()
                dispose_mock.assert_called_once()
                self.assertIsNone(fake_runtime.main_loop)

        asyncio.run(run())

    def test_lifespan_shutdown_completes_when_first_shutdown_hook_raises(self):  # [TC_SYS_049]
        from app import bootstrap

        cam_mgr = SimpleNamespace(alert_callback=None, shutdown=Mock())
        vid_mgr = SimpleNamespace(alert_callback=None, shutdown=Mock(side_effect=RuntimeError("shutdown boom")))
        fake_runtime = SimpleNamespace(main_loop=None, camera_manager=cam_mgr, video_analyzer=vid_mgr)

        async def run():
            with patch.object(bootstrap, "runtime", fake_runtime), \
                 patch("app.db.engine.dispose_engine") as dispose_mock:
                with self.assertRaisesRegex(RuntimeError, "shutdown boom"):
                    async with bootstrap.lifespan(FastAPI()):
                        pass
                cam_mgr.shutdown.assert_called_once()
                dispose_mock.assert_called_once()
                self.assertIsNone(fake_runtime.main_loop)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
