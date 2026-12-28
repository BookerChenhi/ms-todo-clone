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
    appleCalendarId: row.apple_calendar_id ?? null,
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
    appleReminderId: row.apple_reminder_id ?? null,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    deletedAt: row.deleted_at,
  };
}

const BATCH_CHUNK_SIZE = 50;

export async function runD1Batch(db: D1Database, stmts: D1PreparedStatement[]): Promise<void> {
  if (stmts.length === 0) return;
  for (let i = 0; i < stmts.length; i += BATCH_CHUNK_SIZE) {
    await db.batch(stmts.slice(i, i + BATCH_CHUNK_SIZE));
  }
}

export function buildUpsertGroupStmt(
  db: D1Database,
  userId: string,
  group: ListGroup,
): D1PreparedStatement {
  return db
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
    );
}

export function buildUpsertListStmt(
  db: D1Database,
  userId: string,
  list: TaskList,
): D1PreparedStatement {
  return db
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
      list.appleCalendarId ?? null,
      list.sortOrder,
      list.createdAt,
      list.updatedAt,
      list.deletedAt,
    );
}

export function buildUpsertTaskStmts(
  db: D1Database,
  userId: string,
  task: Task,
): D1PreparedStatement[] {
  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO tasks (
           id, user_id, list_id, title, notes, is_completed, completed_at, is_important,
           my_day_date, due_date, due_has_time, reminder_at, recurrence_json, apple_reminder_id,
           sort_order, created_at, updated_at, deleted_at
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
        task.appleReminderId ?? null,
        task.sortOrder,
        task.createdAt,
        task.updatedAt,
        task.deletedAt,
      ),
  ];

  for (const step of task.steps) {
    stmts.push(
      db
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
        ),
    );
  }

  return stmts;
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

/**
 * Loads groups, lists, and tasks (with steps & attachment metadata) in at most 2 D1 batch round-trips
 * (and just 1 round-trip when no tasks changed since `since`).
 */
export async function loadDeltaSnapshot(
  db: D1Database,
  userId: string,
  since: string | null,
): Promise<{ groups: ListGroup[]; lists: TaskList[]; tasks: Task[] }> {
  const groupsStmt = since
    ? db
        .prepare('SELECT * FROM list_groups WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
        .bind(userId, since)
    : db
        .prepare('SELECT * FROM list_groups WHERE user_id = ? ORDER BY sort_order ASC')
        .bind(userId);

  const listsStmt = since
    ? db
        .prepare('SELECT * FROM task_lists WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
        .bind(userId, since)
    : db
        .prepare('SELECT * FROM task_lists WHERE user_id = ? ORDER BY sort_order ASC')
        .bind(userId);

  const tasksStmt = since
    ? db
        .prepare('SELECT * FROM tasks WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
        .bind(userId, since)
    : db
        .prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY sort_order ASC')
        .bind(userId);

  const [groupsRes, listsRes, tasksRes] = await db.batch([groupsStmt, listsStmt, tasksStmt]);

  const groups = ((groupsRes?.results ?? []) as unknown as GroupRow[]).map(rowToGroup);
  const lists = ((listsRes?.results ?? []) as unknown as ListRow[]).map(rowToList);
  const taskRows = (tasksRes?.results ?? []) as unknown as TaskRow[];

  if (taskRows.length === 0) {
    return { groups, lists, tasks: [] };
  }

  // Only fetch steps & attachments when tasks were actually returned
  const stepsByTask = new Map<string, TaskStep[]>();
  const attachmentsByTask = new Map<string, NonNullable<Task['attachments']>>();

  const stepsStmt = db
    .prepare('SELECT * FROM task_steps WHERE user_id = ? ORDER BY sort_order ASC')
    .bind(userId);
  const attStmt = db
    .prepare(
      `SELECT id, task_id, file_name, mime_type, size_bytes, created_at, updated_at, deleted_at
       FROM task_attachments WHERE user_id = ? ORDER BY created_at ASC`,
    )
    .bind(userId);

  try {
    const [stepsRes, attRes] = await db.batch([stepsStmt, attStmt]);
    for (const row of (stepsRes?.results ?? []) as unknown as StepRow[]) {
      const list = stepsByTask.get(row.task_id) ?? [];
      list.push(rowToStep(row));
      stepsByTask.set(row.task_id, list);
    }
    for (const row of (attRes?.results ?? []) as unknown as AttachmentMetaRow[]) {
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
    // Fallback if task_attachments does not exist yet
    const { results: stepRows } = await stepsStmt.all<StepRow>();
    for (const row of stepRows) {
      const list = stepsByTask.get(row.task_id) ?? [];
      list.push(rowToStep(row));
      stepsByTask.set(row.task_id, list);
    }
  }

  const tasks = taskRows.map((row) => ({
    ...rowToTask(row, stepsByTask.get(row.id) ?? []),
    attachments: attachmentsByTask.get(row.id) ?? [],
  }));

  return { groups, lists, tasks };
}
