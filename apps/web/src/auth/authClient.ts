import type { ServerCapabilities } from '@todo/shared';

export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  createdAt: string;
}

export interface StoredSession {
  token: string;
  user: AuthUser;
}

const SESSION_KEY = 'ms_todo_auth_session_v1';
const SAVED_ACCOUNTS_KEY = 'ms_todo_saved_accounts_v1';
const API_BASE_KEY = 'ms_todo_api_base_url_v1';
const ICLOUD_ENABLED_PREFIX = 'ms_todo_icloud_enabled_v1_';
const ICLOUD_SCRIPT_PREFIX = 'ms_todo_icloud_script_v1_';

export function getApiBaseUrl(): string {
  return (localStorage.getItem(API_BASE_KEY) ?? '').trim().replace(/\/+$/, '');
}

export function setApiBaseUrl(url: string): void {
  localStorage.setItem(API_BASE_KEY, url.trim().replace(/\/+$/, ''));
}

export function getIcloudSyncEnabled(userId: string): boolean {
  return localStorage.getItem(`${ICLOUD_ENABLED_PREFIX}${userId}`) === 'true';
}

export function setIcloudSyncEnabled(userId: string, enabled: boolean): void {
  localStorage.setItem(`${ICLOUD_ENABLED_PREFIX}${userId}`, enabled ? 'true' : 'false');
}

export function getIcloudScriptName(userId: string): string {
  return (localStorage.getItem(`${ICLOUD_SCRIPT_PREFIX}${userId}`) ?? 'SyncMSToDo').trim() || 'SyncMSToDo';
}

export function setIcloudScriptName(userId: string, scriptName: string): void {
  const cleaned = scriptName.trim() || 'SyncMSToDo';
  localStorage.setItem(`${ICLOUD_SCRIPT_PREFIX}${userId}`, cleaned);
}

export function loadSavedAccounts(): StoredSession[] {
  const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw) as StoredSession[];
    return Array.isArray(arr) ? arr.filter((s) => Boolean(s?.token && s?.user?.id)) : [];
  } catch {
    return [];
  }
}

function persistSavedAccounts(accounts: StoredSession[]): void {
  localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(accounts));
}

export function upsertSavedAccount(session: StoredSession): void {
  const list = loadSavedAccounts().filter((s) => s.user.id !== session.user.id);
  list.unshift(session);
  persistSavedAccounts(list.slice(0, 10));
}

export function removeSavedAccount(userId: string): void {
  const list = loadSavedAccounts().filter((s) => s.user.id !== userId);
  persistSavedAccounts(list);
}

export function switchToSavedAccount(userId: string): StoredSession | null {
  const found = loadSavedAccounts().find((s) => s.user.id === userId) ?? null;
  if (found) {
    saveStoredSession(found);
  }
  return found;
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
  upsertSavedAccount(session);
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

export async function fetchServerCapabilities(): Promise<ServerCapabilities> {
  try {
    const res = await fetch(`${getApiBaseUrl()}/api/health`);
    if (!res.ok) {
      return {
        deployment: 'unknown',
        maxAttachmentBytes: 700 * 1024,
        features: { icloudSync: false },
      };
    }
    const data = (await res.json()) as {
      deployment?: string;
      service?: string;
      maxAttachmentBytes?: number;
      features?: {
        icloudSync?: boolean;
        aiProxy?: boolean;
        aiServerDefault?: boolean;
        tavilyServerDefault?: boolean;
        deepgramServerDefault?: boolean;
      };
    };
    return {
      deployment:
        data.deployment ??
        (data.service === 'ms-todo-clone-server'
          ? 'self-hosted-node-sqlite'
          : 'cloudflare-workers-d1'),
      maxAttachmentBytes:
        typeof data.maxAttachmentBytes === 'number' && data.maxAttachmentBytes > 0
          ? data.maxAttachmentBytes
          : 700 * 1024,
      features: {
        icloudSync: Boolean(data.features?.icloudSync),
        aiProxy: Boolean(data.features?.aiProxy),
        aiServerDefault: Boolean(data.features?.aiServerDefault),
        tavilyServerDefault: Boolean(data.features?.tavilyServerDefault),
        deepgramServerDefault: Boolean(data.features?.deepgramServerDefault),
      },
    };
  } catch {
    return {
      deployment: 'unknown',
      maxAttachmentBytes: 700 * 1024,
      features: { icloudSync: false },
    };
  }
}

export async function fetchBridgeToken(sessionToken: string): Promise<string> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/bridge-token`, {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { bridgeToken: string };
  return data.bridgeToken;
}

export async function rotateBridgeToken(sessionToken: string): Promise<string> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/bridge-token/rotate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  if (!res.ok) throw new Error(await parseError(res));
  const data = (await res.json()) as { bridgeToken: string };
  return data.bridgeToken;
}

export async function revokeBridgeToken(sessionToken: string): Promise<void> {
  const res = await fetch(`${getApiBaseUrl()}/api/auth/bridge-token`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  if (!res.ok) throw new Error(await parseError(res));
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
