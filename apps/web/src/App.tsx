import { useEffect, useMemo, useState, type FormEvent } from 'react';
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
  Delete20Regular,
  Dismiss20Regular,
  Home20Regular,
  Navigation20Regular,
  Note16Regular,
  Search16Regular,
  Settings20Regular,
  Star20Filled,
  Star20Regular,
  TextBulletListLtr20Regular,
  WeatherSunny20Regular,
} from '@fluentui/react-icons';
import { useLiveQuery } from 'dexie-react-hooks';
import { getLocalTodayIsoDate, type SmartListKey, type Task, type TaskList } from '@todo/shared';
import { DEFAULT_TASKS_LIST_ID, ensureSeedData, localDb } from './db/localDb';
import { loadSyncConfig, runDeltaSync, saveSyncConfig } from './sync/client';

type ActiveView =
  | { kind: 'smart'; key: SmartListKey }
  | { kind: 'list'; listId: string };

const VIEW_THEMES: Record<SmartListKey, { title: string; bg: string }> = {
  'my-day': { title: '我的一天', bg: '#4E6B99' },
  important: { title: '重要', bg: '#AC395D' },
  planned: { title: '已计划', bg: '#2B7A78' },
  tasks: { title: '任务', bg: '#3E5FA8' },
};

function formatChineseDate(date: Date): string {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(date);
}

export function App() {
  const today = getLocalTodayIsoDate();

  const [activeView, setActiveView] = useState<ActiveView>({ kind: 'smart', key: 'my-day' });
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newListTitle, setNewListTitle] = useState('');
  const [newStepTitle, setNewStepTitle] = useState('');
  const [showCompleted, setShowCompleted] = useState(true);
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [syncToken, setSyncToken] = useState('');
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  useEffect(() => {
    void ensureSeedData();
    void loadSyncConfig().then((cfg) => {
      setApiBaseUrl(cfg.apiBaseUrl);
      setSyncToken(cfg.syncToken);
    });
  }, []);

  const lists = useLiveQuery(
    () => localDb.taskLists.orderBy('sortOrder').filter((l) => l.deletedAt === null).toArray(),
    [],
    [] as TaskList[],
  );

  const allTasks = useLiveQuery(
    () => localDb.tasks.orderBy('sortOrder').filter((t) => t.deletedAt === null).toArray(),
    [],
    [] as Task[],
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
    const targetListId =
      activeView.kind === 'list' ? activeView.listId : DEFAULT_TASKS_LIST_ID;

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

    await localDb.tasks.put(task);
    setNewTaskTitle('');
  }

  async function handleAddList(e: FormEvent) {
    e.preventDefault();
    const title = newListTitle.trim();
    if (!title) return;
    const now = new Date().toISOString();
    const id = `list-${crypto.randomUUID()}`;
    await localDb.taskLists.put({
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
  }

  async function updateTask(task: Task, patch: Partial<Task>) {
    await localDb.tasks.put({
      ...task,
      ...patch,
      updatedAt: new Date().toISOString(),
    });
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

  async function handleSyncNow() {
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const result = await runDeltaSync();
      setSyncMessage(`同步完成（更新 ${result.updatedCount} 条记录）`);
    } catch (err) {
      setSyncMessage(err instanceof Error ? err.message : '同步失败，请检查 Worker 地址与令牌');
    } finally {
      setIsSyncing(false);
    }
  }

  async function handleSaveSyncSettings() {
    await saveSyncConfig(apiBaseUrl, syncToken);
    setSyncDialogOpen(false);
    setSyncMessage('同步配置已保存');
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
            {task.myDayDate === today && !(activeView.kind === 'smart' && activeView.key === 'my-day') && (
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

  return (
    <div className={`todo-shell ${selectedTask ? 'has-detail' : ''}`}>
      <div
        className={`mobile-backdrop ${sidebarOpen ? 'visible' : ''}`}
        onClick={() => setSidebarOpen(false)}
      />

      {/* Left Navigation Sidebar */}
      <aside className={`todo-sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="任务列表导航">
        <div className="sidebar-brand">
          <div className="sidebar-brand-title">
            <img src="/icon.svg" alt="" width={22} height={22} />
            <span>To Do</span>
          </div>
          <Tooltip content="立即同步到 Cloudflare Workers" relationship="label">
            <Button
              id="btn-sync-now"
              appearance="subtle"
              size="small"
              icon={<ArrowSync20Regular />}
              disabled={isSyncing}
              onClick={() => void handleSyncNow()}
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
            同步设置
          </Button>
          <span style={{ fontSize: 11, color: '#605e5c' }}>离线优先</span>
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
        </header>

        {syncMessage && <div className="sync-status-banner">{syncMessage}</div>}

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
              placeholder="添加任务，按回车保存"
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
              <Label htmlFor="input-due-date" size="small" style={{ display: 'block', marginBottom: 6 }}>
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
              {selectedTask.appleReminderId ? '已绑定 iCloud 提醒事项' : '仅本地 / Workers 同步'}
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

      {/* Sync Settings Dialog */}
      <Dialog open={syncDialogOpen} onOpenChange={(_, data) => setSyncDialogOpen(data.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Cloudflare Workers 同步设置</DialogTitle>
            <DialogContent style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <Label htmlFor="input-worker-url">Worker API 地址（同源部署可留空）</Label>
                <Input
                  id="input-worker-url"
                  placeholder="https://ms-todo-clone.<your-subdomain>.workers.dev"
                  value={apiBaseUrl}
                  onChange={(_, data) => setApiBaseUrl(data.value)}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </div>
              <div>
                <Label htmlFor="input-sync-token">Bearer Sync Token</Label>
                <Input
                  id="input-sync-token"
                  type="password"
                  placeholder="对应 wrangler secret put SYNC_API_TOKEN"
                  value={syncToken}
                  onChange={(_, data) => setSyncToken(data.value)}
                  style={{ width: '100%', marginTop: 4 }}
                />
              </div>
            </DialogContent>
            <DialogActions>
              <Button appearance="secondary" onClick={() => setSyncDialogOpen(false)}>
                取消
              </Button>
              <Button appearance="primary" onClick={() => void handleSaveSyncSettings()}>
                保存配置
              </Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </div>
  );
}
