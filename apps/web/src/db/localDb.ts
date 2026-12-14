import Dexie, { type Table } from 'dexie';
import type { ListGroup, Task, TaskList } from '@todo/shared';

export interface SyncMetaRecord {
  key: string;
  value: string;
}

export class TodoLocalDatabase extends Dexie {
  listGroups!: Table<ListGroup, string>;
  taskLists!: Table<TaskList, string>;
  tasks!: Table<Task, string>;
  meta!: Table<SyncMetaRecord, string>;

  constructor(userId: string) {
    super(`ms-todo-clone-db-${userId}`);
    this.version(1).stores({
      listGroups: 'id, sortOrder, updatedAt',
      taskLists: 'id, groupId, sortOrder, updatedAt',
      tasks: 'id, listId, sortOrder, isCompleted, isImportant, myDayDate, dueDate, updatedAt',
      meta: 'key',
    });
  }
}

const dbCache = new Map<string, TodoLocalDatabase>();

export function getUserDb(userId: string): TodoLocalDatabase {
  let instance = dbCache.get(userId);
  if (!instance) {
    instance = new TodoLocalDatabase(userId);
    dbCache.set(userId, instance);
  }
  return instance;
}

export function defaultTasksListId(userId: string): string {
  return `list-tasks-${userId}`;
}

export async function ensureUserDefaultList(
  db: TodoLocalDatabase,
  userId: string,
): Promise<string> {
  const lists = await db.taskLists.filter((l) => l.deletedAt === null).toArray();
  const existingDefault = lists.find((l) => l.isSystemDefault);
  if (existingDefault) return existingDefault.id;

  const id = defaultTasksListId(userId);
  const now = new Date().toISOString();
  await db.taskLists.put({
    id,
    title: '任务',
    icon: 'home',
    themeColor: '#2564CF',
    groupId: null,
    isSystemDefault: true,
    appleCalendarId: null,
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });
  return id;
}
