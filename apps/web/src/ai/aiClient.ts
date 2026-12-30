import {
  AI_PROVIDER_PRESETS,
  DEFAULT_AI_SETTINGS,
  buildAiSystemPrompt,
  buildOpenAiTools,
  buildWebSearchChatExtras,
  parseOpenAiAssistantResponse,
  type AiAudioClip,
  type AiMessageRecord,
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
  desktopAiTranscribeProxy,
  isDesktopApp,
} from '../desktop/desktopBridge';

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
    webSearch?: boolean;
  },
): Promise<unknown> {
  const baseUrl = settings.baseUrl.trim();
  const apiKey = settings.apiKey.trim();
  const extras = buildWebSearchChatExtras(settings, options.webSearch);
  const model = extras.effectiveModel || settings.model.trim();
  const timeoutMs = settings.timeoutMs || 25000;

  const isLocalUrl = /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/i.test(baseUrl);

  const buildDirectBody = (): Record<string, unknown> => {
    const bodyObj: Record<string, unknown> = {
      model,
      messages,
      temperature: options.temperature ?? 0.25,
      max_tokens: options.maxTokens ?? 1400,
    };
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
          max_tokens: options.maxTokens ?? 1400,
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

export async function transcribeAudioWithAi(
  settings: AiSettings,
  clip: AiAudioClip,
  lang: 'zh' | 'en',
  sessionToken: string,
  serverAiDefault = false,
): Promise<string> {
  if (!isAiEndpointReady(settings, serverAiDefault)) {
    throw new Error(lang === 'en' ? 'AI API not configured' : '尚未配置 AI 大模型接口');
  }

  const baseUrl = settings.baseUrl.trim();
  const apiKey = settings.apiKey.trim();
  const model = settings.transcribeModel?.trim() || 'whisper-1';
  const fileName = clip.format === 'mp3' ? 'recording.mp3' : 'recording.wav';
  const timeoutMs = Math.max(settings.timeoutMs || 25000, 30000);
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

  // Route 1: Desktop Rust multipart proxy (zero CORS)
  const useDesktopProxy =
    isDesktopApp() &&
    (IS_LOCAL_OFFLINE_BUILD || isLocalUrl || Boolean(baseUrl && (apiKey || isLocalUrl)));
  if (useDesktopProxy && baseUrl) {
    const raw = await desktopAiTranscribeProxy(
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
    return text;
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
    return text;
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
  return text;
}

export async function sendAiWorkspaceMessage(
  settings: AiSettings,
  recentHistory: AiMessageRecord[],
  userText: string,
  images: string[],
  ctx: AiWorkspaceContext,
  sessionToken: string,
  serverAiDefault = false,
  options?: {
    audio?: AiAudioClip | null;
    webSearch?: boolean;
  },
): Promise<ParsedAiResponse & { transcribedText?: string }> {
  if (!isAiEndpointReady(settings, serverAiDefault)) {
    throw new Error(
      ctx.lang === 'en'
        ? 'AI model API Key is not configured yet'
        : '尚未配置 AI 大模型 API Key（可在左下角「账号与设置 → AI 设置」中填写）',
    );
  }

  const audioClip = options?.audio ?? null;
  const useWebSearch = options?.webSearch ?? settings.webSearchEnabled;
  let effectiveUserText = userText.trim();
  let transcribedText: string | undefined;
  let sendAudioAsMultimodal = Boolean(audioClip);

  // If user selected STT transcription mode for recordings, transcribe via /audio/transcriptions first
  if (audioClip && settings.audioInputMode === 'transcribe') {
    transcribedText = await transcribeAudioWithAi(
      settings,
      audioClip,
      ctx.lang,
      sessionToken,
      serverAiDefault,
    );
    effectiveUserText = effectiveUserText
      ? `${effectiveUserText}\n[录音转写]: ${transcribedText}`
      : transcribedText;
    sendAudioAsMultimodal = false;
  }

  const buildHistoryMessages = (content: string | OpenAiContentPart[]): OpenAiChatMessagePayload[] => {
    const sysExtra = useWebSearch
      ? '\n7. Live Web Search is ENABLED for this request: when the user asks for real-time news, weather, schedules, prices, or online info, use web search results to answer accurately and create/update tasks if requested.'
      : '';
    const msgs: OpenAiChatMessagePayload[] = [
      { role: 'system', content: `${buildAiSystemPrompt(ctx)}${sysExtra}` },
    ];
    const windowHistory = recentHistory.slice(-10);
    for (const msg of windowHistory) {
      const actionSummary =
        msg.actions && msg.actions.length > 0
          ? `\n[Actions: ${msg.actions.map((a) => `${a.label} (${a.status})`).join('; ')}]`
          : '';
      msgs.push({
        role: msg.role,
        content: `${msg.content}${actionSummary}`.trim() || '(audio/image message)',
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

  try {
    const raw = await postOpenAiChat(settings, buildHistoryMessages(buildUserContent(sendAudioAsMultimodal)), {
      tools: buildOpenAiTools(),
      temperature: 0.2,
      maxTokens: 1600,
      sessionToken,
      serverAiDefault,
      webSearch: useWebSearch,
    });
    return { ...parseOpenAiAssistantResponse(raw, ctx.lang), transcribedText };
  } catch (err) {
    // Smart automatic fallback: if direct multimodal input_audio is rejected by the chat model,
    // automatically try /audio/transcriptions and re-send the transcribed text to the chat model!
    if (sendAudioAsMultimodal && audioClip) {
      try {
        const fallbackTranscript = await transcribeAudioWithAi(
          settings,
          audioClip,
          ctx.lang,
          sessionToken,
          serverAiDefault,
        );
        const mergedText = effectiveUserText
          ? `${effectiveUserText}\n[录音转写]: ${fallbackTranscript}`
          : fallbackTranscript;
        const raw = await postOpenAiChat(settings, buildHistoryMessages(buildUserContent(false, mergedText)), {
          tools: buildOpenAiTools(),
          temperature: 0.2,
          maxTokens: 1600,
          sessionToken,
          serverAiDefault,
          webSearch: useWebSearch,
        });
        return {
          ...parseOpenAiAssistantResponse(raw, ctx.lang),
          transcribedText: fallbackTranscript,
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
      maxTokens: 500,
      sessionToken,
      serverAiDefault,
    },
  );

  const text =
    (raw as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]?.message
      ?.content?.trim() ?? '';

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
        maxTokens: 20,
        sessionToken,
        serverAiDefault,
      },
    );
    const reply =
      (raw as { choices?: Array<{ message?: { content?: string } }> })?.choices?.[0]?.message
        ?.content?.trim() || 'OK';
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
  return /^(有什么|有哪些|帮我查|查看|列出|总结|简报|复盘|规划|今天有|这周有|多少个|统计|what|which|show me|list|summarize|brief|plan my)/i.test(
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
