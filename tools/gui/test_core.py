# -*- coding: utf-8 -*-
"""线路编辑器核心测试。

运行：python -X utf8 tools/gui/test_core.py

测试在 .scratch/gui-tests/ 下创建临时 git 仓库（已被 .gitignore 忽略），
每个用例独立复制真实数据与 build.py，不修改当前工作区。
"""
from __future__ import annotations

import csv
import json
import shutil
import subprocess
import sys
import time
import unittest
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from tools.gui.core import (  # noqa: E402
    AUDIT_REL, BASELINE_REL, CITY_REL, NETSEG_REL, OPLOG_FIELDS, OPLOG_REL, PENDING_REL, FIXUPS_REL, GENERATED_PATHS,
    MAPPING_REL, OVERLAY_REL, RENAME_REL, RENAME_FIELDS, SOURCE_REL, VERIFY_REL, Workspace,
    GuiError, _line_key,
)

TEST_BASE = ROOT / ".scratch" / "gui-tests"


def git(cwd, *args, check=True):
    p = subprocess.run(["git", *args], cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                       text=True, encoding="utf-8", errors="replace")
    if check and p.returncode != 0:
        raise AssertionError(f"git {' '.join(args)} 失败：{p.stdout}")
    return p


def read_rows(path):
    with open(path, encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def write_rows(path, fields, rows):
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, lineterminator="\r\n")
        w.writeheader()
        w.writerows(rows)


def read_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def make_repo():
    TEST_BASE.mkdir(parents=True, exist_ok=True)
    tmp = TEST_BASE / f"case-{int(time.time())}-{uuid.uuid4().hex[:6]}"
    tmp.mkdir()
    shutil.copy2(ROOT / "build.py", tmp / "build.py")
    shutil.copy2(ROOT / ".gitignore", tmp / ".gitignore")
    shutil.copy2(ROOT / SOURCE_REL, tmp / SOURCE_REL)
    # check_site.py（smoke_http 会复制进来）要求根目录 CHANGELOG.md 存在。
    shutil.copy2(ROOT / "CHANGELOG.md", tmp / "CHANGELOG.md")
    shutil.copytree(ROOT / "data", tmp / "data")
    (tmp / "tools").mkdir()
    shutil.copy2(ROOT / "tools" / "validate_ids.py", tmp / "tools" / "validate_ids.py")
    git(tmp, "init", "-q")
    git(tmp, "config", "user.name", "GUI Test")
    git(tmp, "config", "user.email", "gui-test@example.invalid")
    git(tmp, "add", "-A")
    git(tmp, "commit", "-q", "-m", "base")
    return tmp


def payload_add(net="上海", name="21号线", city="上海", fields=None, advanced=None):
    return {
        "net": net, "name": name, "city": city,
        "fields": fields or {"编组": "6A", "最高运营时速": "80", "运营里程": "28.0",
                             "车站数": "18", "配属列车数": "20", "自动化运行程度": "GoA4",
                             "线路性质": "干线"},
        "advanced": advanced or {},
        "note": "测试新增", "sourceTitle": "本地测试", "sourceUrl": "https://example.invalid/line",
    }


def payload_add_network(net="测试线网", city="测试城", city_code="8910", city_slug="tst",
                        note="测试建网"):
    # 合成线网/城市/码段：不得与 data/ 现有数据（含港铁、澳门）重名或重码。
    # 快照 2026-12-14：8910 / tst / 测试城 / 测试线网 均未被占用。
    return {
        "net": net, "city": city, "cityCode": city_code, "citySlug": city_slug,
        "note": note, "sourceTitle": "本地测试", "sourceUrl": "https://example.invalid/network",
    }


def payload_edit(net="上海", name="1号线", changes=None):
    return {
        "net": net, "name": name, "changes": changes or {"车站数": "29"},
        "note": "测试修改", "sourceTitle": "本地测试", "sourceUrl": "https://example.invalid/fix",
    }


def payload_rename(net="上海", name="1号线", display="1号线（新）", aliases="老一号线"):
    return {
        "net": net, "name": name, "displayName": display, "aliases": aliases,
        "note": "测试改名", "sourceTitle": "本地测试", "sourceUrl": "https://example.invalid/rename",
    }


def rename_row(net, source, display, aliases=""):
    """一行 data/线路改名.csv（G006：同线网判重用例直接写表）。"""
    return {
        "归属线网": net, "源表线路名称": source, "显示名称": display,
        "曾用名": aliases, "说明": "", "日期": "",
    }


def run_build(tmp):
    """在临时仓库里直接跑 build.py（构建级用例共用）。"""
    return subprocess.run(
        [sys.executable, "-X", "utf8", "build.py"], cwd=tmp,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        text=True, encoding="utf-8", errors="replace",
    )


class GuiCoreTest(unittest.TestCase):
    def setUp(self):
        self.tmp = make_repo()
        self.ws = Workspace(self.tmp)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def apply_add(self, payload):
        prev = self.ws.preview_add(payload)
        self.assertFalse(prev["id"]["conflicts"], prev["id"]["conflicts"])
        return self.ws.apply_add(payload, prev["planHash"]), prev

    def apply_add_network(self, payload):
        prev = self.ws.preview_add_network(payload)
        return self.ws.apply_add_network(payload, prev["planHash"]), prev

    def seed_city_province(self, city="测试城", province="安徽", region="内地", order="999"):
        """合成城市必须有 城市省份.csv 归属，build.py 才肯收新线（该参考表不由 GUI 写）。"""
        path = self.tmp / "data" / "城市省份.csv"
        rows = read_rows(path)
        self.assertFalse(any(r["城市"] == city for r in rows))
        rows.append({"城市": city, "省级": province, "地区": region,
                     "排序": order, "备注": "测试合成城市"})
        write_rows(path, list(rows[0].keys()), rows)
        git(self.tmp, "add", "data/城市省份.csv")
        git(self.tmp, "commit", "-q", "-m", f"test: seed {city} province")

    def test_state_and_health(self):
        state = self.ws.state()
        # 快照 2026-12-26：367（源表 338 + 本地新增 29）/ 线网 48
        self.assertEqual(state["meta"]["total"], 367)
        self.assertEqual(state["meta"]["sourceTotal"], 338)
        self.assertEqual(state["meta"]["overlayTotal"], 29)
        self.assertEqual(len(state["networks"]), 48)
        self.assertEqual(sum(n["lineCount"] for n in state["networks"]), 367)
        self.assertEqual(state["siteUrl"], "/site/index.html")
        self.assertIsNone(state["meta"]["pendingRebuild"])
        self.assertEqual(self.ws.health_check()["level"], "green")

    def test_add_regular_line(self):
        before_total = self.ws.state()["meta"]["total"]
        res, prev = self.apply_add(payload_add())
        self.assertEqual(prev["id"]["uid"], "3100021")
        self.assertEqual(prev["id"]["slug"], "sha-021")
        self.assertTrue(res["commit"])
        self.assertIn("gui: 新增线路", git(self.tmp, "log", "-1", "--format=%s").stdout)
        overlay = read_rows(self.tmp / OVERLAY_REL)
        self.assertIn(("上海", "21号线"), [_line_key(r) for r in overlay])
        mapping = read_rows(self.tmp / MAPPING_REL)
        self.assertIn("3100021", [r["内部ID"] for r in mapping])
        audit = read_rows(self.tmp / AUDIT_REL)
        self.assertEqual(len(audit), len(mapping))
        # B5：新增后数据基线必须跟着 +1（快照 2026-12-14：365 → 366）
        self.assertEqual(read_json(self.tmp / BASELINE_REL)["total"], before_total + 1)
        changed = git(self.tmp, "-c", "core.quotepath=false", "log", "-1", "--name-only",
                      "--format=").stdout
        self.assertIn(BASELINE_REL, changed.splitlines())
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_add_s_line_ledger(self):
        res, prev = self.apply_add(payload_add("南京都市圈", "S5号线", "南京"))
        self.assertEqual(prev["id"]["uid"], "3201055")
        self.assertEqual(prev["id"]["ledgerType"], "S线")
        ledger = read_rows(self.tmp / "data" / "线路槽位.csv")
        self.assertTrue(any(r["归属线网"] == "南京都市圈" and r["线路名称"] == "S5号线"
                            and r["槽位"] == "055" and r["类型"] == "S线" for r in ledger))

    def test_add_branch_ledger(self):
        res, prev = self.apply_add(payload_add("深圳", "7号线支线", "深圳"))
        self.assertEqual(prev["id"]["slot"], "907")
        self.assertEqual(prev["id"]["ledgerType"], "支线")
        ledger = read_rows(self.tmp / "data" / "线路槽位.csv")
        self.assertTrue(any(r["线路名称"] == "7号线支线" and r["槽位"] == "907"
                            and r["类型"] == "支线" for r in ledger))

    def test_add_network_creates_city_and_segment(self):
        res, prev = self.apply_add_network(payload_add_network())
        self.assertEqual(prev["summary"], "8910 / tst")
        self.assertTrue(res["commit"])
        state = self.ws.state()
        net = next(n for n in state["networks"] if n["name"] == "测试线网")
        self.assertEqual(net["lineCount"], 0)
        self.assertEqual(net["segments"][0]["citySlug"], "tst")
        cities = read_rows(self.tmp / CITY_REL)
        self.assertTrue(any(r["城市"] == "测试城" and r["城市码"] == "8910" and r["三字码"] == "tst"
                            for r in cities))
        segs = read_rows(self.tmp / NETSEG_REL)
        self.assertTrue(any(r["线网"] == "测试线网" and r["城市码"] == "8910"
                            and r["角色"] == "primary" for r in segs))
        self.assertEqual(self.ws.health_check()["level"], "green")
        rc, out = self.ws.run_validate()
        self.assertEqual(rc, 0, out)
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_add_network_duplicate_city_code(self):
        self.apply_add_network(payload_add_network())
        with self.assertRaises(GuiError):
            self.ws.preview_add_network(payload_add_network(
                net="测试线网二", city="测试城二", city_code="8910", city_slug="tsu"))

    def test_add_network_duplicate_city_slug(self):
        self.apply_add_network(payload_add_network())
        with self.assertRaises(GuiError):
            self.ws.preview_add_network(payload_add_network(
                net="测试线网三", city="测试城三", city_code="8911", city_slug="tst"))

    def test_add_network_city_code_mismatch(self):
        self.apply_add_network(payload_add_network())
        with self.assertRaises(GuiError):
            self.ws.preview_add_network(payload_add_network(
                net="测试线网二", city="测试城", city_code="8911", city_slug="tst"))

    def test_add_line_under_new_network(self):
        self.seed_city_province()
        before_net_count = self.ws.state()["meta"]["netCount"]
        self.apply_add_network(payload_add_network())
        res, prev = self.apply_add(payload_add(
            "测试线网", "荃湾线", "测试城", advanced={"slot": "001"}))
        self.assertEqual(prev["id"]["uid"], "8910001")
        self.assertEqual(prev["id"]["slug"], "tst-001")
        state = self.ws.state()
        net = next(n for n in state["networks"] if n["name"] == "测试线网")
        self.assertEqual(net["lineCount"], 1)
        # 快照 2026-12-14：新增线网前 48 个线网，加线后 49
        self.assertEqual(state["meta"]["netCount"], before_net_count + 1)
        rc, out = self.ws.run_validate()
        self.assertEqual(rc, 0, out)

    def test_undo_add_network(self):
        res, _ = self.apply_add_network(payload_add_network())
        self.ws.undo(res["operationId"])
        cities = read_rows(self.tmp / CITY_REL)
        segs = read_rows(self.tmp / NETSEG_REL)
        self.assertFalse(any(r["城市"] == "测试城" for r in cities))
        self.assertFalse(any(r["线网"] == "测试线网" for r in segs))
        state = self.ws.state()
        self.assertFalse(any(n["name"] == "测试线网" for n in state["networks"]))
        rc, out = self.ws.run_validate()
        self.assertEqual(rc, 0, out)

    def test_add_network_requires_clean_reference(self):
        p = self.tmp / NETSEG_REL
        p.write_text(p.read_text(encoding="utf-8-sig") + "\r\n", encoding="utf-8-sig")
        with self.assertRaises(GuiError) as ctx:
            self.ws.apply_add_network(payload_add_network(), "")
        self.assertEqual(ctx.exception.code, "dirty-reference")

    def test_conflict_blocks_and_writes_nothing(self):
        before = (self.tmp / OVERLAY_REL).read_bytes()
        with self.assertRaises(GuiError):
            self.ws.preview_add(payload_add("上海", "2号线", "上海"))
        self.assertEqual((self.tmp / OVERLAY_REL).read_bytes(), before)
        self.assertEqual(git(self.tmp, "log", "--oneline", "-1", "--format=%s").stdout.strip(),
                         "base")

    def test_duplicate_blocks(self):
        with self.assertRaises(GuiError):
            self.ws.preview_add(payload_add("上海", "1号线", "上海"))

    def test_edit_source_line_and_undo(self):
        prev = self.ws.preview_edit(payload_edit())
        res = self.ws.apply_edit(payload_edit(), prev["planHash"])
        self.assertTrue(res["commit"])
        fixups = read_rows(self.tmp / FIXUPS_REL)
        self.assertTrue(any(r["所属线网"] == "上海" and r["线路名称"] == "1号线"
                            and r["字段"] == "车站数" and r["值"] == "29" for r in fixups))
        def sh_row():
            cleaned = read_rows(self.tmp / "data" / "线路数据_清洗版.csv")
            return next(r for r in cleaned if r["所属线网"] == "上海" and r["线路名称"] == "1号线")
        self.assertEqual(sh_row()["车站数"], "29")
        self.ws.undo(res["operationId"])
        self.assertEqual(sh_row()["车站数"], "28")
        self.assertIn("gui: 撤销", git(self.tmp, "log", "-1", "--format=%s").stdout)
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_edit_overlay_line_directly(self):
        self.apply_add(payload_add())
        prev = self.ws.preview_edit(payload_edit("上海", "21号线", {"车站数": "19"}))
        self.ws.apply_edit(payload_edit("上海", "21号线", {"车站数": "19"}), prev["planHash"])
        overlay = read_rows(self.tmp / OVERLAY_REL)
        row = next(r for r in overlay if r["线路名称"] == "21号线")
        self.assertEqual(row["车站数"], "19")
        fixups = read_rows(self.tmp / FIXUPS_REL)
        self.assertFalse(any(r["线路名称"] == "21号线" for r in fixups))

    def test_noop_does_not_commit(self):
        with self.assertRaises(GuiError):
            self.ws.preview_edit(payload_edit(changes={"车站数": "28"}))
        self.assertEqual(git(self.tmp, "log", "--oneline", "-1", "--format=%s").stdout.strip(),
                         "base")

    def test_unit_normalization(self):
        prev = self.ws.preview_edit(payload_edit(changes={"车站数": "29站", "运营里程": "45.5km"}))
        self.assertEqual({c["field"]: c["new"] for c in prev["changes"]},
                         {"车站数": "29", "运营里程": "45.5"})
        self.assertTrue(prev["warnings"])

    def test_structural_drift_blocks(self):
        mapping = read_rows(self.tmp / MAPPING_REL)
        mapping[1]["内部ID"] = mapping[0]["内部ID"]
        with open(self.tmp / MAPPING_REL, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(mapping[0].keys()), lineterminator="\r\n")
            w.writeheader()
            w.writerows(mapping)
        health = self.ws.health_check()
        self.assertEqual(health["level"], "red")  # validate 失败不能被“结构文件脏”降级成黄
        prev = self.ws.preview_edit(payload_edit())
        with self.assertRaises(GuiError) as ctx:
            self.ws.apply_edit(payload_edit(), prev["planHash"])
        self.assertEqual(ctx.exception.code, "dirty-structural")
        git(self.tmp, "restore", "--", MAPPING_REL)
        self.assertEqual(self.ws.health_check()["level"], "green")

    def test_source_drift_absorb(self):
        rows = read_rows(self.tmp / SOURCE_REL)
        for r in rows:
            if (_line_key(r) == ("上海", "1号线")):
                r["车站数"] = "30"
                break
        with open(self.tmp / SOURCE_REL, "w", encoding="utf-8-sig", newline="") as f:
            w = csv.DictWriter(f, fieldnames=list(rows[0].keys()), lineterminator="\r\n")
            w.writeheader()
            w.writerows(rows)
        drift = self.ws.source_drift()
        self.assertTrue(any(x["net"] == "上海" and x["name"] == "1号线" and x["field"] == "车站数"
                            for x in drift["modified"]))
        # 多行字段里的 CRLF/LF 不应被当成字段改动
        self.assertEqual(len(drift["modified"]), 1, drift["modified"])
        self.assertEqual(drift["blocked"], [])
        self.assertEqual(drift["added"], [])
        self.assertEqual(drift["removed"], [])
        res = self.ws.absorb_source_drift()
        self.assertTrue(res["commit"])
        self.assertEqual(git(self.tmp, "status", "--porcelain", "--", SOURCE_REL).stdout.strip(), "")
        fixups = read_rows(self.tmp / FIXUPS_REL)
        self.assertTrue(any(r["线路名称"] == "1号线" and r["字段"] == "车站数" and r["值"] == "30"
                            for r in fixups))
        cleaned = read_rows(self.tmp / "data" / "线路数据_清洗版.csv")
        row = next(r for r in cleaned if r["所属线网"] == "上海" and r["线路名称"] == "1号线")
        self.assertEqual(row["车站数"], "30")

    def test_generated_drift_rebuild(self):
        self.ws.run_pipeline(accept_baseline=True, run_check=False)
        data_js = self.tmp / "site" / "data.js"
        original = data_js.read_text(encoding="utf-8")
        data_js.write_text(original + "\n// manual\n", encoding="utf-8")
        self.assertIn("generated", {d["cls"] for d in self.ws.health_check()["dirty"]})
        self.ws.rebuild()
        self.assertEqual(data_js.read_text(encoding="utf-8"), original)

    def test_remove_local_line(self):
        before_total = self.ws.state()["meta"]["total"]
        self.apply_add(payload_add())
        self.ws.remove_local_line("上海", "21号线")
        self.assertFalse(any(_line_key(r) == ("上海", "21号线")
                             for r in read_rows(self.tmp / OVERLAY_REL)))
        self.assertFalse(any(r["内部ID"] == "3100021"
                             for r in read_rows(self.tmp / MAPPING_REL)))
        self.assertEqual(self.ws.state()["meta"]["total"], before_total)
        # B5：移除后基线回到操作前的总数（快照 2026-12-14：366 → 365）
        self.assertEqual(read_json(self.tmp / BASELINE_REL)["total"], before_total)
        self.assertEqual(self.ws.health_check()["level"], "green")

    def test_edit_without_source(self):
        payload = {"net": "上海", "name": "1号线", "changes": {"编组": "8B"},
                   "note": "", "sourceTitle": "", "sourceUrl": "", "evidenceUrl": ""}
        prev = self.ws.preview_edit(payload)
        self.assertTrue(prev["ok"])
        self.assertTrue(any("建议填写" in w for w in prev["warnings"]))
        res = self.ws.apply_edit(payload, prev["planHash"])
        self.assertTrue(res["commit"])
        fixups = read_rows(self.tmp / FIXUPS_REL)
        self.assertTrue(any(r["所属线网"] == "上海" and r["线路名称"] == "1号线"
                            and r["字段"] == "编组" and r["值"] == "8B" for r in fixups))
        verify = read_rows(self.tmp / VERIFY_REL)
        row = next(r for r in verify if r["所属线网"] == "上海" and r["线路"] == "1号线"
                   and r["规则代码"] == "manual")
        self.assertEqual(row["来源标题"], "本地快速修正")
        self.assertEqual(row["来源URL"], "")
        self.assertIn("本地快速修正", row["说明"])

    def test_add_without_source(self):
        payload = payload_add("上海", "22号线", "上海")
        payload.update({"note": "", "sourceTitle": "", "sourceUrl": ""})
        prev = self.ws.preview_add(payload)
        self.assertTrue(prev["ok"])
        self.assertTrue(any("建议填写" in w for w in prev["warnings"]))
        self.assertEqual(prev["id"]["uid"], "3100022")
        res = self.ws.apply_add(payload, prev["planHash"])
        self.assertTrue(res["commit"])
        verify = read_rows(self.tmp / VERIFY_REL)
        row = next(r for r in verify if r["所属线网"] == "上海" and r["线路"] == "22号线"
                   and r["规则代码"] == "manual")
        self.assertEqual(row["来源标题"], "本地快速修正")
        self.assertEqual(row["来源URL"], "")

    # ---------- B：仅保存 / 待重建 ----------
    def test_skip_build_edit_only(self):
        before = {rel: (self.tmp / rel).read_bytes() if (self.tmp / rel).exists() else None
                  for rel in GENERATED_PATHS}
        prev = self.ws.preview_edit(payload_edit())
        res = self.ws.apply_edit(payload_edit(), prev["planHash"], skip_build=True)
        self.assertTrue(res["buildSkipped"])
        self.assertIsNotNone(res["pendingRebuild"])
        self.assertEqual(res["pendingRebuild"]["opid"], res["operationId"])
        self.assertIn("仅保存", git(self.tmp, "log", "-1", "--format=%B").stdout)
        self.assertIn("待重建", self.ws.read_ops()[-1]["结果"])
        # 只写数据文件，不重建生成物
        self.assertFalse((self.tmp / "site" / "data.js").exists())
        for rel in GENERATED_PATHS:
            after = (self.tmp / rel).read_bytes() if (self.tmp / rel).exists() else None
            self.assertEqual(after, before[rel], rel)
        fixups = read_rows(self.tmp / FIXUPS_REL)
        self.assertTrue(any(r["线路名称"] == "1号线" and r["字段"] == "车站数" and r["值"] == "29"
                            for r in fixups))
        self.assertEqual(self.ws.pending_rebuild()["opid"], res["operationId"])
        self.assertIsNotNone(self.ws.state()["meta"]["pendingRebuild"])
        health = self.ws.health_check()
        self.assertEqual(health["level"], "yellow")
        self.assertTrue(any("有仅保存未重建的修改" in m for m in health["messages"]))
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_skip_build_add_only(self):
        before_total = self.ws.state()["meta"]["total"]
        prev = self.ws.preview_add(payload_add())
        res = self.ws.apply_add(payload_add(), prev["planHash"], skip_build=True)
        self.assertTrue(res["buildSkipped"])
        self.assertIn(("上海", "21号线"), [_line_key(r) for r in read_rows(self.tmp / OVERLAY_REL)])
        self.assertFalse((self.tmp / "site" / "data.js").exists())
        # 快照 2026-12-14：365 → 366
        self.assertEqual(self.ws.state()["meta"]["total"], before_total + 1)
        # 没跑构建，基线仍是旧的（操作前总数），等待重建
        self.assertEqual(read_json(self.tmp / BASELINE_REL)["total"], before_total)
        self.assertIsNotNone(self.ws.pending_rebuild())
        self.assertEqual(self.ws.health_check()["level"], "yellow")

    def test_skip_add_then_full_edit_accepts_baseline(self):
        before_total = self.ws.state()["meta"]["total"]
        prev_add = self.ws.preview_add(payload_add())
        self.ws.apply_add(payload_add(), prev_add["planHash"], skip_build=True)
        self.assertIsNotNone(self.ws.pending_rebuild())
        # 仅保存还没重建：基线仍停留在操作前总数（快照 2026-12-14：365）
        self.assertEqual(read_json(self.tmp / BASELINE_REL)["total"], before_total)
        prev = self.ws.preview_edit(payload_edit())
        res = self.ws.apply_edit(payload_edit(), prev["planHash"])  # 保存并重建
        self.assertFalse(res["buildSkipped"])
        self.assertIsNone(self.ws.pending_rebuild())
        self.assertEqual(read_json(self.tmp / BASELINE_REL)["total"], before_total + 1)
        self.assertEqual(self.ws.state()["meta"]["total"], before_total + 1)
        self.assertEqual(self.ws.health_check()["level"], "green")
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_two_skip_builds_then_rebuild_clears_pending(self):
        for value in ("29", "30"):
            prev = self.ws.preview_edit(payload_edit(changes={"车站数": value}))
            res = self.ws.apply_edit(payload_edit(changes={"车站数": value}),
                                     prev["planHash"], skip_build=True)
        self.assertEqual(self.ws.pending_rebuild()["opid"], res["operationId"])
        out = self.ws.rebuild()
        self.assertTrue(out["ok"], out)
        self.assertIsNone(self.ws.pending_rebuild())
        self.assertTrue((self.tmp / "site" / "data.js").exists())
        cleaned = read_rows(self.tmp / "data" / "线路数据_清洗版.csv")
        row = next(r for r in cleaned if r["所属线网"] == "上海" and r["线路名称"] == "1号线")
        self.assertEqual(row["车站数"], "30")
        self.assertEqual(self.ws.health_check()["level"], "green")
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_skip_build_blocks_publish(self):
        self._fake_publish(
            "import pathlib\n"
            "pathlib.Path('publish_called.txt').write_text('called', encoding='utf-8')\n"
        )
        prev = self.ws.preview_edit(payload_edit())
        self.ws.apply_edit(payload_edit(), prev["planHash"], skip_build=True)
        with self.assertRaises(GuiError) as ctx:
            self.ws.publish("data: test")
        self.assertEqual(ctx.exception.code, "pending-rebuild")
        self.assertFalse((self.tmp / "publish_called.txt").exists())

    def test_skip_build_undo_restores_and_clears_pending(self):
        before_total = self.ws.state()["meta"]["total"]
        prev = self.ws.preview_edit(payload_edit())
        res = self.ws.apply_edit(payload_edit(), prev["planHash"], skip_build=True)
        self.assertIsNotNone(self.ws.pending_rebuild())
        self.ws.undo(res["operationId"])
        self.assertIsNone(self.ws.pending_rebuild())
        cleaned = read_rows(self.tmp / "data" / "线路数据_清洗版.csv")
        row = next(r for r in cleaned if r["所属线网"] == "上海" and r["线路名称"] == "1号线")
        self.assertEqual(row["车站数"], "28")
        self.assertEqual(read_json(self.tmp / BASELINE_REL)["total"], before_total)
        self.assertEqual(self.ws.health_check()["level"], "green")
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    # ---------- C：操作说明 ----------
    def test_oplog_note_and_legacy_backfill(self):
        payload = payload_edit()
        payload["note"] = "测试说明 ABC"
        prev = self.ws.preview_edit(payload)
        self.ws.apply_edit(payload, prev["planHash"], skip_build=True)
        self.assertEqual(self.ws.operations()[0]["note"], "测试说明 ABC")
        self.assertEqual((self.ws.read_ops()[-1].get("说明") or "").strip(), "测试说明 ABC")
        # 旧 CSV（没有“说明”列）：从 manifest 的 note 回填
        legacy_fields = [f for f in OPLOG_FIELDS if f != "说明"]
        write_rows(self.tmp / OPLOG_REL, legacy_fields, [{
            "操作ID": "GUI-LEGACY-1", "时间": "2026-01-01 00:00:00", "动作": "改字段",
            "对象": "上海 / 1号线", "摘要": "旧操作", "来源标题": "", "来源URL": "",
            "备份目录": "revisions/gui/GUI-LEGACY-1", "关联操作": "", "结果": "成功",
        }])
        mdir = self.tmp / "revisions" / "gui" / "GUI-LEGACY-1"
        mdir.mkdir(parents=True, exist_ok=True)
        (mdir / "manifest.json").write_text(json.dumps(
            {"id": "GUI-LEGACY-1", "note": "旧快照里的说明"}, ensure_ascii=False),
            encoding="utf-8")
        ops = self.ws.operations()
        self.assertEqual(ops[0]["id"], "GUI-LEGACY-1")
        self.assertEqual(ops[0]["note"], "旧快照里的说明")

    # ---------- D：撤销原因 ----------
    def test_undo_reason_recorded(self):
        prev = self.ws.preview_edit(payload_edit())
        res = self.ws.apply_edit(payload_edit(), prev["planHash"], skip_build=True)
        undo_res = self.ws.undo(res["operationId"], reason="撤销原因 ABC")
        body = git(self.tmp, "log", "-1", "--format=%B").stdout
        self.assertIn("撤销原因：撤销原因 ABC", body)
        self.assertEqual(self.ws.operations()[0]["note"], "撤销原因 ABC")
        self.assertEqual((self.ws.read_ops()[-1].get("说明") or "").strip(), "撤销原因 ABC")
        manifest = read_json(self.tmp / "revisions" / "gui" / undo_res["operationId"] / "manifest.json")
        self.assertEqual(manifest["note"], "撤销原因 ABC")

    # ---------- E：ID 预检 ----------
    def test_suggest_id_advanced_validation(self):
        with self.assertRaises(GuiError):
            self.ws.preview_add(payload_add("上海", "22号线", "上海", advanced={"citySlug": "999"}))
        prev = self.ws.preview_add(payload_add("上海", "22号线", "上海", advanced={"citySlug": "bjs"}))
        self.assertEqual(prev["id"]["slug"], "bjs-022")
        with self.assertRaises(GuiError) as ctx:
            self.ws.preview_add(payload_add("上海", "22号线", "上海", advanced={"slot": "900"}))
        self.assertIn("900", ctx.exception.message)
        with self.assertRaises(GuiError):
            self.ws.preview_add(payload_add("上海", "22号线", "上海", advanced={"cityCode": "1101"}))
        with self.assertRaises(GuiError):
            self.ws.preview_add(payload_add("上海", "22号线", "上海", advanced={"cityCode": "110"}))

    # ---------- F：多值分隔符 ----------
    def test_multi_value_separators(self):
        for raw in ("杭州, 绍兴", "杭州、绍兴"):
            prev = self.ws.preview_edit(payload_edit(changes={"所在城市": raw}))
            self.assertEqual(prev["changes"][0]["new"], "杭州，绍兴")
        prev = self.ws.preview_edit(payload_edit(changes={"所在城市": "杭州 / 绍兴"}))
        self.assertEqual(prev["changes"][0]["new"], "杭州，绍兴")
        self.assertTrue(any("检测到 /" in w for w in prev["warnings"]), prev["warnings"])
        prev2 = self.ws.preview_add(payload_add("上海", "23号线", "杭州 / 绍兴"))
        self.assertTrue(any("检测到 /" in w for w in prev2["warnings"]), prev2["warnings"])
        self.assertEqual(prev2["row"]["所在城市"], "杭州，绍兴")

    def test_health_flags_slash_in_multi_fields(self):
        rows = read_rows(self.tmp / SOURCE_REL)
        row = next(r for r in rows if _line_key(r) == ("上海", "1号线"))
        row["线路特点"] = (row["线路特点"] + " / 大小交路").strip()
        write_rows(self.tmp / SOURCE_REL, list(rows[0].keys()), rows)
        git(self.tmp, "add", SOURCE_REL)
        git(self.tmp, "commit", "-q", "-m", "test slash")
        health = self.ws.health_check()
        self.assertEqual(health["level"], "yellow")
        self.assertTrue(any("多值字段含 /" in m and "线路特点" in m and "上海 / 1号线" in m
                            for m in health["messages"]), health["messages"])

    def _fake_publish(self, body, make_repo=True):
        if make_repo:
            pub = self.tmp / ".scratch" / "publish"
            pub.mkdir(parents=True, exist_ok=True)
            git(pub, "init", "-q")
            git(pub, "config", "user.name", "Publish Test")
            git(pub, "config", "user.email", "publish@example.invalid")
            (pub / "README.txt").write_text("fake publish repo\n", encoding="utf-8")
            git(pub, "add", "-A")
            git(pub, "commit", "-q", "-m", "fake publish base")
        (self.tmp / "tools" / "publish.py").write_text(body, encoding="utf-8")
        # 发布前置要求工作区干净；把假脚本提交掉，否则会被判成未提交改动。
        git(self.tmp, "add", "tools/publish.py")
        git(self.tmp, "commit", "-q", "-m", "fake publish script")

    def test_publish_success_with_fake_script(self):
        self._fake_publish(
            "import pathlib, sys\n"
            "pathlib.Path('publish_called.txt').write_text(' '.join(sys.argv[1:]), encoding='utf-8')\n"
            "print('fake publish ok')\n"
        )
        res = self.ws.publish("data: test publish")
        self.assertTrue(res["ok"])
        self.assertEqual(res["liveUrl"], "https://metro.jimmylianqwq.top/")
        marker = (self.tmp / "publish_called.txt").read_text(encoding="utf-8")
        self.assertIn("data: test publish", marker)
        self.assertTrue((self.tmp / "revisions" / "gui" / "publish.log").exists())
        self.assertIn("fake publish ok", res["log"])

    def test_publish_failure_with_fake_script(self):
        self._fake_publish("import sys\nprint('boom')\nsys.exit(1)\n")
        with self.assertRaises(GuiError) as ctx:
            self.ws.publish("data: test fail")
        self.assertEqual(ctx.exception.code, "publish")
        self.assertIn("boom", ctx.exception.log)

    def test_publish_requires_clean_worktree(self):
        (self.tmp / "README.md").write_text("dirty\n", encoding="utf-8")
        with self.assertRaises(GuiError) as ctx:
            self.ws.publish("data: test")
        self.assertEqual(ctx.exception.code, "dirty-publish")

    def test_publish_requires_config(self):
        self._fake_publish("print('x')\n", make_repo=False)
        with self.assertRaises(GuiError) as ctx:
            self.ws.publish("data: test")
        self.assertEqual(ctx.exception.code, "publish")

    def data_line(self, net, name):
        text = (self.tmp / "site" / "data.js").read_text(encoding="utf-8")
        raw = text.split("window.METRO = ", 1)[1].strip().rstrip(";")
        data = json.loads(raw)
        return next(x for x in data["lines"]
                    if x["net"] == net and (x["name"] == name or name in (x.get("aliases") or [])))

    def test_rename_source_line_keeps_slug_and_aliases(self):
        prev = self.ws.preview_rename(payload_rename())
        self.assertIn("显示名称", [c["field"] for c in prev["changes"]])
        res = self.ws.apply_rename(payload_rename(), prev["planHash"])
        self.assertTrue(res["commit"])
        rename = read_rows(self.tmp / RENAME_REL)
        self.assertTrue(any(r["归属线网"] == "上海" and r["源表线路名称"] == "1号线"
                            and r["显示名称"] == "1号线（新）" for r in rename))
        line = self.data_line("上海", "1号线")
        self.assertEqual(line["slug"], "sha-001")
        self.assertEqual(line["name"], "1号线（新）")
        self.assertIn("1号线", line["aliases"])
        self.assertIn("老一号线", line["aliases"])
        mapping = read_rows(self.tmp / MAPPING_REL)
        self.assertTrue(any(r["归属线网"] == "上海" and r["线路名称"] == "1号线"
                            and r["外部短码"] == "sha-001" for r in mapping))
        detail = self.ws.line_detail("上海", "1号线")["line"]
        self.assertEqual(detail["displayName"], "1号线（新）")
        self.assertIn("老一号线", detail["aliases"])
        self.assertEqual(git(self.tmp, "status", "--porcelain").stdout.strip(), "")

    def test_rename_local_line_and_remove_cleans_table(self):
        self.apply_add(payload_add())
        prev = self.ws.preview_rename(payload_rename("上海", "21号线", "21号线（东延）", ""))
        self.ws.apply_rename(payload_rename("上海", "21号线", "21号线（东延）", ""), prev["planHash"])
        self.assertTrue(any(r["源表线路名称"] == "21号线" for r in read_rows(self.tmp / RENAME_REL)))
        self.ws.remove_local_line("上海", "21号线")
        self.assertFalse(any(r["源表线路名称"] == "21号线" for r in read_rows(self.tmp / RENAME_REL)))

    def test_rename_conflict_and_noop(self):
        self.ws.apply_rename(payload_rename("上海", "2号线", "二号线", ""),
                             self.ws.preview_rename(payload_rename("上海", "2号线", "二号线", ""))["planHash"])
        with self.assertRaises(GuiError) as ctx:
            self.ws.preview_rename(payload_rename("上海", "1号线", "二号线", ""))
        self.assertEqual(ctx.exception.code, "conflict")
        with self.assertRaises(GuiError):
            self.ws.preview_rename(payload_rename("上海", "1号线", "1号线", ""))
        with self.assertRaises(GuiError):
            self.ws.preview_rename(payload_rename("上海", "1号线", "", ""))

    def test_rename_empty_and_unmatched_build_fails(self):
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [{
            "归属线网": "上海", "源表线路名称": "不存在的线", "显示名称": "测试",
            "曾用名": "", "说明": "", "日期": "",
        }])
        p = subprocess.run([sys.executable, "-X", "utf8", "build.py"], cwd=self.tmp,
                           stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                           text=True, encoding="utf-8", errors="replace")
        self.assertNotEqual(p.returncode, 0)
        self.assertIn("未命中源表", p.stdout)

    # ---------- G006：改名判重按线网 ----------
    def drop_rename_row(self, net, name):
        """清掉临时仓库里某条改名行并提交，让用例不依赖生产数据当前是否已改名。"""
        rows = read_rows(self.tmp / RENAME_REL)
        kept = [r for r in rows if (r["归属线网"], r["源表线路名称"]) != (net, name)]
        if len(kept) == len(rows):
            return
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, kept)
        git(self.tmp, "add", RENAME_REL)
        git(self.tmp, "commit", "-q", "-m", f"test: 清掉改名行 {net} / {name}")

    def test_rename_same_display_across_networks_allowed(self):
        # 北京 / S1 → S1线 已占用显示名；温州 / S1号线 → S1线 跨线网同名允许。
        self.drop_rename_row("温州", "S1号线")
        slug = self.ws.line_detail("温州", "S1号线")["line"]["computed"]["slug"]
        self.assertTrue(slug)
        payload = payload_rename("温州", "S1号线", "S1线", "")
        prev = self.ws.preview_rename(payload)
        self.assertTrue(prev["ok"])
        self.assertEqual(prev["displayName"], "S1线")
        res = self.ws.apply_rename(payload, prev["planHash"])
        self.assertTrue(res["commit"])

        text = (self.tmp / "site" / "data.js").read_text(encoding="utf-8")
        data = json.loads(text.split("window.METRO = ", 1)[1].strip().rstrip(";"))
        named = [line for line in data["lines"] if line["name"] == "S1线"]
        self.assertGreaterEqual(len(named), 2, [line["net"] for line in named])
        nets = {line["net"] for line in named}
        self.assertIn("北京", nets)
        self.assertIn("温州", nets)
        wenzhou = next(line for line in named if line["net"] == "温州")
        self.assertEqual(wenzhou["slug"], slug)  # 改名保 ID（slug 不变）
        self.assertEqual(self.data_line("温州", "S1线")["name"], "S1线")
        self.assertEqual(self.data_line("温州", "S1线")["slug"], slug)

    def test_rename_same_network_conflict_rejected(self):
        # 同线网源表名：温州 / S1号线 未改名，也参与比较。
        self.drop_rename_row("温州", "S1号线")
        with self.assertRaises(GuiError) as ctx:
            self.ws.preview_rename(payload_rename("温州", "S2号线", "S1号线", ""))
        self.assertEqual(ctx.exception.code, "conflict")
        self.assertIn("同一线网内显示名/曾用名重复", str(ctx.exception))
        self.assertIn("同一线网内显示名/曾用名重复", ctx.exception.message)

        # 同线网源表名：上海 / 2号线 未改名，写进曾用名也算重复。
        with self.assertRaises(GuiError) as ctx:
            self.ws.preview_rename(payload_rename("上海", "1号线", "1号线（新）", "2号线"))
        self.assertEqual(ctx.exception.code, "conflict")
        self.assertIn("同一线网内显示名/曾用名重复", str(ctx.exception))

        # 反向确认：跨线网同名（北京已有 S1线）不拦。
        prev = self.ws.preview_rename(payload_rename("温州", "S1号线", "S1线", ""))
        self.assertTrue(prev["ok"])
        self.assertEqual(prev["displayName"], "S1线")

    def test_build_rejects_same_network_duplicate_display(self):
        # 同线网重名：构建必须拒绝。
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [
            rename_row("温州", "S1号线", "S1线"),
            rename_row("温州", "S2号线", "S1线"),
        ])
        p = run_build(self.tmp)
        self.assertNotEqual(p.returncode, 0, p.stdout)
        self.assertIn("同一线网内显示名/别名重复", p.stdout)

        # 跨线网同名：北京 / S1 与 温州 / S1号线 都叫 S1线，构建通过。
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [
            rename_row("北京", "S1", "S1线"),
            rename_row("温州", "S1号线", "S1线"),
        ])
        p = run_build(self.tmp)
        self.assertEqual(p.returncode, 0, p.stdout)
        self.assertIn("lines 367", p.stdout)

    def test_rename_rule_parity_between_preview_and_build(self):
        # parity：core 预检与 build 对同一张表的结论必须一致；只预检、不 apply。
        # 跨线网同名 → 预检 ok；把同一行写进表后 build 退出 0。
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [rename_row("北京", "S1", "S1线")])
        cross = payload_rename("温州", "S1号线", "S1线", "")
        prev = Workspace(self.tmp).preview_rename(cross)
        self.assertTrue(prev["ok"])
        self.assertEqual(prev["displayName"], "S1线")
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [
            rename_row("北京", "S1", "S1线"),
            rename_row("温州", "S1号线", "S1线"),
        ])
        p = run_build(self.tmp)
        self.assertEqual(p.returncode, 0, p.stdout)

        # 同线网重名 → 预检 conflict；把同一行写进表后 build 非 0 且提示同线网重复。
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [rename_row("温州", "S1号线", "S1线")])
        same = payload_rename("温州", "S2号线", "S1线", "")
        with self.assertRaises(GuiError) as ctx:
            Workspace(self.tmp).preview_rename(same)
        self.assertEqual(ctx.exception.code, "conflict")
        write_rows(self.tmp / RENAME_REL, RENAME_FIELDS, [
            rename_row("温州", "S1号线", "S1线"),
            rename_row("温州", "S2号线", "S1线"),
        ])
        p = run_build(self.tmp)
        self.assertNotEqual(p.returncode, 0, p.stdout)
        self.assertIn("同一线网内", p.stdout)

    def test_no_git_refuses_apply(self):
        tmp2 = TEST_BASE / f"nogit-{uuid.uuid4().hex[:6]}"
        tmp2.mkdir()
        shutil.copy2(ROOT / "build.py", tmp2 / "build.py")
        shutil.copy2(ROOT / SOURCE_REL, tmp2 / SOURCE_REL)
        shutil.copytree(ROOT / "data", tmp2 / "data")
        (tmp2 / "tools").mkdir()
        shutil.copy2(ROOT / "tools" / "validate_ids.py", tmp2 / "tools" / "validate_ids.py")
        # 放一个无效的 .git 文件，阻止 git 向上找到主仓库
        (tmp2 / ".git").write_text("gitdir: nowhere\n", encoding="utf-8")
        ws = Workspace(tmp2)
        prev = ws.preview_edit(payload_edit())
        with self.assertRaises(GuiError) as ctx:
            ws.apply_edit(payload_edit(), prev["planHash"])
        self.assertEqual(ctx.exception.code, "git")
        shutil.rmtree(tmp2, ignore_errors=True)


if __name__ == "__main__":
    unittest.main(verbosity=2)
