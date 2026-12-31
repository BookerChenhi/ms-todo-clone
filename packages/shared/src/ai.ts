import type { RecurrenceRule, Task, TaskList } from './types.js';
import { extractHashtags } from './tags.js';

export type AiProviderId =
  | 'deepseek'
  | 'qwen'
  | 'gemini'
  | 'openai'
  | 'kimi'
  | 'doubao'
  | 'ollama'
  | 'custom';

export interface AiProviderPreset {
  id: AiProviderId;
  nameZh: string;
  nameEn: string;
  baseUrl: string;
  defaultModel: string;
  requiresKey: boolean;
  supportsVision: boolean;
}

export const AI_PROVIDER_PRESETS: AiProviderPreset[] = [
  {
    id: 'deepseek',
    nameZh: 'DeepSeek',
    nameEn: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
    supportsVision: false,
  },
  {
    id: 'qwen',
    nameZh: '通义千问 Qwen',
    nameEn: 'Qwen (DashScope)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    requiresKey: true,
    supportsVision: true,
  },
  {
    id: 'gemini',
    nameZh: 'Google Gemini',
    nameEn: 'Google Gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    defaultModel: 'gemini-2.5-flash',
    requiresKey: true,
    supportsVision: true,
  },
  {
    id: 'openai',
    nameZh: 'OpenAI',
    nameEn: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
    supportsVision: true,
  },
  {
    id: 'kimi',
    nameZh: 'Kimi (月之暗面)',
    nameEn: 'Kimi (Moonshot)',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    requiresKey: true,
    supportsVision: false,
  },
  {
    id: 'doubao',
    nameZh: '豆包 (火山方舟)',
    nameEn: 'Doubao (Ark)',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-1-5-pro-32k-250115',
    requiresKey: true,
    supportsVision: true,
  },
  {
    id: 'ollama',
    nameZh: '本地 Ollama (离线)',
    nameEn: 'Local Ollama (Offline)',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    requiresKey: false,
    supportsVision: true,
  },
  {
    id: 'custom',
    nameZh: '自定义 OpenAI 接口',
    nameEn: 'Custom OpenAI API',
    baseUrl: '',
    defaultModel: '',
    requiresKey: true,
    supportsVision: true,
  },
];

export type AiWebSearchMode = 'auto' | 'enable_search' | 'openai_web_search' | 'online_suffix';
export type AiAudioInputMode = 'multimodal' | 'transcribe';
export type AiSearchProvider = 'tavily' | 'llm_builtin';
export type AiVoiceProvider = 'deepgram' | 'openai_compatible';
export type DeepgramLanguageOption = 'auto' | 'zh-CN' | 'en' | 'multi';

export interface AiSearchSource {
  title: string;
  url: string;
  content?: string;
}

export interface AiSearchResponse {
  answer?: string;
  results: AiSearchSource[];
  provider: 'tavily';
}

export interface AiSettings {
  enabled: boolean;
  providerId: AiProviderId;
  baseUrl: string;
  apiKey: string;
  model: string;
  defaultInputMode: 'quick' | 'ai';
  autoExecuteSafeActions: boolean;
  timeoutMs: number;
  webSearchEnabled: boolean;
  /** Default: 'tavily', with full compatibility for 'llm_builtin' */
  searchProvider: AiSearchProvider;
  tavilyApiKey: string;
  tavilyBaseUrl: string;
  tavilySearchDepth: 'basic' | 'advanced';
  webSearchMode: AiWebSearchMode;
  /** Default: 'deepgram', with full compatibility for 'openai_compatible' */
  voiceProvider: AiVoiceProvider;
  deepgramApiKey: string;
  deepgramBaseUrl: string;
  deepgramModel: string;
  deepgramLanguage: DeepgramLanguageOption;
  audioInputMode: AiAudioInputMode;
  transcribeModel: string;
  extraBodyJson: string;
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  enabled: true,
  providerId: 'deepseek',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
  defaultInputMode: 'quick',
  autoExecuteSafeActions: true,
  timeoutMs: 25000,
  webSearchEnabled: false,
  searchProvider: 'tavily',
  tavilyApiKey: '',
  tavilyBaseUrl: 'https://api.tavily.com',
  tavilySearchDepth: 'basic',
  webSearchMode: 'auto',
  voiceProvider: 'deepgram',
  deepgramApiKey: '',
  deepgramBaseUrl: 'https://api.deepgram.com/v1',
  deepgramModel: 'nova-2',
  deepgramLanguage: 'auto',
  audioInputMode: 'multimodal',
  transcribeModel: 'whisper-1',
  extraBodyJson: '',
};

export interface AiAudioClip {
  /** Base64 data URL (data:audio/wav;base64,...) for local replay */
  dataUrl: string;
  /** Raw base64 payload without data URL prefix for API input_audio / transcriptions */
  base64: string;
  format: 'wav' | 'mp3';
  mimeType: string;
  durationSec: number;
}

export type AiActionType =
  | 'create_task'
  | 'update_task'
  | 'delete_task'
  | 'batch_reschedule_tasks'
  | 'add_substeps'
  | 'update_substep'
  | 'delete_substep'
  | 'create_list'
  | 'rename_list'
  | 'delete_list'
  | 'switch_view'
  | 'open_task_detail'
  | 'set_search_query'
  | 'set_theme'
  | 'set_language'
  | 'trigger_sync'
  | 'export_local_backup'
  | 'desktop_control';

export type AiActiveViewSnapshot =
  | { kind: 'smart'; key: 'my-day' | 'important' | 'planned' | 'tasks' }
  | { kind: 'list'; listId: string }
  | { kind: 'tag'; tag: string };

export type AiActionUndoPayload =
  | { kind: 'soft_delete_tasks'; taskIds: string[] }
  | { kind: 'restore_tasks'; tasks: Task[]; softDeleteTaskIds?: string[] }
  | { kind: 'soft_delete_list'; listId: string; prevView?: AiActiveViewSnapshot }
  | {
      kind: 'restore_lists_and_tasks';
      lists: TaskList[];
      tasks?: Task[];
      prevView?: AiActiveViewSnapshot;
    }
  | { kind: 'restore_view'; prevView: AiActiveViewSnapshot }
  | { kind: 'restore_selected_task'; prevSelectedTaskId: string | null }
  | { kind: 'restore_search_query'; prevQuery: string }
  | { kind: 'restore_theme'; viewKey: string; prevBg: string | null }
  | { kind: 'restore_language'; prevLang: 'zh' | 'en' }
  | {
      kind: 'restore_desktop_state';
      prevState: {
        stickMode: boolean;
        stickOpacity: number;
        colorMode: 'auto' | 'dark_bg' | 'light_bg';
      };
    };

export interface AiAction {
  id: string;
  type: AiActionType;
  label: string;
  destructive: boolean;
  params: Record<string, unknown>;
}

export interface AiActionRecord extends AiAction {
  status: 'pending' | 'applied' | 'skipped' | 'failed' | 'undone';
  resultMessage?: string;
  undoPayload?: AiActionUndoPayload;
  undoneAt?: string;
}

export function isAiActionUndoable(action: AiActionRecord): boolean {
  return action.status === 'applied' && Boolean(action.undoPayload);
}

/**
 * Returns undoable applied actions in reverse execution order (LIFO)
 * so dependent multi-step mutations unwind cleanly.
 */
export function getUndoableActionsInReverseOrder(
  actions: AiActionRecord[] | undefined,
): AiActionRecord[] {
  if (!actions || actions.length === 0) return [];
  const result: AiActionRecord[] = [];
  for (let i = actions.length - 1; i >= 0; i -= 1) {
    const act = actions[i];
    if (act && isAiActionUndoable(act)) {
      result.push(act);
    }
  }
  return result;
}

export function isExplicitUndoCommand(text: string): boolean {
  const cleaned = text.trim().replace(/[。！!.,？?\s]+$/g, '');
  if (!cleaned) return false;
  return /^(撤回|撤销|撤回吧|撤销吧|撤回上一步|撤销上一步|撤回上次|撤销上次|撤回刚才的操作|撤销刚才的操作|撤回刚刚的操作|撤销刚刚的操作|撤回上次操作|撤销上次操作|撤回上一轮|撤销上一轮|撤回AI操作|撤销AI操作|帮我撤回|帮我撤销|undo|undo that|undo last|revert|revert last)$/i.test(
    cleaned,
  );
}

export interface AiConversationRecord {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export interface AiMessageRecord {
  id: string;
  conversationId: string;
  role: 'user' | 'assistant';
  content: string;
  images?: string[];
  audio?: {
    dataUrl: string;
    durationSec: number;
    format: 'wav' | 'mp3';
  };
  webSearchUsed?: boolean;
  searchProviderLabel?: string;
  searchSources?: Array<{ title: string; url: string }>;
  actions?: AiActionRecord[];
  fallbackUsed?: boolean;
  createdAt: string;
}

export interface AiWorkspaceContext {
  nowIso: string;
  localDate: string;
  localTime: string;
  weekday: string;
  lang: 'zh' | 'en';
  isDesktop: boolean;
  isLocalOfflineEdition: boolean;
  desktopState?: {
    stickMode: boolean;
    stickOpacity: number;
    colorMode: 'auto' | 'dark_bg' | 'light_bg';
  } | null;
  activeViewDescription: string;
  lists: TaskList[];
  tasks: Task[];
}

export function isDestructiveAiAction(type: AiActionType): boolean {
  return type === 'delete_task' || type === 'delete_list';
}

export function summarizeAiActionLabel(
  type: AiActionType,
  params: Record<string, unknown>,
  lang: 'zh' | 'en' = 'zh',
  lookup?: {
    tasks?: Array<{ id: string; title: string }>;
    lists?: Array<{ id: string; title: string }>;
  },
): string {
  const str = (key: string): string => {
    const v = params[key];
    return typeof v === 'string' ? v.trim() : '';
  };

  const taskDisplay = (): string => {
    const id = str('taskId');
    if (id && lookup?.tasks) {
      const hit = lookup.tasks.find((t) => t.id === id);
      if (hit?.title) return hit.title;
    }
    return str('taskTitleMatch') || str('title') || id;
  };

  const listDisplay = (titleKey: string): string => {
    const id = str('listId');
    if (id && lookup?.lists) {
      const hit = lookup.lists.find((l) => l.id === id);
      if (hit?.title) return hit.title;
    }
    return str(titleKey) || id;
  };

  if (lang === 'en') {
    switch (type) {
      case 'create_task':
        return `Create task "${str('title') || 'Untitled'}"${str('dueDate') ? ` (due ${str('dueDate')})` : ''}`;
      case 'update_task':
        return `Update task "${taskDisplay()}"`;
      case 'delete_task':
        return `Delete task "${taskDisplay()}"`;
      case 'batch_reschedule_tasks':
        return `Reschedule ${str('filter') || 'matching'} tasks to ${str('newDueDate')}`;
      case 'add_substeps':
        return `Add ${Array.isArray(params.steps) ? params.steps.length : 0} substep(s) to "${taskDisplay()}"`;
      case 'update_substep':
        return `Update substep in "${taskDisplay()}"`;
      case 'delete_substep':
        return `Delete substep in "${taskDisplay()}"`;
      case 'create_list':
        return `Create group "${str('title')}"`;
      case 'rename_list':
        return `Rename group "${listDisplay('oldTitle')}" -> "${str('newTitle')}"`;
      case 'delete_list':
        return `Delete group "${listDisplay('title')}" and all its tasks`;
      case 'switch_view':
        return `Switch view to ${str('target') || str('view')}`;
      case 'open_task_detail':
        return `Open details for "${taskDisplay()}"`;
      case 'set_search_query':
        return str('query') ? `Search "${str('query')}"` : 'Clear search filter';
      case 'set_theme':
        return `Switch theme to ${str('themeId')}`;
      case 'set_language':
        return `Switch language to ${str('lang')}`;
      case 'trigger_sync':
        return 'Sync with cloud server now';
      case 'export_local_backup':
        return 'Export local JSON backup';
      case 'desktop_control':
        return 'Adjust Windows desktop settings';
    }
  }

  switch (type) {
    case 'create_task':
      return `新建任务「${str('title') || '未命名'}」${str('dueDate') ? `（截止 ${str('dueDate')}）` : ''}`;
    case 'update_task':
      return `更新任务「${taskDisplay()}」`;
    case 'delete_task':
      return `删除任务「${taskDisplay()}」`;
    case 'batch_reschedule_tasks':
      return `批量改期（${str('filter') || '筛选任务'} → ${str('newDueDate')}）`;
    case 'add_substeps':
      return `为「${taskDisplay()}」添加 ${Array.isArray(params.steps) ? params.steps.length : 0} 个子步骤`;
    case 'update_substep':
      return `修改「${taskDisplay()}」的子步骤`;
    case 'delete_substep':
      return `删除「${taskDisplay()}」的子步骤`;
    case 'create_list':
      return `新建分组「${str('title')}」`;
    case 'rename_list':
      return `重命名分组「${listDisplay('oldTitle')}」→「${str('newTitle')}」`;
    case 'delete_list':
      return `删除分组「${listDisplay('title')}」及其全部任务`;
    case 'switch_view':
      return `切换视图至「${str('target') || str('view')}」`;
    case 'open_task_detail':
      return `打开任务详情「${taskDisplay()}」`;
    case 'set_search_query':
      return str('query') ? `搜索任务「${str('query')}」` : '清空搜索筛选';
    case 'set_theme':
      return `切换主题配色为 ${str('themeId')}`;
    case 'set_language':
      return `切换界面语言为 ${str('lang') === 'en' ? 'English' : '简体中文'}`;
    case 'trigger_sync':
      return '立即触发云端同步';
    case 'export_local_backup':
      return '导出本地 JSON 备份';
    case 'desktop_control':
      return '调整 Windows 桌面端设置';
  }
}

export function buildWorkspaceContextSnapshot(ctx: AiWorkspaceContext): string {
  const activeLists = ctx.lists.filter((l) => l.deletedAt === null);
  const listNameById = new Map(activeLists.map((l) => [l.id, l.title]));
  const liveTasks = ctx.tasks.filter((t) => t.deletedAt === null);
  const activeTasks = liveTasks.filter((t) => !t.isCompleted).slice(0, 80);
  const completedTasks = liveTasks
    .filter((t) => t.isCompleted)
    .sort((a, b) => (b.completedAt ?? b.updatedAt).localeCompare(a.completedAt ?? a.updatedAt))
    .slice(0, 15);

  const tagCounts = new Map<string, number>();
  for (const task of liveTasks) {
    for (const tag of extractHashtags(`${task.title} ${task.notes}`)) {
      tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
    }
  }

  const formatTaskLine = (t: Task) => {
    const activeSteps = t.steps.filter((s) => s.deletedAt === null);
    return {
      id: t.id,
      title: t.title,
      list: listNameById.get(t.listId) ?? t.listId,
      dueDate: t.dueDate,
      reminderAt: t.reminderAt,
      important: t.isImportant,
      myDay: t.myDayDate === ctx.localDate,
      completed: t.isCompleted,
      recurrence: t.recurrence,
      steps: activeSteps.map((s, idx) => ({
        index: idx,
        title: s.title,
        done: s.isCompleted,
      })),
      notes: t.notes ? t.notes.slice(0, 160) : '',
    };
  };

  const snapshot = {
    now: {
      iso: ctx.nowIso,
      localDate: ctx.localDate,
      localTime: ctx.localTime,
      weekday: ctx.weekday,
    },
    app: {
      lang: ctx.lang,
      activeView: ctx.activeViewDescription,
      isDesktopExe: ctx.isDesktop,
      isLocalOfflineEdition: ctx.isLocalOfflineEdition,
      desktopState: ctx.desktopState ?? null,
    },
    lists: activeLists.map((l) => ({
      id: l.id,
      title: l.title,
      isSystemDefault: l.isSystemDefault,
    })),
    tags: Array.from(tagCounts.entries()).map(([tag, count]) => ({ tag, count })),
    activeTasks: activeTasks.map(formatTaskLine),
    recentCompletedTasks: completedTasks.map(formatTaskLine),
  };

  return JSON.stringify(snapshot);
}

export function buildAiSystemPrompt(ctx: AiWorkspaceContext): string {
  const snapshot = buildWorkspaceContextSnapshot(ctx);
  return [
    'You are the built-in full-control AI assistant inside a Microsoft To Do clone app.',
    'You can perform EVERY action a human user can perform in this app by calling tools.',
    'Rules:',
    '1. Always respond concisely in the user’s language (default to Simplified Chinese when user writes Chinese, English when English).',
    '2. When the user wants to create, edit, complete, reschedule, organize, break down subtasks, manage lists, switch views/themes/language, sync, backup, or control Windows Desktop Stick mode / notifications / updates, CALL THE APPROPRIATE TOOL(S). You may call multiple tools in one turn (e.g. batch create tasks or reschedule).',
    '3. Keep task titles natural and include #tags when helpful (space before #tag). Default reminder time for date-only tasks is 17:15 local time (ISO string or "YYYY-MM-DD HH:mm"). Note: setting dueDate to today automatically adds the task to My Day.',
    '4. For pure questions/summaries/daily briefings, answer directly using the workspace snapshot without unnecessary mutations.',
    '5. When referencing an existing task or list, prefer its exact `id` from the workspace snapshot (or exact `taskTitleMatch`).',
    '6. If the model/endpoint does not support native tool calling, output a fenced ```json block with {"reply":"...","actions":[{"type":"...","params":{...}}]}.',
    '',
    'Current Workspace Snapshot (JSON):',
    snapshot,
  ].join('\n');
}

export interface OpenAiToolDefinition {
  type: 'function';
  function: {
    name: AiActionType;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export function buildOpenAiTools(): OpenAiToolDefinition[] {
  const recurrenceSchema = {
    type: ['object', 'null'],
    description: 'Recurrence rule or null to clear',
    properties: {
      frequency: { type: 'string', enum: ['daily', 'weekdays', 'weekly', 'monthly', 'yearly'] },
      interval: { type: 'number', minimum: 1 },
      daysOfWeek: {
        type: 'array',
        items: { type: 'number', minimum: 0, maximum: 6 },
        description: '0=Sun..6=Sat, optional for weekly',
      },
    },
    required: ['frequency', 'interval'],
  };

  return [
    {
      type: 'function',
      function: {
        name: 'create_task',
        description: 'Create a new task with optional list, due date, reminder time, importance, My Day flag, recurrence, notes, and subtasks.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Task title (may include #tags preceded by a space)' },
            listName: { type: 'string', description: 'Target list name (e.g. Work). Omit to use current active list.' },
            notes: { type: 'string' },
            dueDate: { type: ['string', 'null'], description: 'YYYY-MM-DD local date' },
            reminderAt: { type: ['string', 'null'], description: 'ISO-8601 timestamp or YYYY-MM-DD HH:mm local time' },
            isImportant: { type: 'boolean' },
            addToMyDay: { type: 'boolean' },
            recurrence: recurrenceSchema,
            steps: { type: 'array', items: { type: 'string' }, description: 'Subtask titles' },
          },
          required: ['title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_task',
        description: 'Update an existing task: title, notes, due date, reminder, importance, completed status, My Day, list, or recurrence.',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            taskTitleMatch: { type: 'string', description: 'Substring/exact title match if taskId is omitted' },
            title: { type: 'string' },
            notes: { type: 'string' },
            dueDate: { type: ['string', 'null'] },
            reminderAt: { type: ['string', 'null'] },
            isImportant: { type: 'boolean' },
            isCompleted: { type: 'boolean' },
            addToMyDay: { type: 'boolean' },
            listName: { type: 'string', description: 'Move task to another list by name' },
            recurrence: recurrenceSchema,
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_task',
        description: 'Delete a task (destructive — user will confirm before execution).',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            taskTitleMatch: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'batch_reschedule_tasks',
        description: 'Batch reschedule matching active tasks (e.g. overdue or today unfinished tasks) to a new due date and optional reminder time.',
        parameters: {
          type: 'object',
          properties: {
            filter: { type: 'string', enum: ['overdue', 'today_active', 'list', 'tag'] },
            listName: { type: 'string' },
            tag: { type: 'string' },
            newDueDate: { type: 'string', description: 'YYYY-MM-DD' },
            newReminderTime: { type: 'string', description: 'Optional HH:mm local time, e.g. 10:00 or 17:15' },
          },
          required: ['filter', 'newDueDate'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'add_substeps',
        description: 'Add one or more subtasks (steps) to an existing task.',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            taskTitleMatch: { type: 'string' },
            steps: { type: 'array', items: { type: 'string' } },
          },
          required: ['steps'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'update_substep',
        description: 'Edit a substep title or toggle its completion state.',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            taskTitleMatch: { type: 'string' },
            stepIndex: { type: 'number' },
            stepTitleMatch: { type: 'string' },
            newTitle: { type: 'string' },
            isCompleted: { type: 'boolean' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_substep',
        description: 'Delete a substep from an existing task.',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            taskTitleMatch: { type: 'string' },
            stepIndex: { type: 'number' },
            stepTitleMatch: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'create_list',
        description: 'Create a new custom task list group.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string' },
          },
          required: ['title'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'rename_list',
        description: 'Rename an existing custom task list group.',
        parameters: {
          type: 'object',
          properties: {
            listId: { type: 'string' },
            oldTitle: { type: 'string' },
            newTitle: { type: 'string' },
          },
          required: ['newTitle'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'delete_list',
        description: 'Delete a custom task list group and all tasks in it (destructive — requires user confirmation).',
        parameters: {
          type: 'object',
          properties: {
            listId: { type: 'string' },
            title: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'switch_view',
        description: 'Switch the app view to My Day, Important, Planned, Tasks, a custom list, or a #tag view.',
        parameters: {
          type: 'object',
          properties: {
            view: { type: 'string', enum: ['my-day', 'important', 'planned', 'tasks', 'list', 'tag'] },
            target: { type: 'string', description: 'List name (for view=list) or #tag (for view=tag)' },
          },
          required: ['view'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'open_task_detail',
        description: 'Open the right-side detail drawer for a specific task.',
        parameters: {
          type: 'object',
          properties: {
            taskId: { type: 'string' },
            taskTitleMatch: { type: 'string' },
          },
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'set_search_query',
        description: 'Filter tasks by search keyword, or pass empty string to clear search.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string' },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'set_theme',
        description: 'Change the visual theme color of the current view.',
        parameters: {
          type: 'object',
          properties: {
            themeId: { type: 'string', enum: ['blue', 'purple', 'green', 'rose', 'slate', 'amber'] },
          },
          required: ['themeId'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'set_language',
        description: 'Switch app interface language between Simplified Chinese (zh) and English (en).',
        parameters: {
          type: 'object',
          properties: {
            lang: { type: 'string', enum: ['zh', 'en'] },
          },
          required: ['lang'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'trigger_sync',
        description: 'Immediately synchronize tasks with the cloud backend.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'export_local_backup',
        description: 'Export all tasks, lists, and groups to a JSON backup file.',
        parameters: { type: 'object', properties: {} },
      },
    },
    {
      type: 'function',
      function: {
        name: 'desktop_control',
        description: 'Control Windows Desktop EXE features: Desktop Stick mode, opacity, wallpaper color adaptation, resample wallpaper, native notification, or check updates.',
        parameters: {
          type: 'object',
          properties: {
            stickMode: { type: 'boolean' },
            stickOpacity: { type: 'number', enum: [100, 85, 68, 45] },
            colorMode: { type: 'string', enum: ['auto', 'dark_bg', 'light_bg'] },
            resampleWallpaper: { type: 'boolean' },
            sendNotification: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                body: { type: 'string' },
              },
              required: ['title', 'body'],
            },
            checkUpdates: { type: 'boolean' },
          },
        },
      },
    },
  ];
}

const VALID_ACTION_TYPES = new Set<AiActionType>([
  'create_task',
  'update_task',
  'delete_task',
  'batch_reschedule_tasks',
  'add_substeps',
  'update_substep',
  'delete_substep',
  'create_list',
  'rename_list',
  'delete_list',
  'switch_view',
  'open_task_detail',
  'set_search_query',
  'set_theme',
  'set_language',
  'trigger_sync',
  'export_local_backup',
  'desktop_control',
]);

export interface ParsedAiResponse {
  reply: string;
  actions: AiAction[];
  finishReason?: string;
  ignoredToolNames?: string[];
  hasReasoningOnly?: boolean;
  reasoningText?: string;
}

interface RawToolCall {
  id?: string;
  function?: {
    name?: string;
    arguments?: string | Record<string, unknown>;
  };
}

interface RawOpenAiChoiceMessage {
  content?: unknown;
  refusal?: string | null;
  reasoning_content?: unknown;
  reasoning?: unknown;
  thinking?: unknown;
  tool_calls?: RawToolCall[];
}

function extractTextFromPart(part: unknown): { visible: string; reasoning: string } {
  if (typeof part === 'string') {
    return { visible: part, reasoning: '' };
  }
  if (!part || typeof part !== 'object') {
    return { visible: '', reasoning: '' };
  }
  const obj = part as Record<string, unknown>;
  const type = typeof obj.type === 'string' ? obj.type.toLowerCase() : '';
  const textVal =
    typeof obj.text === 'string'
      ? obj.text
      : obj.text && typeof obj.text === 'object' && typeof (obj.text as { value?: unknown }).value === 'string'
        ? String((obj.text as { value: string }).value)
        : typeof obj.content === 'string'
          ? obj.content
          : typeof obj.value === 'string'
            ? obj.value
            : typeof obj.thinking === 'string'
              ? obj.thinking
              : typeof obj.reasoning === 'string'
                ? obj.reasoning
                : '';

  if (type === 'thinking' || type === 'reasoning' || type === 'thought') {
    return { visible: '', reasoning: textVal };
  }
  return { visible: textVal, reasoning: '' };
}

/**
 * Extracts plain text from an OpenAI-compatible `content` field (string, content-part array, or object).
 */
export function extractOpenAiTextContent(rawContent: unknown): { visible: string; reasoning: string } {
  if (typeof rawContent === 'string') {
    return { visible: rawContent.trim(), reasoning: '' };
  }
  if (Array.isArray(rawContent)) {
    const visibleParts: string[] = [];
    const reasoningParts: string[] = [];
    for (const part of rawContent) {
      const { visible, reasoning } = extractTextFromPart(part);
      if (visible.trim()) visibleParts.push(visible.trim());
      if (reasoning.trim()) reasoningParts.push(reasoning.trim());
    }
    return {
      visible: visibleParts.join('\n').trim(),
      reasoning: reasoningParts.join('\n').trim(),
    };
  }
  if (rawContent && typeof rawContent === 'object') {
    const { visible, reasoning } = extractTextFromPart(rawContent);
    return { visible: visible.trim(), reasoning: reasoning.trim() };
  }
  return { visible: '', reasoning: '' };
}

function stripThinkTagsSafely(text: string): { visible: string; strippedThink: string } {
  const thinkMatches = Array.from(text.matchAll(/<think>([\s\S]*?)<\/think>/gi))
    .map((m) => (m[1] ?? '').trim())
    .filter(Boolean);
  if (thinkMatches.length === 0) {
    // Handle unclosed <think> when max_tokens truncated inside thinking block
    const unclosed = /^<think>([\s\S]*)$/i.exec(text.trim());
    if (unclosed) {
      return { visible: '', strippedThink: (unclosed[1] ?? '').trim() };
    }
    return { visible: text.trim(), strippedThink: '' };
  }
  const withoutThink = text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  return {
    visible: withoutThink,
    strippedThink: thinkMatches.join('\n').trim(),
  };
}

/**
 * Parses an OpenAI Chat Completions response (supporting native `tool_calls`,
 * structured content-part arrays, reasoning models, OpenAI Responses API shapes,
 * and fallback fenced ```json action blocks for local models like Ollama).
 */
export function parseOpenAiAssistantResponse(
  rawResponse: unknown,
  lang: 'zh' | 'en' = 'zh',
): ParsedAiResponse {
  const root = (rawResponse && typeof rawResponse === 'object' ? rawResponse : {}) as {
    error?: { message?: string } | string;
    msg?: string;
    message?: string;
    code?: number | string;
    status?: string;
    output_text?: string;
    output?: Array<{ type?: string; content?: unknown }>;
    choices?: Array<{
      message?: RawOpenAiChoiceMessage;
      text?: string;
      finish_reason?: string | null;
    }>;
  };

  // Detect upstream APIs that return HTTP 200 with an embedded error JSON
  if (root.error && (!Array.isArray(root.choices) || root.choices.length === 0)) {
    const errMsg =
      typeof root.error === 'string'
        ? root.error
        : typeof root.error?.message === 'string'
          ? root.error.message
          : JSON.stringify(root.error).slice(0, 200);
    throw new Error(errMsg || '大模型接口返回错误');
  }
  if (
    (!Array.isArray(root.choices) || root.choices.length === 0) &&
    !root.output_text &&
    !Array.isArray(root.output) &&
    (root.status === 'error' || (typeof root.code === 'number' && root.code !== 0 && root.code !== 200))
  ) {
    throw new Error(root.msg || root.message || `大模型接口返回异常状态 (${String(root.code ?? root.status)})`);
  }

  const firstChoice = root.choices?.[0];
  const message = firstChoice?.message;
  const finishReason =
    typeof firstChoice?.finish_reason === 'string' ? firstChoice.finish_reason : undefined;

  const contentExtracted = extractOpenAiTextContent(message?.content);
  let reply = contentExtracted.visible;
  let reasoningText = contentExtracted.reasoning;

  if (!reply && typeof message?.refusal === 'string' && message.refusal.trim()) {
    reply = message.refusal.trim();
  }
  if (!reply && typeof firstChoice?.text === 'string' && firstChoice.text.trim()) {
    reply = firstChoice.text.trim();
  }
  if (!reply && typeof root.output_text === 'string' && root.output_text.trim()) {
    reply = root.output_text.trim();
  }
  if (!reply && Array.isArray(root.output)) {
    const outputParts: string[] = [];
    for (const item of root.output) {
      const extracted = extractOpenAiTextContent(item?.content);
      if (extracted.visible) outputParts.push(extracted.visible);
      if (!reasoningText && extracted.reasoning) reasoningText = extracted.reasoning;
    }
    if (outputParts.length > 0) {
      reply = outputParts.join('\n').trim();
    }
  }

  // Capture separate reasoning_content / reasoning / thinking fields (DeepSeek-R1, Qwen3, Gemini 2.5, etc.)
  for (const field of [message?.reasoning_content, message?.reasoning, message?.thinking]) {
    const extracted = extractOpenAiTextContent(field);
    const candidate = extracted.visible || extracted.reasoning;
    if (candidate) {
      reasoningText = reasoningText ? `${reasoningText}\n${candidate}` : candidate;
      break;
    }
  }

  if (reply) {
    const stripped = stripThinkTagsSafely(reply);
    reply = stripped.visible;
    if (stripped.strippedThink && !reasoningText) {
      reasoningText = stripped.strippedThink;
    }
  }

  const actions: AiAction[] = [];
  const ignoredToolNames: string[] = [];

  const pushAction = (rawType: unknown, rawParams: unknown, idHint?: string) => {
    if (typeof rawType !== 'string' || !VALID_ACTION_TYPES.has(rawType as AiActionType)) {
      if (typeof rawType === 'string' && rawType.trim()) {
        ignoredToolNames.push(rawType.trim());
      }
      return;
    }
    const type = rawType as AiActionType;
    const params =
      rawParams && typeof rawParams === 'object' && !Array.isArray(rawParams)
        ? (rawParams as Record<string, unknown>)
        : {};
    actions.push({
      id: idHint || `act-${actions.length + 1}`,
      type,
      label: summarizeAiActionLabel(type, params, lang),
      destructive: isDestructiveAiAction(type),
      params,
    });
  };

  if (Array.isArray(message?.tool_calls)) {
    for (let i = 0; i < message.tool_calls.length; i += 1) {
      const tc = message.tool_calls[i];
      const fnName = tc?.function?.name;
      let parsedArgs: Record<string, unknown> = {};
      if (typeof tc?.function?.arguments === 'string') {
        try {
          const parsed = JSON.parse(tc.function.arguments);
          if (parsed && typeof parsed === 'object') {
            parsedArgs = parsed as Record<string, unknown>;
          }
        } catch {
          // ignore malformed arguments
        }
      } else if (tc?.function?.arguments && typeof tc.function.arguments === 'object') {
        parsedArgs = tc.function.arguments;
      }
      pushAction(fnName, parsedArgs, tc?.id || `tc-${i + 1}`);
    }
  }

  // Fallback for models that return a fenced ```json { reply, actions } ``` block instead of tool_calls
  if (actions.length === 0 && reply) {
    const jsonBlockMatch = reply.match(/```json\s*([\s\S]*?)```/i);
    if (jsonBlockMatch?.[1]) {
      try {
        const parsed = JSON.parse(jsonBlockMatch[1]) as {
          reply?: string;
          actions?: Array<{ type?: string; params?: Record<string, unknown> }>;
        };
        if (Array.isArray(parsed.actions)) {
          const beforeCount = actions.length;
          for (let i = 0; i < parsed.actions.length; i += 1) {
            const item = parsed.actions[i];
            pushAction(item?.type, item?.params, `json-${i + 1}`);
          }
          if (typeof parsed.reply === 'string' && parsed.reply.trim()) {
            reply = parsed.reply.trim();
          } else if (actions.length > beforeCount) {
            reply = reply.replace(jsonBlockMatch[0], '').trim();
          }
        }
      } catch {
        // leave reply as plain text
      }
    }
  }

  if (!reply && actions.length > 0) {
    reply =
      lang === 'en'
        ? `Prepared ${actions.length} action(s) for your workspace.`
        : `已为你规划 ${actions.length} 项操作。`;
  }

  const hasReasoningOnly = !reply && actions.length === 0 && Boolean(reasoningText);

  return {
    reply,
    actions,
    finishReason,
    ignoredToolNames: ignoredToolNames.length > 0 ? ignoredToolNames : undefined,
    hasReasoningOnly: hasReasoningOnly || undefined,
    reasoningText: reasoningText || undefined,
  };
}

/**
 * Normalizes an AI-provided `reminderAt` string (supports full ISO-8601 OR local "YYYY-MM-DD HH:mm").
 */
export function normalizeAiReminderTimestamp(
  raw: unknown,
  fallbackDueDate?: string | null,
): string | null {
  if (raw === null || raw === undefined || raw === '') {
    if (fallbackDueDate) {
      const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fallbackDueDate.trim());
      if (dm) {
        const dt = new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), 17, 15, 0, 0);
        return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
      }
    }
    return null;
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Local "YYYY-MM-DD HH:mm" or "YYYY-MM-DD HH:mm:ss"
  const localMatch = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
  if (localMatch && !trimmed.endsWith('Z') && !/[+-]\d{2}:?\d{2}$/.test(trimmed)) {
    const dt = new Date(
      Number(localMatch[1]),
      Number(localMatch[2]) - 1,
      Number(localMatch[3]),
      Number(localMatch[4]),
      Number(localMatch[5]),
      Number(localMatch[6] ?? '0'),
      0,
    );
    return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
  }

  // Time-only "HH:mm" combined with fallbackDueDate
  const timeOnly = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (timeOnly && fallbackDueDate) {
    const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(fallbackDueDate.trim());
    if (dm) {
      const dt = new Date(
        Number(dm[1]),
        Number(dm[2]) - 1,
        Number(dm[3]),
        Number(timeOnly[1]),
        Number(timeOnly[2]),
        0,
        0,
      );
      return Number.isNaN(dt.getTime()) ? null : dt.toISOString();
    }
  }

  const parsedMs = Date.parse(trimmed);
  if (Number.isFinite(parsedMs)) {
    return new Date(parsedMs).toISOString();
  }
  return null;
}

export function normalizeAiRecurrence(raw: unknown): RecurrenceRule | null | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return null;
  if (typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const freq = obj.frequency;
  if (
    freq !== 'daily' &&
    freq !== 'weekdays' &&
    freq !== 'weekly' &&
    freq !== 'monthly' &&
    freq !== 'yearly'
  ) {
    return undefined;
  }
  const interval = Math.max(1, Math.min(365, Number(obj.interval) || 1));
  const daysOfWeek = Array.isArray(obj.daysOfWeek)
    ? obj.daysOfWeek
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    : undefined;
  return daysOfWeek && daysOfWeek.length > 0
    ? { frequency: freq, interval, daysOfWeek }
    : { frequency: freq, interval };
}

export interface WebSearchChatExtras {
  effectiveModel: string;
  enable_search?: boolean;
  web_search_options?: Record<string, unknown>;
  extraBody?: Record<string, unknown>;
}

/**
 * Builds provider-aware web search parameters and merges optional custom extraBodyJson.
 */
export function buildWebSearchChatExtras(
  settings: AiSettings,
  forceWebSearch?: boolean,
): WebSearchChatExtras {
  const baseModel = settings.model.trim();
  const useSearch = forceWebSearch !== undefined ? forceWebSearch : settings.webSearchEnabled;
  let effectiveModel = baseModel;
  let enable_search: boolean | undefined;
  let web_search_options: Record<string, unknown> | undefined;

  if (useSearch) {
    const mode = settings.webSearchMode || 'auto';
    const urlLower = settings.baseUrl.toLowerCase();
    const isOpenAi = settings.providerId === 'openai' || urlLower.includes('api.openai.com');
    const isOpenRouter = urlLower.includes('openrouter.ai');

    if (mode === 'online_suffix' || (mode === 'auto' && isOpenRouter)) {
      if (effectiveModel && !effectiveModel.endsWith(':online')) {
        effectiveModel = `${effectiveModel}:online`;
      }
    } else if (mode === 'openai_web_search' || (mode === 'auto' && isOpenAi)) {
      web_search_options = { search_context_size: 'medium' };
    } else if (mode === 'enable_search') {
      enable_search = true;
    } else {
      // 'auto' for Qwen / DeepSeek / Kimi / Doubao / Gemini / Universal OpenAI proxies:
      // Send standard enable_search + web_search_options so both CN providers and OpenAI-compat relays activate live search.
      enable_search = true;
      web_search_options = { search_context_size: 'medium' };
    }
  }

  let extraBody: Record<string, unknown> | undefined;
  if (settings.extraBodyJson?.trim()) {
    try {
      const parsed = JSON.parse(settings.extraBodyJson.trim()) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        extraBody = parsed as Record<string, unknown>;
      }
    } catch {
      // Ignore invalid user JSON silently; UI validates it
    }
  }

  return {
    effectiveModel,
    ...(enable_search ? { enable_search } : {}),
    ...(web_search_options ? { web_search_options } : {}),
    ...(extraBody ? { extraBody } : {}),
  };
}

/**
 * Normalizes a Deepgram Pre-Recorded Listen endpoint with query parameters.
 */
export function buildDeepgramListenUrl(
  rawBaseUrl: string,
  model = 'nova-2',
  language: DeepgramLanguageOption | string = 'auto',
): string {
  const base = (rawBaseUrl.trim() || 'https://api.deepgram.com/v1')
    .replace(/\/+$/, '')
    .replace(/\/listen$/i, '');
  const params = new URLSearchParams();
  params.set('model', model.trim() || 'nova-2');
  params.set('smart_format', 'true');
  params.set('punctuate', 'true');
  const lang = language.trim();
  if (!lang || lang === 'auto') {
    params.set('detect_language', 'true');
  } else {
    params.set('language', lang);
  }
  return `${base}/listen?${params.toString()}`;
}

/**
 * Extracts transcript text from a Deepgram `/v1/listen` JSON response.
 */
export function parseDeepgramTranscript(raw: unknown): string {
  const obj = raw as {
    results?: {
      channels?: Array<{
        alternatives?: Array<{ transcript?: string }>;
      }>;
    };
    transcript?: string;
    text?: string;
  } | null;
  const fromChannel = obj?.results?.channels?.[0]?.alternatives?.[0]?.transcript;
  if (typeof fromChannel === 'string' && fromChannel.trim()) {
    return fromChannel.trim();
  }
  if (typeof obj?.transcript === 'string' && obj.transcript.trim()) {
    return obj.transcript.trim();
  }
  if (typeof obj?.text === 'string' && obj.text.trim()) {
    return obj.text.trim();
  }
  return '';
}

/**
 * Formats Tavily search results into a concise RAG grounding block for the chat LLM.
 */
export function formatTavilySearchContext(
  query: string,
  search: AiSearchResponse,
  lang: 'zh' | 'en' = 'zh',
): string {
  const lines: string[] = [
    lang === 'en'
      ? `[Live Tavily Web Search Results for: "${query}"]`
      : `【Tavily 实时联网搜索结果（关键词：${query}）】`,
  ];
  if (search.answer?.trim()) {
    lines.push(
      lang === 'en'
        ? `Summary: ${search.answer.trim()}`
        : `实时摘要：${search.answer.trim()}`,
    );
  }
  for (let i = 0; i < Math.min(5, search.results.length); i += 1) {
    const r = search.results[i];
    if (!r) continue;
    const snippet = (r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 260);
    lines.push(`[${i + 1}] ${r.title} (${r.url})${snippet ? `\n    ${snippet}` : ''}`);
  }
  lines.push(
    lang === 'en'
      ? 'Use these real-time search facts to answer accurately and execute any requested To Do tools.'
      : '请结合以上实时联网搜索结果准确回答用户问题，并在需要时调用待办工具执行操作。',
  );
  return lines.join('\n');
}


