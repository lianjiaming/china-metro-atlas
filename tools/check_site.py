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
    check('核心挂载点', all(x in html for x in ('id="heroTitle"', 'id="lineTable"', 'id="chartCars"')))
    check('页面结构', all(x in html for x in ('id="aboutProse"', 'id="methodProse"',
                                              'id="contactProse"', 'id="copyrightProse"')))
    check('数据说明目录', 'id="dataToc"' in html and 'id="dataTocNav"' in html)
    check('单栏页面', 'page-solo' in html and 'data-view="data"' in html)
    check('页脚最后更新', '最后更新' in html)
    check('页脚一言挂载点', all(x in html for x in ('id="footQuote"', 'id="footQuoteText"', 'id="footQuoteSrc"')))
    check('线网计数挂载点', 'id="netCountTitle"' in html and 'netCountTitle' in app_js)
    check('首页不含写死总数', '338' not in html and '43 个线网' not in html)
    check('页脚入口', all(x in html for x in ('id="footAbout"', 'id="footContact"', 'id="footCopyright"')))
    check('版权与使用页', 'id="copyrightProse"' in html and 'href="#/copyright"' in html)
    check('全量下载入口', all(x in html for x in ('id="dlCsv"', 'id="dlJson"')))

    missing = [u for u in local_links(html) if not (SITE / u).exists()]
    check('本地链接可解析', not missing, ', '.join(missing))

    stats_path = ROOT / 'data' / '构建统计.json'
    meta_total = None
    if stats_path.exists():
        meta_total = json.loads(stats_path.read_text(encoding='utf-8')).get('meta', {}).get('total')
    check('构建统计可读', isinstance(meta_total, int) and meta_total > 0)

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
                    '最高运营时速', '运营里程km', '车站数', '配属列车数', '线路性质', '字段完整度']
        check('CSV 必需字段', bool(rows) and all(k in rows[0] for k in required))
    if json_path.exists():
        data = json.loads(json_path.read_text(encoding='utf-8'))
        check('JSON 条数与构建统计一致', len(data.get('lines', [])) == meta_total
              and data.get('meta', {}).get('total') == meta_total)

    data_js = SITE / 'data.js'
    check('data.js 存在', data_js.exists())
    if data_js.exists():
        text = data_js.read_text(encoding='utf-8')
        m = re.search(r'window\.METRO = (\{.*\});', text, re.S)
        check('data.js 可解析', bool(m))
        if m:
            metro = json.loads(m.group(1))
            check('data.js 条数与 slug', meta_total is not None
                  and len(metro.get('lines', [])) == meta_total
                  and all(re.fullmatch(r'[a-z]{3}-\d{3}', x.get('slug', '')) for x in metro['lines']))
            check('data.js 含数据基线', isinstance(metro.get('baseline'), dict)
                  and metro['baseline'].get('total') == meta_total)

    content_js = SITE / 'content.js'
    check('content.js 存在', content_js.exists())
    ctext = content_js.read_text(encoding='utf-8') if content_js.exists() else ''
    if content_js.exists():
        check('content.js 含关于/数据说明/联系', '关于我们' in ctext and '数据说明' in ctext
              and '联系我们' in ctext and '#/copyright' in ctext)
        check('标题锚点已生成', 'id=\\"数据等级判定\\"' in ctext)
    check('数据说明页图片', (SITE / 'assets' / 'line-kind-flow.png').exists())
    check('site 不含 docs', not any(p.is_dir() and p.name == 'docs' for p in SITE.iterdir()))
    check('联系页含邮箱入口', 'mailto:' in ctext)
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

    check('站点地图页存在', 'id="view-sitemap"' in html and 'href="#/sitemap"' in html)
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
