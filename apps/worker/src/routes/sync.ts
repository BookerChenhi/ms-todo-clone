import { Hono } from 'hono';
import type { SyncDeltaRequest, SyncDeltaResponse } from '@todo/shared';
import type { WorkerEnv } from '../auth.js';
import {
  loadAllGroups,
  loadAllLists,
  loadAllTasks,
  upsertGroup,
  upsertList,
  upsertTask,
} from '../db.js';

export const syncRoutes = new Hono<{ Bindings: WorkerEnv }>();

/**
 * Bidirectional LWW delta sync endpoint for Web PWA and Windows Tauri clients.
 */
syncRoutes.post('/delta', async (c) => {
  const body = await c.req.json<SyncDeltaRequest>();
  const db = c.env.DB;

  for (const group of body.groups ?? []) {
    await upsertGroup(db, group);
  }
  for (const list of body.lists ?? []) {
    await upsertList(db, list);
  }
  for (const task of body.tasks ?? []) {
    await upsertTask(db, task);
  }

  const serverTime = new Date().toISOString();
  const [groups, lists, tasks] = await Promise.all([
    loadAllGroups(db, body.since ?? null),
    loadAllLists(db, body.since ?? null),
    loadAllTasks(db, body.since ?? null),
  ]);

  const response: SyncDeltaResponse = {
    serverTime,
    groups,
    lists,
    tasks,
  };
  return c.json(response);
});
