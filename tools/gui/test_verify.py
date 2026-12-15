# -*- coding: utf-8 -*-
"""回归测试：验证工具自身的纯函数/静态检查。

运行：python -X utf8 tools/gui/test_verify.py
"""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import verify  # noqa: E402

IDS = [
    "lineBody", "opsBody", "editorPreview", "pendingBanner", "pendingPanel",
    "undoDialog", "undoReason", "addCity", "healthBadge", "rebuildPendingHint",
]
SITE_LINK = '<a class="btn sm site-link" href="/site/index.html" target="_blank" rel="noopener">打开</a>'
VALID_HTML = (
    '<html><head><meta name="gui-token" content="x"></head><body>'
    + "".join(f'<div id="{i}"></div>' for i in IDS)
    + '<button data-action="editor-preview">预检</button>'
    + '<button data-action="goto-rebuild">重建</button>'
    + '<button data-action="undo-cancel">取消</button>'
    + '<tr><td colspan="8"></td></tr>'
    + SITE_LINK * 4
    + "</body></html>"
)
VALID_JS = """
function applySiteLinks() {}
switch (action) {
  case 'editor-preview': break;
  case 'goto-rebuild': break;
  case 'undo-cancel': break;
}
"""


class VerifyStaticTest(unittest.TestCase):
    def test_valid_shell_has_no_errors(self):
        self.assertEqual(verify.inspect_static(VALID_HTML, VALID_JS), [])

    def test_duplicate_id(self):
        html = VALID_HTML.replace('id="lineBody"', 'id="lineBody"')
        html = html.replace('<div id="lineBody"></div>', '<div id="lineBody"></div><div id="lineBody"></div>', 1)
        self.assertTrue(any("重复 id" in e for e in verify.inspect_static(html, VALID_JS)))

    def test_missing_action_case(self):
        js = VALID_JS.replace("case 'goto-rebuild': break;", "")
        self.assertTrue(any("goto-rebuild" in e for e in verify.inspect_static(VALID_HTML, js)))

    def test_bad_colspan(self):
        html = VALID_HTML.replace('colspan="8"', 'colspan="7"')
        self.assertTrue(any("colspan" in e for e in verify.inspect_static(html, VALID_JS)))

    def test_missing_site_links(self):
        html = VALID_HTML.replace(SITE_LINK, "", 1)
        self.assertTrue(any("site-link" in e for e in verify.inspect_static(html, VALID_JS)))

    def test_ui_version_follows_changelog(self):
        html = VALID_HTML.replace("<body>", "<body>v0.6（G006）v0.6（G006）")
        self.assertEqual(verify.inspect_static(html, VALID_JS, "v0.6（G006）"), [])
        errs = verify.inspect_static(html, VALID_JS, "v0.7（G007）")
        self.assertTrue(any("界面版本号" in e for e in errs), errs)

    def test_latest_version_token_shape(self):
        token = verify.latest_version_token()
        self.assertIsNotNone(token)
        self.assertRegex(token, r"^v\d+\.\d+（G\d+）$")


class VerifyClassifyTest(unittest.TestCase):
    def test_docs(self):
        self.assertEqual(verify.classify_changes(["docs/a.md"]), {"docs"})
        self.assertEqual(verify.mode_for(["docs/a.md"]), "docs")

    def test_static(self):
        self.assertEqual(verify.classify_changes(["tools/gui/static/app.js"]), {"static"})
        self.assertEqual(verify.mode_for(["tools/gui/static/app.js"]), "static")

    def test_backend(self):
        self.assertEqual(verify.classify_changes(["tools/gui/core.py"]), {"backend"})
        self.assertEqual(verify.mode_for(["tools/gui/core.py"]), "backend")

    def test_data_build_wins(self):
        paths = ["docs/a.md", "data/手工修订.csv", "build.py"]
        self.assertIn("data_build", verify.classify_changes(paths))
        self.assertEqual(verify.mode_for(paths), "data-build")

    def test_clean(self):
        self.assertEqual(verify.mode_for([]), "clean")


if __name__ == "__main__":
    unittest.main(verbosity=2)
