# -*- coding: utf-8 -*-
"""校对表 v2 迁移回归测试（R076）。

用 data/archive/ 里的迁移前快照输入，跑纯函数迁移并断言结果。
注意：快照只用于本测试，不参与构建/发布。
"""
import csv
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(Path(__file__).resolve().parent))
import migrate_verify_v2 as M  # noqa: E402
from citation import load_config  # noqa: E402

ARCHIVE = ROOT / 'data' / 'archive'


def read_rows(path):
    with Path(path).open(encoding='utf-8-sig', newline='') as f:
        return list(csv.DictReader(f))


class MigrateTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cfg = load_config(ROOT / 'data' / '文献类型映射.json')
        cls.verify_rows = read_rows(ARCHIVE / '数据校对_2026-12-21前.csv')
        cls.source_rows = read_rows(ARCHIVE / '校对来源_2026-12-21前.csv')
        cls.legacy_rows = read_rows(ARCHIVE / '核对记录_2026-12-21.csv')
        cls.manual_rows = read_rows(ROOT / 'data' / '手工修订.csv')
        cls.rename_rows = read_rows(ROOT / 'data' / '线路改名.csv')
        cls.cite_rows = read_rows(ROOT / 'data' / '线路数据_清洗版.csv')
        cls.new_records, cls.new_sources, cls.stats = M.migrate(
            cls.verify_rows, cls.source_rows, cls.legacy_rows, cls.manual_rows,
            cls.rename_rows, cls.cite_rows, cls.cfg, '2026-12-21')

    def test_counts(self):
        self.assertEqual(len(self.verify_rows), 2177)
        self.assertEqual(len(self.legacy_rows), 65)
        self.assertEqual(len(self.source_rows), 612)
        self.assertEqual(len(self.new_records), 2242)
        self.assertEqual(len(self.new_sources), 640)
        self.assertEqual(self.stats['legacy_migrated'], 65)
        self.assertEqual(self.stats['legacy_duplicates'], 0)
        self.assertEqual(len(self.stats['new_source_ids']), 28)
        self.assertEqual(self.stats['unresolved_lines'], [])
        self.assertEqual(self.stats['new_source_prefix_failures'], [])
        self.assertEqual(self.stats['unmatched_manual'], [])

    def test_record_columns_and_empty_fields(self):
        self.assertEqual(list(self.new_records[0].keys()), M.RECORD_COLS)
        self.assertTrue(all(r['人工校对'] == '' for r in self.new_records))
        self.assertTrue(all(r['数据等级'] == '' for r in self.new_records))
        # 2026-12-26 数据更新后，手工修订 129 行；迁移快照中的改后值为 56 条。
        self.assertEqual(sum(1 for r in self.new_records if r['改后值']), 56)
        self.assertEqual(sum(1 for r in self.new_records if r['迁移自'] == '核对记录.csv'), 65)

    def test_changed_values(self):
        self.assertEqual(len(self.stats['changed_values']), 56)
        self.assertEqual(len(self.stats['manual_skipped']), 4)
        by_key = {(r['所属线网'], r['线路'], r['字段']): r for r in self.new_records}
        self.assertEqual(by_key[('成都', '17号线', '配属列车数')]['改后值'], '29')
        self.assertEqual(by_key[('苏州', '2号线', '运营里程')]['改后值'], '42.04')
        self.assertEqual(by_key[('长沙', '2号线', '车站数')]['改后值'], '32')
        self.assertEqual(by_key[('沈阳', '3号线', '运营里程')]['改后值'], '36.13')
        self.assertEqual(by_key[('北京', '3号线', 'GoA')]['改后值'], 'GoA4')

    def test_line_rename_and_field_mapping(self):
        migrated = [r for r in self.new_records if r['迁移自'] == '核对记录.csv']
        lines = {(r['所属线网'], r['线路']) for r in migrated}
        self.assertIn(('北京', 'S1线'), lines)
        self.assertIn(('温州', 'S1线'), lines)
        self.assertIn(('温州', 'S2线'), lines)
        self.assertIn(('杭州都市圈', '绍兴1号线支线（4号线）'), lines)
        self.assertNotIn(('北京', 'S1'), lines)
        self.assertEqual(M.parse_field('miss_length', ''), '运营里程')
        self.assertEqual(M.parse_field('miss_trains', ''), '配属列车数')
        self.assertEqual(M.parse_field('miss_pids', ''), 'PIDS')
        self.assertEqual(M.parse_field('spacing_peer', ''), '说明')
        self.assertEqual(M.parse_field('manual', '最高运营时速 80 → 140。'), '最高运营时速')
        self.assertEqual(M.parse_field('manual', '自动化运行程度 GoA2 → GoA4。'), 'GoA')
        self.assertEqual(M.parse_field('manual', '线路特点 空 → POV；自动化运行程度 GoA2 → GoA4。'), '说明')
        self.assertEqual(M.parse_field('source', '7.3 km/6 站；6B；100 km/h'), '说明')
        self.assertEqual(M.VERDICT_MAP['已核实'], '通过')
        self.assertEqual(M.VERDICT_MAP['口径说明'], '说明')

    def test_sources_and_new_sources(self):
        self.assertEqual(list(self.new_sources[0].keys()), M.SOURCE_COLS)
        old_ids = {r['来源ID'] for r in self.source_rows}
        new_ids = {r['来源ID'] for r in self.new_sources}
        self.assertTrue(old_ids <= new_ids)
        by_url = {r['URL']: r for r in self.new_sources}
        ah = by_url['https://fzggw.ah.gov.cn/public/7011/150740681.html']
        self.assertEqual(ah['信源等级'], 'A')
        self.assertTrue(ah['来源ID'].startswith('bh'))
        self.assertEqual(ah['文献类型'], 'EB/OL')
        wiki = by_url['https://zh.wikipedia.org/wiki/觀塘綫']
        self.assertEqual(wiki['信源等级'], 'B')
        self.assertEqual(wiki['责任者'], '维基百科编者')
        tj = by_url['https://www.app2020.tjyun.com/jyapp/system/2026/11/26/060036865.shtml']
        self.assertEqual(tj['信源等级'], 'D')
        self.assertIn('迁移自动定级待核', tj['备注'])

    def test_dedupe(self):
        # 重复旧记录会计入 duplicates 且不重复写入
        recs, _, stats = M.migrate(
            [], self.source_rows, self.legacy_rows + self.legacy_rows[:2],
            [], self.rename_rows, self.cite_rows, self.cfg, '2026-12-21')
        self.assertEqual(stats['legacy_duplicates'], 2)
        self.assertEqual(len(recs), 65)


if __name__ == '__main__':
    unittest.main()
