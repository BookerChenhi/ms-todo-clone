import {
  isIncomingNewer,
  mergeTasksLww,
  type ListGroup,
  type SyncDeltaRequest,
  type SyncDeltaResponse,
  type Task,
  type TaskList,
} from '@todo/shared';
import { getApiBaseUrl } from '../auth/authClient';
import type { TodoLocalDatabase } from '../db/localDb';

const KEY_LAST_SYNCED_AT = 'sync.lastSyncedAt';

export class AuthExpiredError extends Error {
  constructor() {
    super('登录已过期，请重新登录');
    this.name = 'AuthExpiredError';
  }
}

export async function getLastSyncedAt(db: TodoLocalDatabase): Promise<string | null> {
  const rec = await db.meta.get(KEY_LAST_SYNCED_AT);
  return rec?.value ?? null;
}

/**
 * High-speed delta sync:
 * - Pushes ONLY entities present in `db.dirty` (typically 0 on open/refresh, 1 on task edit).
 * - Downloads ONLY server records updated since `lastSyncedAt`.
 * - Applies remote updates in bulk via Dexie `bulkPut`.
 */
export async function runDeltaSync(
  db: TodoLocalDatabase,
  sessionToken: string,
): Promise<{ serverTime: string; updatedCount: number; pushedCount: number; durationMs: number }> {
  const t0 = performance.now();
  const endpoint = `${getApiBaseUrl()}/api/sync/delta`;
  const [lastSyncedAt, dirtyRecords] = await Promise.all([
    getLastSyncedAt(db),
    db.dirty.toArray(),
  ]);

  const dirtyGroupIds = dirtyRecords.filter((d) => d.kind === 'group').map((d) => d.entityId);
  const dirtyListIds = dirtyRecords.filter((d) => d.kind === 'list').map((d) => d.entityId);
  const dirtyTaskIds = dirtyRecords.filter((d) => d.kind === 'task').map((d) => d.entityId);

  const [rawGroups, rawLists, rawTasks] = await Promise.all([
    dirtyGroupIds.length > 0
      ? db.listGroups.bulkGet(dirtyGroupIds)
      : Promise.resolve<Array<ListGroup | undefined>>([]),
    dirtyListIds.length > 0
      ? db.taskLists.bulkGet(dirtyListIds)
      : Promise.resolve<Array<TaskList | undefined>>([]),
    dirtyTaskIds.length > 0
      ? db.tasks.bulkGet(dirtyTaskIds)
      : Promise.resolve<Array<Task | undefined>>([]),
  ]);

  const groupsToPush: ListGroup[] = [];
  for (const g of rawGroups) if (g) groupsToPush.push(g);
  const listsToPush: TaskList[] = [];
  for (const l of rawLists) if (l) listsToPush.push(l);
  const tasksToPush: Task[] = [];
  for (const t of rawTasks) if (t) tasksToPush.push(t);

  // Snapshot the watermark of dirty entries included in this request so concurrent edits stay dirty
  const pushedDirtyWatermark = new Map<string, string>(
    dirtyRecords.map((d) => [d.key, d.markedAt]),
  );

  const payload: SyncDeltaRequest = {
    since: lastSyncedAt,
    groups: groupsToPush,
    lists: listsToPush,
    tasks: tasksToPush,
  };

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify(payload),
  });

  if (res.status === 401) {
    throw new AuthExpiredError();
  }

  if (!res.ok) {
    throw new Error(`同步失败 (${res.status}): ${await res.text()}`);
  }

  const data = (await res.json()) as SyncDeltaResponse;
  let updatedCount = 0;

  await db.transaction(
    'rw',
    [db.listGroups, db.taskLists, db.tasks, db.meta, db.dirty],
    async () => {
      if (data.groups.length > 0) {
        const existingGroups = await db.listGroups.bulkGet(data.groups.map((g) => g.id));
        const toPut: ListGroup[] = [];
        for (let i = 0; i < data.groups.length; i += 1) {
          const remote = data.groups[i]!;
          const local = existingGroups[i];
          if (!local || isIncomingNewer(local.updatedAt, remote.updatedAt)) {
            toPut.push(remote);
          }
        }
        if (toPut.length > 0) {
          await db.listGroups.bulkPut(toPut);
          updatedCount += toPut.length;
        }
      }

      if (data.lists.length > 0) {
        const existingLists = await db.taskLists.bulkGet(data.lists.map((l) => l.id));
        const toPut: TaskList[] = [];
        for (let i = 0; i < data.lists.length; i += 1) {
          const remote = data.lists[i]!;
          const local = existingLists[i];
          if (!local || isIncomingNewer(local.updatedAt, remote.updatedAt)) {
            toPut.push(remote);
          }
        }
        if (toPut.length > 0) {
          await db.taskLists.bulkPut(toPut);
          updatedCount += toPut.length;
        }
      }

      if (data.tasks.length > 0) {
        const existingTasks = await db.tasks.bulkGet(data.tasks.map((t) => t.id));
        const toPut: Task[] = [];
        for (let i = 0; i < data.tasks.length; i += 1) {
          const remote = data.tasks[i]!;
          const local = existingTasks[i];
          toPut.push(local ? mergeTasksLww(local, remote) : remote);
        }
        if (toPut.length > 0) {
          await db.tasks.bulkPut(toPut);
          updatedCount += toPut.length;
        }
      }

      // Clear only dirty markers that have not been modified again while sync was in-flight
      if (pushedDirtyWatermark.size > 0) {
        const keys = Array.from(pushedDirtyWatermark.keys());
        const currentDirty = await db.dirty.bulkGet(keys);
        const keysToDelete: string[] = [];
        for (let i = 0; i < keys.length; i += 1) {
          const rec = currentDirty[i];
          const watermark = pushedDirtyWatermark.get(keys[i]!);
          if (rec && watermark && rec.markedAt <= watermark) {
            keysToDelete.push(keys[i]!);
          }
        }
        if (keysToDelete.length > 0) {
          await db.dirty.bulkDelete(keysToDelete);
        }
      }

      await db.meta.put({ key: KEY_LAST_SYNCED_AT, value: data.serverTime });
    },
  );

  return {
    serverTime: data.serverTime,
    updatedCount,
    pushedCount: groupsToPush.length + listsToPush.length + tasksToPush.length,
    durationMs: Math.round(performance.now() - t0),
  };
}
