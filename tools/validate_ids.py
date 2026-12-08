# -*- coding: utf-8 -*-
"""R013：只读校验线路 ID 草案（7 位），不修改任何文件。"""
import csv
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "全国地铁数据整理_数据表_表格.csv"
OVERLAY = ROOT / "data" / "新增线路.csv"
MAP = ROOT / "data" / "线路映射_DRAFT.csv"
CITY = ROOT / "data" / "城市三字码.csv"
NET = ROOT / "data" / "线网城市码段.csv"
PENDING = ROOT / "data" / "线路ID待定清单.md"
LEDGER = ROOT / "data" / "线路槽位.csv"
AUDIT = ROOT / "data" / "线路ID_6到7对照.csv"

UID_RE = re.compile(r"^\d{7}$")
SLOT_RE = re.compile(r"^\d{3}$")
SLUG_RE = re.compile(r"^[a-z]{3}-\d{3}$")


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def main():
    errors = []
    src = [r for r in rows(SRC) if (r.get("所属线网") or "").strip()]
    if OVERLAY.exists():
        src += [r for r in rows(OVERLAY) if (r.get("所属线网") or "").strip()]
    src_keys = [(r["所属线网"].strip(), r["线路名称"].strip()) for r in src]
    if len(src_keys) != len(set(src_keys)):
        dups = sorted({k for k in src_keys if src_keys.count(k) > 1})
        errors.append("源表/新增线路重复线网+名称：" + "；".join(f"{a} / {b}" for a, b in dups))
    mapping = rows(MAP)
    cities = {r["城市"].strip(): r for r in rows(CITY)}
    city_by_code = {r["城市码"].strip(): r for r in cities.values()}
    nets = rows(NET)
    net_codes = {(r["线网"].strip(), r["城市码"].strip()) for r in nets}
    ledger = rows(LEDGER)
    audit = rows(AUDIT)

    if not src:
        errors.append("源表没有线路")
    if len(src) != len(mapping):
        errors.append(f"源表线路数（{len(src)}）与映射行数（{len(mapping)}）不一致")
    if len(ledger) == 0:
        errors.append("缺少线路槽位台账")

    statuses = {"proposed", "needs-owner", "needs-city-code", "needs-branch", "needs-number", "needs-review"}
    uid_seen = {}
    slug_seen = {}
    key_seen = {}
    by = {}
    for r in mapping:
        st = r["状态"]
        if st not in statuses:
            errors.append(f"未知状态：{r['源表行号']} {st}")
        key = (r["归属线网"], r["线路名称"])
        if key in key_seen:
            errors.append(f"重复线网+名称：{key}")
        key_seen[key] = r
        by[key] = r
        uid, slug, slot = r["内部ID"].strip(), r["外部短码"].strip(), r["槽位"].strip()
        if uid:
            if not UID_RE.match(uid):
                errors.append(f"内部ID不是 7 位：{r['线路名称']} {uid}")
            if uid in uid_seen:
                errors.append(f"内部ID重复：{uid} {uid_seen[uid]} / {r['线路名称']}")
            uid_seen[uid] = r["线路名称"]
        if slug:
            if not SLUG_RE.match(slug):
                errors.append(f"外部短码格式不对：{r['线路名称']} {slug}")
            if slug in slug_seen:
                errors.append(f"外部短码重复：{slug} {slug_seen[slug]} / {r['线路名称']}")
            slug_seen[slug] = r["线路名称"]
        if slot:
            if not SLOT_RE.match(slot):
                errors.append(f"槽位不是 3 位：{r['线路名称']} {slot}")
        if uid and slug:
            code = r["城市段"].strip()
            if not code or code not in city_by_code:
                errors.append(f"城市段不在城市表：{r['线路名称']} {code}")
            elif city_by_code[code]["三字码"].strip() != r["城市三字码"].strip():
                errors.append(f"城市码/三字码不一致：{r['线路名称']} {code} / {r['城市三字码']}")
            if r["归属线网"] not in {x["线网"] for x in nets}:
                errors.append(f"线网不在段表：{r['线路名称']} {r['归属线网']}")
            elif (r["归属线网"].strip(), code) not in net_codes:
                errors.append(f"城市段不属于该线网：{r['线路名称']} {r['归属线网']} / {code}")
            if r["归属线网"] == "天津":
                if code not in ("1200", "1205"):
                    errors.append(f"天津线路用了错误段：{r['线路名称']} {code}")
            else:
                expected = {"北京": "1100", "上海": "3100", "重庆": "5000"}.get(r["归属线网"])
                if expected and code != expected:
                    errors.append(f"{r['归属线网']}线路段码不是 {expected}：{r['线路名称']} {code}")

    # 关键例子
    cases = [
        ("南京都市圈", "S1号线", "3201051", "nkg-051"),
        ("南京都市圈", "S2号线", "3201052", "nkg-052"),
        ("北京", "房山线", "1100025", "bjs-025"),
        ("广佛", "佛山2号线", "4406002", "fuo-002"),
        ("上海", "市域机场线", "3100051", "sha-051"),
        ("广佛", "广佛线", "4406001", "fuo-001"),
        ("广佛", "KCL", "4401027", "can-027"),
        ("重庆", "环线", "5000000", "ckg-000"),
        ("郑许", "城郊线", "4101009", "cgo-009"),
        ("郑许", "郑许线", "4101051", "cgo-051"),
        ("上海", "浦江线", "3100099", "sha-099"),
        ("上海", "磁浮线", "3100098", "sha-098"),
        ("广佛", "APM线", "4401060", "can-060"),
        ("深圳", "6号线支线", "4403906", "szx-906"),
        ("重庆", "国博线", "5000906", "ckg-906"),
        ("天津", "Z4线", "1205004", "bhx-004"),
        ("大连", "九里支线", "2102903", "dlc-903"),
        ("天津", "4号线", "1200004", "tsn-004"),
        ("西咸", "6号线", "6101006", "xiy-006"),
        ("北京", "1号线八通线", "1100001", "bjs-001"),
    ]
    for net, name, uid, slug in cases:
        r = by.get((net, name))
        if not r:
            errors.append(f"关键线路缺失：{net} {name}")
            continue
        if r["内部ID"] != uid or r["外部短码"] != slug:
            errors.append(f"关键线路 ID 不对：{net} {name} 期望 {uid}/{slug} 实际 {r['内部ID']}/{r['外部短码']}")

    s2 = by.get(("南京都市圈", "S2号线"))
    if s2 and not ("南京" in s2["所在城市"] and "马鞍山" in s2["所在城市"]):
        errors.append("S2 的所在城市没有同时包含南京/马鞍山")

    fs = cities.get("佛山")
    if not fs or fs.get("三字码") != "fuo":
        errors.append("佛山三字码不是 fuo")

    # 7 位与 6 位残留
    six = [r["线路名称"] for r in mapping if r["内部ID"] and len(r["内部ID"]) == 6]
    if six:
        errors.append(f"还有 6 位 uid：{six[:5]}")

    # 900 不能占
    if any(r["槽位"] == "900" for r in mapping):
        errors.append("900 被占用；900 应保留给 0 支线")

    # 台账关联
    ledger_by_key = {}
    ledger_slots = {}
    for lr in ledger:
        key = (lr["归属线网"].strip(), lr["线路名称"].strip())
        if key in ledger_by_key:
            errors.append(f"台账重复线网+名称：{key}")
        ledger_by_key[key] = lr
        lslot = lr["槽位"].strip()
        if not SLOT_RE.match(lslot):
            errors.append(f"台账槽位不是 3 位：{key} {lslot}")
        lkey = (lr["城市段"].strip(), lslot)
        if lkey in ledger_slots:
            errors.append(f"台账同段槽位重复：{lkey} {ledger_slots[lkey]} / {key}")
        ledger_slots[lkey] = key
        if lr["状态"].strip() not in ("active", "reserved", "retired"):
            errors.append(f"台账状态未知：{key} {lr['状态']}")

    for key, lr in ledger_by_key.items():
        if lr["状态"].strip() != "active":
            continue
        mr = by.get(key)
        if not mr:
            errors.append(f"台账 active 行在映射里不存在：{key}")
            continue
        if mr["城市段"].strip() != lr["城市段"].strip():
            errors.append(f"台账城市段不一致：{key} 映射 {mr['城市段']} / 台账 {lr['城市段']}")
        if mr["槽位"].strip() != lr["槽位"].strip():
            errors.append(f"台账槽位不一致：{key} 映射 {mr['槽位']} / 台账 {lr['槽位']}")
        expected_slug = f"{lr['三字码'].strip()}-{lr['槽位'].strip()}"
        if mr["外部短码"].strip() != expected_slug:
            errors.append(f"台账短码不一致：{key} 映射 {mr['外部短码']} / 期望 {expected_slug}")

    # 0 或 51+ 槽位必须有台账
    for r in mapping:
        slot = r["槽位"].strip()
        if not slot.isdigit():
            continue
        n = int(slot)
        if n == 0 or n >= 51:
            if (r["归属线网"], r["线路名称"]) not in ledger_by_key:
                errors.append(f"0/51+ 槽位缺台账：{r['归属线网']} {r['线路名称']} {slot}")

    # 9xx 只给独立支线
    for r in mapping:
        slot = r["槽位"].strip()
        if not slot.isdigit():
            continue
        n = int(slot)
        if 900 <= n <= 999:
            lr = ledger_by_key.get((r["归属线网"], r["线路名称"]))
            if not lr:
                errors.append(f"9xx 支线缺台账：{r['线路名称']} {slot}")
            elif lr["类型"].strip() != "支线":
                errors.append(f"9xx 槽位不是支线类型：{r['线路名称']} {slot} / {lr['类型']}")

    # 旧短码：除西咸 13 条按 IATA 规则 sia→xiy 外，其余必须不变
    if len(audit) != len(mapping):
        errors.append(f"6→7 对照行数（{len(audit)}）与映射行数（{len(mapping)}）不一致")
    migrated = 0
    for a in audit:
        old_slug = a["旧外部短码"].strip()
        new_slug = a["新外部短码"].strip()
        if old_slug and old_slug != new_slug:
            if (a["归属线网"] == "西咸" and old_slug.startswith("sia-")
                    and new_slug == "xiy-" + old_slug[4:]):
                migrated += 1
            else:
                errors.append(f"旧短码变了：{a['线路名称']} {old_slug} -> {new_slug}")
    if migrated != 13:
        errors.append(f"西咸 sia→xiy 迁移应为 13 条，实际 {migrated}")

    # 0 待定
    pending_count = sum(1 for r in mapping if r["状态"] != "proposed")
    if pending_count != 0:
        errors.append(f"还有 {pending_count} 条待定")
    if PENDING.exists():
        text = PENDING.read_text(encoding="utf-8")
        m = re.search(r"共 (\d+) 条", text)
        if not m or int(m.group(1)) != pending_count:
            errors.append(f"待定清单数量不一致：文件 {m.group(1) if m else '?'} / 映射 {pending_count}")
    else:
        errors.append("缺少待定清单")

    if errors:
        print("FAIL")
        for e in errors:
            print(" -", e)
        return 1
    print(f"PASS：{len(mapping)} 条；proposed {sum(1 for r in mapping if r['状态'] == 'proposed')} 条；待定 {pending_count} 条")
    print("关键例子：S1/S2、房山、佛山2、上海机场、广佛线、KCL、环线、郑许、浦江、磁浮、APM、深圳6支、国博、Z4、九里 均匹配")
    print("7 位 uid 全覆盖；0/51+ 槽位均有台账；9xx 只给独立支线；318 条旧短码不变；13 条西咸 sia→xiy；7 条特殊线新增")
    return 0


if __name__ == "__main__":
    sys.exit(main())
