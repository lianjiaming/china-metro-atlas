/* 城市轨脉 · 前端逻辑（无依赖） */
(function () {
  'use strict';

  // 数据说明页的 sec/dq 深链由我们自己滚动，交给浏览器恢复会覆盖落点
  if ('scrollRestoration' in history) history.scrollRestoration = 'manual';

  const M = window.METRO;
  if (!M) return;
  const fullL = M.lines;
  const onlyMainland = new URLSearchParams(location.search).get('mainland') === '1';
  const L = onlyMainland ? fullL.filter(l => l.region !== '港澳台') : fullL;
  const LINE_COLORS = window.LINE_COLORS || {};
  const COLOR_ROWS = window.COLOR_ROWS || [];
  function lineColorOf(l) { return LINE_COLORS[l.net + '|' + l.name] || null; }
  // 色卡行按 slug 建一次索引：详情弹窗的「颜色」行从这里取 PANTONE/CMYK/副色。
  // COLOR_ROWS 在上面对缺失的 colors.js 已做兜底，这里再建一层按 slug 的映射。
  const COLOR_BY_SLUG = {};
  COLOR_ROWS.forEach(r => { COLOR_BY_SLUG[r.slug] = r; });
  const CITY_PROVINCE = M.meta.cityProvince || {};
  const OVERSEAS_PROVINCES = new Set(['香港', '澳门', '台湾']);
  const PROVINCE_ORDER = (M.meta.provinceOrder || []).filter(p => !onlyMainland || !OVERSEAS_PROVINCES.has(p));
  let meta = M.meta;

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.prototype.slice.call(r.querySelectorAll(s));
  const nf = new Intl.NumberFormat('zh-CN');
  const fmt = v => (v == null || v === '' ? '—' : nf.format(v));
  // 首页汇总只用约数：里程、配属按“万”保留 1 位；车站取整到百位
  const fmtWan = v => (v == null ? '—' : '约 ' + nf.format(Math.round(v / 1000) / 10) + ' 万');
  const fmtHundred = v => (v == null ? '—' : '约 ' + nf.format(Math.round(v / 100) * 100));
  // 线网级配属量级：≥1000 取整到百位加“+”，100–999 取整到十位加“+”，100 本身显示 100
  function approxTrains(n) {
    if (n == null) return '—';
    if (n < 100) return nf.format(n);
    if (n === 100) return '100';
    if (n < 1000) return nf.format(Math.floor(n / 10) * 10) + '+';
    return nf.format(Math.floor(n / 100) * 100) + '+';
  }
  const f2 = v => (v == null ? '—' : (Math.round(v * 100) / 100).toFixed(2));
  const sum = (arr, f) => arr.reduce((s, x) => s + (f(x) || 0), 0);

  if (onlyMainland) {
    const nets = new Set(L.map(l => l.net));
    const cities = new Set();
    L.forEach(l => (l.cities || []).forEach(c => cities.add(c)));
    const shared = {};
    Object.keys(M.meta.netSharedTrains || {}).forEach(k => {
      if (nets.has(k)) shared[k] = M.meta.netSharedTrains[k];
    });
    meta = Object.assign({}, M.meta, {
      total: L.length,
      netCount: nets.size,
      cityCount: cities.size,
      length: Math.round(sum(L, l => l.length) * 10) / 10,
      stations: sum(L, l => l.stations),
      trains: sum(L, l => l.trains) + sum(L, l => l.trainsOwn) + sum(Object.values(shared), x => x),
      netSharedTrains: shared,
      goa4: L.filter(l => l.goa === 'GoA4').length,
      goa3: L.filter(l => l.goa === 'GoA3').length,
      goaNA: L.filter(l => l.goaNA).length,
      review1: L.filter(l => l.review === 1).length,
      review2: L.filter(l => l.review === 2).length,
      confA: L.filter(l => l.conf === 'A').length,
      confB: L.filter(l => l.conf === 'B').length,
      confC: L.filter(l => l.conf === 'C').length,
      verified: L.filter(l => l.verified).length,
      verifiedFlags: sum(L, l => (l.flags || []).filter(f => f.v).length),
    });
  }
  // R034：多城市统一用 " / " 展示；数据里的 city/cities 不改
  const cityText = l => {
    const parts = Array.isArray(l && l.cities) ? l.cities.filter(Boolean) : [];
    if (parts.length) return parts.join(' / ');
    return (l && l.city) || '—';
  };
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const KIND_ORDER = ['干线', '市郊（域）线', '快线', '准快线', '加密线', '区域线', '环线', '半环线', '切向线', '外围线', '功能线'];
  const KIND_COLOR = {
    '干线': 'var(--k-gan)', '市郊（域）线': 'var(--k-jiao)', '快线': 'var(--k-kuai)', '准快线': 'var(--k-zhun)',
    '加密线': 'var(--k-jiami)', '区域线': 'var(--k-quyu)', '环线': 'var(--k-huan)', '半环线': 'var(--k-ban)',
    '切向线': 'var(--k-qie)', '外围线': 'var(--k-wai)', '功能线': 'var(--k-gong)'
  };
  const kindColor = k => KIND_COLOR[k] || 'var(--dim)';
  const goaLabel = l => (l.goaNA || l.goa === '/') ? '不适用' : (l.goa || '—');
  const FLAG_LABEL = {
    miss_length: '缺里程', miss_stations: '缺车站', miss_trains: '缺配车', miss_cars: '缺编组',
    miss_speed: '缺时速', miss_maker: '缺厂商', miss_kind: '缺性质', miss_pids: '缺PIDS',
    miss_goa: '缺GoA', trains_shared: '配车共用', uncertain: '备注存疑', weak_source: '二手来源', kind_speed: '性质冲突',
    spacing_abs: '站距极端', spacing_peer: '站距离群', manual: '人工补录'
  };
  // 时速 6 档：键写进 URL，标签给图和筛选看
  const SPEED_BUCKETS = [
    { key: '0-80', label: '≤80', min: null, max: 80 },
    { key: '81-100', label: '81–100', min: 81, max: 100 },
    { key: '101-120', label: '101–120', min: 101, max: 120 },
    { key: '121-140', label: '121–140', min: 121, max: 140 },
    { key: '141-160', label: '141–160', min: 141, max: 160 },
    { key: '161+', label: '>160', min: 161, max: null }
  ];
  function inSpeed(l, key) {
    const b = SPEED_BUCKETS.find(x => x.key === key);
    if (!b || l.speed == null) return false;
    return (b.min == null || l.speed >= b.min) && (b.max == null || l.speed <= b.max);
  }
  // 旧链接兼容：100 / 120 / 140+ 落到包含它的新区间
  function normalizeSpeedKey(v) {
    return ({ '100': '81-100', '120': '101-120', '140+': '141-160' })[v] || v;
  }
  // 编组圆环按节数配色；同节数不同车型共用颜色，靠图例区分
  const CAR_COLORS = {
    1: 'var(--c-1)', 2: 'var(--c-2)', 3: 'var(--c-3)', 4: 'var(--c-4)',
    5: 'var(--c-5)', 6: 'var(--c-6)', 7: 'var(--c-7)', 8: 'var(--c-8)'
  };
  const carColor = n => CAR_COLORS[n] || 'var(--dim)';
  // L11：时速 80 偏黄、160 偏绿，中间渐变；缺值不染色（纸底上压低明度保证可读）
  function speedColor(s) {
    if (s == null) return '';
    const t = Math.max(0, Math.min(1, (s - 80) / 80));
    return `hsl(${Math.round(45 + t * 105)} 52% 30%)`;
  }

  // 编组键解析：市域前缀 + 节数 + 车型/变体。
  // C 与非市域 C 必须由 regional + family 两个字段区分，不靠字符串包含判断。
  function parseCarKey(key) {
    const s = String(key || '');
    const regional = s.startsWith('市域');
    const core = regional ? s.slice(2) : s;
    const m = core.match(/^(\d+)(.*)$/);
    let family = null;
    if (m) {
      const suffix = m[2];
      const upper = suffix.toUpperCase();
      if (suffix === '准B') family = 'B';
      else if (upper === 'AS') family = 'As';
      else if (upper === 'AH') family = 'AH';
      else if ('ABCDL'.includes(upper)) family = upper;
      else if (suffix === '节') family = '节';
      else family = suffix || null;
    }
    return { regional, family, core };
  }

  function matchCars(l, query) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return true;
    const qRegional = q.startsWith('市域');
    const qCore = qRegional ? q.slice(2) : q;
    const keys = l.carsKeys || [];
    for (let i = 0; i < keys.length; i++) {
      const key = String(keys[i] || '');
      const meta = parseCarKey(key);
      const lower = key.toLowerCase();
      const core = meta.regional ? lower.slice(2) : lower;
      const isC = meta.family === 'C';
      // C 车与市域 C 是两种东西：市域边界必须完全一致
      if (isC && meta.regional !== qRegional) continue;
      // 非 C 车型：不带“市域”时市域/非市域都算；带“市域”时只算市域
      if (!isC && qRegional && !meta.regional) continue;
      if (core.includes(qCore)) return true;
    }
    // 原始写法兜底：准B、带斜杠的混跑写法（如 6准B、市域4/8C）
    if (q.includes('准b') || q.includes('/')) {
      const raw = String(l.cars || '').toLowerCase();
      const rawRegional = raw.startsWith('市域');
      const rawCore = rawRegional ? raw.slice(2) : raw;
      const rawIsC = rawCore.includes('c');
      if (rawIsC) {
        if (rawRegional !== qRegional) return false;
      } else if (qRegional && !rawRegional) {
        return false;
      }
      if (rawCore.includes(qCore)) return true;
    }
    return false;
  }

  // L4：站距上下界。空 = 不限；非法/负数/下界>上界 -> error，过滤不生效。
  function parseSpacingBound(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { value: null, invalid: false };
    const n = Number(s);
    if (!Number.isFinite(n) || n < 0) return { value: null, invalid: true };
    return { value: n, invalid: false };
  }
  function spacingBounds() {
    const a = parseSpacingBound(state.spacingMin);
    const b = parseSpacingBound(state.spacingMax);
    let error = '';
    if (a.invalid) error = '站距下界需为 ≥ 0 的数字';
    else if (b.invalid) error = '站距上界需为 ≥ 0 的数字';
    else if (a.value != null && b.value != null && a.value > b.value) error = '下界不能大于上界';
    return { min: a.value, max: b.value, error, active: !error && (a.value != null || b.value != null) };
  }

  /* ---------- 汇总 ---------- */
  const byNet = {};
  L.forEach(l => { (byNet[l.net] = byNet[l.net] || []).push(l); });
  const nets = Object.keys(byNet).map(name => {
    const ls = byNet[name];
    const kindStats = {};
    ls.forEach(l => {
      const k = l.kindMain || '未注明';
      const s = kindStats[k] || (kindStats[k] = { count: 0, length: 0 });
      s.count++;
      if (l.length != null) s.length += l.length;
    });
    return {
      name, count: ls.length,
      length: sum(ls, l => l.length), stations: sum(ls, l => l.stations),
      trains: sum(ls, l => l.trains) + sum(ls, l => l.trainsOwn) + ((meta.netSharedTrains || {})[name] || 0),
      sharedTrains: (meta.netSharedTrains || {})[name] || 0,
      goa4: ls.filter(l => l.goa === 'GoA4').length,
      cities: Array.from(new Set(ls.reduce((a, l) => a.concat(l.cities), []))),
      kindStats, lines: ls
    };
  }).sort((a, b) => b.length - a.length);

  const state = {
    view: 'overview', q: '', nets: [], kinds: [], goas: [], speeds: [], cars: '',
    carGroups: [], tags: [], pids: [], cities: [], makers: [], spacingMin: '', spacingMax: '', kMain: '', sort: 'net', dir: 1, dq: false, sec: ''
  };
  // 进入线路库时先清空旧筛选，再套用本次点击带来的条件
  function emptyFilters() {
    return { q: '', nets: [], kinds: [], goas: [], speeds: [], cars: '', carGroups: [], tags: [], pids: [], cities: [], makers: [], spacingMin: '', spacingMax: '', kMain: '' };
  }
  function applyFilters(patch) {
    const p = Object.assign({}, patch);
    if ('net' in p) { p.nets = p.net ? [p.net] : []; delete p.net; }
    if ('kind' in p) { p.kinds = p.kind ? [p.kind] : []; delete p.kind; }
    // 主标签（市区线部分）是单独维度：柱状图/线网卡按主标签统计，点击也按主标签筛；
    // 「性质」多选仍是“含该标签”，两者不要混。
    if ('kindMain' in p) { p.kMain = p.kindMain || ''; delete p.kindMain; }
    if ('goa' in p) { p.goas = p.goa ? [p.goa] : []; delete p.goa; }
    if ('speed' in p) { p.speeds = p.speed ? [p.speed] : []; delete p.speed; }
    if ('tag' in p) { p.tags = p.tag ? [p.tag] : []; delete p.tag; }
    Object.assign(state, emptyFilters(), p);
    setView('lines', true);
  }
  let openSlug = null;
  let lastFocus = null;
  const selected = new Set();

  /* ---------- 工具 ---------- */
  function el(html) {
    const t = document.createElement('template');
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
  }
  function pct(a, b) { return b ? (a / b * 100).toFixed(1) : '0'; }

  // 把“全国有哪些 GoA4 线路”这类提问洗成关键词：GoA4
  const QUESTION_WORDS = /请问|帮我|帮忙|麻烦|我想知道|告诉我|查一下|查询|查查|列出|列一下|显示|筛选|全国|国内|中国|范围内|所有|全部|有哪些|哪些|哪几条|哪条|什么|多少条|多少|几条|有几个|有多少|城市轨道交通|地铁线路|线路|线网|里面|之中|的|是|了|吗|呢|啊|呀|请/g;
  function normalizeQuery(q) {
    return String(q)
      .replace(/[，。？！、,.?!；;：:]/g, ' ')
      .replace(QUESTION_WORDS, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // file:// 下部分浏览器禁止 pushState，失败时退回 hash 赋值
  function setHistory(method, state, url) {
    try { history[method](state, '', url); }
    catch (e) { if (url && url[0] === '#') location.hash = url.slice(1); }
  }

  function qs() {
    const p = new URLSearchParams();
    if (state.q) p.set('q', state.q);
    if (state.nets.length) p.set('net', state.nets.join(','));
    if (state.cities.length) p.set('city', state.cities.join(','));
    if (state.kinds.length) p.set('kind', state.kinds.join(','));
    if (state.kMain) p.set('kmain', state.kMain);
    if (state.goas.length) p.set('goa', state.goas.join(','));
    if (state.cars) p.set('cars', state.cars);
    if (state.carGroups.length) p.set('cargroup', state.carGroups.join(','));
    if (state.tags.length) p.set('tag', state.tags.join(','));
    if (state.pids.length) p.set('pid', state.pids.join(','));
    if (state.makers.length) p.set('maker', state.makers.join(','));
    if (state.speeds.length) p.set('speed', state.speeds.join(','));
    if (state.spacingMin !== '') p.set('smin', state.spacingMin);
    if (state.spacingMax !== '') p.set('smax', state.spacingMax);
    if (state.view === 'data' && state.dq) p.set('dq', '1');
    // 数据说明页与版权页共用 sec 深链：目录项与标题锚点各写各的路由前缀
    if ((state.view === 'data' || state.view === 'copyright') && state.sec) p.set('sec', state.sec);
    if (state.sort !== 'net' || state.dir !== 1) { p.set('sort', state.sort); p.set('dir', state.dir); }
    const s = p.toString();
    return s ? '?' + s : '';
  }

  function writeHash() {
    if (openSlug) return;
    const h = '#/' + state.view + qs();
    if (location.hash !== h) setHistory('replaceState', null, h);
  }

  function readHash() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, query] = h.split('?');
    const p = new URLSearchParams(query || '');
    const list = key => Array.from(new Set((p.get(key) || '').split(',').map(s => s.trim()).filter(Boolean)));
    state.q = p.get('q') || '';
    state.nets = list('net');
    state.cities = list('city');
    if (onlyMainland) {
      state.cities = state.cities.filter(c => !OVERSEAS_PROVINCES.has(CITY_PROVINCE[c]));
    }
    state.kinds = list('kind');
    state.kMain = p.get('kmain') || '';
    state.goas = list('goa');
    state.cars = p.get('cars') || '';
    state.carGroups = list('cargroup');
    state.tags = list('tag');
    state.pids = list('pid');
    state.makers = list('maker');
    state.speeds = Array.from(new Set(list('speed').map(normalizeSpeedKey)));
    state.spacingMin = p.get('smin') || '';
    state.spacingMax = p.get('smax') || '';
    state.dq = p.get('dq') === '1' || path === 'review';
    state.sec = path === 'review' ? '' : (p.get('sec') || '');
    state.sort = p.get('sort') || 'net';
    if (state.sort === 'kindMain') state.sort = 'net';
    state.dir = p.get('dir') === '-1' ? -1 : 1;
    if (path === 'review' || path === 'data-quality') {
      state.view = 'data';
      state.dq = true;
    } else if (path && !path.startsWith('line/')) {
      state.view = path;
    }
  }

  /* ---------- 视图 ---------- */
  function setView(v, push) {
    state.view = v;
    if (v !== 'data' && v !== 'copyright') {
      state.dq = false;
      state.sec = '';
    }
    if (v !== 'data') state.dq = false;
    $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    window.scrollTo(0, 0);
    if (push) setHistory('pushState', null, '#/' + v + qs());
    if (v === 'lines') renderLines();
    else if (v === 'colors') renderColors();
    if (v === 'nets') renderNets();
    if (v === 'data') {
      renderReview();
      buildDataToc();
      if (state.sec) focusSection(state.sec);
      else focusDataQuality();
      if (!push) writeHash();
    } else if (v === 'copyright') {
      buildToc('#copyrightProse', '#copyrightTocNav', '#/copyright');
      if (state.sec) focusSection(state.sec);
      if (!push) writeHash();
    }
  }

  /* ---------- 概览 ---------- */
  function renderContent() {
    const C = window.CONTENT;
    if (!C) return;
    const tokens = {
      total: fmt(meta.total),
      netCount: fmt(meta.netCount),
      cityCount: fmt(meta.cityCount),
      lengthWan: fmtWan(meta.length),
      stations: fmtHundred(meta.stations),
      trainsWan: fmtWan(meta.trains)
    };
    const fill = s => String(s == null ? '' : s).replace(/\{\{(\w+)\}\}/g,
      (m, key) => Object.prototype.hasOwnProperty.call(tokens, key) ? tokens[key] : m);
    const hero = C.hero || {};
    const eyebrow = $('#heroEyebrow');
    const title = $('#heroTitle');
    const lead = $('#heroLead');
    if (eyebrow) eyebrow.textContent = fill(hero.eyebrow);
    if (title) title.innerHTML = fill(hero.title);
    if (lead) lead.innerHTML = fill(hero.lead);
    const about = $('#aboutProse');
    if (about) about.innerHTML = C.about || '';
    const method = $('#methodProse');
    if (method) method.innerHTML = C.method || '';
    const contact = $('#contactProse');
    if (contact) contact.innerHTML = C.contact || '';
    const dataMeta = $('#dataMeta');
    if (dataMeta) dataMeta.textContent =
      `数据源：飞书多维表格《全国地铁数据整理》 · 数据截至 2026 年 12 月 · 本站不构成任何官方统计。`;
    const copyrightProse = $('#copyrightProse');
    if (copyrightProse) copyrightProse.innerHTML = C.copyright || '';
    const thanksProse = $('#thanksProse');
    if (thanksProse) thanksProse.innerHTML = C.thanks || '';
    // 页面标题下的灰体说明：文案集中在 content/页面说明.md，这里按 data-note 填入
    $$('[data-note]').forEach(el => {
      const note = (C.notes || {})[el.dataset.note];
      if (note != null) el.innerHTML = fill(note);
    });
  }

  function focusDataQuality() {
    if (state.view !== 'data' || !state.dq) return;
    const el = $('#data-quality');
    if (!el) return;
    const jump = () => {
      if (state.view !== 'data' || !state.dq) return;
      el.scrollIntoView({ block: 'start', behavior: 'instant' });
    };
    setTimeout(jump, 0);
    // 直接刷新 #/data?dq=1 时，浏览器会在 load 后恢复滚动位置，把跳转覆盖掉；
    // 等资源加载完再跳一次，保证深链落在数据质量段。
    if (document.readyState !== 'complete') {
      window.addEventListener('load', jump, { once: true });
    }
  }

  // 右侧目录：数据说明页与版权页共用同一套机制，各自只建一次；标题 id 由 build_content.py 生成。
  const tocBuilt = {};
  function buildToc(proseSel, navSel, routePrefix, extraHtml) {
    if (tocBuilt[navSel]) return;
    const nav = $(navSel);
    if (!nav) return;
    const heads = $$(proseSel + ' h2, ' + proseSel + ' h3');
    if (!heads.length) return;
    const links = heads.map(h => {
      const tag = h.tagName.toLowerCase();
      return '<a class="toc-link toc-' + tag + '" href="' + routePrefix + '?sec=' +
        encodeURIComponent(h.id) + '">' + esc(h.textContent) + '</a>';
    });
    if (extraHtml) links.push(extraHtml);
    nav.innerHTML = links.join('');
    heads.forEach(h => {
      const a = document.createElement('a');
      a.className = 'h-anchor';
      a.href = routePrefix + '?sec=' + encodeURIComponent(h.id);
      a.setAttribute('aria-label', '链接到本节：' + h.textContent);
      a.textContent = '#';
      h.appendChild(a);
    });
    tocBuilt[navSel] = true;
  }

  function buildDataToc() {
    buildToc('#methodProse', '#dataTocNav', '#/data',
      '<a class="toc-link toc-dq" href="#/data?dq=1" data-dq="1">数据质量与待核实</a>');
  }

  const isTocView = v => v === 'data' || v === 'copyright';

  function scrollToSection(sec) {
    if (!sec) return;
    // 两页的标题 id 各自独立：按当前视图限定查找范围，避免同名 id 串页
    const root = state.view === 'copyright' ? $('#copyrightProse') : null;
    const el = root
      ? ($$('[id]', root).filter(n => n.id === sec)[0] || null)
      : document.getElementById(sec);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'instant' });
  }

  function focusSection(sec) {
    if (!isTocView(state.view) || state.sec !== sec) return;
    scrollToSection(sec);
    if (document.readyState !== 'complete') {
      window.addEventListener('load', () => {
        if (isTocView(state.view) && state.sec === sec) scrollToSection(sec);
      }, { once: true });
    }
  }

  /* ---------- 页脚一言 ---------- */
  const FOOT_QUOTE_TTL = 6 * 60 * 60 * 1000;
  const FOOT_QUOTE_KEY = 'cityrailstory.hitokoto.v1';

  function pickLocalQuote() {
    const list = Array.isArray(window.FOOT_QUOTES) ? window.FOOT_QUOTES : [];
    if (!list.length) return { text: '城市轨脉 · 中国城市轨道交通数据图谱', source: '' };
    const q = list[Math.floor(Date.now() / 86400000) % list.length];
    return { text: q.text, source: q.source || q.from || '' };
  }

  function quoteSource(from, who) {
    const f = String(from || '').trim();
    const w = String(who || '').trim();
    if (!f) return w;
    const title = /[《》]/.test(f) ? f : '《' + f + '》';
    return w ? title + ' · ' + w : title;
  }

  function quoteBody(text) {
    const t = String(text || '').trim();
    if (!t) return '—';
    if (/^[「『“"]/.test(t)) return t;
    return '「' + t + '」';
  }

  function renderFootQuote(q) {
    const textEl = $('#footQuoteText');
    const srcEl = $('#footQuoteSrc');
    if (!textEl || !srcEl) return;
    textEl.textContent = quoteBody(q.text);
    const source = q.source || quoteSource(q.from, q.fromWho);
    const sourceText = source ? '—— ' + source : '本地句库';
    srcEl.textContent = sourceText;
    srcEl.removeAttribute('href');
    if (q.uuid && /^[0-9a-f-]{36}$/i.test(q.uuid)) {
      const a = document.createElement('a');
      a.href = 'https://hitokoto.cn/?uuid=' + encodeURIComponent(q.uuid);
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = sourceText;
      srcEl.textContent = '';
      srcEl.appendChild(a);
    }
  }

  function initFootQuote() {
    if (!$('#footQuoteText')) return;
    renderFootQuote(pickLocalQuote());
    if (/[?&]selftest=1/.test(location.search)) return;

    let cached = null;
    try { cached = JSON.parse(localStorage.getItem(FOOT_QUOTE_KEY) || 'null'); } catch (e) { cached = null; }
    if (cached && cached.text && Date.now() - cached.ts < FOOT_QUOTE_TTL) {
      renderFootQuote(cached);
      return;
    }

    const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null;
    const url = 'https://v1.hitokoto.cn/?encode=json&c=a&c=b&c=c&c=d&c=i&c=k&min_length=8&max_length=42';
    fetch(url, { signal: ctrl ? ctrl.signal : undefined, headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(r => { if (!r.ok) throw new Error('hitokoto ' + r.status); return r.json(); })
      .then(d => {
        if (!d || typeof d.hitokoto !== 'string' || !d.hitokoto.trim()) throw new Error('bad hitokoto');
        const q = { text: d.hitokoto.trim(), source: quoteSource(d.from, d.from_who), from: d.from || '', fromWho: d.from_who || '', uuid: d.uuid || '', ts: Date.now() };
        renderFootQuote(q);
        try { localStorage.setItem(FOOT_QUOTE_KEY, JSON.stringify(q)); } catch (e) {}
      })
      .catch(() => {})
      .finally(() => { if (timer) clearTimeout(timer); });
  }

  function renderStats() {
    const items = [
      ['运营线路', fmt(meta.total), '条', meta.netCount + ' 个线网'],
      ['线网', fmt(meta.netCount), '个', '含都市圈 / 跨市线网'],
      ['城市', fmt(meta.cityCount), '座', '按线路所在城市拆分'],
      ['运营里程', fmtWan(meta.length), 'km', '线路口径简单相加'],
      ['车站', fmtHundred(meta.stations), '座', '换乘站重复计入'],
      ['配属列车', fmtWan(meta.trains), '列', '含招标 / 上线口径混用']
    ];
    $('#statGrid').innerHTML = items.map(([k, v, u, s]) =>
      `<div class="stat"><div class="k">${k}</div><div class="v">${v}<small>${u}</small></div><div class="s">${s}</div></div>`
    ).join('');
    if ($('#heroNets')) {
      $('#heroNets').textContent = meta.netCount;
      $('#heroCities').textContent = meta.cityCount;
      $('#heroLength').textContent = fmtWan(meta.length);
      $('#heroStations').textContent = fmtHundred(meta.stations);
    }
    if ($('#netCountTitle')) {
      $('#netCountTitle').textContent = meta.netCount + ' 个线网';
    }
  }

  function hbar(items, opts) {
    opts = opts || {};
    const max = opts.max || Math.max.apply(null, items.map(i => i.value)) || 1;
    const style = opts.labelWidth ? ` style="grid-template-columns:${opts.labelWidth}px 1fr 62px"` : '';
    return '<div class="hbar">' + items.map(it =>
      `<div class="hbar-row${opts.click ? ' clickable' : ''}"${style}${opts.click ? ` data-${opts.click}="${esc(it.key)}"` : ''} title="${esc(it.title || it.label)}">
        <span class="hbar-label">${esc(it.label)}</span>
        <span class="hbar-track"><i class="hbar-fill" style="width:${Math.max(1.5, it.value / max * 100)}%;background:${it.color || 'var(--acc)'}"></i></span>
        <span class="hbar-val">${esc(it.display != null ? it.display : fmt(it.value))}</span>
      </div>`).join('') + '</div>';
  }

  function renderChartNets() {
    const top = nets.slice(0, 12);
    const items = top.map(n => ({
      key: n.name, label: n.name, value: n.length, display: nf.format(Math.round(n.length)),
      color: 'var(--ink)',
      title: n.name + ' · ' + n.count + ' 条线路 · ' + nf.format(Math.round(n.length)) + ' km'
    }));
    $('#chartNets').innerHTML = hbar(items, { click: 'net' });
    $$('#chartNets [data-net]').forEach(row => row.addEventListener('click', () => {
      applyFilters({ net: row.dataset.net });
    }));
  }

  function donut(items, total, label) {
    const size = 150, r = 58, cx = size / 2, cy = size / 2, circ = 2 * Math.PI * r, sw = 17;
    let off = 0;
    const segs = items.map(it => {
      const len = total ? circ * it.value / total : 0;
      const groups = (it.groups || []).join('|');
      const click = groups
        ? ` class="donut-seg clickable" data-car-groups="${esc(groups)}" role="button" tabindex="0" aria-label="${esc(it.label)} ${it.value} 条"`
        : ' class="donut-seg"';
      const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${sw}"${click}
        stroke-dasharray="${Math.max(len - 2.5, 0.5)} ${circ}" stroke-dashoffset="${-off}"></circle>`;
      off += len;
      return seg;
    }).join('');
    return `<div class="donut-wrap">
      <svg class="donut" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="${esc(label)}">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--rule-soft)" stroke-width="${sw}"></circle>
        <g transform="rotate(-90 ${cx} ${cy})">${segs}</g>
        <text x="${cx}" y="${cy - 2}" text-anchor="middle" class="donut-center">${fmt(total)}</text>
        <text x="${cx}" y="${cy + 14}" text-anchor="middle" class="donut-center-sub">${esc(label)}</text>
      </svg>
      <div class="legend">${items.map(it => {
        const groups = (it.groups || []).join('|');
        const click = groups
          ? ` class="legend-item clickable" data-car-groups="${esc(groups)}" role="button" tabindex="0" aria-label="${esc(it.label)} ${it.value} 条"`
          : ' class="legend-item"';
        return `<div${click}><i style="background:${it.color}"></i><span>${esc(it.label)}</span><b>${it.value}</b></div>`;
      }).join('')}</div>
    </div>`;
  }

  function renderChartCars() {
    const map = {};
    L.forEach(l => {
      const k = l.carsGroup || '未注明';
      map[k] = (map[k] || 0) + 1;
    });
    const all = Object.keys(map)
      .sort((a, b) => map[b] - map[a] || a.localeCompare(b, 'zh'))
      .map(k => ({ key: k, value: map[k] }));
    const top = all.slice(0, 14);
    const rest = all.slice(14);
    const items = top.map(x => {
      const firstCount = (L.find(l => (l.carsGroup || '未注明') === x.key) || {}).carsCount;
      return { label: x.key, value: x.value, color: carColor(firstCount), groups: [x.key] };
    });
    if (rest.length) {
      const restVal = rest.reduce((s, x) => s + x.value, 0);
      items.push({
        label: '其他 ' + rest.length + ' 组',
        value: restVal,
        color: 'var(--dim)',
        groups: rest.map(x => x.key)
      });
    }
    $('#chartCars').innerHTML = donut(items, meta.total, '条线路') +
      `<p class="caveat" style="margin-top:10px">按编组分组：6B / 4B 含准B，混跑按原组合单列；颜色按节数；点圆环或图例按该组筛选。</p>`;
    $$('#chartCars [data-car-groups]').forEach(node => {
      const go = () => applyFilters({ carGroups: node.dataset.carGroups.split('|') });
      node.addEventListener('click', go);
      node.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
      });
    });
  }

  function renderChartGoa() {
    const items = [
      { key: 'GoA4', label: 'GoA4 全自动', value: L.filter(l => l.goa === 'GoA4').length, color: 'var(--accent)' },
      { key: 'GoA3', label: 'GoA3 无人驾驶', value: L.filter(l => l.goa === 'GoA3').length, color: 'var(--k-gan)' },
      { key: 'GoA2', label: 'GoA2 有人值守', value: L.filter(l => l.goa === 'GoA2').length, color: 'var(--muted)' },
      { key: 'NA', label: '不适用', value: L.filter(l => l.goaNA).length, color: 'var(--rule)' }
    ].filter(i => i.value);
    $('#chartGoa').innerHTML = hbar(items, { max: meta.total, labelWidth: 112, click: 'goa' }) +
      `<p class="caveat" style="margin-top:14px">全自动线路 ${meta.goa4} 条，占 ${pct(meta.goa4, meta.total)}%。口径为线路，不含共线重复。</p>`;
    $$('#chartGoa [data-goa]').forEach(row => row.addEventListener('click', () => {
      applyFilters({ goa: row.dataset.goa });
    }));
  }

  function renderChartSpeed() {
    const counts = SPEED_BUCKETS.map(b => L.filter(l => inSpeed(l, b.key)).length);
    const max = Math.max.apply(null, counts);
    $('#chartSpeed').innerHTML = '<div class="cols">' + SPEED_BUCKETS.map((b, i) => `
      <div class="col clickable" data-speed="${b.key}" role="button" tabindex="0" title="${b.label} km/h · ${counts[i]} 条">
        <div class="col-bar" style="height:${Math.max(2, counts[i] / max * 132)}px;${counts[i] === 0 ? 'opacity:.15' : ''}"><span>${counts[i] || ''}</span></div>
        <div class="col-x">${b.label}</div>
      </div>`).join('') + '</div>';
    $$('#chartSpeed [data-speed]').forEach(col => {
      const go = () => applyFilters({ speed: col.dataset.speed });
      col.addEventListener('click', go);
      col.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
      });
    });
  }

  function renderChartKinds() {
    const items = KIND_ORDER.map(k => ({
      key: k, label: k, value: L.filter(l => l.kindMain === k).length, color: kindColor(k)
    })).filter(i => i.value > 0);
    $('#chartKinds').innerHTML = hbar(items, { click: 'kind', labelWidth: 100, max: Math.max.apply(null, items.map(i => i.value)) });
    $$('#chartKinds [data-kind]').forEach(row => row.addEventListener('click', () => {
      applyFilters({ kindMain: row.dataset.kind });
    }));
  }

  const SCATTER = {
    W: 620, H: 330, P: { l: 42, r: 14, t: 12, b: 32 },
    base: { x0: 0, x1: 90, y0: 0, y1: 60 },
    minX: 5, minY: 3.5
  };
  let scatterDomain = { ...SCATTER.base };
  let scatterDrag = null;
  let scatterPinch = null;
  let scatterRaf = 0;
  let scatterSuppressClick = false;
  // pointer capture 后 click 的 target 会变成 svg，保留按下时命中的点做兜底
  let scatterDownSlug = null;
  const scatterPointers = new Map();

  function scatterClamp(d) {
    const b = SCATTER.base;
    const spanX = Math.min(b.x1 - b.x0, Math.max(SCATTER.minX, d.x1 - d.x0));
    const spanY = Math.min(b.y1 - b.y0, Math.max(SCATTER.minY, d.y1 - d.y0));
    const x0 = Math.min(Math.max(d.x0, b.x0), b.x1 - spanX);
    const y0 = Math.min(Math.max(d.y0, b.y0), b.y1 - spanY);
    return { x0, x1: x0 + spanX, y0, y1: y0 + spanY };
  }

  function scatterClientToSvg(x, y) {
    const svg = $('#scatterSvg');
    if (!svg) return null;
    const m = svg.getScreenCTM();
    if (!m) return null;
    const pt = svg.createSVGPoint();
    pt.x = x; pt.y = y;
    const q = pt.matrixTransform(m.inverse());
    return { x: q.x, y: q.y };
  }

  function scatterZoomedDomain(base, factor, px, py) {
    const spanX = base.x1 - base.x0;
    const spanY = base.y1 - base.y0;
    const plotW = SCATTER.W - SCATTER.P.l - SCATTER.P.r;
    const plotH = SCATTER.H - SCATTER.P.t - SCATTER.P.b;
    const cx = Math.min(Math.max(px, SCATTER.P.l), SCATTER.W - SCATTER.P.r);
    const cy = Math.min(Math.max(py, SCATTER.P.t), SCATTER.H - SCATTER.P.b);
    const rx = (cx - SCATTER.P.l) / plotW;
    const ry = (SCATTER.H - SCATTER.P.b - cy) / plotH;
    const dataX = base.x0 + rx * spanX;
    const dataY = base.y0 + ry * spanY;
    const nextX = Math.min(SCATTER.base.x1 - SCATTER.base.x0, Math.max(SCATTER.minX, spanX / factor));
    const nextY = Math.min(SCATTER.base.y1 - SCATTER.base.y0, Math.max(SCATTER.minY, spanY / factor));
    const x0 = dataX - rx * nextX;
    const y0 = dataY - ry * nextY;
    return scatterClamp({ x0, x1: x0 + nextX, y0, y1: y0 + nextY });
  }

  function scatterZoomAt(px, py, factor) {
    if (!Number.isFinite(factor) || factor <= 0) return;
    scatterDomain = scatterZoomedDomain(scatterDomain, factor, px, py);
    scheduleScatterDraw();
  }

  function scatterZoomAtClient(x, y, factor) {
    const p = scatterClientToSvg(x, y);
    if (p) scatterZoomAt(p.x, p.y, factor);
  }

  function scatterPan(dx, dy) {
    const d = scatterDomain;
    const plotW = SCATTER.W - SCATTER.P.l - SCATTER.P.r;
    const plotH = SCATTER.H - SCATTER.P.t - SCATTER.P.b;
    const x0 = d.x0 - dx / plotW * (d.x1 - d.x0);
    const y0 = d.y0 + dy / plotH * (d.y1 - d.y0);
    scatterDomain = scatterClamp({ x0, x1: x0 + (d.x1 - d.x0), y0, y1: y0 + (d.y1 - d.y0) });
    scheduleScatterDraw();
  }

  function scatterRadius() {
    const z = (SCATTER.base.x1 - SCATTER.base.x0) / (scatterDomain.x1 - scatterDomain.x0);
    return 4 + 4 * Math.min(1, Math.log(Math.max(1, z)) / Math.log(18));
  }

  function scatterReset() {
    scatterDomain = { ...SCATTER.base };
    scheduleScatterDraw();
  }

  function scatterNiceStep(span, target) {
    const raw = span / Math.max(1, target);
    const pow = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / pow;
    const mult = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
    return mult * pow;
  }

  function scatterTick(v) {
    if (Math.abs(v) < 1e-9) return '0';
    return Math.abs(v - Math.round(v)) < 1e-6 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
  }

  function scheduleScatterDraw() {
    if (scatterRaf) return;
    scatterRaf = requestAnimationFrame(() => { scatterRaf = 0; drawScatter(); });
  }

  function drawScatter() {
    const svg = $('#scatterSvg');
    if (!svg) return;
    const d = scatterDomain, P = SCATTER.P, W = SCATTER.W, H = SCATTER.H;
    const plotW = W - P.l - P.r, plotH = H - P.t - P.b;
    const x = v => P.l + (v - d.x0) / (d.x1 - d.x0) * plotW;
    const y = v => H - P.b - (v - d.y0) / (d.y1 - d.y0) * plotH;
    const stepX = scatterNiceStep(d.x1 - d.x0, 9);
    const stepY = scatterNiceStep(d.y1 - d.y0, 4);
    const r = scatterRadius();
    let grid = '', labels = '';
    for (let v = Math.ceil(d.x0 / stepX - 1e-9) * stepX; v <= d.x1 + 1e-9; v += stepX) {
      const px = x(v);
      grid += `<line class="gridline" x1="${px.toFixed(1)}" y1="${P.t}" x2="${px.toFixed(1)}" y2="${H - P.b}"/>`;
      labels += `<text class="axis-text" x="${px.toFixed(1)}" y="${H - 14}" text-anchor="middle">${scatterTick(v)}</text>`;
    }
    for (let v = Math.ceil(d.y0 / stepY - 1e-9) * stepY; v <= d.y1 + 1e-9; v += stepY) {
      if (v <= 1e-9) continue;
      const py = y(v);
      grid += `<line class="gridline" x1="${P.l}" y1="${py.toFixed(1)}" x2="${W - P.r}" y2="${py.toFixed(1)}"/>`;
      labels += `<text class="axis-text" x="${P.l - 8}" y="${(py + 3).toFixed(1)}" text-anchor="end">${scatterTick(v)}</text>`;
    }
    const dashes = [1, 2, 3].map(sp =>
      `<line x1="${x(d.x0).toFixed(1)}" y1="${y(d.x0 / sp + 1).toFixed(1)}" x2="${x(d.x1).toFixed(1)}" y2="${y(d.x1 / sp + 1).toFixed(1)}"
        stroke="var(--rule)" stroke-dasharray="3 4" stroke-width="1"/>`).join('');
    const pts = L.filter(l => l.length && l.stations);
    const points = pts.map(p => `<circle cx="${x(p.length).toFixed(1)}" cy="${y(p.stations).toFixed(1)}" r="${r.toFixed(2)}"
      fill="${kindColor(p.kindMain)}" fill-opacity=".72" stroke="var(--paper-3)" stroke-width=".6"
      data-slug="${esc(p.slug)}"><title>${esc(p.net + ' ' + p.name)} · ${p.length} km / ${p.stations} 站</title></circle>`).join('');
    svg.innerHTML = `<defs><clipPath id="scatterClip"><rect x="${P.l}" y="${P.t}" width="${plotW}" height="${plotH}"/></clipPath></defs>
      ${grid}<g clip-path="url(#scatterClip)">${dashes}${points}</g>${labels}`;
  }

  function renderChartScatter() {
    $('#chartScatter').innerHTML = `<div class="scatter-wrap">
      <div class="scatter-tools" role="group" aria-label="散点图缩放">
        <button type="button" data-scatter="in" aria-label="放大">＋</button>
        <button type="button" data-scatter="out" aria-label="缩小">−</button>
        <button type="button" data-scatter="reset" aria-label="重置">重置</button>
      </div>
      <svg id="scatterSvg" class="scatter" viewBox="0 0 ${SCATTER.W} ${SCATTER.H}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="里程与车站数散点图，可缩放平移"></svg>
      <p class="caveat" style="margin-top:6px">横轴：运营里程（km）　纵轴：车站数　虚线：1 / 2 / 3 km 平均站间距</p>
      <p class="caveat scatter-hint">滚轮/双指缩放 · 拖动平移</p>
    </div>`;
    scatterDomain = { ...SCATTER.base };
    const svg = $('#scatterSvg');
    $$('#chartScatter [data-scatter]').forEach(btn => btn.addEventListener('click', () => {
      const act = btn.dataset.scatter;
      if (act === 'reset') scatterReset();
      else if (act === 'in') scatterZoomAt(SCATTER.W / 2, SCATTER.H / 2, 1.6);
      else scatterZoomAt(SCATTER.W / 2, SCATTER.H / 2, 0.625);
    }));
    svg.addEventListener('wheel', e => {
      if (!e.deltaY) return;
      e.preventDefault();
      scatterZoomAtClient(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.0015));
    }, { passive: false });
    svg.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const p = scatterClientToSvg(e.clientX, e.clientY);
      if (!p) return;
      scatterPointers.set(e.pointerId, { x: e.clientX, y: e.clientY, sx: p.x, sy: p.y });
      scatterSuppressClick = false;
      const hit = e.target.closest && e.target.closest('circle[data-slug]');
      scatterDownSlug = hit ? hit.dataset.slug : null;
      if (scatterPointers.size === 1) {
        scatterDrag = { id: e.pointerId, startX: e.clientX, startY: e.clientY, lastX: p.x, lastY: p.y, moved: false };
        scatterPinch = null;
      } else if (scatterPointers.size === 2) {
        scatterDrag = null;
        scatterDownSlug = null;
        scatterSuppressClick = true;
        const ps = Array.from(scatterPointers.values());
        const center = scatterClientToSvg((ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2);
        scatterPinch = {
          dist: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y),
          base: { ...scatterDomain },
          center
        };
      }
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
    });
    svg.addEventListener('pointermove', e => {
      const p = scatterPointers.get(e.pointerId);
      if (!p) return;
      const cur = scatterClientToSvg(e.clientX, e.clientY);
      if (!cur) return;
      const prev = { sx: p.sx, sy: p.sy };
      p.x = e.clientX; p.y = e.clientY; p.sx = cur.x; p.sy = cur.y;
      if (scatterPointers.size >= 2 && scatterPinch && scatterPinch.center) {
        const ps = Array.from(scatterPointers.values());
        const dist = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
        if (scatterPinch.dist > 0) {
          const center = scatterClientToSvg((ps[0].x + ps[1].x) / 2, (ps[0].y + ps[1].y) / 2);
          if (center) scatterDomain = scatterZoomedDomain(scatterPinch.base, dist / scatterPinch.dist, center.x, center.y);
          scheduleScatterDraw();
        }
        return;
      }
      if (!scatterDrag || e.pointerId !== scatterDrag.id) return;
      const dist = Math.hypot(e.clientX - scatterDrag.startX, e.clientY - scatterDrag.startY);
      if (!scatterDrag.moved && dist > 4) {
        scatterDrag.moved = true;
        scatterDownSlug = null;
      }
      if (scatterDrag.moved) {
        scatterPan(cur.x - prev.sx, cur.y - prev.sy);
        scatterSuppressClick = true;
      }
      scatterDrag.lastX = cur.x;
      scatterDrag.lastY = cur.y;
    });
    const endPointer = e => {
      scatterPointers.delete(e.pointerId);
      if (scatterPointers.size === 1) {
        const entry = Array.from(scatterPointers.entries())[0];
        scatterDrag = {
          id: entry[0], startX: entry[1].x, startY: entry[1].y,
          lastX: entry[1].sx, lastY: entry[1].sy, moved: false
        };
        scatterPinch = null;
      } else if (scatterPointers.size === 0) {
        scatterDrag = null;
        scatterPinch = null;
      }
      if (scatterSuppressClick) setTimeout(() => { scatterSuppressClick = false; }, 250);
    };
    svg.addEventListener('pointerup', endPointer);
    svg.addEventListener('pointercancel', endPointer);
    svg.addEventListener('click', e => {
      if (scatterSuppressClick) return;
      const c = e.target.closest && e.target.closest('circle[data-slug]');
      const slug = c ? c.dataset.slug : scatterDownSlug;
      scatterDownSlug = null;
      if (slug) showLine(slug);
    });
    drawScatter();
  }

  function renderHealth() {
    const a = meta.confA, b = meta.confB, c = meta.confC, n = a + b + c;
    const miss = meta.missing || {};
    const missText = Object.keys(miss).map(k => FLAG_LABEL[k] + ' ' + miss[k]).join(' · ');
    $('#healthPanel').innerHTML = `
      <div class="health">
        <div><div class="health-num">${a}</div><div class="health-k">A · 字段齐全</div>
          <div class="health-bar"><i style="width:${pct(a, n)}%;background:var(--ok)"></i></div></div>
        <div><div class="health-num">${b}</div><div class="health-k">B · 有缺口</div>
          <div class="health-bar"><i style="width:${pct(b, n)}%;background:var(--warn)"></i></div></div>
        <div><div class="health-num">${c}</div><div class="health-k">C · 缺口较多</div>
          <div class="health-bar"><i style="width:${Math.max(2, pct(c, n))}%;background:var(--danger)"></i></div></div>
        <div class="health-note">
          缺失统计：${esc(missText || '无')}<br>
          ${meta.verified ? `已人工核对 <b>${meta.verified}</b> 条线路，其中 ${meta.verifiedFlags} 处规则命中确认无误<br>` : ''}
          <a href="#/data?dq=1" class="dq-link" style="display:inline-block;margin-top:7px">数据质量与待核实 →</a>
        </div>
      </div>`;
    $$('#healthPanel .dq-link').forEach(a2 => a2.addEventListener('click', e => { e.preventDefault(); state.dq = true; setView('data', true); }));
  }

  /* ---------- 线网 ---------- */
  function renderNets() {
    $('#netGrid').innerHTML = nets.map(n => {
      const stats = Object.keys(n.kindStats)
        .map(k => [k, n.kindStats[k]])
        .sort((a, b) => b[1].count - a[1].count);
      const segs = stats.map(([k, s]) => {
        const km = nf.format(Math.round(s.length * 10) / 10);
        return `<button type="button" class="mix-seg" data-kind="${esc(k)}"
          style="flex:${s.count};background:${kindColor(k)}"
          title="${esc(k)} ${s.count} 条 · 合计 ${km} km"
          aria-label="${esc(k)} ${s.count} 条，合计 ${km} 公里"></button>`;
      }).join('');
      // 水印写全称（去掉“都市圈”）；2 字保持 76px，3 字以上按字数缩小，避免横向重起来
      const wm = String(n.name || '').replace('都市圈', '');
      const wmLen = Array.from(wm).length;
      const wmSize = wmLen <= 2 ? 76 : Math.max(24, Math.round(152 / wmLen));
      return `<div class="net-card" data-net="${esc(n.name)}" data-wm="${esc(wm)}" style="--wm-size:${wmSize}px">
        <button type="button" class="net-card-main" data-net="${esc(n.name)}">
          <div class="net-top"><span class="net-name">${esc(n.name)}</span><span class="net-count">${n.count} 条线路</span></div>
          <div class="net-metrics">
            <div><b>${nf.format(Math.round(n.length))}</b>里程（km）</div>
            <div><b>${fmt(n.stations)}</b>车站（座）</div>
            <div><b>${approxTrains(n.trains)}</b>配属（列）</div>
          </div>
        </button>
        <div class="mix-head"><span>主标签构成</span><span>${stats.length} 类</span></div>
        <div class="mini-mix" role="group" aria-label="${esc(n.name)} 线路性质主标签构成">${segs}</div>
        <div class="net-cities">${esc(n.cities.join(' / '))}</div>
      </div>`;
    }).join('');
    $$('#netGrid .net-card').forEach(card => card.addEventListener('click', e => {
      if (e.target.closest('.mix-seg')) return;
      applyFilters({ net: card.dataset.net });
    }));
    $$('#netGrid .mix-seg').forEach(seg => seg.addEventListener('click', e => {
      e.stopPropagation();
      const card = seg.closest('.net-card');
      applyFilters({ net: card.dataset.net, kindMain: seg.dataset.kind });
    }));
  }

  /* ---------- 线路库 ---------- */
  const filterReady = { done: false };
  const MS = {};
  const MS_DEFS = [
    { key: 'nets', el: '#fNet' },
    { key: 'kinds', el: '#fKind' },
    { key: 'goas', el: '#fGoa' },
    { key: 'speeds', el: '#fSpeed' },
    { key: 'tags', el: '#fTag' },
    { key: 'makers', el: '#fMaker' },
    { key: 'pids', el: '#fPid' }
  ];

  function msOptions(key) {
    if (key === 'nets') {
      const rows = rowsWithout('nets');
      const counts = {};
      rows.forEach(l => { counts[l.net] = (counts[l.net] || 0) + 1; });
      return nets.filter(n => counts[n.name]).sort((a, b) => a.name.localeCompare(b.name, 'zh'))
        .map(n => ({ value: n.name, label: n.name, count: counts[n.name] || 0 }));
    }
    if (key === 'kinds') {
      return KIND_ORDER.map(k => ({
        value: k, label: k, count: L.filter(l => (l.kinds || []).includes(k)).length
      })).filter(o => o.count);
    }
    if (key === 'goas') {
      const out = ['GoA4', 'GoA3', 'GoA2'].map(g => ({
        value: g, label: g, count: L.filter(l => l.goa === g).length
      })).filter(o => o.count);
      const na = L.filter(l => l.goaNA).length;
      if (na) out.push({ value: 'NA', label: '不适用', count: na });
      return out;
    }
    if (key === 'tags') {
      const map = {};
      L.forEach(l => (l.tagsList || []).forEach(t => { map[t] = (map[t] || 0) + 1; }));
      return Object.keys(map)
        .sort((a, b) => map[b] - map[a] || a.localeCompare(b, 'zh'))
        .map(t => ({ value: t, label: t, count: map[t] }));
    }
    if (key === 'pids') {
      const map = {};
      L.forEach(l => (l.pidsList || []).forEach(t => { map[t] = (map[t] || 0) + 1; }));
      return Object.keys(map)
        .sort((a, b) => map[b] - map[a] || a.localeCompare(b, 'zh'))
        .map(t => ({ value: t, label: t, count: map[t] }));
    }
    if (key === 'makers') {
      const map = {};
      let missing = 0;
      L.forEach(l => {
        const ms = l.makers || [];
        if (!ms.length) missing += 1;
        ms.forEach(t => { map[t] = (map[t] || 0) + 1; });
      });
      const out = Object.keys(map)
        .sort((a, b) => map[b] - map[a] || a.localeCompare(b, 'zh'))
        .map(t => ({ value: t, label: t, count: map[t] }));
      if (missing) out.push({ value: '__missing__', label: '未注明', count: missing });
      return out;
    }
    return SPEED_BUCKETS.map(b => ({
      value: b.key, label: b.label, count: L.filter(l => inSpeed(l, b.key)).length
    }));
  }

  function closeMs(except, restoreFocus) {
    Object.keys(MS).forEach(key => {
      if (key === except) return;
      const ms = MS[key];
      if (!ms.pop.hidden) {
        ms.pop.hidden = true;
        ms.btn.setAttribute('aria-expanded', 'false');
        if (restoreFocus && document.activeElement && ms.pop.contains(document.activeElement)) ms.btn.focus();
      }
    });
  }

  function mountMultiSelect(def) {
    const btn = $(def.el);
    if (!btn) return;
    const field = btn.closest('.ms-field');
    let options = msOptions(def.key);
    let selected = (state[def.key] || []).slice();

    const pop = el(`<div class="ms-pop" hidden>
      <div class="ms-search"><input type="search" placeholder="搜索" autocomplete="off" aria-label="搜索选项"></div>
      <div class="ms-actions"><button type="button" data-ms-all>全选</button><button type="button" data-ms-none>清空</button></div>
      <div class="ms-list" role="listbox" aria-multiselectable="true"></div>
    </div>`);
    field.appendChild(pop);
    const search = $('.ms-search input', pop);
    const list = $('.ms-list', pop);

    function syncButton() {
      const n = selected.length;
      btn.textContent = n ? '已选 ' + n : '全部';
      btn.title = n ? '已选 ' + n + ' 项，点此修改' : '全部，点此选择';
    }
    function syncChecks() {
      $$('input[data-val]', list).forEach(input => {
        input.checked = selected.includes(input.dataset.val);
      });
    }
    function optionHtml(o) {
      return `<label class="ms-item"><input type="checkbox" data-val="${esc(o.value)}"${selected.includes(o.value) ? ' checked' : ''}><span>${esc(o.label)}</span><em>${o.count}</em></label>`;
    }
    function renderList() {
      const q = search.value.trim().toLowerCase();
      const shown = q ? options.filter(o => o.label.toLowerCase().includes(q)) : options;
      list.innerHTML = shown.length
        ? shown.map(optionHtml).join('')
        : '<div class="ms-empty">没有匹配项</div>';
    }
    function setSelected(vals) {
      selected = Array.from(new Set(vals || []));
      state[def.key] = selected.slice();
      syncButton();
      syncChecks();
    }
    function refresh() {
      options = msOptions(def.key);
      renderList();
      syncChecks();
    }
    function open() {
      closeMs(def.key, false);
      options = msOptions(def.key);
      search.value = '';
      renderList();
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      search.focus();
    }
    function close() {
      pop.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
    }

    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (pop.hidden) open(); else close();
    });
    pop.addEventListener('click', e => e.stopPropagation());
    search.addEventListener('input', renderList);
    list.addEventListener('change', e => {
      const input = e.target.closest('input[data-val]');
      if (!input) return;
      const v = input.dataset.val;
      selected = input.checked ? selected.concat(v) : selected.filter(x => x !== v);
      setSelected(selected);
      renderLines();
      if (def.key === 'nets') refreshGeo();
    });
    $('[data-ms-all]', pop).addEventListener('click', () => {
      setSelected(options.map(o => o.value));
      renderLines();
      if (def.key === 'nets') refreshGeo();
    });
    $('[data-ms-none]', pop).addEventListener('click', () => {
      setSelected([]);
      renderLines();
      if (def.key === 'nets') refreshGeo();
    });
    MS[def.key] = { btn, pop, setSelected, refresh };
    syncButton();
  }

  const CITIES_BY_PROVINCE = {};
  Object.keys(CITY_PROVINCE).forEach(city => {
    const p = CITY_PROVINCE[city];
    (CITIES_BY_PROVINCE[p] || (CITIES_BY_PROVINCE[p] = [])).push(city);
  });
  Object.keys(CITIES_BY_PROVINCE).forEach(p => CITIES_BY_PROVINCE[p].sort((a, b) => a.localeCompare(b, 'zh')));
  let geoRefresh = () => {};
  let geoClose = () => {};

  function geoCounts() {
    const base = rowsWithout('cities');
    const cityCount = {}, provCount = {};
    base.forEach(l => {
      (l.cities || []).forEach(c => { cityCount[c] = (cityCount[c] || 0) + 1; });
      (l.provinces || []).forEach(p => { provCount[p] = (provCount[p] || 0) + 1; });
    });
    return { base, cityCount, provCount };
  }

  function geoSummary(cities) {
    if (!cities.length) return '全部';
    for (let i = 0; i < PROVINCE_ORDER.length; i++) {
      const p = PROVINCE_ORDER[i], all = CITIES_BY_PROVINCE[p] || [];
      if (all.length && all.every(c => cities.includes(c)) && cities.every(c => CITY_PROVINCE[c] === p)) {
        return all.length === 1 ? p : p + '（全省）';
      }
    }
    return cities.length <= 2 ? cities.join('、') : '已选 ' + cities.length + ' 市';
  }

  function mountGeoFilter() {
    const btn = $('#fGeo');
    const field = btn && btn.closest('.geo-field');
    if (!btn || !field) return;
    const pop = el(`<div class="ms-pop geo-pop" hidden>
      <div class="geo-scope-note" hidden>仅大陆模式下不显示香港、澳门、台湾</div>
      <div class="ms-search"><input type="search" placeholder="搜索城市 / 省份" autocomplete="off" aria-label="搜索城市或省份"></div>
      <div class="geo-selected"></div>
      <div class="ms-list geo-list" role="listbox" aria-multiselectable="true"></div>
      <div class="geo-foot"><button type="button" data-geo-clear>清空</button><span class="geo-foot-hint">省头可全选该省</span><button type="button" class="geo-done" data-geo-done>完成</button></div>
    </div>`);
    field.appendChild(pop);
    const search = $('.ms-search input', pop);
    const list = $('.geo-list', pop);
    const selectedBox = $('.geo-selected', pop);
    const scopeNote = $('.geo-scope-note', pop);
    if (onlyMainland) scopeNote.hidden = false;

    function syncButton() {
      if (!state.cities.length) {
        btn.textContent = '全部';
        btn.title = '全部省市，点此选择';
      } else {
        btn.textContent = geoSummary(state.cities);
        btn.title = state.cities.join('、') + '（点此修改）';
      }
    }

    function renderSelected() {
      if (!state.cities.length) {
        selectedBox.hidden = true;
        selectedBox.innerHTML = '';
        return;
      }
      selectedBox.hidden = false;
      selectedBox.innerHTML = state.cities.map(c =>
        `<button type="button" class="geo-chip" data-remove-city="${esc(c)}">${esc(c)}<span>×</span></button>`
      ).join('');
    }

    function renderList() {
      const q = search.value.trim().toLowerCase();
      const counts = geoCounts();
      const blocks = [];
      PROVINCE_ORDER.forEach(p => {
        const all = CITIES_BY_PROVINCE[p] || [];
        const provHit = !q || p.toLowerCase().includes(q);
        const cities = all.filter(c => !q || provHit || c.toLowerCase().includes(q));
        if (!cities.length) return;
        const sel = all.filter(c => state.cities.includes(c));
        const isAll = all.length > 0 && sel.length === all.length;
        const provZero = !counts.provCount[p] && !sel.length;
        blocks.push(`<div class="geo-prov${provZero ? ' is-zero' : ''}"><label class="geo-prov-check"><input type="checkbox" data-prov="${esc(p)}"${isAll ? ' checked' : ''}${provZero ? ' disabled' : ''}><span>${esc(p)}</span></label><em>${counts.provCount[p] || 0}</em></div>`);
        const singleSame = all.length === 1 && all[0] === p;
        if (singleSame) return;
        cities.forEach(c => {
          const on = state.cities.includes(c);
          const zero = !counts.cityCount[c] && !on;
          blocks.push(`<label class="geo-city${on ? ' on' : ''}${zero ? ' is-zero' : ''}"><input type="checkbox" data-city="${esc(c)}"${on ? ' checked' : ''}${zero ? ' disabled' : ''}><span>${esc(c)}</span><em>${counts.cityCount[c] || 0}</em></label>`);
        });
      });
      list.innerHTML = blocks.length ? blocks.join('') : '<div class="ms-empty">没有匹配项</div>';
      $$('input[data-prov]', list).forEach(input => {
        const p = input.dataset.prov, all = CITIES_BY_PROVINCE[p] || [];
        const sel = all.filter(c => state.cities.includes(c));
        input.indeterminate = sel.length > 0 && sel.length < all.length;
      });
    }

    function refresh() {
      syncButton();
      renderSelected();
      renderList();
    }

    function setCities(next) {
      const allowed = new Set();
      PROVINCE_ORDER.forEach(p => (CITIES_BY_PROVINCE[p] || []).forEach(c => allowed.add(c)));
      state.cities = Array.from(new Set(next.filter(c => allowed.has(c))));
      syncButton();
      renderSelected();
      renderLines();
      MS.nets.refresh();
      refresh();
    }

    function open() {
      closeMs('geo', false);
      refresh();
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      search.focus();
    }
    function close(restore) {
      pop.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      if (restore && pop.contains(document.activeElement)) btn.focus();
    }
    geoClose = close;

    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (pop.hidden) open(); else close(false);
    });
    pop.addEventListener('click', e => e.stopPropagation());
    search.addEventListener('input', renderList);
    list.addEventListener('change', e => {
      const input = e.target.closest('input');
      if (!input) return;
      if (input.dataset.prov) {
        const p = input.dataset.prov, all = CITIES_BY_PROVINCE[p] || [];
        const next = input.checked
          ? state.cities.concat(all.filter(c => !state.cities.includes(c)))
          : state.cities.filter(c => !all.includes(c));
        setCities(next);
      } else if (input.dataset.city) {
        const c = input.dataset.city;
        setCities(input.checked ? state.cities.concat(c) : state.cities.filter(x => x !== c));
      }
    });
    selectedBox.addEventListener('click', e => {
      const btnRemove = e.target.closest('[data-remove-city]');
      if (!btnRemove) return;
      setCities(state.cities.filter(c => c !== btnRemove.dataset.removeCity));
    });
    $('[data-geo-clear]', pop).addEventListener('click', () => setCities([]));
    $('[data-geo-done]', pop).addEventListener('click', () => close(true));
    geoRefresh = refresh;
    refresh();
  }

  function initFilters() {
    if (filterReady.done) return;
    filterReady.done = true;
    MS_DEFS.forEach(mountMultiSelect);
    mountGeoFilter();
    document.addEventListener('click', e => {
      if (!e.target.closest('.ms-field')) closeMs(null, true);
      if (!e.target.closest('.geo-field')) geoClose(false);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        closeMs(null, true);
        geoClose(true);
      }
    });
  }

  function syncControls() {
    Object.keys(MS).forEach(key => {
      MS[key].setSelected(state[key]);
    });
    // 正在输入的文本框不回写，避免防抖重绘把光标移到开头
    const active = document.activeElement;
    const setText = (id, value) => {
      const input = document.getElementById(id);
      if (input && active !== input) input.value = value;
    };
    setText('fCars', state.cars);
    setText('fSpacingMin', state.spacingMin);
    setText('fSpacingMax', state.spacingMax);
    setText('globalSearch', state.q);
    geoRefresh();
  }

  function updateSpacingHint() {
    const b = spacingBounds();
    const hint = $('#spacingHint');
    const field = $('#spacingField');
    if (!hint || !field) return b;
    hint.textContent = b.error ? b.error + '，站距筛选未生效' : '';
    hint.hidden = !b.error;
    hint.classList.toggle('err', !!b.error);
    field.classList.toggle('invalid', !!b.error);
    return b;
  }

  function currentRows() {
    const q = normalizeQuery(state.q).toLowerCase();
    const terms = q.split(/\s+/).filter(Boolean);
    const spacing = spacingBounds();
    let rows = L.filter(l => {
      if (state.nets.length && !state.nets.includes(l.net)) return false;
      if (state.cities.length && !state.cities.some(c => (l.cities || []).includes(c))) return false;
      if (state.kinds.length && !state.kinds.some(k => (l.kinds || []).includes(k))) return false;
      if (state.kMain && l.kindMain !== state.kMain) return false;
      if (state.goas.length) {
        const hit = state.goas.some(g => g === 'NA' ? l.goaNA : l.goa === g);
        if (!hit) return false;
      }
      if (state.cars && !matchCars(l, state.cars)) return false;
      if (state.carGroups.length && !state.carGroups.includes(l.carsGroup)) return false;
      if (state.tags.length && !state.tags.some(t => (l.tagsList || []).includes(t))) return false;
      if (state.makers.length) {
        const hit = state.makers.some(m => m === '__missing__' ? !(l.makers || []).length : (l.makers || []).includes(m));
        if (!hit) return false;
      }
      if (state.pids.length && !state.pids.some(t => (l.pidsList || []).includes(t))) return false;
      if (state.speeds.length && !state.speeds.some(s => inSpeed(l, s))) return false;
      if (spacing.active) {
        if (l.spacing == null) return false;
        if (spacing.min != null && l.spacing < spacing.min) return false;
        if (spacing.max != null && l.spacing > spacing.max) return false;
      }
      if (terms.length) {
        const hay = [l.net, l.name, l.city, l.cars, l.maker, l.kindMain, l.goa, l.pids,
          l.note || '', l.gripe || ''].concat(l.tagsList, l.kinds, l.cities, l.makers).join(' ').toLowerCase();
        const compactHay = hay.replace(/\s+/g, '');
        for (let i = 0; i < terms.length; i++) {
          const t = terms[i];
          if (hay.indexOf(t) < 0 && compactHay.indexOf(t.replace(/\s+/g, '')) < 0) return false;
        }
      }
      return true;
    });
    const key = state.sort, dir = state.dir;
    const lineOrder = name => {
      const m = String(name).match(/^(\d+)/);
      return m ? [0, parseInt(m[1], 10), String(name)] : [1, 0, String(name)];
    };
    rows.sort((x, y) => {
      if (key === 'net') {
        if (x.net !== y.net) return x.net.localeCompare(y.net, 'zh') * dir;
        const a = lineOrder(x.name), b = lineOrder(y.name);
        if (a[0] !== b[0]) return (a[0] - b[0]) * dir;
        if (a[1] !== b[1]) return (a[1] - b[1]) * dir;
        return a[2].localeCompare(b[2], 'zh') * dir;
      }
      let a = x[key], b = y[key];
      if (a == null && b == null) return 0;
      if (a == null) return 1;
      if (b == null) return -1;
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * dir;
      return String(a).localeCompare(String(b), 'zh') * dir;
    });
    return rows;
  }

  function rowsWithout(key) {
    const saved = state[key];
    state[key] = [];
    const rows = currentRows();
    state[key] = saved;
    return rows;
  }

  function statusBadge(l) {
    if (l.review === 1) return '<span class="badge status r1">需核实</span>';
    if (l.review === 2) return '<span class="badge status r2">待完善</span>';
    if (l.review === 3) return '<span class="badge status r3">提示</span>';
    // 已核对但仍缺字段：不叫“待核实”，但也不该显示成没问题
    if (l.conf && l.conf !== 'A') return '<span class="badge status r3">有缺口</span>';
    if (l.verified && l.verified.length) return '<span class="badge status ok">已核对</span>';
    return '<span class="dash">—</span>';
  }

  function syncSelection(rows) {
    const current = rows || currentRows();
    const selectedCurrent = current.reduce((n, l) => n + (selected.has(l.slug) ? 1 : 0), 0);
    const outside = selected.size - selectedCurrent;
    const hint = $('#selHint');
    if (hint) {
      hint.hidden = !selected.size;
      hint.textContent = selected.size
        ? `已选 ${selected.size} 条${outside > 0 ? `（其中 ${outside} 条不在当前筛选）` : ''}`
        : '';
    }
    const all = $('#selAll');
    if (all) {
      all.disabled = !current.length;
      all.checked = current.length > 0 && selectedCurrent === current.length;
      all.indeterminate = selectedCurrent > 0 && selectedCurrent < current.length;
    }
    const btn = $('#btnExport');
    if (btn) {
      btn.textContent = selected.size ? `导出所选（${selected.size}）` : '导出 CSV';
      btn.title = selected.size ? '只导出勾选的线路（可含当前筛选外）' : '导出当前筛选结果';
    }
    // 勾选态同步到行：左侧 3px 朱砂竖条 + 浅底（纯视觉，不参与任何判断）
    $$('#lineTableBody tr[data-slug]').forEach(tr => {
      tr.classList.toggle('is-sel', selected.has(tr.dataset.slug));
    });
  }

  function tagBadges(tags) {
    const list = (tags || []).filter(Boolean);
    if (!list.length) return '<span class="dash">—</span>';
    return '<div class="tag-cell">' + list.map(t =>
      `<span class="badge tag" title="${esc(t)}">${esc(t)}</span>`
    ).join('') + '</div>';
  }

  function syncCarGroupHint() {
    const el = $('#carGroupHint');
    if (!el) return;
    const groups = state.carGroups;
    if (!groups.length) {
      el.hidden = true;
      el.textContent = '';
      el.title = '';
      return;
    }
    el.hidden = false;
    el.textContent = `编组组：${groups.length === 1 ? groups[0] : groups.length + ' 组'} ×`;
    el.title = '当前精确编组组：' + groups.join(' / ') + '；点此清除';
  }

  // 主标签筛选（来自性质分布图 / 线网卡构成段）：与「性质」多选的“含该标签”区分开
  function syncKindMainHint() {
    const el = $('#kindMainHint');
    if (!el) return;
    if (!state.kMain) {
      el.hidden = true;
      el.textContent = '';
      el.title = '';
      return;
    }
    el.hidden = false;
    el.textContent = `主标签：${state.kMain} ×`;
    el.title = '当前按主标签筛选（同时承担两种角色的线路，只算市区线部分那个标签）；点此清除';
  }

  function renderLines() {
    initFilters();
    syncControls();
    const rows = currentRows();
    const total = rows.reduce((s, l) => s + (l.length || 0), 0);
    $('#lineCount').innerHTML = `<b>${rows.length}</b> / ${meta.total} 条 · ${nf.format(Math.round(total))} km`;

    const hintEl = $('#qHint');
    if (hintEl) {
      const norm = normalizeQuery(state.q);
      const raw = state.q.trim();
      if (raw && norm && norm !== raw) hintEl.innerHTML = `已忽略提问词，按「<b>${esc(norm)}</b>」筛选 · ${rows.length} 条`;
      else if (raw && !norm) hintEl.innerHTML = `已忽略提问词，显示全部 ${rows.length} 条`;
      else hintEl.innerHTML = '';
    }
    updateSpacingHint();
    syncCarGroupHint();
    syncKindMainHint();

    $('#lineTableBody').innerHTML = rows.length ? rows.map(l => {
      const extra = l.kinds.length > 1 ? `<span class="badge tag">+${l.kinds.length - 1}</span>` : '';
      const is8a = l.carsGroup === '8A' || l.carsGroup === '市域8A';
      return `<tr data-slug="${esc(l.slug)}" tabindex="-1">
        <td class="sel"><input type="checkbox" data-slug="${esc(l.slug)}"${selected.has(l.slug) ? ' checked' : ''} aria-label="选择 ${esc(l.name)}"></td>
        <td><div class="cell-line"><b>${esc(l.name)}</b><span>${esc(l.net)}</span></div></td>
        <td>${esc(cityText(l))}</td>
        <td class="cars-cell${is8a ? ' cars-8a' : ''}">${esc(l.cars || '—')}</td>
        <td class="num speed-cell"${l.speed == null ? '' : ` style="color:${speedColor(l.speed)}"`}>${l.speed == null ? '—' : l.speed}</td>
        <td class="num">${l.length == null ? '—' : f2(l.length)}</td>
        <td class="num">${l.stations == null ? '—' : l.stations}</td>
        <td class="num">${l.spacing == null ? '—' : f2(l.spacing)}</td>
        <td class="num">${l.trainsShared ? '共用' + l.trainsShared + (l.trainsOwn ? '+自有' + l.trainsOwn : '') : (l.trainsText ? esc(l.trainsText) : (l.trains == null ? '—' : l.trains))}</td>
        <td><span class="badge goa${l.goa === 'GoA4' ? ' g4' : ''}">${esc(goaLabel(l))}</span></td>
        <td><span class="badge kind" style="--c:${kindColor(l.kindMain)}" title="主标签：${esc(l.kindMain || '—')}${l.kinds.length > 1 ? '；全部标签：' + esc(l.kinds.join(' / ')) : ''}">${esc(l.kindMain || '—')}</span>${extra}</td>
        <td class="feature-cell">${tagBadges(l.tagsList)}</td>
        <td>${statusBadge(l)}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="13"><div class="empty"><b>没有符合条件的线路</b><p>${state.nets.length && state.cities.length ? '当前线网与省市没有交集。' : '试试放宽筛选，或点“重置”。'}</p><div class="empty-actions"><button type="button" data-empty-clear="net"${state.nets.length ? '' : ' hidden'}>清除线网</button><button type="button" data-empty-clear="geo"${state.cities.length ? '' : ' hidden'}>清除省市</button><button type="button" data-empty-clear="all">重置筛选</button></div></div></td></tr>`;

    if (!rows.length) {
      $$('[data-empty-clear]').forEach(btn => btn.addEventListener('click', () => {
        const what = btn.dataset.emptyClear;
        if (what === 'net' || what === 'all') {
          state.nets = [];
          if (MS.nets) MS.nets.setSelected([]);
        }
        if (what === 'geo' || what === 'all') {
          state.cities = [];
          geoRefresh();
        }
        if (what === 'all') {
          Object.assign(state, emptyFilters());
          if (MS.nets) MS.nets.setSelected([]);
          Object.keys(MS).forEach(k => MS[k].setSelected(state[k]));
          geoRefresh();
        }
        renderLines();
      }));
    }

    syncSelection(rows);
    $$('#lineTable th.sortable').forEach(th => {
      const active = th.dataset.sort === state.sort;
      th.classList.toggle('sorted', active);
      const arrow = th.querySelector('.arrow');
      if (arrow) arrow.textContent = active ? (state.dir > 0 ? '▲' : '▼') : '▼';
    });
    writeHash();
  }

  /* ---------- 线路色卡 ---------- */
  function renderColors() {
    const indexEl = $('#colorIndex');
    const groupsEl = $('#colorGroups');
    if (!indexEl || !groupsEl) return;
    const visible = new Set(L.map(l => l.slug));
    const rows = COLOR_ROWS.filter(r => visible.has(r.slug));
    if (!rows.length) {
      indexEl.innerHTML = '';
      groupsEl.innerHTML = '<p class="color-empty">颜色数据尚未生成（运行 python build.py）。</p>';
      return;
    }
    const groups = [];
    const seen = {};
    rows.forEach(r => {
      if (!seen[r.net]) {
        seen[r.net] = { net: r.net, rows: [] };
        groups.push(seen[r.net]);
      }
      seen[r.net].rows.push(r);
    });
    indexEl.innerHTML = groups.map(g =>
      `<button class="color-index-item" type="button" data-net="${esc(g.net)}">${esc(g.net)}<em>${g.rows.length}</em></button>`
    ).join('');
    groupsEl.innerHTML = groups.map((g, i) => `<section class="color-group" id="color-net-${i + 1}">
      <h3>${esc(g.net)} <em>${g.rows.length} 条</em></h3>
      <div class="color-grid">${g.rows.map(r => {
        const alt = r.alt ? `<i class="swatch" style="--c:${esc(r.alt)}"></i>` : '';
        const flag = r.conf === '中' ? '<span class="color-flag">*</span>' : '';
        const pantone = (r.pantone || '').replace(/^PANTONE\s+/i, '');
        // 来源字段对外已统一为「——」：为「—」/空时整段省略，不在提示里留「来源 ——」
        const src = String(r.src || '').trim();
        const showSrc = !!src && src.replace(/[—\-]/g, '') !== '';
        const title = ['标识色 ' + r.hex, 'PANTONE ' + (pantone || '—'), 'CMYK ' + (r.cmyk || '—')]
          .concat(showSrc ? ['来源 ' + src] : [])
          .concat(['置信度 ' + (r.conf || '—')]).join('；');
        return `<button class="color-item" type="button" data-slug="${esc(r.slug)}" title="${esc(title)}"><i class="swatch" style="--c:${esc(r.hex)}"></i>${alt}<b>${esc(r.name)}</b>${flag}<em>${esc(r.hex)}</em></button>`;
      }).join('')}</div>
    </section>`).join('');
  }

  /* ---------- 待核实 ---------- */
  function renderReview() {
    const rows = L.filter(l => l.review === 1 || l.review === 2)
      .sort((a, b) => a.review - b.review || a.net.localeCompare(b.net, 'zh'));
    const sumEl = $('#reviewSummary');
    if (sumEl) sumEl.textContent = rows.length
      ? `共 ${rows.length} 条：高优先级 ${meta.review1} 条（关键字段缺失或自相矛盾），中优先级 ${meta.review2} 条（与同类不一致或备注存疑）。`
      : `当前 0 条（高优先级 ${meta.review1} 条、中优先级 ${meta.review2} 条）。`;
    if (!rows.length) {
      const t = $('#reviewTitle'), n = $('#reviewNote');
      if (t) t.textContent = '当前没有待核实的数字';
      if (n) n.textContent = '规则只做提示，不下结论。截至 ' + meta.generated + '，自动规则能查到的问题已全部核对处理；下面说明清零的边界。';
      $('#reviewList').innerHTML = `<div class="review-empty">
        <b>清单已清零</b>
        <p>${meta.total} 条线路里，规则能查到的自相矛盾与字段缺失，截至 ${esc(meta.generated)} 已全部核对处理。</p>
        <p>但规则只覆盖“自相矛盾”和“缺失”，抓不到“数字抄错但彼此自洽”，也不保证每条都真。新增或修改线路后请重跑 <code>build.py</code>，清单会重新生成；已核对的结论留在 <code>data/核对记录.csv</code>，详情页可查。</p>
      </div>`;
      writeHash();
      return;
    }
    $('#reviewList').innerHTML = rows.map(l => {
      const fs = l.flags.filter(f => f.l === 'warn' || f.l === 'check');
      const main = fs.map(f => f.t).join('；');
      const hints = fs.map(f => f.h).filter(Boolean).map(s => s.replace(/[。；]+$/, ''));
      const color = l.review === 1 ? 'var(--danger)' : 'var(--warn)';
      return `<div class="review-item" data-slug="${esc(l.slug)}" style="--c:${color}">
        <div class="review-p">${l.review === 1 ? 'P1' : 'P2'}</div>
        <div class="review-main">
          <b>${esc(l.name)}</b><span class="meta">${esc(l.net)} · ${esc(cityText(l))}${l.cars ? ' · ' + esc(l.cars) : ''}${l.speed ? ' · ' + l.speed + ' km/h' : ''}</span>
          <p>${esc(main)}</p>
          ${hints.length ? `<p class="review-hint">核对线索：${esc(hints.join('；'))}</p>` : ''}
        </div>
        <div class="review-flags">${fs.map(f => `<span class="badge tag">${esc(FLAG_LABEL[f.c] || f.c)}</span>`).join('')}</div>
      </div>`;
    }).join('');
    $$('#reviewList [data-slug]').forEach(item => item.addEventListener('click', () => showLine(item.dataset.slug)));
    writeHash();
  }

  /* ---------- 详情抽屉 ---------- */
  // 详情弹窗的「颜色」行：色块 + 色号 + PANTONE/CMYK；有副色时再接一个副色块。
  // 取不到色卡数据（colors.js 未加载 / 该线路缺行）时显示「待补」，不做任何猜测。
  function colorRowHtml(l) {
    const r = COLOR_BY_SLUG[l.slug];
    if (!r || !r.hex) return '待补';
    const pantone = String(r.pantone || '').replace(/^PANTONE\s+/i, '').trim();
    let html = `<i class="swatch" style="--c:${esc(r.hex)}"></i> ${esc(r.hex)}`
      + ` · PANTONE ${esc(pantone || '—')} · CMYK ${esc(r.cmyk || '—')}`;
    if (r.alt) html += ` · 副色 <i class="swatch" style="--c:${esc(r.alt)}"></i> ${esc(r.alt)}`;
    return html;
  }

  function drawerFocusables() {
    return $$('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])', $('#drawer'))
      .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
  }
  function restoreDrawerFocus() {
    const target = lastFocus;
    lastFocus = null;
    if (target && target !== document.body && document.contains(target) && typeof target.focus === 'function') target.focus();
    if ($('#drawer').contains(document.activeElement) && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
  }
  function trapDrawerFocus(e) {
    if (!openSlug || e.key !== 'Tab') return;
    const f = drawerFocusables();
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    const inside = $('#drawer').contains(document.activeElement);
    if (!inside) { e.preventDefault(); (e.shiftKey ? last : first).focus(); return; }
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  }

  function showLine(slug, push) {
    const l = L.find(x => x.slug === slug);
    if (!l) {
      setHistory('replaceState', null, '#/' + state.view + qs());
      return;
    }
    if (!openSlug) lastFocus = document.activeElement;
    openSlug = slug;
    const flags = l.flags;
    const openFlags = flags.filter(f => !f.v && (f.l === 'warn' || f.l === 'check'));
    const infoFlags = flags.filter(f => !f.v && f.l === 'info');
    const doneFlags = flags.filter(f => f.v);
    const vrecs = l.verified || [];
    const netShared = (meta.netSharedTrains || {})[l.net] || 0;
    const sharedTrains = l.trainsShared || (l.trains == null ? netShared : 0);
    const sharedWith = l.trainsSharedWith || '同线网其他线路';
    const ownTrains = l.trainsOwn || 0;
    const trainText = l.trainsText || (
      sharedTrains
        ? (ownTrains
            ? '共用' + fmt(sharedTrains) + '+自有' + fmt(ownTrains) + ' '
            : '共用 ' + fmt(sharedTrains) + ' ')
        : (ownTrains ? '自有 ' + fmt(ownTrains) + ' ' : fmt(l.trains)));

    const tagBadges = l.tagsList.map(t => `<span class="badge tag">${esc(t)}</span>`).join('');
    // 主标签（市区线部分）排在第一个，其余角色跟在后面，避免「第一个标签就是主标签」的误读
    const kindOrdered = [l.kindMain].concat((l.kinds || []).filter(k => k !== l.kindMain));
    const kindBadges = kindOrdered.filter(Boolean)
      .map(k => `<span class="badge kind" style="--c:${kindColor(k)}">${esc(k)}</span>`).join('');

    const lc = lineColorOf(l);
    const headStyle = lc && lc.hex
      ? `--c:${lc.hex}` + (lc.bg ? ';--c-bg:' + lc.bg : '')
      : `--c:${kindColor(l.kindMain)}`;

    $('#drawer').innerHTML = `
      <div class="drawer-head" style="${headStyle}">
        <button class="drawer-close" id="drawerClose" aria-label="关闭">×</button>
        <div class="drawer-net">${esc(l.net)}</div>
        <div class="drawer-title">${esc(l.name)}</div>
        <div class="drawer-tags">
          ${kindBadges}${tagBadges}
          <span class="badge goa${l.goa === 'GoA4' ? ' g4' : ''}">${esc(l.goaNA ? 'GoA 不适用' : (l.goa || 'GoA 未注明'))}</span>
          <span class="badge conf ${l.conf}">完整度 ${l.conf}</span>
        </div>
      </div>
      <div class="drawer-body">
        <div class="metric-grid">
          <div class="metric"><div class="k">编组</div><div class="v">${esc(l.cars || '—')}</div></div>
          <div class="metric"><div class="k">最高运营时速</div><div class="v">${l.speed == null ? '—' : l.speed}<small>km/h</small></div></div>
          <div class="metric"><div class="k">运营里程</div><div class="v">${l.length == null ? '—' : f2(l.length)}<small>km</small></div></div>
          <div class="metric"><div class="k">车站数</div><div class="v">${fmt(l.stations)}<small>座</small></div></div>
          <div class="metric"><div class="k">平均站间距</div><div class="v">${l.spacing == null ? '—' : f2(l.spacing)}<small>km</small></div></div>
          <div class="metric"><div class="k">配属列车</div><div class="v">${trainText}<small>${l.trainsText ? '' : '列'}</small></div></div>
        </div>

        <dl class="dl">
          <dt>所在城市</dt><dd>${esc(cityText(l))}</dd>
          ${l.carsGroup && l.carsGroup !== l.cars ? `<dt>编组分组</dt><dd>${esc(l.carsGroup)}</dd>` : ''}
          ${l.carsMixed ? `<dt>可编组</dt><dd>${esc((l.carsKeys || []).join(' / '))}</dd>` : ''}
          ${sharedTrains ? `<dt>配属口径</dt><dd>${ownTrains ? `参与市区线共用 ${sharedTrains} 列，单线不重复计；另有 ${ownTrains} 列${l.trainsOwnType ? ' ' + esc(l.trainsOwnType) + ' 常态专用（可车务调动）' : ' 常态专用（可车务调动）'}` : `与${esc(sharedWith)}共用 ${sharedTrains} 列，单线不重复计`}</dd>` : ''}
          <dt>制造商</dt><dd>${esc(l.maker || '—')}</dd>
          <dt>PIDS</dt><dd>${esc(l.pids || '—')}</dd>
          <dt>性质</dt><dd>${esc(l.kindRaw || '—')}${l.kinds.length > 1 ? `<span class="kind-main-hint">主标签：${esc(l.kindMain)}</span>` : ''}</dd>
          <dt>特点</dt><dd>${esc(l.tagsRaw || '—')}</dd>
          <dt>颜色</dt><dd>${colorRowHtml(l)}</dd>
        </dl>

        ${l.note ? `<div class="drawer-section"><h4>备考</h4><div class="quote">${esc(l.note)}</div></div>` : ''}
        ${l.gripe ? `<div class="drawer-section"><h4>吐槽</h4><div class="quote">${esc(l.gripe)}</div></div>` : ''}
        ${openFlags.length ? `<div class="drawer-section"><h4>待核实项 ${openFlags.length}</h4>
          <div class="flag-list">${openFlags.map(f => `<div class="flag ${f.l}"><i></i><span>${esc(f.t)}${f.h ? `<em class="flag-hint">核对线索：${esc(f.h)}</em>` : ''}</span></div>`).join('')}</div>
        </div>` : (doneFlags.length ? '' : `<div class="drawer-section"><h4>待核实项</h4><p style="color:var(--muted);font-size:12.5px;margin:0">自动规则未发现明显矛盾。这不代表数字一定正确。</p></div>`)}
        ${infoFlags.length ? `<div class="drawer-section"><h4>自动提示 ${infoFlags.length}</h4>
          <div class="flag-list">${infoFlags.map(f => `<div class="flag info"><i></i><span>${esc(f.t)}</span></div>`).join('')}</div>
        </div>` : ''}
        ${doneFlags.length ? `<div class="drawer-section"><h4>规则命中但已核实 ${doneFlags.length}</h4>
          <div class="flag-list">${doneFlags.map(f => `<div class="flag ok"><i></i><span>${esc(f.t)}<em class="flag-hint">结论：${esc(f.v)}</em></span></div>`).join('')}</div>
        </div>` : ''}
        ${vrecs.length ? `<div class="drawer-section"><h4>核对记录 ${vrecs.length}</h4>
          <div class="vlist">${vrecs.map(v => `<div class="vitem">
            <div class="vhead"><span class="badge tag">${esc(FLAG_LABEL[v.c] || v.c)}</span><span class="vres${(v.r === '已核实' || v.r === '口径说明') ? ' ok' : ''}">${esc(v.r)}</span><span class="vdate">${esc(v.d)}</span></div>
            <p>${esc(v.t)}</p>
            ${v.u ? `<a href="${esc(v.u)}" target="_blank" rel="noopener noreferrer">${esc(v.s || v.u)}</a>` : ''}
            ${v.u2 ? `<a class="vs" href="${esc(v.u2)}" target="_blank" rel="noopener noreferrer">佐证来源</a>` : ''}
          </div>`).join('')}</div>
        </div>` : ''}

        <div class="drawer-foot">
          <button class="btn" id="drawerSameNet">同线网线路</button>
          <button class="btn ghost" id="drawerCopy">复制链接</button>
        </div>
      </div>`;

    $('#drawerClose').addEventListener('click', () => hideLine(true));
    $('#drawerCopy').addEventListener('click', () => {
      const url = location.href.split('#')[0] + '#/line/' + l.slug;
      const done = () => { $('#drawerCopy').textContent = '已复制'; };
      const fallback = () => {
        const ta = document.createElement('textarea');
        ta.value = url;
        ta.style.cssText = 'position:fixed;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); done(); } catch (e) { /* 忽略 */ }
        ta.remove();
      };
      if (navigator.clipboard && window.isSecureContext) {
        navigator.clipboard.writeText(url).then(done).catch(fallback);
      } else {
        fallback();
      }
    });
    $('#drawerSameNet').addEventListener('click', () => {
      hideLine(false); applyFilters({ net: l.net });
    });

    $('#drawer').classList.add('on');
    $('#drawer').setAttribute('aria-hidden', 'false');
    $('#drawerMask').classList.add('on');
    document.body.classList.add('locked');
    $('#drawerClose').focus();
    if (push !== false && !/#\/line\//.test(location.hash)) setHistory('pushState', { line: slug }, '#/line/' + slug);
  }

  function hideLine(useBack) {
    if (!openSlug) return;
    openSlug = null;
    $('#drawer').classList.remove('on');
    $('#drawer').setAttribute('aria-hidden', 'true');
    $('#drawerMask').classList.remove('on');
    document.body.classList.remove('locked');
    restoreDrawerFocus();
    if (useBack && history.state && history.state.line) history.back();
    else setHistory('replaceState', null, '#/' + state.view + qs());
  }

  /* ---------- 事件 ---------- */
  function bind() {
    // 页签/跳转按钮是页面级导航：先清掉上一页的 sec/dq，避免把 #/data?sec= 带进版权页
    $$('.tab').forEach(b => b.addEventListener('click', () => {
      state.sec = '';
      state.dq = false;
      setView(b.dataset.view, true);
    }));
    $$('[data-goto]').forEach(b => b.addEventListener('click', e => {
      e.preventDefault();
      state.sec = '';
      state.dq = false;
      setView(b.dataset.goto, true);
    }));

    // 线路色卡：线网索引滚动到分组，点线路打开详情
    const colorIndexEl = $('#colorIndex');
    if (colorIndexEl) colorIndexEl.addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('.color-index-item') : null;
      if (!btn) return;
      const idx = $$('.color-index-item', colorIndexEl).indexOf(btn);
      const group = $$('#colorGroups .color-group')[idx];
      if (group) group.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    const colorGroupsEl = $('#colorGroups');
    if (colorGroupsEl) colorGroupsEl.addEventListener('click', e => {
      const item = e.target.closest ? e.target.closest('.color-item') : null;
      if (item) showLine(item.dataset.slug);
    });

    // 数据说明页 / 版权页目录与标题锚点：站内跳转，不整页刷新（两页各一套路由前缀）
    [['#view-data', '#/data'], ['#view-copyright', '#/copyright']].forEach(pair => {
      const viewEl = $(pair[0]);
      if (!viewEl) return;
      const prefix = pair[1];
      viewEl.addEventListener('click', e => {
        const a = e.target.closest ? e.target.closest('a.toc-link, a.h-anchor') : null;
        if (!a) return;
        if (a.dataset.dq) {
          e.preventDefault();
          state.sec = '';
          state.dq = true;
          setHistory('pushState', null, '#/data' + qs());
          focusDataQuality();
          return;
        }
        const href = a.getAttribute('href') || '';
        if (href.indexOf(prefix + '?sec=') !== 0) return;
        e.preventDefault();
        const sec = decodeURIComponent(href.slice((prefix + '?sec=').length));
        state.sec = sec;
        if (prefix === '#/data') state.dq = false;
        setHistory('pushState', null, prefix + qs());
        if (isTocView(state.view) && state.view !== 'data') focusSection(sec);
        else scrollToSection(sec);
      });
    });

    let t;
    $('#globalSearch').addEventListener('input', e => {
      clearTimeout(t);
      const v = e.target.value;
      t = setTimeout(() => {
        state.q = v;
        if (state.view !== 'lines') { setView('lines', false); }
        renderLines();
        setHistory('replaceState', null, '#/lines' + qs());
      }, 90);
    });

    let carsTimer;
    $('#fCars').addEventListener('input', e => {
      clearTimeout(carsTimer);
      const v = e.target.value;
      carsTimer = setTimeout(() => {
        state.cars = v;
        state.carGroups = [];
        if (state.view !== 'lines') setView('lines', false);
        renderLines();
        setHistory('replaceState', null, '#/lines' + qs());
      }, 120);
    });
    let spacingTimer;
    ['fSpacingMin', 'fSpacingMax'].forEach(id => {
      $('#' + id).addEventListener('input', () => {
        clearTimeout(spacingTimer);
        spacingTimer = setTimeout(() => {
          state.spacingMin = $('#fSpacingMin').value;
          state.spacingMax = $('#fSpacingMax').value;
          if (state.view !== 'lines') setView('lines', false);
          renderLines();
        }, 250);
      });
    });
    $('#btnReset').addEventListener('click', () => {
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1 });
      selected.clear();
      $('#globalSearch').value = '';
      renderLines();
    });

    $('#carGroupHint').addEventListener('click', () => {
      state.carGroups = [];
      renderLines();
      setHistory('replaceState', null, '#/lines' + qs());
    });

    $('#kindMainHint').addEventListener('click', () => {
      state.kMain = '';
      renderLines();
      setHistory('replaceState', null, '#/lines' + qs());
    });

    $('#selAll').addEventListener('change', e => {
      const rows = currentRows();
      if (e.target.checked) rows.forEach(l => selected.add(l.slug));
      else rows.forEach(l => selected.delete(l.slug));
      renderLines();
    });

    $('#lineTableBody').addEventListener('change', e => {
      const cb = e.target.closest('input[data-slug]');
      if (!cb) return;
      if (cb.checked) selected.add(cb.dataset.slug);
      else selected.delete(cb.dataset.slug);
      syncSelection();
    });

    $('#lineTableBody').addEventListener('click', e => {
      // 勾选格整格可点（R032）：点格子=切换勾选，不打开详情
      const cell = e.target.closest('td.sel');
      if (cell && !e.target.closest('input')) {
        const cb = cell.querySelector('input[data-slug]');
        if (cb) {
          cb.checked = !cb.checked;
          cb.dispatchEvent(new Event('change', { bubbles: true }));
        }
        return;
      }
      const tr = e.target.closest('tr[data-slug]');
      if (!tr || e.target.closest('input')) return;
      tr.focus();
      showLine(tr.dataset.slug);
    });

    $$('#lineTable th.sortable').forEach(th => th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (state.sort === k) state.dir = -state.dir;
      else { state.sort = k; state.dir = 1; }
      renderLines();
    }));

    $('#btnExport').addEventListener('click', () => {
      const rows = selected.size ? L.filter(l => selected.has(l.slug)) : currentRows();
      const head = ['所属线网', '线路名称', '所在城市', '编组', '编组分组', '可编组', '最高运营时速', '运营里程km', '车站数', '平均站间距km', '主要车辆制造商', '自动化运行程度', '配属列车数', 'PIDS', '线路性质', '线路特点', '备考', '吐槽', '数据等级'];
      const body = rows.map(l => [l.net, l.name, l.city, l.cars, l.carsGroup, (l.carsKeys || []).join('；'), l.speed, l.length, l.stations, l.spacing, l.maker, l.goa, l.trainsShared ? '共用' + l.trainsShared + (l.trainsOwn ? '+自有' + l.trainsOwn : '') : (l.trainsText || l.trains), l.pids, l.kindRaw, l.tagsRaw, l.note, l.gripe, l.conf]);
      const csv = [head].concat(body).map(r => r.map(c => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
      const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '轨道线路_' + (selected.size ? '所选' : '筛选') + rows.length + '条.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    });

    $('#drawerMask').addEventListener('click', () => hideLine(true));
    $('#drawer').addEventListener('keydown', trapDrawerFocus);

    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && openSlug) hideLine(true);
      if (e.key === '/' && document.activeElement !== $('#globalSearch')) {
        e.preventDefault(); $('#globalSearch').focus();
      }
    });

    window.addEventListener('popstate', () => {
      const m = location.hash.match(/^#\/line\/([a-z]{3}-\d{3})$/);
      if (m) showLine(m[1], false);
      else {
        if (openSlug) {
          openSlug = null;
          $('#drawer').classList.remove('on');
          $('#drawer').setAttribute('aria-hidden', 'true');
          $('#drawerMask').classList.remove('on');
          document.body.classList.remove('locked');
          restoreDrawerFocus();
        }
        readHash();
        $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + state.view));
        $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === state.view));
        if (state.view === 'lines') renderLines();
        else if (state.view === 'data') {
          renderReview();
          buildDataToc();
          if (state.sec) focusSection(state.sec);
          else focusDataQuality();
        }
        else if (state.view === 'copyright') {
          buildToc('#copyrightProse', '#copyrightTocNav', '#/copyright');
          if (state.sec) focusSection(state.sec);
        }
        else if (state.view === 'nets') renderNets();
        else if (state.view === 'colors') renderColors();
      }
    });
  }

  /* ---------- 启动 ---------- */
  renderContent();
  renderStats();
  initFootQuote();
  renderChartNets();
  renderChartCars();
  renderChartGoa();
  renderChartSpeed();
  renderChartKinds();
  renderChartScatter();
  renderHealth();
  renderNets();
  bind();

  const lineMatch = location.hash.match(/^#\/line\/([a-z]{3}-\d{3})$/);
  if (lineMatch) {
    setView('overview', false);
    showLine(lineMatch[1], false);
  } else {
    readHash();
    setView(state.view, false);
    if (state.view === 'lines') { syncControls(); }
  }

  /* ---------- 自检（?selftest=1）----------
     只测「行为」和「规则」：
     - 不写死数据条数：期望值由 L / meta 现场推导，或用合成样本测规则；
     - 静态 DOM 与文件形态在 tools/check_site.py；数据不变量在 build.py；
     - 数据版本变化只在【数据版本】里报告，不判失败。
     新增：在对应 group 里写 t.ok('一句话说明', 条件)；需要对比期望值时用 t.eq。
  */
  if (/[?&]selftest=1/.test(location.search)) {
    const log = [];
    let pass = 0, fail = 0, groups = 0;
    const t = {
      group(name) { groups += 1; log.push('\n【' + name + '】'); },
      ok(name, cond, detail) {
        if (cond) { pass += 1; log.push('PASS ' + name); }
        else { fail += 1; log.push('FAIL ' + name + (detail ? '（' + detail + '）' : '')); }
      },
      eq(name, actual, expected) { t.ok(name, actual === expected, '实际 ' + actual + '，期望 ' + expected); },
      reset() {
        Object.assign(state, emptyFilters(), { sort: 'net', dir: 1 });
        selected.clear();
        setView('lines', false);
      }
    };
    const tStart = performance.now();
    try {
      /* 数据形态与内容管线 */
      t.group('数据与内容');
      t.ok('线路数据非空', L.length > 0);
      t.eq('线路数与 meta.total 一致', L.length, meta.total);
      t.ok('slug 格式统一', L.every(l => /^[a-z]{3}-\d{3}$/.test(l.slug)));
      t.eq('slug 唯一', new Set(L.map(l => l.slug)).size, L.length);
      t.ok('content.js 各块齐全', !!window.CONTENT && !!window.CONTENT.hero
        && ['about', 'method', 'contact', 'copyright', 'thanks'].every(k => (window.CONTENT[k] || '').length > 0));
      t.ok('关于我们已渲染', !!$('#aboutProse h2') && $('#aboutProse').textContent.includes('关于我们'));
      t.ok('联系页已渲染', !!$('#contactProse h2') && $('#contactProse').textContent.includes('联系我们'));
      t.ok('数据说明已渲染', $$('#methodProse h3').length >= 6
        && $('#methodProse').textContent.includes('数据说明'));
      const methodImg = $('#methodProse img');
      t.ok('流程图使用 assets 路径', !!methodImg && methodImg.getAttribute('src').indexOf('assets/') === 0);
      const crLink = $('#aboutProse a[href="#/copyright"]');
      t.ok('关于我们里的版权链接是站内链接', !!crLink && !crLink.getAttribute('target'));
      t.ok('页脚一言有内容', ($('#footQuoteText') || {}).textContent.trim().length > 0);
      t.ok('页脚一言有出处', ($('#footQuoteSrc') || {}).textContent.trim().length > 0);
      t.eq('线网标题与 meta 一致', $('#netCountTitle').textContent, meta.netCount + ' 个线网');
      const hrefOf = id => { const a = document.getElementById(id); return a ? a.getAttribute('href') : null; };
      t.eq('页脚关于我们链接', hrefOf('footAbout'), '#/about');
      t.eq('页脚联系我们链接', hrefOf('footContact'), '#/contact');
      t.eq('页脚版权链接', hrefOf('footCopyright'), '#/copyright');

      /* 首页图表与散点 */
      t.group('首页');
      setView('overview', false);
      t.ok('hero 已渲染', $('#heroTitle').textContent.trim().length > 0
        && $('#heroLead').textContent.trim().length > 20);
      t.ok('六张图都有内容', ['chartNets', 'chartCars', 'chartGoa', 'chartSpeed', 'chartKinds', 'chartScatter']
        .every(id => { const el = document.getElementById(id); return el && el.children.length > 0; }));

      const carSeg = $('#chartCars circle[data-car-groups="6B"]');
      const sixB = L.filter(l => l.carsGroup === '6B').length;
      t.ok('编组圆环可点', !!carSeg);
      if (carSeg) {
        carSeg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        t.eq('圆环按 6B 筛选', currentRows().length, sixB);
        t.ok('编组组 chip 可清除', !$('#carGroupHint').hidden && $('#carGroupHint').textContent.includes('6B'));
        state.carGroups = ['4B'];
        t.eq('圆环按 4B 筛选', currentRows().length, L.filter(l => l.carsGroup === '4B').length);
        const otherSeg = $('#chartCars circle[data-car-groups*="|"]');
        const otherGroups = otherSeg ? otherSeg.dataset.carGroups.split('|') : [];
        state.carGroups = otherGroups;
        t.eq('圆环“其他”按组筛选', currentRows().length,
          L.filter(l => otherGroups.includes(l.carsGroup)).length);
        $('#btnReset').click();
        t.ok('重置清空编组组', state.carGroups.length === 0 && $('#carGroupHint').hidden);
      }

      const baseSpan = SCATTER.base.x1 - SCATTER.base.x0;
      scatterZoomAt(SCATTER.W / 2, SCATTER.H / 2, 2);
      t.ok('散点图可放大', scatterDomain.x1 - scatterDomain.x0 < baseSpan - 1);
      t.ok('散点点半径 4–8', scatterRadius() > 4 && scatterRadius() <= 8);
      scatterReset();
      t.ok('散点图重置回默认视野', Math.abs((scatterDomain.x1 - scatterDomain.x0) - baseSpan) < 1e-6);
      const sc = $('#scatterSvg circle');
      const scRect = sc.getBoundingClientRect();
      const scOpts = { bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0,
        clientX: scRect.left + scRect.width / 2, clientY: scRect.top + scRect.height / 2 };
      sc.dispatchEvent(new PointerEvent('pointerdown', scOpts));
      sc.dispatchEvent(new PointerEvent('pointerup', scOpts));
      $('#scatterSvg').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      t.ok('散点点开详情（指针捕获后）', $('#drawer').classList.contains('on')
        && $('.drawer-title').textContent === (L.find(x => x.slug === sc.dataset.slug) || {}).name);
      hideLine(false);

      /* 线网卡片 */
      t.group('线网');
      setView('nets', false);
      t.eq('线网卡片数', $$('#netGrid .net-card').length, meta.netCount);
      t.ok('每张卡都有性质构成段', $$('#netGrid .net-card').every(c => c.querySelectorAll('.mix-seg').length > 0));
      t.ok('构成条没有嵌套按钮', $$('#netGrid button button').length === 0);
      const firstSeg = $('#netGrid .mix-seg');
      const firstCard = firstSeg.closest('.net-card');
      const segNet = firstCard.dataset.net;
      const segKind = firstSeg.dataset.kind;
      firstSeg.click();
      t.ok('点构成段按主标签筛', state.nets.includes(segNet) && state.kMain === segKind);
      t.eq('主标签筛选条数=构成段计数', currentRows().length,
        L.filter(l => l.net === segNet && l.kindMain === segKind).length);
      t.ok('主标签筛后每行都命中主标签', $$('#lineTableBody tr[data-slug]').length > 0
        && currentRows().every(l => l.kindMain === segKind));
      t.ok('主标签 chip 可见且可清除', !!$('#kindMainHint') && !$('#kindMainHint').hidden
        && $('#kindMainHint').textContent.includes(segKind));
      $('#kindMainHint').click();
      t.ok('清除主标签后只剩线网筛选', state.kMain === ''
        && currentRows().length === L.filter(l => l.net === segNet).length);
      // 多标签线路：主标签只有一个，但「性质」多选按“含该标签”仍能命中
      state.nets = [];
      state.kinds = [];
      state.kMain = '';
      const multiKind = L.find(l => (l.kinds || []).length > 1 && l.kindMain !== l.kinds[0]);
      if (multiKind) {
        state.kinds = [multiKind.kinds[0]];
        t.ok('性质多选按含标签命中', currentRows().some(l => l.slug === multiKind.slug));
        state.kinds = [];
        state.kMain = multiKind.kinds[0];
        t.ok('主标签筛选排除非主标签线路', !currentRows().some(l => l.slug === multiKind.slug));
        state.kMain = '';
      }

      /* 线路库：表格、筛选、规则 */
      t.group('线路库');
      t.reset();
      t.eq('表格行数', $$('#lineTableBody tr[data-slug]').length, L.length);
      const multiLine = L.find(x => (x.cities || []).length > 1);
      if (multiLine) {
        const multiCell = document.querySelector(`#lineTableBody tr[data-slug="${multiLine.slug}"] td:nth-child(3)`);
        t.eq('多城市表格显示 /', multiCell && multiCell.textContent, multiLine.cities.join(' / '));
      }
      const row = $('#lineTableBody tr[data-slug]');
      const rowLine = L.find(x => x.slug === row.dataset.slug);
      row.click();
      t.ok('点行打开详情并写入 slug URL', $('#drawer').classList.contains('on')
        && location.hash === '#/line/' + rowLine.slug);
      t.ok('详情标题正确', ($('.drawer-title') || {}).textContent === rowLine.name);
      if (multiLine) {
        showLine(multiLine.slug, false);
        const cityDt = Array.from(document.querySelectorAll('#drawer .dl dt')).find(dt => dt.textContent === '所在城市');
        t.eq('多城市详情显示 /', cityDt && cityDt.nextElementSibling.textContent, multiLine.cities.join(' / '));
      }
      hideLine(false);

      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, nets: ['上海', '北京'] });
      const multiRows = currentRows();
      t.ok('多选线网（同维度取或）', multiRows.length > 0
        && multiRows.every(l => ['上海', '北京'].includes(l.net))
        && ['上海', '北京'].every(n => multiRows.some(l => l.net === n)));
      t.eq('多选写 URL 用逗号', new URLSearchParams(qs().slice(1)).get('net'), '上海,北京');
      t.ok('每条线都有省级归属', L.every(l => (l.provinces || []).length > 0));
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, cities: ['南京', '合肥'] });
      const geoRows = currentRows();
      t.ok('省市多选跨省', geoRows.length > 0
        && geoRows.every(l => (l.cities || []).includes('南京') || (l.cities || []).includes('合肥')));
      t.eq('省市写 URL', new URLSearchParams(qs().slice(1)).get('city'), '南京,合肥');
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, nets: ['上海'], cities: ['南京'] });
      t.eq('线网与省市无交集', currentRows().length, 0);
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, nets: ['上海', '北京'] });
      state.goas = ['GoA4'];
      const comboRows = currentRows();
      t.ok('不同维度取且', comboRows.length > 0
        && comboRows.every(l => ['上海', '北京'].includes(l.net) && l.goa === 'GoA4'));
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, kinds: ['干线', '快线'] });
      t.ok('性质多选取或', currentRows().every(l => (l.kinds || []).some(k => ['干线', '快线'].includes(k))));

      const seaLines = L.filter(l => (l.tagsList || []).includes('跨海线')).length;
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, tags: ['跨海线'] });
      t.eq('特点筛选命中数', currentRows().length, seaLines);
      t.eq('筛选写入 URL', new URLSearchParams(qs().slice(1)).get('tag'), '跨海线');
      state.q = '全国有多少跨海线路';
      t.eq('提问词归一化后命中', currentRows().length, seaLines);

      const inSpacing = l => l.spacing != null && l.spacing >= 1 && l.spacing <= 1.5;
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1 });
      state.spacingMin = '1'; state.spacingMax = '1.5';
      const spacingRows = currentRows();
      t.ok('站距范围筛选（每行都在区间内）', spacingRows.length > 0 && spacingRows.every(inSpacing));
      t.eq('站距范围命中数', spacingRows.length, L.filter(inSpacing).length);
      state.spacingMin = '2'; state.spacingMax = '1';
      renderLines();
      t.ok('非法站距提示且不生效', $$('#lineTableBody tr[data-slug]').length === L.length
        && !$('#spacingHint').hidden && $('#spacingField').classList.contains('invalid'));
      state.spacingMin = ''; state.spacingMax = '';

      const minInput = $('#fSpacingMin');
      t.ok('站距输入是文本（可保留小数点）', minInput.type === 'text'
        && minInput.getAttribute('inputmode') === 'decimal');
      t.ok('“1.”按 1 解析', parseSpacingBound('1.').value === 1 && !parseSpacingBound('1.').invalid);
      state.spacingMin = '1.';
      minInput.focus();
      minInput.value = '1.';
      syncControls();
      t.eq('聚焦时不被回写', minInput.value, '1.');
      minInput.blur();

      t.ok('C 与市域C 解析互斥', parseCarKey('4C').family === 'C' && !parseCarKey('4C').regional
        && parseCarKey('市域4C').family === 'C' && parseCarKey('市域4C').regional);
      t.ok('市域4C 不匹配 4C', !matchCars({ cars: '市域4C', carsKeys: ['市域4C'], regional: true }, '4C'));
      t.ok('4C 不匹配 市域4C', !matchCars({ cars: '4C', carsKeys: ['4C'], regional: false }, '市域4C'));
      t.ok('8A 可选择市域', matchCars({ cars: '8A', carsKeys: ['8A'], regional: false }, '8A')
        && matchCars({ cars: '市域8A', carsKeys: ['市域8A'], regional: true }, '8A'));
      t.ok('6准B 走原始写法兜底', matchCars({ cars: '6准B', carsKeys: ['6B'], regional: false }, '6准B'));

      const firstCb = $('#lineTableBody input[data-slug]');
      firstCb.click();
      t.ok('勾选加入并显示“导出所选”', selected.size === 1 && firstCb.checked
        && $('#btnExport').textContent.includes('导出所选') && !$('#selHint').hidden
        && !$('#drawer').classList.contains('on'));
      $('#selAll').click();
      t.eq('全选当前筛选', selected.size, currentRows().length);
      $('#btnReset').click();
      t.ok('重置清空选择', selected.size === 0
        && $('#btnExport').textContent === '导出 CSV' && $('#selHint').hidden);

      // 勾选格整格可点（R032）：点偏了也不该弹详情
      const cellTr = $$('#lineTableBody tr[data-slug]')[1];
      const cellTd = cellTr.querySelector('td.sel');
      const cellCb = cellTd.querySelector('input[data-slug]');
      const cbBefore = cellCb.checked;
      cellTd.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      t.ok('勾选格整格可点且不弹详情',
        cellCb.checked !== cbBefore && !$('#drawer').classList.contains('on'));
      cellTd.dispatchEvent(new MouseEvent('click', { bubbles: true }));

      /* 详情弹窗 */
      t.group('详情');
      const dRow = $('#lineTableBody tr[data-slug]');
      dRow.click();
      t.ok('详情是居中对话框', $('#drawer').getAttribute('role') === 'dialog'
        && $('#drawer').getAttribute('aria-modal') === 'true');
      t.ok('打开后焦点在关闭按钮', document.activeElement && document.activeElement.id === 'drawerClose');
      const dRect = $('#drawer').getBoundingClientRect();
      t.ok('详情水平居中', Math.abs(dRect.left + dRect.width / 2 - innerWidth / 2) < 2);
      hideLine(false);
      t.ok('关闭后焦点不在弹窗内', !$('#drawer').contains(document.activeElement));

      /* 线路色卡 */
      t.group('色卡');
      setView('colors', false);
      t.eq('色卡条目数等于线路数', $$('#colorGroups .color-item').length, L.length);
      t.ok('色卡索引按钮不竖排', $('#colorIndex .color-index-item')
        && getComputedStyle($('#colorIndex .color-index-item')).whiteSpace === 'nowrap'
        && $('#colorIndex .color-index-item').getBoundingClientRect().height < 60);
      t.ok('色卡每条线路都有色块', $$('#colorGroups .color-item').every(it => {
        const sw = it.querySelector('.swatch');
        return !!sw && sw.style.getPropertyValue('--c').trim().length > 0;
      }));
      const firstColor = $('#colorGroups .color-item');
      if (firstColor) {
        const colorLine = L.find(x => x.slug === firstColor.dataset.slug);
        const colorDef = colorLine && lineColorOf(colorLine);
        firstColor.click();
        t.eq('色卡点条目打开详情', ($('#drawer .drawer-title') || {}).textContent, colorLine && colorLine.name);
        const headEl = $('#drawer .drawer-head');
        const probe = document.createElement('i');
        probe.style.color = (colorDef && colorDef.hex) || '';
        document.body.appendChild(probe);
        const hexRgb = getComputedStyle(probe).color;
        probe.remove();
        t.ok('详情抬头用线路标识色', !!colorDef && !!headEl
          && getComputedStyle(headEl).borderTopColor === hexRgb);
        // R055：详情单独列「颜色」行（色块 + 色号 + PANTONE/CMYK），不写「待补」以外的猜测
        const cDt = $$('#drawer .dl dt').filter(dt => dt.textContent.trim() === '颜色')[0] || null;
        const cDd = cDt ? cDt.nextElementSibling : null;
        t.ok('详情有颜色行', !!cDt && !!cDd);
        const cSw = cDd ? cDd.querySelector('.swatch') : null;
        t.ok('颜色行有色块与色值', !!cSw && cSw.style.getPropertyValue('--c').trim().length > 0
          && !!cDd && /#[0-9A-Fa-f]{6}/.test(cDd.textContent)
          && cDd.textContent.includes('PANTONE') && cDd.textContent.includes('CMYK'),
          cDd ? cDd.textContent.trim() : '没有 dd');
        const cSwR = cSw ? cSw.getBoundingClientRect() : { width: 0, height: 0 };
        t.ok('颜色行色块有实际尺寸', cSwR.width >= 30 && cSwR.height >= 10,
          Math.round(cSwR.width) + '×' + Math.round(cSwR.height));
        hideLine(false);
      } else {
        t.ok('色卡点条目打开详情', false, '没有色卡条目');
        t.ok('详情抬头用线路标识色', false, '没有色卡条目');
      }
      t.ok('线路表没有颜色列', $$('#lineTable thead th').length === 13 && !$('#lineTableBody .swatch'));
      t.ok('站点地图有色卡入口', $$('#view-sitemap a').some(a => a.getAttribute('href') === '#/colors'));
      setView('lines', false);

      /* 数据说明页：数据质量、目录、锚点 */
      t.group('数据说明页');
      state.dq = true;
      setView('data', true);
      t.ok('数据质量段存在', !!$('#data-quality #reviewSummary'));
      t.eq('待核实列表与 meta 一致', $$('#data-quality #reviewList .review-item').length,
        meta.review1 + meta.review2);
      t.ok('dq=1 写入地址栏', location.hash.includes('dq=1'));
      const vLine = L.find(x => (x.verified || []).length);
      t.ok('存在带核对记录的样例', !!vLine);
      if (vLine) {
        showLine(vLine.slug, false);
        t.eq('核对记录渲染', $$('#drawer .vitem').length, vLine.verified.length);
        hideLine(false);
      }
      const secLinks = $$('#dataTocNav a').filter(a =>
        (a.getAttribute('href') || '').indexOf('#/data?sec=') === 0);
      t.ok('目录项齐全', secLinks.length >= 10);
      t.ok('标题都有 id', $$('#methodProse h2, #methodProse h3').every(h => !!h.id));
      const tocTarget = secLinks[Math.min(3, secLinks.length - 1)];
      const targetId = decodeURIComponent(tocTarget.getAttribute('href').replace('#/data?sec=', ''));
      tocTarget.click();
      t.ok('点目录写入 sec 并滚动', location.hash.indexOf('sec=') > 0 && state.sec === targetId);
      const targetRect = document.getElementById(targetId).getBoundingClientRect();
      t.ok('目标标题进入视口', targetRect.top >= -10 && targetRect.top < innerHeight / 2);

      /* 关于我们页：全宽、无侧栏 */
      t.group('关于我们页');
      setView('about', true);
      t.ok('关于我们页渲染', !!$('#aboutProse h2') && $('#aboutProse').textContent.includes('关于我们'));
      t.ok('致谢页渲染', !!$('#thanksProse h3') && $$('#thanksProse h3').length >= 4
        && $('#thanksProse').textContent.includes('致谢'));
      t.ok('页面说明文案已填入', $$('[data-note]').length >= 6
        && $$('[data-note]').every(el => el.textContent.trim().length > 0));
      t.ok('页面说明里的链接可点', !!$('[data-note="lines-intro"] a[href="#/contact"]')
        && !$('[data-note="lines-intro"]').textContent.includes('<a '));
      t.ok('页面说明含数据说明链接', !!$('[data-note="nets-kinds"] a[href^="#/data"]'));
      // R058：灰体说明与首页导语不使用窄 max-width 硬截断（曾在 660/560 处折出孤行）
      t.ok('页面说明不被硬限宽', $$('.section-note[data-note]').length >= 5
        && $$('.section-note[data-note]').every(el => getComputedStyle(el).maxWidth === 'none'));
      t.ok('首页导语不被硬限宽', !!$('.hero .lede')
        && getComputedStyle($('.hero .lede')).maxWidth === 'none');
      t.ok('关于我们页没有目录', !$('#view-about #dataToc'));
      const solo = $('#view-about .page-solo');
      t.ok('关于我们页为单栏', !!solo && getComputedStyle(solo).maxWidth !== 'none');

      /* 版权页 */
      t.group('版权页');
      t.ok('版权页渲染', !!$('#copyrightProse h2')
        && $('#copyrightProse').textContent.includes('CC BY-NC-SA 4.0'));
      // R055：版权页照数据说明页的机制加右侧目录（条目全部由 h2/h3 生成）
      setView('copyright', true);
      t.ok('版权页有右侧目录', !!$('#view-copyright #copyrightToc'));
      const crHeads = $$('#copyrightProse h2, #copyrightProse h3');
      const crLinks = $$('#copyrightTocNav a');
      t.ok('版权页目录项与标题一一对应',
        crLinks.length === crHeads.length && crHeads.length >= 6,
        crLinks.length + ' 链接 / ' + crHeads.length + ' 标题');
      t.ok('版权页标题都有 id', crHeads.every(h => !!h.id));
      if (crLinks.length) {
        const crTarget = decodeURIComponent(
          crLinks[0].getAttribute('href').replace('#/copyright?sec=', ''));
        crLinks[0].click();
        t.ok('版权页点目录写入 sec', location.hash.indexOf('#/copyright?sec=') === 0
          && state.sec === crTarget, '地址 ' + location.hash + ' / sec ' + state.sec);
        const crRect = document.getElementById(crTarget).getBoundingClientRect();
        t.ok('版权页目标标题进入视口', crRect.top >= -10 && crRect.top < innerHeight / 2,
          'top ' + Math.round(crRect.top));
      } else {
        t.ok('版权页点目录写入 sec', false, '没有目录项');
        t.ok('版权页目标标题进入视口', false, '没有目录项');
      }

      /* 数据版本：只报告，不判失败 */
      const base = M.baseline;
      if (base) {
        const fields = [['total', '线路'], ['netCount', '线网'], ['cityCount', '城市'],
          ['length', '里程'], ['stations', '车站'], ['trains', '配属'], ['goa4', 'GoA4']];
        const diffs = fields.filter(([k]) => base[k] != null && base[k] !== meta[k])
          .map(([k, label]) => label + ' ' + base[k] + ' → ' + meta[k]);
        log.push('\n【数据版本】基线 ' + (base.saved || '?') + '：'
          + (diffs.length ? diffs.join('；') : '与上一版一致'));
      } else {
        log.push('\n【数据版本】无基线（可运行 python build.py --accept-baseline 建立）');
      }

      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1 });
      setView('overview', false);
    } catch (e) {
      fail += 1;
      log.push('ERROR ' + e.message);
    }
    const box = document.createElement('div');
    box.id = 'selftest';
    box.style.cssText = 'position:fixed;left:8px;top:8px;z-index:9999;background:black;color:lime;font:12px monospace;padding:8px;white-space:pre;border:1px solid lime;max-width:92vw;max-height:80vh;overflow:auto';
    box.textContent = log.join('\n') + '\n\n' + pass + ' 项通过 · ' + fail + ' 项失败 · '
      + groups + ' 组 · ' + Math.round(performance.now() - tStart) + 'ms';
    document.body.appendChild(box);
  }

  const scopeRadios = $$('input[name="scope"]');
  if (scopeRadios.length) {
    const currentScope = onlyMainland ? 'mainland' : 'all';
    scopeRadios.forEach(radio => {
      radio.checked = radio.value === currentScope;
      radio.addEventListener('change', () => {
        if (!radio.checked) return;
        const p = new URLSearchParams(location.search);
        if (radio.value === 'mainland') p.set('mainland', '1');
        else p.delete('mainland');
        const q = p.toString();
        location.href = location.pathname + (q ? '?' + q : '') + '#/overview';
      });
    });
  }
  const statCaveat = $('#statCaveat');
  if (statCaveat) {
    statCaveat.textContent = onlyMainland
      ? '当前仅大陆；里程与车站为逐条线路的简单相加：共线、贯通区段与换乘站会重复计入，因此不等于任何官方口径的“运营总里程”。'
      : '统计含港澳台；里程与车站为逐条线路的简单相加：共线、贯通区段与换乘站会重复计入，因此不等于任何官方口径的“运营总里程”。';
  }

})();
