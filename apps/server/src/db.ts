import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
  type ListGroup,
  type RecurrenceRule,
  type Task,
  type TaskAttachmentMeta,
  type TaskList,
  type TaskStep,
} from '@todo/shared';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface DbUserFull extends AuthUser {
  passwordHash: string;
}

export interface AttachmentRecord extends TaskAttachmentMeta {
  storagePath: string | null;
  dataBase64: string;
}

export class TodoSqliteStore {
  readonly db: DatabaseSync;
  readonly attachmentsDir: string;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.attachmentsDir = path.join(dataDir, 'attachments');
    fs.mkdirSync(this.attachmentsDir, { recursive: true });

    const dbPath = path.join(dataDir, 'todo.db');
    this.db = new DatabaseSync(dbPath);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        username TEXT NOT NULL UNIQUE,
        display_name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at);

      CREATE TABLE IF NOT EXISTS list_groups (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_expanded INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      );

      CREATE INDEX IF NOT EXISTS idx_list_groups_user_updated
        ON list_groups(user_id, updated_at);

      CREATE TABLE IF NOT EXISTS task_lists (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        icon TEXT NOT NULL DEFAULT 'list',
        theme_color TEXT NOT NULL DEFAULT '#2564CF',
        group_id TEXT,
        is_system_default INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (group_id) REFERENCES list_groups(id)
      );

      CREATE INDEX IF NOT EXISTS idx_task_lists_user_updated
        ON task_lists(user_id, updated_at);

      CREATE TABLE IF NOT EXISTS tasks (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        list_id TEXT NOT NULL,
        title TEXT NOT NULL,
        notes TEXT NOT NULL DEFAULT '',
        is_completed INTEGER NOT NULL DEFAULT 0,
        completed_at TEXT,
        is_important INTEGER NOT NULL DEFAULT 0,
        my_day_date TEXT,
        due_date TEXT,
        due_has_time INTEGER NOT NULL DEFAULT 0,
        reminder_at TEXT,
        recurrence_json TEXT,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (list_id) REFERENCES task_lists(id)
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_user_updated ON tasks(user_id, updated_at);
      CREATE INDEX IF NOT EXISTS idx_tasks_list_id ON tasks(list_id);

      CREATE TABLE IF NOT EXISTS task_steps (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        title TEXT NOT NULL,
        is_completed INTEGER NOT NULL DEFAULT 0,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_task_steps_user_task ON task_steps(user_id, task_id);

      CREATE TABLE IF NOT EXISTS task_attachments (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        task_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        storage_path TEXT,
        data_base64 TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_task_attachments_user_task
        ON task_attachments(user_id, task_id);
      CREATE INDEX IF NOT EXISTS idx_task_attachments_user_updated
        ON task_attachments(user_id, updated_at);
    `);

    // Idempotent column migrations for optional iCloud Reminders bridge
    this.ensureColumn('users', 'bridge_token', 'TEXT');
    this.ensureColumn('task_lists', 'apple_calendar_id', 'TEXT');
    this.ensureColumn('tasks', 'apple_reminder_id', 'TEXT');

    this.db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS idx_users_bridge_token
        ON users(bridge_token)
        WHERE bridge_token IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_task_lists_user_apple_calendar
        ON task_lists(user_id, apple_calendar_id)
        WHERE apple_calendar_id IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_user_apple_reminder
        ON tasks(user_id, apple_reminder_id)
        WHERE apple_reminder_id IS NOT NULL;
    `);
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition};`);
    }
  }

  runInTransaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  findUserByUsername(username: string): DbUserFull | null {
    const row = this.db
      .prepare(
        `SELECT id, username, display_name, password_hash, created_at
         FROM users WHERE username = ?`,
      )
      .get(username) as
      | {
          id: string;
          username: string;
          display_name: string;
          password_hash: string;
          created_at: string;
        }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      passwordHash: row.password_hash,
      createdAt: row.created_at,
    };
  }

  createUserWithDefaultLists(
    id: string,
    username: string,
    displayName: string,
    passwordHash: string,
    now: string,
  ): AuthUser {
    return this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (id, username, display_name, password_hash, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(id, username, displayName, passwordHash, now);

      this.db
        .prepare(
          `INSERT INTO task_lists (
             id, user_id, title, icon, theme_color, group_id, is_system_default,
             sort_order, created_at, updated_at, deleted_at
           ) VALUES (?, ?, '任务', 'home', '#2564CF', NULL, 1, 0, ?, ?, NULL)`,
        )
        .run(`list-tasks-${id}`, id, now, now);

      this.db
        .prepare(
          `INSERT INTO task_lists (
             id, user_id, title, icon, theme_color, group_id, is_system_default,
             sort_order, created_at, updated_at, deleted_at
           ) VALUES (?, ?, 'Work', 'list', 'linear-gradient(180deg, #4E6BA6 0%, #5F7DB8 100%)', NULL, 0, 1, ?, ?, NULL)`,
        )
        .run(`list-work-${id}`, id, now, now);

      return { id, username, displayName, createdAt: now };
    });
  }

  createSession(tokenHash: string, userId: string, expiresAt: string, createdAt: string): void {
    this.db
      .prepare(
        `INSERT INTO sessions (token_hash, user_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
      )
      .run(tokenHash, userId, expiresAt, createdAt);
  }

  findUserBySessionHash(tokenHash: string, nowIso: string): AuthUser | null {
    const row = this.db
      .prepare(
        `SELECT u.id, u.username, u.display_name, u.created_at
         FROM sessions s
         INNER JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ?`,
      )
      .get(tokenHash, nowIso) as
      | { id: string; username: string; display_name: string; created_at: string }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  deleteSession(tokenHash: string): void {
    this.db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }

  applySyncDelta(
    userId: string,
    groups: ListGroup[],
    lists: TaskList[],
    tasks: Task[],
    since: string | null,
  ): { serverTime: string; groups: ListGroup[]; lists: TaskList[]; tasks: Task[] } {
    const upsertGroupStmt = this.db.prepare(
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
    );

    const upsertListStmt = this.db.prepare(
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
    );

    const upsertTaskStmt = this.db.prepare(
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
    );

    const upsertStepStmt = this.db.prepare(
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
    );

    if (groups.length > 0 || lists.length > 0 || tasks.length > 0) {
      this.runInTransaction(() => {
        for (const g of groups) {
          upsertGroupStmt.run(
            g.id,
            userId,
            g.title,
            g.sortOrder,
            g.isExpanded ? 1 : 0,
            g.createdAt,
            g.updatedAt,
            g.deletedAt,
          );
        }

        for (const l of lists) {
          upsertListStmt.run(
            l.id,
            userId,
            l.title,
            l.icon,
            l.themeColor,
            l.groupId,
            l.isSystemDefault ? 1 : 0,
            l.appleCalendarId ?? null,
            l.sortOrder,
            l.createdAt,
            l.updatedAt,
            l.deletedAt,
          );
        }

        if (tasks.length > 0) {
          const allLists = this.loadLists(userId, null);
          let fallbackList =
            allLists.find((l) => l.isSystemDefault && !l.deletedAt) ??
            allLists.find((l) => !l.deletedAt);

          if (!fallbackList) {
            const now = new Date().toISOString();
            fallbackList = {
              id: `list-tasks-${userId}`,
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
            upsertListStmt.run(
              fallbackList.id,
              userId,
              fallbackList.title,
              fallbackList.icon,
              fallbackList.themeColor,
              fallbackList.groupId,
              1,
              null,
              0,
              now,
              now,
              null,
            );
            allLists.push(fallbackList);
          }

          const validListIds = new Set(allLists.map((l) => l.id));
          for (const task of tasks) {
            const listId = validListIds.has(task.listId) ? task.listId : fallbackList.id;
            upsertTaskStmt.run(
              task.id,
              userId,
              listId,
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
            );

            for (const step of task.steps) {
              upsertStepStmt.run(
                step.id,
                userId,
                task.id,
                step.title,
                step.isCompleted ? 1 : 0,
                step.sortOrder,
                step.createdAt,
                step.updatedAt,
                step.deletedAt,
              );
            }
          }
        }
      });
    }

    const serverTime = new Date().toISOString();
    return {
      serverTime,
      groups: this.loadGroups(userId, since),
      lists: this.loadLists(userId, since),
      tasks: this.loadTasks(userId, since),
    };
  }

  private loadGroups(userId: string, since: string | null): ListGroup[] {
    const rows = (
      since
        ? this.db
            .prepare('SELECT * FROM list_groups WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
            .all(userId, since)
        : this.db
            .prepare('SELECT * FROM list_groups WHERE user_id = ? ORDER BY sort_order ASC')
            .all(userId)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      sortOrder: Number(r.sort_order),
      isExpanded: Boolean(r.is_expanded),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    }));
  }

  private loadLists(userId: string, since: string | null): TaskList[] {
    const rows = (
      since
        ? this.db
            .prepare('SELECT * FROM task_lists WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
            .all(userId, since)
        : this.db
            .prepare('SELECT * FROM task_lists WHERE user_id = ? ORDER BY sort_order ASC')
            .all(userId)
    ) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      icon: String(r.icon),
      themeColor: String(r.theme_color),
      groupId: r.group_id ? String(r.group_id) : null,
      isSystemDefault: Boolean(r.is_system_default),
      appleCalendarId: r.apple_calendar_id ? String(r.apple_calendar_id) : null,
      sortOrder: Number(r.sort_order),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      deletedAt: r.deleted_at ? String(r.deleted_at) : null,
    }));
  }

  private loadTasks(userId: string, since: string | null): Task[] {
    const taskRows = (
      since
        ? this.db
            .prepare('SELECT * FROM tasks WHERE user_id = ? AND updated_at > ? ORDER BY sort_order ASC')
            .all(userId, since)
        : this.db
            .prepare('SELECT * FROM tasks WHERE user_id = ? ORDER BY sort_order ASC')
            .all(userId)
    ) as Array<Record<string, unknown>>;

    if (taskRows.length === 0) return [];

    const stepRows = this.db
      .prepare('SELECT * FROM task_steps WHERE user_id = ? ORDER BY sort_order ASC')
      .all(userId) as Array<Record<string, unknown>>;

    const attRows = this.db
      .prepare(
        `SELECT id, task_id, file_name, mime_type, size_bytes, created_at, updated_at, deleted_at
         FROM task_attachments WHERE user_id = ? ORDER BY created_at ASC`,
      )
      .all(userId) as Array<Record<string, unknown>>;

    const stepsByTask = new Map<string, TaskStep[]>();
    for (const r of stepRows) {
      const taskId = String(r.task_id);
      const arr = stepsByTask.get(taskId) ?? [];
      arr.push({
        id: String(r.id),
        taskId,
        title: String(r.title),
        isCompleted: Boolean(r.is_completed),
        sortOrder: Number(r.sort_order),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      });
      stepsByTask.set(taskId, arr);
    }

    const attsByTask = new Map<string, TaskAttachmentMeta[]>();
    for (const r of attRows) {
      const taskId = String(r.task_id);
      const arr = attsByTask.get(taskId) ?? [];
      arr.push({
        id: String(r.id),
        taskId,
        fileName: String(r.file_name),
        mimeType: String(r.mime_type),
        sizeBytes: Number(r.size_bytes),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      });
      attsByTask.set(taskId, arr);
    }

    return taskRows.map((r) => {
      const id = String(r.id);
      let recurrence: RecurrenceRule | null = null;
      if (r.recurrence_json) {
        try {
          recurrence = JSON.parse(String(r.recurrence_json)) as RecurrenceRule;
        } catch {
          recurrence = null;
        }
      }
      return {
        id,
        listId: String(r.list_id),
        title: String(r.title),
        notes: String(r.notes ?? ''),
        isCompleted: Boolean(r.is_completed),
        completedAt: r.completed_at ? String(r.completed_at) : null,
        isImportant: Boolean(r.is_important),
        myDayDate: r.my_day_date ? String(r.my_day_date) : null,
        dueDate: r.due_date ? String(r.due_date) : null,
        dueHasTime: Boolean(r.due_has_time),
        reminderAt: r.reminder_at ? String(r.reminder_at) : null,
        recurrence,
        steps: stepsByTask.get(id) ?? [],
        attachments: attsByTask.get(id) ?? [],
        appleReminderId: r.apple_reminder_id ? String(r.apple_reminder_id) : null,
        sortOrder: Number(r.sort_order),
        createdAt: String(r.created_at),
        updatedAt: String(r.updated_at),
        deletedAt: r.deleted_at ? String(r.deleted_at) : null,
      };
    });
  }

  userOwnsTask(userId: string, taskId: string): boolean {
    const row = this.db
      .prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?')
      .get(taskId, userId);
    return Boolean(row);
  }

  saveAttachmentToDisk(
    userId: string,
    id: string,
    taskId: string,
    fileName: string,
    mimeType: string,
    buffer: Buffer,
  ): TaskAttachmentMeta {
    const safeFile = `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.bin`;
    const diskPath = path.join(this.attachmentsDir, safeFile);
    fs.writeFileSync(diskPath, buffer);
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      this.db
        .prepare(
          `INSERT INTO task_attachments (
             id, user_id, task_id, file_name, mime_type, size_bytes, storage_path, data_base64, created_at, updated_at, deleted_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, '', ?, ?, NULL)
           ON CONFLICT(id) DO UPDATE SET
             file_name = excluded.file_name,
             mime_type = excluded.mime_type,
             size_bytes = excluded.size_bytes,
             storage_path = excluded.storage_path,
             updated_at = excluded.updated_at,
             deleted_at = NULL
           WHERE task_attachments.user_id = excluded.user_id`,
        )
        .run(id, userId, taskId, fileName, mimeType, buffer.length, safeFile, now, now);

      this.db
        .prepare('UPDATE tasks SET updated_at = ? WHERE id = ? AND user_id = ?')
        .run(now, taskId, userId);
    });

    return {
      id,
      taskId,
      fileName,
      mimeType,
      sizeBytes: buffer.length,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };
  }

  loadAttachment(userId: string, attachmentId: string): { meta: TaskAttachmentMeta; data: Buffer } | null {
    const row = this.db
      .prepare(
        `SELECT * FROM task_attachments
         WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
      )
      .get(attachmentId, userId) as Record<string, unknown> | undefined;

    if (!row) return null;

    let data: Buffer | null = null;
    if (row.storage_path) {
      const diskPath = path.join(this.attachmentsDir, path.basename(String(row.storage_path)));
      if (fs.existsSync(diskPath)) {
        data = fs.readFileSync(diskPath);
      }
    }
    if (!data && row.data_base64) {
      data = Buffer.from(String(row.data_base64), 'base64');
    }
    if (!data) return null;

    return {
      meta: {
        id: String(row.id),
        taskId: String(row.task_id),
        fileName: String(row.file_name),
        mimeType: String(row.mime_type),
        sizeBytes: Number(row.size_bytes),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
        deletedAt: null,
      },
      data,
    };
  }

  deleteAttachment(userId: string, attachmentId: string): boolean {
    const row = this.db
      .prepare('SELECT task_id, storage_path FROM task_attachments WHERE id = ? AND user_id = ?')
      .get(attachmentId, userId) as { task_id: string; storage_path: string | null } | undefined;

    if (!row) return false;
    const now = new Date().toISOString();

    this.runInTransaction(() => {
      this.db
        .prepare(
          `UPDATE task_attachments
           SET deleted_at = ?, updated_at = ?, data_base64 = ''
           WHERE id = ? AND user_id = ?`,
        )
        .run(now, now, attachmentId, userId);

      this.db
        .prepare('UPDATE tasks SET updated_at = ? WHERE id = ? AND user_id = ?')
        .run(now, row.task_id, userId);
    });

    if (row.storage_path) {
      const diskPath = path.join(this.attachmentsDir, path.basename(row.storage_path));
      try {
        fs.unlinkSync(diskPath);
      } catch {
        // ignore missing file
      }
    }
    return true;
  }

  getOrCreateBridgeToken(userId: string, generateToken: () => string): string {
    const row = this.db
      .prepare('SELECT bridge_token FROM users WHERE id = ?')
      .get(userId) as { bridge_token: string | null } | undefined;

    const existing = row?.bridge_token ?? '';
    if (existing && !existing.startsWith('unused_')) {
      return existing;
    }

    const next = `todo_ios_${generateToken()}`;
    this.db.prepare('UPDATE users SET bridge_token = ? WHERE id = ?').run(next, userId);
    return next;
  }

  rotateBridgeToken(userId: string, generateToken: () => string): string {
    const next = `todo_ios_${generateToken()}`;
    this.db.prepare('UPDATE users SET bridge_token = ? WHERE id = ?').run(next, userId);
    return next;
  }

  revokeBridgeToken(userId: string): void {
    this.db.prepare('UPDATE users SET bridge_token = NULL WHERE id = ?').run(userId);
  }

  findUserByBridgeToken(token: string): AuthUser | null {
    if (!token || token.startsWith('unused_')) return null;
    const row = this.db
      .prepare(
        `SELECT id, username, display_name, created_at
         FROM users WHERE bridge_token = ?`,
      )
      .get(token) as
      | { id: string; username: string; display_name: string; created_at: string }
      | undefined;

    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      createdAt: row.created_at,
    };
  }

  syncIcloudReminders(userId: string, body: BridgeSyncRequest): BridgeSyncResponse {
    const now = new Date().toISOString();
    const existingLists = [...this.loadLists(userId, null)];
    const existingTasks = [...this.loadTasks(userId, null)];

    const upsertListStmt = this.db.prepare(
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
       WHERE task_lists.user_id = excluded.user_id`,
    );

    const upsertTaskStmt = this.db.prepare(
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
       WHERE tasks.user_id = excluded.user_id`,
    );

    let listsImported = 0;
    let tasksCreated = 0;
    let tasksUpdated = 0;
    const seenAppleIds = new Set<string>();
    const incomingByAppleId = new Map<string, BridgeSyncRequest['reminders'][number]>();
    const todayIso = getLocalTodayIsoDate();

    this.runInTransaction(() => {
      let defaultList = existingLists.find((l) => l.isSystemDefault && !l.deletedAt);
      if (!defaultList) {
        defaultList = {
          id: `list-tasks-${userId}`,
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
        upsertListStmt.run(
          defaultList.id,
          userId,
          defaultList.title,
          defaultList.icon,
          defaultList.themeColor,
          defaultList.groupId,
          1,
          null,
          0,
          now,
          now,
          null,
        );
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
            upsertListStmt.run(
              updated.id,
              userId,
              updated.title,
              updated.icon,
              updated.themeColor,
              updated.groupId,
              updated.isSystemDefault ? 1 : 0,
              updated.appleCalendarId ?? null,
              updated.sortOrder,
              updated.createdAt,
              updated.updatedAt,
              updated.deletedAt,
            );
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
          upsertListStmt.run(
            created.id,
            userId,
            created.title,
            created.icon,
            created.themeColor,
            created.groupId,
            0,
            created.appleCalendarId ?? null,
            created.sortOrder,
            created.createdAt,
            created.updatedAt,
            null,
          );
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
          upsertTaskStmt.run(
            createdTask.id,
            userId,
            createdTask.listId,
            createdTask.title,
            createdTask.notes,
            createdTask.isCompleted ? 1 : 0,
            createdTask.completedAt,
            createdTask.isImportant ? 1 : 0,
            createdTask.myDayDate,
            createdTask.dueDate,
            createdTask.dueHasTime ? 1 : 0,
            createdTask.reminderAt,
            null,
            createdTask.appleReminderId ?? null,
            createdTask.sortOrder,
            createdTask.createdAt,
            createdTask.updatedAt,
            null,
          );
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
          upsertTaskStmt.run(
            merged.id,
            userId,
            merged.listId,
            merged.title,
            merged.notes,
            merged.isCompleted ? 1 : 0,
            merged.completedAt,
            merged.isImportant ? 1 : 0,
            merged.myDayDate,
            merged.dueDate,
            merged.dueHasTime ? 1 : 0,
            merged.reminderAt,
            merged.recurrence ? JSON.stringify(merged.recurrence) : null,
            merged.appleReminderId ?? null,
            merged.sortOrder,
            merged.createdAt,
            merged.updatedAt,
            merged.deletedAt,
          );
          taskByAppleId.set(incoming.appleReminderId, merged);
          tasksUpdated += 1;
        }
      }
    });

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

    return {
      serverTime: now,
      actions,
      stats: {
        listsImported,
        tasksCreated,
        tasksUpdated,
        actionsDispatched: actions.length,
      },
    };
  }

  ackIcloudBindings(
    userId: string,
    listBindings: Array<{ listId: string; appleCalendarId: string }>,
    taskBindings: Array<{ taskId: string; appleReminderId: string }>,
  ): void {
    if (listBindings.length === 0 && taskBindings.length === 0) return;
    this.runInTransaction(() => {
      const listStmt = this.db.prepare(
        'UPDATE task_lists SET apple_calendar_id = ? WHERE id = ? AND user_id = ?',
      );
      for (const b of listBindings) {
        listStmt.run(b.appleCalendarId, b.listId, userId);
      }

      const taskStmt = this.db.prepare(
        'UPDATE tasks SET apple_reminder_id = ? WHERE id = ? AND user_id = ?',
      );
      for (const b of taskBindings) {
        taskStmt.run(b.appleReminderId, b.taskId, userId);
      }
    });
  }
}
