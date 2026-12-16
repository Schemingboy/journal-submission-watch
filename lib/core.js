// 纯函数：不依赖 chrome.* API，可在 Node 里直接单测。
// 快照的生成与比较都走这一个文件，保证「添加时」和「检查时」口径一致。

const ENTITIES = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'",
};

export function decodeEntities(s) {
  return String(s).replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** HTML → 逐行纯文本。script/style/注释 丢掉；块级标签断行；空白折叠。 */
export function htmlToText(html) {
  let s = String(html ?? '');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<script\b[\s\S]*?<\/script>/gi, ' ');
  s = s.replace(/<style\b[\s\S]*?<\/style>/gi, ' ');
  s = s.replace(/<br\s*\/?>/gi, '\n');
  s = s.replace(/<\/(p|div|tr|li|h[1-6]|table|section|article|dd|dt|option)>/gi, '\n');
  s = s.replace(/<\/t[dh]>/gi, ' ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  return s
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** 拉回来的 HTML 是不是被踢回登录页了（作者中心登录表单的固定特征）。 */
export function looksLikeLogin(html) {
  const h = String(html ?? '');
  if (/id\s*=\s*["']txtPwd["']/i.test(h)) return true;
  if (/id\s*=\s*["']txtUserName["']/i.test(h)) return true;
  return /(账号登录|用户登录|作者登录)/.test(h) && /(验证码|密码)/.test(h);
}

/** 按行做集合差：新增了哪些行、消失了哪些行。 */
export function diffLines(before, after) {
  const a = new Set(String(before ?? '').split('\n'));
  const b = new Set(String(after ?? '').split('\n'));
  return {
    added: [...b].filter((l) => l && !a.has(l)),
    removed: [...a].filter((l) => l && !b.has(l)),
  };
}

function atHour(now, h, addDays = 0) {
  const d = new Date(now);
  d.setDate(d.getDate() + addDays);
  d.setHours(h, 0, 0, 0);
  return d;
}

/** 定时档位。next(now) 返回下一次该跑的本地时间。 */
export const SCHEDULES = {
  daily2: {
    label: '每天 09:00、18:00',
    next: (now) => {
      const h = now.getHours();
      if (h < 9) return atHour(now, 9);
      if (h < 18) return atHour(now, 18);
      return atHour(now, 9, 1);
    },
  },
  h6: { label: '每 6 小时', next: (now) => new Date(now.getTime() + 6 * 3600e3) },
  h12: { label: '每 12 小时', next: (now) => new Date(now.getTime() + 12 * 3600e3) },
  h24: { label: '每 24 小时', next: (now) => new Date(now.getTime() + 24 * 3600e3) },
  h1: { label: '每小时', next: (now) => new Date(now.getTime() + 3600e3) },
};

export function nextRunAt(schedule, now = new Date()) {
  const s = SCHEDULES[schedule] || SCHEDULES.daily2;
  return s.next(now);
}

/** 从 URL / 标题里取一个短名字。 */
export function shortName(url, title) {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim();
  if (t) return t.length > 40 ? t.slice(0, 40) + '…' : t;
  try {
    return new URL(url).hostname;
  } catch {
    return String(url ?? '').slice(0, 40);
  }
}

export function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 导出用的 Markdown 记录。 */
export function buildReport(history) {
  const lines = ['# 投稿盯梢 · 检查记录', '', `导出时间：${new Date().toLocaleString()}`, ''];
  const list = [...history].reverse();
  for (const h of list) {
    lines.push(`## ${fmtTime(h.at)} · ${h.name || ''} · ${{ changed: '有变化', login: '登录失效', error: '检查失败', first: '首次记录' }[h.kind] || h.kind}`);
    if (h.summary) lines.push('', h.summary);
    if (h.added?.length) lines.push('', '新增：', ...h.added.map((x) => `- ${x}`));
    if (h.removed?.length) lines.push('', '消失：', ...h.removed.map((x) => `- ${x}`));
    lines.push('');
  }
  return lines.join('\n');
}
