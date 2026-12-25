"""Local video library and persistent remote-task records."""

from contextlib import closing, contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from typing import Any, Iterator
from uuid import uuid4

ACTIVE_STATES = {"submitting", "submission_unknown", "queued", "processing"}


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


class Repository:
    def __init__(self, directory: Path) -> None:
        self.directory = directory
        self.videos_dir = directory / "videos"
        self.videos_dir.mkdir(parents=True, exist_ok=True)
        self.database = directory / "demo.sqlite3"
        with self.connect() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS videos (
                    id TEXT PRIMARY KEY, filename TEXT NOT NULL, content_type TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL, duration REAL NOT NULL, created_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS analyses (
                    id TEXT PRIMARY KEY, video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
                    request_id TEXT, status TEXT NOT NULL, options_json TEXT NOT NULL,
                    response_json TEXT, error TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS analyses_video ON analyses(video_id, created_at);
                CREATE UNIQUE INDEX IF NOT EXISTS active_video_analysis ON analyses(video_id)
                    WHERE status IN ('submitting', 'submission_unknown', 'queued', 'processing');
            """)
            # A submission interrupted by a restart is retried with its original idempotency key.
            db.execute("UPDATE analyses SET status='submission_unknown', error=? WHERE status='submitting'",
                       ("上次提交被中断，可使用原任务重试提交。",))

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        with closing(sqlite3.connect(self.database, timeout=20)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute("PRAGMA foreign_keys=ON")
            yield db

    @staticmethod
    def analysis(row: sqlite3.Row | None) -> dict[str, Any] | None:
        if row is None:
            return None
        result = dict(row)
        result["options"] = json.loads(result.pop("options_json"))
        raw = result.pop("response_json")
        result["response"] = json.loads(raw) if raw else None
        return result

    def list_videos(self) -> list[dict[str, Any]]:
        with self.connect() as db:
            return [dict(row) for row in db.execute("""
                SELECT v.*, (SELECT status FROM analyses a WHERE a.video_id=v.id
                  ORDER BY a.created_at DESC LIMIT 1) AS analysis_status
                FROM videos v ORDER BY v.created_at DESC
            """)]

    def get_video(self, video_id: str) -> dict[str, Any] | None:
        with self.connect() as db:
            row = db.execute("SELECT * FROM videos WHERE id=?", (video_id,)).fetchone()
            return dict(row) if row else None

    def add_video(self, video_id: str, filename: str, content_type: str, size: int, duration: float) -> None:
        with self.connect() as db:
            db.execute("INSERT INTO videos VALUES (?,?,?,?,?,?)", (video_id, filename, content_type, size, duration, utc_now()))

    def list_analyses(self, video_id: str) -> list[dict[str, Any]]:
        with self.connect() as db:
            return [self.analysis(row) for row in db.execute("SELECT * FROM analyses WHERE video_id=? ORDER BY created_at DESC", (video_id,))]

    def get_analysis(self, analysis_id: str) -> dict[str, Any] | None:
        with self.connect() as db:
            return self.analysis(db.execute("SELECT * FROM analyses WHERE id=?", (analysis_id,)).fetchone())

    def reserve_analysis(self, video_id: str, options: dict[str, Any]) -> tuple[dict[str, Any], bool]:
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            existing = db.execute("SELECT * FROM analyses WHERE video_id=? AND status IN ('submitting','submission_unknown','queued','processing')", (video_id,)).fetchone()
            if existing:
                return self.analysis(existing), False
            analysis_id, now = str(uuid4()), utc_now()
            db.execute("INSERT INTO analyses VALUES (?,?,NULL,'submitting',?,NULL,NULL,?,?)",
                       (analysis_id, video_id, json.dumps(options, ensure_ascii=False), now, now))
            return self.analysis(db.execute("SELECT * FROM analyses WHERE id=?", (analysis_id,)).fetchone()), True

    def update_analysis(self, analysis_id: str, *, status: str, request_id: str | None = None,
                        response: dict[str, Any] | None = None, error: str | None = None) -> dict[str, Any]:
        with self.connect() as db:
            db.execute("UPDATE analyses SET status=?, request_id=COALESCE(?,request_id), response_json=COALESCE(?,response_json), error=?, updated_at=? WHERE id=?",
                       (status, request_id, json.dumps(response, ensure_ascii=False) if response is not None else None, error, utc_now(), analysis_id))
            return self.analysis(db.execute("SELECT * FROM analyses WHERE id=?", (analysis_id,)).fetchone())
