import type { Task } from './types.js';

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
 * and union-merging subtasks (steps) by step id using LWW per step.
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

  return {
    ...winner,
    appleReminderId: winner.appleReminderId ?? existing.appleReminderId ?? incoming.appleReminderId,
    steps: mergedSteps,
  };
}

export function getLocalTodayIsoDate(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}
