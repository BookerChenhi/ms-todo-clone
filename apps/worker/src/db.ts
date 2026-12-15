import type { ListGroup, RecurrenceRule, Task, TaskList, TaskStep } from '@todo/shared';

interface GroupRow {
  id: string;
  user_id: string;
  title: string;
  sort_order: number;
  is_expanded: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface ListRow {
  id: string;
  user_id: string;
  title: string;
  icon: string;
  theme_color: string;
  group_id: string | null;
  is_system_default: number;
  apple_calendar_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface TaskRow {
  id: string;
  user_id: string;
  list_id: string;
  title: string;
  notes: string;
  is_completed: number;
  completed_at: string | null;
  is_important: number;
  my_day_date: string | null;
  due_date: string | null;
  due_has_time: number;
  reminder_at: string | null;
  recurrence_json: string | null;
  apple_reminder_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

interface StepRow {
  id: string;
  user_id: string;
  task_id: string;
  title: string;
  is_completed: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function rowToGroup(row: GroupRow): ListGroup {
  return {
    id: row.id,
    title: row.title,
    sortOrder: row.sort_order,
    isExpanded: Boolean(row.is_expanded),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

function rowToList(row: ListRow): TaskList {
  return {
    id: row.id,
    title: row.title,
    icon: row.icon,
    themeColor: row.theme_color,
    groupId: row.group_id,
    isSystemDefault: Boolean(row.is_system_default),
    appleCalendarId: row.apple_calendar_id,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

function rowToStep(row: StepRow): TaskStep {
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    isCompleted: Boolean(row.is_completed),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

function rowToTask(row: TaskRow, steps: TaskStep[]): Task {
  let recurrence: RecurrenceRule | null = null;
  if (row.recurrence_json) {
    try {
      recurrence = JSON.parse(row.recurrence_json) as RecurrenceRule;
    } catch {
      recurrence = null;
    }
  }

  return {
    id: row.id,
    listId: row.list_id,
    title: row.title,
    notes: row.notes,
    isCompleted: Boolean(row.is_completed),
    completedAt: row.completed_at,
    isImportant: Boolean(row.is_important),
    myDayDate: row.my_day_date,
    dueDate: row.due_date,
    dueHasTime: Boolean(row.due_has_time),
    reminderAt: row.reminder_at,
    recurrence,
    steps,
    appleReminderId: row.apple_reminder_id,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

export async function loadAllGroups(
  db: D1Database,
  userId: string,
  since: string | null,
): Promise<ListGroup[]> {
  const stmt = since
    ? db
        .prepare('SELECT * FROM list_groups WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
        .bind(userId, since)
    : db
        .prepare('SELECT * FROM list_groups WHERE user_id = ? ORDER BY sort_order ASC')
        .bind(userId);
  const { results } = await stmt.all<GroupRow>();
  return results.map(rowToGroup);
}

export async function loadAllLists(
  db: D1Database,
  userId: string,
  since: string | null,
): Promise<TaskList[]> {
  const stmt = since
    ? db
        .prepare('SELECT * FROM task_lists WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
        .bind(userId, since)
    : db
        .prepare('SELECT * FROM task_lists WHERE user_id = ? ORDER BY sort_order ASC')
        .bind(userId);
  const { results } = await stmt.all<ListRow>();
  return results.map(rowToList);
}

interface AttachmentMetaRow {
  id: string;
  task_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export async function loadAllTasks(
  db: D1Database,
  userId: string,
  since: string | null,
): Promise<Task[]> {
  const taskStmt = since
    ? db
        .prepare('SELECT * FROM tasks WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
        .bind(userId, since)
    : db
        .prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY sort_order ASC')
        .bind(userId);
  const { results: taskRows } = await taskStmt.all<TaskRow>();

  const { results: stepRows } = await db
    .prepare('SELECT * FROM task_steps WHERE user_id = ? ORDER BY sort_order ASC')
    .bind(userId)
    .all<StepRow>();

  const stepsByTask = new Map<string, TaskStep[]>();
  for (const row of stepRows) {
    const list = stepsByTask.get(row.task_id) ?? [];
    list.push(rowToStep(row));
    stepsByTask.set(row.task_id, list);
  }

  const attachmentsByTask = new Map<string, NonNullable<Task['attachments']>>();
  try {
    const { results: attRows } = await db
      .prepare(
        `SELECT id, task_id, file_name, mime_type, size_bytes, created_at, updated_at, deleted_at
         FROM task_attachments WHERE user_id = ? ORDER BY created_at ASC`,
      )
      .bind(userId)
      .all<AttachmentMetaRow>();

    for (const row of attRows) {
      const list = attachmentsByTask.get(row.task_id) ?? [];
      list.push({
        id: row.id,
        taskId: row.task_id,
        fileName: row.file_name,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        deletedAt: row.deleted_at,
      });
      attachmentsByTask.set(row.task_id, list);
    }
  } catch {
    // Graceful fallback if 0003_attachments.sql has not been applied yet
  }

  return taskRows.map((row) => ({
    ...rowToTask(row, stepsByTask.get(row.id) ?? []),
    attachments: attachmentsByTask.get(row.id) ?? [],
  }));
}

export async function upsertGroup(
  db: D1Database,
  userId: string,
  group: ListGroup,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO list_groups (id, user_id, title, sort_order, is_expanded, created_at, updated_at, deleted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         sort_order = excluded.sort_order,
         is_expanded = excluded.is_expanded,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at
       WHERE list_groups.user_id = excluded.user_id
         AND excluded.updated_at >= list_groups.updated_at`,
    )
    .bind(
      group.id,
      userId,
      group.title,
      group.sortOrder,
      group.isExpanded ? 1 : 0,
      group.createdAt,
      group.updatedAt,
      group.deletedAt,
    )
    .run();
}

export async function upsertList(
  db: D1Database,
  userId: string,
  list: TaskList,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO task_lists (
         id, user_id, title, icon, theme_color, group_id, is_system_default, apple_calendar_id, sort_order, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         icon = excluded.icon,
         theme_color = excluded.theme_color,
         group_id = excluded.group_id,
         apple_calendar_id = COALESCE(excluded.apple_calendar_id, task_lists.apple_calendar_id),
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at
       WHERE task_lists.user_id = excluded.user_id
         AND excluded.updated_at >= task_lists.updated_at`,
    )
    .bind(
      list.id,
      userId,
      list.title,
      list.icon,
      list.themeColor,
      list.groupId,
      list.isSystemDefault ? 1 : 0,
      list.appleCalendarId,
      list.sortOrder,
      list.createdAt,
      list.updatedAt,
      list.deletedAt,
    )
    .run();
}

export async function upsertTask(db: D1Database, userId: string, task: Task): Promise<void> {
  await db
    .prepare(
      `INSERT INTO tasks (
         id, user_id, list_id, title, notes, is_completed, completed_at, is_important,
         my_day_date, due_date, due_has_time, reminder_at, recurrence_json,
         apple_reminder_id, sort_order, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         list_id = excluded.list_id,
         title = excluded.title,
         notes = excluded.notes,
         is_completed = excluded.is_completed,
         completed_at = excluded.completed_at,
         is_important = excluded.is_important,
         my_day_date = excluded.my_day_date,
         due_date = excluded.due_date,
         due_has_time = excluded.due_has_time,
         reminder_at = excluded.reminder_at,
         recurrence_json = excluded.recurrence_json,
         apple_reminder_id = COALESCE(excluded.apple_reminder_id, tasks.apple_reminder_id),
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at
       WHERE tasks.user_id = excluded.user_id
         AND excluded.updated_at >= tasks.updated_at`,
    )
    .bind(
      task.id,
      userId,
      task.listId,
      task.title,
      task.notes,
      task.isCompleted ? 1 : 0,
      task.completedAt,
      task.isImportant ? 1 : 0,
      task.myDayDate,
      task.dueDate,
      task.dueHasTime ? 1 : 0,
      task.reminderAt,
      task.recurrence ? JSON.stringify(task.recurrence) : null,
      task.appleReminderId,
      task.sortOrder,
      task.createdAt,
      task.updatedAt,
      task.deletedAt,
    )
    .run();

  for (const step of task.steps) {
    await db
      .prepare(
        `INSERT INTO task_steps (id, user_id, task_id, title, is_completed, sort_order, created_at, updated_at, deleted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           title = excluded.title,
           is_completed = excluded.is_completed,
           sort_order = excluded.sort_order,
           updated_at = excluded.updated_at,
           deleted_at = excluded.deleted_at
         WHERE task_steps.user_id = excluded.user_id
           AND excluded.updated_at >= task_steps.updated_at`,
      )
      .bind(
        step.id,
        userId,
        task.id,
        step.title,
        step.isCompleted ? 1 : 0,
        step.sortOrder,
        step.createdAt,
        step.updatedAt,
        step.deletedAt,
      )
      .run();
  }
}
