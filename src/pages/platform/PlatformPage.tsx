/**
 * RestroFlow owner page (/platform): add restaurants and send welcome emails.
 * Only the platform owner account can open it; the server enforces the same.
 */

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Building2, FlaskConical, Loader2, LogOut, Mail, PauseCircle, PlayCircle, Plus, RefreshCw, RotateCcw, Send, UtensilsCrossed, X } from 'lucide-react';
import { ThemeToggle } from '../../components/common/ThemeToggle';
import { useAuth } from '../../context/AuthContext';
import { ApiError, createPlatformRestaurant, getPlatformRestaurants, resendPlatformWelcome, resetPlatformDemo, setPlatformRestaurantPaused } from '../../utils/api';
import type { PlatformDemoStatus, PlatformEmailResult, PlatformRestaurant } from '../../utils/api';
import { useNoIndex } from '../../utils/useNoIndex';
import './platform.css';

interface Form { restaurantName: string; ownerName: string; ownerEmail: string }
const EMPTY: Form = { restaurantName: '', ownerName: '', ownerEmail: '' };

function errorText(error: unknown, fallback: string): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return 'Unable to reach the server. Check your connection and try again.';
    return error.message || fallback;
  }
  return fallback;
}

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' });

export function PlatformPage() {
  useNoIndex();
  const { user, logout, refreshSession } = useAuth();
  const navigate = useNavigate();
  const [restaurants, setRestaurants] = useState<PlatformRestaurant[]>([]);
  const [emailConfigured, setEmailConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn'; text: string } | null>(null);
  const [demo, setDemo] = useState<PlatformDemoStatus | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** Run a request; on an expired session, refresh once and retry. */
  const withSession = useCallback(async <T,>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (err) {
      if (err instanceof ApiError && err.status === 401 && (await refreshSession())) return run();
      if (err instanceof ApiError && err.status === 401) navigate('/platform/login', { replace: true });
      throw err;
    }
  }, [navigate, refreshSession]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await withSession(getPlatformRestaurants);
      setRestaurants(data.restaurants);
      setEmailConfigured(data.emailConfigured);
      setDemo(data.demo);
    } catch (err) {
      setError(errorText(err, 'Could not load restaurants.'));
    } finally {
      setLoading(false);
    }
  }, [withSession]);

  useEffect(() => { void load(); }, [load]);

  function report(result: PlatformEmailResult, created: boolean) {
    const owner = result.restaurant.owner?.email ?? 'the owner';
    if (result.emailSent) {
      setNotice({ kind: 'ok', text: created
        ? `${result.restaurant.name} is ready. A welcome email with a set-password link was sent to ${owner}.`
        : `A new welcome email was sent to ${owner}. The previous link no longer works.` });
    } else {
      setNotice({ kind: 'warn', text: `${created ? `${result.restaurant.name} was created, but the` : 'The'} welcome email was not sent: ${result.emailError ?? 'unknown error'}` });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      const result = await withSession(() => createPlatformRestaurant({
        restaurantName: form.restaurantName.trim(),
        ownerName: form.ownerName.trim(),
        ownerEmail: form.ownerEmail.trim(),
      }));
      report(result, true);
      setForm(EMPTY);
      await load();
    } catch (err) {
      setError(errorText(err, 'Could not create the restaurant.'));
    } finally {
      setSaving(false);
    }
  }

  async function resend(restaurant: PlatformRestaurant) {
    setError(null);
    setNotice(null);
    setBusyId(restaurant.id);
    try {
      report(await withSession(() => resendPlatformWelcome(restaurant.id)), false);
      await load();
    } catch (err) {
      setError(errorText(err, 'Could not resend the email.'));
    } finally {
      setBusyId(null);
    }
  }

  async function togglePause(restaurant: PlatformRestaurant) {
    const pausing = !restaurant.pausedAt;
    if (pausing && !window.confirm(`Pause ${restaurant.name}?\n\nNobody from this restaurant can sign in and guests cannot order by QR until you resume it. No data is deleted.`)) return;
    setError(null);
    setNotice(null);
    setBusyId(restaurant.id);
    try {
      const { restaurant: updated } = await withSession(() => setPlatformRestaurantPaused(restaurant.id, pausing));
      setRestaurants((list) => list.map((r) => (r.id === updated.id ? updated : r)));
      setNotice({ kind: pausing ? 'warn' : 'ok', text: pausing
        ? `${updated.name} is paused. Its staff are signed out on their next action and QR ordering is off.`
        : `${updated.name} is active again. Staff can sign in and guests can order.` });
    } catch (err) {
      setError(errorText(err, 'Could not change the restaurant status.'));
    } finally {
      setBusyId(null);
    }
  }

  async function rebuildDemo() {
    if (!window.confirm('Rebuild the live demo now?\n\nEverything visitors changed is removed and fresh sample data is created. Anyone using the demo is signed out.')) return;
    setError(null);
    setNotice(null);
    setDemoBusy(true);
    try {
      const result = await withSession(resetPlatformDemo);
      setDemo(result.demo);
      setNotice({ kind: 'ok', text: `The live demo was rebuilt with ${result.orders} sample orders.` });
    } catch (err) {
      setError(errorText(err, 'Could not rebuild the demo.'));
    } finally {
      setDemoBusy(false);
    }
  }

  async function signOut() {
    await logout();
    navigate('/platform/login', { replace: true });
  }

  const pending = restaurants.filter((r) => r.owner?.status === 'INVITE_PENDING' && !r.pausedAt).length;
  const paused = restaurants.filter((r) => r.pausedAt).length;

  return (
    <div className="portal-frame platform-frame">
      <main className="portal-main platform-main">
        <header className="portal-topbar">
          <div className="platform-brand"><span><UtensilsCrossed size={16} /></span><strong>RestroFlow</strong><small>OWNER</small></div>
          <div className="portal-topbar-actions">
            <span className="portal-topbar-date">{user?.email}</span>
            <ThemeToggle />
            <button type="button" className="portal-secondary-button" onClick={() => void signOut()}><LogOut size={13} /> Sign out</button>
          </div>
        </header>

        <div className="portal-content">
          <header className="portal-page-heading">
            <div>
              <span className="portal-page-eyebrow">OWNER · ONBOARDING</span>
              <h1>Restaurants</h1>
              <p>Add a restaurant and its owner. The owner gets a "Thank you for joining RestroFlow" email with a link to choose their password (valid for 48 hours). They then sign in at /admin/login.</p>
            </div>
            <button className="portal-secondary-button" onClick={() => void load()} disabled={loading}><RefreshCw size={14} className={loading ? 'portal-spin' : ''} /> Refresh</button>
          </header>

          {!emailConfigured && (
            <div className="portal-callout platform-warn"><AlertCircle size={15} />Email sending is not set up on the server yet. Add SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS and MAIL_FROM in Vercel, redeploy, then use "Resend email".</div>
          )}
          {notice && (
            <div className={`portal-callout ${notice.kind === 'warn' ? 'platform-warn' : 'portal-callout-live'}`} role="status">
              {notice.kind === 'warn' ? <AlertCircle size={15} /> : <Mail size={15} />}
              <span>{notice.text}</span>
              <button type="button" className="platform-dismiss" onClick={() => setNotice(null)} aria-label="Dismiss"><X size={14} /></button>
            </div>
          )}
          {error && <div className="portal-error-banner" role="alert"><AlertCircle size={16} /><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error"><X size={14} /></button></div>}

          <div className="platform-grid">
            <form className="portal-panel platform-form" onSubmit={submit}>
              <div className="portal-panel-toolbar"><div><strong>Add a restaurant</strong><small>Creates the restaurant, a Main Branch and the owner's admin account.</small></div></div>
              <label className="portal-field">Restaurant name<input required minLength={2} maxLength={120} value={form.restaurantName} onChange={(e) => setForm({ ...form, restaurantName: e.target.value })} disabled={saving} placeholder="e.g. Spice Garden" autoComplete="off" /></label>
              <label className="portal-field">Owner name<input required maxLength={100} value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} disabled={saving} placeholder="e.g. Anita Rao" autoComplete="off" /></label>
              <label className="portal-field">Owner email<input required type="email" maxLength={254} value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} disabled={saving} placeholder="owner@restaurant.com" autoComplete="off" /><small>The welcome email and set-password link go here. This becomes their sign-in email.</small></label>
              <button className="portal-primary-button" type="submit" disabled={saving}>
                {saving ? <><Loader2 size={15} className="portal-spin" /> Creating…</> : <><Plus size={15} /> Create & send welcome email</>}
              </button>
            </form>

            <section className="portal-panel">
              <div className="portal-panel-toolbar"><div><strong>Your restaurants</strong><small>{restaurants.length} restaurant{restaurants.length === 1 ? '' : 's'}{pending ? ` · ${pending} waiting for the owner to set a password` : ''}{paused ? ` · ${paused} paused` : ''}</small></div></div>
              {loading && restaurants.length === 0 ? (
                <div className="portal-loading-state"><Loader2 className="portal-spin" size={24} /><span>Loading restaurants…</span></div>
              ) : restaurants.length === 0 ? (
                <div className="portal-empty"><Building2 /><strong>No restaurants yet</strong><span>Use the form to add your first client.</span></div>
              ) : (
                <div className="portal-table-scroll">
                  <table className="portal-data-table platform-table">
                    <thead><tr><th>RESTAURANT</th><th>OWNER</th><th>STATUS</th><th>ADDED</th><th /></tr></thead>
                    <tbody>
                      {restaurants.map((r) => (
                        <tr key={r.id}>
                          <td><strong>{r.name}</strong><small>/{r.slug}</small></td>
                          <td>{r.owner ? <><span className="platform-owner-name">{r.owner.name}</span><small className="platform-owner-email">{r.owner.email}</small></> : '—'}</td>
                          <td>
                            {r.pausedAt
                              ? <span className="portal-status-pill portal-status-cancelled" title={`Paused on ${dateFormat.format(new Date(r.pausedAt))}`}>Paused</span>
                              : r.owner?.status === 'ACTIVE'
                                ? <span className="portal-status-pill portal-status-ready">Active</span>
                                : r.owner ? <span className="portal-status-pill portal-status-new">Invite pending</span> : <span className="portal-status-pill">No owner</span>}
                          </td>
                          <td>{dateFormat.format(new Date(r.createdAt))}</td>
                          <td>
                            <div className="platform-row-actions">
                              {r.owner?.status === 'INVITE_PENDING' && !r.pausedAt && (
                                <button className="portal-secondary-button" onClick={() => void resend(r)} disabled={busyId === r.id}>
                                  {busyId === r.id ? <Loader2 size={13} className="portal-spin" /> : <Send size={13} />} Resend email
                                </button>
                              )}
                              <button
                                className={`portal-secondary-button${r.pausedAt ? '' : ' portal-danger-action'}`}
                                onClick={() => void togglePause(r)}
                                disabled={busyId === r.id}
                              >
                                {r.pausedAt ? <PlayCircle size={13} /> : <PauseCircle size={13} />} {r.pausedAt ? 'Resume' : 'Pause'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>

          {demo && (
            <section className="portal-panel platform-demo">
              <div className="portal-panel-toolbar">
                <div>
                  <strong><FlaskConical size={14} /> Live demo for recruiters</strong>
                  <small>
                    {demo.enabled
                      ? `On. "Try RestroFlow" on the home page opens /demo with one-click logins${demo.exists ? ` to "${demo.restaurantName}"` : ' (created on the first click)'}. It resets every night.`
                      : 'Off. Set DEMO_ENABLED=true in Vercel and redeploy to show "Try RestroFlow" on the home page.'}
                  </small>
                </div>
                <button className="portal-secondary-button" onClick={() => void rebuildDemo()} disabled={demoBusy}>
                  {demoBusy ? <Loader2 size={13} className="portal-spin" /> : <RotateCcw size={13} />} {demo.exists ? 'Rebuild demo now' : 'Create demo now'}
                </button>
              </div>
            </section>
          )}
        </div>
      </main>
    </div>
  );
}
