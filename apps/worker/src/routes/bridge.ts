import { Hono } from 'hono';
import {
  applePriorityToImportant,
  applyDueDateMyDayRule,
  getLocalTodayIsoDate,
  isIncomingNewer,
  mergeAppleReminderIntoTask,
  taskToAppleReminderPayload,
  type BridgeSyncAction,
  type BridgeSyncRequest,
  type BridgeSyncResponse,
  type Task,
  type TaskList,
} from '@todo/shared';
import type { AppBindings } from '../auth.js';
import {
  buildUpsertListStmt,
  buildUpsertTaskStmts,
  loadDeltaSnapshot,
  runD1Batch,
} from '../db.js';

export const bridgeRoutes = new Hono<AppBindings>();

/**
 * Optional bidirectional iCloud Reminders sync scoped to the user owning `bridge_token`.
 * Only reachable when ENABLE_ICLOUD_SYNC="true".
 */
bridgeRoutes.post('/reminders/sync', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<BridgeSyncRequest>();
  const db = c.env.DB;
  const now = new Date().toISOString();

  const snapshot = await loadDeltaSnapshot(db, user.id, null);
  const existingLists = [...snapshot.lists];
  const existingTasks = [...snapshot.tasks];

  const writeStmts: D1PreparedStatement[] = [];

  let defaultList = existingLists.find((l) => l.isSystemDefault && !l.deletedAt);
  if (!defaultList) {
    defaultList = {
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
    writeStmts.push(buildUpsertListStmt(db, user.id, defaultList));
    existingLists.push(defaultList);
  }

  const listByAppleId = new Map<string, TaskList>();
  const listByTitleLower = new Map<string, TaskList>();
  for (const list of existingLists) {
    if (list.appleCalendarId) {
      listByAppleId.set(list.appleCalendarId, list);
    }
    if (!list.deletedAt) {
      listByTitleLower.set(list.title.trim().toLowerCase(), list);
    }
  }

  let listsImported = 0;
  for (const appleList of body.lists ?? []) {
    const matched =
      listByAppleId.get(appleList.appleCalendarId) ??
      listByTitleLower.get(appleList.title.trim().toLowerCase());

    if (matched) {
      if (matched.appleCalendarId !== appleList.appleCalendarId) {
        const updated: TaskList = {
          ...matched,
          appleCalendarId: appleList.appleCalendarId,
          updatedAt: now,
        };
        writeStmts.push(buildUpsertListStmt(db, user.id, updated));
        listByAppleId.set(appleList.appleCalendarId, updated);
      }
    } else {
      const created: TaskList = {
        id: `list-${crypto.randomUUID()}`,
        title: appleList.title,
        icon: 'list',
        themeColor: appleList.colorHex || '#2564CF',
        groupId: null,
        isSystemDefault: false,
        appleCalendarId: appleList.appleCalendarId,
        sortOrder: existingLists.length + listsImported,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };
      writeStmts.push(buildUpsertListStmt(db, user.id, created));
      listByAppleId.set(appleList.appleCalendarId, created);
      existingLists.push(created);
      listsImported += 1;
    }
  }

  const taskByAppleId = new Map<string, Task>();
  for (const task of existingTasks) {
    if (task.appleReminderId) {
      taskByAppleId.set(task.appleReminderId, task);
    }
  }

  const seenAppleIds = new Set<string>();
  const incomingByAppleId = new Map<string, BridgeSyncRequest['reminders'][number]>();
  let tasksCreated = 0;
  let tasksUpdated = 0;
  const todayIso = getLocalTodayIsoDate();

  for (const incoming of body.reminders ?? []) {
    seenAppleIds.add(incoming.appleReminderId);
    incomingByAppleId.set(incoming.appleReminderId, incoming);
    const targetList = listByAppleId.get(incoming.appleCalendarId);
    const targetListId = targetList?.id ?? defaultList.id;
    const existing = taskByAppleId.get(incoming.appleReminderId);

    if (!existing) {
      if (incoming.isDeleted) continue;
      const createdTask: Task = {
        id: `task-${crypto.randomUUID()}`,
        listId: targetListId,
        title: incoming.title,
        notes: incoming.notes ?? '',
        isCompleted: incoming.isCompleted,
        completedAt: incoming.completedAt,
        isImportant: applePriorityToImportant(incoming.priority ?? 0),
        myDayDate: applyDueDateMyDayRule(null, incoming.dueDate, null, todayIso),
        dueDate: incoming.dueDate,
        dueHasTime: incoming.dueHasTime,
        reminderAt: null,
        recurrence: null,
        steps: [],
        appleReminderId: incoming.appleReminderId,
        sortOrder: existingTasks.length + tasksCreated,
        createdAt: incoming.updatedAt || now,
        updatedAt: incoming.updatedAt || now,
        deletedAt: null,
      };
      writeStmts.push(...buildUpsertTaskStmts(db, user.id, createdTask));
      taskByAppleId.set(incoming.appleReminderId, createdTask);
      existingTasks.push(createdTask);
      tasksCreated += 1;
    } else if (isIncomingNewer(existing.updatedAt, incoming.updatedAt)) {
      const mergedBase = mergeAppleReminderIntoTask(existing, incoming, targetListId);
      const merged: Task = {
        ...mergedBase,
        myDayDate: applyDueDateMyDayRule(
          existing.dueDate,
          mergedBase.dueDate,
          mergedBase.myDayDate,
          todayIso,
        ),
      };
      writeStmts.push(...buildUpsertTaskStmts(db, user.id, merged));
      taskByAppleId.set(incoming.appleReminderId, merged);
      tasksUpdated += 1;
    }
  }

  await runD1Batch(db, writeStmts);

  const actions: BridgeSyncAction[] = [];
  const listById = new Map(existingLists.map((l) => [l.id, l]));
  const lastSyncedAt = body.lastSyncedAt;

  for (const task of existingTasks) {
    const parentList = listById.get(task.listId);
    const appleCalendarId = parentList?.appleCalendarId ?? null;

    const needsPush =
      !task.appleReminderId ||
      !lastSyncedAt ||
      isIncomingNewer(lastSyncedAt, task.updatedAt);

    if (!needsPush) continue;

    if (task.deletedAt) {
      if (task.appleReminderId) {
        actions.push({
          action: 'delete_reminder',
          taskId: task.id,
          appleReminderId: task.appleReminderId,
          appleCalendarId,
        });
      }
      continue;
    }

    if (task.appleReminderId && seenAppleIds.has(task.appleReminderId)) {
      const incomingMatch = incomingByAppleId.get(task.appleReminderId);
      if (incomingMatch && !isIncomingNewer(incomingMatch.updatedAt, task.updatedAt)) {
        continue;
      }
    }

    actions.push({
      action: 'upsert_reminder',
      taskId: task.id,
      listId: task.listId,
      appleReminderId: task.appleReminderId,
      appleCalendarId,
      payload: {
        ...taskToAppleReminderPayload(task, appleCalendarId ?? ''),
        listTitle: parentList?.title ?? '任务',
      },
    });
  }

  const response: BridgeSyncResponse = {
    serverTime: now,
    actions,
    stats: {
      listsImported,
      tasksCreated,
      tasksUpdated,
      actionsDispatched: actions.length,
    },
  };
  return c.json(response);
});

bridgeRoutes.post('/reminders/ack', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    taskBindings?: Array<{ taskId: string; appleReminderId: string }>;
    listBindings?: Array<{ listId: string; appleCalendarId: string }>;
  }>();
  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [];

  for (const binding of body.listBindings ?? []) {
    stmts.push(
      db
        .prepare('UPDATE task_lists SET apple_calendar_id = ? WHERE id = ? AND user_id = ?')
        .bind(binding.appleCalendarId, binding.listId, user.id),
    );
  }

  for (const binding of body.taskBindings ?? []) {
    stmts.push(
      db
        .prepare('UPDATE tasks SET apple_reminder_id = ? WHERE id = ? AND user_id = ?')
        .bind(binding.appleReminderId, binding.taskId, user.id),
    );
  }

  await runD1Batch(db, stmts);
  return c.json({ ok: true });
});
