import { getLocalTodayIsoDate } from './sync.js';

export interface ParsedTaskInput {
  /** Always preserves the user's original input text untouched */
  cleanTitle: string;
  dueDate: string | null;
  reminderAt: string | null;
  matchedText: string | null;
  dueHasTime: boolean;
}

const DEFAULT_DATE_ONLY_HOUR = 17;
const DEFAULT_DATE_ONLY_MINUTE = 15;

function addDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

function formatYmd(date: Date): string {
  return getLocalTodayIsoDate(date);
}

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

/**
 * Resolves upcoming weekday (Mon=1..Sat=6, Sun=0).
 * - forceNextWeek=false: nearest upcoming target weekday (if today is same weekday, +7 days).
 * - forceNextWeek=true: target weekday inside NEXT calendar week (Monday-based).
 */
function resolveWeekday(base: Date, targetDow: number, forceNextWeek = false): Date {
  const current = base.getDay();
  if (forceNextWeek) {
    const currentMonIndex = current === 0 ? 6 : current - 1; // Mon=0..Sun=6
    const targetMonIndex = targetDow === 0 ? 6 : targetDow - 1;
    const daysToNextMonday = 7 - currentMonIndex;
    return addDays(base, daysToNextMonday + targetMonIndex);
  }
  let diff = (targetDow - current + 7) % 7;
  if (diff === 0) {
    diff = 7;
  }
  return addDays(base, diff);
}

function resolveMonthDay(now: Date, month1Based: number, day: number): Date | null {
  if (month1Based < 1 || month1Based > 12 || day < 1 || day > 31) return null;
  const year = now.getFullYear();
  const cand = new Date(year, month1Based - 1, day);
  // Guard invalid dates like 2/30 or 4/31
  if (cand.getMonth() !== month1Based - 1 || cand.getDate() !== day) return null;
  if (cand < startOfDay(now)) {
    const nextYearCand = new Date(year + 1, month1Based - 1, day);
    if (nextYearCand.getMonth() !== month1Based - 1 || nextYearCand.getDate() !== day) {
      return null;
    }
    return nextYearCand;
  }
  return cand;
}

const EN_WEEKDAYS: Record<string, number> = {
  sun: 0,
  sunday: 0,
  mon: 1,
  monday: 1,
  tue: 2,
  tues: 2,
  tuesday: 2,
  wed: 3,
  wednesday: 3,
  thu: 4,
  thur: 4,
  thurs: 4,
  thursday: 4,
  fri: 5,
  friday: 5,
  sat: 6,
  saturday: 6,
};

const ZH_WEEKDAYS: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};

const ZH_SMALL_NUM: Record<string, number> = {
  半: 0.5,
  一: 1,
  二: 2,
  两: 2,
  兩: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
  十: 10,
};

const EN_MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function parseZhOrArabicNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) ? val : null;
  }
  if (trimmed in ZH_SMALL_NUM) {
    return ZH_SMALL_NUM[trimmed] ?? null;
  }
  return null;
}

/**
 * Parses natural-language English and Chinese date/time phrases from a task input string.
 *
 * Confirmed rules:
 * - Always preserves original text untouched in `cleanTitle`.
 * - Supports relative days (`5天后`, `三天后`, `in 5 days`), numeric dates (`12/17`, `12-17`, `12.17`,
 *   `2026-12-17`, `2026/12/17`, `2026.12.17`, `2026年12月17日`), Chinese/English month-day & weekdays.
 * - Supports relative durations (`30分钟后`, `半小时后`, `2小时后`, `in 30 minutes`, `in 2 hours`).
 * - Supports 12h/24h times including `16PM`/`13PM`/`17PM`, `2PM`, `14:00`, `下午3点半`.
 * - Supports colloquial Chinese time-of-day defaults:
 *     早上/上午/今早/明早 -> 09:00, 中午/今午/明午 -> 13:00, 下午/傍晚 -> 17:00, 晚上/今晚/明晚 -> 20:00.
 * - Date-only recognition (no explicit time) defaults reminder to 17:15 on that date.
 */
export function parseNaturalTaskInput(rawInput: string, now: Date = new Date()): ParsedTaskInput {
  const input = rawInput.trim();
  if (!input) {
    return { cleanTitle: '', dueDate: null, reminderAt: null, matchedText: null, dueHasTime: false };
  }

  // 0. Relative duration (minutes / hours from now): e.g. "30分钟后", "半小时后", "2小时后", "in 45 mins"
  const relativeDurationPatterns: Array<{
    regex: RegExp;
    resolveMs: (m: RegExpExecArray) => number | null;
  }> = [
    {
      regex: /(半|\d+(?:\.\d+)?|[一二两兩三四五六七八九十])\s*个?\s*(小时|小時|钟头|鐘頭|分钟|分鐘|分)\s*(?:后|後|以后|以後|之后|之後)/,
      resolveMs: (m) => {
        const amount = parseZhOrArabicNumber(m[1] ?? '');
        const unit = m[2] ?? '';
        if (amount === null || amount <= 0) return null;
        if (unit.startsWith('小') || unit.startsWith('钟') || unit.startsWith('鐘')) {
          return Math.round(amount * 60 * 60 * 1000);
        }
        return Math.round(amount * 60 * 1000);
      },
    },
    {
      regex: /\b(?:in\s+)?(\d+(?:\.\d+)?)\s*(hours?|hrs?|h|minutes?|mins?|m)\s*(?:later|from\s+now)?\b/i,
      resolveMs: (m) => {
        const full = m[0] ?? '';
        // Require either leading "in " or trailing "later"/"from now" so bare "2h" doesn't over-trigger
        if (!/^in\s+/i.test(full) && !/(?:later|from\s+now)$/i.test(full)) {
          return null;
        }
        const amount = Number(m[1]);
        const unit = (m[2] ?? '').toLowerCase();
        if (!Number.isFinite(amount) || amount <= 0) return null;
        if (unit.startsWith('h')) return Math.round(amount * 60 * 60 * 1000);
        return Math.round(amount * 60 * 1000);
      },
    },
  ];

  for (const matcher of relativeDurationPatterns) {
    const m = matcher.regex.exec(input);
    if (m) {
      const deltaMs = matcher.resolveMs(m);
      if (deltaMs !== null) {
        const target = new Date(now.getTime() + deltaMs);
        target.setSeconds(0, 0);
        return {
          cleanTitle: input,
          dueDate: formatYmd(target),
          reminderAt: target.toISOString(),
          matchedText: m[0].trim(),
          dueHasTime: true,
        };
      }
    }
  }

  let parsedDate: Date | null = null;
  let parsedHour: number | null = null;
  let parsedMinute = 0;
  let explicitTimeMatched = false;
  const matchedTokens: string[] = [];

  // 1. Detect date expressions (most specific first)
  const dateMatchers: Array<{
    regex: RegExp;
    resolve: (m: RegExpExecArray) => { date: Date; defaultHour?: number; defaultMinute?: number } | null;
  }> = [
    // Chinese full date: 2026年12月17日 / 2026年12月17号 / 2026年12月17
    {
      regex: /(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?/,
      resolve: (m) => {
        const y = Number(m[1]);
        const mo = Number(m[2]) - 1;
        const d = Number(m[3]);
        const cand = new Date(y, mo, d);
        if (cand.getFullYear() !== y || cand.getMonth() !== mo || cand.getDate() !== d) return null;
        return { date: cand };
      },
    },
    // ISO / dotted full date: 2026-12-17, 2026/12/17, 2026.12.17
    {
      regex: /(?<![\d./-])(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?![\d./-])/,
      resolve: (m) => {
        const y = Number(m[1]);
        const mo = Number(m[2]) - 1;
        const d = Number(m[3]);
        const cand = new Date(y, mo, d);
        if (cand.getFullYear() !== y || cand.getMonth() !== mo || cand.getDate() !== d) return null;
        return { date: cand };
      },
    },
    // Relative days (Chinese): "5天后", "三天后", "10天以后"
    {
      regex: /(\d+|[一二两兩三四五六七八九十])\s*天\s*(?:后|後|以后|以後|之后|之後)/,
      resolve: (m) => {
        const days = parseZhOrArabicNumber(m[1] ?? '');
        if (days === null || days < 0 || days > 3650) return null;
        return { date: addDays(now, Math.round(days)) };
      },
    },
    // Relative days (English): "in 5 days", "5 days later"
    {
      regex: /\b(?:in\s+(\d+)\s+days?|(\d+)\s+days?\s+(?:later|from\s+now))\b/i,
      resolve: (m) => {
        const days = Number(m[1] ?? m[2]);
        if (!Number.isFinite(days) || days < 0 || days > 3650) return null;
        return { date: addDays(now, days) };
      },
    },
    // Chinese month-day: 12月17日 / 12月17号 / 12月17
    {
      regex: /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号號]?/,
      resolve: (m) => {
        const d = resolveMonthDay(now, Number(m[1]), Number(m[2]));
        return d ? { date: d } : null;
      },
    },
    // Numeric month/day: 12/17, 12-17, 12.17 (guarded against v1.2.3, 2026/12/17, decimals)
    {
      regex: /(?<![A-Za-z0-9./-])(\d{1,2})([/.-])(\d{1,2})(?![A-Za-z0-9./-])/,
      resolve: (m) => {
        const d = resolveMonthDay(now, Number(m[1]), Number(m[3]));
        return d ? { date: d } : null;
      },
    },
    // English month-day: Dec 17 / December 17th
    {
      regex: /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i,
      resolve: (m) => {
        const mo = EN_MONTHS[(m[1] ?? '').toLowerCase()];
        if (!mo) return null;
        const d = resolveMonthDay(now, mo, Number(m[2]));
        return d ? { date: d } : null;
      },
    },
    // Chinese combined relative day + period: 今早/明早/今午/明午/今晚/明晚
    {
      regex: /(今早|明早|今午|明午|今晚|明晚)/,
      resolve: (m) => {
        const w = m[1];
        if (w === '今早') return { date: addDays(now, 0), defaultHour: 9, defaultMinute: 0 };
        if (w === '明早') return { date: addDays(now, 1), defaultHour: 9, defaultMinute: 0 };
        if (w === '今午') return { date: addDays(now, 0), defaultHour: 13, defaultMinute: 0 };
        if (w === '明午') return { date: addDays(now, 1), defaultHour: 13, defaultMinute: 0 };
        if (w === '今晚') return { date: addDays(now, 0), defaultHour: 20, defaultMinute: 0 };
        return { date: addDays(now, 1), defaultHour: 20, defaultMinute: 0 };
      },
    },
    // Chinese relative days
    {
      regex: /(大后天|大後天|后天|後天|明天|明日|今天|今日)/,
      resolve: (m) => {
        const word = m[1];
        if (word === '今天' || word === '今日') return { date: addDays(now, 0) };
        if (word === '明天' || word === '明日') return { date: addDays(now, 1) };
        if (word === '后天' || word === '後天') return { date: addDays(now, 2) };
        return { date: addDays(now, 3) };
      },
    },
    // Chinese weekdays: 周一..周日, 星期一..星期日, 下周一..下周日
    {
      regex: /(下)?(?:周|週|星期)([一二三四五六日天])/,
      resolve: (m) => {
        const isNext = Boolean(m[1]);
        const dow = ZH_WEEKDAYS[m[2] ?? ''];
        if (dow === undefined) return null;
        return { date: resolveWeekday(now, dow, isNext) };
      },
    },
    {
      regex: /下(?:周|週|星期)/,
      resolve: () => ({ date: addDays(now, 7) }),
    },
    // English weekdays
    {
      regex: /\b(?:on\s+)?(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/i,
      resolve: (m) => {
        const isNext = Boolean(m[1]);
        const dow = EN_WEEKDAYS[(m[2] ?? '').toLowerCase()];
        if (dow === undefined) return null;
        return { date: resolveWeekday(now, dow, isNext) };
      },
    },
    // English relative days
    {
      regex: /\b(today|tomorrow|tmr|next\s+week)\b/i,
      resolve: (m) => {
        const w = (m[1] ?? '').toLowerCase().replace(/\s+/g, ' ');
        if (w === 'today') return { date: addDays(now, 0) };
        if (w === 'tomorrow' || w === 'tmr') return { date: addDays(now, 1) };
        return { date: addDays(now, 7) };
      },
    },
  ];

  for (const matcher of dateMatchers) {
    const m = matcher.regex.exec(input);
    if (m) {
      const resolved = matcher.resolve(m);
      if (resolved) {
        parsedDate = resolved.date;
        if (resolved.defaultHour !== undefined) {
          parsedHour = resolved.defaultHour;
          parsedMinute = resolved.defaultMinute ?? 0;
        }
        matchedTokens.push(m[0].trim());
        break;
      }
    }
  }

  // 2. Detect explicit time expressions (supports 2PM, 16PM, 13:30PM, 14:00, 下午2点半)
  const explicitTimeMatchers: Array<{
    regex: RegExp;
    resolve: (m: RegExpExecArray) => { hour: number; minute: number } | null;
  }> = [
    // English/mixed AM/PM including 24-hour forms like "16PM", "13PM", "17:30PM"
    {
      regex: /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i,
      resolve: (m) => {
        let hour = Number(m[1]);
        const minute = m[2] ? Number(m[2]) : 0;
        const meridiem = (m[3] ?? '').toLowerCase();
        if (hour < 0 || hour > 23 || minute > 59) return null;
        if (hour <= 12) {
          if (meridiem === 'pm' && hour < 12) hour += 12;
          if (meridiem === 'am' && hour === 12) hour = 0;
        }
        // For 13..23 with PM/AM (e.g. "16PM", "13PM", "17PM"), preserve 24-hour value directly
        return { hour, minute };
      },
    },
    // Chinese period + explicit hour: "下午2点半", "晚上8点30分", "上午9点", "14点"
    {
      regex: /(凌晨|早上|上午|中午|下午|傍晚|晚上)?\s*(\d{1,2})\s*[点時时](?:(半)|(\d{1,2})\s*分?)?/,
      resolve: (m) => {
        const period = m[1] ?? '';
        let hour = Number(m[2]);
        const minute = m[3] === '半' ? 30 : m[4] ? Number(m[4]) : 0;
        if (hour > 23 || minute > 59) return null;
        if ((period === '下午' || period === '傍晚' || period === '晚上') && hour < 12) {
          hour += 12;
        } else if (period === '中午' && hour < 11) {
          hour += 12;
        } else if (period === '凌晨' && hour === 12) {
          hour = 0;
        }
        return { hour, minute };
      },
    },
    // 24-hour clock: "at 14:30", "14:00", "09:15"
    {
      regex: /\b(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)\b/i,
      resolve: (m) => ({
        hour: Number(m[1]),
        minute: Number(m[2]),
      }),
    },
  ];

  for (const matcher of explicitTimeMatchers) {
    const m = matcher.regex.exec(input);
    if (m) {
      const t = matcher.resolve(m);
      if (t) {
        parsedHour = t.hour;
        parsedMinute = t.minute;
        explicitTimeMatched = true;
        matchedTokens.push(m[0].trim());
        break;
      }
    }
  }

  // 3. If no explicit clock time matched, check colloquial Chinese time-of-day periods:
  //    早上/上午 -> 09:00, 中午 -> 13:00, 下午/傍晚 -> 17:00, 晚上/晚间 -> 20:00
  if (!explicitTimeMatched && parsedHour === null) {
    const periodMatch = /(早上|上午|中午|下午|傍晚|晚上|晚间)/.exec(input);
    if (periodMatch) {
      const p = periodMatch[1];
      if (p === '早上' || p === '上午') {
        parsedHour = 9;
        parsedMinute = 0;
      } else if (p === '中午') {
        parsedHour = 13;
        parsedMinute = 0;
      } else if (p === '下午' || p === '傍晚') {
        parsedHour = 17;
        parsedMinute = 0;
      } else if (p === '晚上' || p === '晚间') {
        parsedHour = 20;
        parsedMinute = 0;
      }
      matchedTokens.push(periodMatch[0]);
    }
  }

  if (!parsedDate && parsedHour === null) {
    return {
      cleanTitle: input,
      dueDate: null,
      reminderAt: null,
      matchedText: null,
      dueHasTime: false,
    };
  }

  // If only time/period was given (no date), default to today (or tomorrow if that time already passed)
  let resolvedDate = parsedDate;
  if (!resolvedDate && parsedHour !== null) {
    const todayCandidate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      parsedHour,
      parsedMinute,
      0,
      0,
    );
    resolvedDate = todayCandidate > now ? addDays(now, 0) : addDays(now, 1);
  }

  const dueDate = resolvedDate ? formatYmd(resolvedDate) : null;

  // Rule 4: If only a date was recognized without explicit time/period, default reminder to 17:15
  const finalHour = parsedHour !== null ? parsedHour : DEFAULT_DATE_ONLY_HOUR;
  const finalMinute = parsedHour !== null ? parsedMinute : DEFAULT_DATE_ONLY_MINUTE;
  const dueHasTime = parsedHour !== null;

  let reminderAt: string | null = null;
  if (resolvedDate) {
    const reminderDate = new Date(
      resolvedDate.getFullYear(),
      resolvedDate.getMonth(),
      resolvedDate.getDate(),
      finalHour,
      finalMinute,
      0,
      0,
    );
    reminderAt = reminderDate.toISOString();
  }

  return {
    // User rule: always keep original text untouched
    cleanTitle: input,
    dueDate,
    reminderAt,
    matchedText: matchedTokens.join(' '),
    dueHasTime,
  };
}
