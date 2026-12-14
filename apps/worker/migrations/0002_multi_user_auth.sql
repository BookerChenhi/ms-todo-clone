-- Multi-user authentication & per-user data isolation migration

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  bridge_token TEXT NOT NULL UNIQUE,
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

-- Add user_id owner column to existing tables
ALTER TABLE list_groups ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE task_lists ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE tasks ADD COLUMN user_id TEXT NOT NULL DEFAULT '';
ALTER TABLE task_steps ADD COLUMN user_id TEXT NOT NULL DEFAULT '';

-- Replace global Apple ID unique indexes with per-user unique indexes
DROP INDEX IF EXISTS idx_task_lists_apple_calendar;
DROP INDEX IF EXISTS idx_tasks_apple_reminder;

CREATE UNIQUE INDEX IF NOT EXISTS idx_task_lists_user_apple_calendar
  ON task_lists(user_id, apple_calendar_id)
  WHERE apple_calendar_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_user_apple_reminder
  ON tasks(user_id, apple_reminder_id)
  WHERE apple_reminder_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_list_groups_user_updated ON list_groups(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_task_lists_user_updated ON task_lists(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_tasks_user_updated ON tasks(user_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_task_steps_user_task ON task_steps(user_id, task_id);
