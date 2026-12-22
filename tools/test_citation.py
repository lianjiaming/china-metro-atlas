# -*- coding: utf-8 -*-
"""GB/T 引用文本与类型推断回归测试（R076）。"""
import unittest

from citation import (gbt_citation, infer_doc_type, infer_source_metadata,
                      load_config, normalize_doc_type)


class CitationTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = load_config()

    def test_web_general(self):
        rec = {'author': '维基百科编者', 'title': '广州地铁7号线', 'docType': 'EB/OL',
               'publishDate': '2023-04-28', 'accessDate': '2026-12-17',
               'url': 'https://zh.wikipedia.org/wiki/x'}
        self.assertEqual(
            gbt_citation(rec, self.cfg),
            '维基百科编者. 广州地铁7号线[EB/OL]. (2023-04-28)[2026-12-17]. https://zh.wikipedia.org/wiki/x.')

    def test_news_with_publisher(self):
        rec = {'author': '张三', 'publisher': '广州日报', 'title': '七号线二期开通',
               'docType': 'N/OL', 'publishDate': '2023-04-28',
               'accessDate': '2026-12-17', 'url': 'https://example.com/a'}
        self.assertEqual(
            gbt_citation(rec, self.cfg),
            '张三. 七号线二期开通[N/OL]. 广州日报, (2023-04-28)[2026-12-17]. https://example.com/a.')

    def test_missing_author(self):
        rec = {'title': '某公告', 'docType': 'A/OL', 'publishDate': '2025-08-26',
               'accessDate': '2026-12-17', 'url': 'https://example.com/b'}
        self.assertEqual(
            gbt_citation(rec, self.cfg),
            '某公告[A/OL]. (2025-08-26)[2026-12-17]. https://example.com/b.')

    def test_missing_date_and_access(self):
        rec = {'title': '某标准', 'docType': 'S/OL', 'url': 'https://example.com/c'}
        self.assertEqual(gbt_citation(rec, self.cfg), '某标准[S/OL]. https://example.com/c.')

    def test_news_missing_publisher(self):
        rec = {'title': '某报道', 'docType': 'N/OL', 'publishDate': '2024-01',
               'accessDate': '2026-12-17', 'url': 'https://example.com/d'}
        self.assertEqual(
            gbt_citation(rec, self.cfg),
            '某报道[N/OL]. (2024-01)[2026-12-17]. https://example.com/d.')

    def test_missing_url(self):
        rec = {'title': '无链接来源', 'docType': 'EB/OL', 'accessDate': '2026-12-17'}
        self.assertEqual(gbt_citation(rec, self.cfg), '无链接来源[EB/OL]. [2026-12-17].')

    def test_default_type(self):
        self.assertEqual(gbt_citation({'title': '题名'}, self.cfg), '题名[EB/OL].')
        self.assertEqual(normalize_doc_type('', self.cfg), 'EB/OL')
        with self.assertRaises(ValueError):
            normalize_doc_type('X/OL', self.cfg)

    def test_infer_type_priority(self):
        self.assertEqual(infer_doc_type('关于某工程可行性研究报告的批复', cfg=self.cfg), 'A/OL')
        self.assertEqual(infer_doc_type('某工程环境影响报告书', cfg=self.cfg), 'R/OL')
        self.assertEqual(infer_doc_type('城市轨道交通技术规范', cfg=self.cfg), 'S/OL')
        self.assertEqual(infer_doc_type('某日报：线路开通', cfg=self.cfg), 'N/OL')
        self.assertEqual(infer_doc_type('广州地铁7号线 - 维基百科', cfg=self.cfg), 'EB/OL')
        self.assertEqual(infer_doc_type('线路开通', publisher='广州日报', cfg=self.cfg), 'N/OL')

    def test_infer_metadata(self):
        meta = infer_source_metadata(
            title='地铁七号线二期计划年底开通（广州市政府/广州日报，2023-04-28）',
            summary='广州市政府网站（来源广州日报，2023-04-28）：正文',
            url='https://www.gz.gov.cn/x', cfg=self.cfg)
        self.assertEqual(meta['publisher'], '广州市政府/广州日报')
        self.assertEqual(meta['publishDate'], '2023-04-28')
        self.assertEqual(meta['docType'], 'N/OL')
        self.assertEqual(meta['author'], '')
        wiki = infer_source_metadata(title='广州地铁7号线 - 维基百科',
                                     url='https://zh.wikipedia.org/wiki/x', cfg=self.cfg)
        self.assertEqual(wiki['author'], '维基百科编者')
        self.assertEqual(wiki['docType'], 'EB/OL')


if __name__ == '__main__':
    unittest.main()
