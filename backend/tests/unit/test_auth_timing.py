"""Offline credential regressions: exercises real GET /auth/login HTTP route via TestClient."""
from contextlib import ExitStack
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.exc import OperationalError

from app.auth import dependencies as auth
from app.auth.session_routes import router as session_router
from app.auth.utils import get_password_hash


class AuthTimingTests(unittest.TestCase):
    def setUp(self):
        self.stack = ExitStack()
        self.addCleanup(self.stack.close)
        self.lookup = self.stack.enter_context(patch.object(auth, "get_user_by_identifier"))
        self.verify = self.stack.enter_context(patch.object(auth, "verify_password", return_value=False))
        self.reserve = self.stack.enter_context(patch.object(auth, "reserve", return_value=("ticket", ["scope"])))
        self.finish = self.stack.enter_context(patch.object(auth, "finish"))
        self.user = SimpleNamespace(
            id=1, username="someone", email="someone@gmail.com",
            hashed_password="stored-hash", is_blocked=False,
            is_active=True, role="user",
        )
        self.db = Mock()
        self.app = FastAPI()
        self.app.include_router(session_router)
        self.app.dependency_overrides[auth.get_auth_db] = lambda: self.db
        self.client = self.stack.enter_context(TestClient(self.app))

    def current_http(self, password="wrong", identifier="someone"):
        return self.client.get("/auth/login", auth=(identifier, password))

    def assert_unauthorized_response(self, response):
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.json()["detail"], "Incorrect username or password")
        self.assertEqual(response.headers.get("www-authenticate"), "Basic")

    def test_both_paths_verify_missing_and_existing_accounts_once(self):  # [TC_LOGIN_043]
        for identifier in ("someone", "missing@example.com"):
            for user in (None, self.user):
                for live in (False, True):
                    with self.subTest(identifier=identifier, exists=user is not None, live=live):
                        self.lookup.return_value = user
                        self.verify.reset_mock()
                        if live:
                            res = self.current_http(identifier=identifier)
                            self.assert_unauthorized_response(res)
                            self.reserve.assert_called()
                            self.assertEqual(self.reserve.call_args.args[1], identifier)
                            self.assertEqual(self.finish.call_args.args[1:], ("ticket", ["scope"], False))
                        else:
                            self.assertIs(auth.authenticate_user(self.db, identifier, "wrong"), False)
                        self.lookup.assert_called_with(self.db, identifier)
                        self.assertEqual(self.verify.call_count, 1)
                        self.verify.assert_called_once_with(
                            "wrong", user.hashed_password if user else auth._DUMMY_PASSWORD_HASH)

    def test_dummy_match_never_authenticates(self):  # [TC_LOGIN_044]
        self.lookup.return_value = None
        self.verify.return_value = True
        self.assertIs(auth.authenticate_user(self.db, "missing", "dummy"), False)
        self.assert_unauthorized_response(self.current_http("dummy"))
        self.finish.assert_called_with(self.db, "ticket", ["scope"], False)

    def test_valid_user_and_admin(self):  # [TC_LOGIN_049]
        self.lookup.return_value = self.user
        self.verify.return_value = True
        for role in ("user", "admin"):
            self.user.role = role
            self.assertIs(auth.authenticate_user(self.db, "someone", "correct"), self.user)
            res = self.current_http("correct")
            self.assertEqual(res.status_code, 200)
            self.assertEqual(res.json()["role"], role)
            self.assertEqual(res.json()["username"], "someone")
            self.finish.assert_called_with(self.db, "ticket", ["scope"], True)

    def test_limiter_reserves_before_verification(self):  # [TC_LOGIN_046]
        self.lookup.return_value = None
        self.verify.side_effect = lambda *args: self.reserve.assert_called_once()
        self.assert_unauthorized_response(self.current_http())

    def test_rate_limited_request_skips_bcrypt(self):  # [TC_LOGIN_047]
        self.reserve.side_effect = HTTPException(429, "LOGIN_RATE_LIMITED", headers={"Retry-After": "60"})
        res = self.current_http()
        self.assertEqual(res.status_code, 429)
        self.assertEqual(res.headers.get("retry-after"), "60")
        self.verify.assert_not_called()
        self.finish.assert_not_called()

    def test_finish_rate_limit_preserves_response(self):  # [TC_LOGIN_045]
        self.finish.side_effect = HTTPException(429, "LOGIN_RATE_LIMITED", headers={"Retry-After": "60"})
        res = self.current_http()
        self.assertEqual(res.status_code, 429)
        self.assertEqual(res.headers.get("retry-after"), "60")

    def test_value_error_is_rejected_for_both_account_paths(self):  # [TC_LOGIN_050]
        self.verify.side_effect = ValueError("invalid password")
        for user in (None, self.user):
            self.lookup.return_value = user
            self.assert_unauthorized_response(self.current_http())
            self.finish.assert_called_with(self.db, "ticket", ["scope"], False)
            with self.assertRaises(ValueError):
                auth.authenticate_user(self.db, "someone", "wrong")

    def test_unexpected_exception_releases_reservation(self):  # [TC_LOGIN_048]
        self.verify.side_effect = RuntimeError("verifier unavailable")
        with self.assertRaises(RuntimeError):
            self.current_http()
        self.finish.assert_called_once_with(self.db, "ticket", ["scope"], True)

    def test_database_timeout_or_busy_lock_returns_retryable_503(self):
        for code in (1205, 1213, 2003, 2006, 2013, 3572):
            with self.subTest(code=code):
                self.reserve.side_effect = OperationalError("private SQL", {}, Exception(code, "private data"))
                response = self.current_http()
                self.assertEqual(response.status_code, 503)
                self.assertEqual(response.headers["retry-after"], "2")
                self.assertNotIn("private", response.text)
        self.verify.assert_not_called()
        self.finish.assert_not_called()

    def test_database_connection_failure_returns_503(self):
        self.app.dependency_overrides.clear()
        with patch.object(auth, "get_connection", side_effect=OperationalError(None, None, Exception(2013, "timeout"))):
            self.assertEqual(self.current_http().status_code, 503)
        self.verify.assert_not_called()

    def test_unknown_database_error_is_not_masked(self):
        self.reserve.side_effect = OperationalError(None, None, Exception(1054, "unknown column"))
        with self.assertRaises(OperationalError):
            self.current_http()

    def test_account_checks_still_apply_after_valid_password(self):  # [TC_LOGIN_042]
        self.lookup.return_value = self.user
        self.verify.return_value = True
        for field, value, detail in (("is_blocked", True, "Account blocked"),
                                     ("is_active", False, "Account not verified"),
                                     ("role", "invalid", "Invalid account role")):
            old = getattr(self.user, field)
            setattr(self.user, field, value)
            res = self.current_http("correct")
            self.assertEqual((res.status_code, res.json()["detail"]), (403, detail))
            setattr(self.user, field, old)


class RealBcryptTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.user = SimpleNamespace(
            id=2, username="someone", email="someone@gmail.com",
            role="user", is_active=True, is_blocked=False,
            hashed_password=get_password_hash("correct-password"),
        )

    def test_real_bcrypt_on_both_paths(self):  # [TC_LOGIN_051]
        app = FastAPI()
        app.include_router(session_router)
        app.dependency_overrides[auth.get_auth_db] = lambda: Mock()
        with TestClient(app) as client:
            for user in (None, self.user):
                with patch.object(auth, "get_user_by_identifier", return_value=user), \
                     patch.object(auth, "reserve", return_value=("ticket", [])), \
                     patch.object(auth, "finish"):
                    self.assertIs(auth.authenticate_user(None, "someone", "wrong-password"), False)
                    res = client.get("/auth/login", auth=("someone", "wrong-password"))
                    self.assertEqual(res.status_code, 401)

    def test_real_dummy_password_cannot_authenticate(self):  # [TC_LOGIN_052]
        self.assertFalse(auth._verify_user_password(None, "bug-015-dummy-password"))

    def test_real_password_boundaries_are_consistent(self):  # [TC_LOGIN_053]
        for password in ("é" * 40, "contains\x00nul"):
            results = []
            for user in (None, self.user):
                try:
                    results.append(auth._verify_user_password(user, password))
                except ValueError:
                    results.append("ValueError")
            self.assertEqual(results[0], results[1])


if __name__ == "__main__":
    unittest.main()
