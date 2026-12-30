export type SmartListKey = 'my-day' | 'important' | 'planned' | 'tasks';

export type RecurrenceFrequency = 'daily' | 'weekdays' | 'weekly' | 'monthly' | 'yearly';

export interface RecurrenceRule {
  frequency: RecurrenceFrequency;
  interval: number;
  daysOfWeek?: number[];
}

export interface ListGroup {
  id: string;
  title: string;
  sortOrder: number;
  isExpanded: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TaskList {
  id: string;
  title: string;
  icon: string;
  themeColor: string;
  groupId: string | null;
  isSystemDefault: boolean;
  /** Optional Apple Reminders Calendar identifier when iCloud bridge is enabled */
  appleCalendarId?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TaskStep {
  id: string;
  taskId: string;
  title: string;
  isCompleted: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface TaskAttachmentMeta {
  id: string;
  taskId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface Task {
  id: string;
  listId: string;
  title: string;
  notes: string;
  isCompleted: boolean;
  completedAt: string | null;
  isImportant: boolean;
  /** Local ISO date YYYY-MM-DD when pinned to "My Day", otherwise null */
  myDayDate: string | null;
  dueDate: string | null;
  dueHasTime: boolean;
  /** ISO-8601 timestamp for push notification reminder */
  reminderAt: string | null;
  recurrence: RecurrenceRule | null;
  steps: TaskStep[];
  attachments?: TaskAttachmentMeta[];
  /** Optional Apple Reminder identifier when iCloud bridge is enabled */
  appleReminderId?: string | null;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface SyncDeltaRequest {
  since: string | null;
  lists: TaskList[];
  groups: ListGroup[];
  tasks: Task[];
}

export interface SyncDeltaResponse {
  serverTime: string;
  lists: TaskList[];
  groups: ListGroup[];
  tasks: Task[];
  attachments?: TaskAttachmentMeta[];
}

export interface AppleReminderListPayload {
  appleCalendarId: string;
  title: string;
  colorHex?: string | null;
}

export interface AppleReminderPayload {
  appleReminderId: string;
  appleCalendarId: string;
  title: string;
  notes: string;
  isCompleted: boolean;
  completedAt: string | null;
  /** EventKit priority: 0 = none, 1..4 = high, 5 = medium, 6..9 = low */
  priority: number;
  dueDate: string | null;
  dueHasTime: boolean;
  updatedAt: string;
  isDeleted?: boolean;
}

export interface BridgeSyncRequest {
  deviceId: string;
  lastSyncedAt: string | null;
  lists: AppleReminderListPayload[];
  reminders: AppleReminderPayload[];
}

export interface BridgeSyncAction {
  action: 'upsert_reminder' | 'delete_reminder';
  taskId: string;
  listId?: string;
  appleReminderId?: string | null;
  appleCalendarId?: string | null;
  payload?: AppleReminderPayload & { listTitle?: string };
}

export interface BridgeSyncResponse {
  serverTime: string;
  actions: BridgeSyncAction[];
  stats: {
    listsImported: number;
    tasksCreated: number;
    tasksUpdated: number;
    actionsDispatched: number;
  };
}

export interface ServerCapabilities {
  deployment: 'cloudflare-workers-d1' | 'self-hosted-node-sqlite' | string;
  maxAttachmentBytes: number;
  features: {
    icloudSync: boolean;
    aiProxy?: boolean;
    aiServerDefault?: boolean;
    tavilyServerDefault?: boolean;
    deepgramServerDefault?: boolean;
  };
}
