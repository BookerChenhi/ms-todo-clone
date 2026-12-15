import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
} from 'react';
import { Button, Input, Label, Spinner, Tooltip } from '@fluentui/react-components';
import {
  Add20Regular,
  Alert20Regular,
  Attach20Regular,
  CalendarLtr20Regular,
  Checkmark16Filled,
  Checkmark20Regular,
  Delete20Regular,
  Dismiss20Regular,
  Star20Filled,
  Star20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import {
  applyDueDateMyDayRule,
  getLocalTodayIsoDate,
  type Task,
  type TaskAttachmentMeta,
} from '@todo/shared';
import {
  deleteTaskAttachment,
  formatFileSize,
  loadAttachmentObjectUrl,
  uploadTaskAttachment,
} from '../attachments/attachmentClient';
import {
  getNotificationPermission,
  requestNotificationPermission,
} from '../notifications/reminderEngine';

interface TaskDetailDrawerProps {
  task: Task;
  today: string;
  sessionToken: string;
  onEnsureSyncedBeforeUpload: () => Promise<void>;
  onSaveAndClose: (updated: Task) => Promise<void>;
  onSilentCommit: (updated: Task) => Promise<void>;
  onDelete: (task: Task) => Promise<void>;
  onClose: () => void;
}

function addDaysYmd(days: number): string {
  const now = new Date();
  const target = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  return getLocalTodayIsoDate(target);
}

function isoToLocalDateTimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${day}T${hh}:${mm}`;
}

function localDateTimeInputToIso(val: string): string | null {
  if (!val) return null;
  const d = new Date(val);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export function TaskDetailDrawer({
  task,
  today,
  sessionToken,
  onEnsureSyncedBeforeUpload,
  onSaveAndClose,
  onSilentCommit,
  onDelete,
  onClose,
}: TaskDetailDrawerProps) {
  const [draft, setDraft] = useState<Task>(task);
  const [newStepTitle, setNewStepTitle] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Sync draft when switching to a different task
  useEffect(() => {
    setDraft(task);
    setUploadError(null);
  }, [task.id]);

  // Load image attachment previews cleanly
  const activeAttachments = (draft.attachments ?? []).filter((a) => a.deletedAt === null);

  useEffect(() => {
    let cancelled = false;
    for (const att of activeAttachments) {
      if (!att.mimeType.startsWith('image/') || thumbUrls[att.id]) continue;
      void loadAttachmentObjectUrl(att.id, sessionToken)
        .then((url) => {
          if (!cancelled) {
            setThumbUrls((prev) => ({ ...prev, [att.id]: url }));
          }
        })
        .catch(() => {
          // ignore failed preview
        });
    }
    return () => {
      cancelled = true;
    };
  }, [activeAttachments, sessionToken, thumbUrls]);

  function updateDraftDueDate(nextDueDate: string | null) {
    setDraft((prev) => ({
      ...prev,
      dueDate: nextDueDate,
      myDayDate: applyDueDateMyDayRule(prev.dueDate, nextDueDate, prev.myDayDate, today),
      updatedAt: new Date().toISOString(),
    }));
  }

  async function updateDraftReminder(nextReminderIso: string | null) {
    if (nextReminderIso && notifPerm === 'default') {
      const result = await requestNotificationPermission();
      setNotifPerm(result);
    }
    setDraft((prev) => ({
      ...prev,
      reminderAt: nextReminderIso,
      updatedAt: new Date().toISOString(),
    }));
  }

  function handleAddStep(e: FormEvent) {
    e.preventDefault();
    const title = newStepTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    setDraft((prev) => ({
      ...prev,
      steps: [
        ...prev.steps,
        {
          id: `step-${crypto.randomUUID()}`,
          taskId: prev.id,
          title,
          isCompleted: false,
          sortOrder: prev.steps.length,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ],
      updatedAt: now,
    }));
    setNewStepTitle('');
  }

  function handleToggleStep(stepId: string) {
    const now = new Date().toISOString();
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === stepId ? { ...s, isCompleted: !s.isCompleted, updatedAt: now } : s,
      ),
      updatedAt: now,
    }));
  }

  async function handleFilesUpload(files: File[]) {
    if (files.length === 0) return;
    setUploading(true);
    setUploadError(null);
    try {
      // Save current draft locally and ensure task exists on D1 before attaching
      await onSilentCommit(draft);
      await onEnsureSyncedBeforeUpload();

      const addedMetas: TaskAttachmentMeta[] = [];
      const addedUrls: Record<string, string> = {};

      for (const file of files) {
        const { meta, localUrl } = await uploadTaskAttachment(draft.id, file, sessionToken);
        addedMetas.push(meta);
        if (meta.mimeType.startsWith('image/')) {
          addedUrls[meta.id] = localUrl;
        }
      }

      if (Object.keys(addedUrls).length > 0) {
        setThumbUrls((prev) => ({ ...prev, ...addedUrls }));
      }

      const now = new Date().toISOString();
      const updatedTask: Task = {
        ...draft,
        attachments: [...(draft.attachments ?? []), ...addedMetas],
        updatedAt: now,
      };
      setDraft(updatedTask);
      await onSilentCommit(updatedTask);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '附件上传失败');
    } finally {
      setUploading(false);
    }
  }

  function handlePaste(e: ClipboardEvent) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const files: File[] = [];
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item && item.kind === 'file') {
        const f = item.getAsFile();
        if (f) {
          const named =
            f.name && f.name !== 'image.png'
              ? f
              : new File([f], `screenshot-${new Date().toISOString().replace(/[:.]/g, '-')}.png`, {
                  type: f.type || 'image/png',
                });
          files.push(named);
        }
      }
    }
    if (files.length > 0) {
      e.preventDefault();
      void handleFilesUpload(files);
    }
  }

  async function handleOpenAttachment(att: TaskAttachmentMeta) {
    try {
      const url = await loadAttachmentObjectUrl(att.id, sessionToken);
      if (att.mimeType.startsWith('image/')) {
        setLightbox({ url, name: att.fileName });
      } else {
        const a = document.createElement('a');
        a.href = url;
        a.download = att.fileName;
        a.click();
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '打开附件失败');
    }
  }

  async function handleRemoveAttachment(att: TaskAttachmentMeta) {
    try {
      await deleteTaskAttachment(att.id, sessionToken);
      const now = new Date().toISOString();
      const updatedTask: Task = {
        ...draft,
        attachments: (draft.attachments ?? []).map((a) =>
          a.id === att.id ? { ...a, deletedAt: now, updatedAt: now } : a,
        ),
        updatedAt: now,
      };
      setDraft(updatedTask);
      await onSilentCommit(updatedTask);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '删除附件失败');
    }
  }

  async function handleConfirmSave() {
    const finalTask: Task = {
      ...draft,
      title: draft.title.trim() || task.title,
      myDayDate: applyDueDateMyDayRule(task.dueDate, draft.dueDate, draft.myDayDate, today),
      updatedAt: new Date().toISOString(),
    };
    await onSaveAndClose(finalTask);
  }

  const tomorrowYmd = addDaysYmd(1);
  const nextWeekYmd = addDaysYmd(7);

  function setQuickReminderLaterToday() {
    const d = new Date();
    d.setHours(d.getHours() + 3, 0, 0, 0);
    void updateDraftReminder(d.toISOString());
  }

  function setQuickReminderTomorrowMorning() {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
    void updateDraftReminder(d.toISOString());
  }

  function setQuickReminderNextWeek() {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    d.setHours(9, 0, 0, 0);
    void updateDraftReminder(d.toISOString());
  }

  return (
    <>
      <aside
        className="todo-detail"
        aria-label="任务详情"
        onPaste={handlePaste}
      >
        <div className="detail-topbar">
          <span className="detail-topbar-title">任务详情</span>
          <div className="detail-topbar-actions">
            <Tooltip content="保存修改并关闭" relationship="label">
              <Button
                id="btn-detail-confirm"
                appearance="primary"
                size="small"
                icon={<Checkmark20Regular />}
                onClick={() => void handleConfirmSave()}
              >
                完成
              </Button>
            </Tooltip>
            <Tooltip content="关闭" relationship="label">
              <Button
                id="btn-close-detail"
                appearance="subtle"
                size="small"
                icon={<Dismiss20Regular />}
                onClick={onClose}
              />
            </Tooltip>
          </div>
        </div>

        <div className="detail-scroll">
          {/* Title + Steps Card */}
          <div className="detail-card">
            <div className="detail-header-row">
              <button
                type="button"
                className={`task-check-btn ${draft.isCompleted ? 'checked' : ''}`}
                onClick={() => {
                  const next = !draft.isCompleted;
                  setDraft((prev) => ({
                    ...prev,
                    isCompleted: next,
                    completedAt: next ? new Date().toISOString() : null,
                  }));
                }}
              >
                {draft.isCompleted && <Checkmark16Filled />}
              </button>
              <input
                id="input-detail-title"
                className="detail-title-input"
                autoComplete="off"
                value={draft.title}
                onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
              />
              <button
                type="button"
                className={`task-star-btn ${draft.isImportant ? 'important' : ''}`}
                onClick={() =>
                  setDraft((prev) => ({ ...prev, isImportant: !prev.isImportant }))
                }
              >
                {draft.isImportant ? <Star20Filled /> : <Star20Regular />}
              </button>
            </div>

            <div className="detail-step-list">
              {draft.steps
                .filter((s) => s.deletedAt === null)
                .map((step) => (
                  <div key={step.id} className="detail-step-row">
                    <button
                      type="button"
                      className={`task-check-btn ${step.isCompleted ? 'checked' : ''}`}
                      onClick={() => handleToggleStep(step.id)}
                    >
                      {step.isCompleted && <Checkmark16Filled />}
                    </button>
                    <span className={`detail-step-text ${step.isCompleted ? 'completed' : ''}`}>
                      {step.title}
                    </span>
                  </div>
                ))}
              <form autoComplete="off" onSubmit={handleAddStep}>
                <Input
                  id="input-add-step"
                  size="small"
                  appearance="underline"
                  autoComplete="off"
                  contentBefore={<Add20Regular />}
                  placeholder="添加步骤"
                  value={newStepTitle}
                  onChange={(_, data) => setNewStepTitle(data.value)}
                  style={{ width: '100%' }}
                />
              </form>
            </div>
          </div>

          {/* My Day Toggle */}
          <div className="detail-card">
            <button
              id="btn-toggle-my-day"
              type="button"
              className={`detail-action-btn ${draft.myDayDate === today ? 'active' : ''}`}
              onClick={() =>
                setDraft((prev) => ({
                  ...prev,
                  myDayDate: prev.myDayDate === today ? null : today,
                }))
              }
            >
              <WeatherSunny20Regular />
              <span>
                {draft.myDayDate === today ? '已添加到「我的一天」' : '添加到「我的一天」'}
              </span>
            </button>
          </div>

          {/* Remind Me (Windows Push Notification) */}
          <div className="detail-card">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
              <Label htmlFor="input-reminder-at" size="small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Alert20Regular fontSize={16} /> 提醒我（系统推送通知）
              </Label>
              {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                <Button
                  size="small"
                  appearance="subtle"
                  onClick={() => void requestNotificationPermission().then(setNotifPerm)}
                >
                  开启通知权限
                </Button>
              )}
            </div>
            <div className="quick-preset-row">
              <button type="button" className="preset-chip" onClick={setQuickReminderLaterToday}>
                3 小时后
              </button>
              <button
                type="button"
                className="preset-chip"
                onClick={setQuickReminderTomorrowMorning}
              >
                明天 09:00
              </button>
              <button type="button" className="preset-chip" onClick={setQuickReminderNextWeek}>
                下周 09:00
              </button>
              {draft.reminderAt && (
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => void updateDraftReminder(null)}
                >
                  清除提醒
                </button>
              )}
            </div>
            <input
              id="input-reminder-at"
              type="datetime-local"
              className="detail-date-input"
              value={isoToLocalDateTimeInput(draft.reminderAt)}
              onChange={(e) => void updateDraftReminder(localDateTimeInputToIso(e.target.value))}
            />
          </div>

          {/* Due Date (Strictly synced with My Day when Today) */}
          <div className="detail-card">
            <Label
              htmlFor="input-due-date"
              size="small"
              style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginBottom: 8 }}
            >
              <CalendarLtr20Regular fontSize={16} /> 截止日期（设为今天自动加入「我的一天」）
            </Label>
            <div className="quick-preset-row">
              <button
                id="btn-due-today"
                type="button"
                className={`preset-chip ${draft.dueDate === today ? 'active' : ''}`}
                onClick={() => updateDraftDueDate(today)}
              >
                今天
              </button>
              <button
                id="btn-due-tomorrow"
                type="button"
                className={`preset-chip ${draft.dueDate === tomorrowYmd ? 'active' : ''}`}
                onClick={() => updateDraftDueDate(tomorrowYmd)}
              >
                明天
              </button>
              <button
                type="button"
                className={`preset-chip ${draft.dueDate === nextWeekYmd ? 'active' : ''}`}
                onClick={() => updateDraftDueDate(nextWeekYmd)}
              >
                下周
              </button>
              {draft.dueDate && (
                <button
                  id="btn-due-clear"
                  type="button"
                  className="preset-chip"
                  onClick={() => updateDraftDueDate(null)}
                >
                  清除
                </button>
              )}
            </div>
            <input
              id="input-due-date"
              type="date"
              className="detail-date-input"
              value={draft.dueDate ?? ''}
              onChange={(e) => updateDraftDueDate(e.target.value || null)}
            />
          </div>

          {/* Notes + Ctrl+V Paste Image/File Attachments */}
          <div className="detail-card">
            <textarea
              id="input-detail-notes"
              className="detail-notes"
              placeholder="添加备注…（可直接 Ctrl+V 粘贴截图或文件上传同步）"
              value={draft.notes}
              onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
            />
            <div className="paste-hint">
              <span>支持 Ctrl+V 粘贴图片/文件（单文件 ≤ 700KB）</span>
              <Button
                id="btn-upload-attachment"
                size="small"
                appearance="subtle"
                icon={uploading ? <Spinner size="tiny" /> : <Attach20Regular />}
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                添加文件
              </Button>
              <input
                ref={fileInputRef}
                type="file"
                multiple
                style={{ display: 'none' }}
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = '';
                  void handleFilesUpload(files);
                }}
              />
            </div>

            {uploadError && (
              <div className="auth-error" style={{ marginTop: 8 }}>
                {uploadError}
              </div>
            )}

            {activeAttachments.length > 0 && (
              <div className="attachment-list">
                {activeAttachments.map((att) => {
                  const isImg = att.mimeType.startsWith('image/');
                  const previewUrl = thumbUrls[att.id];
                  const ext = att.fileName.split('.').pop()?.slice(0, 4).toUpperCase() || 'FILE';
                  return (
                    <div key={att.id} className="attachment-item">
                      {isImg && previewUrl ? (
                        <img
                          src={previewUrl}
                          alt={att.fileName}
                          className="attachment-thumb"
                          onClick={() => void handleOpenAttachment(att)}
                        />
                      ) : (
                        <span
                          className="attachment-file-badge"
                          onClick={() => void handleOpenAttachment(att)}
                          style={{ cursor: 'pointer' }}
                        >
                          {ext}
                        </span>
                      )}
                      <div className="attachment-info">
                        <div
                          className="attachment-name"
                          title={att.fileName}
                          onClick={() => void handleOpenAttachment(att)}
                        >
                          {att.fileName}
                        </div>
                        <div className="attachment-size">{formatFileSize(att.sizeBytes)}</div>
                      </div>
                      <Button
                        appearance="subtle"
                        size="small"
                        icon={<Dismiss20Regular />}
                        aria-label="删除附件"
                        onClick={() => void handleRemoveAttachment(att)}
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        <div className="detail-footer">
          <Button
            id="btn-detail-confirm-footer"
            appearance="primary"
            size="small"
            icon={<Checkmark20Regular />}
            onClick={() => void handleConfirmSave()}
          >
            √ 保存修改
          </Button>
          <span>多端实时云同步</span>
          <Button
            id="btn-delete-task"
            appearance="subtle"
            size="small"
            icon={<Delete20Regular />}
            onClick={() => void onDelete(draft)}
          />
        </div>
      </aside>

      {lightbox && (
        <div className="image-lightbox" onClick={() => setLightbox(null)}>
          <img src={lightbox.url} alt={lightbox.name} onClick={(e) => e.stopPropagation()} />
          <div className="image-lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span>{lightbox.name}</span>
            <Button
              size="small"
              appearance="primary"
              onClick={() => {
                const a = document.createElement('a');
                a.href = lightbox.url;
                a.download = lightbox.name;
                a.click();
              }}
            >
              下载原图
            </Button>
            <Button size="small" appearance="secondary" onClick={() => setLightbox(null)}>
              关闭
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
