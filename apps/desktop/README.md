# Windows 桌面客户端（Tauri v2 `.exe`，支持桌面贴纸模式）

基于 **Tauri v2 + Windows WebView2** 构建的轻量级原生 Windows 客户端（安装包约 **1.5–2 MB**），提供完整的 Microsoft To Do 界面，并原生实现 **「桌面贴纸（Desktop Stick）」** 模式。

---

## 核心桌面特性（v1.1.0）

- **📌 桌面贴纸模式（锁定到桌面背景）**：
  - 按全局快捷键 **`Ctrl + Alt + D`**（任意窗口下生效）或右键点击系统托盘图标 → **「📌 桌面贴纸模式（锁定背景）」** 一键激活/退出；
  - 激活后自动去除标题栏、边框与阴影，隐藏任务栏占位，**始终置底贴在桌面壁纸之上、其他应用窗口之下**；
  - **主体完全锁定不可拖动/缩放，但所有待办操作（勾选完成、输入新任务、`Ctrl+V` 贴图、滚动、展开详情）完全正常**；
  - 如需调整贴桌位置或大小：按 `Ctrl + Alt + D` 退出贴桌 → 拖动/缩放窗口到心仪位置（支持缩窄成类似桌面便签的侧边条）→ 再按 `Ctrl + Alt + D` 锁定，自动记住坐标与尺寸，重启后自动恢复。
- **🎨 4 档透明 / 不透明贴桌模式**（托盘右键 → `贴桌透明度`）：
  - **不透明贴桌（100%）**：无边框纯色卡片贴在桌面背景；
  - **轻透磨砂（85%）**：高清晰微透质感；
  - **半透明贴纸（68%，默认推荐）**：自然融于壁纸且任务文字清晰锐利；
  - **极简高透（45%）**：极致通透的桌面融合观感。
- **🌈 自动识别桌面壁纸颜色 & 自适应高对比度配色**（托盘右键 → `自适应背景文字颜色`）：
  - 通过 Windows 原生 API（`SPI_GETDESKWALLPAPER` + `COLOR_DESKTOP`）**精准采样窗口正后方区域的实际壁纸像素**，计算平均色相、感知亮度与画面复杂度（方差）；
  - **深色壁纸**：自动切换为高对比度纯白文字 + 暗色阴影 + 微微呼应壁纸色相的深色磨砂底；
  - **浅色/白色壁纸**：自动切换为深炭黑文字 + 白色微描边 + 浅色磨砂底，绝不出现“白字配白底看不清”；
  - **高杂乱/明暗交界壁纸**：自动提高卡片底色不透明度，确保文字边缘始终清晰；
  - 每 12 秒静默检测壁纸变化（兼容 Windows 幻灯片与聚焦壁纸），也支持托盘菜单手动切换「深色/浅色文字」或「立即重新识别」。
- **🔔 系统托盘常驻**：点击关闭按钮 `×` 自动最小化到右下角系统托盘，提醒通知不中断。
- **🔄 同时兼容 Cloudflare 版与自有服务器版**：
  - 默认连接配置中的主站地址，也可在网页左下角「账号与设置」中修改自定义 API 地址，或编辑 `%APPDATA%\com.mstodoclone.desktop\desktop-config.json` 添加 `"serverUrl": "https://你的域名"` 重启即可直接加载你的 Ubuntu 24.04 服务器页面。

---

## 本地或交叉编译构建命令

```bash
# 在 Linux 环境下通过 cargo-xwin + nsis 交叉编译 Windows x64 安装包与便携版 EXE
pnpm --filter @todo/web build
tauri build --config apps/desktop/src-tauri/tauri.conf.json --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis
```

编译产物位于：
- NSIS 安装包：`apps/desktop/src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/To Do_1.1.0_x64-setup.exe`
- 免安装便携版：`apps/desktop/src-tauri/target/x86_64-pc-windows-msvc/release/ms-todo-clone-desktop.exe`
