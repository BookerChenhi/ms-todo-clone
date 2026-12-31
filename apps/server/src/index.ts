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
const AI_BASE_URL = (process.env.AI_BASE_URL ?? '').trim();
const AI_API_KEY = (process.env.AI_API_KEY ?? '').trim();
const AI_MODEL = (process.env.AI_MODEL ?? '').trim();
const TAVILY_API_KEY = (process.env.TAVILY_API_KEY ?? '').trim();
const TAVILY_BASE_URL = (process.env.TAVILY_BASE_URL ?? 'https://api.tavily.com').trim();
const DEEPGRAM_API_KEY = (process.env.DEEPGRAM_API_KEY ?? '').trim();
const DEEPGRAM_BASE_URL = (process.env.DEEPGRAM_BASE_URL ?? 'https://api.deepgram.com/v1').trim();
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
      aiProxy: true,
      aiServerDefault: Boolean(AI_BASE_URL && AI_MODEL),
      tavilyServerDefault: Boolean(TAVILY_API_KEY),
      deepgramServerDefault: Boolean(DEEPGRAM_API_KEY),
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

app.post('/api/ai/chat', requireUserSession, async (c) => {
  const body = await c.req
    .json<{
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      messages?: unknown[];
      tools?: unknown[];
      tool_choice?: unknown;
      temperature?: number;
      max_tokens?: number;
      enable_search?: boolean;
      web_search_options?: Record<string, unknown>;
      extraBody?: Record<string, unknown>;
    }>()
    .catch(() => null);

  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return c.json({ error: '缺少有效的对话消息 messages' }, 400);
  }

  const baseUrl = (body.baseUrl?.trim() || AI_BASE_URL).replace(/\/+$/, '');
  const apiKey = (body.apiKey?.trim() || AI_API_KEY).trim();
  const model = (body.model?.trim() || AI_MODEL).trim();

  if (!baseUrl || !model) {
    return c.json({ error: '请先在「账号与设置 → AI 模型设置」配置接口地址与模型名称' }, 400);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    return c.json({ error: 'AI 接口地址格式无效' }, 400);
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return c.json({ error: 'AI 接口仅支持 http/https 协议' }, 400);
  }
  if (parsedUrl.hostname === '169.254.169.254') {
    return c.json({ error: '不允许访问此主机地址' }, 400);
  }

  const stripped = baseUrl
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/audio\/transcriptions$/i, '');
  const endpoint = `${stripped}/chat/completions`;

  const upstreamPayload: Record<string, unknown> = {
    model,
    messages: body.messages,
    temperature: typeof body.temperature === 'number' ? body.temperature : 0.25,
  };
  if (typeof body.max_tokens === 'number' && body.max_tokens > 0) {
    upstreamPayload.max_tokens = body.max_tokens;
  }
  if (Array.isArray(body.tools) && body.tools.length > 0) {
    upstreamPayload.tools = body.tools;
    upstreamPayload.tool_choice = body.tool_choice ?? 'auto';
  }
  if (body.enable_search === true) {
    upstreamPayload.enable_search = true;
  }
  if (body.web_search_options && typeof body.web_search_options === 'object') {
    upstreamPayload.web_search_options = body.web_search_options;
  }
  if (body.extraBody && typeof body.extraBody === 'object' && !Array.isArray(body.extraBody)) {
    for (const [k, v] of Object.entries(body.extraBody)) {
      if (k !== 'messages' && k !== 'apiKey' && k !== 'baseUrl') {
        upstreamPayload[k] = v;
      }
    }
  }

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  try {
    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(upstreamPayload),
    });
    const text = await upstream.text();
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
    if (!upstream.ok) {
      const errObj = (parsed as { error?: { message?: string } | string } | null)?.error;
      const errMsg =
        errObj && typeof errObj === 'object'
          ? (errObj.message ?? `HTTP ${upstream.status}`)
          : typeof errObj === 'string'
            ? errObj
            : text.slice(0, 240) || `HTTP ${upstream.status}`;
      return c.json({ error: `大模型接口返回错误 (${upstream.status}): ${errMsg}` }, 502);
    }
    if (!parsed) {
      return c.json({ error: '大模型接口返回了非 JSON 响应' }, 502);
    }
    return c.json(parsed, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : '网络请求失败';
    return c.json({ error: `无法连接大模型接口: ${message}` }, 502);
  }
});

app.post('/api/ai/search', requireUserSession, async (c) => {
  const body = await c.req
    .json<{
      baseUrl?: string;
      apiKey?: string;
      query?: string;
      searchDepth?: 'basic' | 'advanced';
      maxResults?: number;
    }>()
    .catch(() => null);

  const query = body?.query?.trim() || '';
  if (!query) {
    return c.json({ error: '缺少搜索关键词 query' }, 400);
  }

  const baseUrl = (body?.baseUrl?.trim() || TAVILY_BASE_URL || 'https://api.tavily.com')
    .replace(/\/+$/, '')
    .replace(/\/search$/i, '');
  const apiKey = (body?.apiKey?.trim() || TAVILY_API_KEY).trim();
  if (!apiKey) {
    return c.json({ error: '请先配置 Tavily API Key（tvly-...）' }, 400);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    return c.json({ error: 'Tavily 接口地址无效' }, 400);
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return c.json({ error: 'Tavily 接口仅支持 http/https 协议' }, 400);
  }
  if (parsedUrl.hostname === '169.254.169.254') {
    return c.json({ error: '不允许访问此主机地址' }, 400);
  }

  try {
    const upstream = await fetch(`${baseUrl}/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        search_depth: body?.searchDepth === 'advanced' ? 'advanced' : 'basic',
        include_answer: true,
        max_results: Math.max(1, Math.min(8, Number(body?.maxResults) || 5)),
      }),
    });
    const text = await upstream.text();
    const parsed = (() => {
      try {
        return JSON.parse(text) as {
          answer?: string;
          results?: Array<{ title?: string; url?: string; content?: string }>;
          detail?: { error?: string } | string;
          error?: string;
        };
      } catch {
        return null;
      }
    })();

    if (!upstream.ok) {
      const errMsg =
        (typeof parsed?.detail === 'object' ? parsed.detail?.error : parsed?.detail) ||
        parsed?.error ||
        text.slice(0, 220) ||
        `HTTP ${upstream.status}`;
      return c.json({ error: `Tavily 搜索接口返回错误 (${upstream.status}): ${errMsg}` }, 502);
    }

    const results = (parsed?.results ?? [])
      .filter((r) => Boolean(r?.title && r?.url))
      .map((r) => ({
        title: String(r.title),
        url: String(r.url),
        content: String(r.content ?? ''),
      }));
    return c.json(
      {
        provider: 'tavily',
        answer: typeof parsed?.answer === 'string' ? parsed.answer : undefined,
        results,
      },
      200,
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Tavily 请求失败';
    return c.json({ error: `无法连接 Tavily 搜索服务: ${message}` }, 502);
  }
});

app.post('/api/ai/transcribe', requireUserSession, async (c) => {
  const body = await c.req
    .json<{
      provider?: 'deepgram' | 'openai_compatible';
      baseUrl?: string;
      apiKey?: string;
      model?: string;
      audioBase64?: string;
      mimeType?: string;
      fileName?: string;
      language?: string;
    }>()
    .catch(() => null);

  if (!body?.audioBase64) {
    return c.json({ error: '缺少音频数据 audioBase64' }, 400);
  }

  const provider = body.provider === 'deepgram' ? 'deepgram' : 'openai_compatible';
  const rawB64 = body.audioBase64.includes(',')
    ? body.audioBase64.slice(body.audioBase64.indexOf(',') + 1)
    : body.audioBase64;
  const bytes = Buffer.from(rawB64.trim(), 'base64');
  const mimeType = body.mimeType?.trim() || 'audio/wav';

  if (provider === 'deepgram') {
    const baseUrl = (body.baseUrl?.trim() || DEEPGRAM_BASE_URL || 'https://api.deepgram.com/v1')
      .replace(/\/+$/, '')
      .replace(/\/listen$/i, '');
    const apiKey = (body.apiKey?.trim() || DEEPGRAM_API_KEY).trim();
    const model = (body.model?.trim() || 'nova-2').trim();
    if (!apiKey) {
      return c.json({ error: '请先配置 Deepgram API Key' }, 400);
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(baseUrl);
    } catch {
      return c.json({ error: 'Deepgram 接口地址无效' }, 400);
    }
    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return c.json({ error: 'Deepgram 接口仅支持 http/https 协议' }, 400);
    }
    if (parsedUrl.hostname === '169.254.169.254') {
      return c.json({ error: '不允许访问此主机地址' }, 400);
    }

    const params = new URLSearchParams();
    params.set('model', model);
    params.set('smart_format', 'true');
    params.set('punctuate', 'true');
    const lang = body.language?.trim() || 'auto';
    if (lang === 'auto') {
      params.set('detect_language', 'true');
    } else {
      params.set('language', lang);
    }

    try {
      const upstream = await fetch(`${baseUrl}/listen?${params.toString()}`, {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': mimeType,
        },
        body: bytes,
      });
      const text = await upstream.text();
      const parsed = (() => {
        try {
          return JSON.parse(text) as {
            results?: { channels?: Array<{ alternatives?: Array<{ transcript?: string }> }> };
            err_msg?: string;
            message?: string;
            error?: string;
          };
        } catch {
          return null;
        }
      })();
      if (!upstream.ok) {
        const errMsg =
          parsed?.err_msg || parsed?.message || parsed?.error || text.slice(0, 220) || `HTTP ${upstream.status}`;
        return c.json({ error: `Deepgram 语音识别返回错误 (${upstream.status}): ${errMsg}` }, 502);
      }
      const transcript =
        parsed?.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() || '';
      return c.json({ text: transcript, provider: 'deepgram' }, 200);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Deepgram 请求失败';
      return c.json({ error: `Deepgram 语音识别失败: ${message}` }, 502);
    }
  }

  const baseUrl = (body.baseUrl?.trim() || AI_BASE_URL).replace(/\/+$/, '');
  const apiKey = (body.apiKey?.trim() || AI_API_KEY).trim();
  const model = (body.model?.trim() || 'whisper-1').trim();
  if (!baseUrl) {
    return c.json({ error: '请先配置 AI 接口地址' }, 400);
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrl);
  } catch {
    return c.json({ error: 'AI 语音转写接口地址格式无效' }, 400);
  }
  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return c.json({ error: 'AI 接口仅支持 http/https 协议' }, 400);
  }
  if (parsedUrl.hostname === '169.254.169.254') {
    return c.json({ error: '不允许访问此主机地址' }, 400);
  }

  const stripped = baseUrl
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/audio\/transcriptions$/i, '');
  const endpoint = `${stripped}/audio/transcriptions`;

  try {
    const fileName = body.fileName?.trim() || 'recording.wav';

    const form = new FormData();
    form.append('file', new Blob([bytes], { type: mimeType }), fileName);
    form.append('model', model);
    if (body.language?.trim() && body.language !== 'auto') {
      form.append('language', body.language.trim());
    }

    const headers: Record<string, string> = {};
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`;
    }

    const upstream = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: form,
    });
    const text = await upstream.text();
    let parsed: { text?: string; error?: { message?: string } | string } | null = null;
    try {
      parsed = JSON.parse(text) as { text?: string; error?: { message?: string } | string };
    } catch {
      parsed = null;
    }

    if (!upstream.ok) {
      const errMsg =
        parsed?.error && typeof parsed.error === 'object'
          ? (parsed.error.message ?? `HTTP ${upstream.status}`)
          : typeof parsed?.error === 'string'
            ? parsed.error
            : text.slice(0, 240) || `HTTP ${upstream.status}`;
      return c.json({ error: `语音转写接口返回错误 (${upstream.status}): ${errMsg}` }, 502);
    }

    const transcript = typeof parsed?.text === 'string' ? parsed.text.trim() : text.trim();
    return c.json({ text: transcript, provider: 'openai_compatible' }, 200);
  } catch (err) {
    const message = err instanceof Error ? err.message : '音频转写失败';
    return c.json({ error: `语音转写失败: ${message}` }, 502);
  }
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
