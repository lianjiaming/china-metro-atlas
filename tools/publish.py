# -*- coding: utf-8 -*-
"""一条命令发布站点到 GitHub Pages。

做的事：
  1. 把主仓库的 tracked 文件（除 docs/、preview/）同步到 .scratch/publish；
  2. 在发布仓库里 git add + commit（消息由 --message 指定）；
  3. git push 到 GitHub，触发 Actions 部署；
  4. push 后检查 ref，避免“退出码 1 但已经推上去”的假失败。

--dry-run 只同步并打印差异，结束时复原发布库（reset --hard + clean），
不会留下 staged 改动。

用法：
  python tools/publish.py -m "data: 新增 XX 线"
  python tools/publish.py -m "site: 修个样式" --dry-run
  python tools/publish.py --push-only   # 断网/切热点后补推，不重新同步
"""
import argparse
import os
import shutil
import subprocess
import sys
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUB = os.path.join(ROOT, '.scratch', 'publish')
SKIP = (
    'docs/', 'preview/', 'archive/', 'MAINTAINERS.md', 'site/CNAME',
    # 线路标识色：源表与提取/审阅工具仍留在本地，公开子集只带生成物 site/colors.js（R051）
    'data/线路标识色',
    'archive/color-',
    'tools/extract_line_colors.py',
    'tools/build_color_workbook.py',
    'tools/render_color_chart.py',
    'tools/test_render_color_chart.py',
    'tools/requirements-colors.txt',
    # 内部校对/旧 QA：公开来源页走生成物 site/sources.js，原始表不公开
    'data/数据校对.csv',
    'data/校对来源.csv',
    'data/待核实清单.csv',
    'data/核对记录.csv',
    'data/校对队列.csv',
    'data/archive/',
    'tools/verify_pilot.py',
    'tools/migrate_verify_v2.py',
)

# push 输出里的错误分类。顺序重要：认证/拒绝优先，避免被当成网络抖动重试。
AUTH_MARKERS = (
    'authentication failed',
    'permission denied',
    'repository not found',
    'invalid username or password',
    'access denied',
    'http 403',
    ' 403',
)
REJECT_MARKERS = (
    'non-fast-forward',
    'fetch first',
    'remote rejected',
    'failed to push some refs',
)
TRANSIENT_MARKERS = (
    'connection reset',
    'connection was reset',
    'connection aborted',
    'failed to connect',
    'could not resolve host',
    'timed out',
    'timeout',
    'rpc failed',
    'recv failure',
    'early eof',
    'unexpected disconnect',
    'http 500',
    'http 502',
    'http 503',
    'http 504',
)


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


def _git(args, cwd=PUB):
    return run(['git'] + args, cwd=cwd, check=False)


def _short_head():
    rc, out = _git(['rev-parse', '--short', 'HEAD'])
    return out.strip() if rc == 0 and out.strip() else '未知'


def _porcelain():
    """发布库索引/工作区的未提交改动（每行一个文件）。"""
    rc, out = _git(['status', '--porcelain'])
    return out.strip() if rc == 0 else ''


def _restore_publish():
    """把发布库恢复到 HEAD。

    dry-run 只该观察；但 sync + git add 会留下 staged/工作区改动，下次
    容易误判成“上次发布中断”。复原是安全的：发布库内容可由主仓库重建。
    返回复原后状态是否干净。
    """
    rc, _ = _git(['rev-parse', '--verify', 'HEAD'])
    if rc != 0:
        return True
    _git(['reset', '-q', '--hard'])
    _git(['clean', '-qfd'])
    return not _porcelain()


def _ref_state():
    """返回 (是否已同步, 原因)。

    不用 push 的退出码判断：Git Bash/PowerShell 下可能已经推上去，但
    sh.exe 的管道噪声让进程返回 1。以本地 HEAD 和 origin/main 是否
    一致、以及 status 里是否还有 ahead 为准。
    """
    rc_head, head = _git(['rev-parse', 'HEAD'])
    rc_remote, remote = _git(['rev-parse', 'origin/main'])
    rc_status, status = _git(['status', '-sb'])
    head = head.strip()
    remote = remote.strip()
    status = status.strip()
    if rc_head != 0 or rc_remote != 0 or rc_status != 0 or not head or not remote:
        return False, '无法读取发布库 HEAD / origin/main'
    if head != remote:
        return False, f'HEAD {head[:8]} 与 origin/main {remote[:8]} 不一致'
    if any(mark in status for mark in ('[ahead', '[behind', '[diverged')):
        return False, '发布库仍有未同步的提交'
    return True, ''


def _classify_push_error(out):
    low = out.lower()
    if any(marker in low for marker in AUTH_MARKERS):
        return 'auth'
    if any(marker in low for marker in REJECT_MARKERS):
        return 'reject'
    if any(marker in low for marker in TRANSIENT_MARKERS):
        return 'transient'
    return 'other'


def _print_push_failure(reason):
    print(f'推送未完成：{reason}')
    print(f'本地发布提交：{_short_head()}（未丢失）')
    print('切换网络后执行：')
    print('  python -X utf8 tools/publish.py --push-only')
    print('不要重新同步或重建发布库。')


def push(retries=1):
    """推送并确认 ref。只有失败时才重试/等待。"""
    attempts = max(1, int(retries))
    for attempt in range(1, attempts + 1):
        rc, out = run(['git', 'push', '--porcelain', 'origin', 'main'],
                      cwd=PUB, check=False)
        tail = [line for line in out.splitlines() if line.strip()][-4:]
        if tail:
            print('\n'.join(tail))

        ok, reason = _ref_state()
        if ok:
            if rc != 0:
                print('注意：push 退出码非 0，但远端 ref 已更新；按成功处理。')
            print(f'已推送：{_short_head()}')
            return 0

        kind = _classify_push_error(out)
        if kind in ('auth', 'reject') or rc == 0:
            _print_push_failure(reason)
            return 1

        if kind == 'transient' and attempt < attempts:
            wait = 2 * attempt
            print(f'推送失败（网络层），{wait}s 后重试（{attempt}/{attempts}）…')
            time.sleep(wait)
            continue

        _print_push_failure(reason)
        return 1
    return 1


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('-m', '--message', help='提交信息（正常发布必填）')
    ap.add_argument('--dry-run', action='store_true', help='只同步和显示，不提交不推送')
    ap.add_argument('--allow-empty', action='store_true', help='保留旧参数；无实际作用')
    ap.add_argument('--push-only', action='store_true',
                    help='重试发布优先用它；只补推待推送提交，不重新同步/提交')
    ap.add_argument('--retries', type=int, default=1,
                    help='push 失败后的重试次数；默认 1（不自动重试），只在失败时等待')
    args = ap.parse_args()

    if args.push_only and args.dry_run:
        ap.error('--push-only 与 --dry-run 不能同时使用')
    if args.push_only and args.message:
        ap.error('--push-only 不需要 -m/--message')

    if not os.path.isdir(os.path.join(PUB, '.git')):
        print(f'发布目录未配置：{os.path.join(PUB, ".git")} 不存在')
        return 1

    if args.push_only:
        ok, reason = _ref_state()
        if ok:
            print('发布库已经同步，没有待推送提交。')
            return 0
        if 'HEAD' not in reason and '未同步' not in reason:
            print(f'继续推送：{reason}')
        return push(args.retries)

    if not args.message:
        ap.error('正常发布需要 -m/--message')

    dirty = _porcelain()
    if dirty:
        print(f'发布库有 {len(dirty.splitlines())} 个未提交文件，将随本次发布一并提交。')

    n = sync()
    print(f'同步 {n} 个文件到 .scratch/publish')

    run(['git', 'add', '-A'], cwd=PUB)
    status = run(['git', 'status', '--porcelain'], cwd=PUB)[1].strip()
    if status:
        if args.dry_run:
            print(status)
            if _restore_publish():
                print('dry-run：发布库已复原，没有提交、没有推送。')
            else:
                print('dry-run：没有提交、没有推送；复原后发布库仍不干净，请手动检查 git status。')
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

    return push(args.retries)


if __name__ == '__main__':
    sys.exit(main())
