import type { TaskAttachmentMeta } from '@todo/shared';
import { getApiBaseUrl } from '../auth/authClient';

const DEFAULT_MAX_UPLOAD_BYTES = 700 * 1024;
const IMAGE_COMPRESS_THRESHOLD = 420 * 1024;

let cachedMaxAttachmentBytes: number | null = null;

export async function getServerMaxAttachmentBytes(): Promise<number> {
  if (cachedMaxAttachmentBytes !== null) return cachedMaxAttachmentBytes;
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/health`);
    if (res.ok) {
      const data = (await res.json()) as { maxAttachmentBytes?: number };
      if (typeof data.maxAttachmentBytes === 'number' && data.maxAttachmentBytes > 0) {
        cachedMaxAttachmentBytes = data.maxAttachmentBytes;
        return cachedMaxAttachmentBytes;
      }
    }
  } catch {
    // ignore offline
  }
  return DEFAULT_MAX_UPLOAD_BYTES;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('读取文件失败'));
    reader.readAsDataURL(blob);
  });
}

async function compressImageIfNeeded(
  file: File,
  maxUploadBytes: number,
): Promise<{
  blob: Blob;
  mimeType: string;
  fileName: string;
}> {
  // Only compress large images aggressively when backend limit is small (e.g. D1 700KB) or image > 2MB
  const threshold = maxUploadBytes <= 1024 * 1024 ? IMAGE_COMPRESS_THRESHOLD : 2 * 1024 * 1024;
  if (!file.type.startsWith('image/') || file.size <= threshold) {
    return {
      blob: file,
      mimeType: file.type || 'application/octet-stream',
      fileName: file.name || `image-${Date.now()}.png`,
    };
  }

  return new Promise((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      const maxDim = 1600;
      let { width, height } = img;
      if (width > maxDim || height > maxDim) {
        const ratio = Math.min(maxDim / width, maxDim / height);
        width = Math.round(width * ratio);
        height = Math.round(height * ratio);
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve({ blob: file, mimeType: file.type, fileName: file.name });
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      canvas.toBlob(
        (compressed) => {
          if (compressed && compressed.size < file.size) {
            const base = (file.name || `pasted-${Date.now()}`).replace(/\.[^.]+$/, '');
            resolve({
              blob: compressed,
              mimeType: 'image/jpeg',
              fileName: `${base}.jpg`,
            });
          } else {
            resolve({ blob: file, mimeType: file.type, fileName: file.name });
          }
        },
        'image/jpeg',
        0.82,
      );
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve({ blob: file, mimeType: file.type, fileName: file.name });
    };
    img.src = objectUrl;
  });
}

const blobUrlCache = new Map<string, string>();

export async function uploadTaskAttachment(
  taskId: string,
  file: File,
  sessionToken: string,
): Promise<{ meta: TaskAttachmentMeta; localUrl: string }> {
  const maxBytes = await getServerMaxAttachmentBytes();
  const prepared = await compressImageIfNeeded(file, maxBytes);
  if (prepared.blob.size > maxBytes) {
    throw new Error(`文件过大：当前服务器单个附件上限为 ${formatFileSize(maxBytes)}`);
  }

  const dataBase64 = await blobToBase64(prepared.blob);
  const res = await fetch(`${getApiBaseUrl()}/api/attachments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionToken}`,
    },
    body: JSON.stringify({
      taskId,
      fileName: prepared.fileName,
      mimeType: prepared.mimeType,
      sizeBytes: prepared.blob.size,
      dataBase64,
    }),
  });

  if (!res.ok) {
    let message = `上传失败 (${res.status})`;
    try {
      const err = (await res.json()) as { error?: string };
      if (err.error) message = err.error;
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  const data = (await res.json()) as { attachment: TaskAttachmentMeta };
  const localUrl = URL.createObjectURL(prepared.blob);
  blobUrlCache.set(data.attachment.id, localUrl);
  return { meta: data.attachment, localUrl };
}

export async function loadAttachmentObjectUrl(
  attachmentId: string,
  sessionToken: string,
): Promise<string> {
  const cached = blobUrlCache.get(attachmentId);
  if (cached) return cached;

  const res = await fetch(`${getApiBaseUrl()}/api/attachments/${encodeURIComponent(attachmentId)}`, {
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });
  if (!res.ok) {
    throw new Error(`加载附件失败 (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  blobUrlCache.set(attachmentId, url);
  return url;
}

export async function deleteTaskAttachment(
  attachmentId: string,
  sessionToken: string,
): Promise<void> {
  const res = await fetch(`${getApiBaseUrl()}/api/attachments/${encodeURIComponent(attachmentId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${sessionToken}`,
    },
  });
  if (!res.ok && res.status !== 404) {
    throw new Error(`删除附件失败 (${res.status})`);
  }
  const cached = blobUrlCache.get(attachmentId);
  if (cached) {
    URL.revokeObjectURL(cached);
    blobUrlCache.delete(attachmentId);
  }
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
