# -*- coding: utf-8 -*-
"""发布脚本回归测试。

重点：
- push 退出码 1、但 HEAD 已等于 origin/main 时，不能误报失败；
- 断网后 --push-only 只补推，不重新同步/提交；
- 真正的失败要提示 --push-only 并保留本地提交；
- --dry-run 不能留下 staged 残留（复原发布库并断言干净）。
"""
import contextlib
import importlib.util
import io
import os
import shutil
import sys
import unittest
import uuid
from unittest import mock

SPEC = importlib.util.spec_from_file_location("publish", "tools/publish.py")
publish = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(publish)


class FakeRepo:
    def __init__(self, head="a" * 40, remote="a" * 40, ahead=False,
                 porcelain="", push_results=None):
        self.head = head
        self.remote = remote
        self.ahead = ahead
        self.porcelain = porcelain
        self.push_results = list(push_results or [(0, "Everything up-to-date")])
        self.calls = []

    def run(self, cmd, cwd, check=True):
        self.calls.append(cmd)
        if cmd == ["git", "status", "--porcelain"]:
            return 0, self.porcelain
        if cmd == ["git", "status", "-sb"]:
            suffix = " [ahead 1]" if self.ahead else ""
            return 0, "## main...origin/main" + suffix
        if cmd == ["git", "rev-parse", "HEAD"]:
            return 0, self.head + "\n"
        if cmd == ["git", "rev-parse", "origin/main"]:
            return 0, self.remote + "\n"
        if cmd == ["git", "rev-parse", "--short", "HEAD"]:
            return 0, self.head[:7] + "\n"
        if cmd[:2] == ["git", "push"]:
            assert self.push_results, "unexpected extra push"
            rc, out = self.push_results.pop(0)
            if rc == 0:
                self.remote = self.head
                self.ahead = False
            return rc, out
        if cmd[:3] == ["git", "rev-parse", "--verify"]:
            return 0, self.head + "\n"
        if cmd[:2] == ["git", "add"]:
            return 0, ""
        if cmd[:3] == ["git", "reset", "-q"]:
            # 复原发布库：索引/工作区回到 HEAD
            self.porcelain = ""
            return 0, ""
        if cmd[:3] == ["git", "clean", "-qfd"]:
            return 0, ""
        if cmd[:2] == ["git", "commit"]:
            self.porcelain = ""
            return 0, ""
        return 0, ""

    def pushes(self):
        return [c for c in self.calls if c[:2] == ["git", "push"]]


class PublishTest(unittest.TestCase):
    def setUp(self):
        scratch = os.path.join(os.getcwd(), ".scratch")
        os.makedirs(scratch, exist_ok=True)
        # 不用 tempfile.mkdtemp：DSH 沙箱下它创建的目录会拒绝子目录写入。
        self.tmp = os.path.join(scratch, "publish-test-" + uuid.uuid4().hex)
        self.pub = os.path.join(self.tmp, "publish")
        os.makedirs(os.path.join(self.pub, ".git"))

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def _run(self, repo, argv):
        with mock.patch.object(publish, "PUB", self.pub), \
                mock.patch.object(publish, "sync", return_value=0), \
                mock.patch.object(publish, "run", side_effect=repo.run), \
                mock.patch.object(publish.time, "sleep"), \
                mock.patch.object(sys, "argv", ["publish.py"] + argv), \
                contextlib.redirect_stdout(io.StringIO()) as out:
            rc = publish.main()
        return rc, out.getvalue()

    def test_no_diff_still_pushes(self):
        repo = FakeRepo()
        rc, _ = self._run(repo, ["-m", "retry"])
        self.assertEqual(rc, 0)
        self.assertTrue(repo.pushes())

    def test_diff_commits_then_pushes(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        porcelain=" M site/data.js",
                        push_results=[(0, "old..new  main -> main")])
        rc, _ = self._run(repo, ["-m", "change"])
        self.assertEqual(rc, 0)
        self.assertTrue(any(c[:3] == ["git", "commit", "-q"] for c in repo.calls))
        self.assertTrue(repo.pushes())

    def test_push_exit_1_but_ref_already_updated(self):
        repo = FakeRepo(push_results=[
            (1, "sh.exe : signal pipe: write failed: No space left on device"),
        ])
        rc, out = self._run(repo, ["-m", "noise"])
        self.assertEqual(rc, 0, out)
        self.assertIn("按成功处理", out)
        self.assertNotIn("--push-only", out)

    def test_real_failure_keeps_commit_and_suggests_push_only(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        push_results=[(1, "fatal: Connection reset by peer")])
        rc, out = self._run(repo, ["-m", "fail"])
        self.assertEqual(rc, 1)
        self.assertIn("--push-only", out)
        self.assertEqual(len(repo.pushes()), 1)

    def test_push_only_skips_sync_and_commit(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        push_results=[(0, "old..new  main -> main")])
        with mock.patch.object(publish, "PUB", self.pub), \
                mock.patch.object(publish, "sync") as sync, \
                mock.patch.object(publish, "run", side_effect=repo.run), \
                mock.patch.object(sys, "argv", ["publish.py", "--push-only"]), \
                contextlib.redirect_stdout(io.StringIO()):
            rc = publish.main()
        self.assertEqual(rc, 0)
        sync.assert_not_called()
        self.assertFalse(any(c[:2] == ["git", "add"] for c in repo.calls))
        self.assertFalse(any(c[:2] == ["git", "commit"] for c in repo.calls))
        self.assertEqual(len(repo.pushes()), 1)

    def test_push_only_no_pending_is_noop(self):
        repo = FakeRepo()
        rc, out = self._run(repo, ["--push-only"])
        self.assertEqual(rc, 0)
        self.assertIn("没有待推送", out)
        self.assertEqual(repo.pushes(), [])

    def test_auth_failure_is_not_retried(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        push_results=[(1, "fatal: Authentication failed")])
        rc, out = self._run(repo, ["-m", "auth", "--retries", "3"])
        self.assertEqual(rc, 1)
        self.assertEqual(len(repo.pushes()), 1)
        self.assertIn("--push-only", out)

    def test_transient_failure_retries_then_succeeds(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        push_results=[
                            (1, "fatal: Connection reset by peer"),
                            (0, "old..new  main -> main"),
                        ])
        rc, out = self._run(repo, ["-m", "retry", "--retries", "2"])
        self.assertEqual(rc, 0, out)
        self.assertEqual(len(repo.pushes()), 2)

    def test_dry_run_does_not_commit_or_push(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        porcelain=" M site/data.js")
        rc, out = self._run(repo, ["-m", "dry", "--dry-run"])
        self.assertEqual(rc, 0)
        self.assertIn("dry-run", out)
        self.assertFalse(any(c[:2] == ["git", "commit"] for c in repo.calls))
        self.assertEqual(repo.pushes(), [])

    def test_dry_run_restores_publish_index(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        porcelain=" M site/data.js")
        rc, out = self._run(repo, ["-m", "dry", "--dry-run"])
        self.assertEqual(rc, 0, out)
        self.assertTrue(any(c[:3] == ["git", "reset", "-q"] for c in repo.calls), repo.calls)
        self.assertTrue(any(c[:3] == ["git", "clean", "-qfd"] for c in repo.calls), repo.calls)
        self.assertEqual(repo.porcelain, "")
        self.assertIn('已复原', out)

    def test_dry_run_without_changes_keeps_repo_clean(self):
        repo = FakeRepo()
        rc, out = self._run(repo, ["-m", "dry", "--dry-run"])
        self.assertEqual(rc, 0)
        self.assertIn("没有需要提交的改动", out)
        self.assertFalse(any(c[:2] == ["git", "commit"] for c in repo.calls))
        self.assertEqual(repo.pushes(), [])

    def test_publish_reports_preexisting_dirty_repo(self):
        repo = FakeRepo(head="b" * 40, remote="a" * 40, ahead=True,
                        porcelain=" M old.txt",
                        push_results=[(0, "old..new  main -> main")])
        rc, out = self._run(repo, ["-m", "change"])
        self.assertEqual(rc, 0)
        self.assertIn("未提交文件", out)


if __name__ == "__main__":
    unittest.main()
