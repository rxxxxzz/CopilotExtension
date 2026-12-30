# WebCopilot

Chrome 侧边栏里的 **Personal Agent**：用 DeepSeek 对话，按需读写网页、整理上下文，并记住关于你的事。

架构与设计见 [BIGPICTURE.md](BIGPICTURE.md)；框架审视见 [docs/personal-agent.md](docs/personal-agent.md)；FreeHand 工具与 Memory 细节见 [docs/freehand.md](docs/freehand.md)。

## 功能

- **Personal Agent（FreeHand 内核）**：无论 OpenAI 兼容还是 Anthropic 兼容协议，每个回合都在同一个 FreeHand 循环里运行；模型自行决定是否调用 `browser`（DOM + ARIA snapshot/act、通用 `cdp` 可信输入）、`context`（本回合可编辑上下文）或 `memory`（长期记忆）。写操作默认在侧栏确认。
- **Memory**：一份可编辑、可清空的第一人称 Memory，常驻上下文。模型在同一个循环里用 `memory` 工具更新；近期其他对话和可选的「此刻」观察只作为弱证据上下文。没有对话后的隐藏 reflection。
- **语音**：支持听写和连续的语音对话——动态停顿后自动发送，回复逐句流式朗读并继续聆听；可点麦克风或按空格打断，`Esc` 退出。语音对话默认关闭。
- **对话**：多会话、流式 Markdown、浅色/深色主题、自动保存；支持 OpenAI 兼容与 Anthropic 兼容协议（只切换模型接入端点与请求格式，不改变 Agent / Chat 模式），后者可开启服务端联网搜索。
- **轻量**：Manifest V3、Chrome 原生 Side Panel、无构建步骤、无第三方运行时依赖；可选本地 Kokoro 音色包只留在本机，不入库。

## 安装

1. 准备 Chrome 114+，打开 `chrome://extensions/`，开启右上角「开发者模式」。
2. 点击「加载已解压的扩展程序」，选择本项目目录。
3. 首次点击扩展图标会弹出设置页；填入 DeepSeek API Key 并保存。
4. 之后点击扩展图标即可打开侧边栏。右键图标 →「选项」可再次修改设置。

读取当前标签页依赖点击扩展图标时获得的 `activeTab` 临时权限；切换或刷新标签页后重新点一下图标即可。要读取其他标签页，可在设置中授权所有网站。`chrome://`、Chrome 网上应用店等浏览器保留页面无法读取。

## 使用

点击扩展图标打开侧边栏。输入框支持 `Enter` 发送、`Shift+Enter` 换行；顶部 `+` 新建对话，`≡` 折叠列表。API、Agent、Memory 与语音选项在设置页管理。

### Personal Agent

无论使用哪种 API 协议，文字和语音都进入同一个 Agent 回合，不再需要先打开 FreeHand 模式。模型默认用 `browser snapshot` + `act` 按 ref 交互，也可以读取当前页、标签页、选中文本，查找、滚动、打开链接，或自行编辑本轮 `context`。

- `click`、`act` 的 click/fill/select/press 和 `cdp` 默认需要确认条允许；**一键允许**只放行当前回合。
- 侧栏可开启持久的 **自动允许（Auto-Approve）**，默认关闭，只应在信任当前页面时使用。
- **可信输入（CDP）** 默认关闭，通过侧栏开关启用；它使用安装必需的 `debugger` 权限发送真实输入事件，能力很强。
- Anthropic 兼容协议同样进入 Agent 循环，也可在设置中开启服务端联网搜索（`web_search`）；协议不是 Agent / Chat 模式。完整动作表与权限模型见 [docs/freehand.md](docs/freehand.md)。

### Memory 与观察「此刻」

侧栏「记忆」按钮打开 Memory 面板：可直接编辑、保存、清空，并查看世界时钟、上次请求带入的上下文和最近观察。

- Memory 最多 2400 字。模型在给出最终答复前，若从这轮对话或探索中得到了值得留下的理解，会用 `memory` 工具更新它；没有值得记的就不写。用户中途改过 Memory 时，本轮后续写入会被拒绝。
- Memory 开启时，每次请求还会带入其他近期对话的最后一轮（7 天内最多 3 个，`RECENT CONVERSATIONS`）。
- 设置页可开启**观察「此刻」（默认关闭）**：只在本机记录活跃标签页的标题、地址（去掉 query/hash）和停留时长，不读取页面正文、表单或截图。最近 24 小时最多 3 组观察 + 当前页会作为弱证据上下文进入请求；原始观察最多 300 条、7 天过期，可随时清除。
- 关闭 Memory 后不注入 Memory / 近期对话 / 此刻，也不再提供 `memory` 工具；数据保留。

### 语音

输入框右侧的麦克风默认是**听写**：语音实时写入光标处，不自动发送。设置页可开启**语音对话模式**（默认关闭）：说完后按语气稍停再自动发送，回复边生成边逐句朗读，读完自动继续聆听。朗读期间不启动识别；点麦克风或按空格可打断，`Esc` 退出。

- 需要 Chrome / Edge 等支持 Web Speech API 的浏览器；识别语言可在设置中选择。
- 语音对话使用 **高准确度识别（DeepSeek ASR，默认开启，可在设置关闭）**：浏览器给出 final 后，把录音快照发到 `/v1/tools/asr` 复核；复核文本写回输入框后才重新开始发送计时。失败或超时退回浏览器转写。
- **级联语音输入**：语音对话另跑一个本地 **Silero VAD v6**（WebAudio + ONNX，音频不离开本机）作为第一层门。用户重新开口时先用 `speechstart`/VAD 撤销发送计时；VAD 判定仍在说话时，文字计时不会提前发送；未登记声纹时，TTS 播放满 600ms 后检测到约 350ms 的用户语音，会停止朗读、中止当前回答并回到聆听。**登记声纹后**，自动打断改为等 VAD 语音段结束并核对为本人后才执行；声纹不符的语音不会触发打断。VAD 不可用时继续走浏览器语音事件。当前这一版打断还不区分“嗯 / 好”等附和。
- **声纹锁（只回应我）**：设置页打开「声纹登记页」，录约 4 秒本机声纹；本机用 CAM++ ONNX 提取 192 维向量，保存到 `chrome.storage.local`，原始录音不保存、不上传。开启后，interim 转写不会写入输入框；final 到达后先核对声纹，通过才显示并开始发送计时。不匹配就忽略该句、不发送并结束本轮（提示「未识别为本人声音」并显示本次相似度与门槛），不会进入模型。当前相似度门槛 0.60。声纹是减少误触的过滤，不是安全口令，也不能防录音回放。
- 朗读可选浏览器语音、DeepSeek TTS（`stella` / `tide`，`/v1/tools/tts`，按音频 / 字符计费），或**本地 Kokoro** 的 4 个中文音色（晴岚 / 若溪 / 云舟 / 景澈）。Kokoro 在本机用多线程 WASM FP32 推理（manifest 的跨域隔离开启 SharedArrayBuffer；FP16 在 WASM 上对部分音色会产生 NaN，已避开），模型与音色放在仓库中未纳入 git 的本地目录（`local-voice/`、`models/`，约 380MB，缺失时回退浏览器语音）。语音对话开始时会预加载模型；当前句生成后会在后台预生成下一句，句间音频基本无缝衔接；生成速度约为音频时长的 0.4 倍。回复文本不发送给 TTS 服务。
- 如果侧栏无法弹出麦克风授权，请使用状态旁的「打开麦克风授权页」，在普通标签页授权后回到侧栏重试。
- 语音输入依赖浏览器的语音服务（音频可能发送给浏览器厂商）；启用 DeepSeek ASR / TTS 时会再发送给 DeepSeek。WebCopilot 不保存录音；声纹登记只把 192 维向量存在 `chrome.storage.local`。

### 快捷键

- `Alt+Shift+S`：打开侧边栏
- `Alt+Shift+T`：翻译选中文本（在侧边栏中询问翻译）

## 权限与隐私

- 对话、Memory 和观察记录保存在本机 `chrome.storage.local`；API Key 和设置保存在 Chrome 同步存储。
- 调用模型或读取网页时，相应消息、Memory、上下文与页面 / 工具结果会发送给 DeepSeek API 用于生成回答。网页文字按不可信数据处理。
- 开启观察时，最近最多 3 组网站的标题、站点和停留时间摘要会随请求发送给 DeepSeek；关闭观察即停止记录，可在「记忆」面板清除。
- `debugger` 是安装必需权限（Chrome 不允许将其设为可选）；实际 CDP 调用仍受「可信输入」开关和确认条控制。
- 扩展本身不收集数据，也不注入常驻内容脚本。

## 开发

无构建步骤、无第三方依赖；修改后在 `chrome://extensions/` 点击重新加载即可。浏览器端测试可用 Chrome 114+。

核心逻辑使用 Node 18+ 单元测试（依赖全局 `Response`）：

```bash
node --test tests/voice.test.js tests/freehand.test.js tests/personal.test.js tests/personal-background.test.js
```

主要文件：`freehand.js`（Agent 循环与浏览器工具）、`personal.js`（Memory 纯逻辑）、`sidebar.js`（侧栏与语音对话）、`voice.js`（语音控制器）、`background.js`（侧栏入口与观察器）。完整数据流和文件地图见 [BIGPICTURE.md](BIGPICTURE.md)。

## 许可证

MIT License
