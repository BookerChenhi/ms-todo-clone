import Dexie, { type Table } from 'dexie';
import type { ListGroup, Task, TaskList } from '@todo/shared';

export interface SyncMetaRecord {
  key: string;
  value: string;
}

export interface DirtyRecord {
  /** Composite key: "<kind>:<entityId>" */
  key: string;
  kind: 'group' | 'list' | 'task';
  entityId: string;
  markedAt: string;
}

export class TodoLocalDatabase extends Dexie {
  listGroups!: Table<ListGroup, string>;
  taskLists!: Table<TaskList, string>;
  tasks!: Table<Task, string>;
  meta!: Table<SyncMetaRecord, string>;
  dirty!: Table<DirtyRecord, string>;

  constructor(userId: string) {
    super(`ms-todo-clone-db-${userId}`);
    this.version(1).stores({
      listGroups: 'id, sortOrder, updatedAt',
      taskLists: 'id, groupId, sortOrder, updatedAt',
      tasks: 'id, listId, sortOrder, isCompleted, isImportant, myDayDate, dueDate, updatedAt',
      meta: 'key',
    });
    this.version(2).stores({
      listGroups: 'id, sortOrder, updatedAt',
      taskLists: 'id, groupId, sortOrder, updatedAt',
      tasks: 'id, listId, sortOrder, isCompleted, isImportant, myDayDate, dueDate, updatedAt',
      meta: 'key',
      dirty: 'key, kind, markedAt',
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

export const LOCAL_SYNC_EPOCH = 'v7-work-clean';

export async function ensureCleanSyncEpoch(
  db: TodoLocalDatabase,
  userId: string,
): Promise<void> {
  const key = `ms_todo_sync_epoch_${userId}`;
  if (localStorage.getItem(key) === LOCAL_SYNC_EPOCH) {
    return;
  }
  await db.transaction(
    'rw',
    [db.listGroups, db.taskLists, db.tasks, db.meta, db.dirty],
    async () => {
      await db.listGroups.clear();
      await db.taskLists.clear();
      await db.tasks.clear();
      await db.meta.clear();
      await db.dirty.clear();
    },
  );
  localStorage.setItem(key, LOCAL_SYNC_EPOCH);
}

export async function markEntityDirty(
  db: TodoLocalDatabase,
  kind: DirtyRecord['kind'],
  entityId: string,
): Promise<void> {
  await db.dirty.put({
    key: `${kind}:${entityId}`,
    kind,
    entityId,
    markedAt: new Date().toISOString(),
  });
}

export async function markEntitiesDirty(
  db: TodoLocalDatabase,
  entries: Array<{ kind: DirtyRecord['kind']; entityId: string }>,
): Promise<void> {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  await db.dirty.bulkPut(
    entries.map((e) => ({
      key: `${e.kind}:${e.entityId}`,
      kind: e.kind,
      entityId: e.entityId,
      markedAt: now,
    })),
  );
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
    sortOrder: 0,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  });
  return id;
}
