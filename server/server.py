#!/usr/bin/env python3
"""LuLu 番茄钟 后端服务

零第三方依赖：Python 3.12 标准库（http.server + sqlite3）。
职责：
  - 静态托管 web/ 下的 PWA 构建产物
  - /api/health          健康检查
  - /api/sync            POST：跨端同步（提交本地待同步操作 ops，返回全量 sessions）
  - /api/sessions        GET：只读查看全部记录（调试/排查用）
监听：127.0.0.1:12180（只对回环开放，公网流量走容器 nginx:25346 按 Host 分发）
"""
from __future__ import annotations

import json
import os
import posixpath
import sqlite3
import sys
import threading
import time
import urllib.parse
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = Path(os.environ.get("LULU_WEB", str(ROOT / "web")))
DATA_DIR = Path(os.environ.get("LULU_DATA", str(ROOT / "data")))
BACKUP_DIR = Path(os.environ.get("LULU_BACKUP", str(ROOT / "backup")))
DB_PATH = DATA_DIR / "lulu.db"
HOST = os.environ.get("LULU_HOST", "127.0.0.1")
PORT = int(os.environ.get("LULU_PORT", "12180"))
VERSION = "0.2.0"

MAX_BODY = 512 * 1024  # 单次请求体上限 512KB
MAX_OPS = 300  # 单次同步操作数上限
KEEP_BACKUPS = 14  # 备份保留份数

MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".txt": "text/plain; charset=utf-8",
}

# 带哈希的构建产物长缓存；入口文件不缓存，保证更新及时生效
IMMUTABLE_PREFIXES = ("/assets/",)


# --------------------------------------------------------------------------
# 存储层：SQLite（WAL）
# --------------------------------------------------------------------------
class Store:
    def __init__(self, db_path: Path) -> None:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.executescript(
                """
                PRAGMA journal_mode=WAL;
                PRAGMA synchronous=NORMAL;
                PRAGMA busy_timeout=5000;
                CREATE TABLE IF NOT EXISTS sessions (
                    id          TEXT PRIMARY KEY,
                    planned_sec INTEGER NOT NULL,
                    actual_sec  INTEGER NOT NULL,
                    started_at  INTEGER NOT NULL,
                    ended_at    INTEGER NOT NULL,
                    completed   INTEGER NOT NULL DEFAULT 0,
                    evaluation  INTEGER,
                    device      TEXT,
                    created_at  INTEGER NOT NULL,
                    updated_at  INTEGER NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_at DESC);
                CREATE TABLE IF NOT EXISTS tombstones (
                    id         TEXT PRIMARY KEY,
                    deleted_at INTEGER NOT NULL
                );
                """
            )
            self._conn.commit()

    # ---- 字段校验 ----
    @staticmethod
    def _clean_session(raw: dict, now_ms: int) -> dict | None:
        if not isinstance(raw, dict):
            return None
        sid = raw.get("id")
        if not isinstance(sid, str) or not (8 <= len(sid) <= 64):
            return None
        if any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in sid):
            return None

        def as_int(v, default=None):
            if isinstance(v, bool):
                return default
            if isinstance(v, int):
                return v
            if isinstance(v, float) and v.is_integer():
                return int(v)
            return default

        planned = as_int(raw.get("plannedSec", raw.get("planned_sec")))
        actual = as_int(raw.get("actualSec", raw.get("actual_sec")))
        started = as_int(raw.get("startedAt", raw.get("started_at")))
        ended = as_int(raw.get("endedAt", raw.get("ended_at")))
        updated = as_int(raw.get("updatedAt", raw.get("updated_at")))
        completed = raw.get("completed")
        evaluation = raw.get("evaluation")
        device = raw.get("device")

        if planned is None or not (1 <= planned <= 86400):
            return None
        if actual is None or not (0 <= actual <= 86400 * 2):
            return None
        if started is None or started < 10**12 or started > 10**15:
            return None
        if ended is None or ended < started or ended > 10**15:
            return None
        if updated is None or updated < 10**12 or updated > 10**15:
            return None
        if completed not in (0, 1, True, False):
            return None
        completed = 1 if completed else 0
        if evaluation in ("", None):
            evaluation = None
        else:
            ev = as_int(evaluation)
            if ev is None or not (1 <= ev <= 4):
                return None
            evaluation = ev
        if device is not None and not isinstance(device, str):
            return None
        if isinstance(device, str):
            device = device[:40]
        return {
            "id": sid,
            "planned_sec": planned,
            "actual_sec": actual,
            "started_at": started,
            "ended_at": ended,
            "completed": completed,
            "evaluation": evaluation,
            "device": device,
            "created_at": now_ms,
            "updated_at": updated,
        }

    # ---- 同步 ----
    def apply_ops(self, ops: list) -> dict:
        """应用一批本地操作；幂等、按 updated_at 后写覆盖（LWW）。"""
        now_ms = int(time.time() * 1000)
        applied = skipped = deleted = 0
        with self._lock:
            cur = self._conn.cursor()
            for op in ops:
                if not isinstance(op, dict):
                    skipped += 1
                    continue
                kind = op.get("op") or op.get("type")
                if kind == "upsert":
                    row = self._clean_session(op.get("data") or op, now_ms)
                    if row is None:
                        skipped += 1
                        continue
                    dead = cur.execute(
                        "SELECT deleted_at FROM tombstones WHERE id=?", (row["id"],)
                    ).fetchone()
                    if dead is not None and dead["deleted_at"] >= row["updated_at"]:
                        skipped += 1
                        continue
                    old = cur.execute(
                        "SELECT updated_at, created_at FROM sessions WHERE id=?", (row["id"],)
                    ).fetchone()
                    if old is not None:
                        if old["updated_at"] > row["updated_at"]:
                            skipped += 1
                            continue
                        row["created_at"] = old["created_at"]
                    cur.execute(
                        """
                        INSERT INTO sessions
                            (id, planned_sec, actual_sec, started_at, ended_at, completed,
                             evaluation, device, created_at, updated_at)
                        VALUES
                            (:id, :planned_sec, :actual_sec, :started_at, :ended_at, :completed,
                             :evaluation, :device, :created_at, :updated_at)
                        ON CONFLICT(id) DO UPDATE SET
                            planned_sec=excluded.planned_sec,
                            actual_sec=excluded.actual_sec,
                            started_at=excluded.started_at,
                            ended_at=excluded.ended_at,
                            completed=excluded.completed,
                            evaluation=excluded.evaluation,
                            device=excluded.device,
                            updated_at=excluded.updated_at
                        """,
                        row,
                    )
                    applied += 1
                elif kind == "delete":
                    sid = op.get("id")
                    if not isinstance(sid, str) or not (8 <= len(sid) <= 64):
                        skipped += 1
                        continue
                    ts = op.get("deletedAt") or op.get("deleted_at") or now_ms
                    if not isinstance(ts, int) or ts < 10**12:
                        ts = now_ms
                    cur.execute(
                        "INSERT INTO tombstones(id, deleted_at) VALUES(?, ?) "
                        "ON CONFLICT(id) DO UPDATE SET deleted_at=MAX(deleted_at, excluded.deleted_at)",
                        (sid, ts),
                    )
                    cur.execute("DELETE FROM sessions WHERE id=? AND updated_at <= ?", (sid, ts))
                    deleted += 1
                else:
                    skipped += 1
            self._conn.commit()
            if applied or deleted:
                self._maybe_backup_locked()
        return {"applied": applied, "deleted": deleted, "skipped": skipped}

    def list_sessions(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, planned_sec, actual_sec, started_at, ended_at, completed,
                       evaluation, device, created_at, updated_at
                FROM sessions ORDER BY started_at DESC, created_at DESC LIMIT 2000
                """
            ).fetchall()
        return [
            {
                "id": r["id"],
                "plannedSec": r["planned_sec"],
                "actualSec": r["actual_sec"],
                "startedAt": r["started_at"],
                "endedAt": r["ended_at"],
                "completed": bool(r["completed"]),
                "evaluation": r["evaluation"],
                "device": r["device"],
                "createdAt": r["created_at"],
                "updatedAt": r["updated_at"],
            }
            for r in rows
        ]

    # ---- 每日备份（每天首次写入时做一次，保留最近 KEEP_BACKUPS 份）----
    def _maybe_backup_locked(self) -> None:
        try:
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            target = BACKUP_DIR / ("lulu-%s.db" % time.strftime("%Y%m%d"))
            if target.exists():
                return
            dst = sqlite3.connect(str(target))
            try:
                self._conn.backup(dst)
            finally:
                dst.close()
            olds = sorted(BACKUP_DIR.glob("lulu-*.db"))
            for old in olds[:-KEEP_BACKUPS]:
                old.unlink(missing_ok=True)
        except Exception as exc:  # 备份失败不影响主流程
            sys.stdout.write("[lulu] backup failed: %r\n" % (exc,))
            sys.stdout.flush()

    def close(self) -> None:
        with self._lock:
            self._conn.close()


STORE: Store | None = None


# --------------------------------------------------------------------------
# HTTP 层
# --------------------------------------------------------------------------
class Handler(BaseHTTPRequestHandler):
    server_version = "lulu/" + VERSION
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        sys.stdout.write("%s - %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), fmt % args))
        sys.stdout.flush()

    # ---- 响应工具 ----
    def _send_json(self, obj, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_file(self, path: Path, cache: str) -> None:
        try:
            data = path.read_bytes()
        except OSError:
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return
        ctype = MIME.get(path.suffix.lower(), "application/octet-stream")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _read_body(self) -> bytes | None:
        """读取请求体；超限返回 None（调用方回 413）。"""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return b""
        if length <= 0:
            return b""
        if length > MAX_BODY:
            # 丢弃过量数据会破坏 keep-alive，直接关闭连接
            self.close_connection = True
            return None
        return self.rfile.read(length)

    # ---- GET / HEAD ----
    def do_GET(self) -> None:
        self._route_get()

    def do_HEAD(self) -> None:
        self._route_get()

    def _route_get(self) -> None:
        parsed = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(parsed.path)

        if path == "/api/health":
            self._send_json(
                {"ok": True, "service": "lulu", "version": VERSION, "time": int(time.time() * 1000)}
            )
            return
        if path == "/api/sessions":
            assert STORE is not None
            self._send_json({"ok": True, "sessions": STORE.list_sessions()})
            return
        if path.startswith("/api/"):
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return

        # 静态文件：只允许读取 WEB_DIR 内的路径
        rel = "/index.html" if path == "/" else posixpath.normpath(path)
        if rel.startswith("..") or "\x00" in rel:
            self._send_json({"error": "bad path"}, HTTPStatus.BAD_REQUEST)
            return
        web_root = WEB_DIR.resolve()
        target = (WEB_DIR / rel.lstrip("/")).resolve()
        if not str(target).startswith(str(web_root)) or not target.is_file():
            # SPA 兜底：非资源路径回退到 index.html
            if "." not in posixpath.basename(rel):
                index = WEB_DIR / "index.html"
                if index.is_file():
                    self._send_file(index, "no-cache")
                    return
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return

        if rel.startswith(IMMUTABLE_PREFIXES):
            cache = "public, max-age=31536000, immutable"
        elif rel in ("/sw.js", "/index.html", "/manifest.webmanifest", "/registerSW.js"):
            cache = "no-cache"
        else:
            cache = "public, max-age=3600"
        self._send_file(target, cache)

    # ---- POST ----
    def do_POST(self) -> None:
        body = self._read_body()
        parsed = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(parsed.path)
        if body is None:
            self._send_json({"error": "payload too large"}, HTTPStatus.REQUEST_ENTITY_TOO_LARGE)
            return
        if path != "/api/sync":
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return
        try:
            payload = json.loads(body.decode("utf-8") or "{}")
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json({"error": "invalid json"}, HTTPStatus.BAD_REQUEST)
            return
        ops = payload.get("ops", []) if isinstance(payload, dict) else None
        if not isinstance(ops, list):
            self._send_json({"error": "ops must be a list"}, HTTPStatus.BAD_REQUEST)
            return
        if len(ops) > MAX_OPS:
            self._send_json({"error": "too many ops"}, HTTPStatus.BAD_REQUEST)
            return
        assert STORE is not None
        result = STORE.apply_ops(ops)
        self._send_json(
            {
                "ok": True,
                "serverTime": int(time.time() * 1000),
                "result": result,
                "sessions": STORE.list_sessions(),
            }
        )

    # ---- 其他方法 ----
    def do_PUT(self) -> None:
        self._read_body()
        self._method_not_allowed()

    def do_PATCH(self) -> None:
        self._read_body()
        self._method_not_allowed()

    def do_DELETE(self) -> None:
        self._read_body()
        self._method_not_allowed()

    def _method_not_allowed(self) -> None:
        self._send_json({"error": "method not allowed"}, HTTPStatus.METHOD_NOT_ALLOWED)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    global STORE
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORE = Store(DB_PATH)
    srv = Server((HOST, PORT), Handler)
    sys.stdout.write(f"[lulu] v{VERSION} listening on http://{HOST}:{PORT} (db={DB_PATH})\n")
    sys.stdout.flush()
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()
        STORE.close()


if __name__ == "__main__":
    main()
