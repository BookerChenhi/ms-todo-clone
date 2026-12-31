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
  Sparkle16Regular,
  Star20Filled,
  Star20Regular,
  TextBulletListLtr20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  AI_PROVIDER_PRESETS,
  applyDueDateMyDayRule,
  computeNextDueDate,
  computeNextReminderAt,
  extractTaskHashtags,
  formatRecurrenceLabel,
  getLocalTodayIsoDate,
  getUndoableActionsInReverseOrder,
  isAiActionUndoable,
  isDestructiveAiAction,
  isExplicitUndoCommand,
  normalizeAiRecurrence,
  normalizeAiReminderTimestamp,
  normalizeTag,
  parseNaturalTaskInput,
  sortTasksByDueTime,
  splitTextWithHashtags,
  summarizeAiActionLabel,
  taskHasHashtag,
  type AiAction,
  type AiActionRecord,
  type AiActionUndoPayload,
  type AiAudioClip,
  type AiConversationRecord,
  type AiMessageRecord,
  type AiSearchProvider,
  type AiSettings,
  type AiVoiceProvider,
  type AiWebSearchMode,
  type AiWorkspaceContext,
  type DeepgramLanguageOption,
  type ServerCapabilities,
  type SmartListKey,
  type Task,
  type TaskList,
} from '@todo/shared';
import {
  buildLocalDailyBriefing,
  compressImageFileToDataUrl,
  generateSubstepsWithAi,
  isAiEndpointReady,
  loadAiSettings,
  looksLikePureQuestion,
  saveAiSettings,
  sendAiWorkspaceMessage,
  testAiConnection,
  testDeepgramConnection,
  testTavilyConnection,
  transcribeAudioWithAi,
} from './ai/aiClient';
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
import { AiChatDock } from './components/AiChatDock';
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
  sendDesktopNotification,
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

  // Built-in AI Assistant state (Phase 1 + Phase 2 full-control)
  const [aiSettings, setAiSettingsState] = useState<AiSettings>(() =>
    loadAiSettings(session.user.id),
  );
  const [inputMode, setInputMode] = useState<'quick' | 'ai'>(
    () => loadAiSettings(session.user.id).defaultInputMode,
  );
  const [aiChatOpen, setAiChatOpen] = useState(false);
  const [activeConversationId, setActiveConversationId] = useState<string>('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiTestState, setAiTestState] = useState<{
    busy: boolean;
    ok?: boolean;
    message: string | null;
  }>({ busy: false, message: null });
  const [tavilyTestState, setTavilyTestState] = useState<{
    busy: boolean;
    ok?: boolean;
    message: string | null;
  }>({ busy: false, message: null });
  const [deepgramTestState, setDeepgramTestState] = useState<{
    busy: boolean;
    ok?: boolean;
    message: string | null;
  }>({ busy: false, message: null });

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

  const aiConversations = useLiveQuery(
    () => db.aiConversations.orderBy('updatedAt').reverse().toArray(),
    [db],
    [] as AiConversationRecord[],
  );

  useEffect(() => {
    if (!activeConversationId && aiConversations.length > 0 && aiConversations[0]) {
      setActiveConversationId(aiConversations[0].id);
    } else if (
      activeConversationId &&
      aiConversations.length > 0 &&
      !aiConversations.some((c) => c.id === activeConversationId)
    ) {
      setActiveConversationId(aiConversations[0]?.id ?? '');
    }
  }, [activeConversationId, aiConversations]);

  const aiMessages = useLiveQuery(
    () =>
      activeConversationId
        ? db.aiMessages.where('conversationId').equals(activeConversationId).sortBy('createdAt')
        : Promise.resolve([] as AiMessageRecord[]),
    [db, activeConversationId],
    [] as AiMessageRecord[],
  );

  // Global Ctrl+K / Cmd+K shortcut to open/focus AI Chat panel
  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setInputMode('ai');
        setAiChatOpen((prev) => !prev);
        window.setTimeout(() => {
          document.getElementById('input-ai-chat')?.focus();
        }, 40);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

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

  async function handleToggleComplete(task: Task): Promise<string | undefined> {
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
      return nextTaskId;
    }

    await updateTask(task, {
      isCompleted: next,
      completedAt: next ? now : null,
    });
    return undefined;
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
      version: '1.3.3',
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

  function updateAiSettings(patch: Partial<AiSettings>) {
    setAiSettingsState((prev) => {
      const next = { ...prev, ...patch };
      saveAiSettings(session.user.id, next);
      return next;
    });
  }

  const aiConfigured = useMemo(
    () => isAiEndpointReady(aiSettings, Boolean(serverCapabilities.features.aiServerDefault)),
    [aiSettings, serverCapabilities.features.aiServerDefault],
  );

  const serverAiDefaults = useMemo(
    () => ({
      aiServerDefault: Boolean(serverCapabilities.features.aiServerDefault),
      tavilyServerDefault: Boolean(serverCapabilities.features.tavilyServerDefault),
      deepgramServerDefault: Boolean(serverCapabilities.features.deepgramServerDefault),
    }),
    [
      serverCapabilities.features.aiServerDefault,
      serverCapabilities.features.tavilyServerDefault,
      serverCapabilities.features.deepgramServerDefault,
    ],
  );

  async function handleTestAiConnection() {
    setAiTestState({ busy: true, message: null });
    const res = await testAiConnection(
      aiSettings,
      session.token,
      serverAiDefaults.aiServerDefault,
    );
    setAiTestState({
      busy: false,
      ok: res.ok,
      message: res.ok
        ? lang === 'en'
          ? `Connected (${res.latencyMs}ms): ${res.message}`
          : `连接成功（${res.latencyMs}ms）：${res.message}`
        : `${lang === 'en' ? 'Failed' : '连接失败'} (${res.latencyMs}ms): ${res.message}`,
    });
  }

  async function handleTestTavily() {
    setTavilyTestState({ busy: true, message: null });
    const res = await testTavilyConnection(aiSettings, session.token, serverAiDefaults);
    setTavilyTestState({
      busy: false,
      ok: res.ok,
      message: res.ok
        ? lang === 'en'
          ? `Tavily OK (${res.latencyMs}ms)`
          : `Tavily 正常（${res.latencyMs}ms）：${res.message}`
        : `${lang === 'en' ? 'Tavily Failed' : 'Tavily 失败'} (${res.latencyMs}ms): ${res.message}`,
    });
  }

  async function handleTestDeepgram() {
    setDeepgramTestState({ busy: true, message: null });
    const res = await testDeepgramConnection(aiSettings, session.token, serverAiDefaults);
    setDeepgramTestState({
      busy: false,
      ok: res.ok,
      message: res.ok
        ? lang === 'en'
          ? `Deepgram OK (${res.latencyMs}ms)`
          : `Deepgram 正常（${res.latencyMs}ms）：${res.message}`
        : `${lang === 'en' ? 'Deepgram Failed' : 'Deepgram 失败'} (${res.latencyMs}ms): ${res.message}`,
    });
  }

  function buildAiWorkspaceContext(): AiWorkspaceContext {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const weekday = new Intl.DateTimeFormat(lang === 'en' ? 'en-US' : 'zh-CN', {
      weekday: 'long',
    }).format(now);
    const activeViewDescription =
      activeView.kind === 'smart'
        ? `smart:${activeView.key} (${currentHeader.title})`
        : activeView.kind === 'tag'
          ? `tag:${activeView.tag}`
          : `list:${currentHeader.title} (${activeView.listId})`;

    return {
      nowIso: now.toISOString(),
      localDate: today,
      localTime: `${hh}:${mm}`,
      weekday,
      lang,
      isDesktop: isDesktopApp(),
      isLocalOfflineEdition: IS_LOCAL_OFFLINE_BUILD,
      desktopState: desktopState
        ? {
            stickMode: desktopState.stickMode,
            stickOpacity: desktopState.stickOpacity,
            colorMode: desktopState.colorMode,
          }
        : null,
      activeViewDescription,
      lists,
      tasks: allTasks,
    };
  }

  async function ensureAiConversation(seedTitle: string): Promise<string> {
    if (activeConversationId) {
      const existing = await db.aiConversations.get(activeConversationId);
      if (existing) {
        await db.aiConversations.update(existing.id, { updatedAt: new Date().toISOString() });
        return existing.id;
      }
    }
    const now = new Date().toISOString();
    const cleanTitle = seedTitle.replace(/\s+/g, ' ').trim().slice(0, 28) || (lang === 'en' ? 'New chat' : '新对话');
    const conv: AiConversationRecord = {
      id: `conv-${crypto.randomUUID()}`,
      title: cleanTitle,
      createdAt: now,
      updatedAt: now,
    };
    await db.aiConversations.put(conv);
    setActiveConversationId(conv.id);
    return conv.id;
  }

  function handleNewAiConversation() {
    const now = new Date().toISOString();
    const conv: AiConversationRecord = {
      id: `conv-${crypto.randomUUID()}`,
      title: lang === 'en' ? `Chat ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : `新对话 ${new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`,
      createdAt: now,
      updatedAt: now,
    };
    void db.aiConversations.put(conv).then(() => setActiveConversationId(conv.id));
  }

  function handleClearAiConversation() {
    if (!activeConversationId) return;
    const convId = activeConversationId;
    void db.transaction('rw', [db.aiMessages, db.aiConversations], async () => {
      await db.aiMessages.where('conversationId').equals(convId).delete();
      await db.aiConversations.delete(convId);
    }).then(() => {
      setActiveConversationId('');
      showToast(lang === 'en' ? 'Cleared AI chat history' : '已清空当前 AI 对话记录');
    });
  }

  async function executeAiAction(
    action: AiAction,
  ): Promise<{ ok: boolean; message: string; undoPayload?: AiActionUndoPayload }> {
    const p = action.params ?? {};
    const str = (key: string): string => (typeof p[key] === 'string' ? p[key].trim() : '');
    const boolOpt = (key: string): boolean | undefined =>
      typeof p[key] === 'boolean' ? p[key] : undefined;

    const liveLists = (await db.taskLists.toArray()).filter((l) => l.deletedAt === null);
    const liveTasks = (await db.tasks.toArray()).filter((t) => t.deletedAt === null);

    const resolveList = (listId?: string, listName?: string): TaskList | undefined => {
      if (listId) {
        const byId = liveLists.find((l) => l.id === listId);
        if (byId) return byId;
      }
      if (listName) {
        const q = listName.trim().toLowerCase();
        return (
          liveLists.find((l) => l.title.trim().toLowerCase() === q) ??
          liveLists.find((l) => l.title.trim().toLowerCase().includes(q))
        );
      }
      return undefined;
    };

    const resolveTask = (taskId?: string, match?: string): Task | undefined => {
      if (taskId) {
        const byId = liveTasks.find((t) => t.id === taskId);
        if (byId) return byId;
      }
      if (match) {
        const q = match.trim().toLowerCase();
        return (
          liveTasks.find((t) => t.title.trim().toLowerCase() === q) ??
          liveTasks.find((t) => !t.isCompleted && t.title.toLowerCase().includes(q)) ??
          liveTasks.find((t) => t.title.toLowerCase().includes(q))
        );
      }
      return undefined;
    };

    const cloneTask = (t: Task): Task => JSON.parse(JSON.stringify(t)) as Task;
    const cloneList = (l: TaskList): TaskList => JSON.parse(JSON.stringify(l)) as TaskList;
    const now = new Date().toISOString();

    switch (action.type) {
      case 'create_task': {
        const title = str('title');
        if (!title) return { ok: false, message: '缺少任务标题' };

        const targetList =
          resolveList(str('listId'), str('listName')) ??
          (activeView.kind === 'list' ? liveLists.find((l) => l.id === activeView.listId) : undefined);
        const targetListId = targetList?.id ?? defaultListId;

        const dueDate =
          typeof p.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate.trim())
            ? p.dueDate.trim()
            : null;
        const reminderAt =
          typeof p.reminderAt === 'string'
            ? normalizeAiReminderTimestamp(p.reminderAt, dueDate)
            : dueDate
              ? normalizeAiReminderTimestamp(null, dueDate)
              : null;

        if (reminderAt && notifPerm === 'default') {
          const perm = await requestNotificationPermission();
          setNotifPerm(perm);
        }

        const wantMyDay = boolOpt('addToMyDay');
        const baseMyDay =
          wantMyDay === true
            ? today
            : activeView.kind === 'smart' && activeView.key === 'my-day'
              ? today
              : null;
        const myDayDate = applyDueDateMyDayRule(null, dueDate, baseMyDay, today);
        const recurrence = normalizeAiRecurrence(p.recurrence) ?? null;
        const taskId = `task-${crypto.randomUUID()}`;
        const rawSteps = Array.isArray(p.steps)
          ? p.steps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : [];

        const task: Task = {
          id: taskId,
          listId: targetListId,
          title,
          notes: str('notes'),
          isCompleted: false,
          completedAt: null,
          isImportant: boolOpt('isImportant') ?? (activeView.kind === 'smart' && activeView.key === 'important'),
          myDayDate,
          dueDate,
          dueHasTime: Boolean(typeof p.reminderAt === 'string' && p.reminderAt.trim()),
          reminderAt,
          recurrence,
          steps: rawSteps.map((s, idx) => ({
            id: `step-${crypto.randomUUID()}`,
            taskId,
            title: s.trim(),
            isCompleted: false,
            sortOrder: idx,
            createdAt: now,
            updatedAt: now,
            deletedAt: null,
          })),
          attachments: [],
          sortOrder: liveTasks.length,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        };

        await db.tasks.put(task);
        await markEntityDirty(db, 'task', task.id);
        triggerImmediateSync();
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Created "${task.title}"`
              : `已创建任务「${task.title}」${targetList ? `（${targetList.title}）` : ''}`,
          undoPayload: { kind: 'soft_delete_tasks', taskIds: [task.id] },
        };
      }

      case 'update_task': {
        const target = resolveTask(str('taskId'), str('taskTitleMatch') || str('title'));
        if (!target) {
          return {
            ok: false,
            message: lang === 'en' ? 'Matching task not found' : '未找到匹配的任务',
          };
        }
        const prevSnapshot = cloneTask(target);

        const wantComplete = boolOpt('isCompleted');
        if (wantComplete === true && !target.isCompleted && target.recurrence) {
          const spawnedId = await handleToggleComplete(target);
          return {
            ok: true,
            message:
              lang === 'en'
                ? `Completed recurring "${target.title}" and scheduled next occurrence`
                : `已完成循环任务「${target.title}」并生成下一次排期`,
            undoPayload: {
              kind: 'restore_tasks',
              tasks: [prevSnapshot],
              softDeleteTaskIds: spawnedId ? [spawnedId] : undefined,
            },
          };
        }

        const patch: Partial<Task> = {};
        if (typeof p.title === 'string' && p.title.trim()) patch.title = p.title.trim();
        if (typeof p.notes === 'string') patch.notes = p.notes;
        if (p.dueDate === null) {
          patch.dueDate = null;
        } else if (typeof p.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.dueDate.trim())) {
          patch.dueDate = p.dueDate.trim();
        }
        if (p.reminderAt === null) {
          patch.reminderAt = null;
        } else if (typeof p.reminderAt === 'string' && p.reminderAt.trim()) {
          patch.reminderAt = normalizeAiReminderTimestamp(
            p.reminderAt,
            patch.dueDate !== undefined ? patch.dueDate : target.dueDate,
          );
          patch.dueHasTime = true;
        }
        if (boolOpt('isImportant') !== undefined) patch.isImportant = boolOpt('isImportant');
        if (wantComplete !== undefined) {
          patch.isCompleted = wantComplete;
          patch.completedAt = wantComplete ? now : null;
          if (wantComplete) playCompletionDing();
        }
        if (boolOpt('addToMyDay') !== undefined) {
          patch.myDayDate = boolOpt('addToMyDay') ? today : null;
        }
        if (typeof p.listName === 'string' && p.listName.trim()) {
          const dest = resolveList(undefined, p.listName);
          if (dest) patch.listId = dest.id;
        }
        if (p.recurrence !== undefined) {
          patch.recurrence = p.recurrence === null ? null : normalizeAiRecurrence(p.recurrence);
        }

        await updateTask(target, patch);
        const changeNotes: string[] = [];
        if (patch.dueDate !== undefined) {
          changeNotes.push(
            patch.dueDate
              ? lang === 'en'
                ? `due ${patch.dueDate}`
                : `截止 ${patch.dueDate}`
              : lang === 'en'
                ? 'cleared due date'
                : '已清除截止日期',
          );
        }
        if (patch.reminderAt !== undefined) {
          changeNotes.push(
            patch.reminderAt
              ? lang === 'en'
                ? `remind ${formatReminderLabel(patch.reminderAt)}`
                : `提醒 ${formatReminderLabel(patch.reminderAt)}`
              : lang === 'en'
                ? 'cleared reminder'
                : '已清除提醒',
          );
        }
        if (patch.isCompleted !== undefined) {
          changeNotes.push(
            patch.isCompleted
              ? lang === 'en'
                ? 'completed'
                : '已完成'
              : lang === 'en'
                ? 'reopened'
                : '未完成',
          );
        }
        if (patch.isImportant !== undefined) {
          changeNotes.push(
            patch.isImportant
              ? lang === 'en'
                ? 'important'
                : '已星标'
              : lang === 'en'
                ? 'unstarred'
                : '取消星标',
          );
        }
        const detailSuffix = changeNotes.length > 0 ? `（${changeNotes.join(' · ')}）` : '';
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Updated "${target.title}"${changeNotes.length > 0 ? ` (${changeNotes.join(' · ')})` : ''}`
              : `已更新「${target.title}」${detailSuffix}`,
          undoPayload: { kind: 'restore_tasks', tasks: [prevSnapshot] },
        };
      }

      case 'delete_task': {
        const target = resolveTask(str('taskId'), str('taskTitleMatch'));
        if (!target) {
          return {
            ok: false,
            message: lang === 'en' ? 'Matching task not found' : '未找到要删除的任务',
          };
        }
        const prevSnapshot = cloneTask(target);
        await handleDeleteTask(target);
        return {
          ok: true,
          message: lang === 'en' ? `Deleted "${target.title}"` : `已删除任务「${target.title}」`,
          undoPayload: { kind: 'restore_tasks', tasks: [prevSnapshot] },
        };
      }

      case 'batch_reschedule_tasks': {
        const filter = str('filter');
        const newDueDate = str('newDueDate');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(newDueDate)) {
          return { ok: false, message: '无效的新截止日期格式（需要 YYYY-MM-DD）' };
        }
        const newReminderTime = str('newReminderTime');
        const listName = str('listName');
        const tag = str('tag');

        const matched = liveTasks.filter((t) => {
          if (t.isCompleted) return false;
          if (filter === 'overdue') return Boolean(t.dueDate && t.dueDate < today);
          if (filter === 'today_active') return t.dueDate === today || t.myDayDate === today;
          if (filter === 'list' && listName) {
            const l = resolveList(undefined, listName);
            return Boolean(l && t.listId === l.id);
          }
          if (filter === 'tag' && tag) {
            return taskHasHashtag(t, tag.startsWith('#') ? tag : `#${tag}`);
          }
          return false;
        });

        if (matched.length === 0) {
          return {
            ok: true,
            message: lang === 'en' ? 'No matching active tasks to reschedule' : '没有符合条件的未完成任务',
          };
        }

        const prevSnapshots = matched.map(cloneTask);
        const updatedTasks: Task[] = matched.map((t) => {
          const nextMyDay = applyDueDateMyDayRule(t.dueDate, newDueDate, t.myDayDate, today);
          const nextReminder = newReminderTime
            ? normalizeAiReminderTimestamp(`${newDueDate} ${newReminderTime}`, newDueDate)
            : t.reminderAt
              ? computeNextReminderAt(t.reminderAt, newDueDate)
              : normalizeAiReminderTimestamp(null, newDueDate);
          return {
            ...t,
            dueDate: newDueDate,
            myDayDate: nextMyDay,
            reminderAt: nextReminder,
            updatedAt: now,
          };
        });

        await db.tasks.bulkPut(updatedTasks);
        await markEntitiesDirty(
          db,
          updatedTasks.map((t) => ({ kind: 'task' as const, entityId: t.id })),
        );
        triggerImmediateSync();
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Rescheduled ${updatedTasks.length} task(s) to ${newDueDate}`
              : `已将 ${updatedTasks.length} 条任务批量改期至 ${newDueDate}`,
          undoPayload: { kind: 'restore_tasks', tasks: prevSnapshots },
        };
      }

      case 'add_substeps': {
        const target = resolveTask(str('taskId'), str('taskTitleMatch'));
        const rawSteps = Array.isArray(p.steps)
          ? p.steps.filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
          : [];
        if (!target || rawSteps.length === 0) {
          return { ok: false, message: '未找到目标任务或子步骤为空' };
        }
        const prevSnapshot = cloneTask(target);
        const baseOrder = target.steps.length;
        const added = rawSteps.map((title, idx) => ({
          id: `step-${crypto.randomUUID()}`,
          taskId: target.id,
          title: title.trim(),
          isCompleted: false,
          sortOrder: baseOrder + idx,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        }));
        await updateTask(target, { steps: [...target.steps, ...added] });
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Added ${added.length} substep(s) to "${target.title}"`
              : `已为「${target.title}」添加 ${added.length} 个子步骤`,
          undoPayload: { kind: 'restore_tasks', tasks: [prevSnapshot] },
        };
      }

      case 'update_substep': {
        const target = resolveTask(str('taskId'), str('taskTitleMatch'));
        if (!target) return { ok: false, message: '未找到目标任务' };
        const activeSteps = target.steps.filter((s) => s.deletedAt === null);
        const stepIdx = typeof p.stepIndex === 'number' ? p.stepIndex : -1;
        const matchStr = str('stepTitleMatch').toLowerCase();
        const stepTarget =
          (stepIdx >= 0 && activeSteps[stepIdx]) ||
          (matchStr ? activeSteps.find((s) => s.title.toLowerCase().includes(matchStr)) : undefined);
        if (!stepTarget) return { ok: false, message: '未找到匹配的子步骤' };

        const prevSnapshot = cloneTask(target);
        const newTitle = str('newTitle');
        const nextDone = boolOpt('isCompleted');
        const nextSteps = target.steps.map((s) =>
          s.id === stepTarget.id
            ? {
                ...s,
                title: newTitle || s.title,
                isCompleted: nextDone !== undefined ? nextDone : s.isCompleted,
                updatedAt: now,
              }
            : s,
        );
        await updateTask(target, { steps: nextSteps });
        return {
          ok: true,
          message: lang === 'en' ? `Updated substep "${stepTarget.title}"` : `已更新子步骤「${stepTarget.title}」`,
          undoPayload: { kind: 'restore_tasks', tasks: [prevSnapshot] },
        };
      }

      case 'delete_substep': {
        const target = resolveTask(str('taskId'), str('taskTitleMatch'));
        if (!target) return { ok: false, message: '未找到目标任务' };
        const activeSteps = target.steps.filter((s) => s.deletedAt === null);
        const stepIdx = typeof p.stepIndex === 'number' ? p.stepIndex : -1;
        const matchStr = str('stepTitleMatch').toLowerCase();
        const stepTarget =
          (stepIdx >= 0 && activeSteps[stepIdx]) ||
          (matchStr ? activeSteps.find((s) => s.title.toLowerCase().includes(matchStr)) : undefined);
        if (!stepTarget) return { ok: false, message: '未找到匹配的子步骤' };

        const prevSnapshot = cloneTask(target);
        const nextSteps = target.steps.map((s) =>
          s.id === stepTarget.id ? { ...s, deletedAt: now, updatedAt: now } : s,
        );
        await updateTask(target, { steps: nextSteps });
        return {
          ok: true,
          message: lang === 'en' ? `Deleted substep "${stepTarget.title}"` : `已删除子步骤「${stepTarget.title}」`,
          undoPayload: { kind: 'restore_tasks', tasks: [prevSnapshot] },
        };
      }

      case 'create_list': {
        const title = str('title');
        if (!title) return { ok: false, message: '分组名称不能为空' };
        const prevView = activeView;
        const existing = resolveList(undefined, title);
        if (existing) {
          selectView({ kind: 'list', listId: existing.id });
          return {
            ok: true,
            message: lang === 'en' ? `Switched to existing group "${existing.title}"` : `分组「${existing.title}」已存在，已切换过去`,
            undoPayload: { kind: 'restore_view', prevView },
          };
        }
        const id = `list-${crypto.randomUUID()}`;
        await db.taskLists.put({
          id,
          title,
          icon: 'list',
          themeColor: THEME_PALETTES[0].bg,
          groupId: null,
          isSystemDefault: false,
          sortOrder: liveLists.length,
          createdAt: now,
          updatedAt: now,
          deletedAt: null,
        });
        await markEntityDirty(db, 'list', id);
        selectView({ kind: 'list', listId: id });
        triggerImmediateSync();
        return {
          ok: true,
          message: lang === 'en' ? `Created group "${title}"` : `已新建分组「${title}」`,
          undoPayload: { kind: 'soft_delete_list', listId: id, prevView },
        };
      }

      case 'rename_list': {
        const target = resolveList(str('listId'), str('oldTitle'));
        const newTitle = str('newTitle');
        if (!target || target.isSystemDefault || !newTitle) {
          return { ok: false, message: '未找到可重命名的自定义分组' };
        }
        const prevListSnapshot = cloneList(target);
        await db.taskLists.put({ ...target, title: newTitle, updatedAt: now });
        await markEntityDirty(db, 'list', target.id);
        triggerImmediateSync();
        return {
          ok: true,
          message: lang === 'en' ? `Renamed "${target.title}" -> "${newTitle}"` : `已将分组「${target.title}」重命名为「${newTitle}」`,
          undoPayload: { kind: 'restore_lists_and_tasks', lists: [prevListSnapshot] },
        };
      }

      case 'delete_list': {
        const target = resolveList(str('listId'), str('title'));
        if (!target || target.isSystemDefault) {
          return { ok: false, message: '未找到可删除的自定义分组' };
        }
        const prevView = activeView;
        const prevListSnapshot = cloneList(target);
        const tasksInList = liveTasks.filter((t) => t.listId === target.id);
        const prevTasksSnapshots = tasksInList.map(cloneTask);
        const deletedTasks: Task[] = tasksInList.map((t) => ({ ...t, deletedAt: now, updatedAt: now }));
        await db.transaction('rw', [db.taskLists, db.tasks, db.dirty], async () => {
          await db.taskLists.put({ ...target, deletedAt: now, updatedAt: now });
          if (deletedTasks.length > 0) await db.tasks.bulkPut(deletedTasks);
          await markEntitiesDirty(db, [
            { kind: 'list', entityId: target.id },
            ...deletedTasks.map((t) => ({ kind: 'task' as const, entityId: t.id })),
          ]);
        });
        if (selectedTask && selectedTask.listId === target.id) setSelectedTaskId(null);
        if (activeView.kind === 'list' && activeView.listId === target.id) {
          selectView({ kind: 'smart', key: 'my-day' });
        }
        triggerImmediateSync();
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Deleted group "${target.title}" and ${deletedTasks.length} task(s)`
              : `已删除分组「${target.title}」及其 ${deletedTasks.length} 条任务`,
          undoPayload: {
            kind: 'restore_lists_and_tasks',
            lists: [prevListSnapshot],
            tasks: prevTasksSnapshots,
            prevView,
          },
        };
      }

      case 'switch_view': {
        const view = str('view');
        const target = str('target');
        const prevView = activeView;
        if (view === 'my-day' || view === 'important' || view === 'planned' || view === 'tasks') {
          selectView({ kind: 'smart', key: view });
          return {
            ok: true,
            message: lang === 'en' ? `Switched to ${view}` : `已切换视图至 ${view}`,
            undoPayload: { kind: 'restore_view', prevView },
          };
        }
        if (view === 'tag' && target) {
          const formatted = target.startsWith('#') ? target : `#${target}`;
          selectView({ kind: 'tag', tag: formatted });
          return {
            ok: true,
            message: lang === 'en' ? `Opened tag ${formatted}` : `已切换至标签 ${formatted}`,
            undoPayload: { kind: 'restore_view', prevView },
          };
        }
        if (view === 'list' && target) {
          const found = resolveList(undefined, target);
          if (!found) return { ok: false, message: `未找到分组「${target}」` };
          selectView({ kind: 'list', listId: found.id });
          return {
            ok: true,
            message: lang === 'en' ? `Opened group "${found.title}"` : `已切换至分组「${found.title}」`,
            undoPayload: { kind: 'restore_view', prevView },
          };
        }
        return { ok: false, message: '无效的目标视图参数' };
      }

      case 'open_task_detail': {
        const target = resolveTask(str('taskId'), str('taskTitleMatch'));
        if (!target) return { ok: false, message: '未找到要打开详情的任务' };
        const prevSelectedTaskId = selectedTaskId;
        setSelectedTaskId(target.id);
        return {
          ok: true,
          message: lang === 'en' ? `Opened "${target.title}"` : `已打开「${target.title}」详情`,
          undoPayload: { kind: 'restore_selected_task', prevSelectedTaskId },
        };
      }

      case 'set_search_query': {
        const prevQuery = searchQuery;
        const q = typeof p.query === 'string' ? p.query : '';
        setSearchQuery(q);
        return {
          ok: true,
          message: q
            ? lang === 'en'
              ? `Filtered by "${q}"`
              : `已搜索「${q}」`
            : lang === 'en'
              ? 'Cleared search filter'
              : '已清空搜索筛选',
          undoPayload: { kind: 'restore_search_query', prevQuery },
        };
      }

      case 'set_theme': {
        const themeId = str('themeId').toLowerCase();
        const themeMap: Record<string, string> = {
          blue: THEME_PALETTES[0].bg,
          cobalt: THEME_PALETTES[0].bg,
          rose: THEME_PALETTES[1].bg,
          green: THEME_PALETTES[2].bg,
          teal: THEME_PALETTES[2].bg,
          purple: THEME_PALETTES[3].bg,
          indigo: THEME_PALETTES[3].bg,
          amber: THEME_PALETTES[4].bg,
          terracotta: THEME_PALETTES[4].bg,
          slate: THEME_PALETTES[5].bg,
        };
        const bg = themeMap[themeId];
        if (!bg) return { ok: false, message: `未知主题：${themeId}` };
        const prevBg = viewThemes[currentViewKey] ?? null;
        handleSelectTheme(bg);
        return {
          ok: true,
          message: lang === 'en' ? `Applied theme ${themeId}` : `已切换主题为 ${themeId}`,
          undoPayload: { kind: 'restore_theme', viewKey: currentViewKey, prevBg },
        };
      }

      case 'set_language': {
        const prevLang = lang;
        const nextLang = str('lang') === 'en' ? 'en' : 'zh';
        setLang(nextLang);
        return {
          ok: true,
          message: nextLang === 'en' ? 'Switched language to English' : '已切换界面语言为简体中文',
          undoPayload: { kind: 'restore_language', prevLang },
        };
      }

      case 'trigger_sync': {
        await performSync({ silent: false });
        return { ok: true, message: lang === 'en' ? 'Sync triggered' : '已触发云端同步' };
      }

      case 'export_local_backup': {
        await handleExportLocalJson();
        return { ok: true, message: lang === 'en' ? 'Exported JSON backup' : '已导出本地 JSON 备份' };
      }

      case 'desktop_control': {
        if (!isDesktopApp()) {
          return {
            ok: false,
            message:
              lang === 'en'
                ? 'Desktop controls are only available inside the Windows EXE app'
                : '桌面贴纸/原生通知/更新检查仅在 Windows EXE 桌面版中可用',
          };
        }
        const prevDesktopState = desktopState
          ? {
              stickMode: Boolean(desktopState.stickMode),
              stickOpacity: desktopState.stickOpacity,
              colorMode: desktopState.colorMode,
            }
          : null;
        let desktopStateMutated = false;
        const ops: string[] = [];
        const wantStick = boolOpt('stickMode');
        if (wantStick !== undefined && wantStick !== Boolean(desktopState?.stickMode)) {
          await handleToggleDesktopStick();
          ops.push(wantStick ? '开启桌面贴纸' : '退出桌面贴纸');
          desktopStateMutated = true;
        }
        if (typeof p.stickOpacity === 'number' && [100, 85, 68, 45].includes(p.stickOpacity)) {
          await handleDesktopOpacity(p.stickOpacity);
          ops.push(`透明度 ${p.stickOpacity}%`);
          desktopStateMutated = true;
        }
        const cm = str('colorMode');
        if (cm === 'auto' || cm === 'dark_bg' || cm === 'light_bg') {
          await handleDesktopColorMode(cm);
          ops.push(`配色 ${cm}`);
          desktopStateMutated = true;
        }
        if (boolOpt('resampleWallpaper')) {
          await handleResampleWallpaper();
          ops.push('重新识别壁纸');
        }
        if (p.sendNotification && typeof p.sendNotification === 'object') {
          const n = p.sendNotification as { title?: string; body?: string };
          if (n.title && n.body) {
            const res = await sendDesktopNotification(n.title, n.body);
            ops.push(res.ok ? '已发系统通知' : `通知失败:${res.error ?? ''}`);
          }
        }
        if (boolOpt('checkUpdates')) {
          await handleCheckForUpdates();
          ops.push('已检查更新');
        }
        return {
          ok: true,
          message: ops.length > 0 ? ops.join(' · ') : '桌面状态未变更',
          undoPayload:
            desktopStateMutated && prevDesktopState
              ? { kind: 'restore_desktop_state', prevState: prevDesktopState }
              : undefined,
        };
      }
    }
  }

  async function executeUndoPayload(
    payload: AiActionUndoPayload,
  ): Promise<{ ok: boolean; message: string }> {
    const now = new Date().toISOString();
    switch (payload.kind) {
      case 'soft_delete_tasks': {
        const targets: Task[] = [];
        for (const id of payload.taskIds) {
          const existing = await db.tasks.get(id);
          if (existing && existing.deletedAt === null) {
            targets.push({ ...existing, deletedAt: now, updatedAt: now });
          }
        }
        if (targets.length > 0) {
          await db.transaction('rw', [db.tasks, db.dirty], async () => {
            await db.tasks.bulkPut(targets);
            await markEntitiesDirty(
              db,
              targets.map((t) => ({ kind: 'task' as const, entityId: t.id })),
            );
          });
          if (selectedTaskId && payload.taskIds.includes(selectedTaskId)) {
            setSelectedTaskId(null);
          }
          triggerImmediateSync();
        }
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Undone: removed ${targets.length || payload.taskIds.length} created task(s)`
              : `已撤回：移除刚创建的 ${targets.length || payload.taskIds.length} 条任务`,
        };
      }

      case 'restore_tasks': {
        const restored: Task[] = payload.tasks.map((t) => ({
          ...t,
          deletedAt: null,
          updatedAt: now,
        }));
        const extraSoftDeleted: Task[] = [];
        for (const delId of payload.softDeleteTaskIds ?? []) {
          const existing = await db.tasks.get(delId);
          if (existing && existing.deletedAt === null) {
            extraSoftDeleted.push({ ...existing, deletedAt: now, updatedAt: now });
          }
        }
        const allWrites = [...restored, ...extraSoftDeleted];
        if (allWrites.length > 0) {
          await db.transaction('rw', [db.tasks, db.dirty], async () => {
            await db.tasks.bulkPut(allWrites);
            await markEntitiesDirty(
              db,
              allWrites.map((t) => ({ kind: 'task' as const, entityId: t.id })),
            );
          });
          if (selectedTaskId && extraSoftDeleted.some((t) => t.id === selectedTaskId)) {
            setSelectedTaskId(null);
          }
          triggerImmediateSync();
        }
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Undone: restored ${restored.length} task(s) to previous state`
              : `已撤回：恢复 ${restored.length} 条任务至操作前状态`,
        };
      }

      case 'soft_delete_list': {
        const list = await db.taskLists.get(payload.listId);
        if (list && list.deletedAt === null) {
          const tasksInList = (await db.tasks.toArray()).filter(
            (t) => t.deletedAt === null && t.listId === list.id,
          );
          const deletedTasks = tasksInList.map((t) => ({ ...t, deletedAt: now, updatedAt: now }));
          await db.transaction('rw', [db.taskLists, db.tasks, db.dirty], async () => {
            await db.taskLists.put({ ...list, deletedAt: now, updatedAt: now });
            if (deletedTasks.length > 0) await db.tasks.bulkPut(deletedTasks);
            await markEntitiesDirty(db, [
              { kind: 'list', entityId: list.id },
              ...deletedTasks.map((t) => ({ kind: 'task' as const, entityId: t.id })),
            ]);
          });
          triggerImmediateSync();
        }
        if (payload.prevView) {
          selectView(payload.prevView);
        } else if (activeView.kind === 'list' && activeView.listId === payload.listId) {
          selectView({ kind: 'smart', key: 'my-day' });
        }
        return {
          ok: true,
          message: lang === 'en' ? 'Undone: removed created group' : '已撤回：移除新建分组',
        };
      }

      case 'restore_lists_and_tasks': {
        const restoredLists: TaskList[] = payload.lists.map((l) => ({
          ...l,
          deletedAt: null,
          updatedAt: now,
        }));
        const restoredTasks: Task[] = (payload.tasks ?? []).map((t) => ({
          ...t,
          deletedAt: null,
          updatedAt: now,
        }));
        await db.transaction('rw', [db.taskLists, db.tasks, db.dirty], async () => {
          if (restoredLists.length > 0) await db.taskLists.bulkPut(restoredLists);
          if (restoredTasks.length > 0) await db.tasks.bulkPut(restoredTasks);
          await markEntitiesDirty(db, [
            ...restoredLists.map((l) => ({ kind: 'list' as const, entityId: l.id })),
            ...restoredTasks.map((t) => ({ kind: 'task' as const, entityId: t.id })),
          ]);
        });
        if (payload.prevView) {
          selectView(payload.prevView);
        }
        triggerImmediateSync();
        return {
          ok: true,
          message:
            lang === 'en'
              ? `Undone: restored ${restoredLists.length} group(s)${restoredTasks.length > 0 ? ` and ${restoredTasks.length} task(s)` : ''}`
              : `已撤回：恢复 ${restoredLists.length} 个分组${restoredTasks.length > 0 ? `及 ${restoredTasks.length} 条任务` : ''}`,
        };
      }

      case 'restore_view': {
        selectView(payload.prevView);
        return {
          ok: true,
          message: lang === 'en' ? 'Undone: restored previous view' : '已撤回：切回原视图',
        };
      }

      case 'restore_selected_task': {
        setSelectedTaskId(payload.prevSelectedTaskId);
        return {
          ok: true,
          message: lang === 'en' ? 'Undone: restored task drawer' : '已撤回：恢复任务详情栏状态',
        };
      }

      case 'restore_search_query': {
        setSearchQuery(payload.prevQuery);
        return {
          ok: true,
          message: lang === 'en' ? 'Undone: restored search filter' : '已撤回：恢复原搜索条件',
        };
      }

      case 'restore_theme': {
        const next = { ...viewThemes };
        if (payload.prevBg === null) {
          delete next[payload.viewKey];
        } else {
          next[payload.viewKey] = payload.prevBg;
        }
        setViewThemes(next);
        try {
          localStorage.setItem(CUSTOM_THEME_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return {
          ok: true,
          message: lang === 'en' ? 'Undone: restored previous theme' : '已撤回：恢复原主题配色',
        };
      }

      case 'restore_language': {
        setLang(payload.prevLang);
        return {
          ok: true,
          message:
            payload.prevLang === 'en'
              ? 'Undone: switched back to English'
              : '已撤回：已恢复为简体中文',
        };
      }

      case 'restore_desktop_state': {
        if (!isDesktopApp()) {
          return { ok: false, message: '当前不在 Windows 桌面客户端中' };
        }
        const curStick = Boolean(desktopState?.stickMode);
        if (curStick !== payload.prevState.stickMode) {
          await handleToggleDesktopStick();
        }
        if (desktopState?.stickOpacity !== payload.prevState.stickOpacity) {
          await handleDesktopOpacity(payload.prevState.stickOpacity);
        }
        if (desktopState?.colorMode !== payload.prevState.colorMode) {
          await handleDesktopColorMode(payload.prevState.colorMode);
        }
        return {
          ok: true,
          message: lang === 'en' ? 'Undone: restored desktop settings' : '已撤回：恢复原 Windows 桌面设置',
        };
      }
    }
  }

  async function handleUndoAiActions(
    messageId: string,
    targetActionIds?: string[],
  ): Promise<{ undoneCount: number; labels: string[] }> {
    const msg = await db.aiMessages.get(messageId);
    if (!msg || !msg.actions || msg.actions.length === 0) {
      return { undoneCount: 0, labels: [] };
    }
    const idFilter = targetActionIds ? new Set(targetActionIds) : null;
    // Always execute undo in reverse order (LIFO) so dependent mutations unwind safely
    const toUndo = getUndoableActionsInReverseOrder(msg.actions).filter(
      (a) => !idFilter || idFilter.has(a.id),
    );
    if (toUndo.length === 0) {
      showToast(lang === 'en' ? 'No undoable actions left' : '没有可撤回的操作');
      return { undoneCount: 0, labels: [] };
    }

    const undoneMap = new Map<string, { message: string; undoneAt: string }>();
    const labels: string[] = [];
    for (const act of toUndo) {
      if (!act.undoPayload) continue;
      try {
        const res = await executeUndoPayload(act.undoPayload);
        if (res.ok) {
          undoneMap.set(act.id, { message: res.message, undoneAt: new Date().toISOString() });
          labels.push(act.label);
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : '撤回失败');
      }
    }

    if (undoneMap.size > 0) {
      const updatedActions: AiActionRecord[] = msg.actions.map((a) => {
        const done = undoneMap.get(a.id);
        if (!done) return a;
        return {
          ...a,
          status: 'undone',
          undoneAt: done.undoneAt,
          resultMessage: done.message,
        };
      });
      await db.aiMessages.update(messageId, { actions: updatedActions });
      showToast(
        lang === 'en'
          ? `Undone ${undoneMap.size} AI action(s)`
          : `已撤回 ${undoneMap.size} 项 AI 操作并同步`,
      );
    }
    return { undoneCount: undoneMap.size, labels };
  }

  async function handleUndoLastAiTurn(): Promise<{ undoneCount: number; labels: string[] }> {
    const convId = activeConversationId;
    if (!convId) return { undoneCount: 0, labels: [] };
    const msgs = await db.aiMessages.where('conversationId').equals(convId).sortBy('createdAt');
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      const m = msgs[i];
      if (m?.role === 'assistant' && m.actions?.some(isAiActionUndoable)) {
        return await handleUndoAiActions(m.id);
      }
    }
    showToast(lang === 'en' ? 'No recent AI actions to undo' : '当前对话暂无可撤回的 AI 操作');
    return { undoneCount: 0, labels: [] };
  }

  async function handleTranscribeAudioToText(clip: AiAudioClip): Promise<string> {
    const res = await transcribeAudioWithAi(
      aiSettings,
      clip,
      lang,
      session.token,
      serverAiDefaults,
    );
    return res.text;
  }

  async function handleSendAiMessage(
    rawText: string,
    images: string[],
    options?: { audio?: AiAudioClip | null; webSearch?: boolean; preferPlainText?: boolean },
  ) {
    const text = rawText.trim();
    const audio = options?.audio ?? null;
    const useWebSearch = options?.webSearch ?? aiSettings.webSearchEnabled;
    if (!text && images.length === 0 && !audio) return;

    const convId = await ensureAiConversation(
      text ||
        (audio
          ? lang === 'en'
            ? 'Voice recording'
            : '语音录音对话'
          : lang === 'en'
            ? 'Image task capture'
            : '图片任务识别'),
    );
    const userMsg: AiMessageRecord = {
      id: `msg-${crypto.randomUUID()}`,
      conversationId: convId,
      role: 'user',
      content: text,
      images: images.length > 0 ? images : undefined,
      audio: audio
        ? { dataUrl: audio.dataUrl, durationSec: audio.durationSec, format: audio.format }
        : undefined,
      webSearchUsed: useWebSearch || undefined,
      createdAt: new Date().toISOString(),
    };
    await db.aiMessages.put(userMsg);
    setAiBusy(true);

    try {
      const history = await db.aiMessages
        .where('conversationId')
        .equals(convId)
        .sortBy('createdAt');
      const priorHistory = history.filter((m) => m.id !== userMsg.id);

      // Instant deterministic Undo when the user types "撤回" / "撤销" / "撤回刚才的操作" / "undo"
      if (images.length === 0 && !audio && isExplicitUndoCommand(text)) {
        const lastUndoableMsg = [...priorHistory]
          .reverse()
          .find((m) => m.role === 'assistant' && m.actions?.some(isAiActionUndoable));
        if (lastUndoableMsg) {
          const undone = await handleUndoAiActions(lastUndoableMsg.id);
          const replyMsg: AiMessageRecord = {
            id: `msg-${crypto.randomUUID()}`,
            conversationId: convId,
            role: 'assistant',
            content:
              undone.undoneCount > 0
                ? lang === 'en'
                  ? `Undone ${undone.undoneCount} recent AI action(s):\n${undone.labels.map((l) => `• ${l}`).join('\n')}`
                  : `已撤回最近一轮的 ${undone.undoneCount} 项 AI 操作：\n${undone.labels.map((l) => `• ${l}`).join('\n')}`
                : lang === 'en'
                  ? 'Nothing left to undo.'
                  : '没有找到可撤回的操作。',
            createdAt: new Date().toISOString(),
          };
          await db.aiMessages.put(replyMsg);
          await db.aiConversations.update(convId, { updatedAt: replyMsg.createdAt });
          return;
        }
      }

      const parsed = await sendAiWorkspaceMessage(
        aiSettings,
        priorHistory,
        text,
        images,
        buildAiWorkspaceContext(),
        session.token,
        serverAiDefaults,
        { audio, webSearch: useWebSearch, preferPlainText: options?.preferPlainText },
      );

      // If recording was transcribed (via Deepgram or /audio/transcriptions), append transcript onto user bubble
      if (parsed.transcribedText) {
        const badge = parsed.voiceProviderUsed === 'deepgram' ? '🎙 Deepgram' : '🎙';
        const merged = text
          ? `${text}\n${badge}: ${parsed.transcribedText}`
          : `${badge}: ${parsed.transcribedText}`;
        await db.aiMessages.update(userMsg.id, { content: merged });
      }

      const actionRecords: AiActionRecord[] = [];
      for (const act of parsed.actions) {
        const shouldAutoRun = aiSettings.autoExecuteSafeActions && !act.destructive;
        if (shouldAutoRun) {
          try {
            const res = await executeAiAction(act);
            actionRecords.push({
              ...act,
              status: res.ok ? 'applied' : 'failed',
              resultMessage: res.message,
              undoPayload: res.ok ? res.undoPayload : undefined,
            });
          } catch (err) {
            actionRecords.push({
              ...act,
              status: 'failed',
              resultMessage: err instanceof Error ? err.message : String(err),
            });
          }
        } else {
          actionRecords.push({ ...act, status: 'pending' });
        }
      }

      if (!parsed.reply.trim() && actionRecords.length === 0) {
        throw new Error(lang === 'en' ? 'Model returned empty response' : '模型返回了空内容');
      }

      const assistantMsg: AiMessageRecord = {
        id: `msg-${crypto.randomUUID()}`,
        conversationId: convId,
        role: 'assistant',
        content: parsed.reply,
        webSearchUsed: useWebSearch || undefined,
        searchProviderLabel: parsed.searchProviderLabel,
        searchSources:
          parsed.searchSources && parsed.searchSources.length > 0
            ? parsed.searchSources
            : undefined,
        actions: actionRecords.length > 0 ? actionRecords : undefined,
        createdAt: new Date().toISOString(),
      };
      await db.aiMessages.put(assistantMsg);
      await db.aiConversations.update(convId, { updatedAt: assistantMsg.createdAt });
    } catch (err) {
      // Automatic Graceful Fallback to local NLP / local briefing when LLM is unconfigured, offline, or errors
      const errReason = err instanceof Error ? err.message : String(err);
      if (options?.preferPlainText || !text || looksLikePureQuestion(text)) {
        const localBriefing = buildLocalDailyBriefing(allTasks, lists, today, lang);
        const audioHint = audio
          ? lang === 'en'
            ? '\n\n(Your voice recording has been kept in chat history; configure an audio/transcription-capable AI API in Settings to parse recordings.)'
            : '\n\n（你的这段录音已保存在上方聊天记录中；在「账号与设置 → AI 设置」填好支持音频/转写的 API 后即可识别处理。）'
          : '';
        const fallbackMsg: AiMessageRecord = {
          id: `msg-${crypto.randomUUID()}`,
          conversationId: convId,
          role: 'assistant',
          content:
            lang === 'en'
              ? `AI service unavailable (${errReason}). Switched to local summary:\n\n${localBriefing}${audioHint}`
              : `大模型暂不可用（${errReason}），已自动降级为本地汇总：\n\n${localBriefing}${audioHint}`,
          fallbackUsed: true,
          createdAt: new Date().toISOString(),
        };
        await db.aiMessages.put(fallbackMsg);
        await db.aiConversations.update(convId, { updatedAt: fallbackMsg.createdAt });
      } else {
        const nlp = parseNaturalTaskInput(text);
        let finalTitle = nlp.cleanTitle || text;
        if (activeView.kind === 'tag' && !taskHasHashtag({ title: finalTitle }, activeView.tag)) {
          finalTitle = `${finalTitle} ${activeView.tag}`;
        }
        const dueDate =
          nlp.dueDate ??
          (activeView.kind === 'smart' && activeView.key === 'planned' ? today : null);
        const reminderAt = nlp.reminderAt ?? null;
        const targetListId = activeView.kind === 'list' ? activeView.listId : defaultListId;
        const baseMyDay = activeView.kind === 'smart' && activeView.key === 'my-day' ? today : null;
        const myDayDate = applyDueDateMyDayRule(null, dueDate, baseMyDay, today);
        const now = new Date().toISOString();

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
          dueHasTime: Boolean(nlp.dueHasTime),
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
        triggerImmediateSync();

        const fallbackAction: AiActionRecord = {
          id: `act-fallback-${crypto.randomUUID()}`,
          type: 'create_task',
          label: summarizeAiActionLabel('create_task', { title: finalTitle, dueDate }, lang),
          destructive: isDestructiveAiAction('create_task'),
          params: { title: finalTitle, dueDate, reminderAt },
          status: 'applied',
          resultMessage:
            reminderAt
              ? `${lang === 'en' ? 'Reminder' : '提醒'} ${formatReminderLabel(reminderAt)}`
              : lang === 'en'
                ? 'Saved locally'
                : '已通过本地引擎创建',
          undoPayload: { kind: 'soft_delete_tasks', taskIds: [task.id] },
        };

        const fallbackMsg: AiMessageRecord = {
          id: `msg-${crypto.randomUUID()}`,
          conversationId: convId,
          role: 'assistant',
          content:
            lang === 'en'
              ? `AI unavailable (${errReason}). Automatically fell back to local date/reminder parser and created your task.`
              : `大模型暂不可用（${errReason}），已自动降级到本地识别引擎并为你创建好了任务。`,
          actions: [fallbackAction],
          fallbackUsed: true,
          createdAt: new Date().toISOString(),
        };
        await db.aiMessages.put(fallbackMsg);
        await db.aiConversations.update(convId, { updatedAt: fallbackMsg.createdAt });
      }
    } finally {
      setAiBusy(false);
    }
  }

  async function handleApplyPendingActions(messageId: string, actionIds: string[]) {
    const msg = await db.aiMessages.get(messageId);
    if (!msg || !msg.actions) return;
    const idSet = new Set(actionIds);
    const updatedActions: AiActionRecord[] = [];
    for (const act of msg.actions) {
      if (act.status !== 'pending') {
        updatedActions.push(act);
        continue;
      }
      if (!idSet.has(act.id)) {
        updatedActions.push({ ...act, status: 'skipped' });
        continue;
      }
      try {
        const res = await executeAiAction(act);
        updatedActions.push({
          ...act,
          status: res.ok ? 'applied' : 'failed',
          resultMessage: res.message,
          undoPayload: res.ok ? res.undoPayload : undefined,
        });
      } catch (err) {
        updatedActions.push({
          ...act,
          status: 'failed',
          resultMessage: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await db.aiMessages.update(messageId, { actions: updatedActions });
    showToast(lang === 'en' ? 'Applied selected AI actions' : '已执行选中的 AI 操作');
  }

  async function handleSkipPendingActions(messageId: string) {
    const msg = await db.aiMessages.get(messageId);
    if (!msg || !msg.actions) return;
    const updatedActions: AiActionRecord[] = msg.actions.map((a) =>
      a.status === 'pending' ? { ...a, status: 'skipped' } : a,
    );
    await db.aiMessages.update(messageId, { actions: updatedActions });
  }

  async function handleRequestDailyBriefing() {
    setInputMode('ai');
    setAiChatOpen(true);
    const prompt =
      lang === 'en'
        ? 'Give me a concise Today Briefing: highlight overdue tasks, tasks due today, top 3 priorities, and suggest whether any overdue tasks should be rescheduled.'
        : '请给我生成一份简洁的「今日简报」：梳理已过期、今天到期和重要的待办，给出今天建议优先处理的 Top 3，并提示是否有需要批量改期的过期项。';
    await handleSendAiMessage(prompt, [], { preferPlainText: true });
  }

  async function handleAiBreakdownSubsteps(task: Task): Promise<string[]> {
    return await generateSubstepsWithAi(
      aiSettings,
      task,
      lang,
      session.token,
      Boolean(serverCapabilities.features.aiServerDefault),
    );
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
            <button
              id="btn-header-daily-briefing"
              type="button"
              className="header-list-btn"
              title={lang === 'en' ? 'AI Daily Briefing (Ctrl+K)' : '生成 AI 今日待办简报（Ctrl+K 打开 AI 对话）'}
              onClick={() => void handleRequestDailyBriefing()}
            >
              <Sparkle16Regular /> {lang === 'en' ? 'Briefing' : '今日简报'}
            </button>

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

        {/* Hybrid Bottom-Pinned Dock: Quick Add (Local NLP) + Upward Pop-Up Full-Control AI Chat */}
        <AiChatDock
          lang={lang}
          today={today}
          inputMode={inputMode}
          onChangeInputMode={(mode) => {
            setInputMode(mode);
            if (mode === 'quick') setAiChatOpen(false);
          }}
          chatOpen={aiChatOpen}
          onSetChatOpen={setAiChatOpen}
          newTaskTitle={newTaskTitle}
          onChangeTaskTitle={(val) => {
            setNewTaskTitle(val);
            if (nlpDismissedFor && val !== nlpDismissedFor) {
              setNlpDismissedFor(null);
            }
          }}
          parsedInput={parsedInput}
          onDismissNlp={() => setNlpDismissedFor(newTaskTitle)}
          formatReminderLabel={formatReminderLabel}
          onQuickAddTask={() => handleAddTask()}
          aiBusy={aiBusy}
          aiConfigured={aiConfigured}
          webSearchEnabled={aiSettings.webSearchEnabled}
          onToggleWebSearch={(enabled) => updateAiSettings({ webSearchEnabled: enabled })}
          conversations={aiConversations}
          activeConversationId={activeConversationId}
          messages={aiMessages}
          onSelectConversation={(id) => setActiveConversationId(id)}
          onNewConversation={handleNewAiConversation}
          onClearConversation={handleClearAiConversation}
          onOpenAiSettings={() => setSyncDialogOpen(true)}
          onSendAiMessage={handleSendAiMessage}
          onTranscribeAudioToText={handleTranscribeAudioToText}
          onShowNotice={(msg) => showToast(msg, 3600)}
          onRequestDailyBriefing={handleRequestDailyBriefing}
          onApplyPendingActions={handleApplyPendingActions}
          onSkipPendingActions={handleSkipPendingActions}
          onUndoAiAction={async (messageId, actionId) => {
            await handleUndoAiActions(messageId, [actionId]);
          }}
          onUndoAiMessageActions={async (messageId) => {
            await handleUndoAiActions(messageId);
          }}
          onUndoLastAiTurn={async () => {
            await handleUndoLastAiTurn();
          }}
          onCompressImage={compressImageFileToDataUrl}
        />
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
          onAiBreakdownSubsteps={handleAiBreakdownSubsteps}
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

              {/* AI 大模型助手设置（支持 DeepSeek / 通义千问 / Gemini / OpenAI / Kimi / 豆包 / 本地 Ollama / 自定义） */}
              <div
                id="settings-ai-card"
                style={{
                  border: '1px solid #d7e4fb',
                  borderRadius: 8,
                  padding: '10px 12px',
                  background: '#f6f9ff',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <Label size="small">
                    {lang === 'en' ? '✨ AI Assistant (OpenAI-Compatible)' : '✨ AI 大模型助手设置（全功能控制）'}
                  </Label>
                  <span style={{ fontSize: 11, color: aiConfigured ? '#107c10' : '#a4262c', fontWeight: 600 }}>
                    {aiConfigured
                      ? lang === 'en'
                        ? '● Ready'
                        : '● 已就绪'
                      : lang === 'en'
                        ? '○ Not configured (Local fallback active)'
                        : '○ 未配置（自动降级本地识别）'}
                  </span>
                </div>

                <div style={{ fontSize: 12, color: '#505050', lineHeight: 1.5 }}>
                  {lang === 'en'
                    ? 'Supports DeepSeek, Qwen, Gemini, OpenAI, Kimi, Doubao, Local Ollama, or any OpenAI-compatible endpoint. Shortcut: Ctrl+K. Automatically falls back to local parser when offline.'
                    : '支持 DeepSeek / 通义千问 / Gemini / OpenAI / Kimi / 豆包 / 本地 Ollama 等所有兼容 OpenAI 接口的模型。快捷键 Ctrl+K 唤起对话；断网或异常时自动降级到本地识别引擎。'}
                </div>

                <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
                  {AI_PROVIDER_PRESETS.map((preset) => (
                    <Button
                      key={preset.id}
                      size="small"
                      appearance={aiSettings.providerId === preset.id ? 'primary' : 'secondary'}
                      onClick={() => {
                        updateAiSettings({
                          providerId: preset.id,
                          baseUrl: preset.baseUrl || aiSettings.baseUrl,
                          model: preset.defaultModel || aiSettings.model,
                        });
                        setAiTestState({ busy: false, message: null });
                      }}
                    >
                      {lang === 'en' ? preset.nameEn : preset.nameZh}
                    </Button>
                  ))}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                  <div>
                    <Label htmlFor="input-ai-base-url" size="small">
                      Base URL
                    </Label>
                    <Input
                      id="input-ai-base-url"
                      size="small"
                      autoComplete="off"
                      placeholder="https://api.deepseek.com/v1"
                      value={aiSettings.baseUrl}
                      onChange={(_, data) => updateAiSettings({ baseUrl: data.value })}
                      style={{ width: '100%', marginTop: 2 }}
                    />
                  </div>
                  <div>
                    <Label htmlFor="input-ai-model" size="small">
                      Model
                    </Label>
                    <Input
                      id="input-ai-model"
                      size="small"
                      autoComplete="off"
                      placeholder="deepseek-chat"
                      value={aiSettings.model}
                      onChange={(_, data) => updateAiSettings({ model: data.value })}
                      style={{ width: '100%', marginTop: 2 }}
                    />
                  </div>
                </div>

                <div>
                  <Label htmlFor="input-ai-api-key" size="small">
                    API Key
                    {aiSettings.providerId === 'ollama'
                      ? lang === 'en'
                        ? ' (Optional for local Ollama)'
                        : '（本地 Ollama 可留空）'
                      : serverCapabilities.features.aiServerDefault
                        ? lang === 'en'
                          ? ' (Optional — server default configured)'
                          : '（留空则使用服务端默认 Key）'
                        : ''}
                  </Label>
                  <Input
                    id="input-ai-api-key"
                    size="small"
                    type="password"
                    autoComplete="off"
                    placeholder="sk-..."
                    value={aiSettings.apiKey}
                    onChange={(_, data) => updateAiSettings({ apiKey: data.value })}
                    style={{ width: '100%', marginTop: 2 }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontSize: 12, color: '#605e5c' }}>
                      {lang === 'en' ? 'Default bottom bar:' : '底栏默认模式：'}
                    </span>
                    <Button
                      size="small"
                      appearance={aiSettings.defaultInputMode === 'quick' ? 'primary' : 'secondary'}
                      onClick={() => {
                        updateAiSettings({ defaultInputMode: 'quick' });
                        setInputMode('quick');
                      }}
                    >
                      {lang === 'en' ? '⚡ Quick Add' : '⚡ 快速记事'}
                    </Button>
                    <Button
                      size="small"
                      appearance={aiSettings.defaultInputMode === 'ai' ? 'primary' : 'secondary'}
                      onClick={() => {
                        updateAiSettings({ defaultInputMode: 'ai' });
                        setInputMode('ai');
                      }}
                    >
                      {lang === 'en' ? '✨ AI Chat' : '✨ AI 对话'}
                    </Button>
                  </div>
                </div>

                <Switch
                  id="switch-ai-auto-exec"
                  checked={aiSettings.autoExecuteSafeActions}
                  onChange={(_, data) => updateAiSettings({ autoExecuteSafeActions: data.checked })}
                  label={
                    lang === 'en'
                      ? 'Auto-execute safe actions (deletions always ask confirmation)'
                      : '非删除操作自动执行（删除任务/分组始终需勾选确认）'
                  }
                />

                <div>
                  <Label htmlFor="input-ai-extra-json" size="small">
                    {lang === 'en' ? 'Extra LLM Request JSON (Optional)' : '通用大模型扩展参数 JSON（可选）'}
                  </Label>
                  <Input
                    id="input-ai-extra-json"
                    size="small"
                    autoComplete="off"
                    placeholder='{"thinking": {"type": "enabled"}}'
                    value={aiSettings.extraBodyJson}
                    onChange={(_, data) => updateAiSettings({ extraBodyJson: data.value })}
                    style={{ width: '100%', marginTop: 2 }}
                  />
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Button
                    id="btn-test-ai-connection"
                    size="small"
                    appearance="secondary"
                    disabled={aiTestState.busy}
                    onClick={() => void handleTestAiConnection()}
                  >
                    {aiTestState.busy
                      ? lang === 'en'
                        ? 'Testing LLM...'
                        : '测试大模型中...'
                      : lang === 'en'
                        ? 'Test LLM Connection'
                        : '测试大模型连接'}
                  </Button>
                  {aiTestState.message && (
                    <span
                      style={{
                        fontSize: 12,
                        color: aiTestState.ok ? '#107c10' : '#a4262c',
                        wordBreak: 'break-word',
                      }}
                    >
                      {aiTestState.message}
                    </span>
                  )}
                </div>

                {/* ② 联网搜索入口：默认 Tavily，兼容通用大模型内置搜索 */}
                <div
                  id="settings-ai-search-section"
                  style={{
                    borderTop: '1px dashed #d3dff2',
                    paddingTop: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <Label size="small">
                      {lang === 'en' ? '🌐 Web Search Engine (Default: Tavily)' : '🌐 联网搜索接口（默认 Tavily，兼容通用接口）'}
                    </Label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button
                        size="small"
                        appearance={(aiSettings.searchProvider ?? 'tavily') === 'tavily' ? 'primary' : 'secondary'}
                        onClick={() => updateAiSettings({ searchProvider: 'tavily' as AiSearchProvider })}
                      >
                        Tavily（默认）
                      </Button>
                      <Button
                        size="small"
                        appearance={aiSettings.searchProvider === 'llm_builtin' ? 'primary' : 'secondary'}
                        onClick={() => updateAiSettings({ searchProvider: 'llm_builtin' as AiSearchProvider })}
                      >
                        {lang === 'en' ? 'Generic LLM' : '通用模型联网'}
                      </Button>
                    </div>
                  </div>

                  <Switch
                    id="switch-ai-web-search"
                    checked={aiSettings.webSearchEnabled}
                    onChange={(_, data) => updateAiSettings({ webSearchEnabled: data.checked })}
                    label={
                      lang === 'en'
                        ? 'Enable Web Search by default (can also toggle in chat header)'
                        : '默认开启联网搜索（也可在聊天面板顶部随时一键开关）'
                    }
                  />

                  {(aiSettings.searchProvider ?? 'tavily') === 'tavily' ? (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <div>
                          <Label htmlFor="input-tavily-key" size="small">
                            Tavily API Key
                            {serverAiDefaults.tavilyServerDefault
                              ? lang === 'en'
                                ? ' (Server default active)'
                                : '（留空使用服务端默认）'
                              : ''}
                          </Label>
                          <Input
                            id="input-tavily-key"
                            size="small"
                            type="password"
                            autoComplete="off"
                            placeholder="tvly-..."
                            value={aiSettings.tavilyApiKey}
                            onChange={(_, data) => updateAiSettings({ tavilyApiKey: data.value })}
                            style={{ width: '100%', marginTop: 2 }}
                          />
                        </div>
                        <div>
                          <Label htmlFor="input-tavily-url" size="small">
                            Tavily Base URL
                          </Label>
                          <Input
                            id="input-tavily-url"
                            size="small"
                            autoComplete="off"
                            placeholder="https://api.tavily.com"
                            value={aiSettings.tavilyBaseUrl}
                            onChange={(_, data) => updateAiSettings({ tavilyBaseUrl: data.value })}
                            style={{ width: '100%', marginTop: 2 }}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <select
                          id="select-tavily-depth"
                          className="recurrence-freq-select"
                          value={aiSettings.tavilySearchDepth}
                          onChange={(e) =>
                            updateAiSettings({
                              tavilySearchDepth: e.target.value as 'basic' | 'advanced',
                            })
                          }
                        >
                          <option value="basic">
                            {lang === 'en' ? 'Depth: Basic (Fast)' : '搜索深度：基础（快）'}
                          </option>
                          <option value="advanced">
                            {lang === 'en' ? 'Depth: Advanced (Deep)' : '搜索深度：深度检索（更全）'}
                          </option>
                        </select>
                        <Button
                          id="btn-test-tavily"
                          size="small"
                          appearance="secondary"
                          disabled={tavilyTestState.busy}
                          onClick={() => void handleTestTavily()}
                        >
                          {tavilyTestState.busy
                            ? lang === 'en'
                              ? 'Testing...'
                              : '测试中...'
                            : lang === 'en'
                              ? 'Test Tavily'
                              : '测试 Tavily 搜索'}
                        </Button>
                        {tavilyTestState.message && (
                          <span
                            style={{
                              fontSize: 12,
                              color: tavilyTestState.ok ? '#107c10' : '#a4262c',
                              wordBreak: 'break-word',
                            }}
                          >
                            {tavilyTestState.message}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: '#605e5c' }}>
                        {lang === 'en'
                          ? 'If Tavily Key is empty or unreachable, automatically falls back to generic LLM built-in search.'
                          : '说明：Tavily 搜索结果将自动注入通用大模型并附带参考来源链接；未填 Key 或异常时自动回退通用模型联网。'}
                      </div>
                    </>
                  ) : (
                    <div>
                      <Label size="small">
                        {lang === 'en' ? 'Generic LLM Web Search Protocol' : '通用大模型联网参数协议'}
                      </Label>
                      <select
                        id="select-ai-web-search-mode"
                        className="recurrence-freq-select"
                        style={{ width: '100%', marginTop: 2 }}
                        value={aiSettings.webSearchMode}
                        onChange={(e) =>
                          updateAiSettings({ webSearchMode: e.target.value as AiWebSearchMode })
                        }
                      >
                        <option value="auto">
                          {lang === 'en'
                            ? 'Auto (Recommended — compatible with most APIs)'
                            : '自动兼容（推荐，同时适配主流厂商与中转 API）'}
                        </option>
                        <option value="enable_search">enable_search: true（千问/豆包/DeepSeek等）</option>
                        <option value="openai_web_search">web_search_options（OpenAI 官方）</option>
                        <option value="online_suffix">模型名追加 :online（OpenRouter）</option>
                      </select>
                    </div>
                  )}
                </div>

                {/* ③ 语音模型入口：默认 Deepgram，兼容通用 OpenAI 音频/转写接口 */}
                <div
                  id="settings-ai-voice-section"
                  style={{
                    borderTop: '1px dashed #d3dff2',
                    paddingTop: 10,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <Label size="small">
                      {lang === 'en' ? '🎙 Voice / STT Engine (Default: Deepgram)' : '🎙 语音模型接口（默认 Deepgram，兼容通用接口）'}
                    </Label>
                    <div style={{ display: 'flex', gap: 6 }}>
                      <Button
                        size="small"
                        appearance={(aiSettings.voiceProvider ?? 'deepgram') === 'deepgram' ? 'primary' : 'secondary'}
                        onClick={() => updateAiSettings({ voiceProvider: 'deepgram' as AiVoiceProvider })}
                      >
                        Deepgram（默认）
                      </Button>
                      <Button
                        size="small"
                        appearance={aiSettings.voiceProvider === 'openai_compatible' ? 'primary' : 'secondary'}
                        onClick={() =>
                          updateAiSettings({ voiceProvider: 'openai_compatible' as AiVoiceProvider })
                        }
                      >
                        {lang === 'en' ? 'Generic Audio API' : '通用语音接口'}
                      </Button>
                    </div>
                  </div>

                  {(aiSettings.voiceProvider ?? 'deepgram') === 'deepgram' ? (
                    <>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <div>
                          <Label htmlFor="input-deepgram-key" size="small">
                            Deepgram API Key
                            {serverAiDefaults.deepgramServerDefault
                              ? lang === 'en'
                                ? ' (Server default active)'
                                : '（留空使用服务端默认）'
                              : ''}
                          </Label>
                          <Input
                            id="input-deepgram-key"
                            size="small"
                            type="password"
                            autoComplete="off"
                            placeholder="Deepgram API Key..."
                            value={aiSettings.deepgramApiKey}
                            onChange={(_, data) => updateAiSettings({ deepgramApiKey: data.value })}
                            style={{ width: '100%', marginTop: 2 }}
                          />
                        </div>
                        <div>
                          <Label htmlFor="input-deepgram-url" size="small">
                            Deepgram Base URL
                          </Label>
                          <Input
                            id="input-deepgram-url"
                            size="small"
                            autoComplete="off"
                            placeholder="https://api.deepgram.com/v1"
                            value={aiSettings.deepgramBaseUrl}
                            onChange={(_, data) => updateAiSettings({ deepgramBaseUrl: data.value })}
                            style={{ width: '100%', marginTop: 2 }}
                          />
                        </div>
                      </div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <div>
                          <Label htmlFor="input-deepgram-model" size="small">
                            {lang === 'en' ? 'Deepgram Model' : 'Deepgram 模型'}
                          </Label>
                          <Input
                            id="input-deepgram-model"
                            size="small"
                            autoComplete="off"
                            placeholder="nova-2"
                            value={aiSettings.deepgramModel}
                            onChange={(_, data) => updateAiSettings({ deepgramModel: data.value })}
                            style={{ width: '100%', marginTop: 2 }}
                          />
                        </div>
                        <div>
                          <Label size="small">
                            {lang === 'en' ? 'Recognition Language' : '语音识别语言'}
                          </Label>
                          <select
                            id="select-deepgram-lang"
                            className="recurrence-freq-select"
                            style={{ width: '100%', marginTop: 2 }}
                            value={aiSettings.deepgramLanguage}
                            onChange={(e) =>
                              updateAiSettings({
                                deepgramLanguage: e.target.value as DeepgramLanguageOption,
                              })
                            }
                          >
                            <option value="auto">
                              {lang === 'en' ? 'Auto Detect (Recommended)' : '自动检测语种（推荐）'}
                            </option>
                            <option value="zh-CN">简体中文（zh-CN）</option>
                            <option value="en">English（en）</option>
                            <option value="multi">多语混合（multi，需 nova-3）</option>
                          </select>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Button
                          id="btn-test-deepgram"
                          size="small"
                          appearance="secondary"
                          disabled={deepgramTestState.busy}
                          onClick={() => void handleTestDeepgram()}
                        >
                          {deepgramTestState.busy
                            ? lang === 'en'
                              ? 'Testing...'
                              : '测试中...'
                            : lang === 'en'
                              ? 'Test Deepgram'
                              : '测试 Deepgram 语音'}
                        </Button>
                        {deepgramTestState.message && (
                          <span
                            style={{
                              fontSize: 12,
                              color: deepgramTestState.ok ? '#107c10' : '#a4262c',
                              wordBreak: 'break-word',
                            }}
                          >
                            {deepgramTestState.message}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: 11, color: '#605e5c' }}>
                        {lang === 'en'
                          ? 'Recordings are transcribed via Deepgram first and sent to your LLM; if Deepgram Key is empty, automatically falls back to generic audio API.'
                          : '说明：录音默认走 Deepgram 高精度识别后交给通用大模型执行待办操作；未填 Key 时自动回退通用语音接口。'}
                      </div>
                    </>
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                      <div>
                        <Label size="small">
                          {lang === 'en' ? 'Generic Recording Mode' : '通用接口录音发送方式'}
                        </Label>
                        <select
                          id="select-ai-audio-mode"
                          className="recurrence-freq-select"
                          style={{ width: '100%', marginTop: 2 }}
                          value={aiSettings.audioInputMode}
                          onChange={(e) =>
                            updateAiSettings({
                              audioInputMode: e.target.value as 'multimodal' | 'transcribe',
                            })
                          }
                        >
                          <option value="multimodal">
                            {lang === 'en'
                              ? 'Direct Audio (input_audio, auto-fallback STT)'
                              : '多模态音频直传（不支持时自动转写兜底）'}
                          </option>
                          <option value="transcribe">
                            {lang === 'en'
                              ? 'Transcribe First (/audio/transcriptions)'
                              : '通用语音转写接口（/audio/transcriptions）'}
                          </option>
                        </select>
                      </div>
                      <div>
                        <Label htmlFor="input-ai-transcribe-model" size="small">
                          {lang === 'en' ? 'Transcription Model (STT)' : '通用语音转写模型'}
                        </Label>
                        <Input
                          id="input-ai-transcribe-model"
                          size="small"
                          autoComplete="off"
                          placeholder="whisper-1"
                          value={aiSettings.transcribeModel}
                          onChange={(_, data) => updateAiSettings({ transcribeModel: data.value })}
                          style={{ width: '100%', marginTop: 2 }}
                        />
                      </div>
                    </div>
                  )}
                </div>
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
                      {t('settingsCurrentVersion')}v{desktopState?.version || '1.3.3'}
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
