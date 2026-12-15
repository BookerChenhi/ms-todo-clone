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
