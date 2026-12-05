"""Real auth routes over disposable SQLite, without main, cameras or providers."""
import socket
import sys
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[3] / 'backend'))

import sqlalchemy as sa
import uvicorn
from fastapi import FastAPI
from sqlalchemy.pool import StaticPool
from app.auth import dependencies, session_routes
from app.auth.utils import get_password_hash
from app.db.engine import Connection
from app.db.schema import metadata
from app.users import routes as users

engine = sa.create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
metadata.create_all(engine)
with engine.begin() as db:
    db.execute(metadata.tables['users'].insert(), dict(
        id=1, username='redirecttest', email='redirecttest@example.com',
        hashed_password=get_password_hash('TestLogin123'), role='admin', is_active=1, is_blocked=0))

app = FastAPI()


def open_db():
    db = Connection(engine.connect())
    try:
        yield db
    finally:
        db.close()


app.dependency_overrides[dependencies.get_db] = open_db
app.dependency_overrides[dependencies.get_auth_db] = open_db
app.include_router(session_routes.router)
app.include_router(users.router, prefix='/users')


@app.get('/health')
def health():
    return {'status': 'ok'}


if __name__ == '__main__':
    # Hand the bound socket directly to Uvicorn: no free-port race.
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        print(f'PORT:{sock.getsockname()[1]}', flush=True)
        # SQLite cannot use MySQL's FOR UPDATE syntax. Keep real limiter queries
        # and audit writes on this disposable DB; MySQL lock semantics are tested
        # separately. No auth or account-validation dependency is bypassed.
        with patch.object(Connection, 'begin_serialized', lambda self, *args, **kwargs: self.rollback()), \
             patch('app.auth.audit.get_connection', side_effect=lambda: Connection(engine.connect())):
            uvicorn.Server(uvicorn.Config(app, log_level='error')).run(sockets=[sock])
    engine.dispose()
