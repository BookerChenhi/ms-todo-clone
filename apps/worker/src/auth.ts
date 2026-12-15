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
  APP_ENV?: string;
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
