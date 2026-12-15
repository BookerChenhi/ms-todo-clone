-- Multi-device synced task attachments (images & files) stored directly in D1

CREATE TABLE IF NOT EXISTS task_attachments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_task_attachments_user_task
  ON task_attachments(user_id, task_id);

CREATE INDEX IF NOT EXISTS idx_task_attachments_user_updated
  ON task_attachments(user_id, updated_at);
