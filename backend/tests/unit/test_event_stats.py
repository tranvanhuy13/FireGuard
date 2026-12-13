"""Offline statistics regressions: real repositories, disposable SQLite only."""
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

import pytest
import sqlalchemy as sa
from sqlalchemy.pool import StaticPool
from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.db.engine import Connection
from app.db.schema import metadata
from app.db.repositories import operations
from app.events.routes import router
from app.auth.dependencies import get_current_user


class FrozenDateTime(datetime):
    @classmethod
    def now(cls, tz=None):
        return cls(2026, 12, 12, 20, 0, 0, tzinfo=tz)


@pytest.fixture
def stats_database():
    engine = sa.create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    metadata.create_all(engine)
    def event(day, kind="fire", source="camera", owner=1):
        return dict(timestamp=day, type=kind, confidence=.9, source_kind=source, owner_user_id=owner)
    with engine.begin() as conn:
        conn.execute(metadata.tables["events"].insert(), [
            event("2026-11-12 23:59:59"),  # outside 30 inclusive calendar days
            event("2026-11-13 00:00:00", "smoke"),
            event("2026-11-22 14:09:16"),
            event("2026-12-05 23:59:59"),  # outside 7 calendar days
            event("2026-12-06 00:00:00", "smoke"),
            event("2026-12-12 23:59:59", "smoke", "video"),
            event("2026-12-13 00:00:00"),  # tomorrow excluded
            event("2026-12-12 12:00:00", owner=2),
            event("2026-12-12 12:00:00", owner=None),
            *[event("2026-12-12 12:00:00") for _ in range(60)],
        ])
    with patch.object(operations, "get_connection", side_effect=lambda: Connection(engine.connect())), \
         patch.object(operations, "datetime", FrozenDateTime):
        yield
    engine.dispose()


def test_statistics_calendar_bounds_counts_and_owner_isolation(stats_database):
    week = operations.get_daily_stats(owner_user_id=1)
    assert len(week) == 7
    assert week[0] == {"date": "2026-12-06", "count": 1, "fireCount": 0, "smokeCount": 1}
    assert week[-1] == {"date": "2026-12-12", "count": 60, "fireCount": 60, "smokeCount": 0}
    assert week[1] == {"date": "2026-12-07", "count": 0, "fireCount": 0, "smokeCount": 0}
    month = operations.get_daily_stats(days=30, owner_user_id=1)
    assert len(month) == 30 and month[0]["date"] == "2026-11-13"
    assert sum(row["count"] for row in month) == 64
    assert sum(row["fireCount"] for row in month) == 62
    assert sum(row["smokeCount"] for row in month) == 2
    assert all(row["count"] == row["fireCount"] + row["smokeCount"] for row in month)


def test_statistics_source_selection_and_empty_account(stats_database):
    video = operations.get_daily_stats(owner_user_id=1, source="video")
    combined = operations.get_daily_stats(owner_user_id=1, source="all")
    assert sum(row["count"] for row in video) == 1
    assert combined[-1] == {"date": "2026-12-12", "count": 61, "fireCount": 60, "smokeCount": 1}
    assert sum(row["count"] for row in operations.get_daily_stats(owner_user_id=999)) == 0
    for kwargs in ({"days": 8}, {"source": "invalid"}):
        with pytest.raises(ValueError):
            operations.get_daily_stats(owner_user_id=1, **kwargs)


def test_statistics_api_validates_filters_and_returns_full_today_total(stats_database):
    app = FastAPI()
    app.include_router(router)
    with TestClient(app) as client:
        assert client.get("/stats").status_code == 401
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id=1)
        default = client.get("/stats").json()
        assert default["source"] == "camera" and len(default["stats"]) == 7
        assert default["today_count"] == 60  # not capped by the 50-item alert feed
        month = client.get("/stats?timeframe=month&source=all").json()
        assert len(month["stats"]) == 30 and month["today_count"] == 61
        assert client.get("/stats?source=video").json()["today_count"] == 1
        for query in ("timeframe=year", "source=other"):
            assert client.get("/stats?" + query).status_code == 422
