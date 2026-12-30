/**
 * RestaurantContext - Milestone 16 Phase 3
 * API-backed restaurant and branch state management for Admin portal
 * 
 * Key features:
 * - Loads authorized restaurants from backend
 * - Manages active restaurant and branch selection
 * - Enforces backend authorization (never trusts frontend IDs)
 * - Handles loading, error, and empty states
 * - Preserves selection in sessionStorage for page refresh
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useAuth } from './AuthContext';
import {
  getRestaurants,
  getRestaurant,
  getBranches,
  ApiError,
} from '../utils/api';
import type {
  RestaurantListItem,
  RestaurantDTO,
  BranchListItem,
} from '../utils/api';

// ============================================================================
// TYPES
// ============================================================================

interface RestaurantState {
  /** List of authorized restaurants from backend */
  restaurants: RestaurantListItem[];
  /** Currently selected restaurant (full details) */
  activeRestaurant: RestaurantDTO | null;
  /** Branches for the active restaurant */
  branches: BranchListItem[];
  /** Currently selected branch */
  activeBranch: BranchListItem | null;
  /** Loading state for restaurants */
  isLoadingRestaurants: boolean;
  /** Loading state for branches */
  isLoadingBranches: boolean;
  /** Error from API calls */
  error: string | null;
}

interface RestaurantContextValue extends RestaurantState {
  /** Select a restaurant (loads full details and branches) */
  selectRestaurant: (restaurantId: string) => Promise<void>;
  /** Select a branch within the current restaurant */
  selectBranch: (branchId: string) => void;
  /** Refresh restaurant list from backend */
  refreshRestaurants: () => Promise<void>;
  /** Refresh branches for current restaurant */
  refreshBranches: () => Promise<void>;
  /** Clear error state */
  clearError: () => void;
}

// ============================================================================
// STORAGE
// ============================================================================

const STORAGE_KEY = 'restroflow-active-context';

interface StoredSelection {
  restaurantId: string | null;
  branchId: string | null;
}

function loadStoredSelection(): StoredSelection {
  try {
    const stored = sessionStorage.getItem(STORAGE_KEY);
    if (stored) {
      return JSON.parse(stored) as StoredSelection;
    }
  } catch {
    // Ignore parse errors
  }
  return { restaurantId: null, branchId: null };
}

function saveSelection(restaurantId: string | null, branchId: string | null): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ restaurantId, branchId }));
  } catch {
    // Ignore storage errors
  }
}

// ============================================================================
// CONTEXT
// ============================================================================

const RestaurantContext = createContext<RestaurantContextValue | null>(null);

// ============================================================================
// PROVIDER
// ============================================================================

export function RestaurantProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, user } = useAuth();
  
  const [state, setState] = useState<RestaurantState>({
    restaurants: [],
    activeRestaurant: null,
    branches: [],
    activeBranch: null,
    isLoadingRestaurants: false,
    isLoadingBranches: false,
    error: null,
  });

  /**
   * Load restaurants from backend
   */
  const loadRestaurants = useCallback(async (): Promise<RestaurantListItem[]> => {
    setState((prev) => ({ ...prev, isLoadingRestaurants: true, error: null }));
    
    try {
      const restaurants = await getRestaurants();
      setState((prev) => ({
        ...prev,
        restaurants,
        isLoadingRestaurants: false,
      }));
      return restaurants;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load restaurants';
      
      setState((prev) => ({
        ...prev,
        restaurants: [],
        isLoadingRestaurants: false,
        error: message,
      }));
      return [];
    }
  }, []);

  /**
   * Load branches for a restaurant
   */
  const loadBranches = useCallback(async (restaurantId: string): Promise<BranchListItem[]> => {
    setState((prev) => ({ ...prev, isLoadingBranches: true }));
    
    try {
      const branches = await getBranches(restaurantId);
      setState((prev) => ({
        ...prev,
        branches,
        isLoadingBranches: false,
      }));
      return branches;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load branches';
      
      setState((prev) => ({
        ...prev,
        branches: [],
        isLoadingBranches: false,
        error: message,
      }));
      return [];
    }
  }, []);

  /**
   * Select a restaurant (loads full details and branches)
   */
  const selectRestaurant = useCallback(async (restaurantId: string): Promise<void> => {
    // Verify restaurant is in authorized list
    const isAuthorized = state.restaurants.some((r) => r.id === restaurantId);
    if (!isAuthorized && state.restaurants.length > 0) {
      setState((prev) => ({
        ...prev,
        error: 'Restaurant not found or access denied',
      }));
      return;
    }

    setState((prev) => ({
      ...prev,
      isLoadingRestaurants: true,
      isLoadingBranches: true,
      error: null,
    }));

    try {
      // Load full restaurant details and branches in parallel
      const [restaurantDetails, branches] = await Promise.all([
        getRestaurant(restaurantId),
        getBranches(restaurantId),
      ]);

      // Auto-select first active branch, or first branch if none active
      const activeBranch = branches.find((b) => b.isActive) ?? branches[0] ?? null;

      setState((prev) => ({
        ...prev,
        activeRestaurant: restaurantDetails,
        branches,
        activeBranch,
        isLoadingRestaurants: false,
        isLoadingBranches: false,
      }));

      // Persist selection
      saveSelection(restaurantId, activeBranch?.id ?? null);
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load restaurant details';
      
      setState((prev) => ({
        ...prev,
        activeRestaurant: null,
        branches: [],
        activeBranch: null,
        isLoadingRestaurants: false,
        isLoadingBranches: false,
        error: message,
      }));
    }
  }, [state.restaurants]);

  /**
   * Select a branch within the current restaurant
   */
  const selectBranch = useCallback((branchId: string): void => {
    const branch = state.branches.find((b) => b.id === branchId);
    if (!branch) {
      setState((prev) => ({
        ...prev,
        error: 'Branch not found',
      }));
      return;
    }

    setState((prev) => ({
      ...prev,
      activeBranch: branch,
      error: null,
    }));

    // Persist selection
    saveSelection(state.activeRestaurant?.id ?? null, branchId);
  }, [state.branches, state.activeRestaurant]);

  /**
   * Refresh restaurants from backend
   */
  const refreshRestaurants = useCallback(async (): Promise<void> => {
    await loadRestaurants();
  }, [loadRestaurants]);

  /**
   * Refresh branches for current restaurant
   */
  const refreshBranches = useCallback(async (): Promise<void> => {
    if (state.activeRestaurant) {
      await loadBranches(state.activeRestaurant.id);
    }
  }, [state.activeRestaurant, loadBranches]);

  /**
   * Clear error state
   */
  const clearError = useCallback((): void => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  /**
   * Initial load when user authenticates
   */
  useEffect(() => {
    if (!isAuthenticated || !user) {
      // Clear state when logged out
      setState({
        restaurants: [],
        activeRestaurant: null,
        branches: [],
        activeBranch: null,
        isLoadingRestaurants: false,
        isLoadingBranches: false,
        error: null,
      });
      return;
    }

    // Load restaurants and restore selection
    const initializeRestaurants = async () => {
      const restaurants = await loadRestaurants();
      
      if (restaurants.length === 0) {
        return; // No restaurants available
      }

      // Try to restore previous selection
      const stored = loadStoredSelection();
      let targetRestaurantId = stored.restaurantId;

      // Validate stored restaurant ID against authorized list
      if (targetRestaurantId && !restaurants.some((r) => r.id === targetRestaurantId)) {
        targetRestaurantId = null;
      }

      // Fall back to first restaurant if no valid selection
      if (!targetRestaurantId) {
        targetRestaurantId = restaurants[0].id;
      }

      // Load restaurant details and branches
      try {
        const [restaurantDetails, branches] = await Promise.all([
          getRestaurant(targetRestaurantId),
          getBranches(targetRestaurantId),
        ]);

        // Try to restore branch selection
        let targetBranch: BranchListItem | null = null;
        if (stored.branchId && branches.some((b) => b.id === stored.branchId)) {
          targetBranch = branches.find((b) => b.id === stored.branchId) ?? null;
        }
        
        // Fall back to first active branch
        if (!targetBranch) {
          targetBranch = branches.find((b) => b.isActive) ?? branches[0] ?? null;
        }

        setState((prev) => ({
          ...prev,
          activeRestaurant: restaurantDetails,
          branches,
          activeBranch: targetBranch,
          isLoadingBranches: false,
        }));

        // Update persisted selection
        saveSelection(targetRestaurantId, targetBranch?.id ?? null);
      } catch (error) {
        const message = error instanceof ApiError
          ? error.message
          : 'Failed to load restaurant details';
        
        setState((prev) => ({
          ...prev,
          error: message,
          isLoadingBranches: false,
        }));
      }
    };

    initializeRestaurants();
  }, [isAuthenticated, user, loadRestaurants]);

  const value = useMemo<RestaurantContextValue>(() => ({
    ...state,
    selectRestaurant,
    selectBranch,
    refreshRestaurants,
    refreshBranches,
    clearError,
  }), [state, selectRestaurant, selectBranch, refreshRestaurants, refreshBranches, clearError]);

  return (
    <RestaurantContext.Provider value={value}>
      {children}
    </RestaurantContext.Provider>
  );
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Hook to access restaurant context
 */
export function useRestaurant(): RestaurantContextValue {
  const context = useContext(RestaurantContext);
  if (!context) {
    throw new Error('useRestaurant must be used within a RestaurantProvider');
  }
  return context;
}

/**
 * Hook to get active restaurant name (for display)
 */
export function useActiveRestaurantName(): string {
  const { activeRestaurant, isLoadingRestaurants } = useRestaurant();
  
  if (isLoadingRestaurants) return 'Loading...';
  if (!activeRestaurant) return 'No restaurant selected';
  return activeRestaurant.name;
}

/**
 * Hook to get active branch name (for display)
 */
export function useActiveBranchName(): string {
  const { activeBranch, isLoadingBranches } = useRestaurant();
  
  if (isLoadingBranches) return 'Loading...';
  if (!activeBranch) return 'No branch selected';
  return activeBranch.name;
}

/**
 * Hook to check if user has access to multiple restaurants
 */
export function useHasMultipleRestaurants(): boolean {
  const { restaurants } = useRestaurant();
  return restaurants.length > 1;
}

/**
 * Hook to check if restaurant has multiple branches
 */
export function useHasMultipleBranches(): boolean {
  const { branches } = useRestaurant();
  return branches.length > 1;
}
