#!/usr/bin/env python3
"""LuLu 番茄钟 后端服务 (v0.4.1)

零第三方依赖：Python 3.12+ 标准库（http.server + sqlite3）。
职责：
  - 静态托管 web/ 下的 PWA 构建产物（ETag / 安全响应头 / 缓存策略）
  - /api/health          健康检查
  - /api/sync            POST：跨端同步（提交本地待同步操作 ops，返回会话列表）
  - /api/sessions        GET：查看会话列表（若配置了 LULU_API_KEY 则需带 X-Lulu-Key）
  - /api/poetry/*        古诗文模块：只读内容库 poetry.db 的 stages/pieces/piece 接口 + 进度读写
  - /api/test-reset      POST：清空数据（仅 LULU_TEST_MODE=1 时启用，供隔离测试使用）
监听：默认 127.0.0.1:12180（只对回环开放，公网流量走容器 nginx:25346 按 Host 分发）
"""
from __future__ import annotations

import hmac
import gzip
import json
import logging
import os
import posixpath
import re
import signal
import socket
import sqlite3
import sys
import threading
import time
import traceback
import urllib.parse
from collections import OrderedDict, deque
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from logging.handlers import RotatingFileHandler
from pathlib import Path

ROOT = Path(__file__).resolve().parent
WEB_DIR = Path(os.environ.get("LULU_WEB", str(ROOT / "web")))
DATA_DIR = Path(os.environ.get("LULU_DATA", str(ROOT / "data")))
BACKUP_DIR = Path(os.environ.get("LULU_BACKUP", str(ROOT / "backup")))
DB_PATH = DATA_DIR / "lulu.db"
POETRY_DB_PATH = Path(os.environ.get("LULU_POETRY_DB", str(ROOT / "poetry.db")))
HOST = os.environ.get("LULU_HOST", "127.0.0.1")
PORT = int(os.environ.get("LULU_PORT", "12180"))
VERSION = "0.4.1"

MAX_BODY = 512 * 1024  # 单次请求体上限 512KB
MAX_OPS = 300  # 单次同步操作数上限
MAX_PROGRESS_ITEMS = 300  # 单次进度提交条数上限
MAX_DELETES_PER_BATCH = 100  # 单次批量删除上限，降低恶意清空风险
KEEP_BACKUPS = 14  # 每日备份保留份数
ROLLING_BACKUP_INTERVAL_MS = 6 * 3600 * 1000  # latest.db 滚动快照刷新间隔
TOMBSTONE_TTL_MS = 90 * 86400 * 1000  # 墓碑保留 90 天后清理

# 客户端时间戳钳制窗口：防止把记录冻结在公元 33658 年或写入过远的时间
PAST_WINDOW_MS = 365 * 86400 * 1000  # 最多允许早 1 年（兼容离线很久后补传）
FUTURE_SKEW_MS = 5 * 60 * 1000  # 最多允许超前 5 分钟
MIN_VALID_TS = 10**12  # 2001-09-09，排除明显非法时间戳

MAX_CONCURRENT_THREADS = 32
REQUEST_TIMEOUT_SEC = 15
RATE_WINDOW_SEC = 60
RATE_MAX_SYNC_PER_WINDOW = int(os.environ.get("LULU_RATE_LIMIT_PER_MIN", "180"))

API_KEY = os.environ.get("LULU_API_KEY", "").strip()
TEST_MODE = os.environ.get("LULU_TEST_MODE") == "1"
# 是否信任 CF-Connecting-IP 作为限流来源（经 Cloudflare 部署时开启；直连 nginx 可伪造该头，关闭后改用 X-Real-IP/对端 IP）
TRUST_CF_HEADER = os.environ.get("LULU_TRUST_CF_HEADER", "1") == "1"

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

IMMUTABLE_PREFIXES = ("/assets/",)
ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,64}$")
CONTENT_LENGTH_RE = re.compile(r"^[0-9]+$")
# poetry.db 的 piece_key 形如 p001-303b0104（pNNN 为篇序，后缀为篇名+首句哈希；重建库时必须沿用，不得重排）
POETRY_KEY_RE = re.compile(r"^p\d{3}-[0-9a-f]{8}$")
PIECE_ID_RE = re.compile(r"^[0-9]{1,9}$")
# 学段展示顺序（SQLite GROUP BY 返回字典序，必须显式排序）
STAGE_ORDER = ("小学", "初中", "高中")

logger = logging.getLogger("lulu")


class HttpError(Exception):
    def __init__(self, status: int, message: str, close: bool = False) -> None:
        super().__init__(message)
        self.status = status
        self.message = message
        self.close = close


def valid_id(v) -> bool:
    return isinstance(v, str) and ID_RE.fullmatch(v) is not None


def clamp_ts(v: int, now_ms: int) -> int:
    if v < now_ms - PAST_WINDOW_MS or v > now_ms + FUTURE_SKEW_MS:
        return now_ms
    return v


def now_ms_of() -> int:
    return int(time.time() * 1000)


# --------------------------------------------------------------------------
# 存储层：SQLite（WAL）
# --------------------------------------------------------------------------
class Store:
    def __init__(self, db_path: Path) -> None:
        db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.Lock()
        self._conn = sqlite3.connect(str(db_path), check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._last_rolling_backup_ms = 0
        self._last_tombstone_cleanup_ms = 0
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
                CREATE TABLE IF NOT EXISTS meta (
                    k TEXT PRIMARY KEY,
                    v INTEGER NOT NULL
                );
                CREATE TABLE IF NOT EXISTS progress (
                    piece_key  TEXT PRIMARY KEY,
                    marked     INTEGER NOT NULL,
                    updated_at INTEGER NOT NULL,
                    device     TEXT,
                    seq        INTEGER NOT NULL DEFAULT 0
                );
                """
            )
            # 迁移：为旧库补充服务端单调序号 seq（辅助排序，不依赖客户端时钟）
            cols = [r["name"] for r in self._conn.execute("PRAGMA table_info(sessions)").fetchall()]
            if "seq" not in cols:
                self._conn.execute("ALTER TABLE sessions ADD COLUMN seq INTEGER NOT NULL DEFAULT 0")
            tcols = [r["name"] for r in self._conn.execute("PRAGMA table_info(tombstones)").fetchall()]
            if "seq" not in tcols:
                self._conn.execute("ALTER TABLE tombstones ADD COLUMN seq INTEGER NOT NULL DEFAULT 0")
            self._conn.execute("UPDATE sessions SET seq = rowid WHERE seq = 0")
            max_seq = self._conn.execute("SELECT COALESCE(MAX(seq), 0) FROM sessions").fetchone()[0]
            self._conn.execute(
                "INSERT INTO meta(k, v) VALUES('next_seq', ?) "
                "ON CONFLICT(k) DO UPDATE SET v=MAX(v, excluded.v)",
                (int(max_seq),),
            )
            self._conn.commit()

    def _next_seq_locked(self, cur: sqlite3.Cursor) -> int:
        cur.execute("INSERT INTO meta(k, v) VALUES('next_seq', 1) ON CONFLICT(k) DO UPDATE SET v=v+1")
        return int(cur.execute("SELECT v FROM meta WHERE k='next_seq'").fetchone()[0])

    # ---- 字段校验 ----
    @staticmethod
    def _clean_session(raw: dict, now_ms: int) -> dict | None:
        if not isinstance(raw, dict):
            return None
        sid = raw.get("id")
        if not valid_id(sid):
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
        if started is None or started < MIN_VALID_TS or started > 10**15:
            return None
        if ended is None or ended < started or ended > 10**15:
            return None
        if updated is None or updated < MIN_VALID_TS or updated > 10**15:
            return None
        # 钳制客户端时间戳到合理区间，杜绝"未来时间冻结记录"
        updated = clamp_ts(updated, now_ms)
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
            "created_at": now_ms,  # 服务端时间，排序一致、不受客户端时钟影响
            "updated_at": updated,
        }

    # ---- 同步 ----
    def apply_ops(self, ops: list) -> dict:
        """应用一批本地操作；幂等、按 updated_at（已钳制）后写覆盖（LWW）。"""
        now_ms = now_ms_of()
        applied = skipped = deleted = 0
        with self._lock:
            # 在当天首次写入前先做快照：即使第一条操作是"删除全部"，备份里仍有删除前的数据
            if ops:
                self._backup_pre_write_locked(now_ms)

            cur = self._conn.cursor()
            cur.execute("BEGIN IMMEDIATE")
            try:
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
                        row["seq"] = self._next_seq_locked(cur)
                        cur.execute(
                            """
                            INSERT INTO sessions
                                (id, planned_sec, actual_sec, started_at, ended_at, completed,
                                 evaluation, device, created_at, updated_at, seq)
                            VALUES
                                (:id, :planned_sec, :actual_sec, :started_at, :ended_at, :completed,
                                 :evaluation, :device, :created_at, :updated_at, :seq)
                            ON CONFLICT(id) DO UPDATE SET
                                planned_sec=excluded.planned_sec,
                                actual_sec=excluded.actual_sec,
                                started_at=excluded.started_at,
                                ended_at=excluded.ended_at,
                                completed=excluded.completed,
                                evaluation=excluded.evaluation,
                                device=excluded.device,
                                updated_at=excluded.updated_at,
                                seq=excluded.seq
                            """,
                            row,
                        )
                        applied += 1
                    elif kind == "delete":
                        sid = op.get("id")
                        if not valid_id(sid):
                            skipped += 1
                            continue
                        raw_ts = op.get("deletedAt") if op.get("deletedAt") is not None else op.get("deleted_at")
                        ts = raw_ts if isinstance(raw_ts, int) and not isinstance(raw_ts, bool) else now_ms
                        if ts < MIN_VALID_TS:
                            ts = now_ms
                        ts = clamp_ts(ts, now_ms)
                        # 删除语义统一：墓碑时间不早于会话现有 updated_at，保证写墓碑的同时删净会话行，
                        # 避免"sessions 仍返回该行而 deletedIds 又含它"的自相矛盾
                        existing = cur.execute("SELECT updated_at FROM sessions WHERE id=?", (sid,)).fetchone()
                        if existing is not None:
                            ts = max(ts, existing["updated_at"])
                        seq = self._next_seq_locked(cur)
                        cur.execute(
                            "INSERT INTO tombstones(id, deleted_at, seq) VALUES(?, ?, ?) "
                            "ON CONFLICT(id) DO UPDATE SET deleted_at=MAX(deleted_at, excluded.deleted_at), "
                            "seq=MAX(seq, excluded.seq)",
                            (sid, ts, seq),
                        )
                        cur.execute("DELETE FROM sessions WHERE id=? AND updated_at <= ?", (sid, ts))
                        deleted += 1
                    else:
                        skipped += 1
                self._maybe_cleanup_tombstones_locked(cur, now_ms)
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise

            if applied or deleted:
                self._maybe_rolling_backup_locked(now_ms)
        return {"applied": applied, "deleted": deleted, "skipped": skipped}

    def list_sessions(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT id, planned_sec, actual_sec, started_at, ended_at, completed,
                       evaluation, device, created_at, updated_at, seq
                FROM sessions ORDER BY started_at DESC, ended_at DESC, seq DESC LIMIT 10000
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
                "seq": r["seq"],
            }
            for r in rows
        ]

    def list_tombstone_ids(self, limit: int = 10000) -> list[str]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT id FROM tombstones ORDER BY deleted_at DESC LIMIT ?", (limit,)
            ).fetchall()
        return [r["id"] for r in rows]

    # ---- 古诗文背诵进度（piece_key 为主键，免疫内容库重建时的 id 漂移）----
    def apply_progress(self, items: list[dict], valid_keys: set[str]) -> dict:
        """批量应用进度；按 updatedAt（已钳制）LWW，无效 pieceKey 跳过并回传，不整批失败。"""
        applied = 0
        invalid_ids: list[str] = []
        if not items:
            return {"applied": 0, "skipped": 0, "invalidIds": []}
        now_ms = now_ms_of()
        with self._lock:
            self._backup_pre_write_locked(now_ms)
            cur = self._conn.cursor()
            cur.execute("BEGIN IMMEDIATE")
            try:
                for it in items:
                    key = it["piece_key"]
                    if key not in valid_keys:
                        invalid_ids.append(key)
                        continue
                    old = cur.execute(
                        "SELECT updated_at FROM progress WHERE piece_key=?", (key,)
                    ).fetchone()
                    if old is not None and old["updated_at"] > it["updated_at"]:
                        continue  # 旧时间戳：LWW 跳过，不算失效
                    seq = self._next_seq_locked(cur)
                    cur.execute(
                        """
                        INSERT INTO progress (piece_key, marked, updated_at, device, seq)
                        VALUES (?, ?, ?, ?, ?)
                        ON CONFLICT(piece_key) DO UPDATE SET
                            marked=excluded.marked,
                            updated_at=excluded.updated_at,
                            device=excluded.device,
                            seq=excluded.seq
                        """,
                        (key, it["marked"], it["updated_at"], it["device"], seq),
                    )
                    applied += 1
                self._conn.commit()
            except Exception:
                self._conn.rollback()
                raise
            if applied:
                self._maybe_rolling_backup_locked(now_ms)
        return {"applied": applied, "skipped": len(items) - applied - len(invalid_ids), "invalidIds": invalid_ids}

    def list_progress(self) -> list[dict]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT piece_key, marked, updated_at, device FROM progress ORDER BY updated_at DESC LIMIT 10000"
            ).fetchall()
        return [
            {
                "pieceKey": r["piece_key"],
                "marked": bool(r["marked"]),
                "updatedAt": r["updated_at"],
                "device": r["device"],
            }
            for r in rows
        ]

    def reset_all(self) -> None:
        """仅测试模式调用：清空全部会话、墓碑与进度。"""
        with self._lock:
            self._conn.execute("DELETE FROM sessions")
            self._conn.execute("DELETE FROM tombstones")
            self._conn.execute("DELETE FROM progress")
            self._conn.commit()

    # ---- 备份与清理 ----
    def _snapshot_locked(self, target: Path) -> None:
        tmp = target.with_suffix(".tmp")
        tmp.unlink(missing_ok=True)
        dst = sqlite3.connect(str(tmp))
        try:
            self._conn.backup(dst)
        finally:
            dst.close()
        os.replace(tmp, target)

    def _prune_daily_backups_locked(self) -> None:
        # latest.db 不匹配 lulu-*.db，不会误删滚动备份
        olds = sorted(BACKUP_DIR.glob("lulu-*.db"))
        for old in olds[:-KEEP_BACKUPS]:
            old.unlink(missing_ok=True)

    def _backup_pre_write_locked(self, now_ms: int) -> None:
        """每天第一次写入前生成快照（文件名按当天日期），当日已存在则不覆盖。"""
        try:
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            os.chmod(BACKUP_DIR, 0o700)
            target = BACKUP_DIR / ("lulu-%s.db" % time.strftime("%Y%m%d", time.localtime(now_ms / 1000)))
            if not target.exists():
                self._snapshot_locked(target)
            self._prune_daily_backups_locked()
        except Exception:
            logger.exception("[lulu] daily pre-write backup failed")

    def _maybe_rolling_backup_locked(self, now_ms: int) -> None:
        try:
            if now_ms - self._last_rolling_backup_ms < ROLLING_BACKUP_INTERVAL_MS:
                return
            BACKUP_DIR.mkdir(parents=True, exist_ok=True)
            self._snapshot_locked(BACKUP_DIR / "latest.db")
            self._last_rolling_backup_ms = now_ms
        except Exception:
            logger.exception("[lulu] rolling backup failed")

    def _maybe_cleanup_tombstones_locked(self, cur: sqlite3.Cursor, now_ms: int) -> None:
        if now_ms - self._last_tombstone_cleanup_ms < 3600 * 1000:
            return
        self._last_tombstone_cleanup_ms = now_ms
        cur.execute(
            "DELETE FROM tombstones WHERE deleted_at < ? AND id NOT IN (SELECT id FROM sessions)",
            (now_ms - TOMBSTONE_TTL_MS,),
        )

    def close(self) -> None:
        with self._lock:
            self._conn.close()


STORE: Store | None = None


# --------------------------------------------------------------------------
# 只读内容库：poetry.db（古诗文全文/译文/作者，随应用部署，支持原子替换热更新）
# --------------------------------------------------------------------------
class PoetryStore:
    """poetry.db 只读访问：单文件静态库（journal_mode=delete，无 -wal/-shm），
    以 immutable 模式打开；单连接 + 独立锁（避免 ThreadingHTTPServer 每请求新建/泄漏连接）；
    部署原子替换后通过文件指纹自动重连（旧 inode 失效的双保险之一，deploy.sh 同时按需重启）。"""

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._lock = threading.Lock()  # 保护连接与指纹，不复用主库 STORE._lock
        self._conn_obj: sqlite3.Connection | None = None
        self._fingerprint: tuple | None = None

    def _stat_fingerprint(self) -> tuple | None:
        try:
            st = self.db_path.stat()
        except OSError:
            return None
        return (st.st_ino, st.st_mtime_ns, st.st_size)

    def _connect(self) -> sqlite3.Connection:
        # immutable=1：库文件绝不原地修改（部署为整文件原子替换），彻底绕开锁与 -shm 写入
        uri = self.db_path.resolve().as_uri() + "?mode=ro&immutable=1"
        conn = sqlite3.connect(uri, uri=True, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _conn_locked(self) -> sqlite3.Connection:
        fp = self._stat_fingerprint()
        if fp is None:
            raise HttpError(HTTPStatus.SERVICE_UNAVAILABLE, "poetry database not available")
        if self._conn_obj is None or self._fingerprint != fp:
            if self._conn_obj is not None:
                try:
                    self._conn_obj.close()
                except Exception:
                    pass
                self._conn_obj = None
            self._conn_obj = self._connect()
            self._fingerprint = fp
        return self._conn_obj

    def etag_fingerprint(self) -> str:
        """用于内容接口弱 ETag 的库文件指纹；文件缺失时抛 503。"""
        fp = self._stat_fingerprint()
        if fp is None:
            raise HttpError(HTTPStatus.SERVICE_UNAVAILABLE, "poetry database not available")
        return "%x-%x-%x" % fp

    def _query(self, sql: str, params: tuple = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self._conn_locked().execute(sql, params).fetchall()

    def close(self) -> None:
        with self._lock:
            if self._conn_obj is not None:
                try:
                    self._conn_obj.close()
                except Exception:
                    pass
                self._conn_obj = None
                self._fingerprint = None

    def list_stages(self) -> list[dict]:
        counts = {r["stage"]: r["total"] for r in self._query(
            "SELECT stage, COUNT(*) AS total FROM pieces GROUP BY stage"
        )}
        # GROUP BY 是字典序，显式按 小学→初中→高中 排序返回
        return [{"stage": s, "total": counts.get(s, 0)} for s in STAGE_ORDER]

    def list_pieces(self, stage: str) -> list[dict]:
        rows = self._query(
            """
            SELECT p.id, p.piece_key, p.title, p.disambiguation, p.dynasty, p.genre, p.first_line,
                   a.name AS author, a.kind AS author_kind
            FROM pieces p LEFT JOIN authors a ON a.id = p.author_id
            WHERE p.stage = ?
            ORDER BY p.id
            """,
            (stage,),
        )
        return [
            {
                "id": r["id"],
                "pieceKey": r["piece_key"],
                "title": r["title"],
                "disambiguation": r["disambiguation"] or "",
                "author": r["author"] or "",
                "authorKind": r["author_kind"] or "person",
                "dynasty": r["dynasty"] or "",
                "genre": r["genre"] or "",
                "firstLine": r["first_line"] or "",
            }
            for r in rows
        ]

    def get_piece(self, piece_id: int) -> dict | None:
        rows = self._query(
            """
            SELECT p.id, p.piece_key, p.title, p.disambiguation, p.stage, p.genre, p.dynasty,
                   p.first_line, p.content, p.translation, p.is_excerpt, p.excerpt_scope, p.version_note,
                   a.name AS author, a.kind AS author_kind, a.dynasty AS author_dynasty,
                   a.alias AS author_alias, a.bio AS author_bio,
                   a.representative_works AS author_works
            FROM pieces p LEFT JOIN authors a ON a.id = p.author_id
            WHERE p.id = ?
            """,
            (piece_id,),
        )
        if not rows:
            return None
        r = rows[0]
        return {
            "id": r["id"],
            "pieceKey": r["piece_key"],
            "title": r["title"],
            "disambiguation": r["disambiguation"] or "",
            "stage": r["stage"],
            "genre": r["genre"] or "",
            "dynasty": r["dynasty"] or "",
            "firstLine": r["first_line"] or "",
            "content": r["content"],
            "translation": r["translation"],
            "isExcerpt": bool(r["is_excerpt"]),
            "excerptScope": r["excerpt_scope"] or "",
            # version_note 目前数据全空：接口保留字段，页面暂不展示
            "versionNote": r["version_note"] or "",
            "author": {
                "name": r["author"] or "",
                "kind": r["author_kind"] or "person",
                "dynasty": r["author_dynasty"] or "",
                # 典籍类（kind=classic）的 alias 是出处/简称；为空（如岑参、崔颢）时前端隐藏
                "alias": r["author_alias"] or "",
                "bio": r["author_bio"] or "",
                "representativeWorks": r["author_works"] or "",
            },
        }

    def valid_piece_keys(self) -> set[str]:
        return {r["piece_key"] for r in self._query("SELECT piece_key FROM pieces")}


POETRY: PoetryStore | None = None


# --------------------------------------------------------------------------
# 限流（按来源 IP 的简单滑动窗口，防公网脚本高频刷接口）
# --------------------------------------------------------------------------
class RateLimiter:
    """按来源 key 的滑动窗口限流；用有界 LRU 限制 key 数量，防伪造来源洪水撑爆内存。"""

    MAX_KEYS = 4096

    def __init__(self, limit: int, window_sec: int) -> None:
        self.limit = limit
        self.window_sec = window_sec
        self._hits: OrderedDict[str, deque] = OrderedDict()
        self._lock = threading.Lock()

    def allow(self, key: str) -> bool:
        now = time.monotonic()
        with self._lock:
            dq = self._hits.get(key)
            if dq is None:
                dq = deque()
                self._hits[key] = dq
            else:
                self._hits.move_to_end(key)
            cutoff = now - self.window_sec
            while dq and dq[0] < cutoff:
                dq.popleft()
            if len(dq) >= self.limit:
                return False
            dq.append(now)
            # 有界淘汰最久未使用的来源，保证字典不会随伪造 key 无界增长
            while len(self._hits) > self.MAX_KEYS:
                self._hits.popitem(last=False)
            return True


SYNC_LIMITER = RateLimiter(RATE_MAX_SYNC_PER_WINDOW, RATE_WINDOW_SEC)
SESSIONS_LIMITER = RateLimiter(int(os.environ.get("LULU_RATE_LIMIT_GET_PER_MIN", "60")), RATE_WINDOW_SEC)
# 古诗文只读内容接口：同一家庭多设备连续浏览，限流放宽于 sessions GET
POETRY_READ_LIMITER = RateLimiter(int(os.environ.get("LULU_RATE_LIMIT_POETRY_PER_MIN", "240")), RATE_WINDOW_SEC)


# --------------------------------------------------------------------------
# HTTP 层
# --------------------------------------------------------------------------
CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data:; font-src 'self'; connect-src 'self'; media-src 'self'; "
    "manifest-src 'self'; worker-src 'self'; frame-ancestors 'none'; "
    "base-uri 'none'; form-action 'self'"
)


class Handler(BaseHTTPRequestHandler):
    server_version = "lulu"
    sys_version = ""
    protocol_version = "HTTP/1.1"

    def setup(self) -> None:
        super().setup()
        self.connection.settimeout(REQUEST_TIMEOUT_SEC)

    def version_string(self) -> str:
        # 不暴露版本号，也避免 sys_version 为空时留下尾空格
        return self.server_version

    # ---- 日志与通用头 ----
    def log_message(self, fmt: str, *args) -> None:
        logger.info("%s - %s", self.client_address[0] if self.client_address else "-", fmt % args)

    def end_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        self.send_header("Content-Security-Policy", CSP)
        super().end_headers()

    # ---- 统一异常兜底：任何异常都回明确 HTTP 响应，不让客户端干等 ----
    def _safe(self, fn) -> None:
        try:
            fn()
        except HttpError as e:
            if e.close:
                self.close_connection = True
            try:
                self._send_json({"error": e.message}, e.status)
            except OSError:
                self.close_connection = True
        except (BrokenPipeError, ConnectionResetError, socket.timeout, TimeoutError, ConnectionAbortedError):
            self.close_connection = True
        except Exception:
            logger.error("Unhandled error on %s %s\n%s", self.command, self.path, traceback.format_exc())
            self.close_connection = True
            try:
                self._send_json({"error": "internal server error"}, HTTPStatus.INTERNAL_SERVER_ERROR)
            except OSError:
                pass

    def _client_ip(self) -> str:
        # 只信 Cloudflare 与 nginx 显式传递的真实来源头，避免客户端随意伪造 XFF 绕过限流
        if TRUST_CF_HEADER:
            cf = self.headers.get("CF-Connecting-IP")
            if cf:
                return cf.strip()
        rip = self.headers.get("X-Real-IP")
        if rip:
            return rip.strip()
        return self.client_address[0] if self.client_address else "unknown"

    def _check_auth(self) -> None:
        if not API_KEY:
            return
        key = self.headers.get("X-Lulu-Key", "")
        if not hmac.compare_digest(key, API_KEY):
            raise HttpError(HTTPStatus.UNAUTHORIZED, "unauthorized")

    def _require_store(self) -> Store:
        if STORE is None:
            raise HttpError(HTTPStatus.SERVICE_UNAVAILABLE, "store not ready")
        return STORE

    def _require_poetry(self) -> PoetryStore:
        if POETRY is None:
            raise HttpError(HTTPStatus.SERVICE_UNAVAILABLE, "poetry store not ready")
        return POETRY

    # ---- 响应工具 ----
    def _send_json(self, obj, status: int = HTTPStatus.OK, extra_headers: dict | None = None) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        # 较大的 JSON（如全量会话列表）gzip 压缩，节省移动网络/弱服务器带宽
        if len(body) > 1024 and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            body = gzip.compress(body)
            self.send_header("Content-Encoding", "gzip")
            self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        if extra_headers:
            for k, v in extra_headers.items():
                self.send_header(k, v)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_json_poetry(self, obj, etag: str, status: int = HTTPStatus.OK) -> None:
        """只读内容接口专用：弱 ETag + 304 + private no-cache（含 API Key 时防共享缓存串数据）。
        注意：这些接口不返回每次变化的 serverTime，时钟校准由 /api/sync 与 progress 接口负责。"""
        cache = "private, no-cache"
        inm = self.headers.get("If-None-Match")
        if inm and etag in [x.strip() for x in inm.split(",")]:
            self.send_response(HTTPStatus.NOT_MODIFIED)
            self.send_header("ETag", etag)
            self.send_header("Cache-Control", cache)
            self.send_header("Vary", "Accept-Encoding")
            if self.close_connection:
                self.send_header("Connection", "close")
            self.end_headers()
            return
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        if len(body) > 1024 and "gzip" in (self.headers.get("Accept-Encoding") or ""):
            body = gzip.compress(body)
            self.send_header("Content-Encoding", "gzip")
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("ETag", etag)
        if self.close_connection:
            self.send_header("Connection", "close")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _send_file(self, path: Path, cache: str) -> None:
        try:
            st = path.stat()
            etag = '"%x-%x"' % (st.st_mtime_ns, st.st_size)
            inm = self.headers.get("If-None-Match")
            if inm and etag in [x.strip() for x in inm.split(",")]:
                self.send_response(HTTPStatus.NOT_MODIFIED)
                self.send_header("ETag", etag)
                self.send_header("Cache-Control", cache)
                if self.close_connection:
                    self.send_header("Connection", "close")
                self.end_headers()
                return
            data = path.read_bytes()
        except OSError:
            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)
            return
        ctype = MIME.get(path.suffix.lower(), "application/octet-stream")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.send_header("ETag", etag)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(data)

    def _read_body(self) -> bytes:
        raw_len = self.headers.get("Content-Length")
        if raw_len is None or raw_len.strip() == "":
            return b""
        s = raw_len.strip()
        if not CONTENT_LENGTH_RE.fullmatch(s):
            raise HttpError(HTTPStatus.BAD_REQUEST, "invalid Content-Length", close=True)
        length = int(s)
        if length > MAX_BODY:
            raise HttpError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "payload too large", close=True)
        if length == 0:
            return b""
        buf = bytearray()
        while len(buf) < length:
            chunk = self.rfile.read(length - len(buf))
            if not chunk:
                raise HttpError(HTTPStatus.BAD_REQUEST, "incomplete body", close=True)
            buf.extend(chunk)
        return bytes(buf)

    # ---- GET / HEAD ----
    def do_GET(self) -> None:
        self._safe(self._route_get)

    def do_HEAD(self) -> None:
        self._safe(self._route_get)

    def do_OPTIONS(self) -> None:
        # 不返回 Access-Control-Allow-Origin：同源策略天然拦截跨站预检请求
        self.send_response(HTTPStatus.NO_CONTENT)
        self.send_header("Allow", "GET, HEAD, POST, OPTIONS")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def _route_get(self) -> None:
        raw_path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if "\x00" in raw_path or "\\" in raw_path:
            raise HttpError(HTTPStatus.BAD_REQUEST, "bad path")
        path = raw_path

        if path == "/api/health":
            self._send_json(
                {"ok": True, "service": "lulu", "version": VERSION, "time": now_ms_of()}
            )
            return
        if path == "/api/sessions":
            self._check_auth()
            if not SESSIONS_LIMITER.allow(self._client_ip()):
                raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")
            store = self._require_store()
            self._send_json({"ok": True, "sessions": store.list_sessions()})
            return
        if path == "/api/poetry/stages":
            self._check_auth()
            if not POETRY_READ_LIMITER.allow(self._client_ip()):
                raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")
            poetry = self._require_poetry()
            etag = 'W/"%s-stages"' % poetry.etag_fingerprint()
            self._send_json_poetry({"ok": True, "stages": poetry.list_stages()}, etag)
            return
        if path == "/api/poetry/progress":
            self._check_auth()
            if not SYNC_LIMITER.allow(self._client_ip()):
                raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")
            store = self._require_store()
            self._send_json({"ok": True, "serverTime": now_ms_of(), "progress": store.list_progress()})
            return
        if path == "/api/poetry/pieces":
            self._check_auth()
            if not POETRY_READ_LIMITER.allow(self._client_ip()):
                raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")
            poetry = self._require_poetry()
            stage = (urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query).get("stage") or [""])[0]
            if stage not in STAGE_ORDER:
                raise HttpError(HTTPStatus.BAD_REQUEST, "stage must be one of 小学/初中/高中")
            # ETag 是 HTTP 头，只能 ASCII：对中文 stage 做 percent-encoding
            etag = 'W/"%s-pieces-%s"' % (poetry.etag_fingerprint(), urllib.parse.quote(stage, safe=""))
            self._send_json_poetry({"ok": True, "stage": stage, "pieces": poetry.list_pieces(stage)}, etag)
            return
        if path.startswith("/api/poetry/piece/"):
            self._check_auth()
            if not POETRY_READ_LIMITER.allow(self._client_ip()):
                raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")
            poetry = self._require_poetry()
            tail = path[len("/api/poetry/piece/"):]
            if not PIECE_ID_RE.fullmatch(tail):
                raise HttpError(HTTPStatus.BAD_REQUEST, "piece id must be an integer")
            piece = poetry.get_piece(int(tail))
            if piece is None:
                raise HttpError(HTTPStatus.NOT_FOUND, "piece not found")
            etag = 'W/"%s-piece-%d"' % (poetry.etag_fingerprint(), piece["id"])
            self._send_json_poetry({"ok": True, "piece": piece}, etag)
            return
        if path.startswith("/api/poetry/"):
            raise HttpError(HTTPStatus.NOT_FOUND, "not found")
        if path.startswith("/api/"):
            raise HttpError(HTTPStatus.NOT_FOUND, "not found")

        # 静态文件：拒绝路径穿越，且解析后必须位于 WEB_DIR 内
        parts = path.split("/")
        if ".." in parts:
            raise HttpError(HTTPStatus.BAD_REQUEST, "bad path")
        norm = posixpath.normpath(path)
        if norm.startswith(".."):
            raise HttpError(HTTPStatus.BAD_REQUEST, "bad path")
        rel = "/index.html" if norm == "/" else norm
        web_root = WEB_DIR.resolve()
        target = (web_root / rel.lstrip("/")).resolve()
        inside = target.is_relative_to(web_root)

        if not (inside and target.is_file()):
            # SPA 兜底：非资源路径回退到 index.html
            if "." not in posixpath.basename(rel) and inside:
                index = web_root / "index.html"
                if index.is_file():
                    self._send_file(index, "no-cache")
                    return
            raise HttpError(HTTPStatus.NOT_FOUND, "not found")

        if rel.startswith(IMMUTABLE_PREFIXES):
            cache = "public, max-age=31536000, immutable"
        elif rel in ("/sw.js", "/index.html", "/manifest.webmanifest", "/registerSW.js"):
            cache = "no-cache"
        else:
            cache = "public, max-age=3600"
        self._send_file(target, cache)

    # ---- POST ----
    def do_POST(self) -> None:
        self._safe(self._route_post)

    def _route_post(self) -> None:
        path = urllib.parse.unquote(urllib.parse.urlsplit(self.path).path)
        if path == "/api/test-reset":
            if not TEST_MODE:
                raise HttpError(HTTPStatus.NOT_FOUND, "not found")
            self._read_body()
            self._require_store().reset_all()
            self._send_json({"ok": True, "sessions": []})
            return

        if path == "/api/test-boom":
            if not TEST_MODE:
                raise HttpError(HTTPStatus.NOT_FOUND, "not found")
            self._read_body()
            raise RuntimeError("test-boom injected exception")

        if path == "/api/poetry/progress":
            # 与 /api/sync 相同的 CSRF 防护：强制 application/json
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            if ctype != "application/json":
                self.close_connection = True
                raise HttpError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json", close=True)
            if not SYNC_LIMITER.allow(self._client_ip()):
                raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")
            self._check_auth()
            body = self._read_body()
            try:
                payload = json.loads(body.decode("utf-8") or "{}")
            except (UnicodeDecodeError, json.JSONDecodeError):
                raise HttpError(HTTPStatus.BAD_REQUEST, "invalid json")
            items_raw = payload.get("items") if isinstance(payload, dict) else None
            if not isinstance(items_raw, list):
                raise HttpError(HTTPStatus.BAD_REQUEST, "items must be a list")
            if len(items_raw) > MAX_PROGRESS_ITEMS:
                raise HttpError(HTTPStatus.BAD_REQUEST, "too many progress items")

            now_ms = now_ms_of()
            items: list[dict] = []
            for raw in items_raw:
                # 结构错误（缺字段/类型错）→ 整批 400；单条 pieceKey 不存在 → 由 Store 跳过并回传 invalidIds
                if not isinstance(raw, dict):
                    raise HttpError(HTTPStatus.BAD_REQUEST, "invalid progress item")
                key = raw.get("pieceKey")
                if not isinstance(key, str) or not POETRY_KEY_RE.fullmatch(key):
                    raise HttpError(HTTPStatus.BAD_REQUEST, "invalid pieceKey")
                marked = raw.get("marked")
                # 注意 bool 是 int 子类：必须用 type() 严格校验
                if type(marked) is not int or marked not in (0, 1):
                    raise HttpError(HTTPStatus.BAD_REQUEST, "marked must be 0 or 1")
                updated = raw.get("updatedAt")
                if type(updated) is not int or updated < MIN_VALID_TS:
                    raise HttpError(HTTPStatus.BAD_REQUEST, "invalid updatedAt")
                device = raw.get("device")
                if device is not None and not isinstance(device, str):
                    raise HttpError(HTTPStatus.BAD_REQUEST, "invalid device")
                items.append({
                    "piece_key": key,
                    "marked": marked,
                    "updated_at": clamp_ts(updated, now_ms),
                    "device": device[:40] if isinstance(device, str) else None,
                })

            poetry = self._require_poetry()
            valid_keys = poetry.valid_piece_keys()
            store = self._require_store()
            result = store.apply_progress(items, valid_keys)
            self._send_json({
                "ok": True,
                "serverTime": now_ms_of(),
                "result": result,
                "progress": store.list_progress(),
            })
            return

        if path != "/api/sync":
            self.close_connection = True
            raise HttpError(HTTPStatus.NOT_FOUND, "not found", close=True)

        # 强制 application/json：跨站表单/text/plain 无法触发同步写入（CSRF 防护）
        ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        if ctype != "application/json":
            self.close_connection = True
            raise HttpError(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "Content-Type must be application/json", close=True)

        if not SYNC_LIMITER.allow(self._client_ip()):
            raise HttpError(HTTPStatus.TOO_MANY_REQUESTS, "rate limit exceeded")

        self._check_auth()
        body = self._read_body()
        try:
            payload = json.loads(body.decode("utf-8") or "{}")
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise HttpError(HTTPStatus.BAD_REQUEST, "invalid json")
        ops = payload.get("ops", []) if isinstance(payload, dict) else None
        if not isinstance(ops, list):
            raise HttpError(HTTPStatus.BAD_REQUEST, "ops must be a list")
        if len(ops) > MAX_OPS:
            raise HttpError(HTTPStatus.BAD_REQUEST, "too many ops")
        delete_count = sum(1 for o in ops if isinstance(o, dict) and (o.get("op") or o.get("type")) == "delete")
        if delete_count > MAX_DELETES_PER_BATCH:
            raise HttpError(HTTPStatus.BAD_REQUEST, "too many delete ops in one batch")

        store = self._require_store()
        result = store.apply_ops(ops)
        self._send_json(
            {
                "ok": True,
                "serverTime": now_ms_of(),
                "result": result,
                "sessions": store.list_sessions(),
                "deletedIds": store.list_tombstone_ids(),
            }
        )

    # ---- 其他方法 ----
    def _method_not_allowed(self) -> None:
        # 有未读 body 时直接关闭连接，避免破坏 keep-alive 流
        self.close_connection = True
        self._send_json({"error": "method not allowed"}, HTTPStatus.METHOD_NOT_ALLOWED)

    def do_PUT(self) -> None:
        self._safe(self._method_not_allowed)

    def do_PATCH(self) -> None:
        self._safe(self._method_not_allowed)

    def do_DELETE(self) -> None:
        self._safe(self._method_not_allowed)


class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = True
    request_queue_size = 64
    _slots = threading.BoundedSemaphore(MAX_CONCURRENT_THREADS)

    def process_request(self, request, client_address) -> None:
        if not self._slots.acquire(blocking=False):
            # 并发已满：回明确 503 再关闭，便于客户端退避（而非静默重置连接）
            try:
                request.sendall(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
            except OSError:
                pass
            request.close()
            return
        try:
            super().process_request(request, client_address)
        except Exception:
            self._slots.release()
            raise

    def process_request_thread(self, request, client_address) -> None:
        try:
            super().process_request_thread(request, client_address)
        finally:
            self._slots.release()


def _setup_logging() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    log_path = Path(os.environ.get("LULU_LOG_FILE", str(DATA_DIR / "lulu.log")))
    log_path.parent.mkdir(parents=True, exist_ok=True)
    handler = RotatingFileHandler(str(log_path), maxBytes=5 * 1024 * 1024, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logger.addHandler(handler)
    logger.setLevel(logging.INFO)
    logger.propagate = False


def main() -> None:
    global STORE, POETRY
    _setup_logging()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    STORE = Store(DB_PATH)
    POETRY = PoetryStore(POETRY_DB_PATH)
    srv = Server((HOST, PORT), Handler)

    def _on_signal(signum, frame):
        threading.Thread(target=srv.shutdown, daemon=True).start()

    signal.signal(signal.SIGTERM, _on_signal)
    signal.signal(signal.SIGINT, _on_signal)

    logger.info("[lulu] v%s listening on http://%s:%s (db=%s, poetry_db=%s, api_key=%s)",
                VERSION, HOST, PORT, DB_PATH, POETRY_DB_PATH, "on" if API_KEY else "off")
    try:
        srv.serve_forever()
    finally:
        srv.server_close()
        STORE.close()
        POETRY.close()
        logger.info("[lulu] server shut down cleanly")


if __name__ == "__main__":
    main()
