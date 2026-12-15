import { Hono } from 'hono';
import type { TaskAttachmentMeta } from '@todo/shared';
import type { AppBindings } from '../auth.js';

export const attachmentRoutes = new Hono<AppBindings>();

// Keep individual base64 payload safely under D1's 1 MB SQLite row limit
const MAX_RAW_BYTES = 700 * 1024;

interface AttachmentRow {
  id: string;
  user_id: string;
  task_id: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  data_base64: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

attachmentRoutes.post('/', async (c) => {
  const user = c.get('user');
  const body = await c.req.json<{
    id?: string;
    taskId?: string;
    fileName?: string;
    mimeType?: string;
    sizeBytes?: number;
    dataBase64?: string;
  }>();

  const taskId = body.taskId?.trim();
  const fileName = (body.fileName?.trim() || 'attachment').slice(0, 180);
  const mimeType = (body.mimeType?.trim() || 'application/octet-stream').slice(0, 120);
  const dataBase64 = body.dataBase64?.trim() ?? '';

  if (!taskId || !dataBase64) {
    return c.json({ error: '缺少 taskId 或附件内容' }, 400);
  }

  const approxBytes = Math.floor((dataBase64.length * 3) / 4);
  if (approxBytes > MAX_RAW_BYTES) {
    return c.json({ error: '单个附件不能超过 700 KB（图片会自动压缩后上传）' }, 413);
  }

  // Verify task belongs to this user
  const taskOwner = await c.env.DB.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?')
    .bind(taskId, user.id)
    .first<{ id: string }>();
  if (!taskOwner) {
    return c.json({ error: '任务尚未同步到服务器，请稍候重试上传' }, 404);
  }

  const id = body.id?.trim() || `att-${crypto.randomUUID()}`;
  const sizeBytes = typeof body.sizeBytes === 'number' && body.sizeBytes > 0 ? body.sizeBytes : approxBytes;
  const now = new Date().toISOString();

  await c.env.DB.prepare(
    `INSERT INTO task_attachments (
       id, user_id, task_id, file_name, mime_type, size_bytes, data_base64, created_at, updated_at, deleted_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
     ON CONFLICT(id) DO UPDATE SET
       file_name = excluded.file_name,
       mime_type = excluded.mime_type,
       size_bytes = excluded.size_bytes,
       data_base64 = excluded.data_base64,
       updated_at = excluded.updated_at,
       deleted_at = NULL
     WHERE task_attachments.user_id = excluded.user_id`,
  )
    .bind(id, user.id, taskId, fileName, mimeType, sizeBytes, dataBase64, now, now)
    .run();

  // Touch parent task updated_at so other clients pick up the new attachment metadata on delta sync
  await c.env.DB.prepare('UPDATE tasks SET updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(now, taskId, user.id)
    .run();

  const meta: TaskAttachmentMeta = {
    id,
    taskId,
    fileName,
    mimeType,
    sizeBytes,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
  };

  return c.json({ attachment: meta }, 201);
});

attachmentRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');

  const row = await c.env.DB.prepare(
    `SELECT * FROM task_attachments
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
  )
    .bind(id, user.id)
    .first<AttachmentRow>();

  if (!row) {
    return c.json({ error: '附件不存在或已删除' }, 404);
  }

  const bytes = base64ToUint8Array(row.data_base64);
  return new Response(bytes.buffer as ArrayBuffer, {
    status: 200,
    headers: {
      'Content-Type': row.mime_type,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(row.file_name)}`,
      'Cache-Control': 'private, max-age=86400',
    },
  });
});

attachmentRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  const id = c.req.param('id');
  const now = new Date().toISOString();

  const row = await c.env.DB.prepare(
    'SELECT task_id FROM task_attachments WHERE id = ? AND user_id = ?',
  )
    .bind(id, user.id)
    .first<{ task_id: string }>();

  if (!row) {
    return c.json({ error: '附件不存在' }, 404);
  }

  await c.env.DB.prepare(
    `UPDATE task_attachments
     SET deleted_at = ?, updated_at = ?, data_base64 = ''
     WHERE id = ? AND user_id = ?`,
  )
    .bind(now, now, id, user.id)
    .run();

  await c.env.DB.prepare('UPDATE tasks SET updated_at = ? WHERE id = ? AND user_id = ?')
    .bind(now, row.task_id, user.id)
    .run();

  return c.json({ ok: true });
});
