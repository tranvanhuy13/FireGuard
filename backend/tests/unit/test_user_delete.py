"""Account deletion preserves operational rows; no runtime DB or services."""
from types import SimpleNamespace
from unittest.mock import Mock, patch

import pytest
import sqlalchemy as sa
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from sqlalchemy.pool import StaticPool

from app.auth import dependencies, sessions, stream_tokens
from app.db.engine import Connection
from app.db.schema import metadata
from app.users import routes


@pytest.fixture
def context():
    engine = sa.create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    metadata.create_all(engine)
    accounts = [dict(id=i, username=f'user{i}', email=f'user{i}@example.com',
                     hashed_password='hash', role='admin' if i == 1 else 'user',
                     is_active=1, is_blocked=0) for i in (1, 2, 3)]
    with engine.begin() as conn:
        conn.execute(metadata.tables['users'].insert(), accounts)
        conn.execute(metadata.tables['cameras'].insert(), dict(id=9, name='Gate', source='0', created_at='now', owner_user_id=2))
        conn.execute(metadata.tables['events'].insert(), dict(timestamp='now', type='fire', confidence=.9, owner_user_id=2))
        conn.execute(metadata.tables['snapshots'].insert(), dict(name='evidence.jpg', owner_user_id=2, source_kind='camera', source_id='9', created_at=1, expires_at=2))
        conn.execute(metadata.tables['video_jobs'].insert(), dict(id='job', owner_user_id=2, payload='{}'))
        conn.execute(metadata.tables['notification_targets'].insert(), dict(id='recipient', kind='accounts', channel='telegram', friendly_name='Team', chat_id='123', active=1, owner_user_id=2))
    actor = SimpleNamespace(**accounts[0])
    app = FastAPI()
    app.include_router(routes.router, prefix='/users')

    def db_dependency():
        with Connection(engine.connect()) as db:
            yield db

    app.dependency_overrides[dependencies.get_db] = db_dependency
    app.dependency_overrides[dependencies.get_current_user] = lambda: actor
    with patch.object(Connection, 'begin_serialized', lambda self: self.rollback()), patch.object(routes, 'log_action') as audit, TestClient(app) as client:
        yield SimpleNamespace(engine=engine, client=client, actor=actor, audit=audit, accounts=accounts)
    engine.dispose()


def rows(engine, table):
    with engine.connect() as conn:
        return [dict(row) for row in conn.execute(sa.select(metadata.tables[table])).mappings()]


def test_deletes_only_account_and_invalidates_credentials(context):
    tables = ('cameras', 'events', 'snapshots', 'video_jobs', 'notification_targets')
    before = {table: rows(context.engine, table) for table in tables}
    old_user = SimpleNamespace(**context.accounts[1])
    session = sessions.create_session(old_user)
    media = stream_tokens.create_stream_token(old_user)
    assert context.client.delete('/users/2').json() == {'status': 'ok'}
    assert [row['id'] for row in rows(context.engine, 'users')] == [1, 3]
    assert {table: rows(context.engine, table) for table in tables} == before
    context.audit.assert_called_once_with(context.actor, 'user.delete', 'user:user2')
    assert [row['id'] for row in context.client.get('/users').json()['users']] == ['1', '3']
    with Connection(context.engine.connect()) as db:
        assert dependencies.get_user(db, 'user2') is None
        assert dependencies.get_user_by_email(db, 'user2@example.com') is None
        for verify, token in ((sessions.verify_session, session), (stream_tokens.verify_stream_token, media)):
            with pytest.raises(HTTPException) as caught:
                verify(token, db)
            assert caught.value.status_code == 401
    assert context.client.delete('/users/2').status_code == 404
    assert context.audit.call_count == 1


def test_self_missing_and_regular_user_cannot_delete(context):
    assert context.client.delete('/users/1').status_code == 403
    assert context.client.delete('/users/999').status_code == 404
    context.actor.role = 'user'
    assert context.client.delete('/users/2').status_code == 403
    assert len(rows(context.engine, 'users')) == 3
    context.audit.assert_not_called()


@pytest.mark.parametrize('changes', [dict(role='user'), dict(is_blocked=1), dict(is_active=0)])
def test_rechecks_actor_inside_serialized_transaction(context, changes):
    with context.engine.begin() as conn:
        conn.execute(metadata.tables['users'].update().where(metadata.tables['users'].c.id == 1).values(**changes))
    assert context.client.delete('/users/2').status_code == 403
    assert len(rows(context.engine, 'users')) == 3
    context.audit.assert_not_called()


def test_can_delete_another_admin_and_blocked_account(context):
    with context.engine.begin() as conn:
        conn.execute(sa.text("UPDATE users SET role='admin' WHERE id=2"))
        conn.execute(sa.text('UPDATE users SET is_blocked=1 WHERE id=3'))
    assert context.client.delete('/users/2').status_code == 200
    assert context.client.delete('/users/3').status_code == 200
    assert len(rows(context.engine, 'users')) == 1


def test_reusing_login_details_does_not_inherit_retained_data(context):
    assert context.client.delete('/users/2').status_code == 200
    account = {key: value for key, value in context.accounts[1].items() if key != 'id'}
    with context.engine.begin() as conn:
        result = conn.execute(metadata.tables['users'].insert(), account)
        new_id = result.inserted_primary_key[0]
    assert new_id != 2
    for table in ('cameras', 'events', 'snapshots', 'video_jobs', 'notification_targets'):
        assert all(row['owner_user_id'] != new_id for row in rows(context.engine, table))


def test_write_failure_rolls_back_and_does_not_audit(context):
    original = Connection.execute

    def fail(db, sql, args=()):
        result = original(db, sql, args)
        if sql.startswith('DELETE FROM users'):
            raise RuntimeError('simulated write failure')
        return result

    with patch.object(Connection, 'execute', fail), pytest.raises(RuntimeError, match='simulated'):
        context.client.delete('/users/2')
    assert len(rows(context.engine, 'users')) == 3
    context.audit.assert_not_called()


def test_last_active_admin_guard():
    db = Mock()
    db.execute.return_value.fetchone.side_effect = [
        dict(id=1, username='actor', email='a@example.com', hashed_password='hash', role='admin', is_active=1, is_blocked=0),
        dict(id=2, username='last', role='admin', is_active=1, is_blocked=0), [1]]
    with patch.object(routes, 'log_action') as audit, pytest.raises(HTTPException) as caught:
        routes.delete_user(2, SimpleNamespace(id=1), db)
    assert caught.value.status_code == 409
    db.commit.assert_not_called()
    db.rollback.assert_called_once()
    audit.assert_not_called()


def test_anonymous_delete_requires_authentication():
    app = FastAPI()
    app.include_router(routes.router, prefix='/users')
    with TestClient(app) as client:
        assert client.delete('/users/2').status_code == 401
