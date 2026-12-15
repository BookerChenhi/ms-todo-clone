import { describe, expect, it } from 'vitest';
import {
  applyDueDateMyDayRule,
  mergeTasksLww,
  parseNaturalTaskInput,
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

  it('parses English "tomorrow 2PM" into due date tomorrow and 14:00 reminder', () => {
    const now = new Date(2026, 11, 14, 10, 0, 0);
    const parsed = parseNaturalTaskInput('Submit quarterly report tomorrow 2PM', now);
    expect(parsed.cleanTitle).toBe('Submit quarterly report');
    expect(parsed.dueDate).toBe('2026-12-15');
    expect(parsed.dueHasTime).toBe(true);
    expect(parsed.reminderAt).not.toBeNull();
    const reminderDate = new Date(parsed.reminderAt!);
    expect(reminderDate.getFullYear()).toBe(2026);
    expect(reminderDate.getMonth()).toBe(11);
    expect(reminderDate.getDate()).toBe(15);
    expect(reminderDate.getHours()).toBe(14);
    expect(reminderDate.getMinutes()).toBe(0);
  });

  it('parses Chinese "明天下午3点半" into due date tomorrow and 15:30 reminder', () => {
    const now = new Date(2026, 11, 14, 10, 0, 0);
    const parsed = parseNaturalTaskInput('给客户发报价单 明天下午3点半', now);
    expect(parsed.cleanTitle).toBe('给客户发报价单');
    expect(parsed.dueDate).toBe('2026-12-15');
    const reminderDate = new Date(parsed.reminderAt!);
    expect(reminderDate.getDate()).toBe(15);
    expect(reminderDate.getHours()).toBe(15);
    expect(reminderDate.getMinutes()).toBe(30);
  });

  it('enforces Due Date === Today <-> My Day rule on add, update to today, and move off today', () => {
    const today = '2026-12-14';
    expect(applyDueDateMyDayRule(null, today, null, today)).toBe(today);
    expect(applyDueDateMyDayRule('2026-12-15', today, null, today)).toBe(today);
    expect(applyDueDateMyDayRule(today, '2026-12-15', today, today)).toBeNull();
    expect(applyDueDateMyDayRule(today, null, today, today)).toBeNull();
    expect(applyDueDateMyDayRule(null, '2026-12-15', today, today)).toBe(today);
  });
});
