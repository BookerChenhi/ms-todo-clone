import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bearerAuthMiddleware, type WorkerEnv } from './auth.js';
import { bridgeRoutes } from './routes/bridge.js';
import { syncRoutes } from './routes/sync.js';

const app = new Hono<{ Bindings: WorkerEnv }>();

app.use('/api/*', cors());

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'ms-todo-clone-worker',
    env: c.env.APP_ENV ?? 'development',
    timestamp: new Date().toISOString(),
  });
});

app.use('/api/sync/*', bearerAuthMiddleware);
app.use('/api/bridge/*', bearerAuthMiddleware);

app.route('/api/sync', syncRoutes);
app.route('/api/bridge', bridgeRoutes);

app.all('*', (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

export default app;
