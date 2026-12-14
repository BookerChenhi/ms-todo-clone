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
  ArrowSync20Regular,
  CalendarLtr20Regular,
  Checkmark16Filled,
  ChevronDown16Regular,
  ChevronRight16Regular,
  CloudCheckmark16Regular,
  CloudSync20Regular,
  Copy16Regular,
  Delete20Regular,
  Dismiss20Regular,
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
import { getLocalTodayIsoDate, type SmartListKey, type Task, type TaskList } from '@todo/shared';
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
import { ensureUserDefaultList, getUserDb } from './db/localDb';
import { AuthExpiredError, runDeltaSync } from './sync/client';

type ActiveView =
  | { kind: 'smart'; key: SmartListKey }
  | { kind: 'list'; listId: string };

const VIEW_THEMES: Record<SmartListKey, { title: string; bg: string }> = {
  'my-day': { title: '我的一天', bg: '#4E6B99' },
  important: { title: '重要', bg: '#AC395D' },
  planned: { title: '已计划', bg: '#2B7A78' },
  tasks: { title: '任务', bg: '#3E5FA8' },
};

const AUTO_SYNC_POLL_MS = 60_000;
const FOCUS_SYNC_THROTTLE_MS = 5_000;
const EDIT_SYNC_DEBOUNCE_MS = 1_200;
const ICLOUD_AUTO_TRIGGER_COOLDOWN_MS = 5 * 60_000;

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
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `已同步 ${hh}:${mm}:${ss}`;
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

export function App() {
  const [session, setSession] = useState<StoredSession | null>(() => loadStoredSession());

  // Validate stored session in background so revoked tokens sign out cleanly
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
        // Offline: keep cached local session working offline-first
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
  const [newListTitle, setNewListTitle] = useState('');
  const [newStepTitle, setNewStepTitle] = useState('');
  const [showCompleted, setShowCompleted] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState(() => getApiBaseUrl());
  const [scriptableNameInput, setScriptableNameInput] = useState(() => getScriptableName());
  const [autoIcloudEnabled, setAutoIcloudEnabled] = useState(() => getAutoIcloudOnOpen());
  const [copiedToken, setCopiedToken] = useState(false);
  const [rotatingToken, setRotatingToken] = useState(false);

  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);

  const syncInFlightRef = useRef(false);
  const syncPendingRef = useRef(false);
  const lastSyncCompletedMsRef = useRef(0);
  const editDebounceRef = useRef<number | null>(null);

  const performSync = useCallback(
    async (options?: { silent?: boolean; force?: boolean }) => {
      if (syncInFlightRef.current) {
        syncPendingRef.current = true;
        return;
      }
      if (
        !options?.force &&
        Date.now() - lastSyncCompletedMsRef.current < FOCUS_SYNC_THROTTLE_MS
      ) {
        return;
      }

      syncInFlightRef.current = true;
      setSyncState('syncing');
      if (!options?.silent) {
        setSyncBanner(null);
      }

      try {
        const result = await runDeltaSync(db, session.token);
        setLastSyncedAt(result.serverTime);
        setSyncState('idle');
        lastSyncCompletedMsRef.current = Date.now();
        if (!options?.silent) {
          setSyncBanner(`同步完成（已合并 ${result.updatedCount} 条记录）`);
          window.setTimeout(() => setSyncBanner(null), 2800);
        }
      } catch (err) {
        if (err instanceof AuthExpiredError) {
          onSignedOut();
          return;
        }
        setSyncState('error');
        if (!options?.silent) {
          setSyncBanner(err instanceof Error ? err.message : '同步失败，将在网络恢复后自动重试');
        }
      } finally {
        syncInFlightRef.current = false;
        if (syncPendingRef.current) {
          syncPendingRef.current = false;
          void performSync({ silent: true, force: true });
        }
      }
    },
    [db, session.token, onSignedOut],
  );

  const scheduleAutoPush = useCallback(() => {
    if (editDebounceRef.current !== null) {
      window.clearTimeout(editDebounceRef.current);
    }
    editDebounceRef.current = window.setTimeout(() => {
      editDebounceRef.current = null;
      void performSync({ silent: true, force: true });
    }, EDIT_SYNC_DEBOUNCE_MS);
  }, [performSync]);

  // 1. Ensure default list + auto-sync immediately on open
  useEffect(() => {
    void ensureUserDefaultList(db, session.user.id).then(() => {
      void performSync({ silent: true, force: true });
    });
  }, [db, session.user.id, performSync]);

  // 2. Auto-sync on tab visible, window focus, network online, and 60s background interval
  useEffect(() => {
    const onVisibleOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void performSync({ silent: true });
      }
    };
    const onOnline = () => {
      void performSync({ silent: true, force: true });
    };

    document.addEventListener('visibilitychange', onVisibleOrFocus);
    window.addEventListener('focus', onVisibleOrFocus);
    window.addEventListener('online', onOnline);

    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void performSync({ silent: true });
      }
    }, AUTO_SYNC_POLL_MS);

    return () => {
      document.removeEventListener('visibilitychange', onVisibleOrFocus);
      window.removeEventListener('focus', onVisibleOrFocus);
      window.removeEventListener('online', onOnline);
      window.clearInterval(timer);
      if (editDebounceRef.current !== null) {
        window.clearTimeout(editDebounceRef.current);
      }
    };
  }, [performSync]);

  // 3. Optional iOS Scriptable auto-trigger on open (with 5-min cooldown + return flag to avoid loops)
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get('icloud_synced') === '1') {
      markIcloudTriggeredNow();
      url.searchParams.delete('icloud_synced');
      window.history.replaceState({}, '', url.toString());
      void performSync({ silent: false, force: true });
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

  const currentHeader = useMemo(() => {
    if (activeView.kind === 'smart') {
      const meta = VIEW_THEMES[activeView.key];
      return {
        title: meta.title,
        subtitle: activeView.key === 'my-day' ? formatChineseDate(new Date()) : null,
        bg: meta.bg,
      };
    }
    const list = lists.find((l) => l.id === activeView.listId);
    return {
      title: list?.title ?? '列表',
      subtitle: list?.appleCalendarId ? '已关联 iCloud 提醒事项列表' : null,
      bg: list?.themeColor ?? '#3E5FA8',
    };
  }, [activeView, lists]);

  async function handleAddTask(e: FormEvent) {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title) return;

    const now = new Date().toISOString();
    const targetListId = activeView.kind === 'list' ? activeView.listId : defaultListId;

    const task: Task = {
      id: `task-${crypto.randomUUID()}`,
      listId: targetListId,
      title,
      notes: '',
      isCompleted: false,
      completedAt: null,
      isImportant: activeView.kind === 'smart' && activeView.key === 'important',
      myDayDate: activeView.kind === 'smart' && activeView.key === 'my-day' ? today : null,
      dueDate: activeView.kind === 'smart' && activeView.key === 'planned' ? today : null,
      dueHasTime: false,
      reminderAt: null,
      recurrence: null,
      steps: [],
      appleReminderId: null,
      sortOrder: allTasks.length,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await db.tasks.put(task);
    setNewTaskTitle('');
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
      themeColor: '#2564CF',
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
    await db.tasks.put({
      ...task,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
    scheduleAutoPush();
  }

  async function handleToggleComplete(task: Task) {
    const next = !task.isCompleted;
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

  async function handleAddStep(e: FormEvent) {
    e.preventDefault();
    if (!selectedTask) return;
    const title = newStepTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    await updateTask(selectedTask, {
      steps: [
        ...selectedTask.steps,
        {
          id: `step-${crypto.randomUUID()}`,
          taskId: selectedTask.id,
          title,
          isCompleted: false,
          sortOrder: selectedTask.steps.length,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ],
    });
    setNewStepTitle('');
  }

  async function handleToggleStep(stepId: string) {
    if (!selectedTask) return;
    const now = new Date().toISOString();
    await updateTask(selectedTask, {
      steps: selectedTask.steps.map((s) =>
        s.id === stepId ? { ...s, isCompleted: !s.isCompleted, updatedAt: now } : s,
      ),
    });
  }

  function handleSaveSyncSettings() {
    setApiBaseUrl(apiBaseInput);
    setScriptableName(scriptableNameInput);
    setAutoIcloudOnOpen(autoIcloudEnabled);
    setSyncDialogOpen(false);
    void performSync({ silent: false, force: true });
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
      setSyncBanner('复制失败，请长按手动复制令牌');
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
                <CalendarLtr20Regular fontSize={14} /> {task.dueDate}
              </span>
            )}
            {task.notes && (
              <span className="task-meta-item">
                <Note16Regular /> 备注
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
    <div className={`todo-shell ${selectedTask ? 'has-detail' : ''}`}>
      <div
        className={`mobile-backdrop ${sidebarOpen ? 'visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      {/* Left Navigation Sidebar */}
      <aside className={`todo-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="任务列表导航">
        <div className="sidebar-brand">
          <div className="user-profile-row">
            <span className="user-avatar">{avatarInitial}</span>
            <div className="user-meta">
              <span className="user-display-name">{session.user.displayName}</span>
              <span className="sync-dot-label">
                <span className={`sync-dot ${syncState}`} />
                {syncState === 'syncing'
                  ? '正在自动同步...'
                  : syncState === 'error'
                    ? '离线 / 待重试'
                    : formatSyncTime(lastSyncedAt)}
              </span>
            </div>
          </div>

          <Tooltip content="立即与服务器同步" relationship="label">
            <Button
              id="btn-sync-now"
              appearance="subtle"
              size="small"
              icon={<ArrowSync20Regular />}
              disabled={syncState === 'syncing'}
              onClick={() => void performSync({ silent: false, force: true })}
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
                <TextBulletListLtr20Regular color={list.themeColor || '#2564CF'} />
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
            账号与 iCloud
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

      {/* Main Task Area */}
      <main className="todo-main" style={{ ['--todo-main-bg' as string]: currentHeader.bg }}>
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

          {isIosDevice() && (
            <Tooltip content="唤起 Scriptable 同步 iCloud 提醒事项" relationship="label">
              <Button
                id="btn-trigger-icloud"
                appearance="subtle"
                size="small"
                icon={<CloudSync20Regular color="#FFFFFF" />}
                style={{ color: '#FFFFFF', background: 'rgba(255,255,255,0.18)' }}
                onClick={handleTriggerIcloudSync}
              >
                同步 iCloud
              </Button>
            </Tooltip>
          )}
        </header>

        {syncBanner && <div className="sync-status-banner">{syncBanner}</div>}

        <section className="todo-task-scroll" aria-label="任务列表">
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
        </section>

        <div className="add-task-dock">
          <form className="add-task-box" onSubmit={(e) => void handleAddTask(e)}>
            <Add20Regular color="#2564CF" />
            <input
              id="input-add-task"
              className="add-task-input"
              type="text"
              placeholder="添加任务，按回车保存（自动云同步）"
              value={newTaskTitle}
              onChange={(e) => setNewTaskTitle(e.target.value)}
            />
          </form>
        </div>
      </main>

      {/* Right Task Detail Inspector */}
      {selectedTask && (
        <aside className="todo-detail" aria-label="任务详情">
          <div className="detail-scroll">
            <div className="detail-card">
              <div className="detail-header-row">
                <button
                  type="button"
                  className={`task-check-btn ${selectedTask.isCompleted ? 'checked' : ''}`}
                  onClick={() => void handleToggleComplete(selectedTask)}
                >
                  {selectedTask.isCompleted && <Checkmark16Filled />}
                </button>
                <input
                  id="input-detail-title"
                  className="detail-title-input"
                  value={selectedTask.title}
                  onChange={(e) => void updateTask(selectedTask, { title: e.target.value })}
                />
                <button
                  type="button"
                  className={`task-star-btn ${selectedTask.isImportant ? 'important' : ''}`}
                  onClick={() =>
                    void updateTask(selectedTask, { isImportant: !selectedTask.isImportant })
                  }
                >
                  {selectedTask.isImportant ? <Star20Filled /> : <Star20Regular />}
                </button>
              </div>

              <div className="detail-step-list">
                {selectedTask.steps
                  .filter((s) => s.deletedAt === null)
                  .map((step) => (
                    <div key={step.id} className="detail-step-row">
                      <button
                        type="button"
                        className={`task-check-btn ${step.isCompleted ? 'checked' : ''}`}
                        onClick={() => void handleToggleStep(step.id)}
                      >
                        {step.isCompleted && <Checkmark16Filled />}
                      </button>
                      <span className={`detail-step-text ${step.isCompleted ? 'completed' : ''}`}>
                        {step.title}
                      </span>
                    </div>
                  ))}
                <form onSubmit={(e) => void handleAddStep(e)}>
                  <Input
                    id="input-add-step"
                    size="small"
                    appearance="underline"
                    contentBefore={<Add20Regular />}
                    placeholder="添加步骤"
                    value={newStepTitle}
                    onChange={(_, data) => setNewStepTitle(data.value)}
                    style={{ width: '100%' }}
                  />
                </form>
              </div>
            </div>

            <div className="detail-card">
              <button
                id="btn-toggle-my-day"
                type="button"
                className={`detail-action-btn ${selectedTask.myDayDate === today ? 'active' : ''}`}
                onClick={() =>
                  void updateTask(selectedTask, {
                    myDayDate: selectedTask.myDayDate === today ? null : today,
                  })
                }
              >
                <WeatherSunny20Regular />
                <span>
                  {selectedTask.myDayDate === today ? '已添加到「我的一天」' : '添加到「我的一天」'}
                </span>
              </button>
            </div>

            <div className="detail-card">
              <Label
                htmlFor="input-due-date"
                size="small"
                style={{ display: 'block', marginBottom: 6 }}
              >
                截止日期
              </Label>
              <input
                id="input-due-date"
                type="date"
                value={selectedTask.dueDate ?? ''}
                onChange={(e) =>
                  void updateTask(selectedTask, { dueDate: e.target.value || null })
                }
                style={{
                  width: '100%',
                  border: '1px solid #d1d1d1',
                  borderRadius: 4,
                  padding: '6px 8px',
                  fontFamily: 'inherit',
                }}
              />
            </div>

            <div className="detail-card">
              <textarea
                id="input-detail-notes"
                className="detail-notes"
                placeholder="添加备注..."
                value={selectedTask.notes}
                onChange={(e) => void updateTask(selectedTask, { notes: e.target.value })}
              />
            </div>
          </div>

          <div className="detail-footer">
            <Button
              id="btn-close-detail"
              appearance="subtle"
              size="small"
              icon={<Dismiss20Regular />}
              onClick={() => setSelectedTaskId(null)}
            />
            <span>
              {selectedTask.appleReminderId ? '已绑定 iCloud 提醒事项' : '已启用自动云同步'}
            </span>
            <Button
              id="btn-delete-task"
              appearance="subtle"
              size="small"
              icon={<Delete20Regular />}
              onClick={() => void handleDeleteTask(selectedTask)}
            />
          </div>
        </aside>
      )}

      {/* Account & iCloud Sync Dialog */}
      <Dialog open={syncDialogOpen} onOpenChange={(_, data) => setSyncDialogOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>账号与 iCloud 同步设置</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <Label size="small">当前账号</Label>
                <div style={{ fontSize: 14, fontWeight: 600, marginTop: 2 }}>
                  {session.user.displayName}（@{session.user.username}）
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
