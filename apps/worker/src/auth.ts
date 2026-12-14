import type { MiddlewareHandler } from 'hono';

export interface WorkerEnv {
  DB: D1Database;
  ASSETS?: Fetcher;
  SYNC_API_TOKEN?: string;
  APP_ENV?: string;
}

/**
 * Protects API endpoints with a single-user Bearer token configured via
 * `wrangler secret put SYNC_API_TOKEN`. In local dev without a token set,
 * requests pass through for frictionless local testing.
 */
export const bearerAuthMiddleware: MiddlewareHandler<{ Bindings: WorkerEnv }> = async (c, next) => {
  const expectedToken = c.env.SYNC_API_TOKEN?.trim();
  if (!expectedToken) {
    return next();
  }

  const authHeader = c.req.header('Authorization') ?? '';
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match || match[1] !== expectedToken) {
    return c.json({ error: 'Unauthorized: invalid or missing sync token' }, 401);
  }

  return next();
};
