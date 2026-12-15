# -*- coding: utf-8 -*-
"""把 author 文字稿生成 site/content.js。

目前生成五部分：首页 hero 文案、关于我们（about）、数据说明（method）、
联系我们（contact）、版权与使用页（copyright）。文字源全部在公开的 content/ 与根目录，
不再依赖 docs/（docs/ 发布时会跳过）。
只支持本站实际用到的受限 Markdown：标题、段落、无序/有序列表、管道表格、
引用块、图片、分隔线、粗体/斜体/行内代码/链接。没有第三方依赖，也不会执行 HTML。

图片会复制到 site/assets/，输出名由 ASSET_OUT 显式登记（不猜名字）。

用法：python build_content.py [--check]
  --check  只检查生成结果与现有 site/content.js、site/assets/ 是否一致，不写文件
"""
import html
import json
import re
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
CONTENT_DIR = ROOT / 'content'
OUT = ROOT / 'site' / 'content.js'
ASSET_DIR = ROOT / 'site' / 'assets'

# Markdown 里的站内相对链接 -> 站点路由；不在表里的 .md 链接只保留文字。
PAGE_LINKS = {
    '版权与使用.md': '#/copyright',
}

# 正文图片：源文件名 -> site/assets/ 下的输出名（显式登记，避免中文名/重名）。
ASSET_OUT = {
    '线路性质分类流程.png': 'line-kind-flow.png',
}

# 渲染过程中收集到的图片：输出名 -> 源路径
ASSETS = {}


def die(msg):
    raise SystemExit('build_content: ' + msg)


def image_asset(src, base_dir):
    """解析正文图片，登记输出名；返回 site/assets/ 下的文件名。"""
    if base_dir is None:
        die('图片只能出现在正文里：' + src)
    path = (Path(base_dir) / src).resolve()
    if not path.is_file():
        die(f'图片不存在：{path}')
    try:
        path.relative_to(ROOT)
    except ValueError:
        die(f'图片不在项目目录内：{path}')
    name = ASSET_OUT.get(path.name)
    if not name:
        die(f'图片没有登记输出名：{path.name}（在 build_content.py 的 ASSET_OUT 里加一条）')
    ASSETS[name] = path
    return name


def inline(text, breaks=True, base_dir=None):
    """转义 + 受限行内格式；不保留原始 HTML。"""
    text = re.sub(r'\\([\\`*{}\[\]()#+\-.!_>])', r'\1', text)
    s = html.escape(text, quote=False)
    if '\x00' in s:
        die('文字稿里不能出现 NUL 字符')
    codes = []

    def stash_code(m):
        codes.append('<code>' + html.escape(m.group(1), quote=False) + '</code>')
        return '\x00' + str(len(codes) - 1) + '\x00'

    s = re.sub(r'`([^`]+)`', stash_code, s)

    imgs = []

    def stash_image(m):
        alt, src = m.group(1), html.unescape(m.group(2)).strip()
        name = image_asset(src, base_dir)
        imgs.append('<img src="assets/' + html.escape(name, quote=True) +
                    '" alt="' + html.escape(alt, quote=False) + '">')
        return '\x01' + str(len(imgs) - 1) + '\x01'

    s = re.sub(r'!\[([^\]]*)\]\(([^)\s]+)\)', stash_image, s)

    def link(m):
        label, url = m.group(1), html.unescape(m.group(2)).strip()
        url = PAGE_LINKS.get(url, url)
        if not re.match(r'^(https?://|mailto:|/|#)', url):
            return label
        attrs = ' href="' + html.escape(url, quote=True) + '"'
        if url.startswith(('http://', 'https://')):
            attrs += ' target="_blank" rel="noopener"'
        return '<a' + attrs + '>' + label + '</a>'

    s = re.sub(r'\[([^\]]+)\]\(([^)\s]+)\)', link, s)
    s = re.sub(r'\*\*([^*]+)\*\*', r'<strong>\1</strong>', s)
    s = re.sub(r'(?<!\*)\*([^*]+)\*(?!\*)', r'<em>\1</em>', s)
    if breaks:
        s = s.replace('\n', '<br>')
    for i, code in enumerate(codes):
        s = s.replace('\x00' + str(i) + '\x00', code)
    for i, img in enumerate(imgs):
        s = s.replace('\x01' + str(i) + '\x01', img)
    return s


def parse_hero(path):
    text = path.read_text(encoding='utf-8')
    sections, current = {}, None
    for line in text.splitlines():
        if line.startswith('## '):
            current = line[3:].strip().lower()
            sections[current] = []
        elif current is not None:
            sections[current].append(line)
    missing = [k for k in ('eyebrow', 'title', 'lead') if k not in sections]
    if missing:
        die(f'{path} 缺少小节：{", ".join(missing)}')
    hero = {}
    for key in ('eyebrow', 'title', 'lead'):
        value = '\n'.join(sections[key]).strip()
        hero[key] = inline(value, True)
    if not all(hero.values()):
        die(f'{path} 有空小节')
    return hero


NOTES_KEYS = ('overview-caveat', 'overview-charts', 'nets-intro', 'nets-kinds', 'lines-intro', 'colors-intro')


def parse_notes(path):
    """读取 content/页面说明.md：`## key` 小节 -> 页面上的灰体说明文字。

    键名即 HTML 里的 data-note，集中放在一个文件里方便作者改文案。
    """
    text = path.read_text(encoding='utf-8')
    sections, current = {}, None
    for line in text.splitlines():
        if line.startswith('## '):
            current = line[3:].strip()
            sections[current] = []
        elif current is not None:
            sections[current].append(line)
    missing = [k for k in NOTES_KEYS if k not in sections]
    if missing:
        die(f'{path} 缺少小节：{", ".join(missing)}')
    notes = {}
    for key in NOTES_KEYS:
        value = '\n'.join(sections[key]).strip()
        if not value:
            die(f'{path} 的 {key} 是空的')
        notes[key] = inline(value, False)
    return notes


def table_block(lines, base_dir=None):
    rows = []
    for line in lines:
        cells = [c.strip() for c in line.strip().strip('|').split('|')]
        rows.append(cells)
    if len(rows) < 2:
        die('表格至少要有表头和一行内容')
    header = rows[0]
    body = rows[1:]
    if body and all(re.fullmatch(r':?-{3,}:?', c) for c in body[0]):
        body = body[1:]
    html_rows = []
    for row in body:
        if len(row) != len(header):
            die('表格行列数不一致：' + ' | '.join(row))
        html_rows.append('<tr>' + ''.join(
            '<td>' + inline(c, False, base_dir) + '</td>' for c in row) + '</tr>')
    return ('<table class="field-table"><thead><tr>' +
            ''.join('<th>' + inline(c, False, base_dir) + '</th>' for c in header) +
            '</tr></thead><tbody>' + ''.join(html_rows) +
            '</tbody></table>')


def block_start(line):
    return bool(re.match(r'^(#{1,4}\s|>\s?|\||[-*]\s|\d+\.\s|```|-{3,}\s*$)', line))


def heading_id(text):
    """标题文字 -> HTML id；保留中文/字母/数字/_/-，其余归一为 -。"""
    t = re.sub(r'[`*_~\[\]()]', '', text)
    t = re.sub(r'[^\w\u4e00-\u9fff-]+', '-', t).strip('-')
    return t or 'sec'


def heading_html(level, text, used_ids, base_dir):
    body = inline(text, False, base_dir)
    if used_ids is None:
        return f'<h{level}>{body}</h{level}>'
    base = heading_id(text)
    hid, n = base, 2
    while hid in used_ids:
        hid = f'{base}-{n}'
        n += 1
    used_ids.add(hid)
    return f'<h{level} id="{html.escape(hid, quote=True)}">{body}</h{level}>'


def render_blocks(text, source='文字稿', base_dir=None, used_ids=None):
    lines = text.splitlines()
    where = source
    out, i = [], 0
    while i < len(lines):
        line = lines[i]
        if not line.strip():
            i += 1
            continue
        if line.startswith('```'):
            i += 1
            code = []
            while i < len(lines) and not lines[i].startswith('```'):
                code.append(lines[i])
                i += 1
            if i >= len(lines):
                die(f'{where} 代码块没有结束')
            i += 1
            out.append('<pre><code>' + html.escape('\n'.join(code)) + '</code></pre>')
            continue
        if re.fullmatch(r'\s*-{3,}\s*', line):
            out.append('<hr>')
            i += 1
            continue
        if line.startswith('### '):
            out.append(heading_html(4, line[4:].strip(), used_ids, base_dir))
            i += 1
            continue
        if line.startswith('## '):
            out.append(heading_html(3, line[3:].strip(), used_ids, base_dir))
            i += 1
            continue
        if line.startswith('# '):
            out.append(heading_html(2, line[2:].strip(), used_ids, base_dir))
            i += 1
            continue
        if line.lstrip().startswith('|'):
            block = []
            while i < len(lines) and lines[i].lstrip().startswith('|'):
                block.append(lines[i])
                i += 1
            out.append(table_block(block, base_dir))
            continue
        if re.match(r'^\s*[-*]\s+', line):
            items = []
            while i < len(lines):
                m = re.match(r'^\s*[-*]\s+(.*)', lines[i])
                if not m:
                    break
                items.append(m.group(1).strip())
                i += 1
            out.append('<ul>' + ''.join(
                '<li>' + inline(x, False, base_dir) + '</li>' for x in items) + '</ul>')
            continue
        if re.match(r'^\s*\d+\.\s+', line):
            items = []
            while i < len(lines):
                m = re.match(r'^\s*\d+\.\s+(.*)', lines[i])
                if not m:
                    break
                items.append(m.group(1).strip())
                i += 1
            out.append('<ol>' + ''.join(
                '<li>' + inline(x, False, base_dir) + '</li>' for x in items) + '</ol>')
            continue
        if line.startswith('>'):
            paras = []
            while i < len(lines) and lines[i].startswith('>'):
                paras.append(re.sub(r'^>\s?', '', lines[i]))
                i += 1
            text = '\n'.join(paras).strip()
            out.append('<div class="callout"><p>' + inline(text, True, base_dir) + '</p></div>')
            continue
        para = []
        while i < len(lines) and lines[i].strip() and not block_start(lines[i]):
            para.append(lines[i].strip())
            i += 1
        if not para:
            die(f'{where} 无法解析第 {i + 1} 行：{line}')
        out.append('<p>' + inline('\n'.join(para), True, base_dir) + '</p>')
    return '\n'.join(out)


def render_file(path, used_ids=None):
    return render_blocks(path.read_text(encoding='utf-8'), str(path), path.parent, used_ids)


def build_payload():
    hero = parse_hero(CONTENT_DIR / 'hero.md')
    about_ids = set()  # 数据说明页里 method 自己的标题 id
    about = render_file(ROOT / '关于我们.md', about_ids)
    method = render_file(CONTENT_DIR / '数据说明.md', about_ids)
    contact = render_file(ROOT / '联系我们.md', set())
    copyright = render_file(ROOT / '版权与使用.md', set())
    thanks = render_file(CONTENT_DIR / '致谢.md', set())
    notes = parse_notes(CONTENT_DIR / '页面说明.md')
    return {'hero': hero, 'about': about, 'method': method, 'contact': contact,
            'copyright': copyright, 'thanks': thanks, 'notes': notes}


def render_js(payload):
    return ('/* 由 build_content.py 生成，请勿手改；文字源在 content/、关于我们.md、联系我们.md、版权与使用.md */\n'
            'window.CONTENT = ' +
            json.dumps(payload, ensure_ascii=False, separators=(',', ':')) + ';\n')


def main():
    payload = build_payload()
    text = render_js(payload)
    if '--check' in sys.argv:
        if not OUT.exists() or OUT.read_text(encoding='utf-8') != text:
            die('site/content.js 不是最新，请运行 python build_content.py')
        for name, src in ASSETS.items():
            dst = ASSET_DIR / name
            if not dst.exists() or dst.read_bytes() != src.read_bytes():
                die(f'site/assets/{name} 不是最新，请运行 python build_content.py')
        print('content check: PASS')
        return
    with OUT.open('w', encoding='utf-8', newline='\n') as f:
        f.write(text)
    if ASSETS:
        ASSET_DIR.mkdir(parents=True, exist_ok=True)
    for name, src in ASSETS.items():
        shutil.copyfile(src, ASSET_DIR / name)
    print(f"content: hero/about/method/contact/copyright/thanks/notes 已生成；{OUT.relative_to(ROOT)}"
          + (f"；assets {len(ASSETS)} 个" if ASSETS else ''))


if __name__ == '__main__':
    main()
