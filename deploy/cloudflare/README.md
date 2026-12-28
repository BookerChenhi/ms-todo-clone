# 版本 A：Cloudflare Workers + D1 部署指南

适合**零服务器运维成本**、免费额度内全球边缘加速的场景。

- **后端代码**：[`apps/worker`](../../apps/worker)（Hono + Cloudflare D1 SQLite，`db.batch()` 毫秒级批量同步）
- **前端托管**：同一个 Worker 通过 `[assets]` 托管 [`apps/web/dist`](../../apps/web)（同源部署，无跨域问题）
- **单附件上限**：受 D1 单行大小限制，上限为 **700 KB**（如需大附件请选用 [版本 B：自有服务器部署](../self-hosted/README.md)）
- **iCloud 提醒事项同步**：**默认关闭**（`ENABLE_ICLOUD_SYNC = "false"`），可随时按需开启

---

## 1. 环境准备

```bash
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone
pnpm install
npm install -g wrangler
wrangler login
```

---

## 2. 创建 D1 数据库并执行迁移

```bash
wrangler d1 create ms-todo-db
```

将命令输出的 `database_id` 填入 [`apps/worker/wrangler.toml`](../../apps/worker/wrangler.toml)（参考模板 [`wrangler.example.toml`](./wrangler.example.toml)），然后执行数据库迁移：

```bash
pnpm migrate:cf:remote
```

---

## 3. 配置环境变量（可选）

### 3.1 开启 / 关闭 iCloud 提醒事项同步（默认关闭）
编辑 `apps/worker/wrangler.toml` 中的 `[vars]`（或在 Cloudflare Dashboard → Settings → Variables 中配置）：

```toml
[vars]
APP_ENV = "production"
ENABLE_ICLOUD_SYNC = "false"   # 改为 "true" 开启可选的 iOS Scriptable iCloud 同步接口
```

> 开启后，用户还需要在网页左下角「账号与设置」中手动打开「启用 iCloud 提醒事项同步」开关，才会显示 Bridge Token 和同步入口。详细步骤见 [`bridges/ios-scriptable/README.md`](../../bridges/ios-scriptable/README.md)。

### 3.2 设置注册邀请码（可选）
如果你不希望陌生人自由注册账号：

```bash
cd apps/worker
wrangler secret put INVITE_CODE
```

---

## 4. 一键构建并部署

```bash
pnpm deploy:cf
```

或使用 Cloudflare Pages + `_worker.js` 部署（如果已在 Pages 绑定了 D1 `DB`）：

```bash
pnpm --filter @todo/web build
npx esbuild apps/worker/src/index.ts --bundle --format=esm --outfile=apps/web/dist/_worker.js
wrangler pages deploy apps/web/dist --project-name <你的Pages项目名>
```

---

## 5. 验证运行状态

```bash
curl https://<你的域名>/api/health
```

正常返回示例：
```json
{
  "ok": true,
  "service": "ms-todo-clone-worker",
  "deployment": "cloudflare-workers-d1",
  "maxAttachmentBytes": 716800,
  "features": {
    "icloudSync": false
  }
}
```
