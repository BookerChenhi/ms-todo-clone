import { Hono } from 'hono';
import type { SyncDeltaRequest, SyncDeltaResponse, TaskList } from '@todo/shared';
import type { AppBindings } from '../auth.js';
import {
  loadAllGroups,
  loadAllLists,
  loadAllTasks,
  upsertGroup,
  upsertList,
  upsertTask,
} from '../db.js';

export const syncRoutes = new Hono<AppBindings>();

/**
 * Bidirectional LWW delta sync endpoint scoped to the authenticated user.
 */
syncRoutes.post('/delta', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<SyncDeltaRequest>();
  const db = c.env.DB;

  for (const group of body.groups ?? []) {
    await upsertGroup(db, user.id, group);
  }
  for (const list of body.lists ?? []) {
    await upsertList(db, user.id, list);
  }

  // Ensure user has at least one valid default list and validate task.listId foreign keys
  const currentLists = await loadAllLists(db, user.id, null);
  let fallbackList: TaskList | undefined = currentLists.find(
    (l) => l.isSystemDefault && !l.deletedAt,
  ) ?? currentLists.find((l) => !l.deletedAt);

  if (!fallbackList) {
    const now = new Date().toISOString();
    fallbackList = {
      id: `list-tasks-${user.id}`,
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
    };
    await upsertList(db, user.id, fallbackList);
    currentLists.push(fallbackList);
  }

  const validListIds = new Set(currentLists.map((l) => l.id));

  for (const task of body.tasks ?? []) {
    const safeTask = validListIds.has(task.listId)
      ? task
      : { ...task, listId: fallbackList.id };
    await upsertTask(db, user.id, safeTask);
  }

  const serverTime = new Date().toISOString();
  const [groups, lists, tasks] = await Promise.all([
    loadAllGroups(db, user.id, body.since ?? null),
    loadAllLists(db, user.id, body.since ?? null),
    loadAllTasks(db, user.id, body.since ?? null),
  ]);

  const response: SyncDeltaResponse = {
    serverTime,
    groups,
    lists,
    tasks,
  };
  return c.json(response);
});
