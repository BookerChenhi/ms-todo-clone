## To Do Windows 客户端 v1.2.1（紧急修复版 — 云同步版 + 纯本地离线版）

### 重点修复（解决 v1.2.0 的 3 个桌面端核心 Bug）
1. **修复设置界面无法开关桌面贴纸模式 / 切换透明度 / 切换壁纸自适应配色**：
   - 根因：Tauri v2 在云同步版加载远程 HTTPS 页面（`https://my-ms-todo.pages.dev` 或自建域名）时，要求所有自定义桌面命令都在 `build.rs` 的 `AppManifest` 与 `capabilities/default.json` 中显式声明权限，否则 IPC 调用会被 ACL 直接拦截。
   - 修复：补全全部 8 个自定义桌面命令的 Tauri v2 App ACL 声明与远程源权限（覆盖 Cloudflare Pages、自建 HTTPS/HTTP 与本地离线源），并新增 Rust 单元测试逐一校验本地与远程源放行。
2. **修复 Windows 原生桌面通知与测试通知不可用**：
   - 除修复 ACL 拦截外，全面加固 `notify.rs` 为 3 层可靠原生推送链路：
     1. 自动注册当前用户 `HKCU\Software\Classes\AppUserModelId\com.mstodoclone.*`（无需管理员权限，显示应用名 **To Do**），在独立 MTA 线程调用 WinRT Action Center Toast；
     2. 失败时自动回退至 `POWERSHELL_APP_ID` WinRT Toast；
     3. 若系统策略禁用 WinRT，再自动回退至 Win32 `Shell_NotifyIconW(NIF_INFO)` 系统托盘原生通知弹窗；
     4. 前端不再静默吞错，若系统拦截将直接展示具体原因。
3. **修复自动检查更新失败**：
   - 除修复 ACL 拦截外，全面升级 `updater.rs`：
     - 新增 **Cloudflare 镜像清单优先 + GitHub Releases 自动回退** 双源检查（解决国内直连 GitHub API 超时/被拒问题）；
     - 启用 `native-certs` 自动信任 Windows 系统根证书库；
     - 自动读取 Windows 系统代理（`Internet Settings\ProxyServer`）与 `HTTPS_PROXY`/`HTTP_PROXY` 环境变量。

### 保留 v1.2.0 全部功能
- 循环任务（每天 / 工作日 / 每周 / 每月 / 每年 / 自定义）与完成自动生成下一次
- MS To Do 风格 `#标签` 分类（点击标签展示全部已完成与未完成同标签任务）
- 子步骤点击编辑 / 清空自动删除 / 删除按钮、单对勾保存、多账号切换、中英文切换
- 桌面贴纸模式顶部居中提示、深色壁纸快速选项高对比度适配
- 100% 离线纯本地版（`ToDo-Local-1.2.1-*`）

### 文件说明
- **云同步版 — 标准安装包（推荐）**：`ToDo-1.2.1-x64-Setup.exe`
- **云同步版 — 免安装便携版**：`ToDo-1.2.1-Portable-x64.exe`
- **纯本地离线版 — 标准安装包**：`ToDo-Local-1.2.1-x64-Setup.exe`
- **纯本地离线版 — 免安装便携版**：`ToDo-Local-1.2.1-Portable-x64.exe`
- **SHA-256 校验文件**：`SHA256SUMS.txt`
