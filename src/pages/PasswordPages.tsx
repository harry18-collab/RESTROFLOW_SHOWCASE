/**
 * Public password pages:
 * - /forgot-password        ask for a reset link by email
 * - /set-password#token=…   welcome link from the owner's invite (48 h)
 * - /reset-password#token=… forgot-password link (30 min)
 *
 * The token sits in the URL fragment, which browsers never send to servers.
 * It is removed from the address bar as soon as the page reads it.
 */

import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, KeyRound, Loader2, MailCheck, UtensilsCrossed } from 'lucide-react';
import { ThemeToggle } from '../components/common/ThemeToggle';
import { useAuth } from '../context/AuthContext';
import { ApiError, checkPasswordToken, requestPasswordReset, setPasswordWithToken } from '../utils/api';
import type { PasswordTokenInfo } from '../utils/api';
import { useNoIndex } from '../utils/useNoIndex';
import { PasswordInput } from '../components/common/PasswordInput';

const MAX_PASSWORD = 128;

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return 'Unable to reach the server. Check your connection and try again.';
    return error.message || fallback;
  }
  return fallback;
}

/** Mirrors the server policy for instant feedback. The server is authoritative. */
function passwordProblems(password: string, email: string, minLength: number): string[] {
  const problems: string[] = [];
  if (password.length < minLength) problems.push(`At least ${minLength} characters`);
  if (password.length > MAX_PASSWORD) problems.push(`At most ${MAX_PASSWORD} characters`);
  if (password !== password.trim()) problems.push('No spaces at the start or end');
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (classes < 3) problems.push('Use 3 of: lowercase, uppercase, digit, symbol');
  const local = email.split('@')[0] ?? '';
  if (local.length >= 3 && password.toLowerCase().includes(local.toLowerCase())) problems.push('Must not contain your email name');
  return problems;
}

function AuthShell({ eyebrow, title, copy, icon, children }: { eyebrow: string; title: string; copy?: ReactNode; icon: ReactNode; children: ReactNode }) {
  useNoIndex();
  return (
    <main className="portal-auth portal-auth-admin">
      <header className="auth-topbar">
        <Link to="/" className="auth-brand">
          <span><UtensilsCrossed size={18} /></span>
          <strong>RestroFlow</strong>
        </Link>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ThemeToggle />
          <span className="landing-demo-chip">SECURE</span>
        </span>
      </header>
      <section className="auth-card">
        <div className="auth-emblem">{icon}</div>
        <span className="auth-eyebrow">{eyebrow}</span>
        <h1>{title}</h1>
        {copy && <p className="auth-copy">{copy}</p>}
        {children}
      </section>
      <footer className="auth-footer">Links in RestroFlow emails work once. Never share them.</footer>
    </main>
  );
}

const LOGIN_PORTALS = ['admin', 'staff', 'platform'] as const;

export function ForgotPasswordPage() {
  const [params] = useSearchParams();
  const fromParam = params.get('from');
  const from = LOGIN_PORTALS.find((p) => p === fromParam) ?? 'admin';
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await requestPasswordReset(email.trim());
      setSent(result.message);
    } catch (err) {
      setError(errorText(err, 'Could not send the email. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell
      eyebrow="ACCOUNT · FORGOT PASSWORD"
      title={sent ? 'Check your email' : 'Forgot your password?'}
      copy={sent ? undefined : 'For restaurant admins. Enter the email you sign in with and we will send you a link to choose a new password. Staff: ask your restaurant admin to reset your password.'}
      icon={sent ? <MailCheck size={22} /> : <KeyRound size={22} />}
    >
      {sent ? (
        <div className="auth-form">
          <div className="auth-success" role="status">
            <CheckCircle2 size={16} />
            <span>{sent} The link expires in 30 minutes. Check your spam folder if you do not see it.</span>
          </div>
          <Link to={`/${from}/login`} className="auth-enter-button"><ArrowLeft size={16} /> Back to sign in</Link>
        </div>
      ) : (
        <form className="auth-form" onSubmit={submit}>
          {error && <div className="auth-error" role="alert"><AlertCircle size={16} /><span>{error}</span></div>}
          <label className="auth-field">
            <span>Email address</span>
            <input type="email" required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@restaurant.com" autoComplete="email" disabled={busy} />
          </label>
          <button type="submit" className="auth-enter-button" disabled={busy}>
            {busy ? <><Loader2 size={16} className="auth-spinner" /> Sending…</> : <>Send reset link <ArrowRight size={16} /></>}
          </button>
          <Link to={`/${from}/login`} className="auth-back" style={{ marginTop: 14 }}><ArrowLeft size={14} /> Back to sign in</Link>
        </form>
      )}
    </AuthShell>
  );
}

/** Read the token once from #token=… and clear it from the address bar. */
function useFragmentToken(): string {
  const [token] = useState(() => new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') ?? '');
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname);
    // A second link pasted into this tab only changes the #fragment: reload to read it.
    const onHashChange = () => { if (window.location.hash.includes('token=')) window.location.reload(); };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);
  return token;
}

export function SetPasswordPage({ mode }: { mode: 'invite' | 'reset' }) {
  const token = useFragmentToken();
  const navigate = useNavigate();
  const { logout, isAuthenticated } = useAuth();
  const [info, setInfo] = useState<PasswordTokenInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ loginPath: string; email: string } | null>(null);

  useEffect(() => {
    if (!token) {
      setLoadError('This link is incomplete. Open the link from your email again, or ask for a new one.');
      return;
    }
    let cancelled = false;
    checkPasswordToken(token)
      .then((result) => { if (!cancelled) setInfo(result); })
      .catch((err) => { if (!cancelled) setLoadError(errorText(err, 'This link is invalid or has expired. Ask for a new one.')); });
    return () => { cancelled = true; };
  }, [token]);

  const isInvite = (info?.purpose ?? (mode === 'invite' ? 'INVITE' : 'RESET')) === 'INVITE';
  const problems = info && password ? passwordProblems(password, info.email, info.minLength) : [];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!info) return;
    setError(null);
    const issues = passwordProblems(password, info.email, info.minLength);
    if (issues.length) return setError(issues.join('. '));
    if (password !== confirm) return setError('The two passwords do not match.');
    setBusy(true);
    try {
      const result = await setPasswordWithToken(token, password);
      // The server signed this account out everywhere; clear any local session too.
      if (isAuthenticated) await logout();
      setDone(result);
    } catch (err) {
      setError(errorText(err, 'Could not save the password. Please try again.'));
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <AuthShell eyebrow="ACCOUNT · PASSWORD SAVED" title="You're all set" copy={`Your password is saved. Sign in with ${done.email}.`} icon={<CheckCircle2 size={22} />}>
        <button type="button" className="auth-enter-button" onClick={() => navigate(done.loginPath, { replace: true })}>
          Go to sign in <ArrowRight size={16} />
        </button>
      </AuthShell>
    );
  }

  if (loadError) {
    return (
      <AuthShell eyebrow="ACCOUNT · LINK" title="This link can't be used" icon={<AlertCircle size={22} />}>
        <div className="auth-form">
          <div className="auth-error" role="alert"><AlertCircle size={16} /><span>{loadError}</span></div>
          <p className="auth-copy" style={{ margin: '6px 0 4px' }}>
            {mode === 'invite'
              ? 'Welcome links expire after 48 hours. Ask RestroFlow to resend your welcome email, or use "Forgot password" below.'
              : 'Reset links expire after 30 minutes and work once. You can ask for a new one.'}
          </p>
          <Link to="/forgot-password" className="auth-enter-button">Get a new link <ArrowRight size={16} /></Link>
        </div>
      </AuthShell>
    );
  }

  if (!info) {
    return (
      <AuthShell eyebrow="ACCOUNT · LINK" title="Checking your link…" icon={<Loader2 size={22} className="auth-spinner" />}>
        <span />
      </AuthShell>
    );
  }

  return (
    <AuthShell
      eyebrow={isInvite ? 'WELCOME TO RESTROFLOW' : 'ACCOUNT · RESET PASSWORD'}
      title={isInvite ? `Welcome, ${info.name}` : 'Choose a new password'}
      copy={isInvite ? <>Thank you for joining RestroFlow. Choose a password for <strong>{info.email}</strong>.</> : <>Choose a new password for <strong>{info.email}</strong>.</>}
      icon={<KeyRound size={22} />}
    >
      <form className="auth-form" onSubmit={submit}>
        {error && <div className="auth-error" role="alert"><AlertCircle size={16} /><span>{error}</span></div>}
        {/* Lets password managers save the new password for the right account. */}
        <input type="email" value={info.email} autoComplete="username" readOnly hidden />
        <label className="auth-field">
          <span>New password</span>
          <PasswordInput required maxLength={MAX_PASSWORD} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" disabled={busy} autoFocus />
          <small>{problems.length ? problems.join(' · ') : `${info.minLength}+ characters with 3 of: lowercase, uppercase, digit, symbol.`}</small>
        </label>
        <label className="auth-field">
          <span>Confirm password</span>
          <PasswordInput required maxLength={MAX_PASSWORD} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" disabled={busy} />
        </label>
        <button type="submit" className="auth-enter-button" disabled={busy}>
          {busy ? <><Loader2 size={16} className="auth-spinner" /> Saving…</> : <>Save password <ArrowRight size={16} /></>}
        </button>
      </form>
    </AuthShell>
  );
}
