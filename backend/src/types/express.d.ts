/**
 * Express Type Augmentation - Milestone 12
 * Extends Express Request with authentication context
 */

import { AuthenticatedUser } from './auth.types.js';

declare global {
  namespace Express {
    interface Request {
      /**
       * Authenticated user context
       * Populated by requireAuth middleware
       * Undefined on unauthenticated routes
       */
      user?: AuthenticatedUser;
      
      /**
       * Current restaurant context (for tenant-scoped operations)
       * Set by requireRestaurantAccess middleware
       */
      restaurantId?: string;
      
      /**
       * Current branch context (for branch-scoped operations)
       * Set by requireBranchAccess middleware
       */
      branchId?: string;
    }
  }
}

export {};
