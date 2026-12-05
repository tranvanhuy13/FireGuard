"""Offline lock acquisition and failure cleanup; no runtime database."""
from unittest.mock import Mock

import pytest
from sqlalchemy.exc import OperationalError

from app.auth.login_limiter import reserve
from app.db.engine import Connection


def test_login_rolls_back_failed_lock_without_reserving_or_retrying():
    db = Mock()
    error = OperationalError(None, None, Exception(3572, "busy"))
    db.begin_serialized.side_effect = error
    with pytest.raises(OperationalError):
        reserve(db, "operator", None, "127.0.0.1")
    db.begin_serialized.assert_called_once_with(nowait=True)
    db.rollback.assert_called_once_with()
    db.execute.assert_not_called()
    db.commit.assert_not_called()


@pytest.mark.parametrize("nowait,suffix", [(False, "FOR UPDATE"), (True, "FOR UPDATE NOWAIT")])
def test_lock_uses_bound_name_and_opt_in_nowait(nowait, suffix):
    connection = Connection(Mock())
    connection.execute = Mock()
    connection.execute.return_value.fetchone.return_value = {"name": "auth"}
    connection.begin_serialized(nowait=nowait)
    connection.connection.rollback.assert_called_once_with()
    connection.execute.assert_called_once_with(
        "SELECT name FROM transaction_locks WHERE name=? " + suffix, ("auth",))
