# MS To Do Clone — 多用户跨平台待办应用

全面模仿 **Microsoft To Do** 体验的跨平台多用户待办应用：
- **Windows 端**：Edge/Chrome PWA 安装或 Tauri v2 原生桌面应用（`.exe` / `.msi`），基于微软官方 Fluent UI React v9 打造，支持 Windows 原生推送通知与自然语言时间识别。
- **iOS 端**：Safari「添加到主屏幕」PWA（无需 Apple 开发者账号），完整仿 MS To Do 移动端交互与离线缓存。
- **云端后端**：Cloudflare Pages/Workers + Hono + Cloudflare D1 (SQLite)，支持多用户鉴权隔离、图片/文件 `Ctrl+V` 附件多端同步，以及每次新增/修改/结束任务即时自动同步 + 每 30 分钟定时刷新。

## 仓库架构

```text
.
├── packages/
│   └── shared/                 # 共享数据模型、中英文自然语言时间解析、LWW 同步与「今天⇄我的一天」规则
├── apps/
│   ├── web/                    # React + Fluent UI v9 + Vite PWA + IndexedDB (Dexie)
│   ├── server/                 # Ubuntu 24.04 自托管 Node 22 + 原生 SQLite + 磁盘大附件服务（默认 25MB）
│   ├── worker/                 # Cloudflare Workers/Pages + Hono + D1 (SQLite) 无服务器后端
│   └── desktop/                # Tauri v2 (Rust) Windows 桌面端封装
├── deploy/
│   ├── install-ubuntu.sh       # Ubuntu 24.04 裸机 systemd 一键部署脚本
│   ├── Caddyfile.example       # Caddy 自动 HTTPS 反向代理配置模板
│   └── UBUNTU_DEPLOY.md        # Ubuntu 24.04 详细部署手册（Docker Compose / 裸机）
└── .github/
    └── workflows/              # CI 验证与 Windows 桌面版自动打包
```

## Ubuntu 24.04 自托管快速部署

详见 [deploy/UBUNTU_DEPLOY.md](deploy/UBUNTU_DEPLOY.md)，支持 **Docker Compose**（`docker compose up -d --build`）和 **裸机 systemd**（`bash deploy/install-ubuntu.sh`）两种方式。
