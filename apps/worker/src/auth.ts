import type { MiddlewareHandler } from 'hono';
import { sha256Hex } from './crypto.js';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  /** Optional registration invite code (leave unset to allow open signup) */
  INVITE_CODE?: string;
  /** Optional feature switch for iCloud Reminders Scriptable bridge ("true" to enable, default "false") */
  ENABLE_ICLOUD_SYNC?: string;
  /** Optional admin-configured default OpenAI-compatible AI endpoint */
  AI_BASE_URL?: string;
  AI_API_KEY?: string;
  AI_MODEL?: string;
  /** Optional admin-configured Tavily web search & Deepgram speech defaults */
  TAVILY_API_KEY?: string;
  TAVILY_BASE_URL?: string;
  DEEPGRAM_API_KEY?: string;
  DEEPGRAM_BASE_URL?: string;
  APP_ENV?: string;
}

export function isIcloudSyncEnabled(env: WorkerEnv): boolean {
  return (env.ENABLE_ICLOUD_SYNC ?? 'false').trim().toLowerCase() === 'true';
}

export function isServerAiDefaultConfigured(env: WorkerEnv): boolean {
  return Boolean(env.AI_BASE_URL?.trim() && env.AI_MODEL?.trim());
}

export interface AppBindings {
  Bindings: WorkerEnv;
  Variables: {
    user: AuthUser;
    sessionTokenHash?: string;
  };
}

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  created_at: string;
}

function rowToAuthUser(row: UserRow): AuthUser {
  return {
    id: row.id,
    username: row.username,
    displayName: row.display_name,
    createdAt: row.created_at,
  };
}

function extractBearerToken(headerValue: string | undefined): string | null {
  if (!headerValue) return null;
  const match = headerValue.match(/^Bearer\s+(.+)$/i);
  return match?.[1]?.trim() || null;
}

/**
 * Blocks optional iCloud Reminders endpoints unless ENABLE_ICLOUD_SYNC="true".
 */
export const requireIcloudEnabled: MiddlewareHandler<AppBindings> = async (c, next) => {
  if (!isIcloudSyncEnabled(c.env)) {
    return c.json(
      { error: '服务端未开启 iCloud 提醒事项同步（请在部署环境变量中设置 ENABLE_ICLOUD_SYNC=true）' },
      403,
    );
  }
  return next();
};

/**
 * Authenticates Web / Desktop requests using a per-user session token.
 */
export const requireUserSession: MiddlewareHandler<AppBindings> = async (c, next) => {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token) {
    return c.json({ error: '请先登录账号' }, 401);
  }

  const tokenHash = await sha256Hex(token);
  const now = new Date().toISOString();

  const row = await c.env.DB.prepare(
    `SELECT u.id, u.username, u.display_name, u.created_at
     FROM sessions s
     INNER JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND s.expires_at > ?`,
  )
    .bind(tokenHash, now)
    .first<UserRow>();

  if (!row) {
    return c.json({ error: '登录已过期或无效，请重新登录' }, 401);
  }

  c.set('user', rowToAuthUser(row));
  c.set('sessionTokenHash', tokenHash);
  return next();
};

/**
 * Authenticates iOS Scriptable bridge requests using a per-user bridge token (`todo_ios_*`).
 */
export const requireBridgeToken: MiddlewareHandler<AppBindings> = async (c, next) => {
  const token = extractBearerToken(c.req.header('Authorization'));
  if (!token || token.startsWith('unused_')) {
    return c.json({ error: '无效或未启用的 iCloud Bridge Token' }, 401);
  }

  const row = await c.env.DB.prepare(
    `SELECT id, username, display_name, created_at
     FROM users
     WHERE bridge_token = ?`,
  )
    .bind(token)
    .first<UserRow>();

  if (!row) {
    return c.json({ error: 'Bridge Token 无效或已被重新生成，请在网页设置中重新复制' }, 401);
  }

  c.set('user', rowToAuthUser(row));
  return next();
};
