## To Do Windows 客户端 v1.3.2（修复 AI 助手“今日简报 / 纯文本对话”返回空白气泡 Bug + 优化操作卡片显示）

### 本次重点修复
- **彻底修复 AI 对话出现空白灰色气泡的问题**：
  1. **兼容数组结构化 `content` 与多种响应格式**：全面兼容 OpenRouter / Gemini / Anthropic-compat / OneAPI 等网关返回的 `content: [{ type: "text", text: "..." }]`、`<think>...</think>`、OpenAI Responses API 及 `refusal` 字段，不再因非纯字符串而被解析为空。
  2. **移除硬编码 `max_tokens: 1600` 截断上限**：思考/推理模型（Gemini 2.5、DeepSeek-R1、Qwen3、o3/GPT-5 等）生成「今日简报」时，不再因思考 token 耗尽 1600 上限导致正文为空。
  3. **纯文本简报模式 + 空回复自动重试**：点击「今日简报」直接以纯文本模式请求，不再受 18 个工具 schema 干扰；任何对话若首次返回空内容，自动无工具重试一次，仍异常时给出明确诊断（如 `finish_reason=length`）并安全降级为本地今日简报（绝不再误新建任务或存空白气泡）。
  4. **清理污染历史上下文**：不再把空白回复转成 `(audio/image message)` 污染后续对话，旧历史中的空记录也会以温和提示展示。
- **优化操作执行卡片可读性**：
  - AI 调用 `update_task` / `delete_task` / 子步骤操作时，卡片标题自动将 `task-xxxx` UUID 还原为真实任务名称，并在执行结果中直接显示修改后的截止日期与提醒时间。
- 包含 `v1.3.1` 全部功能：通用大模型 + 默认 Tavily 联网搜索 + 默认 Deepgram 语音识别 + 自动更新 60 秒分片超时与双源重试。

### 文件说明
- **云同步版 — 标准安装包（推荐）**：`ToDo-1.3.2-x64-Setup.exe`
- **云同步版 — 免安装便携版**：`ToDo-1.3.2-Portable-x64.exe`
- **纯本地离线版 — 标准安装包**：`ToDo-Local-1.3.2-x64-Setup.exe`
- **纯本地离线版 — 免安装便携版**：`ToDo-Local-1.3.2-Portable-x64.exe`
- **SHA-256 校验文件**：`SHA256SUMS.txt`
