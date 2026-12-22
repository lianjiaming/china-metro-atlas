# -*- coding: utf-8 -*-
"""清洗飞书导出的 CSV，生成站点数据、清洗版 CSV 与校对队列。

用法：
  python build.py                     正常构建
  python build.py --accept-baseline   确认数据变更后，把本次汇总写进 data/数据基线.json
"""
import pandas as pd, re, json, os, datetime, sys
from collections import Counter

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), 'tools'))
from citation import DATE_RE, gbt_citation, load_config, normalize_doc_type  # noqa: E402

SRC = '全国地铁数据整理_数据表_表格.csv'
OUT_DIR = 'site'
DL_DIR = os.path.join(OUT_DIR, 'download')
DATA_DIR = 'data'
BASELINE_SRC = os.path.join(DATA_DIR, '数据基线.json')
BASELINE_KEYS = ('total', 'netCount', 'cityCount', 'length', 'stations', 'trains', 'goa4')
ID_MAP_SRC = os.path.join(DATA_DIR, '线路映射_DRAFT.csv')
VERIFY2_SRC = os.path.join(DATA_DIR, '数据校对.csv')
SOURCES_SRC = os.path.join(DATA_DIR, '校对来源.csv')
DOC_TYPE_CFG_SRC = os.path.join(DATA_DIR, '文献类型映射.json')
FIXUP_SRC = os.path.join(DATA_DIR, '手工修订.csv')
OVERLAY_SRC = os.path.join(DATA_DIR, '新增线路.csv')
RENAME_SRC = os.path.join(DATA_DIR, '线路改名.csv')
COLORS_SRC = os.path.join(DATA_DIR, '线路标识色.csv')
SUBURB_KIND = '市郊（域）线'   # 主标签口径：同时有市郊与市区分类时，主标签取市区那一段
NET_SHARED_SRC = os.path.join(DATA_DIR, '线网补充.csv')
LINE_SHARED_SRC = os.path.join(DATA_DIR, '线路共用配属.csv')
CITY_PROVINCE_SRC = os.path.join(DATA_DIR, '城市省份.csv')
OVERSEAS_CITIES = {'香港', '澳门', '台北', '新北', '桃园', '台中', '高雄'}
UID_RE = re.compile(r'^\d{7}$')
SLUG_RE = re.compile(r'^[a-z]{3}-\d{3}$')
os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(OUT_DIR, exist_ok=True)


def read_baseline():
    """上一版数据基线（data/数据基线.json）；缺文件或坏文件时返回 None。"""
    if not os.path.exists(BASELINE_SRC):
        return None
    try:
        with open(BASELINE_SRC, encoding='utf-8') as f:
            data = json.load(f)
    except Exception:
        return None
    if not isinstance(data, dict) or 'total' not in data:
        return None
    return data


def write_baseline(meta):
    """把本次构建的汇总写入基线；只在确认数据变更后手动执行 --accept-baseline。"""
    data = {'saved': datetime.date.today().strftime('%Y-%m-%d')}
    data.update({k: meta[k] for k in BASELINE_KEYS if k in meta})
    with open(BASELINE_SRC, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent=1)
        f.write('\n')
    return data


def read_net_shared(path):
    """线网级共用配属：线网,共用配属列车数,备注。

    列如“金华,50,金义东线共用 50 列”。只用于线网卡片与全站汇总；
    单线配属在飞书表/手工修订里已置空，不重复计入。
    """
    if not os.path.exists(path):
        return {}
    ndf = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    recs = {}
    for _, r in ndf.iterrows():
        net = r['线网'].strip()
        raw = r['共用配属列车数'].strip()
        if not net or not raw:
            continue
        try:
            recs[net] = int(float(raw))
        except ValueError:
            print('net_shared: 无法解析', net, raw)
    return recs


NET_SHARED = read_net_shared(NET_SHARED_SRC)


def read_line_shared(path):
    """线路级共用配属：线网,线路,共用组,共用列车数,共用对象,备注。

    同一组的多条线路共享一个车队；每组在 meta.trains 只计一次。
    """
    if not os.path.exists(path):
        return {}, {}, {}
    sdf = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    recs, groups, group_net = {}, {}, {}
    for _, r in sdf.iterrows():
        net = r['线网'].strip()
        line = r['线路'].strip()
        group = r['共用组'].strip()
        raw = r['共用列车数'].strip()
        if not net or not line or not group or not raw:
            continue
        try:
            count = int(float(raw))
        except ValueError:
            print('line_shared: 无法解析', net, line, raw)
            continue
        if group in groups and groups[group] != count:
            raise SystemExit(f'共用组列车数不一致：{group} {groups[group]} / {count}')
        if (net, line) in recs:
            raise SystemExit(f'线路共用配属重复：{net} / {line}')
        own_raw = (r.get('自有列车数') or '').strip()
        try:
            own = int(float(own_raw)) if own_raw else 0
        except ValueError:
            print('line_shared: 无法解析自有列车数', net, line, own_raw)
            own = 0
        groups[group] = count
        group_net[group] = net
        recs[(net, line)] = {
            'group': group,
            'count': count,
            'with': r['共用对象'].strip(),
            'note': r['备注'].strip(),
            'own': own,
            'ownType': (r.get('自有车型') or '').strip(),
        }
    return recs, groups, group_net


LINE_SHARED, SHARED_GROUPS, SHARED_GROUP_NET = read_line_shared(LINE_SHARED_SRC)

def read_table(path):
    """飞书导出可能是 UTF-8 BOM，也可能是 GB18030，自动识别。"""
    last = None
    for enc in ('utf-8-sig', 'gb18030'):
        try:
            return pd.read_csv(path, encoding=enc)
        except UnicodeDecodeError as e:
            last = e
    raise last

df = read_table(SRC)
# 飞书导出会在末尾生成带默认值的空行，凡是没有线网名的都不是线路
df = df[df['所属线网'].notna()].copy().reset_index(drop=True)

# 本地新增线路：GUI 写入 data/新增线路.csv，构建时并入源表。
# 空文件/只有表头不会改变任何输出；有数据时与源表查重，避免同一线路出现两次。
OVERLAY_N = 0
if os.path.exists(OVERLAY_SRC):
    odf = read_table(OVERLAY_SRC)
    odf = odf[odf['所属线网'].notna()].copy().reset_index(drop=True)
    OVERLAY_N = len(odf)
    if OVERLAY_N:
        missing_cols = set(df.columns) - set(odf.columns)
        if missing_cols:
            raise SystemExit(f'新增线路缺少列：{sorted(missing_cols)}')
        src_keys = set(zip(df['所属线网'].astype(str).str.strip(),
                           df['线路名称'].astype(str).str.strip()))
        dup = []
        for _, r in odf.iterrows():
            key = (str(r['所属线网']).strip(), str(r['线路名称']).strip())
            if key in src_keys:
                dup.append(f'{key[0]} / {key[1]}')
        if dup:
            raise SystemExit('新增线路与源表重复：' + '；'.join(dup))
        df = pd.concat([df, odf.reindex(columns=df.columns)], ignore_index=True)


def apply_fixups(frame):
    """应用 data/手工修订.csv：在不改飞书原表的前提下，把作者已确认的个别单元格写死。

    列：所属线网, 线路名称, 字段, 值, 说明。重新导出飞书表后重跑构建，修订仍在。
    """
    if not os.path.exists(FIXUP_SRC):
        return frame, 0
    fx = pd.read_csv(FIXUP_SRC, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    applied = 0
    for _, r in fx.iterrows():
        field, val = r['字段'].strip(), r['值']
        if field not in frame.columns:
            print('fixup: 未知字段', field)
            continue
        hit = (frame['所属线网'].astype(str).str.strip() == r['所属线网'].strip()) & \
              (frame['线路名称'].astype(str).str.strip() == r['线路名称'].strip())
        if not hit.any():
            print('fixup: 未命中', r['所属线网'], r['线路名称'])
            continue
        # CSV 里的空值要变成真正的缺失，不能留空字符串；
        # 否则 int('') 会在里程/车站/配属等数值字段上报错。
        raw = str(val).strip()
        if raw == '':
            val = pd.NA
        elif pd.api.types.is_integer_dtype(frame[field]):
            try:
                val = int(raw)
            except ValueError:
                print('fixup: 非整数值', field, raw)
                continue
        elif pd.api.types.is_float_dtype(frame[field]):
            try:
                val = float(raw)
            except ValueError:
                print('fixup: 非数字值', field, raw)
                continue
        frame.loc[hit, field] = val
        applied += int(hit.sum())
    return frame, applied


df, FIXUP_N = apply_fixups(df)

def txt(v):
    if pd.isna(v): return None
    v = str(v).strip()
    return v or None

def read_id_map(path, expected_count=None):
    """读取 R013 映射；构建只认 (归属线网, 线路名称) 这一稳定键。"""
    if not os.path.exists(path):
        raise SystemExit(f'缺少线路 ID 映射：{path}')
    m = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    required = {'归属线网', '线路名称', '内部ID', '外部短码', '状态'}
    missing_cols = required - set(m.columns)
    if missing_cols:
        raise SystemExit(f'线路 ID 映射缺列：{sorted(missing_cols)}')
    if expected_count is not None and len(m) != expected_count:
        raise SystemExit(f'线路 ID 映射应为 {expected_count} 条（源表有效线路数），实际 {len(m)} 条')
    recs, uid_seen, slug_seen, errors = {}, {}, {}, []
    for _, r in m.iterrows():
        net, name = r['归属线网'].strip(), r['线路名称'].strip()
        uid, slug, status = r['内部ID'].strip(), r['外部短码'].strip(), r['状态'].strip()
        key = (net, name)
        if not net or not name:
            errors.append(f'映射有空线网/线路名：{key}')
            continue
        if key in recs:
            errors.append(f'映射重复线网+名称：{net} / {name}')
            continue
        if status != 'proposed':
            errors.append(f'映射状态不是 proposed：{net} / {name} = {status or "空"}')
        if not UID_RE.match(uid):
            errors.append(f'内部ID不是 7 位：{net} / {name} = {uid or "空"}')
        if not SLUG_RE.match(slug):
            errors.append(f'外部短码格式不对：{net} / {name} = {slug or "空"}')
        if uid in uid_seen:
            errors.append(f'内部ID重复：{uid} {uid_seen[uid]} / {name}')
        uid_seen[uid] = name
        if slug in slug_seen:
            errors.append(f'外部短码重复：{slug} {slug_seen[slug]} / {name}')
        slug_seen[slug] = name
        recs[key] = {'uid': uid, 'slug': slug}
    if errors:
        raise SystemExit('线路 ID 映射校验失败：\n' + '\n'.join(errors))
    return recs

def check_source_keys(frame, id_map):
    """源表每条线都必须有映射；新增/改名/删除不能悄悄回退到行号。"""
    keys = [(txt(r['所属线网']), txt(r['线路名称'])) for _, r in frame.iterrows()]
    counts = Counter(keys)
    dups = [k for k, n in counts.items() if n > 1]
    missing = sorted(set(id_map) - set(keys))
    extra = sorted(set(keys) - set(id_map))
    errors = []
    if dups:
        errors.append('源表重复线网+线路名称：' + '；'.join(f'{a} / {b}' for a, b in dups))
    if missing:
        errors.append('映射缺少源表线路：' + '；'.join(f'{a} / {b}' for a, b in missing))
    if extra:
        errors.append('映射多出源表没有的线路：' + '；'.join(f'{a} / {b}' for a, b in extra))
    if errors:
        raise SystemExit('线路 ID 映射与源表不一致：\n' + '\n'.join(errors))

SPLIT = re.compile(r'[,，、;；]+')
def split(v):
    if not v: return []
    return [x.strip() for x in SPLIT.split(v) if x.strip()]

def read_city_provinces(path):
    """读取 data/城市省份.csv：城市 -> 省级，并校验源表所有城市都有归属。"""
    if not os.path.exists(path):
        raise SystemExit(f'缺少城市省份表：{path}')
    m = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    need = {'城市', '省级', '地区', '排序'}
    missing_cols = need - set(m.columns)
    if missing_cols:
        raise SystemExit(f'城市省份表缺列：{sorted(missing_cols)}')
    city_province, order, errors = {}, [], []
    for _, r in m.iterrows():
        city, province = r['城市'].strip(), r['省级'].strip()
        if not city or not province:
            errors.append(f'城市省份表有空行：{city!r}/{province!r}')
            continue
        if city in city_province:
            errors.append(f'城市省份表重复城市：{city}')
            continue
        city_province[city] = province
        if province not in order:
            order.append(province)
    if errors:
        raise SystemExit('城市省份表校验失败：\n' + '\n'.join(errors))
    source_cities = set()
    for raw in df['所在城市'].astype(str):
        source_cities.update(split(raw))
    missing = sorted(c for c in source_cities if c not in city_province)
    if missing:
        raise SystemExit('城市省份表缺少城市：' + '、'.join(missing))
    return city_province, order

CITY_PROVINCE, PROVINCE_ORDER = read_city_provinces(CITY_PROVINCE_SRC)

RENAME_FIELDS = ['归属线网', '源表线路名称', '显示名称', '曾用名', '说明', '日期']

def read_rename_map(path):
    """读取 data/线路改名.csv；源表名仍是映射键，这里只覆盖显示名/别名。"""
    if not os.path.exists(path):
        return {}
    m = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    missing = set(RENAME_FIELDS) - set(m.columns)
    if missing:
        raise SystemExit(f'线路改名缺列：{sorted(missing)}')
    recs, errors = {}, []
    for _, r in m.iterrows():
        net, source = r['归属线网'].strip(), r['源表线路名称'].strip()
        display = r['显示名称'].strip()
        key = (net, source)
        if not net or not source:
            errors.append(f'改名表有空线网/源表名：{key}')
            continue
        if key in recs:
            errors.append(f'改名表重复线网+源表名：{net} / {source}')
            continue
        if not display:
            errors.append(f'改名表显示名称为空：{net} / {source}')
            continue
        extras = []
        for a in split(r['曾用名']):
            a = a.strip()
            if a and a != source and a != display and a not in extras:
                extras.append(a)
        active = display != source or bool(extras)
        recs[key] = {
            'display': display,
            'aliases': ([source] + extras) if active else [],
            'extras': extras,
            'active': active,
            'note': r['说明'].strip(),
            'date': r['日期'].strip(),
        }
    if errors:
        raise SystemExit('线路改名表校验失败：\n' + '\n'.join(errors))
    return recs

HEX_RE = re.compile(r'^#[0-9A-Fa-f]{6}$')
# ---------- 线路标识色 / banner 底色（R051） ----------
INK = (22, 21, 19)        # 页面墨色 #161513
ACCENT = (178, 58, 47)    # 朱砂 #B23A2F


def _lum(c):
    """WCAG 相对亮度（sRGB，0.03928 分段）。"""
    def f(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.03928 else ((v + 0.055) / 1.055) ** 2.4
    r, g, b = c
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)


def _contrast(a, b):
    la, lb = _lum(a), _lum(b)
    if la < lb:
        la, lb = lb, la
    return (la + 0.05) / (lb + 0.05)


def banner_bg(hexv):
    """线色混白成 banner 底色：取相对亮度最接近 0.82 的混白比例，再夹到 12%..55%。

    返回 (bg_rgb_tuple, mix_percent_int)。深色线靠下限 12% 保住颜色，浅色线靠
    目标亮度 0.82 自然收小，避免「深色糊、浅色糊」。
    """
    r, g, b = int(hexv[1:3], 16), int(hexv[3:5], 16), int(hexv[5:7], 16)
    best_pct, best_diff = None, None
    for pct in range(1, 101):
        p = pct / 100.0
        mixed = (p * r + (1 - p) * 255, p * g + (1 - p) * 255, p * b + (1 - p) * 255)
        diff = abs(_lum(mixed) - 0.82)
        if best_diff is None or diff < best_diff:
            best_diff, best_pct = diff, pct
    pct = max(12, min(55, best_pct))
    p = pct / 100.0
    bg = (round(p * r + (1 - p) * 255), round(p * g + (1 - p) * 255),
          round(p * b + (1 - p) * 255))
    return bg, pct


def read_line_colors(path):
    """读取 data/线路标识色.csv，返回 {(所属线网, 线路名称): {hex, alt, pantone, cmyk, conf, region, src, note}}。

    线网+名称重复键直接 SystemExit；HEX 合法性在取色时校验，非法/空当缺失处理（只 warn）。
    """
    if not os.path.exists(path):
        return {}
    m = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    need = {'所属线网', '线路名称', 'HEX', '副色HEX', 'PANTONE', 'CMYK', '置信度', '地区', '来源', '备注'}
    missing = need - set(m.columns)
    if missing:
        raise SystemExit(f'线路标识色缺列：{sorted(missing)}')
    recs = {}
    for _, r in m.iterrows():
        net, name = r['所属线网'].strip(), r['线路名称'].strip()
        if not net or not name:
            continue
        key = (net, name)
        if key in recs:
            raise SystemExit(f'线路标识色重复键：{net} / {name}')
        recs[key] = {
            'hex': r['HEX'].strip(),
            'alt': r['副色HEX'].strip(),
            'pantone': r['PANTONE'].strip(),
            'cmyk': r['CMYK'].strip(),
            'conf': r['置信度'].strip(),
            'region': r['地区'].strip(),
            'src': r['来源'].strip(),
            'note': r['备注'].strip(),
        }
    return recs


def check_rename_keys(frame, id_map, rename_map):
    """所有改名行必须命中源表；同一线网内显示名/曾用名/源表名不得重复。

    判重作用域是 (归属线网, 名称.strip().lower())：同一线网内「显示名 / 曾用名 / 源表名」
    三者互不重复；跨线网允许同名——多个「1 号线」、多个「S1 线」都正常。
    参与判重的是该线网的全部源表线路：无改名行（或改名未生效）→ [源表名]；
    改名生效 → [显示名] + aliases（aliases 已含源表名）。
    """
    source_keys = {(txt(r['所属线网']), txt(r['线路名称'])) for _, r in frame.iterrows()}
    errors = []
    unmatched = sorted(set(rename_map) - source_keys)
    if unmatched:
        errors.append('改名表未命中源表：' + '；'.join(f'{a} / {b}' for a, b in unmatched))

    seen = {}
    for key in sorted(source_keys):
        rn = rename_map.get(key)
        if rn and rn['active']:
            names = [rn['display']] + rn['aliases']
        else:
            names = [key[1]]
        for name in names:
            norm = name.strip().lower()
            other = seen.get((key[0], norm))
            if other is not None and other != key:
                errors.append(f'同一线网内显示名/别名重复：{name}（{key[0]} / {other[1]} 与 {key[0]} / {key[1]}）')
            else:
                seen[(key[0], norm)] = key
    if errors:
        raise SystemExit('线路改名表与源表不一致：\n' + '\n'.join(errors))

ID_MAP = read_id_map(ID_MAP_SRC, len(df))
check_source_keys(df, ID_MAP)
RENAME_MAP = read_rename_map(RENAME_SRC)
check_rename_keys(df, ID_MAP, RENAME_MAP)
COLORS = read_line_colors(COLORS_SRC)

# ---------- 校对来源 / 字段级来源（R063） ----------
SOURCE_GRADES = ('A', 'B', 'C', 'D')
SOURCE_GRADE_RANK = {g: i for i, g in enumerate(SOURCE_GRADES)}
VERIFY_FIELD_ORDER = ('运营里程', '车站数', '编组', '最高运营时速', 'GoA', '配属列车数')
VERIFY_VERDICTS = {'通过', '待确认', '无法判定', '长度超1km', '车站不一致', '时速疑似错误',
                   '时速偏高错误', 'GoA4少写', '编组不一致', '说明', '不适用'}
VERIFY_MANUAL = {'', '✓', '✗', '?'}
VERIFY_GRADE_OVERRIDE = {'', 'A', 'B', 'C', 'D', '—'}
VERIFY_ID_SPLIT = re.compile(r'[,，]')


def read_sources(path):
    """读取 data/校对来源.csv（v2）：线路信源等级与公开来源页的唯一来源表。

    R076 起含责任者/发布者/文献类型/发布日期；引用文本由 gbt_citation 生成，不落表。
    """
    if not os.path.exists(path):
        raise SystemExit(f'缺少校对来源表：{path}')
    sdf = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    need = {'来源ID', '城市', '责任者', '发布者', '标题', '文献类型', '发布日期',
            '访问日期', 'URL', '来源类别', '信源等级', '摘要', '备注'}
    missing_cols = need - set(sdf.columns)
    if missing_cols:
        raise SystemExit(f'校对来源表缺列：{sorted(missing_cols)}')
    cfg = load_config(DOC_TYPE_CFG_SRC)
    rows, by_id, errors = [], {}, []
    for lineno, (_, r) in enumerate(sdf.iterrows(), start=2):
        sid = r['来源ID'].strip()
        if not sid:
            errors.append('校对来源表有空的来源ID')
            continue
        if sid in by_id:
            errors.append(f'校对来源表来源ID重复：{sid}')
            continue
        try:
            doc_type = normalize_doc_type(r['文献类型'].strip(), cfg)
        except ValueError as e:
            errors.append(f'校对来源表第 {lineno} 行（{sid}）{e}')
            continue
        publish_date = r['发布日期'].strip()
        if publish_date and not DATE_RE.fullmatch(publish_date):
            errors.append(f'校对来源表第 {lineno} 行（{sid}）发布日期格式不合法：{publish_date}')
        rec = {
            'id': sid,
            'title': r['标题'].strip(),
            'url': r['URL'].strip(),
            'grade': r['信源等级'].strip(),
            'category': r['来源类别'].strip(),
            'cities': split(r['城市']),
            'accessDate': r['访问日期'].strip(),
            'author': r['责任者'].strip(),
            'publisher': r['发布者'].strip(),
            'docType': doc_type,
            'publishDate': publish_date,
            'used': False,
        }
        rec['citation'] = gbt_citation(rec, cfg)
        rows.append(rec)
        by_id[sid] = rec
    if errors:
        raise SystemExit('校对来源表校验失败：\n' + '\n'.join(errors))
    return rows, by_id


def split_id_list(raw):
    """来源ID/参考来源ID：中英文逗号拆分、去空白、去重（保留顺序）。"""
    out = []
    for part in VERIFY_ID_SPLIT.split(str(raw or '')):
        sid = part.strip()
        if sid and sid not in out:
            out.append(sid)
    return out


def attach_sources(frame, path, sources_by_id):
    """把 data/数据校对.csv 挂到线路上，生成 sourceGrade / sources / sourceFields。

    匹配键为 (所属线网, 线路名称)；对改名的线路回退到 sourceName / 曾用名。
    每条线路的来源按字段顺序（运营里程→车站数→编组→最高运营时速→GoA→配属列车数）、
    同字段内主来源优先、全局去重。
    """
    if not os.path.exists(path):
        raise SystemExit(f'缺少数据校对表：{path}')
    vdf = pd.read_csv(path, dtype=str, keep_default_na=False, encoding='utf-8-sig')
    need = {'所属线网', '线路', '字段', '校对时值', '来源值', '改后值', '差值', '判定',
            '人工校对', '数据等级', '来源ID', '参考来源ID', '口径说明', '核对日期', '备注', '迁移自'}
    missing_cols = need - set(vdf.columns)
    if missing_cols:
        raise SystemExit(f'数据校对表缺列：{sorted(missing_cols)}')

    index, ambiguous = {}, set()
    for d in frame:
        names = [d['name'], d.get('sourceName')] + list(d.get('aliases') or [])
        for nm in names:
            if not nm:
                continue
            key = (d['net'], nm)
            if key in index and index[key] is not d:
                ambiguous.add(key)
            else:
                index[key] = d

    attached = {id(d): {} for d in frame}
    field_seen = {id(d): [] for d in frame}
    used_ids, matched, errors = set(), set(), []
    for lineno, (_, r) in enumerate(vdf.iterrows(), start=2):
        net, name = r['所属线网'].strip(), r['线路'].strip()
        key = (net, name)
        d = index.get(key)
        if d is None:
            if key in ambiguous:
                errors.append(f'数据校对第 {lineno} 行线路名有歧义：{net} / {name}')
            else:
                errors.append(f'数据校对第 {lineno} 行无法匹配线路：{net} / {name}')
            continue
        matched.add(id(d))
        field = r['字段'].strip()
        if not field:
            errors.append(f'数据校对第 {lineno} 行字段为空：{net} / {name}')
            continue
        if r['判定'].strip() not in VERIFY_VERDICTS:
            errors.append(f'数据校对第 {lineno} 行判定不合法：{r["判定"].strip()}')
        if r['人工校对'].strip() not in VERIFY_MANUAL:
            errors.append(f'数据校对第 {lineno} 行人工校对不合法：{r["人工校对"].strip()}')
        if r['数据等级'].strip() not in VERIFY_GRADE_OVERRIDE:
            errors.append(f'数据校对第 {lineno} 行数据等级不合法：{r["数据等级"].strip()}')
        primary = split_id_list(r['来源ID'])
        reference = split_id_list(r['参考来源ID'])
        used_ids.update(primary + reference)
        for sid in primary + reference:
            if sid not in sources_by_id:
                errors.append(f'来源 ID 不存在于来源表：线路 {net} / {name}，字段 {field}，来源ID {sid}')
        fields = attached[id(d)]
        if field not in fields:
            fields[field] = {'primary': [], 'reference': []}
            field_seen[id(d)].append(field)
        for bucket, ids in (('primary', primary), ('reference', reference)):
            cur = fields[field][bucket]
            for sid in ids:
                if sid in sources_by_id and sid not in cur:
                    cur.append(sid)
    if errors:
        raise SystemExit('数据校对表校验失败：\n' + '\n'.join(errors))

    for sid in used_ids:
        if sid in sources_by_id:
            sources_by_id[sid]['used'] = True

    for d in frame:
        fields = attached[id(d)]
        order = [f for f in VERIFY_FIELD_ORDER if f in fields] + \
                [f for f in field_seen[id(d)] if f not in VERIFY_FIELD_ORDER]
        d['sourceFields'] = {f: {'primary': fields[f]['primary'],
                                 'reference': fields[f]['reference']} for f in order}
        sources = []
        for f in order:
            for sid in fields[f]['primary'] + fields[f]['reference']:
                if sid not in sources:
                    sources.append(sid)
        best = None
        for f in order:
            for sid in fields[f]['primary']:
                src = sources_by_id[sid]
                grade = src['grade']
                # 只有主来源参与等级；平台参考与空白不参与。
                if src['category'] == '平台参考' or grade not in SOURCE_GRADE_RANK:
                    continue
                if best is None or SOURCE_GRADE_RANK[grade] < SOURCE_GRADE_RANK[best]:
                    best = grade
        d['sourceGrade'] = best or '—'
        d['sources'] = sources
    return used_ids, len(matched)


def parse_cars(raw):
    """返回 (节数, 车型族, 是否市域/城际)"""
    if not raw: return None, None, False
    regional = raw.startswith('市域')
    t = raw.replace('市域', '')
    m = re.match(r'(\d+)', t)
    count = int(m.group(1)) if m else None
    if '准B' in t: fam = 'B'
    elif 'As' in t: fam = 'A'
    elif 'AH' in t: fam = 'A'
    elif 'A' in t: fam = 'A'
    elif 'B' in t: fam = 'B'
    elif 'C' in t: fam = 'C'
    elif 'D' in t: fam = 'D'
    elif 'L' in t: fam = 'L'
    else: fam = None
    return count, fam, regional


def parse_cars_detail(raw):
    """把原始编组拆成筛选/图表/详情要用的结构化字段。

    返回：
    - carsGroup：统计/图表分组键。4准B/6准B 归 4B/6B；其他保留原写法。
    - carsCounts：节数列表，如 4/6C → [4, 6]。
    - carsKeys：可编组键，如 市域3/6B → ['市域3B', '市域6B']。
    - carsMixed：是否多节数混跑。
    - carsVariant：车型变体后缀，如 B / As / AH / 准B / 节。
    """
    if not raw:
        return {'carsGroup': None, 'carsCounts': [], 'carsKeys': [], 'carsMixed': False, 'carsVariant': None}
    regional = raw.startswith('市域')
    t = raw[2:] if regional else raw
    parts = [p.strip() for p in re.split(r'[/／]', t) if p.strip()]
    if not parts:
        return {'carsGroup': None, 'carsCounts': [], 'carsKeys': [], 'carsMixed': False, 'carsVariant': None}
    last = re.match(r'^(\d+)(.*)$', parts[-1])
    if not last:
        return {'carsGroup': raw, 'carsCounts': [], 'carsKeys': [], 'carsMixed': False, 'carsVariant': None}
    suffix = last.group(2).strip()
    if suffix == '准B':
        key_suffix, variant = 'B', '准B'
    elif suffix in ('As', 'AH'):
        key_suffix, variant = suffix, suffix
    elif suffix in ('A', 'B', 'C', 'D', 'L', '节'):
        key_suffix, variant = suffix, suffix
    elif suffix:
        key_suffix, variant = suffix, suffix
    else:
        key_suffix, variant = '', None
    counts = []
    for p in parts:
        m = re.match(r'^(\d+)', p)
        if m:
            counts.append(int(m.group(1)))
    prefix = '市域' if regional else ''
    group = prefix + '/'.join(str(n) for n in counts) + key_suffix
    keys = sorted({prefix + str(n) + key_suffix for n in counts})
    return {
        'carsGroup': group,
        'carsCounts': counts,
        'carsKeys': keys,
        'carsMixed': len(counts) > 1,
        'carsVariant': variant,
    }


def car_key_parts(key):
    """拆一个 carsKeys 键：市域前缀 + 节数 + 车型。C/市域C 的唯一判据在这里。"""
    regional = key.startswith('市域')
    core = key[2:] if regional else key
    m = re.match(r'^(\d+)(.*)$', core)
    suffix = m.group(2) if m else ''
    upper = suffix.upper()
    if suffix == '准B':
        family = 'B'
    elif upper == 'AS':
        family = 'As'
    elif upper == 'AH':
        family = 'AH'
    elif upper in ('A', 'B', 'C', 'D', 'L'):
        family = upper
    elif suffix == '节':
        family = '节'
    else:
        family = suffix or None
    return regional, family


UNCERTAIN = re.compile(r'未找到|暂未|可能|大概|未知|不确定|估计|似乎|应该|未记录|偏差|待核|存疑')
WEAK_SRC  = re.compile(r'招标|新闻|参考|报道|传言|网传|据说')
RAIL_FREE = re.compile(r'磁浮|APM|有轨|捷运')

# ---------- 第一遍：基础字段 ----------
GOA_NA = {'/', '／', '-', '—', 'N/A', '不适用', '无'}
lines = []
for _, r in df.iterrows():
    net, name = txt(r['所属线网']), txt(r['线路名称'])
    idr = ID_MAP.get((net, name))
    if not idr:
        raise SystemExit(f'源表线路没有 ID 映射：{net} / {name}')
    rename = RENAME_MAP.get((net, name))
    active_rename = bool(rename and rename['active'])
    goa_raw = txt(r['自动化运行程度'])
    trains_raw = txt(r['配属列车数'])
    trains = None
    if trains_raw:
        try:
            trains = int(float(trains_raw))
        except ValueError:
            pass
    d = {
        'net': net,
        'name': rename['display'] if active_rename else name,
        'slug': idr['slug'],
        'city': txt(r['所在城市']),
        'cars': txt(r['编组']),
        'speed': None if pd.isna(r['最高运营时速']) else int(r['最高运营时速']),
        'length': None if pd.isna(r['运营里程']) else round(float(r['运营里程']), 2),
        'stations': None if pd.isna(r['车站数']) else int(r['车站数']),
        'trains': trains,
        'trainsText': trains_raw if trains is None and trains_raw else None,
        'maker': txt(r['主要车辆制造商']),
        'goa': goa_raw,
        'goaNA': goa_raw in GOA_NA,
        'pids': txt(r['PIDS']),
        'kind': txt(r['线路性质']),
        'tags': txt(r['线路特点']),
        'note': txt(r['备考']),
        'gripe': txt(r['吐槽']),
    }
    if active_rename:
        d['sourceName'] = name
        d['aliases'] = rename['aliases']
    d['cities'] = split(d['city'])
    d['provinces'] = []
    for c in d['cities']:
        p = CITY_PROVINCE.get(c)
        if p and p not in d['provinces']:
            d['provinces'].append(p)
    d['region'] = '港澳台' if any(c in OVERSEAS_CITIES for c in d['cities']) else '内地'
    shared = LINE_SHARED.get((net, name))
    if shared:
        d['trains'] = None
        d['trainsText'] = None
        d['trainsShared'] = shared['count']
        d['trainsSharedWith'] = shared['with']
        d['trainsSharedGroup'] = shared['group']
        d['trainsOwn'] = shared['own']
        d['trainsOwnType'] = shared['ownType']
    d['kinds'] = split(d['kind'])
    d['tagsList'] = split(d['tags'])
    d['makers'] = split(d['maker'])
    d['pidsList'] = split(d['pids'])
    d['carsCount'], d['carsType'], d['regional'] = parse_cars(d['cars'])
    d.update(parse_cars_detail(d['cars']))
    # 主标签口径（作者 2026-12-15 定）：一条线可同时承担两种角色（如武汉 7 号线
    # 北段前川线 + 南段市区准快线），保留全部标签，但**主标签取市区线部分的分类**；
    # 只有全是「市郊（域）线」时才用它当主标签。不要退回「取第一个标签」。
    urban_kinds = [k for k in d['kinds'] if k != SUBURB_KIND]
    d['kindMain'] = (urban_kinds or d['kinds'] or [None])[0]
    d['spacing'] = round(d['length'] / (d['stations'] - 1), 2) if d['length'] and d['stations'] and d['stations'] > 1 else None
    lines.append(d)

# ---------- 校对来源挂载（R063）：每条线路新增信源等级/来源列表/字段级来源 ----------
SOURCES_ROWS, SOURCE_BY_ID = read_sources(SOURCES_SRC)
USED_SOURCE_IDS, VERIFY_LINES = attach_sources(lines, VERIFY2_SRC, SOURCE_BY_ID)
if VERIFY_LINES != len(lines):
    print(f'[warn] 数据校对覆盖线路 {VERIFY_LINES}/{len(lines)}')

# ---------- 编组键自检：C 与市域C 不能混 ----------
C_LINES = RC_LINES = C_KEYS = RC_KEYS = 0
for d in lines:
    c_line = rc_line = False
    for k in d['carsKeys']:
        regional, family = car_key_parts(k)
        if regional != d['regional']:
            raise SystemExit(f"carsKeys 市域前缀与线路不一致：{d['name']} {k}")
        if family == 'C':
            group_regional = (d['carsGroup'] or '').startswith('市域')
            if group_regional != regional:
                raise SystemExit(f"carsGroup 把 C/市域C 混在一起：{d['name']} {d['carsGroup']} / {k}")
            if regional:
                rc_line = True
                RC_KEYS += 1
            else:
                c_line = True
                C_KEYS += 1
    C_LINES += int(c_line)
    RC_LINES += int(rc_line)
print(f"cars_c: C-only {C_LINES} 条 / 市域C {RC_LINES} 条（keys {C_KEYS}/{RC_KEYS}）")

# 对外输出时只保留展示需要的字段
for d in lines:
    for f in ('tags', 'kind'):
        d[f + 'Raw'] = d[f]
        del d[f]

# ---------- 汇总 ----------
NET_SHARED = {k: v for k, v in NET_SHARED.items() if k in {d['net'] for d in lines}}
for k, v in NET_SHARED.items():
    print(f'net_shared: {k} 共用 {v} 列，单线不计')

# 线路级共用：校验所有配置都命中线路，并按“共用组”去重到线网/全站汇总
used_shared = set()
for d in lines:
    if d.get('trainsSharedGroup'):
        used_shared.add((d['net'], d.get('sourceName') or d['name']))
missing_shared = sorted(set(LINE_SHARED) - used_shared)
if missing_shared:
    raise SystemExit('线路共用配属未命中线路：' + '；'.join(f'{n} / {x}' for n, x in missing_shared))

SHARED_BY_NET = dict(NET_SHARED)
for group, count in SHARED_GROUPS.items():
    net = SHARED_GROUP_NET[group]
    SHARED_BY_NET[net] = SHARED_BY_NET.get(net, 0) + count
for net, count in SHARED_BY_NET.items():
    print(f'shared_fleet: {net} 共用 {count} 列，单线不计')

src_mtime = os.path.getmtime(SRC)
if OVERLAY_N and os.path.exists(OVERLAY_SRC):
    src_mtime = max(src_mtime, os.path.getmtime(OVERLAY_SRC))
meta = {
    'generated': datetime.datetime.fromtimestamp(src_mtime).strftime('%Y-%m-%d'),
    'source': '飞书多维表格《全国地铁数据整理》',
    'total': len(lines),
    'netCount': len({d['net'] for d in lines}),
    'cityCount': len({c for d in lines for c in d['cities']}),
    'length': round(sum(d['length'] or 0 for d in lines), 1),
    'stations': sum(d['stations'] or 0 for d in lines),
    'trains': sum(d['trains'] or 0 for d in lines) + sum(SHARED_BY_NET.values())
              + sum(d.get('trainsOwn') or 0 for d in lines),
    'netSharedTrains': SHARED_BY_NET,
    'provinceOrder': PROVINCE_ORDER,
    'cityProvince': CITY_PROVINCE,
    'goa4': sum(1 for d in lines if d['goa'] == 'GoA4'),
    'goa3': sum(1 for d in lines if d['goa'] == 'GoA3'),
    'goaNA': sum(1 for d in lines if d['goaNA']),
    'fixups': FIXUP_N,
}

BASELINE = read_baseline()
if '--accept-baseline' in sys.argv:
    BASELINE = write_baseline(meta)
    print(f"baseline: 已更新（{BASELINE['saved']}）")
elif BASELINE:
    print(f"baseline: {BASELINE.get('saved', '?')}")
else:
    print('baseline: 无（可加 --accept-baseline 建立）')

# ---------- 公开边界（R063）：旧四字段/旧状态统计不进公开产物 ----------
PUBLIC_LINE_DROP = ('flags', 'review', 'conf', 'verified', 'missingN')
PUBLIC_META_DROP = ('review1', 'review2', 'confA', 'confB', 'confC',
                    'verified', 'verifiedFlags', 'missing')
PUBLIC_BASELINE_CORE = ('saved', 'total', 'netCount', 'cityCount', 'length',
                        'stations', 'trains', 'goa4')


def public_line(d):
    return {k: v for k, v in d.items() if k not in PUBLIC_LINE_DROP}


def public_meta_dict(m):
    return {k: v for k, v in m.items() if k not in PUBLIC_META_DROP}


def public_baseline_dict(b):
    if not isinstance(b, dict):
        return b
    return {k: b[k] for k in PUBLIC_BASELINE_CORE if k in b}


PUBLIC_LINES = [public_line(d) for d in lines]
PUBLIC_META = public_meta_dict(meta)
PUBLIC_BASELINE = public_baseline_dict(BASELINE)
payload = {'meta': PUBLIC_META, 'lines': PUBLIC_LINES, 'baseline': PUBLIC_BASELINE}
with open(os.path.join(OUT_DIR, 'data.js'), 'w', encoding='utf-8') as f:
    f.write('/* 由 build.py 生成，请勿手改；数据源为飞书导出的 CSV */\n')
    f.write('window.METRO = ' + json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + ';\n')

# ---------- 线路标识色（R051）：site/colors.js ----------
# 匹配键 (所属线网, 显示名)；显示名对不上时用 RENAME_MAP 回退到源表名（改名线）。
COLOR_SOURCE_BY_DISPLAY = {(net, rn['display']): source
                           for (net, source), rn in RENAME_MAP.items() if rn['active']}
line_colors = {}
color_rows = []
missing_colors = []
alt_n = 0
min_ink = min_accent = None
for d in lines:
    key = (d['net'], d['name'])
    c = COLORS.get(key)
    if c is None:
        source = COLOR_SOURCE_BY_DISPLAY.get(key)
        if source is not None:
            c = COLORS.get((d['net'], source))
    hexv = (c or {}).get('hex', '')
    if not (c and HEX_RE.match(hexv)):
        missing_colors.append(f"{d['net']} / {d['name']}")
        continue
    hexv = hexv.upper()
    bg, mix = banner_bg(hexv)
    c_ink, c_accent = _contrast(INK, bg), _contrast(ACCENT, bg)
    if c_ink < 13 or c_accent < 4.5:
        raise SystemExit(f'线路标识色 banner 底色对比度不达标：{d["net"]} / {d["name"]}'
                         f'（INK {c_ink:.2f} / ACCENT {c_accent:.2f}）')
    min_ink = c_ink if min_ink is None else min(min_ink, c_ink)
    min_accent = c_accent if min_accent is None else min(min_accent, c_accent)
    alt = c['alt'].upper() if HEX_RE.match(c['alt']) else ''
    entry = {'hex': hexv, 'bg': f'rgb({bg[0]}, {bg[1]}, {bg[2]})', 'mix': mix}
    if alt:
        entry['alt'] = alt
        alt_n += 1
    line_colors[f"{d['net']}|{d['name']}"] = entry
    color_rows.append({
        'net': d['net'], 'name': d['name'], 'city': d['city'], 'hex': hexv, 'alt': alt,
        'pantone': c['pantone'], 'cmyk': c['cmyk'], 'conf': c['conf'],
        'src': c['src'], 'note': c['note'], 'region': c['region'], 'slug': d['slug'],
    })
if missing_colors:
    print(f'[warn] 缺线路标识色 {len(missing_colors)} 条：' + '；'.join(missing_colors))
with open(os.path.join(OUT_DIR, 'colors.js'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('/* 由 build.py 生成，请勿手改；数据源 data/线路标识色.csv */\n')
    f.write('window.LINE_COLORS = ' + json.dumps(line_colors, ensure_ascii=False, separators=(',', ':')) + ';\n')
    f.write('window.COLOR_ROWS = ' + json.dumps(color_rows, ensure_ascii=False, separators=(',', ':')) + ';\n')
print('colors', len(line_colors), 'alt', alt_n, 'missing', len(missing_colors),
      'minINK', round(min_ink or 0, 2), 'minACCENT', round(min_accent or 0, 2))

# ---------- 来源页（R063）：site/sources.js ----------
SOURCE_GRADE_COUNTS = Counter(r['grade'] for r in SOURCES_ROWS)
SOURCE_CATEGORY_COUNTS = Counter(r['category'] for r in SOURCES_ROWS)
SOURCES_META = {
    'total': len(SOURCES_ROWS),
    'grades': {g: SOURCE_GRADE_COUNTS.get(g, 0) for g in (*SOURCE_GRADES, '—')},
    'categories': {'主来源': SOURCE_CATEGORY_COUNTS.get('主来源', 0),
                   '平台参考': SOURCE_CATEGORY_COUNTS.get('平台参考', 0)},
    'cited': sum(1 for r in SOURCES_ROWS if r['used']),
    'unused': sum(1 for r in SOURCES_ROWS if not r['used']),
}
with open(os.path.join(OUT_DIR, 'sources.js'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('/* 由 build.py 生成，请勿手改；数据源 data/校对来源.csv */\n')
    f.write('window.METRO_SOURCES = '
            + json.dumps({'meta': SOURCES_META, 'rows': SOURCES_ROWS},
                         ensure_ascii=False, separators=(',', ':')) + ';\n')
print('sources', len(SOURCES_ROWS), 'cited', SOURCES_META['cited'],
      'unused', SOURCES_META['unused'])

# ---------- 清洗版 CSV ----------
rows = []
for d in lines:
    rows.append({
        '所属线网': d['net'], '线路名称': d['name'], '所在城市': d['city'],
        '内部ID': ID_MAP[(d['net'], d.get('sourceName') or d['name'])]['uid'], '外部短码': d['slug'],
        '编组': d['cars'], '编组节数': d['carsCount'], '车型族': d['carsType'],
        '编组分组': d['carsGroup'], '可编组': '；'.join(d['carsKeys']) or None,
        '编组变体': d['carsVariant'],
        '市域/城际': '是' if d['regional'] else '否',
        '最高运营时速': d['speed'], '运营里程km': d['length'], '车站数': d['stations'],
        '平均站间距km': d['spacing'], '主要车辆制造商': d['maker'],
        '自动化运行程度': d['goa'], '配属列车数': d['trainsText'] or d['trains'],
        'PIDS': d['pids'], '线路性质': d['kindRaw'], '性质主标签': d['kindMain'],
        '线路特点': d['tagsRaw'], '备考': d['note'], '吐槽': d['gripe'],
        '信源等级': d['sourceGrade'], '信源': '；'.join(d['sources']) or None,
    })
pd.DataFrame(rows).to_csv(os.path.join(DATA_DIR, '线路数据_清洗版.csv'), index=False, encoding='utf-8-sig')

# ---------- 对外全量下载 ----------
os.makedirs(DL_DIR, exist_ok=True)
with open(os.path.join(DATA_DIR, '线路数据_清洗版.csv'), 'rb') as src, \
        open(os.path.join(DL_DIR, 'lines.csv'), 'wb') as dst:
    dst.write(src.read())
with open(os.path.join(DL_DIR, 'lines.json'), 'w', encoding='utf-8', newline='\n') as f:
    json.dump({'meta': PUBLIC_META, 'lines': PUBLIC_LINES}, f, ensure_ascii=False, indent=1)
    f.write('\n')
# R067：颜色独立下载（不并入主线路 CSV/JSON；颜色尚未逐条人工校对）
color_download_rows = [{
    '所属线网': r['net'], '线路名称': r['name'], '所在城市': r.get('city', ''),
    '外部短码': r['slug'], '标识色HEX': r['hex'], '副色HEX': r['alt'] or '',
    'PANTONE': r['pantone'] or '', 'CMYK': r['cmyk'] or '',
    '置信度': r['conf'] or '', '来源': r['src'] or '', '备注': r['note'] or '',
} for r in color_rows]
pd.DataFrame(color_download_rows).to_csv(
    os.path.join(DL_DIR, 'colors.csv'), index=False, encoding='utf-8-sig')
with open(os.path.join(DL_DIR, 'colors.json'), 'w', encoding='utf-8', newline='\n') as f:
    json.dump({
        'meta': {'total': len(color_download_rows), 'note': '线路标识色尚未逐条人工校对，仅供参考'},
        'rows': color_download_rows,
    }, f, ensure_ascii=False, indent=1)
    f.write('\n')
print('color download', len(color_download_rows))

# ---------- 校对队列（内部，不发布；R076 取代旧待核实清单） ----------
vdf = pd.read_csv(VERIFY2_SRC, dtype=str, keep_default_na=False, encoding='utf-8-sig')
QUEUE_COLS = ['所属线网', '线路', 'slug', '字段', '校对时值', '判定', '来源ID', '核对日期', '备注']
queue_rows, queue_seen = [], set()
for _, r in vdf.iterrows():
    verdict = r['判定'].strip()
    if verdict in ('通过', '说明'):
        continue
    net, line_name, field = r['所属线网'].strip(), r['线路'].strip(), r['字段'].strip()
    key = (net, line_name, field)
    if key in queue_seen:
        continue
    queue_seen.add(key)
    queue_rows.append({
        '所属线网': net, '线路': line_name, 'slug': r['slug'].strip(), '字段': field,
        '校对时值': r['校对时值'].strip(), '判定': verdict,
        '来源ID': r['来源ID'].strip(), '核对日期': r['核对日期'].strip(),
        '备注': r['备注'].strip(),
    })
field_rank = {f: i for i, f in enumerate(VERIFY_FIELD_ORDER)}
queue_rows.sort(key=lambda x: (x['所属线网'], x['线路'], field_rank.get(x['字段'], 99), x['字段']))
pd.DataFrame(queue_rows, columns=QUEUE_COLS).to_csv(
    os.path.join(DATA_DIR, '校对队列.csv'), index=False, encoding='utf-8-sig')

with open(os.path.join(DATA_DIR, '构建统计.json'), 'w', encoding='utf-8') as f:
    json.dump({'meta': PUBLIC_META}, f, ensure_ascii=False, indent=1)
# ---------- sitemap.xml ----------
SITE_URL = 'https://metro.jimmylianqwq.top/'
SITEMAP_ROUTES = ['', '#/overview', '#/nets', '#/lines', '#/colors', '#/data', '#/sources', '#/about', '#/contact', '#/copyright', '#/sitemap']
sitemap = ['<?xml version="1.0" encoding="UTF-8"?>',
           '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
today = datetime.date.today().isoformat()
for route in SITEMAP_ROUTES:
    sitemap.append('  <url>')
    sitemap.append(f'    <loc>{SITE_URL}{route}</loc>')
    sitemap.append(f'    <lastmod>{today}</lastmod>')
    sitemap.append('  </url>')
sitemap.append('</urlset>')
with open(os.path.join(OUT_DIR, 'sitemap.xml'), 'w', encoding='utf-8', newline='\n') as f:
    f.write('\n'.join(sitemap) + '\n')

print('lines', len(lines), 'queue', len(queue_rows))
print('ids', len(ID_MAP), 'slug')
