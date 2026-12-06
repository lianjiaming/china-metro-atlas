# -*- coding: utf-8 -*-
"""R015：最小维护工具。

只做一件事：给已有线路改一个或多个字段，写手工修订 + 核对记录，然后重建、校验。
用法见 `维护工具使用说明.md`。
"""
import argparse
import csv
import os
import subprocess
import sys
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC = ROOT / "全国地铁数据整理_数据表_表格.csv"
OVERLAY = ROOT / "data" / "新增线路.csv"
FIX = ROOT / "data" / "手工修订.csv"
VERIFY = ROOT / "data" / "核对记录.csv"
BUILD = ROOT / "build.py"
VALIDATE = ROOT / "tools" / "validate_ids.py"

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
    verify_rows, verify_fields = read_rows(VERIFY)

    old_values = {field: current_value(source_row, fix_rows, net, line, field)
                  for field in updates}
    today = date.today().isoformat()
    detail = "；".join(
        f"{field} {old_values[field] or '空'} → {updates[field] or '空'}"
        for field in updates
    )
    note = args.note.strip()
    has_source = bool(args.source_title.strip() or args.source_url.strip())
    verify_row = {
        "所属线网": net,
        "线路": line,
        "规则代码": "manual",
        "结论": "已补录",
        "说明": f"{detail}。{note}" if note else (f"{detail}。" if has_source else f"{detail}。本地快速修正"),
        "来源标题": args.source_title.strip() or "本地快速修正",
        "来源URL": args.source_url.strip(),
        "核对日期": today,
        "佐证URL": args.evidence_url,
    }

    print(f"线路：{net} / {line}")
    for field in updates:
        print(f"  {field}: {old_values[field] or '空'} → {updates[field] or '空'}")
    print(f"  manual 核对记录：{today} / {args.source_url.strip() or '未填来源（本地快速修正）'}")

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

    # 同来源 URL 的 manual 行替换，不重复堆
    key = (net, line, "manual", args.source_url)
    new_verify = []
    replaced = False
    for row in verify_rows:
        row_key = (row["所属线网"].strip(), row["线路"].strip(),
                   row["规则代码"].strip(), row["来源URL"].strip())
        if row_key == key:
            if not replaced:
                new_verify.append(verify_row)
                replaced = True
            continue
        new_verify.append(row)
    if not replaced:
        new_verify.append(verify_row)

    write_rows(FIX, fix_fields, new_fix, bom=False)
    write_rows(VERIFY, verify_fields, new_verify, bom=True)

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
