import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Label, Spinner } from '@fluentui/react-components';
import {
  fetchAuthConfig,
  loadSavedAccounts,
  loginWithPassword,
  registerAccount,
  removeSavedAccount,
  switchToSavedAccount,
  type StoredSession,
} from '../auth/authClient';
import { translate, useAppLanguage } from '../i18n';

interface AuthScreenProps {
  onAuthenticated: (session: StoredSession) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [lang, setLang] = useAppLanguage();
  const t = (key: Parameters<typeof translate>[1]) => translate(lang, key);

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [savedAccounts, setSavedAccounts] = useState<StoredSession[]>(() => loadSavedAccounts());

  useEffect(() => {
    void fetchAuthConfig()
      .then((cfg) => setInviteRequired(cfg.inviteCodeRequired))
      .catch(() => setInviteRequired(false));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const session =
        mode === 'login'
          ? await loginWithPassword(username, password)
          : await registerAccount({
              username,
              password,
              displayName: displayName || undefined,
              inviteCode: inviteCode || undefined,
            });
      onAuthenticated(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('authFailed'));
    } finally {
      setLoading(false);
    }
  }

  function handleQuickSwitch(userId: string) {
    const next = switchToSavedAccount(userId);
    if (next) {
      onAuthenticated(next);
    }
  }

  function handleForgetAccount(userId: string) {
    removeSavedAccount(userId);
    setSavedAccounts(loadSavedAccounts());
  }

  return (
    <div className="auth-backdrop">
      <div className="auth-card">
        <div className="auth-header" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <img src="/icon.svg" alt="" width={40} height={40} />
            <div>
              <h1 className="auth-title">{t('appTitle')}</h1>
              <p className="auth-subtitle">{t('appSubtitle')}</p>
            </div>
          </div>
          <Button
            size="small"
            appearance="subtle"
            onClick={() => setLang(lang === 'zh' ? 'en' : 'zh')}
          >
            {lang === 'zh' ? 'EN' : '中文'}
          </Button>
        </div>

        <div className="auth-tabs" role="tablist">
          <button
            id="tab-login"
            type="button"
            role="tab"
            aria-selected={mode === 'login'}
            className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
            }}
          >
            {t('tabLogin')}
          </button>
          <button
            id="tab-register"
            type="button"
            role="tab"
            aria-selected={mode === 'register'}
            className={`auth-tab ${mode === 'register' ? 'active' : ''}`}
            onClick={() => {
              setMode('register');
              setError(null);
            }}
          >
            {t('tabRegister')}
          </button>
        </div>

        <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="auth-field">
            <Label htmlFor="auth-username">{t('usernameLabel')}</Label>
            <Input
              id="auth-username"
              autoComplete="username"
              placeholder={t('usernamePlaceholder')}
              value={username}
              onChange={(_, data) => setUsername(data.value)}
              required
            />
          </div>

          {mode === 'register' && (
            <div className="auth-field">
              <Label htmlFor="auth-display-name">{t('displayNameLabel')}</Label>
              <Input
                id="auth-display-name"
                placeholder={t('displayNamePlaceholder')}
                value={displayName}
                onChange={(_, data) => setDisplayName(data.value)}
              />
            </div>
          )}

          <div className="auth-field">
            <Label htmlFor="auth-password">{t('passwordLabel')}</Label>
            <Input
              id="auth-password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={
                mode === 'register' ? t('passwordPlaceholderRegister') : t('passwordPlaceholderLogin')
              }
              value={password}
              onChange={(_, data) => setPassword(data.value)}
              required
            />
          </div>

          {mode === 'register' && inviteRequired && (
            <div className="auth-field">
              <Label htmlFor="auth-invite">{t('inviteCodeLabel')}</Label>
              <Input
                id="auth-invite"
                placeholder={t('inviteCodePlaceholder')}
                value={inviteCode}
                onChange={(_, data) => setInviteCode(data.value)}
                required
              />
            </div>
          )}

          {error && <div className="auth-error">{error}</div>}

          <Button
            id="btn-auth-submit"
            type="submit"
            appearance="primary"
            disabled={loading}
            style={{ width: '100%', marginTop: 4 }}
          >
            {loading ? <Spinner size="tiny" /> : mode === 'login' ? t('btnLogin') : t('btnRegister')}
          </Button>
        </form>

        {savedAccounts.length > 0 && (
          <div style={{ marginTop: 16, paddingTop: 12, borderTop: '1px solid #edebe9' }}>
            <div style={{ fontSize: 12, color: '#605e5c', marginBottom: 8 }}>
              {t('savedAccountsTitle')}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {savedAccounts.map((acc) => (
                <div
                  key={acc.user.id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '6px 8px',
                    borderRadius: 6,
                    background: '#f5f6f8',
                  }}
                >
                  <div style={{ fontSize: 13, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    <strong>{acc.user.displayName}</strong>{' '}
                    <span style={{ color: '#605e5c' }}>@{acc.user.username}</span>
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                    <Button
                      size="small"
                      appearance="secondary"
                      onClick={() => handleQuickSwitch(acc.user.id)}
                    >
                      {t('settingsSwitchTo')}
                    </Button>
                    <Button
                      size="small"
                      appearance="subtle"
                      onClick={() => handleForgetAccount(acc.user.id)}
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
    </div>
  );
}
