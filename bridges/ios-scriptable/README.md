# 可选模块：Apple iCloud 提醒事项双向同步（iOS Scriptable 桥接）

> 本功能为**完全可选模块，默认关闭**。不开启时，主界面不会出现任何多余按钮，所有 `/api/bridge/*` 接口自动返回 `403`。
> **同时兼容版本 A（Cloudflare Workers + D1）与版本 B（自有服务器部署）**。

---

## 开启步骤（仅需 3 步）

### 第 1 步：在服务端开启开关
- **版本 A（Cloudflare Workers + D1）**：在 `apps/worker/wrangler.toml` 或 Cloudflare 环境变量中设置 `ENABLE_ICLOUD_SYNC = "true"` 并重新部署。
- **版本 B（自有服务器）**：在 `.env` 中设置 `ENABLE_ICLOUD_SYNC=true` 并重启服务（`docker compose up -d` 或 `sudo systemctl restart ms-todo`）。

### 第 2 步：在网页端开启个人开关并复制 Bridge Token
1. 登录你的 To Do 账号，点击左下角 **「账号与设置」**；
2. 在 **「iCloud 提醒事项同步（可选模块）」** 卡片中打开开关；
3. 复制你的专属 **Bridge Token**（每个用户独立隔离，可随时「重新生成」或「停用并关闭」）。

### 第 3 步：在 iPhone 上配置 Scriptable 脚本
1. 在 App Store 免费安装 **Scriptable**；
2. 新建脚本，命名为 **`SyncMSToDo`**，将 [`sync-icloud-reminders.js`](./sync-icloud-reminders.js) 的内容完整粘贴进去；
3. 修改脚本顶部的两行配置：
   ```js
   const SERVER_BASE_URL = "https://你的域名"; // CF Pages/Workers 域名或自有服务器 HTTPS 域名
   const MY_BRIDGE_TOKEN = "粘贴刚才复制的 Bridge Token";
   ```
4. 首次运行点一次授权访问 Apple「提醒事项」即可完成双向同步。

---

## 推荐自动化触发方式
- **手动一键同步**：开启个人开关后，网页顶部会出现「iCloud 同步」按钮，在 iPhone Safari 中点击会自动唤起 Scriptable 同步并跳回网页。
- **后台静默自动同步**：在苹果「快捷指令」→「自动化」中新建规则（例如每天定时、或打开/关闭「提醒事项」App 时），添加动作 **Scriptable → 运行脚本 `SyncMSToDo`** 并关闭「运行前询问」。
