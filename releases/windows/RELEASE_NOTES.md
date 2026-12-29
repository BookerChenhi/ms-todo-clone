## To Do Windows 客户端 v1.2.3（最高等级右下角强弹窗提醒 — 穿透勿扰/专注助手）

### 本次重点升级
- **彻底解决「提醒只进 Windows 通知中心、不在桌面右下角弹出横幅」的问题**：
  1. **提升至 Windows 10/11 最高原生通知等级（`scenario="alarm"` + `ToastNotificationPriority::High` + `SetSuppressPopup(false)`）**：
     - 放弃功能受限的旧 `winrt-notification` 封装，直接调用原生 WinRT `XmlDocument` + `ToastNotification` API；
     - 按微软官方 Toast 规范补齐系统级交互按钮（**5 分钟 / 15 分钟 / 1 小时稍后提醒** + **知道了**），避免 Windows 因缺少 `<actions>` 将闹钟/提醒场景静默降级为普通通知；
     - 提醒横幅将在屏幕右下角**预展开并持续停留直至手动关闭**，可穿透 Windows 专注助手 / 勿扰模式，并播放清脆单次提醒音（`Notification.Reminder`）。
  2. **自动写入系统每应用通知横幅与置顶优先级配置**：
     - 启动时在当前用户注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\<AUMID>` 显式开启 `Enabled=1`、`ShowBanner=1`、`ShowInActionCenter=1`、`AllowUrgentNotifications=1`、`Rank=0`（无需管理员权限）。
  3. **新增原生 Win32 置顶右下角兜底浮窗横幅**：
     - 若检测到系统全局横幅关闭、全屏/演示模式（`SHQueryUserNotificationState`）或 WinRT 通知被系统策略拦截，自动在任务栏右上方弹出不抢焦点的原生置顶提醒卡片（点击即可关闭，15 秒自动消退），确保重要提醒绝不漏看。

### 包含 v1.2.0 ~ v1.2.2 全部特性
- 任务列表自动按截止时间由早到晚排序（支持过期置顶、当天时刻排序与无截止时间后置）
- 贴桌模式防 `Win + D` / 右下角「显示桌面」隐藏（兼容 Windows 10、Windows 11 22H2/23H2/24H2）
- Cloudflare 镜像清单 + GitHub Releases 双源自动检查更新与一键升级
- 循环任务（每天 / 工作日 / 每周 / 每月 / 每年 / 自定义）与 MS To Do 风格 `#标签` 分类
- 子步骤点击编辑 / 清空自动删除、多账号切换、中英文切换与 100% 离线纯本地版

### 文件说明
- **云同步版 — 标准安装包（推荐）**：`ToDo-1.2.3-x64-Setup.exe`
- **云同步版 — 免安装便携版**：`ToDo-1.2.3-Portable-x64.exe`
- **纯本地离线版 — 标准安装包**：`ToDo-Local-1.2.3-x64-Setup.exe`
- **纯本地离线版 — 免安装便携版**：`ToDo-Local-1.2.3-Portable-x64.exe`
- **SHA-256 校验文件**：`SHA256SUMS.txt`
