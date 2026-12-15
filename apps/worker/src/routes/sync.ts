import { Hono } from 'hono';
import type { SyncDeltaRequest, SyncDeltaResponse, TaskList } from '@todo/shared';
import type { AppBindings } from '../auth.js';
import {
  buildUpsertGroupStmt,
  buildUpsertListStmt,
  buildUpsertTaskStmts,
  loadAllLists,
  loadDeltaSnapshot,
  runD1Batch,
} from '../db.js';

export const syncRoutes = new Hono<AppBindings>();

/**
 * High-speed bidirectional LWW delta sync endpoint using D1 batching.
 * Typical round-trips: 1 batch for read-only refresh, 2 batches for incremental mutation sync.
 */
syncRoutes.post('/delta', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<SyncDeltaRequest>();
  const db = c.env.DB;

  const incomingGroups = body.groups ?? [];
  const incomingLists = body.lists ?? [];
  const incomingTasks = body.tasks ?? [];

  // 1. Batch-write groups & lists first (if any)
  const metaWriteStmts: D1PreparedStatement[] = [];
  for (const group of incomingGroups) {
    metaWriteStmts.push(buildUpsertGroupStmt(db, user.id, group));
  }
  for (const list of incomingLists) {
    metaWriteStmts.push(buildUpsertListStmt(db, user.id, list));
  }
  if (metaWriteStmts.length > 0) {
    await runD1Batch(db, metaWriteStmts);
  }

  // 2. Only validate list FKs and batch-write tasks when incoming tasks are present
  if (incomingTasks.length > 0) {
    const currentLists = await loadAllLists(db, user.id, null);
    let fallbackList: TaskList | undefined =
      currentLists.find((l) => l.isSystemDefault && !l.deletedAt) ??
      currentLists.find((l) => !l.deletedAt);

    const taskWriteStmts: D1PreparedStatement[] = [];
    if (!fallbackList) {
      const now = new Date().toISOString();
      fallbackList = {
        id: `list-tasks-${user.id}`,
        title: '任务',
        icon: 'home',
        themeColor: '#2564CF',
        groupId: null,
        isSystemDefault: true,
        sortOrder: 0,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      taskWriteStmts.push(buildUpsertListStmt(db, user.id, fallbackList));
      currentLists.push(fallbackList);
    }

    const validListIds = new Set(currentLists.map((l) => l.id));
    for (const task of incomingTasks) {
      const safeTask = validListIds.has(task.listId)
        ? task
        : { ...task, listId: fallbackList.id };
      taskWriteStmts.push(...buildUpsertTaskStmts(db, user.id, safeTask));
    }

    await runD1Batch(db, taskWriteStmts);
  }

  // 3. Read delta snapshot in 1-2 batched D1 calls
  const serverTime = new Date().toISOString();
  const { groups, lists, tasks } = await loadDeltaSnapshot(db, user.id, body.since ?? null);

  const response: SyncDeltaResponse = {
    serverTime,
    groups,
    lists,
    tasks,
  };
  return c.json(response);
});
