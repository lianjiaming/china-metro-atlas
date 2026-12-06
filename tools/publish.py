# -*- coding: utf-8 -*-
"""一条命令发布站点到 GitHub Pages。

做的事：
  1. 把主仓库的 tracked 文件（除 docs/、preview/）同步到 .scratch/publish；
  2. 在发布仓库里 git add + commit（消息由 --message 指定）；
  3. git push 到 GitHub，触发 Actions 部署。

用法：
  python tools/publish.py -m "data: 新增 XX 线"
  python tools/publish.py -m "site: 修个样式" --dry-run
"""
import argparse
import os
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, '.scratch', 'publish')
SKIP = ('docs/', 'preview/')


def run(cmd, cwd, check=True):
    p = subprocess.run(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    out = p.stdout.decode('utf-8', 'replace')
    if check and p.returncode != 0:
        print(out)
        raise SystemExit(f'命令失败（{p.returncode}）：{" ".join(cmd)}')
    return p.returncode, out


def sync():
    os.makedirs(PUB, exist_ok=True)
    for name in os.listdir(PUB):
        if name == '.git':
            continue
        p = os.path.join(PUB, name)
        shutil.rmtree(p) if os.path.isdir(p) else os.remove(p)

    raw = subprocess.check_output(['git', 'ls-files', '-z'], cwd=ROOT)
    files = [f for f in raw.decode('utf-8').split('\0') if f]
    n = 0
    for rel in files:
        if rel.startswith(SKIP):
            continue
        src = os.path.join(ROOT, rel)
        dst = os.path.join(PUB, rel)
        os.makedirs(os.path.dirname(dst) or PUB, exist_ok=True)
        shutil.copy2(src, dst)
        n += 1

    os.makedirs(os.path.join(PUB, 'docs'), exist_ok=True)
    open(os.path.join(PUB, 'docs', '.gitkeep'), 'w').close()
    return n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-m', '--message', required=True, help='提交信息')
    ap.add_argument('--dry-run', action='store_true', help='只同步和显示，不提交不推送')
    ap.add_argument('--allow-empty', action='store_true', help='没有改动时也继续')
    args = ap.parse_args()

    n = sync()
    print(f'同步 {n} 个文件到 .scratch/publish')

    run(['git', 'add', '-A'], cwd=PUB)
    status = run(['git', 'status', '--porcelain'], cwd=PUB)[1].strip()
    if status:
        if args.dry_run:
            print(status)
            print('dry-run：没有提交、没有推送。')
            return 0
        run(['git', 'commit', '-q', '-m', args.message], cwd=PUB)
        print('已提交：' + args.message)
    else:
        print('没有需要提交的改动。')
        if args.dry_run:
            print('dry-run：没有提交、没有推送。')
            return 0
        # 上一次 push 失败时，本地发布库会留下未推送的提交；
        # 不能因为“没有新改动”就直接返回，否则重试永远不会 push。
        print('检查本地是否有待推送的发布提交…')

    rc, out = run(['git', 'push', 'origin', 'main'], cwd=PUB, check=False)
    tail = [l for l in out.splitlines() if l.strip()][-3:]
    print('\n'.join(tail))
    if rc != 0 or 'remote rejected' in out or 'failed to push' in out:
        print('推送失败；如果是认证问题，见 docs/guides/部署指南.md §11。')
        return 1
    print('已推送；GitHub Actions 约 20 秒后完成部署。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
