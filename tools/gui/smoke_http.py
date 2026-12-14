# -*- coding: utf-8 -*-
"""G003 HTTP 冒烟：临时仓库 + 起一个测试 GUI + API 断言。

用法：
  python -X utf8 tools/gui/smoke_http.py
  python -X utf8 tools/gui/smoke_http.py --json
  python -X utf8 tools/gui/smoke_http.py --keep

不碰真实 data/、site/；默认结束删除临时仓库。
"""
from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
PY = sys.executable

from tools.gui.test_core import make_repo  # noqa: E402


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _free_port():
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]
    finally:
        s.close()


def _request(base, path, method="GET", body=None, token="", timeout=10):
    data = None
    headers = {}
    if body is not None:
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        headers["Content-Type"] = "application/json; charset=utf-8"
    if token:
        headers["X-GUI-Token"] = token
    req = urllib.request.Request(base + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            return {"status": r.status, "headers": dict(r.headers), "body": raw}
    except urllib.error.HTTPError as e:
        return {"status": e.code, "headers": dict(e.headers or {}), "body": e.read()}
    except Exception as e:
        return {"status": 0, "headers": {}, "body": str(e).encode("utf-8")}


def _json_body(resp):
    try:
        return json.loads((resp.get("body") or b"").decode("utf-8"))
    except Exception:
        return {}


def _wait(base, proc, timeout=15):
    end = time.time() + timeout
    last = ""
    while time.time() < end:
        if proc.poll() is not None:
            return False, "进程提前退出"
        r = _request(base, "/api/state", timeout=2)
        last = f"status={r['status']}"
        if r["status"] == 200:
            return True, ""
        time.sleep(0.15)
    return False, f"等待超时（{last}）"


def _token(base):
    r = _request(base, "/")
    html = (r.get("body") or b"").decode("utf-8", "replace")
    m = re.search(r'name="gui-token" content="([^"]+)"', html)
    if not m:
        m = re.search(r'content="([^"]+)"[^>]*name="gui-token"', html)
    return m.group(1) if m else ""


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python tools/gui/smoke_http.py")
    ap.add_argument("--json", action="store_true", help="紧凑 JSON")
    ap.add_argument("--keep", action="store_true", help="保留临时仓库，便于调试")
    args = ap.parse_args(argv)

    started = time.monotonic()
    proc = None
    tmp = None
    checks = []
    detail = ""

    def add(name, ok, info=""):
        checks.append({"name": name, "ok": bool(ok), "detail": info})
        return ok

    try:
        tmp = make_repo()
        site_src = ROOT / "site"
        if not site_src.exists():
            raise RuntimeError("缺少 site/，无法测试 /site/ 预览")
        shutil.copytree(site_src, tmp / "site")
        shutil.copy2(ROOT / "tools" / "check_site.py", tmp / "tools" / "check_site.py")
        subprocess.run(["git", "add", "-A"], cwd=tmp, check=True,
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        subprocess.run(["git", "commit", "-q", "-m", "smoke site"], cwd=tmp, check=True,
                       stdout=subprocess.PIPE, stderr=subprocess.STDOUT)

        port = _free_port()
        base = f"http://127.0.0.1:{port}"
        proc = subprocess.Popen(
            [PY, "-X", "utf8", "tools/gui/app.py", "--root", str(tmp),
             "--port", str(port), "--no-browser"],
            cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            text=True, encoding="utf-8", errors="replace",
        )
        ok, why = _wait(base, proc)
        if not ok:
            raise RuntimeError(why)
        token = _token(base)
        if not token:
            raise RuntimeError("无法从 / 读取 gui-token")

        state = _json_body(_request(base, "/api/state"))
        meta = state.get("meta") or {}
        # 快照 2026-12-14：365（源表 338 + 本地新增 27）/ 线网 48
        add("state 200 / 365 条", meta.get("total") == 365, f"total={meta.get('total')}")
        add("state health green", (meta.get("health") or {}).get("level") == "green",
            str((meta.get("health") or {}).get("level")))
        add("state networks 48", len(state.get("networks") or []) == 48,
            str(len(state.get("networks") or [])))

        site = _request(base, "/site/index.html")
        add("/site/index.html 200", site["status"] == 200, f"status={site['status']}")
        add("/site no-store", "no-store" in (site["headers"].get("Cache-Control") or ""),
            site["headers"].get("Cache-Control") or "")
        traversal = _request(base, "/site/%2e%2e/build.py")
        add("/site 越界 404", traversal["status"] == 404, f"status={traversal['status']}")

        before = _sha256(tmp / "site" / "data.js")
        preview = _json_body(_request(base, "/api/preview", "POST", {
            "action": "edit",
            "payload": {
                "net": "南京都市圈", "name": "1号线",
                "changes": {"车站数": "33"},
                "note": "smoke save-only",
            },
        }, token))
        add("preview 通过", bool(preview.get("ok")) and bool(preview.get("planHash")),
            str(preview.get("error") or ""))

        applied = _json_body(_request(base, "/api/apply", "POST", {
            "action": "edit",
            "payload": {
                "net": "南京都市圈", "name": "1号线",
                "changes": {"车站数": "33"},
                "note": "smoke save-only",
            },
            "planHash": preview.get("planHash", ""),
            "skipBuild": True,
        }, token))
        add("仅保存 buildSkipped", applied.get("buildSkipped") is True,
            str(applied.get("error") or ""))
        add("仅保存 pending", bool(applied.get("pendingRebuild")),
            json.dumps(applied.get("pendingRebuild"), ensure_ascii=False))
        after = _sha256(tmp / "site" / "data.js")
        add("仅保存不改 data.js", before == after, f"{before[:8]} -> {after[:8]}")

        state2 = _json_body(_request(base, "/api/state"))
        meta2 = state2.get("meta") or {}
        add("state pending", bool(meta2.get("pendingRebuild")))
        add("pending 健康黄", (meta2.get("health") or {}).get("level") == "yellow",
            str((meta2.get("health") or {}).get("level")))

        pub = _request(base, "/api/publish", "POST", {"message": "smoke"}, token)
        pub_body = _json_body(pub)
        add("pending 发布被拒", pub["status"] == 400 and pub_body.get("code") == "pending-rebuild",
            f"status={pub['status']} code={pub_body.get('code')}")

        rebuilt = _json_body(_request(base, "/api/pipeline", "POST", {}, token))
        add("重建成功", rebuilt.get("ok") is True, str(rebuilt.get("error") or ""))
        state3 = _json_body(_request(base, "/api/state"))
        meta3 = state3.get("meta") or {}
        add("重建清 pending", not meta3.get("pendingRebuild"))
        add("重建后健康绿", (meta3.get("health") or {}).get("level") == "green",
            str((meta3.get("health") or {}).get("level")))
        after2 = _sha256(tmp / "site" / "data.js")
        add("重建更新 data.js", after2 != before, f"{before[:8]} -> {after2[:8]}")

        rename_payload = {
            "action": "rename",
            "payload": {
                "net": "南京都市圈", "name": "1号线",
                "displayName": "1号线（冒烟改名）", "aliases": "老一号线",
                "note": "smoke rename", "sourceTitle": "本地测试",
                "sourceUrl": "https://example.invalid/smoke-rename",
            },
        }
        rp = _json_body(_request(base, "/api/preview", "POST", rename_payload, token))
        add("rename preview", bool(rp.get("ok")) and bool(rp.get("planHash")),
            str(rp.get("error") or ""))
        ra = _json_body(_request(base, "/api/apply", "POST", {
            **rename_payload, "planHash": rp.get("planHash", ""),
        }, token))
        add("rename apply", ra.get("ok") is True, str(ra.get("error") or ""))
        state4 = _json_body(_request(base, "/api/state"))
        line4 = next((x for x in (state4.get("lines") or [])
                      if x.get("slug") == "nkg-001"), {})
        add("rename state displayName", line4.get("displayName") == "1号线（冒烟改名）",
            str(line4.get("displayName")))
        site_text = (tmp / "site" / "data.js").read_text(encoding="utf-8")
        site_data = json.loads(site_text.split("window.METRO = ", 1)[1].strip().rstrip(";"))
        site_line = next(x for x in site_data["lines"] if x["slug"] == "nkg-001")
        add("rename site name", site_line.get("name") == "1号线（冒烟改名）",
            str(site_line.get("name")))
        add("rename site aliases", "1号线" in (site_line.get("aliases") or [])
            and "老一号线" in (site_line.get("aliases") or []),
            json.dumps(site_line.get("aliases"), ensure_ascii=False))
        add("rename keeps slug", site_line.get("slug") == "nkg-001", str(site_line.get("slug")))

        net_payload = {
            "action": "add-network",
            "payload": {
                "net": "测试线网", "city": "测试城", "cityCode": "8910", "citySlug": "tst",
                "note": "smoke network", "sourceTitle": "本地测试",
                "sourceUrl": "https://example.invalid/smoke-network",
            },
        }
        np = _json_body(_request(base, "/api/preview", "POST", net_payload, token))
        add("network preview", bool(np.get("ok")) and bool(np.get("planHash")),
            str(np.get("error") or ""))
        na = _json_body(_request(base, "/api/apply", "POST", {
            **net_payload, "planHash": np.get("planHash", ""),
        }, token))
        add("network apply", na.get("ok") is True, str(na.get("error") or ""))
        state5 = _json_body(_request(base, "/api/state"))
        net5 = next((x for x in (state5.get("networks") or []) if x.get("name") == "测试线网"), {})
        add("network state", net5.get("lineCount") == 0
            and (net5.get("segments") or [{}])[0].get("citySlug") == "tst",
            json.dumps(net5, ensure_ascii=False))
    except Exception as e:
        detail = str(e)
    finally:
        if proc is not None:
            try:
                proc.terminate()
                proc.wait(timeout=5)
            except Exception:
                try:
                    proc.kill()
                except Exception:
                    pass
        if tmp is not None and not args.keep:
            shutil.rmtree(tmp, ignore_errors=True)
        elif tmp is not None and args.keep:
            detail = (detail + f"\n保留临时仓库：{tmp}").strip()

    ok = bool(checks) and all(c["ok"] for c in checks) and not detail
    total_ms = int((time.monotonic() - started) * 1000)
    result = {
        "ok": ok,
        "checks": checks,
        "totalMs": total_ms,
        "detail": detail,
        "kept": str(tmp) if (args.keep and tmp is not None) else "",
    }
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        for c in checks:
            print(("PASS " if c["ok"] else "FAIL ") + c["name"]
                  + ((" — " + c["detail"]) if c.get("detail") else ""))
        if detail:
            print(detail)
        print(f"--- smoke_http：{'全部通过' if ok else '有失败'} · {total_ms}ms")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
