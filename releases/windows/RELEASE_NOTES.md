## To Do Windows 客户端 v1.3.1（AI 接入入口全面升级：默认 Tavily 联网搜索 + 默认 Deepgram 语音 + 自动更新防超时修复）

### 本次重点升级
- **三大独立 AI 接入入口（通用大模型不变，搜索与语音独立解耦且完全向下兼容）**：
  1. **通用大模型入口（保持不变）**：继续支持 DeepSeek / 通义千问 / Google Gemini / OpenAI / Kimi / 豆包 / 本地 Ollama / 任意 OpenAI 兼容接口 + 自定义扩展 JSON 参数 + 18 项全应用人机同权控制 + 自动降级本地 NLP。
  2. **联网搜索入口 — 默认 Tavily（同时兼容通用大模型内置搜索）**：
     - 内置免 CORS 的 Tavily 代理（Cloudflare Worker `/api/ai/search`、Ubuntu 自建服务器 `/api/ai/search`、桌面端 Rust `ai_search_proxy_cmd`），只需填入 `Tavily API Key`（`tvly-...`），任意通用大模型（即便模型本身不带联网）都能自动获取 Tavily 实时搜索摘要与 Top 5 参考来源，并在聊天气泡下方直接展示可点击的参考来源链接；
     - 支持搜索深度切换（`基础` / `深度检索`）与独立 **「测试 Tavily 搜索」** 测速按钮；
     - 可随时切回「通用模型联网」，若 Tavily 未填 Key 或接口异常也会自动回退通用模型联网参数。
  3. **语音模型入口 — 默认 Deepgram（同时兼容通用 OpenAI 音频/转写接口）**：
     - 录音输入默认直连 **Deepgram `/v1/listen`**（默认 `nova-2`，可切换 `nova-3` 等模型，支持自动检测语种 / `zh-CN` / `en` / `multi`），三端全免 CORS 代理转发，支持独立 **「测试 Deepgram 语音」** 鉴权测速按钮；
     - 录音经 Deepgram 高精度转写后直接交给通用大模型执行待办操作，也支持点击「转文字」填入输入框；
     - 可随时切回「通用语音接口」（支持多模态 `input_audio` 直传与 `/audio/transcriptions`），Deepgram 未填 Key 时自动兼容回退通用语音接口。
- **彻底修复自动更新下载时报 `time out reading response` 的问题**：
  - 桌面端安装包下载器取消原 25 秒全局总超时限制，改为 **20 秒连接超时 + 60 秒单块断流超时**，慢网跨境下载大文件不再被强行中断；
  - 新增 **Cloudflare 镜像 ↔ GitHub Releases 双源自动重试回退**，主源失败自动切换备用镜像完成校验并拉起安装程序。

### 文件说明
- **云同步版 — 标准安装包（推荐）**：`ToDo-1.3.1-x64-Setup.exe`
- **云同步版 — 免安装便携版**：`ToDo-1.3.1-Portable-x64.exe`
- **纯本地离线版 — 标准安装包**：`ToDo-Local-1.3.1-x64-Setup.exe`
- **纯本地离线版 — 免安装便携版**：`ToDo-Local-1.3.1-Portable-x64.exe`
- **SHA-256 校验文件**：`SHA256SUMS.txt`
