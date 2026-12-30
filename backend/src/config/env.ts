import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

interface EnvConfig {
  nodeEnv: string;
  port: number;
  databaseUrl: string;
  frontendUrl: string;
  
  // JWT Configuration
  jwtSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  jwtExpiresIn: string;
  jwtRefreshExpiresIn: string;
  
  // Cookie Configuration
  cookieDomain: string | undefined;
  cookieSecure: boolean;
  cookieSameSite: 'strict' | 'lax' | 'none';
}

function validateEnv(): EnvConfig {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const port = parseInt(process.env.PORT || '5000', 10);
  const databaseUrl = process.env.DATABASE_URL;
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173';

  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is required');
  }

  if (isNaN(port)) {
    throw new Error('PORT must be a valid number');
  }

  if (nodeEnv === 'production') {
    if (!process.env.FRONTEND_URL || !isHttpsOrigin(frontendUrl)) {
      throw new Error('FRONTEND_URL must be set to the exact HTTPS frontend origin in production');
    }
    if (process.env.PUBLIC_URL && !isHttpsOrigin(process.env.PUBLIC_URL)) {
      throw new Error('PUBLIC_URL must be a valid HTTPS origin when set in production');
    }
    // PUBLIC_URL is optional — if absent, QR menu links fall back to FRONTEND_URL
    if (!process.env.PUBLIC_URL) {
      console.warn(
        '⚠️  PUBLIC_URL not set: QR menu links will use FRONTEND_URL as base URL.'
      );
    }
  }

  // JWT Configuration
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    if (nodeEnv === 'production') {
      throw new Error('JWT_SECRET environment variable is required in production');
    }
    // Development fallback (never use in production)
    console.warn('⚠️  WARNING: Using default JWT_SECRET. Set JWT_SECRET in production!');
  }
  
  // Validate JWT secret length for security
  const secretValue = jwtSecret || 'dev-secret-min-32-chars-required!!';
  if (secretValue.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters for security');
  }

  const jwtIssuer = process.env.JWT_ISSUER || 'restroflow';
  const jwtAudience = process.env.JWT_AUDIENCE || 'restroflow-api';
  const jwtExpiresIn = process.env.JWT_EXPIRES_IN || '15m';
  const jwtRefreshExpiresIn = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

  // Validate expiry format
  const expiryRegex = /^\d+[smhd]$/;
  if (!expiryRegex.test(jwtExpiresIn)) {
    throw new Error('JWT_EXPIRES_IN must be in format: number + unit (s/m/h/d), e.g., 15m');
  }
  if (!expiryRegex.test(jwtRefreshExpiresIn)) {
    throw new Error('JWT_REFRESH_EXPIRES_IN must be in format: number + unit (s/m/h/d), e.g., 7d');
  }

  // Cookie Configuration
  const cookieDomain = process.env.COOKIE_DOMAIN || undefined;
  const cookieSecure = nodeEnv === 'production' || process.env.COOKIE_SECURE === 'true';
  
  // SameSite configuration
  let cookieSameSite: 'strict' | 'lax' | 'none' = 'lax';
  const sameSiteEnv = process.env.COOKIE_SAMESITE?.toLowerCase();
  if (sameSiteEnv === 'strict' || sameSiteEnv === 'lax' || sameSiteEnv === 'none') {
    cookieSameSite = sameSiteEnv;
  }
  
  // SameSite=None requires Secure
  if (cookieSameSite === 'none' && !cookieSecure) {
    throw new Error('COOKIE_SAMESITE=none requires COOKIE_SECURE=true');
  }

  return {
    nodeEnv,
    port,
    databaseUrl,
    frontendUrl,
    jwtSecret: secretValue,
    jwtIssuer,
    jwtAudience,
    jwtExpiresIn,
    jwtRefreshExpiresIn,
    cookieDomain,
    cookieSecure,
    cookieSameSite,
  };
}

function isHttpsOrigin(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && parsed.origin === value.replace(/\/$/, '');
  } catch {
    return false;
  }
}

export const env = validateEnv();
