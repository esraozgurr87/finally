"""SQLite connections and lazy initialization."""

import os
import sqlite3
import threading
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from .schema import (
    DEFAULT_CASH_BALANCE,
    DEFAULT_USER_ID,
    DEFAULT_WATCHLIST,
    SCHEMA,
    SCHEMA_VERSION,
)

DEFAULT_DB_PATH = Path(__file__).resolve().parents[2] / "db" / "finally.db"
BUSY_TIMEOUT_SECONDS = 10.0

# Switching a new file to WAL can fail with "database is locked" despite the busy
# timeout, so threads take turns initializing.
_init_lock = threading.Lock()


def new_id() -> str:
    return str(uuid.uuid4())


def utc_now() -> str:
    """Fixed-width UTC timestamp, so string order is time order."""
    return datetime.now(UTC).isoformat(timespec="microseconds")


def get_db_path() -> Path:
    override = os.environ.get("FINALLY_DB_PATH")
    return Path(override) if override else DEFAULT_DB_PATH


def init_db(user_id: str = DEFAULT_USER_ID) -> None:
    """Create any missing tables, and seed the user if they have no profile yet."""
    conn = _open()
    try:
        _initialize(conn, user_id)
    finally:
        conn.close()


@contextmanager
def connect(write: bool = False) -> Iterator[sqlite3.Connection]:
    """Yield a short-lived connection, initializing the database if needed.

    With `write`, the block is one transaction that holds the write lock from the
    start; it commits on success and rolls back on any exception.
    """
    conn = _open()
    try:
        if conn.execute("PRAGMA user_version").fetchone()[0] < SCHEMA_VERSION:
            _initialize(conn, DEFAULT_USER_ID)
        if write:
            with _transaction(conn):
                yield conn
        else:
            yield conn
    finally:
        conn.close()


def _open() -> sqlite3.Connection:
    path = get_db_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    # isolation_level=None: transactions are only the ones we begin explicitly.
    conn = sqlite3.connect(path, timeout=BUSY_TIMEOUT_SECONDS, isolation_level=None)
    conn.row_factory = sqlite3.Row
    return conn


@contextmanager
def _transaction(conn: sqlite3.Connection) -> Iterator[None]:
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield
        conn.execute("COMMIT")
    except BaseException:
        if conn.in_transaction:
            conn.execute("ROLLBACK")
        raise


def _initialize(conn: sqlite3.Connection, user_id: str) -> None:
    with _init_lock:
        conn.execute("PRAGMA journal_mode = WAL")
        with _transaction(conn):
            for statement in SCHEMA:
                conn.execute(statement)
            _seed(conn, user_id)
            conn.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")


def _seed(conn: sqlite3.Connection, user_id: str) -> None:
    # The profile row marks a seeded user, so an emptied watchlist stays empty.
    now = utc_now()
    created = conn.execute(
        "INSERT OR IGNORE INTO users_profile (id, cash_balance, created_at) VALUES (?, ?, ?)",
        (user_id, DEFAULT_CASH_BALANCE, now),
    ).rowcount
    if created:
        conn.executemany(
            "INSERT OR IGNORE INTO watchlist (id, user_id, ticker, added_at) VALUES (?, ?, ?, ?)",
            [(new_id(), user_id, ticker, now) for ticker in DEFAULT_WATCHLIST],
        )
