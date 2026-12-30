import { ClipboardList, ChefHat, LayoutDashboard, ShoppingBag, Table2, UserRound } from 'lucide-react'
import { Navigate, useLocation } from 'react-router-dom'
import { PortalFrame } from '../components/layout/PortalFrame'
import { useStaffRole } from '../context/AuthContext'
import { useRestaurant } from '../context/RestaurantContext'

const roleRoutes: Record<string, string[]> = {
  Manager: ['/staff/dashboard', '/staff/orders', '/staff/pos', '/staff/kitchen', '/staff/tables', '/staff/profile'],
  Cashier: ['/staff/dashboard', '/staff/orders', '/staff/pos', '/staff/tables', '/staff/profile'],
  // Waiters take counter and Zomato/Swiggy orders at the POS (they have ORDER:CREATE)
  Waiter: ['/staff/dashboard', '/staff/orders', '/staff/pos', '/staff/tables', '/staff/profile'],
  'Kitchen Staff': ['/staff/dashboard', '/staff/orders', '/staff/kitchen', '/staff/profile'],
}
const routeDetails = [
  { label: 'Dashboard', to: '/staff/dashboard', icon: LayoutDashboard },
  { label: 'Orders', to: '/staff/orders', icon: ClipboardList },
  { label: 'Point of sale', to: '/staff/pos', icon: ShoppingBag },
  { label: 'Kitchen', to: '/staff/kitchen', icon: ChefHat },
  { label: 'Tables', to: '/staff/tables', icon: Table2 },
  { label: 'My profile', to: '/staff/profile', icon: UserRound },
]

/**
 * Staff portal shell. ProtectedRoute guarantees a real authenticated session;
 * navigation is derived from the user's backend role for the active branch.
 */
export function StaffLayout() {
  const { activeBranch } = useRestaurant()
  const staffRole = useStaffRole(activeBranch?.id)
  const { pathname } = useLocation()

  const allowed = staffRole ? roleRoutes[staffRole] : undefined
  if (!staffRole || !allowed) return <Navigate to="/staff/login" replace />

  const navigation = routeDetails.filter((item) => allowed.includes(item.to))
  if (!allowed.includes(pathname)) return <Navigate to={allowed[0]!} replace />
  return <PortalFrame portalLabel={`STAFF · ${staffRole.toUpperCase()}`} navigation={navigation} activeBase="/staff/dashboard" />
}
