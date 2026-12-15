import type { Task } from '@todo/shared';

const NOTIFIED_STORAGE_KEY = 'ms_todo_notified_reminders_v1';

let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  return audioCtx;
}

/**
 * Plays a crisp, pleasant chime inspired by Microsoft To Do's iconic completion ding.
 */
export function playCompletionDing(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, now);
    osc.frequency.exponentialRampToValueAtTime(1318.5, now + 0.09);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.14, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  } catch {
    // Audio playback may be blocked before user gesture
  }
}

export function playReminderChime(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }
    const now = ctx.currentTime;
    [659.25, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      const start = now + idx * 0.14;
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.001, start);
      gain.gain.exponentialRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.25);
    });
  } catch {
    // ignore
  }
}

export function getNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<
  NotificationPermission | 'unsupported'
> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

function loadNotifiedSet(): Set<string> {
  try {
    const raw = localStorage.getItem(NOTIFIED_STORAGE_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw) as string[];
    return new Set(Array.isArray(arr) ? arr.slice(-200) : []);
  } catch {
    return new Set();
  }
}

function saveNotifiedSet(set: Set<string>): void {
  try {
    localStorage.setItem(NOTIFIED_STORAGE_KEY, JSON.stringify(Array.from(set).slice(-200)));
  } catch {
    // ignore
  }
}

export function fireTaskPushNotification(task: Task, onSelectTask?: (taskId: string) => void): void {
  playReminderChime();
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;

  const title = `To Do 提醒：${task.title}`;
  const body = task.notes?.trim()
    ? task.notes.trim().slice(0, 120)
    : task.dueDate
      ? `截止日期：${task.dueDate}`
      : '点击查看任务详情';

  try {
    const notif = new Notification(title, {
      body,
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: `todo-reminder-${task.id}`,
      requireInteraction: true,
    });
    notif.onclick = () => {
      window.focus();
      onSelectTask?.(task.id);
      notif.close();
    };
  } catch {
    // Fallback for environments requiring ServiceWorkerRegistration.showNotification
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.ready.then((reg) =>
        reg.showNotification(title, {
          body,
          icon: '/icon.svg',
          tag: `todo-reminder-${task.id}`,
        }),
      );
    }
  }
}

/**
 * Checks all active tasks and fires Windows/browser push notifications for any due reminders
 * (within a 24h lookback window so missed reminders while PC was asleep still notify once).
 */
export function checkDueReminders(
  tasks: Task[],
  onSelectTask?: (taskId: string) => void,
): Task[] {
  const nowMs = Date.now();
  const lookbackMs = 24 * 60 * 60 * 1000;
  const notified = loadNotifiedSet();
  const triggered: Task[] = [];

  for (const task of tasks) {
    if (task.deletedAt || task.isCompleted || !task.reminderAt) continue;
    const reminderMs = Date.parse(task.reminderAt);
    if (Number.isNaN(reminderMs)) continue;
    if (reminderMs > nowMs || nowMs - reminderMs > lookbackMs) continue;

    const key = `${task.id}::${task.reminderAt}`;
    if (notified.has(key)) continue;

    notified.add(key);
    triggered.push(task);
    fireTaskPushNotification(task, onSelectTask);
  }

  if (triggered.length > 0) {
    saveNotifiedSet(notified);
  }
  return triggered;
}
