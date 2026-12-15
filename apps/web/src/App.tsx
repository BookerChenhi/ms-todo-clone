import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Label,
  Tooltip,
} from '@fluentui/react-components';
import {
  Add20Regular,
  Alert16Regular,
  ArrowSync20Regular,
  Attach16Regular,
  CalendarLtr20Regular,
  Checkmark16Filled,
  ChevronDown16Regular,
  ChevronRight16Regular,
  CloudCheckmark16Regular,
  CloudSync20Regular,
  Copy16Regular,
  Home20Regular,
  Navigation20Regular,
  Note16Regular,
  Search16Regular,
  Settings20Regular,
  SignOut20Regular,
  Star20Filled,
  Star20Regular,
  TextBulletListLtr20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  applyDueDateMyDayRule,
  getLocalTodayIsoDate,
  parseNaturalTaskInput,
  type SmartListKey,
  type Task,
  type TaskList,
} from '@todo/shared';
import {
  clearStoredSession,
  fetchCurrentUser,
  getApiBaseUrl,
  getAutoIcloudOnOpen,
  getLastIcloudTriggerMs,
  getScriptableName,
  loadStoredSession,
  logoutSession,
  markIcloudTriggeredNow,
  rotateBridgeToken,
  setApiBaseUrl,
  setAutoIcloudOnOpen,
  setScriptableName,
  type StoredSession,
} from './auth/authClient';
import { AuthScreen } from './components/AuthScreen';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { ensureUserDefaultList, getUserDb } from './db/localDb';
import {
  checkDueReminders,
  getNotificationPermission,
  playCompletionDing,
  requestNotificationPermission,
} from './notifications/reminderEngine';
import { AuthExpiredError, runDeltaSync } from './sync/client';

type ActiveView =
  | { kind: 'smart'; key: SmartListKey }
  | { kind: 'list'; listId: string };

const THEME_PALETTES = [
  { id: 'cobalt', name: '经典蓝', bg: 'linear-gradient(180deg, #4E6BA6 0%, #5F7DB8 100%)', swatch: '#5370AC' },
  { id: 'rose', name: '蔷薇粉', bg: 'linear-gradient(180deg, #A94B6E 0%, #BC5E81 100%)', swatch: '#B25275' },
  { id: 'teal', name: '青瓷绿', bg: 'linear-gradient(180deg, #2D7573 0%, #3C8A88 100%)', swatch: '#347F7D' },
  { id: 'indigo', name: '夜空靛', bg: 'linear-gradient(180deg, #3C4D7A 0%, #4E6091 100%)', swatch: '#425382' },
  { id: 'terracotta', name: '暖陶橙', bg: 'linear-gradient(180deg, #B35C44 0%, #C66F57 100%)', swatch: '#BC644C' },
  { id: 'slate', name: '深石墨', bg: 'linear-gradient(180deg, #323842 0%, #414854 100%)', swatch: '#3A404B' },
] as const;

const SMART_LIST_DEFAULTS: Record<SmartListKey, { title: string; bg: string }> = {
  'my-day': { title: '我的一天', bg: THEME_PALETTES[0].bg },
  important: { title: '重要', bg: THEME_PALETTES[1].bg },
  planned: { title: '已计划', bg: THEME_PALETTES[2].bg },
  tasks: { title: '任务', bg: THEME_PALETTES[3].bg },
};

// User-requested auto-refresh logic: once immediately on open, then every 30 minutes
const AUTO_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
const EDIT_SYNC_DEBOUNCE_MS = 1_200;
const REMINDER_CHECK_INTERVAL_MS = 15_000;
const ICLOUD_AUTO_TRIGGER_COOLDOWN_MS = 5 * 60_000;
const CUSTOM_THEME_STORAGE_KEY = 'ms_todo_view_themes_v1';

function formatChineseDate(date: Date): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(date);
}

function formatSyncTime(iso: string | null): string {
  if (!iso) return '尚未同步';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '已同步';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `已同步 ${hh}:${mm}`;
}

function formatReminderLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const mo = d.getMonth() + 1;
  const day = d.getDate();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${mo}月${day}日 ${hh}:${mm}`;
}

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPad|iPhone|iPod/.test(navigator.userAgent);
}

function buildScriptableTriggerUrl(scriptName: string): string {
  const returnUrl = new URL(window.location.href);
  returnUrl.searchParams.set('icloud_synced', '1');
  return `scriptable:///run/${encodeURIComponent(scriptName)}?returnUrl=${encodeURIComponent(
    returnUrl.toString(),
  )}`;
}

function loadSavedViewThemes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function App() {
  const [session, setSession] = useState<StoredSession | null>(() => loadStoredSession());

  useEffect(() => {
    if (!session) return;
    let active = true;
    void fetchCurrentUser(session.token)
      .then((freshUser) => {
        if (!active) return;
        if (!freshUser) {
          setSession(null);
        } else {
          setSession((prev) => (prev ? { ...prev, user: freshUser } : null));
        }
      })
      .catch(() => {
        // Offline: keep cached session working offline-first
      });
    return () => {
      active = false;
    };
  }, [session?.token]);

  if (!session) {
    return <AuthScreen onAuthenticated={(next) => setSession(next)} />;
  }

  return (
    <TodoWorkspace
      key={session.user.id}
      session={session}
      onUpdateBridgeToken={(bridgeToken) =>
        setSession((prev) =>
          prev ? { ...prev, user: { ...prev.user, bridgeToken } } : null,
        )
      }
      onSignedOut={() => {
        clearStoredSession();
        setSession(null);
      }}
    />
  );
}

interface TodoWorkspaceProps {
  session: StoredSession;
  onUpdateBridgeToken: (token: string) => void;
  onSignedOut: () => void;
}

function TodoWorkspace({ session, onUpdateBridgeToken, onSignedOut }: TodoWorkspaceProps) {
  const today = getLocalTodayIsoDate();
  const db = useMemo(() => getUserDb(session.user.id), [session.user.id]);

  const [activeView, setActiveView] = useState<ActiveView>({ kind: 'smart', key: 'my-day' });
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [nlpDismissedFor, setNlpDismissedFor] = useState<string | null>(null);
  const [newListTitle, setNewListTitle] = useState('');
  const [showCompleted, setShowCompleted] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [viewThemes, setViewThemes] = useState<Record<string, string>>(() => loadSavedViewThemes());

  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState(() => getApiBaseUrl());
  const [scriptableNameInput, setScriptableNameInput] = useState(() => getScriptableName());
  const [autoIcloudEnabled, setAutoIcloudEnabled] = useState(() => getAutoIcloudOnOpen());
  const [copiedToken, setCopiedToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());

  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);

  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const syncPendingRef = useRef(false);
  const editDebounceRef = useRef<number | null>(null);

  // Live Natural-Language Recognition (e.g. "tomorrow 2PM", "明天下午3点")
  const parsedInput = useMemo(() => {
    if (!newTaskTitle.trim() || nlpDismissedFor === newTaskTitle) {
      return null;
    }
    const parsed = parseNaturalTaskInput(newTaskTitle);
    return parsed.dueDate || parsed.reminderAt ? parsed : null;
  }, [newTaskTitle, nlpDismissedFor]);

  const showToast = useCallback((msg: string, durationMs = 2600) => {
    setSyncBanner(msg);
    window.setTimeout(() => {
      setSyncBanner((prev) => (prev === msg ? null : prev));
    }, durationMs);
  }, []);

  const performSync = useCallback(
    async (options?: { silent?: boolean }) => {
      if (syncInFlightRef.current) {
        syncPendingRef.current = true;
        await syncInFlightRef.current;
        return;
      }

      const run = (async () => {
        setSyncState('syncing');
        try {
          const result = await runDeltaSync(db, session.token);
          setLastSyncedAt(result.serverTime);
          setSyncState('idle');
          if (!options?.silent) {
            showToast(`同步完成（已合并 ${result.updatedCount} 条记录）`);
          }
        } catch (err) {
          if (err instanceof AuthExpiredError) {
            onSignedOut();
            return;
          }
          setSyncState('error');
          if (!options?.silent) {
            showToast(err instanceof Error ? err.message : '同步失败，请稍后重试', 4000);
          }
        } finally {
          syncInFlightRef.current = null;
          if (syncPendingRef.current) {
            syncPendingRef.current = false;
            void performSync({ silent: true });
          }
        }
      })();

      syncInFlightRef.current = run;
      await run;
    },
    [db, session.token, onSignedOut, showToast],
  );

  const scheduleAutoPush = useCallback(() => {
    if (editDebounceRef.current !== null) {
      window.clearTimeout(editDebounceRef.current);
    }
    editDebounceRef.current = window.setTimeout(() => {
      editDebounceRef.current = null;
      void performSync({ silent: true });
    }, EDIT_SYNC_DEBOUNCE_MS);
  }, [performSync]);

  // 1. Auto-refresh ONCE on open + every 30 minutes thereafter
  useEffect(() => {
    void ensureUserDefaultList(db, session.user.id).then(() => {
      void performSync({ silent: true });
    });

    const intervalId = window.setInterval(() => {
      if (navigator.onLine) {
        void performSync({ silent: true });
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
      if (editDebounceRef.current !== null) {
        window.clearTimeout(editDebounceRef.current);
      }
    };
  }, [db, session.user.id, performSync]);

  // 2. Optional iOS Scriptable auto-trigger on open
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('icloud_synced') === '1') {
      markIcloudTriggeredNow();
      url.searchParams.delete('icloud_synced');
      window.history.replaceState({}, '', url.toString());
      void performSync({ silent: false });
      return;
    }

    if (
      isIosDevice() &&
      getAutoIcloudOnOpen() &&
      Date.now() - getLastIcloudTriggerMs() > ICLOUD_AUTO_TRIGGER_COOLDOWN_MS
    ) {
      markIcloudTriggeredNow();
      window.location.href = buildScriptableTriggerUrl(getScriptableName());
    }
  }, [performSync]);

  const lists = useLiveQuery(
    () => db.taskLists.orderBy('sortOrder').filter((l) => l.deletedAt === null).toArray(),
    [db],
    [] as TaskList[],
  );

  const allTasks = useLiveQuery(
    () => db.tasks.orderBy('sortOrder').filter((t) => t.deletedAt === null).toArray(),
    [db],
    [] as Task[],
  );

  // 3. Windows / Desktop Push Notification reminder watcher (every 15 seconds)
  useEffect(() => {
    const runCheck = () => {
      const fired = checkDueReminders(allTasks, (taskId) => setSelectedTaskId(taskId));
      if (fired.length > 0 && fired[0]) {
        showToast(`⏰ 提醒时间到：${fired[0].title}`, 6000);
      }
    };
    runCheck();
    const timer = window.setInterval(runCheck, REMINDER_CHECK_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [allTasks, showToast]);

  const defaultListId = useMemo(
    () => lists.find((l) => l.isSystemDefault)?.id ?? `list-tasks-${session.user.id}`,
    [lists, session.user.id],
  );

  const customLists = useMemo(() => lists.filter((l) => !l.isSystemDefault), [lists]);
  const listTitleById = useMemo(
    () => new Map(lists.map((list) => [list.id, list.title])),
    [lists],
  );

  const counts = useMemo(() => {
    const active = allTasks.filter((t) => !t.isCompleted);
    const byList = new Map<string, number>();
    for (const task of active) {
      byList.set(task.listId, (byList.get(task.listId) ?? 0) + 1);
    }
    return {
      myDay: active.filter((t) => t.myDayDate === today).length,
      important: active.filter((t) => t.isImportant).length,
      planned: active.filter((t) => t.dueDate !== null).length,
      tasks: active.length,
      byList,
    };
  }, [allTasks, today]);

  const visibleTasks = useMemo(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase();
    return allTasks.filter((task) => {
      if (trimmedQuery) {
        const hay = `${task.title} ${task.notes}`.toLowerCase();
        if (!hay.includes(trimmedQuery)) return false;
      }
      if (activeView.kind === 'list') {
        return task.listId === activeView.listId;
      }
      switch (activeView.key) {
        case 'my-day':
          return task.myDayDate === today;
        case 'important':
          return task.isImportant;
        case 'planned':
          return task.dueDate !== null;
        case 'tasks':
        default:
          return true;
      }
    });
  }, [allTasks, activeView, searchQuery, today]);

  const activeTasks = useMemo(() => visibleTasks.filter((t) => !t.isCompleted), [visibleTasks]);
  const completedTasks = useMemo(() => visibleTasks.filter((t) => t.isCompleted), [visibleTasks]);

  const selectedTask = useMemo(
    () => allTasks.find((t) => t.id === selectedTaskId) ?? null,
    [allTasks, selectedTaskId],
  );

  const currentViewKey =
    activeView.kind === 'smart' ? `smart:${activeView.key}` : `list:${activeView.listId}`;

  const currentHeader = useMemo(() => {
    const customBg = viewThemes[currentViewKey];
    if (activeView.kind === 'smart') {
      const meta = SMART_LIST_DEFAULTS[activeView.key];
      return {
        title: meta.title,
        subtitle: activeView.key === 'my-day' ? formatChineseDate(new Date()) : null,
        bg: customBg ?? meta.bg,
      };
    }
    const list = lists.find((l) => l.id === activeView.listId);
    return {
      title: list?.title ?? '列表',
      subtitle: list?.appleCalendarId ? '已关联 iCloud 提醒事项列表' : null,
      bg: customBg ?? (list?.themeColor || THEME_PALETTES[0].bg),
    };
  }, [activeView, lists, viewThemes, currentViewKey]);

  function handleSelectTheme(bg: string) {
    const next = { ...viewThemes, [currentViewKey]: bg };
    setViewThemes(next);
    try {
      localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  async function handleAddTask(e: FormEvent) {
    e.preventDefault();
    const raw = newTaskTitle.trim();
    if (!raw) return;

    const now = new Date().toISOString();
    const targetListId = activeView.kind === 'list' ? activeView.listId : defaultListId;

    const recognized = parsedInput;
    const finalTitle = recognized ? recognized.cleanTitle : raw;
    const dueDate =
      recognized?.dueDate ??
      (activeView.kind === 'smart' && activeView.key === 'planned' ? today : null);
    const reminderAt = recognized?.reminderAt ?? null;

    if (reminderAt && notifPerm === 'default') {
      const p = await requestNotificationPermission();
      setNotifPerm(p);
    }

    const baseMyDay = activeView.kind === 'smart' && activeView.key === 'my-day' ? today : null;
    const myDayDate = applyDueDateMyDayRule(null, dueDate, baseMyDay, today);

    const task: Task = {
      id: `task-${crypto.randomUUID()}`,
      listId: targetListId,
      title: finalTitle,
      notes: '',
      isCompleted: false,
      completedAt: null,
      isImportant: activeView.kind === 'smart' && activeView.key === 'important',
      myDayDate,
      dueDate,
      dueHasTime: Boolean(recognized?.dueHasTime),
      reminderAt,
      recurrence: null,
      steps: [],
      attachments: [],
      appleReminderId: null,
      sortOrder: allTasks.length,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await db.tasks.put(task);
    setNewTaskTitle('');
    setNlpDismissedFor(null);
    scheduleAutoPush();
  }

  async function handleAddList(e: FormEvent) {
    e.preventDefault();
    const title = newListTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const id = `list-${crypto.randomUUID()}`;
    await db.taskLists.put({
      id,
      title,
      icon: 'list',
      themeColor: THEME_PALETTES[0].bg,
      groupId: null,
      isSystemDefault: false,
      appleCalendarId: null,
      sortOrder: lists.length,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    setNewListTitle('');
    setActiveView({ kind: 'list', listId: id });
    setSidebarOpen(false);
    scheduleAutoPush();
  }

  async function updateTask(task: Task, patch: Partial<Task>) {
    const nextDueDate = patch.dueDate !== undefined ? patch.dueDate : task.dueDate;
    const nextMyDayDate =
      patch.dueDate !== undefined
        ? applyDueDateMyDayRule(
            task.dueDate,
            nextDueDate,
            patch.myDayDate !== undefined ? patch.myDayDate : task.myDayDate,
            today,
          )
        : patch.myDayDate !== undefined
          ? patch.myDayDate
          : task.myDayDate;

    await db.tasks.put({
      ...task,
      ...patch,
      dueDate: nextDueDate,
      myDayDate: nextMyDayDate,
      updatedAt: new Date().toISOString(),
    });
    scheduleAutoPush();
  }

  async function handleToggleComplete(task: Task) {
    const next = !task.isCompleted;
    if (next) {
      playCompletionDing();
    }
    await updateTask(task, {
      isCompleted: next,
      completedAt: next ? new Date().toISOString() : null,
    });
  }

  async function handleDeleteTask(task: Task) {
    await updateTask(task, { deletedAt: new Date().toISOString() });
    if (selectedTaskId === task.id) {
      setSelectedTaskId(null);
    }
  }

  function handleSaveSyncSettings() {
    setApiBaseUrl(apiBaseInput);
    setScriptableName(scriptableNameInput);
    setAutoIcloudOnOpen(autoIcloudEnabled);
    setSyncDialogOpen(false);
    void performSync({ silent: false });
  }

  function handleTriggerIcloudSync() {
    markIcloudTriggeredNow();
    window.location.href = buildScriptableTriggerUrl(getScriptableName());
  }

  async function handleCopyBridgeToken() {
    try {
      await navigator.clipboard.writeText(session.user.bridgeToken);
      setCopiedToken(true);
      window.setTimeout(() => setCopiedToken(false), 2000);
    } catch {
      showToast('复制失败，请长按手动复制令牌');
    }
  }

  async function handleRotateBridgeToken() {
    setRotatingToken(true);
    try {
      const nextToken = await rotateBridgeToken(session.token);
      onUpdateBridgeToken(nextToken);
    } finally {
      setRotatingToken(false);
    }
  }

  async function handleLogout() {
    await logoutSession(session.token);
    onSignedOut();
  }

  function selectView(view: ActiveView) {
    setActiveView(view);
    setSidebarOpen(false);
  }

  function renderTaskRow(task: Task) {
    const activeSteps = task.steps.filter((s) => s.deletedAt === null);
    const doneSteps = activeSteps.filter((s) => s.isCompleted).length;
    const activeAtts = (task.attachments ?? []).filter((a) => a.deletedAt === null);
    const isOverdue = Boolean(!task.isCompleted && task.dueDate && task.dueDate < today);

    return (
      <div
        key={task.id}
        id={`task-row-${task.id}`}
        className={`task-row ${selectedTaskId === task.id ? 'selected' : ''}`}
        onClick={() => setSelectedTaskId(task.id)}
      >
        <button
          type="button"
          className={`task-check-btn ${task.isCompleted ? 'checked' : ''}`}
          aria-label={task.isCompleted ? '标记为未完成' : '标记为已完成'}
          onClick={(e) => {
            e.stopPropagation();
            void handleToggleComplete(task);
          }}
        >
          {task.isCompleted && <Checkmark16Filled />}
        </button>

        <div className="task-content">
          <div className={`task-title ${task.isCompleted ? 'completed' : ''}`}>{task.title}</div>
          <div className="task-meta">
            {activeView.kind === 'smart' && (
              <span className="task-meta-item">{listTitleById.get(task.listId) ?? '任务'}</span>
            )}
            {task.myDayDate === today &&
              !(activeView.kind === 'smart' && activeView.key === 'my-day') && (
                <span className="task-meta-item">
                  <WeatherSunny20Regular fontSize={14} /> 我的一天
                </span>
              )}
            {activeSteps.length > 0 && (
              <span className="task-meta-item">
                步骤 {doneSteps}/{activeSteps.length}
              </span>
            )}
            {task.dueDate && (
              <span className={`task-meta-item ${isOverdue ? 'overdue' : ''}`}>
                <CalendarLtr20Regular fontSize={14} /> {task.dueDate === today ? '今天' : task.dueDate}
              </span>
            )}
            {task.reminderAt && (
              <span className="task-meta-item reminder-chip">
                <Alert16Regular /> {formatReminderLabel(task.reminderAt)}
              </span>
            )}
            {task.notes && (
              <span className="task-meta-item">
                <Note16Regular /> 备注
              </span>
            )}
            {activeAtts.length > 0 && (
              <span className="task-meta-item">
                <Attach16Regular /> {activeAtts.length} 个附件
              </span>
            )}
            {task.appleReminderId && (
              <span className="task-meta-item" title="已同步至 iCloud 提醒事项">
                <CloudCheckmark16Regular /> iCloud
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          className={`task-star-btn ${task.isImportant ? 'important' : ''}`}
          aria-label={task.isImportant ? '取消重要标记' : '标记为重要'}
          onClick={(e) => {
            e.stopPropagation();
            void updateTask(task, { isImportant: !task.isImportant });
          }}
        >
          {task.isImportant ? <Star20Filled /> : <Star20Regular />}
        </button>
      </div>
    );
  }

  const avatarInitial = (session.user.displayName || session.user.username || 'U')
    .slice(0, 1)
    .toUpperCase();

  return (
    <div
      className="todo-shell"
      style={{ ['--todo-main-bg' as string]: currentHeader.bg }}
    >
      <div
        className={`mobile-backdrop ${sidebarOpen ? 'visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      {/* Left Mica Navigation Sidebar */}
      <aside className={`todo-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="任务列表导航">
        <div className="sidebar-brand">
          <div className="user-profile-row">
            <span className="user-avatar">{avatarInitial}</span>
            <div className="user-meta">
              <span className="user-display-name">{session.user.displayName}</span>
              <span className="sync-dot-label">
                <span className={`sync-dot ${syncState}`} />
                {syncState === 'syncing'
                  ? '正在同步...'
                  : syncState === 'error'
                    ? '离线 / 待重试'
                    : formatSyncTime(lastSyncedAt)}
              </span>
            </div>
          </div>

          <Tooltip content="立即与服务器同步（默认打开及每30分钟自动刷新）" relationship="label">
            <Button
              id="btn-sync-now"
              appearance="subtle"
              size="small"
              icon={<ArrowSync20Regular />}
              disabled={syncState === 'syncing'}
              onClick={() => void performSync({ silent: false })}
            />
          </Tooltip>
        </div>

        <div className="sidebar-search">
          <Input
            id="input-search-tasks"
            size="small"
            contentBefore={<Search16Regular />}
            placeholder="搜索"
            value={searchQuery}
            onChange={(_, data) => setSearchQuery(data.value)}
            style={{ width: '100%' }}
          />
        </div>

        <nav className="sidebar-nav">
          <button
            id="nav-my-day"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'my-day' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'my-day' })}
          >
            <WeatherSunny20Regular color="#5C7080" />
            <span className="nav-item-label">我的一天</span>
            {counts.myDay > 0 && <span className="nav-item-count">{counts.myDay}</span>}
          </button>

          <button
            id="nav-important"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'important' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'important' })}
          >
            <Star20Regular color="#AC395D" />
            <span className="nav-item-label">重要</span>
            {counts.important > 0 && <span className="nav-item-count">{counts.important}</span>}
          </button>

          <button
            id="nav-planned"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'planned' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'planned' })}
          >
            <CalendarLtr20Regular color="#2B7A78" />
            <span className="nav-item-label">已计划</span>
            {counts.planned > 0 && <span className="nav-item-count">{counts.planned}</span>}
          </button>

          <button
            id="nav-tasks"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'tasks' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'tasks' })}
          >
            <Home20Regular color="#2564CF" />
            <span className="nav-item-label">任务</span>
            {counts.tasks > 0 && <span className="nav-item-count">{counts.tasks}</span>}
          </button>

          <div className="sidebar-divider" />

          {customLists.map((list) => {
            const count = counts.byList.get(list.id) ?? 0;
            const isActive = activeView.kind === 'list' && activeView.listId === list.id;
            return (
              <button
                key={list.id}
                id={`nav-list-${list.id}`}
                type="button"
                className={`nav-item ${isActive ? 'active' : ''}`}
                onClick={() => selectView({ kind: 'list', listId: list.id })}
              >
                <TextBulletListLtr20Regular color="#2564CF" />
                <span className="nav-item-label">{list.title}</span>
                {count > 0 && <span className="nav-item-count">{count}</span>}
              </button>
            );
          })}
        </nav>

        <form className="new-list-form" onSubmit={(e) => void handleAddList(e)}>
          <Input
            id="input-new-list"
            size="small"
            appearance="underline"
            contentBefore={<Add20Regular />}
            placeholder="新建列表"
            value={newListTitle}
            onChange={(_, data) => setNewListTitle(data.value)}
            style={{ flex: 1 }}
          />
        </form>

        <div className="sidebar-footer">
          <Button
            id="btn-sync-settings"
            appearance="subtle"
            size="small"
            icon={<Settings20Regular />}
            onClick={() => setSyncDialogOpen(true)}
          >
            账号与设置
          </Button>
          <Tooltip content="退出登录" relationship="label">
            <Button
              id="btn-logout"
              appearance="subtle"
              size="small"
              icon={<SignOut20Regular />}
              onClick={() => void handleLogout()}
            />
          </Tooltip>
        </div>
      </aside>

      {/* Main Continuous Canvas */}
      <main className="todo-main">
        <header className="todo-main-header">
          <div className="todo-main-header-left">
            <Button
              id="btn-mobile-menu"
              className="mobile-menu-btn"
              appearance="subtle"
              icon={<Navigation20Regular color="#FFFFFF" />}
              onClick={() => setSidebarOpen(true)}
            />
            <div>
              <h1 className="todo-list-title">{currentHeader.title}</h1>
              {currentHeader.subtitle && (
                <p className="todo-list-subtitle">{currentHeader.subtitle}</p>
              )}
            </div>
          </div>

          <div className="todo-main-header-actions">
            <div className="theme-picker-row" aria-label="切换背景主题">
              {THEME_PALETTES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  title={p.name}
                  className={`theme-swatch ${currentHeader.bg === p.bg ? 'active' : ''}`}
                  style={{ background: p.swatch }}
                  onClick={() => handleSelectTheme(p.bg)}
                />
              ))}
            </div>
            {isIosDevice() && (
              <Tooltip content="唤起 Scriptable 同步 iCloud 提醒事项" relationship="label">
                <Button
                  id="btn-trigger-icloud"
                  appearance="subtle"
                  size="small"
                  icon={<CloudSync20Regular color="#FFFFFF" />}
                  style={{ color: '#FFFFFF', background: 'rgba(0,0,0,0.2)' }}
                  onClick={handleTriggerIcloudSync}
                >
                  同步 iCloud
                </Button>
              </Tooltip>
            )}
          </div>
        </header>

        {syncBanner && <div className="sync-status-banner">{syncBanner}</div>}

        {/* Dynamic Scrollable Middle Region — same continuous background */}
        <section className="todo-task-scroll" aria-label="任务列表">
          {activeTasks.length === 0 && completedTasks.length === 0 ? (
            <div className="empty-state-hint">
              <h2>专注于你的一天</h2>
              <p>
                在下方输入任务，试试直接输入「买牛奶 明天下午2点」或「Submit report tomorrow 2PM」，系统会自动识别截止日期与推送提醒。
              </p>
            </div>
          ) : (
            <>
              {activeTasks.map(renderTaskRow)}

              {completedTasks.length > 0 && (
                <>
                  <button
                    id="btn-toggle-completed"
                    type="button"
                    className="completed-toggle"
                    onClick={() => setShowCompleted((v) => !v)}
                  >
                    {showCompleted ? <ChevronDown16Regular /> : <ChevronRight16Regular />}
                    <span>已完成 {completedTasks.length}</span>
                  </button>
                  {showCompleted && completedTasks.map(renderTaskRow)}
                </>
              )}
            </>
          )}
        </section>

        {/* Bottom-Pinned Add Task Dock with Live Smart Date/Reminder Recognition */}
        <div className="add-task-dock">
          {parsedInput && (
            <div id="nlp-preview-bar" className="nlp-preview-bar">
              {parsedInput.dueDate && (
                <span className="nlp-pill">
                  <CalendarLtr20Regular fontSize={14} />
                  截止：{parsedInput.dueDate === today ? '今天（自动加入我的一天）' : parsedInput.dueDate}
                </span>
              )}
              {parsedInput.reminderAt && (
                <span className="nlp-pill">
                  <Alert16Regular />
                  提醒：{formatReminderLabel(parsedInput.reminderAt)}
                </span>
              )}
              <button
                type="button"
                className="nlp-pill nlp-pill-dismiss"
                title="忽略自动识别，按原文字保存"
                onClick={() => setNlpDismissedFor(newTaskTitle)}
              >
                × 保留原文
              </button>
            </div>
          )}

          <form className="add-task-box" onSubmit={(e) => void handleAddTask(e)}>
            <Add20Regular color="#2564CF" />
            <input
              id="input-add-task"
              className="add-task-input"
              type="text"
              placeholder="添加任务（支持自动识别如 tomorrow 2PM / 明天下午3点），回车保存"
              value={newTaskTitle}
              onChange={(e) => {
                setNewTaskTitle(e.target.value);
                if (nlpDismissedFor && e.target.value !== nlpDismissedFor) {
                  setNlpDismissedFor(null);
                }
              }}
            />
            {newTaskTitle.trim() && (
              <div className="add-task-tools">
                <Button type="submit" appearance="primary" size="small">
                  添加
                </Button>
              </div>
            )}
          </form>
        </div>
      </main>

      {/* Right Task Detail Drawer with Explicit ✓ Confirm & Ctrl+V Attachments */}
      {selectedTask && (
        <TaskDetailDrawer
          task={selectedTask}
          today={today}
          sessionToken={session.token}
          onEnsureSyncedBeforeUpload={() => performSync({ silent: true })}
          onSilentCommit={async (updated) => {
            await db.tasks.put(updated);
            scheduleAutoPush();
          }}
          onSaveAndClose={async (updated) => {
            await db.tasks.put(updated);
            setSelectedTaskId(null);
            showToast('✓ 已保存修改');
            void performSync({ silent: true });
          }}
          onDelete={handleDeleteTask}
          onClose={() => setSelectedTaskId(null)}
        />
      )}

      {/* Account, Notification & iCloud Sync Settings Dialog */}
      <Dialog open={syncDialogOpen} onOpenChange={(_, data) => setSyncDialogOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>账号、通知与 iCloud 同步设置</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <Label size="small">当前账号</Label>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>
                  {session.user.displayName}（@{session.user.username}）
                </div>
                <div style={{ fontSize: 12, color: '#605e5c', marginTop: 2 }}>
                  自动刷新策略：打开应用时自动刷新一次，之后每隔 30 分钟自动刷新一次。
                </div>
              </div>

              <div>
                <Label size="small">Windows / 浏览器系统推送提醒</Label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 4 }}>
                  <span style={{ fontSize: 12, color: '#605e5c' }}>
                    当前状态：
                    {notifPerm === 'granted'
                      ? '已开启（到期自动弹出系统通知）'
                      : notifPerm === 'denied'
                        ? '已被浏览器拦截（请在地址栏锁图标允许通知）'
                        : notifPerm === 'unsupported'
                          ? '当前环境不支持桌面通知'
                          : '尚未授权'}
                  </span>
                  {notifPerm !== 'granted' && notifPerm !== 'unsupported' && (
                    <Button
                      size="small"
                      appearance="secondary"
                      onClick={() => void requestNotificationPermission().then(setNotifPerm)}
                    >
                      立即授权通知
                    </Button>
                  )}
                </div>
              </div>

              <div>
                <Label size="small">我的专属 iOS Scriptable 同步令牌（每人独立隔离）</Label>
                <div className="bridge-token-box">
                  <code id="text-bridge-token" className="bridge-token-code">
                    {session.user.bridgeToken}
                  </code>
                  <Button
                    id="btn-copy-bridge-token"
                    size="small"
                    icon={<Copy16Regular />}
                    onClick={() => void handleCopyBridgeToken()}
                  >
                    {copiedToken ? '已复制' : '复制'}
                  </Button>
                </div>
                <div style={{ marginTop: 6, display: 'flex', gap: 8 }}>
                  <Button
                    size="small"
                    appearance="subtle"
                    disabled={rotatingToken}
                    onClick={() => void handleRotateBridgeToken()}
                  >
                    重置令牌
                  </Button>
                  <Button
                    size="small"
                    appearance="secondary"
                    icon={<CloudSync20Regular />}
                    onClick={handleTriggerIcloudSync}
                  >
                    立即唤起 iOS Scriptable 同步
                  </Button>
                </div>
              </div>

              <div>
                <Label htmlFor="input-scriptable-name" size="small">
                  iOS Scriptable 脚本名称
                </Label>
                <Input
                  id="input-scriptable-name"
                  value={scriptableNameInput}
                  onChange={(_, data) => setScriptableNameInput(data.value)}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </div>

              <Checkbox
                id="chk-auto-icloud-open"
                checked={autoIcloudEnabled}
                onChange={(_, data) => setAutoIcloudEnabled(Boolean(data.checked))}
                label="在 iPhone 上每次打开本应用时自动唤起 Scriptable 同步 iCloud（5 分钟冷却防循环）"
              />

              <div>
                <Label htmlFor="input-worker-url" size="small">
                  自定义服务器地址（同源部署保持留空）
                </Label>
                <Input
                  id="input-worker-url"
                  placeholder="留空即可使用当前域名"
                  value={apiBaseInput}
                  onChange={(_, data) => setApiBaseInput(data.value)}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setSyncDialogOpen(false)}>
                取消
              </Button>
              <Button appearance="primary" onClick={handleSaveSyncSettings}>
                保存设置
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
