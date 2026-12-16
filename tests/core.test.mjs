import { test } from 'node:test';
import assert from 'node:assert/strict';
import { htmlToText, looksLikeLogin, diffLines, nextRunAt, shortName, buildReport } from '../lib/core.js';

test('htmlToText: 去脚本/样式，块级断行，实体解码', () => {
  const html = '<div>标题&nbsp;一</div><script>var a=1</script><table><tr><td>稿件编号</td><td>状态</td></tr><tr><td>2026-001</td><td>初审中</td></tr></table>';
  const t = htmlToText(html);
  assert.ok(!t.includes('var a=1'));
  assert.ok(t.includes('标题 一'));
  assert.ok(t.includes('稿件编号'));
  assert.ok(t.split('\n').length >= 3);
});

test('looksLikeLogin: 登录页表单', () => {
  assert.equal(looksLikeLogin('<input id="txtUserName"><input id="txtPwd">'), true);
  assert.equal(looksLikeLogin('<h1>作者工作中心</h1><div>账号登录</div><div>请输入验证码</div>'), true);
  assert.equal(looksLikeLogin('<table><tr><td>稿件编号</td><td>初审中</td></tr></table>'), false);
});

test('diffLines: 新增与消失', () => {
  const d = diffLines('a\nb\nc', 'a\nc\nd');
  assert.deepEqual(d.added, ['d']);
  assert.deepEqual(d.removed, ['b']);
  assert.deepEqual(diffLines('x', 'x'), { added: [], removed: [] });
});

test('nextRunAt: daily2 三个时间点', () => {
  const mk = (h, m = 0) => new Date(2026, 11, 16, h, m, 0);
  assert.equal(nextRunAt('daily2', mk(7)).getHours(), 9);
  assert.equal(nextRunAt('daily2', mk(12)).getHours(), 18);
  const d = nextRunAt('daily2', mk(20));
  assert.equal(d.getHours(), 9);
  assert.equal(d.getDate(), 17);
  assert.equal(nextRunAt('h6', mk(12)).getTime(), mk(12).getTime() + 6 * 3600e3);
});

test('shortName / buildReport', () => {
  assert.equal(shortName('https://ymzd.cbpt.cnki.net/EditorAN/x.aspx', '稿件查询 - 作者中心'), '稿件查询 - 作者中心');
  assert.equal(shortName('https://ymzd.cbpt.cnki.net/x.aspx', ''), 'ymzd.cbpt.cnki.net');
  const md = buildReport([{ at: Date.now(), name: 'A', kind: 'changed', added: ['新状态 录用'], summary: 'x' }]);
  assert.ok(md.includes('有变化'));
  assert.ok(md.includes('新状态 录用'));
});
