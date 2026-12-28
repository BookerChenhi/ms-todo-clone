# 教程一：Cloudflare Workers / Pages + D1 零成本部署指南

本方案完全运行在 Cloudflare 免费套餐内，**无需购买服务器、自带免费 HTTPS 与全球边缘加速**，非常适合个人或小团队零运维使用。

> **限制提醒**：受 Cloudflare D1 单行大小限制，单个任务附件上限为 **700 KB**。如果你经常上传大截图/PDF/文件，推荐使用 [教程二：自有服务器（Ubuntu 24.04）部署指南](./GUIDE_SELF_HOSTED.md)（默认 **25 MB**，可自由调大）。

---

## 部署前准备

1. 一个免费的 [Cloudflare 账号](https://dash.cloudflare.com/)。
2. 本地电脑（Windows / macOS / Linux 均可）安装好 **Node.js 22+** 与 **Git**。
3. 拉取仓库代码并安装依赖：

```bash
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone
corepack enable
pnpm install
npm install -g wrangler
wrangler login
```

执行 `wrangler login` 后会弹出浏览器，点击 **Allow** 授权即可。

---

## 第一步：创建 Cloudflare D1 数据库

你可以任选 **网页图形界面** 或 **命令行** 之一：

### 方法 A：命令行（最快）
```bash
wrangler d1 create ms-todo-db
```
终端会打印类似以下信息，**复制其中的 `database_id`**：
```toml
[[d1_databases]]
binding = "DB"
database_name = "ms-todo-db"
database_id = "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
```

### 方法 B：Cloudflare 网页后台创建
1. 登录 Cloudflare Dashboard → 左侧菜单 **Storage & Databases → D1 SQL Database**；
2. 点击 **Create**，名称填写 `ms-todo-db`，点击创建；
3. 进入该数据库详情页，复制 **Database ID**。

---

## 第二步：配置 `wrangler.toml` 并初始化数据表

1. 打开 [`apps/worker/wrangler.toml`](../apps/worker/wrangler.toml)（也可参考干净模板 [`deploy/cloudflare/wrangler.example.toml`](../deploy/cloudflare/wrangler.example.toml)），将 `database_id` 替换为你刚才创建的 UUID：

```toml
[[d1_databases]]
binding = "DB"
database_name = "ms-todo-db"
database_id = "填入你自己的_database_id"
migrations_dir = "migrations"

[vars]
APP_ENV = "production"
# 可选：是否开启 iCloud 提醒事项同步接口（默认 false 关闭）
ENABLE_ICLOUD_SYNC = "false"
```

2. 执行数据库迁移（会自动建好用户表、会话表、任务表、分组表与附件表）：

```bash
pnpm migrate:cf:remote
```

> **提示**：如果不使用命令行，也可以在 Cloudflare Dashboard → D1 数据库 → **Console** 标签页中，按顺序复制执行 [`0001_init.sql`](../apps/worker/migrations/0001_init.sql)、[`0002_multi_user_auth.sql`](../apps/worker/migrations/0002_multi_user_auth.sql)、[`0003_attachments.sql`](../apps/worker/migrations/0003_attachments.sql) 三个文件里的 SQL。

---

## 第三步：配置安全项与可选功能（按需）

### 1. 设置注册邀请码（强烈推荐）
如果不设邀请码，任何知道你网址的人都能注册账号。运行以下命令设置邀请码：

```bash
cd apps/worker
wrangler secret put INVITE_CODE
# 按提示输入你自定义的邀请码并回车（例如 my-secret-2026）
```

> 也可在 Cloudflare 网页后台：进入你的 Worker / Pages 项目 → **Settings → Variables and Secrets** → 新增 Secret，变量名填 `INVITE_CODE`。

### 2. 开启 / 关闭 iCloud 提醒事项同步（默认关闭）
- **默认关闭**：`ENABLE_ICLOUD_SYNC = "false"`，主界面简洁无多余按钮，所有 `/api/bridge/*` 接口自动返回 `403`。
- **需要开启时**：把 `ENABLE_ICLOUD_SYNC` 改为 `"true"` 重新部署，再按 [客户端教程（iCloud 同步部分）](./GUIDE_WINDOWS_AND_IOS.md#可选开启-apple-icloud-提醒事项双向同步) 在网页设置中打开个人开关即可。

---

## 第四步：构建并部署上线（两种部署形态任选）

### 方式一：Cloudflare Workers + Static Assets（最简单，推荐）
一行命令同时构建前端 PWA 与 Worker 后端并上线：

```bash
# 在项目根目录运行
pnpm deploy:cf
```
部署成功后终端会直接输出访问地址，例如：`https://ms-todo-clone.<你的子域>.workers.dev`。

### 方式二：Cloudflare Pages + `_worker.js`（如果你习惯用 Pages 项目）
1. 本地构建前端与 `_worker.js`：
```bash
pnpm --filter @todo/web build
pnpm --filter @todo/worker build
cp apps/worker/dist/index.js apps/web/dist/_worker.js
```
2. 在 Cloudflare Dashboard → **Workers & Pages → Create → Pages → Direct Upload** 创建项目（例如 `my-ms-todo`），上传 `apps/web/dist` 文件夹；或直接命令行部署：
```bash
wrangler pages deploy apps/web/dist --project-name my-ms-todo
```
3. **关键步骤（Pages 必做）**：在 Cloudflare Pages 项目 → **Settings → Bindings** → 点击 **Add → D1 database**：
   - **Variable name** 必须填：`DB`
   - **D1 database** 选择：`ms-todo-db`
   - 保存后点击一次 **Retry deployment**（或重新执行一次 `wrangler pages deploy`）使绑定生效！

---

## 第五步：验证部署与绑定自定义域名

### 1. 健康检查
浏览器或终端访问 `https://<你的域名>/api/health`：

```bash
curl https://<你的域名>/api/health
```

看到以下 JSON 即代表部署 100% 成功：
```json
{
  "ok": true,
  "service": "ms-todo-clone-worker",
  "deployment": "cloudflare-workers-d1",
  "authMode": "multi-user",
  "attachments": true,
  "maxAttachmentBytes": 716800,
  "features": {
    "icloudSync": false
  }
}
```

### 2. 绑定自己的域名（推荐）
国内部分网络直连 `*.pages.dev` 或 `*.workers.dev` 可能不稳定，建议在 Cloudflare 后台 → 你的项目 → **Custom domains** 添加你自己的域名（例如 `todo.yourdomain.com`），Cloudflare 会自动签发免费 HTTPS 证书。

---

## 常见问题排查（FAQ）

| 现象 | 原因 | 解决方法 |
| --- | --- | --- |
| 打开 `/api/health` 返回了一段 HTML 而不是 JSON | 使用 Pages 部署时忘了复制 `_worker.js` 到 `apps/web/dist/` | 重新执行 `pnpm --filter @todo/worker build && cp apps/worker/dist/index.js apps/web/dist/_worker.js` 再部署 |
| 登录/注册报 `500` 或 `DB is undefined` | Pages 后台未绑定 D1 数据库 | 在 Pages → Settings → Bindings 添加 D1 绑定，变量名必须严格大写 `DB`，然后重新部署 |
| 上传图片提示超过大小限制 | Cloudflare D1 单行限制 700 KB | 压缩图片后再粘贴，或改用 [自有服务器版](./GUIDE_SELF_HOSTED.md)（默认 25 MB） |
| 更新后页面样式没变化 | 浏览器 PWA Service Worker 缓存了旧版本 | 按 **`Ctrl + Shift + R`** 强制刷新（注意：单独 `Ctrl + R` 在本应用内是触发云同步快捷键） |
