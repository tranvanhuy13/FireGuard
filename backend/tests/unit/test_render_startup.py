"""Offline deployment contract: no database mutations or server processes."""
import importlib.util
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from scripts import start_server
from alembic.script import ScriptDirectory
from alembic.config import Config


def current_heads():
    return ScriptDirectory.from_config(Config(str(start_server.BACKEND_DIR / 'alembic.ini'))).get_heads()


@pytest.mark.parametrize("failure", [False, True])
def test_migration_uses_locked_connection_and_always_releases(failure):  # [TC_SYS_026, TC_SYS_027]
    connection = MagicMock()
    connection.execute.return_value.scalar.return_value = 1
    connection.execute.return_value.scalars.return_value.all.return_value = current_heads()
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = connection
    error = RuntimeError("migration failed") if failure else None
    with patch("app.db.engine.get_engine", return_value=engine), \
         patch("app.db.engine.dispose_engine") as dispose, \
         patch("alembic.command.upgrade", side_effect=error) as upgrade:
        if failure:
            with pytest.raises(RuntimeError, match="migration failed"):
                start_server.migrate()
        else:
            start_server.migrate()
        assert upgrade.call_args.args[0].attributes["connection"] is connection
        assert upgrade.call_args.args[1] == "head"
        assert "GET_LOCK" in str(connection.execute.call_args_list[0].args[0])
        assert "RELEASE_LOCK" in str(connection.execute.call_args_list[-1].args[0])
        dispose.assert_called_once()


def test_stale_revision_after_upgrade_fails_and_releases_lock():
    connection = MagicMock()
    connection.execute.return_value.scalar.return_value = 1
    connection.execute.return_value.scalars.return_value.all.return_value = ['0008_retire_legacy_ai']
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = connection
    with patch('app.db.engine.get_engine', return_value=engine), \
         patch('app.db.engine.dispose_engine') as dispose, patch('alembic.command.upgrade'):
        with pytest.raises(RuntimeError, match='required revision'):
            start_server.migrate()
    assert 'RELEASE_LOCK' in str(connection.execute.call_args_list[-1].args[0])
    dispose.assert_called_once()


def test_current_head_is_logged_after_version_is_committed(capsys):
    connection = MagicMock()
    connection.execute.return_value.scalar.return_value = 1
    connection.execute.return_value.scalars.return_value.all.return_value = current_heads()
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value = connection
    with patch('app.db.engine.get_engine', return_value=engine), \
         patch('app.db.engine.dispose_engine'), patch('alembic.command.upgrade'):
        start_server.migrate()
    assert connection.commit.call_count == 2
    assert f'[startup] Database ready at {current_heads()[0]}' in capsys.readouterr().out


def test_user_data_migration_resumes_after_partial_mysql_ddl():
    path = start_server.BACKEND_DIR / 'migrations/versions/0009_preserve_deleted_user_data.py'
    spec = importlib.util.spec_from_file_location('preserve_user_data', path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    inspector = MagicMock()
    # First two constraints were dropped before a previous deploy failed. MySQL
    # gives generated names to snapshot/video constraints, so never assume names.
    inspector.get_foreign_keys.side_effect = [[], [],
        [dict(name='snapshots_ibfk_1', referred_table='users', constrained_columns=['owner_user_id'])],
        [dict(name='video_jobs_ibfk_1', referred_table='users', constrained_columns=['owner_user_id'])],
        [dict(name='notification_targets_owner_fk', referred_table='users', constrained_columns=['owner_user_id']),
         dict(name='unrelated', referred_table='other', constrained_columns=['other_id'])]]
    with patch.object(module.op, 'get_bind'), patch.object(module.sa, 'inspect', return_value=inspector), \
         patch.object(module.op, 'drop_constraint') as drop:
        module.upgrade()
    assert [call.args for call in drop.call_args_list] == [
        ('snapshots_ibfk_1', 'snapshots'), ('video_jobs_ibfk_1', 'video_jobs'),
        ('notification_targets_owner_fk', 'notification_targets')]
    inspector.get_foreign_keys.side_effect = None
    inspector.get_foreign_keys.return_value = []
    with patch.object(module.op, 'get_bind'), patch.object(module.sa, 'inspect', return_value=inspector), \
         patch.object(module.op, 'drop_constraint') as drop:
        module.upgrade()
    drop.assert_not_called()


def test_lock_timeout_never_attempts_migration():  # [TC_SYS_028]
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value.execute.return_value.scalar.return_value = 0
    with patch("app.db.engine.get_engine", return_value=engine), \
         patch("app.db.engine.dispose_engine"), patch("alembic.command.upgrade") as upgrade:
        with pytest.raises(RuntimeError, match="migration lock"):
            start_server.migrate()
        upgrade.assert_not_called()


def test_failed_migration_never_opens_api_port():  # [TC_SYS_029]
    with patch.object(start_server.os, "chdir"), \
         patch.object(start_server, "migrate", side_effect=RuntimeError("failed")), \
         patch.object(start_server.os, "execv") as execute:
        with pytest.raises(RuntimeError):
            start_server.main()
        execute.assert_not_called()


def test_startup_migrates_before_exec_and_uses_render_port(monkeypatch):  # [TC_SYS_030]
    monkeypatch.setenv("PORT", "10000")
    calls = []
    with patch.object(start_server.os, "chdir"), \
         patch.object(start_server, "migrate", side_effect=lambda: calls.append("migrate")), \
         patch.object(start_server.os, "execv", side_effect=lambda *_: calls.append("exec")) as execute:
        start_server.main()
    assert calls == ["migrate", "exec"]
    assert "10000" in execute.call_args.args[1]
    assert "0.0.0.0" in execute.call_args.args[1]


def migration():
    path = Path(__file__).resolve().parents[2] / "migrations/versions/0007_history_audit_indexes.py"
    spec = importlib.util.spec_from_file_location("history_indexes", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_partial_index_migration_can_resume():  # [TC_SYS_031]
    module = migration()
    inspector = MagicMock()
    inspector.get_indexes.side_effect = [[{"name": "events_owner_source_time_id",
        "column_names": ["owner_user_id", "source_kind", "timestamp", "id"]}], []]
    with patch.object(module.context, "is_offline_mode", return_value=False), \
         patch.object(module.op, "get_bind"), patch.object(module, "inspect", return_value=inspector), \
         patch.object(module.op, "create_index") as create:
        module.upgrade()
    create.assert_called_once_with("audit_timestamp_id", "audit_log", ["timestamp", "id"])


def test_unexpected_existing_index_definition_is_rejected():  # [TC_SYS_032]
    module = migration()
    inspector = MagicMock()
    inspector.get_indexes.return_value = [{"name": "events_owner_source_time_id", "column_names": ["id"]}]
    with patch.object(module.context, "is_offline_mode", return_value=False), \
         patch.object(module.op, "get_bind"), patch.object(module, "inspect", return_value=inspector), \
         patch.object(module.op, "create_index") as create:
        with pytest.raises(RuntimeError, match="Unexpected definition"):
            module.upgrade()
        create.assert_not_called()


@pytest.mark.parametrize("bad_port,exc_type", [
    ("0", ValueError),
    ("-1", ValueError),
    ("65536", ValueError),
    ("99999", ValueError),
    ("not-a-port", ValueError),
])
def test_startup_rejects_out_of_range_or_non_integer_ports(monkeypatch, bad_port, exc_type):  # [TC_SYS_033..TC_SYS_037]
    monkeypatch.setenv("PORT", bad_port)
    with patch.object(start_server.os, "chdir"), \
         patch.object(start_server, "migrate") as run_migrate, \
         patch.object(start_server.os, "execv") as execute:
        with pytest.raises(exc_type):
            start_server.main()
        run_migrate.assert_not_called()
        execute.assert_not_called()


@pytest.mark.parametrize("valid_port", ["1", "8000", "65535"])
def test_startup_accepts_boundary_ports(monkeypatch, valid_port):  # [TC_SYS_038, TC_SYS_039, TC_SYS_040]
    monkeypatch.setenv("PORT", valid_port)
    with patch.object(start_server.os, "chdir"), \
         patch.object(start_server, "migrate"), \
         patch.object(start_server.os, "execv") as execute:
        start_server.main()
    assert valid_port in execute.call_args.args[1]


def test_lock_null_return_is_rejected_and_offline_mode_creates_both_indexes():  # [TC_SYS_041]
    # GET_LOCK returning None (e.g. null scalar) must also raise RuntimeError
    engine = MagicMock()
    engine.connect.return_value.__enter__.return_value.execute.return_value.scalar.return_value = None
    with patch("app.db.engine.get_engine", return_value=engine), \
         patch("app.db.engine.dispose_engine") as dispose, patch("alembic.command.upgrade") as upgrade:
        with pytest.raises(RuntimeError, match="migration lock"):
            start_server.migrate()
        upgrade.assert_not_called()
        dispose.assert_called_once()

    # Offline mode migration creates both indexes without inspecting live connection
    module = migration()
    with patch.object(module.context, "is_offline_mode", return_value=True), \
         patch.object(module, "inspect") as inspect_fn, \
         patch.object(module.op, "create_index") as create, \
         patch.object(module.op, "drop_index") as drop:
        module.upgrade()
        inspect_fn.assert_not_called()
        assert create.call_count == 2
        module.downgrade()
        assert drop.call_count == 2
