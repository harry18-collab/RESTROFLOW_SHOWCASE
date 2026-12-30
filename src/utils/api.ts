/**
 * API Client - Milestone 16 Phase 2
 * Centralized API client with cookie-based authentication support
 * 
 * Key features:
 * - Configurable base URL via VITE_API_BASE_URL
 * - Automatic credentials inclusion for cookies
 * - Typed API responses
 * - Consistent error handling
 * - No token storage in localStorage/sessionStorage
 */

// ============================================================================
// CONFIGURATION
// ============================================================================

/**
 * API base URL.
 * - VITE_API_BASE_URL, when set, wins (split frontend/API deployments).
 * - Development falls back to the local backend on port 5000.
 * - Production builds fall back to same-origin relative paths ("/api/..."),
 *   which is correct for the single-domain Vercel deployment.
 */
const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.DEV ? 'http://localhost:5000' : '');

// ============================================================================
// TYPES
// ============================================================================

/**
 * Standard API success response
 */
export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Standard API error response
 */
export interface ApiErrorResponse {
  success: false;
  error: {
    message: string;
    details?: Array<{ field: string; message: string }>;
  };
}

/**
 * Combined API response type
 */
export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;

/**
 * API error class for typed error handling
 */
export class ApiError extends Error {
  public readonly status: number;
  public readonly details?: Array<{ field: string; message: string }>;
  public readonly isAuthError: boolean;
  public readonly isNetworkError: boolean;

  constructor(
    message: string,
    status: number,
    details?: Array<{ field: string; message: string }>,
    isNetworkError = false
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
    this.isAuthError = status === 401;
    this.isNetworkError = isNetworkError;
  }
}

// ============================================================================
// REQUEST HELPERS
// ============================================================================

/** Full API URL for a path (used by EventSource streams). */
export function apiUrl(path: string): string {
  return buildUrl(path);
}

/**
 * Build full API URL from path
 */
function buildUrl(path: string): string {
  // Ensure path starts with /
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

/**
 * Parse API response and handle errors
 */
async function parseResponse<T>(response: Response): Promise<T> {
  // Handle non-JSON responses (network errors, etc.)
  const contentType = response.headers.get('content-type');
  
  if (!contentType?.includes('application/json')) {
    if (!response.ok) {
      // Non-JSON errors come from the hosting layer (e.g. a crashed function
      // or a missing API route), not from the RestroFlow API itself.
      const message = response.status === 404
        ? `The API could not be reached (HTTP 404). Please contact the administrator.`
        : response.status >= 500
          ? `The server is unavailable (HTTP ${response.status}). Please try again shortly or contact the administrator.`
          : `Request failed (HTTP ${response.status}).`;
      throw new ApiError(message, response.status);
    }
    // Shouldn't happen for our API, but handle gracefully
    return {} as T;
  }

  const json = await response.json() as ApiResponse<T>;

  if (!response.ok || !json.success) {
    const errorJson = json as ApiErrorResponse;
    throw new ApiError(
      errorJson.error?.message || 'Request failed',
      response.status,
      errorJson.error?.details
    );
  }

  return (json as ApiSuccessResponse<T>).data;
}

// ============================================================================
// API CLIENT METHODS
// ============================================================================

/**
 * HTTP GET request
 */
export async function apiGet<T>(path: string): Promise<T> {
  try {
    const response = await fetch(buildUrl(path), {
      method: 'GET',
      headers: {
        'Accept': 'application/json',
      },
      credentials: 'include', // Include cookies for auth
    });
    return parseResponse<T>(response);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    // Network error (no response)
    throw new ApiError(
      'Network error. Please check your connection.',
      0,
      undefined,
      true
    );
  }
}

/**
 * HTTP POST request
 */
export async function apiPost<T, B = unknown>(path: string, body?: B): Promise<T> {
  try {
    const response = await fetch(buildUrl(path), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
    });
    return parseResponse<T>(response);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      'Network error. Please check your connection.',
      0,
      undefined,
      true
    );
  }
}

/**
 * HTTP PATCH request
 */
export async function apiPatch<T, B = unknown>(path: string, body?: B): Promise<T> {
  try {
    const response = await fetch(buildUrl(path), {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
    });
    return parseResponse<T>(response);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      'Network error. Please check your connection.',
      0,
      undefined,
      true
    );
  }
}

/**
 * HTTP DELETE request
 */
export async function apiDelete<T>(path: string): Promise<T> {
  try {
    const response = await fetch(buildUrl(path), {
      method: 'DELETE',
      headers: {
        'Accept': 'application/json',
      },
      credentials: 'include',
    });
    return parseResponse<T>(response);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      'Network error. Please check your connection.',
      0,
      undefined,
      true
    );
  }
}

/**
 * HTTP PUT request
 */
export async function apiPut<T, B = unknown>(path: string, body?: B): Promise<T> {
  try {
    const response = await fetch(buildUrl(path), {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      credentials: 'include',
      body: body ? JSON.stringify(body) : undefined,
    });
    return parseResponse<T>(response);
  } catch (error) {
    if (error instanceof ApiError) {
      throw error;
    }
    throw new ApiError(
      'Network error. Please check your connection.',
      0,
      undefined,
      true
    );
  }
}

// ============================================================================
// AUTH-SPECIFIC API METHODS
// ============================================================================

/**
 * Login response from backend
 */
export interface LoginResponseData {
  user: {
    id: string;
    email: string;
    name: string;
    restaurants: Array<{
      restaurantId: string;
      restaurantName: string;
      restaurantSlug: string;
    }>;
    branchAssignments: Array<{
      branchId: string;
      branchName: string;
      restaurantId: string;
      role: string;
    }>;
  };
}

/**
 * Me response from backend (includes permissions)
 */
export interface MeResponseData {
  user: {
    id: string;
    email: string;
    name: string;
    restaurants: Array<{
      restaurantId: string;
      restaurantName: string;
      restaurantSlug: string;
      /** The shared recruiter demo restaurant */
      isDemo?: boolean;
    }>;
    branchAssignments: Array<{
      branchId: string;
      branchName: string;
      restaurantId: string;
      role: string;
      systemRole: string;
    }>;
    permissions: Array<{
      resource: string;
      action: string;
    }>;
    /** Portals derived by the server: 'admin' and/or 'staff' */
    portals?: string[];
  };
}

/**
 * Login with email and password
 * Sets auth cookies automatically via backend response
 */
export async function authLogin(email: string, password: string): Promise<LoginResponseData> {
  return apiPost<LoginResponseData>('/api/auth/login', { email, password });
}

/**
 * Refresh authentication tokens
 * Uses refresh cookie automatically
 */
export async function authRefresh(): Promise<LoginResponseData> {
  return apiPost<LoginResponseData>('/api/auth/refresh');
}

/**
 * Logout and clear auth cookies
 */
export async function authLogout(): Promise<{ message: string }> {
  return apiPost<{ message: string }>('/api/auth/logout');
}

/**
 * Get current authenticated user
 * Returns user data if authenticated, throws 401 if not
 */
export async function authMe(): Promise<MeResponseData> {
  return apiGet<MeResponseData>('/api/auth/me');
}

// ============================================================================
// PASSWORD LINKS (welcome / set password, forgot password)
// ============================================================================

export interface PasswordTokenInfo {
  purpose: 'INVITE' | 'RESET';
  email: string;
  name: string;
  minLength: number;
  loginPath: string;
}

/** Always resolves with the same message, whether or not the email exists. */
export function requestPasswordReset(email: string): Promise<{ message: string }> {
  return apiPost<{ message: string }>('/api/auth/forgot-password', { email });
}

export function checkPasswordToken(token: string): Promise<PasswordTokenInfo> {
  return apiPost<PasswordTokenInfo>('/api/auth/password-token', { token });
}

export function setPasswordWithToken(token: string, password: string): Promise<{ loginPath: string; email: string }> {
  return apiPost<{ loginPath: string; email: string }>('/api/auth/set-password', { token, password });
}

// ============================================================================
// PLATFORM OWNER (onboard restaurants)
// ============================================================================

export interface PlatformRestaurant {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  /** Set while the owner has paused this client (no sign-in, no QR orders) */
  pausedAt: string | null;
  owner: { id: string; name: string; email: string; status: 'ACTIVE' | 'INVITE_PENDING' } | null;
}

export interface PlatformDemoStatus {
  enabled: boolean;
  exists: boolean;
  restaurantName: string | null;
}

export function setPlatformRestaurantPaused(restaurantId: string, paused: boolean): Promise<{ restaurant: PlatformRestaurant }> {
  return apiPost(`/api/platform/restaurants/${encodeURIComponent(restaurantId)}/${paused ? 'pause' : 'resume'}`);
}

export function resetPlatformDemo(): Promise<{ orders: number; demo: PlatformDemoStatus }> {
  return apiPost('/api/platform/demo/reset');
}

// ============================================================================
// RECRUITER DEMO (one-click sign-in to a shared sample restaurant)
// ============================================================================

export type DemoRole = 'admin' | 'manager' | 'cashier' | 'waiter' | 'kitchen';

export function getDemoInfo(): Promise<{ enabled: boolean }> {
  return apiGet('/api/demo/info');
}

/** Signs in as the demo account for this role (sets the session cookies). */
export function demoLogin(role: DemoRole): Promise<LoginResponseData> {
  return apiPost<LoginResponseData>('/api/demo/login', { role });
}

/** QR link of a free demo table, for trying the guest ordering flow. */
export function getDemoGuestPath(): Promise<{ path: string }> {
  return apiPost('/api/demo/guest');
}

export interface PlatformEmailResult {
  restaurant: PlatformRestaurant;
  emailSent: boolean;
  emailError?: string;
}

export function getPlatformRestaurants(): Promise<{ restaurants: PlatformRestaurant[]; emailConfigured: boolean; demo: PlatformDemoStatus }> {
  return apiGet('/api/platform/restaurants');
}

export function createPlatformRestaurant(input: { restaurantName: string; ownerName: string; ownerEmail: string }): Promise<PlatformEmailResult> {
  return apiPost<PlatformEmailResult>('/api/platform/restaurants', input);
}

export function resendPlatformWelcome(restaurantId: string): Promise<PlatformEmailResult> {
  return apiPost<PlatformEmailResult>(`/api/platform/restaurants/${encodeURIComponent(restaurantId)}/resend-welcome`);
}

// ============================================================================
// STAFF MANAGEMENT API METHODS (Restaurant Admin only)
// ============================================================================

/** Roles a Restaurant Admin can assign. */
export type StaffRole = 'MANAGER' | 'CASHIER' | 'WAITER' | 'KITCHEN_STAFF';

export interface StaffAssignmentDTO {
  assignmentId: string;
  branchId: string;
  branchName: string;
  role: string;
  isActive: boolean;
}

export interface StaffMemberDTO {
  id: string;
  name: string;
  email: string;
  isActive: boolean;
  role: string | null;
  branchId: string | null;
  branchName: string | null;
  assignments: StaffAssignmentDTO[];
  isAdmin: boolean;
  isSelf: boolean;
  createdAt: string;
}

export interface CreateStaffInput {
  name: string;
  email: string;
  password: string;
  role: StaffRole;
  branchId: string;
}

export interface UpdateStaffInput {
  name?: string;
  role?: StaffRole;
  branchId?: string;
}

const staffPath = (restaurantId: string) =>
  `/api/restaurants/${encodeURIComponent(restaurantId)}/staff`;

export async function listStaff(restaurantId: string): Promise<StaffMemberDTO[]> {
  return apiGet<StaffMemberDTO[]>(staffPath(restaurantId));
}

export async function createStaff(restaurantId: string, data: CreateStaffInput): Promise<StaffMemberDTO> {
  return apiPost<StaffMemberDTO>(staffPath(restaurantId), data);
}

export async function updateStaff(
  restaurantId: string,
  userId: string,
  data: UpdateStaffInput
): Promise<StaffMemberDTO> {
  return apiPatch<StaffMemberDTO>(`${staffPath(restaurantId)}/${encodeURIComponent(userId)}`, data);
}

export async function deactivateStaff(restaurantId: string, userId: string): Promise<StaffMemberDTO> {
  return apiPost<StaffMemberDTO>(`${staffPath(restaurantId)}/${encodeURIComponent(userId)}/deactivate`);
}

export async function reactivateStaff(restaurantId: string, userId: string): Promise<StaffMemberDTO> {
  return apiPost<StaffMemberDTO>(`${staffPath(restaurantId)}/${encodeURIComponent(userId)}/reactivate`);
}

export async function resetStaffPassword(
  restaurantId: string,
  userId: string,
  password: string
): Promise<{ message: string }> {
  return apiPost<{ message: string }>(
    `${staffPath(restaurantId)}/${encodeURIComponent(userId)}/reset-password`,
    { password }
  );
}

// ============================================================================
// RESTAURANT API METHODS
// ============================================================================

/**
 * Restaurant list item from backend
 */
export interface RestaurantListItem {
  id: string;
  name: string;
  slug: string;
}

/**
 * Full restaurant details from backend
 */
export interface RestaurantDTO {
  id: string;
  name: string;
  slug: string;
  location: string | null;
  description: string | null;
  currency: string;
  /** QR orders: MANUAL_ACCEPT (staff accepts each) or AUTO_ACCEPT (straight to the kitchen) */
  orderAcceptanceMode: OrderAcceptanceMode;
  /** Merchant UPI ID for "Pay by UPI" on the customer order page (null = off) */
  upiId: string | null;
  upiPayeeName: string | null;
  /** The shared recruiter demo: some settings are locked and data resets nightly */
  isDemo?: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Update restaurant input
 */
export interface UpdateRestaurantInput {
  name?: string;
  location?: string | null;
  description?: string | null;
  currency?: string;
  orderAcceptanceMode?: OrderAcceptanceMode;
  upiId?: string | null;
  upiPayeeName?: string | null;
}

/**
 * Get all restaurants for the authenticated user
 */
export async function getRestaurants(): Promise<RestaurantListItem[]> {
  return apiGet<RestaurantListItem[]>('/api/restaurants');
}

/**
 * Get a single restaurant by ID
 */
export async function getRestaurant(restaurantId: string): Promise<RestaurantDTO> {
  return apiGet<RestaurantDTO>(`/api/restaurants/${restaurantId}`);
}

/**
 * Update a restaurant
 */
export async function updateRestaurant(
  restaurantId: string,
  data: UpdateRestaurantInput
): Promise<RestaurantDTO> {
  return apiPatch<RestaurantDTO>(`/api/restaurants/${restaurantId}`, data);
}

// ============================================================================
// BRANCH API METHODS
// ============================================================================

/**
 * Branch list item from backend
 */
export interface BranchListItem {
  id: string;
  name: string;
  address: string | null;
  isActive: boolean;
}

/**
 * Full branch details from backend
 */
export interface BranchDTO {
  id: string;
  restaurantId: string;
  name: string;
  address: string | null;
  phone: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Paginated response for branches
 */
export interface PaginatedBranchResponse {
  success: true;
  data: BranchListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Get all branches for a restaurant
 * Note: Backend returns paginated response directly (not wrapped in data)
 */
export async function getBranches(restaurantId: string): Promise<BranchListItem[]> {
  // The branch list endpoint returns a paginated response format
  const response = await fetch(
    `${API_BASE_URL}/api/restaurants/${restaurantId}/branches`,
    {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      credentials: 'include',
    }
  );
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch branches',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch branches', response.status);
  }
  
  const json = await response.json() as PaginatedBranchResponse;
  return json.data;
}

/**
 * Get a single branch by ID
 */
export async function getBranch(restaurantId: string, branchId: string): Promise<BranchDTO> {
  return apiGet<BranchDTO>(`/api/restaurants/${restaurantId}/branches/${branchId}`);
}

// ============================================================================
// MENU CATEGORY API METHODS
// ============================================================================

/**
 * FoodType enum matching backend Prisma schema
 * VEG - Vegetarian
 * NON_VEG - Non-vegetarian
 * VEGAN - Vegan (plant-based only)
 * EGGETARIAN - Contains eggs but no meat
 */
export type FoodType = 'VEG' | 'NON_VEG' | 'VEGAN' | 'EGGETARIAN';

/**
 * Category list item from backend
 */
export interface CategoryListItem {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  itemCount?: number;
}

/**
 * Full category details from backend
 */
export interface CategoryDTO {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Create category input
 */
export interface CreateCategoryInput {
  name: string;
  description?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Update category input
 */
export interface UpdateCategoryInput {
  name?: string;
  description?: string | null;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Paginated response for categories
 */
export interface PaginatedCategoryResponse {
  success: true;
  data: CategoryListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Get all categories for a restaurant
 */
export async function getCategories(restaurantId: string): Promise<CategoryListItem[]> {
  const response = await fetch(
    `${API_BASE_URL}/api/restaurants/${restaurantId}/categories?pageSize=100`,
    {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      credentials: 'include',
    }
  );
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch categories',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch categories', response.status);
  }
  
  const json = await response.json() as PaginatedCategoryResponse;
  return json.data;
}

/**
 * Get a single category by ID
 */
export async function getCategory(restaurantId: string, categoryId: string): Promise<CategoryDTO> {
  return apiGet<CategoryDTO>(`/api/restaurants/${restaurantId}/categories/${categoryId}`);
}

/**
 * Create a new category
 */
export async function createCategory(restaurantId: string, data: CreateCategoryInput): Promise<CategoryDTO> {
  return apiPost<CategoryDTO>(`/api/restaurants/${restaurantId}/categories`, data);
}

/**
 * Update a category
 */
export async function updateCategory(
  restaurantId: string,
  categoryId: string,
  data: UpdateCategoryInput
): Promise<CategoryDTO> {
  return apiPatch<CategoryDTO>(`/api/restaurants/${restaurantId}/categories/${categoryId}`, data);
}

/**
 * Delete (deactivate) a category
 */
export async function deleteCategory(restaurantId: string, categoryId: string): Promise<void> {
  return apiDelete<void>(`/api/restaurants/${restaurantId}/categories/${categoryId}`);
}

/**
 * Reorder categories
 */
export async function reorderCategories(
  restaurantId: string,
  categoryIds: string[]
): Promise<CategoryListItem[]> {
  return apiPatch<CategoryListItem[]>(
    `/api/restaurants/${restaurantId}/categories/reorder`,
    { categoryIds }
  );
}

// ============================================================================
// MENU ITEM API METHODS
// ============================================================================

/**
 * Menu item list item from backend
 */
export interface MenuItemListItem {
  id: string;
  name: string;
  /** Included so the editor can show and preserve it */
  description?: string | null;
  priceInSmallestUnit: number;
  imageUrl: string | null;
  foodType: FoodType;
  categoryId: string;
  categoryName: string;
  isActive: boolean;
  isPopular: boolean;
}

/**
 * Full menu item details from backend
 */
export interface MenuItemDTO {
  id: string;
  restaurantId: string;
  categoryId: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  imageUrl: string | null;
  foodType: FoodType;
  isActive: boolean;
  isPopular: boolean;
  createdAt: string;
  updatedAt: string;
  category?: {
    id: string;
    name: string;
  };
}

/**
 * Create menu item input
 */
export interface CreateMenuItemInput {
  categoryId: string;
  name: string;
  description?: string | null;
  priceInSmallestUnit: number;
  imageUrl?: string | null;
  foodType?: FoodType;
  isActive?: boolean;
  isPopular?: boolean;
}

/**
 * Update menu item input
 */
export interface UpdateMenuItemInput {
  categoryId?: string;
  name?: string;
  description?: string | null;
  priceInSmallestUnit?: number;
  imageUrl?: string | null;
  foodType?: FoodType;
  isActive?: boolean;
  isPopular?: boolean;
}

/**
 * Paginated response for menu items
 */
export interface PaginatedMenuItemResponse {
  success: true;
  data: MenuItemListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Get all menu items for a restaurant
 */
export async function getMenuItems(
  restaurantId: string,
  categoryId?: string
): Promise<MenuItemListItem[]> {
  let url = `${API_BASE_URL}/api/restaurants/${restaurantId}/items?pageSize=500`;
  if (categoryId) {
    url += `&categoryId=${encodeURIComponent(categoryId)}`;
  }
  
  const response = await fetch(url, {
    method: 'GET',
    headers: { 'Accept': 'application/json' },
    credentials: 'include',
  });
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch menu items',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch menu items', response.status);
  }
  
  const json = await response.json() as PaginatedMenuItemResponse;
  return json.data;
}

/**
 * Get a single menu item by ID
 */
export async function getMenuItem(restaurantId: string, itemId: string): Promise<MenuItemDTO> {
  return apiGet<MenuItemDTO>(`/api/restaurants/${restaurantId}/items/${itemId}`);
}

/**
 * Create a new menu item
 */
export async function createMenuItem(restaurantId: string, data: CreateMenuItemInput): Promise<MenuItemDTO> {
  return apiPost<MenuItemDTO>(`/api/restaurants/${restaurantId}/items`, data);
}

/**
 * Update a menu item
 */
export async function updateMenuItem(
  restaurantId: string,
  itemId: string,
  data: UpdateMenuItemInput
): Promise<MenuItemDTO> {
  return apiPatch<MenuItemDTO>(`/api/restaurants/${restaurantId}/items/${itemId}`, data);
}

/**
 * Delete (soft delete) a menu item
 */
export async function deleteMenuItem(restaurantId: string, itemId: string): Promise<void> {
  return apiDelete<void>(`/api/restaurants/${restaurantId}/items/${itemId}`);
}

/**
 * Activate a menu item
 */
export async function activateMenuItem(restaurantId: string, itemId: string): Promise<MenuItemDTO> {
  return apiPatch<MenuItemDTO>(`/api/restaurants/${restaurantId}/items/${itemId}/activate`);
}

/**
 * Deactivate a menu item
 */
export async function deactivateMenuItem(restaurantId: string, itemId: string): Promise<MenuItemDTO> {
  return apiPatch<MenuItemDTO>(`/api/restaurants/${restaurantId}/items/${itemId}/deactivate`);
}

// ============================================================================
// MODIFIER API METHODS
// ============================================================================

/**
 * Modifier option DTO
 */
export interface ModifierOptionDTO {
  id: string;
  modifierGroupId: string;
  name: string;
  priceInSmallestUnit: number;
  sortOrder: number;
  isActive: boolean;
}

/**
 * Modifier group list item
 */
export interface ModifierGroupListItem {
  id: string;
  name: string;
  isRequired: boolean;
  minSelection: number;
  maxSelection: number | null;
  optionCount: number;
}

/**
 * Modifier group DTO with options
 */
export interface ModifierGroupDTO {
  id: string;
  restaurantId: string;
  name: string;
  description: string | null;
  isRequired: boolean;
  minSelection: number;
  maxSelection: number | null;
  createdAt: string;
  updatedAt: string;
  options?: ModifierOptionDTO[];
}

/**
 * Create modifier group input
 */
export interface CreateModifierGroupInput {
  name: string;
  description?: string | null;
  isRequired?: boolean;
  minSelection?: number;
  maxSelection?: number | null;
  options?: CreateModifierOptionInput[];
}

/**
 * Create modifier option input
 */
export interface CreateModifierOptionInput {
  name: string;
  priceInSmallestUnit?: number;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Update modifier group input
 */
export interface UpdateModifierGroupInput {
  name?: string;
  description?: string | null;
  isRequired?: boolean;
  minSelection?: number;
  maxSelection?: number | null;
}

/**
 * Update modifier option input
 */
export interface UpdateModifierOptionInput {
  name?: string;
  priceInSmallestUnit?: number;
  sortOrder?: number;
  isActive?: boolean;
}

/**
 * Paginated response for modifier groups
 */
export interface PaginatedModifierGroupResponse {
  success: true;
  data: ModifierGroupListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Get all modifier groups for a restaurant
 */
export async function getModifierGroups(restaurantId: string): Promise<ModifierGroupListItem[]> {
  const response = await fetch(
    `${API_BASE_URL}/api/restaurants/${restaurantId}/modifier-groups?pageSize=100`,
    {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      credentials: 'include',
    }
  );
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch modifier groups',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch modifier groups', response.status);
  }
  
  const json = await response.json() as PaginatedModifierGroupResponse;
  return json.data;
}

/**
 * Get a single modifier group by ID (with options)
 */
export async function getModifierGroup(
  restaurantId: string,
  groupId: string
): Promise<ModifierGroupDTO> {
  return apiGet<ModifierGroupDTO>(`/api/restaurants/${restaurantId}/modifier-groups/${groupId}`);
}

/**
 * Create a new modifier group
 */
export async function createModifierGroup(
  restaurantId: string,
  data: CreateModifierGroupInput
): Promise<ModifierGroupDTO> {
  return apiPost<ModifierGroupDTO>(`/api/restaurants/${restaurantId}/modifier-groups`, data);
}

/**
 * Update a modifier group
 */
export async function updateModifierGroup(
  restaurantId: string,
  groupId: string,
  data: UpdateModifierGroupInput
): Promise<ModifierGroupDTO> {
  return apiPatch<ModifierGroupDTO>(`/api/restaurants/${restaurantId}/modifier-groups/${groupId}`, data);
}

/**
 * Delete a modifier group
 */
export async function deleteModifierGroup(restaurantId: string, groupId: string): Promise<void> {
  return apiDelete<void>(`/api/restaurants/${restaurantId}/modifier-groups/${groupId}`);
}

/**
 * Create a modifier option
 */
export async function createModifierOption(
  restaurantId: string,
  groupId: string,
  data: CreateModifierOptionInput
): Promise<ModifierOptionDTO> {
  return apiPost<ModifierOptionDTO>(
    `/api/restaurants/${restaurantId}/modifier-groups/${groupId}/options`,
    data
  );
}

/**
 * Update a modifier option
 */
export async function updateModifierOption(
  restaurantId: string,
  groupId: string,
  optionId: string,
  data: UpdateModifierOptionInput
): Promise<ModifierOptionDTO> {
  return apiPatch<ModifierOptionDTO>(
    `/api/restaurants/${restaurantId}/modifier-groups/${groupId}/options/${optionId}`,
    data
  );
}

/**
 * Delete a modifier option
 */
export async function deleteModifierOption(
  restaurantId: string,
  groupId: string,
  optionId: string
): Promise<void> {
  return apiDelete<void>(
    `/api/restaurants/${restaurantId}/modifier-groups/${groupId}/options/${optionId}`
  );
}

/**
 * Get modifier groups attached to a menu item
 */
export async function getMenuItemModifiers(
  restaurantId: string,
  itemId: string
): Promise<ModifierGroupDTO[]> {
  return apiGet<ModifierGroupDTO[]>(
    `/api/restaurants/${restaurantId}/items/${itemId}/modifier-groups`
  );
}

/**
 * Attach a modifier group to a menu item
 */
export async function attachModifierToItem(
  restaurantId: string,
  itemId: string,
  groupId: string
): Promise<void> {
  return apiPost<void>(
    `/api/restaurants/${restaurantId}/items/${itemId}/modifier-groups`,
    { modifierGroupId: groupId }
  );
}

/**
 * Detach a modifier group from a menu item
 */
export async function detachModifierFromItem(
  restaurantId: string,
  itemId: string,
  groupId: string
): Promise<void> {
  return apiDelete<void>(
    `/api/restaurants/${restaurantId}/items/${itemId}/modifier-groups/${groupId}`
  );
}

// ============================================================================
// BRANCH AVAILABILITY API METHODS
// ============================================================================

/**
 * Availability list item from backend
 */
export interface AvailabilityListItem {
  menuItemId: string;
  menuItemName: string;
  isAvailable: boolean;
  priceInSmallestUnit: number;
}

/**
 * Availability DTO from backend
 */
export interface AvailabilityDTO {
  menuItemId: string;
  branchId: string;
  isAvailable: boolean;
  updatedAt: string;
  menuItem?: {
    id: string;
    name: string;
    priceInSmallestUnit: number;
    isActive: boolean;
  };
}

/**
 * Set availability input
 */
export interface SetAvailabilityInput {
  isAvailable: boolean;
}

/**
 * Bulk availability update input
 */
export interface BulkAvailabilityInput {
  items: Array<{
    menuItemId: string;
    isAvailable: boolean;
  }>;
}

/**
 * Paginated response for availability
 */
export interface PaginatedAvailabilityResponse {
  success: true;
  data: AvailabilityListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Get availability for all menu items at a branch
 * Items without explicit availability records are assumed available
 */
export async function getBranchAvailability(
  restaurantId: string,
  branchId: string
): Promise<AvailabilityListItem[]> {
  const response = await fetch(
    `${API_BASE_URL}/api/restaurants/${restaurantId}/branches/${branchId}/availability?pageSize=500`,
    {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      credentials: 'include',
    }
  );
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch availability',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch availability', response.status);
  }
  
  const json = await response.json() as PaginatedAvailabilityResponse;
  return json.data;
}

/**
 * Set availability for a single menu item at a branch
 */
export async function setItemAvailability(
  restaurantId: string,
  branchId: string,
  itemId: string,
  isAvailable: boolean
): Promise<AvailabilityDTO> {
  return apiPut<AvailabilityDTO>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/availability/${itemId}`,
    { isAvailable }
  );
}

/**
 * Bulk update availability for multiple items at a branch
 */
export async function bulkUpdateAvailability(
  restaurantId: string,
  branchId: string,
  items: Array<{ menuItemId: string; isAvailable: boolean }>
): Promise<AvailabilityListItem[]> {
  return apiPatch<AvailabilityListItem[]>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/availability/bulk`,
    { items }
  );
}

// ============================================================================
// TABLE API METHODS
// ============================================================================

/**
 * Table list item from backend
 */
export interface TableListItem {
  id: string;
  label: string;
  capacity: number | null;
  isEnabled: boolean;
  isOccupied: boolean;
}

/**
 * Full table details from backend
 */
export interface TableDTO {
  id: string;
  branchId: string;
  label: string;
  capacity: number | null;
  isEnabled: boolean;
  isOccupied: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * Table with QR code info
 */
export interface TableWithQR extends TableDTO {
  qrCode: {
    id: string;
    token: string;
    isActive: boolean;
    expiresAt: string | null;
  } | null;
}

/**
 * Create table input
 */
export interface CreateTableInput {
  label: string;
  capacity?: number | null;
  isEnabled?: boolean;
}

/**
 * Update table input
 */
export interface UpdateTableInput {
  label?: string;
  capacity?: number | null;
  isEnabled?: boolean;
  isOccupied?: boolean;
}

/**
 * Paginated response for tables
 */
export interface PaginatedTableResponse {
  success: true;
  data: TableListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Get all tables for a branch
 */
export async function getTables(
  restaurantId: string,
  branchId: string
): Promise<TableListItem[]> {
  const response = await fetch(
    `${API_BASE_URL}/api/restaurants/${restaurantId}/branches/${branchId}/tables?pageSize=200`,
    {
      method: 'GET',
      headers: { 'Accept': 'application/json' },
      credentials: 'include',
    }
  );
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch tables',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch tables', response.status);
  }
  
  const json = await response.json() as PaginatedTableResponse;
  return json.data;
}

/**
 * Get a single table with QR code info
 */
export async function getTable(
  restaurantId: string,
  branchId: string,
  tableId: string
): Promise<TableWithQR> {
  return apiGet<TableWithQR>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/tables/${tableId}`
  );
}

/**
 * Create a new table
 */
export async function createTable(
  restaurantId: string,
  branchId: string,
  data: CreateTableInput
): Promise<TableDTO> {
  return apiPost<TableDTO>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/tables`,
    data
  );
}

/**
 * Update a table
 */
export async function updateTable(
  restaurantId: string,
  branchId: string,
  tableId: string,
  data: UpdateTableInput
): Promise<TableDTO> {
  return apiPatch<TableDTO>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/tables/${tableId}`,
    data
  );
}

/**
 * Deactivate a table (soft delete)
 */
export async function deactivateTable(
  restaurantId: string,
  branchId: string,
  tableId: string
): Promise<TableDTO> {
  return apiPatch<TableDTO>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/tables/${tableId}/deactivate`
  );
}

// ============================================================================
// QR CODE API METHODS
// ============================================================================

/**
 * QR code DTO from backend
 */
export interface QRCodeDTO {
  id: string;
  token: string;
  tableId: string;
  tableLabel: string;
  branchId: string;
  branchName: string;
  isActive: boolean;
  createdAt: string;
  expiresAt: string | null;
}

/**
 * QR generation result
 */
export interface QRGenerationResult {
  qrCode: QRCodeDTO;
  qrUrl: string;
}

/**
 * Generate QR input
 */
export interface GenerateQRInput {
  tableId: string;
  expiresInDays?: number | null;
}

/**
 * Regenerate QR input
 */
export interface RegenerateQRInput {
  expiresInDays?: number | null;
}

/**
 * Generate a QR code for a table
 */
export async function generateQRCode(
  restaurantId: string,
  branchId: string,
  data: GenerateQRInput
): Promise<QRGenerationResult> {
  return apiPost<QRGenerationResult>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/qr-codes`,
    data
  );
}

/**
 * Regenerate QR code for a table (creates new token, deactivates old)
 */
export async function regenerateQRCode(
  restaurantId: string,
  branchId: string,
  tableId: string,
  data?: RegenerateQRInput
): Promise<QRGenerationResult> {
  return apiPost<QRGenerationResult>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/tables/${tableId}/qr-codes/regenerate`,
    data ?? {}
  );
}

/**
 * Deactivate a QR code
 */
export async function deactivateQRCode(
  restaurantId: string,
  branchId: string,
  qrCodeId: string
): Promise<QRCodeDTO> {
  return apiPatch<QRCodeDTO>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/qr-codes/${qrCodeId}/deactivate`
  );
}

// ============================================================================
// ORDER API METHODS - Milestone 16 Phase 6
// ============================================================================

/**
 * Order status enum (matches backend)
 */
export type OrderStatus = 'NEW' | 'ACCEPTED' | 'PREPARING' | 'READY' | 'SERVED' | 'COMPLETED' | 'CANCELLED' | 'REJECTED';

/**
 * Order source enum (matches backend Prisma schema)
 */
export type OrderSource = 'QR' | 'POS' | 'ZOMATO' | 'SWIGGY' | 'PHONE';

/**
 * Order type enum (matches backend)
 */
export type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

// ============================================================================
// PUBLIC QR ORDERING API
// ============================================================================

export interface PublicQRResolution {
  restaurant: { slug: string; name: string; currency: string };
  branch: { id: string; name: string; address: string | null };
  table: { label: string; capacity: number | null };
  menuUrl: string;
}

export interface PublicMenuModifierOption {
  id: string;
  name: string;
  priceInSmallestUnit: number;
}

export interface PublicMenuModifierGroup {
  id: string;
  name: string;
  description: string | null;
  isRequired: boolean;
  minSelection: number;
  maxSelection: number | null;
  options: PublicMenuModifierOption[];
}

export interface PublicMenuItem {
  id: string;
  name: string;
  description: string | null;
  priceInSmallestUnit: number;
  imageUrl: string | null;
  foodType: FoodType;
  isPopular: boolean;
  modifiers?: PublicMenuModifierGroup[];
}

export interface PublicMenuCategory {
  id: string;
  name: string;
  description: string | null;
  items: PublicMenuItem[];
}

export interface PublicMenuResponse {
  restaurant: { id: string; name: string; currency: string };
  branch: { id: string; name: string; address: string | null };
  categories: PublicMenuCategory[];
}

export interface CreateGuestOrderInput {
  qrToken: string;
  submissionToken: string;
  branchId: string;
  orderType: OrderType;
  items: Array<{
    menuItemId: string;
    quantity: number;
    modifiers?: Array<{ modifierOptionId: string }>;
    specialInstructions?: string;
  }>;
  customer: { name: string; phone: string; email?: string };
  specialInstructions?: string;
}

export interface PublicOrderTrackingDTO {
  orderId: string;
  orderNumber: string;
  /** Daily token number shown to the customer (null for orders placed before tokens existed) */
  tokenNumber: number | null;
  status: OrderStatus;
  orderType: OrderType;
  acceptanceMode: OrderAcceptanceMode | null;
  /** PENDING until staff confirm the money arrived */
  paymentStatus: PaymentStatus;
  /** When the guest pressed "I have paid" (UPI) */
  upiClaimedAt: string | null;
  /** Where to pay by UPI; null when the restaurant has no UPI ID */
  upi: { payeeAddress: string; payeeName: string } | null;
  restaurantName: string;
  branchName: string;
  tableLabel: string | null;
  items: Array<{ name: string; quantity: number; priceInSmallestUnit: number }>;
  subtotalInSmallestUnit: number;
  totalInSmallestUnit: number;
  createdAt: string;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
}

export interface GuestOrderCreatedResponse {
  order: PublicOrderTrackingDTO;
  trackingToken: string;
}

export function resolvePublicQR(token: string): Promise<PublicQRResolution> {
  return apiGet<PublicQRResolution>(`/api/public/qr/${encodeURIComponent(token)}`);
}

export function getPublicMenu(slug: string, branchId: string): Promise<PublicMenuResponse> {
  return apiGet<PublicMenuResponse>(`/api/public/restaurants/${encodeURIComponent(slug)}/branches/${encodeURIComponent(branchId)}/menu`);
}

export function createGuestOrder(input: CreateGuestOrderInput): Promise<GuestOrderCreatedResponse> {
  return apiPost<GuestOrderCreatedResponse>('/api/public/orders', input);
}

export function trackGuestOrder(trackingToken: string): Promise<PublicOrderTrackingDTO> {
  return apiGet<PublicOrderTrackingDTO>(`/api/public/orders/track/${encodeURIComponent(trackingToken)}`);
}

/** Guest says they paid by UPI. Only flags the order; staff confirm the money arrived. */
export function claimUpiPayment(trackingToken: string): Promise<PublicOrderTrackingDTO> {
  return apiPost<PublicOrderTrackingDTO>(`/api/public/orders/track/${encodeURIComponent(trackingToken)}/upi-paid`);
}

/**
 * Payment status enum (matches backend)
 */
export type PaymentStatus = 'PENDING' | 'PAID' | 'REFUNDED' | 'FAILED';

/**
 * Order acceptance mode enum (matches backend)
 */
export type OrderAcceptanceMode = 'AUTO_ACCEPT' | 'MANUAL_ACCEPT';

/**
 * Order item modifier DTO
 */
export interface OrderItemModifierDTO {
  id: string;
  snapshotName: string;
  priceInSmallestUnit: number;
}

/**
 * Order item DTO
 */
export interface OrderItemDTO {
  id: string;
  menuItemId: string | null;
  snapshotName: string;
  snapshotDescription: string | null;
  priceInSmallestUnit: number;
  quantity: number;
  lineSubtotalInSmallestUnit: number;
  specialInstructions: string | null;
  modifiers: OrderItemModifierDTO[];
}

/**
 * Full order DTO from backend
 */
export interface OrderDTO {
  id: string;
  restaurantId: string;
  branchId: string;
  tableId: string | null;
  source: OrderSource;
  orderType: OrderType;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  acceptanceMode: OrderAcceptanceMode | null;
  tokenNumber: number | null;
  kot: KotSummary | null;
  tableLabel: string | null;
  /** Guest pressed "I have paid" (UPI); check before confirming */
  upiClaimedAt: string | null;
  /** Set once paid: method, time and the staff member who confirmed it */
  payment: { method: 'CASH' | 'UPI' | 'CARD' | 'ONLINE' | 'PLATFORM'; paidAt: string | null; confirmedBy: string | null } | null;
  /** Zomato/Swiggy order number for orders typed in by staff */
  externalOrderId: string | null;
  /** Staff member who entered the order (null for customer QR orders) */
  createdBy: { id: string; name: string } | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  customerId: string | null;
  specialInstructions: string | null;
  subtotalInSmallestUnit: number;
  discountInSmallestUnit: number;
  taxInSmallestUnit: number;
  totalInSmallestUnit: number;
  createdAt: string;
  updatedAt: string;
  acceptedAt: string | null;
  preparingAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  completedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
  items: OrderItemDTO[];
}

/**
 * Staff POS order input. Prices and financial totals are intentionally omitted;
 * the backend resolves current menu/modifier prices and calculates totals.
 */
export interface CreatePOSOrderInput {
  branchId: string;
  tableId?: string;
  orderType: OrderType;
  /** Where the order came from: counter (POS), phone, or typed in from Zomato/Swiggy */
  source?: 'POS' | 'ZOMATO' | 'SWIGGY' | 'PHONE';
  /** Zomato/Swiggy order number (required for those sources) */
  externalOrderId?: string;
  /** Zomato/Swiggy: paid online on the platform (default true) or cash on delivery */
  paidOnPlatform?: boolean;
  /** Zomato/Swiggy: order value on the platform bill, when it differs from menu prices (paise) */
  platformTotalInSmallestUnit?: number;
  items: Array<{
    menuItemId: string;
    quantity: number;
    modifiers?: Array<{ modifierOptionId: string }>;
    specialInstructions?: string;
  }>;
  /** Required at the counter; optional for Zomato/Swiggy */
  customer: {
    name?: string;
    phone?: string;
    email?: string;
  };
  specialInstructions?: string;
  submissionToken?: string;
}

/**
 * Order list item (summary)
 */
export interface OrderListItem {
  id: string;
  source: OrderSource;
  orderType: OrderType;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  customerName: string;
  customerPhone: string;
  totalInSmallestUnit: number;
  itemCount: number;
  createdAt: string;
  tableLabel?: string;
  tokenNumber: number | null;
  kot: KotSummary | null;
  upiClaimedAt: string | null;
  externalOrderId: string | null;
}

// ============================================================================
// KOT (KITCHEN ORDER TICKETS)
// ============================================================================

/** The kitchen ticket attached to an accepted order. */
export interface KotSummary {
  id: string;
  kotNumber: number;
  printedAt: string | null;
  printCount: number;
}

/** Everything a printed kitchen slip shows (no prices). */
export interface KotPrintDTO {
  id: string;
  kotNumber: number;
  businessDate: string;
  createdAt: string;
  printedAt: string | null;
  printCount: number;
  duplicate: boolean;
  restaurantName: string;
  branchId: string;
  branchName: string;
  order: {
    id: string;
    orderNumber: string;
    tokenNumber: number | null;
    externalOrderId: string | null;
    orderType: OrderType;
    source: OrderSource;
    status: OrderStatus;
    tableLabel: string | null;
    customerName: string;
    specialInstructions: string | null;
    items: Array<{ name: string; quantity: number; modifiers: string[]; specialInstructions: string | null }>;
  };
}

/** Unprinted kitchen tickets (oldest first) for a print station. */
export function getPendingKots(restaurantId: string, branchId?: string): Promise<{ kots: KotPrintDTO[] }> {
  const qs = branchId ? `?branchId=${encodeURIComponent(branchId)}` : '';
  return apiGet<{ kots: KotPrintDTO[] }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/kots/pending${qs}`);
}

/** Claim a ticket for printing. Only print it when `claimed` is true. */
export function claimKot(restaurantId: string, kotId: string): Promise<{ claimed: boolean; kot: KotPrintDTO }> {
  return apiPost<{ claimed: boolean; kot: KotPrintDTO }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/kots/${encodeURIComponent(kotId)}/claim`);
}

/** Another copy of a ticket (marked DUPLICATE when it was printed before). */
export function reprintKot(restaurantId: string, kotId: string): Promise<{ kot: KotPrintDTO }> {
  return apiPost<{ kot: KotPrintDTO }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/kots/${encodeURIComponent(kotId)}/reprint`);
}

/**
 * Order status history entry
 */
export interface OrderStatusHistoryEntry {
  status: OrderStatus;
  changedBy: string | null;
  reason: string | null;
  createdAt: string;
}

/**
 * Order list query parameters
 */
export interface OrderListQuery {
  page?: number;
  pageSize?: number;
  status?: OrderStatus;
  source?: OrderSource;
  branchId?: string;
  startDate?: string;
  endDate?: string;
}

/**
 * Paginated order list response
 */
export interface PaginatedOrderResponse {
  success: true;
  data: OrderListItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

/**
 * Update order status input
 */
export interface UpdateOrderStatusInput {
  status: OrderStatus;
  reason?: string;
}

/**
 * Valid status transitions (matches backend)
 */
export const VALID_ORDER_STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  NEW: ['ACCEPTED', 'REJECTED', 'CANCELLED'],
  ACCEPTED: ['PREPARING', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['SERVED', 'CANCELLED'],
  SERVED: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
  REJECTED: [],
};

/**
 * Check if a status transition is valid
 */
export function isValidOrderStatusTransition(currentStatus: OrderStatus, newStatus: OrderStatus): boolean {
  return VALID_ORDER_STATUS_TRANSITIONS[currentStatus].includes(newStatus);
}

/**
 * Get orders for a restaurant with optional filters
 */
export async function getOrders(
  restaurantId: string,
  query?: OrderListQuery
): Promise<PaginatedOrderResponse> {
  const params = new URLSearchParams();
  
  if (query?.page) params.set('page', query.page.toString());
  if (query?.pageSize) params.set('pageSize', query.pageSize.toString());
  if (query?.status) params.set('status', query.status);
  if (query?.source) params.set('source', query.source);
  if (query?.branchId) params.set('branchId', query.branchId);
  if (query?.startDate) params.set('startDate', query.startDate);
  if (query?.endDate) params.set('endDate', query.endDate);
  
  const queryString = params.toString();
  const url = `/api/restaurants/${restaurantId}/orders${queryString ? `?${queryString}` : ''}`;
  
  const response = await fetch(buildUrl(url), {
    method: 'GET',
    headers: { 'Accept': 'application/json' },
    credentials: 'include',
  });
  
  if (!response.ok) {
    const contentType = response.headers.get('content-type');
    if (contentType?.includes('application/json')) {
      const errorJson = await response.json();
      throw new ApiError(
        errorJson.error?.message || 'Failed to fetch orders',
        response.status,
        errorJson.error?.details
      );
    }
    throw new ApiError(response.statusText || 'Failed to fetch orders', response.status);
  }
  
  return response.json() as Promise<PaginatedOrderResponse>;
}

/** An order that was created or changed, as returned by the order feed. */
export interface OrderFeedItem extends OrderListItem {
  branchId: string;
  updatedAt: string;
}

export interface OrderFeedResponse {
  /** Server clock; pass it back as `since` on the next poll */
  serverTime: string;
  orders: OrderFeedItem[];
}

/**
 * Orders created or updated after `since` (live updates for the portals).
 * Without `since`, only returns the server time to start watching from.
 */
export async function getOrderFeed(
  restaurantId: string,
  options: { since?: string; branchId?: string } = {}
): Promise<OrderFeedResponse> {
  const params = new URLSearchParams();
  if (options.since) params.set('since', options.since);
  if (options.branchId) params.set('branchId', options.branchId);
  const qs = params.toString();
  return apiGet<OrderFeedResponse>(
    `/api/restaurants/${encodeURIComponent(restaurantId)}/orders/feed${qs ? `?${qs}` : ''}`
  );
}

// ============================================================================
// TABLE BOARD, COUNTER PAYMENTS, DAY SUMMARY
// ============================================================================

export type TableState = 'NEW_ORDER' | 'PREPARING' | 'READY' | 'SERVED' | 'PAID' | 'OCCUPIED' | 'EMPTY';

export interface BoardTable {
  id: string;
  label: string;
  capacity: number | null;
  isOccupied: boolean;
  state: TableState;
  openTotal: number;
  dueTotal: number;
  orders: Array<{ id: string; status: OrderStatus; paymentStatus: string; total: number; createdAt: string; customerName: string }>;
  since: string | null;
}

export function getTableBoard(restaurantId: string, branchId: string): Promise<BoardTable[]> {
  return apiGet<BoardTable[]>(`/api/restaurants/${encodeURIComponent(restaurantId)}/branches/${encodeURIComponent(branchId)}/tables/board`);
}

export function clearTable(restaurantId: string, branchId: string, tableId: string): Promise<{ cleared: boolean }> {
  return apiPost<{ cleared: boolean }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/branches/${encodeURIComponent(branchId)}/tables/${encodeURIComponent(tableId)}/clear`);
}

export type CounterPaymentMethod = 'CASH' | 'UPI' | 'CARD';

/** Record that an order was paid in full at the counter. */
export function recordOrderPayment(restaurantId: string, orderId: string, method: CounterPaymentMethod): Promise<OrderDTO> {
  return apiPost<OrderDTO>(`/api/restaurants/${encodeURIComponent(restaurantId)}/orders/${encodeURIComponent(orderId)}/payment`, { method });
}

export interface DaySummary {
  date: string;
  tz: string;
  totalSales: number;
  orders: number;
  collected: { cash: number; online: number; total: number; payments: number };
  unpaid: number;
  unpaidOrders: number;
}

export function getDaySummary(restaurantId: string, options: { tz: string; branchId?: string }): Promise<DaySummary> {
  const params = new URLSearchParams({ tz: options.tz });
  if (options.branchId) params.set('branchId', options.branchId);
  return apiGet<DaySummary>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reports/today?${params}`);
}

// ============================================================================
// MENU PHOTO IMPORT
// ============================================================================

export interface DraftMenuItem {
  name: string;
  description: string | null;
  /** rupees; null when no price could be read */
  price: number | null;
  category: string | null;
  foodType: 'VEG' | 'NON_VEG' | null;
  /** a dish with this name is already on the menu */
  duplicate: boolean;
}

export interface MenuImportCommitItem {
  name: string;
  description?: string | null;
  priceInSmallestUnit: number;
  category?: string | null;
  foodType?: 'VEG' | 'NON_VEG' | null;
}

export interface MenuImportCommitResult {
  created: number;
  skipped: Array<{ name: string; reason: string }>;
  categoriesCreated: string[];
}

const menuImportPath = (restaurantId: string) => `/api/restaurants/${encodeURIComponent(restaurantId)}/menu-import`;

export function getMenuImportStatus(restaurantId: string): Promise<{ enabled: boolean }> {
  return apiGet<{ enabled: boolean }>(`${menuImportPath(restaurantId)}/status`);
}

/** Read ONE menu photo (base64 without the data: prefix). Saves nothing. */
export function extractMenuFromPhoto(
  restaurantId: string,
  image: { mimeType: string; data: string }
): Promise<{ items: DraftMenuItem[] }> {
  return apiPost<{ items: DraftMenuItem[] }>(`${menuImportPath(restaurantId)}/extract`, { image });
}

export function commitMenuImport(restaurantId: string, items: MenuImportCommitItem[]): Promise<MenuImportCommitResult> {
  return apiPost<MenuImportCommitResult>(`${menuImportPath(restaurantId)}/commit`, { items });
}

// ============================================================================
// SALES & ANALYTICS
// ============================================================================

export interface SalesReport {
  range: { from: string; to: string; tz: string; days: number };
  summary: {
    totalSales: number;
    orders: number;
    averageOrderValue: number;
    itemsSold: number;
    pendingOrders: number;
    pendingValue: number;
    lostOrders: number;
    lostValue: number;
  };
  /** payments recorded in the range */
  collected: { cash: number; online: number; total: number; payments: number };
  previous: { from: string; to: string; totalSales: number; orders: number };
  daily: Array<{ date: string; sales: number; orders: number }>;
  weekly: Array<{ weekStart: string; sales: number; orders: number }>;
  hourly: Array<{ hour: number; orders: number; sales: number }>;
  bySource: Array<{ source: string; orders: number; sales: number }>;
  byStatus: Array<{ status: string; orders: number; value: number }>;
  byOrderType: Array<{ orderType: string; orders: number; sales: number }>;
  items: Array<{
    menuItemId: string | null;
    name: string;
    category: string | null;
    quantity: number;
    sales: number;
    orders: number;
    isActive: boolean;
  }>;
}

/** Sales report for local calendar days `from`..`to` (YYYY-MM-DD). */
/** One order in the Sales Excel export (all statuses), with items and payment. */
export interface ExportOrderRow {
  orderNumber: string;
  createdAt: string;
  branchName: string;
  source: string;
  externalOrderId: string | null;
  orderType: string;
  status: string;
  tableLabel: string | null;
  tokenNumber: number | null;
  customerName: string;
  customerPhone: string | null;
  enteredBy: string | null;
  itemCount: number;
  subtotal: number;
  discount: number;
  total: number;
  paymentStatus: string;
  paymentMethod: string | null;
  paidAt: string | null;
  paymentConfirmedBy: string | null;
  cancellationReason: string | null;
  items: Array<{ name: string; quantity: number; unitPrice: number; lineTotal: number; modifiers: string[] }>;
}

export function getOrdersForExport(
  restaurantId: string,
  query: { from: string; to: string; tz: string; branchId?: string }
): Promise<{ orders: ExportOrderRow[]; truncated: boolean }> {
  const params = new URLSearchParams({ from: query.from, to: query.to, tz: query.tz });
  if (query.branchId) params.set('branchId', query.branchId);
  return apiGet<{ orders: ExportOrderRow[]; truncated: boolean }>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reports/orders?${params}`);
}

/** A Zomato/Swiggy order entered by staff, with who entered it and every detail. */
export interface ManualOrderRow {
  id: string;
  orderNumber: string;
  source: 'ZOMATO' | 'SWIGGY';
  externalOrderId: string | null;
  orderType: OrderType;
  status: OrderStatus;
  branchName: string;
  tokenNumber: number | null;
  kotNumber: number | null;
  kotPrintedAt: string | null;
  enteredAt: string;
  enteredBy: { name: string; email: string } | null;
  customerName: string;
  customerPhone: string | null;
  specialInstructions: string | null;
  items: Array<{ name: string; quantity: number; lineTotalInSmallestUnit: number; modifiers: string[]; note: string | null }>;
  menuValueInSmallestUnit: number;
  billInSmallestUnit: number;
  differenceInSmallestUnit: number;
  paidOnPlatform: boolean;
  paymentStatus: PaymentStatus;
  payment: { method: string; amountInSmallestUnit: number; paidAt: string | null; recordedBy: string | null } | null;
  cancelledAt: string | null;
  cancellationReason: string | null;
}

export interface ManualOrdersReport {
  from: string;
  to: string;
  totals: Array<{ source: 'ZOMATO' | 'SWIGGY'; orders: number; cancelled: number; billTotal: number; paidOnline: number; cashOnDelivery: number; unpaid: number }>;
  orders: ManualOrderRow[];
  truncated: boolean;
}

/** Zomato/Swiggy orders typed in by staff in a date range (admin / manager). */
export function getManualOrders(
  restaurantId: string,
  query: { from: string; to: string; tz: string; branchId?: string; source?: 'ZOMATO' | 'SWIGGY' }
): Promise<ManualOrdersReport> {
  const params = new URLSearchParams({ from: query.from, to: query.to, tz: query.tz });
  if (query.branchId) params.set('branchId', query.branchId);
  if (query.source) params.set('source', query.source);
  return apiGet<ManualOrdersReport>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reports/manual-orders?${params}`);
}

export function getSalesReport(
  restaurantId: string,
  query: { from: string; to: string; tz: string; branchId?: string }
): Promise<SalesReport> {
  const params = new URLSearchParams({ from: query.from, to: query.to, tz: query.tz });
  if (query.branchId) params.set('branchId', query.branchId);
  return apiGet<SalesReport>(`/api/restaurants/${encodeURIComponent(restaurantId)}/reports/sales?${params}`);
}

/** Create a staff POS order using the backend-authoritative pricing contract. */
export async function createPOSOrder(
  restaurantId: string,
  branchId: string,
  input: CreatePOSOrderInput
): Promise<OrderDTO> {
  return apiPost<OrderDTO>(
    `/api/restaurants/${restaurantId}/branches/${branchId}/orders`,
    input
  );
}

/**
 * Get a single order by ID
 */
export async function getOrder(restaurantId: string, orderId: string): Promise<OrderDTO> {
  return apiGet<OrderDTO>(`/api/restaurants/${restaurantId}/orders/${orderId}`);
}

/**
 * Update order status
 */
export async function updateOrderStatus(
  restaurantId: string,
  orderId: string,
  input: UpdateOrderStatusInput
): Promise<OrderDTO> {
  return apiPatch<OrderDTO>(`/api/restaurants/${restaurantId}/orders/${orderId}/status`, input);
}

/**
 * Accept an order
 */
export async function acceptOrder(restaurantId: string, orderId: string): Promise<OrderDTO> {
  return apiPost<OrderDTO>(`/api/restaurants/${restaurantId}/orders/${orderId}/accept`);
}

/**
 * Reject an order
 */
export async function rejectOrder(
  restaurantId: string,
  orderId: string,
  reason?: string
): Promise<OrderDTO> {
  return apiPost<OrderDTO>(`/api/restaurants/${restaurantId}/orders/${orderId}/reject`, { reason });
}

/**
 * Cancel an order
 */
export async function cancelOrder(
  restaurantId: string,
  orderId: string,
  reason?: string
): Promise<OrderDTO> {
  return apiPost<OrderDTO>(`/api/restaurants/${restaurantId}/orders/${orderId}/cancel`, { reason });
}

/**
 * Get order status history
 */
export async function getOrderHistory(
  restaurantId: string,
  orderId: string
): Promise<OrderStatusHistoryEntry[]> {
  return apiGet<OrderStatusHistoryEntry[]>(`/api/restaurants/${restaurantId}/orders/${orderId}/history`);
}
