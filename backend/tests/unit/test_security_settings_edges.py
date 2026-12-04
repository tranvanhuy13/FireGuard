"""Offline unit tests for notifications TargetBody, DB config, and auth utils edge cases."""
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

import pytest
from pydantic import ValidationError

from app.auth import utils as auth_utils
from app.db import config as db_config
from app.notifications.routes import TargetBody


class TestNotificationTargetBody:
    @pytest.mark.parametrize("payload", [
        {"channel": "telegram", "friendlyName": "A", "chatId": "12345"},
        {"channel": "telegram", "friendlyName": "Nhóm trực ca đêm 🔥", "chatId": "-10012345678901234567"},
        {"channel": "telegram", "friendlyName": "x" * 120, "chatId": "@abcde"},
        {"channel": "telegram", "friendlyName": "  Trimmed  ", "chatId": " @" + "a" * 64 + " "},
        {"channel": "zalo", "friendlyName": "Zalo User", "chatId": "z" * 128},
    ])
    def test_valid_target_bodies(self, payload):  # [TC_NOTIF_037..TC_NOTIF_041]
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
    def test_invalid_target_bodies_rejected(self, payload):  # [TC_NOTIF_042..TC_NOTIF_053]
        with pytest.raises(ValidationError):
            TargetBody(**payload)


class TestDbConfigBoundaries:
    def test_resolve_ca_path_missing_and_nonexistent(self, monkeypatch):  # [TC_SYS_044]
        monkeypatch.delenv("MYSQL_SSL_CA", raising=False)
        monkeypatch.delenv("RENDER", raising=False)
        with pytest.raises(RuntimeError, match="MYSQL_SSL_CA"):
            db_config.resolve_ca_path()

        monkeypatch.setenv("MYSQL_SSL_CA", "definitely_missing_ca_file.pem")
        with pytest.raises(RuntimeError, match="existing CA certificate"):
            db_config.resolve_ca_path()

    def test_settings_port_and_pool_boundaries(self, monkeypatch, tmp_path):  # [TC_SYS_045]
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


class TestAuthUtilsEdgeCases:
    def test_is_plain_text_and_is_valid_email_boundaries(self):  # [TC_REG_026]
        assert auth_utils.is_plain_text("User123") is True
        for bad in ("", "   ", "user_1", "user-1", "người1", "<script>"):
            assert auth_utils.is_plain_text(bad) is False

        assert auth_utils.is_valid_email("USER.Name+1@GMAIL.COM") is True
        assert auth_utils.is_valid_email("a" * 244 + "@gmail.com") is True   # len == 254
        assert auth_utils.is_valid_email("a" * 245 + "@gmail.com") is False  # len == 255
        for bad_email in ("", "user@yahoo.com", "@gmail.com", "user @gmail.com", "<b>@gmail.com"):
            assert auth_utils.is_valid_email(bad_email) is False

    def test_otp_generation_and_expiry_helpers(self):  # [TC_OTP_013]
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

    def test_send_otp_email_unconfigured_vs_dev_mode(self, monkeypatch):  # [TC_REG_027]
        for var in ("GMAIL_ADDRESS", "BREVO_API_KEY", "GMAIL_APP_PASSWORD"):
            monkeypatch.delenv(var, raising=False)
        monkeypatch.setattr(auth_utils, "DEV_MODE", False)
        with pytest.raises(RuntimeError, match="Email is not configured"):
            auth_utils.send_otp_email("u@gmail.com", "123456")

        monkeypatch.setattr(auth_utils, "DEV_MODE", True)
        auth_utils.send_otp_email("u@gmail.com", "123456", purpose="reset")
