import { useState } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { UtensilsCrossed, X, Menu, LogOut, ChevronRight, ChevronDown, FlaskConical } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { useAuth, useRoleDisplayName } from '../../context/AuthContext'
import { useRestaurant } from '../../context/RestaurantContext'
import { NotificationBell } from '../common/NotificationBell'
import { ToastContainer } from '../common/ToastContainer'
import { OrderLiveUpdates } from '../common/OrderLiveUpdates'
import { KotPrintStation } from '../kitchen/KotPrintStation'
import { ThemeToggle } from '../common/ThemeToggle'

export interface PortalNavItem { label: string; to: string; icon: LucideIcon }

export function PortalFrame({ portalLabel, navigation, activeBase }: { portalLabel: string; navigation: PortalNavItem[]; activeBase: string }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const [branchMenuOpen, setBranchMenuOpen] = useState(false)
  const { user, logout } = useAuth()
  const {
    activeRestaurant,
    activeBranch,
    branches,
    isLoadingRestaurants,
    isLoadingBranches,
    selectBranch,
  } = useRestaurant()
  const roleDisplay = useRoleDisplayName()
  const { pathname } = useLocation()
  const navigate = useNavigate()

  const displayName = user?.name ?? '…'
  const displayRole = roleDisplay ?? portalLabel
  const displayInitials = displayName.split(' ').map((part) => part[0]).join('').slice(0, 2).toUpperCase()

  const restaurantName = activeRestaurant?.name ?? 'No restaurant selected'
  const restaurantLocation = activeRestaurant
    ? (activeRestaurant.location ?? activeBranch?.address ?? activeBranch?.name ?? '')
    : ''
  const restaurantInitials = restaurantName.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()

  const showBranchSelector = branches.length > 1
  const branchName = activeBranch?.name ?? 'Select branch'

  async function handleSignOut() {
    const targetPortal = activeBase.split('/')[1]
    await logout()
    navigate(`/${targetPortal}/login`, { replace: true })
  }

  function handleBranchSelect(branchId: string) {
    selectBranch(branchId)
    setBranchMenuOpen(false)
  }

  return <div className="portal-frame">
    {mobileOpen && <button className="portal-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside className={`portal-sidebar ${mobileOpen ? 'portal-sidebar-open' : ''}`}>
      <div className="portal-brand"><span><UtensilsCrossed size={17} /></span><strong>RestroFlow</strong><button type="button" className="portal-mobile-close" aria-label="Close navigation" onClick={() => setMobileOpen(false)}><X size={17} /></button></div>
      <div className="portal-restaurant">
        <span className="portal-restaurant-mark">{isLoadingRestaurants ? '...' : restaurantInitials}</span>
        <span>
          <strong>{isLoadingRestaurants ? 'Loading...' : restaurantName}</strong>
          <small>{isLoadingRestaurants ? '' : restaurantLocation}</small>
        </span>
        <i />
      </div>
      {showBranchSelector && (
        <div className="portal-branch-selector">
          <button
            type="button"
            className="portal-branch-button"
            onClick={() => setBranchMenuOpen(!branchMenuOpen)}
            aria-expanded={branchMenuOpen}
          >
            <span>{isLoadingBranches ? 'Loading...' : branchName}</span>
            <ChevronDown size={14} className={branchMenuOpen ? 'rotated' : ''} />
          </button>
          {branchMenuOpen && (
            <div className="portal-branch-menu">
              {branches.map((branch) => (
                <button
                  key={branch.id}
                  type="button"
                  className={`portal-branch-option ${activeBranch?.id === branch.id ? 'active' : ''}`}
                  onClick={() => handleBranchSelect(branch.id)}
                >
                  <span>{branch.name}</span>
                  {!branch.isActive && <small className="branch-inactive">Inactive</small>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="portal-nav-kicker">{portalLabel}</div>
      <nav aria-label={`${portalLabel} navigation`} className="portal-nav">{navigation.map(({ to, label, icon: Icon }) => <NavLink key={to} to={to} end={to === activeBase} onClick={() => setMobileOpen(false)} className={({ isActive }) => `portal-nav-link ${isActive ? 'portal-nav-link-active' : ''}`}><Icon size={17} /><span>{label}</span>{to === activeBase && <ChevronRight size={14} className="portal-nav-current" />}</NavLink>)}</nav>
      <div className="portal-sidebar-bottom">
        <div className="portal-demo-note portal-live-note"><i /><span><strong>{activeBranch?.name ?? 'Workspace'}</strong><small>Signed in securely</small></span></div>
        <button type="button" className="portal-signout" onClick={handleSignOut}><LogOut size={15} /> Sign out</button>
        <div className="portal-identity"><span>{displayInitials}</span><div><strong>{displayName}</strong><small>{displayRole}</small></div></div>
      </div>
    </aside>
    <main className="portal-main">
      <header className="portal-topbar"><button type="button" className="portal-menu-toggle" aria-label="Open navigation" onClick={() => setMobileOpen(true)}><Menu size={19} /></button><div className="portal-breadcrumb"><span>{portalLabel}</span><i>/</i><strong>{navigation.find((item) => pathname === item.to)?.label ?? 'Workspace'}</strong></div><div className="portal-topbar-actions"><span className="portal-topbar-date">{new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' }).format(new Date())}</span><ThemeToggle /><NotificationBell /></div></header>
      <div className="portal-content">{activeRestaurant?.isDemo && <div className="portal-demo-banner" role="note"><FlaskConical size={16} /><span><strong>Live demo.</strong> Everyone shares this sample restaurant and it resets every night. Staff, branch and payment settings are locked.</span><Link to="/demo">Try another role</Link></div>}<Outlet /></div>
      <ToastContainer />
      <OrderLiveUpdates />
      <KotPrintStation />
    </main>
  </div>
}
