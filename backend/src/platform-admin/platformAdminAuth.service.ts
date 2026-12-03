import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import type { CookieOptions, Request, Response } from 'express';
import { getJwtAccessSecret } from '../config/jwt.config';
import { smtpService } from '../services/smtp.service';
import { complianceService } from '../services/compliance.service';
import { isHttpsRequest, parseCookieHeader } from '../services/sessionToken.service';
import { escapeHtml } from '../utils/cryptoSecret';

export const PLATFORM_ADMIN_COOKIE_NAME = 'sp_platform_admin';
const PLATFORM_ADMIN_JWT_ISSUER = 'squadpipe-api';
const PLATFORM_ADMIN_JWT_AUDIENCE = 'squadpipe-platform-admin';
const DEFAULT_DEV_PLATFORM_ADMIN_EMAIL = 'dev-admin@squadpipe.local';
const OTP_TTL_MS = 10 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const OTP_MAX_FAILED_ATTEMPTS = 5;
const MAX_CHALLENGES_STORED = 500;
const SESSION_TTL_SECONDS = 8 * 60 * 60;

export type PlatformAdminAuthMethod = 'otp_session' | 'admin_key' | 'dev_bypass';

export interface PlatformAdminPrincipal {
  email: string;
  authMethod: PlatformAdminAuthMethod;
  label: string;
}

interface PendingOtpChallenge {
  email: string;
  salt: string;
  codeHash: string;
  expiresAt: number;
  resendAllowedAt: number;
  failedAttempts: number;
}

const EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function getConfiguredPlatformAdminEmails(
  env: Record<string, string | undefined> = process.env
): string[] {
  const rawCombined = [env.PLATFORM_ADMIN_EMAILS, env.PLATFORM_ADMIN_EMAIL]
    .filter((value) => typeof value === 'string' && value.trim().length > 0)
    .join(',');

  const unique = new Set<string>();
  for (const part of rawCombined.split(',')) {
    const email = part.trim().toLowerCase();
    if (email && EMAIL_FORMAT_RE.test(email)) {
      unique.add(email);
    }
  }
  return Array.from(unique);
}

/**
 * Dev OTP bypass is strictly permitted ONLY when NODE_ENV === 'development'
 * (never when NODE_ENV is 'production' or omitted) unless explicitly disabled.
 */
export function isPlatformAdminDevOtpBypassEnabledPure(
  env: Record<string, string | undefined> = process.env
): boolean {
  if (String(env.NODE_ENV || '').trim() !== 'development') {
    return false;
  }
  const flag = String(env.PLATFORM_ADMIN_DEV_OTP_BYPASS || '').trim().toLowerCase();
  if (flag === 'false' || flag === '0' || flag === 'no') {
    return false;
  }
  return true;
}

export function isPlatformAdminSecretConfiguredPure(
  env: Record<string, string | undefined> = process.env
): boolean {
  const secret = String(env.PLATFORM_ADMIN_SECRET || '').trim();
  return secret.length >= 24;
}

export function getPlatformAdminAuthConfigPure(
  env: Record<string, string | undefined> = process.env
): {
  otpConfigured: boolean;
  adminKeyConfigured: boolean;
  devBypassEnabled: boolean;
  defaultDevEmail: string | null;
} {
  const emails = getConfiguredPlatformAdminEmails(env);
  const devBypassEnabled = isPlatformAdminDevOtpBypassEnabledPure(env);
  return {
    otpConfigured: emails.length > 0 || devBypassEnabled,
    adminKeyConfigured: isPlatformAdminSecretConfiguredPure(env),
    devBypassEnabled,
    defaultDevEmail: devBypassEnabled
      ? emails[0] || DEFAULT_DEV_PLATFORM_ADMIN_EMAIL
      : null,
  };
}

export function isPlatformAdminEmailAllowedPure(
  email: string,
  env: Record<string, string | undefined> = process.env
): boolean {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized || !EMAIL_FORMAT_RE.test(normalized)) {
    return false;
  }
  const allowlist = getConfiguredPlatformAdminEmails(env);
  if (allowlist.includes(normalized)) {
    return true;
  }
  if (
    isPlatformAdminDevOtpBypassEnabledPure(env) &&
    allowlist.length === 0 &&
    normalized === DEFAULT_DEV_PLATFORM_ADMIN_EMAIL
  ) {
    return true;
  }
  return false;
}

export function getPlatformAdminJwtSecretPure(
  env: Record<string, string | undefined> = process.env
): string {
  const platformSecret = String(env.PLATFORM_ADMIN_SECRET || '').trim();
  let baseSecret = platformSecret.length >= 24 ? platformSecret : '';

  if (!baseSecret) {
    const previousNodeEnv = process.env.NODE_ENV;
    const previousAccessSecret = process.env.JWT_ACCESS_SECRET;
    try {
      if (env !== process.env) {
        if (env.NODE_ENV === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = env.NODE_ENV;
        if (env.JWT_ACCESS_SECRET === undefined) delete process.env.JWT_ACCESS_SECRET;
        else process.env.JWT_ACCESS_SECRET = env.JWT_ACCESS_SECRET;
      }
      baseSecret = getJwtAccessSecret();
    } finally {
      if (env !== process.env) {
        if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = previousNodeEnv;
        if (previousAccessSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
        else process.env.JWT_ACCESS_SECRET = previousAccessSecret;
      }
    }
  }

  return crypto
    .createHmac('sha256', baseSecret)
    .update('squadpipe:platform-admin-session:v1')
    .digest('hex');
}

export function issuePlatformAdminSessionToken(
  principal: { email: string; authMethod: 'otp_session' | 'dev_bypass' },
  env: Record<string, string | undefined> = process.env
): { token: string; expiresAt: string } {
  const signingSecret = getPlatformAdminJwtSecretPure(env);
  const nowSec = Math.floor(Date.now() / 1000);
  const expiresAt = new Date((nowSec + SESSION_TTL_SECONDS) * 1000).toISOString();
  const token = jwt.sign(
    {
      scope: 'platform_admin',
      email: principal.email.trim().toLowerCase(),
      authMethod: principal.authMethod,
    },
    signingSecret,
    {
      algorithm: 'HS256',
      expiresIn: SESSION_TTL_SECONDS,
      issuer: PLATFORM_ADMIN_JWT_ISSUER,
      audience: PLATFORM_ADMIN_JWT_AUDIENCE,
    }
  );
  return { token, expiresAt };
}

export function verifyPlatformAdminSessionToken(
  token: string,
  env: Record<string, string | undefined> = process.env
): PlatformAdminPrincipal | null {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;

  try {
    const signingSecret = getPlatformAdminJwtSecretPure(env);
    const decoded = jwt.verify(cleanToken, signingSecret, {
      algorithms: ['HS256'],
      issuer: PLATFORM_ADMIN_JWT_ISSUER,
      audience: PLATFORM_ADMIN_JWT_AUDIENCE,
    }) as jwt.JwtPayload;

    if (!decoded || decoded.scope !== 'platform_admin') {
      return null;
    }

    const email = String(decoded.email || '').trim().toLowerCase();
    if (!isPlatformAdminEmailAllowedPure(email, env)) {
      return null;
    }

    const authMethod: PlatformAdminAuthMethod =
      decoded.authMethod === 'dev_bypass' && isPlatformAdminDevOtpBypassEnabledPure(env)
        ? 'dev_bypass'
        : 'otp_session';

    return {
      email,
      authMethod,
      label: email,
    };
  } catch {
    return null;
  }
}

/**
 * Derives cookie scope from the mounted route prefix so browsers send the
 * session cookie on both `/api/platform-admin` and legacy `/platform-admin`.
 */
export function resolvePlatformAdminCookiePath(
  req: Pick<Request, 'baseUrl' | 'originalUrl' | 'url'>
): string {
  const mountPath = String(req.baseUrl || req.originalUrl || req.url || '').trim();
  if (
    mountPath === '/platform-admin' ||
    mountPath.startsWith('/platform-admin/') ||
    mountPath.startsWith('/platform-admin?')
  ) {
    return '/platform-admin';
  }
  return '/api/platform-admin';
}

export function resolvePlatformAdminCookieOptions(req: Request, maxAgeMs?: number): CookieOptions {
  const secure = isHttpsRequest(req);
  const options: CookieOptions = {
    httpOnly: true,
    secure,
    sameSite: 'lax',
    path: resolvePlatformAdminCookiePath(req),
  };
  if (typeof maxAgeMs === 'number' && maxAgeMs > 0) {
    options.maxAge = maxAgeMs;
  }
  return options;
}

export function setPlatformAdminSessionCookie(req: Request, res: Response, token: string): void {
  res.cookie(
    PLATFORM_ADMIN_COOKIE_NAME,
    token,
    resolvePlatformAdminCookieOptions(req, SESSION_TTL_SECONDS * 1000)
  );
}

export function clearPlatformAdminSessionCookie(req: Request, res: Response): void {
  res.clearCookie(PLATFORM_ADMIN_COOKIE_NAME, resolvePlatformAdminCookieOptions(req));
}

export function getPlatformAdminCookieFromRequest(req: Request): string {
  const parsedFromMiddleware = (req as any).cookies?.[PLATFORM_ADMIN_COOKIE_NAME];
  if (typeof parsedFromMiddleware === 'string' && parsedFromMiddleware.trim()) {
    return parsedFromMiddleware.trim();
  }
  const fromHeader = parseCookieHeader(req.headers.cookie)[PLATFORM_ADMIN_COOKIE_NAME];
  return typeof fromHeader === 'string' ? fromHeader.trim() : '';
}

function hashOtpWithSalt(salt: string, otpCode: string): string {
  return crypto.createHash('sha256').update(`${salt}:${otpCode}`, 'utf8').digest('hex');
}

function renderPlatformAdminOtpEmailHtml(email: string, otpCode: string): string {
  const safeEmail = escapeHtml(email);
  const safeOtp = escapeHtml(otpCode);
  return `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; color: #0f172a;">
      <h2 style="margin: 0 0 12px; font-size: 18px; color: #0f172a;">SquadPipe Platform Admin Sign-In</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #334155;">
        Use the verification code below to access the Platform Admin Console for <strong>${safeEmail}</strong>:
      </p>
      <div style="background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; padding: 18px; text-align: center; margin-bottom: 16px;">
        <span style="font-size: 28px; font-weight: 700; letter-spacing: 6px; font-family: monospace; color: #0f172a;">${safeOtp}</span>
      </div>
      <p style="margin: 0; font-size: 12px; color: #64748b;">
        This code expires in 10 minutes and invalidates after 5 failed attempts. If you did not request this sign-in, ignore this email and check server access logs.
      </p>
    </div>
  `;
}

export interface PlatformAdminOtpAuditContext {
  ipAddress?: string;
  userAgent?: string;
}

class PlatformAdminAuthService {
  private pendingChallenges = new Map<string, PendingOtpChallenge>();

  private pruneExpiredChallenges(now: number): void {
    for (const [key, challenge] of this.pendingChallenges.entries()) {
      if (challenge.expiresAt <= now) {
        this.pendingChallenges.delete(key);
      }
    }
    if (this.pendingChallenges.size > MAX_CHALLENGES_STORED) {
      this.pendingChallenges.clear();
    }
  }

  /**
   * Clears in-memory OTP state (primarily for unit tests).
   */
  resetChallengesForTest(): void {
    this.pendingChallenges.clear();
  }

  async requestOtp(
    emailInput: string,
    auditContext?: PlatformAdminOtpAuditContext
  ): Promise<{
    cooldownSeconds: number;
    message: string;
    devBypass?: boolean;
    devOtp?: string;
  }> {
    const normalizedEmail = String(emailInput || '').trim().toLowerCase();
    const config = getPlatformAdminAuthConfigPure();

    if (!config.otpConfigured) {
      const err: any = new Error(
        'Platform admin email authentication is not configured (set PLATFORM_ADMIN_EMAILS or PLATFORM_ADMIN_EMAIL).'
      );
      err.statusCode = 503;
      throw err;
    }

    if (!normalizedEmail || !EMAIL_FORMAT_RE.test(normalizedEmail)) {
      const err: any = new Error('Please enter a valid email address.');
      err.statusCode = 400;
      throw err;
    }

    const genericMessage =
      'If this email is authorized for platform administration, a 6-digit verification code has been sent.';

    if (!isPlatformAdminEmailAllowedPure(normalizedEmail)) {
      return {
        cooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
        message: genericMessage,
      };
    }

    const now = Date.now();
    this.pruneExpiredChallenges(now);
    const existing = this.pendingChallenges.get(normalizedEmail);
    if (existing && existing.resendAllowedAt > now) {
      const waitSeconds = Math.max(1, Math.ceil((existing.resendAllowedAt - now) / 1000));
      const err: any = new Error(`Please wait ${waitSeconds}s before requesting another verification code.`);
      err.statusCode = 429;
      err.retryAfterSeconds = waitSeconds;
      throw err;
    }

    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const salt = crypto.randomBytes(16).toString('hex');
    const codeHash = hashOtpWithSalt(salt, otpCode);

    this.pendingChallenges.set(normalizedEmail, {
      email: normalizedEmail,
      salt,
      codeHash,
      expiresAt: now + OTP_TTL_MS,
      resendAllowedAt: now + OTP_RESEND_COOLDOWN_MS,
      failedAttempts: 0,
    });

    if (config.devBypassEnabled) {
      console.warn(`[PlatformAdmin Dev OTP] Verification code for ${normalizedEmail}: ${otpCode}`);
      await complianceService.recordSecurityAuditEvent({
        tenantId: 'platform',
        actorEmail: normalizedEmail,
        actorRole: 'PLATFORM_ADMIN',
        action: 'PLATFORM_ADMIN_OTP_REQUESTED',
        targetType: 'PLATFORM_AUTH',
        targetId: normalizedEmail,
        ipAddress: auditContext?.ipAddress,
        userAgent: auditContext?.userAgent,
        metadata: { mode: 'dev_bypass' },
      });
      return {
        cooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
        message: 'Development mode active: verification code generated without blocking on SMTP.',
        devBypass: true,
        devOtp: otpCode,
      };
    }

    const mailResult = await smtpService.sendMail({
      to: normalizedEmail,
      recipientName: 'Platform Administrator',
      subject: 'SquadPipe Platform Admin — Verification Code',
      html: renderPlatformAdminOtpEmailHtml(normalizedEmail, otpCode),
      noReply: true,
    });

    if (!mailResult.success) {
      this.pendingChallenges.delete(normalizedEmail);
      const err: any = new Error(
        mailResult.code === 'SMTP_NOT_CONFIGURED'
          ? 'SMTP is not configured on the server to deliver Platform Admin verification codes.'
          : 'Unable to send Platform Admin verification email right now.'
      );
      err.statusCode = 503;
      throw err;
    }

    await complianceService.recordSecurityAuditEvent({
      tenantId: 'platform',
      actorEmail: normalizedEmail,
      actorRole: 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_OTP_REQUESTED',
      targetType: 'PLATFORM_AUTH',
      targetId: normalizedEmail,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: { mode: 'smtp' },
    });

    return {
      cooldownSeconds: Math.ceil(OTP_RESEND_COOLDOWN_MS / 1000),
      message: genericMessage,
    };
  }

  async verifyOtp(
    emailInput: string,
    otpInput: string,
    auditContext?: PlatformAdminOtpAuditContext
  ): Promise<{
    principal: PlatformAdminPrincipal;
    token: string;
    expiresAt: string;
  }> {
    const normalizedEmail = String(emailInput || '').trim().toLowerCase();
    const submittedOtp = String(otpInput || '').trim();

    if (!normalizedEmail || !EMAIL_FORMAT_RE.test(normalizedEmail) || !submittedOtp) {
      const err: any = new Error('Email and 6-digit verification code are required.');
      err.statusCode = 400;
      throw err;
    }

    const now = Date.now();
    this.pruneExpiredChallenges(now);
    const challenge = this.pendingChallenges.get(normalizedEmail);

    if (
      !challenge ||
      challenge.expiresAt <= now ||
      !isPlatformAdminEmailAllowedPure(normalizedEmail)
    ) {
      const err: any = new Error('Invalid or expired verification code.');
      err.statusCode = 401;
      throw err;
    }

    const candidateHash = hashOtpWithSalt(challenge.salt, submittedOtp);
    const matches = crypto.timingSafeEqual(
      Buffer.from(challenge.codeHash, 'hex'),
      Buffer.from(candidateHash, 'hex')
    );

    if (!matches) {
      challenge.failedAttempts += 1;
      if (challenge.failedAttempts >= OTP_MAX_FAILED_ATTEMPTS) {
        this.pendingChallenges.delete(normalizedEmail);
        const err: any = new Error(
          'Too many incorrect verification attempts. Please request a new code.'
        );
        err.statusCode = 429;
        throw err;
      }
      const err: any = new Error('Invalid or expired verification code.');
      err.statusCode = 401;
      throw err;
    }

    // Single-use invalidation upon verification
    this.pendingChallenges.delete(normalizedEmail);

    const { token, expiresAt } = issuePlatformAdminSessionToken({
      email: normalizedEmail,
      authMethod: 'otp_session',
    });

    const principal: PlatformAdminPrincipal = {
      email: normalizedEmail,
      authMethod: 'otp_session',
      label: normalizedEmail,
    };

    await complianceService.recordSecurityAuditEvent({
      tenantId: 'platform',
      actorEmail: normalizedEmail,
      actorRole: 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_LOGIN_OTP',
      targetType: 'PLATFORM_AUTH',
      targetId: normalizedEmail,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: { authMethod: 'otp_session', expiresAt },
    });

    return { principal, token, expiresAt };
  }

  /**
   * Direct dev-only OTP bypass login for local development (strictly blocked outside NODE_ENV=development).
   */
  async devLogin(
    emailInput?: string,
    auditContext?: PlatformAdminOtpAuditContext
  ): Promise<{
    principal: PlatformAdminPrincipal;
    token: string;
    expiresAt: string;
  }> {
    if (!isPlatformAdminDevOtpBypassEnabledPure()) {
      const err: any = new Error('Platform admin dev OTP bypass is disabled outside development mode.');
      err.statusCode = 403;
      throw err;
    }

    const allowlist = getConfiguredPlatformAdminEmails();
    const cleanInput = String(emailInput || '').trim().toLowerCase();
    const targetEmail = cleanInput || allowlist[0] || DEFAULT_DEV_PLATFORM_ADMIN_EMAIL;

    if (!isPlatformAdminEmailAllowedPure(targetEmail)) {
      const err: any = new Error(
        `Email "${targetEmail}" is not in PLATFORM_ADMIN_EMAILS / PLATFORM_ADMIN_EMAIL.`
      );
      err.statusCode = 403;
      throw err;
    }

    const { token, expiresAt } = issuePlatformAdminSessionToken({
      email: targetEmail,
      authMethod: 'dev_bypass',
    });

    const principal: PlatformAdminPrincipal = {
      email: targetEmail,
      authMethod: 'dev_bypass',
      label: targetEmail,
    };

    await complianceService.recordSecurityAuditEvent({
      tenantId: 'platform',
      actorEmail: targetEmail,
      actorRole: 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_LOGIN_DEV_BYPASS',
      targetType: 'PLATFORM_AUTH',
      targetId: targetEmail,
      ipAddress: auditContext?.ipAddress,
      userAgent: auditContext?.userAgent,
      metadata: { authMethod: 'dev_bypass', expiresAt },
    });

    return { principal, token, expiresAt };
  }
}

export const platformAdminAuthService = new PlatformAdminAuthService();
