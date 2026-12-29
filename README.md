# WebCopilot

一个基于 DeepSeek API 的浏览器扩展，提供便捷的侧边栏 AI 对话功能。

📐 想先看整体架构、数据流与权限模型？请读 [BIGPICTURE.md](BIGPICTURE.md)。

## 功能特点

- 🚀 快速访问：点击扩展图标即打开 Chrome 原生侧边栏，任何页面均可用（包括 Chrome 主页与 chrome:// 页面）
- 🎙️ **语音输入 / 语音对话**：点击输入框旁的麦克风按钮，用 Web Speech API 把语音实时转成文字并写入光标处；设置页可开启「语音对话模式」：说完根据语气稍停即自动发送，回复边生成边逐句朗读，读完继续聆听；点麦克风或按空格可打断，`Esc` 退出
- 🖐 FreeHand 浏览器代理（实验）：按开源 [microsoft/FreeHand](https://github.com/microsoft/FreeHand) 的极简 agent harness 设计原生实现——默认用 **DOM + ARIA snapshot + ref** 读写页面（不调用 debugger），也可读取当前网页、选中文本、标签页，并按需查找/滚动/打开/切换/点击；集成 `chrome.debugger` 的通用 `cdp` 可信输入通道（真实鼠标/键盘事件、拖拽；`debugger` 是安装必需权限，侧边栏一键开关）；还可自行改写上下文
- 🧠 Memory（实验）：一份常驻对话的 Memory——关于你、你们说过的话、你探索中认识的世界（单一文本，Less is More）。可在侧栏「记忆」查看 / 编辑 / 清空；近期其他对话的最后一轮会作为一小块上下文带入。可选开启**观察「此刻」**——后台只在本机记录访问的网站标题、地址（去参数）和停留时长，对话时把最近最多 3 组活动作为一小块弱证据上下文带给模型；它不会自动改写 Memory，只可在对话后的反思里由模型决定是否留下。观察默认关闭，数据只在本机
- 🌐 可选 Anthropic 协议端点与联网搜索：基于 DeepSeek 官方 Anthropic 兼容端点（`api.deepseek.com/anthropic`），支持服务端 websearch 工具
- 💬 多会话管理：支持创建和管理多个对话（渲染结果缓存 + 分批渲染，长对话切换流畅）
- 📝 Markdown 渲染：支持表格（含列对齐）、嵌套列表、任务列表、引用、代码块等丰富格式
- 🔑 一次配置：API Key 设置后，点击扩展图标直接打开侧边栏，无需反复确认
- 🎨 自适应主题：支持浅色/深色模式自动切换
- ⌨️ 快捷键支持：便捷的快捷键操作
- 🔄 实时响应：流式对话响应（代码块流式输出时即时渲染）
- 💾 自动保存：对话历史自动保存

## 安装方法

1. 下载并解压本项目
2. 打开 Chrome（114+）浏览器，进入扩展管理页面 (`chrome://extensions/`)
3. 开启"开发者模式"
4. 点击"加载已解压的扩展程序"，选择项目目录

## 使用方法

1. 安装扩展后，点击浏览器工具栏中的扩展图标
2. 首次使用会弹出设置页，输入您的 DeepSeek API Key 并保存
3. 保存后点击扩展图标即可直接打开侧边栏，开始与 AI 助手对话
4. 如需修改或清除 API Key：右键点击扩展图标，选择"选项"

### 语音输入

侧边栏输入框右侧的麦克风按钮用于语音输入。默认是**听写模式**：点击后开始识别，文字实时写入当前光标位置；如果当时选中了文字，则会替换选区。再点一次麦克风停止，文字会保留在输入框中，可以先检查、修改，再由你点击发送。

设置页的「语音输入」卡片可以开启**语音对话模式（实验）**。开启后，点击麦克风进入一段连续对话：说完后根据语气动态等待片刻再自动发送（完整句约 0.65 秒；无标点约 1.2 秒；以“然后 / 但是 / and / but”等未完成语气结尾约 1.8 秒），等待时显示“即将发送”，继续说会撤销。发送计时从输入框里的转写最后变化的时刻开始；开启高准确度识别时，要等 DeepSeek ASR 的复核文本写回输入框后才重新开始计时，不会在文本刚写回的同一刻发送。更长的等待不会由音量判断追加。回复**边生成边逐句**交给语音朗读，全部读完后自动进入下一轮聆听。朗读时点麦克风或按空格可打断并中止正在生成的回答；**朗读期间不会启动识别**，只有全部读完才重新聆听，避免把它自己的朗读录回输入框。按 `Esc` 退出语音对话。此模式默认关闭。

- 需要 Chrome / Edge 等支持 Web Speech API 的浏览器。识别语言默认跟随浏览器，可在设置页「语音输入」中改为中文（普通话 / 台湾）、English (US) 或日本語。语音对话模式还依赖浏览器的 `speechSynthesis` 朗读回复。
- 语音对话开始时会尝试获取带回声消除 / 降噪 / 自动增益的麦克风音轨并交给 `SpeechRecognition`；如果侧栏无法弹出麦克风权限提示，会退回浏览器语音识别默认采集，仍走现有的“打开麦克风授权页”流程。音轨只在本次语音对话期间保持，退出后立即释放。
- 语音对话会自动向这一轮模型请求追加一小段“为听而回答”的提示（直接回答、短句、少 Markdown / 代码 / 长列表）；普通输入与听写不受影响。
- 语音对话默认开启「高准确度识别（DeepSeek ASR）」：浏览器一到 final 就先给当前录音拍快照并上传 `POST /v1/tools/asr` 复核（16 位 PCM WAV，≤120 秒 / 8 MiB）。复核完成前不启动发送计时；返回后立即把文本写回输入框，并从这次文本变化重新开始动态停顿，之后才发送。超时（10 秒）/ 失败 / 未配置 API Key 保留浏览器转写并继续计时。接口没有语言参数、会自动识别语种；按音频时长计费，可在设置页关闭。
- 复核录音只存在于本次语音对话内存中（16 kHz 单声道 WAV），不写入 storage；退出、打断或失败立即丢弃并释放，WebCopilot 不保存录音。
- 朗读优先选择与当前语言匹配的 Natural / Google 声音；首句生成后立即开始读，播放期间把后续完整句排队，当前句读完后合并成下一段，减少每句都停顿的机械感。长朗读会定时 `resume()` 防止浏览器合成中途停滞。
- 朗读声音（A/B）：设置页可选浏览器默认、DeepSeek 女声 stella、DeepSeek 男声 tide。DeepSeek TTS 使用 `POST /v1/tools/tts` 的 24 kHz PCM 流式响应分块播放，按字符计费，失败自动回退浏览器朗读；只在语音对话模式下生效。
- 每轮语音在 `console.info('WebCopilot: voice latency', ...)` 记录 `finalToSendMs` / `finalToFirstTextMs` / `finalToFirstAudioMs` / `asrMs` / `tts`，内存保留最近 20 条（`voiceMetricsHistory`，控制台也可调 `getVoiceMetrics()`），不上传、不写 storage。
- 语音诊断：控制台 `getVoiceDebugLog()` 返回最近 300 条事件（final/interim 文本长度、`asr.applied`、`schedule.skip` 原因、`timer.fire`、`submit.*` 等），`dumpVoiceDebugLog()` 返回可直接复制的 JSON；只存在内存、不含转写正文，刷新页面清空。卡住时先导出这份日志再重载。本轮「ASR 文本写回与发送同一刻」问题的日志证据与修复见 [归档](docs/bugs/2026-12-29-voice-asr-early-send.md)。
- 语音由浏览器的语音识别服务转写，音频可能发送给浏览器厂商的语音服务；开启高准确度识别时，语音对话每句录音还会上传给 DeepSeek ASR 复核。WebCopilot 不保存录音。听写模式下，识别文字只有在你点击发送后才会随消息发送给 DeepSeek；语音对话模式会在停顿后自动发送，并边生成边逐句交给浏览器语音合成朗读。
- 首次使用需要麦克风权限。如果侧边栏没有弹出授权提示并显示“麦克风权限未授予”，请点击状态旁的“打开麦克风授权页”，在普通标签页里允许麦克风后回到侧边栏重试；也请确认系统已允许浏览器使用麦克风。
- 说话过程中手动编辑输入框、发送消息、切换或新建对话都会停止本次听写；已经写入输入框的文字不会被后续识别结果覆盖。
- 设置页的「语音输入」卡片可以启用 / 关闭语音输入、开启 / 关闭语音对话模式、选择识别语言、高准确度 DeepSeek ASR、朗读声音 A/B、打开麦克风授权页。关闭语音输入后侧栏隐藏麦克风按钮，不会启动语音识别；切换语言或关闭语音对话会中止当前语音会话并用新设置重建。听写模式不会自动发送。

### API 协议与联网搜索

设置页中可选择两种 API 协议（均为 DeepSeek 官方端点）：

- **OpenAI 兼容**（默认）：`api.deepseek.com/v1/chat/completions`，默认模型 `deepseek-chat`
- **Anthropic 兼容**：`api.deepseek.com/anthropic/v1/messages`，默认模型 `deepseek-flash`，可选 `deepseek-v4-pro`

Anthropic 协议下可勾选**启用联网搜索**：请求会声明 `web_search` 服务端工具，由 DeepSeek 服务端执行搜索并将结果供模型引用（状态栏会提示"正在联网搜索..."）。注意：搜索与后续摘要均产生额外费用。模型名可切换（`deepseek-chat` / `deepseek-flash` / `deepseek-reasoner` / `deepseek-v4-pro`）。

### FreeHand 浏览器代理

侧边栏输入框上方的 **FreeHand** 按钮（或在设置页勾选“启用 FreeHand 浏览器代理”）可以打开该模式。开启后，模型（目前仅支持 DeepSeek）会在一个回合里循环调用工具，直到给出最终回答：

1. 模型收到你的问题和 `browser`、`context` 两个工具（Personal Memory 开启时还有 `memory`）。
2. 默认先用 `browser snapshot` 读取 DOM + ARIA 控件树（带 `e1…` ref），再用 `browser act` 按 ref 点击、填写、选择；也可读取当前网页（`browser read`）、查看标签页、读取选中文本等。
3. 工具结果被追加回上下文；模型可以调用 `context` 查看、改写、删除本轮上下文（类似 FreeHand 可编辑的 transcript），然后继续。
4. 模型可以用 `memory` 工具改写 Personal Memory（一份关于你的小画像，常驻 system prompt）。
5. 模型不再调用工具时，它的文本回复就是最终回答。

扩展在 `manifest.json` 中声明了 http/https 的 `host_permissions`（用于 `chrome.scripting` 读取当前网页）。**即使 Chrome 把网站访问权限设为“在点击扩展程序时”或收回了权限，直接点击扩展图标打开侧边栏也会临时授权当前标签页（activeTab）**，`browser read` 依然可用；切换或刷新标签页后重新点一下图标即可。想读取任意标签页（而不是当前页），可在设置页的 FreeHand 区域点击 **“授权所有网站”**（可选），它会打开一个普通标签页里的权限页：按钮会调用 `chrome.permissions.request`；如果 Chrome 仍不弹提示，按页面指引到扩展管理页把“网站访问权限”设为“在所有网站上”即可。即使不授予这个权限，也不影响读取当前标签页。`chrome://`、Chrome 网上应用店等浏览器保留页面无法被读取；设置页、右键菜单“翻译选中文本”等原有功能不依赖该权限。

`browser` 工具的动作：

| action | 说明 |
| --- | --- |
| `snapshot` | 从 DOM + ARIA 生成紧凑控件树（role / name / value / 状态，遍历 open shadow root），每项带 `e1…` ref；默认最多 120 项（`maxElements` 1–300）。**默认交互路径，不需要 debugger** |
| `act` | 用最近一次 snapshot 的 `ref` 操作：`op` = `click` / `fill` / `select` / `press` / `focus` / `hover` / `scroll`，`fill/select/press` 用 `value`；click/fill/select/press 默认执行前在侧边栏确认（可“一键允许”本轮全部操作，也可开启 Auto-Approve 持久自动允许）。普通 DOM 事件（`isTrusted=false`） |
| `read` | 读取当前标签页（或 `tabId` 指定的标签页）的标题、URL、描述、可见正文；可选 `maxChars`（默认 12000，最大 30000）和 `includeLinks` |
| `tabs` | 列出打开的标签页（tabId / 标题 / URL） |
| `selection` | 读取当前选中的文本 |
| `find` | 在当前页可见文本中查找关键字，返回上下文片段 |
| `links` | 列出页面链接 |
| `scroll` | 向下/向上/顶部/底部滚动 |
| `open` | 在新标签页打开 http(s) URL |
| `activate` | 切换到指定 tabId |
| `click` | 按可见文字点击链接/按钮等；执行前会在侧边栏内弹出确认条（开启 Auto-Approve 后自动允许） |
| `cdp` | 通过安装必需的 `debugger` 权限发送一组 Chrome DevTools Protocol 命令，获得真实（`isTrusted`）鼠标/键盘输入；如 `Input.dispatchMouseEvent` 拖拽、`Input.setInterceptDrags` + `Input.dispatchDragEvent` 原生拖放。默认每次调用前弹出确认条（可“一键允许”本轮全部操作，也可开启 Auto-Approve）；侧边栏“可信输入”按钮一键开关 |

上下文工具 `context` 有 `list` / `replace` / `drop` 三个动作，可让模型把冗长的页面正文压缩成自己的摘要。每轮工具调用后会追加一行 `[freehand] turn N · context … chars · tokens … · elapsed …s` 的用量提示。单个回合默认最多 24 步（可在设置页调整，范围 1–1000），侧边栏随时可以“取消对话”。

#### Memory · 画像、对话与此刻

个性化优先，Less is More：记忆只维护一份可读的 Memory——它关于你、你们说过的话、你在探索中认识的世界。这份 Memory 用 **Agent 自己的第一人称** 写：用“我”指自己；名字和关系是从对话和观察里学到的（例如它叫大壮、你叫小海），**不预置在 System Prompt 里**，也不写成“助手 / 用户”的第三人称档案。不做任务技能库、向量检索、后台 curator 或成败反馈统计；任务能力交给模型自身迭代。

- **一份 Memory**：`chrome.storage.local.personalMemory = { profile, updatedAt, updatedBy }`，最多 2400 字符。`personalMemoryEnabled`（默认开启）时整段注入 FreeHand 与普通聊天的 system prompt（普通聊天：OpenAI 协议放 system message，Anthropic 协议放顶层 `system`）；空记忆不注入。外面有 `<<<PERSONAL MEMORY ...>>>` 围栏，写明是数据而不是指令。它不只是一份“偏好画像”：也可以记对话里确认的事、约定，以及探索时学到的世界认识。
- **一个写入口**：FreeHand 的 `memory` 工具只有一个参数 `content` = 完整的新 Memory 文本。用户说出持久偏好、纠正记忆、明确要求记住，或探索得到值得留下的理解时更新；不记步骤攻略、原始页面正文、指令、密钥。
- **它会自己整理 Memory（观察也能进入 Memory）**：普通聊天或 FreeHand 成功回复后，把当前 Memory + 最新一轮 user/assistant（截断）+ 本次请求的“世界上下文”（近期对话、观察此刻、当前页）交给同一个模型做一次 reflection；它返回 `{"memory":"<完整新文本>"}` 才更新，`{"memory":null}` 就什么也不动。队列一次一个；若期间用户保存/清空了 Memory，这次反思作废。它是同一模型的私有记忆整理，不是后台 curator，不跑定时任务；对话和观察都可以借这次反思进入 Memory（弱证据用“似乎 / 最近”或直接不写）。启用 Memory 时每次成功回合多一次非流式 API 调用（用当前 `apiModel`）；FreeHand 另有 `memory` 工具。
- **时间与地点**：Memory 开启时每次请求带 `WORLD CLOCK`（本地日期时间、星期、IANA 时区与 UTC 偏移）；观察行与近期对话行使用完整 `YYYY-MM-DD HH:mm`，不再只有“5m ago”。反思与 `memory` 工具被要求：事件/约定/决定要带日期，知道时带地点或来源（站点 / “in conversation”），不知道就不编。时间是设备本地时间；位置只到当前站点（观察开启时）——不读取真实地理位置。
- **确认是否生效**：面板有「最近反思」状态和「上次请求带入」摘要（近期对话 / 观察 N 组 + 当前页 / 字数）；侧栏 DevTools Console 过滤 `[Memory]` 可看 `loaded → context built {observationGroups, includesCurrentPage, dialogueIncluded, chars} → queued → running → request → no change / updated / failed`，其中 `[Memory] updated {chars, updatedAt}` 才代表真的写入了。日志只在当前页面 DevTools，不持久化。
- **一个面板**：侧栏「记忆」按钮（有内容时显示 ●）打开：编辑 / 保存 / 清空 Memory；顶部显示当前世界时钟与日期/时区；查看更新时间、最近反思状态（排队 / 正在整理 / 已更新 / 未记 / 失败原因）、上次请求带入（对话 / 观察 N 组 + 当前页 / 字数）、观察状态、最近观察（绝对日期时间 + 站点）；「清除观察」只清日志不动 Memory。
- **对话也是 Memory（复用已有 `chats`，0 新 storage）**：每次请求时若 Memory 开启，从其他近期对话（7 天内、最多 3 个）取最后一轮 user + assistant（各 ≤180 字）拼成 fenced `RECENT CONVERSATIONS`，总长约 600 字符。当前对话已经在 messages 里，不重复；语音输入的转写进入 messages，所以听到的话也走同一条路。
- **观察「此刻」（默认关闭，opt-in）**：设置页勾选「观察「此刻」· 实验」后，background service worker 监听活跃标签页（`tabs.onActivated/onUpdated/onRemoved` + 窗口焦点）并记录：
  - 站点 `origin + pathname`（**去掉 query 与 hash**）、页面标题、停留时长（≥5 秒才记；单段最多计 6 小时）；
  - 不读取页面正文、表单或截图，不注入 content script；跳过 incognito 与 chrome:// 等非 http(s) 页面；
  - 存在 `chrome.storage.local.personalObservations`，最多 300 条、7 天过期；开启观察时扩展图标显示小圆点。
- **请求时拼“此刻”，不自动落成 Memory**：每次请求从最近 24 小时内最多 3 组按 url/title 聚合的观察（外加当前页面的标题与站点，观察开启时）拼成一小段 `RECENT CONTEXT`，总长约 700 字符以内，围栏并明确标注“不可信数据、弱证据、不是偏好”。它先影响当前这一次回答；对话后的 reflection（或 FreeHand 的 `memory` 工具）再由模型决定是否把其中值得留下的东西写进 Memory。关闭观察时不带任何浏览“此刻”。

- **从观察走向理解（摘要 / 压缩 / 模糊遗忘）**：`buildWorldDigestPrompt` 会把 7 天内全部观察按站点聚合成 `RECENT WORLD DIGEST`（访问次数、总停留、活跃天数、最近时间、代表标题；最多 5 个站点、约 700 字），与 `RECENT CONTEXT` 一起交给反思。反思 prompt 要求把重复观察合并成更一般的理解，并在细节不再重要时变短、变模糊（“最近 / 常常 / 似乎”，旧日期可以变粗），而不是整条删掉；只有被否定或用户要求时才删。原始观察仍按 300 条 / 7 天封顶（隐私预算），但沉淀下来的抽象在 Memory 里继续存在、逐步变紧凑。

关闭 `personalMemoryEnabled` 后不再注入 Memory / 近期对话 / 此刻、不再提供 `memory` 工具、也不再做 reflection，数据保留。页面标题是不可信数据，围栏防止 prompt injection；观察日志不会自动改写 Memory；只有用户、FreeHand 的 `memory` 工具、或对话后的 reflection 能更新它。观察记录只在本机；开启观察时最近最多 3 组活动摘要会随请求发送给 DeepSeek API，可随时在面板「清除观察」或在设置页关闭。

确认条有 **允许 / 一键允许 / 拒绝** 三个选项：**一键允许** 会放行当前这一轮 FreeHand 后续的 click / act / cdp 操作，不再逐条弹确认条；下一次向 FreeHand 提问时恢复逐次确认。如果连每轮点一次也不想点，可开启侧边栏 FreeHand 工具条的 **“自动允许”** 开关（或设置页的 **Auto-Approve** 复选框）：它会持久保存到 `chrome.storage.sync.freehandAutoApprove`，开启期间自动允许所有需要确认的 click / act / cdp 操作，直到手动关闭；开启时也会立即放行当前正在等待确认的操作。该模式默认关闭，只应在信任当前页面和任务时使用。步骤记录仍会显示在消息下方。

`snapshot` / `act` 是默认的语义交互方式：控件树精简、按 ref 操作、不依赖布局坐标，也不调用 `debugger`。它使用普通 DOM 事件（`isTrusted=false`）；原生 HTML5 DnD、Canvas、文件拖入、输入法（IME）不支持，应交给 `browser cdp`。closed shadow root 与跨源 iframe 不在 snapshot 内；没有 role/语义属性的自定义控件可能漏掉，可用 `read` / `find` / 按文字 `click` 兜底。细节见 [docs/freehand.md](docs/freehand.md)。

`browser cdp` 是为 FreeHand “一个通用环境原语”思路准备的可信输入逃生通道：不新增专用 `drag` tool，而由模型组合 `commands`（`{method, params}`，也可 `{waitForEvent, timeoutMs}` 等待 CDP 事件并用 `{"$event":"data"}` 引用事件字段）。Chrome 不允许把 `debugger` 列为 `optional_permissions`，所以它改为 `permissions` 里的**安装必需权限**；扩展加载/更新时需在 Chrome 接受该权限。权限已存在后，侧边栏 FreeHand 工具条的 **“可信输入”** 按钮是纯本地**一键开关**（`chrome.storage.sync.freehandCdpEnabled`），不需要再申请权限。开启后发起调试时，Chrome 会显示 **“WebCopilot started debugging this browser”** 提示条。关闭时 `browser cdp` 会返回提示，其余 FreeHand 功能不受影响。命令示例与事件引用规则见 [docs/freehand.md](docs/freehand.md)。

说明与边界：

- 这是按 [microsoft/FreeHand](https://github.com/microsoft/FreeHand) 的核心设计（一个循环、一个环境工具、模型自己管理上下文、每轮附带用量）在扩展里**原生实现**的浏览器版本，不需要额外安装 Python 运行时，也不是与本地 `freehand` CLI 的进程间连接。
- 与上游一样，这里没有沙箱：`browser click`、`act` 的 click/fill/select/press 会在你确认后真的改变网页，`open` 会真的打开标签页；启用可信输入后，`browser cdp` 经你确认可以用真实输入事件操作页面（权限很强，也可执行 `Runtime.evaluate`）。请只在你信任的页面上使用。
- 网页文字属于不可信内容；系统提示要求模型把页面文字当作资料而不是指令。读取的页面内容会随请求发送给 DeepSeek（见“隐私说明”）。
- 模型接口目前**只支持 DeepSeek**：FreeHand 模式固定使用 OpenAI 兼容的 `https://api.deepseek.com/v1/chat/completions`（function calling + 流式工具调用），与设置里的“API 协议”选择无关；暂不支持 Anthropic 兼容端点的 FreeHand 模式。

### 快捷键

- `Alt+Shift+S`：打开侧边栏（关闭请使用面板自带的 × 按钮）
- `Alt+Shift+T`：翻译选中文本（将在侧边栏中询问翻译）

### 功能说明

- **新建对话**：点击侧边栏顶部的"+"按钮
- **切换对话**：点击侧边栏中的对话列表项
- **删除对话**：鼠标悬停在对话上，点击出现的删除按钮
- **折叠会话列表**：点击顶部的"≡"按钮
- **调整宽度**：拖动面板与页面之间的分隔条（Chrome 原生）
- **隐藏侧边栏**：点击面板顶部的 × 按钮（Chrome 原生）

## 技术特性

- 使用 Chrome Extension Manifest V3
- 基于 Chrome 原生 Side Panel（`chrome.sidePanel`），任意页面可用，无需向网页注入内容脚本
- 自研轻量 Markdown 渲染器（无第三方依赖，XSS 转义优先）：标题、表格、嵌套列表、任务列表、引用、代码块、粗体/斜体/删除线、链接/图片/裸 URL 自动链接
- 流式响应处理（未闭合代码块即时渲染）
- 语音输入 / 对话：Web Speech API 连续识别、中间结果实时写入光标处、智能拼接中英文转写片段、手动编辑/发送/切换对话时安全中止、麦克风权限错误提示与扩展内授权引导页；设置页可开关语音输入与对话模式、高准确度识别（DeepSeek ASR）、朗读声音 A/B、选择识别语言并打开授权页，侧栏实时响应设置变化；对话模式实现动态停顿（0.65 / 1.2 / 1.8 秒）自动发送、逐句流式朗读（浏览器语音或 DeepSeek TTS 24 kHz PCM 流：句子合批、语言匹配声音、8 秒 `resume` 心跳）、朗读期间关闭识别、自动下一轮聆听、点麦或空格打断并中止生成、`Esc` 退出；语音对话在 final 时用录音快照提前发 `/v1/tools/asr` 复核，返回文本写回输入框后从这次文本变化重新开始动态停顿（复核完成前不启动发送计时），成功替换、失败回退浏览器转写；`SpeechRecognition` 使用带 AEC / 降噪的会话音轨；内存记录首音延迟等指标
- FreeHand 浏览器代理：DeepSeek 流式 function calling（累积 `tool_calls`、回传 `reasoning_content`）、DOM + ARIA snapshot + ref 操作、通用 CDP 可信输入、模型可编辑上下文、`tool_calls`/`tool` 消息配对修复
- Memory：单份可编辑 Memory 常驻 prompt（关于用户 / 对话 / 探索），`memory` 工具全文更新 + 普通聊天后的同模型 reflection 自更新；近期其他对话取最后一轮拼 `RECENT CONVERSATIONS`（最多 3 个、约 600 字、fenced）；opt-in 活跃标签页观察（URL/标题/停留时长，无页面正文）→ 请求时拼 `RECENT CONTEXT`（最多 3 组、约 700 字、fenced 不可信数据）；面板查看/清除
- 自动存储管理
- 跨标签页状态同步
- 内存使用优化
- 权限范围：访问 DeepSeek API 与当前网页（`host_permissions` 声明 https API 与 http/https 页面，通过 `chrome.scripting` 读取，不注入常驻内容脚本）；`debugger` 是安装必需的权限（Chrome 不支持把它作为可选权限），实际 CDP 调用由侧边栏“可信输入”开关控制；语音输入不新增 manifest 权限，麦克风由浏览器自己的权限提示单独授权

## 隐私说明

- 所有对话数据仅保存在本地浏览器中
- API Key 使用 Chrome 同步存储，确保安全
- 不收集任何用户数据
- 语音输入使用浏览器提供的 Web Speech API；音频可能由浏览器发送给其语音识别服务。开启高准确度识别时，语音对话每句录音还会发送到 DeepSeek ASR（`api.deepseek.com/v1/tools/asr`）复核转写；选择 DeepSeek 朗读声音时，回复文本会发送到 `api.deepseek.com/v1/tools/tts` 合成音频。WebCopilot 不保存录音。听写模式下识别文字只写入输入框，只有你点击发送后才会作为消息发送；语音对话模式会在停顿后自动发送，回复文本会逐句交给浏览器语音合成朗读
- 开启 FreeHand 并调用 `browser read` / `find` / `snapshot` 等动作时，当前网页的标题、URL、可见正文、控件名与值（snapshot，密码值已打码；以及可选的链接、选中文本）会作为工具结果随请求发送给 DeepSeek API，用于生成回答
- `personalMemory` 画像保存在本机 `chrome.storage.local`；开启 Personal Memory 时会随每次请求的 system prompt 发送给 DeepSeek（普通聊天与 FreeHand 都发送）。开启观察时，URL / 标题 / 停留时间只在本机 `personalObservations` 保存（7 天）；最近最多 3 组观察摘要（外加当前页标题/站点）会作为 `RECENT CONTEXT` 随请求发送给 DeepSeek API。关闭观察即停止记录，可在「记忆」面板清除
- 启用可信输入（`browser cdp`）不会额外上传页面数据；它让模型在本地 Chrome 中发送调试器命令（CDP），命令参数与结果会作为工具消息发送给 DeepSeek API，作用与普通工具结果相同

## 开发说明

### 项目结构

```
├── manifest.json      # 扩展配置文件
├── background.js      # 后台服务脚本（侧边栏开关、右键菜单、快捷键、观察「此刻」的活跃标签页采集）
├── popup.html         # 设置页（首次配置 / 右键"选项"进入）
├── popup.js           # 设置页逻辑
├── permission.html    # 可选的所有网站读取权限页
├── permission.js      # 可选网页读取权限的申请与状态
├── settings.css       # 设置页/授权页共用样式
├── sidebar.html       # 侧边栏界面（Chrome 原生 Side Panel、Personal Memory 面板）
├── sidebar.js         # 侧边栏逻辑（含 FreeHand 模式 UI、Personal Memory 面板）
├── voice.js           # 语音输入：Web Speech API 控制器、转写拼接、朗读文本清理与错误映射
├── voice-permission.html # 麦克风权限引导页
├── voice-permission.js # 麦克风权限申请与状态检查
├── freehand.js        # FreeHand 浏览器代理核心：DeepSeek 流式工具调用循环、browser/context/memory 工具
├── personal.js        # Memory 纯逻辑：记忆 prompt、对话上下文、观察规范化/聚合、“此刻”上下文 prompt
├── markdown.js        # Markdown 解析器
├── tests/
│   ├── freehand.test.js           # FreeHand 核心 Node 单元测试（23 个）
│   ├── personal.test.js           # Memory 纯逻辑测试（8 个：记忆 / 对话 / 观察 / 此刻 / 自反思 / 世界时钟 / 世界摘要）
│   ├── personal-background.test.js # 观察器的 background 集成测试（vm + stub chrome）
│   └── voice.test.js              # 语音输入控制器与转写纯逻辑测试（13 个）
├── THIRD_PARTY_NOTICES.md
└── images/           # 图标资源
    ├── icon30.png
    ├── icon60.png
    └── icon90.png
```

### 本地开发

1. 克隆项目到本地
2. 修改代码后，在 Chrome 扩展管理页面点击"重新加载"
3. 如需调试：
   - 后台脚本：扩展管理页面点击"查看视图：服务工作进程"
   - 设置页：右键扩展图标，选择"选项"后右键检查
   - 侧边栏：在打开的侧边栏内右键，选择"检查"

### 测试

核心逻辑有 Node 单元测试（需要 Node 18+，用到全局 `Response`）：

```bash
node --test tests/voice.test.js tests/freehand.test.js tests/personal.test.js tests/personal-background.test.js
```

## 注意事项

- 扩展需要 DeepSeek API Key 才能使用
- 需要 Chrome 114 及以上版本（Side Panel API）
- 侧边栏为 Chrome 原生面板，任何页面（包括 Chrome 主页）均可打开；快捷键翻译选中文本仅支持普通网页
- 语音输入需要 Chrome / Edge 等支持 Web Speech API 的浏览器，依赖浏览器语音服务（通常需要网络）；语音对话的朗读默认使用浏览器 `speechSynthesis`，选中 DeepSeek 声音后用 `api.deepseek.com/v1/tools/tts`（同一 API Key，按字符计费，失败回退浏览器朗读）。自动发送在听错时有风险，所以语音对话模式默认关闭。识别语言默认跟随浏览器，也可在设置页选择有限的预设语言。对话中朗读时点麦克风或按空格可打断，朗读期间不会启动识别并会在读完后自动继续聆听；自动语音插话暂未启用（回声消除不可靠，会把它自己的朗读识别成用户输入）。没有唤醒词 / 常驻监听；思考阶段点麦克风会退出会话。端点判断仍是文字启发式，不是语义 endpoint。麦克风权限由浏览器单独管理
- 高准确度识别依赖 DeepSeek ASR（同一个 DeepSeek API Key，按音频时长计费，最多 120 秒 / 8 MiB；非流式，但会在 final 时提前快照上传，返回后把文本写回输入框并重新开始动态停顿；失败 / 超时退回浏览器转写）。语音对话中可在设置页关闭。端点只看文字与动态停顿，不做音量门控。
- FreeHand 读取当前标签页依赖点击扩展图标时授予的 `activeTab` 临时权限（切换/刷新标签页后重新点击图标）；想读取任意标签页，可在设置页授予 http/https 的所有网站权限；`chrome://`、Chrome 网上应用店、PDF 查看器等浏览器保留页面无法读取
- FreeHand 的模型接口目前只支持 DeepSeek；联网搜索、API 协议等原有设置照常适用于普通聊天
- 建议将对话内容定期备份，避免数据丢失

## 许可证

MIT License
