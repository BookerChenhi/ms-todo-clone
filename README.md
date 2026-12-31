# MS To Do Clone（仿 Microsoft To Do 跨平台多用户待办系统）

高还原 **Microsoft To Do** 交互与视觉体验的跨平台开源替代方案，支持 **Windows（原生 `.exe` 桌面贴纸模式 + PWA）**、**iOS（Safari PWA）** 及多端毫秒级云同步。

项目共享同一套前端 PWA 与核心领域引擎，提供**两种独立后端部署版本**（Cloudflare Workers + D1 / 自有 Ubuntu 服务器），并将 **iCloud 提醒事项双向同步** 做成了**默认关闭的可选模块**。

---

## Windows 客户端 `.exe` 直接下载（v1.3.2，AI 空回复与思考模型全面修复 · Tavily 联网 + Deepgram 语音 + 自动更新防超时）

已预编译好 **云同步版** 与 **纯本地离线版** 两套 Windows 64 位安装包与便携版（通用大模型 + 默认 Tavily 联网搜索 + 默认 Deepgram 语音识别 + 思考/多段结构化回复全面兼容与自动重试 + 贴桌防 `Win+D` 隐藏 + 闹钟级强弹窗提醒 + 双源防超时自动更新）：

| 下载版本 | 特点 | GitHub 直接下载 |
| --- | --- | --- |
| **云同步版 — 标准安装包（推荐）** | 多端云同步（CF / 自有服务器），内置 AI/Tavily/Deepgram，自动建快捷方式 | [ToDo-1.3.2-x64-Setup.exe](https://github.com/BookerChenhi/ms-todo-clone/raw/main/releases/windows/ToDo-1.3.2-x64-Setup.exe) |
| **云同步版 — 免安装便携版** | 单文件双击即用 | [ToDo-1.3.2-Portable-x64.exe](https://github.com/BookerChenhi/ms-todo-clone/raw/main/releases/windows/ToDo-1.3.2-Portable-x64.exe) |
| **纯本地离线版 — 标准安装包** | **100% 离线本机运行**，免服务器免登录，支持直连本机 Ollama / 云端 AI / Tavily / Deepgram | [ToDo-Local-1.3.2-x64-Setup.exe](https://github.com/BookerChenhi/ms-todo-clone/raw/main/releases/windows/ToDo-Local-1.3.2-x64-Setup.exe) |
| **纯本地离线版 — 免安装便携版** | 纯本地离线单文件双击即用 | [ToDo-Local-1.3.2-Portable-x64.exe](https://github.com/BookerChenhi/ms-todo-clone/raw/main/releases/windows/ToDo-Local-1.3.2-Portable-x64.exe) |
| **GitHub Releases 页面** | 全部历史版本、更新日志与 SHA-256 校验码 | [打开 Releases 页面](https://github.com/BookerChenhi/ms-todo-clone/releases) |

> **亮点**：按 **`Ctrl + K`** 或点击底栏 **`✨ AI`** 呼出对话面板，通用大模型接口不变，搜索默认接入 **Tavily**（兼容通用模型联网），语音默认接入 **Deepgram**（兼容通用语音接口），18 项全应用人机同权操作，断网自动降级本地 NLP！详细用法见 [教程三：客户端使用指南](docs/GUIDE_WINDOWS_AND_IOS.md)。

---

## 完整使用与部署教程（保姆级）

| 教程文档 | 适合场景 | 核心内容 |
| --- | --- | --- |
| **[教程一：Cloudflare Workers / Pages + D1 部署指南](docs/GUIDE_CLOUDFLARE.md)** | 零服务器费用、免运维、全球加速 | D1 建库与迁移、Pages/Workers 绑定 `DB`、邀请码、`ENABLE_ICLOUD_SYNC`、自定义域名与白屏排错 |
| **[教程二：自有服务器（Ubuntu 24.04）部署指南](docs/GUIDE_SELF_HOSTED.md)** | 数据自主掌控、需要 **25 MB+** 大附件 | Docker Compose 一键部署、裸机 systemd 安装、Caddy 1 分钟自动 HTTPS、备份与升级 |
| **[教程三：Windows `.exe`、iOS PWA 与日常使用指南](docs/GUIDE_WINDOWS_AND_IOS.md)** | 日常使用与客户端配置 | 桌面贴纸模式与壁纸配色、自定义服务器 / GitHub 云端一键编专属 `.exe`、NLP 识别规则表、快捷键 |
| **[可选模块：iCloud 提醒事项双向同步](bridges/ios-scriptable/README.md)** | 需要与苹果自带「提醒事项」互通 | 默认关闭；服务端 `ENABLE_ICLOUD_SYNC=true` + 网页个人开关 + iPhone Scriptable 脚本配置 |

---

## 两种后端部署版本对比

| 对比项 | 版本 A：Cloudflare Workers + D1 | 版本 B：自有服务器部署（Ubuntu 24.04） |
| --- | --- | --- |
| 后端源码 | [`apps/worker`](apps/worker) | [`apps/server`](apps/server) |
| 详细教程 | [`docs/GUIDE_CLOUDFLARE.md`](docs/GUIDE_CLOUDFLARE.md) | [`docs/GUIDE_SELF_HOSTED.md`](docs/GUIDE_SELF_HOSTED.md) |
| 运行时 & 数据库 | Cloudflare Workers + D1（边缘托管，零运维） | Node.js 22 内置 `node:sqlite` WAL（零 C++ 编译依赖） |
| 单附件上限 | 700 KB（D1 行限制） | **25 MB**（本地磁盘存储，可通过 `MAX_ATTACHMENT_MB` 调整） |
| iCloud 同步（可选） | 支持（默认关闭，`ENABLE_ICLOUD_SYNC="true"` 开启） | 支持（默认关闭，`ENABLE_ICLOUD_SYNC=true` 开启） |
| 常用命令 | `pnpm build:cf` / `pnpm deploy:cf` | `docker compose up -d --build` 或 `bash deploy/self-hosted/install-ubuntu.sh` |

---

## 核心特性

- **仿 Microsoft To Do 界面**：完整 `100dvh` 连续主题画布（6 套配色）、底部常驻新建任务栏、超长列表动态滚动、默认打开 `Work` 分组、行内重命名分组与 3 次确认删除分组及所有任务。
- **Windows 原生桌面贴纸（`.exe`）**：`Ctrl+Alt+D` 全局快捷键 / 托盘菜单激活；无标题栏无边框、始终置底锁定不可拖动、4 档透明/不透明切换、自动采样窗口背后真实壁纸颜色动态调整高对比度文字与磨砂底色。
- **智能中英文自然语言识别（NLP）**：支持 `12/17`、`5天后`、`16PM`、`早上/中午/下午/晚上`、`30分钟后/2小时后`；仅日期默认 `17:15` 提醒；**完整保留用户输入原文**。
- **严格「我的一天」联动**：任何时候新建或修改截止日期为今天自动加入「我的一天」，改离今天自动移出。
- **实时多端同步 + 离线优先**：本地 IndexedDB（Dexie）脏队列增量推送 + 后端批量事务写入；增删改立即同步、打开自动刷新、每 30 分钟定时刷新、支持 `Ctrl+R` 快捷同步与悬浮气泡提示。
- **附件与推送提醒**：任务详情支持 `Ctrl+V` 直接粘贴截图/文件多端同步、显式 `✓` 保存确认按钮、Windows 系统推送提醒。
- **多用户独立隔离**：PBKDF2-SHA256 密码哈希 + 会话认证，可选配置 `INVITE_CODE` 邀请码。

---

## 项目目录结构

```text
ms-todo-clone/
├── docs/                    # 保姆级中文教程（CF 部署、Ubuntu 自托管、Windows/iOS 使用）
├── releases/windows/        # 预编译好的 Windows x64 安装包与便携版 .exe + SHA256
├── packages/
│   └── shared/              # 共享领域模型、LWW 同步合并、中英文 NLP 解析、可选 iCloud 映射
├── apps/
│   ├── web/                 # 共享前端（React 19 + Vite + Fluent UI v9 + Dexie + PWA）
│   ├── worker/              # 【版本 A】Cloudflare Workers + D1 后端
│   ├── server/              # 【版本 B】自有服务器后端（Node 22 SQLite + 本地磁盘附件）
│   └── desktop/             # Windows 原生桌面端（Tauri v2 .exe，含桌面贴纸模式与壁纸采样）
├── bridges/
│   └── ios-scriptable/      # 【可选模块】iOS Scriptable ↔ Apple iCloud 提醒事项双向桥接
├── deploy/
│   ├── cloudflare/          # 版本 A（Cloudflare Workers + D1）配置模板与说明
│   └── self-hosted/         # 版本 B（Ubuntu 24.04 / systemd / Caddy）安装脚本与配置
├── .github/workflows/       # 自动 CI 检查 + Windows EXE 发布与云端自定义域名打包工作流
├── Dockerfile               # 版本 B 生产镜像（多阶段 node:22-slim）
├── docker-compose.yml       # 版本 B Docker Compose 编排
└── .env.example             # 版本 B 环境变量模板
```

---

## 快速开发与校验

```bash
pnpm install
pnpm typecheck          # 全仓库 TypeScript 校验
pnpm test               # 运行 NLP / LWW 同步 / iCloud 映射单测
pnpm build:cf           # 构建版本 A（Web + Cloudflare Worker）
pnpm build:server       # 构建版本 B（Web + Node 22 自托管服务器）
```
