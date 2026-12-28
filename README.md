# MS To Do Clone（仿 Microsoft To Do 跨平台多用户任务系统）

高还原 **Microsoft To Do** 交互与视觉体验的跨平台开源替代方案，支持 **Windows（PWA + Tauri v2 原生 `.exe`）**、**iOS（Safari PWA）** 及多端毫秒级云同步。

项目共享同一套前端 PWA 与核心领域引擎，提供**两种独立后端部署版本**（按需二选一），并将 **iCloud 提醒事项双向同步** 做成了**默认关闭的可选模块**。

---

## 两种部署版本对比

| 对比项 | 版本 A：Cloudflare Workers + D1 | 版本 B：自有服务器部署（Ubuntu 24.04） |
| --- | --- | --- |
| 后端目录 | [`apps/worker`](apps/worker) | [`apps/server`](apps/server) |
| 部署文档 | [`deploy/cloudflare/README.md`](deploy/cloudflare/README.md) | [`deploy/self-hosted/README.md`](deploy/self-hosted/README.md) |
| 运行时 & 数据库 | Cloudflare Workers + D1（边缘托管，零运维） | Node.js 22 内置 `node:sqlite` WAL（零 C++ 编译依赖） |
| 单附件上限 | 700 KB（D1 行限制） | **25 MB**（本地磁盘存储，可通过 `MAX_ATTACHMENT_MB` 调整） |
| iCloud 同步（可选） | 支持（默认关闭，`ENABLE_ICLOUD_SYNC="true"` 开启） | 支持（默认关闭，`ENABLE_ICLOUD_SYNC=true` 开启） |
| 常用命令 | `pnpm build:cf` / `pnpm deploy:cf` | `docker compose up -d --build` 或 `bash deploy/self-hosted/install-ubuntu.sh` |

---

## 核心特性

- **仿 Microsoft To Do 界面**：完整 `100dvh` 连续主题画布（6 套配色）、底部常驻新建任务栏、超长列表平滑滚动、侧边栏分组重命名与 3 步确认删除分组及所有任务、默认进入 `Work` 分组。
- **智能中英文自然语言识别（NLP）**：支持 `12/17`、`5天后`、`16PM`、`早上/中午/下午/晚上`、`30分钟后/2小时后`；仅识别日期时默认 `17:15` 提醒；**完整保留原始输入文本**。
- **严格「我的一天」联动**：任何时候新建或修改截止日期为今天自动加入「我的一天」，改离今天自动移出。
- **实时多端同步 + 离线优先**：本地 IndexedDB（Dexie）脏队列增量推送 + 后端批量事务写入；每次增删改立即同步、打开自动刷新、每 30 分钟定时刷新、支持 `Ctrl+R` 快捷同步与悬浮气泡提示。
- **附件与推送提醒**：任务详情支持 `Ctrl+V` 直接粘贴截图/文件多端同步、显式 `✓` 保存按钮、Windows 桌面通知提醒。
- **多用户独立隔离**：PBKDF2-SHA256 密码哈希 + 会话认证，可选配置 `INVITE_CODE` 邀请码控制注册。
- **可选模块 — Apple iCloud 提醒事项双向同步**：默认关闭，需同时满足服务端 `ENABLE_ICLOUD_SYNC=true` + 用户在网页「账号与设置」中开启开关后才启用，见 [`bridges/ios-scriptable/README.md`](bridges/ios-scriptable/README.md)。

---

## 项目目录结构

```text
ms-todo-clone/
├── packages/
│   └── shared/              # 共享领域模型、LWW 同步合并、中英文 NLP 解析、可选 iCloud 映射
├── apps/
│   ├── web/                 # 共享前端（React 19 + Vite + Fluent UI v9 + Dexie + PWA）
│   ├── worker/              # 【版本 A】Cloudflare Workers + D1 后端
│   ├── server/              # 【版本 B】自有服务器后端（Node 22 SQLite + 本地磁盘附件）
│   └── desktop/             # Windows 原生桌面端（Tauri v2 .exe，支持最小化托盘）
├── bridges/
│   └── ios-scriptable/      # 【可选模块】iOS Scriptable ↔ Apple iCloud 提醒事项双向桥接
├── deploy/
│   ├── cloudflare/          # 版本 A（Cloudflare Workers + D1）部署文档与配置模板
│   └── self-hosted/         # 版本 B（Ubuntu 24.04 / Docker / systemd / Caddy）部署脚本与文档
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
