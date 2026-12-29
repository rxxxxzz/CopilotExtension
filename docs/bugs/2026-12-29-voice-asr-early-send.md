# Bug 归档 · 语音对话在 ASR 文本刚写回时抢先发送

- 日期：2026-12-29
- 组件：WebCopilot · 语音对话 / DeepSeek ASR 复核
- 状态：已修复
- 相关代码：[sidebar.js](../../sidebar.js#L636-L642)、[sidebar.js](../../sidebar.js#L904-L961)、[README.md](../../README.md#L40-L50)

## 症状

语音对话开着「高准确度识别（DeepSeek ASR）」时，输入框里还只显示浏览器转写的几个字，
消息就自动发出去了；用户看到的是“文字还没生成完就发送”。

## 日志证据

现场来自 `dumpVoiceDebugLog()`（`seq 24–33` 和 `seq 96–105`；`t` 是页面 `performance.now()` 毫秒，
只记录字数，不含转写正文）：

| 回合 | 浏览器 final | 发送计时 | 到时与 ASR | 提交 |
| --- | --- | --- | --- | --- |
| 1 | `t=18275` `finalChars=4` | `t=18276` `schedule.set delay=1200` | `t=19477` `timer.fire`，`t=19478` `submit.asr-draft settled=true, waitMs=0` | `t=19478` `submit.send asrReplaced=true` |
| 2 | `t=894023` `finalChars=3` | `t=894024` `schedule.set delay=1200` | `t=895225` `timer.fire`，`t=895226` `submit.asr-draft settled=true, waitMs=0` | `t=895226` `submit.send asrReplaced=true` |

两轮里 `final → timer.fire` 都是 1200ms，期间没有任何新的浏览器 `result` 事件；
`asrReplaced=true` 且 `waitMs=0`，说明 DeepSeek ASR 的复核文本已经返回，而且和浏览器转写不同。

## 根因

1. `handleVoiceTranscript()` 在浏览器 final 时先写入浏览器的几个字，`startVoiceAsrDraft()` 开始
   ASR 请求，同时 `scheduleVoiceConversationAutoSend()` 从**浏览器 final 那一刻**开始 1.2 秒倒计时。
2. ASR 的 promise 只把文本放在 `draft.result`，**不写入输入框**。
3. 直到 `timer.fire` 进入 `submitVoiceConversationTurn()`，代码才第一次把 `draft.result` 写回
   `userInput.value`；同一毫秒 `submit.send`。旧逻辑在 ASR 未完成时还会最多再等 500ms，
   然后直接用浏览器转写发送。

所以倒计时是在用户还看着 3 / 4 个字时跑完的；ASR 文本写回和发送挨在同一刻，不是单纯等得不够久。
把停顿时间调长也解决不了：只要计时从浏览器 final 起算、而已补齐的文本到提交时才写回，仍会出现同一错位。

## 修复

- **[sidebar.js](../../sidebar.js)**
  - ASR draft 未落地时，不启用自动发送计时：`scheduleVoiceConversationAutoSend()` 记录
    `schedule.skip reason: "asr-pending"` 并返回。
  - `applySettledVoiceAsrDraft()`：ASR 一返回就把复核文本写回输入框（日志 `asr.applied`，
    带 `fromChars` / `toChars`），重置 `voiceTurnTrace.finalAt`，再从**这次文本变化**开始动态停顿。
  - 删除 `VOICE_ASR_GRACE_MS`（500ms）和在提交里等待 ASR 的旧分支；`submitVoiceConversationTurn()`
    对仍未落地的 draft 直接记录 `submit.skip reason: "asr-pending"` 并返回。
  - draft 已应用后，重复的浏览器 final 不会再覆盖 ASR 文本（`result.skip reason: "asr-applied"`）。
- **[README.md](../../README.md)**：更新语音对话计时、ASR 复核与诊断说明。
- **[BIGPICTURE.md](../../BIGPICTURE.md)**：更新语音状态机、配置项与 E2E 描述。

新时序：`result.final → schedule.skip(asr-pending) → asr.applied → schedule.set → timer.fire → submit.send`。
`schedule.set` 的 `delay` 来自复核后文本的 `conversationPauseMs()`（例如带句号 → 650ms）。

## 验证

- `node --test tests/*.test.js`：45 / 45 通过。
- headless Chrome 159 + CDP 语音 E2E（mock SpeechRecognition / MediaRecorder / fetch）：
  - ASR 延迟 350ms：final 后 `timer=false`，ASR 写回后 `schedule.set delay=650`；
    写回 300ms 后仍无 chat 请求，等满才请求；chat 的 user message 是 ASR 文本。
  - ASR 延迟 1500ms：final 后等 1250ms 仍无 chat 请求（旧 1200ms 计时没有启动）；
    ASR 写回并重新等 650ms 后才请求。
  - 非高准确度模式、听写回归：通过；无页面异常 / console error。
- 现场日志确认两次旧流程都 `asrReplaced=true` 且在 `timer.fire` 后 1ms 就 `submit.send`。

**恢复方式**：在 `chrome://extensions` 重新加载 WebCopilot，关闭并重开侧栏，再试语音对话。
若仍异常，在侧栏 DevTools Console 运行 `copy(dumpVoiceDebugLog())`；新日志会包含
`asr.applied` 的 `fromChars` / `toChars` 和随后的 `schedule.set delay`。
