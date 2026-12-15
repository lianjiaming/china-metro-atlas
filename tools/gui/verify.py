# -*- coding: utf-8 -*-
"""G003 验证分层工具。

用法：
  python -X utf8 tools/gui/verify.py --fast
  python -X utf8 tools/gui/verify.py --full
  python -X utf8 tools/gui/verify.py --changed

只做本地检查；不会改真实 data/、site/，不启动浏览器。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
STATIC = ROOT / "tools" / "gui" / "static"
PY = sys.executable
BUDGETS = {"fast": 120_000, "full": 600_000, "changed": 120_000}

BACKEND_FILES = {
    "tools/gui/core.py",
    "tools/gui/app.py",
    "tools/gui/test_core.py",
    "tools/gui/verify.py",
    "tools/gui/smoke_http.py",
    "tools/gui/test_verify.py",
}
PROTECTED_FILES = {
    "build.py",
    "tools/validate_ids.py",
    "tools/check_site.py",
}
FAST_TESTS = [
    "test_state_and_health",
    "test_edit_source_line_and_undo",
    "test_add_regular_line",
    "test_skip_build_edit_only",
    "test_skip_build_add_only",
    "test_skip_add_then_full_edit_accepts_baseline",
    "test_two_skip_builds_then_rebuild_clears_pending",
    "test_skip_build_blocks_publish",
    "test_suggest_id_advanced_validation",
    "test_multi_value_separators",
    "test_rename_source_line_keeps_slug_and_aliases",
    "test_rename_conflict_and_noop",
    "test_rename_same_display_across_networks_allowed",
    "test_rename_same_network_conflict_rejected",
]
REQUIRED_IDS = {
    "lineBody", "opsBody", "pendingBanner", "pendingPanel",
    "undoDialog", "undoReason", "addCity", "healthBadge", "rebuildPendingHint",
}


def _run(args, timeout=180, env_extra=None):
    """Run one command, capture combined output, never raise for rc/timeout."""
    env = os.environ.copy()
    env["PYTHONIOENCODING"] = "utf-8"
    env.update(env_extra or {})
    started = time.monotonic()
    try:
        p = subprocess.run(
            [str(x) for x in args],
            cwd=str(ROOT),
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout,
            env=env,
        )
        out = p.stdout or ""
        rc = p.returncode
    except subprocess.TimeoutExpired as e:
        out = f"超时（{timeout}s）：{e}"
        rc = 124
    except OSError as e:
        out = f"无法执行：{e}"
        rc = 127
    return {
        "cmd": " ".join(str(x) for x in args),
        "rc": rc,
        "out": out,
        "ms": int((time.monotonic() - started) * 1000),
    }


def _check(name, ok, out="", ms=0, detail=""):
    return {"name": name, "ok": bool(ok), "ms": int(ms), "out": out, "detail": detail}


def _cmd_check(name, args, timeout=180, env_extra=None):
    res = _run(args, timeout=timeout, env_extra=env_extra)
    return _check(name, res["rc"] == 0, res["out"], res["ms"])


def _tail(text, limit=4000):
    text = (text or "").strip()
    return text if len(text) <= limit else "…" + text[-limit:]


def git_changed_paths():
    """Return changed tracked + untracked paths, normalized to /."""
    paths = []
    a = _run(["git", "-c", "core.quotepath=false", "diff", "--name-only", "HEAD"], timeout=30)
    if a["rc"] != 0:
        a = _run(["git", "-c", "core.quotepath=false", "diff", "--name-only"], timeout=30)
    if a["rc"] == 0:
        paths += [x.strip() for x in a["out"].splitlines() if x.strip()]
    b = _run(["git", "-c", "core.quotepath=false", "ls-files", "--others", "--exclude-standard"], timeout=30)
    if b["rc"] == 0:
        paths += [x.strip() for x in b["out"].splitlines() if x.strip()]
    out = []
    for p in paths:
        p = p.replace("\\", "/")
        if p and p not in out:
            out.append(p)
    return out


def classify_changes(paths):
    """Classify changed paths into docs/static/backend/data_build/other."""
    flags = set()
    for raw in paths:
        p = raw.replace("\\", "/")
        if p.startswith("data/") or p.startswith("site/") or p in PROTECTED_FILES:
            flags.add("data_build")
        elif p.startswith("tools/gui/static/"):
            flags.add("static")
        elif p in BACKEND_FILES:
            flags.add("backend")
        elif p.endswith(".md"):
            flags.add("docs")
        else:
            flags.add("other")
    return flags


def mode_for(paths):
    flags = classify_changes(paths)
    if not flags:
        return "clean"
    if "data_build" in flags:
        return "data-build"
    if "backend" in flags:
        return "backend"
    if "static" in flags:
        return "static"
    if "docs" in flags:
        return "docs"
    return "other"


def inspect_static(html, js, expected_version=None):
    """Pure-ish static checks over index.html/app.js; returns error strings."""
    errors = []
    ids = re.findall(r'\bid="([^"]+)"', html)
    seen = set()
    for i in ids:
        if i in seen:
            errors.append(f"重复 id：{i}")
        seen.add(i)
    for i in sorted(REQUIRED_IDS - set(ids)):
        errors.append(f"缺少 id：{i}")

    actions = set(re.findall(r'data-action="([^"]+)"', html))
    cases = set(re.findall(r"case\s+['\"]([^'\"]+)['\"]", js))
    for action in sorted(actions - cases):
        errors.append(f"HTML data-action 无 JS case：{action}")

    if 'colspan="7"' in html:
        errors.append('操作表仍使用 colspan="7"')
    if 'colspan="8"' not in html:
        errors.append('操作表缺少 colspan="8"')
    if html.count('class="btn sm site-link"') < 4:
        errors.append("静态 .site-link 入口少于 4 个")
    if "function applySiteLinks" not in js:
        errors.append("app.js 缺少 applySiteLinks")
    if 'name="gui-token"' not in html:
        errors.append("缺少 meta gui-token")
    if expected_version and html.count(expected_version) < 2:
        errors.append(
            f"界面版本号没跟上 CHANGELOG：期望「{expected_version}」在 <title> 与页头各出现一次"
            "（G006 起 v0.5/G005 就是这样漂移的）")
    return errors


def latest_version_token():
    """从 CHANGELOG 第一条 `## G006 / 日期 / v0.6` 取「v0.6（G006）」。"""
    path = ROOT / "tools" / "gui" / "CHANGELOG.md"
    try:
        for line in path.read_text(encoding="utf-8").splitlines():
            m = re.match(r"##\s+(G\d+)\s*/.*?/\s*(v[\d.]+)", line)
            if m:
                return f"{m.group(2)}（{m.group(1)}）"
    except OSError:
        return None
    return None


def find_node():
    node = shutil.which("node")
    if node:
        return [node], {}
    runtime = os.environ.get("DSH_NODE_EXECUTABLE")
    if runtime and Path(runtime).exists():
        return [runtime], {"ELECTRON_RUN_AS_NODE": "1"}
    return None, {}


def _static_checks():
    checks = []
    index = STATIC / "index.html"
    app = STATIC / "app.js"
    try:
        html = index.read_text(encoding="utf-8")
        js = app.read_text(encoding="utf-8")
    except OSError as e:
        return [_check("静态检查", False, str(e))]
    errors = inspect_static(html, js, latest_version_token())
    checks.append(_check("静态检查", not errors, "\n".join(errors), 0))

    node, env = find_node()
    if node:
        checks.append(_cmd_check("JS 语法", [*node, "--check", str(app)], timeout=60, env_extra=env))
    else:
        checks.append(_check("JS 语法", True, "未找到 node，跳过（T2 浏览器覆盖）", 0))
    return checks


def _fast_tests():
    names = [f"tools.gui.test_core.GuiCoreTest.{n}" for n in FAST_TESTS]
    return _cmd_check("FAST_TESTS", [PY, "-X", "utf8", "-m", "unittest", *names], timeout=180)


def _test_verify():
    return _cmd_check("test_verify", [PY, "-X", "utf8", "tools/gui/test_verify.py"], timeout=120)


def _py_compile():
    files = [
        "tools/gui/core.py",
        "tools/gui/app.py",
        "tools/gui/test_core.py",
        "tools/gui/verify.py",
        "tools/gui/smoke_http.py",
        "tools/gui/test_verify.py",
    ]
    return _cmd_check("py_compile", [PY, "-m", "py_compile", *files], timeout=60)


def _app_check():
    return _cmd_check("app.py --check", [PY, "-X", "utf8", "tools/gui/app.py", "--check"], timeout=120)


def _git_diff_check():
    # 仓库里的中文文档（如《网站修订记录》）是 CRLF；不告诉 git 的话，
    # 凡改动这些文件都会把行尾 CR 当 trailing whitespace，--check 永远红。
    # cr-at-eol 只忽略行尾 CR，真正多打的空格仍会被抓出来。
    return _cmd_check("git diff --check",
                      ["git", "-c", "core.whitespace=cr-at-eol", "diff", "--check"],
                      timeout=30)


def _full_test_core():
    return _cmd_check("test_core 全量", [PY, "-X", "utf8", "tools/gui/test_core.py"], timeout=300)


def _smoke(keep=False):
    args = [PY, "-X", "utf8", "tools/gui/smoke_http.py", "--json"]
    if keep:
        args.append("--keep")
    return _cmd_check("smoke_http", args, timeout=180)


def _protected_dirty(before=None):
    before = set(before or [])
    dirty = []
    for p in git_changed_paths():
        if p in before:
            continue
        if p.startswith("data/") or p.startswith("site/") or p in PROTECTED_FILES:
            dirty.append(p)
    return dirty


def _fast_core(include_fast_tests):
    checks = [_git_diff_check(), _py_compile(), *_static_checks(), _app_check(), _test_verify()]
    if include_fast_tests:
        checks.append(_fast_tests())
    return checks


def run(mode="fast", as_json=False, verbose=False, keep=False):
    started = time.monotonic()
    changed = git_changed_paths()
    changed_before = set(changed)
    changed_mode = mode_for(changed)
    checks = []
    next_steps = []

    if mode == "full":
        checks += _fast_core(True)
        checks.append(_full_test_core())
        checks.append(_smoke(keep=keep))
        dirty = _protected_dirty(changed_before)
        checks.append(_check("真实 data/site 未被测试改写", not dirty, "\n".join(dirty), 0))
    elif mode == "changed":
        flags = classify_changes(changed)
        if not flags:
            checks.append(_git_diff_check())
            next_steps.append("没有改动；可直接提交或按需运行 --fast")
        else:
            if "data_build" in flags:
                checks.append(_git_diff_check())
                next_steps.append("data/build/site 改动：必须跑 T1（verify --full）或 T2，不能只看 --changed")
            if "backend" in flags:
                checks += _fast_core(True)
            elif "static" in flags:
                checks += _fast_core(False)
            elif "docs" in flags:
                checks.append(_git_diff_check())
                next_steps.append("仅文档改动；不需要跑测试")
            else:
                checks.append(_git_diff_check())
                next_steps.append("非代码改动；按需决定是否跑 --fast")
    else:
        flags = classify_changes(changed)
        include_fast = bool({"backend", "data_build"} & flags) or not flags
        checks += _fast_core(include_fast)

    total_ms = int((time.monotonic() - started) * 1000)
    ok = all(c["ok"] for c in checks)
    budget = BUDGETS.get(mode, 0)
    compact_checks = []
    for c in checks:
        item = {k: c.get(k, "") for k in ("name", "ok", "ms", "detail")}
        if not c["ok"] and c.get("out"):
            item["out"] = _tail(c["out"])
        compact_checks.append(item)
    result = {
        "ok": ok,
        "mode": mode,
        "changedMode": changed_mode,
        "changed": changed,
        "checks": compact_checks,
        "next": next_steps,
        "totalMs": total_ms,
        "budgetMs": budget,
        "budgetExceeded": bool(budget and total_ms > budget),
    }

    if as_json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        for c in checks:
            state = "PASS" if c["ok"] else "FAIL"
            line = f"{state} {c['name']} ({c['ms']}ms)"
            if c.get("detail"):
                line += f" — {c['detail']}"
            print(line)
            if not c["ok"] or verbose:
                if c.get("out"):
                    print(_tail(c["out"]))
        print(f"--- {mode}：{'全部通过' if ok else '有失败'} · {total_ms}ms"
              + (" · 超出预算" if result["budgetExceeded"] else ""))
        for n in next_steps:
            print("next: " + n)
    return 1 if not ok else 0


def main(argv=None):
    ap = argparse.ArgumentParser(prog="python tools/gui/verify.py", description="G003 验证分层")
    g = ap.add_mutually_exclusive_group()
    g.add_argument("--fast", action="store_true", help="T0：语法/静态/--check/快速单测")
    g.add_argument("--full", action="store_true", help="T1：fast + 全量 test_core + HTTP smoke")
    g.add_argument("--changed", action="store_true", help="按当前改动选择检查")
    ap.add_argument("--json", action="store_true", help="输出紧凑 JSON")
    ap.add_argument("--verbose", action="store_true", help="失败/通过都输出日志")
    ap.add_argument("--keep", action="store_true", help="--full 时保留 smoke 临时目录")
    args = ap.parse_args(argv)
    mode = "full" if args.full else ("changed" if args.changed else "fast")
    return run(mode=mode, as_json=args.json, verbose=args.verbose, keep=args.keep)


if __name__ == "__main__":
    sys.exit(main())
