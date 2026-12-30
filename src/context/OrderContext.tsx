/**
 * OrderContext - Milestone 16 Phase 6 (Updated Phase 7A)
 * API-backed order state management for Admin and Staff portals
 * 
 * Key features:
 * - Fetches orders from backend with filtering and pagination
 * - Manages order lifecycle actions (accept, reject, cancel, status update)
 * - Clears stale data on branch change
 * - Handles loading, error, and empty states
 * - Respects backend authorization
 * - Race condition protection via request generation counter (C4 fix)
 * - Never falls back to demo mode from live mode (C1/C2 fix)
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import { useRestaurant } from './RestaurantContext';
import {
  getOrders,
  getOrder,
  acceptOrder as apiAcceptOrder,
  rejectOrder as apiRejectOrder,
  cancelOrder as apiCancelOrder,
  updateOrderStatus as apiUpdateOrderStatus,
  getOrderHistory,
  ApiError,
} from '../utils/api';
import type {
  OrderListItem,
  OrderDTO,
  OrderStatus,
  OrderSource,
  OrderListQuery,
  OrderStatusHistoryEntry,
  UpdateOrderStatusInput,
} from '../utils/api';

// ============================================================================
// TYPES
// ============================================================================

interface OrderFilters {
  status?: OrderStatus;
  source?: OrderSource;
  startDate?: string;
  endDate?: string;
}

interface OrderPagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface OrderState {
  /** List of orders for the current view */
  orders: OrderListItem[];
  /** Currently selected order (full details) */
  selectedOrder: OrderDTO | null;
  /** Status history for selected order */
  orderHistory: OrderStatusHistoryEntry[];
  /** Current filters */
  filters: OrderFilters;
  /** Pagination state */
  pagination: OrderPagination;
  /** Loading state for order list */
  isLoading: boolean;
  /** Loading state for order details */
  isLoadingDetails: boolean;
  /** Loading state for actions */
  isActionLoading: boolean;
  /** Error from API calls */
  error: string | null;
  /** ID of branch for which orders are loaded (to detect stale data) */
  loadedForBranchId: string | null;
  /** Whether we're in live mode (authenticated with active restaurant) */
  isLiveMode: boolean;
}

interface OrderContextValue extends OrderState {
  /** Fetch orders with current filters (silent: no loading state, keep list on error) */
  fetchOrders: (options?: { silent?: boolean }) => Promise<void>;
  /** Set filters and refetch */
  setFilters: (filters: OrderFilters) => void;
  /** Go to a specific page */
  goToPage: (page: number) => void;
  /** Select an order and load full details */
  selectOrder: (orderId: string) => Promise<void>;
  /** Clear selected order */
  clearSelectedOrder: () => void;
  /** Accept an order */
  acceptOrder: (orderId: string) => Promise<boolean>;
  /** Reject an order */
  rejectOrder: (orderId: string, reason?: string) => Promise<boolean>;
  /** Cancel an order */
  cancelOrder: (orderId: string, reason?: string) => Promise<boolean>;
  /** Update order status */
  updateOrderStatus: (orderId: string, input: UpdateOrderStatusInput) => Promise<boolean>;
  /** Refresh current order list */
  refreshOrders: () => Promise<void>;
  /** Refresh in the background (used by live updates) */
  refreshOrdersSilently: () => Promise<void>;
  /** Clear error state */
  clearError: () => void;
}

// ============================================================================
// CONTEXT
// ============================================================================

const OrderContext = createContext<OrderContextValue | null>(null);

// ============================================================================
// PROVIDER
// ============================================================================

const DEFAULT_PAGE_SIZE = 20;

export function OrderProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { activeRestaurant, activeBranch } = useRestaurant();
  
  // Request generation counter for race condition protection (C4)
  const requestGenRef = useRef(0);
  const detailGenRef = useRef(0);
  const actionGenRef = useRef(0);
  const activeContextKey = isAuthenticated && activeRestaurant
    ? `${activeRestaurant.id}:${activeBranch?.id ?? ''}`
    : null;
  const activeContextKeyRef = useRef(activeContextKey);
  activeContextKeyRef.current = activeContextKey;
  // Track if component is mounted to prevent state updates after unmount
  const isMountedRef = useRef(true);
  
  const [state, setState] = useState<OrderState>({
    orders: [],
    selectedOrder: null,
    orderHistory: [],
    filters: {},
    pagination: {
      page: 1,
      pageSize: DEFAULT_PAGE_SIZE,
      total: 0,
      totalPages: 0,
    },
    isLoading: false,
    isLoadingDetails: false,
    isActionLoading: false,
    error: null,
    loadedForBranchId: null,
    isLiveMode: false,
  });

  // Determine live mode
  const isLiveMode = isAuthenticated && !!activeRestaurant;

  // Track mounted state
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  /**
   * Fetch orders from backend
   * Uses request generation counter to discard stale responses (C4 fix)
   */
  const fetchOrders = useCallback(async (options?: { silent?: boolean }): Promise<void> => {
    if (!isLiveMode || !activeRestaurant) {
      return;
    }

    // Increment request generation - any in-flight request with older gen will be discarded
    const currentGen = ++requestGenRef.current;
    const currentBranchId = activeBranch?.id ?? null;
    const contextKey = `${activeRestaurant.id}:${activeBranch?.id ?? ''}`;
    // Background refreshes (live updates) keep the current list on screen and
    // do not show a loading state or replace it with an error.
    const silent = options?.silent === true;

    if (!silent) setState((prev) => ({ ...prev, isLoading: true, error: null }));

    try {
      const query: OrderListQuery = {
        page: state.pagination.page,
        pageSize: state.pagination.pageSize,
        ...state.filters,
      };
      
      // If a branch is selected, filter by it
      if (activeBranch) {
        query.branchId = activeBranch.id;
      }

      const response = await getOrders(activeRestaurant.id, query);

      // C4: Discard stale response if request generation has changed
      if (requestGenRef.current !== currentGen || activeContextKeyRef.current !== contextKey) {
        return; // A newer request is in flight or completed
      }

      // Don't update state if unmounted
      if (!isMountedRef.current) {
        return;
      }

      setState((prev) => ({
        ...prev,
        orders: response.data,
        pagination: response.pagination,
        isLoading: false,
        loadedForBranchId: currentBranchId,
        isLiveMode: true,
      }));
    } catch (error) {
      // C4: Discard stale error if request generation has changed
      if (requestGenRef.current !== currentGen || activeContextKeyRef.current !== contextKey || !isMountedRef.current) {
        return;
      }
      if (silent) return; // keep showing the last good list

      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load orders';
      
      setState((prev) => ({
        ...prev,
        orders: [],
        isLoading: false,
        loadedForBranchId: currentBranchId,
        error: message,
      }));
    }
  }, [isLiveMode, activeRestaurant, activeBranch, state.filters, state.pagination.page, state.pagination.pageSize]);

  /**
   * Set filters and reset to page 1
   */
  const setFilters = useCallback((filters: OrderFilters): void => {
    setState((prev) => ({
      ...prev,
      filters,
      pagination: { ...prev.pagination, page: 1 },
    }));
  }, []);

  /**
   * Go to a specific page
   */
  const goToPage = useCallback((page: number): void => {
    setState((prev) => ({
      ...prev,
      pagination: { ...prev.pagination, page },
    }));
  }, []);

  /**
   * Select an order and load full details
   */
  const selectOrder = useCallback(async (orderId: string): Promise<void> => {
    if (!isLiveMode || !activeRestaurant) {
      return;
    }

    const contextKey = `${activeRestaurant.id}:${activeBranch?.id ?? ''}`;
    const detailGeneration = ++detailGenRef.current;
    setState((prev) => ({ ...prev, isLoadingDetails: true, error: null }));

    try {
      const [order, history] = await Promise.all([
        getOrder(activeRestaurant.id, orderId),
        getOrderHistory(activeRestaurant.id, orderId),
      ]);

      if (detailGenRef.current !== detailGeneration || activeContextKeyRef.current !== contextKey) return;

      setState((prev) => ({
        ...prev,
        selectedOrder: order,
        orderHistory: history,
        isLoadingDetails: false,
      }));
    } catch (error) {
      if (detailGenRef.current !== detailGeneration || activeContextKeyRef.current !== contextKey) return;
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load order details';
      
      setState((prev) => ({
        ...prev,
        selectedOrder: null,
        orderHistory: [],
        isLoadingDetails: false,
        error: message,
      }));
    }
  }, [isLiveMode, activeRestaurant, activeBranch?.id]);

  /**
   * Clear selected order
   */
  const clearSelectedOrder = useCallback((): void => {
    detailGenRef.current++;
    setState((prev) => ({
      ...prev,
      selectedOrder: null,
      orderHistory: [],
    }));
  }, []);

  const performOrderAction = useCallback(async (
    orderId: string,
    request: (restaurantId: string, orderId: string) => Promise<OrderDTO>
  ): Promise<boolean> => {
    if (!isLiveMode || !activeRestaurant || state.isActionLoading) return false;
    const contextKey = `${activeRestaurant.id}:${activeBranch?.id ?? ''}`;
    const actionGeneration = ++actionGenRef.current;
    setState((prev) => ({ ...prev, isActionLoading: true, error: null }));
    try {
      const updatedOrder = await request(activeRestaurant.id, orderId);
      if (actionGenRef.current !== actionGeneration || activeContextKeyRef.current !== contextKey) return false;

      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((order) => order.id === orderId
          ? { ...order, status: updatedOrder.status, paymentStatus: updatedOrder.paymentStatus, totalInSmallestUnit: updatedOrder.totalInSmallestUnit, itemCount: updatedOrder.items.length }
          : order),
        selectedOrder: prev.selectedOrder?.id === orderId ? updatedOrder : prev.selectedOrder,
      }));

      // Refresh the list so active filters, totals, and pagination match the API.
      await fetchOrders();
      if (activeContextKeyRef.current !== contextKey || actionGenRef.current !== actionGeneration) return true;

      if (state.selectedOrder?.id === orderId) {
        try {
          const history = await getOrderHistory(activeRestaurant.id, orderId);
          if (activeContextKeyRef.current === contextKey && actionGenRef.current === actionGeneration) {
            setState((prev) => prev.selectedOrder?.id === orderId ? { ...prev, orderHistory: history } : prev);
          }
        } catch {
          // The successful order action remains valid if history refresh fails.
        }
      }
      return true;
    } catch (error) {
      if (actionGenRef.current !== actionGeneration || activeContextKeyRef.current !== contextKey) return false;
      const message = error instanceof ApiError ? error.message : 'Failed to update order';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    } finally {
      if (actionGenRef.current === actionGeneration && activeContextKeyRef.current === contextKey) {
        setState((prev) => ({ ...prev, isActionLoading: false }));
      }
    }
  }, [isLiveMode, activeRestaurant, activeBranch?.id, state.isActionLoading, state.selectedOrder?.id, fetchOrders]);

  /**
   * Accept an order
   */
  const acceptOrder = useCallback(async (orderId: string): Promise<boolean> => {
    return performOrderAction(orderId, apiAcceptOrder);
  }, [performOrderAction]);

  /**
   * Reject an order
   */
  const rejectOrder = useCallback(async (orderId: string, reason?: string): Promise<boolean> => {
    return performOrderAction(orderId, (restaurantId, id) => apiRejectOrder(restaurantId, id, reason));
  }, [performOrderAction]);

  /**
   * Cancel an order
   */
  const cancelOrder = useCallback(async (orderId: string, reason?: string): Promise<boolean> => {
    return performOrderAction(orderId, (restaurantId, id) => apiCancelOrder(restaurantId, id, reason));
  }, [performOrderAction]);

  /**
   * Update order status
   */
  const updateOrderStatus = useCallback(async (
    orderId: string,
    input: UpdateOrderStatusInput
  ): Promise<boolean> => {
    return performOrderAction(orderId, (restaurantId, id) => apiUpdateOrderStatus(restaurantId, id, input));
  }, [performOrderAction]);

  /**
   * Refresh current order list
   */
  const refreshOrders = useCallback(async (): Promise<void> => {
    await fetchOrders();
  }, [fetchOrders]);

  const refreshOrdersSilently = useCallback(async (): Promise<void> => {
    await fetchOrders({ silent: true });
  }, [fetchOrders]);

  /**
   * Clear error state
   */
  const clearError = useCallback((): void => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  /**
   * Clear stale data when branch changes (C4 fix: also invalidates in-flight requests)
   */
  useEffect(() => {
    if (!isLiveMode) {
      // Reset to initial state when not in live mode
      // C4: Invalidate any in-flight requests
      requestGenRef.current++;
      detailGenRef.current++;
      actionGenRef.current++;
      setState((prev) => ({
        ...prev,
        orders: [],
        selectedOrder: null,
        orderHistory: [],
        pagination: { page: 1, pageSize: DEFAULT_PAGE_SIZE, total: 0, totalPages: 0 },
        loadedForBranchId: null,
        isLiveMode: false,
        isLoadingDetails: false,
        isActionLoading: false,
        error: null,
      }));
      return;
    }

    // If branch changed, clear orders and invalidate in-flight requests
    const currentBranchId = activeBranch?.id ?? null;
    if (state.loadedForBranchId !== currentBranchId && state.loadedForBranchId !== null) {
      // C4: Invalidate any in-flight requests for the old branch
      requestGenRef.current++;
      detailGenRef.current++;
      actionGenRef.current++;
      setState((prev) => ({
        ...prev,
        orders: [],
        selectedOrder: null,
        orderHistory: [],
        pagination: { ...prev.pagination, page: 1 },
        loadedForBranchId: null,
        isLoadingDetails: false,
        isActionLoading: false,
        error: null,
      }));
    }
  }, [isLiveMode, activeBranch, state.loadedForBranchId]);

  /**
   * Auto-fetch orders when filters, page, or branch changes (live mode only)
   */
  useEffect(() => {
    if (isLiveMode && activeRestaurant) {
      fetchOrders();
    }
  }, [isLiveMode, activeRestaurant, activeBranch?.id, state.filters, state.pagination.page]);

  const value = useMemo<OrderContextValue>(() => ({
    ...state,
    orders: state.loadedForBranchId === (activeBranch?.id ?? null) ? state.orders : [],
    selectedOrder: state.loadedForBranchId === (activeBranch?.id ?? null) ? state.selectedOrder : null,
    orderHistory: state.loadedForBranchId === (activeBranch?.id ?? null) ? state.orderHistory : [],
    isLoading: state.loadedForBranchId === (activeBranch?.id ?? null) ? state.isLoading : isLiveMode,
    isLiveMode,
    fetchOrders,
    setFilters,
    goToPage,
    selectOrder,
    clearSelectedOrder,
    acceptOrder,
    rejectOrder,
    cancelOrder,
    updateOrderStatus,
    refreshOrders,
    refreshOrdersSilently,
    clearError,
  }), [
    state,
    activeBranch?.id,
    isLiveMode,
    fetchOrders,
    setFilters,
    goToPage,
    selectOrder,
    clearSelectedOrder,
    acceptOrder,
    rejectOrder,
    cancelOrder,
    updateOrderStatus,
    refreshOrders,
    refreshOrdersSilently,
    clearError,
  ]);

  return (
    <OrderContext.Provider value={value}>
      {children}
    </OrderContext.Provider>
  );
}

// ============================================================================
// HOOK
// ============================================================================

export function useOrders() {
  const context = useContext(OrderContext);
  if (!context) {
    throw new Error('useOrders must be used within an OrderProvider');
  }
  return context;
}
