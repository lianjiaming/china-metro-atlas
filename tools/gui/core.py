# -*- coding: utf-8 -*-
"""本地线路编辑器核心逻辑。

只依赖标准库；构建/校验仍调用仓库根目录的 build.py 与 tools/validate_ids.py。
所有写操作都先快照、再原子写入、再构建校验、最后做一次本地 git 提交（不 push）。
"""
from __future__ import annotations

import csv
import hashlib
import io
import json
import os
import random
import re
import shutil
import subprocess
import sys
import time
from datetime import date, datetime
from pathlib import Path

ROOT_DEFAULT = Path(__file__).resolve().parents[2]

SOURCE_REL = "全国地铁数据整理_数据表_表格.csv"
OVERLAY_REL = "data/新增线路.csv"
FIXUPS_REL = "data/手工修订.csv"
VERIFY_REL = "data/核对记录.csv"
OPLOG_REL = "data/GUI操作记录.csv"
RENAME_REL = "data/线路改名.csv"
MAPPING_REL = "data/线路映射_DRAFT.csv"
AUDIT_REL = "data/线路ID_6到7对照.csv"
LEDGER_REL = "data/线路槽位.csv"
BASELINE_REL = "data/数据基线.json"
CITY_REL = "data/城市三字码.csv"
NETSEG_REL = "data/线网城市码段.csv"
NETSHARED_REL = "data/线网补充.csv"
REV_DIR_REL = "revisions/gui"
PENDING_REL = "revisions/gui/pending.json"
LIVE_URL = "https://metro.jimmylianqwq.top/"

SOURCE_FIELDS = [
    "所属线网", "线路名称", "所在城市", "编组", "最高运营时速", "运营里程",
    "车站数", "平均站间距", "主要车辆制造商", "自动化运行程度", "配属列车数",
    "PIDS", "线路性质", "线路特点", "备考", "吐槽", "文本 11",
]
EDITABLE_FIELDS = [
    "所在城市", "编组", "最高运营时速", "运营里程", "车站数", "主要车辆制造商",
    "自动化运行程度", "配属列车数", "PIDS", "线路性质", "线路特点", "备考", "吐槽",
]
INTEGER_FIELDS = {"最高运营时速", "车站数", "配属列车数"}
NUMERIC_FIELDS = INTEGER_FIELDS | {"运营里程"}
# 允许在一格里写多个值的字段；保存时统一用全角逗号连接。
MULTI_FIELDS = {"所在城市", "线路性质", "线路特点", "主要车辆制造商"}
# 车辆制造商名里本身就可能带 /（如「马特拉/庞巴迪（VAL256）」），它属于数据，
# 不是分列号；这些字段不按 / 切分，也不触发「/ 会被转成逗号」的健康提示。
SLASH_AS_DATA_FIELDS = {"主要车辆制造商"}
SLASH_NOTE = "检测到 /：已转换为全角逗号；CSV 中不保存 /"

FIXUP_FIELDS = ["所属线网", "线路名称", "字段", "值", "说明"]
VERIFY_FIELDS = ["所属线网", "线路", "规则代码", "结论", "说明", "来源标题", "来源URL", "核对日期", "佐证URL"]
RENAME_FIELDS = ["归属线网", "源表线路名称", "显示名称", "曾用名", "说明", "日期"]
MAPPING_FIELDS = ["源表行号", "归属线网", "线路名称", "所在城市", "城市段", "城市三字码",
                  "线路号", "槽位", "线路号来源", "内部ID", "外部短码", "规则", "状态", "备注"]
AUDIT_FIELDS = ["源表行号", "归属线网", "线路名称", "旧内部ID", "旧外部短码", "新内部ID", "新外部短码"]
LEDGER_FIELDS = ["城市段", "城市", "三字码", "槽位", "归属线网", "线路名称", "类型", "状态", "备注"]
CITY_FIELDS = ["城市", "城市码", "三字码", "来源", "状态", "备注"]
NETSEG_FIELDS = ["线网", "城市", "城市码", "三字码", "角色", "状态", "来源", "备注"]
OPLOG_FIELDS = ["操作ID", "时间", "动作", "对象", "摘要", "说明", "来源标题", "来源URL", "备份目录", "关联操作", "结果"]

GENERATED_PATHS = [
    "site/data.js", "data/线路数据_清洗版.csv", "data/待核实清单.csv",
    "data/构建统计.json", "site/download/lines.csv", "site/download/lines.json",
    # R043 起 build.py 也生成 sitemap；漏掉它会让 GUI 每次构建后留下未提交的
    # site/sitemap.xml（测试断言 git status 干净时暴露），sitemap 的 lastmod 也会停在旧日期。
    "site/sitemap.xml",
    # R051 起 build.py 也生成 site/colors.js（线路标识色）；同 R043 sitemap 的坑：
    # 不加会让 GUI 每次构建后留下未提交的 site/colors.js 改动。
    "site/colors.js",
]
STRUCTURAL_PATHS = {OVERLAY_REL, FIXUPS_REL, VERIFY_REL, OPLOG_REL, RENAME_REL,
                    MAPPING_REL, AUDIT_REL, LEDGER_REL, BASELINE_REL}
REFERENCE_PATHS = {CITY_REL, NETSEG_REL, NETSHARED_REL}
ALL_OWNED = set(STRUCTURAL_PATHS) | set(REFERENCE_PATHS) | set(GENERATED_PATHS) | {SOURCE_REL}

UID_RE = re.compile(r"^\d{7}$")
SLUG_RE = re.compile(r"^[a-z]{3}-\d{3}$")
SLOT_RE = re.compile(r"^\d{3}$")
OFFICIAL_RE = re.compile(r"(?:数字编号为?|线路编号为?)\s*(\d+)\s*号线")
S_LINE_RE = re.compile(r"^S(\d+)(?:号?线)?$")
NUMBER_UNIT_RE = re.compile(
    r"^([0-9]+(?:\.[0-9]+)?)\s*(km/h|公里/小时|km|公里|千米|站|座|列)?$", re.I)
CITY_SPLIT_RE = re.compile(r"[,，、;；/]+")
MULTI_SPLIT_RE = re.compile(r"[,，、;；/]+")
MULTI_SPLIT_RE_NO_SLASH = re.compile(r"[,，、;；]+")


class GuiError(Exception):
    def __init__(self, message, details=None, code="error", log=None):
        super().__init__(message)
        self.message = message
        self.details = details or []
        self.code = code
        self.log = log


class PlanConflict(GuiError):
    def __init__(self, message="数据在预览后发生变化，请重新预检"):
        super().__init__(message, code="plan-conflict")


def _posix(rel):
    return Path(rel).as_posix()


def _now_id():
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return f"GUI-{stamp}-{''.join(random.choice('abcdefghijklmnopqrstuvwxyz0123456789') for _ in range(4))}"


def _sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _split_cities(value):
    return [x.strip() for x in CITY_SPLIT_RE.split(value or "") if x.strip()]


def _norm_city(value):
    return "，".join(_split_cities(value))


def _trim(value):
    return "" if value is None else str(value).strip()


def _norm_text(value):
    """比较/写入多行文本前统一换行；git 的 autocrlf 会把字段内 CRLF 变成 LF。"""
    return ("" if value is None else str(value)).replace("\r\n", "\n").replace("\r", "\n")


def _line_key(row):
    return (_trim(row.get("所属线网")), _trim(row.get("线路名称")))


class Workspace:
    def __init__(self, root=None):
        self.root = Path(root or ROOT_DEFAULT).resolve()
        self.last_build = None
        self._data_cache = None

    # ---------- 基础读写 ----------
    def path(self, rel):
        return self.root / Path(rel)

    def exists(self, rel):
        return self.path(rel).exists()

    def _read_csv(self, rel):
        p = self.path(rel)
        if not p.exists():
            return [], []
        last = None
        for enc in ("utf-8-sig", "gb18030"):
            try:
                with p.open(encoding=enc, newline="") as f:
                    reader = csv.DictReader(f)
                    rows = [dict(r) for r in reader]
                    return rows, list(reader.fieldnames or [])
            except UnicodeDecodeError as e:
                last = e
        raise GuiError(f"无法解码 {rel}", details=[str(last)])

    def _write_csv(self, rel, fields, rows, bom=True):
        p = self.path(rel)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + ".tmp")
        with tmp.open("w", encoding="utf-8-sig" if bom else "utf-8", newline="") as f:
            w = csv.DictWriter(f, fieldnames=fields, lineterminator="\r\n", extrasaction="ignore")
            w.writeheader()
            for row in rows:
                w.writerow({k: "" if row.get(k) is None else row.get(k) for k in fields})
        os.replace(tmp, p)

    def _read_json(self, rel, default=None):
        p = self.path(rel)
        if not p.exists():
            return default
        try:
            return json.loads(p.read_text(encoding="utf-8"))
        except Exception:
            return default

    def _write_json(self, rel, obj):
        p = self.path(rel)
        p.parent.mkdir(parents=True, exist_ok=True)
        tmp = p.with_name(p.name + ".tmp")
        tmp.write_text(json.dumps(obj, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
        os.replace(tmp, p)

    # ---------- 仅保存 / 待重建 ----------
    def pending_rebuild(self):
        """读取 revisions/gui/pending.json；不存在或损坏返回 None。"""
        obj = self._read_json(PENDING_REL)
        if not isinstance(obj, dict) or not _trim(obj.get("opid")):
            return None
        return {
            "opid": _trim(obj.get("opid")),
            "time": _trim(obj.get("time")),
            "summary": _trim(obj.get("summary")),
            "object": _trim(obj.get("object")),
            "action": _trim(obj.get("action")),
        }

    def _set_pending(self, opid, action, obj, summary):
        self._write_json(PENDING_REL, {
            "opid": opid,
            "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "summary": summary,
            "object": obj,
            "action": action,
        })

    def _clear_pending(self):
        p = self.path(PENDING_REL)
        if p.exists():
            p.unlink()

    # ---------- 数据读取 ----------
    def read_source(self):
        rows, fields = self._read_csv(SOURCE_REL)
        rows = [r for r in rows if _trim(r.get("所属线网"))]
        for r in rows:
            for f in SOURCE_FIELDS:
                r.setdefault(f, "")
        return rows

    def read_overlay(self):
        rows, fields = self._read_csv(OVERLAY_REL)
        rows = [r for r in rows if _trim(r.get("所属线网"))]
        for r in rows:
            for f in SOURCE_FIELDS:
                r.setdefault(f, "")
        return rows

    def read_fixups(self):
        rows, _ = self._read_csv(FIXUPS_REL)
        return rows

    def read_verify(self):
        rows, _ = self._read_csv(VERIFY_REL)
        return rows

    def read_mapping(self):
        rows, _ = self._read_csv(MAPPING_REL)
        return rows

    def read_audit(self):
        rows, _ = self._read_csv(AUDIT_REL)
        return rows

    def read_ledger(self):
        rows, _ = self._read_csv(LEDGER_REL)
        return rows

    def read_ops(self):
        rows, _ = self._read_csv(OPLOG_REL)
        return rows

    def read_rename(self):
        rows, _ = self._read_csv(RENAME_REL)
        return rows

    def read_cities(self):
        rows, _ = self._read_csv(CITY_REL)
        return rows

    def read_net_segments(self):
        rows, _ = self._read_csv(NETSEG_REL)
        return rows

    def _load(self):
        source = self.read_source()
        overlay = self.read_overlay()
        mapping = self.read_mapping()
        fixups = self.read_fixups()
        verify = self.read_verify()
        rename = self.read_rename()
        merged = [(r, "source") for r in source] + [(r, "overlay") for r in overlay]
        keys = [_line_key(r) for r, _ in merged]
        duplicates = sorted({k for k in keys if keys.count(k) > 1})
        self._data_cache = {
            "source": source,
            "overlay": overlay,
            "merged": merged,
            "mapping": mapping,
            "fixups": fixups,
            "verify": verify,
            "rename": rename,
            "duplicates": duplicates,
        }
        return self._data_cache

    def _rename_index(self, data=None):
        data = data or self._load()
        return {(_trim(r.get("归属线网")), _trim(r.get("源表线路名称"))): r
                for r in data["rename"]}

    def _rename_aliases(self, row):
        aliases = []
        for a in re.split(r"[,，、;；]+", _trim(row.get("曾用名"))):
            a = a.strip()
            if a and a not in aliases:
                aliases.append(a)
        return aliases

    def _mapping_index(self, data=None):
        data = data or self._load()
        out = {}
        for r in data["mapping"]:
            key = (_trim(r.get("归属线网")), _trim(r.get("线路名称")))
            if key[0] and key[1]:
                out.setdefault(key, r)
        return out

    def _fixup_index(self, data=None):
        data = data or self._load()
        out = {}
        for r in data["fixups"]:
            key = (_trim(r.get("所属线网")), _trim(r.get("线路名称")))
            field = _trim(r.get("字段"))
            if key[0] and key[1] and field:
                out.setdefault(key, {})[field] = r.get("值", "")
        return out

    def _effective(self, row, origin, fixups):
        eff = dict(row)
        key = _line_key(row)
        for field, value in (fixups.get(key) or {}).items():
            if field in eff:
                eff[field] = value
        return eff

    def _find_line(self, data, net, name):
        key = (_trim(net), _trim(name))
        for row, origin in data["merged"]:
            if _line_key(row) == key:
                return row, origin
        return None, None

    def _mapping_for(self, data, net, name):
        return self._mapping_index(data).get((_trim(net), _trim(name)), {})

    # ---------- 规范化 ----------
    def normalize_value(self, field, value):
        raw = "" if value is None else str(value).strip()
        if not raw:
            return "", None
        if field in NUMERIC_FIELDS:
            compact = raw.replace(",", "").replace("，", "").replace(" ", "")
            m = NUMBER_UNIT_RE.match(compact)
            if not m:
                raise GuiError(f"{field} 必须是数字，收到：{value}")
            num = float(m.group(1))
            if num < 0:
                raise GuiError(f"{field} 不能为负数")
            unit = (m.group(2) or "").strip()
            note = f"已去掉单位 {unit}" if unit else None
            if field in INTEGER_FIELDS:
                if abs(num - round(num)) > 1e-9:
                    raise GuiError(f"{field} 必须是整数，收到：{value}")
                return str(int(round(num))), note
            return (("%g" % num)), note
        if field in MULTI_FIELDS:
            splitter = MULTI_SPLIT_RE_NO_SLASH if field in SLASH_AS_DATA_FIELDS else MULTI_SPLIT_RE
            parts = [x.strip() for x in splitter.split(raw) if x.strip()]
            clean = "，".join(parts)
            note = SLASH_NOTE if ("/" in raw and field not in SLASH_AS_DATA_FIELDS) else None
            return clean, note
        return raw, None

    def normalize_fields(self, fields):
        out = {}
        notes = []
        for field, value in (fields or {}).items():
            if field not in EDITABLE_FIELDS:
                raise GuiError(f"字段不允许修改：{field}")
            clean, note = self.normalize_value(field, value)
            out[field] = clean
            if note:
                notes.append(f"{field}: {note}")
        return out, notes

    # ---------- git ----------
    def _git(self, args, timeout=60):
        return subprocess.run(
            ["git", *args], cwd=self.root, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            text=True, encoding="utf-8", errors="replace", timeout=timeout,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0"},
        )

    def _gitdir(self):
        p = self._git(["rev-parse", "--git-dir"])
        if p.returncode != 0:
            return None
        d = Path(p.stdout.strip())
        return d if d.is_absolute() else self.root / d

    def git_info(self):
        info = {"worktree": False, "detached": False, "in_progress": False,
                "user": False, "head": "", "branch": "", "error": ""}
        p = self._git(["rev-parse", "--is-inside-work-tree"])
        if p.returncode != 0 or p.stdout.strip() != "true":
            info["error"] = "当前目录不是 git 工作树"
            return info
        info["worktree"] = True
        p = self._git(["rev-parse", "--abbrev-ref", "HEAD"])
        info["branch"] = p.stdout.strip() if p.returncode == 0 else ""
        info["detached"] = info["branch"] == "HEAD"
        p = self._git(["rev-parse", "--short", "HEAD"])
        info["head"] = p.stdout.strip() if p.returncode == 0 else ""
        gd = self._gitdir()
        if gd:
            info["in_progress"] = any((gd / n).exists() for n in (
                "MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"))
        name = self._git(["config", "--get", "user.name"]).stdout.strip()
        mail = self._git(["config", "--get", "user.email"]).stdout.strip()
        info["user"] = bool(name and mail)
        return info

    def require_git(self):
        info = self.git_info()
        if not info["worktree"]:
            raise GuiError("当前目录不是 git 仓库；GUI 需要 git 来记录每次改动", code="git")
        if info["in_progress"]:
            raise GuiError("仓库正在 merge/rebase/revert 中，请先处理完再改数据", code="git")
        if info["detached"]:
            raise GuiError("当前处于 detached HEAD；请切回 main 再改数据", code="git")
        if not info["user"]:
            raise GuiError("缺少 git user.name / user.email，无法自动记录改动",
                           details=["git config user.name \"你的名字\"",
                                    "git config user.email \"you@example.com\""], code="git")
        return info

    def git_status(self):
        p = self._git(["-c", "core.quotepath=false", "status", "--porcelain", "-uall", "-z"])
        if p.returncode != 0:
            raise GuiError("git status 失败", details=[p.stdout, p.stderr], code="git")
        entries = p.stdout.split("\0")
        out = []
        i = 0
        while i < len(entries):
            entry = entries[i]
            i += 1
            if not entry:
                continue
            status = entry[:2]
            path = entry[3:].replace("\\", "/")
            if status and (status[0] in "RC" or status[1] in "RC"):
                i += 1
            out.append({"status": status, "path": path, "cls": self.classify_path(path)})
        return out

    def classify_path(self, path):
        path = _posix(path)
        if path == SOURCE_REL:
            return "source"
        if path in STRUCTURAL_PATHS:
            return "structural"
        if path in REFERENCE_PATHS:
            return "reference"
        if path in GENERATED_PATHS:
            return "generated"
        if path.startswith(REV_DIR_REL + "/"):
            return "backup"
        return "other"

    def changed_paths(self, paths):
        wanted = {_posix(p) for p in paths}
        return [e["path"] for e in self.git_status() if e["path"] in wanted]

    def _commit(self, paths, message):
        self.require_git()
        changed = self.changed_paths(paths)
        if not changed:
            return None
        p = self._git(["add", "--", *changed])
        if p.returncode != 0:
            raise GuiError("git add 失败", details=[p.stdout, p.stderr], code="git")
        p = self._git(["commit", "--no-gpg-sign", "-m", message, "--", *changed])
        if p.returncode != 0:
            out = (p.stdout or "") + (p.stderr or "")
            if "nothing to commit" in out:
                return None
            raise GuiError("git commit 失败", details=[out], code="git")
        p = self._git(["rev-parse", "--short", "HEAD"])
        return p.stdout.strip() if p.returncode == 0 else ""

    def _head_file(self, rel):
        p = self._git(["show", f"HEAD:{_posix(rel)}"])
        if p.returncode != 0:
            return None
        return p.stdout

    def _restore_paths(self, paths):
        tracked = []
        for rel in paths:
            if self._head_file(rel) is not None:
                tracked.append(rel)
        if tracked:
            self._git(["restore", "--", *tracked])
        for rel in paths:
            if rel not in tracked and self.path(rel).exists():
                self.path(rel).unlink()

    # ---------- 快照 ----------
    def _snapshot(self, files, opid, action, obj, summary, source_title, source_url, note):
        files = sorted({_posix(f) for f in files})
        d = self.path(REV_DIR_REL) / opid
        d.mkdir(parents=True, exist_ok=True)
        entries = {}
        for rel in files:
            src = self.path(rel)
            if src.exists():
                dst = d / rel
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                entries[rel] = {"exists": True, "sha256": _sha256(src), "size": src.stat().st_size}
            else:
                entries[rel] = {"exists": False}
        manifest = {
            "id": opid, "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "action": action, "object": obj, "summary": summary,
            "sourceTitle": source_title, "sourceUrl": source_url, "note": note,
            "files": entries,
        }
        self._write_json((Path(REV_DIR_REL) / opid / "manifest.json").as_posix(), manifest)
        self._prune_snapshots()
        return d

    def _prune_snapshots(self, keep=20):
        base = self.path(REV_DIR_REL)
        if not base.exists():
            return
        dirs = sorted([p for p in base.iterdir() if p.is_dir()], key=lambda p: p.name, reverse=True)
        for p in dirs[keep:]:
            shutil.rmtree(p, ignore_errors=True)

    def _restore_snapshot(self, opid):
        d = self.path(REV_DIR_REL) / opid
        manifest = self._read_json((Path(REV_DIR_REL) / opid / "manifest.json").as_posix())
        if not manifest:
            raise GuiError(f"找不到快照 {opid}", code="backup")
        for rel, info in (manifest.get("files") or {}).items():
            dst = self.path(rel)
            if info.get("exists"):
                src = d / rel
                if not src.exists():
                    raise GuiError(f"快照文件缺失：{rel}", code="backup")
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
            elif dst.exists():
                dst.unlink()
        return manifest

    def list_backups(self):
        base = self.path(REV_DIR_REL)
        if not base.exists():
            return []
        out = []
        for d in sorted([p for p in base.iterdir() if p.is_dir()], key=lambda p: p.name, reverse=True):
            m = self._read_json((Path(REV_DIR_REL) / d.name / "manifest.json").as_posix())
            if not m:
                continue
            out.append({"id": m.get("id", d.name), "time": m.get("time", ""),
                        "action": m.get("action", ""), "object": m.get("object", ""),
                        "summary": m.get("summary", ""), "files": sorted((m.get("files") or {}).keys())})
        return out

    # ---------- 操作台账 ----------
    def _append_oplog(self, row):
        rows, _ = self._read_csv(OPLOG_REL)
        rows.append({k: "" if row.get(k) is None else row.get(k) for k in OPLOG_FIELDS})
        self._write_csv(OPLOG_REL, OPLOG_FIELDS, rows, bom=True)

    def _op_commit_map(self):
        p = self._git(["log", "--format=%h%x09%s", "-n", "300"])
        if p.returncode != 0:
            return {}
        out = {}
        for line in p.stdout.splitlines():
            if "\t" not in line:
                continue
            h, subject = line.split("\t", 1)
            m = re.search(r"\[(GUI-[A-Za-z0-9-]+)\]", subject)
            if m:
                out[m.group(1)] = h
        return out

    def operations(self):
        rows = self.read_ops()
        cmap = self._op_commit_map()
        out = []
        for r in reversed(rows):
            opid = _trim(r.get("操作ID"))
            note = _trim(r.get("说明"))
            if not note:
                note = self._manifest_note(opid)
            out.append({
                "id": opid, "time": _trim(r.get("时间")), "action": _trim(r.get("动作")),
                "object": _trim(r.get("对象")), "summary": _trim(r.get("摘要")),
                "note": note,
                "commit": cmap.get(opid, ""), "canUndo": False,
            })
        if out and out[0]["action"] != "撤销":
            out[0]["canUndo"] = bool((self.path(REV_DIR_REL) / out[0]["id"] / "manifest.json").exists())
        return out[:50]

    def _manifest_note(self, opid):
        if not opid:
            return ""
        m = self._read_json((Path(REV_DIR_REL) / opid / "manifest.json").as_posix())
        if not isinstance(m, dict):
            return ""
        return _trim(m.get("note"))

    # ---------- 校验 / 构建 ----------
    def run_validate(self):
        p = subprocess.run(
            [sys.executable, "-X", "utf8", "tools/validate_ids.py"], cwd=self.root,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
            encoding="utf-8", errors="replace", timeout=120,
            env={**os.environ, "PYTHONIOENCODING": "utf-8"},
        )
        return p.returncode, p.stdout

    def run_pipeline(self, accept_baseline=False, run_check=True):
        steps = []
        cmds = []
        if accept_baseline:
            cmds.append([sys.executable, "-X", "utf8", "build.py", "--accept-baseline"])
        else:
            cmds.append([sys.executable, "-X", "utf8", "build.py"])
        cmds.append([sys.executable, "-X", "utf8", "tools/validate_ids.py"])
        if run_check and (self.root / "tools" / "check_site.py").exists():
            cmds.append([sys.executable, "-X", "utf8", "tools/check_site.py"])
        ok = True
        for cmd in cmds:
            name = Path(cmd[-1]).name if not cmd[-1].startswith("--") else Path(cmd[-2]).name
            try:
                p = subprocess.run(
                    cmd, cwd=self.root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                    text=True, encoding="utf-8", errors="replace", timeout=180,
                    env={**os.environ, "PYTHONIOENCODING": "utf-8"},
                )
                rc, out = p.returncode, p.stdout
            except subprocess.TimeoutExpired as e:
                rc, out = 124, f"超时：{e}"
            steps.append({"name": name, "cmd": " ".join(cmd), "rc": rc, "output": out or ""})
            if rc != 0:
                ok = False
                break
        log = "\n".join(
            f"$ {s['cmd']}\n{s['output'].rstrip()}" for s in steps
        )
        self.last_build = {"ok": ok, "log": log, "time": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                           "steps": steps}
        if ok and run_check:
            self._clear_pending()
        return self.last_build

    def _preflight(self, allow_reference=False, allow_source_dirty=False):
        info = self.require_git()
        status = self.git_status()
        structural = [e for e in status if e["cls"] == "structural"]
        source_dirty = [e for e in status if e["cls"] == "source"]
        reference = [e for e in status if e["cls"] == "reference"]
        generated = [e for e in status if e["cls"] == "generated"]
        if structural:
            raise GuiError("检测到 GUI 独占文件有未提交修改，先恢复或确认后再改数据",
                           details=[f"{e['status']} {e['path']}" for e in structural], code="dirty-structural")
        if source_dirty and not allow_source_dirty:
            raise GuiError("根目录 CSV 有未提交的手改；请先在维护页“吸收源表手改”或恢复",
                           details=[f"{e['status']} {e['path']}" for e in source_dirty], code="dirty-source")
        if reference and not allow_reference:
            raise GuiError("参考表有未提交修改；请先提交，或在本次操作中选择“纳入提交”",
                           details=[f"{e['status']} {e['path']}" for e in reference], code="dirty-reference")
        rc, out = self.run_validate()
        if rc != 0:
            raise GuiError("数据校验未通过，先恢复/修复再改数据", details=[out[-4000:]], code="validation")
        return {"git": info, "status": status, "reference": [e["path"] for e in reference],
                "generated": [e["path"] for e in generated], "source": [e["path"] for e in source_dirty]}

    # ---------- 健康检查 ----------
    def health_check(self):
        data = self._load()
        messages = []
        level = "green"
        dirty = []
        validation = {"ok": True, "output": ""}
        if data["duplicates"]:
            level = "red"
            messages.append("源表/新增线路存在重复键：" + "；".join(f"{a} / {b}" for a, b in data["duplicates"]))
        try:
            rc, out = self.run_validate()
            validation = {"ok": rc == 0, "output": out}
            if rc != 0:
                level = "red"
                messages.append("validate_ids 未通过：" + (out.strip().splitlines()[-1] if out.strip() else "FAIL"))
        except Exception as e:
            level = "red"
            validation = {"ok": False, "output": str(e)}
            messages.append(f"validate_ids 运行失败：{e}")
        try:
            status = self.git_status()
            dirty = [{"path": e["path"], "status": e["status"], "cls": e["cls"]} for e in status]
            groups = {}
            for e in status:
                groups.setdefault(e["cls"], []).append(e["path"])
            if groups.get("structural"):
                if level != "red":
                    level = "yellow"
                messages.append("GUI 独占文件有未提交修改：" + "、".join(groups["structural"]))
            if groups.get("source"):
                if level != "red":
                    level = "yellow"
                messages.append("根 CSV 有手改，可吸收或恢复")
            if groups.get("reference"):
                if level != "red":
                    level = "yellow"
                messages.append("参考表有未提交修改：" + "、".join(groups["reference"]))
            if groups.get("generated"):
                if level != "red":
                    level = "yellow"
                messages.append("生成物有手改，重建会覆盖")
        except Exception as e:
            if level == "green":
                level = "yellow"
            messages.append(f"git 状态读取失败：{e}")
        slash_lines = []
        for row, _origin in data["merged"]:
            hits = sorted(f for f in MULTI_FIELDS
                          if f not in SLASH_AS_DATA_FIELDS and "/" in _trim(row.get(f)))
            if hits:
                slash_lines.append(f"{_trim(row.get('所属线网'))} / {_trim(row.get('线路名称'))}（{'、'.join(hits)}）")
        if slash_lines:
            if level != "red":
                level = "yellow"
            messages.append("多值字段含 /，CSV 中不保存 /：" + "；".join(slash_lines[:20]))
        pending = self.pending_rebuild()
        if pending:
            if level != "red":
                level = "yellow"
            messages.append(f"有仅保存未重建的修改：{pending.get('summary', '')}（{pending.get('time', '')}）")
        info = self.git_info()
        return {"level": level, "messages": messages, "dirty": dirty,
                "validation": validation, "commit": info.get("head", ""),
                "branch": info.get("branch", ""), "git": info}

    # ---------- 对外状态 ----------
    def _networks(self, lines):
        """线网骨架：段表 + 现有线路；零线路的新线网也要能出现在下拉框。"""
        out = {}

        def entry(name):
            return out.setdefault(name, {"name": name, "lineCount": 0, "segments": []})

        for r in self.read_net_segments():
            net = _trim(r.get("线网"))
            if not net:
                continue
            ent = entry(net)
            ent["segments"].append({
                "city": _trim(r.get("城市")),
                "cityCode": _trim(r.get("城市码")),
                "citySlug": _trim(r.get("三字码")),
                "role": _trim(r.get("角色")) or "primary",
                "status": _trim(r.get("状态")) or "active",
            })
        for line in lines:
            net = _trim(line.get("net"))
            if net:
                entry(net)["lineCount"] += 1
        return list(out.values())

    def state(self):
        data = self._load()
        maps = self._mapping_index(data)
        fixups = self._fixup_index(data)
        renames = self._rename_index(data)
        lines = []
        for row, origin in data["merged"]:
            key = _line_key(row)
            eff = self._effective(row, origin, fixups)
            m = maps.get(key, {})
            rn = renames.get(key) or {}
            display = _trim(rn.get("显示名称")) or key[1]
            lines.append({
                "net": key[0], "name": key[1], "displayName": display,
                "aliases": self._rename_aliases(rn) if rn else [],
                "city": eff.get("所在城市", ""),
                "length": eff.get("运营里程", ""), "stations": eff.get("车站数", ""),
                "trains": eff.get("配属列车数", ""), "cars": eff.get("编组", ""),
                "uid": _trim(m.get("内部ID")), "slug": _trim(m.get("外部短码")),
                "origin": "local" if origin == "overlay" else "source",
                "fixupFields": sorted((fixups.get(key) or {}).keys()),
            })
        health = self.health_check()
        meta = {
            "total": len(lines),
            "sourceTotal": len(data["source"]),
            "overlayTotal": len(data["overlay"]),
            "netCount": len({x["net"] for x in lines if x["net"]}),
            "fixupCount": len(data["fixups"]),
            "commit": health.get("commit", ""),
            "dirty": bool(health.get("dirty")),
            "health": {"level": health["level"], "messages": health["messages"]},
            "pendingRebuild": self.pending_rebuild(),
        }
        return {
            "ok": True, "meta": meta, "lines": lines,
            "networks": self._networks(lines),
            "operations": self.operations(), "backups": self.list_backups(),
            "lastBuild": self.last_build,
            "siteUrl": "/site/index.html",
        }

    def line_detail(self, net, name):
        data = self._load()
        row, origin = self._find_line(data, net, name)
        if row is None:
            raise GuiError(f"找不到线路：{net} / {name}")
        fixups = self._fixup_index(data)
        key = _line_key(row)
        eff = self._effective(row, origin, fixups)
        m = self._mapping_index(data).get(key, {})
        rn = self._rename_index(data).get(key) or {}
        display = _trim(rn.get("显示名称")) or key[1]
        aliases = self._rename_aliases(rn) if rn else []
        length, stations = eff.get("运营里程"), eff.get("车站数")
        spacing = ""
        try:
            lf, sf = float(length), int(float(stations))
            if lf and sf > 1:
                spacing = "%.2f" % (lf / (sf - 1))
        except Exception:
            spacing = ""
        verify = []
        for v in data["verify"]:
            if (_trim(v.get("所属线网")), _trim(v.get("线路"))) == key:
                verify.append({"c": _trim(v.get("规则代码")), "r": _trim(v.get("结论")),
                               "t": _trim(v.get("说明")), "s": _trim(v.get("来源标题")),
                               "u": _trim(v.get("来源URL")), "d": _trim(v.get("核对日期"))})
        return {"ok": True, "line": {
            "net": key[0], "name": key[1], "displayName": display, "aliases": aliases,
            "origin": "local" if origin == "overlay" else "source",
            "fields": {f: row.get(f, "") for f in SOURCE_FIELDS},
            "effective": {f: eff.get(f, "") for f in SOURCE_FIELDS},
            "fixups": fixups.get(key, {}),
            "computed": {"uid": _trim(m.get("内部ID")), "slug": _trim(m.get("外部短码")),
                         "spacing": spacing},
            "verify": verify,
        }}

    # ---------- 预览 ----------
    def _plan_hash(self, obj):
        raw = json.dumps(obj, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:20]

    def _source_meta_warnings(self, payload):
        missing = []
        for key, label in (("note", "修订说明"), ("sourceTitle", "来源标题"), ("sourceUrl", "来源 URL")):
            if not _trim(payload.get(key)):
                missing.append(label)
        if not missing:
            return []
        return [f"建议填写：{'、'.join(missing)}（可留空，将记为“本地快速修正”）"]

    def preview_edit(self, payload):
        data = self._load()
        net, name = _trim(payload.get("net")), _trim(payload.get("name"))
        row, origin = self._find_line(data, net, name)
        if row is None:
            raise GuiError(f"找不到线路：{net} / {name}")
        raw_changes = payload.get("changes") or {}
        if not isinstance(raw_changes, dict) or not raw_changes:
            raise GuiError("没有要修改的字段")
        fixups = self._fixup_index(data)
        eff = self._effective(row, origin, fixups)
        changes = []
        warnings = self._source_meta_warnings(payload)
        for field, value in raw_changes.items():
            if field not in EDITABLE_FIELDS:
                raise GuiError(f"字段不允许修改：{field}")
            clean, note = self.normalize_value(field, value)
            old = _trim(eff.get(field, ""))
            if clean == old:
                continue
            changes.append({"field": field, "old": old, "new": clean})
            if note:
                warnings.append(f"{field}: {note}")
        if not changes:
            raise GuiError("没有实际变化")
        if origin == "overlay":
            files = [OVERLAY_REL, VERIFY_REL, OPLOG_REL]
            warnings.append("这是本地新增线路，修改会直接写入 data/新增线路.csv")
        else:
            files = [FIXUPS_REL, VERIFY_REL, OPLOG_REL]
            if any(c["field"] in (fixups.get((net, name)) or {}) for c in changes):
                warnings.append("该线路已有手工修订，会更新对应行")
        summary = "；".join(f"{c['field']} {c['old'] or '空'} → {c['new'] or '空'}" for c in changes)
        plan = {
            "action": "edit", "net": net, "name": name, "origin": origin,
            "changes": changes, "note": _trim(payload.get("note")),
            "sourceTitle": _trim(payload.get("sourceTitle")),
            "sourceUrl": _trim(payload.get("sourceUrl")),
            "evidenceUrl": _trim(payload.get("evidenceUrl")),
        }
        return {
            "ok": True, "errors": [], "warnings": warnings, "changes": changes, "id": {},
            "files": files, "commitMessage": f"gui: 改字段 {net} / {name}（{summary}）",
            "planHash": self._plan_hash(plan), "summary": summary,
        }

    def preview_add(self, payload):
        data = self._load()
        net, name = _trim(payload.get("net")), _trim(payload.get("name"))
        if not net or not name:
            raise GuiError("所属线网和线路名称必填")
        if self._find_line(data, net, name)[0] is not None:
            raise GuiError(f"线路已存在：{net} / {name}")
        fields = dict(payload.get("fields") or {})
        city_raw = _trim(payload.get("city")) or _trim(fields.get("所在城市"))
        fields["所在城市"] = city_raw
        clean, notes = self.normalize_fields(fields)
        clean = {k: v for k, v in clean.items() if k in EDITABLE_FIELDS}
        plan_id = self.suggest_id(net, name, city_raw, clean, payload.get("advanced") or {})
        if plan_id["conflicts"]:
            raise GuiError("槽位冲突", details=plan_id["conflicts"], code="conflict")
        source_row = {f: "" for f in SOURCE_FIELDS}
        source_row.update(clean)
        source_row["所属线网"] = net
        source_row["线路名称"] = name
        if not source_row.get("所在城市"):
            source_row["所在城市"] = _norm_city(plan_id["segmentCity"])
        files = [OVERLAY_REL, MAPPING_REL, AUDIT_REL, VERIFY_REL, OPLOG_REL, BASELINE_REL]
        if plan_id["ledgerRequired"]:
            files.append(LEDGER_REL)
        summary = f"{plan_id['uid']} / {plan_id['slug']}"
        warnings = self._source_meta_warnings(payload)
        plan = {"action": "add", "net": net, "name": name, "city": city_raw,
                "fields": clean, "advanced": payload.get("advanced") or {},
                "note": _trim(payload.get("note")), "sourceTitle": _trim(payload.get("sourceTitle")),
                "sourceUrl": _trim(payload.get("sourceUrl"))}
        return {
            "ok": True, "errors": [], "warnings": warnings + notes, "changes": [],
            "id": plan_id, "files": files,
            "commitMessage": f"gui: 新增线路 {net} / {name}（{plan_id['uid']} / {plan_id['slug']}）",
            "planHash": self._plan_hash(plan), "summary": summary, "row": source_row,
        }

    # ---------- 新建线网 ----------
    def preview_add_network(self, payload):
        net = _trim(payload.get("net"))
        city = _trim(payload.get("city"))
        code = _trim(payload.get("cityCode"))
        slug = _trim(payload.get("citySlug"))
        if not net or not city or not code or not slug:
            raise GuiError("线网、城市、城市码、三字码均必填")
        if not re.fullmatch(r"\d{4}", code):
            raise GuiError(f"城市码必须是 4 位数字：{code or '（空）'}")
        if not re.fullmatch(r"[a-z]{3}", slug):
            raise GuiError(f"三字码必须是 3 位小写字母：{slug or '（空）'}")

        cities = self.read_cities()
        segments = self.read_net_segments()
        data = self._load()
        existing_nets = {_trim(r.get("线网")) for r in segments if _trim(r.get("线网"))}
        existing_nets |= {_trim(r.get("所属线网")) for r, _ in data["merged"] if _trim(r.get("所属线网"))}
        if net in existing_nets:
            raise GuiError(f"线网已存在：{net}。本版只支持新建线网，多段/编辑后续再加")

        city_row = next((r for r in cities if _trim(r.get("城市")) == city), None)
        if city_row:
            old_code = _trim(city_row.get("城市码"))
            old_slug = _trim(city_row.get("三字码"))
            if old_code and old_code != code:
                raise GuiError(f"城市已存在，城市码不一致：{city} 现有 {old_code}，本次 {code}")
            if old_slug and old_slug != slug:
                raise GuiError(f"城市已存在，三字码不一致：{city} 现有 {old_slug}，本次 {slug}")

        for r in cities:
            if _trim(r.get("城市")) == city:
                continue
            if _trim(r.get("城市码")) == code:
                raise GuiError(f"城市码 {code} 已被 {_trim(r.get('城市'))} 使用")
            if _trim(r.get("三字码")) == slug:
                raise GuiError(f"三字码 {slug} 已被 {_trim(r.get('城市'))} 使用")
        for r in segments:
            if _trim(r.get("城市码")) == code:
                raise GuiError(f"城市码 {code} 已被线网 {_trim(r.get('线网'))} / {_trim(r.get('城市'))} 使用")
            if _trim(r.get("三字码")) == slug:
                raise GuiError(f"三字码 {slug} 已被线网 {_trim(r.get('线网'))} / {_trim(r.get('城市'))} 使用")

        for r in segments:
            if _trim(r.get("线网")) == net and _trim(r.get("城市")) == city:
                raise GuiError(f"线网 + 城市已存在：{net} / {city}")

        plan = {
            "action": "add-network", "net": net, "city": city,
            "cityCode": code, "citySlug": slug,
            "note": _trim(payload.get("note")),
            "sourceTitle": _trim(payload.get("sourceTitle")),
            "sourceUrl": _trim(payload.get("sourceUrl")),
        }
        summary = f"{code} / {slug}"
        return {
            "ok": True, "errors": [],
            "warnings": self._source_meta_warnings(payload),
            "changes": [],
            "id": {"net": net, "city": city, "cityCode": code, "citySlug": slug,
                   "cityExists": bool(city_row)},
            "files": [CITY_REL, NETSEG_REL, OPLOG_REL],
            "commitMessage": f"gui: 新建线网 {net}（{summary}）",
            "planHash": self._plan_hash(plan), "summary": summary,
        }

    # ---------- 改名 ----------
    def _rename_conflicts(self, data, target, display, aliases):
        """同一线网内「显示名 / 曾用名 / 源表名」不得重复；跨线网允许同名。

        判重作用域是 (线网, 名称.strip().lower())，与 build.py 的 check_rename_keys 一致：
        只拿目标线路所在线网的全部源表线路来比。未改名的线路取源表名；已改名的线路取
        当前显示名 + 曾用名 + 源表名（build 的 aliases 也含源表名，两边范围保持对齐）。
        目标线路取「新显示名 + 新曾用名 + 源表名」。
        """
        net = target[0]
        renames = self._rename_index(data)
        keys = sorted({_line_key(row) for row, _origin in data["merged"] if _line_key(row)[0] == net})
        seen = {}
        errors = []
        for key in keys:
            if key == target:
                names = [display] + list(aliases) + [key[1]]
            else:
                rn = renames.get(key) or {}
                if _trim(rn.get("显示名称")):
                    names = [_trim(rn.get("显示名称"))] + self._rename_aliases(rn) + [key[1]]
                else:
                    names = [key[1]]
            for name in names:
                name = _trim(name)
                if not name:
                    continue
                other = seen.get((net, name.strip().lower()))
                if other is not None and other != key:
                    errors.append(f"{name}（{net} / {other[1]} 与 {net} / {key[1]}）")
                else:
                    seen[(net, name.strip().lower())] = key
        return sorted(set(errors))

    def preview_rename(self, payload):
        data = self._load()
        net, name = _trim(payload.get("net")), _trim(payload.get("name"))
        row, origin = self._find_line(data, net, name)
        if row is None:
            raise GuiError(f"找不到线路：{net} / {name}")
        key = _line_key(row)
        rn = self._rename_index(data).get(key) or {}
        display = _trim(payload.get("displayName")) or key[1]
        if not display:
            raise GuiError("显示名称不能为空")
        aliases = []
        for a in re.split(r"[,，、;；]+", _trim(payload.get("aliases"))):
            a = a.strip()
            if a and a != key[1] and a != display and a not in aliases:
                aliases.append(a)
        current_display = _trim(rn.get("显示名称")) or key[1]
        current_aliases = self._rename_aliases(rn) if rn else []
        if display == current_display and aliases == current_aliases:
            raise GuiError("没有实际变化")
        conflicts = self._rename_conflicts(data, key, display, aliases)
        if conflicts:
            raise GuiError("同一线网内显示名/曾用名重复", details=conflicts, code="conflict")
        changes = []
        if display != current_display:
            changes.append({"field": "显示名称", "old": current_display, "new": display})
        if aliases != current_aliases:
            changes.append({"field": "曾用名",
                            "old": "；".join(current_aliases), "new": "；".join(aliases)})
        summary = "；".join(f"{c['field']} {c['old'] or '空'} → {c['new'] or '空'}" for c in changes)
        plan = {"action": "rename", "net": net, "name": name,
                "displayName": display, "aliases": aliases,
                "note": _trim(payload.get("note")),
                "sourceTitle": _trim(payload.get("sourceTitle")),
                "sourceUrl": _trim(payload.get("sourceUrl"))}
        warnings = self._source_meta_warnings(payload)
        return {
            "ok": True, "errors": [], "warnings": warnings, "changes": changes, "id": {},
            "files": [RENAME_REL, VERIFY_REL, OPLOG_REL],
            "commitMessage": f"gui: 改名 {net} / {name}（{summary}）",
            "planHash": self._plan_hash(plan), "summary": summary,
            "displayName": display, "aliases": aliases,
        }

    def apply_rename(self, payload, plan_hash=""):
        preview = self.preview_rename(payload)
        if plan_hash and plan_hash != preview["planHash"]:
            raise PlanConflict()
        preflight = self._preflight()
        data = self._load()
        net, name = _trim(payload.get("net")), _trim(payload.get("name"))
        row, origin = self._find_line(data, net, name)
        if row is None:
            raise GuiError(f"找不到线路：{net} / {name}")
        payload = dict(payload)
        payload["_changes"] = preview["changes"]
        opid = _now_id()
        files = [RENAME_REL, VERIFY_REL, OPLOG_REL] + list(preflight.get("reference") or [])
        self._snapshot(files, opid, "改名", f"{net} / {name}", preview["summary"],
                       _trim(payload.get("sourceTitle")), _trim(payload.get("sourceUrl")),
                       _trim(payload.get("note")))
        try:
            rows = self.read_rename()
            kept = [r for r in rows
                    if (_trim(r.get("归属线网")), _trim(r.get("源表线路名称"))) != (net, name)]
            display, aliases = preview["displayName"], preview["aliases"]
            if display != name or aliases:
                kept.append({
                    "归属线网": net, "源表线路名称": name, "显示名称": display,
                    "曾用名": "；".join(aliases), "说明": _trim(payload.get("note")),
                    "日期": date.today().isoformat(),
                })
            self._write_csv(RENAME_REL, RENAME_FIELDS, kept, bom=True)
            detail = preview["summary"]
            self._write_verify_row(net, name, f"改名：{detail}。{_trim(payload.get('note'))}", payload)
            self._append_oplog(self._oplog_row(opid, "改名", f"{net} / {name}",
                                               preview["summary"], payload, opid))
            pipeline = self.run_pipeline()
            if not pipeline["ok"]:
                self._restore_snapshot(opid)
                self.run_pipeline(run_check=False)
                raise GuiError("改名后构建/校验失败，已回滚", details=[pipeline["log"][-4000:]],
                               code="pipeline", log=pipeline["log"])
            commit_files = [RENAME_REL, VERIFY_REL, OPLOG_REL] + GENERATED_PATHS + list(preflight.get("reference") or [])
            commit = self._commit(commit_files, self._commit_message(
                "改名", net, name, preview["summary"], payload, opid, pipeline))
        except Exception:
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": pipeline["log"],
                "summary": preview["summary"],
                "next": ["git show " + (commit or "HEAD")]}

    # ---------- ID 建议 ----------
    def _segments_for(self, net):
        rows = [r for r in self.read_net_segments() if _trim(r.get("线网")) == net]
        return [r for r in rows if _trim(r.get("状态")) in ("", "active")]

    def _next_free_slot(self, city_code, start=51, end=99):
        used = self._used_slots(city_code)
        for n in range(start, end + 1):
            if n not in used:
                return n
        return None

    def _used_slots(self, city_code):
        used = {}
        for r in self.read_mapping():
            if _trim(r.get("城市段")) == city_code:
                slot = _trim(r.get("槽位"))
                if slot.isdigit():
                    used[int(slot)] = f"{_trim(r.get('归属线网'))} / {_trim(r.get('线路名称'))}"
        for r in self.read_ledger():
            if _trim(r.get("城市段")) == city_code and _trim(r.get("状态")) in ("active", "reserved"):
                slot = _trim(r.get("槽位"))
                if slot.isdigit():
                    used.setdefault(int(slot), f"{_trim(r.get('归属线网'))} / {_trim(r.get('线路名称'))}")
        return used

    def suggest_id(self, net, name, city, fields, advanced):
        segments = self._segments_for(net)
        if not segments:
            raise GuiError(f"线网没有城市段配置：{net}，请先补 data/线网城市码段.csv")
        city_list = _split_cities(city)
        adv = advanced or {}
        seg = None
        adv_code = _trim(adv.get("cityCode"))
        adv_slug = _trim(adv.get("citySlug"))
        if adv_code:
            if not re.fullmatch(r"\d{4}", adv_code):
                raise GuiError(f"高级模式城市段必须是 4 位数字：{adv_code or '（空）'}",
                               details=["例：3100（上海）、1100（北京）"])
            seg = next((s for s in segments if _trim(s.get("城市码")) == adv_code), None)
            if not seg:
                raise GuiError(f"高级模式的城市段不在该线网：{adv_code}")
        if adv_slug and not re.fullmatch(r"[a-z]{3}", adv_slug):
            raise GuiError(f"高级模式城市三字码必须是 3 位小写字母：{adv_slug}",
                           details=["例：sha、bjs、hgh"])
        if seg is None:
            for s in segments:
                sc = _trim(s.get("城市"))
                if sc and name.startswith(sc):
                    seg = s
                    break
        if seg is None and city_list:
            for c in city_list:
                seg = next((s for s in segments if _trim(s.get("城市")) == c), None)
                if seg:
                    break
        if seg is None:
            seg = next((s for s in segments if _trim(s.get("角色")) == "primary"), segments[0])
        city_code = _trim(seg.get("城市码"))
        city_slug = adv_slug or _trim(seg.get("三字码"))
        segment_city = _trim(seg.get("城市"))
        if not city_code or not city_slug:
            raise GuiError(f"城市段缺少 4 位码或三字码：{segment_city}")

        slot_raw = _trim(adv.get("slot"))
        slot = None
        line_no = None
        rule = ""
        line_src = ""
        conflict_list = []
        if slot_raw:
            if not SLOT_RE.match(slot_raw):
                raise GuiError("高级模式槽位必须是 3 位数字")
            slot = int(slot_raw)
            line_no = slot - 900 if 900 <= slot <= 999 else slot
            rule, line_src = "手工", "手工"
        else:
            official = OFFICIAL_RE.search(_trim(fields.get("备考")))
            m = re.match(r"^(\d+)", name)
            s = S_LINE_RE.match(name)
            regional = ("市域" in name or "城际" in name or "市郊" in name
                        or "市域" in _trim(fields.get("线路性质"))
                        or "市郊" in _trim(fields.get("线路性质"))
                        or "城际" in _trim(fields.get("线路性质")))
            if "支线" in name:
                mm = re.search(r"(\d+)", name)
                if not mm:
                    raise GuiError("独立支线需要在高级模式指定主线号/槽位")
                main = int(mm.group(1))
                slot = 900 + main
                line_no = main
                rule, line_src = "支线900+主线", "名称"
            elif official:
                slot = int(official.group(1))
                line_no = slot
                rule, line_src = "备注数字", "备注"
            elif m:
                slot = int(m.group(1))
                line_no = slot
                rule, line_src = "名称数字", "名称"
            elif s:
                slot = 50 + int(s.group(1))
                line_no = slot
                rule, line_src = "S线51+", "S线"
            elif regional:
                slot = self._next_free_slot(city_code)
                if slot is None:
                    raise GuiError("51+ 号段已用尽")
                line_no = slot
                rule, line_src = "市域51+", "市域补号"
            else:
                raise GuiError("无法自动编号（非数字/非S/非市域）；请用高级模式指定槽位")
        if slot is None or not (0 <= slot <= 999):
            raise GuiError("槽位不合法")
        if slot == 900:
            raise GuiError("槽位 900 保留，不能占用")
        used = self._used_slots(city_code)
        if slot in used:
            conflict_list.append(f"{city_code}{slot:03d} 已被 {used[slot]} 占用")
        uid = f"{city_code}{slot:03d}"
        slug = f"{city_slug}-{slot:03d}"
        if not re.fullmatch(r"\d{4}", city_code):
            raise GuiError(f"城市段必须是 4 位数字：{city_code or '（空）'}")
        if not SLUG_RE.match(slug):
            raise GuiError(f"外部短码格式不合法：{slug}（应为 3 位小写字母-3 位数字）")
        for r in self.read_mapping():
            if _trim(r.get("内部ID")) == uid:
                conflict_list.append(f"内部 ID {uid} 已被 {_trim(r.get('归属线网'))} / {_trim(r.get('线路名称'))} 占用")
            if _trim(r.get("外部短码")) == slug:
                conflict_list.append(f"外部短码 {slug} 已被 {_trim(r.get('归属线网'))} / {_trim(r.get('线路名称'))} 占用")
        ledger_required = slot == 0 or slot >= 51
        ledger_type = _trim(adv.get("ledgerType"))
        if not ledger_type and ledger_required:
            ledger_type = self._default_ledger_type(name, _trim(fields.get("线路性质")), slot)
        return {
            "cityCode": city_code, "citySlug": city_slug, "segmentCity": segment_city,
            "lineNo": line_no, "slot": f"{slot:03d}", "uid": uid, "slug": slug,
            "rule": rule, "lineSrc": line_src, "conflicts": conflict_list,
            "ledgerRequired": ledger_required, "ledgerType": ledger_type,
        }

    def _default_ledger_type(self, name, kind, slot):
        if slot == 0:
            return "环线"
        if 900 <= slot <= 999:
            return "支线"
        if S_LINE_RE.match(name):
            return "S线"
        if "机场" in name or "磁浮" in name:
            return "机场/磁浮"
        if "城际" in name or "城际" in kind:
            return "城际"
        return "市域"

    # ---------- 写入 ----------
    def _write_fixups_for_changes(self, net, name, base_row, changes, note):
        rows, _ = self._read_csv(FIXUPS_REL)
        by_field = {}
        kept = []
        for r in rows:
            key = (_trim(r.get("所属线网")), _trim(r.get("线路名称")))
            field = _trim(r.get("字段"))
            if key == (net, name):
                by_field.setdefault(field, []).append(r)
            else:
                kept.append(r)
        for c in changes:
            field, new = c["field"], _norm_text(c["new"])
            base = _norm_text(_trim(base_row.get(field, "")))
            existing = by_field.pop(field, [])
            if new == base:
                continue
            if existing:
                row = dict(existing[0])
                row["值"] = new
                row["说明"] = note
                kept.append(row)
            else:
                kept.append({"所属线网": net, "线路名称": name, "字段": field, "值": new, "说明": note})
        for field, rows_ in by_field.items():
            kept.extend(rows_)
        self._write_csv(FIXUPS_REL, FIXUP_FIELDS, kept, bom=False)

    def _write_verify_row(self, net, name, detail, payload, action="manual"):
        rows, _ = self._read_csv(VERIFY_REL)
        note = _trim(payload.get("note"))
        detail = _trim(detail).rstrip("。；; ")
        if not note and not _trim(payload.get("sourceTitle")) and not _trim(payload.get("sourceUrl")):
            detail = (detail + "。本地快速修正") if detail else "本地快速修正"
        row = {
            "所属线网": net, "线路": name, "规则代码": action, "结论": "已补录",
            "说明": detail, "来源标题": _trim(payload.get("sourceTitle")) or "本地快速修正",
            "来源URL": _trim(payload.get("sourceUrl")), "核对日期": date.today().isoformat(),
            "佐证URL": _trim(payload.get("evidenceUrl")),
        }
        out = []
        replaced = False
        for r in rows:
            same = (_trim(r.get("所属线网")), _trim(r.get("线路")), _trim(r.get("规则代码")),
                    _trim(r.get("来源URL"))) == (net, name, action, row["来源URL"])
            if same:
                if not replaced:
                    out.append(row)
                    replaced = True
                continue
            out.append(r)
        if not replaced:
            out.append(row)
        self._write_csv(VERIFY_REL, VERIFY_FIELDS, out, bom=True)

    def _oplog_row(self, opid, action, obj, summary, payload, backup, related="", result="成功"):
        return {
            "操作ID": opid, "时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
            "动作": action, "对象": obj, "摘要": summary,
            "说明": _trim(payload.get("note")),
            "来源标题": _trim(payload.get("sourceTitle")), "来源URL": _trim(payload.get("sourceUrl")),
            "备份目录": f"{REV_DIR_REL}/{opid}", "关联操作": related, "结果": result,
        }

    def _commit_message(self, action_text, net, name, summary, payload, opid, pipeline):
        changes = payload.get("_changes") or []
        body = [f"操作：{action_text}", f"对象：{net} / {name}"]
        if changes:
            body.append("变更：")
            body.extend(f"- {c['field']}: {c['old'] or '空'} → {c['new'] or '空'}" for c in changes)
        source_title = _trim(payload.get("sourceTitle"))
        source_url = _trim(payload.get("sourceUrl"))
        if source_title or source_url:
            body.append(f"来源：{source_title}")
            if source_url:
                body.append(f"      {source_url}")
        else:
            body.append("来源：未填写（本地快速修正）")
        body.append(f"备份：{REV_DIR_REL}/{opid}（本机快照）")
        if payload.get("_skipBuild"):
            body.append("模式：仅保存（未重建）")
        elif pipeline:
            tail = "；".join(f"{s['name']} {s['rc']}" for s in pipeline.get("steps", []))
            body.append(f"构建：{tail}")
        return f"gui: {action_text} {net} / {name}（{summary}） [{opid}]\n\n" + "\n".join(body)

    def _snapshot_files_for_edit(self, origin, preflight):
        files = [OVERLAY_REL, VERIFY_REL, OPLOG_REL] if origin == "overlay" else [FIXUPS_REL, VERIFY_REL, OPLOG_REL]
        files += list(preflight.get("reference") or []) + [BASELINE_REL]
        return files

    def apply_edit(self, payload, plan_hash="", skip_build=False):
        preview = self.preview_edit(payload)
        if plan_hash and plan_hash != preview["planHash"]:
            raise PlanConflict()
        preflight = self._preflight(allow_reference=bool(payload.get("includeReferenceChanges")))
        data = self._load()
        net, name = _trim(payload.get("net")), _trim(payload.get("name"))
        row, origin = self._find_line(data, net, name)
        changes = preview["changes"]
        payload = dict(payload)
        payload["_changes"] = changes
        payload["_skipBuild"] = bool(skip_build)
        opid = _now_id()
        files = self._snapshot_files_for_edit(origin, preflight)
        self._snapshot(files, opid, "改字段", f"{net} / {name}", preview["summary"],
                       _trim(payload.get("sourceTitle")), _trim(payload.get("sourceUrl")),
                       _trim(payload.get("note")))
        data_files = ([OVERLAY_REL if origin == "overlay" else FIXUPS_REL, VERIFY_REL, OPLOG_REL]
                      + list(preflight.get("reference") or []))
        try:
            if origin == "overlay":
                overlay = self.read_overlay()
                for r in overlay:
                    if _line_key(r) == (net, name):
                        for c in changes:
                            r[c["field"]] = c["new"]
                        break
                self._write_csv(OVERLAY_REL, SOURCE_FIELDS, overlay, bom=True)
            else:
                self._write_fixups_for_changes(net, name, row, changes, _trim(payload.get("note")))
            detail = "；".join(f"{c['field']} {c['old'] or '空'} → {c['new'] or '空'}" for c in changes)
            self._write_verify_row(net, name, f"{detail}。{_trim(payload.get('note'))}", payload)
            self._append_oplog(self._oplog_row(opid, "改字段", f"{net} / {name}", preview["summary"],
                                               payload, opid, result="待重建" if skip_build else "成功"))
            if skip_build:
                rc, out = self.run_validate()
                if rc != 0:
                    self._restore_snapshot(opid)
                    raise GuiError("数据校验未通过，已回滚", details=[out[-4000:]],
                                   code="validation", log=out)
                commit = self._commit(data_files, self._commit_message(
                    "改字段", net, name, preview["summary"], payload, opid, None))
                self._set_pending(opid, "改字段", f"{net} / {name}", preview["summary"])
                return {"ok": True, "operationId": opid, "commit": commit or "", "log": out,
                        "buildSkipped": True, "pendingRebuild": self.pending_rebuild(),
                        "summary": preview["summary"],
                        "next": ["重建（GUI 顶栏“重建”）后再发布"]}
            # 之前“仅保存新增/移除”留下的 pending 会让总数与旧基线不一致；
            # 全量重建时顺带接受基线，否则 check_site 的“data.js 含数据基线”会失败。
            need_baseline = bool(self.pending_rebuild())
            pipeline = self.run_pipeline(accept_baseline=need_baseline)
            if not pipeline["ok"]:
                self._restore_snapshot(opid)
                self.run_pipeline(run_check=False)
                raise GuiError("构建/校验失败，已回滚", details=[pipeline["log"][-4000:]], code="pipeline", log=pipeline["log"])
            commit_files = data_files + GENERATED_PATHS + ([BASELINE_REL] if need_baseline else [])
            commit = self._commit(commit_files,
                                  self._commit_message("改字段", net, name, preview["summary"], payload, opid, pipeline))
        except Exception:
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": pipeline["log"],
                "buildSkipped": False, "pendingRebuild": None,
                "summary": preview["summary"],
                "next": ["git show " + (commit or "HEAD"), "python -X utf8 tools/publish.py -m \"data: ...\""]}

    def apply_add(self, payload, plan_hash="", skip_build=False):
        preview = self.preview_add(payload)
        if plan_hash and plan_hash != preview["planHash"]:
            raise PlanConflict()
        preflight = self._preflight(allow_reference=bool(payload.get("includeReferenceChanges")))
        net, name = _trim(payload.get("net")), _trim(payload.get("name"))
        plan_id = preview["id"]
        row = dict(preview["row"])
        payload = dict(payload)
        payload["_changes"] = []
        payload["_skipBuild"] = bool(skip_build)
        opid = _now_id()
        data_files = [OVERLAY_REL, MAPPING_REL, AUDIT_REL, VERIFY_REL, OPLOG_REL]
        if plan_id["ledgerRequired"]:
            data_files.append(LEDGER_REL)
        data_files += list(preflight.get("reference") or [])
        files = data_files + [BASELINE_REL]
        self._snapshot(files, opid, "新增线路", f"{net} / {name}", preview["summary"],
                       _trim(payload.get("sourceTitle")), _trim(payload.get("sourceUrl")),
                       _trim(payload.get("note")))
        try:
            overlay = self.read_overlay()
            overlay.append(row)
            self._write_csv(OVERLAY_REL, SOURCE_FIELDS, overlay, bom=True)

            mapping = self.read_mapping()
            next_no = 2
            for r in mapping:
                try:
                    next_no = max(next_no, int(_trim(r.get("源表行号"))) + 1)
                except Exception:
                    pass
            mapping.append({
                "源表行号": str(next_no), "归属线网": net, "线路名称": name,
                "所在城市": _trim(row.get("所在城市")), "城市段": plan_id["cityCode"],
                "城市三字码": plan_id["citySlug"], "线路号": str(plan_id["lineNo"] or ""),
                "槽位": plan_id["slot"], "线路号来源": plan_id["lineSrc"],
                "内部ID": plan_id["uid"], "外部短码": plan_id["slug"], "规则": plan_id["rule"],
                "状态": "proposed", "备注": f"GUI 新增 {date.today().isoformat()}",
            })
            self._write_csv(MAPPING_REL, MAPPING_FIELDS, mapping, bom=True)

            audit = self.read_audit()
            audit.append({"源表行号": str(next_no), "归属线网": net, "线路名称": name,
                          "旧内部ID": "", "旧外部短码": "",
                          "新内部ID": plan_id["uid"], "新外部短码": plan_id["slug"]})
            self._write_csv(AUDIT_REL, AUDIT_FIELDS, audit, bom=True)

            if plan_id["ledgerRequired"]:
                ledger = self.read_ledger()
                ledger.append({"城市段": plan_id["cityCode"], "城市": plan_id["segmentCity"],
                               "三字码": plan_id["citySlug"], "槽位": plan_id["slot"],
                               "归属线网": net, "线路名称": name, "类型": plan_id["ledgerType"],
                               "状态": "active", "备注": f"GUI 新增 {date.today().isoformat()}"})
                self._write_csv(LEDGER_REL, LEDGER_FIELDS, ledger, bom=True)

            self._write_verify_row(net, name, f"GUI 新增线路 {plan_id['uid']}/{plan_id['slug']}。{_trim(payload.get('note'))}", payload)
            self._append_oplog(self._oplog_row(opid, "新增线路", f"{net} / {name}", preview["summary"],
                                               payload, opid, result="待重建" if skip_build else "成功"))
            if skip_build:
                rc, out = self.run_validate()
                if rc != 0:
                    self._restore_snapshot(opid)
                    raise GuiError("数据校验未通过，已回滚", details=[out[-4000:]],
                                   code="validation", log=out)
                commit = self._commit(data_files, self._commit_message(
                    "新增线路", net, name, preview["summary"], payload, opid, None))
                self._set_pending(opid, "新增线路", f"{net} / {name}", preview["summary"])
                return {"ok": True, "operationId": opid, "commit": commit or "", "log": out,
                        "buildSkipped": True, "pendingRebuild": self.pending_rebuild(),
                        "summary": preview["summary"],
                        "next": ["重建（GUI 顶栏“重建”）后再发布"]}
            pipeline = self.run_pipeline(accept_baseline=True)
            if not pipeline["ok"]:
                self._restore_snapshot(opid)
                self.run_pipeline(run_check=False)
                raise GuiError("构建/校验失败，已回滚", details=[pipeline["log"][-4000:]], code="pipeline", log=pipeline["log"])
            commit = self._commit(data_files + [BASELINE_REL] + GENERATED_PATHS,
                                  self._commit_message("新增线路", net, name, preview["summary"], payload, opid, pipeline))
        except Exception:
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": pipeline["log"],
                "buildSkipped": False, "pendingRebuild": None,
                "summary": preview["summary"],
                "next": ["git show " + (commit or "HEAD"), "python -X utf8 tools/publish.py -m \"data: 新增线路\""]}

    # ---------- 新建线网（写入） ----------
    def apply_add_network(self, payload, plan_hash=""):
        preview = self.preview_add_network(payload)
        if plan_hash and plan_hash != preview["planHash"]:
            raise PlanConflict()
        self._preflight()
        net = _trim(payload.get("net"))
        city = _trim(payload.get("city"))
        code = _trim(payload.get("cityCode"))
        slug = _trim(payload.get("citySlug"))
        note = _trim(payload.get("note"))
        summary = preview["summary"]
        opid = _now_id()
        files = [CITY_REL, NETSEG_REL, OPLOG_REL]
        self._snapshot(files, opid, "新建线网", net, summary,
                       _trim(payload.get("sourceTitle")), _trim(payload.get("sourceUrl")), note)
        try:
            cities = self.read_cities()
            city_row = next((r for r in cities if _trim(r.get("城市")) == city), None)
            city_changed = False
            if city_row is None:
                cities.append({"城市": city, "城市码": code, "三字码": slug,
                               "来源": "GUI 新建", "状态": "confirmed", "备注": note})
                city_changed = True
            else:
                if not _trim(city_row.get("城市码")):
                    city_row["城市码"] = code
                    city_changed = True
                if not _trim(city_row.get("三字码")):
                    city_row["三字码"] = slug
                    city_changed = True
            if city_changed:
                self._write_csv(CITY_REL, CITY_FIELDS, cities, bom=True)

            segments = self.read_net_segments()
            segments.append({"线网": net, "城市": city, "城市码": code, "三字码": slug,
                             "角色": "primary", "状态": "active", "来源": "GUI 新建", "备注": note})
            self._write_csv(NETSEG_REL, NETSEG_FIELDS, segments, bom=True)

            self._append_oplog(self._oplog_row(opid, "新建线网", net, summary, payload, opid))
            rc, out = self.run_validate()
            if rc != 0:
                raise GuiError("数据校验未通过，已回滚", details=[out[-4000:]],
                               code="validation", log=out)
            source_title = _trim(payload.get("sourceTitle"))
            source_url = _trim(payload.get("sourceUrl"))
            msg = (f"gui: 新建线网 {net}（{summary}） [{opid}]\n\n"
                   f"操作：新建线网\n对象：{net}\n城市：{city}\n城市段：{summary}\n"
                   f"来源：{source_title or '未填写（本地快速修正）'}")
            if source_url:
                msg += f"\n      {source_url}"
            msg += f"\n备份：{REV_DIR_REL}/{opid}（本机快照）"
            commit = self._commit(files, msg)
        except Exception:
            self._restore_snapshot(opid)
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": out,
                "summary": summary,
                "next": ["到「新增线路」页选择该线网并加线", "零线路时站点不会变化"]}

    # ---------- 撤销 / 恢复 ----------
    def undo(self, opid, reason=""):
        ops = self.read_ops()
        if not ops:
            raise GuiError("没有可撤销的操作")
        last = ops[-1]
        if _trim(last.get("操作ID")) != _trim(opid):
            raise GuiError("只支持一键撤销最近一次；更早的改动请用 git revert 或“恢复快照”", code="undo")
        return self.restore_backup(opid, force=True, action="撤销", reason=reason)

    def restore_backup(self, opid, force=False, action="恢复快照", reason=""):
        ops = self.read_ops()
        if ops and _trim(ops[-1].get("操作ID")) != _trim(opid) and not force:
            raise GuiError("不是最近一次操作；确认要整体恢复请传 force", code="undo")
        manifest = self._read_json((Path(REV_DIR_REL) / opid / "manifest.json").as_posix())
        if not manifest:
            raise GuiError(f"找不到快照 {opid}", code="backup")
        self.require_git()
        reason = _trim(reason)
        files = list((manifest.get("files") or {}).keys())
        opid_new = _now_id()
        self._snapshot(files + [OPLOG_REL, BASELINE_REL], opid_new, action, manifest.get("object", ""),
                       f"恢复 {opid}", "", "", reason)
        try:
            self._restore_snapshot(opid)
            self._append_oplog({"操作ID": opid_new, "时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                                "动作": action, "对象": manifest.get("object", ""),
                                "摘要": f"恢复到 {opid} 之前", "说明": reason, "来源标题": "", "来源URL": "",
                                "备份目录": f"{REV_DIR_REL}/{opid_new}", "关联操作": opid, "结果": "成功"})
            pipeline = self.run_pipeline(accept_baseline=True)
            if not pipeline["ok"]:
                self._restore_snapshot(opid_new)
                self.run_pipeline(run_check=False)
                raise GuiError("恢复后构建失败，已退回", details=[pipeline["log"][-4000:]], code="pipeline", log=pipeline["log"])
            msg = f"gui: {action} {opid}（{manifest.get('summary', '')}） [{opid_new}]\n\n关联操作：{opid}\n备份：{REV_DIR_REL}/{opid_new}"
            if reason:
                msg += f"\n撤销原因：{reason}"
            commit = self._commit(files + [OPLOG_REL, BASELINE_REL] + GENERATED_PATHS, msg)
        except Exception:
            raise
        return {"ok": True, "operationId": opid_new, "commit": commit or "", "log": pipeline["log"]}

    # ---------- 源表手改吸收 ----------
    def source_drift(self):
        head = self._head_file(SOURCE_REL)
        if head is None:
            return {"available": False, "added": [], "removed": [], "modified": [], "blocked": []}
        head = head.lstrip("\ufeff")
        def parse(text):
            reader = csv.DictReader(io.StringIO(text))
            rows = [dict(r) for r in reader]
            return [r for r in rows if _trim(r.get("所属线网"))]
        old = parse(head)
        new = self.read_source()
        old_map = {_line_key(r): r for r in old}
        new_map = {_line_key(r): r for r in new}
        added = sorted(set(new_map) - set(old_map))
        removed = sorted(set(old_map) - set(new_map))
        modified = []
        blocked = []
        for key in sorted(set(old_map) & set(new_map)):
            for field in SOURCE_FIELDS:
                a = _norm_text(_trim(old_map[key].get(field)))
                b = _norm_text(_trim(new_map[key].get(field)))
                if a == b:
                    continue
                item = {"net": key[0], "name": key[1], "field": field, "old": a, "new": b}
                if field in EDITABLE_FIELDS:
                    modified.append(item)
                else:
                    blocked.append(item)
        return {"available": True, "added": added, "removed": removed,
                "modified": modified, "blocked": blocked}

    def absorb_source_drift(self, include_reference=False):
        drift = self.source_drift()
        if not drift.get("available"):
            raise GuiError("无法读取 HEAD 中的源表")
        if drift["added"] or drift["removed"] or drift["blocked"]:
            details = []
            details += [f"新增行：{a} / {b}" for a, b in drift["added"]]
            details += [f"删除行：{a} / {b}" for a, b in drift["removed"]]
            details += [f"不可吸收字段：{x['net']} / {x['name']} {x['field']}" for x in drift["blocked"]]
            raise GuiError("源表手改包含新增/删除/不可吸收字段，请先恢复或改用新增页", details=details, code="drift")
        if not drift["modified"]:
            raise GuiError("源表没有可吸收的字段改动", code="drift")
        preflight = self._preflight(allow_reference=include_reference, allow_source_dirty=True)
        head = self._head_file(SOURCE_REL)
        head = head.lstrip("\ufeff") if head else ""
        old_rows = [dict(r) for r in csv.DictReader(io.StringIO(head)) if _trim(r.get("所属线网"))]
        base_map = {_line_key(r): r for r in old_rows}
        opid = _now_id()
        files = [SOURCE_REL, FIXUPS_REL, VERIFY_REL, OPLOG_REL] + (preflight.get("reference") or [])
        summary = "；".join(f"{x['net']}/{x['name']} {x['field']} {x['old'] or '空'}→{x['new'] or '空'}"
                            for x in drift["modified"])
        self._snapshot(files, opid, "吸收源表手改", "源表", summary, "本地手动修改（GUI 外）", "local://source-csv", "")
        by_line = {}
        for x in drift["modified"]:
            by_line.setdefault((x["net"], x["name"]), []).append(x)
        try:
            for key, items in by_line.items():
                base = base_map.get(key, {})
                changes = [{"field": x["field"], "old": x["old"], "new": x["new"]} for x in items]
                self._write_fixups_for_changes(key[0], key[1], base, changes, "GUI 外手改吸收")
                detail = "；".join(f"{x['field']} {x['old'] or '空'} → {x['new'] or '空'}" for x in items)
                self._write_verify_row(key[0], key[1], f"GUI 外手改吸收：{detail}",
                                       {"sourceTitle": "本地手动修改（GUI 外）",
                                        "sourceUrl": "local://source-csv"})
            self._restore_paths([SOURCE_REL])
            self._append_oplog({"操作ID": opid, "时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                                "动作": "吸收源表手改", "对象": "源表", "摘要": summary,
                                "来源标题": "本地手动修改（GUI 外）", "来源URL": "local://source-csv",
                                "备份目录": f"{REV_DIR_REL}/{opid}", "关联操作": "", "结果": "成功"})
            need_baseline = bool(self.pending_rebuild())
            pipeline = self.run_pipeline(accept_baseline=need_baseline)
            if not pipeline["ok"]:
                self._restore_snapshot(opid)
                self.run_pipeline(run_check=False)
                raise GuiError("吸收后构建失败，已回滚", details=[pipeline["log"][-4000:]], code="pipeline", log=pipeline["log"])
            msg = (f"gui: 吸收源表手改（{len(drift['modified'])} 处） [{opid}]\n\n"
                   f"变更：{summary}\n来源：本地手动修改（GUI 外）\n备份：{REV_DIR_REL}/{opid}")
            commit = self._commit(files + GENERATED_PATHS + ([BASELINE_REL] if need_baseline else []), msg)
        except Exception:
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": pipeline["log"],
                "summary": summary, "count": len(drift["modified"])}

    # ---------- 移除本地新增 ----------
    def remove_local_line(self, net, name):
        net, name = _trim(net), _trim(name)
        data = self._load()
        row, origin = self._find_line(data, net, name)
        if row is None or origin != "overlay":
            raise GuiError("只能移除本地新增线路（data/新增线路.csv）")
        self._preflight()
        opid = _now_id()
        files = [OVERLAY_REL, MAPPING_REL, AUDIT_REL, LEDGER_REL, FIXUPS_REL, RENAME_REL,
                 OPLOG_REL, BASELINE_REL]
        summary = f"移除本地新增 {net} / {name}"
        self._snapshot(files, opid, "移除本地新增", f"{net} / {name}", summary, "", "", "")
        try:
            overlay = [r for r in self.read_overlay() if _line_key(r) != (net, name)]
            self._write_csv(OVERLAY_REL, SOURCE_FIELDS, overlay, bom=True)
            mapping = [r for r in self.read_mapping()
                       if (_trim(r.get("归属线网")), _trim(r.get("线路名称"))) != (net, name)]
            self._write_csv(MAPPING_REL, MAPPING_FIELDS, mapping, bom=True)
            audit = [r for r in self.read_audit()
                     if (_trim(r.get("归属线网")), _trim(r.get("线路名称"))) != (net, name)]
            self._write_csv(AUDIT_REL, AUDIT_FIELDS, audit, bom=True)
            ledger = [r for r in self.read_ledger()
                      if (_trim(r.get("归属线网")), _trim(r.get("线路名称"))) != (net, name)]
            self._write_csv(LEDGER_REL, LEDGER_FIELDS, ledger, bom=True)
            fixups = [r for r in self.read_fixups()
                      if (_trim(r.get("所属线网")), _trim(r.get("线路名称"))) != (net, name)]
            self._write_csv(FIXUPS_REL, FIXUP_FIELDS, fixups, bom=False)
            rename = [r for r in self.read_rename()
                      if (_trim(r.get("归属线网")), _trim(r.get("源表线路名称"))) != (net, name)]
            self._write_csv(RENAME_REL, RENAME_FIELDS, rename, bom=True)
            self._append_oplog({"操作ID": opid, "时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                                "动作": "移除本地新增", "对象": f"{net} / {name}", "摘要": summary,
                                "来源标题": "", "来源URL": "", "备份目录": f"{REV_DIR_REL}/{opid}",
                                "关联操作": "", "结果": "成功"})
            pipeline = self.run_pipeline(accept_baseline=True)
            if not pipeline["ok"]:
                self._restore_snapshot(opid)
                self.run_pipeline(run_check=False)
                raise GuiError("移除后构建失败，已回滚", details=[pipeline["log"][-4000:]], code="pipeline", log=pipeline["log"])
            commit = self._commit(files + GENERATED_PATHS,
                                  f"gui: 移除本地新增 {net} / {name} [{opid}]\n\n备份：{REV_DIR_REL}/{opid}")
        except Exception:
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": pipeline["log"]}

    # ---------- 基线 / 重建 ----------
    def accept_baseline(self):
        self._preflight()
        opid = _now_id()
        files = [BASELINE_REL, OPLOG_REL]
        self._snapshot(files, opid, "接受基线", "数据基线", "接受当前数据为基线", "", "", "")
        try:
            pipeline = self.run_pipeline(accept_baseline=True)
            if not pipeline["ok"]:
                self._restore_snapshot(opid)
                self.run_pipeline(run_check=False)
                raise GuiError("接受基线失败，已回滚", details=[pipeline["log"][-4000:]], code="pipeline", log=pipeline["log"])
            self._append_oplog({"操作ID": opid, "时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                                "动作": "接受基线", "对象": "数据基线", "摘要": "接受当前数据为基线",
                                "来源标题": "", "来源URL": "", "备份目录": f"{REV_DIR_REL}/{opid}",
                                "关联操作": "", "结果": "成功"})
            commit = self._commit(files + GENERATED_PATHS,
                                  f"gui: 接受数据基线 [{opid}]\n\n备份：{REV_DIR_REL}/{opid}")
        except Exception:
            raise
        return {"ok": True, "operationId": opid, "commit": commit or "", "log": pipeline["log"]}

    def rebuild(self):
        pipeline = self.run_pipeline(accept_baseline=True)
        if not pipeline["ok"]:
            return {"ok": False, "log": pipeline["log"], "error": "构建/校验失败"}
        changed = self.changed_paths(GENERATED_PATHS)
        baseline_changed = self.changed_paths([BASELINE_REL])
        commit = ""
        if changed or baseline_changed:
            opid = _now_id()
            self._append_oplog({"操作ID": opid, "时间": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
                                "动作": "重建", "对象": "生成物", "摘要": "重建覆盖生成物",
                                "来源标题": "", "来源URL": "", "备份目录": "", "关联操作": "", "结果": "成功"})
            commit = self._commit(list(GENERATED_PATHS) + [BASELINE_REL, OPLOG_REL],
                                  f"gui: 重建 [{opid}]\n\n生成物由 build.py 重新生成。") or ""
        return {"ok": True, "log": pipeline["log"], "changed": changed, "commit": commit}

    # ---------- 发布 ----------
    def _append_publish_log(self, message, rc, output):
        base = self.path(REV_DIR_REL)
        base.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        with (base / "publish.log").open("a", encoding="utf-8", newline="\n") as f:
            f.write(f"===== {stamp} =====\n")
            f.write(f"message: {message}\nrc: {rc}\n")
            f.write((output or "").rstrip() + "\n\n")

    def publish(self, message=""):
        """把当前已提交状态同步到发布仓库并 push。

        只走现有 tools/publish.py；主仓库没有 remote，不推主仓库。
        发布失败不回滚本地数据；调用方负责展示日志和重试。
        """
        self.require_git()
        dirty = [e for e in self.git_status() if e["cls"] != "backup"]
        if dirty:
            raise GuiError("工作区有未提交改动，先保存/提交再发布",
                           details=[f"{e['status']} {e['path']}" for e in dirty],
                           code="dirty-publish")
        if self.pending_rebuild():
            raise GuiError("有仅保存未重建的修改，先重建再发布", code="pending-rebuild")
        if not (self.root / "tools" / "publish.py").exists():
            raise GuiError("缺少 tools/publish.py，无法发布", code="publish")
        if not (self.root / ".scratch" / "publish" / ".git").exists():
            raise GuiError("发布目录未配置：.scratch/publish/.git 不存在；先按部署指南初始化发布仓库",
                           code="publish")
        try:
            check = subprocess.run(
                ["git", "-C", ".scratch/publish", "rev-parse", "--is-inside-work-tree"],
                cwd=self.root, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                text=True, encoding="utf-8", errors="replace", timeout=30,
            )
        except Exception as e:
            raise GuiError("发布目录检查失败", details=[str(e)], code="publish")
        if check.returncode != 0 or check.stdout.strip() != "true":
            raise GuiError("发布目录不是有效的独立 git 仓库：.scratch/publish",
                           details=[check.stderr.strip()], code="publish")
        msg = _trim(message) or f"data: GUI 发布 {datetime.now().strftime('%Y-%m-%d %H:%M')}"
        cmd = [sys.executable, "-X", "utf8", "tools/publish.py", "-m", msg]
        try:
            p = subprocess.run(
                cmd, cwd=self.root, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                text=True, encoding="utf-8", errors="replace", timeout=180,
                env={**os.environ, "PYTHONIOENCODING": "utf-8", "GIT_TERMINAL_PROMPT": "0"},
            )
            rc, out = p.returncode, p.stdout or ""
        except subprocess.TimeoutExpired as e:
            rc, out = 124, f"发布超时：{e}"
        self._append_publish_log(msg, rc, out)
        if rc != 0:
            raise GuiError("发布失败，本地数据已保存", details=[out[-4000:]],
                           code="publish", log=out)
        publish_commit = ""
        try:
            q = subprocess.run(["git", "-C", ".scratch/publish", "rev-parse", "--short", "HEAD"],
                               cwd=self.root, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                               text=True, encoding="utf-8", errors="replace", timeout=30)
            if q.returncode == 0:
                publish_commit = q.stdout.strip()
        except Exception:
            pass
        return {"ok": True, "message": msg, "log": out, "liveUrl": LIVE_URL,
                "publishCommit": publish_commit}
