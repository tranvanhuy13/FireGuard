"""Audit successful mutations, reject invalid requests, and never log credentials."""
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.auth.dependencies import get_current_user
from app.cameras import routes as cameras
from app.settings import routes as settings
from app.notifications import delivery_routes as delivery


@pytest.fixture
def context():
    actor = SimpleNamespace(id=7, username='operator', role='admin')
    app = FastAPI()
    for module in (cameras, settings, delivery):
        app.include_router(module.router)
    app.dependency_overrides[get_current_user] = lambda: actor
    manager = Mock(cameras={9: SimpleNamespace(owner_user_id=7)})
    manager.add_camera.return_value = 9
    with patch.object(cameras.runtime, 'camera_manager', manager), TestClient(app) as client:
        yield client, actor, manager


@pytest.mark.parametrize('method,path,body,action', [
    ('POST', '/cameras', {'name': 'Gate', 'source': 'http://camera.local/live'}, 'camera.add'),
    ('PUT', '/cameras/9', {'name': 'Renamed'}, 'camera.update'),
    ('POST', '/cameras/9/toggle?active=false', None, 'camera.toggle'),
    ('DELETE', '/cameras/9', None, 'camera.delete'),
])
def test_camera_mutations_record_success(context, method, path, body, action):
    client, actor, manager = context
    with patch.object(cameras, 'log_action', create=True) as audit:
        assert client.request(method, path, json=body).status_code == 200
        audit.assert_called_once_with(actor, action, 'camera:9')


@pytest.mark.parametrize('operation,path', [('update_camera', '/cameras/9'), ('toggle_camera', '/cameras/9/toggle?active=true'), ('remove_camera', '/cameras/9')])
def test_failed_camera_mutations_do_not_record_success(context, operation, path):
    client, _, manager = context
    getattr(manager, operation).return_value = False
    method = {'update_camera': 'PUT', 'toggle_camera': 'POST', 'remove_camera': 'DELETE'}[operation]
    with patch.object(cameras, 'log_action', create=True) as audit:
        assert client.request(method, path, json={'name': 'Gate'} if method == 'PUT' else None).status_code == 404
        audit.assert_not_called()


def test_foreign_camera_and_invalid_source_never_audit(context):
    client, _, manager = context
    manager.cameras[9].owner_user_id = 99
    with patch.object(cameras, 'log_action', create=True) as audit:
        assert client.delete('/cameras/9').status_code == 404
        assert client.post('/cameras', json={'name': 'Bad', 'source': 'file:///private'}).status_code == 422
        manager.remove_camera.assert_not_called()
        manager.add_camera.assert_not_called()
        audit.assert_not_called()


def test_settings_audit_excludes_secret_value(context):
    client, actor, _ = context
    with patch.object(settings.database, 'set_setting') as save, patch('app.auth.audit.log_action') as audit:
        assert client.post('/settings', json={'key': 'telegram_bot_token', 'value': 'private-token'}).status_code == 200
        save.assert_called_once_with('telegram_bot_token', 'private-token')
        audit.assert_called_once_with(actor, 'setting.update', 'system', detail='key:telegram_bot_token')


@pytest.mark.parametrize('key,value,status', [('telegram_bot_token', '********', 200), ('fire_threshold', 'invalid', 400)])
def test_skipped_or_invalid_settings_do_not_audit(context, key, value, status):
    client, _, _ = context
    with patch.object(settings.database, 'set_setting') as save, patch('app.auth.audit.log_action') as audit:
        assert client.post('/settings', json={'key': key, 'value': value}).status_code == status
        save.assert_not_called()
        audit.assert_not_called()


def test_failed_setting_write_does_not_audit(context):
    client, _, _ = context
    with patch.object(settings.database, 'set_setting', side_effect=RuntimeError('write failed')), patch('app.auth.audit.log_action') as audit:
        with pytest.raises(RuntimeError, match='write failed'):
            client.post('/settings', json={'key': 'cooldown', 'value': '2'})
        audit.assert_not_called()


@pytest.mark.parametrize('results,status', [({'telegram': {'status': 'sent'}}, 'ok'), ({'telegram': {'status': 'error'}}, 'error'), ({'telegram': {'status': 'sent'}, 'zalo': {'status': 'error'}}, 'partial')])
def test_notification_attempt_records_actual_outcome(context, results, status):
    client, actor, _ = context
    with patch.object(delivery.notification, 'trigger_notifications', return_value=results), patch('app.auth.audit.log_action') as audit:
        response = client.post('/test-notification')
        assert response.json()['status'] == status
        audit.assert_called_once_with(actor, 'notification.test', 'system', detail=f'status:{status}')


@pytest.mark.parametrize('old_role,new_role,role_events', [('user', 'admin', 1), ('admin', 'user', 1), ('user', 'user', 0)])
def test_user_role_change_is_distinct(old_role, new_role, role_events):
    from app.users import routes as users
    actor = SimpleNamespace(id=1, username='admin', role='admin')
    target = dict(id=2, username='member', role=old_role, is_active=True, is_blocked=False, email='member@example.com')
    db = Mock()
    db.execute.return_value.fetchone.side_effect = [
        dict(id=1, username='admin', role='admin', is_active=True, is_blocked=False, email='admin@example.com', hashed_password='hash'),
        target, [2], {**target, 'role': new_role},
    ]
    with patch.object(users, 'log_action') as audit:
        users.update_user(2, users.UserUpdate(role=new_role), actor, db)
        db.commit.assert_called_once()
        calls = [call for call in audit.call_args_list if call.args[1] == 'user.role_change']
        assert len(calls) == role_events
        if calls:
            assert calls[0].args == (actor, 'user.role_change', 'user:member')
            assert calls[0].kwargs == {'detail': f'{old_role} -> {new_role}'}


@pytest.mark.parametrize('mail_fails', [False, True])
def test_committed_signup_audited_even_when_otp_delivery_fails(mail_fails):
    from app.auth import routes as registration
    from app.auth.schemas import UserCreate
    db = Mock()
    db.execute.return_value.lastrowid = 8
    with patch.object(registration, 'get_user', return_value=None), patch.object(registration, 'get_user_by_email', return_value=None), patch.object(registration, 'get_password_hash', return_value='hash'), patch.object(registration, 'send_new_otp', side_effect=RuntimeError('mail failed') if mail_fails else None), patch('app.auth.audit.log_action') as audit:
        body = UserCreate(username='newmember', email='newmember@gmail.com', password='Example123')
        if mail_fails:
            with pytest.raises(RuntimeError, match='mail failed'):
                registration.signup(body, db)
        else:
            assert registration.signup(body, db).id == 8
        db.commit.assert_called_once()
        audit.assert_called_once()
        actor, action, target = audit.call_args.args
        assert (actor.username, actor.role, action, target) == ('newmember', 'user', 'user.create', 'user:newmember')
        assert 'Example123' not in str(audit.call_args)


def test_operations_persist_audit_rows(context, tmp_path):
    import sqlite3
    path = tmp_path / 'audit.sqlite'
    with sqlite3.connect(path) as db:
        db.execute('CREATE TABLE audit_log(timestamp TEXT, username TEXT, role TEXT, action TEXT, target TEXT, detail TEXT)')
    client, _, _ = context
    with patch('app.auth.audit.get_connection', side_effect=lambda: sqlite3.connect(path)), patch.object(settings.database, 'set_setting'), patch.object(delivery.notification, 'trigger_notifications', return_value={}):
        assert client.post('/cameras', json={'name': 'Gate', 'source': 'http://camera.local/live'}).status_code == 200
        assert client.post('/settings', json={'key': 'cooldown', 'value': '5'}).status_code == 200
        assert client.post('/test-notification').status_code == 200
    with sqlite3.connect(path) as db:
        assert db.execute('SELECT username, role, action, target, detail FROM audit_log').fetchall() == [
            ('operator', 'admin', 'camera.add', 'camera:9', None),
            ('operator', 'admin', 'setting.update', 'system', 'key:cooldown'),
            ('operator', 'admin', 'notification.test', 'system', 'status:error'),
        ]
