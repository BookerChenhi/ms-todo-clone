import type { Task, TaskAttachmentMeta } from './types.js';

export interface TimestampedEntity {
  id: string;
  updatedAt: string;
}

/**
 * Deterministic Last-Write-Wins comparison using ISO-8601 UTC timestamps.
 * Returns true if `incoming` should overwrite `existing`.
 */
export function isIncomingNewer(existingUpdatedAt: string, incomingUpdatedAt: string): boolean {
  const existingMs = Date.parse(existingUpdatedAt);
  const incomingMs = Date.parse(incomingUpdatedAt);
  if (Number.isNaN(existingMs)) return true;
  if (Number.isNaN(incomingMs)) return false;
  return incomingMs > existingMs;
}

/**
 * Merges two versions of a task, preserving the newer version's core fields
 * and union-merging subtasks (steps) and attachment metadata by id using LWW.
 */
export function mergeTasksLww(existing: Task, incoming: Task): Task {
  const winner = isIncomingNewer(existing.updatedAt, incoming.updatedAt) ? incoming : existing;
  const stepMap = new Map<string, Task['steps'][number]>();

  for (const step of existing.steps) {
    stepMap.set(step.id, step);
  }
  for (const step of incoming.steps) {
    const prev = stepMap.get(step.id);
    if (!prev || isIncomingNewer(prev.updatedAt, step.updatedAt)) {
      stepMap.set(step.id, step);
    }
  }

  const mergedSteps = Array.from(stepMap.values()).sort((a, b) => a.sortOrder - b.sortOrder);

  const attMap = new Map<string, TaskAttachmentMeta>();
  for (const att of existing.attachments ?? []) {
    attMap.set(att.id, att);
  }
  for (const att of incoming.attachments ?? []) {
    const prev = attMap.get(att.id);
    if (!prev || isIncomingNewer(prev.updatedAt, att.updatedAt)) {
      attMap.set(att.id, att);
    }
  }
  const mergedAttachments = Array.from(attMap.values()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );

  return {
    ...winner,
    appleReminderId: winner.appleReminderId ?? existing.appleReminderId ?? incoming.appleReminderId,
    steps: mergedSteps,
    attachments: mergedAttachments,
  };
}

export function getLocalTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Enforces the automatic Due Date <-> "My Day" rule:
 * - Whenever a task's due date is set to today (on creation or update), add it to "My Day".
 * - Whenever a task whose due date WAS today is changed to any non-today date (or cleared),
 *   remove it from "My Day".
 * - Otherwise preserve the task's current `myDayDate`.
 */
export function applyDueDateMyDayRule(
  prevDueDate: string | null,
  nextDueDate: string | null,
  currentMyDayDate: string | null,
  today: string = getLocalTodayIsoDate(),
): string | null {
  if (nextDueDate === today) {
    return today;
  }
  if (prevDueDate === today && nextDueDate !== today) {
    return null;
  }
  return currentMyDayDate;
}
