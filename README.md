# MS To Do Clone — 跨平台待办与 iCloud 提醒事项同步

一个全面模仿 **Microsoft To Do** 体验的跨平台待办应用：
- **Windows 端**：Tauri v2 原生桌面应用（`.exe` / `.msi`）+ Edge/Chrome PWA，基于微软官方 Fluent UI React v9 打造。
- **iOS 端**：Safari「添加到主屏幕」PWA（无需 Apple 开发者账号），完整仿 MS To Do 移动端交互与离线优先体验。
- **云端后端**：Cloudflare Workers + Hono + Cloudflare D1 (SQLite)，同时托管前端静态资源。
- **iCloud 提醒事项双向同步**：通过免费 App Store 应用 **Scriptable**（直接调用 iOS 原生 `EventKit`）+ 苹果「快捷指令」自动化，与 Cloudflare Workers 增量同步 API 双向桥接。

## 仓库架构

```text
.
├── packages/
│   └── shared/                 # 共享数据模型、EKReminder 映射、冲突安全增量同步逻辑
├── apps/
│   ├── web/                    # React + Fluent UI v9 + Vite PWA + IndexedDB (Dexie)
│   ├── worker/                 # Cloudflare Workers + Hono + D1 (SQLite) API 与同步引擎
│   └── desktop/                # Tauri v2 (Rust) Windows 桌面端封装
├── bridges/
│   └── ios-scriptable/         # iOS Scriptable EventKit 双向同步脚本与快捷指令指南
└── .github/
    └── workflows/              # CI 验证与 Windows 桌面版自动打包
```

## 快速开始

```bash
# 安装依赖
pnpm install

# 运行类型检查与测试
pnpm typecheck
pnpm test

# 启动前端开发服务器 (PWA)
pnpm dev:web

# 启动 Cloudflare Workers 本地开发服务 (含本地 D1)
pnpm --filter @todo/worker db:migrate:local
pnpm dev:worker
```

## iCloud 提醒事项同步配置

详见 [bridges/ios-scriptable/README.md](bridges/ios-scriptable/README.md)。
