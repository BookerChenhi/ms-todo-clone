-- Initial D1 SQLite schema for MS To Do Clone + iCloud Reminders EventKit Bridge

CREATE TABLE IF NOT EXISTS list_groups (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_expanded INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);

CREATE TABLE IF NOT EXISTS task_lists (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'list',
  theme_color TEXT NOT NULL DEFAULT '#2564CF',
  group_id TEXT,
  is_system_default INTEGER NOT NULL DEFAULT 0,
  apple_calendar_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (group_id) REFERENCES list_groups(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_lists_apple_calendar
  ON task_lists(apple_calendar_id)
  WHERE apple_calendar_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_task_lists_updated_at
  ON task_lists(updated_at);

CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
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
  apple_reminder_id TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (list_id) REFERENCES task_lists(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_apple_reminder
  ON tasks(apple_reminder_id)
  WHERE apple_reminder_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_tasks_list_id ON tasks(list_id);
CREATE INDEX IF NOT EXISTS idx_tasks_updated_at ON tasks(updated_at);

CREATE TABLE IF NOT EXISTS task_steps (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  title TEXT NOT NULL,
  is_completed INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_task_steps_task_id ON task_steps(task_id);

-- Default "Tasks" system list
INSERT OR IGNORE INTO task_lists (
  id, title, icon, theme_color, group_id, is_system_default, apple_calendar_id, sort_order, created_at, updated_at, deleted_at
) VALUES (
  'list-tasks', '任务', 'home', '#2564CF', NULL, 1, NULL, 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', NULL
);
