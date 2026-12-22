# -*- coding: utf-8 -*-
"""部署前静态检查：不启动浏览器，只查 site/ 能否安全上线。

用法：python tools/check_site.py
退出码 0 = 全部通过；1 = 有失败项。
"""
import csv
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SITE = ROOT / 'site'
OLD_LINE_KEYS = ('flags', 'review', 'conf', 'verified', 'missingN')
OLD_META_KEYS = ('review1', 'review2', 'confA', 'confB', 'confC',
                 'verified', 'verifiedFlags', 'missing')
OLD_CSV_COLS = ('字段完整度', '待核实', '问题提示', '核对记录')
BASELINE_CORE = ('saved', 'total', 'netCount', 'cityCount', 'length',
                 'stations', 'trains', 'goa4')
SOURCE_COUNT = 640
fail = []


def check(name, cond, detail=''):
    if cond:
        print('PASS ' + name)
    else:
        fail.append(name)
        print('FAIL ' + name + (('：' + detail) if detail else ''))


def local_links(html):
    links = []
    for m in re.finditer(r'(?:href|src)="([^"]+)"', html):
        url = m.group(1).strip()
        if not url or url.startswith(('#', 'http://', 'https://', 'mailto:', 'data:')):
            continue
        links.append(url)
    return links


def main():
    index = SITE / 'index.html'
    check('index.html 存在', index.exists())
    html = index.read_text(encoding='utf-8') if index.exists() else ''
    app_js = (SITE / 'app.js').read_text(encoding='utf-8') if (SITE / 'app.js').exists() else ''

    check('标题与描述', '<title>城市轨脉' in html and 'name="description"' in html)
    check('favicon 与 404', (SITE / 'favicon.svg').exists() and (SITE / '404.html').exists())
    # R075：robots.txt 全站禁止爬取（只是声明，不能技术拦截）
    robots = SITE / 'robots.txt'
    robots_lines = ([ln.strip() for ln in robots.read_text(encoding='utf-8').splitlines()
                     if ln.strip() and not ln.strip().startswith('#')]
                    if robots.exists() else [])
    check('robots.txt 存在且全站禁止爬取',
          'User-agent: *' in robots_lines and 'Disallow: /' in robots_lines,
          '缺 site/robots.txt 或缺少 User-agent: * / Disallow: /')
    check('核心挂载点', all(x in html for x in ('id="heroTitle"', 'id="lineTable"', 'id="chartCars"')))
    check('页面结构', all(x in html for x in ('id="aboutProse"', 'id="methodProse"',
                                              'id="contactProse"', 'id="copyrightProse"',
                                              'id="thanksProse"')))
    check('数据说明目录', 'id="dataToc"' in html and 'id="dataTocNav"' in html)
    # R055：版权与使用页也走 data-layout，右侧目录由 h2/h3 生成
    check('版权页目录', 'id="copyrightToc"' in html and 'id="copyrightTocNav"' in html)
    check('单栏页面', 'page-solo' in html and 'data-view="data"' in html)
    check('页脚最后更新', '最后更新' in html)
    # R052-fix：页脚日期必须跟上最新 CHANGELOG 与最新一条修订记录，否则发布时容易忘改。
    # 规则：页脚日期 >= max(CHANGELOG 最新版本日期, 修订记录最新 R 条日期)。
    footer_date = re.search(r'最后更新\s*(\d{4}-\d{2}-\d{2})', html)
    changelog_path = ROOT / 'CHANGELOG.md'
    rev_path = ROOT / 'docs' / 'reference' / '网站修订记录.md'
    changelog_date = None
    if changelog_path.exists():
        m = re.search(r'(?m)^##\s+v[\d.]+\s*（(\d{4}-\d{2}-\d{2})）', changelog_path.read_text(encoding='utf-8'))
        changelog_date = m.group(1) if m else None
    rev_date = None
    if rev_path.exists():
        dates = re.findall(r'(?m)^- 日期：(\d{4}-\d{2}-\d{2})', rev_path.read_text(encoding='utf-8'))
        rev_date = max(dates) if dates else None
    newest = max([d for d in (changelog_date, rev_date) if d], default=None)
    stale = bool(footer_date and newest) and footer_date.group(1) < newest
    check('页脚日期不落后于更新记录', bool(footer_date) and newest is not None and not stale,
          f'页脚 {footer_date.group(1) if footer_date else "缺"} / CHANGELOG {changelog_date} / 最新 R {rev_date}')
    check('页脚一言挂载点', all(x in html for x in ('id="footQuote"', 'id="footQuoteText"', 'id="footQuoteSrc"')))
    check('线网计数挂载点', 'id="netCountTitle"' in html and 'netCountTitle' in app_js)
    check('首页不含写死总数', '338' not in html and '43 个线网' not in html)
    # R051-fix：条数一律由 meta / JS 决定，页面文案不写死（曾把「365 条」写进站点地图入口）
    check('页面不写死线路条数', '365 条' not in html and '365 条线路' not in html)
    check('页脚入口', all(x in html for x in ('id="footAbout"', 'id="footContact"', 'id="footCopyright"')))
    check('版权与使用页', 'id="copyrightProse"' in html and 'href="#/copyright"' in html)
    check('全量下载入口', all(x in html for x in ('id="dlCsv"', 'id="dlJson"',
                                                   'id="dlColorsCsv"', 'id="dlColorsJson"')))
    # R067：色卡页入口保留顶栏/视图/站点地图，页脚不再重复放“线路色卡”链接
    check('色卡页结构与入口', all(x in html for x in (
        'data-view="colors"', 'id="view-colors"', 'id="colorGroups"',
        'href="#/colors"')), '缺 tab / 视图 / 站点地图入口')
    check('页脚无重复线路色卡链接', 'id="footColors"' not in html)
    check('colors.js 在 data.js 之后加载', '<script src="data.js"></script>' in html
          and '<script src="colors.js"></script>' in html
          and html.find('<script src="data.js"></script>') < html.find('<script src="colors.js"></script>'))
    check('线路表未加颜色列', 'data-sort="color"' not in html and 'color-cell' not in app_js)

    missing = [u for u in local_links(html) if not (SITE / u).exists()]
    check('本地链接可解析', not missing, ', '.join(missing))

    stats_path = ROOT / 'data' / '构建统计.json'
    meta_total = None
    stats_meta = {}
    if stats_path.exists():
        stats_meta = json.loads(stats_path.read_text(encoding='utf-8')).get('meta', {}) or {}
        meta_total = stats_meta.get('total')
    check('构建统计可读', isinstance(meta_total, int) and meta_total > 0)
    check('构建统计 meta 不含旧统计键', not any(k in stats_meta for k in OLD_META_KEYS),
          ', '.join(k for k in OLD_META_KEYS if k in stats_meta))

    csv_path = SITE / 'download' / 'lines.csv'
    json_path = SITE / 'download' / 'lines.json'
    check('下载文件存在', csv_path.exists() and json_path.exists())
    if csv_path.exists():
        raw = csv_path.read_bytes()
        check('CSV 带 UTF-8 BOM', raw.startswith(b'\xef\xbb\xbf'))
        with csv_path.open(encoding='utf-8-sig', newline='') as f:
            rows = list(csv.DictReader(f))
        check('CSV 行数与构建统计一致', meta_total is not None and len(rows) == meta_total,
              f'{len(rows)} 行 / 统计 {meta_total}')
        required = ['所属线网', '线路名称', '所在城市', '内部ID', '外部短码', '编组',
                    '最高运营时速', '运营里程km', '车站数', '配属列车数', '线路性质',
                    '信源等级', '信源']
        check('CSV 必需字段', bool(rows) and all(k in rows[0] for k in required))
        present_old = [k for k in OLD_CSV_COLS if rows and k in rows[0]]
        check('CSV 不含旧四列', bool(rows) and not present_old, ', '.join(present_old))
    if json_path.exists():
        data = json.loads(json_path.read_text(encoding='utf-8'))
        check('JSON 条数与构建统计一致', len(data.get('lines', [])) == meta_total
              and data.get('meta', {}).get('total') == meta_total)
        json_lines = data.get('lines', [])
        check('lines.json 不含旧四字段', isinstance(json_lines, list) and not any(
            isinstance(x, dict) and any(k in x for k in OLD_LINE_KEYS) for x in json_lines))
        check('lines.json meta 不含旧统计键', isinstance(data.get('meta'), dict)
              and not any(k in data['meta'] for k in OLD_META_KEYS))

    # R067：颜色独立下载；不与线路主表混在一起
    color_csv = SITE / 'download' / 'colors.csv'
    color_json = SITE / 'download' / 'colors.json'
    check('颜色下载文件存在', color_csv.exists() and color_json.exists())
    if color_csv.exists():
        raw = color_csv.read_bytes()
        check('颜色 CSV 带 UTF-8 BOM', raw.startswith(b'\xef\xbb\xbf'))
        with color_csv.open(encoding='utf-8-sig', newline='') as f:
            crows = list(csv.DictReader(f))
        check('颜色 CSV 行数与线路数一致', meta_total is not None and len(crows) == meta_total,
              f'{len(crows)} 行 / 线路 {meta_total}')
        required = ['所属线网', '线路名称', '所在城市', '外部短码', '标识色HEX',
                    '副色HEX', 'PANTONE', 'CMYK', '置信度', '来源', '备注']
        check('颜色 CSV 必需字段', bool(crows) and all(k in crows[0] for k in required))
    if color_json.exists():
        cdata = json.loads(color_json.read_text(encoding='utf-8'))
        check('颜色 JSON 条数一致', isinstance(cdata, dict)
              and isinstance(cdata.get('rows'), list)
              and len(cdata['rows']) == meta_total
              and cdata.get('meta', {}).get('total') == meta_total)
        check('颜色 JSON 声明未校对', '尚未逐条人工校对' in str(cdata.get('meta', {}).get('note', '')))

    data_js = SITE / 'data.js'
    metro_lines = []
    check('data.js 存在', data_js.exists())
    if data_js.exists():
        text = data_js.read_text(encoding='utf-8')
        m = re.search(r'window\.METRO = (\{.*\});', text, re.S)
        check('data.js 可解析', bool(m))
        if m:
            metro = json.loads(m.group(1))
            metro_lines = metro.get('lines', [])
            check('data.js 条数与 slug', meta_total is not None
                  and len(metro_lines) == meta_total
                  and all(re.fullmatch(r'[a-z]{3}-\d{3}', x.get('slug', '')) for x in metro_lines))
            check('data.js 含数据基线', isinstance(metro.get('baseline'), dict)
                  and metro['baseline'].get('total') == meta_total)
            check('data.js 线路不含旧四字段', isinstance(metro_lines, list) and not any(
                isinstance(x, dict) and any(k in x for k in OLD_LINE_KEYS) for x in metro_lines))
            check('data.js meta 不含旧状态统计', isinstance(metro.get('meta'), dict)
                  and not any(k in metro['meta'] for k in OLD_META_KEYS))
            check('data.js baseline 仅核心键', isinstance(metro.get('baseline'), dict)
                  and set(metro['baseline']) <= set(BASELINE_CORE))

    # R063：公开来源页由 site/sources.js 支撑，线路来源字段必须都能在这里找到
    sources_js = SITE / 'sources.js'
    check('sources.js 存在', sources_js.exists())
    if sources_js.exists():
        stext = sources_js.read_text(encoding='utf-8')
        sm = re.search(r'window\.METRO_SOURCES = (\{.*\});', stext, re.S)
        check('sources.js 可解析', bool(sm))
        source_rows = []
        if sm:
            spayload = json.loads(sm.group(1))
            source_rows = spayload.get('rows', []) if isinstance(spayload, dict) else []
        check('sources.js %d 行' % SOURCE_COUNT, isinstance(source_rows, list)
              and len(source_rows) == SOURCE_COUNT,
              f'{len(source_rows) if isinstance(source_rows, list) else "?"} 行 / 期望 {SOURCE_COUNT}')
        check('sources.js 行字段与隐私', isinstance(source_rows, list) and bool(source_rows) and all(
            isinstance(r, dict)
            and all(k in r for k in ('id', 'title', 'url', 'grade', 'category',
                                     'cities', 'accessDate', 'used',
                                     'author', 'publisher', 'docType', 'publishDate', 'citation'))
            and '摘要' not in r and '备注' not in r for r in source_rows))
        # R076：GB/T 引用文本由 build.py 按来源表生成，不落 CSV/不暴露摘要备注
        doc_cfg = json.loads((ROOT / 'data' / '文献类型映射.json').read_text(encoding='utf-8')) \
            if (ROOT / 'data' / '文献类型映射.json').exists() else {}
        doc_allowed = set(doc_cfg.get('allowed') or [])
        check('文献类型映射配置可读', bool(doc_cfg.get('default')) and bool(doc_allowed))
        check('sources.js 引用文本与元数据合法', isinstance(source_rows, list) and bool(source_rows) and all(
            isinstance(r, dict)
            and r.get('docType') in doc_allowed
            and isinstance(r.get('citation'), str) and r['citation'].strip()
            and f"[{r.get('docType')}]" in r['citation']
            and (not r.get('url') or r['citation'].rstrip().endswith(r['url'].strip() + '.'))
            and (not r.get('publishDate') or re.fullmatch(r'\d{4}-\d{2}(-\d{2})?', r['publishDate']))
            for r in source_rows))
        source_ids = {r.get('id') for r in source_rows if isinstance(r, dict)}
        check('每条线路有 sourceGrade/sources', bool(metro_lines)
              and meta_total is not None and len(metro_lines) == meta_total
              and all(isinstance(x, dict) and 'sourceGrade' in x and 'sources' in x
                      for x in metro_lines),
              f'{len(metro_lines)} 条 / 统计 {meta_total}')
        referenced = set()
        for x in metro_lines:
            if not isinstance(x, dict):
                continue
            referenced.update(x.get('sources') or [])
            for fv in (x.get('sourceFields') or {}).values():
                if isinstance(fv, dict):
                    referenced.update(fv.get('primary') or [])
                    referenced.update(fv.get('reference') or [])
        unknown = sorted(str(i) for i in referenced - source_ids)
        check('线路来源 ID 均在 sources.js', bool(source_ids) and not unknown,
              ', '.join(unknown[:10]))

    # R051：线路标识色由 build.py 生成到 site/colors.js（banner 底色也在构建期算好）
    colors_js = SITE / 'colors.js'
    check('colors.js 存在', colors_js.exists())
    if colors_js.exists():
        line_colors, color_rows = None, None
        for line in colors_js.read_text(encoding='utf-8').splitlines():
            if line.startswith('window.LINE_COLORS = '):
                line_colors = json.loads(line[len('window.LINE_COLORS = '):].rstrip().rstrip(';'))
            elif line.startswith('window.COLOR_ROWS = '):
                color_rows = json.loads(line[len('window.COLOR_ROWS = '):].rstrip().rstrip(';'))
        check('colors.js 可解析', isinstance(line_colors, dict) and isinstance(color_rows, list))
        if isinstance(line_colors, dict) and isinstance(color_rows, list) and meta_total is not None:
            check('colors.js 覆盖全部线路', len(line_colors) == meta_total and len(color_rows) == meta_total,
                  f'{len(line_colors)} 色 / {len(color_rows)} 行 / 统计 {meta_total}')
            check('colors.js 色值合法', all(
                re.fullmatch(r'#[0-9A-F]{6}', v.get('hex', ''))
                and re.fullmatch(r'rgb\(\d{1,3}, \d{1,3}, \d{1,3}\)', v.get('bg', ''))
                for v in line_colors.values()))
            check('colors.js 行含 slug', all(re.fullmatch(r'[a-z]{3}-\d{3}', r.get('slug', ''))
                                          for r in color_rows))

    content_js = SITE / 'content.js'
    check('content.js 存在', content_js.exists())
    ctext = content_js.read_text(encoding='utf-8') if content_js.exists() else ''
    if content_js.exists():
        check('content.js 含关于/数据说明/联系', '关于我们' in ctext and '数据说明' in ctext
              and '联系我们' in ctext and '#/copyright' in ctext)
        check('标题锚点已生成', 'id=\\"信源等级\\"' in ctext)
    # R053：致谢页与「页面标题下灰体说明」都由 content.js 提供，作者只改 content/*.md
    if ctext:
        metro = re.search(r'window\.CONTENT = (\{.*\});', ctext, re.S)
        payload = json.loads(metro.group(1)) if metro else {}
        check('致谢页已生成', bool(payload.get('thanks')) and '致谢' in (payload.get('thanks') or ''))
        check('页面说明已生成', isinstance(payload.get('notes'), dict) and len(payload['notes']) >= 6,
              str(sorted((payload.get('notes') or {}).keys())))
        # R055-fix：页面说明是受限 Markdown，原始 HTML 会被转义成读者可见的 &lt;a …&gt;
        check('页面说明无转义 HTML 残留',
              not any('&lt;a ' in v for v in (payload.get('notes') or {}).values()))
    check('数据说明页图片', (SITE / 'assets' / 'line-kind-flow.png').exists())
    check('site 不含 docs', not any(p.is_dir() and p.name == 'docs' for p in SITE.iterdir()))
    check('联系页含邮箱入口', 'mailto:' in ctext)
    check('致谢页结构与入口', all(x in html for x in (
        'id="view-thanks"', 'id="thanksProse"', 'id="footThanks"', 'href="#/thanks"')))
    check('灰体说明用 data-note 占位', len(re.findall(r'data-note="', html)) >= 6)
    check('分享卡片与 canonical', 'og:image' in html and 'og-image.png' in html
          and 'rel="canonical"' in html and (SITE / 'og-image.png').exists())

    # R029：视觉层只用系统字体栈——不打包字体、不引 CDN，否则中文缺字/第三方请求会悄悄回来
    css = (SITE / 'style.css').read_text(encoding='utf-8') if (SITE / 'style.css').exists() else ''
    font_files = [p.name for p in SITE.rglob('*')
                  if p.suffix.lower() in ('.woff', '.woff2', '.ttf', '.otf', '.eot')]
    font_href = [u for u in local_links(html) if re.search(r'\.(woff2?|ttf|otf)(\?|$)', u)]
    remote_font = 'fonts.googleapis.com' in css + html or 'fonts.gstatic.com' in css + html
    check('无自带字体与外链字体', '@font-face' not in css and not font_files and not font_href and not remote_font,
          ', '.join(font_files + font_href) or ('@font-face' if '@font-face' in css else '远程字体'))
    # R051：色块样式与「数据色不进 app.js」的既有约定
    check('色块样式已定义', '.swatch' in css and '--c' in css and 'detail-color-dot' in css)
    check('app.js 不含色值字面量', not re.search(r'#[0-9A-Fa-f]{3,8}\b', app_js))
    # R067：详情弹窗的紧凑颜色行（小色样 + HEX + PANTONE/CMYK）
    check('详情颜色行已接入', 'COLOR_BY_SLUG' in app_js
          and 'detail-color-row' in app_js and 'detail-hex' in app_js)
    check('对外不出现 PDF 海报', 'PDF 海报' not in html and 'PDF 海报' not in app_js
          and 'PDF 海报' not in (colors_js.read_text(encoding='utf-8') if colors_js.exists() else ''))
    # R058：灰体说明 / 首页导语不得用窄 max-width 硬截断（R029 的 660/560 曾在长句中间折出孤行）
    check('说明与导语不限宽',
          not re.search(r'\.section-note\s*\{[^}]*max-width', css)
          and not re.search(r'\.hero \.lede\s*\{[^}]*max-width', css))

    check('站点地图页存在', 'id="view-sitemap"' in html)
    sitemap = SITE / 'sitemap.xml'
    sitemap_text = sitemap.read_text(encoding='utf-8') if sitemap.exists() else ''
    check('sitemap.xml 存在且可解析', bool(sitemap_text)
          and '<urlset' in sitemap_text and '#/sitemap' in sitemap_text)
    check('读者版 CHANGELOG 存在', (ROOT / 'CHANGELOG.md').exists())

    print('---')
    print(f'{len(fail)} 项失败' if fail else '全部通过')
    return 1 if fail else 0


if __name__ == '__main__':
    sys.exit(main())
