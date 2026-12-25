/* 城市轨脉 · 前端逻辑（无依赖） */
(function () {
  'use strict';

  // 数据说明页的 sec 深链由我们自己滚动，交给浏览器恢复会覆盖落点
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
  // R063：公开来源单独由 sources.js 提供；未生成时页面给空态，不阻塞其它视图。
  const SOURCE_DATA = window.METRO_SOURCES || {};
  const SOURCE_ROWS = Array.isArray(SOURCE_DATA.rows) ? SOURCE_DATA.rows : [];
  const SOURCE_BY_ID = {};
  SOURCE_ROWS.forEach(r => { if (r && r.id != null) SOURCE_BY_ID[String(r.id)] = r; });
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
  // R067：线路性质按三大组着色，不再给 11 个分类各配一色
  const KIND_GROUP = {
    '干线': 'core', '快线': 'core', '准快线': 'core', '环线': 'core', '半环线': 'core',
    '加密线': 'other', '区域线': 'other', '切向线': 'other', '外围线': 'other', '功能线': 'other',
    '市郊（域）线': 'suburb'
  };
  const KIND_GROUP_LABEL = { core: '核心线类', other: '非核心线类', suburb: '市郊（域）线' };
  const KIND_GROUP_COLOR = { core: 'var(--k-core)', other: 'var(--k-other)', suburb: 'var(--k-suburb)' };
  const kindGroup = k => KIND_GROUP[k] || 'other';
  const kindColor = k => KIND_GROUP_COLOR[kindGroup(k)] || 'var(--dim)';
  const goaLabel = l => (l.goaNA || l.goa === '/') ? '不适用' : (l.goa || '—');
  // R063：信源等级与公开来源展示的公共工具
  const GRADE_LIST = ['A', 'B', 'C', 'D', '—'];
  function normGrade(g) {
    const s = String(g == null ? '' : g).trim();
    if (s === '-' || s === '') return '—';
    return GRADE_LIST.indexOf(s) >= 0 ? s : '—';
  }
  function gradeBadge(g) {
    const v = normGrade(g);
    const cls = 'grade-' + (v === '—' ? 'none' : v.toLowerCase());
    return `<span class="badge grade ${cls}" title="信源等级 ${esc(v)}">${esc(v)}</span>`;
  }
  function uniqIds(list) {
    const out = [];
    (Array.isArray(list) ? list : []).forEach(id => {
      if (id == null) return;
      const s = String(id);
      if (s && out.indexOf(s) < 0) out.push(s);
    });
    return out;
  }
  function sourceUsed(r) {
    if (!r) return false;
    const u = r.used;
    if (typeof u === 'number') return u > 0;
    if (typeof u === 'boolean') return u;
    if (Array.isArray(u)) return u.length > 0;
    if (u == null) return false;
    const s = String(u).trim().toLowerCase();
    return !!s && s !== '0' && s !== 'false';
  }
  const sourceHref = id => '#/sources?src=' + encodeURIComponent(String(id));
  function sourceTitleHtml(r) {
    const title = esc((r && r.title) || '—');
    const url = String((r && r.url) || '').trim();
    if (/^https?:\/\//i.test(url)) {
      return `<a class="src-title" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${title}</a>`;
    }
    return `<span class="src-title">${title}</span>`;
  }
  // R076：GB/T 7714-2015 引用文本；标题与末尾 URL 可点，不重新拼装引用格式
  function sourceCitationHtml(r) {
    const citation = String((r && r.citation) || '').trim();
    if (!citation) return sourceTitleHtml(r);
    const url = String((r && r.url) || '').trim();
    if (!/^https?:\/\//i.test(url)) return esc(citation);
    const title = String((r && r.title) || '').trim();
    const anchor = text => `<a class="src-cite-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>`;
    const uIdx = citation.lastIndexOf(url);
    if (uIdx < 0) return esc(citation);
    const before = citation.slice(0, uIdx);
    const after = citation.slice(uIdx + url.length);
    let out = '';
    if (title) {
      const tIdx = before.indexOf(title);
      if (tIdx >= 0) {
        out = esc(before.slice(0, tIdx)) + anchor(title) + esc(before.slice(tIdx + title.length));
      } else {
        out = esc(before);
      }
    } else {
      out = esc(before);
    }
    return out + anchor(url) + esc(after);
  }
  // R072：来源页按城市分组；来源与线网/线路的归属只在当前范围 L 内计算。
  function sourceCities(r) {
    if (Array.isArray(r && r.cities)) return r.cities.map(c => String(c).trim()).filter(Boolean);
    const raw = r && r.cities != null ? String(r.cities) : '';
    return raw ? raw.split(/[、,，/]/).map(s => s.trim()).filter(Boolean) : [];
  }
  const SOURCE_CITY_COUNTS = {};
  SOURCE_ROWS.forEach(r => sourceCities(r).forEach(c => {
    SOURCE_CITY_COUNTS[c] = (SOURCE_CITY_COUNTS[c] || 0) + 1;
  }));
  const SOURCE_CITY_ORDER = Object.keys(SOURCE_CITY_COUNTS).sort((a, b) =>
    SOURCE_CITY_COUNTS[b] - SOURCE_CITY_COUNTS[a]
    || String(a).localeCompare(String(b), 'zh'));
  const sourceLineRefs = {};
  const sourceNetworks = {};
  L.forEach(l => {
    uniqIds(l.sources).forEach(id => {
      (sourceLineRefs[id] = sourceLineRefs[id] || []).push({ net: l.net, name: l.name, slug: l.slug });
      const nets = sourceNetworks[id] || (sourceNetworks[id] = []);
      if (nets.indexOf(l.net) < 0) nets.push(l.net);
    });
  });
  const SOURCE_NET_COUNTS = {};
  Object.keys(sourceNetworks).forEach(id => {
    sourceNetworks[id].forEach(net => {
      SOURCE_NET_COUNTS[net] = (SOURCE_NET_COUNTS[net] || 0) + 1;
    });
  });
  const SOURCE_NET_ORDER = Object.keys(SOURCE_NET_COUNTS).sort((a, b) =>
    String(a).localeCompare(String(b), 'zh'));
  function sourceMatches(r, f) {
    if (!r || !f) return false;
    const id = String(r.id);
    const q = String(f.q || '').trim().toLowerCase();
    if (f.city && sourceCities(r).indexOf(f.city) < 0) return false;
    if (f.net && (sourceNetworks[id] || []).indexOf(f.net) < 0) return false;
    if (f.grade && normGrade(r.grade) !== f.grade) return false;
    if (f.used === 'used' && !sourceUsed(r)) return false;
    if (f.used === 'unused' && sourceUsed(r)) return false;
    if (q) {
      const hay = [id, r.title || '', r.category || '', sourceCities(r).join(' '),
        r.author || '', r.publisher || '', r.docType || '', r.citation || '']
        .join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  }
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
    carGroups: [], tags: [], pids: [], cities: [], makers: [], spacingMin: '', spacingMax: '', kMain: '', sort: 'net', dir: 1, sec: '', src: ''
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
  const colorState = { sort: 'count', query: '', activeNet: '' };
  const sourceState = { q: '', city: '', net: '', grade: '', used: '' };
  let sourceSrcSeen = '';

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
    // 公开来源页的筛选不写 URL，只保留 #/sources?src=ID 深链。
    if (state.view === 'sources') {
      if (state.src) p.set('src', state.src);
      const srcQuery = p.toString();
      return srcQuery ? '?' + srcQuery : '';
    }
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
    state.sec = p.get('sec') || '';
    state.src = p.get('src') || '';
    state.sort = p.get('sort') || 'net';
    if (state.sort === 'kindMain' || state.sort === 'sourceGrade') state.sort = 'net';
    state.dir = p.get('dir') === '-1' ? -1 : 1;
    // R063：旧待核实 / 数据质量入口统一重定向到公开来源页。
    const legacySources = path === 'review' || path === 'data-quality'
      || (path === 'data' && p.get('dq') === '1');
    if (legacySources) {
      state.view = 'sources';
      state.sec = '';
      setHistory('replaceState', null, '#/sources' + qs());
    } else if (path && !path.startsWith('line/')) {
      state.view = path;
    }
  }

  /* ---------- 视图 ---------- */
  function scrollToTopInstant() {
    const root = document.documentElement;
    const prev = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    root.style.scrollBehavior = prev;
  }
  function resetColorState() {
    colorState.sort = 'count';
    colorState.query = '';
    colorState.activeNet = '';
    const input = $('#colorSearch');
    if (input) input.value = '';
    const clear = $('#colorSearchClear');
    if (clear) clear.hidden = true;
  }
  function setView(v, push) {
    state.view = v;
    if (v !== 'data' && v !== 'copyright') {
      state.sec = '';
    }
    if (v !== 'sources') state.src = '';
    if (v === 'colors') resetColorState();
    $$('.view').forEach(s => s.classList.toggle('active', s.id === 'view-' + v));
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.view === v));
    scrollToTopInstant();
    if (push) setHistory('pushState', null, '#/' + v + qs());
    if (v === 'lines') renderLines();
    else if (v === 'colors') renderColors();
    if (v === 'nets') renderNets();
    if (v === 'sources') {
      renderSources();
      if (!push) writeHash();
    } else if (v === 'data') {
      buildDataToc();
      if (state.sec) focusSection(state.sec);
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
      `数据截至 2026 年 12 月 · 本站不构成任何官方统计。`;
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

  // 右侧目录：数据说明页与版权页共用同一套机制，各自只建一次；标题 id 由 build_content.py 生成。
  const tocBuilt = {};
  function buildToc(proseSel, navSel, routePrefix) {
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
    buildToc('#methodProse', '#dataTocNav', '#/data');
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
    const localList = Array.isArray(window.FOOT_QUOTES) ? window.FOOT_QUOTES : [];
    let localIndex = localList.length ? (Math.floor(Date.now() / 86400000) % localList.length) : -1;
    let manual = false;
    const quoteBtn = $('#footQuoteBtn');
    if (quoteBtn && localList.length) {
      quoteBtn.addEventListener('click', () => {
        localIndex = (localIndex + 1) % localList.length;
        const q = localList[localIndex];
        manual = true;
        renderFootQuote({ text: q.text, source: q.source || q.from || '' });
      });
    }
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
        if (manual) return;
        if (!d || typeof d.hitokoto !== 'string' || !d.hitokoto.trim()) throw new Error('bad hitokoto');
        const q = { text: d.hitokoto.trim(), source: quoteSource(d.from, d.from_who), from: d.from || '', fromWho: d.from_who || '', uuid: d.uuid || '', ts: Date.now() };
        renderFootQuote(q);
        try { localStorage.setItem(FOOT_QUOTE_KEY, JSON.stringify(q)); } catch (e) {}
      })
      .catch(() => {})
      .finally(() => { if (timer) clearTimeout(timer); });
  }

  function renderStats() {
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

  // R073：首页首屏右侧只保留线路色马赛克，不显示标题/全部色卡文字
  function renderHeroVisual() {
    const el = $('#heroVisual');
    if (!el) return;
    const swatches = L.map(l => {
      const c = lineColorOf(l);
      if (!c || !c.hex) return '';
      return `<button type="button" class="hero-swatch" data-slug="${esc(l.slug)}" style="--c:${esc(c.hex)}" title="${esc(l.name)} · ${esc(cityText(l))} · ${esc(c.hex)}" aria-label="${esc(l.name)}，${esc(cityText(l))}，${esc(c.hex)}"></button>`;
    }).join('');
    if (!swatches) { el.innerHTML = ''; return; }
    el.innerHTML = '<div class="hero-color-grid">' + swatches + '</div>';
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
    const legend = ['core', 'other', 'suburb'].map(g => {
      const count = L.filter(l => kindGroup(l.kindMain) === g).length;
      return `<span><i style="--c:${KIND_GROUP_COLOR[g]}"></i>${esc(KIND_GROUP_LABEL[g])} ${count}</span>`;
    }).join('');
    $('#chartKinds').innerHTML = hbar(items, { click: 'kind', labelWidth: 100, max: Math.max.apply(null, items.map(i => i.value)) })
      + `<div class="kind-legend">${legend}</div>`;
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
    const counts = {};
    GRADE_LIST.forEach(g => { counts[g] = 0; });
    L.forEach(l => { counts[normGrade(l.sourceGrade)] += 1; });
    const n = L.length;
    const labels = { A: 'A 级', B: 'B 级', C: 'C 级', D: 'D 级', '—': '— · 平台参考/无来源' };
    const colors = { A: 'var(--ok)', B: 'var(--warn)', C: 'var(--danger)', D: 'var(--danger)', '—': 'var(--dim)' };
    const cells = GRADE_LIST.map(g => `
      <div><div class="health-num">${counts[g]}</div><div class="health-k">${esc(labels[g])}</div>
        <div class="health-bar"><i style="width:${pct(counts[g], n)}%;background:${colors[g]}"></i></div></div>`).join('');
    $('#healthPanel').innerHTML = `
      <div class="health">
        ${cells}
        <div class="health-note">
          按线路主来源的最高有效等级统计；— 表示无有效信源或仅有平台参考。<br>
          <a href="#/sources" class="src-page-link">查看公开来源 →</a>
        </div>
      </div>`;
    $$('#healthPanel .src-page-link').forEach(a2 => a2.addEventListener('click', e => {
      e.preventDefault();
      state.sec = '';
      setView('sources', true);
    }));
  }

  /* ---------- 线网 ---------- */
  function renderNets() {
    $('#netGrid').innerHTML = nets.map((n, i) => {
      const featured = i < 6;
      const colors = n.lines.map(l => {
        const c = lineColorOf(l);
        if (!c || !c.hex) return '';
        return `<button type="button" class="net-color" data-slug="${esc(l.slug)}"
          style="--c:${esc(c.hex)}" title="${esc(l.name)} · ${esc(cityText(l))} · ${esc(c.hex)}"
          aria-label="${esc(l.name)}，${esc(cityText(l))}，标识色 ${esc(c.hex)}"></button>`;
      }).join('');
      return `<article class="net-card${featured ? ' is-featured' : ''}" data-net="${esc(n.name)}">
        <button type="button" class="net-card-main" data-net="${esc(n.name)}">
          <div class="net-top"><span class="net-name">${esc(n.name)}</span><span class="net-count">${n.count} 条线路</span></div>
          <div class="net-mileage"><b>${nf.format(Math.round(n.length))}</b><small>km</small></div>
          <div class="net-sub"><span><b>${fmt(n.stations)}</b> 座车站</span><span><b>${approxTrains(n.trains)}</b> 列配属</span></div>
        </button>
        <div class="net-cities">${esc(n.cities.join(' / '))}</div>
        <div class="net-colors" role="group" aria-label="${esc(n.name)} 线路标识色">${colors}</div>
      </article>`;
    }).join('');
    $$('#netGrid .net-card').forEach(card => card.addEventListener('click', e => {
      if (e.target.closest('.net-color')) return;
      applyFilters({ net: card.dataset.net });
    }));
    $$('#netGrid .net-color').forEach(btn => btn.addEventListener('click', e => {
      e.stopPropagation();
      showLine(btn.dataset.slug);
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
    setText('fLineSearch', state.q);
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
      const lc = lineColorOf(l);
      const lineBarColor = lc && lc.hex ? lc.hex : 'var(--rule)';
      return `<tr data-slug="${esc(l.slug)}" tabindex="-1">
        <td class="sel"><input type="checkbox" data-slug="${esc(l.slug)}"${selected.has(l.slug) ? ' checked' : ''} aria-label="选择 ${esc(l.name)}"></td>
        <td><div class="cell-line"><i class="line-color-bar" style="--c:${esc(lineBarColor)}" aria-hidden="true"></i><div class="cell-line-text"><b>${esc(l.name)}</b><span>${esc(l.net)}</span></div></div></td>
        <td class="cars-cell${is8a ? ' cars-8a' : ''}">${esc(l.cars || '—')}</td>
        <td class="num speed-cell"${l.speed == null ? '' : ` style="color:${speedColor(l.speed)}"`}>${l.speed == null ? '—' : l.speed}</td>
        <td class="num">${l.length == null ? '—' : f2(l.length)}</td>
        <td class="num">${l.stations == null ? '—' : l.stations}</td>
        <td class="num">${l.spacing == null ? '—' : f2(l.spacing)}</td>
        <td class="num">${l.trainsShared ? '共用' + l.trainsShared + (l.trainsOwn ? '+自有' + l.trainsOwn : '') : (l.trainsText ? esc(l.trainsText) : (l.trains == null ? '—' : l.trains))}</td>
        <td><span class="badge goa${l.goa === 'GoA4' ? ' g4' : ''}">${esc(goaLabel(l))}</span></td>
        <td><span class="badge kind" style="--c:${kindColor(l.kindMain)}" title="主标签：${esc(l.kindMain || '—')}${l.kinds.length > 1 ? '；全部标签：' + esc(l.kinds.join(' / ')) : ''}">${esc(l.kindMain || '—')}</span>${extra}</td>
        <td class="feature-cell">${tagBadges(l.tagsList)}</td>
      </tr>`;
    }).join('') : `<tr><td colspan="11"><div class="empty"><b>没有符合条件的线路</b><p>${state.nets.length && state.cities.length ? '当前线网与省市没有交集。' : '试试放宽筛选，或点“重置”。'}</p><div class="empty-actions"><button type="button" data-empty-clear="net"${state.nets.length ? '' : ' hidden'}>清除线网</button><button type="button" data-empty-clear="geo"${state.cities.length ? '' : ' hidden'}>清除省市</button><button type="button" data-empty-clear="all">重置筛选</button></div></div></td></tr>`;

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

  /* ---------- 线路色卡（Phase 2：可索引色砖图鉴） ---------- */
  function colorCols() {
    return window.innerWidth <= 760 ? 5 : 10;
  }
  function colorRowMatches(r, q) {
    return [r.name, r.city, r.hex, r.alt]
      .some(v => String(v || '').toLowerCase().includes(q));
  }
  function colorFlagHtml(r) {
    return r.conf === '中'
      ? '<span class="color-flag" title="尚未确认的色值" aria-hidden="true">*</span>'
      : '';
  }
  function colorAltBar(r) {
    return r.alt ? `<i class="color-alt" style="--alt:${esc(r.alt)}"></i>` : '';
  }
  function colorTipHtml(r) {
    const pantone = String(r.pantone || '').replace(/^PANTONE\s+/i, '').trim() || '—';
    const cmyk = String(r.cmyk || '—');
    return `<div class="color-tip" role="tooltip">
      <i class="color-tip-swatch" style="--c:${esc(r.hex)}"></i>
      <span class="color-tip-name">${esc(r.net)} · ${esc(r.name)}</span>
      <code class="color-tip-hex">${esc(r.hex)}</code>
      <span class="color-tip-meta">PANTONE ${esc(pantone)} · CMYK ${esc(cmyk)}</span>
      ${r.alt ? `<span class="color-tip-meta">副色 ${esc(r.alt)}</span>` : ''}
    </div>`;
  }
  function colorBrickHtml(r, small) {
    const label = small ? `${esc(r.net)} · ${esc(r.name)}` : esc(r.name);
    const flag = colorFlagHtml(r);
    return `<div class="color-tile color-brick" data-net="${esc(r.net)}" data-slug="${esc(r.slug)}">
      <button type="button" class="color-open" data-slug="${esc(r.slug)}" aria-label="${esc(r.net)} ${esc(r.name)}，${esc(r.hex)}；点击查看线路详情">
        <span class="color-fill" style="--c:${esc(r.hex)}">${colorAltBar(r)}</span>
        <span class="color-name">${label}${flag}</span>
      </button>
      ${colorTipHtml(r)}
    </div>`;
  }
  function colorAnchorOffset() {
    const topbar = $('.topbar');
    const toolbar = $('#colorToolbar');
    const topH = topbar ? topbar.getBoundingClientRect().height : 0;
    const barH = toolbar && getComputedStyle(toolbar).position === 'sticky'
      ? toolbar.getBoundingClientRect().height : 0;
    return Math.ceil(topH + barH + 18);
  }
  function colorApplyActive(net, reveal) {
    colorState.activeNet = net || '';
    const buttons = $$('#colorIndex .color-index-item');
    buttons.forEach(b => {
      const on = b.dataset.net === colorState.activeNet;
      b.classList.toggle('is-active', on);
      if (on) b.setAttribute('aria-current', 'true');
      else b.removeAttribute('aria-current');
    });
    $$('#colorGroups .is-target').forEach(el => el.classList.remove('is-target'));
    if (!colorState.activeNet) return;
    const group = $$('#colorGroups .color-group').filter(g => g.dataset.net === colorState.activeNet)[0];
    if (group) group.classList.add('is-target');
    else $$('#colorGroups .color-brick').filter(el => el.dataset.net === colorState.activeNet)
      .forEach(el => el.classList.add('is-target'));
    if (reveal) {
      const btn = buttons.find(b => b.dataset.net === colorState.activeNet);
      const idx = $('#colorIndex');
      if (btn && idx) {
        const br = btn.getBoundingClientRect();
        const ir = idx.getBoundingClientRect();
        if (br.left < ir.left + 4) idx.scrollLeft -= (ir.left - br.left + 12);
        else if (br.right > ir.right - 4) idx.scrollLeft += (br.right - ir.right + 12);
        updateColorIndexArrows();
      }
    }
  }
  function colorScrollTarget(net) {
    const group = $$('#colorGroups .color-group').filter(g => g.dataset.net === net)[0];
    const cards = $$('#colorGroups .color-brick').filter(el => el.dataset.net === net);
    return group || cards[0] || null;
  }
  function updateColorIndexArrows() {
    const idx = $('#colorIndex');
    const prev = $('#colorIndexPrev');
    const next = $('#colorIndexNext');
    if (!idx) return;
    const can = idx.scrollWidth > idx.clientWidth + 1;
    if (prev) { prev.hidden = !can; prev.disabled = !can || idx.scrollLeft <= 1; }
    if (next) { next.hidden = !can; next.disabled = !can || idx.scrollLeft + idx.clientWidth >= idx.scrollWidth - 1; }
  }
  function colorUpdateScrollSpy() {
    if (state.view !== 'colors') return;
    const tiles = $$('#colorGroups .color-brick');
    if (!tiles.length) return;
    const offset = colorAnchorOffset();
    let cur = tiles[0];
    for (let i = 0; i < tiles.length; i += 1) {
      const r = tiles[i].getBoundingClientRect();
      if (r.bottom > offset) { cur = tiles[i]; break; }
      cur = tiles[i];
    }
    const net = cur.dataset.net || '';
    if (net) colorApplyActive(net, net !== colorState.activeNet);
    else updateColorIndexArrows();
  }
  function renderColors() {
    const indexEl = $('#colorIndex');
    const groupsEl = $('#colorGroups');
    if (!indexEl || !groupsEl) return;
    const input = $('#colorSearch');
    if (input && input.value !== colorState.query) input.value = colorState.query;
    const clearBtn = $('#colorSearchClear');
    if (clearBtn) clearBtn.hidden = !colorState.query.trim();
    const sortBtn = $('#colorSortToggle');
    const resultEl = $('#colorResult');
    const visible = new Set(L.map(l => l.slug));
    const rows = COLOR_ROWS.filter(r => visible.has(r.slug));
    if (!rows.length) {
      indexEl.innerHTML = '';
      groupsEl.innerHTML = '<p class="color-empty">颜色数据尚未生成（运行 python build.py）。</p>';
      if (resultEl) resultEl.textContent = '';
      if (sortBtn) { sortBtn.hidden = true; sortBtn.disabled = true; }
      updateColorIndexArrows();
      return;
    }
    const rawGroups = [];
    const seen = {};
    rows.forEach(r => {
      if (!seen[r.net]) {
        seen[r.net] = { net: r.net, allRows: [], total: 0, order: rawGroups.length };
        rawGroups.push(seen[r.net]);
      }
      seen[r.net].allRows.push(r);
      seen[r.net].total += 1;
    });
    const q = colorState.query.trim().toLowerCase();
    const groups = [];
    rawGroups.forEach(g => {
      const groupHit = !!q && String(g.net).toLowerCase().includes(q);
      const matched = !q
        ? g.allRows.slice()
        : (groupHit ? g.allRows.slice() : g.allRows.filter(r => colorRowMatches(r, q)));
      if (matched.length) groups.push({ net: g.net, allRows: g.allRows, rows: matched, total: g.total, order: g.order });
    });
    if (colorState.activeNet && !groups.some(g => g.net === colorState.activeNet)) colorState.activeNet = '';
    if (!groups.length) {
      indexEl.innerHTML = '';
      groupsEl.innerHTML = `<div class="color-empty"><b>没有匹配的城市、线路或 HEX</b><p>请换个关键词，或清除搜索。</p><button type="button" class="color-clear-search" data-color-clear>清除搜索</button></div>`;
      if (resultEl) resultEl.textContent = '搜索到 0 条线路 · 0 个分组';
      if (sortBtn) { sortBtn.hidden = true; sortBtn.disabled = true; }
      updateColorIndexArrows();
      return;
    }
    const cols = colorCols();
    const mainGroups = groups.filter(g => g.total >= 4);
    if (colorState.sort === 'count') mainGroups.sort((a, b) => b.total - a.total || a.order - b.order);
    else mainGroups.sort((a, b) => a.order - b.order);
    const smallGroups = groups.filter(g => g.total <= 3).sort((a, b) => a.order - b.order);
    const indexGroups = mainGroups.concat(smallGroups);
    indexEl.innerHTML = indexGroups.map(g => {
      const active = colorState.activeNet === g.net;
      return `<button class="color-index-item${active ? ' is-active' : ''}" type="button" data-net="${esc(g.net)}"${active ? ' aria-current="true"' : ''}>${esc(g.net)}<em>${g.rows.length}</em></button>`;
    }).join('');
    const parts = [];
    mainGroups.forEach(g => {
      const count = g.rows.length < g.total ? `${g.rows.length} / ${g.total} 条` : `${g.rows.length} 条`;
      parts.push(`<section class="color-group" data-net="${esc(g.net)}">
        <div class="color-group-head"><h3>${esc(g.net)} <em>${count}</em></h3></div>
        <div class="color-bricks" style="--cols:${cols}">${g.rows.map(r => colorBrickHtml(r, false)).join('')}</div>
      </section>`);
    });
    if (smallGroups.length) {
      const cards = [];
      smallGroups.forEach(g => g.rows.forEach(r => cards.push(r)));
      parts.push(`<section class="color-group color-group-small" data-net="__small__">
        <div class="color-group-head"><h3>小城色票（1–3 条城市） <em>${cards.length} 条 · ${smallGroups.length} 个城市</em></h3></div>
        <div class="color-bricks" style="--cols:${cols}">${cards.map(r => colorBrickHtml(r, true)).join('')}</div>
      </section>`);
    }
    groupsEl.innerHTML = parts.join('');
    if (sortBtn) {
      sortBtn.hidden = false;
      sortBtn.disabled = false;
      sortBtn.textContent = colorState.sort === 'count' ? '按线路数 ↓' : '原顺序';
      sortBtn.setAttribute('aria-pressed', colorState.sort === 'count' ? 'true' : 'false');
    }
    if (resultEl) {
      const totalVisible = groups.reduce((n, g) => n + g.rows.length, 0);
      resultEl.textContent = q
        ? `搜索到 ${totalVisible} 条线路 · ${groups.length} 个分组`
        : `共 ${rows.length} 条线路 · ${rawGroups.length} 个分组`;
    }
    updateColorIndexArrows();
    if (colorState.activeNet) colorApplyActive(colorState.activeNet, false);
    requestAnimationFrame(() => {
      if (state.view === 'colors') {
        colorUpdateScrollSpy();
        updateColorIndexArrows();
      }
    });
  }

  /* ---------- 公开来源（R063 / R072 城市分组） ---------- */
  function resetSourceState() {
    sourceState.q = '';
    sourceState.city = '';
    sourceState.net = '';
    sourceState.grade = '';
    sourceState.used = '';
    const search = $('#sourceSearch');
    if (search) search.value = '';
    const clear = $('#sourceSearchClear');
    if (clear) clear.hidden = true;
    ['sourceCity', 'sourceNet', 'sourceGrade', 'sourceUsed'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
  }

  function sourceOptionsHtml(order, counts, emptyLabel) {
    return `<option value="">${emptyLabel}</option>` + order.map(name =>
      `<option value="${esc(name)}">${esc(name)}（${counts[name]}）</option>`).join('');
  }

  function sourceCardHtml(r) {
    const id = String(r.id);
    const cat = esc(r.category || '—');
    const cities = sourceCities(r);
    const date = r.accessDate ? esc(r.accessDate) : '—';
    const isUsed = sourceUsed(r);
    const refs = sourceLineRefs[id] || [];
    const target = !!state.src && String(state.src) === id;
    const refsHtml = refs.length
      ? refs.map(x => `<button type="button" class="source-line-link" data-slug="${esc(x.slug)}">${esc(x.net)} · ${esc(x.name)}</button>`).join('')
      : `<span class="source-lines-none">${isUsed ? '当前范围无引用线路' : '未引用'}</span>`;
    return `<article class="source-item${isUsed ? '' : ' is-unused'}${target ? ' is-target' : ''}" data-src="${esc(id)}">
      <div class="source-head">
        <span class="source-id">${esc(id)}</span>
        ${gradeBadge(r.grade)}
        <span class="badge tag">${cat}</span>
        <span class="source-meta">${esc(cities.join(' / ') || '—')}</span>
        <span class="source-meta">访问 ${date}</span>
        ${isUsed ? '' : '<span class="badge tag source-unused">未引用</span>'}
      </div>
      <p class="source-citation">${sourceCitationHtml(r)}</p>
      <div class="source-lines"><span class="source-lines-k">引用线路</span>${refsHtml}</div>
    </article>`;
  }

  function renderSources() {
    const listEl = $('#sourcesList');
    const sumEl = $('#sourcesSummary');
    const resultEl = $('#sourcesResult');
    if (!listEl) return;
    if (state.src && String(state.src) !== sourceSrcSeen) {
      resetSourceState();
      sourceSrcSeen = String(state.src);
    } else if (!state.src) {
      sourceSrcSeen = '';
    }
    const searchEl = $('#sourceSearch');
    if (searchEl && searchEl.value !== sourceState.q) searchEl.value = sourceState.q;
    const clearEl = $('#sourceSearchClear');
    if (clearEl) clearEl.hidden = !sourceState.q.trim();
    const citySel = $('#sourceCity');
    if (citySel) {
      const opts = sourceOptionsHtml(SOURCE_CITY_ORDER, SOURCE_CITY_COUNTS, '全部城市');
      if (citySel.dataset.options !== opts) {
        citySel.innerHTML = opts;
        citySel.dataset.options = opts;
      }
      if (citySel.value !== sourceState.city) citySel.value = sourceState.city;
    }
    const netSel = $('#sourceNet');
    if (netSel) {
      const opts = sourceOptionsHtml(SOURCE_NET_ORDER, SOURCE_NET_COUNTS, '全部线网');
      if (netSel.dataset.options !== opts) {
        netSel.innerHTML = opts;
        netSel.dataset.options = opts;
      }
      if (netSel.value !== sourceState.net) netSel.value = sourceState.net;
    }
    ['sourceGrade', 'sourceUsed'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const key = id === 'sourceGrade' ? 'grade' : 'used';
      if (el.value !== sourceState[key]) el.value = sourceState[key];
    });

    const counts = {};
    GRADE_LIST.forEach(g => { counts[g] = 0; });
    let unused = 0;
    SOURCE_ROWS.forEach(r => {
      counts[normGrade(r.grade)] += 1;
      if (!sourceUsed(r)) unused += 1;
    });
    if (sumEl) sumEl.textContent = SOURCE_ROWS.length
      ? `共 ${SOURCE_ROWS.length} 条来源 · A ${counts.A} · B ${counts.B} · C ${counts.C} · D ${counts.D} · — ${counts['—']} · 未引用 ${unused}`
      : '';
    if (!SOURCE_ROWS.length) {
      if (resultEl) resultEl.textContent = '';
      listEl.innerHTML = '<p class="color-empty">来源数据尚未生成（运行 python build.py）。</p>';
      return;
    }
    const matched = SOURCE_ROWS.filter(r => sourceMatches(r, sourceState));
    const matchedIds = new Set(matched.map(r => String(r.id)));
    const groups = [];
    SOURCE_CITY_ORDER.forEach(city => {
      if (sourceState.city && city !== sourceState.city) return;
      const rows = matched.filter(r => sourceCities(r).indexOf(city) >= 0)
        .sort((a, b) => String(a.id).localeCompare(String(b.id), 'zh', { numeric: true }));
      if (rows.length) groups.push({ city, rows });
    });
    const hasFilter = !!(sourceState.q.trim() || sourceState.city || sourceState.net
      || sourceState.grade || sourceState.used);
    const totalCards = groups.reduce((n, g) => n + g.rows.length, 0);
    if (resultEl) {
      resultEl.textContent = hasFilter
        ? `筛选结果：${totalCards} 个来源卡 · ${matchedIds.size} 条唯一来源`
        : `共 ${totalCards} 个来源卡 · ${matchedIds.size} 条唯一来源`;
    }
    if (!groups.length) {
      listEl.innerHTML = '<div class="source-empty"><b>没有匹配的来源</b><p>请换个关键词，或清除筛选。</p><button type="button" class="source-reset" data-source-clear>清除筛选</button></div>';
      return;
    }
    listEl.innerHTML = groups.map(g => `<section class="source-group" data-city="${esc(g.city)}">
      <div class="source-group-head"><h3>${esc(g.city)} <em>${g.rows.length} 条</em></h3></div>
      <div class="source-group-items">${g.rows.map(sourceCardHtml).join('')}</div>
    </section>`).join('');
    const target = state.src ? $$('#sourcesList .source-item.is-target')[0] : null;
    if (target) {
      const jump = () => {
        if (state.view !== 'sources' || String(state.src) !== target.dataset.src) return;
        target.scrollIntoView({ block: 'center', behavior: 'instant' });
      };
      setTimeout(jump, 0);
      if (document.readyState !== 'complete') window.addEventListener('load', jump, { once: true });
    }
  }

  function sourceRefsHtml(ids) {
    const list = uniqIds(ids);
    if (!list.length) return '<span class="dash">—</span>';
    return list.map(id =>
      `<a class="src-id" href="${sourceHref(id)}" data-source-id="${esc(id)}">${esc(id)}</a>`
    ).join(' ');
  }

  function sourceBlockHtml(l) {
    const ids = uniqIds(l.sources);
    const refs = ids.length
      ? ids.map(id => {
          const r = SOURCE_BY_ID[id];
          return `<div class="src-line"><a class="src-id" href="${sourceHref(id)}" data-source-id="${esc(id)}">${esc(id)}</a>${r ? ' ' + sourceCitationHtml(r) : ''}</div>`;
        }).join('')
      : '<div class="src-line"><span class="dash">—</span></div>';
    const sf = l.sourceFields && typeof l.sourceFields === 'object' ? l.sourceFields : {};
    const fieldKeys = Object.keys(sf);
    const fields = fieldKeys.map(f => {
      const m = sf[f] || {};
      const primary = uniqIds(m.primary);
      const reference = uniqIds(m.reference);
      const parts = [];
      if (primary.length) parts.push(`<span class="src-role">主</span>${sourceRefsHtml(primary)}`);
      if (reference.length) parts.push(`<span class="src-role">参</span>${sourceRefsHtml(reference)}`);
      return `<div class="src-row"><span class="src-field">${esc(f)}</span><span class="src-refs">${parts.join(' ') || '<span class="dash">—</span>'}</span></div>`;
    }).join('');
    return `<div class="drawer-section source-block">
      <h4>信源</h4>
      <div class="src-line"><span class="src-k">来源 ID</span></div>
      ${refs}
      ${fields ? `<details class="src-map"><summary>查看指标来源（${fieldKeys.length} 项）</summary><div class="src-map-list">${fields}</div></details>` : ''}
    </div>`;
  }

  /* ---------- 详情弹窗 ---------- */
  function copyText(text, done) {
    const fallback = () => {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;opacity:0';
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand('copy'); done(); } catch (e) { /* 忽略 */ }
      ta.remove();
    };
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(fallback);
    } else {
      fallback();
    }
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
    // 主标签（市区线部分）排在第一个；详情头部统一用中性描边，不再混入彩框图例
    const kindOrdered = [l.kindMain].concat((l.kinds || []).filter(k => k !== l.kindMain));
    const kindBadges = kindOrdered.filter(Boolean)
      .map(k => `<span class="badge tag">${esc(k)}</span>`).join('');
    const lc = lineColorOf(l);
    const colorInfo = COLOR_BY_SLUG[l.slug] || null;
    const colorHex = (colorInfo && colorInfo.hex) || (lc && lc.hex) || '';
    const headStyle = `--c:${colorHex || kindColor(l.kindMain)}`;
    const colorMeta = colorInfo
      ? `PANTONE ${esc(String(colorInfo.pantone || '').replace(/^PANTONE\s+/i, '').trim() || '—')} · CMYK ${esc(colorInfo.cmyk || '—')}${colorInfo.alt ? ' · 副色 ' + esc(colorInfo.alt) : ''}`
      : '颜色数据待补';
    const sourceCount = uniqIds(l.sources).length;
    const carsRaw = String(l.cars || '').trim();
    const carsHasUnit = /节$/.test(carsRaw);
    const carsValue = carsHasUnit ? carsRaw.replace(/节$/, '') : carsRaw;

    $('#drawer').innerHTML = `
      <div class="drawer-head" style="${headStyle}">
        <button class="drawer-close" id="drawerClose" aria-label="关闭">×</button>
        <div class="drawer-net">${esc(cityText(l))}${l.kindMain ? ' · ' + esc(l.kindMain) : ''}</div>
        <div class="drawer-title">${esc(l.name)}</div>
        <div class="drawer-tags">
          ${kindBadges}${tagBadges}
          <span class="badge tag">${esc(l.goaNA ? 'GoA 不适用' : (l.goa || 'GoA 未注明'))}</span>
        </div>
      </div>
      <div class="drawer-body">
        <div class="detail-grid">
          <div class="detail-col detail-col-left">
            <div class="drawer-section detail-left-top">
              <h4>线路标识色</h4>
              <div class="detail-color-row">
                ${colorHex
                  ? `<i class="detail-color-dot" style="--c:${esc(colorHex)}" aria-hidden="true"></i><code class="detail-hex">${esc(colorHex)}</code><button type="button" class="detail-copy-hex" id="drawerHexCopy">复制</button>`
                  : '<span class="dash">颜色待补</span>'}
              </div>
              <div class="detail-color-meta">${colorMeta}</div>
            </div>
            <div class="detail-metric-band">
              <div class="detail-metric"><span class="k">运营里程</span><span class="v">${l.length == null ? '—' : f2(l.length)}<small>km</small></span></div>
              <div class="detail-metric"><span class="k">车站数</span><span class="v">${fmt(l.stations)}<small>座</small></span></div>
              <div class="detail-metric"><span class="k">编组</span><span class="v">${esc(carsValue || '—')}${carsHasUnit ? '<small>节</small>' : ''}</span></div>
            </div>
            <div class="detail-metric-sub">
              <div><span class="k">最高运营时速</span><span class="v">${l.speed == null ? '—' : l.speed}<small>km/h</small></span></div>
              <div><span class="k">平均站距</span><span class="v">${l.spacing == null ? '—' : f2(l.spacing)}<small>km</small></span></div>
              <div><span class="k">配属列车</span><span class="v">${trainText}<small>列</small></span></div>
            </div>
            <div class="detail-source-summary">
              <span class="src-k">信源等级</span>${gradeBadge(l.sourceGrade)}
              <span class="detail-source-count">${sourceCount} 条来源</span>
            </div>
          </div>
          <div class="detail-col detail-col-right">
            <div class="drawer-section">
              <h4>车辆与技术</h4>
              <dl class="detail-dl">
                ${l.carsGroup && l.carsGroup !== l.cars ? `<dt>编组分组</dt><dd>${esc(l.carsGroup)}</dd>` : ''}
                ${l.carsMixed ? `<dt>可编组</dt><dd>${esc((l.carsKeys || []).join(' / '))}</dd>` : ''}
                <dt>制造商</dt><dd>${esc(l.maker || '—')}</dd>
                <dt>PIDS</dt><dd>${esc(l.pids || '—')}</dd>
              </dl>
            </div>
            <div class="drawer-section">
              <h4>归属与统计口径</h4>
              <dl class="detail-dl">
                <dt>所在线网</dt><dd>${esc(l.net)}</dd>
                ${sharedTrains ? `<dt>配属口径</dt><dd>${ownTrains ? `参与市区线共用 ${sharedTrains} 列，单线不重复计；另有 ${ownTrains} 列${l.trainsOwnType ? ' ' + esc(l.trainsOwnType) + ' 常态专用（可车务调动）' : ' 常态专用（可车务调动）'}` : `与${esc(sharedWith)}共用 ${sharedTrains} 列，单线不重复计`}</dd>` : ''}
              </dl>
            </div>
            ${l.note ? `<div class="drawer-section"><h4>备考</h4><div class="quote">${esc(l.note)}</div></div>` : ''}
            ${l.gripe ? `<div class="drawer-section"><h4>吐槽</h4><div class="quote">${esc(l.gripe)}</div></div>` : ''}
            ${sourceBlockHtml(l)}
          </div>
        </div>
      </div>
      <div class="drawer-foot">
        <button class="btn ghost" type="button" id="drawerSameNet">同线网线路</button>
        <button class="btn ghost" type="button" id="drawerCopy">复制链接</button>
      </div>`;

    $('#drawerClose').addEventListener('click', () => hideLine(true));
    if ($('#drawerHexCopy')) $('#drawerHexCopy').addEventListener('click', () => {
      if (!colorHex) return;
      copyText(colorHex, () => { $('#drawerHexCopy').textContent = '已复制'; });
    });
    $('#drawerCopy').addEventListener('click', () => {
      const url = location.href.split('#')[0] + '#/line/' + l.slug;
      copyText(url, () => { $('#drawerCopy').textContent = '已复制'; });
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
    // 页签/跳转按钮是页面级导航：先清掉上一页的 sec，避免把 #/data?sec= 带进版权页
    $$('.tab').forEach(b => b.addEventListener('click', () => {
      state.sec = '';
      setView(b.dataset.view, true);
    }));
    $$('[data-goto]').forEach(b => b.addEventListener('click', e => {
      e.preventDefault();
      state.sec = '';
      setView(b.dataset.goto, true);
    }));

    // R065：首页首屏色带矩阵点色块打开线路详情
    const heroVisualEl = $('#heroVisual');
    if (heroVisualEl) heroVisualEl.addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('.hero-swatch') : null;
      if (btn) showLine(btn.dataset.slug);
    });

    // 线路色卡：索引、搜索、排序、滚动高亮、详情
    const colorIndexEl = $('#colorIndex');
    if (colorIndexEl) colorIndexEl.addEventListener('click', e => {
      const btn = e.target.closest ? e.target.closest('.color-index-item') : null;
      if (!btn) return;
      const net = btn.dataset.net || '';
      colorApplyActive(net, true);
      const target = colorScrollTarget(net);
      if (target) {
        target.style.scrollMarginTop = colorAnchorOffset() + 'px';
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        target.scrollIntoView({ behavior: reduce ? 'instant' : 'smooth', block: 'start' });
      }
    });
    const colorGroupsEl = $('#colorGroups');
    if (colorGroupsEl) colorGroupsEl.addEventListener('click', e => {
      const clearSearch = e.target.closest ? e.target.closest('[data-color-clear]') : null;
      if (clearSearch) {
        colorState.query = '';
        colorState.activeNet = '';
        const input = $('#colorSearch');
        if (input) { input.value = ''; input.focus(); }
        renderColors();
        return;
      }
      const openBtn = e.target.closest ? e.target.closest('.color-open') : null;
      if (openBtn) showLine(openBtn.dataset.slug);
    });
    const colorSearchEl = $('#colorSearch');
    if (colorSearchEl) colorSearchEl.addEventListener('input', () => {
      colorState.query = colorSearchEl.value;
      colorState.activeNet = '';
      renderColors();
    });
    const colorSearchClear = $('#colorSearchClear');
    if (colorSearchClear) colorSearchClear.addEventListener('click', () => {
      colorState.query = '';
      colorState.activeNet = '';
      if (colorSearchEl) { colorSearchEl.value = ''; colorSearchEl.focus(); }
      renderColors();
    });
    const colorSortToggle = $('#colorSortToggle');
    if (colorSortToggle) colorSortToggle.addEventListener('click', () => {
      colorState.sort = colorState.sort === 'count' ? 'order' : 'count';
      renderColors();
    });
    const colorIndexPrev = $('#colorIndexPrev');
    if (colorIndexPrev) colorIndexPrev.addEventListener('click', () => {
      const idx = $('#colorIndex');
      if (idx) idx.scrollBy({ left: -Math.max(120, idx.clientWidth * 0.7), behavior: 'smooth' });
    });
    const colorIndexNext = $('#colorIndexNext');
    if (colorIndexNext) colorIndexNext.addEventListener('click', () => {
      const idx = $('#colorIndex');
      if (idx) idx.scrollBy({ left: Math.max(120, idx.clientWidth * 0.7), behavior: 'smooth' });
    });
    if (colorIndexEl) colorIndexEl.addEventListener('scroll', updateColorIndexArrows, { passive: true });
    let colorSpyRaf = 0;
    window.addEventListener('scroll', () => {
      if (state.view !== 'colors' || colorSpyRaf) return;
      colorSpyRaf = requestAnimationFrame(() => {
        colorSpyRaf = 0;
        colorUpdateScrollSpy();
      });
    }, { passive: true });
    let colorResizeTimer = 0;
    window.addEventListener('resize', () => {
      if (state.view !== 'colors') return;
      clearTimeout(colorResizeTimer);
      colorResizeTimer = setTimeout(() => {
        if (state.view === 'colors') renderColors();
      }, 150);
    });

    // R072 公开来源：搜索、城市/线网/等级/引用状态筛选、清除与引用线路跳转
    const sourceSearchEl = $('#sourceSearch');
    if (sourceSearchEl) sourceSearchEl.addEventListener('input', () => {
      sourceState.q = sourceSearchEl.value;
      renderSources();
    });
    const sourceSearchClearEl = $('#sourceSearchClear');
    if (sourceSearchClearEl) sourceSearchClearEl.addEventListener('click', () => {
      sourceState.q = '';
      if (sourceSearchEl) { sourceSearchEl.value = ''; sourceSearchEl.focus(); }
      renderSources();
    });
    const sourceFilterKeys = { sourceCity: 'city', sourceNet: 'net', sourceGrade: 'grade', sourceUsed: 'used' };
    Object.keys(sourceFilterKeys).forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', () => {
        sourceState[sourceFilterKeys[id]] = el.value;
        renderSources();
      });
    });
    const sourceResetEl = $('#sourceReset');
    if (sourceResetEl) sourceResetEl.addEventListener('click', () => {
      resetSourceState();
      renderSources();
    });
    const sourcesListEl = $('#sourcesList');
    if (sourcesListEl) sourcesListEl.addEventListener('click', e => {
      const clearBtn = e.target.closest ? e.target.closest('[data-source-clear]') : null;
      if (clearBtn) {
        resetSourceState();
        renderSources();
        return;
      }
      const lineBtn = e.target.closest ? e.target.closest('.source-line-link') : null;
      if (lineBtn) showLine(lineBtn.dataset.slug);
    });

    // 数据说明页 / 版权页目录与标题锚点：站内跳转，不整页刷新（两页各一套路由前缀）
    [['#view-data', '#/data'], ['#view-copyright', '#/copyright']].forEach(pair => {
      const viewEl = $(pair[0]);
      if (!viewEl) return;
      const prefix = pair[1];
      viewEl.addEventListener('click', e => {
        const a = e.target.closest ? e.target.closest('a.toc-link, a.h-anchor') : null;
        if (!a) return;
        const href = a.getAttribute('href') || '';
        if (href.indexOf(prefix + '?sec=') !== 0) return;
        e.preventDefault();
        const sec = decodeURIComponent(href.slice((prefix + '?sec=').length));
        state.sec = sec;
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

    let tLine;
    const lineSearch = $('#fLineSearch');
    if (lineSearch) lineSearch.addEventListener('input', e => {
      clearTimeout(tLine);
      const v = e.target.value;
      tLine = setTimeout(() => {
        state.q = v;
        if (state.view !== 'lines') { setView('lines', false); }
        renderLines();
        setHistory('replaceState', null, '#/lines' + qs());
      }, 90);
    });

    const moreBtn = $('#btnMoreFilters');
    const morePanel = $('#toolbarMore');
    if (moreBtn && morePanel) moreBtn.addEventListener('click', () => {
      const open = morePanel.hidden;
      morePanel.hidden = !open;
      moreBtn.setAttribute('aria-expanded', String(open));
      moreBtn.textContent = open ? '收起筛选' : '更多筛选';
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
      if ($('#fLineSearch')) $('#fLineSearch').value = '';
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
      const head = ['所属线网', '线路名称', '所在城市', '编组', '编组分组', '可编组', '最高运营时速', '运营里程km', '车站数', '平均站间距km', '主要车辆制造商', '自动化运行程度', '配属列车数', 'PIDS', '线路性质', '线路特点', '备考', '吐槽', '信源等级', '信源'];
      const body = rows.map(l => [l.net, l.name, l.city, l.cars, l.carsGroup, (l.carsKeys || []).join('；'), l.speed, l.length, l.stations, l.spacing, l.maker, l.goa, l.trainsShared ? '共用' + l.trainsShared + (l.trainsOwn ? '+自有' + l.trainsOwn : '') : (l.trainsText || l.trains), l.pids, l.kindRaw, l.tagsRaw, l.note, l.gripe, l.sourceGrade, (l.sources || []).join('；')]);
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
    // 详情里的来源编号跳到公开来源页并高亮对应条目
    $('#drawer').addEventListener('click', e => {
      const a = e.target.closest ? e.target.closest('a[data-source-id]') : null;
      if (!a) return;
      e.preventDefault();
      const id = a.dataset.sourceId;
      hideLine(false);
      resetSourceState();
      state.src = id;
      state.sec = '';
      setView('sources', true);
    });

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
        else if (state.view === 'sources') renderSources();
        else if (state.view === 'data') {
          buildDataToc();
          if (state.sec) focusSection(state.sec);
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
  renderHeroVisual();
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
      t.eq('线路数与 meta.total 一致', L.length, meta.total);
      t.eq('slug 唯一', new Set(L.map(l => l.slug)).size, L.length);
      t.ok('线路含信源等级、来源列表与字段级来源', L.every(l => typeof l.sourceGrade === 'string'
        && Array.isArray(l.sources) && !!l.sourceFields && typeof l.sourceFields === 'object'));
      t.ok('线路旧字段已移除', L.every(l => !('flags' in l) && !('review' in l) && !('conf' in l)
        && !('verified' in l) && !('missingN' in l)));
      const footCols = $$('.foot-top .foot-col');
      t.ok('页脚四列并排', $$('.foot-top > *').length === 4 && footCols.length === 3
        && footCols[0].querySelector('h3').textContent === '数据与资源'
        && footCols[1].querySelector('h3').textContent === '站点'
        && footCols[2].querySelector('h3').textContent === '关于与声明');
      t.ok('页脚含站点地图与 GitHub 入口', !!$('#footSitemap')
        && $('#footSitemap').getAttribute('href') === '#/sitemap'
        && !!$('#footGithub')
        && $('#footGithub').getAttribute('href') === 'https://github.com/lianjiaming/china-metro-atlas'
        && !footCols[1].textContent.includes('数据说明')
        && $$('.foot-in a').every(a => !['关于我们', '联系我们'].includes(a.textContent.trim())));
      t.ok('页脚一言为整行自然内容', ($('.foot-quote-label') || {}).textContent === '一言'
        && getComputedStyle($('.foot-quote')).display === 'block'
        && getComputedStyle($('.foot-quote')).borderTopWidth === '0px'
        && getComputedStyle($('.foot-quote')).borderBottomWidth === '0px');
      const footQuoteBefore = ($('#footQuoteText') || {}).textContent;
      if ($('#footQuoteBtn')) $('#footQuoteBtn').click();
      t.ok('页脚一言可换一句', !!$('#footQuoteBtn')
        && footQuoteBefore !== ($('#footQuoteText') || {}).textContent);
      t.ok('页脚底行左右锚定并含新口径', ($('.foot-copy') || {}).textContent === '© 2026 城市轨脉'
        && ($('.foot-info') || {}).textContent.includes('本站所有数据不代表官方口径。')
        && getComputedStyle($('.foot-meta')).justifyContent === 'space-between');

      /* 首页图表与散点 */
      t.group('首页');
      setView('overview', false);
      t.ok('hero 标题与导语已渲染', $('#heroTitle').textContent.trim().length > 0
        && $('#heroLead').textContent.trim().length > 20);
      t.eq('首屏四个数字锚点', $$('#view-overview .hero-stats .hero-stat').length, 4);
      const heroSwatches = $$('#heroVisual .hero-swatch');
      t.eq('hero 右侧马赛克覆盖全部有颜色线路', heroSwatches.length,
        L.filter(l => { const c = lineColorOf(l); return !!(c && c.hex); }).length);
      t.ok('hero 右侧只保留马赛克、无文字与全部色卡入口', !!$('#heroVisual')
        && !$('#heroVisual .hero-visual-head') && !$('#heroVisual a')
        && !$('#heroVisual').textContent.trim());
      t.ok('首页保留“查看色卡”按钮', $$('#view-overview a[href="#/colors"]')
        .some(a => a.textContent.trim() === '查看色卡'));
      if (heroSwatches.length) {
        const firstHeroSwatch = heroSwatches[0];
        firstHeroSwatch.click();
        t.ok('点首页马赛克色块打开详情', $('#drawer').classList.contains('on')
          && openSlug === firstHeroSwatch.dataset.slug);
        hideLine(false);
      }
      t.ok('六张图都有内容', ['chartNets', 'chartCars', 'chartGoa', 'chartSpeed', 'chartKinds', 'chartScatter']
        .every(id => { const el = document.getElementById(id); return el && el.children.length > 0; }));

      const carSeg = $('#chartCars circle[data-car-groups="6B"]');
      const sixB = L.filter(l => l.carsGroup === '6B').length;
      t.ok('编组圆环可点', !!carSeg);
      if (carSeg) {
        carSeg.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        t.eq('圆环按 6B 筛选', currentRows().length, sixB);
        const otherSeg = $('#chartCars circle[data-car-groups*="|"]');
        const otherGroups = otherSeg ? otherSeg.dataset.carGroups.split('|') : [];
        state.carGroups = otherGroups;
        t.eq('圆环“其他”按组筛选', currentRows().length,
          L.filter(l => otherGroups.includes(l.carsGroup)).length);
        $('#btnReset').click();
      }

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
      t.ok('每张卡都有真实线路色带', $$('#netGrid .net-card').every(c => c.querySelectorAll('.net-color').length > 0));
      const firstNetColor = $('#netGrid .net-color');
      const colorSlug = firstNetColor.dataset.slug;
      firstNetColor.click();
      t.ok('点线网色块打开线路详情', $('#drawer').classList.contains('on')
        && location.hash === '#/line/' + colorSlug);
      hideLine(false);
      const cardMainBtn = $('#netGrid .net-card-main');
      const cardNet = cardMainBtn.dataset.net;
      cardMainBtn.click();
      t.ok('点线网卡主体进入线路库对应线网', state.view === 'lines' && state.nets.includes(cardNet));
      t.ok('线网筛选后每行都属于该线网', $$('#lineTableBody tr[data-slug]').length > 0
        && currentRows().every(l => l.net === cardNet));
      $('#btnReset').click();
      // R067：从已滚动的线网页点“合肥”后，线路库必须立即回顶，首行不被 sticky 表头盖住
      setView('nets', false);
      const hefeiCard = $$('#netGrid .net-card').find(c => c.dataset.net === '合肥');
      if (hefeiCard) {
        const root = document.documentElement;
        const prevScrollBehavior = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto';
        window.scrollTo(0, 600);
        hefeiCard.querySelector('.net-card-main').click();
        const firstRow = $('#lineTableBody tr[data-slug]');
        const thead = $('#lineTable thead');
        t.ok('点合肥卡后立即回顶且首行不被表头遮挡',
          state.view === 'lines' && state.nets.includes('合肥') && scrollY === 0
            && !!firstRow && !!thead
            && firstRow.getBoundingClientRect().top >= thead.getBoundingClientRect().bottom - 1);
        root.style.scrollBehavior = prevScrollBehavior;
        $('#btnReset').click();
      }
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
      t.ok('线路表删除重复城市列', !$('#lineTable thead th[data-sort="city"]'));
      t.ok('线路名左侧有真实标识色条', $$('#lineTableBody tr[data-slug]').length > 0
        && $$('#lineTableBody tr[data-slug]').every(tr => {
          const bar = tr.querySelector('.line-color-bar');
          return !!bar && bar.style.getPropertyValue('--c').trim().length > 0;
        }));
      t.ok('线路表不显示信源列', $$('#lineTable thead th').length === 11
        && !$('#lineTable thead th[data-sort="sourceGrade"]') && !$('#lineTableBody .src-cell'));
      t.ok('更多筛选默认收起', $('#toolbarMore').hidden && $('#btnMoreFilters').getAttribute('aria-expanded') === 'false');
      $('#btnMoreFilters').click();
      t.ok('更多筛选可展开', !$('#toolbarMore').hidden
        && $('#btnMoreFilters').getAttribute('aria-expanded') === 'true');
      $('#btnMoreFilters').click();
      t.ok('表格主体为亮色面板', getComputedStyle($('.table-wrap')).backgroundColor !== 'rgba(0, 0, 0, 0)');
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1 });
      const row = $('#lineTableBody tr[data-slug]');
      const rowLine = L.find(x => x.slug === row.dataset.slug);
      row.click();
      t.ok('点行打开详情并写入 slug URL', $('#drawer').classList.contains('on')
        && location.hash === '#/line/' + rowLine.slug);
      hideLine(false);

      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, nets: ['上海', '北京'] });
      const multiRows = currentRows();
      t.ok('多选线网（同维度取或）', multiRows.length > 0
        && multiRows.every(l => ['上海', '北京'].includes(l.net))
        && ['上海', '北京'].every(n => multiRows.some(l => l.net === n)));
      Object.assign(state, emptyFilters(), { sort: 'net', dir: 1, cities: ['南京', '合肥'] });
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
      t.ok('详情是中间弹窗', $('#drawer').getAttribute('role') === 'dialog'
        && $('#drawer').getAttribute('aria-modal') === 'true');
      t.ok('打开后焦点在关闭按钮', document.activeElement && document.activeElement.id === 'drawerClose');
      const dCss = getComputedStyle($('#drawer'));
      t.ok('详情居中、不是右侧抽屉', dCss.position === 'fixed'
        && Math.abs(parseFloat(dCss.left) - innerWidth / 2) <= 2
        && Math.abs(parseFloat(dCss.top) - innerHeight / 2) <= 2);
      hideLine(false);
      t.ok('关闭后焦点不在弹窗内', !$('#drawer').contains(document.activeElement));

      // R063：详情「信源」块、字段级来源与来源页跳转
      const fsLine = L.find(l => Object.keys(l.sourceFields || {}).length);
      if (fsLine) {
        showLine(fsLine.slug, false);
        t.ok('详情有信源块', $$('#drawer .drawer-section h4')
          .some(h => h.textContent.trim() === '信源'));
        t.ok('详情来源链接到来源页', uniqIds(fsLine.sources).every(id =>
          $$('#drawer .source-block a[data-source-id]').some(a =>
            a.dataset.sourceId === id && a.getAttribute('href') === '#/sources?src=' + encodeURIComponent(id))));
        const fieldKeys = Object.keys(fsLine.sourceFields);
        t.ok('字段级来源显示字段与来源 ID', fieldKeys.every(f => {
          const rowEl = $$('#drawer .source-block .src-row').find(x =>
            x.querySelector('.src-field') && x.querySelector('.src-field').textContent === f);
          if (!rowEl) return false;
          const m = fsLine.sourceFields[f] || {};
          return uniqIds(m.primary).concat(uniqIds(m.reference)).every(id => rowEl.textContent.includes(id));
        }));
        t.ok('详情无旧完整度与待核实块', !$('#drawer .badge.conf')
          && !$('#drawer').textContent.includes('待核实项') && !$('#drawer').textContent.includes('核对记录'));
        const firstSrcLink = $('#drawer .source-block a[data-source-id]');
        if (firstSrcLink) {
          const picked = firstSrcLink.dataset.sourceId;
          sourceState.q = 'stale-source-filter';
          sourceState.city = '北京';
          sourceState.net = '北京';
          sourceState.grade = 'A';
          sourceState.used = 'unused';
          firstSrcLink.click();
          t.ok('详情来源链接打开来源页并定位', state.view === 'sources' && state.src === picked
            && location.hash.indexOf('#/sources?src=') === 0);
          t.ok('详情来源链接先重置来源筛选', sourceState.q === '' && sourceState.city === ''
            && sourceState.net === '' && sourceState.grade === '' && sourceState.used === '');
          setView('lines', false);
        }
        hideLine(false);
      }

      /* 线路色卡 */
      t.group('色卡');
      setView('colors', false);
      const colorRowsVisible = COLOR_ROWS.filter(r => L.some(l => l.slug === r.slug));
      const netCounts = {};
      colorRowsVisible.forEach(r => { netCounts[r.net] = (netCounts[r.net] || 0) + 1; });
      const colorNets = Object.keys(netCounts);
      const mainNets = colorNets.filter(n => netCounts[n] >= 4);
      t.ok('色卡页有搜索/索引/排序/箭头', !!$('#colorSearch') && !!$('#colorIndex')
        && !!$('#colorSortToggle') && !!$('#colorIndexPrev') && !!$('#colorIndexNext'));
      t.ok('色卡无折叠控件', !$('#colorFoldToggle') && !$('#colorGroups .color-group-toggle'));
      t.eq('色卡默认完整显示全部线路', $$('#colorGroups .color-brick').length, L.length);
      t.ok('色卡索引按钮不竖排', $('#colorIndex .color-index-item')
        && getComputedStyle($('#colorIndex .color-index-item')).whiteSpace === 'nowrap'
        && $('#colorIndex .color-index-item').getBoundingClientRect().height < 60);
      const smallExpected = colorRowsVisible.filter(r => netCounts[r.net] <= 3).length;
      t.eq('1–3 条小城合并为小城色票', $$('#colorGroups .color-group-small .color-brick').length, smallExpected);
      const tipTile = $$('#colorGroups .color-tile').find(it => it.querySelector('.color-tip'));
      if (tipTile) {
        const tip = tipTile.querySelector('.color-tip');
        const open = tipTile.querySelector('.color-open');
        if (open) open.focus();
        t.ok('色卡详情为不遮行的固定检查条', getComputedStyle(tip).position === 'fixed'
          && getComputedStyle(tip).display === 'flex');
        if (open) open.blur();
      }
      const firstColor = $('#colorGroups .color-tile');
      if (firstColor) {
        const colorLine = L.find(x => x.slug === firstColor.dataset.slug);
        const openBtn = firstColor.querySelector('.color-open');
        if (openBtn) openBtn.click();
        t.eq('色卡点条目打开详情', ($('#drawer .drawer-title') || {}).textContent, colorLine && colorLine.name);
        // R067：紧凑颜色行（小色样 + 等宽 HEX + PANTONE/CMYK），不再放大色块
        const cDot = $('#drawer .detail-color-dot');
        const cHex = $('#drawer .detail-hex');
        const cMeta = $('#drawer .detail-color-meta');
        t.ok('颜色行有色值与 PANTONE/CMYK', !!cDot
          && cDot.style.getPropertyValue('--c').trim().length > 0
          && !!cHex && /#[0-9A-Fa-f]{6}/.test(cHex.textContent)
          && !!cMeta && cMeta.textContent.includes('PANTONE') && cMeta.textContent.includes('CMYK'));
        const cDotR = cDot ? cDot.getBoundingClientRect() : { width: 0, height: 0 };
        t.ok('颜色小样有实际尺寸且不放大', cDotR.width >= 12 && cDotR.height >= 12
          && cDotR.height <= 24, Math.round(cDotR.width) + '×' + Math.round(cDotR.height));
        t.ok('详情有 HEX 复制按钮', !!$('#drawerHexCopy'));
        hideLine(false);
      }
      const maxNet = mainNets.slice().sort((a, b) => netCounts[b] - netCounts[a] || mainNets.indexOf(a) - mainNets.indexOf(b))[0];
      const firstGroupTitle = $('#colorGroups .color-group-head h3');
      t.ok('色卡默认按线路数降序', !!firstGroupTitle && firstGroupTitle.textContent.includes(maxNet)
        && $('#colorSortToggle').getAttribute('aria-pressed') === 'true');
      const colorSearchEl = $('#colorSearch');
      colorSearchEl.value = '上海';
      colorSearchEl.dispatchEvent(new Event('input', { bubbles: true }));
      const shq = '上海';
      const shExpectedRows = colorRowsVisible.filter(r =>
        String(r.net).toLowerCase().includes(shq) || colorRowMatches(r, shq)).length;
      t.eq('搜索城市显示命中线路', $$('#colorGroups .color-tile').length, shExpectedRows);
      t.ok('搜索无结果给空态', (() => {
        colorSearchEl.value = '__no_color_match__';
        colorSearchEl.dispatchEvent(new Event('input', { bubbles: true }));
        return !!$('#colorGroups .color-empty') && !!$('#colorGroups [data-color-clear]')
          && $$('#colorGroups .color-tile').length === 0;
      })());
      $('#colorGroups [data-color-clear]').click();
      const hexRow = colorRowsVisible.find(r => netCounts[r.net] >= 3) || colorRowsVisible[0];
      colorSearchEl.value = hexRow.hex;
      colorSearchEl.dispatchEvent(new Event('input', { bubbles: true }));
      t.ok('搜索 HEX 命中线路', $$('#colorGroups .color-tile').some(it => it.dataset.slug === hexRow.slug));
      colorSearchEl.value = '';
      colorSearchEl.dispatchEvent(new Event('input', { bubbles: true }));
      const idxBtn = $('#colorIndex .color-index-item');
      idxBtn.click();
      const idxGroup = $$('#colorGroups .color-group').filter(g => g.dataset.net === idxBtn.dataset.net)[0];
      t.ok('色卡索引点击有选中态', idxBtn.classList.contains('is-active')
        && idxBtn.getAttribute('aria-current') === 'true');
      t.ok('色卡索引高亮分组并按吸顶高度留白', !!idxGroup && idxGroup.classList.contains('is-target')
        && parseFloat(idxGroup.style.scrollMarginTop) >= 60);
      const spyNet = mainNets[0];
      const spyGroup = $$('#colorGroups .color-group').filter(g => g.dataset.net === spyNet)[0];
      if (spyGroup) {
        const y = Math.max(0, spyGroup.getBoundingClientRect().top + window.scrollY - (colorAnchorOffset() + 10));
        const root = document.documentElement;
        const prev = root.style.scrollBehavior;
        root.style.scrollBehavior = 'auto';
        window.scrollTo(0, y);
        root.style.scrollBehavior = prev;
        colorUpdateScrollSpy();
        const active = $$('#colorIndex .color-index-item').find(b => b.classList.contains('is-active'));
        t.ok('色卡滚动时高亮当前城市', !!active && active.dataset.net === spyNet);
        window.scrollTo(0, 0);
      }
      setView('lines', false);

      /* 公开来源页（R072：城市分组 + 筛选） */
      t.group('公开来源');
      const crossRows = SOURCE_ROWS.filter(r => sourceCities(r).length > 1);
      resetSourceState();
      state.src = '';
      sourceSrcSeen = '';
      setView('sources', false);
      const setSourceSelect = (id, value) => {
        const el = document.getElementById(id);
        if (!el) return;
        el.value = value;
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      const setSourceSearch = value => {
        const el = $('#sourceSearch');
        if (!el) return;
        el.value = value;
        el.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const srcGroups = () => $$('#sourcesList .source-group');
      const srcCards = () => $$('#sourcesList .source-item');
      const srcUnique = () => new Set(srcCards().map(el => el.dataset.src)).size;
      const srcCardsOf = id => srcCards().filter(el => el.dataset.src === String(id));
      const srcReset = () => { const b = $('#sourceReset'); if (b) b.click(); };


      const srcGroupsNow = srcGroups();
      t.ok('城市组按来源数降序、同数按城市名', srcGroupsNow.every((g, i) => {
        if (!i) return true;
        const prev = srcGroupsNow[i - 1].dataset.city;
        const cur = g.dataset.city;
        const diff = SOURCE_CITY_COUNTS[prev] - SOURCE_CITY_COUNTS[cur];
        return diff > 0 || (diff === 0 && String(prev).localeCompare(String(cur), 'zh') <= 0);
      }));
      t.ok('跨城来源在每个相关城市组各出现一次', crossRows.every(r => sourceCities(r).every(c => {
        const g = srcGroupsNow.filter(x => x.dataset.city === c)[0];
        return !!g && $$('.source-item', g)
          .filter(el => el.dataset.src === String(r.id)).length === 1;
      })));
      if (onlyMainland) {
        const visibleNets = {};
        L.forEach(l => { visibleNets[l.net] = true; });
        const netOpts = $$('#sourceNet option').slice(1);
        t.ok('仅大陆线网选项不含隐藏线网', netOpts.every(o => !!visibleNets[o.value]));
      }
      t.ok('每条来源有 GB/T 引用文本', SOURCE_ROWS.every(r =>
        typeof r.citation === 'string' && r.citation.includes('[' + r.docType + ']')));
      t.ok('新闻类型引用包含发布者段', SOURCE_ROWS.some(r => r.docType === 'N/OL'
        && r.publisher && r.citation.includes(r.publisher + ', (')));
      const urlRow = SOURCE_ROWS.find(r => /^https?:\/\//i.test(String(r.url || '').trim()));
      if (urlRow) {
        const it = srcCardsOf(urlRow.id)[0];
        const a = it && it.querySelector('.source-citation a');
        t.ok('来源引文内标题/URL 链接到 URL', !!a && a.getAttribute('href') === String(urlRow.url).trim()
          && a.getAttribute('target') === '_blank');
      }
      const unusedRow = SOURCE_ROWS.find(r => !sourceUsed(r));
      if (unusedRow) {
        const it = srcCardsOf(unusedRow.id)[0];
        t.ok('未引用来源有标记', !!it && it.classList.contains('is-unused')
          && it.textContent.includes('未引用'));
      }
      const refRow = SOURCE_ROWS.find(r => sourceUsed(r)
        && (sourceLineRefs[String(r.id)] || []).length > 0);
      if (refRow) {
        const refEl = srcCardsOf(refRow.id)[0];
        const refs = sourceLineRefs[String(refRow.id)];
        const links = refEl ? $$('.source-line-link', refEl) : [];
        t.ok('来源卡底部列引用线路', !!refEl && links.length === refs.length
          && refs.every(x => links.some(b => b.dataset.slug === x.slug
            && b.textContent.includes(x.net) && b.textContent.includes(x.name))));
      }
      const hiddenUsedRows = SOURCE_ROWS.filter(r => sourceUsed(r)
        && !(sourceLineRefs[String(r.id)] || []).length);
      if (onlyMainland) {
        t.ok('当前范围无可见线路的已引用来源有说明', hiddenUsedRows.length > 0
          && hiddenUsedRows.every(r => {
            const el = srcCardsOf(r.id)[0];
            return !!el && el.querySelector('.source-lines').textContent.includes('当前范围无引用线路')
              && !el.classList.contains('is-unused');
          }));
      }

      // 城市筛选
      const cityPick = SOURCE_CITY_ORDER[0];
      setSourceSelect('sourceCity', cityPick);
      t.ok('城市筛选只剩该城市组', srcGroups().length === 1
        && srcGroups()[0].dataset.city === cityPick);
      t.ok('来源筛选不写 URL', location.hash === '#/sources');
      srcReset();

      // 线网筛选
      const netPick = SOURCE_NET_ORDER[0];
      setSourceSelect('sourceNet', netPick);
      t.ok('线网筛选只留引用该线网的来源', srcCards().length > 0
        && srcCards().every(el => (sourceNetworks[el.dataset.src] || []).indexOf(netPick) >= 0));
      srcReset();

      // 等级筛选（— 必须保留平台参考）
      setSourceSelect('sourceGrade', '—');
      t.ok('等级 — 筛选保留平台参考', srcCards().length > 0
        && srcCards().every(el => normGrade((SOURCE_BY_ID[el.dataset.src] || {}).grade) === '—'));
      srcReset();

      // 引用状态筛选
      setSourceSelect('sourceUsed', 'unused');
      t.ok('未引用筛选卡片均带未引用标记', srcCards().length > 0 && srcCards().every(el =>
        el.classList.contains('is-unused') && el.textContent.includes('未引用')));
      srcReset();
      setSourceSelect('sourceUsed', 'used');
      t.ok('已引用筛选卡片均非未引用', srcCards().length > 0 && srcCards().every(el =>
        !el.classList.contains('is-unused')
        && sourceUsed(SOURCE_BY_ID[el.dataset.src])));
      srcReset();

      // 搜索
      setSourceSearch('广州');
      const searchRows = SOURCE_ROWS.filter(r =>
        sourceMatches(r, { q: '广州', city: '', net: '', grade: '', used: '' }));
      t.eq('搜索广州卡片数正确', srcCards().length,
        searchRows.reduce((n, r) => n + sourceCities(r).length, 0));
      srcReset();
      setSourceSearch('fs002');
      t.ok('搜索编号命中跨城来源的多处卡片', srcCards().length === 2
        && srcCards().every(el => el.dataset.src === 'fs002'));
      srcReset();

      // 空态与清除
      setSourceSearch('__no_source_match__');
      t.eq('无匹配来源时卡片为 0', srcCards().length, 0);
      const emptyClear = $('#sourcesList [data-source-clear]');
      if (emptyClear) emptyClear.click();

      // 组合筛选
      setSourceSelect('sourceCity', '广州');
      setSourceSelect('sourceNet', '广佛');
      setSourceSelect('sourceGrade', 'A');
      setSourceSelect('sourceUsed', 'used');
      setSourceSearch('广州');
      const srcComboFilter = { q: '广州', city: '广州', net: '广佛', grade: 'A', used: 'used' };
      const srcComboRows = SOURCE_ROWS.filter(r => sourceMatches(r, srcComboFilter));
      // 城市筛选下每个来源只在所选城市出现一次，跨城来源不再重复计入
      const srcComboCards = srcComboRows.length;
      t.eq('组合筛选卡片数正确', srcCards().length, srcComboCards);
      t.ok('组合筛选只显示广州组', srcGroups().length === 1
        && srcGroups()[0].dataset.city === '广州');
      srcReset();

      // src 深链：复位筛选、跨城多点高亮；不存在的目标不报错
      const crossTarget = crossRows[0];
      setSourceSelect('sourceCity', '北京');
      setSourceSearch('__block_target__');
      sourceSrcSeen = '';
      state.src = String(crossTarget.id);
      setView('sources', false);
      t.ok('src 深链清空来源筛选', sourceState.q === '' && sourceState.city === ''
        && sourceState.net === '' && sourceState.grade === '' && sourceState.used === ''
        && $('#sourceSearch').value === '' && $('#sourceCity').value === '');
      const deepCards = srcCardsOf(crossTarget.id);
      t.ok('跨城来源深链多处高亮', deepCards.length === 2
        && deepCards.every(el => el.classList.contains('is-target')));
      sourceSrcSeen = String(crossTarget.id);
      setSourceSelect('sourceCity', '北京');
      t.ok('src 深链后仍可继续筛选', sourceState.city === '北京'
        && srcGroups().length === 1 && srcGroups()[0].dataset.city === '北京'
        && srcCardsOf(crossTarget.id).length === 0);
      srcReset();
      t.ok('清除筛选后深链目标重新可见并高亮', srcCardsOf(crossTarget.id).length === 2
        && srcCardsOf(crossTarget.id).every(el => el.classList.contains('is-target')));
      state.src = '__no_such_source__';
      setView('sources', false);
      t.ok('不存在的 src 不报错', srcGroups().length === 54 && srcCards().length === 652
        && !$('#sourcesList .source-item.is-target'));
      state.src = '';
      sourceSrcSeen = '';
      setView('sources', false);

      // 来源卡引用线路打开详情；返回来源页保留 sourceState
      srcReset();
      setSourceSelect('sourceCity', '北京');
      const stateBefore = JSON.stringify(sourceState);
      const lineBtn = $('#sourcesList .source-line-link');
      if (lineBtn) {
        lineBtn.click();
        t.ok('来源卡引用线路打开详情', $('#drawer').classList.contains('on')
          && location.hash.indexOf('#/line/') === 0);
        hideLine(false);
        setView('sources', false);
        t.ok('返回来源页保留筛选', JSON.stringify(sourceState) === stateBefore
          && srcGroups().length === 1 && srcGroups()[0].dataset.city === '北京');
      }
      srcReset();

      /* 数据说明页：目录、锚点 */
      t.group('数据说明页');
      setView('data', true);
      t.ok('旧数据质量段与入口已移除', !$('#data-quality')
        && !$$('#dataTocNav a').some(a => (a.getAttribute('href') || '').includes('dq=1')));
      const secLinks = $$('#dataTocNav a').filter(a =>
        (a.getAttribute('href') || '').indexOf('#/data?sec=') === 0);
      const tocTarget = secLinks[Math.min(3, secLinks.length - 1)] || null;
      const targetId = tocTarget ? decodeURIComponent(tocTarget.getAttribute('href').replace('#/data?sec=', '')) : '';
      if (tocTarget) tocTarget.click();
      t.ok('点目录写入 sec 并滚动', !!tocTarget && location.hash.indexOf('sec=') > 0 && state.sec === targetId);
      const targetRect = targetId ? document.getElementById(targetId).getBoundingClientRect() : null;
      t.ok('目标标题进入视口', !!targetRect && targetRect.top >= -10 && targetRect.top < innerHeight / 2);

      /* 关于我们页：全宽、无侧栏 */
      t.group('关于我们页');
      setView('about', true);
      t.ok('关于我们页渲染', !!$('#aboutProse h2') && $('#aboutProse').textContent.includes('关于我们'));
      t.ok('页面说明含数据说明链接', !!$('[data-note="nets-kinds"] a[href^="#/data"]'));

      /* 版权页 */
      t.group('版权页');
      t.ok('版权页渲染', !!$('#copyrightProse h2')
        && $('#copyrightProse').textContent.includes('CC BY-NC-SA 4.0'));
      // R055：版权页照数据说明页的机制加右侧目录（条目全部由 h2/h3 生成）
      setView('copyright', true);
      const crLinks = $$('#copyrightTocNav a');
      const crTarget = crLinks.length ? decodeURIComponent(
        crLinks[0].getAttribute('href').replace('#/copyright?sec=', '')) : '';
      if (crTarget) crLinks[0].click();
      t.ok('版权页点目录写入 sec', !!crTarget && location.hash.indexOf('#/copyright?sec=') === 0
        && state.sec === crTarget, '地址 ' + location.hash + ' / sec ' + state.sec);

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
