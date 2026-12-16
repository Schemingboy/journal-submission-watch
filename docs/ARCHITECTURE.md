# 设计与取舍

## 为什么是浏览器扩展

这个扩展只做一件事：**用用户自己浏览器里现成的作者中心登录态，定时看一页文本有没有变**。

其他形态各自卡在哪儿：

| 方案 | 为什么不用 |
| --- | --- |
| 桌面程序存账号密码 | 要把别人密码收进来，还要自动解登录页的算式验证码（`ValidateCode.aspx` 返回 105×25 GIF，如 `7x5+2=?`）。给「别人」用的工具不该背这个锅 |
| 桌面程序读 Chrome cookie 数据库 | Chrome 127+ 的 cookie 是 App-Bound Encryption，和 Chrome 可执行文件绑定；Chrome 136+ 默认 profile 又不再接受 remote-debugging。版本一升就碎 |
| 自带浏览器 profile | 对方还得在另一个浏览器里重新登录一遍，和「他已经在网页里登录过」冲突 |
| 脚本 + CDP 接管日常 Chrome | 要对方开调试端口 / 点授权弹窗，非技术用户走不通 |

扩展天然跑在「已经登录的那个浏览器」里：`host_permissions` 授到 `*://*.cbpt.cnki.net/*` 后，扩展的 `fetch` 自动带上该站点的登录 cookie —— **不碰密码、不读 cookie、不做验证码**。
安装方式是开发者模式加载解压文件夹，一次，不用装 Python / Node。

## 文件

```
manifest.json       MV3 清单；权限面见下
background.js       service worker：alarms 定时、fetch 比对、通知、消息路由
popup.html/.css/.js 弹窗：当前页信息、添加监视、找可盯页面、立即检查、导出
lib/core.js         纯函数（可在 node 里测）：htmlToText / looksLikeLogin / diffLines / nextRunAt / buildReport
icons/              16 / 48 / 128
tests/core.test.mjs node --test 单测
package.json        只为让 node 把 .js 当 ES module（扩展本身不需要）
```

## 权限面（最小化）

| 权限 | 用来干嘛 |
| --- | --- |
| `host_permissions: *://*.cbpt.cnki.net/*` | 同站点内带登录态 fetch；`executeScript` 扫链接 |
| `alarms` | 定时器（MV3 里定时唯一可用方式） |
| `notifications` | 系统通知 |
| `storage` | 存 watches / history / settings |
| `scripting` | 「找可盯的页面」读当前页链接（含 iframe） |
| `tabs` | 读当前标签页 URL / 标题 |
| `downloads` | 导出 Markdown 记录 |

没有 `cookies`、没有 `webRequest`、没有 `<all_urls>`：读不到别的站点，也拿不到凭证明文。

## 数据模型（chrome.storage.local）

```js
settings = { schedule: 'daily2', notify: true }
watches  = [{ id, url, name, host, baseline, createdAt, lastCheckAt,
              lastStatus: 'ok'|'login'|'error', lastError, lastChangeAt, enabled }]
history  = [{ at, watchId, name, kind: 'changed'|'login'|'error'|'first', summary, added[], removed[] }]  // 最多 300 条
lastRunAt / nextAlarmAt
```

`baseline` 是**文本快照**（`htmlToText` 的输出，按行），不是 HTML 原串：页面里的 `__VIEWSTATE`、时间戳之类少一些噪声。
两侧都走同一个 `htmlToText`，所以「添加时」和「检查时」口径一致。
列表解析不依赖具体选择器 —— 登录后的页面结构开发者看不到，所以整页文本快照是最稳的公共口径。

## 检查流程

```
alarm 触发（或弹窗点「立即检查」）
  └─ for watch in watches:
       fetch(watch.url, {credentials:'include', cache:'no-store'})
         ├─ !ok                   → lastStatus='error'，记一条 error
         ├─ looksLikeLogin(html)   → lastStatus='login'，只提醒一次（notifiedLogin）
         ├─ text.length < 30      → error（不是列表页）
         ├─ 上一次不是 ok          → 重建基线，不报变化（失败恢复不产生误报）
         ├─ text === baseline      → 没事
         └─ text !== baseline      → diffLines → 通知 + 记 changed → baseline = text
  └─ armNextAlarm()：clear 后按 nextRunAt(settings.schedule) 建一次性 alarm
```

### 为什么用「一次性 alarm + 每次重排」而不是 `periodInMinutes`

`periodInMinutes` 只能表达等间隔。默认档位要的是**每天 09:00 和 18:00 两个本地时刻**，所以每次跑完用 `nextRunAt()` 算下一个本地时刻，`chrome.alarms.create(ALARM, { when })`。
`chrome.alarms` 在浏览器关闭时不触发；下次启动 `onStartup` 会重新排（也会补一次迟到的检查）。

## 通知与记录

- 有变化：`chrome.notifications` basic 通知（前 5 条新增 + 前 3 条消失的截断行），同时 `action.setBadgeText('!')`，弹窗打开即清角标。
- 登录失效：只提醒一次（`notifiedLogin` 锁），避免每次检查都骚扰。
- 记录存在 `history`；「导出记录」在弹窗里拼 Markdown → Blob → `chrome.downloads.download`。

## 设计红线

1. 不存密码 / 不读 cookie / 不做验证码：权限已经锁死（无 `cookies`，`host_permissions` 只有 cbpt）。
2. 快照口径只有一个 `htmlToText`：添加基线与后台检查共用，换算法会次次报变化。
3. 失败恢复不报变化：`prev !== 'ok'` 时重建基线。
4. service worker 没有 DOM：`core.js` 全是字符串函数，不引依赖 window 的库。

## 验证记录

- `node --test tests\`：5 项全过（htmlToText / looksLikeLogin / diffLines / nextRunAt / buildReport）
- Playwright + Edge headless 实载扩展：popup 渲染、`chrome.alarms`、登录失效检测、频率切换通过
- 未验证：已登录账号下的稿件列表页（开发者无作者账号）
