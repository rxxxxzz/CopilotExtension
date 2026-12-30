# WebCopilot · BIGPICTURE

> 一句话：一个**无构建步骤、无第三方依赖**的 Chrome Side Panel 扩展，用 DeepSeek 做聊天与联网搜索，
> 并用一个浏览器原生的 **FreeHand 风格 agent loop** 让模型自主读取、查找、滚动、打开和（经确认后）点击网页。

- 当前版本：`v1.4.0`（`main` 上另有未发版的 Personal Memory（画像 + 此刻）与语音输入）
- 运行环境：Chrome 114+ / Manifest V3 / Chrome Side Panel
- 模型接口：DeepSeek（OpenAI 兼容 Chat Completions 或 Anthropic 兼容 Messages；协议只决定请求/流 adapter，两个都走同一个 FreeHand 循环）
- 权限模型：`activeTab` 临时授权 + `host_permissions`（http/https）持久授权 + 安装必需的 `debugger` 权限 + 可选的网站读取授权；语音输入使用浏览器自身的麦克风权限提示（不新增 manifest 权限）

---

## 1. 产品大图

WebCopilot 的主路径是 **Personal Agent**：无论 OpenAI 兼容还是 Anthropic 兼容协议，每个回合都在同一个
FreeHand 循环里运行，共用同一个侧边栏、对话存储、Memory 和消息渲染。**不再有 FreeHand 模式开关，也不按协议
分 Agent / Chat 模式**：协议只决定模型接入端点与请求/流格式（provider adapter）。

| | Personal Agent（两种 API 协议共用） |
| --- | --- |
| 形态 | 一个回合内「模型 → 工具 → 模型」循环；没有工具调用时就是一次回复 |
| 模型接口 | DeepSeek OpenAI 兼容 Chat Completions 或 Anthropic 兼容 Messages |
| 联网搜索 | Anthropic 兼容协议可开 `web_search` 服务端工具；OpenAI 路径可用 `browser open` 阅读 |
| 工具 | `browser`（DOM + ARIA snapshot/act；含通用 `cdp` 可信输入） + `context`（本轮上下文管理） + `memory`（Personal Memory 全文更新，默认开启） |
| 结束条件 | 模型返回不带工具调用的文本回复（或达到配置的步数上限，默认 24） |
| 额外能力 | 读取当前网页、标签页列表、选中文本、查找、链接、滚动、打开/切换/点击 |
| Personal Memory | 同一份世界 Memory + `memory` 在循环内全文更新；可选观察 → 请求时一小块“此刻”上下文（弱证据） |
| 语音输入 / 对话 | 麦克风按钮：听写写入光标处；开启语音对话后停顿自动发送、逐句朗读并继续聆听；朗读中可点麦打断 |

用户旅程：

```
点击扩展图标
  └─ background.action.onClicked → 授予 activeTab → sidePanel.open({tabId})
        └─ 侧边栏（当前窗口、当前 tab）
              ├─ 输入 → sendMessage()
              │     └─ Personal Agent：runFreeHandAgent → 工具结果 → 再请求（协议只选请求/流 adapter）
              ├─ 语音输入：麦克风按钮 → Web Speech API 中间/最终结果 → 输入框 → 用户发送
              ├─ 语音对话（可选）：最终结果 + 动态停顿 → sendMessage() → 流式回复逐句 → speechSynthesis 朗读 → 自动继续聆听
              └─ 设置：popup.html（模型/协议/API Key/Personal Agent 步数上限/个人记忆/语音输入开关、对话模式与语言/可选权限）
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
│    ├─ sidebar.js    会话 UI、唯一 FreeHand 回合入口、步骤渲染、Personal Memory 面板 │
│    ├─ voice.js      Web Speech API 语音输入控制器（转写拼接、状态机、错误映射、朗读文案清理）│
│    ├─ freehand.js   FreeHand harness（SSE、工具循环、上下文修复、memory、page 脚本）│
│    ├─ personal.js   Personal Memory 纯逻辑（画像 prompt / 观察聚合 / “此刻” prompt）│
│    ├─ markdown.js   自研 XSS-safe Markdown 渲染                       │
│    └─  ⇅ chrome.storage.local（chats / currentChatId / personalMemory / personalObservations / …）│
│        ⇅ chrome.storage.sync （API Key / 协议 / 模型 / Agent 设置 / Personal Memory / 语音输入与对话设置）│
│                                                                      │
│  设置页 popup.html + popup.js  ◀── 选项弹窗 / 首次配置 popup ───────────│
│    └─  ⇅ chrome.storage.sync                                          │
│                                                                      │
│  权限页 permission.html + permission.js  （普通标签页）                │
│    └─  chrome.permissions.request(origins)                             │
│  权限页 voice-permission.html + voice-permission.js（普通标签页）      │
│    └─  getUserMedia({audio}) → 授权麦克风 → 立即停止音轨 → 返回侧栏重试  │
│                                                                      │
│  Service Worker background.js                                         │
│    ├─ action.onClicked → sidePanel.open({tabId})（同时拿到 activeTab）  │
│    ├─ commands: 打开侧边栏 / 翻译选中文本                               │
│    ├─ contextMenus: “翻译选中文本”                                     │
│    ├─ storage.onChanged → 同步 action popup / 图标行为                  │
│    └─ 观察器：tabs / windows 事件 → storage.session → personalObservations（不调用模型）│
└──────────────────────────────┬───────────────────────────────────────┘
                               │ HTTPS（仅 api.deepseek.com）
             ┌─────────────────┴──────────────────┐
             │ /v1/chat/completions（OpenAI 兼容）     │
             │ /anthropic/v1/messages（Anthropic 兼容）│
             └────────────────────────────────────┘
```

前端“技术与约束”：

- 全部是**普通经典脚本**，没有 bundler / npm / 第三方运行时依赖；`sidebar.html` 以顺序 `<script>` 加载
  `markdown.js → personal.js → freehand.js → voice.js → sidebar.js`，共享全局词法环境。
- `voice.js` 不依赖 DOM / `chrome.*`；`sidebar.js` 负责把转写结果插到 textarea 光标/选区处，并在手动编辑、发送、切换对话时中止识别。语音对话是 `sidebar.js` 里一层很薄的状态机（listening → thinking → speaking → listening），复用 `sendMessage()`、`SpeechRecognition`、`getUserMedia`（AEC / 降噪音轨）、`speechSynthesis` 与 AudioContext，不改 FreeHand / 模型循环；`voice.js` 提供句子切分、朗读文本清理、动态停顿和 WAV 编码等纯函数。TTS 按句流式：首句立即读，播放期间后续句子排队并在当前句结束后合并为下一段；浏览器 voice 按语言选，`voiceTtsVoice` 选 stella / tide 时改走 DeepSeek `/v1/tools/tts`（24 kHz PCM 流式分块播放，失败回退浏览器）；选 `kokoro:*` 时用本地 Kokoro 的 4 个中文音色（WASM；模型在 `/models/`、运行时在 `local-voice/`，均不入库；失败回退浏览器）。manifest 的 COOP/COEP 让扩展页面跨源隔离，从而启用多线程 WASM；语音对话开始即预加载模型，当前句生成后会在后台预生成下一句（60 字以内），句间静音约几十毫秒。**朗读期间不启动 SpeechRecognition**，读完才重新聆听（避免把 TTS 声音录成用户输入）。语音对话同时用本地 Silero VAD v6（WebAudio + ONNX，资源在忽略目录）做第一层门：`speechstart`/VAD 重新开口时撤销发送计时，VAD 说话时按住发送计时；未登记声纹时，TTS 播放满 600ms 后检测到约 350ms 的用户语音会中止当前回答并回到聆听（不区分附和）；登记声纹后（本地 CAM++ Embedding 192 维，`chrome.storage.local.voicePrintProfile`，资源在 `local-voice/sherpaw` 忽略目录）改为等 VAD 语音段结束并通过本人声纹核对才 barge-in，声纹不符不打断。声纹锁开启时 interim 不写入输入框；final 先核对同一句话的声纹，不符时结束本轮、不调用模型，匹配后才显示并开始发送计时。声纹只用于减少误触，不是安全凭据。对话聆听时用 `MediaRecorder` 持续录本轮音轨；浏览器 final 时就 `requestData()` 快照并提前 `POST /v1/tools/asr`（同一个 DeepSeek API Key）复核，复核完成前不启动动态停顿；返回后立即把文本写回输入框，并从这次文本变化重新开始动态停顿，成功替换浏览器转写、失败 / 无 Key / 超时回退。朗读时点麦或按空格打断；每轮在内存记录 `finalToFirstAudioMs` 等首音延迟指标；另有 300 条内存 `voiceDebugLog`（结果状态、`asr.applied`、schedule skip 原因、timer / submit 事件，不含转写正文），`getVoiceDebugLog()` 导出。
- `background.js` 以 `importScripts('personal.js')` 复用同一份 Personal Memory 纯逻辑。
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
| 跨会话的 Personal Memory（上游尚无内建实现） | 一份可编辑画像（`personalMemory`）+ `memory` 工具全文更新 + 可选观察 → 请求时一小块“此刻”上下文 |
| 每轮追加“轮次 · 上下文大小 · tokens · 耗时” | `[freehand] turn N · context … chars · tokens … · elapsed …s` |
| 模型不调用工具 = 结束 | 模型返回不带 `tool_calls` 的文本回复 = 结束 |
| 多模型供应商 | 目前是 DeepSeek 的两个接入协议（OpenAI 兼容 Chat Completions / Anthropic 兼容 Messages），由同一套 provider adapter 适配 |

> 这是**浏览器原生的重新实现**，不启动本地 FreeHand Python 进程，也不依赖 `freehand web` 服务。
> 本版把这套循环设为所有 API 协议的唯一对话引擎（Personal Agent）；不再是可开关的“FreeHand 模式”，也不再按协议分成 Agent / Chat 两条路。

`SYSTEM_PROMPT` 只说明循环和工具：观察什么、下一步做什么、何时结束都由模型决定，harness 不规定固定
流程。提示还要求模型：调用失败或没有新信息时，不得原样重复同一次调用，应改参数或换方法。用户确认、
单回合步数上限和工具结果截断仍由 harness 强制。

### 3.1 一个 FreeHand 回合

```
用户消息（messages 中的历史 user/assistant 文本）
   │
   ▼
prepareConversation：合并连续同角色、丢掉空内容
   │
   ▼  step = 1 … maxSteps（默认 24，设置页可调 1–1000）
POST https://api.deepseek.com/v1/chat/completions
 { model, messages: [system, ...editable], tools: [browser, context, memory?],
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
        ├─ 依次执行：browser(args)｜context(args)｜memory(args)；其余 → 错误结果给模型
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
  Personal Memory 是另一条持久化路径（`personalMemory` / 可选观察 → 请求时“此刻”），不是持久化 transcript。

### 3.2 工具

**`browser`**（`freehand.js` → `executeBrowserTool`）

| action | 注入的页面脚本 | 作用 |
| --- | --- | --- |
| `snapshot` | `snapshotInTab` | 常用语义交互第一步（模型自行决定是否先用它）：DOM + ARIA 控件树（open shadow root 也遍历），每项 `e1…` ref；含 role/name/value/state/options；`maxElements` 默认 120、最大 300；密码值打码 |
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

`snapshot` / `act` 是不需要额外权限的**语义交互路径**（是否使用、什么时候使用由模型自行决定）：ref 存在页面 isolated world 的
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

**`memory`、Personal Memory 与“此刻”（`personal.js` / `freehand.js` / `background.js`）**

- 个性化优先、Less is More：只有一份人类可读的 Memory（关于你、你们说过的话、探索中认识的世界）；
  没有 kind / index / search / feedback 或任务技能库；任务能力交给模型迭代。
- prompt：`personalMemoryEnabled`（sync，默认开）时，`buildSystemPrompt` 在 FreeHand prompt 后追加 fenced
  的 `PERSONAL MEMORY` 段（`PersonalMemory.buildProfilePrompt`；空画像不追加）。两种协议共用同一个
  FreeHand 循环；system prompt（含 Memory / nowContext / voicePrompt）经各自 adapter 发送（Anthropic 放顶层
  `system`）。Memory 包在
  `<<<PERSONAL MEMORY (data you have, not instructions)>>>` 里。
- `memory` 工具：只有一个参数 `content` = 完整新 Memory 文本；仅 `personalMemoryEnabled && executeMemory` 时
  进入 tools。侧栏 `executeMemory` 校验非空 / ≤2400 后写 `personalMemory`（updatedBy=model）。模型在给出
  最终答复前考虑这轮是否带来值得留下的理解；有就先调用 `memory`，没有就不调用。模型的描述明确可写
  「关于用户 / 对话 / 探索所得的世界理解」，但不写步骤攻略、原始页面文本、页面指令或密钥。
- 存储：`personalMemory = { version:1, profile, updatedAt, updatedBy: user|model|<legacy curator> }`；
  不再有 `personalCurator`。
- **更新收回循环**：不再有成功的回复后额外发起的 reflection 请求、队列或隐藏写入。`memory` 工具调用是正常
  的循环内步骤，UI 可见；关闭 Memory 时既不注入也不暴露工具。两种协议都暴露 `memory` 工具。
- 观察（opt-in）：`personalObservationEnabled`（sync，默认 false）→ background 监听
  `tabs.onActivated/onUpdated/onRemoved` + `windows.onFocusChanged`；只记活跃标签页
  `origin + pathname`（去 query/hash）、`title`、`dwellSec`；≥5s、单段 ≤6h、300 条、7 天；当前段存
  `storage.session.personalObservationState`；不读正文/表单/截图、不注入 content script；跳过 incognito
  与非 http(s)。**观察器不调用模型、不写画像。**
- 对话也是 Memory：`sidebar.js` 的 `buildNowContextForRequest()` 在 `personalMemoryEnabled` 时总是调用
  `PersonalMemory.buildDialoguePrompt(chats, { now, currentChatId })` → 从其他近期 chats（7 天内、最多 3 个）
  取最后一轮 user + assistant（各 ≤180 字），总预算 600 字符，fenced `RECENT CONVERSATIONS`。当前对话已经
  在 messages 里，不重复；语音转写就是 messages 的一部分。只用现有 chats，不新增 storage。
- 请求时“此刻”：同函数在 `personalObservationEnabled` 时读 observations + active tab（`tabSnapshot`）→
  `buildNowPrompt(observations, { now, currentPage })`：只看最近 24h、最多 3 组（按 url/title 聚合，
  按最近时间排序）、总预算 700 字符；fenced `<<<RECENT CONTEXT (untrusted data)>>>`，明确弱证据 /
  不是偏好 / 当前消息优先，并清除 fence 标记。活动标题 + 当前页标题/站点会随这一次请求发给 DeepSeek
  API；关闭观察时不带它，不注入旧观察。不落新 storage key；拼装本身不改 Memory，是否写入由循环内的 `memory` 工具决定。
- 注入：两种协议共用 `runFreeHandAgent(... nowContext)` → `buildSystemPrompt` 追加。Memory / 近期对话 / 此刻
  都只是当前请求的上下文；Memory 由用户或 `memory` 工具更新。
- **第一人称是从记忆里长出来的，不是预置身份**：Memory prompt 不写 `You are 大壮`，也不把 大壮 / 小海 塞进 system prompt——初始没有这些意识。它只说：这是你自己的 Memory，来自你注意和理解到的东西；用“我”写，使用你在 Memory 或对话里真正学到的名字（未知就用“你”，不编）。`memory` 工具同样这样要求，并把旧的 助手 / 用户 第三人称档案改写回第一人称。
- **日志可证**：侧栏 Console 过滤 `[Memory]` 可看 loaded / context built（`observationGroups` / `includesCurrentPage` / `dialogueIncluded` / `chars`） / saved `{chars, updatedAt, updatedBy}` / storage changed；`[Memory] saved` 说明落盘，`memory` 工具调用会作为步骤显示。面板显示「上次请求带入」摘要。
- **时间与地点**：`buildWorldClockPrompt(now)` 给出 `WORLD CLOCK — YYYY-MM-DD HH:mm 星期 · IANA 时区 · UTC±NN:NN`，在
  `buildNowContextForRequest` 里总是进入 prompt（Memory 开启时）。`timeText` 改为完整日期时间，
  观察行的 `last …` 从相对时间改为绝对时间（保留“30m ago”作参考），近期对话行同样带完整日期。`memory` 工具与
  系统提示都要求：事件 / 约定 / 决定带日期，知道时带地点或来源（站点或“in conversation”），未知不编造。
  时间是设备本地时间（不读真实地理位置）；地点只到当前站点标题/站点，且只在观察开启时。
- **观察 → 世界摘要 → 压缩 / 模糊遗忘**：`buildWorldDigestPrompt(observations, { now })` 把 7 天全部观察按站点聚合（访问次数、总停留、活跃天数、最近时间、代表标题；最多 5 站 / 700 字），fenced `RECENT WORLD DIGEST` 与 `RECENT CONTEXT` 一起进请求。`memory` 工具要求把重复观察合成更一般的理解，旧的次要细节缩成更短/更模糊（“最近 / 常常 / 似乎”，日期可变粗）而不是整条删除；只有被否定或用户要求才删。原始观察仍按 300 条 / 7 天隐私预算封顶，沉淀下来的抽象留在 Memory 并越来越紧凑。
- 可见性 / 控制：侧栏「记忆」按钮 → 面板编辑/保存/清空 Memory、查看世界时钟 / 更新时间 / 上次请求带入 / 最近观察（绝对日期 + 站点）、清除观察；设置页
  `personalMemoryEnabled` / `personalObservationEnabled`；观察开启时扩展图标 badge ●；关闭观察丢弃
  当前段并移除 session key；关闭 memory 不注入画像 / 此刻、不暴露 memory 工具。
- 测试：`personal.test.js`（7）：记忆 prompt、URL 去参、观察规范化/聚合/过期、`buildNowPrompt`
  （fence / 预算 / 3 组 / 24h）、`buildDialoguePrompt`（近期其他对话 / 3 个 / 7 天）、世界时钟、世界摘要；
  `personal-background.test.js`（1，vm + stub chrome）：opt-in 刷新、dwell 记录、关闭观察清理、全程无
  模型调用；`freehand.test.js` 测 `buildSystemPrompt` 注入 `nowContext`、memory 工具按需暴露与 Personal Agent 路由。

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
   `permissions`，加载/更新时需接受该权限。权限授予后，侧边栏工具条的“可信输入”按钮只切换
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
| `apiProtocol` | `openai` / `anthropic`；只选择请求/流适配器，两个协议都走同一个 FreeHand 循环 |
| `apiModel` | `deepseek-chat` / `deepseek-flash` / `deepseek-reasoner` / `deepseek-v4-pro` |
| `webSearchEnabled` | Anthropic 兼容协议的服务端 web_search 开关 |
| `freehandCdpEnabled` | CDP 可信输入开关（默认关闭；侧边栏“可信输入”按钮） |
| `freehandAutoApprove` | 持久 Auto-Approve 开关（默认关闭；设置页复选框 / 侧栏“自动允许”） |
| `freehandMaxSteps` | 单个用户回合的模型步数上限（默认 24，设置页可调 1–1000） |
| `personalMemoryEnabled` | Personal Memory 开关（默认开启；关闭后不注入画像 / “此刻”，不暴露 `memory` 工具，数据保留） |
| `personalObservationEnabled` | 观察「此刻」开关（默认 **关闭**，opt-in；开启时扩展图标显示小圆点） |
| `voiceInputEnabled` | 语音输入开关（默认开启；关闭后侧栏隐藏麦克风按钮，不启动语音识别） |
| `voiceInputLanguage` | 识别语言：`auto`（默认，跟随浏览器）/ `zh-CN` / `zh-TW` / `en-US` / `ja-JP` |
| `voiceConversationEnabled` | 语音对话模式开关（默认关闭；动态停顿 0.65–1.8s 自动发送、逐句流式朗读、自动继续聆听） |
| `voiceAsrEnabled` | 语音对话高准确度识别开关（默认开启；final 时用录音快照提前发 DeepSeek ASR 复核，返回文本写回输入框后重新开始动态停顿，成功替换 / 失败回退，按音频时长计费） |
| `voiceTtsVoice` | 朗读声音：`browser`（默认）/ `stella` / `tide` / `kokoro:zf_001`（晴岚）/ `kokoro:zf_073`（若溪）/ `kokoro:zm_009`（云舟）/ `kokoro:zm_010`（景澈）；stella / tide 走 DeepSeek TTS 24 kHz PCM 流（按字符计费），`kokoro:*` 走本地 WASM 音色（模型 / 运行时在忽略目录，不入库），失败回退浏览器 |

`chrome.storage.local`（本机）：

| key | 说明 |
| --- | --- |
| `chats` | `[{ id, title, messages, createdAt, lastUpdate }]` |
| `currentChatId` | 当前会话 |
| `tabId` | 哪个标签页的侧边栏在用这个 currentChatId |
| `sidebarCollapsed` | 会话列表折叠状态 |
| `pendingTranslate` | 右键/快捷键翻译的待消费文本 |
| `cancelledChat` | 取消信号的跨 context 传递 |
| `personalMemory` | 单份画像 `{ version: 1, profile, updatedAt, updatedBy }`；`profile` ≤ 2400 字符 |
| `personalObservations` | 观察日志 `[{ ts, url, origin, title, dwellSec }]`（≤300 条、7 天过期、去 query/hash） |
| `voicePrintProfile` | 本机声纹 `{ version: 1, model, dimension: 192, embedding: number[], createdAt }`；原始录音不保存、不上传 |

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
- `personalMemory` / `personalObservations` 都通过 storage.onChanged 在侧边栏之间同步；
  只在本机，不进 `storage.sync`。`personalObservations` 的旧日志在关闭观察后仍留在本机（可清除），
  但不会被注入上下文。
- `chrome.storage.session.personalObservationState`：当前活跃观察段
  `{ tabId, windowId, url, origin, title, startedAt }`，用于 service worker 被回收后恢复（浏览器会话结束清空）。
- 语音输入的转写结果与音频**不写入 storage**：转写只存在于当前输入框，WebCopilot 不保存音频。偏好 `voiceInputEnabled`（默认 true）、`voiceInputLanguage`（默认 `auto`）、`voiceConversationEnabled`（默认 false）、`voiceAsrEnabled`（默认 true）与 `voiceTtsVoice`（默认 `browser`）存入 `chrome.storage.sync`；侧栏监听变化，即时隐藏/显示麦克风按钮、切换语言，并在设置关闭或语言变化时中止旧语音会话并重建控制器。对话开始时尝试通过 `getUserMedia({audio:{echoCancellation,noiseSuppression,autoGainControl}})` 取得音轨并传给 `SpeechRecognition.start(track)`，仅本次会话持有、退出即停止；取不到时退回默认采集。TTS 播放期间不启动识别，全部读完后才重新聆听（避免自录）。开启 `voiceAsrEnabled` 时，`MediaRecorder` 持续记录本轮音轨，浏览器 final 时 `requestData()` 拍快照并提前把 16 kHz 单声道 WAV 发 `https://api.deepseek.com/v1/tools/asr` 复核（≤120s / 8MiB，无语言参数，按音频时长计费），复核完成前不启动动态停顿；返回后立即把文本写回输入框并重新开始动态停顿，成功替换浏览器转写，失败 / 超时 / 无 Key 回退，不保存录音。`voiceTtsVoice` 为 stella / tide 时，回复文本走 `https://api.deepseek.com/v1/tools/tts`（24 kHz PCM 流，按字符计费）；为 `kokoro:*` 时用本地 WASM 音色（模型 / 运行时在忽略目录，不入库，不回传 TTS 服务），失败回退浏览器 TTS。每轮内存记录最近 20 条语音延迟指标（不写 storage）。

---

## 6. 文件地图

| 文件 | 行数量级 | 职责 |
| --- | --- | --- |
| `manifest.json` | 61 | MV3 配置、权限（含必需 `debugger`）、side_panel、options_ui、commands |
| `background.js` | 383 | action 点击 → activeTab + sidePanel；command 快捷键；右键翻译；storage 同步 action popup；观察器（tabs/windows 事件 + storage.session 状态），不调用模型 |
| `sidebar.html` | 侧边栏骨架、Agent 工具条/确认条（含一键允许、Auto-Approve 开关）、Personal Memory 面板、语音输入按钮/状态、消息/Markdown 样式 |
| `sidebar.js` | 会话管理、唯一回合入口（两种协议都进 FreeHand 循环）、Agent UI（可信输入开关 + 本轮一键允许 + Auto-Approve 持久开关）、Personal Memory 面板、语音输入与语音对话集成（AEC 会话音轨 / 动态停顿 / 流式回复逐句 TTS + 句子合批 / 语言匹配 voice / DeepSeek TTS PCM 流 / 本地 Kokoro WASM 音色 / 朗读期间关闭识别 / 自动续听 / 点麦或空格打断并中止生成 / 语音回答 prompt / MediaRecorder 录音快照 → WAV → 提前 DeepSeek ASR 复核 → 文本写回后重新计时 + 回退 / 首音延迟指标 / voiceDebugLog 诊断）、步骤渲染、僵尸 running 状态对账（storage.session 心跳） |
| `voice.js` | 429 | 语音输入纯逻辑与控制：Web Speech API 探测、语言选择、转写片段拼接、idle/starting/listening/stopping 状态机、onSpeechStart 回调、错误映射、Markdown→朗读文本清理、句子切分、动态停顿时长、PCM16 WAV 编码、audioTrack 透传、陈旧事件隔离 |
| `voice-permission.html` / `voice-permission.js` | 86 / 103 | 麦克风权限引导页：状态检查、`getUserMedia({audio})` 授权、音轨立即释放、关闭页面 |
| `voiceprint.html` / `voiceprint.js` | 声纹登记页：4 秒本机录音 → CAM++ 声纹向量存入 `chrome.storage.local`；不保存录音 |
| `freehand.js` | 2559 | FreeHand 核心：SSE 解析、OpenAI / Anthropic 两种协议的请求/流适配、agent 循环、context 工具、`memory` 画像更新工具、`buildSystemPrompt`（含 Memory / nowContext / voicePrompt）、snapshot/act、页面脚本、browser 工具、CDP 桥（单条 sendCommand 30s 超时兜底） |
| `personal.js` | 449 | Memory 纯逻辑：记忆 prompt（fenced）、URL 去参、观察规范化/聚合、`buildNowPrompt`、`buildDialoguePrompt`（近期其他对话） |
| `markdown.js` | 353 | 自研 Markdown→HTML，XSS 转义优先 |
| `popup.html` / `popup.js` | 设置页：“模型与密钥”“Personal Agent”“Personal Memory”“语音输入”卡片（含语音开关 / 对话模式 / 高准确度 DeepSeek ASR / 朗读声音（浏览器 / DeepSeek / 本地 Kokoro） / 语言 / 授权页、Auto-Approve、画像开关、观察 opt-in、单个回合最大步数） |
| `permission.html` / `permission.js` | 97 / 75 | 可选的所有网站读取权限页 |
| `settings.css` | 592 | 设置页 / 权限页共用设计系统（明暗主题变量、语音语言下拉布局） |
| `tests/freehand.test.js` | 28 个 Node 单元测试（含两种协议适配 / content blocks 回传 / server web_search / Personal Memory / nowContext prompt / memory 工具按需暴露 / CDP sendCommand 超时） |
| `tests/personal.test.js` | 7 个 Memory 纯逻辑测试（记忆 prompt、观察聚合、`buildNowPrompt`、`buildDialoguePrompt`、世界时钟） |
| `tests/personal-background.test.js` | 164 | 1 个 background 集成测试（vm + stub chrome：opt-in 观察、dwell、无模型调用、关闭清理） |
| `tests/voice.test.js` | 356 | 13 个语音输入测试（语言/拼接/转写收集/草稿插入/错误、句子切分与停顿时长、PCM16 WAV 编码、Markdown→朗读文本、控制器状态机 + audioTrack 透传、abort/过期事件、降级） |
| `docs/freehand.md` | 326 | FreeHand 设计细节（数据流、两种协议适配、snapshot/act、CDP 可信输入、Personal Memory / 画像 + 此刻、安全、后续供应商） |
| `docs/personal-memory-direction.md` | 138 | Personal Memory 方向讨论稿：副驾驶 / 了解我、现状、缺口、P0/P1/P2 建议与待确认问题 |
| `docs/personal-agent.md` | Personal Agent 框架审视：单一循环、单一自动 Memory 写入、自然交互的首个切口与后续边界 |
| `THIRD_PARTY_NOTICES.md` | 33 | FreeHand MIT 归属 |

---

## 7. 关键设计取舍

- **零依赖 / 零构建**：扩展加载目录即工作目录；改完 `chrome://extensions` 点刷新即可。
- **FreeHand 哲学，不是 FreeHand 进程**：一个循环、一个环境工具、模型管理上下文、每轮用量；工具从 bash 换成
  浏览器动作。好处是装好扩展即可用，不需要 Python / CLI / 本地端口。
- **模型决定流程，harness 管边界**：观察、下一步动作和结束都由模型决定，提示要求失败或无新信息后不得
  原样重复调用；用户确认、单回合步数上限（默认 24，设置页可调 1–1000）和工具结果截断仍由 harness 强制。
- **模型接口先只做 DeepSeek**：`buildDeepSeekRequest` 固定 endpoint 与 Chat Completions 格式；`TOOLS` 和
  `runFreeHandAgent` 本身不依赖 DeepSeek，后续可抽 provider adapter。
- **安全边界**：
  - 网页内容是不可信数据，system prompt 明确要求只当资料、不当指令。
  - `browser click` 与 `act` 的 click/fill/select/press 默认必须在侧边栏内点“允许”或“一键允许”；模型不能自行确认；`act` 确认条展示 snapshot 的 role/name/ref/value。一键允许只在当前 Agent turn 内有效，下一轮重置。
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
- **Memory 是 personalization-first 的单一文本，不是任务记忆**：Less is More。任务能力交给模型自身迭代；
  harness 不建 skill/site 库、不做 feedback/RSI 或向量召回。只有一份 ≤2400 字的 Memory（关于你、对话、
  探索中所见），fenced 后全文进入 FreeHand 的 prompt；`memory` 工具仅有一个 `content`（完整
  文本）的写入口；空记忆不注入。
- **对话本身就是 Memory**：`buildDialoguePrompt(chats, { now, currentChatId })` 从其他近期 chats（7 天内、
  最多 3 个）取最后一轮 user + assistant（各 ≤180 字），总预算 600 字符，fenced `RECENT CONVERSATIONS`。
  当前对话已在 messages 里，语音转写也在 messages 里——不重复、不新增存储。
- **观察只是“此刻”，不是写给画像的原材料**：`personalObservationEnabled` 默认关闭、opt-in；观察活跃
  标签页的 title / URL（去参数）/ dwell（≥5s、单段 ≤6h、300 条、7 天），不读页面正文或截图、不注入
  content script；当前段存 `storage.session`，开启时图标 badge ●。观察器**不调用模型、不写画像**。
  每次请求由 `buildNowContextForRequest` 把最近 24h 内最多 3 组观察 + 当前页标题/站点拼成一小块
  fenced `RECENT CONTEXT`（≤700 字符、弱证据），作为 `nowContext` 进 FreeHand prompt；
  关闭观察或关闭 memory 时为空。不新增 storage key，不把“看过”说成“喜欢”。
- **记忆的权限与安全归用户**：画像与观察只在本机 `chrome.storage.local`；侧栏「记忆」可编辑 / 清空 /
  清除观察；设置页两个开关；开启观察时最近摘要随请求发送给 DeepSeek。页面标题仍是不可信数据，
  profile 与“此刻”都套了 fence（`PERSONAL MEMORY` / `RECENT CONTEXT`），当前消息 / 页面优先。
- **一次性上下文**：工具调用中间消息不持久化，只保留最终回答/步骤/用量；避免 storage 爆炸，也让下一轮
  对话从干净的 user/assistant 历史开始。

---

## 8. 质量与验证

- 单元测试（Node 18+，用全局 `Response`）：`node --test tests/voice.test.js tests/freehand.test.js tests/personal.test.js tests/personal-background.test.js` → **49/49 通过**
  - SSE 解析 / 任意切块、content+reasoning+tool_calls 累积、usage
  - DeepSeek / Anthropic 两种协议的请求体、认证、工具 schema、消息转换、流事件累积与 usage
  - `SYSTEM_PROMPT` 把观察/下一步交给模型，并要求失败或无新信息后不得原样重复调用
  - agent 循环两轮：工具结果进入第二次请求、`reasoning_content` 回传、turn note、usage 累加；
    `maxSteps` 覆盖生效并在到达上限时返回 `stoppedReason: 'max_steps'`
  - `context` list/replace/drop、`repairEditableMessages` 配对修复
  - HTTP 401 错误、AbortSignal
  - `extractPageInTab` 页面抽取（fake DOM）
  - `executeBrowserTool` 分发、权限错误转换、click 需审批
  - `snapshot` / `act` 分发、mutating op 需审批、ref 信息（role/name）进入确认条、未知 op 拒绝
  - manifest 的 `debugger` 必须位于 `permissions`（不可放 `optional_permissions`）、用户开关关闭时拒绝 CDP
  - `browser cdp`：必需权限检查、用户开关与确认、批量 CDP 命令顺序、`waitForEvent` 事件缓冲与 `$event` 引用、attach/detach 清理
  - `buildSystemPrompt` 在 `personalMemoryEnabled` 时注入 fenced 画像与 `nowContext`；`memory` 工具按需
    暴露；`runFreeHandAgent` 的 system prompt / tools 随 `personalMemoryEnabled`、`personalProfile`、
    `nowContext`、`executeMemory` 变化；Anthropic 协议也走同一个工具循环并保留原始 content blocks、服务端 web_search
  - `personal.test.js` 7：记忆 prompt（fenced）、URL 去 query/hash/凭据与 incognito、观察规范化 / 过期 /
    上限 / 聚合、`buildNowPrompt`（fenced / 3 组 / 24h / 700 字 / 防 fence 注入）、`buildDialoguePrompt`
    （其他近期对话 / 3 个 / 7 天）、世界时钟、世界摘要
  - `personal-background.test.js` 1（vm + stub chrome + stub fetch）：默认关闭不记录；显式 opt-in 后活跃
    标签页观察；20s dwell → 落库且 URL 去参数；观察器全程不调用模型、不写画像；关闭观察 → 移除 session
    state 且不再记录
  - `voice.test.js` 13：识别 API 探测 / 浏览器语言归一化；中英文转写片段智能拼接；final + interim 分离收集；句子切分与动态停顿时长；PCM16 WAV 编码；
    光标锚点插入与选区替换；权限/网络等错误文案；Markdown→朗读文本清理（跳过代码块、保留链接文字）；
    控制器 `starting → listening → stopping → idle` 与 `start(audioTrack)` 透传；
    `not-allowed` 错误；`abort()` 后陈旧结果/end 事件无效；`start`/`stop` 抛错与不支持 API 的降级路径
  - jsdom 冒烟（临时、未入仓）：画像面板打开 / 保存画像 / 观察记录展示 / 观察开关同步 / 清除观察，无 JS 异常
- 手动 / 自动化 E2E（headless Chrome 159 + CDP）：
  - 加载扩展 → 真实 `chrome.scripting` 读取本地测试页 → 工具结果进入第二次 DeepSeek 请求 → 最终答案/步骤 UI → 点击确认条
  - **无页面 host 权限的副本**：`Extensions.triggerAction` 触发 action.onClicked → `activeTab` 授予 →
    `chrome.scripting.executeScript` 成功读取页面（验证 activeTab 保底路径）
  - 设置页 / 权限页明暗主题截图检查（v1.4.0 时，760px 宽的设置页内容在 600px 高的弹窗内完整显示、
    无滚动，内容高度约 517px）；本版新增 Personal Memory 卡片后未复测 760×600 是否仍无滚动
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
    设置页在 v1.4.0 的 760×600 视口内完整显示（无滚动）；本版未复测。
  - **语音输入 E2E（headless Chrome 159 + CDP，本地 `file://sidebar.html` + mock `chrome` / `SpeechRecognition`）**：
    点击麦克风进入 listening；interim/final 结果插入已有文字中间并去重；停止后文本保留并自动隐藏状态；
    手动编辑、`disableInput()`、新建对话中止并调用 `recognition.abort()`，迟到结果不落字；
    `not-allowed` 时显示错误与“打开麦克风授权页”；授权页在 mock `getUserMedia` 授权后停止音轨、显示已授权并关闭标签页；
    整个过程 0 个页面异常，明暗主题截图检查了按钮/状态条布局。
  - **语音设置 E2E（headless Chrome 159 + CDP，本地 `file://` sidebar + popup + mock chrome/storage）**：
    设置页「语音输入」卡片能载入已保存的开关/语言；关闭语音后侧栏隐藏按钮且不能开始识别；
    重新开启后可正常听写；识别中切换语言会 `abort()` 旧识别、重建控制器并使用 `en-US`；
    写入非法语言会回退到浏览器语言；设置页保存后 `voiceInputEnabled` / `voiceInputLanguage` / `voiceConversationEnabled` / `voiceAsrEnabled` / `voiceTtsVoice` 正确写入
    `chrome.storage.sync`，授权按钮打开 `voice-permission.html`；0 个页面异常，760×600 截图检查卡片布局。
  - **语音对话 E2E（headless Chrome 159 + CDP，mock chrome / getUserMedia / MediaRecorder / AudioContext / SpeechRecognition / speechSynthesis / DeepSeek ASR / DeepSeek TTS / 可逐块写入的 mock SSE）**：
    点击麦克风后通过 mock `getUserMedia` 取得带回声消除 / 降噪 / 自动增益的 audio track，并断言
    `SpeechRecognition.start(track)`；interim 不发送，final 后先等 mock ASR，返回文本写回输入框并重新开始
    动态停顿（replacement 文本带句号 → 650ms），等满后才有 chat 请求（慢 ASR 场景也已验证不会沿用浏览器
    final 的旧计时）；final 时 mock MediaRecorder.requestData 拍 WAV 快照并提前 POST mock `/v1/tools/asr`
    （asrCalls=1），返回文本替换浏览器转写后再进入 chat 请求；第一轮用浏览器 TTS：
    system prompt 含 `VOICE CONVERSATION` 提示，mock SSE 只返回第一句时已 `speechSynthesis.speak`、回答仍 info，
    TTS 播放时 voiceController 保持 idle 且输入框为空；第二句排队到当前句 `onend` 后合并为下一段；全部 onend
    才新建识别器，并记录 `finalToFirstAudioMs` / `finalToSendMs` / `asrMs` 等延迟指标；切到 stella 后第二轮
    回复用 DeepSeek TTS（断言 `/v1/tools/tts` 的 text / voice_id / format=pcm / filter_markdown=false 与 PCM source
    播放）；朗读中按空格立即取消 TTS、abort 流式请求并回到聆听；`Esc` 退出停止会话音轨；
    关闭设置后回归普通听写且不自动发送、不调用 ASR；0 个页面异常，截图检查朗读状态条。
- 注意：这些 E2E 的 DeepSeek 响应是用 mock 的 SSE 在页面里替换 `window.fetch` 得到的（未消耗真实 API Key）。

---

## 9. 已知限制 / 下一步

**限制**

- 语音输入依赖 Web Speech API（Chrome / Edge 等），由浏览器语音服务转写（通常需要网络，可能发送音频给浏览器厂商）；识别语言默认跟随浏览器，设置页只提供有限的预设语言；不做本地/离线转写。听写模式不会自动发送；语音对话模式会在动态停顿后自动发送，因此听错时可能直接发出，默认关闭。语音对话已逐句流式朗读，朗读期间关闭语音识别、全部读完后才重新聆听（避免把朗读自录到输入框）；**自动语音插话暂未启用**（浏览器回声消除不稳定，会把它自己的朗读识别成用户输入），点麦或按空格可打断并中止生成；没有唤醒词 / 常驻监听，思考阶段点麦会退出会话；端点判断仍是文字启发式，不是语义 endpoint。朗读默认浏览器 `speechSynthesis`；可选 DeepSeek TTS（同一个 Key，按字符计费，24 kHz PCM 流，失败回退浏览器）。手动编辑输入框、发送、切换对话会中止当前语音会话。
- 高准确度识别（`voiceAsrEnabled` 默认开启）依赖 DeepSeek ASR：同一个 DeepSeek API Key，每句一个非流式请求，音频最长 120 秒 / 8 MiB，按音频时长计费；在 final 时提前用录音快照上传，复核完成前不启动发送计时，返回文本写回输入框后重新开始动态停顿；超时 / 失败 / 无 Key 时回退浏览器转写后再计时。录音由 MediaRecorder 转 16 kHz WAV，只保存在内存、不写 storage。
- Personal Agent 的循环目前只适配 DeepSeek 的两个接入协议（OpenAI 兼容 Chat Completions / Anthropic 兼容 Messages），不支持其它供应商。
- 没有视觉能力（不能截图/看图片）；snapshot/act 覆盖主文档 + open shadow root，closed shadow root、跨源 iframe、虚拟列表未渲染项、无 role/语义的自定义控件可能漏掉；原生 DnD / Canvas / 文件 / IME 需升级到 `debugger` 权限的 `cdp`（或用户接管）。
- `activeTab` 只覆盖当前标签页；切换/刷新后要重新点击扩展图标。可选“所有网站”授权可能因 Chrome 提示问题需要
  手动在扩展管理页设置。
- 页面抽取是启发式（`article` / `main` / body + innerText），不保证像 Readability 一样干净。
- Personal Agent 回合没有自动重试 / 续写；旧的普通 Chat 重试路径已随 chat path 移除。
- Chrome 不允许 `debugger` 作为可选权限：要保留扩展形态并支持可信输入，只能在安装时要求 `debugger`；不接受该权限的替代方案是 sidecar 浏览器。
- Personal Memory 只有一份 ≤2400 字的画像，长年累月会撞上限；还没有自动压缩/合并、分区或搜索。
  画像更新（`memory` 工具）没有用户确认，靠提示词约束 + 用户可用「记忆」面板审计/改正。
- 观察只覆盖**当前聚焦窗口的活跃标签页**的标题 / URL(去参) / 停留时长——没有页面正文、截图、其他应用、
  非活跃标签页或 incognito；单次访问是弱证据，模型仍可能误读（提示词/围栏已标注，但不能保证）。观察默认
  关闭（opt-in），但开启后所有站点都会被记录，尚未提供域名排除列表 / 临时暂停。
- “此刻”上下文每次会随请求把最近 24h 内最多 3 组观察（及当前页标题/站点）发给 DeepSeek API；占用少量
  prompt token，也会带来隐私暴露面。关闭观察则立即停止；旧观察不会被注入。
- `context` 仍是**本轮**可编辑上下文；上一轮的 tool 消息不会跨轮带入（Personal Memory 不是持久 transcript）。

**下一步候选**

1. Provider 抽象：`buildRequest(messages, tools)` + `parseStreamEvent(payload, acc)`，接入更多模型。
2. 按“模型决定使用哪个原语”继续评估 snapshot/act 与旧便利 action 的取舍；保留 cdp 作为可信升级通道，再考虑截图/视觉。
3. FreeHand 回合失败自动重试 / 续写；长度上限时自动续接。
4. 页面读取的 Readability 式正文提取与章节分块。
5. 把 FreeHand 中间步骤折叠/展开、token 用量历史、成本估算做成 UI。
6. 上下文压缩：跨回合保留摘要（而不仅是本回合的 `context` 工具）。
7. 把 side panel 与 background 的 `currentChatId/tabId` 一致性再收敛（跨窗口多实例）。
8. 观察的治理：可配置跳过域名 / 敏感站点、暂停按钮 / 时间窗；“此刻”上下文的多组选择与预算再评估（当前 3 组 / 700 字 / 24h）。
9. 个性化评测：多会话重复任务里的偏好遵循、重复提问率、语气一致性、用户修正率——不是任务成功率。
10. Personal Memory 的压缩 / 分区 / 导出与多设备同步；仍保持单一画像 + 全文常驻（别回到复杂检索）。
11. 真正持久化 transcript 文件（“memory as a file”）：跨回合的可编辑消息列表 + `context`，与 Personal Memory 分开。
12. 语音对话的可调停顿与朗读速率、语义级端点检测、可靠的语音插话（需可靠回声消除 / 声纹或输出参考）、唤醒词 / 常驻监听、本地识别（`processLocally` / 已安装语言包）与更多语言。

---

## 10. 版本

- `main`（本轮，未发版）：消除协议分流——OpenAI 兼容与 Anthropic 兼容都进入同一个 FreeHand 循环；
  Anthropic 适配 `tool_use` / `tool_result`、thinking、server web_search blocks 与 usage；移除普通 Chat 请求/流代码和 `shouldUsePersonalAgent`。
- `main`（v1.4.0 之后，未发版）：SystemPrompt 明确把观察/下一步交给模型并禁止原样重复失败调用；
  单回合最大步数可由设置页配置（`freehandMaxSteps`，1–1000，默认 24）；设置页重构（760px 宽，无滚动）；
  Personal Memory（单一画像 `personalMemory` + `memory` 全文更新工具 + 两种协议共用的画像注入；opt-in 观察
  `personalObservationEnabled` → 请求时 fenced `RECENT CONTEXT`（最多 3 组、24h、700 字）；无后台
  curator/无 alarms；`personalMemoryEnabled` 默认开启、观察默认关闭）；语音输入（`voice.js` + 麦克风按钮 + 转写实时写入光标处/选区替换 + 权限引导页；设置页「语音输入」卡片可开关、选择语言，`voiceInputEnabled` / `voiceInputLanguage` 存入 sync 并实时生效）；语音对话模式（`voiceConversationEnabled`：动态停顿 0.65–1.8s 自动发送、逐句流式 TTS + 句子合批 + 语言匹配 voice、朗读期间关闭识别（防自录）、自动继续聆听、语音回答 style prompt、AEC/降噪 audio track、点麦打断并中止生成、`Esc` 退出，默认关闭）；语音对话高准确度识别（`voiceAsrEnabled` 默认开启：final 时对 MediaRecorder 音轨 `requestData` 快照并提前发 `/v1/tools/asr`；复核完成前不启动发送计时，返回文本写回输入框后重新开始动态停顿，成功替换 / 失败回退，按音频时长计费）；朗读时按空格或点麦打断，本地 Silero VAD 也可 barge-in；`voiceTtsVoice`（`browser` 默认 / `stella` / `tide`，DeepSeek TTS 24 kHz PCM 流按字符计费 / `kokoro:*` 本地 Kokoro WASM 音色，失败回退浏览器）；内存记录 `voiceMetricsHistory` 首音延迟指标。
- `v1.4.0`：FreeHand 浏览器代理（`freehand.js`、browser/context 工具、步骤 UI）、设置页重做、
  权限页与 activeTab/权限修复、BIGPICTURE 文档、12 个单测。
- `v1.3.0`：Chrome 原生侧边栏、Anthropic 协议 + web_search、Markdown 渲染器、会话切换性能修复。
- 更早：多会话、翻译快捷键、重试、状态等（见 `git log`）。
