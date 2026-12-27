# Ubuntu 24.04 自托管部署指南

自托管版采用 **Node.js 22 内置 SQLite（WAL 模式）+ Hono + 本地磁盘附件存储**：
- 无需额外安装 MySQL / PostgreSQL，也不需要任何 C++ 原生编译；
- 所有数据集中在 `data/todo.db` 和 `data/attachments/`，备份只需打包 `data/` 目录；
- 单个附件上限默认放开至 **25 MB**（可在 `.env` 中通过 `MAX_ATTACHMENT_MB` 调整）。

---

## 方式一：Docker Compose 一键部署（推荐）

```bash
# 1. 拉取代码
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone

# 2. 创建配置文件（按需填写 INVITE_CODE 邀请码或端口）
cp .env.example .env
nano .env

# 3. 构建并后台启动
docker compose up -d --build

# 4. 验证运行状态
curl http://127.0.0.1:3000/api/health
```

后续升级只需：
```bash
git pull && docker compose up -d --build
```

---

## 方式二：Ubuntu 24.04 裸机运行（systemd 开机自启，免 Docker）

```bash
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone
cp .env.example .env
# 按需编辑 .env 设置 INVITE_CODE / PORT
bash deploy/install-ubuntu.sh
```

查看运行日志与重启：
```bash
sudo journalctl -u ms-todo -f
sudo systemctl restart ms-todo
```

后续升级只需：
```bash
git pull && bash deploy/install-ubuntu.sh
```

---

## 配置 HTTPS 域名（PWA 安装与推送提醒强烈推荐）

浏览器规定：除了 `localhost`，**iOS 添加到主屏幕离线缓存、桌面推送通知和剪贴板粘贴**均要求 **HTTPS**。在 Ubuntu 24.04 上使用 **Caddy** 只需 1 分钟即可自动签发免费 SSL 证书：

```bash
sudo apt-get update && sudo apt-get install -y caddy
sudo cp deploy/Caddyfile.example /etc/caddy/Caddyfile
# 将 /etc/caddy/Caddyfile 中的 todo.yourdomain.com 改成你解析到本机的域名
sudo nano /etc/caddy/Caddyfile
sudo systemctl reload caddy
```

完成后浏览器访问 `https://todo.yourdomain.com` 即可使用！

---

## 数据备份

```bash
# 备份全部账号、任务与附件
tar -czf ms-todo-backup-$(date +%F).tar.gz data/
```
