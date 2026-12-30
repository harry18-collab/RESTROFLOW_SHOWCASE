/**
 * ProtectedRoute - Milestone 16 Phase 2
 * Route protection component using AuthContext
 * 
 * Features:
 * - Redirects unauthenticated users to login
 * - Enforces portal-based authorization
 * - Shows loading state during auth check
 * - Preserves intended destination for redirect after login
 */

import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { PORTAL_HOME, useAuth } from '../../context/AuthContext';
import type { AuthPortal } from '../../context/AuthContext';

interface ProtectedRouteProps {
  /** Portal type to enforce (admin or staff) */
  portal: AuthPortal;
  /** Child components to render when authorized */
  children: ReactNode;
}

/**
 * Loading state component
 * Matches the existing route loading style
 */
function AuthLoadingState() {
  return (
    <div className="route-loading" role="status">
      <span className="route-loading-mark" />
      Verifying access…
    </div>
  );
}

/**
 * Protected route wrapper
 * - Shows loading during initial auth check
 * - Redirects to login if not authenticated
 * - Redirects to appropriate portal if not authorized
 */
export function ProtectedRoute({ portal, children }: ProtectedRouteProps) {
  const { isLoading, isAuthenticated, canAccessPortal } = useAuth();
  const location = useLocation();

  // Show loading during initial auth check
  if (isLoading) {
    return <AuthLoadingState />;
  }

  // Not authenticated - redirect to login
  if (!isAuthenticated) {
    return (
      <Navigate 
        to={`/${portal}/login`} 
        replace 
        state={{ from: location.pathname }} 
      />
    );
  }

  // Signed in, but this account may not use this portal (e.g. an admin
  // opening /staff/*). Show this portal's login so the user can switch
  // accounts, instead of bouncing them into the other portal.
  if (!canAccessPortal(portal)) {
    return (
      <Navigate
        to={`/${portal}/login`}
        replace
        state={{ from: location.pathname }}
      />
    );
  }

  // Authorized - render children
  return <>{children}</>;
}

/**
 * Hook to check if user should be redirected from login page
 * Returns redirect path if already authenticated
 */
export function useLoginRedirect(portal: AuthPortal): string | null {
  const { isAuthenticated, canAccessPortal } = useAuth();
  const location = useLocation();

  if (!isAuthenticated) return null;

  // Check if there's a saved redirect destination
  const from = (location.state as { from?: string })?.from;
  
  // If user can access the requested portal, redirect to saved destination
  if (canAccessPortal(portal)) {
    if (from?.startsWith(`/${portal}/`)) {
      return from;
    }
    return PORTAL_HOME[portal];
  }

  // Signed in with an account that can't use this portal: stay on this
  // login page so a different account can sign in here.
  return null;
}
