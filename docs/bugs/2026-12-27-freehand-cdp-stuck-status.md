# Bug 归档 · FreeHand 卡在「正在CDP 可信输入（Runtime.evaluate）…」

- 日期：2026-12-27
- 组件：WebCopilot · FreeHand（`browser cdp`）
- 状态：已修复（包含在 `65c2212`，并已推送）
- 相关代码：[freehand.js](../../freehand.js)、[sidebar.js](../../sidebar.js)、[tests/freehand.test.js](../../tests/freehand.test.js)

## 症状

FreeHand 回合的消息状态一直停在：

> FreeHand 正在CDP 可信输入（Runtime.evaluate）…

但侧边栏输入框可用，下一条用户消息也能正常得到回答；旧消息则一直转圈，步骤列表里最后一步是 `running`。

## Log 证据（`chrome.storage.local.chats`）

| 时间（Asia/Shanghai） | 记录 |
| --- | --- |
| 00:05:28.595 | 用户「全屏」对应的 assistant 消息创建（`timestamp: 1798301128595`） |
| 00:05:51.262 | 第 5 个 step `call_00_su0z2TQbk46k9l46p91h2057`（`browser cdp`，detail `Runtime.evaluate`）写入 `state: "running"`，此后没有 `durationMs` / `summary` |
| 同一时刻 | `status = { type: "info", text: "FreeHand 正在CDP 可信输入（Runtime.evaluate）…", timestamp: 1798301151262, loadingStartTime: 1798301128650 }` |
| 00:07:55.301 | 下一条用户消息（`timestamp: 1798301275301`） |
| 00:08:04.847 | 新消息正常完成：`FreeHand 完成 · 4 步 · 177825 tokens`，`type: "success"` |

- 旧消息的 `freehandUsage.turns` 停在 4（`totalTokens: 181882`），之后没有终态 `完成` 写入。
- 现场 `chrome.debugger.getTargets()` 返回 `attached: []`：没有 debugger 会话还挂着。
- 因此不是模型还在跑，而是持久化里留下的 `info` / `running` 状态已经没人会更新。

## 根因

1. 运行态只存在于侧边栏页面（side panel document）的内存里：`runFreeHandAgent` 循环、
   `chrome.debugger.sendCommand` 的 Promise。侧边栏重开 / 重新载入（或扩展 reload）后，旧 context 的
   continuation 不会回来写 `onToolEnd` / `onNote` / 最终 `status`。
2. `loadChats()` 只检查 `loadingStartTime` 是否超过 30 分钟；没超时就照常显示 `type: "info"` 的转圈状态。
   输入框默认 enabled（`disableInput()` 只在 `sendMessage` 里调用），所以下一条输入能正常跑。
3. `updateStatus()` 总是写 `chat.messages` 的最后一条；新消息成了最后一条后，旧消息的残留状态再也没人修。
4. 为什么最后一步一直没返回：`Runtime.evaluate` 的 `awaitPromise` 等一个永不 settle 的 Promise 时，
   Chrome 的 `sendCommand` 既不 resolve 也不 reject；原来的 `runCdpCommands` 没有超时。

## 修复

- **[freehand.js](../../freehand.js)**：`CDP_COMMAND_TIMEOUT_MS`（30 秒）给每条 `chrome.debugger.sendCommand`
  加 `Promise.race` 超时。超时后本次 `browser cdp` 以 `state: "error"` 返回（`executeBrowserTool` 的 catch →
  `errorOutcome`），`finally` 里照常 `detach`，模型拿到错误结果继续下一轮，不会永远卡在「正在…」。
  测试可用 `hooks.cdpCommandTimeoutMs` 覆盖超时。
- **[sidebar.js](../../sidebar.js)**：每个侧边栏页面实例有 `SIDEBAR_INSTANCE_ID`；运行中每 2 秒把
  `freehandActiveRun:<instance> = {chatId, messageTimestamp, at}` 写进 `chrome.storage.session`，结束（finally）时删除。
  `loadChats()` 会 `reconcileInterruptedFreehandRuns()`：没有新鲜心跳（>15 秒）的 FreeHand `info` 状态
  改成 warning「FreeHand 运行已中断（侧边栏已重新载入或连接已断开），请重试」，`running` 步骤记为
  `error` / `已中断`。同一 chat/message 仍有新鲜心跳（另一实例真在跑）时不动；普通聊天的 `info` 状态也不动。
- **[tests/freehand.test.js](../../tests/freehand.test.js)**：新增
  `browser cdp aborts a sendCommand that never settles, reports an error and detaches`。
  全量 28 个 Node 测试通过（freehand 23 个）。
- **[docs/freehand.md](../freehand.md)**：补充超时兜底与重载后状态对账的说明。

## 验证

```bash
node --test tests/freehand.test.js tests/personal.test.js tests/personal-background.test.js
```

另用 jsdom 侧边栏冒烟验证：重载后无心跳的残留 `info` / `running` 会变成 `warning` / `error`；心跳仍新鲜的
另一实例运行不受影响；普通聊天的 `info` 状态不受影响。

**恢复方式**：在 `chrome://extensions` 刷新 WebCopilot 并重开侧边栏后，旧的残留消息会被标成「已中断」。
