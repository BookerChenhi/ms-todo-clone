import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { requireUserSession, type AppBindings } from './auth.js';
import { attachmentRoutes } from './routes/attachments.js';
import { authRoutes } from './routes/auth.js';
import { syncRoutes } from './routes/sync.js';

const app = new Hono<AppBindings>();

app.use('/api/*', cors());

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'ms-todo-clone-worker',
    authMode: 'multi-user',
    attachments: true,
    maxAttachmentBytes: 700 * 1024,
    env: c.env.APP_ENV ?? 'development',
    timestamp: new Date().toISOString(),
  });
});

app.route('/api/auth', authRoutes);

app.use('/api/sync/*', requireUserSession);
app.use('/api/attachments', requireUserSession);
app.use('/api/attachments/*', requireUserSession);

app.route('/api/sync', syncRoutes);
app.route('/api/attachments', attachmentRoutes);

app.all('*', (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

export default app;
