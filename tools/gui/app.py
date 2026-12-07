# -*- coding: utf-8 -*-
"""本地线路编辑器 HTTP 服务。

用法：
  python -X utf8 tools/gui/app.py
  python -X utf8 tools/gui/app.py --no-browser
  python -X utf8 tools/gui/app.py --port 8766 --root <临时副本>
  python -X utf8 tools/gui/app.py --check        # 只读健康检查后退出

只监听 127.0.0.1；所有写操作走白名单 API；每个 POST 需要启动时生成的 token。
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import secrets
import sys
import threading
import traceback
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

try:
    from .core import GuiError, PlanConflict, Workspace
except ImportError:
    from core import GuiError, PlanConflict, Workspace

STATIC = Path(__file__).resolve().parent / "static"
ALLOWED_STATIC = {"app.js", "style.css"}
MAX_BODY = 2 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    workspace: Workspace = None
    token: str = ""
    server_version = "LineEditor/0.1"

    def log_message(self, fmt, *args):
        # 只记录 POST，避免 GET 刷屏
        if self.command == "POST":
            sys.stderr.write("%s - %s\n" % (self.address_string(), fmt % args))

    # ---------- 基础响应 ----------
    def _send(self, status, body, content_type, extra=None):
        headers = {
            "Content-Type": content_type,
            "Content-Length": str(len(body)),
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff",
        }
        headers.update(extra or {})
        self.send_response(status)
        for k, v in headers.items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self._send(status, raw, "application/json; charset=utf-8")

    def _error(self, err, status=400):
        payload = {"ok": False, "error": getattr(err, "message", str(err)),
                   "details": getattr(err, "details", []),
                   "code": getattr(err, "code", "error")}
        log = getattr(err, "log", None)
        if log:
            payload["log"] = log
        self._json(payload, status)

    def _read_body(self):
        try:
            n = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            raise GuiError("Content-Length 不合法")
        if n <= 0:
            return {}
        if n > MAX_BODY:
            raise GuiError("请求体过大")
        raw = self.rfile.read(n)
        try:
            obj = json.loads(raw.decode("utf-8"))
        except Exception as e:
            raise GuiError("请求体不是合法 JSON", details=[str(e)])
        if not isinstance(obj, dict):
            raise GuiError("请求体必须是对象")
        return obj

    def _check_token(self):
        if self.headers.get("X-GUI-Token") != self.token:
            raise GuiError("token 不匹配；请刷新页面", code="forbidden")

    # ---------- GET ----------
    def do_GET(self):
        parsed = urlparse(self.path)
        try:
            if parsed.path == "/":
                return self._serve_index()
            if parsed.path in ("/style.css", "/app.js"):
                return self._serve_file(STATIC / parsed.path.lstrip("/"))
            if parsed.path.startswith("/static/"):
                name = parsed.path[len("/static/"):]
                if name not in ALLOWED_STATIC:
                    return self._send(404, b"not found", "text/plain; charset=utf-8")
                return self._serve_file(STATIC / name)
            if parsed.path == "/site" or parsed.path == "/site/":
                return self._serve_site("index.html")
            if parsed.path.startswith("/site/"):
                return self._serve_site(parsed.path[len("/site/"):])
            if parsed.path == "/api/state":
                return self._json(self.workspace.state())
            if parsed.path == "/api/line":
                q = parse_qs(parsed.query)
                net = (q.get("net") or [""])[0]
                name = (q.get("name") or [""])[0]
                return self._json(self.workspace.line_detail(net, name))
            if parsed.path == "/api/health":
                return self._json({"ok": True, "health": self.workspace.health_check()})
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        except GuiError as e:
            return self._error(e, 400)
        except Exception as e:
            traceback.print_exc()
            return self._error(GuiError(f"服务器错误：{e}"), 500)

    def _serve_index(self):
        index = STATIC / "index.html"
        if not index.exists():
            return self._send(500, "缺少 tools/gui/static/index.html".encode("utf-8"),
                              "text/plain; charset=utf-8")
        html = index.read_text(encoding="utf-8").replace("__GUI_TOKEN__", self.token)
        self._send(200, html.encode("utf-8"), "text/html; charset=utf-8")

    def _serve_file(self, path):
        if not path.exists() or not path.is_file():
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        ctype = "text/javascript; charset=utf-8" if path.suffix == ".js" else "text/css; charset=utf-8"
        self._send(200, path.read_bytes(), ctype)

    def _serve_site(self, rel):
        """只读托管仓库 site/ 目录；路径解析后必须仍在 site/ 下，不列目录。"""
        base = (self.workspace.root / "site").resolve()
        try:
            target = (base / unquote(rel or "index.html")).resolve()
        except Exception:
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        if target != base and base not in target.parents:
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        if not target.is_file():
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        ctype = mimetypes.guess_type(str(target))[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "application/json",
                                                  "image/svg+xml"):
            ctype += "; charset=utf-8"
        try:
            body = target.read_bytes()
        except OSError:
            return self._send(404, b"not found", "text/plain; charset=utf-8")
        self._send(200, body, ctype, {"Cache-Control": "no-store, max-age=0", "Pragma": "no-cache"})

    # ---------- POST ----------
    def do_POST(self):
        try:
            path = urlparse(self.path).path
            if path == "/site" or path.startswith("/site/"):
                return self._send(405, b"method not allowed", "text/plain; charset=utf-8")
            self._check_token()
            body = self._read_body()
            with LOCK:
                if path == "/api/preview":
                    action = body.get("action")
                    payload = body.get("payload") or {}
                    if action == "edit":
                        return self._json(self.workspace.preview_edit(payload))
                    if action == "add":
                        return self._json(self.workspace.preview_add(payload))
                    if action == "add-network":
                        return self._json(self.workspace.preview_add_network(payload))
                    if action == "rename":
                        return self._json(self.workspace.preview_rename(payload))
                    raise GuiError("action 必须是 edit、add、add-network 或 rename")
                if path == "/api/apply":
                    action = body.get("action")
                    payload = body.get("payload") or {}
                    plan_hash = body.get("planHash") or ""
                    skip_build = bool(body.get("skipBuild"))
                    if action == "edit":
                        return self._json(self.workspace.apply_edit(payload, plan_hash, skip_build))
                    if action == "add":
                        return self._json(self.workspace.apply_add(payload, plan_hash, skip_build))
                    if action == "add-network":
                        return self._json(self.workspace.apply_add_network(payload, plan_hash))
                    if action == "rename":
                        return self._json(self.workspace.apply_rename(payload, plan_hash))
                    raise GuiError("action 必须是 edit、add、add-network 或 rename")
                if path == "/api/publish":
                    return self._json(self.workspace.publish(body.get("message", "")))
                if path == "/api/pipeline":
                    return self._json(self.workspace.rebuild())
                if path == "/api/baseline":
                    return self._json(self.workspace.accept_baseline())
                if path == "/api/undo":
                    return self._json(self.workspace.undo(body.get("id", ""), body.get("reason", "")))
                if path == "/api/restore":
                    return self._json(self.workspace.restore_backup(body.get("id", ""), force=True, action="恢复快照"))
                if path == "/api/absorb-source":
                    return self._json(self.workspace.absorb_source_drift(bool(body.get("includeReferenceChanges"))))
                if path == "/api/remove-local":
                    return self._json(self.workspace.remove_local_line(body.get("net", ""), body.get("name", "")))
                if path == "/api/health":
                    return self._json({"ok": True, "health": self.workspace.health_check()})
            raise GuiError("未知接口")
        except PlanConflict as e:
            return self._error(e, 409)
        except GuiError as e:
            return self._error(e, 400)
        except Exception as e:
            traceback.print_exc()
            return self._error(GuiError(f"服务器错误：{e}"), 500)


LOCK = threading.Lock()


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python tools/gui/app.py", description="本地线路编辑器")
    ap.add_argument("--root", default=None, help="仓库根目录（默认自动定位）")
    ap.add_argument("--port", type=int, default=8765, help="起始端口（默认 8765）")
    ap.add_argument("--no-browser", action="store_true", help="不自动打开浏览器")
    ap.add_argument("--check", action="store_true", help="只做健康检查，不启动服务")
    args = ap.parse_args(argv)

    ws = Workspace(args.root)
    if args.check:
        health = ws.health_check()
        print(json.dumps(health, ensure_ascii=False, indent=2))
        return 0 if health["level"] != "red" else 1

    Handler.workspace = ws
    Handler.token = secrets.token_urlsafe(24)

    server = None
    last_err = None
    for port in range(args.port, args.port + 10):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            break
        except OSError as e:
            last_err = e
    if server is None:
        print(f"无法绑定端口 {args.port}-{args.port + 9}：{last_err}", file=sys.stderr)
        return 1

    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"线路编辑器：{url}")
    print("只监听 127.0.0.1；Ctrl+C 退出。")
    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已退出。")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    sys.exit(main())
