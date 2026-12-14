import {
  isIncomingNewer,
  mergeTasksLww,
  type SyncDeltaRequest,
  type SyncDeltaResponse,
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

export async function runDeltaSync(
  db: TodoLocalDatabase,
  sessionToken: string,
): Promise<{ serverTime: string; updatedCount: number }> {
  const endpoint = `${getApiBaseUrl()}/api/sync/delta`;
  const lastSyncedAt = await getLastSyncedAt(db);

  const [groups, lists, tasks] = await Promise.all([
    db.listGroups.toArray(),
    db.taskLists.toArray(),
    db.tasks.toArray(),
  ]);

  const payload: SyncDeltaRequest = {
    since: lastSyncedAt,
    groups,
    lists,
    tasks,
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

  await db.transaction('rw', db.listGroups, db.taskLists, db.tasks, db.meta, async () => {
    for (const remoteGroup of data.groups) {
      const local = await db.listGroups.get(remoteGroup.id);
      if (!local || isIncomingNewer(local.updatedAt, remoteGroup.updatedAt)) {
        await db.listGroups.put(remoteGroup);
        updatedCount += 1;
      }
    }

    for (const remoteList of data.lists) {
      const local = await db.taskLists.get(remoteList.id);
      if (!local || isIncomingNewer(local.updatedAt, remoteList.updatedAt)) {
        await db.taskLists.put(remoteList);
        updatedCount += 1;
      }
    }

    for (const remoteTask of data.tasks) {
      const local = await db.tasks.get(remoteTask.id);
      const merged = local ? mergeTasksLww(local, remoteTask) : remoteTask;
      await db.tasks.put(merged);
      updatedCount += 1;
    }

    await db.meta.put({ key: KEY_LAST_SYNCED_AT, value: data.serverTime });
  });

  return { serverTime: data.serverTime, updatedCount };
}
