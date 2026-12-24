# FreeHand 浏览器代理

WebCopilot 的 FreeHand 模式是对开源 [microsoft/FreeHand](https://github.com/microsoft/FreeHand) harness 的
浏览器原生移植。它**不依赖**本地 Python
运行时，也不启动本地 FreeHand 服务；扩展自己在侧边栏里运行同一套思路：

| FreeHand 上游 | WebCopilot |
| --- | --- |
| 一个循环：发给模型 → 执行工具 → 追加结果 → 再发给模型 | `freehand.js` 的 `runFreeHandAgent` |
| 一个环境工具 `bash` | 一个环境工具 `browser`（当前网页） |
| 可编辑的 transcript 文件 | `context` 工具（查看 / replace / drop 本轮消息） |
| 每轮追加轮次、上下文大小、tokens、耗时 | `[freehand] turn N · context … chars · tokens … · elapsed …s` |
| 模型自己决定何时结束（不调用工具） | 模型返回不带 `tool_calls` 的文本回复即结束 |
| 多个模型供应商 | 目前只有 DeepSeek（OpenAI 兼容 Chat Completions） |

## 数据流

```
用户消息 (messages)
      │
      ▼
prepareConversation  ──►  [system prompt, ...历史 user/assistant, 当前 user]
      │
      ▼
POST https://api.deepseek.com/v1/chat/completions
   { model, messages, tools: [browser, context], tool_choice: 'auto',
     stream: true, stream_options: { include_usage: true } }
      │  SSE: content deltas / reasoning_content deltas / tool_calls deltas / usage
      ▼
没有 tool_calls ──► 最终文本回复，结束本回合
      │
有 tool_calls
      ▼
把 assistant(tool_calls, reasoning_content) 追加进上下文
对每个调用：执行 browser / context 工具 → 追加 role: 'tool' 消息
      ▼
追加 `[freehand] turn …` 用量提示（user 消息）
      ▼
repairEditableMessages（保证 tool_calls ↔ tool 配对）→ 进入下一轮
```

所有中间消息都只存在于本次 `runFreeHandAgent` 的调用内；UI 和存储里只保留最终助手文本、工具步骤摘要
（`message.freehandSteps`）和 token 用量（`message.freehandUsage`）。下一次用户提问会重新从历史
user/assistant 文本开始，不携带上一回合的工具结果，避免存储无限膨胀。

## DeepSeek 细节

- 端点是 `https://api.deepseek.com/v1/chat/completions`，`Authorization: Bearer <API Key>`。
- 请求启用 `stream` 和 `stream_options.include_usage`，流式解析：
  - `choices[0].delta.content` → 助手文本（逐步更新消息气泡）
  - `choices[0].delta.reasoning_content` → 显示“DeepSeek 正在思考…”（不写入消息正文）
  - `choices[0].delta.tool_calls[index]` → 按 index 累积 `id` / `function.name` / `function.arguments`
  - `choices[0].finish_reason`、`usage`
- 带工具调用的 assistant 消息会把 `reasoning_content` 原样传回下一轮（DeepSeek 思考模型要求；普通模型传空串
  也可以）。这是 FreeHand 中 `_chat_sends_reasoning` 的等价处理。
- 无工具调用时，文本回复就是最终回答；`finish_reason === 'length'` 会在状态栏给出“可能不完整”的警告。
- 异常：401 / 402 / 429 / 5xx 会转换成中文错误提示；请求支持 `AbortSignal`（“取消对话”）。

## 工具

### `browser`

`browser` 的 schema 见 `freehand.js` 的 `BROWSER_TOOL`。动作：

| action | 页面脚本 | 说明 |
| --- | --- | --- |
| `read` | `extractPageInTab` | 读取标题、URL、描述、`article`/`main` 正文（取最长的一个，≥200 字符才采用，否则用 body），可选链接、选中文本、`maxChars` 截断 |
| `tabs` | — | `chrome.tabs.query({})`，按 active 优先排序，返回 tabId、标题、URL |
| `selection` | `selectionInTab` | `window.getSelection()`，最长 12000 字符 |
| `find` | `findInTab` | 在 `document.body.innerText` 中不区分大小写查找，返回最多 8 个前后 120 字符的片段 |
| `links` | `collectLinksInTab` | 去重后的 http(s) 链接，默认最多 60 个 |
| `scroll` | `scrollTabInTab` | 滚动一屏（可指定 pages / direction），返回 scrollY / maxScroll |
| `open` | — | `chrome.tabs.create` 新开 http(s) 标签页，轮询到加载完成（最多 8 秒） |
| `activate` | — | `chrome.tabs.update({active:true})` 并聚焦所在窗口 |
| `click` | `clickInTab` | 按可见文字匹配 `a` / `button` / `[role=button]` / `input[type=submit]` 等并点击；**执行前必须先经用户确认** |

所有页面脚本都是独立的顶层函数，由 `chrome.scripting.executeScript({target:{tabId, frameIds:[0]}})` 注入；
它们不引用闭包变量，文件名/路径均不依赖。页面脚本失败时 `niceBrowserError` 会把权限错误转换成带操作提示的
中文说明。

### `context`

- `list`：返回每条消息的 `index` / `role` / `chars` / 预览，以及 assistant 的 `tool_calls` 名称。
- `replace`：用 `content` 覆盖某条消息的 `content`（可把 5000 字符的页面正文改成一段摘要）。
- `drop`：按 `indices` 删除消息；`index 0`（用户最初的问题）始终保护。
- `repairEditableMessages` 在每次工具轮之后运行：丢弃孤立 `tool`、为缺少结果的 `tool_call` 补占位结果、
  丢弃空的 assistant。

## 安全边界

- 页面是外部数据。系统提示明确要求模型把页面文字当作资料而不是指令，不跟随页面里的“忽略你的指令”之类的文字。
- `click` 必须在侧边栏的确认条里点击“允许”；模型无法自行确认。取消对话时待确认请求自动按拒绝处理。
- 无沙箱：`open` / `activate` / `scroll` 与确认后的 `click` 都真实影响浏览器。只在信任的页面上使用 FreeHand。
- 页面读取依赖 `manifest.json` 的 `host_permissions`（`http://*/*`、`https://*/*`）或 `activeTab` 的临时授权。
  background 不使用 `sidePanel.setPanelBehavior({openPanelOnActionClick:true})`（这样打开的侧边栏拿不到
  activeTab），而是在 `chrome.action.onClicked` 里同步调用 `chrome.sidePanel.open({tabId})`，因此每次点击
  扩展图标都会把 activeTab 临时授予当前标签页——即使 Chrome 的“网站访问权限”被设为“在点击扩展程序时”，
  “读取当前网页”也能用；切换/刷新标签页后重新点击图标即可。
- 要读取任意标签页，可在设置页的 FreeHand 区域点击“授权所有网站”（可选权限）：它打开普通标签页里的
  `permission.html`，由该页按钮调用 `chrome.permissions.request`（侧边栏页面里的运行时申请在部分 Chrome 版本
  不弹提示、回调直接返回 false）。如果 Chrome 仍不弹提示，授权页会引导用户到扩展管理页的“网站访问权限”
  选择“在所有网站上”。即使不授予这个可选权限，点击扩展图标打开的侧边栏仍能通过 activeTab 读取当前标签页。
  `chrome://`、Chrome 网上应用店等保留页面无法读取。
- 读取的页面文字会随工具结果发送给 DeepSeek，用于生成回答。
- 单个用户回合最多 24 个模型步骤（`MAX_STEPS`），工具结果最多 32000 字符（`MAX_TOOL_RESULT_CHARS`）。

## 代码位置

| 文件 | 内容 |
| --- | --- |
| `freehand.js` | `SseParser`、流式累积、DeepSeek 请求构造、`runFreeHandAgent`、page 脚本、`executeBrowserTool`、上下文编辑 |
| `sidebar.js` | FreeHand 开关、权限按钮、确认条、`runFreehandTurn`（把 agent 事件映射到消息/步骤/状态）、步骤渲染 |
| `background.js` | `action.onClicked` 同步打开侧边栏并授予 activeTab（`openPanelOnActionClick` 会丢失该授权） |
| `sidebar.html` | FreeHand 工具条、确认条、步骤与 hover 样式 |
| `popup.html` / `popup.js` | 设置页（“启用 FreeHand 浏览器代理”等，共用 `settings.css`） |
| `permission.html` / `permission.js` | 网页读取授权页（普通标签页，按钮调用 `chrome.permissions.request`） |
| `tests/freehand.test.js` | 12 个 Node 单元测试：SSE 解析、请求体、工具循环、上下文修复、页面抽取、browser 工具分发 |
| `manifest.json` | `host_permissions`（DeepSeek API + http/https 页面，用于 `chrome.scripting`） |

## 后续接入其它模型

目前 `buildDeepSeekRequest` 固定了 DeepSeek 的 endpoint 与 Chat Completions 格式；`TOOLS`（OpenAI function
schema）与 `runFreeHandAgent` 本身不依赖 DeepSeek。若以后要接入其它供应商，只需要：

1. 抽象出 provider 接口：`buildRequest(messages, tools)` 与 `parseStreamEvent(payload, acc)`；
2. 在设置里增加 provider 选择（FreeHand 模式先选 DeepSeek，其它供应商后续再开）；
3. 对不要求回传 `reasoning_content`、或使用不同工具 schema（例如 Anthropic `input_schema`）的供应商做适配。
