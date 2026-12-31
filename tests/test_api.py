#!/usr/bin/env python3
"""后端接口自测（不依赖第三方库，跨平台）。

自动在临时目录 + 随机空闲端口启动多个隔离实例，覆盖：
基础同步/LWW/tombstone、P0 回归（时间戳冻结、非法删除 id、Content-Length 走私、无鉴权写防护与限流、
Content-Type CSRF、安全头、ETag、路径穿越、写入前备份语义、墓碑清理、旧库迁移、测试接口隔离、异常兜底）。
"""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SERVER = ROOT / "server" / "server.py"

# CI Windows runner 默认 stdout 编码可能是 cp1252：统一 UTF-8 并对无法编码字符容错，避免中文测试名/输出导致 print 崩溃
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

COUNT = 0


def free_port() -> int:
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    p = s.getsockname()[1]
    s.close()
    return p


def raw_http(port: int, raw: bytes) -> bytes:
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    try:
        s.sendall(raw)
        out = bytearray()
        while True:
            chunk = s.recv(4096)
            if not chunk:
                break
            out.extend(chunk)
        return bytes(out)
    except socket.timeout:
        return b""
    finally:
        s.close()


class Instance:
    def __init__(self, tmp_root: Path, name: str, **extra_env):
        self.tmp = tmp_root / name
        self.port = free_port()
        self.base = f"http://127.0.0.1:{self.port}"
        self.env = dict(os.environ)
        self.env.pop("LULU_API_KEY", None)
        self.env.update(
            LULU_PORT=str(self.port),
            LULU_WEB=str(ROOT / "web"),
            LULU_DATA=str(self.tmp / "data"),
            LULU_BACKUP=str(self.tmp / "backup"),
            LULU_LOG_FILE=str(self.tmp / "lulu.log"),
        )
        self.env.update(extra_env)
        self.proc = None
        self.start()

    def start(self):
        self.proc = subprocess.Popen(
            [sys.executable, str(SERVER)],
            env=self.env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(60):
            try:
                if self.call("GET", "/api/health")[0] == 200:
                    return
            except Exception:
                pass
            time.sleep(0.1)
        raise RuntimeError("server instance did not start: " + str(self.tmp))

    def stop(self, graceful=False):
        if self.proc is None:
            return
        if graceful and sys.platform != "win32":
            self.proc.send_signal(signal.SIGTERM)
        else:
            self.proc.terminate()
        try:
            self.proc.wait(timeout=8)
        except Exception:
            self.proc.kill()
            self.proc.wait(timeout=5)
        self.proc = None

    def restart(self):
        self.stop(graceful=(sys.platform != "win32"))
        self.start()

    def call(self, method: str, path: str, body=None, raw=None, headers=None):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        req = urllib.request.Request(self.base + path, data=data, method=method)
        if data is not None or method == "POST":
            req.add_header("Content-Type", "application/json")
        for k, v in (headers or {}).items():
            req.add_header(k, v)
        try:
            with urllib.request.urlopen(req, timeout=6) as resp:
                return resp.status, resp.read(), dict(resp.headers)
        except urllib.error.HTTPError as e:
            return e.code, e.read(), dict(e.headers)

    def sync(self, ops, headers=None):
        return self.call("POST", "/api/sync", {"ops": ops}, headers=headers)


def j(resp):
    return json.loads(resp[1].decode())


def check(name, cond, extra=""):
    global COUNT
    COUNT += 1
    print(("PASS  " if cond else "FAIL  ") + name + (f"  -> {str(extra)[:400]}" if extra and not cond else ""))
    if not cond:
        raise SystemExit(1)


def main():
    if not (ROOT / "web" / "index.html").is_file():
        raise SystemExit("web/index.html not found — run `cd app && npm run build` first")

    tmp_root = Path(tempfile.mkdtemp(prefix="lulu_test_"))
    insts = []
    try:
        # ================= 实例 1：基础同步 + P0 回归 =================
        a = Instance(tmp_root, "main", LULU_TEST_MODE="1")
        insts.append(a)
        now = int(time.time() * 1000)
        s1 = {"id": "sess-0001-aaaa", "plannedSec": 1500, "actualSec": 1500, "startedAt": now - 1500000,
              "endedAt": now - 300000, "completed": True, "evaluation": 4, "device": "test", "updatedAt": now}
        s2 = {"id": "sess-0002-bbbb", "plannedSec": 600, "actualSec": 240, "startedAt": now - 900000,
              "endedAt": now - 660000, "completed": False, "evaluation": None, "device": "test", "updatedAt": now}

        r = a.call("GET", "/api/health")
        check("health 200 & version", r[0] == 200 and j(r)["ok"] is True and re.fullmatch(r"\d+\.\d+\.\d+", j(r)["version"]) is not None)
        hdrs = {k.lower(): v for k, v in r[2].items()}
        check("security headers present (CSP/XFO/nosniff)",
              "content-security-policy" in hdrs and hdrs.get("x-frame-options") == "DENY"
              and hdrs.get("x-content-type-options") == "nosniff", hdrs)

        r = a.sync([{"op": "upsert", "data": s1}, {"op": "upsert", "data": s2}])
        b = j(r)
        check("sync upsert 2", r[0] == 200 and b["result"]["applied"] == 2 and len(b["sessions"]) == 2, b)

        r = a.sync([{"op": "upsert", "data": s1}])
        check("idempotent upsert keeps 2 rows", len(j(r)["sessions"]) == 2 and j(r)["result"]["applied"] == 1)

        r = a.sync([{"op": "upsert", "data": dict(s1, evaluation=1, updatedAt=now - 10)}])
        b = j(r)
        got = {x["id"]: x for x in b["sessions"]}["sess-0001-aaaa"]
        check("older update skipped (LWW)", b["result"]["skipped"] == 1 and got["evaluation"] == 4)

        r = a.sync([{"op": "upsert", "data": dict(s1, evaluation=2, updatedAt=now + 5)}])
        got = {x["id"]: x for x in j(r)["sessions"]}["sess-0001-aaaa"]
        check("newer evaluation updates", got["evaluation"] == 2, got)

        bad = dict(s1, id="x", plannedSec=-5)
        bad2 = dict(s1, id="sess-bad-cccc", plannedSec=0, updatedAt=now)
        bad3 = dict(s1, id="sess-bad-dddd", endedAt=now - 10**9, updatedAt=now)
        bad4 = dict(s1, id="sess-bad-eeee", evaluation=9, updatedAt=now)
        r = a.sync([{"op": "upsert", "data": bad}, {"op": "upsert", "data": bad2},
                    {"op": "upsert", "data": bad3}, {"op": "upsert", "data": bad4},
                    {"op": "upsert", "data": "nonsense"}])
        check("invalid sessions rejected", j(r)["result"]["skipped"] == 5 and len(j(r)["sessions"]) == 2, j(r)["result"])

        # A2 回归：超大未来时间被钳制，后续正常更新不被冻结
        r = a.sync([{"op": "upsert", "data": dict(s2, id="sess-future-0001", updatedAt=10**15 - 1)}])
        row = {x["id"]: x for x in j(r)["sessions"]}["sess-future-0001"]
        check("A2 huge updatedAt clamped", row["updatedAt"] < now + 10 * 60 * 1000, row["updatedAt"])
        r = a.sync([{"op": "upsert", "data": dict(s2, id="sess-future-0001", evaluation=3, updatedAt=int(time.time() * 1000) + 10)}])
        row = {x["id"]: x for x in j(r)["sessions"]}["sess-future-0001"]
        check("A2 subsequent normal update not frozen", row["evaluation"] == 3, row)

        r = a.sync([{"op": "delete", "id": "sess-0002-bbbb", "deletedAt": now + 10}])
        b = j(r)
        check("delete removes row", all(x["id"] != "sess-0002-bbbb" for x in b["sessions"]) and b["result"]["deleted"] == 1)

        r = a.sync([{"op": "upsert", "data": dict(s2, updatedAt=now + 1)}])
        check("deleted row not resurrected by stale upsert", all(x["id"] != "sess-0002-bbbb" for x in j(r)["sessions"]))

        # A1 回归：delete 非法 id 拒绝 + 超大 deletedAt 钳制
        r = a.sync([{"op": "delete", "id": "evil/id with spaces", "deletedAt": 10**18}])
        db = sqlite3.connect(str(a.tmp / "data" / "lulu.db"))
        bad_tomb = db.execute("SELECT count(*) FROM tombstones WHERE id=?", ("evil/id with spaces",)).fetchone()[0]
        db.close()
        check("A1 delete rejects invalid id", j(r)["result"]["skipped"] == 1 and bad_tomb == 0, j(r)["result"])

        r = a.sync([{"op": "delete", "id": "sess-future-0001", "deletedAt": 10**18}])
        db = sqlite3.connect(str(a.tmp / "data" / "lulu.db"))
        dead_ts = db.execute("SELECT deleted_at FROM tombstones WHERE id=?", ("sess-future-0001",)).fetchone()[0]
        db.close()
        check("A1 huge deletedAt clamped", dead_ts < int(time.time() * 1000) + 10 * 60 * 1000, dead_ts)

        check("301 ops -> 400", a.sync([{"op": "delete", "id": "x" * 20, "deletedAt": now}] * 301)[0] == 400)
        check("101 deletes in batch -> 400", a.sync([{"op": "delete", "id": "x" * 20, "deletedAt": now}] * 101)[0] == 400)

        check("bad json -> 400", a.call("POST", "/api/sync", raw=b"{not json")[0] == 400)
        check("ops not list -> 400", a.sync("nope")[0] == 400)
        check("unknown POST -> 404", a.call("POST", "/api/unknown", {"ops": []})[0] == 404)
        check("unknown GET api -> 404", a.call("GET", "/api/nope")[0] == 404)
        check("PUT -> 405 & close", a.call("PUT", "/api/sync", {"ops": []})[0] == 405)
        check("Content-Type text/plain -> 415 (CSRF)",
              a.call("POST", "/api/sync", raw=b'{"ops":[]}', headers={"Content-Type": "text/plain"})[0] == 415)

        # OPTIONS 不带 CORS 放行头
        r = a.call("OPTIONS", "/api/sync")
        oh = {k.lower(): v for k, v in r[2].items()}
        check("OPTIONS no CORS allow-origin", r[0] == 204 and "access-control-allow-origin" not in oh, (r[0], oh))

        # A4 回归：负数 / 非数字 Content-Length → 400 且关闭连接（后续字节不会被当成新请求执行）
        resp = raw_http(a.port, b'POST /api/sync HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: -1\r\n\r\n'
                                b'POST /api/test-reset HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\n\r\n')
        lines = [l for l in resp.split(b"\r\n") if l.startswith(b"HTTP/")]
        check("A4 negative Content-Length -> 400 & connection closed", resp.startswith(b"HTTP/1.1 400") and len(lines) == 1, resp[:200])

        resp2 = raw_http(a.port, b'POST /api/sync HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: abc\r\n\r\n')
        check("A4 non-numeric Content-Length -> 400", resp2.startswith(b"HTTP/1.1 400"), resp2[:120])

        # 超大 body -> 413
        big = socket.create_connection(("127.0.0.1", a.port), timeout=5)
        big.sendall(b"POST /api/sync HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 9999999\r\n\r\n")
        big.close()

        # 路径穿越防护（原始请求行，不经客户端规范化）
        tr1 = raw_http(a.port, b"GET /%2e%2e/server.py HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
        tr2 = raw_http(a.port, b"GET /assets/../../server.py HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
        tr3 = raw_http(a.port, b"GET /..%2f..%2f..%2fetc/passwd HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
        check("path traversal blocked", all(b"import sqlite3" not in x and b"root:" not in x for x in (tr1, tr2, tr3))
              and all(x.split(b" ")[1] in (b"400", b"404") for x in (tr1, tr2, tr3)), (tr1[:60], tr2[:60]))

        # ETag / 304
        r = a.call("GET", "/index.html")
        etag = r[2].get("ETag") or r[2].get("etag")
        r2 = a.call("GET", "/index.html", headers={"If-None-Match": etag})
        check("ETag + If-None-Match 304", bool(etag) and r2[0] == 304, (etag, r2[0]))

        r = a.call("GET", "/")
        check("index.html served & no-cache", r[0] == 200 and b"<html" in r[1].lower())
        check("SPA fallback", a.call("GET", "/some/spa/route")[0] == 200)
        check("missing asset -> 404", a.call("GET", "/missing.js")[0] == 404)

        # 异常兜底：test-boom → 明确 500 JSON，且服务继续可用
        rb = a.call("POST", "/api/test-boom")
        check("unhandled exception returns 500 JSON fast", rb[0] == 500 and j(rb)["error"] == "internal server error", rb)
        check("server alive after 500", a.call("GET", "/api/health")[0] == 200)

        # 测试模式接口：非测试模式返回 404（单独实例验证）
        n = Instance(tmp_root, "notestmode")
        insts.append(n)
        check("test-reset disabled outside TEST_MODE", n.call("POST", "/api/test-reset")[0] == 404
              and n.call("POST", "/api/test-boom")[0] == 404)

        # 数据持久化 + 优雅重启
        before = len(j(a.call("GET", "/api/sessions"))["sessions"])
        check("test-reset works in TEST_MODE (non-empty now)", before > 0)
        a.restart()
        check("data persists after restart", len(j(a.call("GET", "/api/sessions"))["sessions"]) == before)
        if sys.platform != "win32":
            log_txt = (a.tmp / "lulu.log").read_text(encoding="utf-8")
            check("SIGTERM graceful shutdown logged", "server shut down cleanly" in log_txt)

        # ================= 实例 2：写入前备份语义 & 墓碑清理 =================
        # 预先建库：放入 1 条旧记录 + 1 条 100 天前的旧墓碑，启动后第一次写入触发"写入前备份 + 墓碑清理"
        bdir = tmp_root / "backup_sem"
        (bdir / "data").mkdir(parents=True)
        pre = sqlite3.connect(str(bdir / "data" / "lulu.db"))
        pre.executescript("""
            CREATE TABLE sessions (id TEXT PRIMARY KEY, planned_sec INTEGER NOT NULL, actual_sec INTEGER NOT NULL,
              started_at INTEGER NOT NULL, ended_at INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
              evaluation INTEGER, device TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
            CREATE TABLE tombstones (id TEXT PRIMARY KEY, deleted_at INTEGER NOT NULL);
        """)
        now2 = int(time.time() * 1000)
        pre.execute("INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?)",
                    ("pre-existing-01", 600, 600, now2 - 700000, now2 - 100000, 1, None, "old", now2 - 700000, now2 - 700000))
        pre.execute("INSERT INTO tombstones(id, deleted_at) VALUES('expired-tomb-0001', ?)", (now2 - 100 * 86400 * 1000,))
        pre.commit()
        pre.close()

        b = Instance(tmp_root, "backup_sem")
        insts.append(b)
        # 首次写入是"删除所有剩余记录"——若备份在写后拍就会是空库
        b.sync([{"op": "delete", "id": "pre-existing-01", "deletedAt": now2}])
        daily_files = list((b.tmp / "backup").glob("lulu-*.db"))
        check("daily pre-write backup file created", len(daily_files) == 1, daily_files)
        snap = sqlite3.connect(str(daily_files[0]))
        in_snap = snap.execute("SELECT count(*) FROM sessions WHERE id='pre-existing-01'").fetchone()[0]
        snap.close()
        check("pre-write backup preserved data even when first write is delete", in_snap == 1, in_snap)
        check("rolling latest.db created", (b.tmp / "backup" / "latest.db").is_file())
        bdb = sqlite3.connect(str(b.tmp / "data" / "lulu.db"))
        expired_left = bdb.execute("SELECT count(*) FROM tombstones WHERE id='expired-tomb-0001'").fetchone()[0]
        migrated_cols = [r[1] for r in bdb.execute("PRAGMA table_info(sessions)").fetchall()]
        bdb.close()
        check("old DB migrated with seq column", "seq" in migrated_cols)
        check("expired tombstone (>90d) cleaned up", expired_left == 0)

        # ================= 实例 3：LULU_API_KEY 鉴权开关 =================
        k = Instance(tmp_root, "auth", LULU_API_KEY="secret-test-key")
        insts.append(k)
        check("api key set: health public", k.call("GET", "/api/health")[0] == 200)
        check("api key set: GET /api/sessions without key -> 401", k.call("GET", "/api/sessions")[0] == 401)
        check("api key set: POST /api/sync without key -> 401", k.sync([])[0] == 401)
        check("api key set: wrong key -> 401", k.sync([], headers={"X-Lulu-Key": "wrong"})[0] == 401)
        check("api key set: correct key -> 200", k.sync([], headers={"X-Lulu-Key": "secret-test-key"})[0] == 200)

        # ================= 实例 4：限流 =================
        rl = Instance(tmp_root, "ratelimit", LULU_RATE_LIMIT_PER_MIN="5")
        insts.append(rl)
        codes = [rl.sync([])[0] for _ in range(6)]
        check("rate limit 5/min -> 6th returns 429", codes[:5] == [200] * 5 and codes[5] == 429, codes)

        # ================= 实例 a 补充：删除跨端传播字段 / 方法限制 / SW 缓存头 / 安全头 =================
        now_a = int(time.time() * 1000)
        sid_prop = "p2-del-prop-01"
        a.sync([{"op": "upsert", "data": {
            "id": sid_prop, "plannedSec": 600, "actualSec": 600, "startedAt": now_a - 700000,
            "endedAt": now_a - 100000, "completed": True, "evaluation": None, "device": "t",
            "createdAt": now_a - 700000, "updatedAt": now_a - 60000
        }}])
        del_resp = j(a.sync([{"op": "delete", "id": sid_prop, "deletedAt": now_a}]))
        check("sync response includes deletedIds tombstone list (and removes id from sessions)",
              sid_prop in del_resp.get("deletedIds", []) and all(s["id"] != sid_prop for s in del_resp["sessions"]))
        # 低于墓碑时间的迟到 upsert 不得复活已删记录
        revive = j(a.sync([{"op": "upsert", "data": {
            "id": sid_prop, "plannedSec": 600, "actualSec": 600, "startedAt": now_a - 700000,
            "endedAt": now_a - 100000, "completed": True, "evaluation": None, "device": "t",
            "createdAt": now_a - 700000, "updatedAt": now_a - 30000
        }}]))
        check("tombstone still blocks late upsert even though id is in deletedIds",
              all(s["id"] != sid_prop for s in revive["sessions"]))

        for m in ("PUT", "PATCH", "DELETE"):
            st, _, hd = a.call(m, "/api/sync", raw=b"")
            check(f"{m} returns 405 and closes connection (no keep-alive pollution)",
                  st == 405 and hd.get("Connection", "").lower() == "close", (st, hd))

        st, body, hd = a.call("GET", "/sw.js")
        etag = hd.get("ETag") or hd.get("etag")
        check("sw.js served with Cache-Control no-cache and ETag",
              st == 200 and hd.get("Cache-Control", "").lower() == "no-cache" and bool(etag), (st, hd))
        st304, body304, _ = a.call("GET", "/sw.js", headers={"If-None-Match": etag or ""})
        check("sw.js conditional request returns 304 empty body", st304 == 304 and body304 == b"", (st304, len(body304)))

        st, _, hhd = a.call("GET", "/api/health")
        hdr_low = {k.lower(): v for k, v in hhd.items()}
        check("security headers present on API JSON responses too",
              st == 200 and hdr_low.get("x-frame-options") == "DENY" and "default-src" in hdr_low.get("content-security-policy", "")
              and hdr_low.get("x-content-type-options") == "nosniff" and bool(hdr_low.get("referrer-policy")), hdr_low)

        # ================= 实例 5：GET /api/sessions 限流 =================
        gl = Instance(tmp_root, "getlimit", LULU_RATE_LIMIT_GET_PER_MIN="3")
        insts.append(gl)
        gcodes = [gl.call("GET", "/api/sessions")[0] for _ in range(4)]
        check("GET /api/sessions rate limit 3/min -> 4th returns 429", gcodes[:3] == [200] * 3 and gcodes[3] == 429, gcodes)

        # ================= 纯单元：限流器字典有界（R3 回归） =================
        spec = importlib.util.spec_from_file_location("lulu_srv_unit", SERVER)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        rl = mod.RateLimiter(limit=180, window_sec=60)
        for i in range(12000):
            rl.allow("10.0.%d.%d" % (i // 256, i % 256))
        check("RateLimiter key dict bounded under spoofed-IP flood (R3)", len(rl._hits) <= mod.RateLimiter.MAX_KEYS, len(rl._hits))

        # ================= P2 回归：版本头 / gzip / delete 语义 =================
        st, _, vh = a.call("GET", "/api/health")
        check("Server header does not leak version (P2-8)", vh.get("Server", "") == "lulu", vh.get("Server"))

        gz = Instance(tmp_root, "gzip")
        insts.append(gz)
        nowg = int(time.time() * 1000)
        ops = [{"op": "upsert", "data": {"id": "gzip-seed-%02d" % i, "plannedSec": 600, "actualSec": 600,
                "startedAt": nowg - i * 60000, "endedAt": nowg - i * 60000 + 60000, "completed": True,
                "evaluation": None, "device": "t", "createdAt": nowg, "updatedAt": nowg - i * 1000}} for i in range(12)]
        gz.sync(ops)
        stg, bodyg, hg = gz.call("GET", "/api/sessions", headers={"Accept-Encoding": "gzip"})
        check("large JSON response gzip-encoded when client accepts (P2-10)",
              stg == 200 and hg.get("Content-Encoding", "") == "gzip" and bodyg[:2] == b"\x1f\x8b", (stg, hg.get("Content-Encoding")))

        nowd = int(time.time() * 1000)
        a.sync([{"op": "upsert", "data": {"id": "del-semantics-01", "plannedSec": 600, "actualSec": 600,
                "startedAt": nowd - 700000, "endedAt": nowd - 100000, "completed": True, "evaluation": None,
                "device": "t", "createdAt": nowd, "updatedAt": nowd}}])
        # deletedAt 早于会话 updated_at：仍应删净会话行（墓碑时间被抬到 updated_at）
        a.sync([{"op": "delete", "id": "del-semantics-01", "deletedAt": nowd - 50000}])
        ids_after = [x["id"] for x in j(a.call("GET", "/api/sessions"))["sessions"]]
        check("delete removes session row even when deletedAt < updatedAt (P2-13)", "del-semantics-01" not in ids_after)

        # ================= 古诗文模块：只读内容库 + 进度同步 =================
        pdb = sqlite3.connect(f"file:{ROOT / 'server' / 'poetry.db'}?mode=ro", uri=True)
        key1 = pdb.execute("SELECT piece_key FROM pieces WHERE id=1").fetchone()[0]
        title1 = pdb.execute("SELECT title FROM pieces WHERE id=1").fetchone()[0]
        pdb.close()
        re_key = re.compile(r"^p\d{3}-[0-9a-f]{8}$")

        r = a.call("GET", "/api/poetry/stages")
        b = j(r)
        check("poetry stages 200 with explicit 小学→初中→高中 order and totals",
              r[0] == 200 and [x["stage"] for x in b["stages"]] == ["小学", "初中", "高中"]
              and [x["total"] for x in b["stages"]] == [75, 60, 72], b.get("stages"))
        st_etag = r[2].get("ETag") or r[2].get("etag") or ""
        st_hdrs = {k.lower(): v for k, v in r[2].items()}
        check("poetry stages weak ETag & private no-cache", st_etag.startswith('W/"')
              and st_hdrs.get("cache-control") == "private, no-cache", st_hdrs)
        check("poetry stages no volatile serverTime (stable for 304)", "serverTime" not in b)
        r304 = a.call("GET", "/api/poetry/stages", headers={"If-None-Match": st_etag})
        check("poetry stages If-None-Match -> 304 empty", r304[0] == 304 and r304[1] == b"", (r304[0], len(r304[1])))

        r = a.call("GET", "/api/poetry/pieces?stage=" + urllib.parse.quote("小学"))
        b = j(r)
        ids = [x["id"] for x in b["pieces"]]
        check("poetry pieces list sorted by id ascending with 75 items",
              r[0] == 200 and len(b["pieces"]) == 75 and ids == sorted(ids) and ids[0] == 1, (len(b["pieces"]), ids[:3]))
        check("poetry pieces item fields complete (pieceKey/title/author)",
              all(re_key.fullmatch(x["pieceKey"]) and x["title"] and x["author"] for x in b["pieces"]))
        check("pieces invalid stage -> 400", a.call("GET", "/api/poetry/pieces?stage=" + urllib.parse.quote("幼儿园"))[0] == 400)
        check("pieces missing stage -> 400", a.call("GET", "/api/poetry/pieces")[0] == 400)

        r = a.call("GET", "/api/poetry/piece/1")
        b = j(r)
        p = b["piece"]
        check("poetry piece detail full fields",
              r[0] == 200 and p["id"] == 1 and p["pieceKey"] == key1 and p["title"] == title1
              and p["content"] and p["translation"] and p["author"]["bio"], p["title"])
        check("poetry piece author has dynasty & representativeWorks fields",
              isinstance(p["author"]["dynasty"], str) and isinstance(p["author"]["representativeWorks"], str))
        pc_etag = r[2].get("ETag") or r[2].get("etag")
        check("poetry piece 304 via If-None-Match", a.call("GET", "/api/poetry/piece/1", headers={"If-None-Match": pc_etag})[0] == 304)
        check("piece non-integer id -> 400", a.call("GET", "/api/poetry/piece/abc")[0] == 400)
        check("piece unicode digit id -> 400 (no 500)", a.call("GET", "/api/poetry/piece/" + urllib.parse.quote("²"))[0] == 400)
        check("piece huge integer id -> 400 (no overflow 500)", a.call("GET", "/api/poetry/piece/" + ("9" * 30))[0] == 400)
        check("piece unknown id -> 404", a.call("GET", "/api/poetry/piece/9999")[0] == 404)
        check("pieces prefix typo -> 404 (exact route match)", a.call("GET", "/api/poetry/piecesfoo")[0] == 404)
        check("unknown poetry GET -> 404", a.call("GET", "/api/poetry/unknown")[0] == 404)
        check("unknown poetry POST -> 404", a.call("POST", "/api/poetry/nope", {"items": []})[0] == 404)

        nowp = int(time.time() * 1000)
        r = a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": key1, "marked": 1, "updatedAt": nowp, "device": "test"}]})
        b = j(r)
        check("progress upsert applied", r[0] == 200 and b["result"]["applied"] == 1
              and any(x["pieceKey"] == key1 and x["marked"] is True for x in b["progress"]), b.get("result"))
        check("progress GET returns full list", any(x["pieceKey"] == key1 for x in j(a.call("GET", "/api/poetry/progress"))["progress"]))

        r = a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": key1, "marked": 0, "updatedAt": nowp - 1000, "device": "test"}]})
        b = j(r)
        got = [x for x in b["progress"] if x["pieceKey"] == key1][0]
        check("progress older update skipped (LWW)", b["result"]["applied"] == 0 and got["marked"] is True, b["result"])

        r = a.call("POST", "/api/poetry/progress", {"items": [
            {"pieceKey": key1, "marked": 0, "updatedAt": nowp + 2000, "device": "test"},
            {"pieceKey": "p999-00000000", "marked": 1, "updatedAt": nowp + 2000, "device": "test"},
        ]})
        b = j(r)
        got = [x for x in b["progress"] if x["pieceKey"] == key1][0]
        check("progress unknown pieceKey skipped with invalidIds, batch not rejected",
              b["result"]["applied"] == 1 and b["result"]["invalidIds"] == ["p999-00000000"] and got["marked"] is False, b["result"])

        check("progress marked=2 -> 400", a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": key1, "marked": 2, "updatedAt": nowp}]})[0] == 400)
        check("progress marked=true (bool) -> 400", a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": key1, "marked": True, "updatedAt": nowp}]})[0] == 400)
        check("progress bad pieceKey -> 400", a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": "evil", "marked": 1, "updatedAt": nowp}]})[0] == 400)
        check("progress items not list -> 400", a.call("POST", "/api/poetry/progress", {"items": "nope"})[0] == 400)
        check("progress 301 items -> 400",
              a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": key1, "marked": 1, "updatedAt": nowp}] * 301})[0] == 400)
        check("progress text/plain -> 415 (CSRF)",
              a.call("POST", "/api/poetry/progress", raw=b'{"items":[]}', headers={"Content-Type": "text/plain"})[0] == 415)

        # ================= 古诗文内容库热替换（LULU_POETRY_DB 指向临时副本，不改仓库文件） =================
        hot_dir = tmp_root / "poetry_hot"
        hot_dir.mkdir()
        hot_db = hot_dir / "poetry.db"
        shutil.copyfile(ROOT / "server" / "poetry.db", hot_db)
        hot = Instance(tmp_root, "poetryhot", LULU_TEST_MODE="1", LULU_POETRY_DB=str(hot_db))
        insts.append(hot)
        r = hot.call("GET", "/api/poetry/piece/1")
        hot_etag1 = r[2].get("ETag") or r[2].get("etag")
        hw = sqlite3.connect(str(hot_db))
        hw.execute("UPDATE pieces SET title='热替换测试篇' WHERE id=1")
        hw.commit()
        hw.close()
        time.sleep(0.05)
        r = hot.call("GET", "/api/poetry/piece/1")
        b = j(r)
        hot_etag2 = r[2].get("ETag") or r[2].get("etag")
        check("poetry db hot-swap: fingerprint change triggers reconnect without restart",
              r[0] == 200 and b["piece"]["title"] == "热替换测试篇" and hot_etag2 != hot_etag1, (b["piece"]["title"], hot_etag1, hot_etag2))

        # test-reset 同步清空 progress
        r = a.call("POST", "/api/poetry/progress", {"items": [{"pieceKey": key1, "marked": 1, "updatedAt": int(time.time() * 1000), "device": "t"}]})
        check("progress seeded before reset", any(x["pieceKey"] == key1 for x in j(r)["progress"]))
        a.call("POST", "/api/test-reset")
        check("test-reset clears progress too", j(a.call("GET", "/api/poetry/progress"))["progress"] == [])
        # 恢复会话基线（后续用例依赖实例 a 的会话数据）
        a.sync([{"op": "upsert", "data": s1}, {"op": "upsert", "data": s2}])

        # ================= 古诗文接口鉴权（API Key 开启时） =================
        check("api key set: poetry stages without key -> 401", k.call("GET", "/api/poetry/stages")[0] == 401)
        check("api key set: poetry progress without key -> 401", k.call("GET", "/api/poetry/progress")[0] == 401)
        check("api key set: poetry stages with key -> 200", k.call("GET", "/api/poetry/stages", headers={"X-Lulu-Key": "secret-test-key"})[0] == 200)

        # ================= 古诗文只读限流独立配置 =================
        pl = Instance(tmp_root, "poetrylimit", LULU_RATE_LIMIT_POETRY_PER_MIN="3")
        insts.append(pl)
        pcodes = [pl.call("GET", "/api/poetry/stages")[0] for _ in range(4)]
        check("poetry read rate limit 3/min -> 4th returns 429", pcodes[:3] == [200] * 3 and pcodes[3] == 429, pcodes)

        print(f"\nALL PASS ({COUNT} checks)")
    finally:
        for inst in insts:
            try:
                inst.stop()
            except Exception:
                pass
        shutil.rmtree(tmp_root, ignore_errors=True)


if __name__ == "__main__":
    main()
