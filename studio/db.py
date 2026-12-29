"""Kết nối SQLite và lược đồ dữ liệu."""

import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone

from . import config

STYLE_SCHEMA = """
CREATE TABLE IF NOT EXISTS styles(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('format','outline','voice','visual','pacing')),
  version INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'user',
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  UNIQUE(kind, name, version)
);
"""

SCHEMA = """
CREATE TABLE IF NOT EXISTS topics(
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

-- Mỗi lần sửa style tạo một dòng mới với version tăng dần. Dòng cũ không đổi,
-- nên phiên làm việc luôn trỏ tới đúng nội dung style đã dùng.
""" + STYLE_SCHEMA + """

CREATE TABLE IF NOT EXISTS sessions(
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id),
  title TEXT NOT NULL,
  request TEXT NOT NULL,
  materials TEXT NOT NULL DEFAULT '',
  style_ids TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL CHECK(status IN ('running','waiting_user','failed','done')),
  stage TEXT NOT NULL,
  waiting_for TEXT,
  pending TEXT,
  brief TEXT,
  angle TEXT,
  error TEXT,
  rating INTEGER,
  rating_comment TEXT,
  turn INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Nhật ký của phiên: tin nhắn người dùng, bước của agent, câu trả lời, lỗi.
CREATE TABLE IF NOT EXISTS events(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  turn INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('user','agent','step','note','error')),
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);

CREATE TABLE IF NOT EXISTS notes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  question TEXT NOT NULL,
  answer TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_session ON notes(session_id, id);

CREATE TABLE IF NOT EXISTS drafts(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  version INTEGER NOT NULL,
  author TEXT NOT NULL CHECK(author IN ('agent','user')),
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  instructions TEXT NOT NULL DEFAULT '',
  review TEXT,
  verdict TEXT,
  created_at TEXT NOT NULL,
  UNIQUE(session_id, version)
);

-- Bài học theo chủ đề. source='user' do người dùng nhập, 'agent' do rút từ phản hồi.
CREATE TABLE IF NOT EXISTS lessons(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  topic_id TEXT NOT NULL REFERENCES topics(id),
  session_id TEXT REFERENCES sessions(id),
  source TEXT NOT NULL CHECK(source IN ('agent','user')),
  content TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lessons_topic ON lessons(topic_id, active);

CREATE TABLE IF NOT EXISTS llm_calls(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  turn INTEGER NOT NULL,
  purpose TEXT NOT NULL,
  provider TEXT NOT NULL,
  model TEXT,
  messages TEXT NOT NULL,
  response TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  latency_ms INTEGER NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS llm_calls_session ON llm_calls(session_id, id);
"""


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds")


def new_id() -> str:
    return uuid.uuid4().hex


def _connect() -> sqlite3.Connection:
    con = sqlite3.connect(str(config.settings.db_path), timeout=10)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA foreign_keys=ON")
    return con


@contextmanager
def tx():
    """Một giao dịch: commit khi thoát bình thường, rollback khi có lỗi."""
    con = _connect()
    try:
        yield con
        con.commit()
    except BaseException:
        con.rollback()
        raise
    finally:
        con.close()


def init() -> None:
    """Tạo file dữ liệu, lược đồ và các style mẫu nếu chưa có."""
    from . import seed  # nhập muộn để tránh vòng lặp import

    config.settings.db_path.parent.mkdir(parents=True, exist_ok=True)
    con = _connect()
    try:
        con.execute("PRAGMA journal_mode=WAL")
        con.executescript(SCHEMA)
        con.commit()
    finally:
        con.close()
    with tx() as con:
        con.execute("BEGIN IMMEDIATE")
        # SQLite không cho sửa trực tiếp CHECK. Các phiên tham chiếu ID qua JSON.
        sql = con.execute("SELECT sql FROM sqlite_master WHERE name='styles'").fetchone()[0]
        if "'visual'" not in sql or "'pacing'" not in sql:
            con.execute("ALTER TABLE styles RENAME TO styles_legacy")
            con.execute(STYLE_SCHEMA)
            con.execute("INSERT INTO styles SELECT * FROM styles_legacy")
            con.execute("DROP TABLE styles_legacy")
        seed.apply(con)
