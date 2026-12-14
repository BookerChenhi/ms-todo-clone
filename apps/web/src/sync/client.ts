import {
  isIncomingNewer,
  mergeTasksLww,
  type SyncDeltaRequest,
  type SyncDeltaResponse,
} from '@todo/shared';
import { localDb } from '../db/localDb';

export interface SyncConfig {
  apiBaseUrl: string;
  syncToken: string;
  lastSyncedAt: string | null;
}

const KEY_API_BASE_URL = 'sync.apiBaseUrl';
const KEY_SYNC_TOKEN = 'sync.token';
const KEY_LAST_SYNCED_AT = 'sync.lastSyncedAt';

export async function loadSyncConfig(): Promise<SyncConfig> {
  const [urlRec, tokenRec, lastRec] = await Promise.all([
    localDb.meta.get(KEY_API_BASE_URL),
    localDb.meta.get(KEY_SYNC_TOKEN),
    localDb.meta.get(KEY_LAST_SYNCED_AT),
  ]);

  return {
    apiBaseUrl: urlRec?.value ?? '',
    syncToken: tokenRec?.value ?? '',
    lastSyncedAt: lastRec?.value ?? null,
  };
}

export async function saveSyncConfig(apiBaseUrl: string, syncToken: string): Promise<void> {
  await localDb.meta.bulkPut([
    { key: KEY_API_BASE_URL, value: apiBaseUrl.trim().replace(/\/+$/, '') },
    { key: KEY_SYNC_TOKEN, value: syncToken.trim() },
  ]);
}

export async function runDeltaSync(): Promise<{ serverTime: string; updatedCount: number }> {
  const config = await loadSyncConfig();
  const baseUrl = config.apiBaseUrl || '';
  const endpoint = `${baseUrl}/api/sync/delta`;

  const [groups, lists, tasks] = await Promise.all([
    localDb.listGroups.toArray(),
    localDb.taskLists.toArray(),
    localDb.tasks.toArray(),
  ]);

  const payload: SyncDeltaRequest = {
    since: config.lastSyncedAt,
    groups,
    lists,
    tasks,
  };

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (config.syncToken) {
    headers.Authorization = `Bearer ${config.syncToken}`;
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    throw new Error(`同步失败 (${res.status}): ${await res.text()}`);
  }

  const data = (await res.json()) as SyncDeltaResponse;
  let updatedCount = 0;

  await localDb.transaction('rw', localDb.listGroups, localDb.taskLists, localDb.tasks, localDb.meta, async () => {
    for (const remoteGroup of data.groups) {
      const local = await localDb.listGroups.get(remoteGroup.id);
      if (!local || isIncomingNewer(local.updatedAt, remoteGroup.updatedAt)) {
        await localDb.listGroups.put(remoteGroup);
        updatedCount += 1;
      }
    }

    for (const remoteList of data.lists) {
      const local = await localDb.taskLists.get(remoteList.id);
      if (!local || isIncomingNewer(local.updatedAt, remoteList.updatedAt)) {
        await localDb.taskLists.put(remoteList);
        updatedCount += 1;
      }
    }

    for (const remoteTask of data.tasks) {
      const local = await localDb.tasks.get(remoteTask.id);
      const merged = local ? mergeTasksLww(local, remoteTask) : remoteTask;
      await localDb.tasks.put(merged);
      updatedCount += 1;
    }

    await localDb.meta.put({ key: KEY_LAST_SYNCED_AT, value: data.serverTime });
  });

  return { serverTime: data.serverTime, updatedCount };
}
