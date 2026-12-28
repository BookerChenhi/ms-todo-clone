import type { AppleReminderPayload, Task } from './types.js';

/**
 * Maps Apple EventKit priority (1..4 = high) to MS To Do `isImportant`.
 */
export function applePriorityToImportant(priority: number): boolean {
  return priority >= 1 && priority <= 4;
}

/**
 * Maps MS To Do `isImportant` to EventKit priority (1 = high, 0 = none).
 */
export function importantToApplePriority(isImportant: boolean): number {
  return isImportant ? 1 : 0;
}

/**
 * Builds an EventKit-compatible payload from a canonical MS To Do task.
 */
export function taskToAppleReminderPayload(
  task: Task,
  appleCalendarId: string,
): AppleReminderPayload {
  return {
    appleReminderId: task.appleReminderId ?? '',
    appleCalendarId,
    title: task.title,
    notes: task.notes,
    isCompleted: task.isCompleted,
    completedAt: task.completedAt,
    priority: importantToApplePriority(task.isImportant),
    dueDate: task.dueDate,
    dueHasTime: task.dueHasTime,
    updatedAt: task.updatedAt,
    isDeleted: task.deletedAt !== null,
  };
}

/**
 * Applies incoming EventKit reminder fields onto an existing MS To Do task
 * while preserving MS To Do-exclusive fields (myDayDate, steps, recurrence, attachments).
 */
export function mergeAppleReminderIntoTask(
  existing: Task,
  incoming: AppleReminderPayload,
  targetListId: string,
): Task {
  return {
    ...existing,
    listId: targetListId,
    title: incoming.title,
    notes: incoming.notes,
    isCompleted: incoming.isCompleted,
    completedAt: incoming.completedAt,
    isImportant: applePriorityToImportant(incoming.priority),
    dueDate: incoming.dueDate,
    dueHasTime: incoming.dueHasTime,
    appleReminderId: incoming.appleReminderId,
    updatedAt: incoming.updatedAt,
    deletedAt: incoming.isDeleted ? incoming.updatedAt : null,
  };
}
