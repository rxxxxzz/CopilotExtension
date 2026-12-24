# WebCopilot · BIGPICTURE

> 一句话：一个**无构建步骤、无第三方依赖**的 Chrome Side Panel 扩展，用 DeepSeek 做聊天与联网搜索，
> 并用一个浏览器原生的 **FreeHand 风格 agent loop** 让模型自主读取、查找、滚动、打开和（经确认后）点击网页。

- 当前版本：`v1.4.0`
- 运行环境：Chrome 114+ / Manifest V3 / Chrome Side Panel
- 模型接口：DeepSeek（普通聊天可选 OpenAI 兼容或 Anthropic 兼容协议；FreeHand 固定 OpenAI 兼容 Chat Completions）
- 权限模型：`activeTab` 临时授权 + `host_permissions`（http/https）持久授权 + 安装必需的 `debugger` 权限 + 可选的网站读取授权

---

## 1. 产品大图

WebCopilot 有两种对话模式，共用同一个侧边栏、对话存储和消息渲染：

| | 普通 Chat | FreeHand 浏览器代理 |
| --- | --- | --- |
| 形态 | 一问一答 / 流式文本 | 一个回合内「模型 → 工具 → 模型」循环 |
| 模型接口 | OpenAI 兼容 或 Anthropic 兼容 | 仅 DeepSeek Chat Completions |
| 联网搜索 | Anthropic 协议下可开 `web_search` 服务端工具 | 无（可用 `browser open` 打开网页自行阅读） |
| 工具 | 无 | `browser`（DOM + ARIA snapshot/act；含通用 `cdp` 可信输入） + `context`（上下文管理） |
| 结束条件 | 收到流结束 | 模型返回不带 `tool_calls` 的文本回复（或达到 24 步上限） |
| 额外能力 | — | 自动读取当前网页、标签页列表、选中文本、查找、链接、滚动、打开/切换/点击 |

用户旅程：

```
点击扩展图标
  └─ background.action.onClicked → 授予 activeTab → sidePanel.open({tabId})
        └─ 侧边栏（当前窗口、当前 tab）
              ├─ 输入 → sendMessage()
              │     ├─ 普通 Chat：buildApiRequest → DeepSeek SSE → 渲染
              │     └─ FreeHand：runFreeHandAgent → tool_calls → 工具结果 → 再请求
              └─ 设置：popup.html（模型/协议/API Key/FreeHand 开关/可选权限）
```

---

## 2. 系统架构

```
┌──────────────────────────── Chrome 窗口 ─────────────────────────────┐
│                                                                      │
│  当前网页（http/https）                                                │
│     ▲  chrome.scripting.executeScript（main frame, isolated world）   │
│     │  read / selection / find / links / scroll / click               │
│     ▲  chrome.debugger（安装必需）→ 通用 CDP / 可信输入                  │
│     │                                                                 │
│  Side Panel  chrome-extension://…/sidebar.html                        │
│    ├─ sidebar.js    会话 UI、普通 Chat 流、FreeHand 回合、步骤渲染      │
│    ├─ freehand.js   FreeHand harness（SSE、工具循环、上下文修复、page 脚本）│
│    ├─ markdown.js   自研 XSS-safe Markdown 渲染                       │
│    └─  ⇅ chrome.storage.local（chats / currentChatId / tabId / …）    │
│        ⇅ chrome.storage.sync （API Key / 协议 / 模型 / FreeHand 开关）  │
│                                                                      │
│  设置页 popup.html + popup.js  ◀── 选项弹窗 / 首次配置 popup ───────────│
│    └─  ⇅ chrome.storage.sync                                          │
│                                                                      │
│  权限页 permission.html + permission.js  （普通标签页）                │
│    └─  chrome.permissions.request(origins)                             │
│                                                                      │
│  Service Worker background.js                                         │
│    ├─ action.onClicked → sidePanel.open({tabId})（同时拿到 activeTab）  │
│    ├─ commands: 打开侧边栏 / 翻译选中文本                               │
│    ├─ contextMenus: “翻译选中文本”                                     │
│    └─ storage.onChanged → 同步 action popup / 图标行为                  │
└──────────────────────────────┬───────────────────────────────────────┘
                               │ HTTPS（仅 api.deepseek.com）
             ┌─────────────────┴──────────────────┐
             │ /v1/chat/completions（普通 + FreeHand）│
             │ /anthropic/v1/messages（可选联网搜索）  │
             └────────────────────────────────────┘
```

前端“技术与约束”：

- 全部是**普通经典脚本**，没有 bundler / npm / 第三方运行时依赖；`sidebar.html` 以顺序 `<script>` 加载
  `markdown.js → freehand.js → sidebar.js`，共享全局词法环境。
- MV3 CSP：`script-src 'self'`；页面脚本通过 `chrome.scripting.executeScript({func})` 注入，`func` 必须是**自包含函数**
  （不能引用闭包变量）。
- 样式：`settings.css` 是设置页/权限页共享设计系统；侧边栏样式内联在 `sidebar.html`，并有一小段由 JS 动态注入。
- 主题：全部 CSS 变量 + `prefers-color-scheme` 自动切换。

---

## 3. FreeHand 是什么、我们移植了什么

上游 [microsoft/FreeHand](https://github.com/microsoft/FreeHand) 的核心是“把决定权交给模型”：

| FreeHand 上游 | WebCopilot |
| --- | --- |
| 一个循环：发给模型 → 执行工具 → 追加结果 → 再发给模型 | `freehand.js` 的 `runFreeHandAgent` |
| 一个环境工具 `bash` | 一个环境工具 `browser` |
| 可编辑的 `transcript.json` | `context` 工具（`list` / `replace` / `drop`，自动修复 tool 配对） |
| 每轮追加“轮次 · 上下文大小 · tokens · 耗时” | `[freehand] turn N · context … chars · tokens … · elapsed …s` |
| 模型不调用工具 = 结束 | 模型返回不带 `tool_calls` 的文本回复 = 结束 |
| 多模型供应商 | 目前只有 DeepSeek（`buildDeepSeekRequest`） |

> 这是**浏览器原生的重新实现**，不启动本地 FreeHand Python 进程，也不依赖 `freehand web` 服务。

### 3.1 一个 FreeHand 回合

```
用户消息（messages 中的历史 user/assistant 文本）
   │
   ▼
prepareConversation：合并连续同角色、丢掉空内容
   │
   ▼  step = 1 … 24
POST https://api.deepseek.com/v1/chat/completions
 { model, messages: [system, ...editable], tools: [browser, context],
   tool_choice: 'auto', stream: true, stream_options: { include_usage: true } }
   │
   ▼ SSE 解析（SseParser + applyCompletionChunk）
   ├─ delta.content           → onText → UI 消息气泡（累加到本回合完整文本）
   ├─ delta.reasoning_content → onReasoning → “DeepSeek 正在思考…”
   ├─ delta.tool_calls[index] → 累积 id / function.name / function.arguments
   └─ finish_reason / usage    → 统计
   │
   ├─ 没有 tool_calls ──► 返回 { content, turns, usage, finishReason }
   │
   └─ 有 tool_calls
        ├─ editable.push({ role:'assistant', content, tool_calls, reasoning_content })
        ├─ 依次执行：browser(args)｜context(args)；其余 → 错误结果给模型
        ├─ editable.push({ role:'tool', tool_call_id, content: clamp(output, 32000) })
        ├─ editable = repairEditableMessages(editable)   // 修复 tool_calls ↔ tool 配对
        ├─ editable.push({ role:'user', content:'[freehand] turn …' })
        └─ 下一轮
```

细节：

- 工具参数必须是 JSON 对象；解析失败会把错误作为 tool 结果交给模型自己纠正。
- DeepSeek 思考模型要求把 `reasoning_content` 传回下一轮；assistant(tool_calls) 上始终带该字段（空串也可）。
- 单个回合默认最多 `MAX_STEPS = 24` 步（设置页的“单个回合最大步数”写入
  `chrome.storage.sync.freehandMaxSteps`，1–1000，侧边栏作为 `maxSteps` 传给 `runFreeHandAgent`）；
  工具输出最多 `MAX_TOOL_RESULT_CHARS = 32000` 字符。
- `AbortSignal` 全链路传递；“取消对话”会中止 fetch/流读取/确认条等待。
- 中间 assistant(tool_calls)/tool 消息只存在于本次 `runFreeHandAgent` 调用内部；存储只保留最终文本、
  步骤摘要（`message.freehandSteps`）和用量（`message.freehandUsage`），避免对话存储无限膨胀。

### 3.2 工具

**`browser`**（`freehand.js` → `executeBrowserTool`）

| action | 注入的页面脚本 | 作用 |
| --- | --- | --- |
| `snapshot` | `snapshotInTab` | 默认语义交互第一步：DOM + ARIA 控件树（open shadow root 也遍历），每项 `e1…` ref；含 role/name/value/state/options；`maxElements` 默认 120、最大 300；密码值打码 |
| `act` | `actOnRefInTab` | 用最近一次 snapshot 的 ref 操作：`click` / `fill` / `select` / `press` / `focus` / `hover` / `scroll`（click/fill/select/press 默认需确认，可一键允许本轮或开启 Auto-Approve）；`fill/select/press` 用 `value`；DOM 事件 `isTrusted=false` |
| `read` | `extractPageInTab` | 标题、URL、描述、语言、`article`/`main` 正文（≥200 字符则取最长者，否则 body）、选中文本、可选链接；`maxChars` 默认 12000，最大 30000 |
| `tabs` | — | `chrome.tabs.query({})`，active 优先；返回 tabId / 标题 / URL |
| `selection` | `selectionInTab` | `window.getSelection()`，最长 12000 字符 |
| `find` | `findInTab` | `body.innerText` 不区分大小写查找，最多 8 条前后 120 字符片段 |
| `links` | `collectLinksInTab` | 去重后的 http(s) 链接，最多 60 条 |
| `scroll` | `scrollTabInTab` | down / up / top / bottom，默认 0.9 屏；返回 scrollY / maxScroll |
| `open` | — | 新标签页打开 http(s) URL，并轮询到 `status === 'complete'`（最多 8 秒） |
| `activate` | — | `chrome.tabs.update({active:true})` 并聚焦窗口 |
| `click` | `clickInTab` | 按可见文字匹配 `a` / `button` / `[role=button]` / `input[type=submit]` 等；**必须先经侧边栏确认条允许** |
| `cdp` | —（`chrome.debugger`） | 安装必需的 `debugger` 权限下的通用可信输入：按顺序执行一组 CDP 步骤（`{method, params}` / `{waitForEvent, timeoutMs}`，事件字段用 `{"$event":"data"}` 引用）。如真实拖拽、原生 DnD、`Runtime.evaluate`；**默认每次调用前确认，可一键允许本轮或开启 Auto-Approve**；侧栏按钮一键开关 |

`snapshot` / `act` 是不需要额外权限的**默认交互路径**：ref 存在页面 isolated world 的
`globalThis.__webcopilotDomState`，只对最近一次 snapshot 有效（导航后失效）；控件名按
ARIA-labelledby / aria-label / labels / 内容 / placeholder 近似计算。`act` 的 click/fill/select/press
会先读 ref 的 role/name 放进确认条。它覆盖普通表单与按钮，但 closed shadow root、跨源 iframe、canvas、
原生 DnD、文件拖入、IME 等仍需升级到 `cdp` 或由用户接管。

`cdp` 是“Less is More”的逃生通道：不定义专用 `drag` tool，只给模型一个通用 CDP 原语，让它自己写
`Input.dispatchMouseEvent` 序列或 `Input.setInterceptDrags` / `Input.dispatchDragEvent`。每次调用临时
attach 该 tab，按序 `sendCommand`，`finally` detach；事件监听覆盖整批命令，避免 `mousePressed` 后
`dragIntercepted` 早到丢失。与 `chrome.scripting` 里 `dispatchEvent` 不同，这些是 `isTrusted` 的真实输入。

**`context`**（在 `runFreeHandAgent` 内部就地修改本轮 `editable`）

- `list`：返回每条消息的 index / role / chars / 预览 / tool_calls 名字。
- `replace`：就地覆盖某条消息的 `content`（把 5000 字页面正文改成摘要）。
- `drop`：按 indices 删除；index 0（用户最初请求）始终受保护。
- `repairEditableMessages`：每次编辑后丢弃孤立 `tool`、为缺少结果的 `tool_call` 补占位、丢弃空 assistant。
- 它是 FreeHand “模型控制自己的上下文” 思想的浏览器等价物。

---

## 4. 页面访问与权限（最容易踩坑的部分）

目标：在**不要求用户提前配置**的情况下，FreeHand 能读取当前网页。

1. **`manifest.json` 的 `host_permissions`**
   `https://api.deepseek.com/*`、`http://*/*`、`https://*/*`（用于 `chrome.scripting`）。
   Chrome 可以在安装/重新加载时直接授予；用户也可以在扩展管理页把网站访问权限收回。
2. **`activeTab` 保底路径（关键）**
   `background.js` **不使用** `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })`——
   用那种方式打开的侧边栏不会拿到 `activeTab`。改为：

   ```js
   chrome.action.onClicked.addListener((tab) => {
     if (!tab?.id) return;
     openSidebar(tab.id); // 同步调用 chrome.sidePanel.open({ tabId })
   });
   ```

   这样每次点击扩展图标打开侧边栏的同时，Chrome 会把 `activeTab` 临时授予当前标签页。
   即使“网站访问权限”是“在点击扩展程序时”，`browser read` 仍可读取当前页面。
   **切换 / 刷新标签页后 activeTab 失效，重新点一下扩展图标即可。**
3. **可选的所有网站持久授权**
   `permission.html` / `permission.js`（普通标签页）里点击“允许访问所有网站”调用
   `chrome.permissions.request({ origins: ['http://*/*','https://*/*'] })`。
   侧边栏里的运行时申请在部分 Chrome 版本会直接回调 `false` 而不弹提示，所以授权入口从侧边栏移到了
   设置页和独立标签页。若 Chrome 仍不弹提示，页面给出到 `chrome://extensions/?id=…` 的入口并说明选
   “网站访问权限 → 在所有网站上”。
4. 设置页（`popup.js`）会用 `chrome.permissions.contains` 展示该可选权限状态，并监听 onAdded/onRemoved。
5. **可信输入 `debugger`：安装必需权限 + 一键开关**
   Chrome 不允许把 `debugger` 列为 `optional_permissions`（会报 “Permission 'debugger' cannot be listed
   as optional. This permission will be omitted.”），所以 [manifest.json](manifest.json) 把它放进
   `permissions`，加载/更新时需接受该权限。权限授予后，侧边栏 FreeHand 工具条的“可信输入”按钮只切换
   `chrome.storage.sync.freehandCdpEnabled`（默认关闭），不调用 `permissions.request`；`executeBrowserTool`
   通过 sidebar 传入的 `isCdpEnabled` hook 返回 `state:"denied"`，其余功能不受影响。打开时每次
   `browser cdp` 调用仍要过确认条（或点“一键允许”本轮放行 / 开启 Auto-Approve）；调试期间 Chrome 显示 “WebCopilot started debugging this browser”。
   标签页已有 DevTools 时 attach 失败，会转成友好错误。打开时 Chrome 的 `debugger` 授权已存在，不能
   用开关“撤销权限”；不想用时关掉开关或禁用扩展。
6. 限制：`chrome://`、Chrome 网上应用店、PDF 查看器等保留页面无法注入脚本，工具会返回带修复建议的错误。

---

## 5. 状态与存储

`chrome.storage.sync`（设置，跟账号走）：

| key | 说明 |
| --- | --- |
| `deepseekApiKey` | DeepSeek API Key（保存前会发一次 `max_tokens:1` 的验证请求） |
| `apiProtocol` | `openai` / `anthropic`（普通 Chat 用） |
| `apiModel` | `deepseek-chat` / `deepseek-flash` / `deepseek-reasoner` / `deepseek-v4-pro` |
| `webSearchEnabled` | Anthropic 协议的服务端 web_search 开关 |
| `freehandEnabled` | FreeHand 模式开关（侧边栏开关和设置页共用） |
| `freehandMaxSteps` | 单个用户回合的模型步数上限（默认 24，设置页可调 1–1000） |

`chrome.storage.local`（本机）：

| key | 说明 |
| --- | --- |
| `chats` | `[{ id, title, messages, createdAt, lastUpdate }]` |
| `currentChatId` | 当前会话 |
| `tabId` | 哪个标签页的侧边栏在用这个 currentChatId |
| `sidebarCollapsed` | 会话列表折叠状态 |
| `pendingTranslate` | 右键/快捷键翻译的待消费文本 |
| `cancelledChat` | 取消信号的跨 context 传递 |

消息对象：

```js
{
  type: 'user' | 'assistant' | 'error',
  content: '…',
  timestamp: 1730000000000,
  status: { type: 'info'|'success'|'warning'|'error', text, loadingStartTime } | null,
  freehandSteps: [{ id, tool, action, label, detail, state, summary, durationMs, startedAt }],
  freehandUsage: { promptTokens, completionTokens, totalTokens, cachedTokens, reasoningTokens, turns }
}
```

- 消息渲染缓存 `WeakMap<message, {content, html}>` + 分批 rAF 渲染，长会话切换不阻塞。
- 会话通过 storage.onChanged 跨标签页同步；`cancelledChat` 让任一窗口的“取消对话”能中止另一窗口的流。

---

## 6. 文件地图

| 文件 | 行数量级 | 职责 |
| --- | --- | --- |
| `manifest.json` | 61 | MV3 配置、权限（含必需 `debugger`）、side_panel、options_ui、commands |
| `background.js` | 150 | action 点击 → activeTab + sidePanel；command 快捷键；右键翻译；storage 同步 action popup |
| `sidebar.html` | 705 | 侧边栏骨架、FreeHand 工具条/确认条（含一键允许、Auto-Approve 开关）、消息/Markdown 样式 |
| `sidebar.js` | 1585 | 会话管理、普通 Chat SSE/重试、FreeHand UI（可信输入开关 + 本轮一键允许 + Auto-Approve 持久开关）、集成（`runFreehandTurn`）、步骤渲染 |
| `freehand.js` | 2182 | FreeHand 核心：SSE 解析、DeepSeek 请求、agent 循环、context 工具、snapshot/act、页面脚本、browser 工具、CDP 桥 |
| `markdown.js` | 350 | 自研 Markdown→HTML，XSS 转义优先 |
| `popup.html` / `popup.js` | 105 / 247 | 设置页：“模型与密钥”“FreeHand 浏览器代理”两张卡片（含 Auto-Approve 复选框） |
| `permission.html` / `permission.js` | 97 / 75 | 可选的所有网站读取权限页 |
| `settings.css` | 462 | 设置页 / 权限页共用设计系统（明暗主题变量） |
| `tests/freehand.test.js` | 689 | 18 个 Node 单元测试 |
| `docs/freehand.md` | 228 | FreeHand 设计细节（数据流、snapshot/act、CDP 可信输入、安全、后续供应商） |
| `THIRD_PARTY_NOTICES.md` | 30 | FreeHand MIT 归属 |

---

## 7. 关键设计取舍

- **零依赖 / 零构建**：扩展加载目录即工作目录；改完 `chrome://extensions` 点刷新即可。
- **FreeHand 哲学，不是 FreeHand 进程**：一个循环、一个环境工具、模型管理上下文、每轮用量；工具从 bash 换成
  浏览器动作。好处是装好扩展即可用，不需要 Python / CLI / 本地端口。
- **模型接口先只做 DeepSeek**：`buildDeepSeekRequest` 固定 endpoint 与 Chat Completions 格式；`TOOLS` 和
  `runFreeHandAgent` 本身不依赖 DeepSeek，后续可抽 provider adapter。
- **安全边界**：
  - 网页内容是不可信数据，system prompt 明确要求只当资料、不当指令。
  - `browser click` 与 `act` 的 click/fill/select/press 默认必须在侧边栏内点“允许”或“一键允许”；模型不能自行确认；`act` 确认条展示 snapshot 的 role/name/ref/value。一键允许只在当前 FreeHand turn 内有效，下一轮重置。
  - 用户可显式开启持久的 **Auto-Approve** 模式（侧边栏“自动允许”/设置页复选框，`chrome.storage.sync.freehandAutoApprove`，默认关闭）：开启期间 click / act / cdp 确认请求自动放行，关闭后恢复逐次确认；开启时立即放行当前等待中的确认。
  - `browser cdp` 默认同样每次确认（可一键允许本轮 / Auto-Approve）；`debugger` 是安装必需权限，打开“可信输入”开关后可执行任意 CDP（含 `Runtime.evaluate`），只在信任页面使用。
  - `act` / `click` / `open` / `scroll` / `activate` / `cdp` 会真实影响浏览器，文档反复提示“只在信任页面上用”。
  - Markdown 渲染器先转义再做有限白名单（`safeUrl`）→ 防 XSS。
  - 页面读取 / 工具输出上限 + 单回合步数上限 + 取消信号。
- **权限最小化尝试**：`optional_host_permissions` 本来更小，但运行时 `permissions.request` 在一些 Chrome
  环境下不弹提示。最终采用 `host_permissions`（http/https）+ `activeTab` 保底 + 可选的独立授权页，
  保证“当前网页读取”不依赖授权弹窗。
- **debugger 不能 optional**：Chrome 会在加载时丢弃 `optional_permissions` 中的 `debugger`，因此它只能成为
  安装必需权限；运行时只保留一个 storage 开关。要避免安装时的该权限，只能走 Playwright/WebDriver sidecar。
- **通用原语优先（Less is More）**：可信输入不新增多个专用 tool，而是一个 `browser` action `cdp` +
  `commands` 数组。模型自己组合 press / moves / release、事件等待和 `$event` 引用；未来可据此继续删减
  固定的便利 action，回到 FreeHand “一个环境工具”的原教旨。
- **一次性上下文**：工具调用中间消息不持久化，只保留最终回答/步骤/用量；避免 storage 爆炸，也让下一轮
  对话从干净的 user/assistant 历史开始。

---

## 8. 质量与验证

- 单元测试（Node 18+，用全局 `Response`）：`node --test tests/freehand.test.js` → **18/18 通过**
  - SSE 解析 / 任意切块、content+reasoning+tool_calls 累积、usage
  - DeepSeek 请求体、认证、stream_options、两工具 schema
  - agent 循环两轮：工具结果进入第二次请求、`reasoning_content` 回传、turn note、usage 累加
  - `context` list/replace/drop、`repairEditableMessages` 配对修复
  - HTTP 401 错误、AbortSignal
  - `extractPageInTab` 页面抽取（fake DOM）
  - `executeBrowserTool` 分发、权限错误转换、click 需审批
  - `snapshot` / `act` 分发、mutating op 需审批、ref 信息（role/name）进入确认条、未知 op 拒绝
  - manifest 的 `debugger` 必须位于 `permissions`（不可放 `optional_permissions`）、用户开关关闭时拒绝 CDP
  - `browser cdp`：必需权限检查、用户开关与确认、批量 CDP 命令顺序、`waitForEvent` 事件缓冲与 `$event` 引用、attach/detach 清理
- 手动 / 自动化 E2E（headless Chrome 159 + CDP）：
  - 加载扩展 → 真实 `chrome.scripting` 读取本地测试页 → 工具结果进入第二次 DeepSeek 请求 → 最终答案/步骤 UI → 点击确认条
  - **无页面 host 权限的副本**：`Extensions.triggerAction` 触发 action.onClicked → `activeTab` 授予 →
    `chrome.scripting.executeScript` 成功读取页面（验证 activeTab 保底路径）
  - 设置页 / 权限页明暗主题截图检查，设置页内容在 720px 宽弹窗内完整显示（无滚动）
  - **CDP 可信输入 E2E（Chrome 159 headless）**：
    `browser cdp` 发送 5 步 `Input.dispatchMouseEvent` 序列，本地测试页收到 10 个
    `isTrusted === true` 的 pointer/mouse 事件、0 个合成事件；原生 DnD 用
    `Input.setInterceptDrags` → `mousePressed` → 带 `button/buttons` 的 `mouseMoved` →
    `waitForEvent: Input.dragIntercepted`（`$event` 引用 data）→ `Input.dispatchDragEvent` 成功触发
    `dragstart → dragenter → dragover → drop`。该轮 E2E 的临时副本把 `debugger` 放进 `permissions`；
    现在正式 manifest 也采用同样的必需权限。
  - **DOM + ARIA snapshot/act E2E（Chrome 159 headless，原 manifest）**：12 个控件的本地页面
    （含 label、aria-label、自定义 role、range、password、隐藏控件、open shadow root）生成 e1…e12；
    fill（native value setter；contenteditable）/ select / click / hover / press 均成功；
    password 值不出现在 snapshot；`maxElements:3` 截断并显示 `N more controls`；snapshot 后导航旧 ref 失效。
  - **确认条“一键允许” E2E**：真实 sidebar 页面点击“一键允许”会 resolve 当前请求、触发本轮自动放行回调并隐藏确认条；
    点击“拒绝”不会触发放行回调。
  - **Auto-Approve E2E（headless Chrome 159 + CDP）**：侧边栏默认关闭；点击“自动允许”后按钮状态与
    `chrome.storage.sync.freehandAutoApprove` 同步，连续两次 click/act/cdp 确认请求均不显示确认条且返回允许；
    从存储开启/关闭会实时更新按钮；关闭后重新弹出确认条；有待确认请求时开启会立即放行；
    设置页在 720×600 视口内完整显示（586px 内容高度）。
- 注意：这些 E2E 的 DeepSeek 响应是用 mock 的 SSE 在页面里替换 `window.fetch` 得到的（未消耗真实 API Key）。

---

## 9. 已知限制 / 下一步

**限制**

- FreeHand 只支持 DeepSeek Chat Completions；不支持 Anthropic 协议的 FreeHand、不支持其它供应商。
- 没有视觉能力（不能截图/看图片）；snapshot/act 覆盖主文档 + open shadow root，closed shadow root、跨源 iframe、虚拟列表未渲染项、无 role/语义的自定义控件可能漏掉；原生 DnD / Canvas / 文件 / IME 需升级到 `debugger` 权限的 `cdp`（或用户接管）。
- `activeTab` 只覆盖当前标签页；切换/刷新后要重新点击扩展图标。可选“所有网站”授权可能因 Chrome 提示问题需要
  手动在扩展管理页设置。
- 页面抽取是启发式（`article` / `main` / body + innerText），不保证像 Readability 一样干净。
- 普通 Chat 的重试逻辑（保活/重试 100 次）与 FreeHand 回合（无重试）是两套流处理，有统一空间。
- Chrome 不允许 `debugger` 作为可选权限：要保留扩展形态并支持可信输入，只能在安装时要求 `debugger`；不接受该权限的替代方案是 sidecar 浏览器。

**下一步候选**

1. Provider 抽象：`buildRequest(messages, tools)` + `parseStreamEvent(payload, acc)`，接入更多模型。
2. 以 snapshot/act 为默认主路径，评估并删减旧的固定便利 action；保留 cdp 作为可信升级通道，再考虑截图/视觉。
3. FreeHand 回合失败自动重试 / 续写；长度上限时自动续接。
4. 页面读取的 Readability 式正文提取与章节分块。
5. 把 FreeHand 中间步骤折叠/展开、token 用量历史、成本估算做成 UI。
6. 上下文压缩：跨回合保留摘要（而不仅是本回合的 `context` 工具）。
7. 把 side panel 与 background 的 `currentChatId/tabId` 一致性再收敛（跨窗口多实例）。

---

## 10. 版本

- `v1.4.0`（本次）：FreeHand 浏览器代理（`freehand.js`、browser/context 工具、步骤 UI）、设置页重做、
  权限页与 activeTab/权限修复、BIGPICTURE 文档、12 个单测。
- `v1.3.0`：Chrome 原生侧边栏、Anthropic 协议 + web_search、Markdown 渲染器、会话切换性能修复。
- 更早：多会话、翻译快捷键、重试、状态等（见 `git log`）。
