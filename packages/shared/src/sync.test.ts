import { describe, expect, it } from 'vitest';
import {
  DEFAULT_AI_SETTINGS,
  applePriorityToImportant,
  applyDueDateMyDayRule,
  buildDeepgramListenUrl,
  buildOpenAiTools,
  buildWebSearchChatExtras,
  buildWorkspaceContextSnapshot,
  computeNextDueDate,
  extractHashtags,
  formatRecurrenceLabel,
  formatTavilySearchContext,
  getUndoableActionsInReverseOrder,
  importantToApplePriority,
  isAiActionUndoable,
  isDestructiveAiAction,
  isExplicitUndoCommand,
  mergeAppleReminderIntoTask,
  mergeTasksLww,
  normalizeAiRecurrence,
  normalizeAiReminderTimestamp,
  parseDeepgramTranscript,
  parseNaturalTaskInput,
  parseOpenAiAssistantResponse,
  sortTasksByDueTime,
  splitTextWithHashtags,
  summarizeAiActionLabel,
  taskHasHashtag,
  type Task,
} from './index.js';

const baseTask: Task = {
  id: 'task-1',
  listId: 'list-tasks',
  title: 'Buy milk',
  notes: '2% organic',
  isCompleted: false,
  completedAt: null,
  isImportant: false,
  myDayDate: '2026-12-14',
  dueDate: '2026-12-15',
  dueHasTime: false,
  reminderAt: null,
  recurrence: null,
  steps: [
    {
      id: 'step-1',
      taskId: 'task-1',
      title: 'Check fridge',
      isCompleted: false,
      sortOrder: 0,
      createdAt: '2026-12-14T01:00:00.000Z',
      updatedAt: '2026-12-14T01:00:00.000Z',
      deletedAt: null,
    },
  ],
  sortOrder: 0,
  createdAt: '2026-12-14T01:00:00.000Z',
  updatedAt: '2026-12-14T01:00:00.000Z',
  deletedAt: null,
};

// Fixed reference: Tuesday, Dec 15, 2026 at 10:00 local time
const NOW = new Date(2026, 11, 15, 10, 0, 0);

describe('@todo/shared sync, NLP & My Day rules', () => {
  it('merges tasks LWW while preserving steps edited independently', () => {
    const incoming: Task = {
      ...baseTask,
      title: 'Buy almond milk',
      updatedAt: '2026-12-14T03:00:00.000Z',
      steps: [
        {
          id: 'step-2',
          taskId: 'task-1',
          title: 'Grab coffee too',
          isCompleted: false,
          sortOrder: 1,
          createdAt: '2026-12-14T03:00:00.000Z',
          updatedAt: '2026-12-14T03:00:00.000Z',
          deletedAt: null,
        },
      ],
    };

    const merged = mergeTasksLww(baseTask, incoming);
    expect(merged.title).toBe('Buy almond milk');
    expect(merged.steps.map((s) => s.id)).toEqual(['step-1', 'step-2']);
  });

  it('parses "12/17" with default 17:15 reminder and keeps original text untouched', () => {
    const parsed = parseNaturalTaskInput('交项目总结 12/17', NOW);
    expect(parsed.cleanTitle).toBe('交项目总结 12/17');
    expect(parsed.dueDate).toBe('2026-12-17');
    const r = new Date(parsed.reminderAt!);
    expect(r.getFullYear()).toBe(2026);
    expect(r.getMonth()).toBe(11);
    expect(r.getDate()).toBe(17);
    expect(r.getHours()).toBe(17);
    expect(r.getMinutes()).toBe(15);
  });

  it('rolls past MM/DD like "1/5" to next year with 17:15 default reminder', () => {
    const parsed = parseNaturalTaskInput('报税 1/5', NOW);
    expect(parsed.cleanTitle).toBe('报税 1/5');
    expect(parsed.dueDate).toBe('2027-01-05');
    const r = new Date(parsed.reminderAt!);
    expect(r.getFullYear()).toBe(2027);
    expect(r.getHours()).toBe(17);
    expect(r.getMinutes()).toBe(15);
  });

  it('parses relative days "5天后" as D+5 with 17:15 reminder', () => {
    const parsed = parseNaturalTaskInput('客户回访 5天后', NOW);
    expect(parsed.cleanTitle).toBe('客户回访 5天后');
    expect(parsed.dueDate).toBe('2026-12-20');
    const r = new Date(parsed.reminderAt!);
    expect(r.getDate()).toBe(20);
    expect(r.getHours()).toBe(17);
    expect(r.getMinutes()).toBe(15);
  });

  it('parses 24h+PM forms like "16PM" and "tomorrow 2PM" while preserving original title', () => {
    const p1 = parseNaturalTaskInput('开会 12/17 16PM', NOW);
    expect(p1.cleanTitle).toBe('开会 12/17 16PM');
    expect(p1.dueDate).toBe('2026-12-17');
    expect(new Date(p1.reminderAt!).getHours()).toBe(16);
    expect(new Date(p1.reminderAt!).getMinutes()).toBe(0);

    const p2 = parseNaturalTaskInput('Submit report tomorrow 2PM', NOW);
    expect(p2.cleanTitle).toBe('Submit report tomorrow 2PM');
    expect(p2.dueDate).toBe('2026-12-16');
    expect(new Date(p2.reminderAt!).getHours()).toBe(14);
  });

  it('parses Chinese colloquial periods: 早上=9:00, 中午=13:00, 下午=17:00', () => {
    const morning = parseNaturalTaskInput('发邮件 明天早上', NOW);
    expect(morning.cleanTitle).toBe('发邮件 明天早上');
    expect(morning.dueDate).toBe('2026-12-16');
    expect(new Date(morning.reminderAt!).getHours()).toBe(9);

    const noon = parseNaturalTaskInput('订饭 中午', NOW);
    expect(noon.dueDate).toBe('2026-12-15');
    expect(new Date(noon.reminderAt!).getHours()).toBe(13);

    const afternoon = parseNaturalTaskInput('复盘 明天下午', NOW);
    expect(afternoon.dueDate).toBe('2026-12-16');
    expect(new Date(afternoon.reminderAt!).getHours()).toBe(17);

    // Explicit hour still beats period default
    const explicit = parseNaturalTaskInput('给客户发报价单 明天下午3点半', NOW);
    expect(explicit.cleanTitle).toBe('给客户发报价单 明天下午3点半');
    expect(new Date(explicit.reminderAt!).getHours()).toBe(15);
    expect(new Date(explicit.reminderAt!).getMinutes()).toBe(30);
  });

  it('parses relative minutes/hours like "30分钟后", "半小时后", and "2小时后"', () => {
    const m30 = parseNaturalTaskInput('取快递 30分钟后', NOW);
    expect(m30.cleanTitle).toBe('取快递 30分钟后');
    expect(m30.dueDate).toBe('2026-12-15');
    expect(new Date(m30.reminderAt!).getHours()).toBe(10);
    expect(new Date(m30.reminderAt!).getMinutes()).toBe(30);

    const halfHr = parseNaturalTaskInput('喝水 半小时后', NOW);
    expect(new Date(halfHr.reminderAt!).getMinutes()).toBe(30);

    const h2 = parseNaturalTaskInput('回电话 2小时后', NOW);
    expect(new Date(h2.reminderAt!).getHours()).toBe(12);
    expect(new Date(h2.reminderAt!).getMinutes()).toBe(0);
  });

  it('resolves "下周一" to next calendar Monday and ignores semver like "v1.2.3"', () => {
    const nextMon = parseNaturalTaskInput('下周一 晨会', NOW);
    expect(nextMon.dueDate).toBe('2026-12-21');
    expect(new Date(nextMon.reminderAt!).getHours()).toBe(17);
    expect(new Date(nextMon.reminderAt!).getMinutes()).toBe(15);

    const semver = parseNaturalTaskInput('修复 v1.2.3 版本问题', NOW);
    expect(semver.dueDate).toBeNull();
    expect(semver.reminderAt).toBeNull();
  });

  it('enforces Due Date === Today <-> My Day rule on add, update to today, and move off today', () => {
    const today = '2026-12-15';
    expect(applyDueDateMyDayRule(null, today, null, today)).toBe(today);
    expect(applyDueDateMyDayRule('2026-12-16', today, null, today)).toBe(today);
    expect(applyDueDateMyDayRule(today, '2026-12-16', today, today)).toBeNull();
    expect(applyDueDateMyDayRule(today, null, today, today)).toBeNull();
    expect(applyDueDateMyDayRule(null, '2026-12-16', today, today)).toBe(today);
  });

  it('maps Apple EventKit priority and preserves MS To Do exclusive fields during iCloud merge', () => {
    expect(applePriorityToImportant(1)).toBe(true);
    expect(applePriorityToImportant(4)).toBe(true);
    expect(applePriorityToImportant(5)).toBe(false);
    expect(applePriorityToImportant(0)).toBe(false);
    expect(importantToApplePriority(true)).toBe(1);
    expect(importantToApplePriority(false)).toBe(0);

    const merged = mergeAppleReminderIntoTask(
      baseTask,
      {
        appleReminderId: 'apple-rem-1',
        appleCalendarId: 'apple-cal-1',
        title: 'Buy oat milk',
        notes: 'Barista edition',
        isCompleted: true,
        completedAt: '2026-12-15T10:00:00.000Z',
        priority: 1,
        dueDate: '2026-12-16',
        dueHasTime: false,
        updatedAt: '2026-12-15T10:00:00.000Z',
      },
      'list-work',
    );
    expect(merged.title).toBe('Buy oat milk');
    expect(merged.isImportant).toBe(true);
    expect(merged.appleReminderId).toBe('apple-rem-1');
    expect(merged.myDayDate).toBe(baseTask.myDayDate);
    expect(merged.listId).toBe('list-work');
  });

  it('computes next due dates for daily, weekdays, weekly, custom daysOfWeek, monthly, and yearly recurrence', () => {
    expect(computeNextDueDate('2026-12-28', { frequency: 'daily', interval: 1 })).toBe('2026-12-29');
    expect(computeNextDueDate('2026-12-28', { frequency: 'daily', interval: 3 })).toBe('2026-12-31');
    // 2026-12-25 is Friday -> weekdays jumps to Monday 2026-12-28
    expect(computeNextDueDate('2026-12-25', { frequency: 'weekdays', interval: 1 })).toBe('2026-12-28');
    expect(computeNextDueDate('2026-12-28', { frequency: 'weekly', interval: 2 })).toBe('2027-01-11');
    // Custom weekly Mon(1)+Wed(3)+Fri(5) from Mon 2026-12-28 -> Wed 2026-12-30
    expect(
      computeNextDueDate('2026-12-28', { frequency: 'weekly', interval: 1, daysOfWeek: [1, 3, 5] }),
    ).toBe('2026-12-30');
    // Monthly clamps Jan 31 -> Feb 28
    expect(computeNextDueDate('2026-01-31', { frequency: 'monthly', interval: 1 })).toBe('2026-02-28');
    expect(computeNextDueDate('2026-12-28', { frequency: 'yearly', interval: 1 })).toBe('2027-12-28');
    expect(formatRecurrenceLabel({ frequency: 'weekdays', interval: 1 }, 'zh')).toBe('工作日');
    expect(formatRecurrenceLabel({ frequency: 'weekly', interval: 2 }, 'en')).toBe('Every 2 weeks');
  });

  it('extracts and splits MS To Do #hashtags only when preceded by start or whitespace', () => {
    expect(extractHashtags('买牛奶 #购物 明天 #重要')).toEqual(['#购物', '#重要']);
    expect(extractHashtags('#Work review #Q4-plan')).toEqual(['#Work', '#Q4-plan']);
    // Must ignore C# or mid-word #
    expect(extractHashtags('学习 C# 语言 foo#bar')).toEqual([]);
    expect(taskHasHashtag({ title: '准备周报 #Work', notes: '' }, '#work')).toBe(true);

    const segs = splitTextWithHashtags('联系客户 #项目A 确认报价');
    expect(segs).toEqual([
      { text: '联系客户 ', isTag: false },
      { text: '#项目A', isTag: true, tag: '#项目A' },
      { text: ' 确认报价', isTag: false },
    ]);
  });

  it('sorts tasks automatically by due time from earliest to latest with undated tasks last', () => {
    const mk = (id: string, overrides: Partial<Task>): Task => ({
      ...baseTask,
      id,
      dueDate: null,
      reminderAt: null,
      sortOrder: 0,
      ...overrides,
    });

    const input: Task[] = [
      mk('no-due-b', { sortOrder: 2 }),
      mk('future', { dueDate: '2026-12-30', reminderAt: null }),
      mk('today-all-day', { dueDate: '2026-12-28', reminderAt: null }),
      mk('today-1715', {
        dueDate: '2026-12-28',
        reminderAt: new Date(2026, 11, 28, 17, 15, 0).toISOString(),
      }),
      mk('overdue', {
        dueDate: '2026-12-26',
        reminderAt: new Date(2026, 11, 26, 10, 0, 0).toISOString(),
      }),
      mk('today-0900', {
        dueDate: '2026-12-28',
        reminderAt: new Date(2026, 11, 28, 9, 0, 0).toISOString(),
      }),
      mk('reminder-only-midday', {
        dueDate: null,
        reminderAt: new Date(2026, 11, 28, 12, 30, 0).toISOString(),
      }),
      mk('no-due-a', { sortOrder: 1 }),
    ];

    const sortedIds = sortTasksByDueTime(input).map((t) => t.id);
    expect(sortedIds).toEqual([
      'overdue',
      'today-0900',
      'reminder-only-midday',
      'today-1715',
      'today-all-day',
      'future',
      'no-due-a',
      'no-due-b',
    ]);
  });
});

describe('AI full-control assistant engine (v1.3.0)', () => {
  it('exposes all 18 full-control tools covering every human action', () => {
    const tools = buildOpenAiTools();
    const names = tools.map((t) => t.function.name);
    expect(tools).toHaveLength(18);
    expect(names).toEqual(
      expect.arrayContaining([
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
      ]),
    );
    expect(isDestructiveAiAction('delete_task')).toBe(true);
    expect(isDestructiveAiAction('delete_list')).toBe(true);
    expect(isDestructiveAiAction('create_task')).toBe(false);
    expect(isDestructiveAiAction('desktop_control')).toBe(false);
  });

  it('parses native OpenAI tool_calls and marks destructive actions', () => {
    const raw = {
      choices: [
        {
          message: {
            content: '好的，已规划两项操作。',
            tool_calls: [
              {
                id: 'call_1',
                type: 'function',
                function: {
                  name: 'create_task',
                  arguments: JSON.stringify({
                    title: '提交 Q1 报告 #Work',
                    dueDate: '2026-12-31',
                    steps: ['整理数据', '发邮件给老板'],
                  }),
                },
              },
              {
                id: 'call_2',
                type: 'function',
                function: {
                  name: 'delete_task',
                  arguments: JSON.stringify({ taskTitleMatch: '旧草稿' }),
                },
              },
            ],
          },
        },
      ],
    };

    const parsed = parseOpenAiAssistantResponse(raw, 'zh');
    expect(parsed.reply).toBe('好的，已规划两项操作。');
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]?.type).toBe('create_task');
    expect(parsed.actions[0]?.destructive).toBe(false);
    expect(parsed.actions[1]?.type).toBe('delete_task');
    expect(parsed.actions[1]?.destructive).toBe(true);
  });

  it('parses fenced ```json fallback output for local Ollama models without tool_calls', () => {
    const raw = {
      choices: [
        {
          message: {
            content:
              '```json\n{"reply":"已帮你切到贴桌模式并改期","actions":[{"type":"desktop_control","params":{"stickMode":true,"stickOpacity":68}},{"type":"batch_reschedule_tasks","params":{"filter":"overdue","newDueDate":"2026-12-31"}}]}\n```',
          },
        },
      ],
    };

    const parsed = parseOpenAiAssistantResponse(raw, 'zh');
    expect(parsed.reply).toBe('已帮你切到贴桌模式并改期');
    expect(parsed.actions).toHaveLength(2);
    expect(parsed.actions[0]?.type).toBe('desktop_control');
    expect(parsed.actions[0]?.params.stickOpacity).toBe(68);
    expect(parsed.actions[1]?.type).toBe('batch_reschedule_tasks');
  });

  it('normalizes AI reminder timestamps (default 17:15 for date-only) and recurrence rules', () => {
    const localTs = normalizeAiReminderTimestamp('2026-12-30 14:30', '2026-12-30');
    expect(localTs).not.toBeNull();
    const d1 = new Date(localTs!);
    expect(d1.getFullYear()).toBe(2026);
    expect(d1.getMonth()).toBe(11);
    expect(d1.getDate()).toBe(30);
    expect(d1.getHours()).toBe(14);
    expect(d1.getMinutes()).toBe(30);

    const defaultTs = normalizeAiReminderTimestamp(null, '2026-12-30');
    expect(defaultTs).not.toBeNull();
    const d2 = new Date(defaultTs!);
    expect(d2.getHours()).toBe(17);
    expect(d2.getMinutes()).toBe(15);

    expect(normalizeAiRecurrence({ frequency: 'weekly', interval: 2, daysOfWeek: [1, 3, 5] })).toEqual({
      frequency: 'weekly',
      interval: 2,
      daysOfWeek: [1, 3, 5],
    });
    expect(normalizeAiRecurrence({ frequency: 'invalid' })).toBeUndefined();
  });

  it('builds compact JSON workspace context snapshot including tags and desktop state', () => {
    const snap = JSON.parse(
      buildWorkspaceContextSnapshot({
        nowIso: '2026-12-30T09:00:00.000Z',
        localDate: '2026-12-30',
        localTime: '09:00',
        weekday: 'Wednesday',
        lang: 'zh',
        isDesktop: true,
        isLocalOfflineEdition: false,
        desktopState: { stickMode: true, stickOpacity: 68, colorMode: 'auto' },
        activeViewDescription: 'list:Work',
        lists: [
          {
            id: 'list-work',
            title: 'Work',
            icon: 'list',
            themeColor: '',
            groupId: null,
            isSystemDefault: false,
            sortOrder: 0,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
            deletedAt: null,
          },
        ],
        tasks: [{ ...baseTask, listId: 'list-work', title: 'Review PR #Work' }],
      }),
    );

    expect(snap.app.isDesktopExe).toBe(true);
    expect(snap.app.desktopState.stickOpacity).toBe(68);
    expect(snap.lists).toHaveLength(1);
    expect(snap.tags).toEqual([{ tag: '#Work', count: 1 }]);
    expect(snap.activeTasks[0].title).toBe('Review PR #Work');
  });

  it('builds provider-aware web search parameters and merges custom extraBodyJson', () => {
    const autoExtras = buildWebSearchChatExtras(
      {
        ...DEFAULT_AI_SETTINGS,
        providerId: 'qwen',
        baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
        model: 'qwen-plus',
        webSearchEnabled: true,
        webSearchMode: 'auto',
        extraBodyJson: '{"thinking":{"type":"enabled"}}',
      },
      true,
    );
    expect(autoExtras.effectiveModel).toBe('qwen-plus');
    expect(autoExtras.enable_search).toBe(true);
    expect(autoExtras.web_search_options).toEqual({ search_context_size: 'medium' });
    expect(autoExtras.extraBody).toEqual({ thinking: { type: 'enabled' } });

    const openRouterExtras = buildWebSearchChatExtras(
      {
        ...DEFAULT_AI_SETTINGS,
        providerId: 'custom',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-4o-mini',
        webSearchEnabled: true,
        webSearchMode: 'auto',
      },
      true,
    );
    expect(openRouterExtras.effectiveModel).toBe('openai/gpt-4o-mini:online');
    expect(openRouterExtras.enable_search).toBeUndefined();

    const offExtras = buildWebSearchChatExtras(
      { ...DEFAULT_AI_SETTINGS, model: 'deepseek-chat', webSearchEnabled: true },
      false,
    );
    expect(offExtras.enable_search).toBeUndefined();
    expect(offExtras.web_search_options).toBeUndefined();
  });

  it('defaults searchProvider to tavily, voiceProvider to deepgram, and formats Deepgram/Tavily payloads', () => {
    expect(DEFAULT_AI_SETTINGS.searchProvider).toBe('tavily');
    expect(DEFAULT_AI_SETTINGS.voiceProvider).toBe('deepgram');

    expect(buildDeepgramListenUrl('https://api.deepgram.com/v1', 'nova-2', 'auto')).toBe(
      'https://api.deepgram.com/v1/listen?model=nova-2&smart_format=true&punctuate=true&detect_language=true',
    );
    expect(buildDeepgramListenUrl('https://api.deepgram.com/v1/listen', 'nova-3', 'zh-CN')).toBe(
      'https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&punctuate=true&language=zh-CN',
    );

    expect(
      parseDeepgramTranscript({
        results: { channels: [{ alternatives: [{ transcript: '明天下午两点开会' }] }] },
      }),
    ).toBe('明天下午两点开会');

    const ctx = formatTavilySearchContext(
      '上海天气',
      {
        provider: 'tavily',
        answer: '上海今日晴 12°C',
        results: [{ title: '上海天气预报', url: 'https://weather.example.com', content: '晴转多云' }],
      },
      'zh',
    );
    expect(ctx).toContain('Tavily 实时联网搜索结果');
    expect(ctx).toContain('上海今日晴 12°C');
    expect(ctx).toContain('https://weather.example.com');
  });

  it('extracts text from structured content arrays, strips <think> blocks, detects reasoning truncation & HTTP-200 errors, and resolves task titles in labels', () => {
    // 1. Array content parts (e.g. Gemini / OpenRouter / Anthropic-compat gateways)
    const arrayParsed = parseOpenAiAssistantResponse(
      {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              content: [
                { type: 'thinking', thinking: 'Let me summarize tasks...' },
                { type: 'text', text: '今日简报：1. 完成报告\n2. 联系客户' },
              ],
            },
          },
        ],
      },
      'zh',
    );
    expect(arrayParsed.reply).toBe('今日简报：1. 完成报告\n2. 联系客户');
    expect(arrayParsed.actions).toHaveLength(0);

    // 2. <think>...</think> tag stripping while keeping visible text
    const thinkParsed = parseOpenAiAssistantResponse(
      {
        choices: [
          {
            finish_reason: 'stop',
            message: { content: '<think>分析待办列表</think>\n今天优先做 Top 3 任务。' },
          },
        ],
      },
      'zh',
    );
    expect(thinkParsed.reply).toBe('今天优先做 Top 3 任务。');

    // 3. Reasoning-only response hitting finish_reason=length (prevents silent empty bubble)
    const truncated = parseOpenAiAssistantResponse(
      {
        choices: [
          {
            finish_reason: 'length',
            message: {
              content: '',
              reasoning_content: '正在逐条检查所有任务...',
            },
          },
        ],
      },
      'zh',
    );
    expect(truncated.reply).toBe('');
    expect(truncated.finishReason).toBe('length');
    expect(truncated.hasReasoningOnly).toBe(true);

    // 4. Unknown tool call recorded in ignoredToolNames
    const unknownTool = parseOpenAiAssistantResponse(
      {
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              content: null,
              tool_calls: [{ id: 'tc-1', function: { name: 'list_all_tasks', arguments: '{}' } }],
            },
          },
        ],
      },
      'zh',
    );
    expect(unknownTool.actions).toHaveLength(0);
    expect(unknownTool.ignoredToolNames).toEqual(['list_all_tasks']);

    // 5. Embedded HTTP-200 error throws clearly instead of producing empty bubble
    expect(() =>
      parseOpenAiAssistantResponse({ error: { message: 'quota exceeded' } }, 'zh'),
    ).toThrow('quota exceeded');

    // 6. Action label resolves taskId to readable title instead of raw UUID
    expect(
      summarizeAiActionLabel(
        'update_task',
        { taskId: 'task-eec55f8a-ebfb-40c3-aa97-eb04f4a14002' },
        'zh',
        {
          tasks: [
            {
              id: 'task-eec55f8a-ebfb-40c3-aa97-eb04f4a14002',
              title: 'submit final report at friday 2PM',
            },
          ],
        },
      ),
    ).toBe('更新任务「submit final report at friday 2PM」');
  });

  it('orders undoable AI actions in LIFO order and detects explicit chat undo commands', () => {
    const actions = [
      {
        id: 'a1',
        type: 'create_list' as const,
        label: '新建分组「Q1」',
        destructive: false,
        params: { title: 'Q1' },
        status: 'applied' as const,
        undoPayload: { kind: 'soft_delete_list' as const, listId: 'list-1' },
      },
      {
        id: 'a2',
        type: 'trigger_sync' as const,
        label: '立即同步',
        destructive: false,
        params: {},
        status: 'applied' as const,
      },
      {
        id: 'a3',
        type: 'create_task' as const,
        label: '新建任务「写总结」',
        destructive: false,
        params: { title: '写总结' },
        status: 'applied' as const,
        undoPayload: { kind: 'soft_delete_tasks' as const, taskIds: ['task-9'] },
      },
      {
        id: 'a4',
        type: 'update_task' as const,
        label: '更新任务「旧任务」',
        destructive: false,
        params: {},
        status: 'undone' as const,
        undoPayload: { kind: 'restore_tasks' as const, tasks: [baseTask] },
      },
    ];

    expect(isAiActionUndoable(actions[0]!)).toBe(true);
    expect(isAiActionUndoable(actions[1]!)).toBe(false);
    expect(isAiActionUndoable(actions[3]!)).toBe(false);

    const lifo = getUndoableActionsInReverseOrder(actions);
    expect(lifo.map((a) => a.id)).toEqual(['a3', 'a1']);

    expect(isExplicitUndoCommand('撤回')).toBe(true);
    expect(isExplicitUndoCommand('撤回刚才的操作！')).toBe(true);
    expect(isExplicitUndoCommand('撤销上一步')).toBe(true);
    expect(isExplicitUndoCommand('undo')).toBe(true);
    expect(isExplicitUndoCommand('undo last')).toBe(true);
    expect(isExplicitUndoCommand('明天上午10点开会')).toBe(false);
    expect(isExplicitUndoCommand('撤回今天到期的任务并新建一个')).toBe(false);
  });
});



