# WebCopilot

一个基于 DeepSeek API 的浏览器扩展，提供便捷的侧边栏 AI 对话功能。

📐 想先看整体架构、数据流与权限模型？请读 [BIGPICTURE.md](BIGPICTURE.md)。

## 功能特点

- 🚀 快速访问：点击扩展图标即打开 Chrome 原生侧边栏，任何页面均可用（包括 Chrome 主页与 chrome:// 页面）
- 🖐 FreeHand 浏览器代理（实验）：按开源 [microsoft/FreeHand](https://github.com/microsoft/FreeHand) 的极简 agent harness 设计原生实现——默认用 **DOM + ARIA snapshot + ref** 读写页面（不调用 debugger），也可读取当前网页、选中文本、标签页，并按需查找/滚动/打开/切换/点击；集成 `chrome.debugger` 的通用 `cdp` 可信输入通道（真实鼠标/键盘事件、拖拽；`debugger` 是安装必需权限，侧边栏一键开关）；还可自行改写上下文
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

### API 协议与联网搜索

设置页中可选择两种 API 协议（均为 DeepSeek 官方端点）：

- **OpenAI 兼容**（默认）：`api.deepseek.com/v1/chat/completions`，默认模型 `deepseek-chat`
- **Anthropic 兼容**：`api.deepseek.com/anthropic/v1/messages`，默认模型 `deepseek-flash`，可选 `deepseek-v4-pro`

Anthropic 协议下可勾选**启用联网搜索**：请求会声明 `web_search` 服务端工具，由 DeepSeek 服务端执行搜索并将结果供模型引用（状态栏会提示"正在联网搜索..."）。注意：搜索与后续摘要均产生额外费用。模型名可切换（`deepseek-chat` / `deepseek-flash` / `deepseek-reasoner` / `deepseek-v4-pro`）。

### FreeHand 浏览器代理

侧边栏输入框上方的 **FreeHand** 按钮（或在设置页勾选“启用 FreeHand 浏览器代理”）可以打开该模式。开启后，模型（目前仅支持 DeepSeek）会在一个回合里循环调用工具，直到给出最终回答：

1. 模型收到你的问题和 `browser`、`context` 两个工具。
2. 默认先用 `browser snapshot` 读取 DOM + ARIA 控件树（带 `e1…` ref），再用 `browser act` 按 ref 点击、填写、选择；也可读取当前网页（`browser read`）、查看标签页、读取选中文本等。
3. 工具结果被追加回上下文；模型可以调用 `context` 查看、改写、删除本轮上下文（类似 FreeHand 可编辑的 transcript），然后继续。
4. 模型不再调用工具时，它的文本回复就是最终回答。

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
- FreeHand 浏览器代理：DeepSeek 流式 function calling（累积 `tool_calls`、回传 `reasoning_content`）、DOM + ARIA snapshot + ref 操作、通用 CDP 可信输入、模型可编辑上下文、`tool_calls`/`tool` 消息配对修复
- 自动存储管理
- 跨标签页状态同步
- 内存使用优化
- 权限范围：访问 DeepSeek API 与当前网页（`host_permissions` 声明 https API 与 http/https 页面，通过 `chrome.scripting` 读取，不注入常驻内容脚本）；`debugger` 是安装必需的权限（Chrome 不支持把它作为可选权限），实际 CDP 调用由侧边栏“可信输入”开关控制

## 隐私说明

- 所有对话数据仅保存在本地浏览器中
- API Key 使用 Chrome 同步存储，确保安全
- 不收集任何用户数据
- 开启 FreeHand 并调用 `browser read` / `find` / `snapshot` 等动作时，当前网页的标题、URL、可见正文、控件名与值（snapshot，密码值已打码；以及可选的链接、选中文本）会作为工具结果随请求发送给 DeepSeek API，用于生成回答
- 启用可信输入（`browser cdp`）不会额外上传页面数据；它让模型在本地 Chrome 中发送调试器命令（CDP），命令参数与结果会作为工具消息发送给 DeepSeek API，作用与普通工具结果相同

## 开发说明

### 项目结构

```
├── manifest.json      # 扩展配置文件
├── background.js      # 后台服务脚本（侧边栏开关、右键菜单、快捷键）
├── popup.html         # 设置页（首次配置 / 右键"选项"进入）
├── popup.js           # 设置页逻辑
├── permission.html    # 可选的所有网站读取权限页
├── permission.js      # 可选网页读取权限的申请与状态
├── settings.css       # 设置页/授权页共用样式
├── sidebar.html       # 侧边栏界面（Chrome 原生 Side Panel）
├── sidebar.js         # 侧边栏逻辑（含 FreeHand 模式 UI）
├── freehand.js        # FreeHand 浏览器代理核心：DeepSeek 流式工具调用循环、browser/context 工具
├── markdown.js        # Markdown 解析器
├── tests/
│   └── freehand.test.js  # FreeHand 核心逻辑的 Node 单元测试（18 个）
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

FreeHand 的核心逻辑（SSE 解析、工具调用循环、上下文改写、页面抽取、snapshot/act、浏览器工具分发、CDP 可信输入命令/事件引用）有 Node 单元测试（需要 Node 18+，用到全局 `Response`）：

```bash
node --test tests/freehand.test.js
```

## 注意事项

- 扩展需要 DeepSeek API Key 才能使用
- 需要 Chrome 114 及以上版本（Side Panel API）
- 侧边栏为 Chrome 原生面板，任何页面（包括 Chrome 主页）均可打开；快捷键翻译选中文本仅支持普通网页
- FreeHand 读取当前标签页依赖点击扩展图标时授予的 `activeTab` 临时权限（切换/刷新标签页后重新点击图标）；想读取任意标签页，可在设置页授予 http/https 的所有网站权限；`chrome://`、Chrome 网上应用店、PDF 查看器等浏览器保留页面无法读取
- FreeHand 的模型接口目前只支持 DeepSeek；联网搜索、API 协议等原有设置照常适用于普通聊天
- 建议将对话内容定期备份，避免数据丢失

## 许可证

MIT License
