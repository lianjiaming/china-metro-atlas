# -*- coding: utf-8 -*-
"""发布脚本回归测试。

重点：发布库没有新 diff、但本地有上次 push 失败留下的提交时，
publish.py 不能提前 return，必须仍然执行 git push。
"""
import contextlib
import importlib.util
import io
import sys
import unittest
from unittest import mock

SPEC = importlib.util.spec_from_file_location("publish", "tools/publish.py")
publish = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publish)


class PublishRetryTest(unittest.TestCase):
    def test_no_diff_still_pushes(self):
        calls = []

        def fake_run(cmd, cwd, check=True):
            calls.append(cmd)
            if cmd[:2] == ["git", "status"]:
                return 0, ""
            if cmd[:2] == ["git", "push"]:
                return 0, "Everything up-to-date"
            return 0, ""

        with mock.patch.object(publish, "sync", return_value=0), \
                mock.patch.object(publish, "run", side_effect=fake_run), \
                mock.patch.object(sys, "argv", ["publish.py", "-m", "retry"]), \
                contextlib.redirect_stdout(io.StringIO()):
            rc = publish.main()

        self.assertEqual(rc, 0)
        self.assertTrue(
            any(cmd[:2] == ["git", "push"] for cmd in calls),
            "no-diff publish retry must still push pending local commits",
        )

    def test_diff_still_commits_then_pushes(self):
        calls = []

        def fake_run(cmd, cwd, check=True):
            calls.append(cmd)
            if cmd[:2] == ["git", "status"]:
                return 0, " M site/data.js"
            if cmd[:2] == ["git", "push"]:
                return 0, "To github.com:...\n   old..new  main -> main"
            return 0, ""

        with mock.patch.object(publish, "sync", return_value=1), \
                mock.patch.object(publish, "run", side_effect=fake_run), \
                mock.patch.object(sys, "argv", ["publish.py", "-m", "change"]), \
                contextlib.redirect_stdout(io.StringIO()):
            rc = publish.main()

        self.assertEqual(rc, 0)
        self.assertTrue(any(cmd[:3] == ["git", "commit", "-q"] for cmd in calls))
        self.assertTrue(any(cmd[:2] == ["git", "push"] for cmd in calls))


if __name__ == "__main__":
    unittest.main()
