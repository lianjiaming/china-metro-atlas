'use strict';

/* 线路编辑器 v0.3（G003）
 * 纯原生 JS，零依赖、零外部请求。
 * 所有 POST 携带 X-GUI-Token（从 <meta name="gui-token"> 读取）。
 * G003：仅保存（跳过重建）、待重建横幅、撤销原因、操作说明列、多入口本地站点。
 */
(function () {
  /* ================= 常量 ================= */

  var tokenMeta = document.querySelector('meta[name="gui-token"]');
  var TOKEN = tokenMeta ? (tokenMeta.getAttribute('content') || '').trim() : '';
  var TOKEN_READY = TOKEN && TOKEN.indexOf('__GUI_TOKEN__') === -1;

  var LIVE_URL = 'https://metro.jimmylianqwq.top/';
  var PUBLISH_WAIT_HINT = '将写入本地并推送到 GitHub Pages，约 20 秒后更新 metro.jimmylianqwq.top；继续？';

  var ORIGIN_LABEL = { source: '源表', local: '本地新增' };
  var HEALTH_LABEL = { green: '健康', yellow: '需注意', red: '异常', unknown: '未知' };
  var ACTION_LABEL = {
    edit: '编辑',
    add: '新增',
    undo: '撤销',
    restore: '恢复快照',
    pipeline: '重建',
    baseline: '接受基线',
    health: '健康重检',
    absorb: '吸收源表',
    remove: '移除本地'
  };

  var EDIT_GROUPS = [
    { title: '基本信息', fields: ['所在城市', '线路性质', '线路特点'], area: ['线路特点'] },
    { title: '车辆', fields: ['编组', '主要车辆制造商', '自动化运行程度', '配属列车数'] },
    { title: '运营', fields: ['最高运营时速', '运营里程', '车站数', 'PIDS'] },
    { title: '其他', fields: ['备考', '吐槽'], area: ['备考', '吐槽'] }
  ];

  var ADD_FIELDS = [
    '编组', '最高运营时速', '运营里程', '车站数', '主要车辆制造商',
    '自动化运行程度', '配属列车数', 'PIDS', '线路性质', '线路特点', '备考', '吐槽'
  ];
  var ADD_AREA = ['线路特点', '备考', '吐槽'];
  var EDIT_META = ['note', 'sourceTitle', 'sourceUrl', 'evidenceUrl'];
  var ADV_FIELDS = ['cityCode', 'citySlug', 'slot', 'ledgerType'];

  /* 多值字段旁的短提示（G003：数据里只写中文逗号，/ 仅展示） */
  var FIELD_HINTS = {
    '所在城市': '多个城市用中文逗号（，）分隔',
    '线路性质': '多值用中文逗号（，），不要用 /',
    '线路特点': '多值用中文逗号（，）；/ 仅页面展示',
    '主要车辆制造商': '多个厂商用中文逗号（，）分隔'
  };
  var MULTI_HINT = '多值字段用中文逗号（，）；/ 只用于页面展示，不写进 CSV。';
  var SAVE_ONLY_TEXT = '已保存，待重建。请到维护页及时重建，否则站点仍是旧数据。';
  var SAVE_ONLY_CONFIRM = '只保存数据，不重建站点；之后请到维护页重建。';
  var SITE_LINK_LABEL = '打开本地站点 ↗';
  var SITE_LINK_DEFAULT = '/site/index.html';

  /* ================= 状态 ================= */

  var state = {
    loaded: false,
    meta: {
      total: 0, sourceTotal: 0, overlayTotal: 0, netCount: 0, fixupCount: 0,
      commit: '', dirty: false, health: { level: 'unknown', messages: [] },
      pendingRebuild: null
    },
    lines: [],
    networks: [],
    operations: [],
    backups: [],
    lastBuild: null,
    lastPublish: null,
    siteUrl: ''
  };

  var ui = {
    tab: 'library',
    selected: null,
    editor: null,
    editorBusy: false,
    editorPreview: null,
    renamePreview: null,
    editorSeq: 0,
    addBusy: false,
    addPreview: null,
    addConflicts: [],
    addAppliedPayload: null,
    networkBusy: false,
    networkPreview: null,
    idSeq: 0,
    idTimer: 0,
    maintBusy: false,
    publishBusy: false,
    lastApply: null,
    stateFailed: false,
    undoOpen: false,
    undoId: null
  };

  /* ================= DOM ================= */

  function $(sel, root) { return (root || document).querySelector(sel); }
  function $$(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }

  var dom = {
    globalError: $('#globalError'),
    commitChip: $('#commitChip'),
    healthBadge: $('#healthBadge'),
    pendingBanner: $('#pendingBanner'),
    rebuildPendingHint: $('#rebuildPendingHint'),
    pendingPanel: $('#pendingPanel'),
    pendingAction: $('#pendingAction'),
    pendingTime: $('#pendingTime'),
    pendingOpid: $('#pendingOpid'),
    pendingSummary: $('#pendingSummary'),
    publishPendingHint: $('#publishPendingHint'),
    undoDialog: $('#undoDialog'),
    undoOpId: $('#undoOpId'),
    undoReason: $('#undoReason'),

    lineSearch: $('#lineSearch'),
    filterNet: $('#filterNet'),
    filterCity: $('#filterCity'),
    filterOrigin: $('#filterOrigin'),
    filterFixup: $('#filterFixup'),
    listCount: $('#listCount'),
    lineBody: $('#lineBody'),
    editor: $('#editor'),

    addNet: $('#addNet'),
    addName: $('#addName'),
    addCity: $('#addCity'),
    addFields: $('#addFields'),
    addNote: $('#addNote'),
    addSourceTitle: $('#addSourceTitle'),
    addSourceUrl: $('#addSourceUrl'),
    addFormError: $('#addFormError'),
    addResult: $('#addResult'),
    advToggle: $('#advToggle'),
    advFields: $('#advFields'),
    advCityCode: $('#advCityCode'),
    advCitySlug: $('#advCitySlug'),
    advSlot: $('#advSlot'),
    advLedgerType: $('#advLedgerType'),
    idRuleHint: $('#idRuleHint'),
    idConflicts: $('#idConflicts'),

    networkCount: $('#networkCount'),
    networkBody: $('#networkBody'),
    netName: $('#netName'),
    netCity: $('#netCity'),
    netCityCode: $('#netCityCode'),
    netCitySlug: $('#netCitySlug'),
    netNote: $('#netNote'),
    networkError: $('#networkError'),
    networkResult: $('#networkResult'),

    healthCardBody: $('#healthCardBody'),
    countTotal: $('#countTotal'),
    countSource: $('#countSource'),
    countLocal: $('#countLocal'),
    countFixup: $('#countFixup'),
    opsBody: $('#opsBody'),
    backupList: $('#backupList'),
    buildDetails: $('#buildDetails'),
    buildStatus: $('#buildStatus'),
    buildLog: $('#buildLog'),
    cmdList: $('#cmdList'),
    maintResult: $('#maintResult'),
    removeLocalSelect: $('#removeLocalSelect'),
    publishStatus: $('#publishStatus'),
    publishCommit: $('#publishCommit'),
    publishMessage: $('#publishMessage'),
    publishLiveLink: $('#publishLiveLink'),
    publishError: $('#publishError'),
    publishLogBox: $('#publishLogBox'),
    publishLog: $('#publishLog'),

    toasts: $('#toasts')
  };

  /* ================= 工具 ================= */

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function fmt(value) {
    if (value === null || value === undefined || value === '') return '—';
    if (Array.isArray(value)) {
      if (!value.length) return '—';
      return value.map(fmt).join('、');
    }
    if (typeof value === 'object') {
      try { return JSON.stringify(value); } catch (err) { return String(value); }
    }
    return String(value);
  }

  function textValue(value) {
    return value === null || value === undefined ? '' : String(value);
  }

  function fmtConflict(item) {
    if (item && typeof item === 'object') {
      return Object.keys(item).map(function (key) { return key + '=' + fmt(item[key]); }).join(' / ');
    }
    return fmt(item);
  }

  /* 城市展示：原始值按 , ， 、 ; ； / 拆分后用 " / " 连接；数据本身不写 /（G003） */
  function formatCities(value) {
    var text = textValue(value).trim();
    if (!text) return '—';
    var parts = text.split(/[,，、;；\/]+/).map(function (part) { return part.trim(); })
      .filter(function (part) { return part !== ''; });
    if (!parts.length) return '—';
    return parts.join(' / ');
  }

  function siteLinkHTML() {
    return '<a class="btn sm site-link" href="' + SITE_LINK_DEFAULT + '" target="_blank" rel="noopener">' +
      SITE_LINK_LABEL + '</a>';
  }

  /* 所有 .site-link 统一取 state.siteUrl（G003，多入口） */
  function applySiteLinks() {
    var url = state.siteUrl || '';
    $$('.site-link').forEach(function (el) {
      if (url) {
        el.href = url;
        el.classList.remove('is-disabled');
        el.removeAttribute('aria-disabled');
        el.removeAttribute('title');
      } else {
        el.href = '#';
        el.classList.add('is-disabled');
        el.setAttribute('aria-disabled', 'true');
        el.title = '站点尚未生成，请先在维护页重建';
      }
    });
  }

  function validationToast(errors) {
    if (!errors || !errors.length) return;
    toast(errors.length > 1 ? '请先处理预检问题' : errors[0], 'error');
  }

  function debounce(fn, wait) {
    var timer = 0;
    return function () {
      var args = arguments;
      var ctx = this;
      clearTimeout(timer);
      timer = setTimeout(function () { fn.apply(ctx, args); }, wait);
    };
  }

  function toast(message, type) {
    if (!dom.toasts) return;
    var el = document.createElement('div');
    el.className = 'toast ' + (type || 'info');
    el.textContent = String(message);
    dom.toasts.appendChild(el);
    setTimeout(function () { el.classList.add('out'); }, 3200);
    setTimeout(function () { el.remove(); }, 3650);
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
      } else {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        ta.remove();
        if (!ok) throw new Error('copy failed');
      }
      toast('已复制到剪贴板', 'success');
    } catch (err) {
      toast('复制失败，请手动选择文本', 'error');
    }
  }

  /* ================= API ================= */

  function ApiError(message, info) {
    this.name = 'ApiError';
    this.message = message || '请求失败';
    this.status = (info && info.status) || 0;
    this.code = (info && info.code) || '';
    this.details = (info && info.details) || [];
    this.log = (info && info.log) || '';
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  async function api(path, opts) {
    opts = opts || {};
    var method = opts.method || 'GET';
    var headers = { 'Accept': 'application/json' };
    var body;
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    if (method !== 'GET') headers['X-GUI-Token'] = TOKEN;

    var res;
    try {
      res = await fetch(path, { method: method, headers: headers, body: body, cache: 'no-store' });
    } catch (err) {
      throw new ApiError('网络请求失败：' + (err && err.message ? err.message : '无法连接后端'), { status: 0 });
    }

    var raw = '';
    try { raw = await res.text(); } catch (err) { raw = ''; }
    var data = null;
    if (raw) {
      try { data = JSON.parse(raw); } catch (err) { data = null; }
    }

    if (!res.ok || !data || data.ok === false) {
      throw new ApiError(
        (data && data.error) || ('请求失败（HTTP ' + res.status + '）'),
        {
          status: res.status,
          code: data && data.code ? data.code : '',
          details: data && data.details ? data.details : [],
          log: data && data.log ? data.log : ''
        }
      );
    }
    return data;
  }

  /* ================= 错误卡片 ================= */

  function errorCardHTML(err, title) {
    var details = [];
    if (err && Array.isArray(err.details)) details = err.details;
    else if (err && err.details) details = [err.details];
    var log = err && err.log ? err.log : '';
    var html = '<div class="err-head"><span aria-hidden="true">✕</span><b>' + esc(title || '操作失败') + '</b>' +
      (err && err.status ? '<span class="http">HTTP ' + esc(err.status) + '</span>' : '') + '</div>';
    html += '<p class="err-msg">' + esc((err && err.message) || '未知错误') + '</p>';
    if (details.length) {
      html += '<ul class="err-details">' + details.map(function (d) { return '<li>' + esc(fmt(d)) + '</li>'; }).join('') + '</ul>';
    }
    if (log) {
      html += '<details class="log-panel"><summary>错误日志</summary><pre>' + esc(log) + '</pre></details>';
    }
    return html;
  }

  function renderApiError(target, err, title) {
    var box = typeof target === 'string' ? $(target) : target;
    if (!box) return;
    box.className = 'preview-box error-box';
    box.dataset.kind = 'error';
    var html = errorCardHTML(err, title);
    if (err && err.status === 409) {
      html += '<div class="preview-section"><p class="hint">数据已变化，请重新预检后再保存。</p></div>';
    }
    box.innerHTML = html;
  }

  function renderGlobalError(err) {
    if (!dom.globalError) return;
    dom.globalError.hidden = false;
    dom.globalError.innerHTML = '<div class="preview-box error-box">' + errorCardHTML(err, '无法加载 /api/state') +
      '<div class="preview-section"><button class="btn sm" data-action="retry-state">重试</button></div></div>';
  }

  function hideGlobalError() {
    if (!dom.globalError) return;
    dom.globalError.hidden = true;
    dom.globalError.innerHTML = '';
  }

  /* ================= 预检 / 结果 HTML ================= */

  function idSummaryHTML(id) {
    if (!id) return '';
    var rows = [
      ['城市段', id.cityCode], ['三字码', id.citySlug], ['线路号', id.lineNo], ['槽位', id.slot],
      ['内部 ID', id.uid], ['外部短码', id.slug]
    ];
    var html = '<div class="preview-section"><b>ID 预分配</b><div class="id-summary">';
    html += rows.map(function (r) {
      return '<span><b>' + esc(r[0]) + '</b>' + esc(fmt(r[1])) + '</span>';
    }).join('');
    html += '</div>';
    if (id.rule) html += '<p class="hint id-rule">规则：' + esc(fmt(id.rule)) + '</p>';
    html += '</div>';

    var conflicts = Array.isArray(id.conflicts) ? id.conflicts : [];
    if (conflicts.length) {
      html += '<div class="msg-block error"><b>ID 冲突 ' + conflicts.length + ' 项</b><ul>' +
        conflicts.map(function (c) { return '<li>' + esc(fmtConflict(c)) + '</li>'; }).join('') + '</ul></div>';
    }
    return html;
  }

  function previewHTML(data, kind) {
    data = data || {};
    var errors = Array.isArray(data.errors) ? data.errors : [];
    var warnings = Array.isArray(data.warnings) ? data.warnings : [];
    var changes = Array.isArray(data.changes) ? data.changes : [];
    var files = Array.isArray(data.files) ? data.files : [];

    var html = '<div class="preview-head"><b>' + (kind === 'add' ? '新增预检' : (kind === 'rename' ? '改名预检' : '修改预检')) + '</b><span class="preview-flags">' +
      (errors.length ? '<span class="badge local">错误 ' + errors.length + '</span>' : '<span class="badge">无错误</span>') +
      (warnings.length ? '<span class="badge">警告 ' + warnings.length + '</span>' : '') +
      '</span></div>';

    if (errors.length) {
      html += '<div class="msg-block error"><b>错误</b><ul>' +
        errors.map(function (e) { return '<li>' + esc(fmt(e)) + '</li>'; }).join('') + '</ul></div>';
    }
    if (warnings.length) {
      html += '<div class="msg-block warn"><b>警告</b><ul>' +
        warnings.map(function (w) { return '<li>' + esc(fmt(w)) + '</li>'; }).join('') + '</ul></div>';
    }

    if (changes.length) {
      html += '<div class="preview-section"><b>字段变更</b><table class="changes-table"><thead><tr><th>字段</th><th>旧值</th><th>新值</th></tr></thead><tbody>' +
        changes.map(function (c) {
          return '<tr><td>' + esc(fmt(c.field)) + '</td><td class="old">' + esc(fmt(c.old)) + '</td><td class="new">' + esc(fmt(c.new)) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    }

    if (kind === 'add') html += idSummaryHTML(data.id);

    if (files.length) {
      html += '<div class="preview-section"><b>将写入文件</b><div class="mono small">' +
        files.map(function (f) { return esc(fmt(f)); }).join('<br>') + '</div></div>';
    }

    if (data.commitMessage) {
      html += '<div class="commit-msg"><span class="k">提交信息</span><code>' + esc(data.commitMessage) + '</code></div>';
    }
    if (data.planHash) {
      html += '<div class="plan-hash">planHash · ' + esc(data.planHash) + '</div>';
    }
    return html;
  }

  function cmdRow(text) {
    return '<div class="cmd-row"><code>' + esc(text) + '</code>' +
      '<button class="btn xs ghost" data-copy="' + esc(text) + '">复制</button></div>';
  }

  function applyResultHTML(res) {
    res = res || {};
    var next = Array.isArray(res.next) ? res.next : [];
    var skipped = !!res.buildSkipped;
    var html = '<div class="result-head"><span class="ok-dot"></span><b>' +
      (skipped ? '已保存，待重建' : '操作成功') + '</b></div>';
    var rows = [];
    if (res.operationId) rows.push(['操作 ID', res.operationId, true]);
    if (res.commit) rows.push(['提交', res.commit, true]);
    if (res.summary) rows.push(['摘要', res.summary, false]);
    if (rows.length) {
      html += '<div class="preview-section"><dl class="kv">' + rows.map(function (r) {
        return '<div><dt>' + esc(r[0]) + '</dt><dd' + (r[2] ? ' class="mono"' : '') + '>' + esc(fmt(r[1])) + '</dd></div>';
      }).join('') + '</dl></div>';
    }
    if (skipped) {
      html += '<div class="preview-section pending-note"><p class="pending-line"><b>已保存，待重建。</b>' +
        '请到维护页及时重建，否则站点仍是旧数据。</p>' +
        '<button class="btn sm" data-action="goto-rebuild">去维护页重建</button> ' + siteLinkHTML() + '</div>';
    } else {
      html += '<div class="preview-section result-site">' + siteLinkHTML() + '</div>';
    }
    if (res.log) {
      html += '<details class="log-panel"><summary>构建日志</summary><pre>' + esc(res.log) + '</pre></details>';
    }
    if (next.length) {
      html += '<div class="next-cmds"><b>下一步</b>' + next.map(function (c) { return cmdRow(String(c)); }).join('') + '</div>';
    }
    return html;
  }

  function renderApplyResult(box, res, pub) {
    if (!box) return;
    box.className = 'preview-box success';
    box.dataset.kind = 'result';
    var html = applyResultHTML(res);
    if (pub) html += publishResultHTML(pub, box.id);
    box.innerHTML = html;
    applySiteLinks();
  }

  /* ================= 发布 ================= */

  function logTailText(log, maxLines) {
    if (!log) return '';
    var lines = String(log).replace(/\s+$/, '').split(/\r?\n/);
    var keep = maxLines || 24;
    return lines.slice(Math.max(0, lines.length - keep)).join('\n');
  }

  function logTailHTML(log, maxLines) {
    var tail = logTailText(log, maxLines);
    if (!tail) return '';
    return '<details class="log-panel"><summary>发布日志（尾部）</summary><pre>' + esc(tail) + '</pre></details>';
  }

  function errDetails(err) {
    var details = err && err.details;
    if (!details) return [];
    return Array.isArray(details) ? details : [details];
  }

  function publishResultHTML(pub, boxId) {
    if (!pub) return '';
    if (pub.ok) {
      var data = pub.data || {};
      var url = data.liveUrl || LIVE_URL;
      var html = '<div class="preview-section publish-block ok">' +
        '<div class="publish-line"><span class="ok-dot"></span><b>已发布，约 20 秒后线上生效</b></div>' +
        '<p class="hint">线上地址：<a href="' + esc(url) + '" target="_blank" rel="noopener">' + esc(url) + '</a></p>';
      if (data.publishCommit) html += '<p class="hint mono">发布提交：' + esc(fmt(data.publishCommit)) + '</p>';
      if (data.message) html += '<p class="hint">提交信息：' + esc(fmt(data.message)) + '</p>';
      html += '</div>';
      return html + logTailHTML(data.log, 20);
    }

    var err = pub.err || {};
    var message = err.message || '未知错误';
    var fail = '<div class="preview-section publish-block fail">' +
      '<div class="publish-line"><span class="fail-dot"></span><b>本地已保存；发布失败：' + esc(message) + '</b></div>' +
      '<p class="hint">本地数据未回滚。确认网络与提交状态后可重试发布。</p>' +
      (boxId ? '<button class="btn sm" data-action="publish-retry" data-box="' + esc(boxId) + '">重试发布</button>' : '');
    var details = errDetails(err);
    if (details.length) {
      fail += '<ul class="err-details publish-details">' + details.map(function (d) {
        return '<li>' + esc(fmt(d)) + '</li>';
      }).join('') + '</ul>';
    }
    fail += '</div>';
    return fail + logTailHTML(err.log, 24);
  }

  async function publishNow(message) {
    var body = {};
    if (message) body.message = message;
    try {
      var data = await api('/api/publish', { method: 'POST', body: body });
      state.lastPublish = { ok: true, data: data };
      renderPublishPanel();
      return { ok: true, data: data };
    } catch (err) {
      state.lastPublish = { ok: false, err: err };
      renderPublishPanel();
      return { ok: false, err: err };
    }
  }

  function updatePublishBusy() {
    $$('[data-action="publish"], [data-action="publish-retry"]').forEach(function (btn) {
      btn.disabled = ui.publishBusy || ui.maintBusy;
    });
    var main = $('[data-action="publish"]');
    if (main) main.textContent = ui.publishBusy ? '发布中…' : '发布到 GitHub';
  }

  function renderPublishPanel() {
    var pub = state.lastPublish;
    if (dom.publishStatus) {
      var level = pub ? (pub.ok ? 'ok' : 'fail') : 'unknown';
      dom.publishStatus.dataset.level = level;
      var dot = dom.publishStatus.querySelector('.level-dot');
      if (dot) dot.dataset.level = level === 'ok' ? 'green' : (level === 'fail' ? 'red' : 'unknown');
      var label = dom.publishStatus.querySelector('b');
      if (label) {
        label.textContent = pub
          ? (pub.ok ? '发布成功，约 20 秒后线上生效' : '发布失败，本地数据未回滚')
          : '本次会话尚未发布';
      }
    }
    var data = pub && pub.ok ? (pub.data || {}) : {};
    var err = pub && !pub.ok ? (pub.err || {}) : {};
    if (dom.publishCommit) dom.publishCommit.textContent = data.publishCommit ? fmt(data.publishCommit) : '—';
    if (dom.publishMessage) dom.publishMessage.textContent = data.message ? fmt(data.message) : '—';
    if (dom.publishLiveLink) {
      var url = data.liveUrl || LIVE_URL;
      dom.publishLiveLink.href = url;
      dom.publishLiveLink.textContent = url;
    }

    if (dom.publishError) {
      if (pub && !pub.ok) {
        var failureDetails = errDetails(err);
        dom.publishError.hidden = false;
        dom.publishError.innerHTML = '<div class="mini-error"><b>本地已保存；发布失败：' + esc(err.message || '未知错误') + '</b>' +
          (failureDetails.length
            ? '<ul>' + failureDetails.map(function (d) { return '<li>' + esc(fmt(d)) + '</li>'; }).join('') + '</ul>'
            : '') +
          '</div>';
      } else {
        dom.publishError.hidden = true;
        dom.publishError.innerHTML = '';
      }
    }

    if (dom.publishLog && dom.publishLogBox) {
      var log = data.log || err.log || '';
      if (log) {
        dom.publishLog.textContent = logTailText(log, 40);
        dom.publishLogBox.hidden = false;
      } else {
        dom.publishLog.textContent = '—';
        dom.publishLogBox.hidden = true;
      }
    }
    updatePublishBusy();
  }

  function describeCommit() {
    var meta = state.meta || {};
    var commit = meta.commit ? String(meta.commit) : 'HEAD';
    return commit + (meta.dirty ? '（工作区有未提交修改）' : '');
  }

  async function runMainPublish() {
    if (ui.publishBusy || ui.maintBusy) return;
    if (!window.confirm(
      '确认发布到 GitHub Pages？\n\n将推送当前已提交状态（' + describeCommit() + '）到 GitHub Pages，' +
      '约 20 秒后 metro.jimmylianqwq.top 更新。\n\n发布失败不会回滚本地数据。'
    )) return;
    ui.publishBusy = true;
    setMaintBusy(true);
    updatePublishBusy();
    try {
      var pub = await publishNow('');
      if (pub.ok) {
        ui.lastApply = null;
        toast('已发布，约 20 秒后线上生效', 'success');
      } else {
        toast('发布失败：' + ((pub.err && pub.err.message) || '未知错误'), 'error');
      }
    } finally {
      ui.publishBusy = false;
      setMaintBusy(false);
      updatePublishBusy();
    }
  }

  async function retryPublish(btn) {
    if (ui.publishBusy) return;
    var ctx = ui.lastApply;
    if (!ctx) {
      toast('已保存操作已刷新，请从维护页重新发布', 'info');
      return;
    }
    var box = document.getElementById(btn && btn.getAttribute('data-box') ? btn.getAttribute('data-box') : ctx.boxId);
    if (!box) {
      toast('结果面板已关闭，请从维护页重新发布', 'info');
      return;
    }
    ui.publishBusy = true;
    updatePublishBusy();
    try {
      var pub = await publishNow(ctx.message);
      ctx.pub = pub;
      ui.lastApply = ctx;
      renderApplyResult(box, ctx.res, pub);
      if (pub.ok) {
        toast('已发布，约 20 秒后线上生效', 'success');
      } else {
        toast('本地已保存；发布失败：' + ((pub.err && pub.err.message) || '未知错误'), 'error');
      }
    } finally {
      ui.publishBusy = false;
      updatePublishBusy();
    }
  }

  function publishMessageFor(previewData, applyRes, fallback) {
    var list = [
      previewData && previewData.commitMessage,
      applyRes && applyRes.commitMessage
    ];
    for (var i = 0; i < list.length; i += 1) {
      var value = list[i];
      if (typeof value === 'string' && value.trim()) return value.trim();
    }
    // 摘要只有在本身是提交信息（data: 前缀）时才直接复用，避免把“修改 1 项字段”当发布信息。
    var summary = (applyRes && applyRes.summary) || (previewData && previewData.summary);
    if (typeof summary === 'string' && /^data:/i.test(summary.trim())) return summary.trim();
    return fallback || 'data: GUI 更新';
  }

  /* ================= 页签 ================= */

  function switchTab(tab) {
    if (['library', 'networks', 'add', 'maint'].indexOf(tab) === -1) return;
    ui.tab = tab;
    $$('.tab').forEach(function (btn) {
      var on = btn.getAttribute('data-tab') === tab;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $$('.view').forEach(function (view) {
      view.classList.toggle('active', view.id === 'view-' + tab);
    });
    if (tab === 'add' && state.loaded) scheduleIdCard();
    window.scrollTo(0, 0);
  }

  /* ================= 状态加载 ================= */

  function renderStateSkeleton() {
    if (!dom.lineBody) return;
    dom.listCount.textContent = '加载中…';
    var cells = '';
    for (var i = 0; i < 10; i += 1) cells += '<td><span class="sk"></span></td>';
    var rows = '';
    for (var j = 0; j < 9; j += 1) rows += '<tr class="skeleton-row">' + cells + '</tr>';
    dom.lineBody.innerHTML = rows;
  }

  async function loadState(opts) {
    opts = opts || {};
    if (!state.loaded) renderStateSkeleton();
    try {
      var data = await api('/api/state');
      applyState(data);
      ui.stateFailed = false;
      return true;
    } catch (err) {
      ui.stateFailed = true;
      renderGlobalError(err);
      if (!state.loaded) {
        dom.listCount.textContent = '加载失败';
        dom.lineBody.innerHTML = '<tr><td colspan="10" class="empty">无法加载线路数据，请查看上方错误信息后重试。</td></tr>';
      }
      if (opts.toastOnError) toast(err.message || '加载失败', 'error');
      return false;
    }
  }

  function applyState(data) {
    state.loaded = true;
    state.meta = data.meta || state.meta;
    if (!state.meta.health) state.meta.health = { level: 'unknown', messages: [] };
    state.lines = Array.isArray(data.lines) ? data.lines : [];
    state.networks = Array.isArray(data.networks) ? data.networks : [];
    state.operations = Array.isArray(data.operations) ? data.operations : [];
    state.backups = Array.isArray(data.backups) ? data.backups : [];
    state.lastBuild = data.lastBuild || null;
    state.siteUrl = data.siteUrl || '';

    hideGlobalError();
    renderHeader();
    renderFilterOptions();
    renderLineTable();
    renderNetworks();
    renderAddNetOptions();
    renderMaintenance();
    updateAddSaveState();
    applySiteLinks();
  }

  /* ================= 顶栏 ================= */

  function renderHeader() {
    var meta = state.meta || {};
    if (dom.commitChip) {
      dom.commitChip.textContent = meta.commit ? 'commit ' + meta.commit : 'commit —';
      dom.commitChip.classList.toggle('dirty', !!meta.dirty);
      dom.commitChip.title = '当前工作区提交：' + (meta.commit || '—') + (meta.dirty ? '（有未提交修改）' : '');
    }
    renderHealth();
  }

  function renderHealth() {
    var health = (state.meta && state.meta.health) || { level: 'unknown', messages: [] };
    var level = ['green', 'yellow', 'red'].indexOf(health.level) >= 0 ? health.level : 'unknown';
    var messages = Array.isArray(health.messages) ? health.messages : [];

    if (dom.healthBadge) {
      dom.healthBadge.dataset.level = level;
      dom.healthBadge.textContent = level === 'unknown' ? '健康状态未知' : HEALTH_LABEL[level];
      dom.healthBadge.title = messages.length ? messages.join('\n') : '数据健康状态';
    }

    if (dom.healthCardBody) {
      var html = '<div class="health-line"><span class="level-dot" data-level="' + esc(level) + '"></span>' +
        '<span class="level-name" data-level="' + esc(level) + '">' + esc(HEALTH_LABEL[level] || level) + '</span>' +
        '<span class="dim mono small">' + esc(level) + '</span></div>';
      if (messages.length) {
        html += '<ul class="health-msgs">' + messages.map(function (m) {
          return '<li>' + esc(fmt(m)) + '</li>';
        }).join('') + '</ul>';
      } else {
        html += '<p class="health-ok">未发现健康问题。</p>';
      }
      dom.healthCardBody.innerHTML = html;
    }
  }

  /* ================= 待重建（G003） ================= */

  function pendingRebuild() {
    var pending = state.meta && state.meta.pendingRebuild;
    return pending && typeof pending === 'object' ? pending : null;
  }

  function renderPendingBanner() {
    var pending = pendingRebuild();
    if (dom.pendingBanner) dom.pendingBanner.hidden = !pending;
    if (dom.rebuildPendingHint) dom.rebuildPendingHint.hidden = !pending;
    if (dom.publishPendingHint) dom.publishPendingHint.hidden = !pending;
    if (dom.pendingPanel) {
      dom.pendingPanel.hidden = !pending;
      if (pending) {
        if (dom.pendingAction) dom.pendingAction.textContent = ACTION_LABEL[pending.action] || fmt(pending.action);
        if (dom.pendingTime) dom.pendingTime.textContent = fmt(pending.time);
        if (dom.pendingOpid) dom.pendingOpid.textContent = fmt(pending.opid);
        if (dom.pendingSummary) dom.pendingSummary.textContent = fmt(pending.summary);
      }
    }
  }

  function gotoRebuild() {
    switchTab('maint');
    setTimeout(function () {
      var target = (dom.pendingPanel && !dom.pendingPanel.hidden) ? dom.pendingPanel : $('[data-action="pipeline"]');
      if (!target) return;
      if (target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('target-flash');
      setTimeout(function () { target.classList.remove('target-flash'); }, 1500);
    }, 40);
  }

  /* ================= 筛选 / 列表 ================= */

  function fillSelect(select, emptyLabel, values) {
    if (!select) return;
    var previous = select.value;
    var unique = [];
    values.forEach(function (v) {
      var text = textValue(v);
      if (text && unique.indexOf(text) === -1) unique.push(text);
    });
    unique.sort(function (a, b) { return a.localeCompare(b, 'zh-Hans-CN'); });
    var html = '<option value="">' + esc(emptyLabel) + '</option>' + unique.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
    select.innerHTML = html;
    select.value = unique.indexOf(previous) >= 0 ? previous : '';
  }

  function renderFilterOptions() {
    fillSelect(dom.filterNet, '全部线网', state.lines.map(function (l) { return l.net; }));
    fillSelect(dom.filterCity, '全部城市', state.lines.map(function (l) { return l.city; }));
  }

  function filteredLines() {
    var q = dom.lineSearch ? dom.lineSearch.value.trim().toLowerCase() : '';
    var net = dom.filterNet ? dom.filterNet.value : '';
    var city = dom.filterCity ? dom.filterCity.value : '';
    var origin = dom.filterOrigin ? dom.filterOrigin.value : '';
    var fixupOnly = dom.filterFixup ? dom.filterFixup.checked : false;

    return state.lines.filter(function (line) {
      if (net && line.net !== net) return false;
      if (city && line.city !== city) return false;
      if (origin && line.origin !== origin) return false;
      if (fixupOnly && !(Array.isArray(line.fixupFields) && line.fixupFields.length)) return false;
      if (q) {
        var haystack = [line.name, line.displayName, (line.aliases || []).join(' '),
          line.net, line.city, line.uid, line.slug].map(textValue).join(' ').toLowerCase();
        if (haystack.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function lineRowHTML(line) {
    var isSelected = ui.selected && ui.selected.net === line.net && ui.selected.name === line.name;
    var fixups = Array.isArray(line.fixupFields) ? line.fixupFields : [];
    var origin = line.origin === 'local' ? 'local' : 'source';
    return '<tr class="line-row' + (isSelected ? ' selected' : '') + '" data-action="open-line" tabindex="0" aria-selected="' + (isSelected ? 'true' : 'false') + '"' +
      ' data-net="' + esc(line.net) + '" data-name="' + esc(line.name) + '">' +
      '<td class="c-name"><b>' + esc(fmt(line.displayName || line.name)) + '</b></td>' +
      '<td>' + esc(fmt(line.net)) + '</td>' +
      '<td>' + esc(formatCities(line.city)) + '</td>' +
      '<td class="num">' + esc(fmt(line.length)) + '</td>' +
      '<td class="num">' + esc(fmt(line.stations)) + '</td>' +
      '<td class="num">' + esc(fmt(line.trains)) + '</td>' +
      '<td>' + esc(fmt(line.cars)) + '</td>' +
      '<td class="mono">' + esc(fmt(line.uid)) + '<br><span class="dim">' + esc(fmt(line.slug)) + '</span></td>' +
      '<td><span class="badge ' + origin + '">' + esc(ORIGIN_LABEL[origin] || fmt(line.origin)) + '</span></td>' +
      '<td>' + (fixups.length ? '<span class="fixup-chip" title="' + esc(fixups.join('、')) + '">' + fixups.length + ' 项</span>' : '<span class="dim">—</span>') + '</td>' +
      '</tr>';
  }

  function renderLineTable() {
    if (!dom.lineBody) return;
    if (!state.loaded) {
      if (ui.stateFailed) {
        dom.listCount.textContent = '加载失败';
        dom.lineBody.innerHTML = '<tr><td colspan="10" class="empty">数据未加载。</td></tr>';
      }
      return;
    }
    var rows = filteredLines();
    dom.listCount.textContent = '显示 ' + rows.length + ' / ' + state.lines.length + ' 条';
    if (!rows.length) {
      dom.lineBody.innerHTML = '<tr><td colspan="10" class="empty">没有符合条件的线路，试试重置筛选。</td></tr>';
      return;
    }
    dom.lineBody.innerHTML = rows.map(lineRowHTML).join('');
  }

  function resetFilters() {
    if (dom.lineSearch) dom.lineSearch.value = '';
    if (dom.filterNet) dom.filterNet.value = '';
    if (dom.filterCity) dom.filterCity.value = '';
    if (dom.filterOrigin) dom.filterOrigin.value = '';
    if (dom.filterFixup) dom.filterFixup.checked = false;
    renderLineTable();
  }

  /* ================= 线路编辑器 ================= */

  function editorValue(field) {
    if (!ui.editor) return '';
    return textValue(ui.editor.base[field]);
  }

  function metaValue(key) {
    if (!dom.editor) return '';
    var el = dom.editor.querySelector('[data-edit-meta="' + key + '"]');
    return el ? el.value.trim() : '';
  }

  function computeEditorChanges() {
    var changes = {};
    if (!ui.editor || !dom.editor) return changes;
    EDIT_GROUPS.forEach(function (group) {
      group.fields.forEach(function (field) {
        var el = dom.editor.querySelector('[data-field="' + field + '"]');
        if (!el) return;
        var now = el.value.trim();
        var before = textValue(ui.editor.base[field]).trim();
        if (now !== before) changes[field] = now;
      });
    });
    return changes;
  }

  function renameValue(id) {
    if (!dom.editor) return '';
    var el = dom.editor.querySelector('#' + id);
    return el ? el.value.trim() : '';
  }

  function isEditorDirty() {
    if (!ui.editor || !dom.editor) return false;
    if (Object.keys(computeEditorChanges()).length) return true;
    if (renameValue('renameDisplay') !== textValue(ui.editor.baseDisplay).trim()) return true;
    if (renameValue('renameAliases') !== textValue(ui.editor.baseAliases).trim()) return true;
    return EDIT_META.some(function (key) { return metaValue(key) !== ''; });
  }

  function updateEditorDiff() {
    if (!ui.editor || !dom.editor) return;
    var changes = computeEditorChanges();
    var fields = Object.keys(changes);
    var box = $('#editorDiff');
    var badge = $('#editorDirtyBadge');
    if (box) {
      if (!fields.length) {
        box.hidden = true;
      } else {
        box.hidden = false;
        var rows = fields.map(function (field) {
          return '<div class="diff-row"><span class="diff-field">' + esc(field) + '</span>' +
            '<span class="diff-old">' + esc(fmt(editorValue(field))) + '</span>' +
            '<span class="diff-arrow" aria-hidden="true">→</span>' +
            '<span class="diff-new">' + esc(fmt(changes[field])) + '</span></div>';
        }).join('');
        var rowsBox = $('#editorDiffRows');
        if (rowsBox) rowsBox.innerHTML = rows;
        var count = $('#editorDiffCount');
        if (count) count.textContent = fields.length + ' 项字段';
      }
    }
    if (badge) badge.hidden = !isEditorDirty();
  }

  function invalidateEditorPreview() {
    var box = $('#editorPreview');
    var had = !!ui.editorPreview;
    ui.editorPreview = null;
    if (!box) return;
    if (!had && box.dataset.kind !== 'result') return;
    box.className = 'preview-box stale';
    box.dataset.kind = 'stale';
    box.innerHTML = '<p class="hint preview-hint">输入已变更，请重新预检。</p>';
  }

  function fieldControl(field, value, isArea) {
    var label = '<span class="k">' + esc(field) + '</span>';
    var hint = FIELD_HINTS[field] ? '<span class="field-hint">' + esc(FIELD_HINTS[field]) + '</span>' : '';
    if (isArea) {
      return '<label class="field wide">' + label +
        '<textarea class="inp" rows="2" data-field="' + esc(field) + '">' + esc(value) + '</textarea>' + hint + '</label>';
    }
    return '<label class="field">' + label +
      '<input class="inp" type="text" data-field="' + esc(field) + '" value="' + esc(value) + '" autocomplete="off">' + hint + '</label>';
  }

  function renderEditorSkeleton(name) {
    if (!dom.editor) return;
    dom.editor.setAttribute('aria-busy', 'true');
    dom.editor.innerHTML =
      '<div class="editor-head"><div class="editor-head-main">' +
      '<div class="editor-title"><h2>' + esc(name || '加载中') + '</h2><span class="badge">读取中</span></div>' +
      '<div class="editor-sub">GET /api/line</div></div>' +
      '<button class="editor-close" data-action="editor-close" title="关闭（Esc）" aria-label="关闭编辑器">×</button></div>' +
      '<div class="editor-skeleton">' +
      '<span class="sk w60"></span><span class="sk"></span><span class="sk w80"></span>' +
      '<span class="sk w40"></span><span class="sk"></span><span class="sk w60"></span>' +
      '</div>';
  }

  function renderEmptyEditor() {
    if (!dom.editor) return;
    dom.editor.removeAttribute('aria-busy');
    dom.editor.innerHTML =
      '<div class="editor-empty"><span class="empty-mark" aria-hidden="true"></span>' +
      '<b>尚未选择线路</b><p>在左侧线路表点击任意一行，在这里编辑字段、预检差异并保存。</p></div>';
  }

  function renderEditor(data) {
    var line = (data && data.line) || {};
    var sourceFields = line.fields || {};
    var effective = line.effective || {};
    var computed = line.computed || {};
    var fixups = line.fixups || {};
    var verify = Array.isArray(line.verify) ? line.verify : [];
    var net = line.net || '';
    var name = line.name || '';
    var origin = line.origin || 'source';
    var cityText = line.city;
    var displayName = line.displayName || name;
    var aliasList = Array.isArray(line.aliases) ? line.aliases : [];
    var aliasText = aliasList.join('；');

    ui.editor = { net: net, name: name, origin: origin, displayName: displayName,
      aliases: aliasText, base: {}, baseDisplay: displayName, baseAliases: aliasText };

    var groupsHTML = EDIT_GROUPS.map(function (group) {
      var inputs = group.fields.map(function (field) {
        var raw = effective[field] !== undefined ? effective[field] : sourceFields[field];
        var value = textValue(raw);
        ui.editor.base[field] = value;
        return fieldControl(field, value, (group.area || []).indexOf(field) >= 0);
      }).join('');
      return '<section class="fgroup"><h4>' + esc(group.title) + '</h4><div class="form-grid two">' + inputs + '</div></section>';
    }).join('');

    var roItems = [
      ['所属线网', net, ''],
      ['源表线路名称', name, ''],
      ['显示名称', displayName, ''],
      ['所在城市', formatCities(cityText), ''],
      ['uid', computed.uid, 'mono'],
      ['slug', computed.slug, 'mono'],
      ['平均站间距', computed.spacing, ''],
      ['来源', ORIGIN_LABEL[origin] || origin, '']
    ].map(function (item) {
      return '<div class="ro-item"><dt>' + esc(item[0]) + '</dt><dd' + (item[2] ? ' class="' + item[2] + '"' : '') + '>' +
        esc(fmt(item[1])) + '</dd></div>';
    }).join('');

    var fixupKeys = Object.keys(fixups);
    var fixupHTML = '';
    if (fixupKeys.length) {
      fixupHTML = '<section class="fgroup"><h4>本地修订</h4><dl class="ro-grid">' +
        fixupKeys.map(function (key) {
          return '<div class="ro-item"><dt>' + esc(key) + '</dt><dd>' + esc(fmt(fixups[key])) + '</dd></div>';
        }).join('') + '</dl></section>';
    }

    var verifyHTML = '';
    if (verify.length) {
      var verifyText = verify.map(function (item) {
        return Object.keys(item || {}).map(function (key) {
          return key + ': ' + fmt(item[key]);
        }).join(' · ');
      }).join('\n');
      verifyHTML = '<details class="log-panel verify-panel"><summary>核对记录 ' + verify.length + ' 条</summary><pre>' +
        esc(verifyText) + '</pre></details>';
    }

    dom.editor.removeAttribute('aria-busy');
    dom.editor.innerHTML =
      '<div class="editor-head">' +
      '<div class="editor-head-main">' +
      '<div class="editor-title"><h2>' + esc(displayName || '（未命名线路）') + '</h2>' +
      '<span class="badge ' + (origin === 'local' ? 'local' : '') + '">' + esc(ORIGIN_LABEL[origin] || fmt(origin)) + '</span>' +
      '<span class="editor-dirty" id="editorDirtyBadge" hidden>未保存修改</span></div>' +
      '<div class="editor-sub">' + esc(net) + ' · 修改字段后会显示旧值 → 新值</div>' +
      '</div>' +
      '<button class="editor-close" data-action="editor-close" title="关闭（Esc）" aria-label="关闭编辑器">×</button>' +
      '</div>' +
      '<div class="editor-body">' +
      '<dl class="ro-grid">' + roItems + '</dl>' +
      '<p class="hint multi-hint">' + esc(MULTI_HINT) + '</p>' +
      '<section class="fgroup rename-group"><h4>显示名称 / 曾用名</h4>' +
      '<p class="hint">只改显示名和搜索别名；uid、slug、详情 URL 不变。源表线路名仍是映射键。显示名/曾用名只需在本线网内不重复；跨线网可同名（如多个 S1 线）。</p>' +
      '<div class="form-grid two">' +
      '<label class="field"><span class="k">显示名称</span><input class="inp" id="renameDisplay" type="text" value="' + esc(displayName) + '" autocomplete="off"></label>' +
      '<label class="field"><span class="k">曾用名</span><input class="inp" id="renameAliases" type="text" value="' + esc(aliasText) + '" placeholder="多个用；分隔" autocomplete="off"></label>' +
      '</div>' +
      '<div class="rename-actions"><button class="btn sm" data-action="rename-preview">预览改名</button>' +
      '<button class="btn sm" data-action="rename-save">保存改名并重建</button></div>' +
      '<div class="preview-box" id="renamePreview"></div></section>' +
      groupsHTML +
      fixupHTML +
      '<div class="diff-box" id="editorDiff" hidden><div class="diff-head"><b>待保存修改</b><span class="mono" id="editorDiffCount"></span></div><div id="editorDiffRows"></div></div>' +
      '<div class="form-error" id="editorFormError" hidden></div>' +
      '<div class="source-block"><h4>提交信息</h4>' +
      '<p class="hint meta-hint">可留空；明显笔误或讨论共识会记为‘本地快速修正’。</p>' +
      '<div class="form-grid">' +
      '<label class="field"><span class="k">修订说明 <span class="rec-tag">推荐</span></span><textarea class="inp" rows="2" data-edit-meta="note" placeholder="可选：笔误 / 讨论共识 / 来源说明"></textarea></label>' +
      '<label class="field"><span class="k">来源标题 <span class="rec-tag">推荐</span></span><input class="inp" type="text" data-edit-meta="sourceTitle" placeholder="可选：有网页来源时填写" autocomplete="off"></label>' +
      '<label class="field"><span class="k">来源 URL <span class="rec-tag">推荐</span></span><input class="inp" type="url" data-edit-meta="sourceUrl" placeholder="可选" autocomplete="off"></label>' +
      '<label class="field"><span class="k">佐证 URL（可选）</span><input class="inp" type="url" data-edit-meta="evidenceUrl" placeholder="https://…" autocomplete="off"></label>' +
      '</div></div>' +
      verifyHTML +
      '<div class="preview-box" id="editorPreview"></div>' +
      '</div>' +
      '<div class="editor-actions">' +
      '<button class="btn ghost" data-action="editor-cancel">取消</button>' +
      '<span class="spacer"></span>' +
      '<a class="btn sm site-link" href="' + SITE_LINK_DEFAULT + '" target="_blank" rel="noopener">' + SITE_LINK_LABEL + '</a>' +
      '<button class="btn" data-action="editor-preview">预检</button>' +
      '<button class="btn" data-action="editor-save-only" title="只保存数据，不重建站点；之后请到维护页重建">仅保存</button>' +
      '<button class="btn" data-action="editor-save">保存并重建</button>' +
      '<button class="btn primary" data-action="editor-publish">保存并发布</button>' +
      '</div>';

    updateEditorDiff();
    applySiteLinks();
  }

  function renderEditorError(err, net, name) {
    if (!dom.editor) return;
    dom.editor.removeAttribute('aria-busy');
    dom.editor.innerHTML =
      '<div class="editor-head"><div class="editor-head-main">' +
      '<div class="editor-title"><h2>' + esc(name || '线路') + '</h2><span class="badge">加载失败</span></div>' +
      '<div class="editor-sub">' + esc(net) + '</div></div>' +
      '<button class="editor-close" data-action="editor-close" title="关闭（Esc）" aria-label="关闭编辑器">×</button></div>' +
      '<div class="editor-body"><div class="preview-box error-box">' + errorCardHTML(err, '无法加载线路') + '</div>' +
      '<div class="error-actions">' +
      '<button class="btn sm" data-action="editor-retry" data-net="' + esc(net) + '" data-name="' + esc(name) + '">重试</button>' +
      '<button class="btn sm ghost" data-action="editor-close">关闭</button></div></div>';
  }

  async function openLine(net, name, opts) {
    opts = opts || {};
    if (ui.editorBusy && !opts.force) {
      toast('正在保存，请稍候…', 'info');
      return;
    }
    var isSame = ui.selected && ui.selected.net === net && ui.selected.name === name;
    if (isSame && ui.editor && !opts.force) return;
    if (!opts.skipDirty && isEditorDirty() && !window.confirm('当前编辑有未保存的修改，确定放弃并切换线路？')) return;

    var seq = ++ui.editorSeq;
    ui.selected = { net: net, name: name };
    ui.editor = null;
    ui.editorPreview = null;
    ui.renamePreview = null;
    renderLineTable();
    renderEditorSkeleton(name);

    var query = '/api/line?net=' + encodeURIComponent(net) + '&name=' + encodeURIComponent(name);
    try {
      var data = await api(query);
      if (seq !== ui.editorSeq || !ui.selected || ui.selected.net !== net || ui.selected.name !== name) return;
      renderEditor(data);
      if (typeof opts.afterRender === 'function') opts.afterRender();
    } catch (err) {
      if (seq !== ui.editorSeq) return;
      renderEditorError(err, net, name);
      toast(err.message || '加载线路失败', 'error');
    }
  }

  function closeEditor() {
    if (!ui.selected) return;
    if (ui.editorBusy) return;
    if (isEditorDirty() && !window.confirm('有未保存的修改，确定关闭编辑器？')) return;
    ui.selected = null;
    ui.editor = null;
    ui.editorPreview = null;
    ui.editorSeq += 1;
    renderEmptyEditor();
    renderLineTable();
  }

  function showEditorErrors(list) {
    var box = $('#editorFormError');
    if (!box) return;
    box.hidden = false;
    box.innerHTML = '<b>请先处理以下问题</b><ul>' + list.map(function (item) {
      return '<li>' + esc(item) + '</li>';
    }).join('') + '</ul>';
  }

  function hideEditorErrors() {
    var box = $('#editorFormError');
    if (!box) return;
    box.hidden = true;
    box.innerHTML = '';
  }

  function validateEditor(changes) {
    var errors = [];
    if (!Object.keys(changes).length) errors.push('还没有修改任何字段');
    // 修订说明 / 来源标题 / 来源 URL 仅为推荐填写，缺失不再拦截；冲突与 ID 规则由后端把关。
    return errors;
  }

  function buildEditBody(changes) {
    return {
      action: 'edit',
      payload: {
        net: ui.editor.net,
        name: ui.editor.name,
        changes: changes,
        note: metaValue('note'),
        sourceTitle: metaValue('sourceTitle'),
        sourceUrl: metaValue('sourceUrl'),
        evidenceUrl: metaValue('evidenceUrl')
      }
    };
  }

  function setEditorBusy(on) {
    ui.editorBusy = on;
    if (!dom.editor) return;
    dom.editor.setAttribute('aria-busy', on ? 'true' : 'false');
    $$('#editor button[data-action], #editor input, #editor textarea, #editor select').forEach(function (el) {
      el.disabled = on;
    });
  }

  /* mode: '' 只预检 / 'rebuild' 保存并重建 / 'publish' 保存并发布 / 'save-only' 仅保存 */
  async function runEditorPreview(mode) {
    if (!ui.editor || ui.editorBusy) return;
    mode = mode || '';
    var changes = computeEditorChanges();
    var errors = validateEditor(changes);
    if (errors.length) {
      showEditorErrors(errors);
      validationToast(errors);
      return;
    }
    var body = buildEditBody(changes);
    setEditorBusy(true);
    try {
      var data = await api('/api/preview', { method: 'POST', body: body });
      ui.editorPreview = { body: body, data: data };
      var box = $('#editorPreview');
      if (box) {
        box.className = 'preview-box';
        box.dataset.kind = 'preview';
        box.innerHTML = previewHTML(data, 'edit');
      }
      hideEditorErrors();
      if (mode) {
        if ((data.errors || []).length) {
          toast('预检未通过，请先修正错误', 'error');
          return;
        }
        var count = (data.changes || []).length || Object.keys(changes).length;
        var saveOnly = mode === 'save-only';
        var publish = mode === 'publish';
        var confirmed = window.confirm(
          (saveOnly ? '确认只保存数据？' : (publish ? '确认保存并发布？' : '确认保存并重建？')) +
          '\n\n线路：' + ui.editor.net + ' / ' + ui.editor.name +
          '\n修改字段：' + count + ' 项\n\n' +
          (saveOnly ? SAVE_ONLY_CONFIRM : (publish ? PUBLISH_WAIT_HINT : '将写入数据并重建站点。'))
        );
        if (!confirmed) return;
        await applyEditor({ publish: publish, skipBuild: saveOnly });
      }
    } catch (err) {
      renderApiError('#editorPreview', err, '预检失败');
      toast(err.status === 409 ? '数据已变化，请重新预检' : (err.message || '预检失败'), 'error');
    } finally {
      setEditorBusy(false);
    }
  }

  async function applyEditor(opts) {
    opts = opts || {};
    var preview = ui.editorPreview;
    if (!preview || !preview.data || !preview.data.planHash) {
      showEditorErrors(['预检结果已失效，请重新预检']);
      return;
    }
    if (!ui.editor) return;
    var net = ui.editor.net;
    var name = ui.editor.name;
    var body = Object.assign({}, preview.body, { planHash: preview.data.planHash });
    if (opts.skipBuild) body.skipBuild = true;
    var message = publishMessageFor(preview.data, null, 'data: GUI 改字段 ' + net + '/' + name);

    setEditorBusy(true);
    var result;
    try {
      result = await api('/api/apply', { method: 'POST', body: body });
    } catch (err) {
      setEditorBusy(false);
      if (err.status === 409) {
        ui.editorPreview = null;
        toast('数据已变化，请重新预检', 'error');
      } else {
        toast(err.message || '保存失败', 'error');
      }
      renderApiError('#editorPreview', err, '保存失败');
      return;
    }

    ui.editorPreview = null;
    if (opts.skipBuild && result && result.buildSkipped === undefined) result.buildSkipped = true;
    var pub = null;
    if (opts.publish) {
      try {
        pub = await publishNow(message);
      } catch (err) {
        pub = { ok: false, err: err };
      }
    }
    setEditorBusy(false);
    var skipped = !!(opts.skipBuild && result.buildSkipped !== false);
    if (opts.skipBuild && !skipped) {
      toast('已保存并重建', 'success');
    } else if (skipped) {
      toast(SAVE_ONLY_TEXT, 'success');
    } else if (!opts.publish) {
      toast('已保存并重建', 'success');
    } else if (pub && pub.ok) {
      toast('已发布，约 20 秒后线上生效', 'success');
    } else {
      toast('本地已保存；发布失败：' + ((pub && pub.err && pub.err.message) || '未知错误'), 'error');
    }
    await loadState({ silent: true });
    await openLine(net, name, {
      skipDirty: true,
      force: true,
      afterRender: function () {
        var box = $('#editorPreview');
        ui.lastApply = { boxId: box ? box.id : 'editorPreview', res: result, pub: pub, message: message };
        renderApplyResult(box, result, pub);
      }
    });
  }

  function renameBody() {
    return {
      action: 'rename',
      payload: {
        net: ui.editor.net,
        name: ui.editor.name,
        displayName: renameValue('renameDisplay'),
        aliases: renameValue('renameAliases'),
        note: metaValue('note'),
        sourceTitle: metaValue('sourceTitle'),
        sourceUrl: metaValue('sourceUrl'),
        evidenceUrl: metaValue('evidenceUrl')
      }
    };
  }

  async function previewRename() {
    if (!ui.editor || ui.editorBusy) return;
    var display = renameValue('renameDisplay');
    if (!display) {
      toast('显示名称不能为空', 'error');
      return;
    }
    var body = renameBody();
    setEditorBusy(true);
    try {
      var data = await api('/api/preview', { method: 'POST', body: body });
      ui.renamePreview = { body: body, data: data };
      var box = $('#renamePreview');
      if (box) {
        box.className = 'preview-box';
        box.dataset.kind = 'preview';
        box.innerHTML = previewHTML(data, 'rename');
      }
      if ((data.errors || []).length) toast('改名预检未通过，请先修正错误', 'error');
    } catch (err) {
      renderApiError('#renamePreview', err, '改名预检失败');
      toast(err.status === 409 ? '数据已变化，请重新预检' : (err.message || '改名预检失败'), 'error');
    } finally {
      setEditorBusy(false);
    }
  }

  async function applyRename() {
    if (!ui.editor || ui.editorBusy) return;
    var preview = ui.renamePreview;
    if (!preview || !preview.data || !preview.data.planHash) {
      toast('请先预览改名', 'info');
      return;
    }
    var count = (preview.data.changes || []).length;
    if (!window.confirm(
      '确认改名并重建？\n\n线路：' + ui.editor.net + ' / ' + ui.editor.name +
      '\n变更：' + count + ' 项\n\n' +
      '改名会更新显示名/别名，但 uid、slug、详情 URL 不变；会跑完整构建。'
    )) return;
    var body = Object.assign({}, preview.body, { planHash: preview.data.planHash });
    setEditorBusy(true);
    try {
      var res = await api('/api/apply', { method: 'POST', body: body });
      ui.renamePreview = null;
      setEditorBusy(false);
      toast('改名已保存并重建', 'success');
      await loadState({ silent: true });
      await openLine(ui.editor.net, ui.editor.name, { force: true, skipDirty: true });
      return res;
    } catch (err) {
      setEditorBusy(false);
      renderApiError('#renamePreview', err, '改名失败');
      toast(err.status === 409 ? '数据已变化，请重新预检' : (err.message || '改名失败'), 'error');
    }
  }

  /* ================= 新增线路 ================= */

  function buildAddFields() {
    if (!dom.addFields) return;
    dom.addFields.innerHTML = ADD_FIELDS.map(function (field) {
      var hint = FIELD_HINTS[field] ? '<span class="field-hint">' + esc(FIELD_HINTS[field]) + '</span>' : '';
      if (ADD_AREA.indexOf(field) >= 0) {
        return '<label class="field wide"><span class="k">' + esc(field) + '</span>' +
          '<textarea class="inp" rows="2" data-field="' + esc(field) + '"></textarea>' + hint + '</label>';
      }
      return '<label class="field"><span class="k">' + esc(field) + '</span>' +
        '<input class="inp" type="text" data-field="' + esc(field) + '" autocomplete="off">' + hint + '</label>';
    }).join('');
  }

  function renderAddNetOptions() {
    if (!dom.addNet) return;
    var previous = dom.addNet.value;
    var nets = [];
    (state.networks || []).forEach(function (n) {
      var net = textValue(n.name || n.net);
      if (net && nets.indexOf(net) === -1) nets.push(net);
    });
    if (!nets.length) {
      state.lines.forEach(function (line) {
        var net = textValue(line.net);
        if (net && nets.indexOf(net) === -1) nets.push(net);
      });
    }
    nets.sort(function (a, b) { return a.localeCompare(b, 'zh-Hans-CN'); });
    dom.addNet.innerHTML = '<option value="">请选择线网</option>' + nets.map(function (net) {
      return '<option value="' + esc(net) + '">' + esc(net) + '</option>';
    }).join('');
    dom.addNet.value = nets.indexOf(previous) >= 0 ? previous : '';
  }

  function renderNetworks() {
    if (!dom.networkBody) return;
    var nets = (state.networks || []).slice().sort(function (a, b) {
      return String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN');
    });
    if (dom.networkCount) dom.networkCount.textContent = nets.length + ' 个线网';
    if (!nets.length) {
      dom.networkBody.innerHTML = '<tr><td colspan="8" class="empty">还没有线网。</td></tr>';
      return;
    }
    dom.networkBody.innerHTML = nets.map(function (n) {
      var seg = (n.segments || [])[0] || {};
      return '<tr>' +
        '<td><b>' + esc(n.name || '') + '</b></td>' +
        '<td>' + esc(seg.city || '—') + '</td>' +
        '<td class="mono">' + esc(seg.cityCode || '—') + '</td>' +
        '<td class="mono">' + esc(seg.citySlug || '—') + '</td>' +
        '<td>' + esc(seg.role || '—') + '</td>' +
        '<td class="num">' + esc(String(n.lineCount == null ? 0 : n.lineCount)) + '</td>' +
        '<td>' + esc(seg.status || '—') + '</td>' +
        '<td class="muted">' + esc((n.segments || []).length > 1 ? '多段' : '') + '</td>' +
      '</tr>';
    }).join('');
  }

  function addFieldValue(field) {
    if (!dom.addFields) return '';
    var el = dom.addFields.querySelector('[data-field="' + field + '"]');
    return el ? el.value.trim() : '';
  }

  function buildAddBody() {
    var fields = {};
    ADD_FIELDS.forEach(function (field) {
      var value = addFieldValue(field);
      if (value !== '') fields[field] = value;
    });
    var advanced = {};
    [['cityCode', dom.advCityCode], ['citySlug', dom.advCitySlug], ['slot', dom.advSlot], ['ledgerType', dom.advLedgerType]]
      .forEach(function (pair) {
        var value = pair[1] ? pair[1].value.trim() : '';
        if (value !== '') advanced[pair[0]] = value;
      });
    return {
      action: 'add',
      payload: {
        net: dom.addNet ? dom.addNet.value : '',
        name: dom.addName ? dom.addName.value.trim() : '',
        city: dom.addCity ? dom.addCity.value.trim() : '',
        fields: fields,
        advanced: advanced,
        note: dom.addNote ? dom.addNote.value.trim() : '',
        sourceTitle: dom.addSourceTitle ? dom.addSourceTitle.value.trim() : '',
        sourceUrl: dom.addSourceUrl ? dom.addSourceUrl.value.trim() : ''
      }
    };
  }

  function scheduleIdCard() {
    clearTimeout(ui.idTimer);
    var ready = state.loaded && dom.addNet && dom.addNet.value &&
      dom.addName && dom.addName.value.trim() &&
      dom.addCity && dom.addCity.value.trim();
    if (!ready) {
      ui.idSeq += 1;
      ui.addConflicts = [];
      renderIdCard(null);
      if (dom.idRuleHint) dom.idRuleHint.textContent = '填写线网 / 名称 / 城市后自动计算';
      updateAddSaveState();
      return;
    }
    if (dom.idRuleHint) dom.idRuleHint.textContent = '计算中…';
    ui.idTimer = setTimeout(refreshIdCard, 380);
  }

  async function refreshIdCard() {
    if (ui.addBusy || !state.loaded) return;
    var seq = ++ui.idSeq;
    var data;
    try {
      data = await api('/api/preview', { method: 'POST', body: buildAddBody() });
    } catch (err) {
      if (seq !== ui.idSeq) return;
      renderIdCard(null);
      if (err.code === 'conflict') {
        renderIdConflicts(Array.isArray(err.details) ? err.details : []);
        if (dom.idRuleHint) dom.idRuleHint.textContent = '存在槽位冲突';
        if (!ui.addConflicts.length && dom.idConflicts) {
          dom.idConflicts.hidden = false;
          dom.idConflicts.innerHTML = '<div class="mini-error">' + esc(err.message || '槽位冲突') + '</div>';
        }
      } else {
        if (dom.idRuleHint) dom.idRuleHint.textContent = 'ID 计算失败';
        if (dom.idConflicts) {
          dom.idConflicts.hidden = false;
          dom.idConflicts.innerHTML = '<div class="mini-error">' + esc(err.message || '无法计算 ID') + '</div>';
        }
      }
      updateAddSaveState();
      return;
    }
    if (seq !== ui.idSeq) return;
    var id = data.id || null;
    renderIdCard(id);
    if (dom.idRuleHint) dom.idRuleHint.textContent = id ? '实时计算' : '暂无结果';
  }

  function setIdValue(id, value) {
    var el = document.getElementById(id);
    if (el) el.textContent = value === null || value === undefined || value === '' ? '—' : fmt(value);
  }

  function renderIdCard(id) {
    setIdValue('idCityCode', id && id.cityCode);
    setIdValue('idCitySlug', id && id.citySlug);
    setIdValue('idLineNo', id && id.lineNo);
    setIdValue('idSlot', id && id.slot);
    setIdValue('idUid', id && id.uid);
    setIdValue('idSlug', id && id.slug);
    setIdValue('idRule', id && id.rule);

    var conflicts = id && Array.isArray(id.conflicts) ? id.conflicts : [];
    renderIdConflicts(conflicts);
    updateAddSaveState();
  }

  function renderIdConflicts(conflicts) {
    ui.addConflicts = Array.isArray(conflicts) ? conflicts : [];
    if (!dom.idConflicts) return;
    if (ui.addConflicts.length) {
      dom.idConflicts.hidden = false;
      dom.idConflicts.innerHTML = '<div class="conflict-box"><b>ID 冲突 ' + ui.addConflicts.length + ' 项</b><ul>' +
        ui.addConflicts.map(function (c) { return '<li>' + esc(fmtConflict(c)) + '</li>'; }).join('') + '</ul></div>';
    } else {
      dom.idConflicts.hidden = true;
      dom.idConflicts.innerHTML = '';
    }
  }

  function invalidateAddPreview() {
    var had = !!ui.addPreview;
    ui.addPreview = null;
    if (!dom.addResult) return;
    if (!had && ['preview', 'result', 'stale'].indexOf(dom.addResult.dataset.kind) === -1) return;
    dom.addResult.className = 'preview-box stale';
    dom.addResult.dataset.kind = 'stale';
    dom.addResult.innerHTML = '<p class="hint preview-hint">输入已变更，请重新预检。</p>';
  }

  function showAddErrors(list) {
    if (!dom.addFormError) return;
    dom.addFormError.hidden = false;
    dom.addFormError.innerHTML = '<b>请先处理以下问题</b><ul>' + list.map(function (item) {
      return '<li>' + esc(item) + '</li>';
    }).join('') + '</ul>';
  }

  function hideAddErrors() {
    if (!dom.addFormError) return;
    dom.addFormError.hidden = true;
    dom.addFormError.innerHTML = '';
  }

  function validateAdd() {
    var errors = [];
    if (!dom.addNet || !dom.addNet.value) errors.push('请选择线网');
    if (!dom.addName || !dom.addName.value.trim()) errors.push('线路名称不能为空');
    if (!dom.addCity || !dom.addCity.value.trim()) errors.push('所在城市不能为空');
    // 修订说明 / 来源标题 / 来源 URL 仅为推荐填写，缺失不再拦截。
    return errors;
  }

  function setAddBusy(on) {
    ui.addBusy = on;
    $$('#view-add button[data-action], #view-add input, #view-add select, #view-add textarea').forEach(function (el) {
      el.disabled = on;
    });
    if (!on) updateAddSaveState();
  }

  function updateAddSaveState() {
    var blocked = ui.addConflicts.length > 0;
    $$('[data-action="add-save-only"], [data-action="add-save"], [data-action="add-publish"]').forEach(function (btn) {
      btn.disabled = ui.addBusy || blocked;
      if (btn.getAttribute('data-action') === 'add-save-only') {
        btn.title = blocked ? '存在 ID 冲突，无法保存' : '只保存数据，不重建站点；之后请到维护页重建';
      } else {
        btn.title = blocked ? '存在 ID 冲突，无法保存' : '';
      }
    });
  }

  /* mode: '' 只预检 / 'rebuild' 保存并重建 / 'publish' 保存并发布 / 'save-only' 仅保存 */
  async function runAddPreview(mode) {
    if (ui.addBusy) return;
    mode = mode || '';
    var errors = validateAdd();
    if (errors.length) {
      showAddErrors(errors);
      validationToast(errors);
      return;
    }
    var body = buildAddBody();
    if (ui.addAppliedPayload && JSON.stringify(body) === ui.addAppliedPayload) {
      toast('该表单已保存，如需再次新增请先修改字段', 'info');
      return;
    }
    setAddBusy(true);
    try {
      var data = await api('/api/preview', { method: 'POST', body: body });
      ui.addPreview = { body: body, data: data };
      if (dom.addResult) {
        dom.addResult.className = 'preview-box';
        dom.addResult.dataset.kind = 'preview';
        dom.addResult.innerHTML = previewHTML(data, 'add');
      }
      renderIdCard(data.id || null);
      if (data.id) {
        if (dom.idRuleHint) dom.idRuleHint.textContent = '实时计算';
      }
      hideAddErrors();
      if (mode) {
        var conflicts = (data.id && Array.isArray(data.id.conflicts)) ? data.id.conflicts : [];
        if ((data.errors || []).length) {
          toast('预检未通过，请先修正错误', 'error');
          return;
        }
        if (conflicts.length) {
          toast('存在 ID 冲突，无法保存', 'error');
          return;
        }
        var saveOnly = mode === 'save-only';
        var publish = mode === 'publish';
        var confirmed = window.confirm(
          (saveOnly ? '确认只保存数据？' : (publish ? '确认新增线路并发布？' : '确认新增线路并重建？')) +
          '\n\n线网：' + body.payload.net +
          '\n线路：' + body.payload.name +
          '\n城市：' + body.payload.city +
          '\n\n' + (saveOnly ? SAVE_ONLY_CONFIRM : (publish ? PUBLISH_WAIT_HINT : '将写入数据并重建站点。'))
        );
        if (!confirmed) return;
        await applyAdd({ publish: publish, skipBuild: saveOnly });
      }
    } catch (err) {
      if (dom.addResult) {
        dom.addResult.className = 'preview-box error-box';
        dom.addResult.dataset.kind = 'error';
        dom.addResult.innerHTML = errorCardHTML(err, '预检失败') +
          (err.status === 409 ? '<div class="preview-section"><p class="hint">数据已变化，请重新预检。</p></div>' : '');
      }
      if (err.code === 'conflict') {
        renderIdConflicts(Array.isArray(err.details) ? err.details : []);
        if (dom.idRuleHint) dom.idRuleHint.textContent = '存在槽位冲突';
        updateAddSaveState();
      }
      toast(err.message || '预检失败', 'error');
    } finally {
      setAddBusy(false);
    }
  }

  async function applyAdd(opts) {
    opts = opts || {};
    var preview = ui.addPreview;
    if (!preview || !preview.data || !preview.data.planHash) {
      showAddErrors(['预检结果已失效，请重新预检']);
      return;
    }
    var body = Object.assign({}, preview.body, { planHash: preview.data.planHash });
    if (opts.skipBuild) body.skipBuild = true;
    var message = publishMessageFor(preview.data, null,
      'data: GUI 新增 ' + (preview.body.payload.net || '') + '/' + (preview.body.payload.name || ''));
    setAddBusy(true);
    var result;
    try {
      result = await api('/api/apply', { method: 'POST', body: body });
    } catch (err) {
      setAddBusy(false);
      if (dom.addResult) {
        dom.addResult.className = 'preview-box error-box';
        dom.addResult.dataset.kind = 'error';
        dom.addResult.innerHTML = errorCardHTML(err, '保存失败') +
          (err.status === 409 ? '<div class="preview-section"><p class="hint">数据已变化，请重新预检。</p></div>' : '');
      }
      toast(err.status === 409 ? '数据已变化，请重新预检' : (err.message || '保存失败'), 'error');
      return;
    }
    ui.addPreview = null;
    if (opts.skipBuild && result && result.buildSkipped === undefined) result.buildSkipped = true;
    var pub = null;
    if (opts.publish) {
      try {
        pub = await publishNow(message);
      } catch (err) {
        pub = { ok: false, err: err };
      }
    }
    setAddBusy(false);
    ui.addAppliedPayload = JSON.stringify(preview.body);
    var skipped = !!(opts.skipBuild && result.buildSkipped !== false);
    if (opts.skipBuild && !skipped) {
      toast('已新增线路并重建', 'success');
    } else if (skipped) {
      toast(SAVE_ONLY_TEXT, 'success');
    } else if (!opts.publish) {
      toast('已新增线路并重建', 'success');
    } else if (pub && pub.ok) {
      toast('已发布，约 20 秒后线上生效', 'success');
    } else {
      toast('本地已保存；发布失败：' + ((pub && pub.err && pub.err.message) || '未知错误'), 'error');
    }
    await loadState({ silent: true });
    if (dom.addResult) {
      ui.lastApply = { boxId: dom.addResult.id, res: result, pub: pub, message: message };
      renderApplyResult(dom.addResult, result, pub);
    }
    scheduleIdCard();
  }

  /* ================= 线网 ================= */

  function networkPayload() {
    return {
      net: dom.netName ? dom.netName.value.trim() : '',
      city: dom.netCity ? dom.netCity.value.trim() : '',
      cityCode: dom.netCityCode ? dom.netCityCode.value.trim() : '',
      citySlug: dom.netCitySlug ? dom.netCitySlug.value.trim() : '',
      note: dom.netNote ? dom.netNote.value.trim() : ''
    };
  }

  function hideNetworkErrors() {
    if (dom.networkError) {
      dom.networkError.hidden = true;
      dom.networkError.innerHTML = '';
    }
  }

  function showNetworkErrors(errors) {
    if (!dom.networkError) return;
    dom.networkError.hidden = false;
    dom.networkError.innerHTML = '<div class="mini-error"><b>请先修正 ' + errors.length + ' 项</b><ul>' +
      errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul></div>';
  }

  function validateNetwork() {
    var p = networkPayload();
    var errors = [];
    if (!p.net) errors.push('线网必填');
    if (!p.city) errors.push('城市必填');
    if (!/^\d{4}$/.test(p.cityCode)) errors.push('城市码必须是 4 位数字');
    if (!/^[a-z]{3}$/.test(p.citySlug)) errors.push('三字码必须是 3 位小写字母');
    return errors;
  }

  function networkPreviewHTML(data) {
    var id = data.id || {};
    return '<div class="preview-section"><b>新建线网</b>' +
      '<p>线网：<b>' + esc(id.net || '') + '</b>　城市：<b>' + esc(id.city || '') + '</b></p>' +
      '<p>城市段：<span class="mono">' + esc(id.cityCode || '') + ' / ' + esc(id.citySlug || '') + '</span>' +
      (id.cityExists ? '（复用已有城市）' : '（将新增城市）') + '</p>' +
      '<p class="hint">将写入 ' + esc((data.files || []).join('、')) + '，并做一次本地 commit；零线路不重建站点。</p>' +
      ((data.warnings || []).length ? '<p class="hint">提示：' + esc(data.warnings.join('；')) + '</p>' : '') +
      '</div>';
  }

  async function previewNetwork(mode) {
    if (ui.networkBusy) return;
    mode = mode || '';
    var errors = validateNetwork();
    if (errors.length) {
      showNetworkErrors(errors);
      return;
    }
    hideNetworkErrors();
    var body = { action: 'add-network', payload: networkPayload() };
    ui.networkBusy = true;
    try {
      var data = await api('/api/preview', { method: 'POST', body: body });
      ui.networkPreview = { body: body, data: data };
      if (dom.networkResult) {
        dom.networkResult.className = 'preview-box';
        dom.networkResult.dataset.kind = 'preview';
        dom.networkResult.innerHTML = networkPreviewHTML(data);
      }
      if (mode === 'save') {
        var p = networkPayload();
        var confirmed = window.confirm(
          '确认新建线网并本地提交？\n\n线网：' + p.net +
          '\n城市：' + p.city +
          '\n城市段：' + p.cityCode + ' / ' + p.citySlug +
          '\n\n零线路时站点不会变化；之后到「新增线路」页加线。'
        );
        if (!confirmed) return;
        await applyNetwork();
      }
    } catch (err) {
      if (dom.networkResult) {
        dom.networkResult.className = 'preview-box error-box';
        dom.networkResult.dataset.kind = 'error';
        dom.networkResult.innerHTML = errorCardHTML(err, '预检失败') +
          (err.status === 409 ? '<div class="preview-section"><p class="hint">数据已变化，请重新预检。</p></div>' : '');
      }
      toast(err.message || '预检失败', 'error');
    } finally {
      ui.networkBusy = false;
    }
  }

  async function applyNetwork() {
    var preview = ui.networkPreview;
    if (!preview || !preview.data || !preview.data.planHash) {
      showNetworkErrors(['预检结果已失效，请重新预检']);
      return;
    }
    var body = Object.assign({}, preview.body, { planHash: preview.data.planHash });
    var result;
    try {
      result = await api('/api/apply', { method: 'POST', body: body });
    } catch (err) {
      if (dom.networkResult) {
        dom.networkResult.className = 'preview-box error-box';
        dom.networkResult.dataset.kind = 'error';
        dom.networkResult.innerHTML = errorCardHTML(err, '保存失败');
      }
      toast(err.status === 409 ? '数据已变化，请重新预检' : (err.message || '保存失败'), 'error');
      return;
    }
    ui.networkPreview = null;
    if (dom.networkResult) renderApplyResult(dom.networkResult, result, null);
    toast('已新建线网：' + (preview.data.id && preview.data.id.net || ''), 'success');
    await loadState({});
    if (dom.netName) dom.netName.value = '';
    if (dom.netCity) dom.netCity.value = '';
    if (dom.netCityCode) dom.netCityCode.value = '';
    if (dom.netCitySlug) dom.netCitySlug.value = '';
    if (dom.netNote) dom.netNote.value = '';
  }

  /* ================= 维护 ================= */

  function renderMaintenance() {
    var meta = state.meta || {};
    if (dom.countTotal) dom.countTotal.textContent = fmt(meta.total);
    if (dom.countSource) dom.countSource.textContent = fmt(meta.sourceTotal);
    if (dom.countLocal) dom.countLocal.textContent = fmt(meta.overlayTotal);
    if (dom.countFixup) dom.countFixup.textContent = fmt(meta.fixupCount);
    renderHealth();
    renderPendingBanner();
    renderPublishPanel();
    renderOperations();
    renderBackups();
    renderBuild();
    renderCommands();
    renderRemoveLocalOptions();
    if (ui.maintBusy) setMaintBusy(true);
    applySiteLinks();
  }

  function renderRemoveLocalOptions() {
    if (!dom.removeLocalSelect) return;
    var locals = state.lines.filter(function (line) { return line.origin === 'local'; });
    if (!locals.length) {
      dom.removeLocalSelect.innerHTML = '<option value="">暂无本地新增线路</option>';
      dom.removeLocalSelect.disabled = true;
    } else {
      dom.removeLocalSelect.innerHTML = '<option value="">选择一条本地新增线路…</option>' + locals.map(function (line, index) {
        return '<option value="' + index + '" data-net="' + esc(line.net) + '" data-name="' + esc(line.name) + '">' +
          esc(fmt(line.net)) + ' / ' + esc(fmt(line.name)) + '</option>';
      }).join('');
      dom.removeLocalSelect.disabled = false;
    }
    updateRemoveLocalState();
  }

  function updateRemoveLocalState() {
    var btn = $('[data-action="remove"]');
    if (!btn) return;
    var select = dom.removeLocalSelect;
    var available = !!(select && !select.disabled && select.value !== '');
    btn.disabled = ui.maintBusy || !available;
    btn.title = available ? '' : '没有可移除的本地新增线路';
  }

  function renderOperations() {
    if (!dom.opsBody) return;
    var operations = Array.isArray(state.operations) ? state.operations : [];
    if (!operations.length) {
      dom.opsBody.innerHTML = '<tr><td colspan="8" class="empty">暂无 GUI 操作记录。</td></tr>';
      return;
    }
    dom.opsBody.innerHTML = operations.map(function (op) {
      var canUndo = !!op.canUndo;
      var note = textValue(op.note).trim();
      return '<tr>' +
        '<td class="op-id">' + esc(fmt(op.id)) + '</td>' +
        '<td class="mono small">' + esc(fmt(op.time)) + '</td>' +
        '<td>' + esc(ACTION_LABEL[op.action] || fmt(op.action)) + '</td>' +
        '<td>' + esc(fmt(op.object)) + '</td>' +
        '<td><span class="clamp" title="' + esc(fmt(op.summary)) + '">' + esc(fmt(op.summary)) + '</span></td>' +
        '<td>' + (note
          ? '<span class="clamp op-note" title="' + esc(note) + '">' + esc(note) + '</span>'
          : '<span class="dim">—</span>') + '</td>' +
        '<td class="commit">' + esc(fmt(op.commit)) + '</td>' +
        '<td>' + (canUndo
          ? '<button class="btn xs" data-action="undo" data-id="' + esc(op.id) + '">撤销</button>'
          : '<span class="dim">—</span>') + '</td>' +
        '</tr>';
    }).join('');
  }

  function renderBackups() {
    if (!dom.backupList) return;
    var backups = Array.isArray(state.backups) ? state.backups : [];
    if (!backups.length) {
      dom.backupList.innerHTML = '<p class="hint">暂无快照。</p>';
      return;
    }
    dom.backupList.innerHTML = backups.map(function (backup) {
      var files = Array.isArray(backup.files) ? backup.files : [];
      var sample = files.slice(0, 2).map(fmt).join(' / ');
      if (files.length > 2) sample += ' …';
      return '<div class="backup-row"><div class="backup-main">' +
        '<code>' + esc(fmt(backup.id)) + '</code>' +
        '<div class="backup-meta">' + esc(fmt(backup.time)) + ' · ' + files.length + ' 个文件' +
        (sample ? ' · ' + esc(sample) : '') + '</div>' +
        '</div>' +
        '<button class="btn xs" data-action="restore" data-id="' + esc(backup.id) + '">恢复</button></div>';
    }).join('');
  }

  function renderBuild() {
    if (!dom.buildStatus || !dom.buildLog) return;
    if (state.lastBuild) {
      var ok = !!state.lastBuild.ok;
      dom.buildStatus.textContent = ok ? '成功' : '失败';
      dom.buildStatus.className = 'build-status ' + (ok ? 'ok' : 'fail');
      dom.buildLog.textContent = state.lastBuild.log || '（无日志）';
    } else {
      dom.buildStatus.textContent = '暂无记录';
      dom.buildStatus.className = 'build-status';
      dom.buildLog.textContent = '（暂无构建记录）';
    }
  }

  function renderCommands() {
    if (!dom.cmdList) return;
    var hash = state.meta && state.meta.commit ? state.meta.commit : '<hash>';
    var commands = [
      'git show ' + hash,
      'git revert ' + hash,
      'python -X utf8 tools/publish.py -m "..."'
    ];
    dom.cmdList.innerHTML = commands.map(cmdRow).join('');
  }

  function setMaintBusy(on) {
    ui.maintBusy = on;
    $$('#view-maint button[data-action]').forEach(function (btn) {
      btn.disabled = on;
    });
    if (!on) {
      updateRemoveLocalState();
      updatePublishBusy();
    }
  }

  function clearMaintResult() {
    if (dom.maintResult) dom.maintResult.innerHTML = '';
  }

  function showMaintError(err, title) {
    if (!dom.maintResult) return;
    dom.maintResult.innerHTML = '<div class="preview-box error-box">' + errorCardHTML(err, title) + '</div>';
  }

  function showMaintSuccess(title, data) {
    if (!dom.maintResult) return;
    data = data || {};
    var rows = [];
    if (data.operationId) rows.push(['操作 ID', data.operationId, true]);
    if (data.commit) rows.push(['提交', data.commit, true]);
    if (data.summary) rows.push(['摘要', data.summary, false]);
    if (Array.isArray(data.changed) && data.changed.length) rows.push(['变更', data.changed.length + ' 项', true]);
    var html = '<div class="preview-box success"><div class="result-head"><span class="ok-dot"></span><b>' + esc(title) + '</b></div>';
    if (rows.length) {
      html += '<div class="preview-section"><dl class="kv">' + rows.map(function (row) {
        return '<div><dt>' + esc(row[0]) + '</dt><dd' + (row[2] ? ' class="mono"' : '') + '>' + esc(fmt(row[1])) + '</dd></div>';
      }).join('') + '</dl></div>';
    }
    if (data.log) {
      html += '<details class="log-panel"><summary>日志</summary><pre>' + esc(data.log) + '</pre></details>';
    }
    html += '<div class="preview-section result-site">' + siteLinkHTML() + '</div>';
    html += '</div>';
    dom.maintResult.innerHTML = html;
    applySiteLinks();
  }

  async function reloadEditorIfClean() {
    if (!ui.editor || isEditorDirty()) return;
    var net = ui.editor.net;
    var name = ui.editor.name;
    await openLine(net, name, { skipDirty: true, force: true });
  }

  async function runMaintMutation(path, body, label) {
    if (ui.maintBusy) return false;
    setMaintBusy(true);
    clearMaintResult();
    try {
      var data = await api(path, { method: 'POST', body: body || {} });
      toast(label + '完成', 'success');
      await loadState({ silent: true });
      await reloadEditorIfClean();
      showMaintSuccess(label + '完成', data);
      return true;
    } catch (err) {
      showMaintError(err, label + '失败');
      toast(err.message || (label + '失败'), 'error');
      return false;
    } finally {
      setMaintBusy(false);
    }
  }

  function openUndoDialog(id) {
    if (ui.maintBusy || !id) return;
    ui.undoId = id;
    ui.undoOpen = true;
    if (dom.undoOpId) dom.undoOpId.textContent = fmt(id);
    if (dom.undoReason) dom.undoReason.value = '';
    if (dom.undoDialog) dom.undoDialog.hidden = false;
    if (dom.undoReason) dom.undoReason.focus();
  }

  function closeUndoDialog() {
    ui.undoOpen = false;
    ui.undoId = null;
    if (dom.undoDialog) dom.undoDialog.hidden = true;
  }

  async function confirmUndo() {
    var id = ui.undoId;
    if (!id || ui.maintBusy) return;
    var reason = dom.undoReason ? dom.undoReason.value.trim() : '';
    closeUndoDialog();
    var body = { id: id };
    if (reason) body.reason = reason;
    await runMaintMutation('/api/undo', body, '撤销');
  }

  async function undoOperation(id) {
    if (ui.maintBusy) return;
    openUndoDialog(id);
  }

  async function restoreSnapshot(id) {
    if (ui.maintBusy) return;
    if (!window.confirm('确认恢复快照 ' + id + '？\n未提交的修改可能被覆盖。')) return;
    await runMaintMutation('/api/restore', { id: id }, '恢复快照');
  }

  async function runPipeline() {
    if (ui.maintBusy) return;
    if (!window.confirm('重建会重新生成站点数据并运行校验，是否继续？')) return;
    setMaintBusy(true);
    clearMaintResult();
    try {
      var data = await api('/api/pipeline', { method: 'POST', body: {} });
      var changed = Array.isArray(data.changed) ? data.changed : [];
      toast('重建完成' + (changed.length ? '，变更 ' + changed.length + ' 项' : ''), 'success');
      await loadState({ silent: true });
      if (data.log) {
        if (dom.buildStatus) {
          dom.buildStatus.textContent = '成功';
          dom.buildStatus.className = 'build-status ok';
        }
        if (dom.buildLog) dom.buildLog.textContent = data.log;
        if (dom.buildDetails) dom.buildDetails.open = true;
      }
      showMaintSuccess('重建完成', data);
    } catch (err) {
      showMaintError(err, '重建失败');
      toast(err.message || '重建失败', 'error');
    } finally {
      setMaintBusy(false);
    }
  }

  async function runBaseline() {
    if (ui.maintBusy) return;
    if (!window.confirm('接受当前数据为基线？\n\n这会把当前数据写入基线并可能创建提交，请确认数据已核对。')) return;
    setMaintBusy(true);
    clearMaintResult();
    try {
      var data = await api('/api/baseline', { method: 'POST', body: {} });
      toast('已接受当前数据为基线', 'success');
      await loadState({ silent: true });
      await reloadEditorIfClean();
      showMaintSuccess('已接受当前数据为基线', data);
    } catch (err) {
      showMaintError(err, '接受基线失败');
      toast(err.message || '接受基线失败', 'error');
    } finally {
      setMaintBusy(false);
    }
  }

  async function recheckHealth() {
    if (ui.maintBusy) return;
    setMaintBusy(true);
    clearMaintResult();
    try {
      var data = await api('/api/health', { method: 'POST', body: {} });
      var health = data.health || (data.meta && data.meta.health) || null;
      if (!health && data.level) health = { level: data.level, messages: data.messages || [] };
      if (health && health.level) {
        state.meta.health = { level: health.level, messages: Array.isArray(health.messages) ? health.messages : [] };
        renderHealth();
        toast('健康重检完成：' + (HEALTH_LABEL[health.level] || health.level), health.level === 'red' ? 'error' : 'success');
      } else {
        await loadState({ silent: true });
        toast('健康重检完成', 'success');
      }
    } catch (err) {
      showMaintError(err, '健康重检失败');
      toast(err.message || '健康重检失败', 'error');
    } finally {
      setMaintBusy(false);
    }
  }

  async function runAbsorbSource() {
    if (ui.maintBusy) return;
    if (!window.confirm('确认吸收源表？\n\n将吸收根 CSV 中已有字段的人工修改（includeReferenceChanges=false）。')) return;
    await runMaintMutation('/api/absorb-source', { includeReferenceChanges: false }, '吸收源表');
  }

  async function runRemoveLocal() {
    if (ui.maintBusy) return;
    var select = dom.removeLocalSelect;
    var option = select && select.selectedOptions && select.selectedOptions[0];
    if (!option || option.value === '') {
      toast('请先选择要移除的本地新增线路', 'error');
      return;
    }
    var net = option.getAttribute('data-net');
    var name = option.getAttribute('data-name');
    if (!net || !name) {
      toast('线路信息不完整，无法移除', 'error');
      return;
    }
    if (!window.confirm('确认移除本地新增线路？\n\n' + net + ' / ' + name + '\n\n该操作会删除本地新增记录并重建站点。')) return;
    await runMaintMutation('/api/remove-local', { net: net, name: name }, '移除本地新增');
  }

  async function refreshAll(showToast) {
    var ok = await loadState({ silent: true, toastOnError: !showToast });
    if (ok) await reloadEditorIfClean();
    if (showToast) toast(ok ? '已刷新' : '刷新失败', ok ? 'success' : 'error');
    return ok;
  }

  /* ================= 事件 ================= */

  function onEditorInput(event) {
    var target = event.target;
    if (!target || !target.closest || !target.closest('#editor')) return;
    if (target.matches('#renameDisplay, #renameAliases')) {
      ui.renamePreview = null;
      var rp = $('#renamePreview');
      if (rp) {
        rp.className = 'preview-box stale';
        rp.innerHTML = '<p class="hint preview-hint">输入已变更，请重新预览改名。</p>';
      }
      return;
    }
    if (!(target.matches('[data-field]') || target.matches('[data-edit-meta]'))) return;
    updateEditorDiff();
    invalidateEditorPreview();
  }

  function onAddInput(event) {
    var target = event.target;
    if (!target || !target.closest || !target.closest('#view-add')) return;
    ui.addAppliedPayload = null;
    if (target.matches('#addNet, #addName, #addCity, #addFields [data-field], #advFields input')) {
      invalidateAddPreview();
      scheduleIdCard();
      return;
    }
    if (target.matches('#addNote, #addSourceTitle, #addSourceUrl')) {
      invalidateAddPreview();
    }
  }

  function onKeydown(event) {
    if (event.key === 'Escape') {
      if (ui.undoOpen) {
        event.preventDefault();
        closeUndoDialog();
        return;
      }
      if (ui.tab === 'library' && ui.selected) {
        event.preventDefault();
        closeEditor();
      }
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && event.target && event.target.matches &&
      event.target.matches('tr[data-action="open-line"]')) {
      event.preventDefault();
      openLine(event.target.dataset.net, event.target.dataset.name);
    }
  }

  function handleAction(action, el) {
    switch (action) {
      case 'tab':
        switchTab(el.getAttribute('data-tab'));
        break;
      case 'reset-filters':
        resetFilters();
        break;
      case 'open-line':
        openLine(el.getAttribute('data-net'), el.getAttribute('data-name'));
        break;
      case 'editor-close':
      case 'editor-cancel':
        closeEditor();
        break;
      case 'editor-retry':
        openLine(el.getAttribute('data-net'), el.getAttribute('data-name'), { skipDirty: true, force: true });
        break;
      case 'editor-preview':
        runEditorPreview('');
        break;
      case 'editor-save-only':
        runEditorPreview('save-only');
        break;
      case 'editor-save':
        runEditorPreview('rebuild');
        break;
      case 'editor-publish':
        runEditorPreview('publish');
        break;
      case 'rename-preview':
        previewRename();
        break;
      case 'rename-save':
        applyRename();
        break;
      case 'add-preview':
        runAddPreview('');
        break;
      case 'add-save-only':
        runAddPreview('save-only');
        break;
      case 'add-save':
        runAddPreview('rebuild');
        break;
      case 'add-publish':
        runAddPreview('publish');
        break;
      case 'network-preview':
        previewNetwork('');
        break;
      case 'network-save':
        previewNetwork('save');
        break;
      case 'goto-rebuild':
        gotoRebuild();
        break;
      case 'undo-cancel':
        closeUndoDialog();
        break;
      case 'undo-confirm':
        confirmUndo();
        break;
      case 'publish':
        runMainPublish();
        break;
      case 'publish-retry':
        retryPublish(el);
        break;
      case 'undo':
        undoOperation(el.getAttribute('data-id'));
        break;
      case 'restore':
        restoreSnapshot(el.getAttribute('data-id'));
        break;
      case 'pipeline':
        runPipeline();
        break;
      case 'baseline':
        runBaseline();
        break;
      case 'health':
        recheckHealth();
        break;
      case 'refresh':
        refreshAll(true);
        break;
      case 'absorb':
        runAbsorbSource();
        break;
      case 'remove':
        runRemoveLocal();
        break;
      case 'retry-state':
        loadState({ toastOnError: true });
        break;
      default:
        break;
    }
  }

  function onClick(event) {
    var target = event.target;
    if (!target || !target.closest) return;

    var copyEl = target.closest('[data-copy]');
    if (copyEl) {
      event.preventDefault();
      copyText(copyEl.getAttribute('data-copy'));
      return;
    }

    var actionEl = target.closest('[data-action]');
    if (!actionEl) return;
    if (actionEl.disabled) return;
    handleAction(actionEl.getAttribute('data-action'), actionEl);
  }

  function bindEvents() {
    document.addEventListener('click', onClick);
    document.addEventListener('keydown', onKeydown);
    document.addEventListener('input', onEditorInput);
    document.addEventListener('input', onAddInput);
    document.addEventListener('change', onAddInput);

    if (dom.lineSearch) {
      dom.lineSearch.addEventListener('input', debounce(function () { renderLineTable(); }, 90));
    }
    [dom.filterNet, dom.filterCity, dom.filterOrigin].forEach(function (el) {
      if (el) el.addEventListener('change', renderLineTable);
    });
    if (dom.filterFixup) dom.filterFixup.addEventListener('change', renderLineTable);

    if (dom.advToggle) {
      dom.advToggle.addEventListener('change', function () {
        if (dom.advFields) dom.advFields.hidden = !dom.advToggle.checked;
        ui.addAppliedPayload = null;
        invalidateAddPreview();
        scheduleIdCard();
      });
    }

    if (dom.removeLocalSelect) {
      dom.removeLocalSelect.addEventListener('change', updateRemoveLocalState);
    }
  }

  /* ================= 启动 ================= */

  function init() {
    if (!TOKEN_READY) {
      console.warn('[GUI] 未检测到有效的 gui-token（meta 可能未替换），POST 请求可能被后端拒绝。');
    }
    buildAddFields();
    bindEvents();
    renderEmptyEditor();
    loadState();
  }

  init();
})();
