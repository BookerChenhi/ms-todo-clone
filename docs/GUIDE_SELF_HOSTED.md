# 教程二：自有服务器（Ubuntu 24.04）完整部署指南

如果你拥有一台自己的云服务器 / VPS（推荐 **Ubuntu 24.04 LTS**），本方案提供完全自主掌控的私有部署体验：

- **零额外数据库运维**：使用 **Node.js 22 内置 `node:sqlite`（WAL 模式）**，无需安装 MySQL / PostgreSQL，也不需要任何 C++ 原生编译环境；
- **大附件支持**：附件直接存储在服务器本地磁盘 `data/attachments/`，默认上限 **25 MB**（可在 `.env` 中自由调到 50 MB / 100 MB）；
- **备份极简**：所有账号、任务与附件都在单个 `data/` 目录里，一条 `tar` 命令就能整库备份。

---

## 第一步：服务器基础准备

SSH 登录你的 Ubuntu 24.04 服务器，放行防火墙的 `80` 和 `443` 端口（HTTPS 必需）：

```bash
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

> 如果使用阿里云 / 腾讯云 / AWS / 华为云等厂商，请同时在云控制台的 **安全组（Security Group）** 中放行 TCP `80` 和 `443` 入站规则。

---

## 第二步：拉取代码并配置 `.env`

```bash
git clone https://github.com/BookerChenhi/ms-todo-clone.git
cd ms-todo-clone
cp .env.example .env
nano .env
```

`.env` 参数逐项说明：
```dotenv
# 服务监听端口（默认 3000，通过 Caddy 反代后外部只需访问 443 端口）
PORT=3000

# 注册邀请码（强烈建议填写，防止陌生人注册；留空则允许自由注册）
INVITE_CODE=your-secret-invite-code

# 单个附件大小上限（单位 MB，默认 25）
MAX_ATTACHMENT_MB=25

# 可选：是否启用 iCloud 提醒事项同步接口（默认 false 关闭；需要时改为 true）
ENABLE_ICLOUD_SYNC=false
```

按 `Ctrl + O` 回车保存，`Ctrl + X` 退出 `nano`。

---

## 第三步：启动服务（两种方式任选其一）

### 方式一：Docker Compose 一键部署（最推荐）

1. 如服务器尚未安装 Docker，先执行官方一键安装：
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker $USER
# 重新登录 SSH 或执行 newgrp docker 让权限生效
```

2. 构建并后台启动：
```bash
cd ~/ms-todo-clone
docker compose up -d --build
```

3. 验证运行状态：
```bash
curl http://127.0.0.1:3000/api/health
```
正常应返回 JSON，其中包含 `"deployment": "self-hosted-node-sqlite"` 和 `"maxAttachmentBytes": 26214400`（25 MB）。

---

### 方式二：Ubuntu 24.04 裸机运行（systemd 开机自启，免 Docker）

不想装 Docker 时，直接运行仓库自带的一键脚本：

```bash
cd ~/ms-todo-clone
bash deploy/self-hosted/install-ubuntu.sh
```

脚本会自动完成：
1. 检查并安装 Node.js 22.x 与 pnpm；
2. 仅安装自有服务器版所需依赖，编译前端 PWA 与后端单文件 `dist/server.mjs`；
3. 自动写入并启用 `/etc/systemd/system/ms-todo.service`（开机自启 + 异常自动拉起）。

常用运维命令：
```bash
sudo systemctl status ms-todo      # 查看运行状态
sudo systemctl restart ms-todo     # 修改 .env 后重启生效
sudo journalctl -u ms-todo -f      # 实时查看日志
```

---

## 第四步：配置域名与自动免费 HTTPS（强烈推荐）

浏览器安全策略规定：除 `localhost` 外，**iOS PWA 添加到主屏幕、Windows 推送通知、`Ctrl+V` 剪贴板粘贴图片**都必须通过 **HTTPS** 才能正常工作。

1. 在你的域名 DNS 服务商处添加一条 **A 记录**：`todo.yourdomain.com` → 指向你的 Ubuntu 服务器公网 IP。
2. 在服务器上安装 **Caddy**（自动申请与续期免费 Let's Encrypt SSL 证书）：

```bash
sudo apt-get update && sudo apt-get install -y caddy
sudo cp deploy/self-hosted/Caddyfile.example /etc/caddy/Caddyfile
sudo nano /etc/caddy/Caddyfile
```

把里面的 `todo.yourdomain.com` 改成你的实际域名：
```caddyfile
todo.yourdomain.com {
    encode gzip zstd
    reverse_proxy 127.0.0.1:3000
}
```

保存后重载 Caddy：
```bash
sudo systemctl reload caddy
```

等待约 10 秒，用浏览器打开 `https://todo.yourdomain.com` 即可注册第一个账号并开始使用！

---

## 第五步：日常升级、修改配置与备份

### 更新到最新版代码
- **Docker 版**：
  ```bash
  cd ~/ms-todo-clone
  git pull && docker compose up -d --build
  ```
- **裸机 systemd 版**：
  ```bash
  cd ~/ms-todo-clone
  git pull && bash deploy/self-hosted/install-ubuntu.sh
  ```

### 修改 `.env`（例如开启 iCloud 同步或修改邀请码）
- **Docker 版**：改完 `.env` 后运行 `docker compose up -d` 即可立即生效（无需 `--build`）。
- **裸机 systemd 版**：改完 `.env` 后运行 `sudo systemctl restart ms-todo`。

### 整库备份与迁移
```bash
# 备份全部账号、任务与附件（建议配合 crontab 定时执行）
cd ~/ms-todo-clone
tar -czf ms-todo-backup-$(date +%F).tar.gz data/

# 迁移到新服务器时，解压覆盖 data/ 目录后重启服务即可
tar -xzf ms-todo-backup-2026-12-28.tar.gz
```
