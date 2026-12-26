from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from app.config import DB_PATH, FILE_RETENTION_HOURS, STORAGE_DIR, UPLOAD_DIR


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def expires_iso(hours: int = FILE_RETENTION_HOURS) -> str:
    return (datetime.now(timezone.utc) + timedelta(hours=hours)).isoformat()


class Storage:
    def __init__(self, db_path: Path = DB_PATH) -> None:
        self.db_path = db_path
        STORAGE_DIR.mkdir(parents=True, exist_ok=True)
        UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path))
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS sessions (
                    id TEXT PRIMARY KEY,
                    procedure_code TEXT,
                    status TEXT NOT NULL,
                    outcome TEXT,
                    consent_accepted_at TEXT NOT NULL,
                    result_json TEXT,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    deleted_at TEXT
                );
                CREATE TABLE IF NOT EXISTS uploaded_files (
                    id TEXT PRIMARY KEY,
                    session_id TEXT NOT NULL,
                    original_filename TEXT NOT NULL,
                    storage_path TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL,
                    extension TEXT NOT NULL,
                    quality_ok INTEGER NOT NULL,
                    quality_reason TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(id)
                );
                CREATE TABLE IF NOT EXISTS chat_messages (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT NOT NULL,
                    role TEXT NOT NULL,
                    content TEXT NOT NULL,
                    citations_json TEXT,
                    created_at TEXT NOT NULL,
                    FOREIGN KEY (session_id) REFERENCES sessions(id)
                );
                CREATE TABLE IF NOT EXISTS audit_logs (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    session_id TEXT,
                    action TEXT NOT NULL,
                    detail TEXT,
                    created_at TEXT NOT NULL
                );
                """
            )

    def create_session(self, session_id: str, procedure_code: Optional[str]) -> Dict[str, Any]:
        now = utc_now_iso()
        exp = expires_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO sessions (id, procedure_code, status, consent_accepted_at, created_at, expires_at)
                VALUES (?, ?, 'UPLOADED', ?, ?, ?)
                """,
                (session_id, procedure_code, now, now, exp),
            )
            conn.execute(
                "INSERT INTO audit_logs (session_id, action, detail, created_at) VALUES (?, 'SESSION_CREATED', ?, ?)",
                (session_id, f"procedure={procedure_code or 'auto'}", now),
            )
        return self.get_session(session_id)  # type: ignore[return-value]

    def get_session(self, session_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM sessions WHERE id = ?", (session_id,)).fetchone()
        if not row:
            return None
        d = dict(row)
        d["result"] = json.loads(d["result_json"]) if d.get("result_json") else None
        return d

    def add_file(
        self,
        file_id: str,
        session_id: str,
        original_filename: str,
        storage_path: Path,
        size_bytes: int,
        extension: str,
        quality_ok: bool,
        quality_reason: Optional[str],
    ) -> Dict[str, Any]:
        now = utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO uploaded_files (id, session_id, original_filename, storage_path, size_bytes, extension, quality_ok, quality_reason, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (file_id, session_id, original_filename, str(storage_path), size_bytes, extension, 1 if quality_ok else 0, quality_reason, now),
            )
            conn.execute(
                "INSERT INTO audit_logs (session_id, action, detail, created_at) VALUES (?, 'FILE_UPLOADED', ?, ?)",
                (session_id, f"ext={extension} size={size_bytes} quality_ok={quality_ok}", now),
            )
        return {
            "file_id": file_id,
            "original_filename": original_filename,
            "size_bytes": size_bytes,
            "extension": extension,
            "quality_ok": quality_ok,
            "quality_reason": quality_reason,
        }

    def list_files(self, session_id: str) -> List[Dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM uploaded_files WHERE session_id = ?", (session_id,)).fetchall()
        return [dict(r) for r in rows]

    def update_session_result(
        self,
        session_id: str,
        status: str,
        outcome: Optional[str],
        procedure_code: Optional[str],
        result: Dict[str, Any],
    ) -> None:
        now = utc_now_iso()
        with self._connect() as conn:
            conn.execute(
                """
                UPDATE sessions
                SET status = ?, outcome = ?, procedure_code = ?, result_json = ?
                WHERE id = ?
                """,
                (status, outcome, procedure_code, json.dumps(result, ensure_ascii=False), session_id),
            )
            conn.execute(
                "INSERT INTO audit_logs (session_id, action, detail, created_at) VALUES (?, 'SESSION_ANALYZED', ?, ?)",
                (session_id, f"status={status} outcome={outcome}", now),
            )

    def add_chat(self, session_id: str, role: str, content: str, citations: Optional[List[Dict[str, Any]]] = None) -> None:
        with self._connect() as conn:
            conn.execute(
                "INSERT INTO chat_messages (session_id, role, content, citations_json, created_at) VALUES (?, ?, ?, ?, ?)",
                (session_id, role, content, json.dumps(citations or [], ensure_ascii=False), utc_now_iso()),
            )

    def delete_session_data(self, session_id: str) -> int:
        files = self.list_files(session_id)
        removed_files = 0
        for f in files:
            p = Path(f["storage_path"])
            if p.exists():
                try:
                    p.unlink()
                    removed_files += 1
                except OSError:
                    pass
        now = utc_now_iso()
        with self._connect() as conn:
            conn.execute("DELETE FROM uploaded_files WHERE session_id = ?", (session_id,))
            conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))
            conn.execute(
                "UPDATE sessions SET status = 'DELETED', outcome = NULL, result_json = NULL, deleted_at = ? WHERE id = ?",
                (now, session_id),
            )
            conn.execute(
                "INSERT INTO audit_logs (session_id, action, detail, created_at) VALUES (?, 'SESSION_DELETED', ?, ?)",
                (session_id, f"removed_files={removed_files}", now),
            )
        return removed_files


storage = Storage()
