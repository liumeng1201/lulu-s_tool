#!/usr/bin/env python3
"""后端接口自测（不依赖第三方库）：起一个临时实例，跑一遍同步/校验/删除/静态托管。"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 12189
BASE = f"http://127.0.0.1:{PORT}"


def call(method: str, path: str, body=None, raw: bytes | None = None):
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            return resp.status, resp.read(), dict(resp.headers)
    except urllib.error.HTTPError as e:
        return e.code, e.read(), dict(e.headers)


def j(resp):
    return json.loads(resp[1].decode())


def check(name, cond, extra=""):
    print(("PASS  " if cond else "FAIL  ") + name + (f"  -> {extra}" if extra and not cond else ""))
    if not cond:
        raise SystemExit(1)


def main():
    tmp = Path(tempfile.mkdtemp(prefix="lulu_test_"))
    env = dict(os.environ)
    env.update(
        LULU_PORT=str(PORT),
        LULU_WEB=str(ROOT / "web"),
        LULU_DATA=str(tmp / "data"),
        LULU_BACKUP=str(tmp / "backup"),
    )
    proc = subprocess.Popen([sys.executable, str(ROOT / "server" / "server.py")], env=env,
                            stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    try:
        for _ in range(40):
            try:
                if call("GET", "/api/health")[0] == 200:
                    break
            except Exception:
                time.sleep(0.1)
        else:
            raise SystemExit("server did not start")

        now = int(time.time() * 1000)
        s1 = {"id": "sess-0001-aaaa", "plannedSec": 1500, "actualSec": 1500, "startedAt": now - 1500000,
              "endedAt": now - 300000, "completed": True, "evaluation": 4, "device": "test",
              "updatedAt": now}
        s2 = {"id": "sess-0002-bbbb", "plannedSec": 600, "actualSec": 240, "startedAt": now - 900000,
              "endedAt": now - 660000, "completed": False, "evaluation": None, "device": "test",
              "updatedAt": now}

        r = call("GET", "/api/health")
        check("health 200", r[0] == 200 and j(r)["ok"] is True)

        r = call("POST", "/api/sync", {"ops": [{"op": "upsert", "data": s1}, {"op": "upsert", "data": s2}]})
        b = j(r)
        check("sync upsert 2", r[0] == 200 and b["result"]["applied"] == 2 and len(b["sessions"]) == 2, b)

        r = call("POST", "/api/sync", {"ops": [{"op": "upsert", "data": s1}]})
        b = j(r)
        check("idempotent upsert keeps 2 rows", len(b["sessions"]) == 2 and b["result"]["applied"] == 1, b)

        stale = dict(s1, evaluation=1, updatedAt=now - 10)
        r = call("POST", "/api/sync", {"ops": [{"op": "upsert", "data": stale}]})
        b = j(r)
        got = {x["id"]: x for x in b["sessions"]}["sess-0001-aaaa"]
        check("older update skipped (LWW)", b["result"]["skipped"] == 1 and got["evaluation"] == 4, got)

        ev = dict(s1, evaluation=2, updatedAt=now + 5)
        r = call("POST", "/api/sync", {"ops": [{"op": "upsert", "data": ev}]})
        got = {x["id"]: x for x in j(r)["sessions"]}["sess-0001-aaaa"]
        check("newer evaluation updates", got["evaluation"] == 2, got)

        bad = dict(s1, id="x", plannedSec=-5)
        bad2 = dict(s1, id="sess-bad-cccc", plannedSec=0, updatedAt=now)
        bad3 = dict(s1, id="sess-bad-dddd", endedAt=now - 10**9, updatedAt=now)
        bad4 = dict(s1, id="sess-bad-eeee", evaluation=9, updatedAt=now)
        r = call("POST", "/api/sync", {"ops": [{"op": "upsert", "data": bad}, {"op": "upsert", "data": bad2},
                                               {"op": "upsert", "data": bad3}, {"op": "upsert", "data": bad4},
                                               {"op": "upsert", "data": "nonsense"}]})
        b = j(r)
        check("invalid sessions rejected", b["result"]["skipped"] == 5 and len(b["sessions"]) == 2, b["result"])

        r = call("POST", "/api/sync", {"ops": [{"op": "delete", "id": "sess-0002-bbbb", "deletedAt": now + 10}]})
        b = j(r)
        check("delete removes row", len(b["sessions"]) == 1 and b["result"]["deleted"] == 1, b)

        r = call("POST", "/api/sync", {"ops": [{"op": "upsert", "data": dict(s2, updatedAt=now + 1)}]})
        b = j(r)
        check("deleted row not resurrected by stale upsert", len(b["sessions"]) == 1, b)

        r = call("POST", "/api/sync", {"ops": []})
        check("empty sync returns list", r[0] == 200 and len(j(r)["sessions"]) == 1)

        r = call("POST", "/api/sync", raw=b"{not json")
        check("bad json -> 400", r[0] == 400)
        r = call("POST", "/api/sync", {"ops": "nope"})
        check("ops not list -> 400", r[0] == 400)
        r = call("POST", "/api/unknown", {"ops": []})
        check("unknown POST -> 404", r[0] == 404)
        r = call("GET", "/api/nope")
        check("unknown GET api -> 404", r[0] == 404)
        r = call("PUT", "/api/sync", {"ops": []})
        check("PUT -> 405", r[0] == 405)

        r = call("GET", "/api/sessions")
        check("GET /api/sessions", r[0] == 200 and len(j(r)["sessions"]) == 1)

        r = call("GET", "/")
        check("index.html served", r[0] == 200 and b"<html" in r[1].lower(), r[0])
        r = call("GET", "/some/spa/route")
        check("SPA fallback to index", r[0] == 200 and b"<html" in r[1].lower(), r[0])
        r = call("GET", "/missing.js")
        check("missing asset -> 404", r[0] == 404)

        backups = list((tmp / "backup").glob("lulu-*.db"))
        check("daily backup created", len(backups) == 1, backups)

        # 持久化：重启后数据还在
        proc.terminate()
        proc.wait(timeout=5)
        proc = subprocess.Popen([sys.executable, str(ROOT / "server" / "server.py")], env=env,
                                stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        for _ in range(40):
            try:
                if call("GET", "/api/health")[0] == 200:
                    break
            except Exception:
                time.sleep(0.1)
        r = call("GET", "/api/sessions")
        check("data persists after restart", len(j(r)["sessions"]) == 1)
        print("\nALL PASS")
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=5)
        except Exception:
            proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
