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
│   ├── worker/                 # Cloudflare Workers + Hono + D1 (SQLite) 多用户鉴权、同步与附件 API
│   └── desktop/                # Tauri v2 (Rust) Windows 桌面端封装
└── .github/
    └── workflows/              # CI 验证与 Windows 桌面版自动打包
```
