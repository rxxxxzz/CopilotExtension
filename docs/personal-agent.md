# Personal Agent · 框架审视

> 2026-12-29 · 面向 WebCopilot 下一阶段
> 纲领：**Less is More**。不是把 FreeHand 换成另一个产品，而是让 FreeHand 的循环成为整个产品的地基。

## 一、这次审视的结论

当前框架已经有很好的零件：一个 FreeHand 循环、一份 Memory、一个可编辑的 `context`、一条可打断的语音对话。问题不在零件少，而在**同一个产品有两套对话引擎、两条 Memory 写入路径，以及一个必须由用户先想起的 FreeHand 开关**。

Personal Agent 不应该是一个新页面、新 agent 或第四种模式。它应该是：

> **用户只说一件事。系统把这件事送进同一个 FreeHand 循环；模型自己决定是否读网页、改 context、写 Memory。文字和语音只是同一回合的不同入口。**

这次先做一次减法，把这句话变成代码事实：

1. DeepSeek 兼容协议的每个对话回合都走 FreeHand 循环，不再先判断“是不是 FreeHand 模式”。
2. 移除对话后的异步 reflection。Memory 只在循环内由 `memory` 工具改写（用户仍然可以在面板里直接编辑）。
3. 移除侧栏的 FreeHand 开关和设置页的“启用 FreeHand 模式”。语音与文字因此不需要先切换模式就能使用浏览器工具和 Memory。

Anthropic 协议暂时仍走原有普通聊天路径（联网搜索用它），因为它还没有接入 provider adapter。这是保留的过渡路径，不是 Personal Agent 的目标形态；目标仍是同一个循环适配不同 provider。

## 二、动手之前的框架

```
用户（文字 / 语音 / 页面）
        │
        ├─ 普通 Chat ─────── buildApiRequest ── SSE ── UI
        │      （OpenAI / Anthropic + web_search）
        │
        └─ FreeHand 开 ──── runFreeHandAgent ── browser / context / memory ── UI
                                 │
成功回复后（两种路径都有）→ scheduleMemoryReflection ── 再请求一次模型 ── 覆盖 Memory
```

- `sidebar.js`（约 3659 行）同时是会话 UI、两条模型循环的集成层、Memory 面板和语音对话的状态机。
- `freehand.js` 已经具有可复用的 turn 核心：一轮一循环、工具结果回填、可编辑的 `context`、每步用量。
- `personal.js` 已经守住一份可读、可编辑、可清空的 Memory；观察日志只在请求时变成“此刻”。
- 语音输入与语音对话均已通过 `sendMessage()` 进入同一回合，不是另一套对话历史。

所以真正需要收敛的不是功能，而是**入口和写入路径**。

## 三、四处不自然的地方

### 1. 用户要先选“引擎”，自然语言才配得上工具

侧栏的 `FreeHand · 开 / 关` 决定模型有没有 `browser` 与 `memory`。同样一句“帮我看看这个页面”，关着时只能聊天，开着时才能读。语音对话也继承了这个开关：先用麦克风说话的人，还得先记得点按钮。

这不是自然交互。自然交互首先不是“更多语音效果”，而是**意图不需要翻译成模式**。模型已经从上下文和工具描述里知道该不该读页面，harness 不需要替它先做一次模式判断。

### 2. Memory 有两个自动写入口

当 `memory` 工具已经存在时，成功回合后还有一次隐藏的非流式 reflection：它带着当前 Memory、最近一轮、近期对话、观察摘要、当前页再请求一次模型，得到完整新文本后覆盖 Memory。它带来：

- 每个成功回合多一次模型调用与计费、一段额外延迟（即使回复已经结束）；
- 一份在 UI 里说不清的并发状态：排队、running、跳过、失败、更新；
- 同一件事有两个自动写入者：模型在循环里有意识地写，或 harness 在回合后偷偷写；
- 反思 prompt 的输入和主循环的输入高度重复，却各自演化。

“Memory 是 agent 自己的记忆”应意味着：**它在这一回合里决定要不要记，写入口只有它手里的 `memory` 工具。** 用户手写仍然优先。观察日志只读进入“此刻”，不自动改写 Memory。没有后台写入，没有“刚刚你看到前”的另一份延迟。

### 3. 上下文是拼接出来的字符串，而不是清晰的层

请求前由 `buildNowContextForRequest()` 把世界时钟、其他近期对话、最近 24h 观察、7 天站点摘要拼在一起；`buildSystemPrompt()` 再拼 Memory 与 voice prompt；反思又把同一批东西传一遍。它现在能用，但每加一个渠道就会多一种字符串口。

这次不新增 context manager。先把层数说清楚：**可长期保留的（Memory）、当前可观察的（此刻 / 对话）、本回合可编辑的（`context`）**。前两层进 system prompt，第三层就是 FreeHand 的 editable messages。以后 provider adapter 或上下文预算都应该围绕这三层，而不是再加 prompt 片段。

### 4. 自然交互还只有一个“语音模式”

语音的基本链路已成立：听写、动态停顿发送、流式朗读、继续聆听。它没有另存历史，也复用 `sendMessage()`。但用户的自然表达被三个开关切开：FreeHand、语音对话、Auto-Approve；而工具操作仍需要点击确认条。这次不写一个更长的语音状态机；这次让**说话直接进入完整的 agent 回合**。之后才值得讨论语音确认的可听化、可打断朗读、语音与打字混用，以及跨回合的工作记忆。

## 四、目标骨架

```
文字 / 语音 / 当前页面
          │
          ▼
     sendMessage（唯一的回合入口）
          │
          ├── 本轮上下文（profile + 此刻 + 对话）
          ▼
   FreeHand 循环（唯一的 DeepSeek 对话引擎）
     ├─ browser  → 页面 / 标签页（改动前由 harness 确认）
     ├─ context  → 只编辑本回合 transcript
     └─ memory   → 唯一的自动 Memory 写入口
          │
          ▼
     最终回复 → 同一份消息历史 → 文字 UI / 语音朗读
```

**边界：**

| 层 | 保存什么 | 谁能写 | 何时进入请求 |
| --- | --- | --- | --- |
| Memory | 一小份第一人称理解（关于你、对话、世界），≤2400 字 | 用户 / `memory` 工具 | Memory 开启时每次都带 |
| 此刻 | 最近浏览标题、站点、停留时长（opt-in，≤7 天） | background 观察器 | 观察开启时按预算拼入 |
| 对话 | 其他近期会话的最后一轮（≤3 个） | 会话消息 | 每次请求时按预算带入 |
| context | 本回合消息与工具结果 | 模型可 replace / drop | 仅本回合 |

不新增存储、向量库、planner、任务队列、后台 curator。`browser` 仍然是唯一的环境工具；`cdp` 仍然是可信输入的逃生通道；确认条仍然是写操作的边界。

## 五、这次落地的增量

- **统一回合路由**：OpenAI 兼容协议下，所有消息直接进入 `runFreehandAgent`；Anthropic 兼容协议保留普通聊天与 web_search。`shouldUsePersonalAgent()` 是唯一的路由判断。
- **移除 FreeHand 模式开关**：`freehandEnabled` 不再读取、不再写入设置。侧栏只保留工具能力按钮（可信输入、自动允许、记忆）与确认条。
- **移除 reflection**：删除 `buildMemoryReflectionMessages` / `parseMemoryReflectionResponse` / `scheduleMemoryReflection` 及面板的“最近反思”状态；主循环 prompt 要求模型在结束前把值得留下的理解用 `memory` 写入，且不向用户播报这份整理。
- **自然交互的收益**：文字和语音都进入完整 agent，工具 / Memory 不再需要先开 FreeHand。语音状态机本身这次不改，它已经与 `sendMessage()` 共用回合。
- **用户编辑优先**：回合开始时记下 Memory 的 `updatedAt`；如果用户或另一个侧栏在回合中途改过 Memory，本次 `memory` 写入被拒绝，不覆盖新内容。
- **可验证的不变量**：关闭 Memory 时不注入 Memory、不暴露 `memory` 工具；关闭观察时不带“此刻”；写操作仍需确认；工具与观察内容仍是不可信数据。

验证：45/45 Node 单测通过。真实 Chrome 扩展冒烟确认：设置页与侧栏没有旧开关；`freehandEnabled: false` 时发送消息仍进入带 `browser,context,memory` 工具的循环；一次要求记住内容的回合只发生两次请求（memory 工具轮 + 最终回复），写入 Memory 并正常显示步骤，没有第三次 reflection 请求。

## 六、明确不做的方向

- 不做第二种 planner / decider 或后台任务队列；
- 不做向量检索、RAG、任务技能库；
- 不做常驻屏幕流、默认网页正文采集、后台自动点击；
- 不把语音再做成一套独立会话；
- 不为了“更智能”再增加一种 Memory。

## 七、下一步（按价值排序）

1. **Provider adapter**：让 Anthropic 协议也进入同一个循环；然后用同一组测试跑两种 provider。先做 `buildRequest` / stream event 适配，不改循环本身。
2. **自然交互的窄实验**：语音对话中通过可听提示呈现确认条、打断后继续上一件事的能力；只在回声消除可靠时再讨论免点击插话。
3. **验证 Memory 在循环内更新的质量**：用固定脚本对比“工具内更新”与旧 reflection 的覆盖、准确性、延迟、额外调用次数与用户纠正率；不合格再加极小的人工入口，不偷偷恢复第二次调用。
4. **跨回合工作记忆**：只在 Memory 仍不够用时重新讨论；优先考虑模型显式维护的一小块可编辑文字，不新增自动记忆库。
