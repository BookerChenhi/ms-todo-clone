import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
} from 'react';
import { Button, Input, Label, Spinner, Tooltip } from '@fluentui/react-components';
import {
  Add20Regular,
  Alert20Regular,
  ArrowRepeatAll20Regular,
  Attach20Regular,
  CalendarLtr20Regular,
  Checkmark16Filled,
  Checkmark20Regular,
  Delete20Regular,
  Dismiss16Regular,
  Dismiss20Regular,
  Sparkle16Regular,
  Star20Filled,
  Star20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import {
  applyDueDateMyDayRule,
  extractTaskHashtags,
  formatRecurrenceLabel,
  getLocalTodayIsoDate,
  type RecurrenceFrequency,
  type RecurrenceRule,
  type Task,
  type TaskAttachmentMeta,
} from '@todo/shared';
import {
  deleteTaskAttachment,
  formatFileSize,
  loadAttachmentObjectUrl,
  uploadTaskAttachment,
} from '../attachments/attachmentClient';
import { IS_LOCAL_OFFLINE_BUILD } from '../config/appMode';
import { translate, useAppLanguage } from '../i18n';
import {
  getNotificationPermission,
  requestNotificationPermission,
} from '../notifications/reminderEngine';

interface TaskDetailDrawerProps {
  task: Task;
  today: string;
  userId: string;
  sessionToken: string;
  onEnsureSyncedBeforeUpload: () => Promise<void>;
  onSaveAndClose: (updated: Task) => Promise<void>;
  onSilentCommit: (updated: Task) => Promise<void>;
  onDelete: (task: Task) => Promise<void>;
  onSelectTag?: (tag: string) => void;
  onAiBreakdownSubsteps?: (task: Task) => Promise<string[]>;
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
  userId,
  sessionToken,
  onEnsureSyncedBeforeUpload,
  onSaveAndClose,
  onSilentCommit,
  onDelete,
  onSelectTag,
  onAiBreakdownSubsteps,
  onClose,
}: TaskDetailDrawerProps) {
  const [lang] = useAppLanguage();
  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);

  const [draft, setDraft] = useState<Task>(task);
  const [newStepTitle, setNewStepTitle] = useState('');
  const [aiBreakdownBusy, setAiBreakdownBusy] = useState(false);
  const [aiBreakdownError, setAiBreakdownError] = useState<string | null>(null);
  const [showCustomRecurrence, setShowCustomRecurrence] = useState(
    () => Boolean(task.recurrence && (task.recurrence.interval > 1 || (task.recurrence.daysOfWeek?.length ?? 0) > 0)),
  );
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [thumbUrls, setThumbUrls] = useState<Record<string, string>>({});
  const [lightbox, setLightbox] = useState<{ url: string; name: string } | null>(null);
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setDraft(task);
    setUploadError(null);
    setAiBreakdownError(null);
    setShowCustomRecurrence(
      Boolean(task.recurrence && (task.recurrence.interval > 1 || (task.recurrence.daysOfWeek?.length ?? 0) > 0)),
    );
  }, [task.id]);

  const activeAttachments = (draft.attachments ?? []).filter((a) => a.deletedAt === null);

  useEffect(() => {
    let cancelled = false;
    for (const att of activeAttachments) {
      if (!att.mimeType.startsWith('image/') || thumbUrls[att.id]) continue;
      void loadAttachmentObjectUrl(att.id, sessionToken, userId)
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
  }, [activeAttachments, sessionToken, userId, thumbUrls]);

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

  function handleAddStep() {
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

  async function handleAiBreakdownSteps() {
    if (!onAiBreakdownSubsteps || aiBreakdownBusy) return;
    setAiBreakdownBusy(true);
    setAiBreakdownError(null);
    try {
      const titles = await onAiBreakdownSubsteps(draft);
      if (titles.length === 0) return;
      const now = new Date().toISOString();
      const baseOrder = draft.steps.length;
      const added = titles.map((title, idx) => ({
        id: `step-${crypto.randomUUID()}`,
        taskId: draft.id,
        title,
        isCompleted: false,
        sortOrder: baseOrder + idx,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }));
      const nextTask: Task = {
        ...draft,
        steps: [...draft.steps, ...added],
        updatedAt: now,
      };
      setDraft(nextTask);
      await onSilentCommit(nextTask);
    } catch (err) {
      setAiBreakdownError(
        err instanceof Error ? err.message : lang === 'en' ? 'AI breakdown failed' : 'AI 拆解失败',
      );
    } finally {
      setAiBreakdownBusy(false);
    }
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

  function handleEditStepTitle(stepId: string, nextTitle: string) {
    const now = new Date().toISOString();
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === stepId ? { ...s, title: nextTitle, updatedAt: now } : s,
      ),
      updatedAt: now,
    }));
  }

  function handleCommitStepEdit(stepId: string) {
    const now = new Date().toISOString();
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.map((s) => {
        if (s.id !== stepId) return s;
        const trimmed = s.title.trim();
        if (!trimmed) {
          return { ...s, title: '', deletedAt: now, updatedAt: now };
        }
        return { ...s, title: trimmed, updatedAt: now };
      }),
      updatedAt: now,
    }));
  }

  function handleDeleteStep(stepId: string) {
    const now = new Date().toISOString();
    setDraft((prev) => ({
      ...prev,
      steps: prev.steps.map((s) =>
        s.id === stepId ? { ...s, deletedAt: now, updatedAt: now } : s,
      ),
      updatedAt: now,
    }));
  }

  async function handleFilesUpload(files: File[]) {
    if (files.length === 0) return;
    setUploading(true);
    setUploadError(null);
    try {
      await onSilentCommit(draft);
      if (!IS_LOCAL_OFFLINE_BUILD) {
        await onEnsureSyncedBeforeUpload();
      }

      const addedMetas: TaskAttachmentMeta[] = [];
      const addedUrls: Record<string, string> = {};

      for (const file of files) {
        const { meta, localUrl } = await uploadTaskAttachment(draft.id, file, sessionToken, userId);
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
      const url = await loadAttachmentObjectUrl(att.id, sessionToken, userId);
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
      await deleteTaskAttachment(att.id, sessionToken, userId);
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
    const now = new Date().toISOString();
    // Auto-delete any step whose text was cleared to empty
    const cleanedSteps = draft.steps.map((s) => {
      if (s.deletedAt !== null) return s;
      const trimmed = s.title.trim();
      if (!trimmed) {
        return { ...s, title: '', deletedAt: now, updatedAt: now };
      }
      return { ...s, title: trimmed };
    });

    const finalTask: Task = {
      ...draft,
      title: draft.title.trim() || task.title,
      steps: cleanedSteps,
      myDayDate: applyDueDateMyDayRule(task.dueDate, draft.dueDate, draft.myDayDate, today),
      updatedAt: now,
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
      <aside className="todo-detail" aria-label={t('detailTitle')} onPaste={handlePaste}>
        <div className="detail-topbar">
          <span className="detail-topbar-title">{t('detailTitle')}</span>
          <div className="detail-topbar-actions">
            <Tooltip content={t('detailSaveCloseTooltip')} relationship="label">
              <Button
                id="btn-detail-confirm"
                appearance="primary"
                size="small"
                icon={<Checkmark20Regular />}
                onClick={() => void handleConfirmSave()}
              >
                {t('detailDone')}
              </Button>
            </Tooltip>
            <Tooltip content={t('detailCloseTooltip')} relationship="label">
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
          {/* Title + Editable Steps Card */}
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
                    <input
                      type="text"
                      className={`detail-step-input ${step.isCompleted ? 'completed' : ''}`}
                      autoComplete="off"
                      aria-autocomplete="none"
                      value={step.title}
                      placeholder={t('detailStepEmptyHint')}
                      onChange={(e) => handleEditStepTitle(step.id, e.target.value)}
                      onBlur={() => handleCommitStepEdit(step.id)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                    />
                    <Tooltip content={t('detailStepDeleteTooltip')} relationship="label">
                      <button
                        type="button"
                        className="detail-step-delete-btn"
                        aria-label={t('detailStepDeleteTooltip')}
                        onClick={() => handleDeleteStep(step.id)}
                      >
                        <Dismiss16Regular />
                      </button>
                    </Tooltip>
                  </div>
                ))}
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Input
                  id="input-add-step"
                  size="small"
                  appearance="underline"
                  autoComplete="off"
                  contentBefore={<Add20Regular />}
                  placeholder={t('detailAddStepPlaceholder')}
                  value={newStepTitle}
                  onChange={(_, data) => setNewStepTitle(data.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleAddStep();
                    }
                  }}
                  style={{ flex: 1 }}
                />
                {onAiBreakdownSubsteps && (
                  <Tooltip
                    content={
                      lang === 'en'
                        ? 'Use AI to break this task into actionable substeps'
                        : '使用 AI 将此任务自动拆解为可执行子步骤'
                    }
                    relationship="label"
                  >
                    <Button
                      id="btn-ai-breakdown-steps"
                      size="small"
                      appearance="subtle"
                      icon={aiBreakdownBusy ? <Spinner size="extra-tiny" /> : <Sparkle16Regular />}
                      disabled={aiBreakdownBusy}
                      onClick={() => void handleAiBreakdownSteps()}
                      style={{ flexShrink: 0, color: '#2564cf' }}
                    >
                      {lang === 'en' ? 'AI Steps' : 'AI 拆解'}
                    </Button>
                  </Tooltip>
                )}
              </div>
              {aiBreakdownError && (
                <div style={{ fontSize: 12, color: '#a4262c', marginTop: 4 }}>{aiBreakdownError}</div>
              )}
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
              <span>{draft.myDayDate === today ? t('detailInMyDay') : t('detailAddMyDay')}</span>
            </button>
          </div>

          {/* Remind Me (Windows Native / Browser Push Notification) */}
          <div className="detail-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <Label
                htmlFor="input-reminder-at"
                size="small"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Alert20Regular fontSize={16} /> {t('detailRemindLabel')}
              </Label>
              {notifPerm === 'native-desktop' ? (
                <span style={{ fontSize: 11, opacity: 0.78 }}>{t('detailRemindDesktopReady')}</span>
              ) : (
                notifPerm !== 'granted' &&
                notifPerm !== 'unsupported' && (
                  <Button
                    size="small"
                    appearance="subtle"
                    onClick={() => void requestNotificationPermission().then(setNotifPerm)}
                  >
                    {t('detailEnableNotifBtn')}
                  </Button>
                )
              )}
            </div>
            <div className="quick-preset-row">
              <button type="button" className="preset-chip" onClick={setQuickReminderLaterToday}>
                {t('detailPreset3h')}
              </button>
              <button
                type="button"
                className="preset-chip"
                onClick={setQuickReminderTomorrowMorning}
              >
                {t('detailPresetTomorrow9')}
              </button>
              <button type="button" className="preset-chip" onClick={setQuickReminderNextWeek}>
                {t('detailPresetNextWeek9')}
              </button>
              {draft.reminderAt && (
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => void updateDraftReminder(null)}
                >
                  {t('detailPresetClearRemind')}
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
              <CalendarLtr20Regular fontSize={16} /> {t('detailDueLabel')}
            </Label>
            <div className="quick-preset-row">
              <button
                id="btn-due-today"
                type="button"
                className={`preset-chip ${draft.dueDate === today ? 'active' : ''}`}
                onClick={() => updateDraftDueDate(today)}
              >
                {t('detailPresetToday')}
              </button>
              <button
                id="btn-due-tomorrow"
                type="button"
                className={`preset-chip ${draft.dueDate === tomorrowYmd ? 'active' : ''}`}
                onClick={() => updateDraftDueDate(tomorrowYmd)}
              >
                {t('detailPresetTomorrow')}
              </button>
              <button
                type="button"
                className={`preset-chip ${draft.dueDate === nextWeekYmd ? 'active' : ''}`}
                onClick={() => updateDraftDueDate(nextWeekYmd)}
              >
                {t('detailPresetNextWeek')}
              </button>
              {draft.dueDate && (
                <button
                  id="btn-due-clear"
                  type="button"
                  className="preset-chip"
                  onClick={() => updateDraftDueDate(null)}
                >
                  {t('detailPresetClear')}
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

          {/* Repeat / Recurrence (Daily / Weekdays / Weekly / Monthly / Yearly / Custom) */}
          <div className="detail-card">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                marginBottom: 8,
              }}
            >
              <Label size="small" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ArrowRepeatAll20Regular fontSize={16} />
                {lang === 'en' ? 'Repeat' : '重复循环'}
              </Label>
              {draft.recurrence && (
                <span style={{ fontSize: 11, opacity: 0.85, fontWeight: 500 }}>
                  {formatRecurrenceLabel(draft.recurrence, lang)}
                </span>
              )}
            </div>
            <div className="quick-preset-row">
              {(
                [
                  { freq: 'daily', zh: '每天', en: 'Daily' },
                  { freq: 'weekdays', zh: '工作日', en: 'Weekdays' },
                  { freq: 'weekly', zh: '每周', en: 'Weekly' },
                  { freq: 'monthly', zh: '每月', en: 'Monthly' },
                  { freq: 'yearly', zh: '每年', en: 'Yearly' },
                ] as Array<{ freq: RecurrenceFrequency; zh: string; en: string }>
              ).map((opt) => {
                const isActive =
                  draft.recurrence?.frequency === opt.freq &&
                  (draft.recurrence?.interval ?? 1) === 1 &&
                  (draft.recurrence?.daysOfWeek?.length ?? 0) === 0;
                return (
                  <button
                    key={opt.freq}
                    type="button"
                    className={`preset-chip ${isActive ? 'active' : ''}`}
                    onClick={() => {
                      const nextRule: RecurrenceRule = { frequency: opt.freq, interval: 1 };
                      setShowCustomRecurrence(false);
                      setDraft((prev) => {
                        const nextDue = prev.dueDate ?? today;
                        return {
                          ...prev,
                          recurrence: nextRule,
                          dueDate: nextDue,
                          myDayDate: applyDueDateMyDayRule(prev.dueDate, nextDue, prev.myDayDate, today),
                          updatedAt: new Date().toISOString(),
                        };
                      });
                    }}
                  >
                    {lang === 'en' ? opt.en : opt.zh}
                  </button>
                );
              })}
              <button
                type="button"
                className={`preset-chip ${showCustomRecurrence ? 'active' : ''}`}
                onClick={() => {
                  setShowCustomRecurrence((v) => !v);
                  if (!draft.recurrence) {
                    setDraft((prev) => {
                      const nextDue = prev.dueDate ?? today;
                      return {
                        ...prev,
                        recurrence: { frequency: 'weekly', interval: 1 },
                        dueDate: nextDue,
                        myDayDate: applyDueDateMyDayRule(prev.dueDate, nextDue, prev.myDayDate, today),
                        updatedAt: new Date().toISOString(),
                      };
                    });
                  }
                }}
              >
                {lang === 'en' ? 'Custom' : '自定义'}
              </button>
              {draft.recurrence && (
                <button
                  type="button"
                  className="preset-chip"
                  onClick={() => {
                    setShowCustomRecurrence(false);
                    setDraft((prev) => ({
                      ...prev,
                      recurrence: null,
                      updatedAt: new Date().toISOString(),
                    }));
                  }}
                >
                  {lang === 'en' ? 'Never' : '不重复'}
                </button>
              )}
            </div>

            {showCustomRecurrence && draft.recurrence && (
              <div className="recurrence-custom-panel">
                <div className="recurrence-interval-row">
                  <span>{lang === 'en' ? 'Every' : '每'}</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="recurrence-interval-input"
                    value={draft.recurrence.interval}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(365, Number(e.target.value) || 1));
                      setDraft((prev) =>
                        prev.recurrence
                          ? {
                              ...prev,
                              recurrence: { ...prev.recurrence, interval: val },
                              updatedAt: new Date().toISOString(),
                            }
                          : prev,
                      );
                    }}
                  />
                  <select
                    className="recurrence-freq-select"
                    value={
                      draft.recurrence.frequency === 'weekdays'
                        ? 'daily'
                        : draft.recurrence.frequency
                    }
                    onChange={(e) => {
                      const freq = e.target.value as RecurrenceFrequency;
                      setDraft((prev) =>
                        prev.recurrence
                          ? {
                              ...prev,
                              recurrence: {
                                ...prev.recurrence,
                                frequency: freq,
                                daysOfWeek: freq === 'weekly' ? prev.recurrence.daysOfWeek : undefined,
                              },
                              updatedAt: new Date().toISOString(),
                            }
                          : prev,
                      );
                    }}
                  >
                    <option value="daily">{lang === 'en' ? 'Day(s)' : '天'}</option>
                    <option value="weekly">{lang === 'en' ? 'Week(s)' : '周'}</option>
                    <option value="monthly">{lang === 'en' ? 'Month(s)' : '个月'}</option>
                    <option value="yearly">{lang === 'en' ? 'Year(s)' : '年'}</option>
                  </select>
                </div>

                {draft.recurrence.frequency === 'weekly' && (
                  <div className="recurrence-weekdays-row">
                    {(lang === 'en'
                      ? ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
                      : ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
                    ).map((label, dayIdx) => {
                      const selected = (draft.recurrence?.daysOfWeek ?? []).includes(dayIdx);
                      return (
                        <button
                          key={dayIdx}
                          type="button"
                          className={`recurrence-weekday-btn ${selected ? 'active' : ''}`}
                          onClick={() => {
                            setDraft((prev) => {
                              if (!prev.recurrence) return prev;
                              const cur = prev.recurrence.daysOfWeek ?? [];
                              const nextDays = cur.includes(dayIdx)
                                ? cur.filter((d) => d !== dayIdx)
                                : [...cur, dayIdx].sort((a, b) => a - b);
                              return {
                                ...prev,
                                recurrence: {
                                  ...prev.recurrence,
                                  daysOfWeek: nextDays.length > 0 ? nextDays : undefined,
                                },
                                updatedAt: new Date().toISOString(),
                              };
                            });
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Clickable #Hashtags discovered in this task */}
          {extractTaskHashtags(draft).length > 0 && (
            <div className="detail-card">
              <Label size="small">{lang === 'en' ? 'Tags (#category)' : '所属标签（点击查看同类任务）'}</Label>
              <div className="detail-tag-bar">
                {extractTaskHashtags(draft).map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    className="task-hashtag-chip"
                    onClick={() => {
                      onSelectTag?.(tag);
                      onClose();
                    }}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Notes + Ctrl+V Paste Image/File Attachments */}
          <div className="detail-card">
            <textarea
              id="input-detail-notes"
              className="detail-notes"
              placeholder={t('detailNotesPlaceholder')}
              value={draft.notes}
              onChange={(e) => setDraft((prev) => ({ ...prev, notes: e.target.value }))}
            />
            <div className="paste-hint">
              <span>
                {IS_LOCAL_OFFLINE_BUILD ? t('detailPasteHintLocal') : t('detailPasteHintCloud')}
              </span>
              <Button
                id="btn-upload-attachment"
                size="small"
                appearance="subtle"
                icon={uploading ? <Spinner size="tiny" /> : <Attach20Regular />}
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
              >
                {t('detailAddFileBtn')}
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
                        aria-label={t('detailDeleteAttachment')}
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
            {t('detailSaveChanges')}
          </Button>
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
              {lang === 'en' ? 'Download' : '下载原图'}
            </Button>
            <Button size="small" appearance="secondary" onClick={() => setLightbox(null)}>
              {t('detailCloseTooltip')}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
