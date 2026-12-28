import type { Task } from './types.js';

function formatLocalYmd(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseYmdEndOfDayMs(ymd: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day, 23, 59, 59, 999);
  const ms = dt.getTime();
  return Number.isFinite(ms) ? ms : null;
}

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Computes a sortable local epoch timestamp (ms) representing a task's effective due time.
 * - Tasks with a `dueDate` and same-day `reminderAt` use the exact reminder time (e.g., 09:00 before 14:00).
 * - Tasks with only `dueDate` (or a reminder on a different day) sort by that date's end-of-day (23:59:59.999),
 *   so same-day timed tasks appear before same-day all-day tasks, and earlier dates always precede later dates.
 * - Tasks with only `reminderAt` (no `dueDate`) sort by their reminder timestamp.
 * - Tasks without any due date or reminder return `Infinity` so they appear after dated tasks.
 */
export function getTaskDueTimestamp(task: Pick<Task, 'dueDate' | 'reminderAt'>): number {
  const remMs = parseIsoMs(task.reminderAt);

  if (task.dueDate) {
    const endOfDayMs = parseYmdEndOfDayMs(task.dueDate);
    if (endOfDayMs !== null) {
      if (remMs !== null && formatLocalYmd(new Date(remMs)) === task.dueDate.trim()) {
        return remMs;
      }
      return endOfDayMs;
    }
  }

  if (remMs !== null) {
    return remMs;
  }

  return Number.POSITIVE_INFINITY;
}

/**
 * Comparator that automatically orders tasks by due time from earliest to latest,
 * placing tasks without a due time after tasks with one, and using `sortOrder` / `createdAt` as tie-breakers.
 */
export function compareTasksByDueTime(a: Task, b: Task): number {
  const aDue = getTaskDueTimestamp(a);
  const bDue = getTaskDueTimestamp(b);
  if (aDue !== bDue) {
    return aDue - bDue;
  }

  const aRem = parseIsoMs(a.reminderAt) ?? Number.POSITIVE_INFINITY;
  const bRem = parseIsoMs(b.reminderAt) ?? Number.POSITIVE_INFINITY;
  if (aRem !== bRem) {
    return aRem - bRem;
  }

  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }

  return a.createdAt.localeCompare(b.createdAt);
}

/**
 * Returns a new task array sorted automatically by due time from earliest to latest.
 */
export function sortTasksByDueTime(tasks: readonly Task[]): Task[] {
  return [...tasks].sort(compareTasksByDueTime);
}
