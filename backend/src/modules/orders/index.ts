/**
 * Orders Module - Milestone 15
 * Exports for order management functionality
 */

export { publicOrderRoutes, orderRoutes, branchOrderRoutes } from './order.routes.js';
export type {
  OrderDTO,
  OrderListItem,
  OrderItemDTO,
  OrderItemModifierDTO,
  PublicOrderTrackingDTO,
  GuestOrderCreatedResponse,
  OrderWithRelations,
} from './order.types.js';
export {
  toOrderDTO,
  toOrderListItem,
  toPublicOrderTrackingDTO,
} from './order.types.js';
export {
  validateCreateGuestOrder,
  validateCreatePOSOrder,
  validateUpdateOrderStatus,
  validateOrderListQuery,
  isValidStatusTransition,
  VALID_STATUS_TRANSITIONS,
  normalizePhoneToE164,
  isValidE164,
} from './order.validation.js';
export type {
  CreateGuestOrderInput,
  CreatePOSOrderInput,
  UpdateOrderStatusInput,
  OrderListQuery,
} from './order.validation.js';
export * as orderService from './order.service.js';
