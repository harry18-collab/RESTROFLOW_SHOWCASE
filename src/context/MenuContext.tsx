/**
 * MenuContext - Milestone 16 Phase 4
 * API-backed menu state management for Admin portal
 * 
 * Key features:
 * - Loads categories and menu items from backend
 * - Provides CRUD operations for authenticated admin users
 * - Branch-specific availability management
 * - Holds no data when not authenticated (no demo fallback)
 * - Automatically reloads when restaurant or branch changes
 * - Clears stale data on context switch
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRestaurant } from './RestaurantContext';
import { useAuth } from './AuthContext';
import {
  getCategories,
  getMenuItems,
  getBranchAvailability,
  setItemAvailability as apiSetItemAvailability,
  createCategory as apiCreateCategory,
  updateCategory as apiUpdateCategory,
  deleteCategory as apiDeleteCategory,
  createMenuItem as apiCreateMenuItem,
  updateMenuItem as apiUpdateMenuItem,
  deleteMenuItem as apiDeleteMenuItem,
  activateMenuItem as apiActivateMenuItem,
  deactivateMenuItem as apiDeactivateMenuItem,
  getModifierGroups as apiGetModifierGroups,
  getModifierGroup as apiGetModifierGroup,
  createModifierGroup as apiCreateModifierGroup,
  updateModifierGroup as apiUpdateModifierGroup,
  deleteModifierGroup as apiDeleteModifierGroup,
  createModifierOption as apiCreateModifierOption,
  updateModifierOption as apiUpdateModifierOption,
  deleteModifierOption as apiDeleteModifierOption,
  getMenuItemModifiers as apiGetMenuItemModifiers,
  attachModifierToItem as apiAttachModifierToItem,
  detachModifierFromItem as apiDetachModifierFromItem,
  ApiError,
} from '../utils/api';
import type {
  CategoryListItem,
  MenuItemListItem,
  CreateCategoryInput,
  UpdateCategoryInput,
  CreateMenuItemInput,
  UpdateMenuItemInput,
  FoodType,
  ModifierGroupListItem,
  ModifierGroupDTO,
  ModifierOptionDTO,
  CreateModifierGroupInput,
  UpdateModifierGroupInput,
  CreateModifierOptionInput,
  UpdateModifierOptionInput,
} from '../utils/api';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Unified menu item type for display
 * Bridges backend MenuItemListItem with frontend needs
 */
export interface AdminMenuItem {
  id: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string;
  priceInSmallestUnit: number;
  /** Price in display units (e.g., rupees instead of paise) */
  price: number;
  imageUrl: string | null;
  foodType: 'veg' | 'non-veg';
  isActive: boolean;
  isPopular: boolean;
  /** Branch-specific availability for ordering */
  available: boolean;
}

/**
 * Unified category type for display
 */
export interface AdminCategory {
  id: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  itemCount: number;
}

interface MenuState {
  /** All categories from backend */
  categories: AdminCategory[];
  /** All menu items from backend */
  items: AdminMenuItem[];
  /** All modifier groups from backend */
  modifierGroups: ModifierGroupListItem[];
  /** Branch availability data (keyed by item ID) */
  availability: Map<string, boolean>;
  /** Current branch ID for availability */
  currentBranchId: string | null;
  currentRestaurantId: string | null;
  /** Loading state for menu data */
  isLoading: boolean;
  /** Loading state for availability data */
  isLoadingAvailability: boolean;
  /** Loading state for modifier groups */
  isLoadingModifiers: boolean;
  /** Error from API calls (loading or a failed action) */
  error: string | null;
  /** Set only when the menu itself failed to load (not for failed actions) */
  loadError: string | null;
  /** True once authenticated with an active restaurant (data is loaded from the API) */
  isLiveMode: boolean;
}

interface MenuContextValue extends Omit<MenuState, 'availability'> {
  /** Refresh menu data from backend */
  refreshMenu: () => Promise<void>;
  /** Refresh availability for current branch */
  refreshAvailability: () => Promise<void>;
  /** Refresh modifier groups */
  refreshModifierGroups: () => Promise<void>;
  /** Create a new category. Throws ApiError on failure so the editor can show it. */
  createCategory: (input: CreateCategoryInput) => Promise<AdminCategory>;
  /** Update a category. Throws ApiError on failure so the editor can show it. */
  updateCategory: (categoryId: string, input: UpdateCategoryInput) => Promise<AdminCategory>;
  /** Delete a category */
  deleteCategory: (categoryId: string) => Promise<boolean>;
  /** Create a new menu item. Throws ApiError on failure so the editor can show it. */
  createItem: (input: CreateMenuItemInput) => Promise<AdminMenuItem>;
  /** Update a menu item. Throws ApiError on failure so the editor can show it. */
  updateItem: (itemId: string, input: UpdateMenuItemInput) => Promise<AdminMenuItem>;
  /** Delete a menu item */
  deleteItem: (itemId: string) => Promise<boolean>;
  /** Activate a menu item */
  activateItem: (itemId: string) => Promise<AdminMenuItem | null>;
  /** Deactivate a menu item */
  deactivateItem: (itemId: string) => Promise<AdminMenuItem | null>;
  /** Set availability for a menu item at the current branch */
  setItemAvailability: (itemId: string, isAvailable: boolean) => Promise<boolean>;
  /** Get a single modifier group with options */
  getModifierGroup: (groupId: string) => Promise<ModifierGroupDTO | null>;
  /** Create a modifier group */
  createModifierGroup: (input: CreateModifierGroupInput) => Promise<ModifierGroupDTO | null>;
  /** Update a modifier group */
  updateModifierGroup: (groupId: string, input: UpdateModifierGroupInput) => Promise<ModifierGroupDTO | null>;
  /** Delete a modifier group */
  deleteModifierGroup: (groupId: string) => Promise<boolean>;
  /** Create a modifier option */
  createModifierOption: (groupId: string, input: CreateModifierOptionInput) => Promise<ModifierOptionDTO | null>;
  /** Update a modifier option */
  updateModifierOption: (groupId: string, optionId: string, input: UpdateModifierOptionInput) => Promise<ModifierOptionDTO | null>;
  /** Delete a modifier option */
  deleteModifierOption: (groupId: string, optionId: string) => Promise<boolean>;
  /** Get modifier groups assigned to a menu item */
  getItemModifiers: (itemId: string) => Promise<ModifierGroupDTO[]>;
  /** Attach a modifier group to a menu item */
  attachModifierToItem: (itemId: string, groupId: string) => Promise<ModifierGroupDTO[] | null>;
  /** Detach a modifier group from a menu item */
  detachModifierFromItem: (itemId: string, groupId: string) => Promise<boolean>;
  /** Clear error state */
  clearError: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

/** Thrown by editing actions when no restaurant is loaded yet. */
function noRestaurantError(): ApiError {
  return new ApiError('Your restaurant is still loading. Please try again in a moment.', 0);
}

/**
 * Convert backend FoodType to frontend format
 */
function mapFoodType(backendType: FoodType): 'veg' | 'non-veg' {
  return backendType === 'VEG' || backendType === 'VEGAN' ? 'veg' : 'non-veg';
}

/**
 * Convert frontend food type to backend FoodType
 */
function toBackendFoodType(frontendType: 'veg' | 'non-veg'): FoodType {
  return frontendType === 'veg' ? 'VEG' : 'NON_VEG';
}

/**
 * Convert backend category to frontend format
 */
function toAdminCategory(cat: CategoryListItem): AdminCategory {
  return {
    id: cat.id,
    name: cat.name,
    description: null, // List item doesn't include description
    sortOrder: cat.sortOrder,
    isActive: cat.isActive,
    itemCount: cat.itemCount ?? 0,
  };
}

/**
 * Convert backend menu item to frontend format
 * @param item - Backend item
 * @param availabilityMap - Map of item ID to availability status
 */
function toAdminMenuItem(item: MenuItemListItem, availabilityMap: Map<string, boolean>): AdminMenuItem {
  // Get availability from map, default to true if not set (backend behavior)
  const isAvailable = availabilityMap.get(item.id) ?? true;
  
  return {
    id: item.id,
    categoryId: item.categoryId,
    categoryName: item.categoryName,
    name: item.name,
    // Needed so Edit dish does not blank an existing description on save.
    description: item.description ?? '',
    priceInSmallestUnit: item.priceInSmallestUnit,
    price: item.priceInSmallestUnit / 100,
    imageUrl: item.imageUrl,
    foodType: mapFoodType(item.foodType),
    isActive: item.isActive,
    isPopular: item.isPopular,
    available: isAvailable && item.isActive, // Available only if both set and active
  };
}

// ============================================================================
// CONTEXT
// ============================================================================

const MenuContext = createContext<MenuContextValue | null>(null);

// ============================================================================
// PROVIDER
// ============================================================================

export function MenuProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const { activeRestaurant, activeBranch } = useRestaurant();
  const loadGenerationRef = useRef(0);
  const activeContextKey = isAuthenticated && activeRestaurant
    ? `${activeRestaurant.id}:${activeBranch?.id ?? ''}`
    : null;
  const activeContextKeyRef = useRef(activeContextKey);
  activeContextKeyRef.current = activeContextKey;
  
  const [state, setState] = useState<MenuState>({
    categories: [],
    items: [],
    modifierGroups: [],
    availability: new Map(),
    currentBranchId: null,
    currentRestaurantId: null,
    isLoading: false,
    isLoadingAvailability: false,
    isLoadingModifiers: false,
    error: null,
    loadError: null,
    isLiveMode: false,
  });

  /**
   * Load availability data for a branch
   */
  const loadAvailability = useCallback(async (
    restaurantId: string,
    branchId: string
  ): Promise<Map<string, boolean>> => {
    try {
      const availabilityData = await getBranchAvailability(restaurantId, branchId);
      const availabilityMap = new Map<string, boolean>();
      
      for (const item of availabilityData) {
        availabilityMap.set(item.menuItemId, item.isAvailable);
      }
      
      return availabilityMap;
    } catch (error) {
      // Fail closed: ordering must not be enabled when branch availability is unknown.
      throw error;
    }
  }, []);

  /**
   * Load menu data from backend
   */
  const loadMenu = useCallback(async (
    restaurantId: string,
    branchId: string | null
  ): Promise<void> => {
    const loadGeneration = ++loadGenerationRef.current;
    const loadContextKey = `${restaurantId}:${branchId ?? ''}`;
    setState((prev) => ({ ...prev, isLoading: true, error: null }));
    
    try {
      // Load categories, items, and modifier groups in parallel
      const [categoriesData, itemsData, modifierGroupsData] = await Promise.all([
        getCategories(restaurantId),
        getMenuItems(restaurantId),
        apiGetModifierGroups(restaurantId),
      ]);

      // Load availability if we have a branch
      let availabilityMap = new Map<string, boolean>();
      if (branchId) {
        setState((prev) => ({ ...prev, isLoadingAvailability: true }));
        availabilityMap = await loadAvailability(restaurantId, branchId);
      }

      if (loadGenerationRef.current !== loadGeneration || activeContextKeyRef.current !== loadContextKey) return;

      setState({
        categories: categoriesData.map(toAdminCategory),
        items: itemsData.map((item) => toAdminMenuItem(item, availabilityMap)),
        modifierGroups: modifierGroupsData,
        availability: availabilityMap,
        currentBranchId: branchId,
        currentRestaurantId: restaurantId,
        isLoading: false,
        isLoadingAvailability: false,
        isLoadingModifiers: false,
        error: null,
        loadError: null,
        isLiveMode: true,
      });
    } catch (error) {
      if (loadGenerationRef.current !== loadGeneration || activeContextKeyRef.current !== loadContextKey) return;
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to load menu data';
      
      setState((prev) => ({
        ...prev,
        categories: [],
        items: [],
        modifierGroups: [],
        availability: new Map(),
        currentBranchId: branchId,
        currentRestaurantId: restaurantId,
        isLoading: false,
        isLoadingAvailability: false,
        isLoadingModifiers: false,
        error: message,
        loadError: message,
        isLiveMode: true,
      }));
    }
  }, [loadAvailability]);

  /**
   * Refresh menu data
   */
  const refreshMenu = useCallback(async (): Promise<void> => {
    if (activeRestaurant) {
      await loadMenu(activeRestaurant.id, activeBranch?.id ?? null);
    }
  }, [activeRestaurant, activeBranch, loadMenu]);

  /**
   * Refresh availability for current branch
   */
  const refreshAvailability = useCallback(async (): Promise<void> => {
    if (!activeRestaurant || !activeBranch) return;
    const requestContextKey = `${activeRestaurant.id}:${activeBranch.id}`;
    
    setState((prev) => ({ ...prev, isLoadingAvailability: true }));
    
    try {
      const availabilityMap = await loadAvailability(activeRestaurant.id, activeBranch.id);
      if (activeContextKeyRef.current !== requestContextKey) return;
      
      // Update items with new availability
      setState((prev) => ({
        ...prev,
        availability: availabilityMap,
        items: prev.items.map((item) => ({
          ...item,
          available: (availabilityMap.get(item.id) ?? true) && item.isActive,
        })),
        isLoadingAvailability: false,
        error: null,
      }));
    } catch (error) {
      if (activeContextKeyRef.current !== requestContextKey) return;
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to refresh availability';
      
      setState((prev) => ({
        ...prev,
        availability: new Map(),
        items: prev.items.map((item) => ({ ...item, available: false })),
        isLoadingAvailability: false,
        error: message,
        isLiveMode: true,
      }));
    }
  }, [activeRestaurant, activeBranch, loadAvailability]);

  /**
   * Set availability for a menu item at the current branch
   */
  const setItemAvailability = useCallback(async (
    itemId: string,
    isAvailable: boolean
  ): Promise<boolean> => {
    if (!activeRestaurant || !activeBranch) return false;
    
    try {
      await apiSetItemAvailability(
        activeRestaurant.id,
        activeBranch.id,
        itemId,
        isAvailable
      );
      
      // Update local state
      setState((prev) => {
        const newAvailability = new Map(prev.availability);
        newAvailability.set(itemId, isAvailable);
        
        return {
          ...prev,
          availability: newAvailability,
          items: prev.items.map((item) =>
            item.id === itemId
              ? { ...item, available: isAvailable && item.isActive }
              : item
          ),
          error: null,
        };
      });
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to update availability';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant, activeBranch]);

  /**
   * Create a new category
   */
  const createCategory = useCallback(async (
    input: CreateCategoryInput
  ): Promise<AdminCategory> => {
    if (!activeRestaurant) throw noRestaurantError();

    // Errors propagate to the caller (the editor shows them inline).
    const created = await apiCreateCategory(activeRestaurant.id, input);

    const newCategory: AdminCategory = {
      id: created.id,
      name: created.name,
      description: created.description,
      sortOrder: created.sortOrder,
      isActive: created.isActive,
      itemCount: 0,
    };

    setState((prev) => ({
      ...prev,
      categories: [...prev.categories, newCategory].sort((a, b) => a.sortOrder - b.sortOrder),
    }));

    return newCategory;
  }, [activeRestaurant]);

  /**
   * Update a category
   */
  const updateCategory = useCallback(async (
    categoryId: string,
    input: UpdateCategoryInput
  ): Promise<AdminCategory> => {
    if (!activeRestaurant) throw noRestaurantError();

    // Errors propagate to the caller (the editor shows them inline).
    const updated = await apiUpdateCategory(activeRestaurant.id, categoryId, input);

    setState((prev) => ({
      ...prev,
      categories: prev.categories.map((cat) =>
        cat.id === categoryId
          ? { ...cat, name: updated.name, description: updated.description, sortOrder: updated.sortOrder, isActive: updated.isActive }
          : cat
      ).sort((a, b) => a.sortOrder - b.sortOrder),
      // Also update category name on items
      items: prev.items.map((item) =>
        item.categoryId === categoryId
          ? { ...item, categoryName: updated.name }
          : item
      ),
    }));

    return {
      id: updated.id,
      name: updated.name,
      description: updated.description,
      sortOrder: updated.sortOrder,
      isActive: updated.isActive,
      itemCount: state.categories.find((c) => c.id === categoryId)?.itemCount ?? 0,
    };
  }, [activeRestaurant, state.categories]);

  /**
   * Delete a category
   */
  const deleteCategory = useCallback(async (categoryId: string): Promise<boolean> => {
    if (!activeRestaurant) return false;
    
    try {
      await apiDeleteCategory(activeRestaurant.id, categoryId);
      
      // Update local state - mark as inactive (backend deactivates, doesn't delete)
      setState((prev) => ({
        ...prev,
        categories: prev.categories.map((cat) =>
          cat.id === categoryId ? { ...cat, isActive: false } : cat
        ),
        error: null,
      }));
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to delete category';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant]);

  /**
   * Create a new menu item
   */
  const createItem = useCallback(async (
    input: CreateMenuItemInput
  ): Promise<AdminMenuItem> => {
    if (!activeRestaurant) throw noRestaurantError();

    // Errors propagate to the caller so the editor stays open and shows them.
    {
      const created = await apiCreateMenuItem(activeRestaurant.id, input);

      // Prefer the server's category name: the category may have been created
      // moments ago in the same flow and not be in this closure's state yet.
      const categoryName = created.category?.name
        ?? state.categories.find((c) => c.id === created.categoryId)?.name
        ?? '';

      const newItem: AdminMenuItem = {
        id: created.id,
        categoryId: created.categoryId,
        categoryName,
        name: created.name,
        description: created.description ?? '',
        priceInSmallestUnit: created.priceInSmallestUnit,
        price: created.priceInSmallestUnit / 100,
        imageUrl: created.imageUrl,
        foodType: mapFoodType(created.foodType),
        isActive: created.isActive,
        isPopular: created.isPopular,
        available: created.isActive, // New items default to available
      };
      
      // Update local state
      setState((prev) => ({
        ...prev,
        items: [...prev.items, newItem],
        categories: prev.categories.map((cat) =>
          cat.id === created.categoryId
            ? { ...cat, itemCount: cat.itemCount + 1 }
            : cat
        ),
      }));

      return newItem;
    }
  }, [activeRestaurant, state.categories]);

  /**
   * Update a menu item
   */
  const updateItem = useCallback(async (
    itemId: string,
    input: UpdateMenuItemInput
  ): Promise<AdminMenuItem> => {
    if (!activeRestaurant) throw noRestaurantError();

    // Errors propagate to the caller so the editor stays open and shows them.
    {
      const updated = await apiUpdateMenuItem(activeRestaurant.id, itemId, input);

      const categoryName = updated.category?.name
        ?? state.categories.find((c) => c.id === updated.categoryId)?.name
        ?? '';
      const oldItem = state.items.find((i) => i.id === itemId);
      const oldCategoryId = oldItem?.categoryId;
      const currentAvailability = state.availability.get(itemId) ?? true;
      
      const updatedItem: AdminMenuItem = {
        id: updated.id,
        categoryId: updated.categoryId,
        categoryName,
        name: updated.name,
        description: updated.description ?? '',
        priceInSmallestUnit: updated.priceInSmallestUnit,
        price: updated.priceInSmallestUnit / 100,
        imageUrl: updated.imageUrl,
        foodType: mapFoodType(updated.foodType),
        isActive: updated.isActive,
        isPopular: updated.isPopular,
        available: currentAvailability && updated.isActive,
      };
      
      // Update local state
      setState((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === itemId ? updatedItem : item
        ),
        // Update category item counts if category changed
        categories: oldCategoryId && oldCategoryId !== updated.categoryId
          ? prev.categories.map((cat) => {
              if (cat.id === oldCategoryId) {
                return { ...cat, itemCount: Math.max(0, cat.itemCount - 1) };
              }
              if (cat.id === updated.categoryId) {
                return { ...cat, itemCount: cat.itemCount + 1 };
              }
              return cat;
            })
          : prev.categories,
      }));

      return updatedItem;
    }
  }, [activeRestaurant, state.categories, state.items, state.availability]);

  /**
   * Delete a menu item
   */
  const deleteItem = useCallback(async (itemId: string): Promise<boolean> => {
    if (!activeRestaurant) return false;
    
    const item = state.items.find((i) => i.id === itemId);
    if (!item) return false;
    
    try {
      await apiDeleteMenuItem(activeRestaurant.id, itemId);
      
      // Update local state - remove item
      setState((prev) => ({
        ...prev,
        items: prev.items.filter((i) => i.id !== itemId),
        categories: prev.categories.map((cat) =>
          cat.id === item.categoryId
            ? { ...cat, itemCount: Math.max(0, cat.itemCount - 1) }
            : cat
        ),
        error: null,
      }));
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to delete menu item';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant, state.items]);

  /**
   * Activate a menu item
   */
  const activateItem = useCallback(async (itemId: string): Promise<AdminMenuItem | null> => {
    if (!activeRestaurant) return null;
    
    try {
      const updated = await apiActivateMenuItem(activeRestaurant.id, itemId);
      
      const categoryName = state.categories.find((c) => c.id === updated.categoryId)?.name ?? '';
      const currentAvailability = state.availability.get(itemId) ?? true;
      
      const updatedItem: AdminMenuItem = {
        id: updated.id,
        categoryId: updated.categoryId,
        categoryName,
        name: updated.name,
        description: updated.description ?? '',
        priceInSmallestUnit: updated.priceInSmallestUnit,
        price: updated.priceInSmallestUnit / 100,
        imageUrl: updated.imageUrl,
        foodType: mapFoodType(updated.foodType),
        isActive: true,
        isPopular: updated.isPopular,
        available: currentAvailability, // Respects branch availability
      };
      
      setState((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === itemId ? updatedItem : item
        ),
        error: null,
      }));
      
      return updatedItem;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to activate menu item';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, state.categories, state.availability]);

  /**
   * Deactivate a menu item
   */
  const deactivateItem = useCallback(async (itemId: string): Promise<AdminMenuItem | null> => {
    if (!activeRestaurant) return null;
    
    try {
      const updated = await apiDeactivateMenuItem(activeRestaurant.id, itemId);
      
      const categoryName = state.categories.find((c) => c.id === updated.categoryId)?.name ?? '';
      
      const updatedItem: AdminMenuItem = {
        id: updated.id,
        categoryId: updated.categoryId,
        categoryName,
        name: updated.name,
        description: updated.description ?? '',
        priceInSmallestUnit: updated.priceInSmallestUnit,
        price: updated.priceInSmallestUnit / 100,
        imageUrl: updated.imageUrl,
        foodType: mapFoodType(updated.foodType),
        isActive: false,
        isPopular: updated.isPopular,
        available: false, // Inactive items are never available
      };
      
      setState((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === itemId ? updatedItem : item
        ),
        error: null,
      }));
      
      return updatedItem;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to deactivate menu item';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant, state.categories]);

  // ============================================================================
  // MODIFIER GROUP FUNCTIONS
  // ============================================================================

  /**
   * Refresh modifier groups
   */
  const refreshModifierGroups = useCallback(async (): Promise<void> => {
    if (!activeRestaurant) return;
    
    setState((prev) => ({ ...prev, isLoadingModifiers: true }));
    
    try {
      const groups = await apiGetModifierGroups(activeRestaurant.id);
      setState((prev) => ({
        ...prev,
        modifierGroups: groups,
        isLoadingModifiers: false,
        error: null,
      }));
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to refresh modifier groups';
      setState((prev) => ({
        ...prev,
        isLoadingModifiers: false,
        error: message,
      }));
    }
  }, [activeRestaurant]);

  /**
   * Get a single modifier group with options
   */
  const getModifierGroup = useCallback(async (groupId: string): Promise<ModifierGroupDTO | null> => {
    if (!activeRestaurant) return null;
    
    try {
      return await apiGetModifierGroup(activeRestaurant.id, groupId);
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to get modifier group';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant]);

  /**
   * Create a modifier group
   */
  const createModifierGroup = useCallback(async (
    input: CreateModifierGroupInput
  ): Promise<ModifierGroupDTO | null> => {
    if (!activeRestaurant) return null;
    
    try {
      const created = await apiCreateModifierGroup(activeRestaurant.id, input);
      
      // Update local state
      setState((prev) => ({
        ...prev,
        modifierGroups: [
          ...prev.modifierGroups,
          {
            id: created.id,
            name: created.name,
            isRequired: created.isRequired,
            minSelection: created.minSelection,
            maxSelection: created.maxSelection,
            optionCount: created.options?.length ?? 0,
          },
        ],
        error: null,
      }));
      
      return created;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to create modifier group';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant]);

  /**
   * Update a modifier group
   */
  const updateModifierGroup = useCallback(async (
    groupId: string,
    input: UpdateModifierGroupInput
  ): Promise<ModifierGroupDTO | null> => {
    if (!activeRestaurant) return null;
    
    try {
      const updated = await apiUpdateModifierGroup(activeRestaurant.id, groupId, input);
      
      // Update local state
      setState((prev) => ({
        ...prev,
        modifierGroups: prev.modifierGroups.map((g) =>
          g.id === groupId
            ? {
                ...g,
                name: updated.name,
                isRequired: updated.isRequired,
                minSelection: updated.minSelection,
                maxSelection: updated.maxSelection,
              }
            : g
        ),
        error: null,
      }));
      
      return updated;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to update modifier group';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant]);

  /**
   * Delete a modifier group
   */
  const deleteModifierGroup = useCallback(async (groupId: string): Promise<boolean> => {
    if (!activeRestaurant) return false;
    
    try {
      await apiDeleteModifierGroup(activeRestaurant.id, groupId);
      
      // Update local state
      setState((prev) => ({
        ...prev,
        modifierGroups: prev.modifierGroups.filter((g) => g.id !== groupId),
        error: null,
      }));
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to delete modifier group';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant]);

  /**
   * Create a modifier option
   */
  const createModifierOption = useCallback(async (
    groupId: string,
    input: CreateModifierOptionInput
  ): Promise<ModifierOptionDTO | null> => {
    if (!activeRestaurant) return null;
    
    try {
      const created = await apiCreateModifierOption(activeRestaurant.id, groupId, input);
      
      // Update option count in local state
      setState((prev) => ({
        ...prev,
        modifierGroups: prev.modifierGroups.map((g) =>
          g.id === groupId
            ? { ...g, optionCount: g.optionCount + 1 }
            : g
        ),
        error: null,
      }));
      
      return created;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to create modifier option';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant]);

  /**
   * Update a modifier option
   */
  const updateModifierOption = useCallback(async (
    groupId: string,
    optionId: string,
    input: UpdateModifierOptionInput
  ): Promise<ModifierOptionDTO | null> => {
    if (!activeRestaurant) return null;
    
    try {
      return await apiUpdateModifierOption(activeRestaurant.id, groupId, optionId, input);
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to update modifier option';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant]);

  /**
   * Delete a modifier option
   */
  const deleteModifierOption = useCallback(async (
    groupId: string,
    optionId: string
  ): Promise<boolean> => {
    if (!activeRestaurant) return false;
    
    try {
      await apiDeleteModifierOption(activeRestaurant.id, groupId, optionId);
      
      // Update option count in local state
      setState((prev) => ({
        ...prev,
        modifierGroups: prev.modifierGroups.map((g) =>
          g.id === groupId
            ? { ...g, optionCount: Math.max(0, g.optionCount - 1) }
            : g
        ),
        error: null,
      }));
      
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to delete modifier option';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant]);

  // ============================================================================
  // MENU ITEM - MODIFIER ASSIGNMENT FUNCTIONS
  // ============================================================================

  /**
   * Get modifier groups assigned to a menu item
   */
  const getItemModifiers = useCallback(async (itemId: string): Promise<ModifierGroupDTO[]> => {
    if (!activeRestaurant) return [];
    
    try {
      return await apiGetMenuItemModifiers(activeRestaurant.id, itemId);
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to get item modifiers';
      setState((prev) => ({ ...prev, error: message }));
      return [];
    }
  }, [activeRestaurant]);

  /**
   * Attach a modifier group to a menu item
   */
  const attachModifierToItem = useCallback(async (
    itemId: string,
    groupId: string
  ): Promise<ModifierGroupDTO[] | null> => {
    if (!activeRestaurant) return null;
    
    try {
      await apiAttachModifierToItem(activeRestaurant.id, itemId, groupId);
      // Return updated list of modifiers
      return await apiGetMenuItemModifiers(activeRestaurant.id, itemId);
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to attach modifier to item';
      setState((prev) => ({ ...prev, error: message }));
      return null;
    }
  }, [activeRestaurant]);

  /**
   * Detach a modifier group from a menu item
   */
  const detachModifierFromItem = useCallback(async (
    itemId: string,
    groupId: string
  ): Promise<boolean> => {
    if (!activeRestaurant) return false;
    
    try {
      await apiDetachModifierFromItem(activeRestaurant.id, itemId, groupId);
      return true;
    } catch (error) {
      const message = error instanceof ApiError
        ? error.message
        : 'Failed to detach modifier from item';
      setState((prev) => ({ ...prev, error: message }));
      return false;
    }
  }, [activeRestaurant]);

  /**
   * Clear error state
   */
  const clearError = useCallback((): void => {
    setState((prev) => ({ ...prev, error: null }));
  }, []);

  /**
   * Load menu when restaurant changes
   */
  useEffect(() => {
    if (!isAuthenticated || !activeRestaurant) {
      // Clear state when signed out or no restaurant is selected
      setState({
        categories: [],
        items: [],
        modifierGroups: [],
        availability: new Map(),
        currentBranchId: null,
        currentRestaurantId: null,
        isLoading: false,
        isLoadingAvailability: false,
        isLoadingModifiers: false,
        error: null,
        loadError: null,
        isLiveMode: false,
      });
      return;
    }

    loadMenu(activeRestaurant.id, activeBranch?.id ?? null);
  }, [isAuthenticated, activeRestaurant, activeBranch?.id, loadMenu]);

  /**
   * Reload availability when branch changes (but restaurant stays the same)
   */
  useEffect(() => {
    if (!isAuthenticated || !activeRestaurant || !activeBranch) return;
    if (state.currentBranchId === activeBranch.id) return;
    
    // Branch changed within same restaurant - just reload availability
    if (state.isLiveMode && state.items.length > 0) {
      // Fail closed while the new branch's availability is loading; never expose
      // the previous branch's available items to an order screen.
      setState((prev) => ({
        ...prev,
        currentBranchId: activeBranch.id,
        availability: new Map(),
        items: prev.items.map((item) => ({ ...item, available: false })),
        isLoadingAvailability: true,
        error: null,
      }));
      refreshAvailability();
    }
  }, [isAuthenticated, activeRestaurant, activeBranch, state.currentBranchId, state.isLiveMode, state.items.length, refreshAvailability]);

  const value = useMemo<MenuContextValue>(() => ({
    categories: state.categories,
    items: state.items,
    modifierGroups: state.modifierGroups,
    currentBranchId: state.currentBranchId,
    currentRestaurantId: state.currentRestaurantId,
    isLoading: state.isLoading,
    isLoadingAvailability: state.isLoadingAvailability,
    isLoadingModifiers: state.isLoadingModifiers,
    error: state.error,
    loadError: state.loadError,
    isLiveMode: state.isLiveMode,
    refreshMenu,
    refreshAvailability,
    refreshModifierGroups,
    createCategory,
    updateCategory,
    deleteCategory,
    createItem,
    updateItem,
    deleteItem,
    activateItem,
    deactivateItem,
    setItemAvailability,
    getModifierGroup,
    createModifierGroup,
    updateModifierGroup,
    deleteModifierGroup,
    createModifierOption,
    updateModifierOption,
    deleteModifierOption,
    getItemModifiers,
    attachModifierToItem,
    detachModifierFromItem,
    clearError,
  }), [
    state.categories,
    state.items,
    state.modifierGroups,
    state.currentBranchId,
    state.currentRestaurantId,
    state.isLoading,
    state.isLoadingAvailability,
    state.isLoadingModifiers,
    state.error,
    state.loadError,
    state.isLiveMode,
    refreshMenu,
    refreshAvailability,
    refreshModifierGroups,
    createCategory,
    updateCategory,
    deleteCategory,
    createItem,
    updateItem,
    deleteItem,
    activateItem,
    deactivateItem,
    setItemAvailability,
    getModifierGroup,
    createModifierGroup,
    updateModifierGroup,
    deleteModifierGroup,
    createModifierOption,
    updateModifierOption,
    deleteModifierOption,
    getItemModifiers,
    attachModifierToItem,
    detachModifierFromItem,
    clearError,
  ]);

  return (
    <MenuContext.Provider value={value}>
      {children}
    </MenuContext.Provider>
  );
}

// ============================================================================
// HOOKS
// ============================================================================

/**
 * Hook to access menu context
 */
export function useMenu(): MenuContextValue {
  const context = useContext(MenuContext);
  if (!context) {
    throw new Error('useMenu must be used within a MenuProvider');
  }
  return context;
}

/**
 * Hook to check if menu is in live mode
 */
export function useIsMenuLiveMode(): boolean {
  const { isLiveMode } = useMenu();
  return isLiveMode;
}

/**
 * Hook to get active categories only
 */
export function useActiveCategories(): AdminCategory[] {
  const { categories } = useMenu();
  return useMemo(() => categories.filter((c) => c.isActive), [categories]);
}

/**
 * Hook to get active menu items only
 */
export function useActiveMenuItems(): AdminMenuItem[] {
  const { items } = useMenu();
  return useMemo(() => items.filter((i) => i.isActive), [items]);
}

/**
 * Export helper for backend food type conversion
 */
export { toBackendFoodType };
