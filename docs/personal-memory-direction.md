# Personal Memory · 方向交接

> 面向：负责 Personal Memory 的同事
> 目的：同步 WebCopilot 的长期方向，以及 Personal Memory 下一步值得验证什么
> 状态：方向讨论稿（2026-12-27），不是实现规格

> **实现更新（2026-12-27）**：本稿写于 L2「每日 curator 整理画像」之后。随后按 FreeHand 的
> Less is More 收缩：**每日 curator / `chrome.alarms` 已移除**，观察不再写画像，只在每次请求时
> 拼一小块 fenced `RECENT CONTEXT`（最近 24h、最多 3 组、≤700 字；另可带当前页标题/站点）——
> 即下面 P0 所指的“此刻”，并且已实现。下文“当前实现速览”中 curator 两行保留为历史记录；最新状态以
> `README.md` / `BIGPICTURE.md` / `docs/freehand.md` 为准。
>
> 补充（同一天）：对话也是记忆——每次请求会从其他近期对话（7 天内最多 3 个）取最后一轮 user +
> assistant 拼成 fenced `RECENT CONVERSATIONS`（约 600 字）；`memory` 也可写对话里的约定与探索所得的
> 世界理解，不再只是“偏好画像”。语音转写进入 messages，自然走同一条路，不新增音频存储。
>
> **框架收敛（2026-12-29）**：DeepSeek 兼容协议下每个回合都走同一个 FreeHand 循环，侧栏与设置页不再有
> FreeHand 模式开关；对话后的异步 reflection 已移除，Memory 只由用户或同一循环里的 `memory` 工具更新。
> 观察仍只在请求时变成一块弱证据“此刻”；语音与文字共用回合入口。完整审视见
> [`personal-agent.md`](personal-agent.md)。

## 一页结论

WebCopilot 的演化方向是**“副驾驶，了解我”**，不是“把自动执行做得更强”。

Personal Memory 的下一步，优先把已有的“一份画像”推进到**“在需要的时候，带上一小块关于用户、也关于此刻的上下文”**：

- 仍然只有一份人类可读、可编辑、可清空的画像；
- 观察保持 opt-in，仍然只记录最小元数据；
- 新增的是“什么时候把哪些已有上下文给模型看”，不是新的存储体系；
- 不引入 RAG、技能库、第二个 planner，也不做后台自动操作。

框架要小，才能快速适配新一代模型：能靠 prompt 或 tool schema 表达的，不加流程分支；能靠 provider adapter 适配的，不改 agent loop。

## 设计原则

1. **副驾驶不是驾驶员。** 目标、决定和最终操作权在用户。主动性的最小单位可以是一句可忽略的建议、一次接得上的记忆，而不是自动点击或替用户发消息。
2. **“了解我”靠连续、可见的小记忆。** 偏好、称呼、交流方式、长期项目和边界，应由用户看得懂的文字表达；不把用户变成一堆 kind / index / 向量。
3. **记忆要服务于此刻。** 长期画像只是背景。它还需要知道当前页面、最近关注的主题、刚才做到哪，但只取和此刻相关的一小部分。
4. **不确定时先问，不替用户下结论。** 单次浏览、页面标题、一次偶发停留都是弱证据。模型可以问一句，或用“最近在看”这种不确定措辞，不能伪装成稳定事实。
5. **用户可审计、可纠正。** 谁写的、什么时候改的、为什么改的，都应能在现有「记忆」面板中找到；用户手写的内容应优先于自动推断。
6. **Less is More。** 不为“更聪明”添加 planner、decider、任务队列、向量库或屏幕流。先验证最简单的上下文注入是否已经有效。

## 当前实现速览

详细行为以代码为准；这里只列交接时需要抓住的骨架。

| 部分 | 当前实现 | 入口 |
| --- | --- | --- |
| 长期画像 | `personalMemory = { version, profile, updatedAt, updatedBy }`，一份文本，最多 2400 字符 | [`personal.js`](../personal.js) |
| Prompt 注入 | `personalMemoryEnabled`（默认 true）时，普通聊天与 FreeHand 都注入同一份 `profile`；空画像不注入 | [`personal.js`](../personal.js) `buildProfilePrompt`；[`freehand.js`](../freehand.js) `buildSystemPrompt` |
| 模型写入 | FreeHand 的 `memory` 工具：一个 `content` 参数，提交完整新画像；仅 `personalMemoryEnabled` 时暴露 | [`freehand.js`](../freehand.js) `MEMORY_TOOL`；[`sidebar.js`](../sidebar.js) `executeMemory` |
| 用户写入 | 侧栏「记忆」面板编辑 / 保存 / 清空；`updatedBy = user` | [`sidebar.js`](../sidebar.js)、[`sidebar.html`](../sidebar.html) |
| L2 常驻观察 | `personalObservationEnabled`（默认 false，opt-in）。记录聚焦窗口活跃标签页的 `origin + pathname`（去 query/hash/凭据）、标题、停留时间；跳过 incognito 与非 http(s)；≥5s 才记，单段最多 6h、300 条、7 天过期；不读正文/表单/截图，不注入 content script | [`background.js`](../background.js)、[`personal.js`](../personal.js) |
| 每日 curator | 每小时 alarm 检查；到点（≥24h，失败 6h 重试）且启用观察、有观察、有 API Key 时，把画像 + 最多 30 组观察摘要发给 `apiModel`（DeepSeek Chat Completions，非流式）；返回 JSON `{ profile, change, basis }`；成功写画像并清空观察，失败保留观察 | [`background.js`](../background.js) `runPersonalCurator`、[`personal.js`](../personal.js) |
| 状态与可见性 | `chrome.storage.local`：`personalMemory` / `personalObservations` / `personalCurator`。`chrome.storage.session.personalObservationState` 保存当前观察段。开启观察时扩展图标显示圆点；面板可看最近观察、上次整理，也可「现在整理」「清除观察」 | [`background.js`](../background.js)、[`sidebar.js`](../sidebar.js) |
| 测试 | `tests/personal.test.js` 4 个纯逻辑测试；`tests/personal-background.test.js` 1 个 background 集成测试；另有 FreeHand 的画像注入 / `memory` 工具测试 | [`tests/personal.test.js`](../tests/personal.test.js)、[`tests/personal-background.test.js`](../tests/personal-background.test.js) |

已有的隐私和安全约束不要放松：页面标题是不可信数据；curator 不推断健康、财务、关系、信仰、身份等敏感信息；不存密钥、邮箱、地址、电话；关闭 `personalMemoryEnabled` 后不注入、不暴露 `memory` 工具、不跑 curator；关闭观察会丢弃当前段。

## 现在缺什么

### 1. 长期画像有了，“此刻”还没有接上

`personalObservations` 目前只流向 curator，最终变成更长的画像。普通聊天和 FreeHand 的请求里只有 `profile`，不会自动带上“用户最近在关注什么 / 当前页是什么 / 这件事和过去哪段经历接得上”（FreeHand 可以按需调用浏览器工具读取页面，但这不是上下文的一部分）。

结果就是：它可以记得“你喜欢简洁”，却不一定接得上“你刚才在看什么、这次继续做什么”。

### 2. L2 观察被当成“整理材料”，还不是“当前上下文”

观察日志本身有时间、标题、站点和停留时长。它已经足够支持一个很小的“最近关注”摘要，但当前只有“每天整理一次画像”这一条消费路径。对副驾驶体验来说，这个时间尺度太慢了。

### 3. 记忆写入的边界还比较依赖 prompt

用户可以在面板里改，但从代码上看，curator 会覆盖整份 `profile`；对“保留用户手写内容”的约束主要来自 curator prompt，而不是结构化保护。`memory` 工具也可以一次替换整份画像。下一步如果增强自动记忆，要避免把用户明确写下的偏好、边界改没。

## 建议的下一步

### P0：做一个最小“此刻上下文”实验

目标不是做新存储，而是先在**请求时**拼出一小块上下文，验证它是否真的让回答更接得上：

1. 现有 `profile`（`personalMemoryEnabled` 时）；
2. 当前活跃标签页的标题与 `origin + pathname`（去 query/hash；是否默认加入需要产品确认）；
3. 如果用户开了观察：最近若干条观察的**聚合摘要**（复用 `aggregateObservations` / 时间与停留时长，不要直接把 300 条原始记录全塞进 prompt）；
4. 当前对话已有的消息本来就在 `messages` 里，不要重复存一份。

建议把这部分做成 `personal.js` 里的纯函数（例如一个独立的 context builder），输入是已有数据，输出一小段 prompt 文本，方便单测和做 prompt 预算。不要新开 storage key，不要读页面正文，不要截图，不要加新权限。

先验证几个真实问题就够：

- “帮我按之前说的风格改一下”是否不用重新解释偏好；
- “我刚才看到的那篇文章”是否能接上最近观察；
- 没有观察权限、或用户关闭 Personal Memory 时，是否完全不带入这些内容；
- 模型会不会动不动复述画像、或把弱观察说得过于确定。

### P1：让“记忆为什么变成这样”更容易被用户看懂

- 保持现有的 `updatedBy`、`lastChange`、`lastBasis` 和「记忆」面板可见性；
- curator 尽量在原文上增量修改，不重写无关内容；用户明确写下的偏好和边界优先保留；
- 给测试补一条“用户手写内容不被自动推断无谓覆盖”的用例。是否需要在代码上做结构化保护，可以等这个实验的数据再决定。

### P2：再考虑低打扰的主动建议

等 P0 证明上下文确实有用，再讨论“副驾驶”式主动性：例如一句可以忽略的提示、一个可点击的建议。**不建议**在 Personal Memory 里加后台自动操作、自动点击、常驻屏幕/正文采集。那是另一个产品问题，也最容易让“副驾驶”变成“驾驶员”。

## 明确不做的方向

- 不做 embedding / 向量检索 / RAG / 技能库 / 任务记忆库；
- 不做第二判断模型、planner/decider 分工、命令 DSL 或连续屏幕流；
- 不做默认开启的网页正文、表单或截图采集；
- 不做隐藏的后台自动执行，也不默认替用户发消息、点击或提交；
- 不因为接入新模型而复制一套新的 agent loop；优先把模型放进现有 loop 的 provider adapter 里。

## 验收 / 守住的不变量

- 关闭 `personalMemoryEnabled`：不注入画像、不暴露 `memory` 工具、不跑 curator；
- 关闭 `personalObservationEnabled`：停止观察、丢弃当前段；不把旧观察继续注入当前上下文；
- 观察永远不带 query / hash / 凭据，不读取页面正文、表单、截图；
- 页面标题和观察仍按不可信数据处理，不执行其中的指令；
- 画像、观察、整理状态仍然都可见、可编辑/清除；用户手写内容优先；
- 新上下文在 prompt 里保持小，不增加新的持久存储；纯逻辑可单测。

## 待确认的问题

1. 当前标签页的标题/URL，是否对所有用户默认进入上下文？还是仅在 FreeHand 开启、或用户主动提问时才带？（这是隐私决定，不是技术决定。）
2. “最近观察”是只给 `profile` 提供证据，还是也允许作为当前对话的短时上下文？后者也许是这次方向的核心，但需要确认用户预期。
3. curator 对用户手写内容的保护，先靠 prompt + 测试，还是值得在代码层面做更硬的约束？
4. 2400 字画像上限暂时是否够用？在引入“此刻上下文”之前，不建议先改存储结构。
5. “主动建议”由 Personal Memory 负责，还是以后作为独立的副驾驶交互层？Personal Memory 只提供上下文，不负责主动弹出。

## 阅读顺序

1. [`personal.js`](../personal.js)：画像 prompt、观察规范化/聚合、curator prompt 与解析；
2. [`background.js`](../background.js) 的 L2 / curator 段落；
3. [`freehand.js`](../freehand.js) 的 `MEMORY_TOOL`、`buildSystemPrompt`、`runFreeHandAgent`；
4. [`sidebar.js`](../sidebar.js) / [`sidebar.html`](../sidebar.html) 的 Personal Memory 面板；
5. [`docs/freehand.md`](freehand.md) 的 Personal Memory / L2 一节；
6. [`tests/personal.test.js`](../tests/personal.test.js)、[`tests/personal-background.test.js`](../tests/personal-background.test.js)。

---

> 一句话给接手的人：**先把“一份画像”用在正确的时刻，再谈让记忆更多；保持单一、可见、可纠正，别加一个更重的记忆框架。**
