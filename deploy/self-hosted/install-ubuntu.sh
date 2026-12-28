#!/usr/bin/env bash
set -euo pipefail

# Ubuntu 24.04 裸机一键安装与更新脚本（无需 Docker，自动配置 systemd 开机自启）
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SERVICE_NAME="ms-todo"
RUN_USER="${SUDO_USER:-$(whoami)}"

echo "==> 1. 检查 Node.js 22..."
if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/^v//' | cut -d. -f1)" -lt 22 ]]; then
  echo "安装 Node.js 22.x (NodeSource)..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi

echo "==> 2. 启用 pnpm 并安装自有服务器版依赖..."
if ! command -v pnpm >/dev/null 2>&1; then
  sudo npm install -g pnpm@12.21.0
fi

cd "${APP_DIR}"
pnpm install --frozen-lockfile --filter @todo/shared --filter @todo/web --filter @todo/server

echo "==> 3. 编译前端 PWA 与 Node 22 后端..."
pnpm --filter @todo/web build
pnpm --filter @todo/server build

mkdir -p "${APP_DIR}/data"
if [[ ! -f "${APP_DIR}/.env" ]]; then
  cp "${APP_DIR}/.env.example" "${APP_DIR}/.env"
  echo "已生成默认配置文件 ${APP_DIR}/.env（可按需修改 PORT / INVITE_CODE / MAX_ATTACHMENT_MB / ENABLE_ICLOUD_SYNC）"
fi

echo "==> 4. 写入 systemd 服务 /etc/systemd/system/${SERVICE_NAME}.service ..."
NODE_BIN="$(command -v node)"
sudo tee "/etc/systemd/system/${SERVICE_NAME}.service" >/dev/null <<EOF
[Unit]
Description=MS To Do Clone Self-Hosted Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${RUN_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=-${APP_DIR}/.env
Environment=NODE_ENV=production
Environment=DATA_DIR=${APP_DIR}/data
Environment=WEB_DIST_DIR=${APP_DIR}/apps/web/dist
ExecStart=${NODE_BIN} --no-warnings=ExperimentalWarning ${APP_DIR}/apps/server/dist/server.mjs
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now "${SERVICE_NAME}"
sudo systemctl restart "${SERVICE_NAME}"
sleep 1
sudo systemctl --no-pager status "${SERVICE_NAME}" || true
echo ""
echo "✅ 部署完成！本地健康检查：curl http://127.0.0.1:3000/api/health"
