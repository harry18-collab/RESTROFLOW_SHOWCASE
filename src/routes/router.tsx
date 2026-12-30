/**
 * Router Configuration - Milestone 16 Phase 2
 * Updated to use ProtectedRoute for admin/staff portals
 * Customer portal and public QR menu remain accessible without authentication
 */

import { lazy, Suspense } from 'react';
import type { ComponentType, LazyExoticComponent } from 'react';
import { createBrowserRouter, Navigate } from 'react-router-dom';
import { ErrorBoundary } from '../components/common/ErrorBoundary';
import { ProtectedRoute } from '../components/common/ProtectedRoute';
import { AdminLayout } from '../layouts/AdminLayout';
import { StaffLayout } from '../layouts/StaffLayout';

const LandingPage = lazy(() => import('../pages/LandingPage').then((module) => ({ default: module.LandingPage })));
const PortalLoginPage = lazy(() => import('../pages/PortalLoginPage').then((module) => ({ default: module.PortalLoginPage })));
const AdminOverview = lazy(() => import('../pages/admin/AdminPage').then((module) => ({ default: module.AdminPage })));
const AdminOrders = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminOrdersPage })));
const AdminMenu = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminMenuPage })));
const AdminSales = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminSalesPage })));
const AdminTables = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminTablesPage })));
const AdminStaff = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminStaffPage })));
const AdminIntegrations = lazy(() => import('../pages/admin/AdminManualOrdersPage').then((module) => ({ default: module.AdminManualOrdersPage })));
const AdminPayments = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminPaymentsPage })));
const AdminSettings = lazy(() => import('../pages/admin/AdminManagementPages').then((module) => ({ default: module.AdminSettingsPage })));
const StaffExisting = {
  LiveKitchenPage: lazy(() => import('../pages/kitchen/LiveKitchenPage').then((module) => ({ default: module.LiveKitchenPage }))),
  PosPage: lazy(() => import('../pages/pos/PosPage').then((module) => ({ default: module.PosPage }))),
};
const StaffDashboard = lazy(() => import('../pages/staff/StaffPages').then((module) => ({ default: module.StaffDashboardPage })));
const StaffOrders = lazy(() => import('../pages/staff/StaffPages').then((module) => ({ default: module.StaffOrdersPage })));
const StaffTables = lazy(() => import('../pages/staff/StaffPages').then((module) => ({ default: module.StaffTablesPage })));
const StaffProfile = lazy(() => import('../pages/staff/StaffPages').then((module) => ({ default: module.StaffProfilePage })));
const CustomerMenuPage = lazy(() => import('../pages/customer/CustomerMenuPage').then((module) => ({ default: module.CustomerMenuPage })));
const PlatformPage = lazy(() => import('../pages/platform/PlatformPage').then((module) => ({ default: module.PlatformPage })));
const DemoPage = lazy(() => import('../pages/DemoPage').then((module) => ({ default: module.DemoPage })));
const ForgotPasswordPage = lazy(() => import('../pages/PasswordPages').then((module) => ({ default: module.ForgotPasswordPage })));
const SetPasswordPage = lazy(() => import('../pages/PasswordPages').then((module) => ({ default: module.SetPasswordPage })));
const PublicQRResolverPage = lazy(() => import('../pages/customer/PublicQRResolverPage').then((module) => ({ default: module.PublicQRResolverPage })));

function LoadingState() {
  return (
    <div className="route-loading" role="status">
      <span className="route-loading-mark" />
      Opening workspace…
    </div>
  );
}

const load = (Page: LazyExoticComponent<ComponentType>) => (
  <Suspense fallback={<LoadingState />}>
    <Page />
  </Suspense>
);

const login = (portal: 'admin' | 'staff' | 'platform') => (
  <Suspense fallback={<LoadingState />}>
    <PortalLoginPage portal={portal} />
  </Suspense>
);

export const router = createBrowserRouter([
  // Public routes
  { path: '/', element: load(LandingPage) },
  { path: '/admin/login', element: login('admin') },
  { path: '/staff/login', element: login('staff') },
  { path: '/platform/login', element: login('platform') },
  { path: '/demo', element: load(DemoPage) },
  { path: '/forgot-password', element: load(ForgotPasswordPage) },
  {
    path: '/set-password',
    element: <Suspense fallback={<LoadingState />}><SetPasswordPage mode="invite" /></Suspense>,
  },
  {
    path: '/reset-password',
    element: <Suspense fallback={<LoadingState />}><SetPasswordPage mode="reset" /></Suspense>,
  },

  // RestroFlow owner: onboard restaurants
  {
    path: '/platform',
    element: (
      <ErrorBoundary label="Owner portal">
        <ProtectedRoute portal="platform">
          {load(PlatformPage)}
        </ProtectedRoute>
      </ErrorBoundary>
    ),
  },
  { path: '/platform/*', element: <Navigate to="/platform" replace /> },
  
  // Admin portal - protected with real authentication
  {
    path: '/admin',
    element: (
      <ErrorBoundary label="Admin portal">
        <ProtectedRoute portal="admin">
          <AdminLayout />
        </ProtectedRoute>
      </ErrorBoundary>
    ),
    children: [
      { index: true, element: <Navigate to="overview" replace /> },
      { path: 'overview', element: load(AdminOverview) },
      { path: 'orders', element: load(AdminOrders) },
      { path: 'menu', element: load(AdminMenu) },
      { path: 'sales', element: load(AdminSales) },
      { path: 'tables', element: load(AdminTables) },
      { path: 'staff', element: load(AdminStaff) },
      { path: 'integrations', element: load(AdminIntegrations) },
      { path: 'payments', element: load(AdminPayments) },
      { path: 'settings', element: load(AdminSettings) },
    ],
  },
  
  // Staff portal - protected with real authentication
  {
    path: '/staff',
    element: (
      <ErrorBoundary label="Staff portal">
        <ProtectedRoute portal="staff">
          <StaffLayout />
        </ProtectedRoute>
      </ErrorBoundary>
    ),
    children: [
      { index: true, element: <Navigate to="dashboard" replace /> },
      { path: 'dashboard', element: load(StaffDashboard) },
      { path: 'orders', element: load(StaffOrders) },
      { path: 'pos', element: load(StaffExisting.PosPage) },
      { path: 'kitchen', element: load(StaffExisting.LiveKitchenPage) },
      { path: 'tables', element: load(StaffTables) },
      { path: 'profile', element: load(StaffProfile) },
    ],
  },
  
  // Public QR menu - no authentication required
  {
    path: '/qr/:token',
    element: (
      <ErrorBoundary label="QR code">
        {load(PublicQRResolverPage)}
      </ErrorBoundary>
    ),
  },
  {
    path: '/menu/:restaurantSlug/:tableId',
    element: (
      <ErrorBoundary label="QR menu">
        {load(CustomerMenuPage)}
      </ErrorBoundary>
    ),
  },
  
  // Fallback redirects
  { path: '/admin/*', element: <Navigate to="/admin/overview" replace /> },
  { path: '/staff/*', element: <Navigate to="/staff/dashboard" replace /> },
  { path: '/customer/*', element: <Navigate to="/" replace /> },
  { path: '/pos', element: <Navigate to="/staff/pos" replace /> },
  { path: '/kitchen', element: <Navigate to="/staff/kitchen" replace /> },
  { path: '*', element: <Navigate to="/" replace /> },
]);
