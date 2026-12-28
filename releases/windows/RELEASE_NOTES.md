## To Do Windows 客户端 v1.2.2（防 `Win+D` 隐藏 + 任务按截止时间自动由早到晚排序）

### 本次更新与修复
1. **任务列表自动按截止时间由早到晚排序**：
   - 所有分组与智能视图（Work、自定义分组、我的一天、重要、已计划、任务、`#标签` 视图）自动按截止日期与提醒时刻由早到晚排列；
   - 已过期任务置顶优先，同一天内有具体时间点的任务早于仅设置日期的任务，未设置截止时间的任务排在后面并保持原有顺位。
2. **修复贴桌模式下按 `Win + D` 或点击任务栏右下角「显示桌面」时 To Do 被隐藏且找不回来的问题**：
   - 移除会触发底层 `tao` 强制 `HWND_BOTTOM` 劫持的 `set_always_on_bottom(true)`，改为禁用最小化标志（`WS_MINIMIZEBOX`）并由全新 Win32 模块 `desktop_pin` 精确管理窗口 Z-Order；
   - 新增实时 Win32 `SetWinEventHook`（监听 `EVENT_SYSTEM_FOREGROUND` / `EVENT_SYSTEM_MINIMIZESTART`）与轻量守护检查，兼容 **Windows 10、Windows 11 22H2/23H2 与 Windows 11 24H2**：
     - 当用户按 `Win + D` 或点击右下角「显示桌面」时，To Do 立即保持在桌面壁纸上方可见，不再被隐藏或沉入壁纸背后；
     - 当用户切换回其他普通软件（浏览器、Word、VS Code 等）时，To Do 自动回归到其他软件下方、桌面壁纸上方，不遮挡日常工作；
     - 点击系统托盘图标「打开 To Do 主窗口」也可随时稳定唤出。

### 包含 v1.2.0 / v1.2.1 全部特性
- Tauri v2 远程源 ACL 权限完整放行（设置界面一键贴桌 / 透明度 / 壁纸配色 / 原生通知 / 自动更新全可用）
- Windows 3 层原生通知链路（自有 AUMID WinRT Toast → PowerShell Toast → Win32 托盘通知回退）
- Cloudflare 镜像清单 + GitHub Releases 双源自动检查更新与 SHA-256 校验一键升级（支持系统根证书与代理）
- 循环任务（每天 / 工作日 / 每周 / 每月 / 每年 / 自定义）与 MS To Do 风格 `#标签` 分类
- 子步骤点击编辑 / 清空自动删除、多账号切换、中英文切换与 100% 离线纯本地版

### 文件说明
- **云同步版 — 标准安装包（推荐）**：`ToDo-1.2.2-x64-Setup.exe`
- **云同步版 — 免安装便携版**：`ToDo-1.2.2-Portable-x64.exe`
- **纯本地离线版 — 标准安装包**：`ToDo-Local-1.2.2-x64-Setup.exe`
- **纯本地离线版 — 免安装便携版**：`ToDo-Local-1.2.2-Portable-x64.exe`
- **SHA-256 校验文件**：`SHA256SUMS.txt`
