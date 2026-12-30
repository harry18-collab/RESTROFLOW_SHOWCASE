import { useEffect, useState } from 'react'
import { ArrowRight, BarChart3, ChefHat, PlayCircle, QrCode, UtensilsCrossed } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ThemeToggle } from '../components/common/ThemeToggle'
import { getDemoInfo } from '../utils/api'
import './landing-demo.css'

const portals = [
  { name: 'ADMIN PORTAL', title: 'Business management', copy: 'Menu, tables, QR codes, orders and restaurant setup.', href: '/admin/login', icon: BarChart3, tone: 'admin' },
  { name: 'STAFF PORTAL', title: 'Daily operations', copy: 'Kitchen, POS, tables and shared order management.', href: '/staff/login', icon: ChefHat, tone: 'staff' },
]

/** "Try RestroFlow" opens the live demo page; shown only while the demo is switched on. */
function useDemoEnabled(): boolean {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    let cancelled = false
    getDemoInfo().then((info) => { if (!cancelled) setEnabled(info.enabled) }).catch(() => { /* demo hidden */ })
    return () => { cancelled = true }
  }, [])
  return enabled
}

export function LandingPage() {
  const demoEnabled = useDemoEnabled()
  return <main className="landing-page"><header className="landing-topbar"><Link to="/" className="landing-brand"><span><UtensilsCrossed size={18}/></span><strong>RestroFlow</strong></Link><span className="landing-topbar-actions">{demoEnabled && <Link to="/demo" className="landing-try-button"><PlayCircle size={15} /> Try RestroFlow</Link>}<ThemeToggle /><span className="landing-demo-chip">SECURE SIGN-IN</span></span></header>
    <section className="landing-hero"><div className="landing-kicker"><i/> RESTAURANT OPERATIONS, IN RHYTHM</div><h1>Welcome to <em>RestroFlow.</em></h1><p>One considered workspace for the people who run the restaurant and the guests who make it matter.</p><div className="landing-portal-grid">{portals.map(({ name, title, copy, href, icon: Icon, tone }) => <Link className={`landing-portal-card landing-${tone}`} to={href} key={name}><span className="landing-card-icon"><Icon size={20}/></span><span className="landing-card-eyebrow">{name}</span><strong>{title}</strong><p>{copy}</p><span className="landing-card-enter">Sign in <ArrowRight size={15}/></span></Link>)}</div><div className="landing-public-qr"><span className="landing-qr-icon"><QrCode size={17} /></span><span><strong>Dining at the restaurant?</strong><small>Scan the QR code on your table to see the menu and place your order. No account needed.</small></span></div></section>
    <footer className="landing-footer"><span>RESTROFLOW</span><span>Restaurant operations platform</span></footer>
  </main>
}
