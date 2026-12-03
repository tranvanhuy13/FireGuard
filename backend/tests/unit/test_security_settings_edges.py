"""Offline unit tests for security, rate limiting, CORS, settings, notifications, DB config, WebSocket, and auth utils edge cases."""
import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

import pytest
import sqlalchemy as sa
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy.pool import StaticPool

from app.auth import login_limiter, utils as auth_utils
from app.core.cors import cors_options
from app.db import config as db_config
from app.db.engine import Connection
from app.db.schema import metadata
from app.events.streaming import ConnectionManager, broadcast_alert
from app.notifications.routes import TargetBody
from app.settings.routes import SettingsModel, get_settings, save_setting


@pytest.fixture
def limiter_db():
    engine = sa.create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    metadata.create_all(engine)
    conn = Connection(engine.connect())
    with patch.object(Connection, "begin_serialized", lambda self, name="auth": self.rollback()):
        yield conn
    conn.close()
    engine.dispose()


class TestLoginLimiter:
    def test_reject_clamps_retry_after_minimum_to_one(self):
        for seconds, expected in [(-10, "1"), (0, "1"), (0.01, "1"), (1.0, "1"), (1.01, "2"), (59.2, "60")]:
            with pytest.raises(HTTPException) as exc:
                login_limiter.reject(seconds)
            assert exc.value.status_code == 429
            assert exc.value.detail == "LOGIN_RATE_LIMITED"
            assert exc.value.headers["Retry-After"] == expected

    def test_account_limit_boundary_and_success_releases_ticket(self, limiter_db):
        user = SimpleNamespace(id=42)
        with patch.object(login_limiter.time, "time", return_value=1000.0):
            # Attempts 1..4 fail without 429; 5th fails with 429 in finish()
            for idx in range(4):
                ticket, scopes = login_limiter.reserve(limiter_db, "alice", user, "10.0.0.1")
                login_limiter.finish(limiter_db, ticket, scopes, success=False)
            ticket5, scopes5 = login_limiter.reserve(limiter_db, "alice", user, "10.0.0.1")
            with pytest.raises(HTTPException) as exc:
                login_limiter.finish(limiter_db, ticket5, scopes5, success=False)
            assert exc.value.status_code == 429

            # 6th attempt is rejected directly at reserve()
            with pytest.raises(HTTPException) as exc2:
                login_limiter.reserve(limiter_db, "alice", user, "10.0.0.1")
            assert exc2.value.status_code == 429
            assert int(exc2.value.headers["Retry-After"]) >= 1

        # After WINDOW_SECONDS expires, budget resets and success=True releases ticket
        with patch.object(login_limiter.time, "time", return_value=1000.0 + login_limiter.WINDOW_SECONDS):
            ticket_ok, scopes_ok = login_limiter.reserve(limiter_db, "alice", user, "10.0.0.1")
            login_limiter.finish(limiter_db, ticket_ok, scopes_ok, success=True)
            remaining = limiter_db.execute("SELECT COUNT(*) FROM login_attempts").fetchone()[0]
            assert remaining == 0

    def test_unknown_email_normalization_and_unicode_sqli_identifiers(self, limiter_db):
        with patch.object(login_limiter.time, "time", return_value=2000.0):
            # Mixed case + surrounding spaces map to the same normalized email scope
            for ident in ("  Ghost@Gmail.COM ", "ghost@gmail.com", "GHOST@GMAIL.COM", "  ghost@GMAIL.com"):
                ticket, scopes = login_limiter.reserve(limiter_db, ident, None, "10.0.0.2")
                login_limiter.finish(limiter_db, ticket, scopes, success=False)
            ticket5, scopes5 = login_limiter.reserve(limiter_db, "ghost@gmail.com", None, "10.0.0.2")
            with pytest.raises(HTTPException) as exc:
                login_limiter.finish(limiter_db, ticket5, scopes5, success=False)
            assert exc.value.status_code == 429

            # Special / Unicode / SQLi identifiers are safely hashed
            for weird in ("", "   ", "người_dùng", "' OR 1=1 --"):
                ticket, scopes = login_limiter.reserve(limiter_db, weird, None, "10.0.0.3")
                assert scopes[0][0].startswith("unknown:")
                login_limiter.finish(limiter_db, ticket, scopes, success=True)

    def test_reserve_rolls_back_on_db_error(self):
        fake_db = Mock()
        fake_db.execute.side_effect = RuntimeError("db lost")
        with pytest.raises(RuntimeError, match="db lost"):
            login_limiter.reserve(fake_db, "user1", None, "127.0.0.1")
        fake_db.rollback.assert_called_once()


class TestCorsOptions:
    def test_unset_returns_default_origins_and_regex(self, monkeypatch):
        monkeypatch.delenv("CORS_ORIGINS", raising=False)
        opts = cors_options()
        assert "http://localhost:3000" in opts["allow_origins"]
        assert "allow_origin_regex" in opts

    def test_empty_whitespace_and_trailing_slashes(self, monkeypatch):
        monkeypatch.setenv("CORS_ORIGINS", "  ,  , ")
        assert cors_options() == {"allow_origins": []}

        monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com/ , http://localhost:3000///")
        assert cors_options() == {"allow_origins": ["https://app.example.com", "http://localhost:3000"]}

    @pytest.mark.parametrize("bad_origin", [
        "*",
        "ftp://example.com",
        "javascript:alert(1)",
        "https://example.com/path",
        "https://example.com?query=1",
        "https://example.com#frag",
        "https://user:pass@example.com",
        "https://",
        "example.com",
    ])
    def test_invalid_origins_raise_value_error(self, monkeypatch, bad_origin):
        monkeypatch.setenv("CORS_ORIGINS", bad_origin)
        with pytest.raises(ValueError, match="CORS_ORIGINS"):
            cors_options()


class TestSettingsRoutes:
    @pytest.mark.parametrize("key,value", [
        ("ai_persistence_frames", "1"), ("ai_persistence_frames", "30"),
        ("ai_cooldown_seconds", "0"), ("ai_cooldown_seconds", "3600"),
        ("ai_confidence_threshold", "0"), ("ai_confidence_threshold", "1"),
        ("ai_confidence_threshold", "0.75"),
    ])
    def test_previously_valid_legacy_settings_are_rejected(self, key, value):
        with patch("app.settings.routes.database.set_setting") as mock_set:
            with pytest.raises(HTTPException) as exc:
                save_setting(SettingsModel(key=key, value=value), current_user=SimpleNamespace(role="admin"))
            assert exc.value.status_code == 400
            mock_set.assert_not_called()

    @pytest.mark.parametrize("key,value", [
        ("fire_threshold", "0"),
        ("fire_threshold", "100"),
        ("smoke_threshold", "50.5"),
        ("persistence", "1"),
        ("persistence", "30"),
        ("cooldown", "0"),
        ("cooldown", "3600"),
    ])
    def test_save_setting_valid_boundaries(self, key, value):
        admin = SimpleNamespace(id=1, role="admin")
        with patch("app.settings.routes.database.set_setting") as mock_set:
            res = save_setting(SettingsModel(key=key, value=value), current_user=admin)
            assert res["status"] == "ok"
            mock_set.assert_called_once_with(key, value)

    @pytest.mark.parametrize("key,value", [
        ("fire_threshold", "-0.01"),
        ("fire_threshold", "100.01"),
        ("fire_threshold", "NaN"),
        ("fire_threshold", "inf"),
        ("fire_threshold", "-inf"),
        ("fire_threshold", "abc"),
        ("fire_threshold", ""),
        ("smoke_threshold", "-1"),
        ("smoke_threshold", "101"),
        ("persistence", "0"),
        ("persistence", "31"),
        ("persistence", "-1"),
        ("persistence", "1.5"),
        ("cooldown", "-1"),
        ("cooldown", "3601"),
    ])
    def test_save_setting_invalid_boundaries_return_400(self, key, value):
        admin = SimpleNamespace(id=1, role="admin")
        with patch("app.settings.routes.database.set_setting") as mock_set:
            with pytest.raises(HTTPException) as exc:
                save_setting(SettingsModel(key=key, value=value), current_user=admin)
            assert exc.value.status_code == 400
            mock_set.assert_not_called()

    def test_save_setting_permissions_and_masked_skip(self):
        user = SimpleNamespace(id=2, role="user")
        admin = SimpleNamespace(id=1, role="admin")

        with patch("app.settings.routes.database.set_setting") as mock_set:
            with pytest.raises(HTTPException) as exc:
                save_setting(SettingsModel(key="fire_threshold", value="50"), current_user=user)
            assert exc.value.status_code == 403

            assert save_setting(SettingsModel(key="alarm_sound_enabled", value="false"), current_user=user)["status"] == "ok"
            mock_set.assert_called_once_with("alarm_sound_enabled", "false")

        with patch("app.settings.routes.database.set_setting") as mock_set:
            res = save_setting(SettingsModel(key="telegram_bot_token", value="********"), current_user=admin)
            assert res["status"] == "skipped"
            mock_set.assert_not_called()

    def test_get_settings_role_isolation_and_secret_masking(self):
        user = SimpleNamespace(id=2, role="user")
        admin = SimpleNamespace(id=1, role="admin")

        with patch("app.settings.routes.database.get_setting", return_value="true"):
            res = get_settings(current_user=user)
            assert res == {"settings": {"alarm_sound_enabled": "true"}}

        stored = {
            "zalo_bot_token": "secret1",
            "zalo_oa_access_token": "secret2",
            "zalo_oa_refresh_token": "secret3",
            "zalo_oa_secret_key": "secret4",
            "telegram_bot_token": "secret5",
            "alarm_sound_enabled": "true",
        }
        with patch("app.settings.routes.database.get_all_settings", return_value=dict(stored)), \
             patch("app.settings.routes.read_settings", return_value={"fire": 0.6, "smoke": 0.5, "persistence": 3, "cooldown": 60}), \
             patch("app.settings.routes.notification.configuration_status", return_value=({}, {"telegram": {"ready": True}})):
            res = get_settings(current_user=admin)
            for secret_key in ("zalo_bot_token", "zalo_oa_access_token", "zalo_oa_refresh_token", "zalo_oa_secret_key", "telegram_bot_token"):
                assert res["settings"][secret_key] == "********"


class TestNotificationTargetBody:
    @pytest.mark.parametrize("payload", [
        {"channel": "telegram", "friendlyName": "A", "chatId": "12345"},
        {"channel": "telegram", "friendlyName": "Nhóm trực ca đêm 🔥", "chatId": "-10012345678901234567"},
        {"channel": "telegram", "friendlyName": "x" * 120, "chatId": "@abcde"},
        {"channel": "telegram", "friendlyName": "  Trimmed  ", "chatId": " @" + "a" * 64 + " "},
        {"channel": "zalo", "friendlyName": "Zalo User", "chatId": "z" * 128},
    ])
    def test_valid_target_bodies(self, payload):
        body = TargetBody(**payload)
        assert body.friendlyName == payload["friendlyName"].strip()
        assert body.chatId == payload["chatId"].strip()

    @pytest.mark.parametrize("payload", [
        {"channel": "sms", "friendlyName": "A", "chatId": "12345"},
        {"channel": "telegram", "friendlyName": "", "chatId": "12345"},
        {"channel": "telegram", "friendlyName": "   ", "chatId": "12345"},
        {"channel": "telegram", "friendlyName": "x" * 121, "chatId": "12345"},
        {"channel": "telegram", "friendlyName": "A", "chatId": "   "},
        {"channel": "telegram", "friendlyName": "A", "chatId": "1234"},          # 4 digits < 5
        {"channel": "telegram", "friendlyName": "A", "chatId": "1" * 21},        # 21 digits > 20
        {"channel": "telegram", "friendlyName": "A", "chatId": "@abcd"},         # 4 chars < 5
        {"channel": "telegram", "friendlyName": "A", "chatId": "@" + "a" * 65},  # 65 chars > 64
        {"channel": "telegram", "friendlyName": "A", "chatId": "123 456"},       # internal space
        {"channel": "zalo", "friendlyName": "A", "chatId": "bad id"},            # internal space
        {"channel": "zalo", "friendlyName": "A", "chatId": "z" * 129},           # > 128 chars
    ])
    def test_invalid_target_bodies_rejected(self, payload):
        with pytest.raises(ValidationError):
            TargetBody(**payload)


class TestDbConfigBoundaries:
    def test_resolve_ca_path_missing_and_nonexistent(self, monkeypatch):
        monkeypatch.delenv("MYSQL_SSL_CA", raising=False)
        monkeypatch.delenv("RENDER", raising=False)
        with pytest.raises(RuntimeError, match="MYSQL_SSL_CA"):
            db_config.resolve_ca_path()

        monkeypatch.setenv("MYSQL_SSL_CA", "definitely_missing_ca_file.pem")
        with pytest.raises(RuntimeError, match="existing CA certificate"):
            db_config.resolve_ca_path()

    def test_settings_port_and_pool_boundaries(self, monkeypatch, tmp_path):
        ca_file = tmp_path / "ca.pem"
        ca_file.write_text("dummy", encoding="utf-8")

        base_env = {
            "MYSQL_HOST": "db.local",
            "MYSQL_PORT": "3306",
            "MYSQL_DATABASE": "fireguard_test",
            "MYSQL_USER": "tester",
            "MYSQL_PASSWORD": "secret",
            "MYSQL_SSL_CA": str(ca_file),
        }
        with patch.object(db_config, "load_dotenv"):
            for k, v in base_env.items():
                monkeypatch.setenv(k, v)
            for k in ("DB_POOL_SIZE", "DB_MAX_OVERFLOW", "DB_POOL_TIMEOUT", "DB_POOL_RECYCLE"):
                monkeypatch.delenv(k, raising=False)

            # Valid min & max ports
            for valid_port in ("1", "65535"):
                monkeypatch.setenv("MYSQL_PORT", valid_port)
                url, opts = db_config.settings()
                assert url.port == int(valid_port)
                assert opts["pool_size"] == 5

            # Invalid ports
            for bad_port in ("0", "-1", "65536", "notaport"):
                monkeypatch.setenv("MYSQL_PORT", bad_port)
                with pytest.raises(ValueError):
                    db_config.settings()

            monkeypatch.setenv("MYSQL_PORT", "3306")
            # DB_MAX_OVERFLOW=0 is allowed, -1 is rejected; DB_POOL_SIZE=0 is rejected
            monkeypatch.setenv("DB_MAX_OVERFLOW", "0")
            assert db_config.settings()[1]["max_overflow"] == 0

            for env_name, bad_val in [("DB_POOL_SIZE", "0"), ("DB_MAX_OVERFLOW", "-1"),
                                      ("DB_POOL_TIMEOUT", "0"), ("DB_POOL_RECYCLE", "0")]:
                monkeypatch.setenv(env_name, bad_val)
                with pytest.raises(ValueError, match=env_name):
                    db_config.settings()
                monkeypatch.delenv(env_name, raising=False)


class TestConnectionManagerStreaming:
    def test_connection_manager_owner_isolation_and_error_resilience(self):
        mgr = ConnectionManager()

        def make_ws(user_id, fail=False):
            ws = SimpleNamespace(
                state=SimpleNamespace(media_user=SimpleNamespace(id=user_id)),
                accept=AsyncMock(),
                send_json=AsyncMock(side_effect=RuntimeError("closed") if fail else None),
            )
            return ws

        ws_owner_bad = make_ws(1, fail=True)
        ws_owner_ok = make_ws(1, fail=False)
        ws_other = make_ws(2, fail=False)

        async def run():
            await mgr.connect(ws_owner_bad)
            await mgr.connect(ws_owner_ok)
            await mgr.connect(ws_other)
            await mgr.broadcast({"owner_user_id": 1, "type": "fire", "confidence": 0.92})
            # Disconnecting twice is safe
            mgr.disconnect(ws_other)
            mgr.disconnect(ws_other)

        asyncio.run(run())
        ws_owner_ok.send_json.assert_awaited_once_with({"type": "fire", "confidence": 0.92})
        ws_other.send_json.assert_not_called()

    def test_broadcast_alert_skips_when_main_loop_missing(self):
        mock_manager = Mock()
        with patch("app.events.streaming.runtime", SimpleNamespace(main_loop=None, manager=mock_manager)), \
             patch("app.events.streaming.asyncio.run_coroutine_threadsafe") as mock_schedule:
            broadcast_alert({"owner_user_id": 1, "type": "fire"})
        mock_manager.broadcast.assert_not_called()
        mock_schedule.assert_not_called()


class TestAuthUtilsEdgeCases:
    def test_is_plain_text_and_is_valid_email_boundaries(self):
        assert auth_utils.is_plain_text("User123") is True
        for bad in ("", "   ", "user_1", "user-1", "người1", "<script>"):
            assert auth_utils.is_plain_text(bad) is False

        assert auth_utils.is_valid_email("USER.Name+1@GMAIL.COM") is True
        assert auth_utils.is_valid_email("a" * 244 + "@gmail.com") is True   # len == 254
        assert auth_utils.is_valid_email("a" * 245 + "@gmail.com") is False  # len == 255
        for bad_email in ("", "user@yahoo.com", "@gmail.com", "user @gmail.com", "<b>@gmail.com"):
            assert auth_utils.is_valid_email(bad_email) is False

    def test_otp_generation_and_expiry_helpers(self):
        for _ in range(20):
            code = auth_utils.generate_otp()
            assert len(code) == 6 and code.isdigit()

        assert auth_utils.otp_expired(None) is True
        assert auth_utils.otp_expired("") is True
        assert auth_utils.otp_seconds_until_expiry(None) == 0

        past = (datetime.now(timezone.utc) - timedelta(seconds=1)).isoformat()
        future = (datetime.now(timezone.utc) + timedelta(seconds=120)).isoformat()
        assert auth_utils.otp_expired(past) is True
        assert auth_utils.otp_seconds_until_expiry(past) == 0
        assert auth_utils.otp_expired(future) is False
        assert auth_utils.otp_seconds_until_expiry(future) > 0

    def test_send_otp_email_unconfigured_vs_dev_mode(self, monkeypatch):
        for var in ("GMAIL_ADDRESS", "BREVO_API_KEY", "GMAIL_APP_PASSWORD"):
            monkeypatch.delenv(var, raising=False)
        monkeypatch.setattr(auth_utils, "DEV_MODE", False)
        with pytest.raises(RuntimeError, match="Email is not configured"):
            auth_utils.send_otp_email("u@gmail.com", "123456")

        monkeypatch.setattr(auth_utils, "DEV_MODE", True)
        auth_utils.send_otp_email("u@gmail.com", "123456", purpose="reset")
