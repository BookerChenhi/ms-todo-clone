import { describe, expect, it } from 'vitest';
import {
  applePriorityToImportant,
  applyDueDateMyDayRule,
  computeNextDueDate,
  extractHashtags,
  formatRecurrenceLabel,
  importantToApplePriority,
  mergeAppleReminderIntoTask,
  mergeTasksLww,
  parseNaturalTaskInput,
  sortTasksByDueTime,
  splitTextWithHashtags,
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
