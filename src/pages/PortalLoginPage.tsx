import { useState } from 'react';
import type { FormEvent } from 'react';
import { ArrowLeft, ArrowRight, AlertCircle, Building2, ChefHat, Loader2, ShieldCheck, UtensilsCrossed } from 'lucide-react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { PORTAL_HOME, useAuth } from '../context/AuthContext';
import type { AuthPortal } from '../context/AuthContext';
import { useLoginRedirect } from '../components/common/ProtectedRoute';
import { ApiError } from '../utils/api';
import { ThemeToggle } from '../components/common/ThemeToggle';
import { useNoIndex } from '../utils/useNoIndex';
import { PasswordInput } from '../components/common/PasswordInput';

const loginDetails: Record<AuthPortal, { label: string; title: string; copy: string; icon: typeof ShieldCheck }> = {
  admin: { label: 'ADMIN PORTAL', title: 'Restaurant admin access', copy: 'Sign in with your administrator credentials.', icon: ShieldCheck },
  staff: { label: 'STAFF PORTAL', title: 'Staff workspace access', copy: 'Sign in with your staff account credentials.', icon: ChefHat },
  platform: { label: 'OWNER PORTAL', title: 'RestroFlow owner access', copy: 'Sign in to add restaurants and send welcome emails.', icon: Building2 },
};

const PORTAL_NAMES: Record<AuthPortal, string> = { admin: 'Admin', staff: 'Staff', platform: 'Owner' };

/** Shown when the account exists but is not allowed into the requested portal. */
function wrongPortalMessage(portal: AuthPortal, portals: AuthPortal[]): string {
  if (portal === 'platform') {
    return 'This account is not the RestroFlow owner account.';
  }
  if (portal === 'staff' && portals.includes('admin')) {
    return 'This is an administrator account. Please sign in through the Admin portal.';
  }
  if (portal === 'admin' && portals.includes('staff')) {
    return 'You do not have administrator access. Please use the Staff portal.';
  }
  if (portals.includes('platform')) {
    return 'This is the RestroFlow owner account. It cannot sign in to the Admin or Staff portal.';
  }
  return 'This account has no active role. Contact your restaurant administrator.';
}

export function PortalLoginPage({ portal }: { portal: AuthPortal }) {
  const { login, logout, isLoading: authLoading, isAuthenticated, user: currentUser } = useAuth();
  const redirectPath = useLoginRedirect(portal);
  const navigate = useNavigate();
  const location = useLocation();
  const details = loginDetails[portal];
  const Icon = details.icon;
  // The owner sign-in is reached only by typing its address; keep it out of search results.
  useNoIndex(portal === 'platform');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // A live-demo session never skips the sign-in form: whoever opens a real
  // sign-in page while browsing the demo wants their own account.
  const inDemo = isAuthenticated && currentUser?.isDemo === true;

  // Already signed in: go to the portal this account may use. Skipped while a
  // login is being processed so a wrong-portal login can show its error.
  if (isAuthenticated && redirectPath && !isSubmitting && !inDemo) {
    return <Navigate to={redirectPath} replace />;
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setIsSubmitting(true);

    try {
      // Switching accounts: end the other portal's session first so it is
      // revoked on the server, not just overwritten in the browser.
      if (isAuthenticated) await logout();

      const user = await login(email, password);

      // Portals are derived by the server. Admin accounts never get staff
      // access and staff accounts never get admin access.
      if (!user.portals.includes(portal)) {
        await logout();
        setError(wrongPortalMessage(portal, user.portals));
        setIsSubmitting(false);
        return;
      }

      const from = (location.state as { from?: string } | null)?.from;
      const destination = from?.startsWith(`/${portal}/`) || from === `/${portal}`
        ? from
        : PORTAL_HOME[portal];
      navigate(destination, { replace: true });
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.isNetworkError) {
          setError('Unable to connect to server. Please check your connection.');
        } else if (err.details?.length) {
          setError(err.details[0].message);
        } else {
          setError(err.message);
        }
      } else {
        setError('An unexpected error occurred. Please try again.');
      }
      setIsSubmitting(false);
    }
  }

  const isLoading = isSubmitting || authLoading;

  return (
    <main className={`portal-auth portal-auth-${portal}`}>
      <header className="auth-topbar">
        <Link to="/" className="auth-brand">
          <span><UtensilsCrossed size={18} /></span>
          <strong>RestroFlow</strong>
        </Link>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <ThemeToggle />
          <span className="landing-demo-chip">SECURE LOGIN</span>
        </span>
      </header>

      <section className="auth-card">
        <Link to="/" className="auth-back">
          <ArrowLeft size={14} /> All portals
        </Link>

        <div className="auth-emblem">
          <Icon size={22} />
        </div>

        <span className="auth-eyebrow">{details.label} · AUTHENTICATION</span>

        <h1>{details.title}</h1>
        <p className="auth-copy">{details.copy}</p>

        <form onSubmit={handleLogin} className="auth-form">
          {inDemo && currentUser && !isSubmitting && (
            <div className="auth-demo-session" role="status">
              <AlertCircle size={16} />
              <span>
                You are using the live demo as {currentUser.name}. Sign in below with your own account, or{' '}
                <Link to={redirectPath ?? '/demo'}>go back to the demo</Link>.
              </span>
            </div>
          )}
          {isAuthenticated && currentUser && !isSubmitting && !inDemo && (
            <div className="auth-error" role="status">
              <AlertCircle size={16} />
              <span>
                You are signed in as {currentUser.email}, which cannot use the {PORTAL_NAMES[portal]} portal.
                Sign in below with a different account to switch
                {currentUser.portals[0] && (
                  <>
                    , or{' '}
                    <Link to={PORTAL_HOME[currentUser.portals[0]]}>go back to the {PORTAL_NAMES[currentUser.portals[0]]} portal</Link>
                  </>
                )}.
              </span>
            </div>
          )}
          {error && (
            <div className="auth-error" role="alert">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <label className="auth-field">
            <span>Email address</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@restaurant.com"
              required
              autoComplete="email"
              disabled={isLoading}
            />
          </label>

          <label className="auth-field">
            <span>
              Password
              {/* Staff passwords are reset by their restaurant admin, not by email. */}
              {portal === 'staff'
                ? <small className="auth-staff-hint">Forgot it? Ask your restaurant admin.</small>
                : <Link to={`/forgot-password?from=${portal}`} className="auth-forgot-link">Forgot password?</Link>}
            </span>
            <PasswordInput
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              required
              autoComplete="current-password"
              disabled={isLoading}
            />
          </label>

          <button type="submit" className="auth-enter-button" disabled={isLoading}>
            {isLoading ? (
              <>
                <Loader2 size={16} className="auth-spinner" />
                Signing in…
              </>
            ) : (
              <>
                Sign in <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>

        {portal !== 'platform' && (
          <div className="auth-customer-note">
            <span>GUESTS</span>
            <span>Scan the QR code on your table to order.</span>
          </div>
        )}
      </section>

      <footer className="auth-footer">
        Your session will expire after 7 days of inactivity. Contact your administrator for access.
      </footer>
    </main>
  );
}
