export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  bridgeToken: string;
  createdAt: string;
}

export interface StoredSession {
  token: string;
  user: AuthUser;
}

const SESSION_KEY = 'ms_todo_auth_session_v1';
const API_BASE_KEY = 'ms_todo_api_base_url_v1';
const SCRIPTABLE_NAME_KEY = 'ms_todo_scriptable_name_v1';
const AUTO_ICLOUD_ON_OPEN_KEY = 'ms_todo_auto_icloud_on_open_v1';
const LAST_ICLOUD_TRIGGER_KEY = 'ms_todo_last_icloud_trigger_v1';

export function getApiBaseUrl(): string {
  return (localStorage.getItem(API_BASE_KEY) ?? '').trim().replace(/\/+$/, '');
}

export function setApiBaseUrl(url: string): void {
  localStorage.setItem(API_BASE_KEY, url.trim().replace(/\/+$/, ''));
}

export function getScriptableName(): string {
  return (localStorage.getItem(SCRIPTABLE_NAME_KEY) ?? 'SyncToDo').trim() || 'SyncToDo';
}

export function setScriptableName(name: string): void {
  localStorage.setItem(SCRIPTABLE_NAME_KEY, name.trim() || 'SyncToDo');
}

export function getAutoIcloudOnOpen(): boolean {
  return localStorage.getItem(AUTO_ICLOUD_ON_OPEN_KEY) === 'true';
}

export function setAutoIcloudOnOpen(enabled: boolean): void {
  localStorage.setItem(AUTO_ICLOUD_ON_OPEN_KEY, enabled ? 'true' : 'false');
}

export function getLastIcloudTriggerMs(): number {
  return Number(localStorage.getItem(LAST_ICLOUD_TRIGGER_KEY) ?? '0') || 0;
}

export function markIcloudTriggeredNow(): void {
  localStorage.setItem(LAST_ICLOUD_TRIGGER_KEY, String(Date.now()));
}

export function loadStoredSession(): StoredSession | null {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as StoredSession;
    if (parsed?.token && parsed?.user?.id) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

export function saveStoredSession(session: StoredSession): void {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
}

export function clearStoredSession(): void {
  localStorage.removeItem(SESSION_KEY);
}

async function parseError(res: Response): Promise<string> {
  try {
    const json = (await res.json()) as { error?: string };
    if (json?.error) return json.error;
  } catch {
    // ignore
  }
  return `请求失败 (${res.status})`;
}

export async function fetchAuthConfig(): Promise<{ inviteCodeRequired: boolean }> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/config`);
  if (!res.ok) return { inviteCodeRequired: false };
  return (await res.json()) as { inviteCodeRequired: boolean };
}

export async function loginWithPassword(
  username: string,
  password: string,
): Promise<StoredSession> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as StoredSession;
  saveStoredSession(data);
  return data;
}

export async function registerAccount(input: {
  username: string;
  password: string;
  displayName?: string;
  inviteCode?: string;
}): Promise<StoredSession> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as StoredSession;
  saveStoredSession(data);
  return data;
}

export async function fetchCurrentUser(token: string): Promise<AuthUser | null> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) {
    clearStoredSession();
    return null;
  }
  if (!res.ok) {
    throw new Error(await parseError(res));
  }
  const data = (await res.json()) as { user: AuthUser };
  saveStoredSession({ token, user: data.user });
  return data.user;
}

export async function logoutSession(token: string): Promise<void> {
  try {
    await fetch(`${getApiBaseUrl()}/api/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
  } finally {
    clearStoredSession();
  }
}

export async function rotateBridgeToken(token: string): Promise<string> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/rotate-bridge-token`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { bridgeToken: string };
  const current = loadStoredSession();
  if (current) {
    saveStoredSession({
      ...current,
      user: { ...current.user, bridgeToken: data.bridgeToken },
    });
  }
  return data.bridgeToken;
}
