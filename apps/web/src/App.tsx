import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogBody,
  DialogContent,
  DialogSurface,
  DialogTitle,
  Input,
  Label,
  Switch,
  Tooltip,
} from '@fluentui/react-components';
import {
  Add20Regular,
  Alert16Regular,
  ArrowRepeatAll16Regular,
  ArrowSync20Regular,
  Attach16Regular,
  CalendarLtr20Regular,
  Checkmark16Filled,
  Checkmark20Regular,
  ChevronDown16Regular,
  ChevronRight16Regular,
  Delete16Regular,
  Dismiss20Regular,
  Edit16Regular,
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
  computeNextDueDate,
  computeNextReminderAt,
  extractTaskHashtags,
  formatRecurrenceLabel,
  getLocalTodayIsoDate,
  normalizeTag,
  parseNaturalTaskInput,
  sortTasksByDueTime,
  splitTextWithHashtags,
  taskHasHashtag,
  type ServerCapabilities,
  type SmartListKey,
  type Task,
  type TaskList,
} from '@todo/shared';
import {
  clearStoredSession,
  fetchBridgeToken,
  fetchCurrentUser,
  fetchServerCapabilities,
  getApiBaseUrl,
  getIcloudScriptName,
  getIcloudSyncEnabled,
  loadSavedAccounts,
  loadStoredSession,
  logoutSession,
  removeSavedAccount,
  revokeBridgeToken,
  rotateBridgeToken,
  setApiBaseUrl,
  setIcloudScriptName,
  setIcloudSyncEnabled,
  switchToSavedAccount,
  type StoredSession,
} from './auth/authClient';
import { AuthScreen } from './components/AuthScreen';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { IS_LOCAL_OFFLINE_BUILD } from './config/appMode';
import {
  ensureCleanSyncEpoch,
  ensureUserDefaultList,
  getUserDb,
  markEntitiesDirty,
  markEntityDirty,
} from './db/localDb';
import {
  checkDesktopUpdates,
  getDesktopState,
  installDesktopUpdate,
  isDesktopApp,
  resampleDesktopWallpaper,
  setDesktopColorMode,
  setDesktopStickOpacity,
  subscribeDesktopState,
  toggleDesktopStickMode,
  type DesktopAppState,
  type DesktopColorMode,
  type DesktopUpdateInfo,
} from './desktop/desktopBridge';
import { translate, useAppLanguage } from './i18n';
import {
  checkDueReminders,
  getNotificationPermission,
  playCompletionDing,
  requestNotificationPermission,
  sendTestPushNotification,
} from './notifications/reminderEngine';
import { AuthExpiredError, runDeltaSync } from './sync/client';

type ActiveView =
  | { kind: 'smart'; key: SmartListKey }
  | { kind: 'list'; listId: string }
  | { kind: 'tag'; tag: string };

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

const AUTO_REFRESH_INTERVAL_MS = 30 * 60 * 1000;
const REMINDER_CHECK_INTERVAL_MS = 15_000;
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
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `已同步 ${hh}:${mm}:${ss}`;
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

function loadSavedViewThemes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CUSTOM_THEME_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

const LOCAL_OFFLINE_SESSION: StoredSession = {
  token: 'local-offline',
  user: {
    id: 'local-offline',
    username: 'local',
    displayName: '本地离线版',
    createdAt: '2026-01-01T00:00:00.000Z',
  },
};

export function App() {
  const [session, setSession] = useState<StoredSession | null>(() =>
    IS_LOCAL_OFFLINE_BUILD ? LOCAL_OFFLINE_SESSION : loadStoredSession(),
  );

  useEffect(() => {
    if (IS_LOCAL_OFFLINE_BUILD || !session) return;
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
      onSwitchAccount={(next) => setSession(next)}
      onOpenAccountSwitcher={() => {
        clearStoredSession();
        setSession(null);
      }}
      onSignedOut={() => {
        removeSavedAccount(session.user.id);
        clearStoredSession();
        setSession(null);
      }}
    />
  );
}

interface TodoWorkspaceProps {
  session: StoredSession;
  onSwitchAccount: (next: StoredSession) => void;
  onOpenAccountSwitcher: () => void;
  onSignedOut: () => void;
}

interface DeleteListFlow {
  list: TaskList;
  step: 1 | 2 | 3;
}

function TodoWorkspace({
  session,
  onSwitchAccount,
  onOpenAccountSwitcher,
  onSignedOut,
}: TodoWorkspaceProps) {
  const [lang, setLang] = useAppLanguage();
  const t = useCallback((key: Parameters<typeof translate>[1]) => translate(lang, key), [lang]);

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

  // Rename & 3-step delete state for custom groups/lists
  const [renamingListId, setRenamingListId] = useState<string | null>(null);
  const [renamingTitle, setRenamingTitle] = useState('');
  const [deleteListFlow, setDeleteListFlow] = useState<DeleteListFlow | null>(null);

  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [apiBaseInput, setApiBaseInput] = useState(() => getApiBaseUrl());
  const [notifPerm, setNotifPerm] = useState(() => getNotificationPermission());
  const [savedAccounts, setSavedAccounts] = useState<StoredSession[]>(() => loadSavedAccounts());
  const [desktopState, setDesktopState] = useState<DesktopAppState | null>(null);
  const [updateInfo, setUpdateInfo] = useState<DesktopUpdateInfo | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateMessage, setUpdateMessage] = useState<string | null>(null);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);
  const [serverCapabilities, setServerCapabilities] = useState<ServerCapabilities>({
    deployment: IS_LOCAL_OFFLINE_BUILD ? 'local-offline' : 'unknown',
    maxAttachmentBytes: IS_LOCAL_OFFLINE_BUILD ? 25 * 1024 * 1024 : 700 * 1024,
    features: { icloudSync: false },
  });
  const [icloudEnabled, setIcloudEnabled] = useState(() => getIcloudSyncEnabled(session.user.id));
  const [icloudScriptName, setIcloudScriptNameState] = useState(() =>
    getIcloudScriptName(session.user.id),
  );
  const [bridgeToken, setBridgeToken] = useState<string>('');
  const [bridgeBusy, setBridgeBusy] = useState(false);
  const [bridgeError, setBridgeError] = useState<string | null>(null);

  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncBanner, setSyncBanner] = useState<string | null>(null);

  const syncInFlightRef = useRef<Promise<void> | null>(null);
  const syncPendingRef = useRef(false);
  const userNavigatedRef = useRef(false);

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
      if (IS_LOCAL_OFFLINE_BUILD) {
        setSyncState('idle');
        if (!options?.silent) {
          showToast(lang === 'en' ? 'Saved locally on this device' : '数据已实时保存在本机');
        }
        return;
      }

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
            showToast(
              lang === 'en'
                ? `Synced (${result.durationMs}ms, ${result.updatedCount} updated)`
                : `同步完成（${result.durationMs}ms，更新 ${result.updatedCount} 条）`,
            );
          }
        } catch (err) {
          if (err instanceof AuthExpiredError) {
            onSignedOut();
            return;
          }
          setSyncState('error');
          if (!options?.silent) {
            showToast(err instanceof Error ? err.message : '同步失败，将在恢复网络后自动重试', 4000);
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
    [db, session.token, onSignedOut, showToast, lang],
  );

  const triggerImmediateSync = useCallback(() => {
    if (IS_LOCAL_OFFLINE_BUILD) return;
    void performSync({ silent: true });
  }, [performSync]);

  // Desktop state sync (Tauri v2 Windows Stick Mode + Native Notifications + Auto-Updater)
  useEffect(() => {
    if (!isDesktopApp()) return;
    setNotifPerm('native-desktop');
    void getDesktopState().then((st) => {
      if (st) {
        setDesktopState(st);
        if (st.updateInfo) setUpdateInfo(st.updateInfo);
      }
    });
    return subscribeDesktopState((st) => {
      setDesktopState(st);
      if (st.updateInfo) setUpdateInfo(st.updateInfo);
    });
  }, []);

  // 1. Clean epoch reset (once) -> ensure default list -> immediate sync on open + 30-min refresh
  useEffect(() => {
    if (IS_LOCAL_OFFLINE_BUILD) {
      void ensureUserDefaultList(db, session.user.id, true);
      return;
    }

    void ensureCleanSyncEpoch(db, session.user.id)
      .then(() => ensureUserDefaultList(db, session.user.id))
      .then(() => performSync({ silent: true }));

    const onOnline = () => {
      void performSync({ silent: true });
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'r') {
        e.preventDefault();
        void performSync({ silent: false });
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('keydown', onKeyDown);

    const intervalId = window.setInterval(() => {
      if (navigator.onLine) {
        void performSync({ silent: true });
      }
    }, AUTO_REFRESH_INTERVAL_MS);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('keydown', onKeyDown);
      window.clearInterval(intervalId);
    };
  }, [db, session.user.id, performSync]);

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

  // Default landing view on every app open: open the "Work" group automatically
  useEffect(() => {
    if (userNavigatedRef.current) return;
    const workList = lists.find(
      (l) => !l.isSystemDefault && l.title.trim().toLowerCase() === 'work',
    );
    if (workList) {
      setActiveView({ kind: 'list', listId: workList.id });
    }
  }, [lists]);

  // 2. Windows / Desktop Push Notification reminder watcher (every 15 seconds)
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
    const totalByList = new Map<string, number>();
    for (const task of allTasks) {
      totalByList.set(task.listId, (totalByList.get(task.listId) ?? 0) + 1);
    }
    for (const task of active) {
      byList.set(task.listId, (byList.get(task.listId) ?? 0) + 1);
    }
    return {
      myDay: active.filter((t) => t.myDayDate === today).length,
      important: active.filter((t) => t.isImportant).length,
      planned: active.filter((t) => t.dueDate !== null).length,
      tasks: active.length,
      byList,
      totalByList,
    };
  }, [allTasks, today]);

  const discoveredTags = useMemo(() => {
    const map = new Map<string, { tag: string; total: number; active: number }>();
    for (const task of allTasks) {
      const tags = extractTaskHashtags(task);
      for (const rawTag of tags) {
        const norm = normalizeTag(rawTag);
        const existing = map.get(norm);
        if (existing) {
          existing.total += 1;
          if (!task.isCompleted) existing.active += 1;
        } else {
          map.set(norm, { tag: rawTag, total: 1, active: task.isCompleted ? 0 : 1 });
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total || a.tag.localeCompare(b.tag));
  }, [allTasks]);

  const visibleTasks = useMemo(() => {
    const trimmedQuery = searchQuery.trim().toLowerCase();
    const filtered = allTasks.filter((task) => {
      if (trimmedQuery) {
        const hay = `${task.title} ${task.notes}`.toLowerCase();
        if (!hay.includes(trimmedQuery)) return false;
      }
      if (activeView.kind === 'tag') {
        return taskHasHashtag(task, activeView.tag);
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
    return sortTasksByDueTime(filtered);
  }, [allTasks, activeView, searchQuery, today]);

  const activeTasks = useMemo(() => visibleTasks.filter((t) => !t.isCompleted), [visibleTasks]);
  const completedTasks = useMemo(() => visibleTasks.filter((t) => t.isCompleted), [visibleTasks]);

  const selectedTask = useMemo(
    () => allTasks.find((t) => t.id === selectedTaskId) ?? null,
    [allTasks, selectedTaskId],
  );

  const activeCustomList = useMemo(() => {
    if (activeView.kind !== 'list') return null;
    return lists.find((l) => l.id === activeView.listId && !l.isSystemDefault) ?? null;
  }, [activeView, lists]);

  const currentViewKey =
    activeView.kind === 'smart'
      ? `smart:${activeView.key}`
      : activeView.kind === 'tag'
        ? `tag:${normalizeTag(activeView.tag)}`
        : `list:${activeView.listId}`;

  const currentHeader = useMemo(() => {
    const customBg = viewThemes[currentViewKey];
    if (activeView.kind === 'tag') {
      const activeCount = activeTasks.length;
      const doneCount = completedTasks.length;
      return {
        title: activeView.tag,
        subtitle:
          lang === 'en'
            ? `${activeCount + doneCount} tasks (${activeCount} active, ${doneCount} completed)`
            : `共 ${activeCount + doneCount} 条同类任务（未完成 ${activeCount} / 已完成 ${doneCount}）`,
        bg: customBg ?? THEME_PALETTES[3].bg,
      };
    }
    if (activeView.kind === 'smart') {
      const meta = SMART_LIST_DEFAULTS[activeView.key];
      const smartTitleMap: Record<SmartListKey, string> = {
        'my-day': t('smartMyDay'),
        important: t('smartImportant'),
        planned: t('smartPlanned'),
        tasks: t('smartTasks'),
      };
      const subtitle =
        activeView.key === 'my-day'
          ? lang === 'en'
            ? new Date().toLocaleDateString('en-US', {
                weekday: 'long',
                month: 'long',
                day: 'numeric',
              })
            : formatChineseDate(new Date())
          : null;
      return {
        title: smartTitleMap[activeView.key] ?? meta.title,
        subtitle,
        bg: customBg ?? meta.bg,
      };
    }
    const list = lists.find((l) => l.id === activeView.listId);
    return {
      title: list?.title ?? (lang === 'en' ? 'List' : '分组'),
      subtitle: null,
      bg: customBg ?? (list?.themeColor || THEME_PALETTES[0].bg),
    };
  }, [activeView, lists, viewThemes, currentViewKey, lang, t, activeTasks.length, completedTasks.length]);

  function handleSelectTheme(bg: string) {
    const next = { ...viewThemes, [currentViewKey]: bg };
    setViewThemes(next);
    try {
      localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  }

  async function handleAddTask(e?: FormEvent) {
    if (e) e.preventDefault();
    const raw = newTaskTitle.trim();
    if (!raw) return;

    const now = new Date().toISOString();
    const targetListId = activeView.kind === 'list' ? activeView.listId : defaultListId;

    const recognized = parsedInput;
    let finalTitle = recognized ? recognized.cleanTitle : raw;
    if (activeView.kind === 'tag' && !taskHasHashtag({ title: finalTitle }, activeView.tag)) {
      finalTitle = `${finalTitle} ${activeView.tag}`;
    }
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
      sortOrder: allTasks.length,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    };

    await db.tasks.put(task);
    await markEntityDirty(db, 'task', task.id);
    setNewTaskTitle('');
    setNlpDismissedFor(null);
    triggerImmediateSync();
  }

  async function handleAddList(e?: FormEvent) {
    if (e) e.preventDefault();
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
      sortOrder: lists.length,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
    });
    await markEntityDirty(db, 'list', id);
    userNavigatedRef.current = true;
    setNewListTitle('');
    setActiveView({ kind: 'list', listId: id });
    setSidebarOpen(false);
    triggerImmediateSync();
  }

  function startRenameList(list: TaskList) {
    userNavigatedRef.current = true;
    setActiveView({ kind: 'list', listId: list.id });
    setRenamingListId(list.id);
    setRenamingTitle(list.title);
    setSidebarOpen(false);
  }

  async function handleCommitRenameList(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!renamingListId) return;
    const trimmed = renamingTitle.trim();
    const target = lists.find((l) => l.id === renamingListId);
    setRenamingListId(null);
    if (!target || !trimmed || trimmed === target.title) return;

    await db.taskLists.put({
      ...target,
      title: trimmed,
      updatedAt: new Date().toISOString(),
    });
    await markEntityDirty(db, 'list', target.id);
    showToast(`已将分组重命名为「${trimmed}」`);
    triggerImmediateSync();
  }

  function startDeleteList(list: TaskList) {
    setDeleteListFlow({ list, step: 1 });
  }

  async function handleExecuteDeleteList() {
    if (!deleteListFlow) return;
    const targetList = deleteListFlow.list;
    const now = new Date().toISOString();

    const tasksInList = await db.tasks
      .where('listId')
      .equals(targetList.id)
      .filter((t) => t.deletedAt === null)
      .toArray();

    const deletedTasks: Task[] = tasksInList.map((t) => ({
      ...t,
      deletedAt: now,
      updatedAt: now,
    }));

    await db.transaction('rw', [db.taskLists, db.tasks, db.dirty], async () => {
      await db.taskLists.put({
        ...targetList,
        deletedAt: now,
        updatedAt: now,
      });
      if (deletedTasks.length > 0) {
        await db.tasks.bulkPut(deletedTasks);
      }
      await markEntitiesDirty(db, [
        { kind: 'list', entityId: targetList.id },
        ...deletedTasks.map((t) => ({ kind: 'task' as const, entityId: t.id })),
      ]);
    });

    setDeleteListFlow(null);

    if (selectedTask && selectedTask.listId === targetList.id) {
      setSelectedTaskId(null);
    }

    if (activeView.kind === 'list' && activeView.listId === targetList.id) {
      userNavigatedRef.current = true;
      const remainingCustom = customLists.filter((l) => l.id !== targetList.id);
      const fallbackWork = remainingCustom.find(
        (l) => l.title.trim().toLowerCase() === 'work',
      );
      if (fallbackWork) {
        setActiveView({ kind: 'list', listId: fallbackWork.id });
      } else if (remainingCustom[0]) {
        setActiveView({ kind: 'list', listId: remainingCustom[0].id });
      } else {
        setActiveView({ kind: 'smart', key: 'my-day' });
      }
    }

    showToast(`已彻底删除分组「${targetList.title}」及其中的 ${deletedTasks.length} 条任务`);
    triggerImmediateSync();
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
    await markEntityDirty(db, 'task', task.id);
    triggerImmediateSync();
  }

  async function handleToggleComplete(task: Task) {
    const next = !task.isCompleted;
    const now = new Date().toISOString();
    if (next) {
      playCompletionDing();
    }

    if (next && task.recurrence) {
      const nextDueDate = computeNextDueDate(task.dueDate, task.recurrence, today);
      const nextReminderAt = computeNextReminderAt(task.reminderAt, nextDueDate);
      const nextMyDay = applyDueDateMyDayRule(null, nextDueDate, null, today);
      const nextTaskId = `task-${crypto.randomUUID()}`;
      const nextTask: Task = {
        ...task,
        id: nextTaskId,
        isCompleted: false,
        completedAt: null,
        dueDate: nextDueDate,
        reminderAt: nextReminderAt,
        myDayDate: nextMyDay,
        steps: task.steps
          .filter((s) => s.deletedAt === null)
          .map((s, idx) => ({
            ...s,
            id: `step-${crypto.randomUUID()}`,
            taskId: nextTaskId,
            isCompleted: false,
            sortOrder: idx,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          })),
        attachments: [],
        appleReminderId: null,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      };

      const completedTask: Task = {
        ...task,
        isCompleted: true,
        completedAt: now,
        // Clear recurrence on the completed historical copy so toggling won't spawn duplicates
        recurrence: null,
        updatedAt: now,
      };

      await db.tasks.bulkPut([completedTask, nextTask]);
      await markEntitiesDirty(db, [
        { kind: 'task', entityId: completedTask.id },
        { kind: 'task', entityId: nextTask.id },
      ]);
      showToast(
        lang === 'en'
          ? `Next recurring task scheduled for ${nextDueDate}`
          : `已生成下一次循环任务（${nextDueDate}）`,
      );
      triggerImmediateSync();
      return;
    }

    await updateTask(task, {
      isCompleted: next,
      completedAt: next ? now : null,
    });
  }

  async function handleDeleteTask(task: Task) {
    await updateTask(task, { deletedAt: new Date().toISOString() });
    if (selectedTaskId === task.id) {
      setSelectedTaskId(null);
    }
  }

  const refreshCapabilities = useCallback(async () => {
    if (IS_LOCAL_OFFLINE_BUILD) return;
    const caps = await fetchServerCapabilities();
    setServerCapabilities(caps);
  }, []);

  useEffect(() => {
    void refreshCapabilities();
  }, [refreshCapabilities]);

  useEffect(() => {
    if (!syncDialogOpen) return;
    void refreshCapabilities();
    setSavedAccounts(loadSavedAccounts());
    if (isDesktopApp()) {
      void getDesktopState().then((st) => {
        if (st) {
          setDesktopState(st);
          if (st.updateInfo) setUpdateInfo(st.updateInfo);
        }
      });
    }
  }, [syncDialogOpen, refreshCapabilities]);

  function formatIpcError(err: unknown, fallback: string): string {
    if (typeof err === 'string' && err.trim()) return err;
    if (err instanceof Error && err.message.trim()) return err.message;
    return fallback;
  }

  async function handleToggleDesktopStick() {
    try {
      const next = await toggleDesktopStickMode();
      if (next) {
        setDesktopState(next);
        showToast(
          next.stickMode
            ? lang === 'en'
              ? `Pinned to desktop (${next.hotkeyLabel} to unlock)`
              : `已开启桌面贴纸锁定（按 ${next.hotkeyLabel} 退出）`
            : lang === 'en'
              ? 'Exited desktop stick mode'
              : '已退出桌面贴纸模式',
        );
      }
    } catch (err) {
      showToast(formatIpcError(err, '切换桌面贴纸模式失败'), 4000);
    }
  }

  async function handleDesktopOpacity(opacity: number) {
    try {
      const next = await setDesktopStickOpacity(opacity);
      if (next) setDesktopState(next);
    } catch (err) {
      showToast(formatIpcError(err, '切换贴桌透明度失败'), 4000);
    }
  }

  async function handleDesktopColorMode(mode: DesktopColorMode) {
    try {
      const next = await setDesktopColorMode(mode);
      if (next) setDesktopState(next);
    } catch (err) {
      showToast(formatIpcError(err, '切换壁纸自适应模式失败'), 4000);
    }
  }

  async function handleResampleWallpaper() {
    try {
      const next = await resampleDesktopWallpaper();
      if (next) {
        setDesktopState(next);
        showToast(lang === 'en' ? 'Resampled desktop wallpaper' : '已重新识别桌面壁纸颜色');
      }
    } catch (err) {
      showToast(formatIpcError(err, '重新识别桌面壁纸失败'), 4000);
    }
  }

  async function handleCheckForUpdates() {
    setCheckingUpdate(true);
    setUpdateMessage(null);
    try {
      const info = await checkDesktopUpdates();
      if (info) {
        setUpdateInfo(info);
        setUpdateMessage(
          info.hasUpdate
            ? `${t('settingsUpdateFound')}: v${info.latestVersion}`
            : `${t('settingsUpToDate')} (v${info.currentVersion})`,
        );
      }
    } catch (err) {
      setUpdateMessage(formatIpcError(err, '检查更新失败'));
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function handleInstallUpdate() {
    if (!updateInfo?.downloadUrl) return;
    setInstallingUpdate(true);
    setUpdateMessage(t('settingsUpdating'));
    try {
      await installDesktopUpdate(updateInfo.downloadUrl, updateInfo.expectedSha256);
    } catch (err) {
      setInstallingUpdate(false);
      setUpdateMessage(
        formatIpcError(err, '自动更新失败，请前往 GitHub Releases 手动下载'),
      );
    }
  }

  async function handleExportLocalJson() {
    const [groupsData, listsData, tasksData] = await Promise.all([
      db.listGroups.toArray(),
      db.taskLists.toArray(),
      db.tasks.toArray(),
    ]);
    const payload = {
      exportedAt: new Date().toISOString(),
      version: '1.2.1',
      groups: groupsData,
      lists: listsData,
      tasks: tasksData,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ms-todo-local-backup-${today}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(lang === 'en' ? 'Exported local JSON backup' : '已导出本地 JSON 备份');
  }

  async function handleImportLocalJson(file: File) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as {
        groups?: unknown[];
        lists?: TaskList[];
        tasks?: Task[];
      };
      await db.transaction('rw', [db.listGroups, db.taskLists, db.tasks], async () => {
        if (Array.isArray(parsed.lists) && parsed.lists.length > 0) {
          await db.taskLists.bulkPut(parsed.lists);
        }
        if (Array.isArray(parsed.tasks) && parsed.tasks.length > 0) {
          await db.tasks.bulkPut(parsed.tasks);
        }
      });
      showToast(lang === 'en' ? 'Imported JSON backup' : '已导入 JSON 备份');
    } catch {
      showToast(lang === 'en' ? 'Invalid JSON backup file' : '导入失败：无效的 JSON 备份文件', 3500);
    }
  }

  useEffect(() => {
    if (!syncDialogOpen || !serverCapabilities.features.icloudSync || !icloudEnabled) {
      return;
    }
    let cancelled = false;
    setBridgeBusy(true);
    setBridgeError(null);
    void fetchBridgeToken(session.token)
      .then((tok) => {
        if (!cancelled) setBridgeToken(tok);
      })
      .catch((err) => {
        if (!cancelled) {
          setBridgeError(err instanceof Error ? err.message : '获取 iCloud Bridge Token 失败');
        }
      })
      .finally(() => {
        if (!cancelled) setBridgeBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [syncDialogOpen, serverCapabilities.features.icloudSync, icloudEnabled, session.token]);

  function handleToggleIcloud(checked: boolean) {
    setIcloudEnabled(checked);
    setIcloudSyncEnabled(session.user.id, checked);
    setBridgeError(null);
  }

  async function handleRotateBridgeToken() {
    setBridgeBusy(true);
    setBridgeError(null);
    try {
      const next = await rotateBridgeToken(session.token);
      setBridgeToken(next);
      showToast('已重新生成 iCloud Bridge Token，请同步更新 iPhone Scriptable 脚本');
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : '重置 Token 失败');
    } finally {
      setBridgeBusy(false);
    }
  }

  async function handleRevokeBridgeToken() {
    setBridgeBusy(true);
    setBridgeError(null);
    try {
      await revokeBridgeToken(session.token);
      setBridgeToken('');
      setIcloudEnabled(false);
      setIcloudSyncEnabled(session.user.id, false);
      showToast('已停用 iCloud Bridge Token 并关闭同步');
    } catch (err) {
      setBridgeError(err instanceof Error ? err.message : '停用 Token 失败');
    } finally {
      setBridgeBusy(false);
    }
  }

  function handleTriggerIcloudScriptable() {
    const scriptName = (icloudScriptName.trim() || 'SyncMSToDo');
    const returnUrl = encodeURIComponent(window.location.href);
    window.location.href = `scriptable:///run/${encodeURIComponent(scriptName)}?returnUrl=${returnUrl}`;
  }

  function handleSaveSyncSettings() {
    setApiBaseUrl(apiBaseInput);
    setIcloudScriptName(session.user.id, icloudScriptName);
    setSyncDialogOpen(false);
    void refreshCapabilities();
    void performSync({ silent: false });
  }

  async function handleLogout() {
    await logoutSession(session.token);
    onSignedOut();
  }

  function selectView(view: ActiveView) {
    userNavigatedRef.current = true;
    setRenamingListId(null);
    setActiveView(view);
    if (view.kind === 'tag') {
      setShowCompleted(true);
    }
    setSidebarOpen(false);
  }

  function renderTaskRow(task: Task) {
    const activeSteps = task.steps.filter((s) => s.deletedAt === null);
    const doneSteps = activeSteps.filter((s) => s.isCompleted).length;
    const activeAtts = (task.attachments ?? []).filter((a) => a.deletedAt === null);
    const isOverdue = Boolean(!task.isCompleted && task.dueDate && task.dueDate < today);
    const titleSegments = splitTextWithHashtags(task.title);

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
          <div className={`task-title ${task.isCompleted ? 'completed' : ''}`}>
            {titleSegments.map((seg, idx) =>
              seg.isTag && seg.tag ? (
                <button
                  key={`${seg.tag}-${idx}`}
                  type="button"
                  className="task-hashtag-chip"
                  title={lang === 'en' ? `View all ${seg.tag} tasks` : `查看全部 ${seg.tag} 任务`}
                  onClick={(e) => {
                    e.stopPropagation();
                    selectView({ kind: 'tag', tag: seg.tag! });
                  }}
                >
                  {seg.text}
                </button>
              ) : (
                <span key={idx}>{seg.text}</span>
              ),
            )}
          </div>
          <div className="task-meta">
            {(activeView.kind === 'smart' || activeView.kind === 'tag') && (
              <span className="task-meta-item">{listTitleById.get(task.listId) ?? t('smartTasks')}</span>
            )}
            {task.myDayDate === today &&
              !(activeView.kind === 'smart' && activeView.key === 'my-day') && (
                <span className="task-meta-item">
                  <WeatherSunny20Regular fontSize={14} /> {t('smartMyDay')}
                </span>
              )}
            {activeSteps.length > 0 && (
              <span className="task-meta-item">
                {lang === 'en' ? `Steps ${doneSteps}/${activeSteps.length}` : `步骤 ${doneSteps}/${activeSteps.length}`}
              </span>
            )}
            {task.dueDate && (
              <span className={`task-meta-item ${isOverdue ? 'overdue' : ''}`}>
                <CalendarLtr20Regular fontSize={14} />{' '}
                {task.dueDate === today ? t('detailPresetToday') : task.dueDate}
              </span>
            )}
            {task.recurrence && (
              <span className="task-meta-item">
                <ArrowRepeatAll16Regular /> {formatRecurrenceLabel(task.recurrence, lang)}
              </span>
            )}
            {task.reminderAt && (
              <span className="task-meta-item reminder-chip">
                <Alert16Regular /> {formatReminderLabel(task.reminderAt)}
              </span>
            )}
            {task.notes && (
              <span className="task-meta-item">
                <Note16Regular /> {lang === 'en' ? 'Notes' : '备注'}
              </span>
            )}
            {activeAtts.length > 0 && (
              <span className="task-meta-item">
                <Attach16Regular />{' '}
                {lang === 'en' ? `${activeAtts.length} file(s)` : `${activeAtts.length} 个附件`}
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

  const deleteTargetTaskCount = deleteListFlow
    ? (counts.totalByList.get(deleteListFlow.list.id) ?? 0)
    : 0;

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
      <aside className={`todo-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="任务分组导航">
        <div className="sidebar-brand">
          <div className="user-profile-row">
            <span className="user-avatar">{avatarInitial}</span>
            <div className="user-meta">
              <span className="user-display-name">
                {IS_LOCAL_OFFLINE_BUILD ? t('localOfflineMode') : session.user.displayName}
              </span>
              <span className="sync-dot-label">
                <span className={`sync-dot ${syncState}`} />
                {IS_LOCAL_OFFLINE_BUILD
                  ? lang === 'en'
                    ? 'Offline · Local'
                    : '纯本地 · 离线可用'
                  : syncState === 'syncing'
                    ? t('syncing')
                    : syncState === 'error'
                      ? t('syncError')
                      : formatSyncTime(lastSyncedAt)}
              </span>
            </div>
          </div>

          {!IS_LOCAL_OFFLINE_BUILD && (
            <Tooltip content={t('syncNowTooltip')} relationship="label">
              <Button
                id="btn-sync-now"
                appearance="subtle"
                size="small"
                icon={<ArrowSync20Regular />}
                disabled={syncState === 'syncing'}
                onClick={() => void performSync({ silent: false })}
              />
            </Tooltip>
          )}
        </div>

        <div className="sidebar-search">
          <Input
            id="input-search-tasks"
            size="small"
            autoComplete="off"
            contentBefore={<Search16Regular />}
            placeholder={t('searchPlaceholder')}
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
            <span className="nav-item-label">{t('smartMyDay')}</span>
            {counts.myDay > 0 && <span className="nav-item-count">{counts.myDay}</span>}
          </button>

          <button
            id="nav-important"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'important' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'important' })}
          >
            <Star20Regular color="#AC395D" />
            <span className="nav-item-label">{t('smartImportant')}</span>
            {counts.important > 0 && <span className="nav-item-count">{counts.important}</span>}
          </button>

          <button
            id="nav-planned"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'planned' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'planned' })}
          >
            <CalendarLtr20Regular color="#2B7A78" />
            <span className="nav-item-label">{t('smartPlanned')}</span>
            {counts.planned > 0 && <span className="nav-item-count">{counts.planned}</span>}
          </button>

          <button
            id="nav-tasks"
            type="button"
            className={`nav-item ${activeView.kind === 'smart' && activeView.key === 'tasks' ? 'active' : ''}`}
            onClick={() => selectView({ kind: 'smart', key: 'tasks' })}
          >
            <Home20Regular color="#2564CF" />
            <span className="nav-item-label">{t('smartTasks')}</span>
            {counts.tasks > 0 && <span className="nav-item-count">{counts.tasks}</span>}
          </button>

          <div className="sidebar-divider" />

          {customLists.map((list) => {
            const count = counts.byList.get(list.id) ?? 0;
            const isActive = activeView.kind === 'list' && activeView.listId === list.id;
            return (
              <div key={list.id} className={`nav-list-row ${isActive ? 'active' : ''}`}>
                <button
                  id={`nav-list-${list.id}`}
                  type="button"
                  className={`nav-item ${isActive ? 'active' : ''}`}
                  onClick={() => selectView({ kind: 'list', listId: list.id })}
                >
                  <TextBulletListLtr20Regular color="#2564CF" />
                  <span className="nav-item-label">{list.title}</span>
                  {count > 0 && <span className="nav-item-count">{count}</span>}
                </button>
                <div className="nav-list-actions">
                  <button
                    type="button"
                    className="nav-icon-btn"
                    title={`${t('renameGroup')}「${list.title}」`}
                    aria-label={`${t('renameGroup')} ${list.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      startRenameList(list);
                    }}
                  >
                    <Edit16Regular />
                  </button>
                  <button
                    type="button"
                    className="nav-icon-btn danger"
                    title={`${t('deleteGroup')}「${list.title}」`}
                    aria-label={`${t('deleteGroup')} ${list.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      startDeleteList(list);
                    }}
                  >
                    <Delete16Regular />
                  </button>
                </div>
              </div>
            );
          })}

          {discoveredTags.length > 0 && (
            <>
              <div className="sidebar-divider" />
              <div className="sidebar-section-label">{lang === 'en' ? 'Tags' : '标签'}</div>
              {discoveredTags.map((item) => {
                const isActive =
                  activeView.kind === 'tag' &&
                  normalizeTag(activeView.tag) === normalizeTag(item.tag);
                return (
                  <button
                    key={normalizeTag(item.tag)}
                    type="button"
                    className={`nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => selectView({ kind: 'tag', tag: item.tag })}
                  >
                    <span style={{ color: '#2564CF', fontWeight: 700, width: 20, textAlign: 'center' }}>
                      #
                    </span>
                    <span className="nav-item-label">{item.tag.slice(1)}</span>
                    <span className="nav-item-count">{item.total}</span>
                  </button>
                );
              })}
            </>
          )}
        </nav>

        <div className="new-list-form">
          <Input
            id="input-new-list"
            size="small"
            appearance="underline"
            autoComplete="off"
            contentBefore={<Add20Regular />}
            placeholder={t('newListPlaceholder')}
            value={newListTitle}
            onChange={(_, data) => setNewListTitle(data.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void handleAddList();
              }
            }}
            style={{ flex: 1 }}
          />
        </div>

        <div className="sidebar-footer">
          <Button
            id="btn-sync-settings"
            appearance="subtle"
            size="small"
            icon={<Settings20Regular />}
            onClick={() => setSyncDialogOpen(true)}
          >
            {t('settingsBtn')}
          </Button>
          {!IS_LOCAL_OFFLINE_BUILD && (
            <Tooltip content={t('logoutTooltip')} relationship="label">
              <Button
                id="btn-logout"
                appearance="subtle"
                size="small"
                icon={<SignOut20Regular />}
                onClick={() => void handleLogout()}
              />
            </Tooltip>
          )}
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
              {activeCustomList && renamingListId === activeCustomList.id ? (
                <form
                  className="header-rename-form"
                  autoComplete="off"
                  onSubmit={(e) => void handleCommitRenameList(e)}
                >
                  <input
                    id="input-rename-list"
                    className="header-rename-input"
                    autoComplete="off"
                    value={renamingTitle}
                    autoFocus
                    onChange={(e) => setRenamingTitle(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') {
                        setRenamingListId(null);
                      }
                    }}
                  />
                  <Button
                    id="btn-rename-list-confirm"
                    type="submit"
                    size="small"
                    appearance="primary"
                    icon={<Checkmark20Regular />}
                  >
                    {t('save')}
                  </Button>
                  <Button
                    type="button"
                    size="small"
                    appearance="subtle"
                    icon={<Dismiss20Regular color="#FFFFFF" />}
                    onClick={() => setRenamingListId(null)}
                  />
                </form>
              ) : (
                <h1
                  className="todo-list-title"
                  title={activeCustomList ? (lang === 'en' ? 'Double-click to rename' : '双击可重命名分组') : undefined}
                  style={activeCustomList ? { cursor: 'pointer' } : undefined}
                  onDoubleClick={() => {
                    if (activeCustomList) startRenameList(activeCustomList);
                  }}
                >
                  {currentHeader.title}
                </h1>
              )}
              {currentHeader.subtitle && (
                <p className="todo-list-subtitle">{currentHeader.subtitle}</p>
              )}
            </div>
          </div>

          <div className="todo-main-header-actions">
            {activeCustomList && renamingListId !== activeCustomList.id && (
              <>
                <button
                  id="btn-header-rename-list"
                  type="button"
                  className="header-list-btn"
                  onClick={() => startRenameList(activeCustomList)}
                >
                  <Edit16Regular /> {t('renameGroup')}
                </button>
                <button
                  id="btn-header-delete-list"
                  type="button"
                  className="header-list-btn danger"
                  onClick={() => startDeleteList(activeCustomList)}
                >
                  <Delete16Regular /> {t('deleteGroup')}
                </button>
              </>
            )}

            {!IS_LOCAL_OFFLINE_BUILD && serverCapabilities.features.icloudSync && icloudEnabled && (
              <button
                id="btn-header-icloud-sync"
                type="button"
                className="header-list-btn"
                onClick={handleTriggerIcloudScriptable}
              >
                <ArrowSync20Regular /> {t('icloudSyncHeaderBtn')}
              </button>
            )}

            <div className="theme-picker-row" aria-label={lang === 'en' ? 'Theme' : '切换背景主题'}>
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
          </div>
        </header>

        {syncBanner && <div className="sync-status-banner">{syncBanner}</div>}

        {/* Dynamic Scrollable Middle Region — same continuous background */}
        <section className="todo-task-scroll" aria-label={t('smartTasks')}>
          {activeTasks.length === 0 && completedTasks.length === 0 ? (
            <div className="empty-state-hint">
              <h2>
                {lang === 'en' ? `${currentHeader.title} is empty` : `「${currentHeader.title}」目前是空的`}
              </h2>
              <p>{t('emptyDesc')}</p>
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
                    <span>
                      {t('completedSection')} {completedTasks.length}
                    </span>
                  </button>
                  {showCompleted && completedTasks.map(renderTaskRow)}
                </>
              )}
            </>
          )}
        </section>

        {/* Bottom-Pinned Add Task Dock */}
        <div className="add-task-dock">
          {parsedInput && (
            <div id="nlp-preview-bar" className="nlp-preview-bar">
              {parsedInput.dueDate && (
                <span className="nlp-pill">
                  <CalendarLtr20Regular fontSize={14} />
                  {t('nlpDetectedDue')}:{' '}
                  {parsedInput.dueDate === today
                    ? lang === 'en'
                      ? 'Today (auto-added to My Day)'
                      : '今天（自动加入我的一天）'
                    : parsedInput.dueDate}
                </span>
              )}
              {parsedInput.reminderAt && (
                <span className="nlp-pill">
                  <Alert16Regular />
                  {t('nlpDetectedRemind')}: {formatReminderLabel(parsedInput.reminderAt)}
                </span>
              )}
              <button
                type="button"
                className="nlp-pill nlp-pill-dismiss"
                title={t('nlpIgnoreTitle')}
                onClick={() => setNlpDismissedFor(newTaskTitle)}
              >
                × {lang === 'en' ? 'Ignore' : '不设日期提醒'}
              </button>
            </div>
          )}

          <div className="add-task-box">
            <Add20Regular color="#2564CF" />
            <input
              id="input-add-task"
              className="add-task-input"
              type="text"
              autoComplete="off"
              aria-autocomplete="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={t('addTaskPlaceholder')}
              value={newTaskTitle}
              onChange={(e) => {
                setNewTaskTitle(e.target.value);
                if (nlpDismissedFor && e.target.value !== nlpDismissedFor) {
                  setNlpDismissedFor(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void handleAddTask();
                }
              }}
            />
            {newTaskTitle.trim() && (
              <div className="add-task-tools">
                <Button
                  type="button"
                  appearance="primary"
                  size="small"
                  onClick={() => void handleAddTask()}
                >
                  {lang === 'en' ? 'Add' : '添加'}
                </Button>
              </div>
            )}
          </div>
        </div>
      </main>

      {/* Right Task Detail Drawer */}
      {selectedTask && (
        <TaskDetailDrawer
          task={selectedTask}
          today={today}
          userId={session.user.id}
          sessionToken={session.token}
          onEnsureSyncedBeforeUpload={() => performSync({ silent: true })}
          onSilentCommit={async (updated) => {
            await db.tasks.put(updated);
            await markEntityDirty(db, 'task', updated.id);
            triggerImmediateSync();
          }}
          onSaveAndClose={async (updated) => {
            await db.tasks.put(updated);
            await markEntityDirty(db, 'task', updated.id);
            setSelectedTaskId(null);
            showToast(lang === 'en' ? 'Saved' : IS_LOCAL_OFFLINE_BUILD ? '已保存到本机' : '已保存并同步');
            triggerImmediateSync();
          }}
          onDelete={handleDeleteTask}
          onSelectTag={(tag) => selectView({ kind: 'tag', tag })}
          onClose={() => setSelectedTaskId(null)}
        />
      )}

      {/* Strict 3-Step Confirmation Dialog for Deleting a Group & All Its Tasks */}
      <Dialog
        open={deleteListFlow !== null}
        onOpenChange={(_, data) => {
          if (!data.open) setDeleteListFlow(null);
        }}
      >
        <DialogSurface>
          {deleteListFlow && (
            <DialogBody>
              <DialogTitle>
                删除分组「{deleteListFlow.list.title}」（第 {deleteListFlow.step} / 3 次确认）
              </DialogTitle>
              <DialogContent>
                <div className="delete-step-badge">安全确认进度：{deleteListFlow.step} / 3</div>
                {deleteListFlow.step === 1 && (
                  <p style={{ margin: 0, lineHeight: 1.6 }}>
                    确定要删除分组 <strong>「{deleteListFlow.list.title}」</strong> 吗？
                    该分组下当前共有 <strong>{deleteTargetTaskCount}</strong> 条任务。
                  </p>
                )}
                {deleteListFlow.step === 2 && (
                  <p style={{ margin: 0, lineHeight: 1.6 }}>
                    ⚠️ <strong>二次确认</strong>：删除分组后，分组{' '}
                    <strong>「{deleteListFlow.list.title}」</strong> 及其内的全部{' '}
                    <strong>{deleteTargetTaskCount}</strong> 条任务将被一并移除。
                  </p>
                )}
                {deleteListFlow.step === 3 && (
                  <p style={{ margin: 0, lineHeight: 1.6, color: '#a4262c' }}>
                    🚨 <strong>最终确认（不可撤销）</strong>：点击下方红色按钮后，将立即彻底删除分组{' '}
                    <strong>「{deleteListFlow.list.title}」</strong> 及其全部{' '}
                    <strong>{deleteTargetTaskCount}</strong> 条任务！
                  </p>
                )}
              </DialogContent>
              <DialogActions>
                <Button
                  id="btn-delete-list-cancel"
                  appearance="secondary"
                  onClick={() => setDeleteListFlow(null)}
                >
                  {t('cancel')}
                </Button>
                {deleteListFlow.step < 3 ? (
                  <Button
                    id="btn-delete-list-next"
                    appearance="primary"
                    onClick={() =>
                      setDeleteListFlow((prev) =>
                        prev
                          ? { ...prev, step: (prev.step + 1) as 1 | 2 | 3 }
                          : null,
                      )
                    }
                  >
                    {deleteListFlow.step === 1
                      ? '继续（第 1/3 次确认）'
                      : '我已知晓，继续（第 2/3 次确认）'}
                  </Button>
                ) : (
                  <Button
                    id="btn-delete-list-confirm"
                    className="danger-solid-btn"
                    appearance="primary"
                    onClick={() => void handleExecuteDeleteList()}
                  >
                    确认彻底删除（第 3/3 次确认）
                  </Button>
                )}
              </DialogActions>
            </DialogBody>
          )}
        </DialogSurface>
      </Dialog>

      {/* Account & System Settings Dialog */}
      <Dialog open={syncDialogOpen} onOpenChange={(_, data) => setSyncDialogOpen(data.open)}>
        <DialogSurface style={{ maxWidth: 560, maxHeight: '88vh' }}>
          <DialogBody>
            <DialogTitle>{t('settingsTitle')}</DialogTitle>
            <DialogContent
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
                maxHeight: '64vh',
                overflowY: 'auto',
                paddingRight: 4,
              }}
            >
              {/* Language Switcher (Chinese / English) */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  padding: '8px 12px',
                  borderRadius: 8,
                  border: '1px solid #edebe9',
                  background: '#faf9f8',
                }}
              >
                <Label size="small">{t('settingsLanguage')}</Label>
                <div style={{ display: 'flex', gap: 6 }}>
                  <Button
                    id="btn-lang-zh"
                    size="small"
                    appearance={lang === 'zh' ? 'primary' : 'secondary'}
                    onClick={() => setLang('zh')}
                  >
                    简体中文
                  </Button>
                  <Button
                    id="btn-lang-en"
                    size="small"
                    appearance={lang === 'en' ? 'primary' : 'secondary'}
                    onClick={() => setLang('en')}
                  >
                    English
                  </Button>
                </div>
              </div>

              {/* Account Info + Account Switcher (or Pure Local Offline Badge) */}
              <div
                style={{
                  border: '1px solid #edebe9',
                  borderRadius: 8,
                  padding: '10px 12px',
                  background: '#faf9f8',
                }}
              >
                <Label size="small">{t('settingsAccountSection')}</Label>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    marginTop: 4,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ fontSize: 14, fontWeight: 600 }}>
                    {IS_LOCAL_OFFLINE_BUILD
                      ? t('localOfflineMode')
                      : `${session.user.displayName}（@${session.user.username}）`}
                  </div>
                  {!IS_LOCAL_OFFLINE_BUILD && (
                    <Button
                      id="btn-switch-account"
                      size="small"
                      appearance="secondary"
                      onClick={() => {
                        setSyncDialogOpen(false);
                        onOpenAccountSwitcher();
                      }}
                    >
                      {t('settingsSwitchAccount')}
                    </Button>
                  )}
                </div>

                <div style={{ fontSize: 12, color: '#605e5c', marginTop: 4 }}>
                  {t('settingsBackendMode')}
                  {IS_LOCAL_OFFLINE_BUILD
                    ? t('settingsBackendLocal')
                    : serverCapabilities.deployment === 'self-hosted-node-sqlite'
                      ? t('settingsBackendSelfHosted')
                      : serverCapabilities.deployment === 'cloudflare-workers-d1'
                        ? t('settingsBackendCloudflare')
                        : t('settingsBackendConnected')}
                  {' · '}
                  {t('settingsMaxAttachment')}{' '}
                  {serverCapabilities.maxAttachmentBytes >= 1024 * 1024
                    ? `${Math.round(serverCapabilities.maxAttachmentBytes / (1024 * 1024))} MB`
                    : `${Math.round(serverCapabilities.maxAttachmentBytes / 1024)} KB`}
                </div>

                {!IS_LOCAL_OFFLINE_BUILD &&
                  savedAccounts.filter((a) => a.user.id !== session.user.id).length > 0 && (
                    <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #e4e4e4' }}>
                      <div style={{ fontSize: 12, color: '#605e5c', marginBottom: 6 }}>
                        {t('settingsOtherSavedAccounts')}
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {savedAccounts
                          .filter((a) => a.user.id !== session.user.id)
                          .map((acc) => (
                            <div
                              key={acc.user.id}
                              style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                padding: '4px 8px',
                                borderRadius: 6,
                                background: '#ffffff',
                                border: '1px solid #e4e4e4',
                              }}
                            >
                              <span style={{ fontSize: 12 }}>
                                <strong>{acc.user.displayName}</strong> (@{acc.user.username})
                              </span>
                              <div style={{ display: 'flex', gap: 4 }}>
                                <Button
                                  size="small"
                                  appearance="primary"
                                  onClick={() => {
                                    const switched = switchToSavedAccount(acc.user.id);
                                    if (switched) {
                                      setSyncDialogOpen(false);
                                      onSwitchAccount(switched);
                                    }
                                  }}
                                >
                                  {t('settingsSwitchTo')}
                                </Button>
                                <Button
                                  size="small"
                                  appearance="subtle"
                                  onClick={() => {
                                    removeSavedAccount(acc.user.id);
                                    setSavedAccounts(loadSavedAccounts());
                                  }}
                                >
                                  ×
                                </Button>
                              </div>
                            </div>
                          ))}
                      </div>
                    </div>
                  )}
              </div>

              {/* Windows Desktop Stick Mode Controls (shown inside Windows EXE) */}
              {isDesktopApp() && (
                <div
                  style={{
                    border: '1px solid #cfe0f5',
                    borderRadius: 8,
                    padding: '10px 12px',
                    background: '#f2f7fd',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <Label size="small">{t('settingsDesktopStickTitle')}</Label>
                  <div style={{ fontSize: 12, color: '#424242', lineHeight: 1.5 }}>
                    {t('settingsDesktopStickDesc')}
                    <code>{desktopState?.hotkeyLabel || 'Ctrl+Alt+D'}</code>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Button
                      id="btn-toggle-desktop-stick"
                      size="small"
                      appearance={desktopState?.stickMode ? 'secondary' : 'primary'}
                      onClick={() => void handleToggleDesktopStick()}
                    >
                      {desktopState?.stickMode ? t('settingsExitStick') : t('settingsEnterStick')}
                    </Button>
                    <Button
                      size="small"
                      appearance="subtle"
                      onClick={() => void handleResampleWallpaper()}
                    >
                      {t('settingsResampleBtn')}
                    </Button>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: '#605e5c', marginBottom: 4 }}>
                      {t('settingsStickOpacity')}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {[
                        { val: 100, label: t('settingsOpacity100') },
                        { val: 85, label: t('settingsOpacity85') },
                        { val: 68, label: t('settingsOpacity68') },
                        { val: 45, label: t('settingsOpacity45') },
                      ].map((opt) => (
                        <Button
                          key={opt.val}
                          size="small"
                          appearance={
                            desktopState?.stickOpacity === opt.val ? 'primary' : 'secondary'
                          }
                          onClick={() => void handleDesktopOpacity(opt.val)}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: 12, color: '#605e5c', marginBottom: 4 }}>
                      {t('settingsStickColor')}
                    </div>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {(
                        [
                          { val: 'auto', label: t('settingsColorAuto') },
                          { val: 'dark_bg', label: t('settingsColorDark') },
                          { val: 'light_bg', label: t('settingsColorLight') },
                        ] as const
                      ).map((opt) => (
                        <Button
                          key={opt.val}
                          size="small"
                          appearance={
                            (desktopState?.colorMode ?? 'auto') === opt.val
                              ? 'primary'
                              : 'secondary'
                          }
                          onClick={() => void handleDesktopColorMode(opt.val)}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Windows Built-in Auto-Updater Card (shown inside Windows EXE) */}
              {isDesktopApp() && (
                <div
                  style={{
                    border: '1px solid #edebe9',
                    borderRadius: 8,
                    padding: '10px 12px',
                    background: '#faf9f8',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                  }}
                >
                  <Label size="small">{t('settingsUpdaterTitle')}</Label>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontSize: 12, color: '#605e5c' }}>
                      {t('settingsCurrentVersion')}v{desktopState?.version || '1.2.3'}
                      {desktopState?.edition === 'local' ? ' (Local Offline)' : ' (Cloud)'}
                    </span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button
                        id="btn-check-updates"
                        size="small"
                        appearance="secondary"
                        disabled={checkingUpdate || installingUpdate}
                        onClick={() => void handleCheckForUpdates()}
                      >
                        {checkingUpdate ? t('settingsCheckingUpdate') : t('settingsCheckUpdateBtn')}
                      </Button>
                      {updateInfo?.hasUpdate && updateInfo.downloadUrl && (
                        <Button
                          id="btn-install-update"
                          size="small"
                          appearance="primary"
                          disabled={installingUpdate}
                          onClick={() => void handleInstallUpdate()}
                        >
                          {installingUpdate
                            ? t('settingsUpdating')
                            : `${t('settingsInstallUpdateBtn')} (v${updateInfo.latestVersion})`}
                        </Button>
                      )}
                    </div>
                  </div>
                  {updateMessage && (
                    <div style={{ fontSize: 12, color: '#2564cf' }}>{updateMessage}</div>
                  )}
                </div>
              )}

              {/* Windows Native / Browser Push Notifications */}
              <div
                style={{
                  border: '1px solid #edebe9',
                  borderRadius: 8,
                  padding: '10px 12px',
                  background: '#faf9f8',
                }}
              >
                <Label size="small">
                  {notifPerm === 'native-desktop'
                    ? t('settingsNotifTitleDesktop')
                    : t('settingsNotifTitleBrowser')}
                </Label>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    marginTop: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: 12, color: '#605e5c' }}>
                    {notifPerm === 'native-desktop'
                      ? t('settingsNotifDesktopStatus')
                      : notifPerm === 'granted'
                        ? t('settingsNotifGranted')
                        : notifPerm === 'denied'
                          ? t('settingsNotifDenied')
                          : notifPerm === 'unsupported'
                            ? t('settingsNotifUnsupported')
                            : t('settingsNotifDefault')}
                  </span>
                  {notifPerm === 'native-desktop' || notifPerm === 'granted' ? (
                    <Button
                      id="btn-test-notification"
                      size="small"
                      appearance="secondary"
                      onClick={() =>
                        void sendTestPushNotification().then((res) => {
                          showToast(
                            res.ok
                              ? t('settingsTestNotifSent')
                              : res.error ||
                                  (lang === 'en'
                                    ? 'Notification failed'
                                    : '测试通知发送失败'),
                            res.ok ? 2600 : 4500,
                          );
                        })
                      }
                    >
                      {t('settingsTestNotifBtn')}
                    </Button>
                  ) : (
                    notifPerm !== 'unsupported' && (
                      <Button
                        size="small"
                        appearance="secondary"
                        onClick={() => void requestNotificationPermission().then(setNotifPerm)}
                      >
                        {t('settingsRequestNotifBtn')}
                      </Button>
                    )
                  )}
                </div>
              </div>

              {/* Pure Local Offline JSON Backup & Restore */}
              {IS_LOCAL_OFFLINE_BUILD && (
                <div
                  style={{
                    border: '1px solid #edebe9',
                    borderRadius: 8,
                    padding: '10px 12px',
                    background: '#faf9f8',
                  }}
                >
                  <Label size="small">{t('settingsLocalBackupTitle')}</Label>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                    <Button
                      size="small"
                      appearance="secondary"
                      onClick={() => void handleExportLocalJson()}
                    >
                      {t('settingsExportJsonBtn')}
                    </Button>
                    <Button
                      size="small"
                      appearance="secondary"
                      onClick={() => backupFileInputRef.current?.click()}
                    >
                      {t('settingsImportJsonBtn')}
                    </Button>
                    <input
                      ref={backupFileInputRef}
                      type="file"
                      accept="application/json"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void handleImportLocalJson(file);
                      }}
                    />
                  </div>
                </div>
              )}

              {/* Optional iCloud Reminders Sync (Cloud builds only) */}
              {!IS_LOCAL_OFFLINE_BUILD && (
                <div
                  style={{
                    border: '1px solid #edebe9',
                    borderRadius: 8,
                    padding: '10px 12px',
                    background: '#faf9f8',
                  }}
                >
                  <Label size="small">{t('settingsIcloudTitle')}</Label>
                  {!serverCapabilities.features.icloudSync ? (
                    <div style={{ fontSize: 12, color: '#605e5c', marginTop: 4, lineHeight: 1.5 }}>
                      {lang === 'en'
                        ? 'Disabled on server by default. Set ENABLE_ICLOUD_SYNC=true on your Cloudflare Worker or self-hosted .env to enable.'
                        : '当前服务端未开启 iCloud 桥接（默认关闭，不影响正常多端同步）。如需开启，请在环境变量中设置 ENABLE_ICLOUD_SYNC=true 后重启或重新部署。'}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 4 }}>
                      <Switch
                        id="switch-icloud-sync"
                        checked={icloudEnabled}
                        onChange={(_, data) => handleToggleIcloud(data.checked)}
                        label={
                          icloudEnabled
                            ? lang === 'en'
                              ? 'iCloud Reminders Sync Enabled'
                              : '已启用 iCloud 提醒事项同步'
                            : lang === 'en'
                              ? 'Disabled (Click to enable)'
                              : '未启用（点击开启）'
                        }
                      />
                      {icloudEnabled && (
                        <>
                          <div style={{ fontSize: 12, color: '#605e5c' }}>
                            Server URL: <code>{getApiBaseUrl() || window.location.origin}</code>
                          </div>
                          <div>
                            <Label htmlFor="input-bridge-token" size="small">
                              iOS Scriptable Bridge Token
                            </Label>
                            <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                              <Input
                                id="input-bridge-token"
                                readOnly
                                value={bridgeBusy ? '...' : bridgeToken}
                                style={{ flex: 1, fontFamily: 'monospace', fontSize: 12 }}
                              />
                              <Button
                                size="small"
                                appearance="secondary"
                                disabled={!bridgeToken || bridgeBusy}
                                onClick={() => {
                                  void navigator.clipboard.writeText(bridgeToken);
                                  showToast(
                                    lang === 'en'
                                      ? 'Copied iCloud Bridge Token'
                                      : '已复制 iCloud Bridge Token',
                                  );
                                }}
                              >
                                {lang === 'en' ? 'Copy' : '复制'}
                              </Button>
                            </div>
                            {bridgeError && (
                              <div style={{ color: '#a4262c', fontSize: 12, marginTop: 4 }}>
                                {bridgeError}
                              </div>
                            )}
                            <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                              <Button
                                size="small"
                                appearance="secondary"
                                disabled={bridgeBusy}
                                onClick={() => void handleRotateBridgeToken()}
                              >
                                {lang === 'en' ? 'Rotate Token' : '重新生成 Token'}
                              </Button>
                              <Button
                                size="small"
                                appearance="subtle"
                                disabled={bridgeBusy}
                                onClick={() => void handleRevokeBridgeToken()}
                              >
                                {lang === 'en' ? 'Revoke & Disable' : '停用并关闭'}
                              </Button>
                              <Button
                                size="small"
                                appearance="primary"
                                onClick={handleTriggerIcloudScriptable}
                              >
                                {lang === 'en' ? 'Sync on iPhone' : '在 iPhone 唤起同步'}
                              </Button>
                            </div>
                          </div>
                          <div>
                            <Label htmlFor="input-icloud-script-name" size="small">
                              Scriptable Script Name (default: SyncMSToDo)
                            </Label>
                            <Input
                              id="input-icloud-script-name"
                              value={icloudScriptName}
                              onChange={(_, data) => setIcloudScriptNameState(data.value)}
                              placeholder="SyncMSToDo"
                              style={{ width: '100%', marginTop: 4 }}
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Custom Server URL (Cloud builds only) */}
              {!IS_LOCAL_OFFLINE_BUILD && (
                <div>
                  <Label htmlFor="input-worker-url" size="small">
                    {t('settingsServerUrlLabel')}
                  </Label>
                  <Input
                    id="input-worker-url"
                    placeholder={t('settingsServerUrlPlaceholder')}
                    value={apiBaseInput}
                    onChange={(_, data) => setApiBaseInput(data.value)}
                    style={{ width: '100%', marginTop: 4 }}
                  />
                </div>
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setSyncDialogOpen(false)}>
                {t('settingsCloseBtn')}
              </Button>
              {!IS_LOCAL_OFFLINE_BUILD && (
                <Button appearance="primary" onClick={handleSaveSyncSettings}>
                  {t('settingsSaveBtn')}
                </Button>
              )}
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
