import { Request, Response, NextFunction } from 'express';

export const securityHeadersMiddleware = (req: Request, res: Response, next: NextFunction) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-site');

  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  if (process.env.NODE_ENV === 'production' && (req.secure || forwardedProto === 'https')) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }

  next();
};

function parseCommaSeparatedOrigins(raw: string | undefined, isProd: boolean): string[] {
  return String(raw || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0 && !(isProd && origin === '*'));
}

export function getAllowedCorsOrigins(): string[] {
  const isProd = process.env.NODE_ENV === 'production';
  const configured = parseCommaSeparatedOrigins(process.env.CORS_ORIGIN, isProd);
  const platformAdminOrigins = parseCommaSeparatedOrigins(
    process.env.PLATFORM_ADMIN_CORS_ORIGIN,
    isProd
  );

  if (configured.length > 0) {
    return Array.from(new Set([...configured, ...platformAdminOrigins]));
  }

  const frontendUrl = (process.env.FRONTEND_URL || '').trim();
  if (isProd) {
    const prodOrigins = [...platformAdminOrigins];
    if (frontendUrl && frontendUrl !== '*') {
      prodOrigins.unshift(frontendUrl);
    }
    return Array.from(new Set(prodOrigins));
  }

  const devDefaults = [
    'http://localhost:3000',
    'http://127.0.0.1:3000',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5174',
  ];
  for (const extra of [...platformAdminOrigins, ...(frontendUrl ? [frontendUrl] : [])]) {
    if (extra && !devDefaults.includes(extra)) {
      devDefaults.push(extra);
    }
  }
  return devDefaults;
}

export function createCorsOriginChecker() {
  return (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // Allow non-browser / server-to-server requests with no Origin header
    if (!origin) {
      callback(null, true);
      return;
    }

    const allowed = getAllowedCorsOrigins();
    if (allowed.includes('*') || allowed.includes(origin)) {
      callback(null, true);
      return;
    }

    callback(new Error(`Origin "${origin}" is not permitted by CORS policy`));
  };
}

interface RateLimitBucket {
  count: number;
  resetAt: number;
}

export interface RateLimiterOptions {
  windowMs: number;
  max: number;
  keyPrefix: string;
  message?: string;
}

export function extractRequestClientIp(req: Request): string {
  const cfConnectingIp = req.headers['cf-connecting-ip'];
  return (
    (Array.isArray(cfConnectingIp) ? cfConnectingIp[0] : cfConnectingIp)?.trim() ||
    req.ip ||
    req.socket.remoteAddress ||
    'anonymous'
  );
}

export function createRateLimiter(options: RateLimiterOptions) {
  const buckets = new Map<string, RateLimitBucket>();

  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets.entries()) {
      if (bucket.resetAt <= now) {
        buckets.delete(key);
      }
    }
  }, Math.max(60_000, options.windowMs));
  pruneInterval.unref();

  return (req: Request, res: Response, next: NextFunction) => {
    const clientIp = extractRequestClientIp(req);
    const identity = req.platformAdmin?.email || req.user?.id || clientIp;
    const key = `${options.keyPrefix}:${identity}`;
    const now = Date.now();
    const existing = buckets.get(key);

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs });
      res.setHeader('X-RateLimit-Limit', String(options.max));
      res.setHeader('X-RateLimit-Remaining', String(Math.max(0, options.max - 1)));
      next();
      return;
    }

    existing.count += 1;
    const remaining = Math.max(0, options.max - existing.count);
    res.setHeader('X-RateLimit-Limit', String(options.max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));

    if (existing.count > options.max) {
      const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json({
        success: false,
        message: options.message || 'Too many requests. Please wait and try again.',
      });
      return;
    }

    next();
  };
}

export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.AUTH_RATE_LIMIT_MAX || 60),
  keyPrefix: 'auth',
  message: 'Too many authentication attempts. Please wait a few minutes and try again.',
});

export const sensitiveAuthRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.SENSITIVE_AUTH_RATE_LIMIT_MAX || 25),
  keyPrefix: 'auth-sensitive',
  message: 'Too many password or verification attempts. Please try again later.',
});

export const refreshRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.REFRESH_RATE_LIMIT_MAX || 120),
  keyPrefix: 'auth-refresh',
  message: 'Too many session refresh requests. Please sign in again.',
});

export const emailRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.EMAIL_RATE_LIMIT_MAX || 60),
  keyPrefix: 'email',
  message: 'Email dispatch rate limit reached. Please wait before sending more emails.',
});

export const uploadRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.UPLOAD_RATE_LIMIT_MAX || 250),
  keyPrefix: 'upload',
  message: 'Too many file uploads/parses in a short period. Please wait a moment.',
});

export const publicParseRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.PUBLIC_PARSE_RATE_LIMIT_MAX || 120),
  keyPrefix: 'public-parse',
  message: 'Too many resume parse requests from this IP. Please wait a moment and try again.',
});

export const publicUploadRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.PUBLIC_UPLOAD_RATE_LIMIT_MAX || 60),
  keyPrefix: 'public-upload',
  message: 'Too many application submissions from this IP. Please wait a moment and try again.',
});

export const platformAdminAuthRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.PLATFORM_ADMIN_AUTH_RATE_LIMIT_MAX || 20),
  keyPrefix: 'platform-admin-auth',
  message: 'Too many platform admin authentication attempts. Please wait and try again.',
});

export const platformAdminRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.PLATFORM_ADMIN_RATE_LIMIT_MAX || 250),
  keyPrefix: 'platform-admin-api',
  message: 'Platform admin request limit exceeded. Please wait a moment and try again.',
});

export const billingRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.BILLING_RATE_LIMIT_MAX || 100),
  keyPrefix: 'billing-api',
  message: 'Too many billing requests in a short window. Please wait and try again.',
});

export const webhookRateLimiter = createRateLimiter({
  windowMs: 60 * 1000,
  max: Number(process.env.WEBHOOK_RATE_LIMIT_MAX || 240),
  keyPrefix: 'payment-webhook',
  message: 'Webhook rate limit exceeded.',
});

