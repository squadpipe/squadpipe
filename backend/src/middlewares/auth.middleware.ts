import crypto from 'crypto';
import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import { UserRole } from '@prisma/client';
import { prisma } from '../config/prisma.config';
import { getJwtAccessSecret } from '../config/jwt.config';
import { userService } from '../services/user.service';
import {
  getPlatformAdminAuthConfigPure,
  getPlatformAdminCookieFromRequest,
  verifyPlatformAdminSessionToken,
  type PlatformAdminPrincipal,
} from '../platform-admin/platformAdminAuth.service';

export interface AuthenticatedUser {
  id: string;
  email: string;
  role: UserRole;
  fullName: string;
  agencyName?: string;
  tenantId: string;
  rateMasked: boolean;
  canManageBilling: boolean;
  tokenVersion?: number;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
      platformAdmin?: PlatformAdminPrincipal;
    }
  }
}

export const authenticateJwt = async (req: Request, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    // Allow headerless dev convenience ONLY in local development/test unless explicitly disabled
    const nodeEnv = String(process.env.NODE_ENV || '').trim().toLowerCase();
    const isLocalDevOrTest = nodeEnv === 'development' || nodeEnv === 'test';
    const devFallbackAllowed =
      isLocalDevOrTest && String(process.env.ALLOW_DEV_HEADERLESS_AUTH ?? '').trim().toLowerCase() !== 'false';
    if (devFallbackAllowed && !authHeader) {
      req.user = {
        id: 'usr_admin',
        email: 'j.miller@squadpipe.com',
        role: UserRole.ADMINISTRATOR,
        fullName: 'Johnathan Miller',
        agencyName: 'SquadPipe Staffing',
        tenantId: 'squadpipe-agency',
        rateMasked: false,
        canManageBilling: true,
        tokenVersion: 0
      };
      return next();
    }
    return res.status(401).json({ success: false, message: 'Authentication required. Missing Bearer token.' });
  }

  const token = authHeader.split(' ')[1];
  const secret = getJwtAccessSecret();

  try {
    const decoded = jwt.verify(token, secret) as AuthenticatedUser;
    const dbUser = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: {
        id: true,
        email: true,
        role: true,
        fullName: true,
        agencyName: true,
        tenantId: true,
        rateMasked: true,
        canManageBilling: true,
        status: true,
        tokenVersion: true
      }
    });

    if (!dbUser) {
      return res.status(401).json({ success: false, message: 'Session is no longer valid.' });
    }

    if (dbUser.status === 'SUSPENDED') {
      return res.status(403).json({ success: false, message: 'Account suspended. Contact your workspace administrator.' });
    }

    const tokenVersionMatches =
      typeof decoded.tokenVersion === 'number'
        ? decoded.tokenVersion === dbUser.tokenVersion
        : dbUser.tokenVersion === 0;

    if (!tokenVersionMatches) {
      return res.status(401).json({ success: false, message: 'Session expired or signed out. Please sign in again.' });
    }

    req.user = {
      id: dbUser.id,
      email: dbUser.email,
      role: dbUser.role,
      fullName: dbUser.fullName,
      agencyName: dbUser.agencyName,
      tenantId: dbUser.tenantId || 'squadpipe-agency',
      rateMasked: dbUser.rateMasked,
      canManageBilling: Boolean(dbUser.canManageBilling),
      tokenVersion: dbUser.tokenVersion
    };
    next();
  } catch (err) {
    return res.status(401).json({ success: false, message: 'Invalid or expired access token.' });
  }
};

export const requireRole = (allowedRoles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user || !allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ success: false, message: 'Insufficient role permissions for this operation.' });
    }
    next();
  };
};

export function canUserManageBillingPure(params: {
  role?: UserRole | string | null;
  isSuperAdmin?: boolean;
  canManageBilling?: boolean;
}): boolean {
  const roleUpper = String(params.role || '').trim().toUpperCase();
  if (roleUpper !== 'ADMINISTRATOR') return false;
  return Boolean(params.isSuperAdmin || params.canManageBilling);
}

export const requireBillingManager = async (req: Request, res: Response, next: NextFunction) => {
  if (!req.user || req.user.role !== UserRole.ADMINISTRATOR) {
    return res.status(403).json({ success: false, message: 'Insufficient role permissions for this operation.' });
  }
  const tenantId = req.user.tenantId || 'squadpipe-agency';
  const isSuperAdmin = await userService.isSuperAdmin(tenantId, req.user.id).catch(() => false);
  if (
    !canUserManageBillingPure({
      role: req.user.role,
      isSuperAdmin,
      canManageBilling: req.user.canManageBilling,
    })
  ) {
    return res.status(403).json({
      success: false,
      code: 'BILLING_PERMISSION_REQUIRED',
      message:
        'Only the Workspace Super Admin or an Administrator granted billing permission can make billing changes.',
    });
  }
  next();
};

export const requireUnmaskedRates = (req: Request, res: Response, next: NextFunction) => {
  if (req.user?.rateMasked) {
    return res.status(403).json({
      success: false,
      message: 'Commercial rate clearance is required to create, modify, or remove billable placements.',
    });
  }
  next();
};

/**
 * Pure constant-time check for server/partner platform provisioning calls.
 * Fails closed unless a secret of at least 24 characters is configured.
 */
export function verifyPlatformAdminSecretPure(
  configuredSecret: string | undefined,
  providedSecret: string | undefined
): { authorized: boolean; statusCode: number; message?: string } {
  const expected = String(configuredSecret || '').trim();
  if (!expected || expected.length < 24) {
    return {
      authorized: false,
      statusCode: 503,
      message: 'Platform admin provisioning API is disabled (PLATFORM_ADMIN_SECRET not configured).',
    };
  }
  const provided = String(providedSecret || '').trim();
  if (!provided) {
    return {
      authorized: false,
      statusCode: 401,
      message: 'Missing platform admin key.',
    };
  }

  const expectedDigest = crypto.createHash('sha256').update(expected, 'utf8').digest();
  const providedDigest = crypto.createHash('sha256').update(provided, 'utf8').digest();
  if (!crypto.timingSafeEqual(expectedDigest, providedDigest)) {
    return {
      authorized: false,
      statusCode: 403,
      message: 'Invalid platform admin key.',
    };
  }

  return { authorized: true, statusCode: 200 };
}

const FAILED_PLATFORM_AUTH_WINDOW_MS = 15 * 60 * 1000;
const FAILED_PLATFORM_AUTH_MAX = 20;
const failedPlatformAuthBuckets = new Map<string, { count: number; resetAt: number }>();

function recordFailedPlatformAuthAttempt(clientKey: string): { blocked: boolean; retryAfterSec: number } {
  const now = Date.now();
  if (failedPlatformAuthBuckets.size > 2000) {
    for (const [key, bucket] of failedPlatformAuthBuckets.entries()) {
      if (bucket.resetAt <= now) {
        failedPlatformAuthBuckets.delete(key);
      }
    }
    if (failedPlatformAuthBuckets.size > 2000) {
      failedPlatformAuthBuckets.clear();
    }
  }
  const existing = failedPlatformAuthBuckets.get(clientKey);
  if (!existing || existing.resetAt <= now) {
    failedPlatformAuthBuckets.set(clientKey, {
      count: 1,
      resetAt: now + FAILED_PLATFORM_AUTH_WINDOW_MS,
    });
    return { blocked: false, retryAfterSec: 0 };
  }
  existing.count += 1;
  if (existing.count > FAILED_PLATFORM_AUTH_MAX) {
    return {
      blocked: true,
      retryAfterSec: Math.max(1, Math.ceil((existing.resetAt - now) / 1000)),
    };
  }
  return { blocked: false, retryAfterSec: 0 };
}

export function resolvePlatformAdminRequestAuthPure(params: {
  headerKey?: string;
  bearerToken?: string;
  cookieToken?: string;
  env?: Record<string, string | undefined>;
}):
  | { authorized: true; principal: PlatformAdminPrincipal }
  | { authorized: false; statusCode: number; message: string; countAsFailure: boolean } {
  const env = params.env || process.env;
  const headerKey = String(params.headerKey || '').trim();
  const bearerToken = String(params.bearerToken || '').trim();
  const cookieToken = String(params.cookieToken || '').trim();

  // 1. Signed Email OTP / Dev-Bypass Admin Session Token (cookie or Bearer JWT)
  for (const sessionCandidate of [cookieToken, bearerToken]) {
    if (!sessionCandidate) continue;
    const sessionPrincipal = verifyPlatformAdminSessionToken(sessionCandidate, env);
    if (sessionPrincipal) {
      return { authorized: true, principal: sessionPrincipal };
    }
  }

  // 2. Server-to-server X-Platform-Admin-Key (or Bearer secret for script compatibility)
  const keyCandidate = headerKey || bearerToken;
  if (headerKey) {
    const keyCheck = verifyPlatformAdminSecretPure(env.PLATFORM_ADMIN_SECRET, headerKey);
    if (keyCheck.authorized) {
      return {
        authorized: true,
        principal: {
          email: 'platform-admin-key',
          authMethod: 'admin_key',
          label: 'api-key',
        },
      };
    }
    return {
      authorized: false,
      statusCode: keyCheck.statusCode,
      message: keyCheck.message || 'Invalid platform admin key.',
      countAsFailure: keyCheck.statusCode === 403,
    };
  }

  if (bearerToken && getPlatformAdminAuthConfigPure(env).adminKeyConfigured) {
    const bearerSecretCheck = verifyPlatformAdminSecretPure(env.PLATFORM_ADMIN_SECRET, bearerToken);
    if (bearerSecretCheck.authorized) {
      return {
        authorized: true,
        principal: {
          email: 'platform-admin-key',
          authMethod: 'admin_key',
          label: 'api-key',
        },
      };
    }
  }

  const config = getPlatformAdminAuthConfigPure(env);
  if (!config.adminKeyConfigured && !config.otpConfigured) {
    return {
      authorized: false,
      statusCode: 503,
      message:
        'Platform admin console API is disabled (configure PLATFORM_ADMIN_EMAILS or PLATFORM_ADMIN_SECRET).',
      countAsFailure: false,
    };
  }

  if (!keyCandidate && !cookieToken) {
    return {
      authorized: false,
      statusCode: 401,
      message: 'Platform admin authentication required.',
      countAsFailure: false,
    };
  }

  return {
    authorized: false,
    statusCode: 403,
    message: 'Invalid or expired platform admin session.',
    countAsFailure: true,
  };
}

export const requirePlatformAdmin = (req: Request, res: Response, next: NextFunction) => {
  const headerKey = req.header('X-Platform-Admin-Key') || undefined;
  const authHeader = req.header('Authorization');
  const bearerToken =
    authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : undefined;
  const cookieToken = getPlatformAdminCookieFromRequest(req) || undefined;

  const clientKey =
    (typeof req.headers['cf-connecting-ip'] === 'string'
      ? req.headers['cf-connecting-ip'].trim()
      : '') ||
    req.ip ||
    req.socket?.remoteAddress ||
    'anonymous';

  const result = resolvePlatformAdminRequestAuthPure({
    headerKey,
    bearerToken,
    cookieToken,
  });

  if (!result.authorized) {
    if (result.countAsFailure) {
      const throttle = recordFailedPlatformAuthAttempt(clientKey);
      if (throttle.blocked) {
        res.setHeader('Retry-After', String(throttle.retryAfterSec));
        return res.status(429).json({
          success: false,
          message: 'Too many invalid platform admin authentication attempts. Please try again later.',
        });
      }
    }
    return res.status(result.statusCode).json({ success: false, message: result.message });
  }

  req.platformAdmin = result.principal;
  next();
};

