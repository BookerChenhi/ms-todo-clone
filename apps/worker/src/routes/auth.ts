import { Hono } from 'hono';
import { requireIcloudEnabled, requireUserSession, type AppBindings } from '../auth.js';
import { generateRandomToken, hashPassword, sha256Hex, verifyPassword } from '../crypto.js';

export const authRoutes = new Hono<AppBindings>();

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

interface DbUserFull {
  id: string;
  username: string;
  display_name: string;
  password_hash: string;
  created_at: string;
}

function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

async function createSession(db: D1Database, userId: string): Promise<string> {
  const rawToken = generateRandomToken(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS).toISOString();

  await db
    .prepare(
      `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
       VALUES (?, ?, ?, ?)`,
    )
    .bind(tokenHash, userId, expiresAt, now.toISOString())
    .run();

  return rawToken;
}

authRoutes.get('/config', (c) => {
  const inviteRequired = Boolean(c.env.INVITE_CODE?.trim());
  return c.json({
    inviteCodeRequired: inviteRequired,
  });
});

authRoutes.post('/register', async (c) => {
  const body = await c.req.json<{
    username?: string;
    password?: string;
    displayName?: string;
    inviteCode?: string;
  }>();

  const expectedInvite = c.env.INVITE_CODE?.trim();
  if (expectedInvite && body.inviteCode?.trim() !== expectedInvite) {
    return c.json({ error: '邀请码不正确，请联系管理员获取' }, 403);
  }

  const username = normalizeUsername(body.username ?? '');
  const password = body.password ?? '';
  const displayName = (body.displayName?.trim() || username).slice(0, 40);

  if (username.length < 2 || username.length > 50 || !/^[a-z0-9._@+-]+$/.test(username)) {
    return c.json({ error: '用户名需为 2–50 位字母、数字、点、下划线或邮箱格式' }, 400);
  }
  if (password.length < 6 || password.length > 128) {
    return c.json({ error: '密码长度需在 6–128 位之间' }, 400);
  }

  const db = c.env.DB;
  const existing = await db
    .prepare('SELECT id FROM users WHERE username = ?')
    .bind(username)
    .first<{ id: string }>();
  if (existing) {
    return c.json({ error: '该用户名已被注册，请直接登录或更换用户名' }, 409);
  }

  const countRow = await db.prepare('SELECT COUNT(*) as cnt FROM users').first<{ cnt: number }>();
  const isFirstUser = (countRow?.cnt ?? 0) === 0;

  const userId = `usr_${crypto.randomUUID()}`;
  const passwordHash = await hashPassword(password);
  const internalTokenPlaceholder = `unused_${generateRandomToken(16)}`;
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO users (id, username, display_name, password_hash, bridge_token, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(userId, username, displayName, passwordHash, internalTokenPlaceholder, now)
    .run();

  if (isFirstUser) {
    await db.prepare("UPDATE list_groups SET user_id = ? WHERE user_id = ''").bind(userId).run();
    await db.prepare("UPDATE task_lists SET user_id = ? WHERE user_id = ''").bind(userId).run();
    await db.prepare("UPDATE tasks SET user_id = ? WHERE user_id = ''").bind(userId).run();
    await db.prepare("UPDATE task_steps SET user_id = ? WHERE user_id = ''").bind(userId).run();
  }

  const existingDefault = await db
    .prepare('SELECT id FROM task_lists WHERE user_id = ? AND is_system_default = 1 LIMIT 1')
    .bind(userId)
    .first<{ id: string }>();

  if (!existingDefault) {
    await db
      .prepare(
        `INSERT INTO task_lists (
           id, user_id, title, icon, theme_color, group_id, is_system_default,
           apple_calendar_id, sort_order, created_at, updated_at, deleted_at
         ) VALUES (?, ?, '任务', 'home', '#2564CF', NULL, 1, NULL, 0, ?, ?, NULL)`,
      )
      .bind(`list-tasks-${userId}`, userId, now, now)
      .run();
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO task_lists (
         id, user_id, title, icon, theme_color, group_id, is_system_default,
         apple_calendar_id, sort_order, created_at, updated_at, deleted_at
       ) VALUES (?, ?, 'Work', 'list', 'linear-gradient(180deg, #4E6BA6 0%, #5F7DB8 100%)', NULL, 0, NULL, 1, ?, ?, NULL)`,
    )
    .bind(`list-work-${userId}`, userId, now, now)
    .run();

  const token = await createSession(db, userId);

  return c.json(
    {
      token,
      user: {
        id: userId,
        username,
        displayName,
        createdAt: now,
      },
    },
    201,
  );
});

authRoutes.post('/login', async (c) => {
  const body = await c.req.json<{ username?: string; password?: string }>();
  const username = normalizeUsername(body.username ?? '');
  const password = body.password ?? '';

  if (!username || !password) {
    return c.json({ error: '请输入用户名和密码' }, 400);
  }

  const db = c.env.DB;
  const userRow = await db
    .prepare(
      `SELECT id, username, display_name, password_hash, created_at
       FROM users WHERE username = ?`,
    )
    .bind(username)
    .first<DbUserFull>();

  if (!userRow || !(await verifyPassword(password, userRow.password_hash))) {
    return c.json({ error: '用户名或密码错误' }, 401);
  }

  const token = await createSession(db, userRow.id);

  return c.json({
    token,
    user: {
      id: userRow.id,
      username: userRow.username,
      displayName: userRow.display_name,
      createdAt: userRow.created_at,
    },
  });
});

authRoutes.get('/me', requireUserSession, (c) => {
  return c.json({ user: c.get('user') });
});

authRoutes.post('/logout', requireUserSession, async (c) => {
  const tokenHash = c.get('sessionTokenHash');
  if (tokenHash) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
  }
  return c.json({ ok: true });
});

authRoutes.get('/bridge-token', requireUserSession, requireIcloudEnabled, async (c) => {
  const user = c.get('user');
  const row = await c.env.DB.prepare('SELECT bridge_token FROM users WHERE id = ?')
    .bind(user.id)
    .first<{ bridge_token: string }>();

  let bridgeToken = row?.bridge_token ?? '';
  if (!bridgeToken || bridgeToken.startsWith('unused_')) {
    bridgeToken = `todo_ios_${generateRandomToken(24)}`;
    await c.env.DB.prepare('UPDATE users SET bridge_token = ? WHERE id = ?')
      .bind(bridgeToken, user.id)
      .run();
  }

  return c.json({ bridgeToken });
});

authRoutes.post('/bridge-token/rotate', requireUserSession, requireIcloudEnabled, async (c) => {
  const user = c.get('user');
  const bridgeToken = `todo_ios_${generateRandomToken(24)}`;
  await c.env.DB.prepare('UPDATE users SET bridge_token = ? WHERE id = ?')
    .bind(bridgeToken, user.id)
    .run();
  return c.json({ bridgeToken });
});

authRoutes.delete('/bridge-token', requireUserSession, requireIcloudEnabled, async (c) => {
  const user = c.get('user');
  const placeholder = `unused_${generateRandomToken(16)}`;
  await c.env.DB.prepare('UPDATE users SET bridge_token = ? WHERE id = ?')
    .bind(placeholder, user.id)
    .run();
  return c.json({ ok: true });
});
