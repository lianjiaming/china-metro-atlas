# 本地线路编辑器（tools/gui）

> GUI 是独立小项目：版本线 `G001` 起（当前 `G006` / v0.6）、提交前缀 `gui:`、有自己的 CHANGELOG 和测试。
> **不占站点 `R0xx` 版本号，不写《网站修订记录》，不打站点 `R` 标签。**
> 用户向说明见 [`docs/guides/GUI使用说明.md`](../../docs/guides/GUI使用说明.md)。

## 1. 它是什么

给维护者用的**本机网页**：新建线网、改已有线路字段、加一条新线、撤销误操作、预览本地站点。标准库 HTTP 服务，只监听 `127.0.0.1`，前端是 `static/` 下的单页，不参与 `site/` 构建，也不会上线。

设计约束：

- **不直接改根目录飞书 CSV**：根 CSV 是只读快照，编辑写覆盖层；
- **保存与重建分离**：`仅保存` 只写数据/台账 + `validate_ids` + 本地 commit，不 build、不更新生成物；`保存并重建` 才跑 `build.py`/`check_site.py` 并生成 `site/`；
- **发布是显式动作**：普通写入只做本地 git commit、不 push；点「保存并发布 / 发布到 GitHub」才调用 `tools/publish.py`，只推发布仓库，不打站点 `R` 标签；存在待重建修改时发布会被拒绝（`pending-rebuild`）；
- **只读站点预览**：HTTP 服务额外托管仓库 `site/`，打开 `/site/index.html` 看当前生成物，不用 `file://`，不写文件、不列目录；
- **所有写操作先预检、再快照、再原子写入**；需要构建的（保存并重建/发布/重建）再跑 build/validate/check，失败回滚；仅保存只跑 validate；
- **写接口白名单**：没有通用 shell/文件读写接口。

## 2. 目录结构

```text
tools/gui/
├─ start.cmd           # 双击启动（切 UTF-8 代码页，再运行 app.py）
├─ app.py              # HTTP 服务、路由、token、静态资源、只读 /site/ 预览
├─ core.py             # 数据模型、文件分级、ID 规则、预检/写入/构建/提交/待重建
├─ test_core.py        # 标准库 unittest 回归测试（临时目录 + 临时 git 仓库）
├─ verify.py           # T0/T1 验证分层：--fast / --full / --changed
├─ smoke_http.py       # 临时仓库 + 测试 GUI + HTTP API 冒烟
├─ test_verify.py      # 验证工具自身的回归测试
├─ static/
│  ├─ index.html       # 单页结构（四页签 + 待重建横幅 + 撤销对话框）
│  ├─ style.css        # 独立样式，不引用 site/
│  └─ app.js           # 前端逻辑：预检、确认、错误卡片、站点入口、仅保存
├─ CHANGELOG.md        # G001 起（当前 G006）
└─ README.md
```

快照写到仓库根的 `revisions/gui/<操作ID>/`（本机，已被 `.gitignore` 忽略）；待重建标记写 `revisions/gui/pending.json`（本机、ignored，重启后仍在）；操作台账写 `data/GUI操作记录.csv`；数据基线写 `data/数据基线.json`；一键发布的日志写 `revisions/gui/publish.log`（本机，`.gitignore` 忽略）。

## 3. 运行

在仓库根目录：

```powershell
python -X utf8 tools/gui/app.py
```

也可以双击 `tools/gui/start.cmd`（切 UTF-8 代码页后运行 `app.py`）。默认打开 `http://127.0.0.1:8765`；端口被占用时会从 `--port` 起顺延最多 10 个端口。

| 参数 | 默认 | 作用 |
| --- | --- | --- |
| `--port` | `8765` | 起始端口；被占用则向后找 |
| `--root` | 按 `app.py` 位置推断仓库根 | 指定仓库根（测试时指向临时副本） |
| `--no-browser` | 关 | 不自动打开浏览器 |
| `--check` | 关 | 只跑健康检查并输出 JSON，然后退出；`red` 时返回 1 |

`--check` 会读源表、映射、台账，跑 `validate_ids.py`，再检查 git 漂移（结构文件 / 根 CSV / 参考表 / 生成物）。它不写文件、不构建。

## 4. 测试

完整的核心回归测试（标准库 `unittest`，在临时目录 + 临时 git 仓库里跑，**不碰真实仓库数据**）：

```powershell
python -X utf8 tools/gui/test_core.py
```

覆盖状态/健康、普通/S 线/支线新增、冲突与重名拦截、源表线路与本地新增线路改字段、撤销、无变化不提交、单位规范化、结构漂移阻止、源表手改吸收、生成物重建、移除本地新增、非 git 仓库拒绝写入等核心路径。G003 追加：仅保存不构建、待重建状态持久化与重建后清除、待重建时发布被拒、多值字段分隔符归一与 `/` 警告、操作说明/旧记录回填、撤销原因、高级模式 ID 预检、数据基线自动接受。G004 追加：显示名/曾用名覆盖、源表键与 slug 不变、改名冲突/未命中/空值拒绝、本地新增改名清理、撤销。G005 追加：新建线网写城市表/段表、重复城市码/三字码、城市码不一致、建网后加线、撤销建网、参考表脏阻止。G006 追加：改名判重按线网（跨线网同名放行）、同一线网内显示名/曾用名与源表名冲突拒绝、`build.py` 层同网重名拒绝 + 跨网通过、预检与 build 判重一致（parity）。`/site/` 托管属 HTTP 层，不在 `test_core.py` 里，由 `smoke_http.py` 在临时实例上覆盖。测试在 `.scratch/gui-tests/` 下建临时仓库（已被 `.gitignore` 忽略），不会改当前工作区。新增/修改写操作时，先在 `test_core.py` 补用例，再改 UI。

**耗时参考**：`test_core` 约 60s（47 项，每项复制临时仓库 + build/validate）；`verify --fast` 约 20s；`verify --full` 约 87s（含 `smoke_http`）。日常用 `--fast`/`--changed`，T1 全量在收尾跑一次。

**数据变了也要跑**：测试复制真实 `data/` 并断言 365/48 快照、用合成线网验证“线网不存在”的路径。新增/合并线网、改总数、改 `build.py` 生成物之后，旧断言会红——这是提醒同步常量/夹具，不是可以放着的红；`MAINTAINERS.md` 验证矩阵与发布前置条件已把 `verify.py --fast` 列进去。

日常自检（对真实仓库，只读）：

```powershell
python -X utf8 tools/gui/app.py --check
```

它只做健康检查 + `validate_ids.py` + git 漂移分类，不写文件、不构建；它是自检，**不是**完整回归测试。`--check` 在健康级别为 `red` 时返回 1。

### 4.1 验证分层（T0/T1/T2）

不要每次小改都跑“全量 + 浏览器 + 截图”。按改动类型分层：

| 层 | 何时 | 跑什么 | 预算 |
| --- | --- | --- | --- |
| **T0** | 每次小改 | `verify.py --fast`：`git diff --check`、py_compile、静态检查、`app.py --check`、`test_verify.py`、相关快速单测 | ≤2 分钟 |
| **T1** | 一个功能做完 | `verify.py --full`：T0 + 全量 `test_core.py` + `smoke_http.py`（临时克隆/HTTP） | ≤10 分钟 |
| **T2** | 发版/交付前 | T1 + 一次脚本化浏览器冒烟 + 1 张关键截图 + 发布 dry-run | ≤15 分钟 |

命令：

```powershell
# T0：日常改一行
python -X utf8 tools/gui/verify.py --fast

# 只跑和当前 git 改动相关的检查（文档只查 diff，core 才跑快速单测）
python -X utf8 tools/gui/verify.py --changed

# T1：功能完成
python -X utf8 tools/gui/verify.py --full

# 只调试 HTTP 冒烟（默认自动清理临时仓库）
python -X utf8 tools/gui/smoke_http.py
python -X utf8 tools/gui/smoke_http.py --keep
```

改动类型与层级：

| 改了什么 | 最低层 |
| --- | --- |
| 只有 `.md` / 文案 | T0 的 `git diff --check`，不跑测试 |
| `static/*` 纯样式/前端 | T0 静态检查 + `--check`；界面变化再 T2 一次截图 |
| `core.py/app.py` | T0 + FAST_TESTS；涉及保存/发布/基线/撤销再加 T1 |
| `data/`、`build.py`、`site/` | T1（临时克隆）或 T2；不能只看 `--changed` |
| 发版 / 真实发布 | T2 |

硬规则：

- **T0/T1 不启浏览器、不截图**；浏览器只在 T2 跑一次。
- T2 的浏览器检查用**一个脚本连续做多步**，返回 DOM 断言；截图只留 1 张关键图。
- **每个 bug/过程问题必须补一个回归测试**（`test_core.py` 或 `test_verify.py`），并**当天**写进 `docs/reference/开发经验_GUI_G001-G005.md`；人工冒烟不能替代测试和复盘。
- `verify.py` 的失败只打印该检查尾部日志；完整日志用 `--verbose`。
- 超过预算就停，先报告“卡在哪”，不要无限加冒烟。

`smoke_http.py` 覆盖：临时仓库 → 仅保存（生成物不变、pending）→ 待重建发布被拒 → 重建清 pending → `/site/` 预览/越界 404 → rename 预览/apply（显示名/aliases、slug 不变）；不碰真实 `data/`、`site/`。

浏览器 T2-lite 规则：不要在 agent 浏览器里点会触发 `window.confirm` 的保存按钮（ego/CDP 可能卡在原生对话框）；用 HTTP/API 完成动作，再打开页面断言 DOM/文本，失败才截图。一个测试实例、一次页面加载，不要重复截图。

## 5. 数据流

```text
全国地铁数据整理_数据表_表格.csv（只读快照）
        │
        ├─ data/新增线路.csv        （GUI 新增的线路）
        ├─ data/手工修订.csv        （已有线路的字段覆盖）
        ├─ data/线路改名.csv        （显示名/曾用名覆盖；源表名不变）
        └─ data/线路槽位.csv 等台账
        ↓
     build.py 合并 / 规范化
        ↓
site/data.js、data/线路数据_清洗版.csv、data/构建统计.json（生成物）
```

- GUI 读源表 + 覆盖层，合并出“当前有效值”；编辑只看有效值。
- 改已有线路：写 `手工修订.csv`；如果是本地新增线路，则直接改 `新增线路.csv`。
- 改名：写 `线路改名.csv`；`源表线路名称` 仍是映射键，`显示名称` 只改站点/GUI 展示，`uid`/`slug` 不变；源表名自动作为曾用名。显示名/曾用名**同一线网内唯一**，跨线网可以同名（如 `北京 / S1` 与 `温州 / S1号线` 都可显示为 `S1线`）；同一线网内的比较也包含未改名的源表名。
- 新增线路：写 `新增线路.csv` + `线路映射_DRAFT.csv` + `线路ID_6到7对照.csv` + `核对记录.csv` + 操作记录；槽位 `0`/`≥51`/`9xx` 再加 `线路槽位.csv`。
- 新建线网（G005）：写 `城市三字码.csv`（城市不存在时）+ `线网城市码段.csv` + 操作记录；只做单城市/单 primary 段，不 build（零线路不改站点），可撤销。
- **两种保存路径（G003）**：
  - `仅保存`：写覆盖层/台账 + 核对/操作记录 → `validate_ids.py` → 本地 commit；**不** build、不跑 `check_site.py`、不更新 `site/data.js`；写 `revisions/gui/pending.json`；
  - `保存并重建`：同上 + `build.py`/`validate_ids.py`/`check_site.py` → 生成物 + 本地 commit；成功后清除 `pending.json`。
- **数据基线**：新增线路、移除本地新增、重建会调用 `build.py --accept-baseline`，把本次汇总写进 `data/数据基线.json`；基线文件进快照与提交。改已有线路的保存并重建一般不碰基线；如果之前有待重建修改（例如先仅保存新增），这次全量构建会顺带接受基线。未构建的仅保存**不**接受基线，等重建时一次接受。
- **多值字段**：`所在城市`、`线路性质`、`线路特点`、`主要车辆制造商` 统一用全角逗号「，」连接（`MULTI_FIELDS` + `MULTI_SPLIT_RE`）；输入接受 `, ， 、 ; ； /` 并归一；`/` 只用于展示，不写进 CSV；预检对含 `/` 的输入给出提示，健康检查对含 `/` 的多值字段给出黄色提示。**例外（G006）**：`主要车辆制造商` 里的 `/` 是数据（制造商名/型号，如「马特拉/庞巴迪（VAL256）」），不拆分、不提示、不报黄（`SLASH_AS_DATA_FIELDS`）。
- **来源三项（修订说明 / 来源标题 / 来源 URL）是推荐填写**：可留空；空值（或只有明显笔误/讨论共识说明）按“本地快速修正”记，`核对记录.csv` 的 `manual / 已补录` 行仍会写，只是来源列留空。`tools/maintain.py` 的 `--note` / `--source-title` / `--source-url` 同样可选，verify 行兜底。
- 每次 `apply` 先预览拿 `planHash`，提交时校验 hash，防止“预览后数据又变了”。

## 6. HTTP 接口

只绑定 `127.0.0.1`。`GET` 只读；所有 `POST` 必须带启动时生成、注入页面的 `X-GUI-Token`，请求体为 JSON，上限 2 MB；写操作在进程内串行执行。

| 方法 | 路径 | 作用 |
| --- | --- | --- |
| GET | `/` | 单页（注入 token） |
| GET | `/static/app.js`、`/static/style.css` | 静态资源（白名单） |
| GET | `/site/`、`/site/<path>` | 只读托管仓库 `site/` 目录；默认 `index.html`；不写文件、不列目录，路径解析后越出 `site/` 返回 404 |
| GET | `/api/state` | 线路列表、元信息、健康、最近操作、快照、待重建信息（`meta.pendingRebuild`）、站点预览地址（`siteUrl`） |
| GET | `/api/line?net=&name=` | 单条线路详情（含源表名、显示名、曾用名、有效值、ID、核对记录） |
| GET | `/api/health` | 健康检查 |
| POST | `/api/preview` | `{action:"edit"\|"add"\|"add-network"\|"rename", payload}`：预检，返回变更/建议 ID/将写文件/`planHash`，不落盘 |
| POST | `/api/apply` | `{action:"edit"\|"add"\|"add-network"\|"rename", payload, planHash, skipBuild?}`：快照 → 写入 →（`skipBuild:true` 时只跑 validate + 写待重建 + 本地 commit）或（build/validate/check → 本地 commit）；`add-network` 只写参考表、不构建；失败回滚 |
| POST | `/api/pipeline` | 重建（build + validate + check + 接受基线）；生成物有变化时提交 `gui: 重建`；成功后清除待重建 |
| POST | `/api/baseline` | `build.py --accept-baseline`，更新数据基线 |
| POST | `/api/undo` | `{id, reason?}`：撤销最近一次操作；原因写入操作记录/快照/commit |
| POST | `/api/restore` | `{id}`：从指定快照恢复（二次确认） |
| POST | `/api/absorb-source` | 把根 CSV 的手改吸收为手工修订，并恢复源表 |
| POST | `/api/remove-local` | `{net, name}`：移除本地新增线路（自动接受基线并重建） |
| POST | `/api/health` | 重新做健康检查 |
| POST | `/api/publish` | 一键发布：校验前置条件后调用 `tools/publish.py`，同步/提交/推送发布仓库；返回结果与日志；失败 `ok:false`，不回滚已保存内容 |

错误统一返回 `{ok:false, error, details, code, log?}`；`409` 表示预览后数据变化（重新预检），`400` 为输入/规则错误。发布前置不满足时带具体 `code`，例如 `pending-rebuild`（有仅保存未重建的修改）、`dirty-publish`（工作区有未提交改动）；构建类失败用 `validation`（仅保存校验失败）或 `pipeline`（全量构建失败）。`/site/` 只接受 `GET`，`POST` 返回 405。

## 7. 文件分级

GUI 用五类管理“哪些能写、哪些只能读”。分类在 `core.classify_path()`，路径集合在 `core.py` 顶部：

| 类别 | 文件 | 规则 |
| --- | --- | --- |
| **只读快照** `source` | `全国地铁数据整理_数据表_表格.csv` | GUI 不写；手改会被检测，可“吸收为手工修订”后恢复 |
| **GUI 独占结构** `structural` | `data/手工修订.csv`、`data/新增线路.csv`、`data/线路改名.csv`、`data/核对记录.csv`、`data/GUI操作记录.csv`、`data/线路映射_DRAFT.csv`、`data/线路ID_6到7对照.csv`、`data/线路槽位.csv`、`data/数据基线.json` | 有未提交修改就阻止写入；只能按 GUI/快照恢复 |
| **参考表可手改** `reference` | `data/城市三字码.csv`、`data/线网城市码段.csv`、`data/线网补充.csv` | 可以手改；有未提交修改时，操作里可选“纳入提交”，否则先提交 |
| **生成物勿手改** `generated` | `site/data.js`、`data/线路数据_清洗版.csv`、`data/待核实清单.csv`、`data/构建统计.json`、`site/download/lines.csv`、`site/download/lines.json` | 不手改；过期/被改时“重建”覆盖 |
| **本地快照** `backup` | `revisions/gui/<操作ID>/`、`revisions/gui/pending.json` | 本机、`.gitignore` 忽略；不提交、不手改。`pending.json` 只表示“有仅保存未重建的修改” |

应用写操作前会做：

1. `require_git()`：必须是 git 工作树、不在 detached HEAD、没有 merge/rebase/revert 进行中、配置了 `user.name/email`；

启动时（页面加载 / 健康检查）和应用前还会做：

2. `git_status()` 分类检查：结构文件脏 → 拒绝；根 CSV 脏 → 提示吸收/恢复；参考表脏 → 需确认纳入；生成物脏 → 提示重建；
3. `validate_ids.py`：不过就拒绝写入。

## 8. 提交与回退约定

- 一次成功写入 = 一个操作 ID（`GUI-YYYYMMDD-HHMMSS-xxxx`）：
  1. `revisions/gui/<操作ID>/` 写前快照 + `manifest.json`（`note` 字段；撤销原因也存在这里）；
  2. `data/GUI操作记录.csv` 追加一行（列含 `说明`；仅保存时 `结果` 记 `待重建`）；
  3. 本地 commit：`gui: <动作> <线网> / <线路>（摘要） [<操作ID>]`；仅保存的提交正文多一行 `模式：仅保存（未重建）`；
  4. 快照默认保留最近 20 份。
- **只本地提交**：普通写入只本地提交，不 `push`、不打站点 `R` 标签、不写《网站修订记录》。发布是单独的 `/api/publish` 动作（复用 `tools/publish.py`），失败不回滚本地保存，可重试。
- **操作说明（G003）**：新操作把 `note` 写进操作记录和快照；记录没有填 `说明`（含旧 CSV 没有该列）时，从对应 `revisions/gui/<操作ID>/manifest.json` 的 `note` 回填，最近操作表按「说明 / 原因」展示。
- **撤销原因（G003）**：撤销对话框可填可选原因；原因写进新操作记录、新快照 `manifest.json` 和撤销 commit 说明。不填也能撤销。
- **数据基线（G003）**：新增/移除线路和重建会把 `data/数据基线.json` 纳入快照与提交，并自动调用 `build.py --accept-baseline`；改已有线路的保存并重建一般不改基线，但存在待重建修改时会顺带接受；仅保存不碰基线。
- 失败：`build.py` / `validate_ids.py` / `check_site.py` 任一步失败 → 用快照还原 → 重跑构建 → 报错。仅保存失败（validate 不过）同样用快照还原。
- 撤销：UI 只允许撤销最近一次；更早的用 `/api/restore`（`force`）或 `git revert`。恢复本身也会生成新操作 ID 和一次新提交。
- 不要在 GUI 外手改 `structural` 文件；不要 `git reset --hard` 处理 GUI 操作。

## 9. 一键发布（G002，G003 加待重建拦截）

- **入口**：线路库 / 新增线路页「保存并发布」（保存成功后继续发布）；维护页「发布到 GitHub」（只发布当前已提交内容，不保存新改动）。
- **实现**：复用 `tools/publish.py`，把主仓库 tracked 文件（跳过 `docs/`、`preview/`）同步到 `.scratch/publish` → commit → push `lianjiaming/china-metro-atlas` → GitHub Actions 部署 `site/`（约 20 秒后线上更新）。主仓库没有 remote，不推主仓库；不编站点 `R` 号、不写《网站修订记录》。
- **前置**（缺一项就报错，不自动处理）：tracked 工作区干净（`dirty-publish`）；**没有仅保存未重建的修改（`pending-rebuild`）**；`.scratch/publish/.git` 与 `tools/publish.py` 存在；发布仓库 remote/PAT 已配置。不自动初始化发布仓库，不猜 PAT。
- **日志**：`revisions/gui/publish.log`（本机，`.gitignore` 忽略）。
- **失败**：不回滚本地保存（数据、构建、本地 commit 已落地），修好 PAT / 网络后重试；GUI 不自动轮询 Actions。

## 10. 仅保存与待重建（G003）

- **入口**：「线路库」编辑器按钮排、「新增线路」按钮排各有 `仅保存` / `保存并重建` / `保存并发布`。
- **仅保存做什么**：写入覆盖层/台账 + 核对/操作记录 → `validate_ids.py` → 本地 commit；写 `revisions/gui/pending.json`。返回 `buildSkipped: true` 和 `pendingRebuild`。
- **仅保存不做什么**：不跑 `build.py`、不跑 `check_site.py`、不更新 `site/data.js` 等生成物、不接受数据基线。此期间打开的本地站点仍是旧数据。
- **待重建的表现**：
  - 健康徽章变黄，消息含“有仅保存未重建的修改”；
  - 所有页签顶部常驻黄色横幅，按钮「去维护页重建」；
  - 维护页「待重建」面板显示操作/时间/操作 ID/摘要；
  - 发布接口拒绝，`code: "pending-rebuild"`；
  - 状态写在 `revisions/gui/pending.json`，重启 GUI 后仍在。
- **怎么消除**：维护页「重建」跑通 build + validate + check，成功后自动删除 `pending.json`；顶部横幅的「去维护页重建」会跳到维护页（不直接执行）；保存并重建同样会跑完整构建并清除；重建失败则保留。
- **为什么**：连续改多条线时不必每条都等构建，最后重建一次；代价是中间状态站点数据落后，所以用横幅和发布拦截防止忘掉。

## 11. 本地站点预览（G003）

- HTTP 服务把仓库 `site/` 目录只读托管在 `/site/`；打开 `http://127.0.0.1:<端口>/site/index.html` 看当前生成物，**不再用 `file://`**（`file://` 下相对路径、`fetch` 和 `data.js` 行为不稳定）。
- GUI 内有 6 个入口：页头「打开本地站点」、线路库工具栏、编辑器按钮排、新增页按钮排、维护页重建旁、保存/重建结果卡。
- 响应带 `Cache-Control: no-store`，避免看到旧缓存；只允许 `GET`，`POST /site/*` 返回 405；路径解析后必须仍在 `site/` 下，越界或非文件返回 404；不列目录。
- `site/index.html` 不存在（还没重建）时，打开入口会 404；先到维护页重建。
- 预览只是看当前生成物，不等于发布；线上更新仍走 §9。

## 12. 分隔符与多值字段（G003）

- **数据规范**：`所在城市`、`线路性质`、`线路特点`、`主要车辆制造商` 是多值字段，统一用全角逗号「，」连接，逗号后不加空格，例如 `南京，马鞍山`。
- **输入**：GUI 接受 `,`、`，`、`、`、`;`、`；`、`/`，保存时统一成「，」。**`主要车辆制造商` 例外**：`/` 是制造商名/型号的一部分，不转换、不提示。输入含 `/` 时预检会提示“检测到 /：已转换为全角逗号；CSV 中不保存 /”。
- **展示**：GUI 内部把城市按 `" / "` 拼接显示（`formatCities()`），但**不写回 CSV**；`线路特点` 仍按标签展示。
- **手改 CSV**：只允许用 `,`、`，`、`、`、`;`、`；` 分隔，**不要写 `/`**。`build.py` 的 `SPLIT` 只识别这些分隔符，`南京 / 马鞍山` 会被当成一个城市。
- **旧数据**：不批量回写；含 `/` 的历史行会在健康检查里给黄色提示（`主要车辆制造商` 除外），按需在 GUI 里逐条保存即可归一。
- **站点显示**：把城市显示统一成「/」是站点版本 `R034`（只改 `site/app.js` 的展示），不在 G003；G003 只保证数据口径和 GUI 输入/展示。

## 13. 扩展点

| 想加什么 | 改哪里 |
| --- | --- |
| 新可编辑字段 | `core.py` 的 `EDITABLE_FIELDS`（必要时 `INTEGER_FIELDS` / `NUMERIC_FIELDS`、`normalize_value()`） |
| 新多值字段 | `core.py` 的 `MULTI_FIELDS`（归一逻辑在 `normalize_value()`，拆分正则为 `MULTI_SPLIT_RE`）；字段里的 `/` 是数据时加进 `SLASH_AS_DATA_FIELDS` |
| 新 ID 规则 | `Workspace.suggest_id()`；槽位台账类型在 `_default_ledger_type()`；高级模式校验在同一函数 |
| 新写操作 | `core.py` 加 `preview_*` / `apply_*`，再在 `app.py` 的 `do_POST` 白名单注册；前端加确认与错误展示 |
| 仅保存/待重建扩展 | `Workspace._set_pending()` / `_clear_pending()` / `pending_rebuild()`；`run_pipeline()` 成功时清除 |
| 新文件类别 | `STRUCTURAL_PATHS` / `REFERENCE_PATHS` / `GENERATED_PATHS` |
| 新页签/面板 | `static/index.html` 加 `section.view`，`app.js` 加切换与请求 |
| 新站点预览入口 | `static/index.html` 加 `class="site-link"` 的链接，`app.js` 的 `applySiteLinks()` 会统一取 `state.siteUrl` |
| 新校验 | `core._preflight()` / `health_check()`；站点校验仍由 `build.py`、`validate_ids.py`、`check_site.py` 负责 |

约定：新功能先加到 `preview` 再 `apply`，保持“预检 → 确认 → 快照 → 写入 → 构建 → 提交”的顺序；不绕过 `planHash`，不在普通保存里做 push/标签，发布只走 `/api/publish`。仅保存类操作必须用 `skipBuild` 显式标记，不要复制一套新的写盘路径。

## 14. 版本与文档

- 版本线：`G001`（2026-12-06 初版）、`G002`（2026-12-06 一键发布 + 来源推荐）、`G003`（2026-12-06 / v0.3 仅保存与待重建、站点预览、说明与撤销原因、ID 预检、数据基线、分隔符）、`G004`（2026-12-06 / v0.4 改名保 ID）、`G005`（2026-12-07 / v0.5 新建线网）、`G006`（2026-12-14 / v0.6 改名判重按线网）；每条记入 `CHANGELOG.md`。
- 提交前缀：`gui:`；涉及站点文件时另开站点 `R0xx`，不混在 GUI 提交里。站点城市显示统一是 `R034`，不属于 GUI 版本线。
- 相关文档：用户向 [GUI 使用说明](../../docs/guides/GUI使用说明.md)、后续规划 [线路编辑器后续规划](../../docs/planning/线路编辑器后续规划.md)、方案历史 [新增线路工具计划](../../docs/archive/新增线路工具计划_2026-12.md)、协作约定 [AI 协作约定](../../docs/reference/AI协作约定.md)、失败复盘 [GUI 开发经验](../../docs/reference/开发经验_GUI_G001-G005.md)。
