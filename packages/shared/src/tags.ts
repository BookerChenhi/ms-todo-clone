/**
 * MS To Do style #hashtag parser:
 * A `#tag` is recognized when `#` is at the start of text or preceded by whitespace,
 * and consists of all non-whitespace characters after `#` up to the next whitespace.
 * Examples:
 *   "买牛奶 #购物 明天" -> ["#购物"]
 *   "#work review #Q4" -> ["#work", "#Q4"]
 *   "学习 C# 语言"      -> [] (not preceded by space)
 */

const HASHTAG_REGEX = /(^|\s)(#[^\s#]+)/g;

export interface TextTagSegment {
  text: string;
  isTag: boolean;
  tag?: string;
}

export function normalizeTag(raw: string): string {
  const trimmed = raw.trim();
  const body = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  return `#${body.toLowerCase()}`;
}

export function extractHashtags(text: string): string[] {
  if (!text) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  HASHTAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HASHTAG_REGEX.exec(text)) !== null) {
    const tag = match[2];
    if (!tag || tag.length < 2) continue;
    const norm = normalizeTag(tag);
    if (!seen.has(norm)) {
      seen.add(norm);
      result.push(tag);
    }
  }
  return result;
}

export function extractTaskHashtags(task: { title: string; notes?: string }): string[] {
  const combined = task.notes ? `${task.title}\n${task.notes}` : task.title;
  return extractHashtags(combined);
}

export function taskHasHashtag(
  task: { title: string; notes?: string },
  targetTag: string,
): boolean {
  const targetNorm = normalizeTag(targetTag);
  return extractTaskHashtags(task).some((t) => normalizeTag(t) === targetNorm);
}

export function splitTextWithHashtags(text: string): TextTagSegment[] {
  if (!text) return [];
  const segments: TextTagSegment[] = [];
  let cursor = 0;
  HASHTAG_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = HASHTAG_REGEX.exec(text)) !== null) {
    const leadingSpace = match[1] ?? '';
    const tag = match[2] ?? '';
    const tagStart = match.index + leadingSpace.length;

    if (tagStart > cursor) {
      segments.push({ text: text.slice(cursor, tagStart), isTag: false });
    }
    if (tag) {
      segments.push({ text: tag, isTag: true, tag });
    }
    cursor = tagStart + tag.length;
  }

  if (cursor < text.length) {
    segments.push({ text: text.slice(cursor), isTag: false });
  }
  return segments;
}
