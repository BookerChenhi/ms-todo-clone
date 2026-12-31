import { Hono } from 'hono';
import type { AppBindings } from '../auth.js';

export const aiRoutes = new Hono<AppBindings>();

interface AiProxyRequestBody {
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
}

interface AiTranscribeRequestBody {
  provider?: 'deepgram' | 'openai_compatible';
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  audioBase64?: string;
  mimeType?: string;
  fileName?: string;
  language?: string;
}

interface AiSearchRequestBody {
  baseUrl?: string;
  apiKey?: string;
  query?: string;
  searchDepth?: 'basic' | 'advanced';
  maxResults?: number;
}

function isSafeHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host === '169.254.169.254' || host === 'metadata.google.internal') return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizeAiEndpoint(rawBase: string, suffix: '/chat/completions' | '/audio/transcriptions'): string | null {
  const trimmed = rawBase.trim().replace(/\/+$/, '');
  if (!trimmed || !isSafeHttpUrl(trimmed)) return null;
  const stripped = trimmed
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/audio\/transcriptions$/i, '');
  return `${stripped}${suffix}`;
}

function decodeBase64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const cleaned = b64.includes(',') ? b64.slice(b64.indexOf(',') + 1) : b64;
  const binary = atob(cleaned.trim());
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

aiRoutes.post('/chat', async (c) => {
  const body = await c.req.json<AiProxyRequestBody>().catch(() => null);
  if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
    return c.json({ error: '缺少有效的对话消息 messages' }, 400);
  }

  const baseUrl = (body.baseUrl?.trim() || c.env.AI_BASE_URL?.trim() || '').trim();
  const apiKey = (body.apiKey?.trim() || c.env.AI_API_KEY?.trim() || '').trim();
  const model = (body.model?.trim() || c.env.AI_MODEL?.trim() || '').trim();

  if (!baseUrl || !model) {
    return c.json({ error: '请先在「账号与设置 → AI 模型设置」配置接口地址与模型名称' }, 400);
  }

  const endpoint = normalizeAiEndpoint(baseUrl, '/chat/completions');
  if (!endpoint) {
    return c.json({ error: 'AI 接口地址格式无效或不被允许' }, 400);
  }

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

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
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
      const errMsg =
        (parsed as { error?: { message?: string } | string } | null)?.error &&
        typeof (parsed as { error?: unknown }).error === 'object'
          ? ((parsed as { error?: { message?: string } }).error?.message ?? `HTTP ${upstream.status}`)
          : typeof (parsed as { error?: unknown } | null)?.error === 'string'
            ? String((parsed as { error?: unknown }).error)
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

aiRoutes.post('/search', async (c) => {
  const body = await c.req.json<AiSearchRequestBody>().catch(() => null);
  const query = body?.query?.trim() || '';
  if (!query) {
    return c.json({ error: '缺少搜索关键词 query' }, 400);
  }

  const baseUrl = (body?.baseUrl?.trim() || c.env.TAVILY_BASE_URL?.trim() || 'https://api.tavily.com')
    .replace(/\/+$/, '')
    .replace(/\/search$/i, '');
  const apiKey = (body?.apiKey?.trim() || c.env.TAVILY_API_KEY?.trim() || '').trim();
  if (!apiKey) {
    return c.json({ error: '请先配置 Tavily API Key（tvly-...）' }, 400);
  }
  if (!isSafeHttpUrl(baseUrl)) {
    return c.json({ error: 'Tavily 接口地址无效' }, 400);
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
    const message = err instanceof Error ? err.message : 'Tavily 网络请求失败';
    return c.json({ error: `无法连接 Tavily 搜索服务: ${message}` }, 502);
  }
});

aiRoutes.post('/transcribe', async (c) => {
  const body = await c.req.json<AiTranscribeRequestBody>().catch(() => null);
  if (!body?.audioBase64) {
    return c.json({ error: '缺少音频数据 audioBase64' }, 400);
  }

  const provider = body.provider === 'deepgram' ? 'deepgram' : 'openai_compatible';
  const bytes = decodeBase64ToBytes(body.audioBase64);
  const mimeType = body.mimeType?.trim() || 'audio/wav';

  if (provider === 'deepgram') {
    const baseUrl = (body.baseUrl?.trim() || c.env.DEEPGRAM_BASE_URL?.trim() || 'https://api.deepgram.com/v1')
      .replace(/\/+$/, '')
      .replace(/\/listen$/i, '');
    const apiKey = (body.apiKey?.trim() || c.env.DEEPGRAM_API_KEY?.trim() || '').trim();
    const model = (body.model?.trim() || 'nova-2').trim();
    if (!apiKey) {
      return c.json({ error: '请先配置 Deepgram API Key' }, 400);
    }
    if (!isSafeHttpUrl(baseUrl)) {
      return c.json({ error: 'Deepgram 接口地址无效' }, 400);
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

  // OpenAI-compatible /audio/transcriptions fallback
  const baseUrl = (body.baseUrl?.trim() || c.env.AI_BASE_URL?.trim() || '').trim();
  const apiKey = (body.apiKey?.trim() || c.env.AI_API_KEY?.trim() || '').trim();
  const model = (body.model?.trim() || 'whisper-1').trim();
  if (!baseUrl) {
    return c.json({ error: '请先配置 AI 接口地址' }, 400);
  }
  const endpoint = normalizeAiEndpoint(baseUrl, '/audio/transcriptions');
  if (!endpoint) {
    return c.json({ error: 'AI 语音转写接口地址无效' }, 400);
  }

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
    const message = err instanceof Error ? err.message : '音频转写请求失败';
    return c.json({ error: `语音转写失败: ${message}` }, 502);
  }
});
