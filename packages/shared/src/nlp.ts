import { getLocalTodayIsoDate } from './sync.js';

export interface ParsedTaskInput {
  cleanTitle: string;
  dueDate: string | null;
  reminderAt: string | null;
  matchedText: string | null;
  dueHasTime: boolean;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return d;
}

function formatYmd(date: Date): string {
  return getLocalTodayIsoDate(date);
}

function nextWeekday(base: Date, targetDow: number, forceNextWeek = false): Date {
  const current = base.getDay();
  let diff = (targetDow - current + 7) % 7;
  if (diff === 0 || forceNextWeek) {
    diff += 7;
  }
  return addDays(base, diff);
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

const EN_MONTHS: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

interface Span {
  start: number;
  end: number;
}

function removeSpans(raw: string, spans: Span[]): string {
  if (spans.length === 0) return raw.trim();
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const s of sorted) {
    if (s.start > cursor) {
      out += raw.slice(cursor, s.start);
    }
    cursor = Math.max(cursor, s.end);
  }
  if (cursor < raw.length) {
    out += raw.slice(cursor);
  }
  return out
    .replace(/\s{2,}/g, ' ')
    .replace(/^[\s,，、\-–—:：]+|[\s,，、\-–—:：]+$/g, '')
    .trim();
}

/**
 * Parses natural-language English and Chinese date/time phrases from a task input string,
 * mirroring Microsoft To Do's Smart Date & Reminder recognition (e.g. "Submit report tomorrow 2PM",
 * "买菜 明天下午3点半", "Call mom Friday 9:30am", "开会 2026-12-20 14:00").
 */
export function parseNaturalTaskInput(rawInput: string, now: Date = new Date()): ParsedTaskInput {
  const input = rawInput.trim();
  if (!input) {
    return { cleanTitle: '', dueDate: null, reminderAt: null, matchedText: null, dueHasTime: false };
  }

  let parsedDate: Date | null = null;
  let parsedHour: number | null = null;
  let parsedMinute = 0;
  const spans: Span[] = [];

  // 1. Detect date expressions (longest/most-specific first)
  const dateMatchers: Array<{ regex: RegExp; resolve: (m: RegExpExecArray) => Date | null }> = [
    // ISO YYYY-MM-DD or YYYY/MM/DD
    {
      regex: /\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b/i,
      resolve: (m) => {
        const y = Number(m[1]);
        const mo = Number(m[2]) - 1;
        const d = Number(m[3]);
        if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
        return new Date(y, mo, d);
      },
    },
    // Chinese: 12月20日 / 12月20号
    {
      regex: /(\d{1,2})月(\d{1,2})[日号]/,
      resolve: (m) => {
        const mo = Number(m[1]) - 1;
        const d = Number(m[2]);
        if (mo < 0 || mo > 11 || d < 1 || d > 31) return null;
        let cand = new Date(now.getFullYear(), mo, d);
        if (cand < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
          cand = new Date(now.getFullYear() + 1, mo, d);
        }
        return cand;
      },
    },
    // English: Dec 20 / December 20
    {
      regex: /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i,
      resolve: (m) => {
        const mo = EN_MONTHS[(m[1] ?? '').toLowerCase()];
        const d = Number(m[2]);
        if (mo === undefined || d < 1 || d > 31) return null;
        let cand = new Date(now.getFullYear(), mo, d);
        if (cand < new Date(now.getFullYear(), now.getMonth(), now.getDate())) {
          cand = new Date(now.getFullYear() + 1, mo, d);
        }
        return cand;
      },
    },
    // Chinese relative days & weekdays
    {
      regex: /(大后天|后天|明天|明日|今天|今日)/,
      resolve: (m) => {
        const word = m[1];
        if (word === '今天' || word === '今日') return addDays(now, 0);
        if (word === '明天' || word === '明日') return addDays(now, 1);
        if (word === '后天') return addDays(now, 2);
        return addDays(now, 3);
      },
    },
    {
      regex: /(下)?(?:周|星期)([一二三四五六日天])/,
      resolve: (m) => {
        const isNext = Boolean(m[1]);
        const dow = ZH_WEEKDAYS[m[2] ?? ''];
        if (dow === undefined) return null;
        return nextWeekday(now, dow, isNext);
      },
    },
    {
      regex: /下周/,
      resolve: () => addDays(now, 7),
    },
    // English relative days & weekdays
    {
      regex: /\b(?:on\s+)?(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\b/i,
      resolve: (m) => {
        const isNext = Boolean(m[1]);
        const dow = EN_WEEKDAYS[(m[2] ?? '').toLowerCase()];
        if (dow === undefined) return null;
        return nextWeekday(now, dow, isNext);
      },
    },
    {
      regex: /\b(today|tomorrow|tmr|next\s+week)\b/i,
      resolve: (m) => {
        const w = (m[1] ?? '').toLowerCase().replace(/\s+/g, ' ');
        if (w === 'today') return addDays(now, 0);
        if (w === 'tomorrow' || w === 'tmr') return addDays(now, 1);
        return addDays(now, 7);
      },
    },
  ];

  for (const matcher of dateMatchers) {
    const m = matcher.regex.exec(input);
    if (m) {
      const candidate = matcher.resolve(m);
      if (candidate) {
        parsedDate = candidate;
        spans.push({ start: m.index, end: m.index + m[0].length });
        break;
      }
    }
  }

  // 2. Detect time expressions
  const timeMatchers: Array<{
    regex: RegExp;
    resolve: (m: RegExpExecArray) => { hour: number; minute: number } | null;
  }> = [
    // English 12-hour: "at 2PM", "2:30 pm", "9am"
    {
      regex: /\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i,
      resolve: (m) => {
        let hour = Number(m[1]);
        const minute = m[2] ? Number(m[2]) : 0;
        const meridiem = (m[3] ?? '').toLowerCase();
        if (hour < 1 || hour > 12 || minute > 59) return null;
        if (meridiem === 'pm' && hour !== 12) hour += 12;
        if (meridiem === 'am' && hour === 12) hour = 0;
        return { hour, minute };
      },
    },
    // Chinese period + hour: "下午2点半", "晚上8点30分", "上午9点", "中午12点"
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

  for (const matcher of timeMatchers) {
    const m = matcher.regex.exec(input);
    if (m) {
      const t = matcher.resolve(m);
      if (t) {
        parsedHour = t.hour;
        parsedMinute = t.minute;
        spans.push({ start: m.index, end: m.index + m[0].length });
        break;
      }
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

  // If only a time was mentioned (e.g. "2PM" or "下午3点"), default to today (or tomorrow if already passed)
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
  let reminderAt: string | null = null;
  if (resolvedDate && parsedHour !== null) {
    const reminderDate = new Date(
      resolvedDate.getFullYear(),
      resolvedDate.getMonth(),
      resolvedDate.getDate(),
      parsedHour,
      parsedMinute,
      0,
      0,
    );
    reminderAt = reminderDate.toISOString();
  }

  const matchedParts = [...spans]
    .sort((a, b) => a.start - b.start)
    .map((s) => input.slice(s.start, s.end).trim())
    .filter(Boolean);

  const stripped = removeSpans(input, spans);
  const cleanTitle = stripped || input;

  return {
    cleanTitle,
    dueDate,
    reminderAt,
    matchedText: matchedParts.join(' '),
    dueHasTime: parsedHour !== null,
  };
}
