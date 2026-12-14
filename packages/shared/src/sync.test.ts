import { describe, expect, it } from 'vitest';
import {
  applePriorityToImportant,
  importantToApplePriority,
  mergeAppleReminderIntoTask,
  mergeTasksLww,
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
  appleReminderId: 'EK-123',
  sortOrder: 0,
  createdAt: '2026-12-14T01:00:00.000Z',
  updatedAt: '2026-12-14T01:00:00.000Z',
  deletedAt: null,
};

describe('@todo/shared sync & mapping', () => {
  it('maps Apple EventKit priority to MS To Do importance', () => {
    expect(applePriorityToImportant(0)).toBe(false);
    expect(applePriorityToImportant(1)).toBe(true);
    expect(applePriorityToImportant(4)).toBe(true);
    expect(applePriorityToImportant(5)).toBe(false);
    expect(importantToApplePriority(true)).toBe(1);
    expect(importantToApplePriority(false)).toBe(0);
  });

  it('preserves MS To Do exclusive fields when merging an Apple Reminder update', () => {
    const merged = mergeAppleReminderIntoTask(
      baseTask,
      {
        appleReminderId: 'EK-123',
        appleCalendarId: 'CAL-1',
        title: 'Buy oat milk',
        notes: 'Barista edition',
        isCompleted: true,
        completedAt: '2026-12-14T02:00:00.000Z',
        priority: 1,
        dueDate: '2026-12-15',
        dueHasTime: false,
        updatedAt: '2026-12-14T02:00:00.000Z',
      },
      'list-tasks',
    );

    expect(merged.title).toBe('Buy oat milk');
    expect(merged.isCompleted).toBe(true);
    expect(merged.isImportant).toBe(true);
    // Preserved MS To Do exclusive fields
    expect(merged.myDayDate).toBe('2026-12-14');
    expect(merged.steps).toHaveLength(1);
  });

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
});
