import Dexie, { type Table } from 'dexie';
import { getLocalTodayIsoDate, type ListGroup, type Task, type TaskList } from '@todo/shared';

export interface SyncMetaRecord {
  key: string;
  value: string;
}

class TodoLocalDatabase extends Dexie {
  listGroups!: Table<ListGroup, string>;
  taskLists!: Table<TaskList, string>;
  tasks!: Table<Task, string>;
  meta!: Table<SyncMetaRecord, string>;

  constructor() {
    super('ms-todo-clone-db');
    this.version(1).stores({
      listGroups: 'id, sortOrder, updatedAt',
      taskLists: 'id, groupId, sortOrder, updatedAt',
      tasks: 'id, listId, isCompleted, isImportant, myDayDate, dueDate, updatedAt',
      meta: 'key',
    });
    this.version(2).stores({
      listGroups: 'id, sortOrder, updatedAt',
      taskLists: 'id, groupId, sortOrder, updatedAt',
      tasks: 'id, listId, sortOrder, isCompleted, isImportant, myDayDate, dueDate, updatedAt',
      meta: 'key',
    });
  }
}

export const localDb = new TodoLocalDatabase();

export const DEFAULT_TASKS_LIST_ID = 'list-tasks';

export async function ensureSeedData(): Promise<void> {
  const existingDefault = await localDb.taskLists.get(DEFAULT_TASKS_LIST_ID);
  if (existingDefault) return;

  const now = new Date().toISOString();
  const today = getLocalTodayIsoDate();

  await localDb.taskLists.put({
    id: DEFAULT_TASKS_LIST_ID,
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

  const existingTaskCount = await localDb.tasks.count();
  if (existingTaskCount === 0) {
    await localDb.tasks.bulkPut([
      {
        id: 'task-welcome-1',
        listId: DEFAULT_TASKS_LIST_ID,
        title: '配置 Cloudflare Workers 与 D1 数据库同步',
        notes: '在侧边栏左下角「同步设置」填入 Worker 地址与 Bearer Token 即可开启多端实时同步。',
        isCompleted: false,
        completedAt: null,
        isImportant: true,
        myDayDate: today,
        dueDate: today,
        dueHasTime: false,
        reminderAt: null,
        recurrence: null,
        steps: [
          {
            id: 'step-welcome-1',
            taskId: 'task-welcome-1',
            title: '运行 wrangler d1 create ms-todo-db',
            isCompleted: false,
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
          {
            id: 'step-welcome-2',
            taskId: 'task-welcome-1',
            title: '在 iPhone Scriptable 导入 iCloud 提醒事项同步脚本',
            isCompleted: false,
            sortOrder: 1,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          },
        ],
        appleReminderId: null,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
      {
        id: 'task-welcome-2',
        listId: DEFAULT_TASKS_LIST_ID,
        title: '在 iPhone Safari 将本应用「添加到主屏幕」',
        notes: '无需 Apple 开发者账号，即可像原生 App 一样全屏使用并支持离线缓存。',
        isCompleted: false,
        completedAt: null,
        isImportant: false,
        myDayDate: today,
        dueDate: null,
        dueHasTime: false,
        reminderAt: null,
        recurrence: null,
        steps: [],
        appleReminderId: null,
        sortOrder: 1,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      },
    ]);
  }
}
