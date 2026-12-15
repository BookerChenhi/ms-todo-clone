import { useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Label, Spinner } from '@fluentui/react-components';
import {
  fetchAuthConfig,
  loginWithPassword,
  registerAccount,
  type StoredSession,
} from '../auth/authClient';

interface AuthScreenProps {
  onAuthenticated: (session: StoredSession) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [inviteRequired, setInviteRequired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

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
      setError(err instanceof Error ? err.message : '操作失败，请稍后重试');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="auth-backdrop">
      <div className="auth-card">
        <div className="auth-header">
          <img src="/icon.svg" alt="" width={40} height={40} />
          <div>
            <h1 className="auth-title">To Do 待办事项</h1>
            <p className="auth-subtitle">多用户 · Windows &amp; iOS 全平台实时云同步</p>
          </div>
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
            登录账号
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
            注册新用户
          </button>
        </div>

        <form className="auth-form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="auth-field">
            <Label htmlFor="auth-username">用户名（或邮箱）</Label>
            <Input
              id="auth-username"
              autoComplete="username"
              placeholder="例如 alice 或 alice@example.com"
              value={username}
              onChange={(_, data) => setUsername(data.value)}
              required
            />
          </div>

          {mode === 'register' && (
            <div className="auth-field">
              <Label htmlFor="auth-display-name">昵称（可选）</Label>
              <Input
                id="auth-display-name"
                placeholder="显示在侧边栏的名称"
                value={displayName}
                onChange={(_, data) => setDisplayName(data.value)}
              />
            </div>
          )}

          <div className="auth-field">
            <Label htmlFor="auth-password">密码</Label>
            <Input
              id="auth-password"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              placeholder={mode === 'register' ? '至少 6 位密码' : '请输入密码'}
              value={password}
              onChange={(_, data) => setPassword(data.value)}
              required
            />
          </div>

          {mode === 'register' && inviteRequired && (
            <div className="auth-field">
              <Label htmlFor="auth-invite">注册邀请码</Label>
              <Input
                id="auth-invite"
                placeholder="请输入管理员提供的邀请码"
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
            {loading ? <Spinner size="tiny" /> : mode === 'login' ? '登录' : '注册并进入'}
          </Button>
        </form>
      </div>
    </div>
  );
}
