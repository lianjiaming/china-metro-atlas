# -*- coding: utf-8 -*-
"""R015：最小维护工具。

只做一件事：给已有线路改一个或多个字段，写手工修订 + 数据校对记录，然后重建、校验。
用法见 `维护工具使用说明.md`。
"""
import argparse
import collections
import csv
import os
import re
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(Path(__file__).resolve().parent))
from citation import grade_for_url, infer_source_metadata, load_config  # noqa: E402

SRC = ROOT / "全国地铁数据整理_数据表_表格.csv"
OVERLAY = ROOT / "data" / "新增线路.csv"
FIX = ROOT / "data" / "手工修订.csv"
RECORD = ROOT / "data" / "数据校对.csv"
SOURCES = ROOT / "data" / "校对来源.csv"
CLEAN = ROOT / "data" / "线路数据_清洗版.csv"
CFG_PATH = ROOT / "data" / "文献类型映射.json"
BUILD = ROOT / "build.py"
VALIDATE = ROOT / "tools" / "validate_ids.py"
FIELD_ALIAS = {"自动化运行程度": "GoA"}

ALLOWED = {
    "所在城市", "编组", "最高运营时速", "运营里程", "车站数",
    "主要车辆制造商", "自动化运行程度", "配属列车数", "PIDS",
    "线路性质", "线路特点", "备考", "吐槽",
}
INTEGER = {"最高运营时速", "车站数", "配属列车数"}
NUMERIC = INTEGER | {"运营里程"}


def read_table(path):
    """根 CSV 可能是 UTF-8 BOM 或 GB18030，和 build.py 一样自动尝试。"""
    last = None
    for enc in ("utf-8-sig", "gb18030"):
        try:
            with path.open(encoding=enc, newline="") as f:
                rows = list(csv.DictReader(f))
            return rows
        except UnicodeDecodeError as e:
            last = e
    raise last


def read_rows(path):
    with path.open(encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        return list(reader), list(reader.fieldnames or [])


def write_rows(path, fields, rows, bom):
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("w", encoding="utf-8-sig" if bom else "utf-8", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fields, lineterminator="\r\n")
        writer.writeheader()
        writer.writerows(rows)
    os.replace(tmp, path)


def fail(msg):
    raise SystemExit("错误：" + msg)


def parse_sets(items):
    updates = {}
    for item in items:
        if "=" not in item:
            fail(f"--set 要写成 字段=值，收到：{item}")
        field, value = item.split("=", 1)
        field, value = field.strip(), value.strip()
        if field not in ALLOWED:
            fail(f"字段不允许改：{field}。允许：{'、'.join(sorted(ALLOWED))}")
        if field in NUMERIC and value:
            try:
                float(value)
            except ValueError:
                fail(f"{field} 必须是数字，收到：{value}")
            if field in INTEGER and not value.isdigit():
                fail(f"{field} 必须是整数，收到：{value}")
        updates[field] = value
    if not updates:
        fail("至少给一个 --set 字段=值")
    return updates


def current_value(source_row, fix_rows, net, line, field):
    value = source_row.get(field) or ""
    for row in fix_rows:
        if (row["所属线网"].strip(), row["线路名称"].strip(), row["字段"].strip()) == (net, line, field):
            value = row["值"]
    return value


def numeric_diff(old, new):
    try:
        return ("%.6f" % (float(new) - float(old))).rstrip("0").rstrip(".")
    except (TypeError, ValueError):
        return ""


def line_prefix(net, line, record_rows):
    """取该线现有校对记录引用来源 ID 的最常见字母前缀。"""
    c = collections.Counter()
    for r in record_rows:
        if r.get("所属线网", "").strip() != net or r.get("线路", "").strip() != line:
            continue
        for raw in (r.get("来源ID", ""), r.get("参考来源ID", "")):
            for sid in str(raw).replace("，", ",").split(","):
                m = re.fullmatch(r"([a-z]+)\d+", sid.strip())
                if m:
                    c[m.group(1)] += 1
    return sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0] if c else ""


def next_source_id(prefix, used_ids):
    pat = re.compile(re.escape(prefix) + r"(\d+)$")
    mx = 0
    for sid in used_ids:
        m = pat.match(sid)
        if m:
            mx = max(mx, int(m.group(1)))
    n = mx + 1
    while f"{prefix}{n:03d}" in used_ids:
        n += 1
    return f"{prefix}{n:03d}"


def main():
    parser = argparse.ArgumentParser(
        prog="python tools/maintain.py",
        description="修改已有线路的字段，写来源，重建并校验。",
    )
    sub = parser.add_subparsers(dest="cmd", required=True)
    p = sub.add_parser("fix", help="改已有线路的一个或多个字段")
    p.add_argument("--net", required=True, help="所属线网，如 福州")
    p.add_argument("--line", required=True, help="线路名称，如 6号线")
    p.add_argument("--set", dest="sets", action="append", required=True,
                   metavar="字段=值", help="可重复，如 --set 车站数=19")
    p.add_argument("--note", default="", help="修订说明（推荐填写，可留空）")
    p.add_argument("--source-title", default="", help="来源标题（推荐填写，可留空）")
    p.add_argument("--source-url", default="", help="来源 URL（推荐填写，可留空）")
    p.add_argument("--evidence-url", default="", help="佐证 URL，可空")
    p.add_argument("--dry-run", action="store_true", help="只打印，不写文件、不构建")
    args = parser.parse_args()

    if args.cmd != "fix":
        fail("只支持 fix")

    updates = parse_sets(args.sets)
    source = read_table(SRC)
    if OVERLAY.exists():
        source += [r for r in read_table(OVERLAY) if (r.get("所属线网") or "").strip()]
    net, line = args.net.strip(), args.line.strip()
    hits = [r for r in source
            if (r.get("所属线网") or "").strip() == net
            and (r.get("线路名称") or "").strip() == line]
    if not hits:
        fail(f"找不到线路：{net} / {line}。新增/改名线路请用 GUI（tools/gui/app.py），本工具不自动造 ID。")
    if len(hits) > 1:
        fail(f"线路不唯一：{net} / {line}，请先检查源表。")
    source_row = hits[0]

    fix_rows, fix_fields = read_rows(FIX)
    record_rows, record_fields = read_rows(RECORD)
    source_rows, source_fields = read_rows(SOURCES)
    clean_rows, _ = read_rows(CLEAN)
    cfg = load_config(CFG_PATH)

    old_values = {field: current_value(source_row, fix_rows, net, line, field)
                  for field in updates}
    today = date.today().isoformat()
    detail = "；".join(
        f"{field} {old_values[field] or '空'} → {updates[field] or '空'}"
        for field in updates
    )
    note = args.note.strip()
    src_title = args.source_title.strip()
    src_url = args.source_url.strip()
    has_source = bool(src_title or src_url)
    clean_hit = next((r for r in clean_rows
                      if (r.get("所属线网") or "").strip() == net
                      and (r.get("线路名称") or "").strip() == line), None)

    # 来源：URL 命中来源表则复用；否则按该线来源前缀续号新增
    sid = ""
    new_source = None
    if src_url:
        hit = next((r for r in source_rows if (r.get("URL") or "").strip() == src_url), None)
        if hit:
            sid = hit.get("来源ID", "").strip()
        else:
            prefix = line_prefix(net, line, record_rows)
            if not prefix:
                print("警告：无法确定该线来源 ID 前缀，来源未写入来源表；来源标题/URL 记在备注里。")
            else:
                used = {r.get("来源ID", "").strip() for r in source_rows}
                sid = next_source_id(prefix, used)
                meta = infer_source_metadata(title=src_title, url=src_url, cfg=cfg)
                grade = grade_for_url(src_url)
                new_source = {
                    "来源ID": sid,
                    "城市": (clean_hit.get("所在城市") if clean_hit else "") or "",
                    "责任者": meta["author"], "发布者": meta["publisher"],
                    "标题": src_title, "文献类型": meta["docType"],
                    "发布日期": meta["publishDate"], "访问日期": today,
                    "URL": src_url, "来源类别": "主来源", "信源等级": grade,
                    "摘要": "", "备注": "由 maintain.py 添加" + ("；迁移自动定级待核" if grade == "D" else ""),
                }
                source_rows.append(new_source)

    slug = next((r.get("slug", "").strip() for r in record_rows
                 if r.get("所属线网", "").strip() == net and r.get("线路", "").strip() == line
                 and r.get("slug", "").strip()), "")
    if not slug and clean_hit:
        slug = (clean_hit.get("外部短码") or "").strip()

    print(f"线路：{net} / {line}")
    for field in updates:
        print(f"  {field}: {old_values[field] or '空'} → {updates[field] or '空'}")
    print(f"  数据校对记录：{today} / {src_url or '未填来源（本地快速修正）'}")
    if new_source:
        print(f"  新增来源：{sid}（{new_source['信源等级']} / {new_source['文献类型']}）")

    if args.dry_run:
        print("dry-run：没有写文件，也没有构建。")
        return 0

    # 替换手工修订中的同字段旧行，没有则追加
    new_fix = []
    handled = set()
    for row in fix_rows:
        key = (row["所属线网"].strip(), row["线路名称"].strip(), row["字段"].strip())
        if key in {(net, line, field) for field in updates}:
            if key in handled:
                continue
            row = dict(row)
            row["值"] = updates[key[2]]
            row["说明"] = args.note
            new_fix.append(row)
            handled.add(key)
        else:
            new_fix.append(row)
    for field, value in updates.items():
        key = (net, line, field)
        if key not in handled:
            new_fix.append({
                "所属线网": net,
                "线路名称": line,
                "字段": field,
                "值": value,
                "说明": args.note,
            })

    # 数据校对记录：每个字段一条，按 (线网,线路,字段) 替换旧 maintain 行，不动迁移行
    for field, value in updates.items():
        rec_field = FIELD_ALIAS.get(field, field)
        per_detail = f"{field} {old_values[field] or '空'} → {value or '空'}。"
        if note:
            per_detail += note
        elif not has_source:
            per_detail += "本地快速修正"
        if args.evidence_url.strip():
            per_detail += "；佐证：" + args.evidence_url.strip()
        rec = {
            "所属线网": net, "线路": line, "slug": slug, "字段": rec_field,
            "校对时值": old_values[field], "来源值": value if has_source else "",
            "改后值": value, "差值": numeric_diff(old_values[field], value),
            "判定": "通过", "人工校对": "", "数据等级": "",
            "来源ID": sid if src_url else "", "参考来源ID": "",
            "口径说明": per_detail, "核对日期": today,
            "备注": src_title or (src_url if not sid else ""), "迁移自": "maintain.py",
        }
        for i, row in enumerate(record_rows):
            if (row.get("迁移自", "").strip() == "maintain.py"
                    and row.get("所属线网", "").strip() == net
                    and row.get("线路", "").strip() == line
                    and row.get("字段", "").strip() == rec_field):
                record_rows[i] = rec
                break
        else:
            record_rows.append(rec)

    write_rows(FIX, fix_fields, new_fix, bom=False)
    write_rows(RECORD, record_fields, record_rows, bom=True)
    write_rows(SOURCES, source_fields, source_rows, bom=True)

    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    for cmd in ([sys.executable, "-X", "utf8", str(BUILD)],
                [sys.executable, "-X", "utf8", str(VALIDATE)]):
        print("\n$", " ".join(str(x) for x in cmd))
        rc = subprocess.run(cmd, cwd=ROOT, env=env).returncode
        if rc:
            print("失败：命令退出码", rc, "；数据已写入，可用 git diff / git restore 处理。")
            return rc
    print("\n完成。检查 site/index.html 的对应线路详情。")
    return 0


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    sys.exit(main())
