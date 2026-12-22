# -*- coding: utf-8 -*-
"""来源文献类型推断与 GB/T 7714-2015 引用文本生成（R076）。

类型映射配置在 data/文献类型映射.json，不在渲染代码里写死。
引用文本不落 CSV：构建时按来源表字段生成，前端只展示。
"""
import json
import re
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parent.parent
CONFIG_PATH = ROOT / 'data' / '文献类型映射.json'

# 标题尾部「（机构，YYYY-MM-DD）」或「（YYYY-MM-DD）」
_TRAIL_PUB_DATE = re.compile(r'[（(]([^（）()]*?)[，,]\s*(\d{4}-\d{2}(?:-\d{2})?)\s*[）)]\s*$')
_TRAIL_DATE = re.compile(r'[（(]\s*(\d{4}-\d{2}(?:-\d{2})?)\s*[）)]\s*$')
# 摘要开头「机构（…日期…）：」
_SUMMARY_DATE = re.compile(
    r'^[^：:]{1,40}?[（(](?:[^（）()]*?[，,]\s*)?(\d{4}-\d{2}(?:-\d{2})?)\s*[）)][：:]')
DATE_RE = re.compile(r'^\d{4}-\d{2}(?:-\d{2})?$')
GRADE_HOSTS = (('.gov.cn', 'A'), ('people.com.cn', 'A'), ('xinhuanet.com', 'A'),
               ('news.cn', 'A'), ('cctv.com', 'A'), ('chinanews.com.cn', 'A'),
               ('gmw.cn', 'A'), ('cnr.cn', 'A'), ('wikipedia.org', 'B'),
               ('baike.baidu.com', 'C'))


def grade_for_url(url):
    """迁移/maint的工具来源定级（按主机）；未知→D（调用方备注待核）。"""
    host = (urlparse(url or '').hostname or '').lower()
    for suffix, grade in GRADE_HOSTS:
        if host == suffix.lstrip('.') or host.endswith(suffix):
            return grade
    return 'D'


def load_config(path=None):
    """读取类型映射配置并做基本校验。"""
    p = Path(path) if path else CONFIG_PATH
    try:
        with p.open(encoding='utf-8') as f:
            cfg = json.load(f)
    except (OSError, ValueError) as e:
        raise SystemExit(f'文献类型映射配置不可读：{p}（{e}）')
    allowed = cfg.get('allowed') if isinstance(cfg, dict) else None
    default = cfg.get('default') if isinstance(cfg, dict) else None
    if not isinstance(allowed, list) or not allowed or default not in allowed:
        raise SystemExit(f'文献类型映射配置不合法：{p}（需要 allowed 与 default）')
    rules = cfg.get('rules', [])
    if not isinstance(rules, list):
        raise SystemExit(f'文献类型映射配置不合法：{p}（rules 应为列表）')
    for i, rule in enumerate(rules):
        if not isinstance(rule, dict) or rule.get('type') not in allowed:
            raise SystemExit(f'文献类型映射配置第 {i + 1} 条规则类型不在 allowed 内：{p}')
    return cfg


def normalize_doc_type(raw, cfg=None):
    """空值取默认类型；非空值必须在 allowed 内，否则报错。"""
    cfg = cfg or load_config()
    t = (raw or '').strip()
    if not t:
        return cfg['default']
    if t not in cfg['allowed']:
        raise ValueError(f'文献类型不在允许范围：{t}')
    return t


def infer_doc_type(title='', publisher='', cfg=None):
    """按配置规则推断文献类型；未命中返回默认（EB/OL）。只看标题与发布者。"""
    cfg = cfg or load_config()
    title = title or ''
    publisher = publisher or ''
    for rule in cfg.get('rules', []):
        for k in rule.get('title_any') or []:
            if k and k in title:
                return rule['type']
        for k in rule.get('publisher_any') or []:
            if k and k in publisher:
                return rule['type']
    return cfg['default']


def infer_source_metadata(title='', summary='', url='', cfg=None):
    """从旧来源标题/摘要/URL 推新列；推不出留空，不编造。"""
    cfg = cfg or load_config()
    title = title or ''
    summary = summary or ''
    publisher, publish_date = '', ''
    m = _TRAIL_PUB_DATE.search(title)
    if m:
        publisher = m.group(1).strip()
        publish_date = m.group(2)
    else:
        m = _TRAIL_DATE.search(title)
        if m:
            publish_date = m.group(1)
    if not publish_date and summary:
        m = _SUMMARY_DATE.search(summary)
        if m:
            publish_date = m.group(1)
    host = (urlparse(url or '').hostname or '').lower()
    author = '维基百科编者' if host.endswith('wikipedia.org') else ''
    doc_type = infer_doc_type(title=title, publisher=publisher, cfg=cfg)
    return {
        'author': author,
        'publisher': publisher,
        'docType': doc_type,
        'publishDate': publish_date,
    }


def gbt_citation(rec, cfg=None):
    """按 GB/T 7714-2015 生成引用文本（纯文本，不落表）。

    rec 字段：author, publisher, title, docType, publishDate, accessDate, url。
    缺失字段按规则省略，不补编造值：
    - 无责任者从标题开始；无发布日期省略日期段；无发布者省略 N/OL 发布者段；
    - 无访问日期/URL 省略对应段；不产生多余逗号/句点。
    """
    cfg = cfg or load_config()
    author = str(rec.get('author') or '').strip()
    publisher = str(rec.get('publisher') or '').strip()
    title = str(rec.get('title') or '').strip()
    doc_type = normalize_doc_type(rec.get('docType'), cfg)
    publish_date = str(rec.get('publishDate') or '').strip()
    access_date = str(rec.get('accessDate') or '').strip()
    url = str(rec.get('url') or '').strip()

    head = f'{author}. ' if author else ''
    parts = [f'{head}{title}[{doc_type}].']
    if doc_type.startswith('N/'):
        tail = ''
        if publisher:
            tail += f'{publisher}, '
        if publish_date:
            tail += f'({publish_date})'
        if access_date:
            tail += f'[{access_date}]'
        if tail.strip():
            parts.append(tail.rstrip() + '.')
    else:
        tail = ''
        if publish_date:
            tail += f'({publish_date})'
        if access_date:
            tail += f'[{access_date}]'
        if tail:
            parts.append(tail + '.')
    if url:
        parts.append(url + '.')
    return ' '.join(parts)
