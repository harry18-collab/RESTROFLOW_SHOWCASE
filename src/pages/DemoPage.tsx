/**
 * /demo: the recruiter demo. One-click sign-in to a shared sample restaurant
 * as any role, plus a short "What to try" guide. Opened from the
 * "Try RestroFlow" button on the home page (shown when DEMO_ENABLED=true).
 */

import { useEffect, useState } from 'react'
import { AlertCircle, ArrowLeft, ArrowRight, BarChart3, ChefHat, ClipboardList, HandPlatter, Loader2, Lock, QrCode, UtensilsCrossed, Wallet } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { ThemeToggle } from '../components/common/ThemeToggle'
import { PORTAL_HOME, useAuth } from '../context/AuthContext'
import { ApiError, demoLogin, getDemoGuestPath, getDemoInfo } from '../utils/api'
import type { DemoRole } from '../utils/api'
import './landing-demo.css'

type DemoChoice = DemoRole | 'guest'

const demoChoices: Array<{ key: DemoChoice; label: string; caption: string; icon: LucideIcon }> = [
  { key: 'admin', label: 'Owner / Admin', caption: 'Dashboard, sales, Excel export, menu, tables & QR', icon: BarChart3 },
  { key: 'manager', label: 'Manager', caption: 'Live orders, POS, kitchen and tables', icon: ClipboardList },
  { key: 'cashier', label: 'Cashier', caption: 'Billing, payments and Zomato / Swiggy entry', icon: Wallet },
  { key: 'waiter', label: 'Waiter', caption: 'Accept orders, serve tables', icon: HandPlatter },
  { key: 'kitchen', label: 'Kitchen', caption: 'Kitchen display and order tickets', icon: ChefHat },
  { key: 'guest', label: 'Guest at a table', caption: 'Scan-to-order menu, live order tracking', icon: QrCode },
]

const steps: Array<{ title: string; text: string }> = [
  { title: 'Order as a guest', text: 'Open "Guest at a table", add a few dishes and place the order. Keep this tab open: it shows your token and tracks the order.' },
  { title: 'Accept it', text: 'In a new tab, open this page again and choose Manager. The new order is waiting under Orders and on the Tables board. Accept it.' },
  { title: 'Cook it', text: 'Go to Kitchen and move the ticket to Preparing, then Ready. The guest tab updates on its own.' },
  { title: 'Serve and get paid', text: 'On Tables, press Mark served, then Collect to record cash, UPI or card.' },
  { title: 'See the numbers', text: 'Switch to Owner / Admin ("Try another role" at the top of any screen). Open Sales & analytics and press Export to Excel.' },
  { title: 'Take a Zomato or Swiggy order', text: 'As Cashier or Manager, open Point of sale, pick Zomato or Swiggy and enter the platform order number.' },
]

function demoError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.isNetworkError) return 'Unable to reach the server. Check your connection and try again.'
    return error.message
  }
  return 'The demo could not be opened. Please try again.'
}

export function DemoPage() {
  const { isAuthenticated, logout, checkAuth } = useAuth()
  const navigate = useNavigate()
  const [enabled, setEnabled] = useState<boolean | null>(null)
  const [busy, setBusy] = useState<DemoChoice | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const previousTitle = document.title
    document.title = 'Try RestroFlow · Live demo'
    let cancelled = false
    getDemoInfo().then((info) => { if (!cancelled) setEnabled(info.enabled) }).catch(() => { if (!cancelled) setEnabled(false) })
    return () => { cancelled = true; document.title = previousTitle }
  }, [])

  async function open(choice: DemoChoice) {
    setBusy(choice)
    setError(null)
    try {
      if (choice === 'guest') {
        const { path } = await getDemoGuestPath()
        navigate(path)
        return
      }
      // Switching roles: end the current session first.
      if (isAuthenticated) await logout()
      await demoLogin(choice)
      await checkAuth()
      navigate(choice === 'admin' ? PORTAL_HOME.admin : PORTAL_HOME.staff)
    } catch (err) {
      setError(demoError(err))
      setBusy(null)
    }
  }

  return (
    <main className="landing-page demo-page">
      <header className="landing-topbar">
        <Link to="/" className="landing-brand"><span><UtensilsCrossed size={18} /></span><strong>RestroFlow</strong></Link>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}><ThemeToggle /><span className="landing-demo-chip">LIVE DEMO</span></span>
      </header>

      <section className="landing-hero demo-hero">
        <Link to="/" className="auth-back"><ArrowLeft size={14} /> Home</Link>
        <div className="landing-kicker" style={{ marginTop: 18 }}><i /> LIVE DEMO · NO SIGN-UP</div>
        <h1>Try <em>RestroFlow.</em></h1>
        <p>Open <strong>Spice Route Kitchen</strong>, a sample restaurant with a month of orders, as any role in one click. Everyone shares it and it resets every night, so click around freely.</p>

        {enabled === null && <div className="demo-loading" role="status"><Loader2 size={18} className="portal-spin" /> Checking the demo…</div>}

        {enabled === false && (
          <div className="landing-demo">
            <div className="landing-demo-error" role="status" style={{ marginTop: 0 }}><AlertCircle size={15} /><span>The live demo is switched off right now. Please check back later.</span></div>
          </div>
        )}

        {enabled && (
          <>
            <section className="landing-demo" aria-labelledby="demo-roles-title">
              <h2 id="demo-roles-title" className="demo-section-title">Choose a role</h2>
              {error && <div className="landing-demo-error" role="alert"><AlertCircle size={15} /><span>{error}</span></div>}
              <div className="landing-demo-grid">
                {demoChoices.map(({ key, label, caption, icon: Icon }) => (
                  <button key={key} type="button" className="landing-demo-role" onClick={() => void open(key)} disabled={busy !== null} data-demo-role={key}>
                    <span className="landing-demo-role-icon">{busy === key ? <Loader2 size={17} className="portal-spin" /> : <Icon size={17} />}</span>
                    <span className="landing-demo-role-copy">
                      <strong>{label}</strong>
                      <small>{busy === key ? 'Opening the demo…' : caption}</small>
                    </span>
                    <ArrowRight size={15} className="landing-demo-role-go" />
                  </button>
                ))}
              </div>
            </section>

            <section className="demo-guide" aria-labelledby="demo-guide-title">
              <h2 id="demo-guide-title" className="demo-section-title">What to try (about 3 minutes)</h2>
              <ol className="demo-steps">
                {steps.map((step, i) => (
                  <li key={step.title}>
                    <span className="demo-step-number">{i + 1}</span>
                    <span><strong>{step.title}</strong><small>{step.text}</small></span>
                  </li>
                ))}
              </ol>
              <p className="demo-locked"><Lock size={13} /> Locked in the demo so it keeps working for the next visitor: staff accounts, branches, restaurant details, UPI ID and menu photo import.</p>
            </section>
          </>
        )}
      </section>

      <footer className="landing-footer"><span>RESTROFLOW</span><span>Restaurant operations platform</span></footer>
    </main>
  )
}
