# -*- coding: utf-8 -*-
"""R013：生成线路 ID 草案、待定清单、城市码缺失清单。

7 位内部 ID：4 位城市段 + 3 位槽位。
槽位来源：data/线路槽位.csv（人工台账）；普通 001–049 直接取线路号。
只读源表、基础表和台账，不修改 site/、data.js、build.py。
用法：python tools/build_id_draft.py
"""
import csv
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "全国地铁数据整理_数据表_表格.csv"
OVERLAY = ROOT / "data" / "新增线路.csv"
CITY_SRC = ROOT / "data" / "城市三字码.csv"
NET_SRC = ROOT / "data" / "线网城市码段.csv"
LEDGER_SRC = ROOT / "data" / "线路槽位.csv"
MAP_OUT = ROOT / "data" / "线路映射_DRAFT.csv"
PENDING_OUT = ROOT / "data" / "线路ID待定清单.md"
MISSING_OUT = ROOT / "data" / "城市码缺失清单.md"

OFFICIAL_RE = re.compile(r"(?:数字编号为?|线路编号为?)\s*(\d+)\s*号线")
S_LINE_RE = re.compile(r"^S(\d+)(?:号?线)?$")


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        return list(csv.DictReader(f))


def split_cities(raw):
    return [x.strip() for x in re.split(r"[,，、;；/]+", raw or "") if x.strip()]


def fmt_cities(cities):
    return " / ".join(cities)


def line_no_from_note(note):
    m = OFFICIAL_RE.search(note or "")
    return int(m.group(1)) if m else None


def line_no_from_name(name):
    m = re.match(r"^(\d+)", name or "")
    if not m:
        return None
    n = int(m.group(1))
    return n if 1 <= n <= 99 else None


def s_line_no(name):
    m = S_LINE_RE.match(name or "")
    if not m:
        return None
    n = int(m.group(1))
    return 50 + n if 50 + n <= 99 else None


def prefixed_line_no(name):
    """处理“佛山2号线”“绍兴1号线”这类城市前缀数字名称。"""
    m = re.match(r"^(佛山|绍兴)(\d+)(?:号?线)?$", name or "")
    return int(m.group(2)) if m else None


def load_cities():
    rows = read_rows(CITY_SRC)
    return {r["城市"].strip(): r for r in rows if r.get("城市", "").strip()}


def load_segments():
    rows = read_rows(NET_SRC)
    out = {}
    for r in rows:
        net = r["线网"].strip()
        if not net:
            continue
        out.setdefault(net, []).append(r)
    return out


def load_ledger():
    rows = read_rows(LEDGER_SRC)
    out = {}
    for r in rows:
        net = r["归属线网"].strip()
        name = r["线路名称"].strip()
        if net and name:
            out[(net, name)] = r
    return out


def pick_segment(net, name, cities, segments):
    rows = segments.get(net, [])
    primary = next((r for r in rows if r.get("角色") == "primary"), None)
    # 城市段前缀优先：佛山2号线、绍兴1号线
    for r in rows:
        city = r.get("城市", "").strip()
        if city and name.startswith(city):
            return r, "prefix"
    return primary, "primary"


def segment_by_city(segments, net, city):
    for r in segments.get(net, []):
        if r.get("城市", "").strip() == city:
            return r
    return None


def segment_by_code(segments, net, code):
    for r in segments.get(net, []):
        if r.get("城市码", "").strip() == code:
            return r
    return None


# 用户已逐条确认的特殊编号/状态（R013 收尾，7 位）
SPECIAL = {
    ("南京都市圈", "S4号线"): {
        "no": 54, "src": "用户确认（南京段）", "status": "proposed",
        "rule": "用户确认-S4", "note": "南京主导跨市线，用南京段 3201054/nkg-054",
        "seg_city": "南京",
    },
    ("北京", "1号线八通线"): {
        "no": 1, "src": "用户确认（主号）", "status": "proposed",
        "rule": "用户确认-合并名", "note": "合并名称按主线1号，不另造号",
    },
    ("北京", "4号线大兴线"): {
        "no": 4, "src": "用户确认（主号）", "status": "proposed",
        "rule": "用户确认-合并名", "note": "合并名称按主线4号，不另造号",
    },
    ("北京", "首都机场线"): {
        "no": 52, "src": "用户确认", "status": "proposed",
        "rule": "用户确认-无官方号", "note": "用户指定 52；避开燕房 51/大兴机场 53；1100052/bjs-052",
    },
    ("苏州", "4号线"): {
        "no": 4, "src": "用户确认（主线）", "status": "proposed",
        "rule": "用户确认-主线", "note": "按当前4号线主线；拆分备注仅历史，不影响ID",
    },
    ("合肥", "4号线"): {
        "no": 4, "src": "用户确认（主线）", "status": "proposed",
        "rule": "用户确认-主线", "note": "按当前4号线主线；拆分备注仅历史，不影响ID",
    },
    ("重庆", "环线"): {
        "no": 0, "src": "用户确认（0号线）", "status": "proposed",
        "rule": "用户确认-0号线", "note": "重庆环线亦称 0 号线；内部 5000000/ckg-000",
    },
    ("重庆", "6号线"): {
        "no": 6, "src": "用户确认（主线）", "status": "proposed",
        "rule": "用户确认-主线",
        "note": "6号线保留 5000006；东站支线不单独列（规划遗留，后续贯通；客流并入 6 号线）",
    },
    ("重庆", "国博线"): {
        "no": 6, "status": "proposed", "rule": "台账-支线",
        "note": "6号线支线；独立运营，不并6号线；内部 5000906/ckg-906",
    },
    ("上海", "市域机场线"): {
        "no": 51, "src": "用户确认", "status": "proposed",
        "rule": "用户确认-上海机场线",
        "note": "用户确认官方没有大几十号；机场线 51，后续上海市域线 5x 顺延；3100051/sha-051",
    },
    ("上海", "浦江线"): {
        "status": "proposed", "rule": "台账-特殊",
        "note": "APM 制式；用户指定 099；内部 3100099/sha-099；chinaemu 099",
    },
    ("上海", "磁浮线"): {
        "status": "proposed", "rule": "台账-特殊",
        "note": "用户指定 098；内部 3100098/sha-098；chinaemu 311002 不采用",
    },
    ("广佛", "KCL"): {
        "no": 27, "src": "用户确认（总规27）", "status": "proposed",
        "rule": "用户确认-KCL", "note": "用户确认27号线；4401027/can-027",
        "seg_city": "广州",
    },
    ("广佛", "广佛线"): {
        "no": 1, "src": "用户确认（佛山1号线）", "status": "proposed",
        "rule": "用户确认-广佛线", "note": "佛山不另设1号线，广佛线即佛山1号线；走佛山段",
        "seg_city": "佛山",
    },
    ("广佛", "APM线"): {
        "status": "proposed", "rule": "台账-特殊",
        "note": "用户指定 060；内部 4401060/can-060；chinaemu 060",
    },
    ("深圳", "6号线支线"): {
        "no": 6, "status": "proposed", "rule": "台账-支线",
        "note": "独立运营；独立支线 900+6=906；内部 4403906/szx-906",
    },
    ("大连", "九里支线"): {
        "no": 3, "status": "proposed", "rule": "台账-支线",
        "note": "3号线支线；独立支线 900+3=903；内部 2102903/dlc-903；不用 04",
    },
    ("天津", "Z4线"): {
        "no": 4, "status": "proposed", "rule": "台账-字母",
        "note": "滨海新区段 1205；显示名 Z4；内部 1205004/bhx-004",
        "seg_city": "滨海新区",
    },
    ("乌鲁木齐", "机场捷运"): {
        "no": 51, "src": "用户确认", "status": "proposed",
        "rule": "用户确认-无官方号", "note": "用户指定 51；6501051/urc-051",
    },
    ("金华", "金义线"): {
        "no": 51, "src": "用户确认城市码", "status": "proposed",
        "rule": "市域51+", "note": "金华段 JHA；金义线 3307051/jha-051",
        "seg_city": "金华",
    },
    ("金华", "义东线"): {
        "no": 52, "src": "用户确认城市码", "status": "proposed",
        "rule": "市域51+", "note": "金华段 JHA；义东线 3307052/jha-052",
        "seg_city": "金华",
    },
    ("郑许", "城郊线"): {
        "no": 9, "src": "用户确认", "status": "proposed",
        "rule": "用户确认-9号线", "note": "用户确认城郊线=9号线；4101009/cgo-009",
    },
    ("郑许", "郑许线"): {
        "no": 51, "src": "用户自编号（非官方）", "status": "proposed",
        "rule": "用户自编号-51",
        "note": "与城郊线完全不同；51 只是用户自编号，不是官方 51 号线；4101051/cgo-051",
    },
}


def main():
    cities = load_cities()
    segments = load_segments()
    ledger = load_ledger()
    source_rows = read_rows(SRC)
    source_rows = [r for r in source_rows if (r.get("所属线网") or "").strip()]
    if OVERLAY.exists():
        extra = [r for r in read_rows(OVERLAY) if (r.get("所属线网") or "").strip()]
        if extra:
            raise SystemExit(
                "检测到 data/新增线路.csv 有本地新增线路。\n"
                "新增线路的映射由 GUI 维护；本脚本重新生成会覆盖手工 ID，已停止。\n"
                "如需改已有线路，请用 tools/gui/app.py。"
            )

    rows = []
    for idx, r in enumerate(source_rows, start=2):
        net = r["所属线网"].strip()
        name = r["线路名称"].strip()
        city_list = split_cities(r.get("所在城市", ""))
        city_text = fmt_cities(city_list)
        kind = (r.get("线路性质") or "").strip()
        note = r.get("备考") or ""

        seg, pick = pick_segment(net, name, city_list, segments)
        city_code = (seg or {}).get("城市码", "").strip()
        city_slug = (seg or {}).get("三字码", "").strip()
        seg_city = (seg or {}).get("城市", "").strip()

        status = "proposed"
        status_note = ""
        rule = ""
        line_no = None
        line_src = ""
        slot = None

        # 先定线路号来源
        official = line_no_from_note(note)
        name_no = line_no_from_name(name)
        pref_no = prefixed_line_no(name)
        s_no = s_line_no(name)
        is_regional = ("市郊" in kind) or ("市域" in name) or ("城际" in name)

        if "支线" in name:
            status = "needs-branch"
            status_note = "名称含“支线”，是否独立编号待拍板"
            rule = "待定-支线"
        elif "八通线" in name or "大兴线" in name:
            status = "needs-review"
            status_note = "合并名称（含另一条线名），不按名称首数字硬编"
            rule = "待定-合并名称"
        elif official is not None and 1 <= official <= 99:
            line_no, line_src = official, "备注"
            rule = "备注数字"
        elif name_no is not None:
            line_no, line_src = name_no, "名称"
            rule = "名称数字"
        elif pref_no is not None:
            line_no, line_src = pref_no, "名称"
            rule = "城市前缀数字"
        elif s_no is not None:
            line_no, line_src = s_no, "S线"
            rule = "S线51+"
        elif is_regional:
            rule = "市域51+"
        else:
            status = "needs-number"
            status_note = "名称不是数字，备注无明确官方号，也不是 S/市域线"
            rule = "待定-无数字"

        # 备注明确说“支线独立运营/拆分”的，不按主线号硬编
        if status == "proposed" and "支线" in note and ("独立运营" in note or "拆分" in note):
            status = "needs-review"
            status_note = "备注提到支线独立运营/拆分，需确认是否独立成线"
            rule = "待定-支线备注"

        # 城市段缺失
        if not seg:
            status = "needs-city-code"
            status_note = "线网没有城市段配置"
            rule = "待定-城市码"
        elif not city_code or not city_slug:
            status = "needs-city-code"
            status_note = "城市段缺少4位码或三字码"
            rule = "待定-城市码"

        # 跨市但不在段城市：S4 这类先给建议，标 needs-review
        if status == "proposed" and city_list:
            first = city_list[0]
            if first not in {x.get("城市", "").strip() for x in segments.get(net, [])}:
                status = "needs-review"
                status_note = "所在城市不在该线网城市段，按主段建议，需确认"
                rule = rule or "待定-跨市"

        # 用户逐条确认的特殊编号/状态，覆盖上面的自动判定
        special = SPECIAL.get((net, name))
        if special:
            if special.get("seg_city"):
                seg = segment_by_city(segments, net, special["seg_city"]) or seg
                city_code = (seg or {}).get("城市码", "").strip()
                city_slug = (seg or {}).get("三字码", "").strip()
                seg_city = (seg or {}).get("城市", "").strip()
            if "no" in special:
                line_no = special["no"]
            if "src" in special:
                line_src = special["src"]
            if "status" in special:
                status = special["status"]
            if "rule" in special:
                rule = special["rule"]
            if "note" in special:
                status_note = special["note"]

        # 人工槽位台账：优先于自动判定
        ledger_row = ledger.get((net, name))
        if ledger_row:
            lslot = ledger_row["槽位"].strip()
            if lslot.isdigit():
                slot = int(lslot)
            lcode = ledger_row["城市段"].strip()
            lseg = segment_by_code(segments, net, lcode)
            if lseg:
                seg = lseg
                city_code = lcode
                city_slug = ledger_row["三字码"].strip() or lseg["三字码"].strip()
                seg_city = lseg["城市"].strip()
            lstatus = ledger_row["状态"].strip()
            if lstatus == "active":
                if slot is not None and city_code and city_slug:
                    status = "proposed"
            else:
                status = "needs-number"
                status_note = f"台账状态：{lstatus}"
            if ledger_row["备注"].strip():
                status_note = ledger_row["备注"].strip()
            if not rule or rule.startswith("待定"):
                rule = "台账"
            # 市域/S/机场线的“线路号”仍保留 2 位语义，槽位是 3 位
            if 51 <= slot <= 99 and line_no is None and ledger_row["类型"].strip() in ("S线", "市域", "机场/磁浮", "城际"):
                line_no = slot
                line_src = "台账"

        if status == "proposed" and slot is None and line_no is not None:
            slot = line_no
        if status == "proposed" and slot is None:
            status = "needs-number"
            status_note = status_note or "没有可用槽位（台账缺失）"

        # 记录待分配的特殊市域线
        rows.append({
            "源表行号": idx,
            "归属线网": net,
            "线路名称": name,
            "所在城市": city_text,
            "城市段": city_code,
            "城市三字码": city_slug,
            "线路号": line_no,
            "槽位": slot,
            "线路号来源": line_src,
            "内部ID": "",
            "外部短码": "",
            "规则": rule,
            "状态": status,
            "备注": status_note,
            "_seg": seg,
            "_is_regional": is_regional,
        })

    # 非数字市域/城际线：按城市段分配 51+，避开已有号
    used = {}
    for row in rows:
        if not row["城市段"]:
            continue
        if row["线路号"] is not None:
            used.setdefault(row["城市段"], set()).add(row["线路号"])
        if row["槽位"] is not None:
            used.setdefault(row["城市段"], set()).add(row["槽位"])
    for row in rows:
        if row["线路号"] is not None or not row["_is_regional"] or row["状态"] != "proposed":
            continue
        if (row["归属线网"], row["线路名称"]) in ledger:
            continue
        code = row["城市段"]
        if not code or not row["城市三字码"]:
            continue
        n = 51
        while n in used.get(code, set()) and n <= 99:
            n += 1
        if n > 99:
            row["状态"] = "needs-number"
            row["备注"] = "51+ 号段已用尽"
            continue
        row["线路号"] = n
        row["槽位"] = n
        row["线路号来源"] = "市域补号"
        row["状态"] = "needs-review"
        row["备注"] = "51+ 自动补号，需写入 data/线路槽位.csv 确认"
        used.setdefault(code, set()).add(n)

    # 兜底：有线路号但没有槽位的，用线路号当槽位
    for row in rows:
        if row["槽位"] is None and row["线路号"] is not None:
            row["槽位"] = row["线路号"]

    # 生成 uid/slug（7 位 = 4 位段 + 3 位槽位）
    for row in rows:
        code = row["城市段"]
        slug = row["城市三字码"]
        slot = row["槽位"]
        if row["状态"] in ("proposed", "needs-review") and code and slug and slot is not None:
            row["内部ID"] = f"{code}{int(slot):03d}"
            row["外部短码"] = f"{slug}-{int(slot):03d}"

    # 重复槽位检测（同城市段、同槽位）
    groups = {}
    for row in rows:
        if row["内部ID"] and row["状态"] in ("proposed", "needs-review"):
            groups.setdefault((row["城市段"], row["槽位"]), []).append(row)
    for (_, _), group in groups.items():
        if len(group) > 1:
            names = "、".join(x["线路名称"] for x in group)
            for row in group:
                row["状态"] = "needs-number"
                row["备注"] = f"同段重复槽位，与 {names} 冲突"
                row["内部ID"] = ""
                row["外部短码"] = ""

    # 槽位输出统一为 3 位字符串
    for row in rows:
        if row["槽位"] is not None:
            row["槽位"] = f"{int(row['槽位']):03d}"

    # 写映射
    MAP_OUT.parent.mkdir(parents=True, exist_ok=True)
    fields = ["源表行号", "归属线网", "线路名称", "所在城市", "城市段", "城市三字码",
              "线路号", "槽位", "线路号来源", "内部ID", "外部短码", "规则", "状态", "备注"]
    with MAP_OUT.open("w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)

    # 待定清单
    pending = [r for r in rows if r["状态"] != "proposed"]
    lines = [
        "# 线路 ID 待定清单（R013，7 位）",
        "",
        "> 由 `tools/build_id_draft.py` 生成。规则未确认前不要改构建/链接。",
        "",
        f"共 {len(pending)} 条待拍板；其余 {len(rows) - len(pending)} 条为 proposed。",
        "",
        "| 状态 | 行号 | 线网 | 线路 | 所在城市 | 已有建议 | 卡点 |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in pending:
        suggestion = ""
        if r["内部ID"]:
            suggestion = f"{r['内部ID']} / {r['外部短码']}"
        lines.append(
            f"| {r['状态']} | {r['源表行号']} | {r['归属线网']} | {r['线路名称']} | "
            f"{r['所在城市']} | {suggestion} | {r['备注']} |"
        )
    PENDING_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")

    # 城市码缺失
    missing = [r for r in cities.values() if r.get("状态") != "confirmed" or not r.get("三字码")]
    ml = [
        "# 城市三字码缺失/待确认清单（R013）",
        "",
        "> 三字码未确认的城市，不硬编；相关线路在待定清单里。",
        "",
        "| 城市 | 城市码 | 当前状态 | 候选/备注 |",
        "| --- | --- | --- | --- |",
    ]
    for r in missing:
        detail = "；".join(x for x in [r.get("来源", ""), r.get("备注", "")] if x)
        ml.append(f"| {r['城市']} | {r['城市码']} | {r['状态']} | {detail} |")
    if not missing:
        ml.append("| — | — | — | 无 |")
    MISSING_OUT.write_text("\n".join(ml) + "\n", encoding="utf-8")

    print(f"源表 {len(rows)} 条；proposed {len(rows) - len(pending)}；待定 {len(pending)}")
    print(f"映射：{MAP_OUT}")
    print(f"待定：{PENDING_OUT}")
    print(f"城市码缺失：{MISSING_OUT}")


if __name__ == "__main__":
    main()
