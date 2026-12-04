"""Exercise the real login route without database or application startup."""
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from app.auth.dependencies import get_current_user
from app.auth.session_routes import router


@pytest.mark.parametrize('role', ['admin', 'user'])
def test_successful_login_records_actor_once_after_session_creation(role):
    actor = SimpleNamespace(id=7, username='operator', role=role, email='test@example.com', is_active=True)
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: actor
    with patch('app.auth.sessions.create_session', return_value='offline-token') as create, patch('app.auth.audit.log_action') as audit:
        audit.side_effect = lambda *args: create.assert_called_once_with(actor)
        with TestClient(app) as client:
            response = client.get('/auth/login')
        assert response.status_code == 200
        assert response.json()['access_token'] == 'offline-token'
        assert response.headers['cache-control'] == 'no-store'
        audit.assert_called_once_with(actor, 'user.login', 'user:operator')


@pytest.mark.parametrize('status', [401, 403])
def test_rejected_login_does_not_emit_success_audit(status):
    app = FastAPI()
    app.include_router(router)
    def reject():
        raise HTTPException(status, 'Rejected')
    app.dependency_overrides[get_current_user] = reject
    with patch('app.auth.sessions.create_session') as create, patch('app.auth.audit.log_action') as audit:
        with TestClient(app) as client:
            assert client.get('/auth/login').status_code == status
        create.assert_not_called()
        audit.assert_not_called()


def test_session_creation_failure_does_not_emit_login_audit():
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(username='operator')
    with patch('app.auth.sessions.create_session', side_effect=RuntimeError('session failed')), patch('app.auth.audit.log_action') as audit:
        with TestClient(app, raise_server_exceptions=False) as client:
            assert client.get('/auth/login').status_code == 500
        audit.assert_not_called()


def test_login_persists_audit_row(tmp_path):
    import sqlite3
    path = tmp_path / 'audit.sqlite'
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE audit_log(timestamp TEXT, username TEXT, role TEXT, action TEXT, target TEXT, detail TEXT)')
    actor = SimpleNamespace(id=7, username='operator', role='user', email='test@example.com', is_active=True)
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_current_user] = lambda: actor
    with patch('app.auth.sessions.create_session', return_value='offline-token'), patch('app.auth.audit.get_connection', side_effect=lambda: sqlite3.connect(path)):
        with TestClient(app) as client:
            assert client.get('/auth/login').status_code == 200
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT username, role, action, target, detail FROM audit_log').fetchall() == [
            ('operator', 'user', 'user.login', 'user:operator', None)]
