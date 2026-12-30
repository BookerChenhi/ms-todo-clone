import { Hono } from 'hono';
import { cors } from 'hono/cors';
import {
  isIcloudSyncEnabled,
  isServerAiDefaultConfigured,
  requireBridgeToken,
  requireIcloudEnabled,
  requireUserSession,
  type AppBindings,
} from './auth.js';
import { aiRoutes } from './routes/ai.js';
import { attachmentRoutes } from './routes/attachments.js';
import { authRoutes } from './routes/auth.js';
import { bridgeRoutes } from './routes/bridge.js';
import { syncRoutes } from './routes/sync.js';

const app = new Hono<AppBindings>();

app.use('/api/*', cors());

app.get('/api/health', (c) => {
  return c.json({
    ok: true,
    service: 'ms-todo-clone-worker',
    deployment: 'cloudflare-workers-d1',
    authMode: 'multi-user',
    attachments: true,
    maxAttachmentBytes: 700 * 1024,
    features: {
      icloudSync: isIcloudSyncEnabled(c.env),
      aiProxy: true,
      aiServerDefault: isServerAiDefaultConfigured(c.env),
      tavilyServerDefault: Boolean(c.env.TAVILY_API_KEY?.trim()),
      deepgramServerDefault: Boolean(c.env.DEEPGRAM_API_KEY?.trim()),
    },
    env: c.env.APP_ENV ?? 'development',
    timestamp: new Date().toISOString(),
  });
});

app.route('/api/auth', authRoutes);

app.use('/api/sync/*', requireUserSession);
app.use('/api/ai/*', requireUserSession);
app.use('/api/attachments', requireUserSession);
app.use('/api/attachments/*', requireUserSession);
app.use('/api/bridge/*', requireIcloudEnabled, requireBridgeToken);

app.route('/api/sync', syncRoutes);
app.route('/api/ai', aiRoutes);
app.route('/api/attachments', attachmentRoutes);
app.route('/api/bridge', bridgeRoutes);

app.all('*', (c) => {
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.notFound();
});

export default app;
