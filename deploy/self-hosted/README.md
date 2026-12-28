# 版本 B：自有服务器部署指南（Ubuntu 24.04 / Docker / systemd）

适合部署在自己的 VPS / 云服务器（推荐 **Ubuntu 24.04 LTS**），数据完全自主掌控。

- **后端代码**：[`apps/server`](../../apps/server)（Node.js 22 内置 `node:sqlite` WAL 模式 + Hono，**零 C++ 原生编译依赖**）
- **数据落盘**：全部数据库与附件集中在 `./data/`（`data/todo.db` + `data/attachments/`），备份只需打包 `data/`
- **单附件上限**：默认 **25 MB**（可在 `.env` 中通过 `MAX_ATTACHMENT_MB` 自由调大）
- **iCloud 提醒事项同步**：**默认关闭**（`ENABLE_ICLOUD_SYNC=false`），可在 `.env` 中按需设为 `true` 开启

---

## 方式一：Docker Compose 一键部署（推荐）

```bash
# 1. 拉取代码
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone

# 2. 创建配置文件
cp .env.example .env
nano .env
```

`.env` 可配置项说明：
```dotenv
PORT=3000
INVITE_CODE=               # 可选：填写后注册页要求输入邀请码
MAX_ATTACHMENT_MB=25       # 单附件大小上限（MB）
ENABLE_ICLOUD_SYNC=false   # 可选：改为 true 开启 iCloud 提醒事项同步桥接
```

```bash
# 3. 构建并后台启动
docker compose up -d --build

# 4. 验证运行状态
curl http://127.0.0.1:3000/api/health
```

后续升级：
```bash
git pull && docker compose up -d --build
```

---

## 方式二：Ubuntu 24.04 裸机运行（systemd 开机自启，免 Docker）

```bash
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone
cp .env.example .env
# 按需编辑 .env（设置 PORT / INVITE_CODE / MAX_ATTACHMENT_MB / ENABLE_ICLOUD_SYNC）
bash deploy/self-hosted/install-ubuntu.sh
```

常用运维命令：
```bash
sudo systemctl status ms-todo
sudo systemctl restart ms-todo
sudo journalctl -u ms-todo -f
```

后续升级：
```bash
git pull && bash deploy/self-hosted/install-ubuntu.sh
```

---

## 配置 HTTPS 域名（PWA 安装、推送提醒与 iCloud 桥接强烈推荐）

除 `localhost` 外，浏览器要求 **HTTPS** 才会启用 iOS PWA 离线缓存、Windows 桌面推送提醒和 `Ctrl+V` 剪贴板粘贴。使用 **Caddy** 1 分钟自动签发免费 Let's Encrypt 证书：

```bash
sudo apt-get update && sudo apt-get install -y caddy
sudo cp deploy/self-hosted/Caddyfile.example /etc/caddy/Caddyfile
# 将 /etc/caddy/Caddyfile 中的 todo.yourdomain.com 改为你的域名
sudo nano /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

---

## 开启可选的 iCloud 提醒事项同步

1. 在 `.env` 中设置 `ENABLE_ICLOUD_SYNC=true` 并重启服务（`docker compose up -d` 或 `sudo systemctl restart ms-todo`）。
2. 打开网页左下角 **「账号与设置」**，打开 **「启用 iCloud 提醒事项同步」** 开关并复制专属 `Bridge Token`。
3. 按 [`bridges/ios-scriptable/README.md`](../../bridges/ios-scriptable/README.md) 配置 iPhone Scriptable 脚本即可（支持直接填你的 Ubuntu HTTPS 域名）。

---

## 数据备份

```bash
tar -czf ms-todo-backup-$(date +%F).tar.gz data/
```
