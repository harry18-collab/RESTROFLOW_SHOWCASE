/**
 * Restaurant Module - Milestone 13
 */

export { default as restaurantRoutes } from './restaurant.routes.js';
export * from './restaurant.types.js';
export * from './restaurant.service.js';
// Note: Validation types are re-exported from types, so we exclude duplicate exports
export { validateUpdateRestaurant } from './restaurant.validation.js';
