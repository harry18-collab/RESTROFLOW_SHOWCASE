/**
 * AuthContext - Milestone 16 Phase 2
 * Centralized authentication state management for Admin and Staff portals
 * 
 * Key features:
 * - Cookie-based authentication (tokens never stored client-side)
 * - Session restoration on page reload via /api/auth/me
 * - Token refresh with race condition prevention
 * - Portal-based authorization (admin vs staff)
 * - Clean logout with state clearing
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { authLogin, authLogout, authMe, authRefresh, ApiError } from '../utils/api';
import type { MeResponseData } from '../utils/api';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Backend system roles (from Prisma schema)
 * Used for authorization decisions
 */
export type SystemRole = 
  | 'SUPER_ADMIN'
  | 'RESTAURANT_ADMIN'
  | 'MANAGER'
  | 'CASHIER'
  | 'WAITER'
  | 'KITCHEN_STAFF';

/**
 * Permission from backend
 */
export interface Permission {
  resource: string;
  action: string;
}

/**
 * Restaurant membership
 */
export interface RestaurantMembership {
  restaurantId: string;
  restaurantName: string;
  restaurantSlug: string;
  /** The shared recruiter demo restaurant */
  isDemo?: boolean;
}

/**
 * Branch assignment with role
 */
export interface BranchAssignment {
  branchId: string;
  branchName: string;
  restaurantId: string;
  role: string;
  systemRole: SystemRole;
}

/**
 * Authenticated user data
 */
export interface AuthUser {
  id: string;
  email: string;
  name: string;
  restaurants: RestaurantMembership[];
  branchAssignments: BranchAssignment[];
  permissions: Permission[];
  /** Highest system role for quick authorization checks */
  highestRole: SystemRole | null;
  /** Portals this account may use, derived by the server from active roles */
  portals: AuthPortal[];
  /** One-click live demo account (belongs only to the demo restaurant) */
  isDemo: boolean;
}

/**
 * Portal types supported by auth
 */
export type AuthPortal = 'admin' | 'staff' | 'platform';

/** Where each portal starts after sign-in. */
export const PORTAL_HOME: Record<AuthPortal, string> = {
  admin: '/admin/overview',
  staff: '/staff/dashboard',
  platform: '/platform',
};

/**
 * Auth context state
 */
/** How long one session check may take before it is retried. */
const SESSION_CHECK_TIMEOUT_MS = 10_000;
/** Attempts before giving up (covers a slow network or a server cold start). */
const SESSION_CHECK_ATTEMPTS = 3;

/**
 * GET /api/auth/me, retried when it hangs or the network fails, so a page never
 * stays on "Verifying access…" forever. A real answer (e.g. 401) is returned at once.
 */
async function authMeWithRetry(): Promise<MeResponseData> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= SESSION_CHECK_ATTEMPTS; attempt += 1) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        authMe(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new ApiError('Session check timed out', 0, undefined, true)), SESSION_CHECK_TIMEOUT_MS);
        }),
      ]);
    } catch (error) {
      lastError = error;
      // The server answered (signed out, forbidden...): no point retrying.
      if (error instanceof ApiError && error.status !== 0) throw error;
    } finally {
      clearTimeout(timer);
    }
    await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
  }
  throw lastError;
}

interface AuthState {
  user: AuthUser | null;
  isLoading: boolean;
  isAuthenticated: boolean;
  error: string | null;
}

/**
 * Auth context value
 */
interface AuthContextValue extends AuthState {
  login: (email: string, password: string) => Promise<AuthUser>;
  logout: () => Promise<void>;
  checkAuth: () => Promise<AuthUser | null>;
  refreshSession: () => Promise<boolean>;
  clearError: () => void;
  canAccessPortal: (portal: AuthPortal) => boolean;
  hasPermission: (resource: string, action: string) => boolean;
}

// ============================================================================
// ROLE HIERARCHY
// ============================================================================

/**
 * Role hierarchy for authorization checks
 * Higher index = higher privilege
 */
const ROLE_HIERARCHY: SystemRole[] = [
  'KITCHEN_STAFF',
  'WAITER',
  'CASHIER',
  'MANAGER',
  'RESTAURANT_ADMIN',
  'SUPER_ADMIN',
];

/**
 * Get highest role from list
 */
function getHighestRole(roles: SystemRole[]): SystemRole | null {
  if (roles.length === 0) return null;
  
  let highest: SystemRole | null = null;
  let highestIndex = -1;
  
  for (const role of roles) {
    const index = ROLE_HIERARCHY.indexOf(role);
    if (index > highestIndex) {
      highestIndex = index;
      highest = role;
    }
  }
  
  return highest;
}

// ============================================================================
// CONTEXT
// ============================================================================

const AuthContext = createContext<AuthContextValue | null>(null);

// ============================================================================
// PROVIDER
// ============================================================================

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({
    user: null,
    isLoading: true, // Start loading to check existing session
    isAuthenticated: false,
    error: null,
  });

  // Ref to prevent multiple simultaneous refresh requests
  const isRefreshingRef = useRef(false);
  // Track if initial auth check is complete
  const initialCheckDoneRef = useRef(false);

  /**
   * Transform API response to AuthUser
   */
  const transformUser = useCallback((data: MeResponseData): AuthUser => {
    const roles = data.user.branchAssignments.map(
      (a) => a.systemRole as SystemRole
    );
    
    return {
      id: data.user.id,
      email: data.user.email,
      name: data.user.name,
      restaurants: data.user.restaurants,
      branchAssignments: data.user.branchAssignments.map((a) => ({
        ...a,
        systemRole: a.systemRole as SystemRole,
      })),
      permissions: data.user.permissions,
      highestRole: getHighestRole(roles),
      portals: Array.isArray(data.user.portals)
        ? data.user.portals.filter((p): p is AuthPortal => p === 'admin' || p === 'staff' || p === 'platform')
        : [],
      isDemo: data.user.restaurants.length > 0 && data.user.restaurants.every((r) => r.isDemo === true),
    };
  }, []);

  /**
   * Check if user can access a specific portal.
   * Uses the server-derived `portals` list: admin roles never imply staff
   * access, and staff roles never imply admin access. The backend enforces
   * the same rules on every API call; this only drives routing.
   */
  const canAccessPortal = useCallback((portal: AuthPortal): boolean => {
    if (!state.user) return false;
    return state.user.portals.includes(portal);
  }, [state.user]);

  /**
   * Check if user has a specific permission
   */
  const hasPermission = useCallback((resource: string, action: string): boolean => {
    if (!state.user) return false;
    
    // SUPER_ADMIN has all permissions
    if (state.user.highestRole === 'SUPER_ADMIN') return true;
    
    return state.user.permissions.some(
      (p) => p.resource === resource && (p.action === action || p.action === 'MANAGE')
    );
  }, [state.user]);

  /**
   * Login with email and password
   */
  const login = useCallback(async (email: string, password: string): Promise<AuthUser> => {
    setState((prev) => ({ ...prev, isLoading: true, error: null }));

    try {
      // Login sets cookies automatically via backend
      await authLogin(email, password);
      
      // Fetch full user data with permissions
      const meData = await authMe();
      const user = transformUser(meData);
      
      setState({
        user,
        isLoading: false,
        isAuthenticated: true,
        error: null,
      });
      
      return user;
    } catch (error) {
      const message = error instanceof ApiError 
        ? error.message 
        : 'Login failed. Please try again.';
      
      setState({
        user: null,
        isLoading: false,
        isAuthenticated: false,
        error: message,
      });
      
      throw error;
    }
  }, [transformUser]);

  /**
   * Logout and clear session
   */
  const logout = useCallback(async (): Promise<void> => {
    try {
      await authLogout();
    } catch {
      // Ignore logout errors - clear state anyway
    } finally {
      setState({
        user: null,
        isLoading: false,
        isAuthenticated: false,
        error: null,
      });
    }
  }, []);

  /**
   * Check current authentication status
   * Called on initial load to restore session
   */
  const checkAuth = useCallback(async (): Promise<AuthUser | null> => {
    setState((prev) => ({ ...prev, isLoading: true, error: null }));

    try {
      const meData = await authMeWithRetry();
      const user = transformUser(meData);
      
      setState({
        user,
        isLoading: false,
        isAuthenticated: true,
        error: null,
      });
      
      return user;
    } catch (error) {
      // 401 means not authenticated - this is expected on fresh load
      const isAuthError = error instanceof ApiError && error.isAuthError;
      
      setState({
        user: null,
        isLoading: false,
        isAuthenticated: false,
        error: isAuthError ? null : 'Failed to verify session',
      });
      
      return null;
    }
  }, [transformUser]);

  /**
   * Refresh session tokens
   * Prevents multiple simultaneous refresh requests
   */
  const refreshSession = useCallback(async (): Promise<boolean> => {
    // Prevent race condition with multiple simultaneous refreshes
    if (isRefreshingRef.current) {
      // Wait a bit and check if another refresh succeeded
      await new Promise((resolve) => setTimeout(resolve, 100));
      return state.isAuthenticated;
    }

    isRefreshingRef.current = true;

    try {
      await authRefresh();
      
      // After refresh, fetch updated user data
      const meData = await authMe();
      const user = transformUser(meData);
      
      setState({
        user,
        isLoading: false,
        isAuthenticated: true,
        error: null,
      });
      
      return true;
    } catch {
      // Refresh failed - session is invalid
      setState({
        user: null,
        isLoading: false,
        isAuthenticated: false,
        error: null, // Don't show error for refresh failure
      });
      
      return false;
    } finally {
      isRefreshingRef.current = false;
    }
  }, [state.isAuthenticated, transformUser]);

  /**
   * Clear error state
   */
  const clearError = useCallback(() => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  /**
   * Initial auth check on mount
   */
  useEffect(() => {
    if (initialCheckDoneRef.current) return;
    initialCheckDoneRef.current = true;
    
    checkAuth();
  }, [checkAuth]);

  const value = useMemo<AuthContextValue>(() => ({
    ...state,
    login,
    logout,
    checkAuth,
    refreshSession,
    clearError,
    canAccessPortal,
    hasPermission,
  }), [state, login, logout, checkAuth, refreshSession, clearError, canAccessPortal, hasPermission]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Hook to access auth context
 */
export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}

/**
 * Hook to get the highest role display name
 * Maps backend SystemRole to frontend display format
 */
export function useRoleDisplayName(): string | null {
  const { user } = useAuth();
  
  if (!user?.highestRole) return null;
  
  const displayNames: Record<SystemRole, string> = {
    SUPER_ADMIN: 'Super Admin',
    RESTAURANT_ADMIN: 'Restaurant Admin',
    MANAGER: 'Manager',
    CASHIER: 'Cashier',
    WAITER: 'Waiter',
    KITCHEN_STAFF: 'Kitchen Staff',
  };
  
  return displayNames[user.highestRole];
}

/**
 * Hook to get staff role for navigation
 * Maps backend SystemRole to frontend StaffRole format
 */
export function useStaffRole(branchId?: string): 'Manager' | 'Cashier' | 'Waiter' | 'Kitchen Staff' | null {
  const { user } = useAuth();
  
  if (!user) return null;
  
  // Navigation must follow the active branch assignment when one is selected.
  const assignments = branchId
    ? user.branchAssignments.filter((assignment) => assignment.branchId === branchId)
    : user.branchAssignments;
  for (const assignment of assignments) {
    switch (assignment.systemRole) {
      // Admin roles are not staff roles and get no staff navigation.
      case 'MANAGER':
        return 'Manager';
      case 'CASHIER':
        return 'Cashier';
      case 'WAITER':
        return 'Waiter';
      case 'KITCHEN_STAFF':
        return 'Kitchen Staff';
    }
  }
  
  return null;
}
