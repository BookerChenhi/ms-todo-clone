import type { RecurrenceRule } from './types.js';
import { getLocalTodayIsoDate } from './sync.js';

function parseYmdLocal(ymd: string): Date | null {
  const m = ymd.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) {
    return null;
  }
  return d;
}

function addMonthsClamped(base: Date, months: number): Date {
  const targetYear = base.getFullYear();
  const targetMonthIndex = base.getMonth() + months;
  const probe = new Date(targetYear, targetMonthIndex, 1, 12, 0, 0, 0);
  const lastDay = new Date(probe.getFullYear(), probe.getMonth() + 1, 0).getDate();
  const clampedDay = Math.min(base.getDate(), lastDay);
  return new Date(probe.getFullYear(), probe.getMonth(), clampedDay, 12, 0, 0, 0);
}

/**
 * Computes the next YYYY-MM-DD due date for a recurring task (MS To Do semantics).
 */
export function computeNextDueDate(
  currentDueDate: string | null,
  rule: RecurrenceRule,
  referenceToday = getLocalTodayIsoDate(),
): string {
  const base =
    (currentDueDate ? parseYmdLocal(currentDueDate) : null) ??
    parseYmdLocal(referenceToday) ??
    new Date();
  const interval = Math.max(1, Math.floor(rule.interval || 1));

  if (rule.frequency === 'daily') {
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + interval, 12, 0, 0);
    return getLocalTodayIsoDate(next);
  }

  if (rule.frequency === 'weekdays') {
    const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, 12, 0, 0);
    while (next.getDay() === 0 || next.getDay() === 6) {
      next.setDate(next.getDate() + 1);
    }
    return getLocalTodayIsoDate(next);
  }

  if (rule.frequency === 'weekly') {
    const days = Array.from(
      new Set((rule.daysOfWeek ?? []).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
    ).sort((a, b) => a - b);

    if (days.length > 0) {
      const curDow = base.getDay();
      const laterSameWeek = days.find((d) => d > curDow);
      if (laterSameWeek !== undefined) {
        const diff = laterSameWeek - curDow;
        const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diff, 12, 0, 0);
        return getLocalTodayIsoDate(next);
      }
      // Jump `interval` weeks ahead to the first selected day of that week
      const firstDow = days[0]!;
      const daysToNextWeekStart = 7 - curDow;
      const diff = daysToNextWeekStart + (interval - 1) * 7 + firstDow;
      const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diff, 12, 0, 0);
      return getLocalTodayIsoDate(next);
    }

    const next = new Date(
      base.getFullYear(),
      base.getMonth(),
      base.getDate() + 7 * interval,
      12,
      0,
      0,
    );
    return getLocalTodayIsoDate(next);
  }

  if (rule.frequency === 'monthly') {
    return getLocalTodayIsoDate(addMonthsClamped(base, interval));
  }

  // yearly
  return getLocalTodayIsoDate(addMonthsClamped(base, 12 * interval));
}

/**
 * Shifts an existing reminder timestamp onto `nextDueDate` while keeping the same local HH:MM.
 */
export function computeNextReminderAt(
  currentReminderAt: string | null,
  nextDueDate: string,
): string | null {
  if (!currentReminderAt) return null;
  const prev = new Date(currentReminderAt);
  const nextDate = parseYmdLocal(nextDueDate);
  if (Number.isNaN(prev.getTime()) || !nextDate) return null;
  const shifted = new Date(
    nextDate.getFullYear(),
    nextDate.getMonth(),
    nextDate.getDate(),
    prev.getHours(),
    prev.getMinutes(),
    0,
    0,
  );
  return shifted.toISOString();
}

const WEEKDAY_LABELS_ZH = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const WEEKDAY_LABELS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function formatRecurrenceLabel(rule: RecurrenceRule, lang: 'zh' | 'en' = 'zh'): string {
  const interval = Math.max(1, Math.floor(rule.interval || 1));
  if (lang === 'en') {
    if (rule.frequency === 'weekdays') return 'Weekdays';
    if (rule.frequency === 'daily') return interval === 1 ? 'Daily' : `Every ${interval} days`;
    if (rule.frequency === 'weekly') {
      const days = (rule.daysOfWeek ?? [])
        .filter((d) => d >= 0 && d <= 6)
        .sort((a, b) => a - b)
        .map((d) => WEEKDAY_LABELS_EN[d]);
      const base = interval === 1 ? 'Weekly' : `Every ${interval} weeks`;
      return days.length > 0 ? `${base} (${days.join(', ')})` : base;
    }
    if (rule.frequency === 'monthly') {
      return interval === 1 ? 'Monthly' : `Every ${interval} months`;
    }
    return interval === 1 ? 'Yearly' : `Every ${interval} years`;
  }

  if (rule.frequency === 'weekdays') return '工作日';
  if (rule.frequency === 'daily') return interval === 1 ? '每天' : `每 ${interval} 天`;
  if (rule.frequency === 'weekly') {
    const days = (rule.daysOfWeek ?? [])
      .filter((d) => d >= 0 && d <= 6)
      .sort((a, b) => a - b)
      .map((d) => WEEKDAY_LABELS_ZH[d]);
    const base = interval === 1 ? '每周' : `每 ${interval} 周`;
    return days.length > 0 ? `${base}（${days.join('、')}）` : base;
  }
  if (rule.frequency === 'monthly') return interval === 1 ? '每月' : `每 ${interval} 个月`;
  return interval === 1 ? '每年' : `每 ${interval} 年`;
}
