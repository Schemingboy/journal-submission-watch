import { htmlToText, looksLikeLogin, shortName, fmtTime, SCHEDULES, buildReport } from './lib/core.js';

const $ = (id) => document.getElementById(id);
const SITE_RE = /\.cbpt\.cnki\.net$/i;

async function getState() {
  const s = await chrome.storage.local.get(['watches', 'history', 'settings', 'lastRunAt', 'nextAlarmAt']);
  return {
    watches: s.watches || [],
    history: s.history || [],
    settings: { schedule: 'daily2', notify: true, ...(s.settings || {}) },
    lastRunAt: s.lastRunAt,
    nextAlarmAt: s.nextAlarmAt,
  };
}

function setStatus(text) {
  const el = $('status');
  if (el) el.textContent = text || '';
}

function hostOf(url) {
  try { return new URL(url).hostname; } catch { return ''; }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

/* ---------- 添加监视 ---------- */

async function addWatchFromUrl(url, title) {
  const res = await fetch(url, { credentials: 'include', cache: 'no-store' });
  const html = await res.text();
  if (!res.ok) throw new Error('打开失败：HTTP ' + res.status);
  if (looksLikeLogin(html)) throw new Error('这一页是登录页。请先在浏览器里登录作者中心，再打开稿件查询页。');
  const text = htmlToText(html);
  if (text.length < 30) throw new Error('这一页取不到内容（可能是 POST 结果页），换个稿件列表页再试。');

  const state = await getState();
  const exist = state.watches.find((w) => w.url === url);
  if (exist) {
    exist.baseline = text;
    exist.name = shortName(url, title || exist.name);
    exist.lastStatus = 'ok';
    exist.lastCheckAt = Date.now();
    await chrome.storage.local.set({ watches: state.watches });
    return exist;
  }
  const watch = {
    id: crypto.randomUUID(),
    url,
    name: shortName(url, title),
    host: hostOf(url),
    baseline: text,
    createdAt: Date.now(),
    lastCheckAt: Date.now(),
    lastStatus: 'ok',
    enabled: true,
  };
  state.watches.push(watch);
  await chrome.storage.local.set({ watches: state.watches });
  return watch;
}

/* ---------- 渲染 ---------- */

function renderWatches(state) {
  const ul = $('watchList');
  ul.textContent = '';
  if (!state.watches.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = '还没有监视。登录作者中心、打开稿件查询页，再点「盯住当前页」。';
    ul.appendChild(li);
    return;
  }
  for (const w of state.watches) {
    const li = document.createElement('li');

    const name = document.createElement('div');
    name.className = 'w-name';
    name.textContent = w.name || hostOf(w.url);
    const badge = document.createElement('span');
    const st = w.lastStatus || 'ok';
    badge.className = 'badge ' + st;
    badge.textContent = st === 'ok' ? (w.lastChangeAt ? '有变化' : '正常') : st === 'login' ? '登录失效' : '失败';
    name.appendChild(badge);
    li.appendChild(name);

    const meta = document.createElement('div');
    meta.className = 'w-meta';
    meta.textContent = `${hostOf(w.url)} · 上次检查 ${fmtTime(w.lastCheckAt)}${w.lastError ? ' · ' + w.lastError : ''}`;
    li.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'w-actions';
    const del = document.createElement('button');
    del.className = 'danger';
    del.textContent = '删除';
    del.onclick = async () => {
      const s = await getState();
      s.watches = s.watches.filter((x) => x.id !== w.id);
      await chrome.storage.local.set({ watches: s.watches });
      render(await getState());
    };
    actions.appendChild(del);
    li.appendChild(actions);

    ul.appendChild(li);
  }
}

function renderHistory(state) {
  const ol = $('historyList');
  ol.textContent = '';
  const list = [...state.history].reverse().slice(0, 15);
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'muted';
    li.textContent = '暂无记录。';
    ol.appendChild(li);
    return;
  }
  for (const h of list) {
    const li = document.createElement('li');
    const kind = { changed: '有变化', login: '登录失效', error: '失败', first: '首次' }[h.kind] || h.kind;
    const head = document.createElement('div');
    head.className = 'h-kind';
    head.textContent = `${fmtTime(h.at)} · ${h.name || ''} · ${kind}`;
    li.appendChild(head);
    if (h.summary) {
      const sum = document.createElement('div');
      sum.textContent = h.summary;
      li.appendChild(sum);
    }
    if (h.added?.length) {
      const a = document.createElement('div');
      a.className = 'h-kind';
      a.textContent = '＋ ' + h.added.slice(0, 3).join(' / ').slice(0, 120);
      li.appendChild(a);
    }
    ol.appendChild(li);
  }
}

function render(state) {
  renderWatches(state);
  renderHistory(state);
  $('lastRun').textContent = state.lastRunAt ? `上次 ${fmtTime(state.lastRunAt)}` : '';
  const sel = $('schedule');
  if (!sel.options.length) {
    for (const [k, v] of Object.entries(SCHEDULES)) {
      const o = document.createElement('option');
      o.value = k;
      o.textContent = v.label;
      sel.appendChild(o);
    }
    sel.onchange = async () => {
      const s = await getState();
      s.settings.schedule = sel.value;
      await chrome.storage.local.set({ settings: s.settings });
      await chrome.runtime.sendMessage({ type: 'reschedule' });
      setStatus('已改频率：' + SCHEDULES[sel.value].label);
    };
  }
  sel.value = state.settings.schedule;
}

async function refreshPageInfo() {
  const tab = await activeTab();
  const url = tab?.url || '';
  let host = hostOf(url);
  const ok = SITE_RE.test(host);
  $('pageInfo').textContent = tab
    ? (ok ? `当前页：${host}${new URL(url).pathname}` : `当前页不是 cbpt 采编系统（${host || '空白页'}）`)
    : '没有可用的标签页';
  $('btnAdd').disabled = !ok;
  $('btnScan').disabled = !ok;
  return tab;
}

/* ---------- 事件 ---------- */

$('btnAdd').onclick = async () => {
  const tab = await activeTab();
  try {
    setStatus('读取当前页…');
    const w = await addWatchFromUrl(tab.url, tab.title);
    setStatus('已盯住：' + w.name);
    render(await getState());
  } catch (e) {
    setStatus(e.message || String(e));
  }
};

$('btnScan').onclick = async () => {
  const tab = await activeTab();
  if (!tab?.id) return;
  const ul = $('candidates');
  ul.textContent = '';
  ul.classList.remove('hidden');
  try {
    const injects = await chrome.scripting.executeScript({
      target: { tabId: tab.id, allFrames: true },
      func: () => Array.from(document.querySelectorAll('a[href]')).map((a) => ({
        text: (a.innerText || a.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40),
        href: a.href,
      })),
    });
    const all = injects.flatMap((r) => r.result || []);
    const seen = new Set();
    const cands = all.filter((x) => {
      if (!x.href || seen.has(x.href)) return false;
      seen.add(x.href);
      return /稿件|查询|状态|审稿|进度|消息|通知/.test(x.text) || /(GaoJian|Manuscript|Query|Status|Message)/i.test(x.href);
    }).slice(0, 12);

    if (!cands.length) {
      setStatus('当前页没找到带「稿件/查询/状态」字样的链接，直接在稿件列表页点「盯住当前页」即可。');
      return;
    }
    for (const c of cands) {
      const b = document.createElement('button');
      b.textContent = c.text || c.href.slice(0, 50);
      b.title = c.href;
      b.onclick = async () => {
        try {
          setStatus('读取…');
          const w = await addWatchFromUrl(c.href, c.text);
          setStatus('已盯住：' + w.name);
          ul.classList.add('hidden');
          render(await getState());
        } catch (e) {
          setStatus(e.message || String(e));
        }
      };
      ul.appendChild(b);
    }
  } catch (e) {
    setStatus('扫描失败：' + (e.message || e));
  }
};

$('btnCheck').onclick = async () => {
  setStatus('检查中…');
  try {
    const res = await chrome.runtime.sendMessage({ type: 'checkAll' });
    const n = res?.results?.length || 0;
    const changed = (res?.results || []).filter((r) => r.changed).length;
    const bad = (res?.results || []).filter((r) => r.status !== 'ok').length;
    setStatus(`检查完成：${n} 个，${changed} 个有变化${bad ? `，${bad} 个没成功` : ''}`);
    await chrome.action.setBadgeText({ text: '' });
    render(await getState());
  } catch (e) {
    setStatus('检查失败：' + (e.message || e));
  }
};

$('btnExport').onclick = async () => {
  const state = await getState();
  const md = buildReport(state.history);
  const blob = new Blob([md], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  await chrome.downloads.download({ url, filename: '投稿盯梢-检查记录.md', saveAs: true });
};

/* ---------- 启动 ---------- */

(async () => {
  render(await getState());
  await refreshPageInfo();
  chrome.action.setBadgeText({ text: '' });
})();
