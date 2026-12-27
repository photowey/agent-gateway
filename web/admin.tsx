import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import { Button, Card, Icon, Input } from './components/ui';
import { AgentPicker } from './components/agent-picker';
import { useDisclosure } from './components/disclosure';
import { LanguagePicker, useLocale } from './components/language-picker';
import { LoginVisual } from './components/login-visual';
import { initLocale, t } from './i18n';
import { api, errorText, RequestError, toast } from './ui';

type Session = { authenticated: boolean; defaultCredentials: boolean };
const ADMIN_USERNAME = 'admin';

function reload() {
  location.reload();
}

function Login() {
  useLocale();
  const [username, setUsername] = useState(ADMIN_USERNAME);
  const [password, setPassword] = useState('');
  const [visible, setVisible] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark');

  useEffect(() => {
    api<Session>('/api/auth/session').then(session => {
      if (session.authenticated) return reload();
      if (session.defaultCredentials) setPassword('admin');
    }).catch((err: Error) => setError(err)).finally(() => setReady(true));
  }, []);

  function toggleTheme() {
    const theme = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = theme;
    try { localStorage.setItem('gateway-theme', theme); } catch {}
    setDark(!dark);
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await api('/api/auth/login', 'POST', { username, password });
      reload();
    } catch (err) {
      setError(err as Error);
      setBusy(false);
    }
  }

  const themeLabel = t(dark ? 'lightTheme' : 'darkTheme');
  return <div className="login-shell">
    <header className="login-top">
      <div className="login-brand">
        <span className="login-brand-mark"><img src="/assets/logo.svg" alt="" width="30" height="30" /></span>
        <span>Agent Gateway</span>
        <span className="login-brand-caption">{t('localGateway')}</span>
      </div>
      <div className="login-tools">
        <LanguagePicker />
        <Button variant="ghost" size="icon" title={themeLabel} aria-label={themeLabel} onClick={toggleTheme}>
          <Icon name={dark ? 'sun' : 'moon'} />
        </Button>
      </div>
    </header>
    <main className="login-layout">
      <LoginVisual />
      <Card className="login-card" aria-labelledby="login-title">
        <span className="login-emblem"><Icon name="key" /></span>
        <h1 id="login-title">{t('signInTitle')}</h1>
        <p className="login-description">{t('signInDescription')}</p>
        <form className="account-form" onSubmit={login}>
          <div className="account-field">
            <label htmlFor="login-username">{t('username')}</label>
            <Input id="login-username" name="username" autoComplete="username" required
              disabled={!ready || busy} value={username} onChange={event => setUsername(event.target.value)} />
          </div>
          <div className="account-field">
            <label htmlFor="login-password">{t('password')}</label>
            <div className="account-password">
              <Input id="login-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password"
                required disabled={!ready || busy} value={password} onChange={event => setPassword(event.target.value)} />
              <Button variant="ghost" size="icon" aria-label={t(visible ? 'hidePassword' : 'showPassword')}
                onClick={() => setVisible(!visible)}><Icon name={visible ? 'eye-off' : 'eye'} /></Button>
            </div>
          </div>
          {error && <p role="alert" className="account-error">{errorText(error)}</p>}
          <Button type="submit" size="lg" disabled={!ready || busy} className="w-full">
            {t(busy ? 'signInProgress' : 'signIn')}
          </Button>
        </form>
      </Card>
    </main>
  </div>;
}

function Account() {
  useLocale();
  const { ref, close, onKeyDown } = useDisclosure();
  const dialog = useRef<HTMLDialogElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  function open() {
    close();
    form.current?.reset();
    setError(null);
    dialog.current?.showModal();
  }

  async function change(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const values = new FormData(event.currentTarget);
    setError(null);
    if (values.get('newPassword') !== values.get('confirmPassword')) {
      setError(new RequestError('passwordMismatch'));
      return;
    }
    setBusy(true);
    try {
      await api('/api/auth/password', 'PUT', {
        currentPassword: values.get('currentPassword'),
        newPassword: values.get('newPassword'),
      });
      reload();
    } catch (err) {
      setError(err as Error);
      setBusy(false);
    }
  }

  async function logout() {
    if (signingOut) return;
    setSigningOut(true);
    close();
    try {
      await api('/api/auth/logout', 'POST');
      reload();
    } catch (err) {
      toast(errorText(err as Error), false);
      setSigningOut(false);
    }
  }

  return <>
    <details className="account-picker" ref={ref} onKeyDown={onKeyDown}>
      <summary aria-label={t('accountMenu', { name: ADMIN_USERNAME })}>
        <span className="account-avatar" aria-hidden="true">{ADMIN_USERNAME[0].toUpperCase()}</span>
        <span>{ADMIN_USERNAME}</span>
        <Icon name="chevron-down" />
      </summary>
      <div className="account-options">
        <button type="button" onClick={open} disabled={signingOut}>
          <Icon name="user-circle" />
          {t('accountSettings')}
        </button>
        <button type="button" className="account-signout" onClick={logout} disabled={signingOut}>
          <Icon name="logout" />
          {t('signOut')}
        </button>
      </div>
    </details>
    <dialog className="account-dialog" ref={dialog} aria-labelledby="account-title"
      onCancel={event => { if (busy) event.preventDefault(); }}>
      <div className="account-dialog-header">
        <h2 id="account-title">{t('accountSettings')}</h2>
        <Button variant="ghost" size="icon" aria-label={t('closeAccountSettings')} onClick={() => dialog.current?.close()} disabled={busy}>
          <Icon name="x" />
        </Button>
      </div>
      <p className="login-description">{t('passwordChangeHint')}</p>
      <form className="account-form" onSubmit={change} ref={form}>
        <div className="account-field">
          <label htmlFor="current-password">{t('currentPassword')}</label>
          <Input id="current-password" type="password" name="currentPassword" autoComplete="current-password" required />
        </div>
        <div className="account-field">
          <label htmlFor="new-password">{t('newPassword')}</label>
          <Input id="new-password" type="password" name="newPassword" autoComplete="new-password"
            minLength={8} required placeholder={t('passwordLength')} />
        </div>
        <div className="account-field">
          <label htmlFor="confirm-password">{t('confirmPassword')}</label>
          <Input id="confirm-password" type="password" name="confirmPassword" autoComplete="new-password" minLength={8} required />
        </div>
        {error && <p role="alert" className="account-error">{errorText(error)}</p>}
        <div className="account-dialog-actions">
          <Button type="submit" disabled={busy}>{t(busy ? 'saving' : 'changePassword')}</Button>
        </div>
      </form>
    </dialog>
  </>;
}

const loginRoot = document.getElementById('login-root');
if (loginRoot) {
  initLocale();
  createRoot(loginRoot).render(<Login />);
}

const languageRoot = document.getElementById('language-root');
if (languageRoot) createRoot(languageRoot).render(<LanguagePicker />);

const accountRoot = document.getElementById('account-root');
if (accountRoot) createRoot(accountRoot).render(<Account />);

const agentRoot = document.getElementById('agent-root');
if (agentRoot) createRoot(agentRoot).render(<AgentPicker />);
