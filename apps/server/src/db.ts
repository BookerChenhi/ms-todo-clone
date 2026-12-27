import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  ListGroup,
  RecurrenceRule,
  Task,
  TaskAttachmentMeta,
  TaskList,
  TaskStep,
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
         id, user_id, title, icon, theme_color, group_id, is_system_default, sort_order, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         icon = excluded.icon,
         theme_color = excluded.theme_color,
         group_id = excluded.group_id,
         sort_order = excluded.sort_order,
         updated_at = excluded.updated_at,
         deleted_at = excluded.deleted_at
       WHERE task_lists.user_id = excluded.user_id
         AND excluded.updated_at >= task_lists.updated_at`,
    );

    const upsertTaskStmt = this.db.prepare(
      `INSERT INTO tasks (
         id, user_id, list_id, title, notes, is_completed, completed_at, is_important,
         my_day_date, due_date, due_has_time, reminder_at, recurrence_json,
         sort_order, created_at, updated_at, deleted_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
}
