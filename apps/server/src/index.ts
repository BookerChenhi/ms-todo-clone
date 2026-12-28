import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono, type MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import type { BridgeSyncRequest, SyncDeltaRequest } from '@todo/shared';
import { generateRandomToken, hashPassword, sha256Hex, verifyPassword } from './crypto.js';
import { TodoSqliteStore, type AuthUser } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.PORT ?? '3000');
const HOST = process.env.HOST ?? '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR ?? path.join(process.cwd(), 'data'));
const WEB_DIST_DIR = path.resolve(
  process.env.WEB_DIST_DIR ?? path.resolve(__dirname, '../../web/dist'),
);
const INVITE_CODE = (process.env.INVITE_CODE ?? '').trim();
const ENABLE_ICLOUD_SYNC = (process.env.ENABLE_ICLOUD_SYNC ?? 'false').trim().toLowerCase() === 'true';
const MAX_ATTACHMENT_MB = Math.max(1, Number(process.env.MAX_ATTACHMENT_MB ?? '25') || 25);
const MAX_ATTACHMENT_BYTES = MAX_ATTACHMENT_MB * 1024 * 1024;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const store = new TodoSqliteStore(DATA_DIR);

interface ServerVariables {
  user: AuthUser;
  sessionTokenHash?: string;
}

const app = new Hono<{ Variables: ServerVariables }>();

app.use('/api/*', cors());

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

const requireIcloudEnabled: MiddlewareHandler<{ Variables: ServerVariables }> = async (c, next) => {
  if (!ENABLE_ICLOUD_SYNC) {
    return c.json(
      { error: '服务端未开启 iCloud 提醒事项同步（请在 .env 中设置 ENABLE_ICLOUD_SYNC=true 后重启服务）' },
      403,
    );
  }
  return next();
};

const requireUserSession: MiddlewareHandler<{ Variables: ServerVariables }> = async (c, next) => {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token) {
    return c.json({ error: '请先登录账号' }, 401);
  }
  const tokenHash = sha256Hex(token);
  const user = store.findUserBySessionHash(tokenHash, new Date().toISOString());
  if (!user) {
    return c.json({ error: '登录已过期或无效，请重新登录' }, 401);
  }
  c.set('user', user);
  c.set('sessionTokenHash', tokenHash);
  return next();
};

const requireBridgeToken: MiddlewareHandler<{ Variables: ServerVariables }> = async (c, next) => {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token) {
    return c.json({ error: '缺少 iCloud Bridge Token' }, 401);
  }
  const user = store.findUserByBridgeToken(token);
  if (!user) {
    return c.json({ error: 'Bridge Token 无效或已被重新生成，请在网页设置中重新复制' }, 401);
  }
  c.set('user', user);
  return next();
};

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'ms-todo-clone-server',
    deployment: 'self-hosted-node-sqlite',
    runtime: 'node-sqlite',
    authMode: 'multi-user',
    attachments: true,
    maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
    features: {
      icloudSync: ENABLE_ICLOUD_SYNC,
    },
    timestamp: new Date().toISOString(),
  });
});

app.get('/api/auth/config', (c) => {
  return c.json({
    inviteCodeRequired: Boolean(INVITE_CODE),
  });
});

app.post('/api/auth/register', async (c) => {
  const body = await c.req.json<{
    username?: string;
    password?: string;
    displayName?: string;
    inviteCode?: string;
  }>();

  if (INVITE_CODE && body.inviteCode?.trim() !== INVITE_CODE) {
    return c.json({ error: '邀请码不正确，请联系管理员获取' }, 403);
  }

  const username = (body.username ?? '').trim().toLowerCase();
  const password = body.password ?? '';
  const displayName = (body.displayName?.trim() || username).slice(0, 40);

  if (username.length < 2 || username.length > 50 || !/^[a-z0-9._@+-]+$/.test(username)) {
    return c.json({ error: '用户名需为 2–50 位字母、数字、点、下划线或邮箱格式' }, 400);
  }
  if (password.length < 6 || password.length > 128) {
    return c.json({ error: '密码长度需在 6–128 位之间' }, 400);
  }

  if (store.findUserByUsername(username)) {
    return c.json({ error: '该用户名已被注册，请直接登录或更换用户名' }, 409);
  }

  const userId = `usr_${crypto.randomUUID()}`;
  const passwordHash = hashPassword(password);
  const now = new Date().toISOString();
  const user = store.createUserWithDefaultLists(userId, username, displayName, passwordHash, now);

  const rawToken = generateRandomToken(32);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  store.createSession(sha256Hex(rawToken), userId, expiresAt, now);

  return c.json({ token: rawToken, user }, 201);
});

app.post('/api/auth/login', async (c) => {
  const body = await c.req.json<{ username?: string; password?: string }>();
  const username = (body.username ?? '').trim().toLowerCase();
  const password = body.password ?? '';

  if (!username || !password) {
    return c.json({ error: '请输入用户名和密码' }, 400);
  }

  const found = store.findUserByUsername(username);
  if (!found || !verifyPassword(password, found.passwordHash)) {
    return c.json({ error: '用户名或密码错误' }, 401);
  }

  const rawToken = generateRandomToken(32);
  const now = new Date().toISOString();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  store.createSession(sha256Hex(rawToken), found.id, expiresAt, now);

  return c.json({
    token: rawToken,
    user: {
      id: found.id,
      username: found.username,
      displayName: found.displayName,
      createdAt: found.createdAt,
    },
  });
});

app.get('/api/auth/me', requireUserSession, (c) => {
  return c.json({ user: c.get('user') });
});

app.post('/api/auth/logout', requireUserSession, (c) => {
  const tokenHash = c.get('sessionTokenHash');
  if (tokenHash) {
    store.deleteSession(tokenHash);
  }
  return c.json({ ok: true });
});

app.get('/api/auth/bridge-token', requireUserSession, requireIcloudEnabled, (c) => {
  const user = c.get('user');
  const bridgeToken = store.getOrCreateBridgeToken(user.id, () => generateRandomToken(24));
  return c.json({ bridgeToken });
});

app.post('/api/auth/bridge-token/rotate', requireUserSession, requireIcloudEnabled, (c) => {
  const user = c.get('user');
  const bridgeToken = store.rotateBridgeToken(user.id, () => generateRandomToken(24));
  return c.json({ bridgeToken });
});

app.delete('/api/auth/bridge-token', requireUserSession, requireIcloudEnabled, (c) => {
  const user = c.get('user');
  store.revokeBridgeToken(user.id);
  return c.json({ ok: true });
});

app.post('/api/bridge/reminders/sync', requireIcloudEnabled, requireBridgeToken, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<BridgeSyncRequest>();
  const response = store.syncIcloudReminders(user.id, body);
  return c.json(response);
});

app.post('/api/bridge/reminders/ack', requireIcloudEnabled, requireBridgeToken, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    taskBindings?: Array<{ taskId: string; appleReminderId: string }>;
    listBindings?: Array<{ listId: string; appleCalendarId: string }>;
  }>();
  store.ackIcloudBindings(user.id, body.listBindings ?? [], body.taskBindings ?? []);
  return c.json({ ok: true });
});

app.post('/api/sync/delta', requireUserSession, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<SyncDeltaRequest>();
  const response = store.applySyncDelta(
    user.id,
    body.groups ?? [],
    body.lists ?? [],
    body.tasks ?? [],
    body.since ?? null,
  );
  return c.json(response);
});

app.post('/api/attachments', requireUserSession, async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    id?: string;
    taskId?: string;
    fileName?: string;
    mimeType?: string;
    dataBase64?: string;
  }>();

  const taskId = body.taskId?.trim();
  const fileName = (body.fileName?.trim() || 'attachment').slice(0, 180);
  const mimeType = (body.mimeType?.trim() || 'application/octet-stream').slice(0, 120);
  const dataBase64 = body.dataBase64?.trim() ?? '';

  if (!taskId || !dataBase64) {
    return c.json({ error: '缺少 taskId 或附件内容' }, 400);
  }

  const buffer = Buffer.from(dataBase64, 'base64');
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    return c.json({ error: `单个附件不能超过 ${MAX_ATTACHMENT_MB} MB` }, 413);
  }

  if (!store.userOwnsTask(user.id, taskId)) {
    return c.json({ error: '任务尚未同步到服务器，请稍候重试上传' }, 404);
  }

  const id = body.id?.trim() || `att-${crypto.randomUUID()}`;
  const attachment = store.saveAttachmentToDisk(user.id, id, taskId, fileName, mimeType, buffer);
  return c.json({ attachment }, 201);
});

app.get('/api/attachments/:id', requireUserSession, (c) => {
  const user = c.get('user');
  const loaded = store.loadAttachment(user.id, c.req.param('id'));
  if (!loaded) {
    return c.json({ error: '附件不存在或已删除' }, 404);
  }
  return new Response(new Uint8Array(loaded.data), {
    status: 200,
    headers: {
      'Content-Type': loaded.meta.mimeType,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(loaded.meta.fileName)}`,
      'Cache-Control': 'private, max-age=86400',
    },
  });
});

app.delete('/api/attachments/:id', requireUserSession, (c) => {
  const user = c.get('user');
  const ok = store.deleteAttachment(user.id, c.req.param('id'));
  if (!ok) {
    return c.json({ error: '附件不存在' }, 404);
  }
  return c.json({ ok: true });
});

// Serve built PWA frontend static assets when available
if (fs.existsSync(WEB_DIST_DIR)) {
  const relativeDist = path.relative(process.cwd(), WEB_DIST_DIR);
  app.use('*', serveStatic({ root: relativeDist || '.' }));
  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/')) {
      return c.json({ error: 'Not Found' }, 404);
    }
    const indexPath = path.join(WEB_DIST_DIR, 'index.html');
    if (fs.existsSync(indexPath)) {
      return c.html(fs.readFileSync(indexPath, 'utf-8'));
    }
    return c.text('Frontend dist not built yet', 404);
  });
}

console.log(
  `[ms-todo-server] Starting on http://${HOST}:${PORT} | DATA_DIR=${DATA_DIR} | WEB_DIST=${WEB_DIST_DIR} | MAX_ATTACHMENT=${MAX_ATTACHMENT_MB}MB | ICLOUD_SYNC=${ENABLE_ICLOUD_SYNC ? 'enabled' : 'disabled'}`,
);

serve({
  fetch: app.fetch,
  hostname: HOST,
  port: PORT,
});
