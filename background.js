// 后台 service worker：定时检查 + 变化通知。
// 不保存任何密码 / cookie：全靠浏览器里作者中心登录态的现成 cookie。
import { htmlToText, looksLikeLogin, diffLines, nextRunAt } from './lib/core.js';

const ALARM = 'watch-tick';
const DEFAULTS = { schedule: 'daily2', notify: true };
const ICON = 'icons/icon128.png';

async function readState() {
  const s = await chrome.storage.local.get(['watches', 'history', 'settings']);
  return {
    watches: s.watches || [],
    history: s.history || [],
    settings: { ...DEFAULTS, ...(s.settings || {}) },
  };
}

function pushHistory(st, entry) {
  st.history.push(entry);
  if (st.history.length > 300) st.history = st.history.slice(-300);
}

async function notify(title, message) {
  try {
    await chrome.notifications.create('watch-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6), {
      type: 'basic',
      iconUrl: chrome.runtime.getURL(ICON),
      title,
      message: String(message || '').slice(0, 500),
    });
  } catch (e) {
    console.warn('notify failed', e);
  }
  try {
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
  } catch { /* badge 失败不影响主流程 */ }
}

async function checkOne(watch, st) {
  const now = Date.now();
  watch.lastCheckAt = now;
  try {
    const res = await fetch(watch.url, { credentials: 'include', cache: 'no-store' });
    const html = await res.text();
    if (!res.ok) throw new Error('HTTP ' + res.status);

    if (looksLikeLogin(html)) {
      watch.lastStatus = 'login';
      watch.lastError = '';
      if (watch.notifiedLogin !== true) {
        watch.notifiedLogin = true;
        pushHistory(st, { at: now, watchId: watch.id, name: watch.name, kind: 'login', summary: '登录状态失效：请在浏览器里重新登录作者中心，再点「立即检查」' });
        if (st.settings.notify) await notify(`${watch.name} · 登录已失效`, '在浏览器里重新登录作者中心后，打开插件点一次「立即检查」。');
      }
      return { id: watch.id, status: 'login' };
    }

    const text = htmlToText(html);
    if (text.length < 30) throw new Error('页面内容为空（可能不是稿件列表页）');

    const prev = watch.lastStatus;
    watch.lastStatus = 'ok';
    watch.lastError = '';
    watch.notifiedLogin = false;

    if (watch.baseline == null || prev !== 'ok') {
      // 第一次拿到有效快照，或之前一直失败：记基线，不算变化。
      watch.baseline = text;
      if (prev !== 'ok') pushHistory(st, { at: now, watchId: watch.id, name: watch.name, kind: 'first', summary: '恢复正常，已重新记录基线' });
      return { id: watch.id, status: 'ok', changed: false };
    }

    if (text !== watch.baseline) {
      const { added, removed } = diffLines(watch.baseline, text);
      watch.baseline = text;
      watch.lastChangeAt = now;
      pushHistory(st, {
        at: now, watchId: watch.id, name: watch.name, kind: 'changed',
        summary: `新增 ${added.length} 行，消失 ${removed.length} 行`,
        added: added.slice(0, 12), removed: removed.slice(0, 12),
      });
      if (st.settings.notify) {
        const lines = [
          ...added.slice(0, 5).map((x) => '＋ ' + x.slice(0, 80)),
          ...removed.slice(0, 3).map((x) => '－ ' + x.slice(0, 80)),
        ];
        await notify(`${watch.name} · 有变化`, lines.join('\n') || '页面内容有变化');
      }
      return { id: watch.id, status: 'ok', changed: true };
    }

    return { id: watch.id, status: 'ok', changed: false };
  } catch (e) {
    watch.lastStatus = 'error';
    watch.lastError = String(e && e.message ? e.message : e).slice(0, 200);
    pushHistory(st, { at: now, watchId: watch.id, name: watch.name, kind: 'error', summary: watch.lastError });
    return { id: watch.id, status: 'error', error: watch.lastError };
  }
}

async function checkAll(reason) {
  const st = await readState();
  const results = [];
  for (const w of st.watches) {
    if (w.enabled === false) continue;
    results.push(await checkOne(w, st));
  }
  await chrome.storage.local.set({
    watches: st.watches,
    history: st.history,
    lastRunAt: Date.now(),
    lastRunReason: reason || 'manual',
  });
  return { ok: true, at: Date.now(), results };
}

async function armNextAlarm() {
  const { settings } = await readState();
  await chrome.alarms.clear(ALARM);
  const at = nextRunAt(settings.schedule, new Date());
  await chrome.alarms.create(ALARM, { when: at.getTime() });
  await chrome.storage.local.set({ nextAlarmAt: at.getTime() });
}

chrome.runtime.onInstalled.addListener(() => { armNextAlarm(); });
chrome.runtime.onStartup.addListener(() => { armNextAlarm(); });

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== ALARM) return;
  try {
    await checkAll('alarm');
  } finally {
    await armNextAlarm();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'checkAll') {
    checkAll('manual').then(sendResponse).catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (msg.type === 'reschedule') {
    armNextAlarm().then(() => sendResponse({ ok: true })).catch((e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  return undefined;
});

chrome.action.setBadgeText({ text: '' }).catch(() => {});
