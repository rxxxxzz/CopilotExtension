# WebCopilot

一个基于 DeepSeek API 的浏览器扩展，提供便捷的侧边栏 AI 对话功能。

## 功能特点

- 🚀 快速访问：点击扩展图标即打开 Chrome 原生侧边栏，任何页面均可用（包括 Chrome 主页与 chrome:// 页面）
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
- 自动存储管理
- 跨标签页状态同步
- 内存使用优化
- 最小权限：不再申请 `<all_urls>`，仅访问 DeepSeek API 域名

## 隐私说明

- 所有对话数据仅保存在本地浏览器中
- API Key 使用 Chrome 同步存储，确保安全
- 不收集任何用户数据

## 开发说明

### 项目结构

```
├── manifest.json      # 扩展配置文件
├── background.js      # 后台服务脚本（侧边栏开关、右键菜单、快捷键）
├── popup.html         # 设置页（首次配置 / 右键"选项"进入）
├── popup.js           # 设置页逻辑
├── sidebar.html       # 侧边栏界面（Chrome 原生 Side Panel）
├── sidebar.js         # 侧边栏逻辑
├── markdown.js        # Markdown 解析器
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

## 注意事项

- 扩展需要 DeepSeek API Key 才能使用
- 需要 Chrome 114 及以上版本（Side Panel API）
- 侧边栏为 Chrome 原生面板，任何页面（包括 Chrome 主页）均可打开；快捷键翻译选中文本仅支持普通网页
- 建议将对话内容定期备份，避免数据丢失

## 许可证

MIT License 