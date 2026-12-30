export type DesktopColorMode = 'auto' | 'dark_bg' | 'light_bg';

export interface DesktopUpdateInfo {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  downloadUrl: string | null;
  expectedSha256: string | null;
  releaseUrl: string | null;
  notes: string;
}

export interface DesktopAppState {
  isDesktop: boolean;
  version: string;
  edition: 'cloud' | 'local';
  stickMode: boolean;
  stickOpacity: number;
  colorMode: DesktopColorMode;
  hotkeyLabel: string;
  updateInfo: DesktopUpdateInfo | null;
}

interface TauriCoreGlobal {
  core?: {
    invoke: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
  };
}

function getTauriInvoke(): (<T>(cmd: string, args?: Record<string, unknown>) => Promise<T>) | null {
  if (typeof window === 'undefined') return null;
  const tauri = (window as unknown as { __TAURI__?: TauriCoreGlobal }).__TAURI__;
  return typeof tauri?.core?.invoke === 'function' ? tauri.core.invoke : null;
}

export function isDesktopApp(): boolean {
  return getTauriInvoke() !== null;
}

export async function getDesktopState(): Promise<DesktopAppState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  try {
    return await invoke<DesktopAppState>('get_desktop_state');
  } catch {
    return null;
  }
}

export async function toggleDesktopStickMode(): Promise<DesktopAppState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return await invoke<DesktopAppState>('toggle_stick_mode_cmd');
}

export async function setDesktopStickOpacity(opacity: number): Promise<DesktopAppState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return await invoke<DesktopAppState>('set_stick_opacity_cmd', { opacity });
}

export async function setDesktopColorMode(mode: DesktopColorMode): Promise<DesktopAppState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return await invoke<DesktopAppState>('set_color_mode_cmd', { mode });
}

export async function resampleDesktopWallpaper(): Promise<DesktopAppState | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return await invoke<DesktopAppState>('resample_wallpaper_cmd');
}

export interface DesktopNotifyResult {
  ok: boolean;
  error?: string;
}

export async function sendDesktopNotification(
  title: string,
  body: string,
): Promise<DesktopNotifyResult> {
  const invoke = getTauriInvoke();
  if (!invoke) return { ok: false, error: '当前不在桌面客户端环境中' };
  try {
    await invoke<void>('send_native_notification_cmd', { title, body });
    return { ok: true };
  } catch (err) {
    const msg =
      typeof err === 'string'
        ? err
        : err instanceof Error
          ? err.message
          : JSON.stringify(err);
    return { ok: false, error: msg || 'Windows 原生通知调用失败' };
  }
}

export async function checkDesktopUpdates(): Promise<DesktopUpdateInfo | null> {
  const invoke = getTauriInvoke();
  if (!invoke) return null;
  return await invoke<DesktopUpdateInfo>('check_for_updates_cmd');
}

export async function installDesktopUpdate(
  downloadUrl: string,
  expectedSha256?: string | null,
): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) return;
  await invoke<void>('install_update_cmd', {
    downloadUrl,
    expectedSha256: expectedSha256 ?? null,
  });
}

export async function desktopAiChatProxy(
  baseUrl: string,
  apiKey: string,
  payloadJson: string,
  timeoutMs = 25000,
): Promise<string> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error('Desktop IPC not available');
  }
  return await invoke<string>('ai_chat_proxy_cmd', {
    baseUrl,
    apiKey,
    payloadJson,
    timeoutMs,
  });
}

export async function desktopAiTranscribeProxy(
  provider: 'deepgram' | 'openai_compatible',
  baseUrl: string,
  apiKey: string,
  model: string,
  audioBase64: string,
  mimeType: string,
  fileName: string,
  language?: string,
  timeoutMs = 30000,
): Promise<string> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error('Desktop IPC not available');
  }
  return await invoke<string>('ai_transcribe_proxy_cmd', {
    provider,
    baseUrl,
    apiKey,
    model,
    audioBase64,
    mimeType,
    fileName,
    language: language ?? null,
    timeoutMs,
  });
}

export async function desktopAiSearchProxy(
  baseUrl: string,
  apiKey: string,
  payloadJson: string,
  timeoutMs = 20000,
): Promise<string> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error('Desktop IPC not available');
  }
  return await invoke<string>('ai_search_proxy_cmd', {
    baseUrl,
    apiKey,
    payloadJson,
    timeoutMs,
  });
}

export function subscribeDesktopState(cb: (state: DesktopAppState) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = (ev: Event) => {
    const custom = ev as CustomEvent<DesktopAppState>;
    if (custom.detail) {
      cb(custom.detail);
    }
  };
  window.addEventListener('ms-todo-desktop-state', handler);
  return () => window.removeEventListener('ms-todo-desktop-state', handler);
}
