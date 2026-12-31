import { useEffect, useRef, useState } from 'react';
import { Button } from '@fluentui/react-components';
import {
  Add20Regular,
  Alert16Regular,
  ArrowUndo16Regular,
  Attach16Regular,
  CalendarLtr20Regular,
  Checkmark16Regular,
  ChevronDown16Regular,
  Delete16Regular,
  Dismiss16Regular,
  Globe16Regular,
  Mic16Regular,
  Record16Regular,
  RecordStop16Regular,
  Send16Regular,
  Settings16Regular,
  Sparkle20Regular,
} from '@fluentui/react-icons';
import {
  isAiActionUndoable,
  parseNaturalTaskInput,
  type AiActionRecord,
  type AiAudioClip,
  type AiConversationRecord,
  type AiMessageRecord,
} from '@todo/shared';
import {
  blobToWavAudioClip,
  startAudioRecording,
  startSpeechDictation,
  type AudioRecorderSession,
  type SpeechDictationHandle,
} from '../ai/audioTools';
import type { AppLanguage } from '../i18n';

type ParsedNaturalTaskInput = ReturnType<typeof parseNaturalTaskInput>;

interface AiChatDockProps {
  lang: AppLanguage;
  today: string;
  inputMode: 'quick' | 'ai';
  onChangeInputMode: (mode: 'quick' | 'ai') => void;
  chatOpen: boolean;
  onSetChatOpen: (open: boolean) => void;
  // Quick add state (existing local NLP path)
  newTaskTitle: string;
  onChangeTaskTitle: (val: string) => void;
  parsedInput: ParsedNaturalTaskInput | null;
  onDismissNlp: () => void;
  formatReminderLabel: (iso: string) => string;
  onQuickAddTask: () => Promise<void>;
  // AI chat state
  aiBusy: boolean;
  aiConfigured: boolean;
  webSearchEnabled: boolean;
  onToggleWebSearch: (enabled: boolean) => void;
  conversations: AiConversationRecord[];
  activeConversationId: string;
  messages: AiMessageRecord[];
  onSelectConversation: (convId: string) => void;
  onNewConversation: () => void;
  onClearConversation: () => void;
  onOpenAiSettings: () => void;
  onSendAiMessage: (
    text: string,
    images: string[],
    options?: { audio?: AiAudioClip | null; webSearch?: boolean },
  ) => Promise<void>;
  onTranscribeAudioToText: (clip: AiAudioClip) => Promise<string>;
  onShowNotice: (msg: string) => void;
  onRequestDailyBriefing: () => Promise<void>;
  onApplyPendingActions: (messageId: string, actionIds: string[]) => Promise<void>;
  onSkipPendingActions: (messageId: string) => Promise<void>;
  onUndoAiAction: (messageId: string, actionId: string) => Promise<void>;
  onUndoAiMessageActions: (messageId: string) => Promise<void>;
  onUndoLastAiTurn: () => Promise<void>;
  onCompressImage: (file: File) => Promise<string>;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function AiChatDock({
  lang,
  today,
  inputMode,
  onChangeInputMode,
  chatOpen,
  onSetChatOpen,
  newTaskTitle,
  onChangeTaskTitle,
  parsedInput,
  onDismissNlp,
  formatReminderLabel,
  onQuickAddTask,
  aiBusy,
  aiConfigured,
  webSearchEnabled,
  onToggleWebSearch,
  conversations,
  activeConversationId,
  messages,
  onSelectConversation,
  onNewConversation,
  onClearConversation,
  onOpenAiSettings,
  onSendAiMessage,
  onTranscribeAudioToText,
  onShowNotice,
  onRequestDailyBriefing,
  onApplyPendingActions,
  onSkipPendingActions,
  onUndoAiAction,
  onUndoAiMessageActions,
  onUndoLastAiTurn,
  onCompressImage,
}: AiChatDockProps) {
  const [aiInput, setAiInput] = useState('');
  const [pendingImages, setPendingImages] = useState<string[]>([]);
  const [pendingAudio, setPendingAudio] = useState<AiAudioClip | null>(null);
  const [dictating, setDictating] = useState(false);
  const [dictationInterim, setDictationInterim] = useState('');
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [transcribingAudio, setTranscribingAudio] = useState(false);
  const [undoingKey, setUndoingKey] = useState<string | null>(null);
  const [checkedActionIds, setCheckedActionIds] = useState<Record<string, boolean>>({});
  const hasUndoableInConversation = messages.some(
    (m) => m.role === 'assistant' && m.actions?.some(isAiActionUndoable),
  );
  const feedRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dictationRef = useRef<SpeechDictationHandle | null>(null);
  const recorderRef = useRef<AudioRecorderSession | null>(null);
  const recordTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (chatOpen && feedRef.current) {
      feedRef.current.scrollTop = feedRef.current.scrollHeight;
    }
  }, [chatOpen, messages.length, aiBusy]);

  // Cleanup dictation / recorder on unmount
  useEffect(() => {
    return () => {
      dictationRef.current?.stop();
      recorderRef.current?.cancel();
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
      }
    };
  }, []);

  // Collapse chat panel cleanly on Escape
  useEffect(() => {
    if (!chatOpen) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        onSetChatOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [chatOpen, onSetChatOpen]);

  const showLongTextUpgradePill =
    inputMode === 'quick' &&
    (newTaskTitle.trim().length >= 34 || newTaskTitle.includes('\n'));

  async function handlePasteOrSelectFiles(files: File[]) {
    const imgs = files.filter((f) => f.type.startsWith('image/')).slice(0, 3);
    const audioFile = files.find((f) => f.type.startsWith('audio/'));

    if (imgs.length > 0) {
      const urls: string[] = [];
      for (const f of imgs) {
        try {
          urls.push(await onCompressImage(f));
        } catch {
          // ignore broken image
        }
      }
      if (urls.length > 0) {
        setPendingImages((prev) => [...prev, ...urls].slice(0, 3));
        if (inputMode !== 'ai') onChangeInputMode('ai');
        onSetChatOpen(true);
      }
    }

    if (audioFile) {
      try {
        const clip = await blobToWavAudioClip(audioFile, 1);
        setPendingAudio(clip);
        if (inputMode !== 'ai') onChangeInputMode('ai');
        onSetChatOpen(true);
      } catch (err) {
        onShowNotice(err instanceof Error ? err.message : '读取音频文件失败');
      }
    }
  }

  function handleToggleDictation(target: 'quick' | 'ai') {
    if (dictating) {
      dictationRef.current?.stop();
      dictationRef.current = null;
      setDictating(false);
      setDictationInterim('');
      return;
    }

    const handle = startSpeechDictation({
      lang,
      onText: (finalChunk, interimChunk) => {
        setDictationInterim(interimChunk);
        if (finalChunk.trim()) {
          if (target === 'quick') {
            onChangeTaskTitle(
              newTaskTitle ? `${newTaskTitle.trimEnd()} ${finalChunk.trim()}` : finalChunk.trim(),
            );
          } else {
            setAiInput((prev) =>
              prev ? `${prev.trimEnd()} ${finalChunk.trim()}` : finalChunk.trim(),
            );
          }
        }
      },
      onError: (msg) => {
        setDictating(false);
        setDictationInterim('');
        dictationRef.current = null;
        onShowNotice(msg);
      },
      onEnd: () => {
        setDictating(false);
        setDictationInterim('');
        dictationRef.current = null;
      },
    });

    if (handle) {
      dictationRef.current = handle;
      setDictating(true);
    }
  }

  async function handleToggleRecording() {
    if (recording) {
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      }
      setRecording(false);
      const session = recorderRef.current;
      recorderRef.current = null;
      if (!session) return;
      try {
        const clip = await session.stop();
        setPendingAudio(clip);
        if (inputMode !== 'ai') onChangeInputMode('ai');
        onSetChatOpen(true);
      } catch (err) {
        onShowNotice(err instanceof Error ? err.message : '录音保存失败');
      }
      return;
    }

    try {
      const session = await startAudioRecording();
      recorderRef.current = session;
      setRecordingSec(0);
      setRecording(true);
      if (inputMode !== 'ai') onChangeInputMode('ai');
      onSetChatOpen(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((s) => s + 1);
      }, 1000);
    } catch (err) {
      onShowNotice(
        err instanceof Error ? err.message : '无法开启麦克风录音，请检查系统麦克风权限',
      );
    }
  }

  async function handleTranscribePendingAudio() {
    if (!pendingAudio || transcribingAudio) return;
    setTranscribingAudio(true);
    try {
      const transcript = await onTranscribeAudioToText(pendingAudio);
      setAiInput((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
      setPendingAudio(null);
      onShowNotice(lang === 'en' ? 'Transcribed recording to text' : '录音已转为文字并填入输入框');
    } catch (err) {
      onShowNotice(err instanceof Error ? err.message : '录音转文字失败');
    } finally {
      setTranscribingAudio(false);
    }
  }

  async function submitAiInput() {
    const text = aiInput.trim();
    if ((!text && pendingImages.length === 0 && !pendingAudio) || aiBusy) return;
    if (dictating) {
      dictationRef.current?.stop();
      setDictating(false);
      setDictationInterim('');
    }
    const imgs = [...pendingImages];
    const audio = pendingAudio;
    setAiInput('');
    setPendingImages([]);
    setPendingAudio(null);
    onSetChatOpen(true);
    await onSendAiMessage(text, imgs, { audio, webSearch: webSearchEnabled });
  }

  function isActionChecked(action: AiActionRecord): boolean {
    if (action.id in checkedActionIds) {
      return checkedActionIds[action.id] ?? true;
    }
    // Non-destructive pending actions default checked; destructive actions also checked for explicit confirmation
    return true;
  }

  return (
    <div className="add-task-dock">
      {/* Upward Pop-up AI Chat Panel */}
      {chatOpen && (
        <div id="ai-chat-panel" className="ai-chat-panel" role="dialog" aria-label="AI Assistant">
          <div className="ai-chat-header">
            <div className="ai-chat-header-left">
              <Sparkle20Regular color="#2564CF" />
              <span className="ai-chat-title">
                {lang === 'en' ? 'To Do AI Assistant' : 'To Do AI 助手'}
              </span>
              {conversations.length > 1 && (
                <select
                  className="ai-conv-select"
                  value={activeConversationId}
                  onChange={(e) => onSelectConversation(e.target.value)}
                  title={lang === 'en' ? 'Switch conversation' : '切换历史对话'}
                >
                  {conversations.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.title}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="ai-chat-header-actions">
              <button
                id="btn-ai-web-search"
                type="button"
                className={`ai-header-chip ${webSearchEnabled ? 'active' : ''}`}
                disabled={aiBusy}
                onClick={() => onToggleWebSearch(!webSearchEnabled)}
                title={
                  webSearchEnabled
                    ? lang === 'en'
                      ? 'Web Search ON (Click to turn off)'
                      : '联网搜索已开启（点击关闭）'
                    : lang === 'en'
                      ? 'Enable Web Search for real-time info'
                      : '点击开启 API 联网搜索（查实时资讯/天气/资料）'
                }
              >
                <Globe16Regular fontSize={13} />{' '}
                {lang === 'en' ? (webSearchEnabled ? 'Web ON' : 'Web') : webSearchEnabled ? '联网已开' : '联网搜索'}
              </button>
              {hasUndoableInConversation && (
                <button
                  id="btn-ai-undo-last"
                  type="button"
                  className="ai-header-chip ai-undo-header-btn"
                  disabled={aiBusy || undoingKey !== null}
                  onClick={async () => {
                    setUndoingKey('last');
                    try {
                      await onUndoLastAiTurn();
                    } finally {
                      setUndoingKey(null);
                    }
                  }}
                  title={
                    lang === 'en'
                      ? 'Undo the most recent AI action(s) in this chat'
                      : '一键撤回本对话中最近一轮 AI 执行的操作'
                  }
                >
                  <ArrowUndo16Regular fontSize={13} />{' '}
                  {lang === 'en' ? 'Undo' : '撤回上次'}
                </button>
              )}
              <button
                id="btn-ai-daily-brief"
                type="button"
                className="ai-header-chip"
                disabled={aiBusy}
                onClick={() => void onRequestDailyBriefing()}
                title={lang === 'en' ? 'Generate Daily Briefing' : '生成今日待办简报'}
              >
                ✨ {lang === 'en' ? 'Briefing' : '今日简报'}
              </button>
              <button
                type="button"
                className="ai-header-icon-btn"
                onClick={onNewConversation}
                title={lang === 'en' ? 'New chat' : '新建对话'}
              >
                <Add20Regular fontSize={15} />
              </button>
              <button
                type="button"
                className="ai-header-icon-btn"
                onClick={onClearConversation}
                title={lang === 'en' ? 'Clear chat history' : '清空当前聊天记录'}
              >
                <Delete16Regular />
              </button>
              <button
                type="button"
                className="ai-header-icon-btn"
                onClick={onOpenAiSettings}
                title={lang === 'en' ? 'AI model settings' : '配置 AI 模型 / 语音 / 联网'}
              >
                <Settings16Regular />
              </button>
              <button
                id="btn-ai-collapse"
                type="button"
                className="ai-header-icon-btn"
                onClick={() => onSetChatOpen(false)}
                title={lang === 'en' ? 'Collapse (Esc)' : '收起对话面板 (Esc)'}
              >
                <ChevronDown16Regular />
              </button>
            </div>
          </div>

          {!aiConfigured && (
            <div className="ai-config-hint-bar">
              <span>
                {lang === 'en'
                  ? 'No AI API key configured yet — messages will automatically fall back to local NLP rules.'
                  : '尚未配置大模型 API Key（或本地 Ollama）— 发送消息将自动降级为本地 NLP 识别。'}
              </span>
              <button type="button" className="ai-link-btn" onClick={onOpenAiSettings}>
                {lang === 'en' ? 'Configure AI' : '立即配置'}
              </button>
            </div>
          )}

          <div ref={feedRef} className="ai-chat-feed">
            {messages.length === 0 ? (
              <div className="ai-empty-guide">
                <div className="ai-empty-title">
                  {lang === 'en'
                    ? 'Type, speak (🎤), record audio (⏺), paste images, or enable 🌐 Web Search:'
                    : '支持打字、语音听写（🎤）、录音输入（⏺）、粘图识别和 🌐 联网搜索，应用里你能点的操作我都能做：'}
                </div>
                <div className="ai-quick-prompts">
                  {(lang === 'en'
                    ? [
                        'Break down my weekly report task into substeps',
                        'Move all overdue tasks to tomorrow 10:00',
                        'Switch to dark wallpaper desktop stick mode (68%)',
                        'Summarize what I should focus on today',
                      ]
                    : [
                        '把下周三前要交的 Q1 复盘拆成主任务和子步骤，加到 Work 组',
                        '把所有已过期任务顺延到明天上午 10 点提醒',
                        '帮我切到贴桌模式 68% 透明度并刷新壁纸配色',
                        '我今天有哪些重点待办？帮我规划优先级',
                      ]
                  ).map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="ai-prompt-chip"
                      disabled={aiBusy}
                      onClick={() =>
                        void onSendAiMessage(prompt, [], { webSearch: webSearchEnabled })
                      }
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const pendingActions = (msg.actions ?? []).filter((a) => a.status === 'pending');
                const settledActions = (msg.actions ?? []).filter((a) => a.status !== 'pending');
                const undoableActions = settledActions.filter(isAiActionUndoable);
                return (
                  <div key={msg.id} className={`ai-msg-row ${msg.role}`}>
                    <div className={`ai-msg-bubble ${msg.role}`}>
                      {msg.images && msg.images.length > 0 && (
                        <div className="ai-msg-images">
                          {msg.images.map((src, idx) => (
                            <img key={idx} src={src} alt="attachment" className="ai-msg-thumb" />
                          ))}
                        </div>
                      )}
                      {msg.audio && (
                        <div className="ai-msg-audio">
                          <span className="ai-audio-duration">
                            🎙 {formatDuration(msg.audio.durationSec)}
                          </span>
                          <audio controls preload="metadata" src={msg.audio.dataUrl} />
                        </div>
                      )}
                      {msg.content && <div className="ai-msg-text">{msg.content}</div>}
                      {!msg.content &&
                        settledActions.length === 0 &&
                        pendingActions.length === 0 &&
                        (!msg.images || msg.images.length === 0) &&
                        !msg.audio && (
                          <div className="ai-msg-text" style={{ opacity: 0.65, fontStyle: 'italic' }}>
                            {lang === 'en'
                              ? '(Empty reply from an earlier session — please resend)'
                              : '（该条为旧版空回复，请重新发送即可获取完整回复）'}
                          </div>
                        )}

                      {msg.webSearchUsed && (
                        <div className="ai-websearch-badge">
                          🌐{' '}
                          {msg.searchProviderLabel
                            ? lang === 'en'
                              ? `Web Search: ${msg.searchProviderLabel}`
                              : `已联网搜索（${msg.searchProviderLabel}）`
                            : lang === 'en'
                              ? 'Web Search enabled'
                              : '已启用联网搜索'}
                        </div>
                      )}

                      {msg.searchSources && msg.searchSources.length > 0 && (
                        <div className="ai-search-sources">
                          {msg.searchSources.map((src, idx) => (
                            <a
                              key={`${src.url}-${idx}`}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="ai-source-link"
                              title={src.url}
                            >
                              🔗 {src.title}
                            </a>
                          ))}
                        </div>
                      )}

                      {msg.fallbackUsed && (
                        <div className="ai-fallback-badge">
                          ⚡ {lang === 'en' ? 'Auto-fell back to local NLP engine' : '大模型不可用，已自动降级到本地识别引擎'}
                        </div>
                      )}

                      {settledActions.length > 0 && (
                        <div className="ai-action-list">
                          {settledActions.map((act) => {
                            const canUndo = isAiActionUndoable(act);
                            const actionKey = `${msg.id}:${act.id}`;
                            return (
                              <div key={act.id} className={`ai-action-item status-${act.status}`}>
                                <span className="ai-action-status-icon">
                                  {act.status === 'applied'
                                    ? '✓'
                                    : act.status === 'undone'
                                      ? '↶'
                                      : act.status === 'failed'
                                        ? '!'
                                        : '–'}
                                </span>
                                <div className="ai-action-body">
                                  <div className="ai-action-label">{act.label}</div>
                                  {act.resultMessage && (
                                    <div className="ai-action-result">{act.resultMessage}</div>
                                  )}
                                </div>
                                {canUndo && (
                                  <button
                                    type="button"
                                    className="ai-undo-btn"
                                    disabled={aiBusy || undoingKey !== null}
                                    onClick={async () => {
                                      setUndoingKey(actionKey);
                                      try {
                                        await onUndoAiAction(msg.id, act.id);
                                      } finally {
                                        setUndoingKey(null);
                                      }
                                    }}
                                    title={lang === 'en' ? 'Undo this action' : '撤回此项操作'}
                                  >
                                    <ArrowUndo16Regular fontSize={12} />
                                    {undoingKey === actionKey
                                      ? lang === 'en'
                                        ? '...'
                                        : '撤回中'
                                      : lang === 'en'
                                        ? 'Undo'
                                        : '撤回'}
                                  </button>
                                )}
                                {act.status === 'undone' && (
                                  <span className="ai-undone-badge">
                                    {lang === 'en' ? 'Undone' : '已撤回'}
                                  </span>
                                )}
                              </div>
                            );
                          })}
                          {undoableActions.length >= 2 && (
                            <div className="ai-undo-all-row">
                              <button
                                type="button"
                                className="ai-undo-all-btn"
                                disabled={aiBusy || undoingKey !== null}
                                onClick={async () => {
                                  setUndoingKey(`msg:${msg.id}`);
                                  try {
                                    await onUndoAiMessageActions(msg.id);
                                  } finally {
                                    setUndoingKey(null);
                                  }
                                }}
                              >
                                <ArrowUndo16Regular fontSize={12} />
                                {lang === 'en'
                                  ? `Undo all (${undoableActions.length})`
                                  : `撤回本轮全部（${undoableActions.length} 项）`}
                              </button>
                            </div>
                          )}
                        </div>
                      )}

                      {pendingActions.length > 0 && (
                        <div className="ai-confirm-card">
                          <div className="ai-confirm-title">
                            {pendingActions.some((a) => a.destructive)
                              ? lang === 'en'
                                ? '⚠️ Confirm destructive / pending actions:'
                                : '⚠️ 请确认以下待执行操作（含删除项）：'
                              : lang === 'en'
                                ? 'Confirm actions to apply:'
                                : '确认要执行以下操作：'}
                          </div>
                          {pendingActions.map((act) => (
                            <label key={act.id} className="ai-confirm-row">
                              <input
                                type="checkbox"
                                checked={isActionChecked(act)}
                                onChange={(e) =>
                                  setCheckedActionIds((prev) => ({
                                    ...prev,
                                    [act.id]: e.target.checked,
                                  }))
                                }
                              />
                              <span className={act.destructive ? 'ai-destructive-text' : undefined}>
                                {act.label}
                              </span>
                            </label>
                          ))}
                          <div className="ai-confirm-buttons">
                            <Button
                              size="small"
                              appearance="primary"
                              icon={<Checkmark16Regular />}
                              onClick={() => {
                                const selected = pendingActions
                                  .filter((a) => isActionChecked(a))
                                  .map((a) => a.id);
                                void onApplyPendingActions(msg.id, selected);
                              }}
                            >
                              {lang === 'en' ? 'Apply Selected' : '执行选中操作'}
                            </Button>
                            <Button
                              size="small"
                              appearance="subtle"
                              onClick={() => void onSkipPendingActions(msg.id)}
                            >
                              {lang === 'en' ? 'Skip' : '取消'}
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}

            {aiBusy && (
              <div className="ai-msg-row assistant">
                <div className="ai-msg-bubble assistant ai-thinking">
                  ✨{' '}
                  {webSearchEnabled
                    ? lang === 'en'
                      ? 'Searching web & planning actions...'
                      : 'AI 正在联网搜索并规划操作…'
                    : lang === 'en'
                      ? 'Thinking & preparing actions...'
                      : 'AI 正在思考并规划操作…'}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Live Speech Dictation / Recording Status Bar */}
      {(dictating || recording) && (
        <div className="ai-voice-status-bar">
          {dictating && (
            <div className="ai-voice-pill is-live">
              <span className="ai-rec-dot" />
              <span>
                {lang === 'en' ? 'Listening...' : '语音听写中…'}
                {dictationInterim ? ` 「${dictationInterim}」` : ''}
              </span>
              <button
                type="button"
                className="ai-voice-stop-btn"
                onClick={() => handleToggleDictation(inputMode)}
              >
                {lang === 'en' ? 'Stop' : '停止'}
              </button>
            </div>
          )}
          {recording && (
            <div className="ai-voice-pill is-recording">
              <span className="ai-rec-dot" />
              <span>
                {lang === 'en'
                  ? `Recording audio ${formatDuration(recordingSec)}`
                  : `正在录音 ${formatDuration(recordingSec)}（点击完成）`}
              </span>
              <button
                type="button"
                className="ai-voice-stop-btn"
                onClick={() => void handleToggleRecording()}
              >
                {lang === 'en' ? 'Finish' : '结束录音'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Quick Mode NLP Preview Bar + Long-Text AI Upgrade Suggestion */}
      {inputMode === 'quick' && (parsedInput || showLongTextUpgradePill) && (
        <div id="nlp-preview-bar" className="nlp-preview-bar">
          {parsedInput?.dueDate && (
            <span className="nlp-pill">
              <CalendarLtr20Regular fontSize={14} />
              {lang === 'en' ? 'Due' : '已识别截止'}:{' '}
              {parsedInput.dueDate === today
                ? lang === 'en'
                  ? 'Today (auto-added to My Day)'
                  : '今天（自动加入我的一天）'
                : parsedInput.dueDate}
            </span>
          )}
          {parsedInput?.reminderAt && (
            <span className="nlp-pill">
              <Alert16Regular />
              {lang === 'en' ? 'Remind' : '提醒'}: {formatReminderLabel(parsedInput.reminderAt)}
            </span>
          )}
          {parsedInput && (
            <button
              type="button"
              className="nlp-pill nlp-pill-dismiss"
              onClick={onDismissNlp}
            >
              × {lang === 'en' ? 'Ignore' : '不设日期提醒'}
            </button>
          )}
          {showLongTextUpgradePill && (
            <button
              type="button"
              className="nlp-pill ai-upgrade-pill"
              onClick={() => {
                const draft = newTaskTitle.trim();
                onChangeTaskTitle('');
                onChangeInputMode('ai');
                onSetChatOpen(true);
                void onSendAiMessage(draft, [], { webSearch: webSearchEnabled });
              }}
            >
              ✨ {lang === 'en' ? 'Parse with AI?' : '用 AI 拆解为多条任务？'}
            </button>
          )}
        </div>
      )}

      {/* Pending pasted images & recorded audio preview in AI mode */}
      {inputMode === 'ai' && (pendingImages.length > 0 || pendingAudio) && (
        <div className="ai-pending-images-bar">
          {pendingImages.map((src, idx) => (
            <div key={idx} className="ai-pending-img-wrap">
              <img src={src} alt="pasted" className="ai-pending-thumb" />
              <button
                type="button"
                className="ai-pending-img-remove"
                onClick={() =>
                  setPendingImages((prev) => prev.filter((_, i) => i !== idx))
                }
              >
                <Dismiss16Regular fontSize={12} />
              </button>
            </div>
          ))}
          {pendingAudio && (
            <div className="ai-pending-audio-chip">
              <span className="ai-audio-duration">
                🎙 {formatDuration(pendingAudio.durationSec)} ({pendingAudio.format.toUpperCase()})
              </span>
              <audio controls preload="metadata" src={pendingAudio.dataUrl} />
              <button
                type="button"
                className="ai-header-chip"
                disabled={transcribingAudio}
                onClick={() => void handleTranscribePendingAudio()}
                title={
                  lang === 'en'
                    ? 'Transcribe audio into text via your API'
                    : '调用你的 API 将录音先转成文字填入输入框'
                }
              >
                {transcribingAudio
                  ? lang === 'en'
                    ? 'Transcribing...'
                    : '转写中…'
                  : lang === 'en'
                    ? 'To Text'
                    : '转文字'}
              </button>
              <button
                type="button"
                className="ai-header-icon-btn"
                title={lang === 'en' ? 'Remove recording' : '删除这段录音'}
                onClick={() => setPendingAudio(null)}
              >
                <Dismiss16Regular fontSize={13} />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Unified Bottom Input Bar */}
      <div className={`add-task-box ${inputMode === 'ai' ? 'ai-mode' : ''}`}>
        <button
          id="btn-toggle-input-mode"
          type="button"
          className={`mode-switch-pill ${inputMode === 'ai' ? 'is-ai' : ''}`}
          title={
            inputMode === 'ai'
              ? lang === 'en'
                ? 'AI Chat Mode (Click or Ctrl+K to switch to Quick Add)'
                : '当前：AI 对话模式（点击或按 Ctrl+K 切回极速记事）'
              : lang === 'en'
                ? 'Quick Add Mode (Click or Ctrl+K to open AI Assistant)'
                : '当前：极速记事（点击或按 Ctrl+K 切换 AI 对话模式）'
          }
          onClick={() => {
            if (inputMode === 'quick') {
              onChangeInputMode('ai');
              onSetChatOpen(true);
            } else {
              onChangeInputMode('quick');
              onSetChatOpen(false);
            }
          }}
        >
          {inputMode === 'ai' ? (
            <>
              <Sparkle20Regular fontSize={16} />
              <span>AI</span>
            </>
          ) : (
            <>
              <Add20Regular fontSize={16} />
              <span>{lang === 'en' ? 'Quick' : '快速'}</span>
            </>
          )}
        </button>

        {inputMode === 'quick' ? (
          <>
            <input
              id="input-add-task"
              className="add-task-input"
              type="text"
              autoComplete="off"
              aria-autocomplete="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={
                lang === 'en'
                  ? 'Add a task (e.g. Report 12/17 2PM #Work) · Ctrl+K for AI'
                  : '添加任务（支持语音输入、12/17、5天后、#标签）· Ctrl+K 呼出 AI'
              }
              value={newTaskTitle}
              onChange={(e) => onChangeTaskTitle(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData?.files ?? []);
                if (files.some((f) => f.type.startsWith('image/') || f.type.startsWith('audio/'))) {
                  e.preventDefault();
                  void handlePasteOrSelectFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void onQuickAddTask();
                }
              }}
            />
            <div className="add-task-tools">
              <button
                id="btn-quick-voice"
                type="button"
                className={`ai-attach-btn ${dictating ? 'is-active-voice' : ''}`}
                title={
                  dictating
                    ? lang === 'en'
                      ? 'Stop voice input'
                      : '停止实时语音输入'
                    : lang === 'en'
                      ? 'Voice input (speech to text)'
                      : '实时语音输入（说话直接转文字）'
                }
                onClick={() => handleToggleDictation('quick')}
              >
                <Mic16Regular />
              </button>
              <button
                id="btn-quick-record"
                type="button"
                className={`ai-attach-btn ${recording ? 'is-recording-btn' : ''}`}
                title={
                  recording
                    ? lang === 'en'
                      ? 'Stop recording'
                      : '结束录音并发送给 AI'
                    : lang === 'en'
                      ? 'Record audio for AI'
                      : '录音输入（直传大模型语音/转写 API）'
                }
                onClick={() => void handleToggleRecording()}
              >
                {recording ? <RecordStop16Regular /> : <Record16Regular />}
              </button>
              {newTaskTitle.trim() && (
                <Button
                  type="button"
                  appearance="primary"
                  size="small"
                  onClick={() => void onQuickAddTask()}
                >
                  {lang === 'en' ? 'Add' : '添加'}
                </Button>
              )}
            </div>
          </>
        ) : (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,audio/*"
              multiple
              style={{ display: 'none' }}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                void handlePasteOrSelectFiles(files);
                e.target.value = '';
              }}
            />
            <input
              id="input-ai-chat"
              className="add-task-input"
              type="text"
              autoComplete="off"
              aria-autocomplete="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={
                lang === 'en'
                  ? 'Chat with AI (🎤 voice, ⏺ record, 🌐 web search, Ctrl+V image)...'
                  : '给 AI 发消息（支持 🎤语音 / ⏺录音 / 🌐联网 / 粘图识别，回车发送，断网降级本地）'
              }
              value={aiInput}
              onFocus={() => onSetChatOpen(true)}
              onClick={() => onSetChatOpen(true)}
              onChange={(e) => setAiInput(e.target.value)}
              onPaste={(e) => {
                const files = Array.from(e.clipboardData?.files ?? []);
                if (files.some((f) => f.type.startsWith('image/') || f.type.startsWith('audio/'))) {
                  e.preventDefault();
                  void handlePasteOrSelectFiles(files);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submitAiInput();
                }
              }}
            />
            <div className="add-task-tools">
              <button
                id="btn-ai-voice-dictate"
                type="button"
                className={`ai-attach-btn ${dictating ? 'is-active-voice' : ''}`}
                title={
                  dictating
                    ? lang === 'en'
                      ? 'Stop voice input'
                      : '停止实时语音输入'
                    : lang === 'en'
                      ? 'Voice input (speech to text)'
                      : '实时语音输入（说话直接转文字）'
                }
                onClick={() => handleToggleDictation('ai')}
              >
                <Mic16Regular />
              </button>
              <button
                id="btn-ai-record-audio"
                type="button"
                className={`ai-attach-btn ${recording ? 'is-recording-btn' : ''}`}
                title={
                  recording
                    ? lang === 'en'
                      ? 'Finish recording'
                      : '点击结束录音'
                    : lang === 'en'
                      ? 'Record voice clip for AI API'
                      : '录音输入（录制 WAV 发给大模型语音/转写 API）'
                }
                onClick={() => void handleToggleRecording()}
              >
                {recording ? <RecordStop16Regular /> : <Record16Regular />}
              </button>
              <button
                type="button"
                className="ai-attach-btn"
                title={lang === 'en' ? 'Attach image or audio file' : '上传图片或录音文件'}
                onClick={() => fileInputRef.current?.click()}
              >
                <Attach16Regular />
              </button>
              <Button
                id="btn-ai-send"
                type="button"
                appearance="primary"
                size="small"
                disabled={aiBusy || (!aiInput.trim() && pendingImages.length === 0 && !pendingAudio)}
                icon={<Send16Regular />}
                onClick={() => void submitAiInput()}
              >
                {lang === 'en' ? 'Send' : '发送'}
              </Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
