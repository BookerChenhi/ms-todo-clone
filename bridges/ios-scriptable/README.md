# iOS iCloud 提醒事项双向同步桥（免 Apple 开发者账号）

由于 iOS Safari PWA 无法直接调用苹果系统的 `EventKit`（提醒事项），且 iOS 13+ 新版提醒事项不再支持 CalDAV，本方案使用 App Store 免费应用 **Scriptable** 直接调用原生 `EventKit` 接口，与 Cloudflare Workers 实现双向增量同步。

## 配置步骤（约 3 分钟）

1. 在 iPhone 的 App Store 免费下载安装 **Scriptable**。
2. 在 Scriptable 中点击右上角 `+` 新建脚本，命名为 `SyncToDo`，将 [`sync-icloud-reminders.js`](./sync-icloud-reminders.js) 的内容完整粘贴进去。
3. 修改脚本顶部的两个常量：
   - `WORKER_BASE_URL`：你的 Cloudflare Worker 域名（如 `https://ms-todo-clone.xxx.workers.dev`）
   - `SYNC_API_TOKEN`：你在 Cloudflare 设置的 `SYNC_API_TOKEN`（`wrangler secret put SYNC_API_TOKEN`）
4. 先在 Scriptable 里手动运行一次，授权 **「提醒事项完全访问权限」**。
5. （推荐）配置 **苹果「快捷指令」个人自动化** 实现无感同步：
   - 打开 iPhone 自带 **快捷指令** → **自动化** → **新建自动化**
   - 触发条件可选：
     - **App**：当「提醒事项」**关闭时** → 运行 Scriptable 脚本 `SyncToDo`（关闭「运行前询问」）
     - **特定时间**：每天早上/中午/晚上定时运行 `SyncToDo`
   - 也可以在主屏幕添加一个一键同步小组件，或绑定 iPhone 背面轻点触发。
