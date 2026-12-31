import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  buildAiSystemPrompt,
  buildDeepgramListenUrl,
  buildOpenAiTools,
  buildWebSearchChatExtras,
  extractOpenAiTextContent,
  formatTavilySearchContext,
  parseDeepgramTranscript,
  parseOpenAiAssistantResponse,
  summarizeAiActionLabel,
  type AiAudioClip,
  type AiMessageRecord,
  type AiSearchResponse,
  type AiSettings,
  type AiWorkspaceContext,
  type ParsedAiResponse,
  type Task,
  type TaskList,
} from '@todo/shared';
import { getApiBaseUrl } from '../auth/authClient';
import { IS_LOCAL_OFFLINE_BUILD } from '../config/appMode';
import {
  desktopAiChatProxy,
  desktopAiSearchProxy,
  desktopAiTranscribeProxy,
  isDesktopApp,
} from '../desktop/desktopBridge';

export interface ServerAiDefaults {
  aiServerDefault?: boolean;
  tavilyServerDefault?: boolean;
  deepgramServerDefault?: boolean;
}

function settingsKey(userId: string): string {
  return `ms_todo_ai_settings_v1_${userId}`;
}

export function loadAiSettings(userId: string): AiSettings {
  try {
    const raw = localStorage.getItem(settingsKey(userId));
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return {
      ...DEFAULT_AI_SETTINGS,
      ...parsed,
      timeoutMs: Math.max(4000, Math.min(90000, Number(parsed.timeoutMs) || DEFAULT_AI_SETTINGS.timeoutMs)),
    };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveAiSettings(userId: string, next: AiSettings): void {
  localStorage.setItem(settingsKey(userId), JSON.stringify(next));
}

export function isAiEndpointReady(settings: AiSettings, serverAiDefault = false): boolean {
  if (!settings.enabled) return false;
  if (serverAiDefault && !settings.apiKey.trim()) {
    return true;
  }
  const baseUrl = settings.baseUrl.trim();
  const model = settings.model.trim();
  if (!baseUrl || !model) return false;
  const preset = AI_PROVIDER_PRESETS.find((p) => p.id === settings.providerId);
  const isLocalhost = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);
  if (preset && !preset.requiresKey) return true;
  if (isLocalhost) return true;
  return settings.apiKey.trim().length > 0;
}

export function isTavilyReady(settings: AiSettings, tavilyServerDefault = false): boolean {
  return Boolean(settings.tavilyApiKey?.trim() || tavilyServerDefault);
}

export function isDeepgramReady(settings: AiSettings, deepgramServerDefault = false): boolean {
  return Boolean(settings.deepgramApiKey?.trim() || deepgramServerDefault);
}

type OpenAiContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }
  | { type: 'input_audio'; input_audio: { data: string; format: 'wav' | 'mp3' } };

interface OpenAiChatMessagePayload {
  role: 'system' | 'user' | 'assistant';
  content: string | OpenAiContentPart[];
}

async function postOpenAiChat(
  settings: AiSettings,
  messages: OpenAiChatMessagePayload[],
  options: {
    tools?: unknown[];
    temperature?: number;
    maxTokens?: number;
    sessionToken: string;
    serverAiDefault?: boolean;
    llmBuiltinWebSearch?: boolean;
  },
): Promise<unknown> {
  const baseUrl = settings.baseUrl.trim();
  const apiKey = settings.apiKey.trim();
  const extras = buildWebSearchChatExtras(settings, Boolean(options.llmBuiltinWebSearch));
  const model = extras.effectiveModel || settings.model.trim();
  const timeoutMs = settings.timeoutMs || 25000;

  const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);

  const buildDirectBody = (): Record<string, unknown> => {
    const bodyObj: Record<string, unknown> = {
      model,
      messages,
      temperature: options.temperature ?? 0.25,
    };
    if (typeof options.maxTokens === 'number') {
      bodyObj.max_tokens = options.maxTokens;
    }
    if (options.tools && options.tools.length > 0) {
      bodyObj.tools = options.tools;
      bodyObj.tool_choice = 'auto';
    }
    if (extras.enable_search) {
      bodyObj.enable_search = true;
    }
    if (extras.web_search_options) {
      bodyObj.web_search_options = extras.web_search_options;
    }
    if (extras.extraBody) {
      for (const [k, v] of Object.entries(extras.extraBody)) {
        if (k !== 'messages') {
          bodyObj[k] = v;
        }
      }
    }
    return bodyObj;
  };

  // Route 1: Desktop Rust proxy (zero CORS, respects Windows proxy & OS certs, supports Ollama offline!)
  const useDesktopProxy =
    isDesktopApp() &&
    (IS_LOCAL_OFFLINE_BUILD || isLocalUrl || Boolean(baseUrl && model && (apiKey || isLocalUrl)));

  if (useDesktopProxy && baseUrl && model) {
    const rawText = await desktopAiChatProxy(
      baseUrl,
      apiKey,
      JSON.stringify(buildDirectBody()),
      timeoutMs,
    );
    return JSON.parse(rawText) as unknown;
  }

  // Route 2: Cloud backend CORS-free proxy (/api/ai/chat)
  if (!IS_LOCAL_OFFLINE_BUILD && options.sessionToken) {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${getApiBaseUrl()}/api/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${options.sessionToken}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          baseUrl: baseUrl || undefined,
          apiKey: apiKey || undefined,
          model: model || undefined,
          messages,
          tools: options.tools,
          tool_choice: options.tools && options.tools.length > 0 ? 'auto' : undefined,
          temperature: options.temperature ?? 0.25,
          max_tokens: typeof options.maxTokens === 'number' ? options.maxTokens : undefined,
          enable_search: extras.enable_search,
          web_search_options: extras.web_search_options,
          extraBody: extras.extraBody,
        }),
      });
      const json = (await res.json().catch(() => null)) as { error?: string } | null;
      if (!res.ok) {
        throw new Error(json?.error || `AI 请求失败 (HTTP ${res.status})`);
      }
      return json;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        throw new Error(`AI 响应超时（>${Math.round(timeoutMs / 1000)}秒）`);
      }
      throw err;
    } finally {
      window.clearTimeout(timer);
    }
  }

  // Route 3: Direct browser fetch fallback (for Pure Local Web preview or CORS-enabled endpoints)
  if (!baseUrl || !model) {
    throw new Error('尚未配置 AI 模型地址或名称');
  }
  const normalized = baseUrl.replace(/\/+$/, '');
  const endpoint = normalized.endsWith('/chat/completions')
    ? normalized
    : `${normalized}/chat/completions`;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      signal: controller.signal,
      body: JSON.stringify(buildDirectBody()),
    });
    const text = await res.text();
    const json = (() => {
      try {
        return JSON.parse(text) as { error?: { message?: string } | string };
      } catch {
        return null;
      }
    })();
    if (!res.ok) {
      const msg =
        json?.error && typeof json.error === 'object'
          ? json.error.message
          : typeof json?.error === 'string'
            ? json.error
            : text.slice(0, 200);
      throw new Error(msg || `HTTP ${res.status}`);
    }
    return json;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(`AI 响应超时（>${Math.round(timeoutMs / 1000)}秒）`);
    }
    throw err;
  } finally {
    window.clearTimeout(timer);
  }
}

export async function runTavilyWebSearch(
  settings: AiSettings,
  query: string,
  sessionToken: string,
  serverDefaults?: ServerAiDefaults,
): Promise<AiSearchResponse> {
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    throw new Error('搜索关键词不能为空');
  }
  const baseUrl = (settings.tavilyBaseUrl?.trim() || 'https://api.tavily.com')
    .replace(/\/+$/, '')
    .replace(/\/search$/i, '');
  const apiKey = settings.tavilyApiKey?.trim() || '';
  const searchDepth = settings.tavilySearchDepth === 'advanced' ? 'advanced' : 'basic';

  if (!apiKey && !serverDefaults?.tavilyServerDefault) {
    throw new Error('尚未配置 Tavily API Key（tvly-...）');
  }

  const normalizeRaw = (raw: unknown): AiSearchResponse => {
    const obj = raw as {
      answer?: string;
      results?: Array<{ title?: string; url?: string; content?: string }>;
    } | null;
    const results = (obj?.results ?? [])
      .filter((r) => Boolean(r?.title && r?.url))
      .map((r) => ({
        title: String(r.title),
        url: String(r.url),
        content: String(r.content ?? ''),
      }));
    return {
      provider: 'tavily',
      answer: typeof obj?.answer === 'string' ? obj.answer : undefined,
      results,
    };
  };

  // Route 1: Desktop Rust proxy (zero CORS, works in Pure Local Offline EXE too!)
  if (isDesktopApp() && (IS_LOCAL_OFFLINE_BUILD || Boolean(apiKey))) {
    const payload = JSON.stringify({
      api_key: apiKey,
      query: cleanQuery,
      search_depth: searchDepth,
      include_answer: true,
      max_results: 5,
    });
    const rawText = await desktopAiSearchProxy(baseUrl, apiKey, payload, 20000);
    return normalizeRaw(JSON.parse(rawText));
  }

  // Route 2: Cloud backend /api/ai/search proxy
  if (!IS_LOCAL_OFFLINE_BUILD && sessionToken) {
    const res = await fetch(`${getApiBaseUrl()}/api/ai/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        baseUrl,
        apiKey: apiKey || undefined,
        query: cleanQuery,
        searchDepth,
        maxResults: 5,
      }),
    });
    const json = (await res.json().catch(() => null)) as
      | (AiSearchResponse & { error?: string })
      | null;
    if (!res.ok) {
      throw new Error(json?.error || `Tavily 搜索失败 (HTTP ${res.status})`);
    }
    return normalizeRaw(json);
  }

  // Route 3: Direct browser fetch fallback
  const res = await fetch(`${baseUrl}/search`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      api_key: apiKey,
      query: cleanQuery,
      search_depth: searchDepth,
      include_answer: true,
      max_results: 5,
    }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Tavily 搜索失败 (HTTP ${res.status}): ${text.slice(0, 180)}`);
  }
  return normalizeRaw(JSON.parse(text));
}

export async function transcribeAudioWithAi(
  settings: AiSettings,
  clip: AiAudioClip,
  lang: 'zh' | 'en',
  sessionToken: string,
  serverDefaults?: ServerAiDefaults,
  forceProvider?: 'deepgram' | 'openai_compatible',
): Promise<{ text: string; provider: 'deepgram' | 'openai_compatible' }> {
  const wantDeepgram =
    (forceProvider ?? settings.voiceProvider ?? 'deepgram') === 'deepgram' &&
    (forceProvider === 'deepgram' || isDeepgramReady(settings, serverDefaults?.deepgramServerDefault));

  const provider: 'deepgram' | 'openai_compatible' = wantDeepgram ? 'deepgram' : 'openai_compatible';
  const fileName = clip.format === 'mp3' ? 'recording.mp3' : 'recording.wav';
  const timeoutMs = Math.max(settings.timeoutMs || 25000, 30000);

  if (provider === 'deepgram') {
    const baseUrl = settings.deepgramBaseUrl?.trim() || 'https://api.deepgram.com/v1';
    const apiKey = settings.deepgramApiKey?.trim() || '';
    const model = settings.deepgramModel?.trim() || 'nova-2';
    const dgLang = settings.deepgramLanguage || 'auto';

    if (!apiKey && !serverDefaults?.deepgramServerDefault) {
      throw new Error(lang === 'en' ? 'Deepgram API Key not configured' : '尚未配置 Deepgram API Key');
    }

    // Route 1: Desktop Rust proxy
    if (isDesktopApp() && (IS_LOCAL_OFFLINE_BUILD || Boolean(apiKey))) {
      const raw = await desktopAiTranscribeProxy(
        'deepgram',
        baseUrl,
        apiKey,
        model,
        clip.base64,
        clip.mimeType,
        fileName,
        dgLang,
        timeoutMs,
      );
      const parsed = (() => {
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return null;
        }
      })();
      const transcript = parseDeepgramTranscript(parsed);
      if (!transcript) throw new Error('Deepgram 未识别到有效语音内容');
      return { text: transcript, provider: 'deepgram' };
    }

    // Route 2: Cloud backend /api/ai/transcribe proxy
    if (!IS_LOCAL_OFFLINE_BUILD && sessionToken) {
      const res = await fetch(`${getApiBaseUrl()}/api/ai/transcribe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          provider: 'deepgram',
          baseUrl,
          apiKey: apiKey || undefined,
          model,
          audioBase64: clip.base64,
          mimeType: clip.mimeType,
          fileName,
          language: dgLang,
        }),
      });
      const json = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
      if (!res.ok) {
        throw new Error(json?.error || `Deepgram 识别失败 (HTTP ${res.status})`);
      }
      const transcript = json?.text?.trim() || '';
      if (!transcript) throw new Error('Deepgram 未识别到有效语音内容');
      return { text: transcript, provider: 'deepgram' };
    }

    // Route 3: Direct browser fetch fallback
    const endpoint = buildDeepgramListenUrl(baseUrl, model, dgLang);
    const binary = atob(clip.base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Token ${apiKey}`,
        'Content-Type': clip.mimeType,
      },
      body: bytes,
    });
    const raw = await res.text();
    if (!res.ok) {
      throw new Error(`Deepgram 识别失败 (HTTP ${res.status}): ${raw.slice(0, 180)}`);
    }
    const transcript = parseDeepgramTranscript(JSON.parse(raw));
    if (!transcript) throw new Error('Deepgram 未识别到有效语音内容');
    return { text: transcript, provider: 'deepgram' };
  }

  // OpenAI-compatible /audio/transcriptions mode
  if (!isAiEndpointReady(settings, serverDefaults?.aiServerDefault)) {
    throw new Error(lang === 'en' ? 'AI API not configured' : '尚未配置通用大模型接口');
  }

  const baseUrl = settings.baseUrl.trim();
  const apiKey = settings.apiKey.trim();
  const model = settings.transcribeModel?.trim() || 'whisper-1';
  const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);

  const parseTranscript = (rawText: string): string => {
    try {
      const parsed = JSON.parse(rawText) as { text?: string };
      if (typeof parsed?.text === 'string') return parsed.text.trim();
    } catch {
      // plain text fallback
    }
    return rawText.trim();
  };

  // Route 1: Desktop Rust multipart proxy
  const useDesktopProxy =
    isDesktopApp() &&
    (IS_LOCAL_OFFLINE_BUILD || isLocalUrl || Boolean(baseUrl && (apiKey || isLocalUrl)));
  if (useDesktopProxy && baseUrl) {
    const raw = await desktopAiTranscribeProxy(
      'openai_compatible',
      baseUrl,
      apiKey,
      model,
      clip.base64,
      clip.mimeType,
      fileName,
      lang,
      timeoutMs,
    );
    const text = parseTranscript(raw);
    if (!text) throw new Error('语音转写结果为空');
    return { text, provider: 'openai_compatible' };
  }

  // Route 2: Cloud backend /api/ai/transcribe proxy
  if (!IS_LOCAL_OFFLINE_BUILD && sessionToken) {
    const res = await fetch(`${getApiBaseUrl()}/api/ai/transcribe`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        provider: 'openai_compatible',
        baseUrl: baseUrl || undefined,
        apiKey: apiKey || undefined,
        model,
        audioBase64: clip.base64,
        mimeType: clip.mimeType,
        fileName,
        language: lang,
      }),
    });
    const json = (await res.json().catch(() => null)) as { text?: string; error?: string } | null;
    if (!res.ok) {
      throw new Error(json?.error || `语音转写失败 (HTTP ${res.status})`);
    }
    const text = json?.text?.trim() || '';
    if (!text) throw new Error('语音转写结果为空');
    return { text, provider: 'openai_compatible' };
  }

  // Route 3: Direct fetch multipart fallback
  const stripped = baseUrl
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/i, '')
    .replace(/\/audio\/transcriptions$/i, '');
  const endpoint = `${stripped}/audio/transcriptions`;
  const binary = atob(clip.base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: clip.mimeType }), fileName);
  form.append('model', model);
  form.append('language', lang);
  const headers: Record<string, string> = {};
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetch(endpoint, { method: 'POST', headers, body: form });
  const raw = await res.text();
  if (!res.ok) {
    throw new Error(`语音转写失败 (HTTP ${res.status}): ${raw.slice(0, 180)}`);
  }
  const text = parseTranscript(raw);
  if (!text) throw new Error('语音转写结果为空');
  return { text, provider: 'openai_compatible' };
}

export async function sendAiWorkspaceMessage(
  settings: AiSettings,
  recentHistory: AiMessageRecord[],
  userText: string,
  images: string[],
  ctx: AiWorkspaceContext,
  sessionToken: string,
  serverDefaults: ServerAiDefaults = {},
  options?: {
    audio?: AiAudioClip | null;
    webSearch?: boolean;
    preferPlainText?: boolean;
  },
): Promise<
  ParsedAiResponse & {
    transcribedText?: string;
    voiceProviderUsed?: 'deepgram' | 'openai_compatible';
    searchProviderLabel?: string;
    searchSources?: Array<{ title: string; url: string }>;
  }
> {
  if (!isAiEndpointReady(settings, serverDefaults.aiServerDefault)) {
    throw new Error(
      ctx.lang === 'en'
        ? 'AI model API Key is not configured yet'
        : '尚未配置 AI 大模型 API Key（可在左下角「账号与设置 → AI 设置」中填写）',
    );
  }

  const audioClip = options?.audio ?? null;
  const useWebSearch = options?.webSearch ?? settings.webSearchEnabled;
  const preferPlainText = Boolean(options?.preferPlainText);
  let effectiveUserText = userText.trim();
  let transcribedText: string | undefined;
  let voiceProviderUsed: 'deepgram' | 'openai_compatible' | undefined;
  let sendAudioAsMultimodal = Boolean(audioClip);

  // 1. Voice / Audio Routing: Default Deepgram (when selected & configured), otherwise OpenAI-compatible
  if (audioClip) {
    const preferDeepgram =
      (settings.voiceProvider ?? 'deepgram') === 'deepgram' &&
      isDeepgramReady(settings, serverDefaults.deepgramServerDefault);

    if (preferDeepgram || settings.audioInputMode === 'transcribe') {
      const stt = await transcribeAudioWithAi(
        settings,
        audioClip,
        ctx.lang,
        sessionToken,
        serverDefaults,
        preferDeepgram ? 'deepgram' : 'openai_compatible',
      );
      transcribedText = stt.text;
      voiceProviderUsed = stt.provider;
      effectiveUserText = effectiveUserText
        ? `${effectiveUserText}\n[语音转写]: ${stt.text}`
        : stt.text;
      sendAudioAsMultimodal = false;
    }
  }

  // 2. Web Search Routing: Default Tavily (when selected & configured), fallback / switchable to generic LLM built-in search
  let tavilyGroundingBlock = '';
  let searchSources: Array<{ title: string; url: string }> | undefined;
  let searchProviderLabel: string | undefined;
  let useLlmBuiltinSearch = false;

  if (useWebSearch) {
    const searchQuery = effectiveUserText.trim();
    const preferTavily =
      (settings.searchProvider ?? 'tavily') === 'tavily' &&
      isTavilyReady(settings, serverDefaults.tavilyServerDefault) &&
      searchQuery.length > 0;

    if (preferTavily) {
      try {
        const searchRes = await runTavilyWebSearch(
          settings,
          searchQuery,
          sessionToken,
          serverDefaults,
        );
        tavilyGroundingBlock = `\n\n${formatTavilySearchContext(searchQuery, searchRes, ctx.lang)}`;
        searchSources = searchRes.results.slice(0, 5).map((r) => ({ title: r.title, url: r.url }));
        searchProviderLabel = 'Tavily';
      } catch {
        // Gracefully fall back to generic LLM built-in web search if Tavily transiently fails
        useLlmBuiltinSearch = true;
        searchProviderLabel = ctx.lang === 'en' ? 'LLM Web Search (Fallback)' : '通用模型联网（Tavily 回退）';
      }
    } else {
      useLlmBuiltinSearch = true;
      searchProviderLabel = ctx.lang === 'en' ? 'LLM Web Search' : '通用模型联网';
    }
  }

  const buildHistoryMessages = (
    content: string | OpenAiContentPart[],
    extraSystemHint?: string,
  ): OpenAiChatMessagePayload[] => {
    const sysExtra = [
      tavilyGroundingBlock,
      !tavilyGroundingBlock && useLlmBuiltinSearch
        ? '\n7. Live Web Search is ENABLED for this request: when the user asks for real-time news, weather, schedules, prices, or online info, use web search results to answer accurately and create/update tasks if requested.'
        : '',
      extraSystemHint ? `\n${extraSystemHint}` : '',
    ]
      .filter(Boolean)
      .join('');

    const msgs: OpenAiChatMessagePayload[] = [
      { role: 'system', content: `${buildAiSystemPrompt(ctx)}${sysExtra}` },
    ];
    const windowHistory = recentHistory.slice(-10);
    for (const msg of windowHistory) {
      const actionSummary =
        msg.actions && msg.actions.length > 0
          ? `\n[Actions: ${msg.actions.map((a) => `${a.label} (${a.status})`).join('; ')}]`
          : '';
      const combined = `${msg.content || ''}${actionSummary}`.trim();
      if (!combined) {
        // Never poison chat history with "(audio/image message)" for empty assistant bubbles
        if ((msg.images && msg.images.length > 0) || msg.audio) {
          msgs.push({ role: msg.role, content: '(audio/image message)' });
        }
        continue;
      }
      msgs.push({
        role: msg.role,
        content: combined,
      });
    }
    msgs.push({ role: 'user', content });
    return msgs;
  };

  const buildUserContent = (includeAudioBlock: boolean, textOverride?: string): string | OpenAiContentPart[] => {
    const txt = (textOverride ?? effectiveUserText).trim();
    if (images.length === 0 && !includeAudioBlock) {
      return txt;
    }
    const parts: OpenAiContentPart[] = [
      {
        type: 'text',
        text:
          txt ||
          (includeAudioBlock
            ? ctx.lang === 'en'
              ? 'Please listen to my voice recording carefully, answer my request, and execute any needed To Do actions.'
              : '请仔细听这段语音录音，理解我的意图，并直接调用工具完成待办操作或回答问题。'
            : ctx.lang === 'en'
              ? 'Please inspect the attached image(s) and extract any tasks, due dates, reminders, and substeps.'
              : '请识别图片中的待办事项、截止时间、提醒时间和关键步骤，并直接调用工具帮我创建任务。'),
      },
    ];
    for (const url of images) {
      parts.push({ type: 'image_url', image_url: { url } });
    }
    if (includeAudioBlock && audioClip) {
      parts.push({
        type: 'input_audio',
        input_audio: {
          data: audioClip.base64,
          format: audioClip.format,
        },
      });
    }
    return parts;
  };

  const enrichActionLabels = (parsed: ParsedAiResponse): ParsedAiResponse => {
    if (parsed.actions.length === 0) return parsed;
    const lookup = { tasks: ctx.tasks, lists: ctx.lists };
    return {
      ...parsed,
      actions: parsed.actions.map((act) => ({
        ...act,
        label: summarizeAiActionLabel(act.type, act.params, ctx.lang, lookup),
      })),
    };
  };

  const executeAndRecover = async (
    userContent: string | OpenAiContentPart[],
  ): Promise<ParsedAiResponse> => {
    const initialTools = preferPlainText ? undefined : buildOpenAiTools();
    const raw = await postOpenAiChat(settings, buildHistoryMessages(userContent), {
      tools: initialTools,
      temperature: 0.2,
      sessionToken,
      serverAiDefault: serverDefaults.aiServerDefault,
      llmBuiltinWebSearch: useLlmBuiltinSearch,
    });
    const parsed = enrichActionLabels(parseOpenAiAssistantResponse(raw, ctx.lang));
    if (parsed.reply || parsed.actions.length > 0) {
      return parsed;
    }

    // Automatic recovery retry: handles thinking/reasoning models that exhausted output,
    // relays that misbehave when tools are attached on pure Q&A,
    // or models that emitted an unrecognized tool call without visible text.
    const plainHint =
      ctx.lang === 'en'
        ? 'IMPORTANT: Reply directly in concise plain text to answer the user. Do not call any tools and do not return empty content.'
        : '重要：请直接用简洁的纯文本回复用户问题，不要调用工具，也不要输出空内容。';
    const retryRaw = await postOpenAiChat(settings, buildHistoryMessages(userContent, plainHint), {
      tools: undefined,
      temperature: 0.2,
      sessionToken,
      serverAiDefault: serverDefaults.aiServerDefault,
      llmBuiltinWebSearch: useLlmBuiltinSearch,
    });
    const retryParsed = enrichActionLabels(parseOpenAiAssistantResponse(retryRaw, ctx.lang));
    if (retryParsed.reply || retryParsed.actions.length > 0) {
      return retryParsed;
    }

    const diagParts: string[] = [];
    const reason = retryParsed.finishReason || parsed.finishReason;
    if (reason) diagParts.push(`finish_reason=${reason}`);
    if (retryParsed.hasReasoningOnly || parsed.hasReasoningOnly) {
      diagParts.push(ctx.lang === 'en' ? 'reasoning tokens exhausted output' : '思考过程占满输出上限');
    }
    if (parsed.ignoredToolNames && parsed.ignoredToolNames.length > 0) {
      diagParts.push(`unknown_tool=${parsed.ignoredToolNames.join(',')}`);
    }
    const diagSuffix = diagParts.length > 0 ? ` (${diagParts.join('; ')})` : '';
    throw new Error(
      ctx.lang === 'en'
        ? `Model returned empty text response${diagSuffix}`
        : `模型返回了空内容${diagSuffix}`,
    );
  };

  try {
    const parsed = await executeAndRecover(buildUserContent(sendAudioAsMultimodal));
    return {
      ...parsed,
      transcribedText,
      voiceProviderUsed,
      searchProviderLabel,
      searchSources,
    };
  } catch (err) {
    // Smart automatic fallback: if direct multimodal input_audio is rejected by the chat model,
    // automatically try transcription (/audio/transcriptions or Deepgram) and re-send text to chat LLM!
    if (sendAudioAsMultimodal && audioClip) {
      try {
        const stt = await transcribeAudioWithAi(
          settings,
          audioClip,
          ctx.lang,
          sessionToken,
          serverDefaults,
        );
        const mergedText = effectiveUserText
          ? `${effectiveUserText}\n[录音转写]: ${stt.text}`
          : stt.text;
        const parsed = await executeAndRecover(buildUserContent(false, mergedText));
        return {
          ...parsed,
          transcribedText: stt.text,
          voiceProviderUsed: stt.provider,
          searchProviderLabel,
          searchSources,
        };
      } catch {
        // Throw original error so outer handler can show clear feedback
      }
    }
    throw err;
  }
}

export async function generateSubstepsWithAi(
  settings: AiSettings,
  task: Task,
  lang: 'zh' | 'en',
  sessionToken: string,
  serverAiDefault = false,
): Promise<string[]> {
  if (!isAiEndpointReady(settings, serverAiDefault)) {
    throw new Error(lang === 'en' ? 'AI model not configured' : '尚未配置 AI 大模型');
  }

  const existing = task.steps
    .filter((s) => s.deletedAt === null)
    .map((s) => s.title);

  const sys =
    lang === 'en'
      ? 'You break a single todo task into 3 to 6 concise, concrete, actionable substeps. Reply ONLY with a JSON array of strings, e.g. ["Step 1", "Step 2"]. Do not duplicate existing steps.'
      : '你是一个高效的任务拆解助手。请把用户的单个待办拆解为 3~6 个具体、可直接执行的简短子步骤。只返回纯 JSON 字符串数组，例如 ["步骤1", "步骤2"]，不要重复已有子步骤。';

  const user = JSON.stringify({
    title: task.title,
    notes: task.notes,
    dueDate: task.dueDate,
    existingSteps: existing,
  });

  const raw = await postOpenAiChat(
    settings,
    [
      { role: 'system', content: sys },
      { role: 'user', content: user },
    ],
    {
      temperature: 0.3,
      maxTokens: 1600,
      sessionToken,
      serverAiDefault,
    },
  );

  const rawContent = (raw as { choices?: Array<{ message?: { content?: unknown } }> })?.choices?.[0]
    ?.message?.content;
  const text = extractOpenAiTextContent(rawContent).visible;

  const jsonMatch = text.match(/\[[\s\S]*\]/);
  if (jsonMatch) {
    try {
      const arr = JSON.parse(jsonMatch[0]) as unknown[];
      const cleaned = arr
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim())
        .slice(0, 8);
      if (cleaned.length > 0) return cleaned;
    } catch {
      // fall through to line parser
    }
  }

  const lines = text
    .split('\n')
    .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean)
    .slice(0, 8);
  if (lines.length === 0) {
    throw new Error(lang === 'en' ? 'AI returned no substeps' : 'AI 未返回有效子步骤');
  }
  return lines;
}

export async function testAiConnection(
  settings: AiSettings,
  sessionToken: string,
  serverAiDefault = false,
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = performance.now();
  try {
    const raw = await postOpenAiChat(
      settings,
      [
        { role: 'system', content: 'Reply with a short OK.' },
        { role: 'user', content: 'ping' },
      ],
      {
        temperature: 0,
        maxTokens: 256,
        sessionToken,
        serverAiDefault,
      },
    );
    const parsed = parseOpenAiAssistantResponse(raw, 'zh');
    const reply = parsed.reply || 'OK';
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: reply.slice(0, 60),
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function testTavilyConnection(
  settings: AiSettings,
  sessionToken: string,
  serverDefaults: ServerAiDefaults = {},
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = performance.now();
  try {
    const res = await runTavilyWebSearch(settings, 'today', sessionToken, serverDefaults);
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `返回 ${res.results.length} 条实时搜索结果`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

function buildTinySilentWavBase64(): string {
  // 0.1s 8kHz mono 16-bit PCM silence (44-byte WAV header + 1600 zero bytes)
  const dataSize = 1600;
  const buf = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buf);
  const writeAscii = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };
  writeAscii(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeAscii(8, 'WAVE');
  writeAscii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true);
  view.setUint32(28, 16000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(36, 'data');
  view.setUint32(40, dataSize, true);
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i] ?? 0);
  return btoa(bin);
}

export async function testDeepgramConnection(
  settings: AiSettings,
  sessionToken: string,
  serverDefaults: ServerAiDefaults = {},
): Promise<{ ok: boolean; latencyMs: number; message: string }> {
  const start = performance.now();
  const base64 = buildTinySilentWavBase64();
  const clip: AiAudioClip = {
    dataUrl: `data:audio/wav;base64,${base64}`,
    base64,
    format: 'wav',
    mimeType: 'audio/wav',
    durationSec: 1,
  };
  try {
    await transcribeAudioWithAi(settings, clip, 'zh', sessionToken, serverDefaults, 'deepgram');
    return {
      ok: true,
      latencyMs: Math.round(performance.now() - start),
      message: `Deepgram (${settings.deepgramModel || 'nova-2'}) 接口鉴权与连通正常`,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    // Silent audio returns HTTP 200 with empty transcript -> which proves auth & model are valid!
    if (msg.includes('未识别到有效语音内容')) {
      return {
        ok: true,
        latencyMs: Math.round(performance.now() - start),
        message: `Deepgram (${settings.deepgramModel || 'nova-2'}) 鉴权通过，就绪可用`,
      };
    }
    return {
      ok: false,
      latencyMs: Math.round(performance.now() - start),
      message: msg,
    };
  }
}

export function buildLocalDailyBriefing(
  tasks: Task[],
  lists: TaskList[],
  today: string,
  lang: 'zh' | 'en',
): string {
  const active = tasks.filter((t) => t.deletedAt === null && !t.isCompleted);
  const overdue = active.filter((t) => t.dueDate && t.dueDate < today);
  const dueToday = active.filter((t) => t.dueDate === today);
  const important = active.filter((t) => t.isImportant);
  const listById = new Map(lists.map((l) => [l.id, l.title]));

  if (lang === 'en') {
    const lines = [
      `Daily Local Briefing (${today}):`,
      `• Active tasks: ${active.length} | Overdue: ${overdue.length} | Due today: ${dueToday.length} | Important: ${important.length}`,
    ];
    if (overdue.length > 0) {
      lines.push(
        `• Overdue priority: ${overdue
          .slice(0, 3)
          .map((t) => `「${t.title}」(${t.dueDate})`)
          .join(', ')}`,
      );
    }
    if (dueToday.length > 0) {
      lines.push(
        `• Due today: ${dueToday
          .slice(0, 4)
          .map((t) => `「${t.title}」[${listById.get(t.listId) ?? ''}]`)
          .join(', ')}`,
      );
    }
    return lines.join('\n');
  }

  const lines = [
    `📋 今日待办简报（${today}）`,
    `• 未完成总计 ${active.length} 条：已过期 ${overdue.length} 条、今天到期 ${dueToday.length} 条、星标重要 ${important.length} 条。`,
  ];
  if (overdue.length > 0) {
    lines.push(
      `• 优先清理过期项：${overdue
        .slice(0, 3)
        .map((t) => `「${t.title}」(${t.dueDate})`)
        .join('、')}`,
    );
  }
  if (dueToday.length > 0) {
    lines.push(
      `• 今日必做：${dueToday
        .slice(0, 4)
        .map((t) => `「${t.title}」`)
        .join('、')}`,
    );
  }
  if (overdue.length === 0 && dueToday.length === 0) {
    lines.push('• 今天暂无紧迫到期项，可以挑几件重要任务或未排期事项推进。');
  }
  return lines.join('\n');
}

export function looksLikePureQuestion(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (/[？?]$/.test(t)) return true;
  if (/(今日简报|待办简报|生成.*简报|daily briefing|today briefing|发纯文字|纯文字就行|纯文字回复|直接回复|为什么|怎么回事)/i.test(t)) {
    return true;
  }
  return /^(有什么|有哪些|帮我查|查看|列出|总结|简报|复盘|规划|今天有|这周有|多少个|统计|请给我|帮我总结|what|which|show me|list|summarize|brief|give me|plan my)/i.test(
    t,
  );
}

export function compressImageFileToDataUrl(file: File, maxDim = 1280): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      if (file.size <= 350 * 1024) {
        resolve(dataUrl);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}
