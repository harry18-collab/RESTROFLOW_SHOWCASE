/**
 * TableContext - Milestone 16 Phase 5
 * API-backed table and QR code state management for Admin portal
 * 
 * Key features:
 * - Loads tables from backend for the selected branch
 * - Provides CRUD operations for tables
 * - QR code generation, regeneration, and deactivation
 * - Holds no data when not authenticated (no demo fallback)
 * - Automatically reloads when branch changes
 * - Clears stale data on context switch
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRestaurant } from './RestaurantContext';
import { useAuth } from './AuthContext';
import {
  getTables,
  getTable as apiGetTable,
  createTable as apiCreateTable,
  updateTable as apiUpdateTable,
  deactivateTable as apiDeactivateTable,
  generateQRCode as apiGenerateQRCode,
  regenerateQRCode as apiRegenerateQRCode,
  deactivateQRCode as apiDeactivateQRCode,
  ApiError,
} from '../utils/api';
import type {
  TableListItem,
  TableWithQR,
  CreateTableInput,
  UpdateTableInput,
  QRGenerationResult,
} from '../utils/api';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Unified table type for display in Admin portal
 * Extends backend TableListItem with QR info when fetched
 */
export interface AdminTable {
  id: string;
  label: string;
  capacity: number | null;
  isEnabled: boolean;
  isOccupied: boolean;
  /** QR code info, loaded on demand via getTableWithQR */
  qrCode?: {
    id: string;
    token: string;
    isActive: boolean;
    expiresAt: string | null;
    qrUrl: string;
  } | null;
}

interface TableState {
  /** All tables from backend */
  tables: AdminTable[];
  /** Current branch ID for tables */
  currentBranchId: string | null;
  /** Restaurant whose table data is currently loaded */
  currentRestaurantId: string | null;
  /** Loading state for table data */
  isLoading: boolean;
  /** Error from API calls */
  error: string | null;
  /** True once authenticated with an active branch (data is loaded from the API) */
  isLiveMode: boolean;
}

interface TableContextValue extends TableState {
  /** Refresh table data from backend */
  refreshTables: () => Promise<void>;
  /** Get a single table with QR code info */
  getTableWithQR: (tableId: string) => Promise<TableWithQR | null>;
  /** Create a new table */
  createTable: (input: CreateTableInput) => Promise<AdminTable | null>;
  /** Update a table */
  updateTable: (tableId: string, input: UpdateTableInput) => Promise<AdminTable | null>;
  /** Deactivate (soft delete) a table */
  deactivateTable: (tableId: string) => Promise<boolean>;
  /** Toggle table enabled status */
  toggleTableEnabled: (tableId: string) => Promise<AdminTable | null>;
  /** Generate QR code for a table */
  generateQRCode: (tableId: string, expiresInDays?: number) => Promise<QRGenerationResult | null>;
  /** Regenerate QR code for a table */
  regenerateQRCode: (tableId: string, expiresInDays?: number) => Promise<QRGenerationResult | null>;
  /** Deactivate QR code */
  deactivateQRCode: (qrCodeId: string) => Promise<boolean>;
  /** Clear error state */
  clearError: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Convert backend table list item to admin table format
 */
function toAdminTable(table: TableListItem): AdminTable {
  return {
    id: table.id,
    label: table.label,
    capacity: table.capacity,
    isEnabled: table.isEnabled,
    isOccupied: table.isOccupied,
  };
}

/**
 * Build public QR URL from token
 * Uses the same PUBLIC_URL pattern as the backend
 */
function buildQRUrl(token: string): string {
  // In production, this would use the PUBLIC_URL env var
  // For now, we use window.location.origin to build the URL
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  return `${baseUrl}/qr/${token}`;
}

// ============================================================================
// CONTEXT
// ============================================================================

const TableContext = createContext<TableContextValue | null>(null);

// ============================================================================
// PROVIDER
// ============================================================================

export function TableProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { activeRestaurant, activeBranch } = useRestaurant();
  const requestGenerationRef = useRef(0);
  const activeContextKey = isAuthenticated && activeRestaurant && activeBranch
    ? `${activeRestaurant.id}:${activeBranch.id}`
    : null;
  const activeContextKeyRef = useRef(activeContextKey);
  activeContextKeyRef.current = activeContextKey;
  
  const [state, setState] = useState<TableState>({
    tables: [],
    currentBranchId: null,
    currentRestaurantId: null,
    isLoading: false,
    error: null,
    isLiveMode: false,
  });

  /**
   * Load tables from backend
   */
  const loadTables = useCallback(async (
    restaurantId: string,
    branchId: string
  ): Promise<void> => {
    const requestGeneration = ++requestGenerationRef.current;
    const requestContextKey = `${restaurantId}:${branchId}`;
    setState((prev) => ({
      ...prev,
      tables: prev.currentRestaurantId === restaurantId && prev.currentBranchId === branchId ? prev.tables : [],
      currentRestaurantId: restaurantId,
      currentBranchId: branchId,
      isLoading: true,
      error: null,
      isLiveMode: true,
    }));
    
    try {
      const tablesData = await getTables(restaurantId, branchId);
      if (requestGenerationRef.current !== requestGeneration || activeContextKeyRef.current !== requestContextKey) return;
      
      setState({
        tables: tablesData.map(toAdminTable),
        currentBranchId: branchId,
        currentRestaurantId: restaurantId,
        isLoading: false,
        error: null,
        isLiveMode: true,
      });
    } catch (error) {
      if (requestGenerationRef.current !== requestGeneration || activeContextKeyRef.current !== requestContextKey) return;
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load tables';
      
      setState((prev) => ({
        ...prev,
        tables: [],
        currentBranchId: branchId,
        currentRestaurantId: restaurantId,
        isLoading: false,
        error: message,
        isLiveMode: true,
      }));
    }
  }, []);

  /**
   * Refresh tables
   */
  const refreshTables = useCallback(async (): Promise<void> => {
    if (activeRestaurant && activeBranch) {
      await loadTables(activeRestaurant.id, activeBranch.id);
    }
  }, [activeRestaurant, activeBranch, loadTables]);

  /**
   * Get a single table with QR code info
   */
  const getTableWithQR = useCallback(async (tableId: string): Promise<TableWithQR | null> => {
    if (!activeRestaurant || !activeBranch) return null;
    
    try {
      return await apiGetTable(activeRestaurant.id, activeBranch.id, tableId);
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to get table';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Create a new table
   */
  const createTable = useCallback(async (
    input: CreateTableInput
  ): Promise<AdminTable | null> => {
    if (!activeRestaurant || !activeBranch) return null;
    
    try {
      const created = await apiCreateTable(activeRestaurant.id, activeBranch.id, input);
      
      const newTable: AdminTable = {
        id: created.id,
        label: created.label,
        capacity: created.capacity,
        isEnabled: created.isEnabled,
        isOccupied: created.isOccupied,
      };
      
      // Update local state
      setState((prev) => ({
        ...prev,
        tables: [...prev.tables, newTable],
        error: null,
      }));
      
      return newTable;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to create table';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Update a table
   */
  const updateTableFn = useCallback(async (
    tableId: string,
    input: UpdateTableInput
  ): Promise<AdminTable | null> => {
    if (!activeRestaurant || !activeBranch) return null;
    const requestContextKey = `${activeRestaurant.id}:${activeBranch.id}`;
    
    try {
      const updated = await apiUpdateTable(
        activeRestaurant.id,
        activeBranch.id,
        tableId,
        input
      );
      if (activeContextKeyRef.current !== requestContextKey) return null;
      
      const updatedTable: AdminTable = {
        id: updated.id,
        label: updated.label,
        capacity: updated.capacity,
        isEnabled: updated.isEnabled,
        isOccupied: updated.isOccupied,
      };
      
      // Update local state
      setState((prev) => ({
        ...prev,
        tables: prev.tables.map((t) => t.id === tableId ? updatedTable : t),
        error: null,
      }));
      
      return updatedTable;
    } catch (error) {
      if (activeContextKeyRef.current !== requestContextKey) return null;
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to update table';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Deactivate (soft delete) a table
   */
  const deactivateTableFn = useCallback(async (tableId: string): Promise<boolean> => {
    if (!activeRestaurant || !activeBranch) return false;
    
    try {
      await apiDeactivateTable(activeRestaurant.id, activeBranch.id, tableId);
      
      // Remove from local state
      setState((prev) => ({
        ...prev,
        tables: prev.tables.filter((t) => t.id !== tableId),
        error: null,
      }));
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to deactivate table';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Toggle table enabled status
   */
  const toggleTableEnabled = useCallback(async (tableId: string): Promise<AdminTable | null> => {
    const table = state.tables.find((t) => t.id === tableId);
    if (!table) return null;
    
    return updateTableFn(tableId, { isEnabled: !table.isEnabled });
  }, [state.tables, updateTableFn]);

  /**
   * Generate QR code for a table
   */
  const generateQRCodeFn = useCallback(async (
    tableId: string,
    expiresInDays?: number
  ): Promise<QRGenerationResult | null> => {
    if (!activeRestaurant || !activeBranch) return null;
    
    try {
      const result = await apiGenerateQRCode(activeRestaurant.id, activeBranch.id, {
        tableId,
        expiresInDays: expiresInDays ?? null,
      });
      
      // Update local table with QR info
      setState((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.id === tableId
            ? {
                ...t,
                qrCode: {
                  id: result.qrCode.id,
                  token: result.qrCode.token,
                  isActive: result.qrCode.isActive,
                  expiresAt: result.qrCode.expiresAt,
                  qrUrl: result.qrUrl,
                },
              }
            : t
        ),
        error: null,
      }));
      
      return result;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to generate QR code';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Regenerate QR code for a table
   */
  const regenerateQRCodeFn = useCallback(async (
    tableId: string,
    expiresInDays?: number
  ): Promise<QRGenerationResult | null> => {
    if (!activeRestaurant || !activeBranch) return null;
    
    try {
      const result = await apiRegenerateQRCode(
        activeRestaurant.id,
        activeBranch.id,
        tableId,
        expiresInDays ? { expiresInDays } : undefined
      );
      
      // Update local table with new QR info
      setState((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.id === tableId
            ? {
                ...t,
                qrCode: {
                  id: result.qrCode.id,
                  token: result.qrCode.token,
                  isActive: result.qrCode.isActive,
                  expiresAt: result.qrCode.expiresAt,
                  qrUrl: result.qrUrl,
                },
              }
            : t
        ),
        error: null,
      }));
      
      return result;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to regenerate QR code';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Deactivate a QR code
   */
  const deactivateQRCodeFn = useCallback(async (qrCodeId: string): Promise<boolean> => {
    if (!activeRestaurant || !activeBranch) return false;
    
    try {
      await apiDeactivateQRCode(
        activeRestaurant.id,
        activeBranch.id,
        qrCodeId
      );
      
      // Update local table QR status
      setState((prev) => ({
        ...prev,
        tables: prev.tables.map((t) =>
          t.qrCode?.id === qrCodeId
            ? { ...t, qrCode: { ...t.qrCode!, isActive: false } }
            : t
        ),
        error: null,
      }));
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to deactivate QR code';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Clear error state
   */
  const clearError = useCallback((): void => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  /**
   * Load tables when branch changes
   */
  useEffect(() => {
    if (!isAuthenticated || !activeRestaurant || !activeBranch) {
      requestGenerationRef.current += 1;
      // Reset to empty state when signed out or no branch is selected
      setState({
        tables: [],
        currentBranchId: null,
        currentRestaurantId: null,
        isLoading: false,
        error: null,
        isLiveMode: false,
      });
      return;
    }

    // Restaurant or branch changed - load tables for the active context.
    if (state.currentRestaurantId !== activeRestaurant.id || state.currentBranchId !== activeBranch.id) {
      loadTables(activeRestaurant.id, activeBranch.id);
    }
  }, [isAuthenticated, activeRestaurant?.id, activeBranch?.id, state.currentRestaurantId, state.currentBranchId, loadTables]);

  const value = useMemo<TableContextValue>(() => ({
    tables: state.tables,
    currentBranchId: state.currentBranchId,
    currentRestaurantId: state.currentRestaurantId,
    isLoading: state.isLoading,
    error: state.error,
    isLiveMode: state.isLiveMode,
    refreshTables,
    getTableWithQR,
    createTable,
    updateTable: updateTableFn,
    deactivateTable: deactivateTableFn,
    toggleTableEnabled,
    generateQRCode: generateQRCodeFn,
    regenerateQRCode: regenerateQRCodeFn,
    deactivateQRCode: deactivateQRCodeFn,
    clearError,
  }), [
    state.tables,
    state.currentBranchId,
    state.currentRestaurantId,
    state.isLoading,
    state.error,
    state.isLiveMode,
    refreshTables,
    getTableWithQR,
    createTable,
    updateTableFn,
    deactivateTableFn,
    toggleTableEnabled,
    generateQRCodeFn,
    regenerateQRCodeFn,
    deactivateQRCodeFn,
    clearError,
  ]);

  return (
    <TableContext.Provider value={value}>
      {children}
    </TableContext.Provider>
  );
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Hook to access table context
 */
export function useTable(): TableContextValue {
  const context = useContext(TableContext);
  if (!context) {
    throw new Error('useTable must be used within a TableProvider');
  }
  return context;
}

/**
 * Hook to check if tables are in live mode
 */
export function useIsTableLiveMode(): boolean {
  const { isLiveMode } = useTable();
  return isLiveMode;
}

/**
 * Hook to get enabled tables only
 */
export function useEnabledTables(): AdminTable[] {
  const { tables } = useTable();
  return useMemo(() => tables.filter((t) => t.isEnabled), [tables]);
}

/**
 * Export QR URL builder for external use
 */
export { buildQRUrl };
