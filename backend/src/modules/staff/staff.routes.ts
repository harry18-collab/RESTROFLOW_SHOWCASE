/**
 * Staff Routes
 * Mounted at /api/restaurants/:restaurantId/staff
 * Only a Restaurant Admin of this restaurant (or a Super Admin) may manage staff.
 */

import { Router } from 'express';
import {
  requireAuth,
  requireRestaurantAccess,
  requireRestaurantAdminAccess,
} from '../../middleware/auth.middleware.js';
import * as controller from './staff.controller.js';
import { demoGuard, isChange } from '../demo/index.js';

const router = Router({ mergeParams: true });

router.use(requireAuth);
router.use(requireRestaurantAccess);
router.use(requireRestaurantAdminAccess);
// The demo logins are shared: nobody may add accounts, change roles or passwords there.
router.use(demoGuard('Staff accounts are locked in the live demo, so every visitor gets the same one-click logins.', isChange));

/** GET / - list staff members of the restaurant */
router.get('/', controller.listStaff);

/** POST / - create a staff account { name, email, password, role, branchId } */
router.post('/', controller.createStaff);

/** PATCH /:userId - update { name?, role?, branchId? } */
router.patch('/:userId', controller.updateStaff);

/** POST /:userId/deactivate - disable access and revoke sessions */
router.post('/:userId/deactivate', controller.deactivateStaff);

/** POST /:userId/reactivate - restore access */
router.post('/:userId/reactivate', controller.reactivateStaff);

/** POST /:userId/reset-password - { password }; revokes sessions */
router.post('/:userId/reset-password', controller.resetStaffPassword);

export default router;
