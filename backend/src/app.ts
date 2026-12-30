import express, { Application } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { initializeJwtConfig } from './utils/jwt.js';
import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';

// Milestone 13: Restaurant, Branch & Menu Management
import { restaurantRoutes } from './modules/restaurants/index.js';
import { branchRoutes } from './modules/branches/index.js';
import { categoryRoutes } from './modules/menu-categories/index.js';
import { itemRoutes } from './modules/menu-items/index.js';
import { modifierRoutes } from './modules/modifiers/index.js';
import { availabilityRoutes } from './modules/branch-availability/index.js';
import { publicMenuRoutes } from './modules/public-menu/index.js';

// Milestone 14: Table & QR Management
import { tableRoutes } from './modules/tables/index.js';
import { qrRoutes, tableQRRoutes } from './modules/qr-codes/index.js';
import { publicQRRoutes } from './modules/public-qr/index.js';

// Milestone 15: Order Management
import { publicOrderRoutes, orderRoutes, branchOrderRoutes } from './modules/orders/index.js';
import { apiRateLimiter } from './middleware/rateLimit.middleware.js';

// Staff Management (Restaurant-Admin-created accounts)
import { staffRoutes } from './modules/staff/index.js';
import { reportRoutes } from './modules/reports/index.js';
import { menuImportRoutes } from './modules/menu-import/index.js';
import { kotRoutes } from './modules/kots/index.js';
import { platformRoutes } from './modules/platform/index.js';
import { demoRoutes } from './modules/demo/index.js';

export function createApp(): Application {
  // Initialize JWT configuration
  initializeJwtConfig({
    secret: env.jwtSecret,
    issuer: env.jwtIssuer,
    audience: env.jwtAudience,
    accessExpiresIn: env.jwtExpiresIn,
    refreshExpiresIn: env.jwtRefreshExpiresIn,
  });

  const app = express();

  // Security middleware
  app.use(helmet());

  // CORS configuration
  app.use(
    cors({
      origin: env.frontendUrl,
      credentials: true, // Required for cookies
    })
  );

  // Cookie parser (before routes)
  app.use(cookieParser());

  // Body parsing middleware. Menu photo import parses its own (larger) bodies.
  const defaultJson = express.json();
  app.use((req, res, next) => (/\/menu-import\/(extract|commit)$/.test(req.path) ? next() : defaultJson(req, res, next)));
  app.use(express.urlencoded({ extended: true }));

  // Trust proxy for rate limiting (if behind reverse proxy)
  if (env.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  // Request logging in development
  if (env.nodeEnv === 'development') {
    app.use((req, _res, next) => {
      console.log(`${req.method} ${req.path}`);
      next();
    });
  }

  // API routes
  // Health is mounted first so it can report a broken shared rate-limit store.
  // It has its own small limiter. Every other /api route passes through the
  // shared (Redis) API limiter, which fails closed in production.
  app.use('/api', healthRoutes);
  app.use('/api', apiRateLimiter);
  app.use('/api/auth', authRoutes);
  // RestroFlow owner: onboard restaurants (platform admins only)
  app.use('/api/platform', platformRoutes);
  // Recruiter demo: one-click sign-in to a shared sample restaurant
  app.use('/api/demo', demoRoutes);

  // Milestone 13: Restaurant, Branch & Menu Management routes
  app.use('/api/restaurants', restaurantRoutes);
  app.use('/api/restaurants/:restaurantId/branches', branchRoutes);
  app.use('/api/restaurants/:restaurantId/categories', categoryRoutes);
  app.use('/api/restaurants/:restaurantId/items', itemRoutes);
  app.use('/api/restaurants/:restaurantId/modifier-groups', modifierRoutes);
  app.use('/api/restaurants/:restaurantId/branches/:branchId/availability', availabilityRoutes);
  
  // Milestone 14: Table & QR Management routes
  app.use('/api/restaurants/:restaurantId/branches/:branchId/tables', tableRoutes);
  app.use('/api/restaurants/:restaurantId/branches/:branchId/qr-codes', qrRoutes);
  app.use('/api/restaurants/:restaurantId/branches/:branchId/tables/:tableId/qr-codes', tableQRRoutes);
  
  // Milestone 15: Order Management routes
  app.use('/api/restaurants/:restaurantId/orders', orderRoutes);
  app.use('/api/restaurants/:restaurantId/branches/:branchId/orders', branchOrderRoutes);

  // Staff Management routes (Restaurant Admin only)
  app.use('/api/restaurants/:restaurantId/staff', staffRoutes);

  // Sales & analytics
  app.use('/api/restaurants/:restaurantId/reports', reportRoutes);

  // Menu photo import (AI reads a menu photo, admin reviews, then saves)
  app.use('/api/restaurants/:restaurantId/menu-import', menuImportRoutes);

  // Kitchen Order Tickets (kitchen print stations)
  app.use('/api/restaurants/:restaurantId/kots', kotRoutes);
  
  // Public API (no authentication required)
  app.use('/api/public', publicMenuRoutes);
  app.use('/api/public/qr', publicQRRoutes);
  app.use('/api/public/orders', publicOrderRoutes);

  // 404 handler
  app.use(notFoundHandler);

  // Global error handler
  app.use(errorHandler);

  return app;
}

// Vercel detects this file as the Express function entry. Export one app
// instance for warm serverless invocations; only server.ts opens a TCP listener.
const app = createApp();
export default app;
