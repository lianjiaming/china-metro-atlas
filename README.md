# 城市轨脉 · 中国城市轨道交通数据图谱

> 一个个人整理的中国城市轨道交通线路数据库，网站只是它的界面。
>
> 线上：<https://metro.jimmylianqwq.top/>
>
> 当前版本：v1.5.1（2026-12-26）

## 这是什么

城市轨脉收录中国城市轨道交通的线路级数据：线路、线网、城市、里程、车站、编组、最高运营时速、自动化等级、PIDS、线路性质和特点。

它不是官方统计，也不代表任何运营方或政府口径。数据来自公开资料、运营方公告、招标/新闻稿、百科与作者整理，字段有空缺，也有已知错误。每条线路标注信源等级与来源列表；信源等级按该线路主来源的最高有效等级取定，只表示来源类型，不保证数值一定正确。

## 网站上有什么

- **概览**：线网规模、信源等级分布、编组构成、GoA 分布、时速分布、性质分布、里程×车站散点；
- **线网**：按线网浏览线路，点卡片筛选；
- **线路库**：搜索、线网/省市/性质/自动化/时速/特点筛选、表格排序、线路详情、勾选导出；表格不显示信源等级，点进线路详情可看信源块与字段级来源；
- **来源**：公开来源页（`#/sources`），列出全部 658 条来源的 GB/T 7714-2015 引文（标题与 URL 可点）与信源等级，并标记未被引用的来源；
- **线路色卡**：全部线路的标识色，按线网分组，点线路查看详情；悬停可看 PANTONE/CMYK 与置信度；颜色尚未逐条人工校对，仅供参考；
- **数据说明**：字段字典、收录范围、统计口径、字段来源、信源等级与公开来源页说明；
- **关于我们 / 致谢 / 联系我们 / 版权与使用 / 站点地图**：页脚有入口；
- **页面底部**：线路 CSV / JSON 与颜色 CSV / JSON 独立下载；不含旧版状态/完整度类字段，提供行级信源等级、来源列表与字段级来源。

当前快照：**367 条线路 / 48 个线网 / 61 座城市**；运营里程约 1.3 万 km，车站约 8,000 座，配属列车约 1.5 万列。合计为线路口径简单相加，共线、贯通和换乘站会重复计入，不能和任何官方“总里程”直接比较。367 条线路都有主来源；公开来源共 658 条（A 316 / B 214 / C 119 / D 3 / 平台参考 6），其中 24 条暂未被引用。

## 数据可靠吗

- 已做规则筛查和逐条外部来源核对，但**不保证全部准确**；
- 每条线路都标注信源等级与来源列表，并保留字段级来源；信源等级高不等于每个字段都可靠；
- 旧版状态/完整度类字段已停止公开，公开数据与下载改为信源等级、来源列表与字段级来源；
- 少数线路的自动化等级、制造商等字段暂缺，欢迎补充；
- 里程、配车等字段存在口径差异，站内会保留备注和字段级来源说明；
- 港澳台数据可能不完整，欢迎纠错；
- 线路配色已上站：367 条线路都有标识色，其中 348 条已核对，19 条为网络补齐、待官方确认（色卡页带 * 标记）。

发现错误请按 [联系我们](联系我们.md) 的方式，附上线路、字段、现值和来源。

## 谁在维护

个人项目，作者自己维护；不是商业产品，也没有客服 SLA。数据、文字和授权边界见 [版权与使用](版权与使用.md)。

## 版本历史

读者向版本历史在 [CHANGELOG.md](CHANGELOG.md)。这里只写读者能感知的变化，不写内部开发标签。

## 想 fork / 自部署

可以，但这是一个**带数据管线的静态站**，不是 clone 下来双击就能改完的纯 HTML。

fork 与本地部署按文末「许可」一节执行（代码为 PolyForm Noncommercial 1.0.0，非商业）；公开部署前请替换 `data/` 或取得作者许可。

### 最小步骤

1. 安装 Python 3.10+，运行 `pip install -r requirements.txt`（pandas；Pillow 只给 `tools/render_og.py` 用）；
2. 在仓库根目录运行 `python -X utf8 build.py` 生成 `site/data.js`、下载文件和 sitemap；
3. 直接双击 `site/index.html` 预览；或起任意静态文件服务器；
4. 推送到自己的 GitHub 仓库；首次 fork 需在 Actions 页点“I understand my workflows, go ahead and enable them”，再到 Settings → Pages 选择 GitHub Actions；
5. 如果默认分支不叫 `main`，改 `.github/workflows/pages.yml` 的 `branches`；
6. `.github/workflows/pages.yml` 只上传 `site/`，不会替你运行构建，所以**推之前先本地 build 并提交生成物**。

### 改品牌和域名

至少同步这些位置：

- `site/index.html`：`<title>`、meta description、`og:title`、`og:site_name`、`og:url`、`og:image`、canonical、顶栏品牌；
- `site/404.html`：标题和 description；
- `build.py`：`SITE_URL`（sitemap 用）；
- `tools/render_og.py`：OG 图的站名/副标题/统计（可选）；`site/og-image.png` 由它生成；
- `site/sitemap.xml`：由 `build.py` 重新生成，不要手改；
- `联系我们.md`：作者个人邮箱/QQ，fork 请替换；
- GitHub Pages 的自定义域名设置（fork 不继承该设置；本地 `site/CNAME` 只是作者域名备份，公开仓库不会带它）；
- 重新运行 `build.py`，再推 `site/`。

### 不要直接搬的东西

- `tools/publish.py` 是作者自己的部署工具，目标是作者的发布仓库；fork 请用自己的 GitHub Pages 流程，不要直接运行它；
- `docs/` 和 `MAINTAINERS.md` 是内部维护资料，**不会**出现在公开仓库；
- `data/` 里包含作者整理的源数据，复用前先读 [版权与使用](版权与使用.md)；**代码 fork ≠ 数据授权**，公开部署时自带这些数据可能构成二次分发，请先替换 `data/` 或取得作者许可；
- 代码采用 **PolyForm Noncommercial 1.0.0**（非商业，不是 OSI 开源）：允许非商业 fork、本地搭建与非商业部署，须保留许可与署名；商业使用需授权。数据与文字另见 [版权与使用](版权与使用.md)，许可文本见 [LICENSE](LICENSE)。

### 目录（公开部分）

```text
site/                 # 静态站点（index.html / app.js / style.css / data.js / colors.js /
                      #   sources.js / content.js / quotes.js / download/ / sitemap.xml /
                      #   robots.txt / og-image.png）
data/                 # 构建输入与数据表（含线路标识色等；内部校对表与旧 QA 表不随公开子集发布）
content/               # hero.md / 数据说明.md / 页面说明.md / 致谢.md / 线路性质分类流程.png
关于我们.md / 联系我们.md / 版权与使用.md
build.py              # 数据构建
build_content.py      # 文字构建
tools/render_og.py    # 重做分享图（Windows 字体，可选）
CHANGELOG.md          # 读者版本历史
.github/workflows/    # GitHub Pages 部署
```

## 反爬声明 / 给自动化访问者

- 本站**不欢迎任何自动爬取（包括 AI 爬虫）**，也**不希望被搜索引擎收录或搜出**；全站规则见 [`site/robots.txt`](site/robots.txt)（`User-agent: *` 与 `Disallow: /`）。这只是站点的声明，静态站无法技术阻止不遵守约定的爬虫。
- 本站可以被了解，本地搭建也欢迎参考公开文件，但请不要自动抓取站内内容。
- 以下是给人工查阅与本地搭建参考的说明：这是静态站点，没有后端 API；线路全量结构化数据在 `site/download/lines.csv` / `lines.json`；颜色是独立数据集，在 `site/download/colors.csv` / `colors.json`；
- 下载的线路 CSV 含「信源等级」「信源」列，JSON / `data.js` 含 `sourceGrade`、`sources`、`sourceFields`；颜色 CSV/JSON 含标识色、副色、PANTONE、CMYK、置信度等字段，颜色尚未逐条人工校对；来源引文按 GB/T 7714-2015 展示（含责任者、发布者、文献类型、发布日期等元数据），标题、URL、等级与被引用情况见站内 `#/sources`，字段含义看站内 `#/data` 页；
- 页面筛选是浏览器端逻辑，URL 参数可以复现部分筛选；不确定时以 CSV/JSON 为准。

## 许可

- 代码：PolyForm Noncommercial 1.0.0（非商业，不是 OSI 开源；全文见 [LICENSE](LICENSE)）；
- 文字：CC BY-NC-SA 4.0；
- 事实性数据（含线路配色）：可免费使用；原创/较难获取数据（PIDS、线路性质、特点等）有额外限制；
- 第三方内容按原作者许可。

完整条款以 [版权与使用](版权与使用.md) 为准。引用本网站时请注明来源。
