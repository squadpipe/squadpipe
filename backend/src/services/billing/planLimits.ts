import { type NextFunction, type Request, type Response } from 'express';
import { prisma } from '../../config/prisma.config';
import { sanitizeThrownError } from '../../utils/errorSanitizer';
import { analyticsService } from '../analytics.service';

export type PlanCode = 'free' | 'starter' | 'team' | 'growth' | 'enterprise' | 'custom' | string;

export type PlanFeatureKey =
  | 'bulkUploadEnabled'
  | 'csvImportEnabled'
  | 'customFormsEnabled'
  | 'rateMaskingEnabled'
  | 'roleBasedRateClearance'
  | 'complianceExportsEnabled'
  | 'topUpsEnabled'
  | 'actionCenterAgentEnabled';

export type PlanLimitResource =
  | 'candidates'
  | 'cvFiles'
  | 'storageMb'
  | 'activeRequirements'
  | 'publicIntakeLinks'
  | 'automationRules'
  | 'customFields';

export type PlanUpgradeErrorCode =
  | 'TRIAL_EXPIRED'
  | 'SUBSCRIPTION_SUSPENDED'
  | 'PLAN_LIMIT_REACHED'
  | 'PLAN_FEATURE_LOCKED'
  | 'WORK_EMAIL_REQUIRED';

export type TrialLifecycleStatus =
  | 'paid'
  | 'trial_active'
  | 'trial_read_only'
  | 'trial_deletion_due';

export interface TrialLifecycleState {
  isTrial: boolean;
  status: TrialLifecycleStatus;
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialReadOnlyEndsAt: string | null;
  daysRemaining: number | null;
  readOnlyDaysRemaining: number | null;
  companyDomain: string | null;
}

export interface PlanUpgradeErrorDetails {
  code: PlanUpgradeErrorCode;
  statusCode?: number;
  limitType: string;
  message: string;
  current?: number | null;
  limit?: number | null;
  requiredPlan?: string | null;
  canAddExtraSeat?: boolean;
  extraSeatMonthlyCents?: number;
}

export class PlanUpgradeError extends Error {
  statusCode: number;
  code: PlanUpgradeErrorCode;
  limitType: string;
  current: number | null;
  limit: number | null;
  requiredPlan: string | null;
  upgradeUrl: string;
  canAddExtraSeat: boolean;
  extraSeatMonthlyCents: number;

  constructor(details: PlanUpgradeErrorDetails) {
    super(details.message);
    this.name = 'PlanUpgradeError';
    this.statusCode = details.statusCode ?? 403;
    this.code = details.code;
    this.limitType = details.limitType;
    this.current = details.current ?? null;
    this.limit = details.limit ?? null;
    this.requiredPlan = details.requiredPlan ?? null;
    this.upgradeUrl = '/billing';
    this.canAddExtraSeat = Boolean(details.canAddExtraSeat);
    this.extraSeatMonthlyCents = details.extraSeatMonthlyCents ?? 0;
  }
}

export const TRIAL_DURATION_DAYS = 14;
export const TRIAL_READ_ONLY_GRACE_DAYS = 15;
const DAY_MS = 24 * 60 * 60 * 1000;

export const CONSUMER_EMAIL_DOMAINS = new Set<string>([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'yahoo.co.in',
  'yahoo.co.uk',
  'ymail.com',
  'rocketmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'zoho.com',
  'zohomail.in',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'yandex.com',
  'yandex.ru',
  'rediffmail.com',
  'inbox.com',
  'fastmail.com',
  'tutanota.com',
  'hey.com',
]);

export function createPlanUpgradeError(details: PlanUpgradeErrorDetails): PlanUpgradeError {
  return new PlanUpgradeError(details);
}

/**
 * Extracts normalized company domain from an email address; returns null if malformed.
 */
export function extractWorkEmailDomainPure(email: string): string | null {
  const clean = String(email || '').trim().toLowerCase();
  const atIdx = clean.lastIndexOf('@');
  if (atIdx <= 0 || atIdx >= clean.length - 1) return null;
  const domain = clean.slice(atIdx + 1).trim();
  if (!domain.includes('.') || /\s/.test(domain)) return null;
  return domain;
}

export function isFreeConsumerEmailDomain(domain?: string | null): boolean {
  if (!domain) return false;
  return CONSUMER_EMAIL_DOMAINS.has(domain.trim().toLowerCase());
}

export function nextUpgradePlanForCode(
  planCode: PlanCode
): 'starter' | 'team' | 'growth' | 'enterprise' | 'custom' {
  const normalized = String(planCode || 'free').trim().toLowerCase();
  if (normalized === 'free') return 'starter';
  if (normalized === 'starter') return 'team';
  if (normalized === 'team') return 'growth';
  if (normalized === 'growth') return 'enterprise';
  return 'custom';
}

const PLAN_UPGRADE_LABELS: Record<'starter' | 'team' | 'growth' | 'enterprise' | 'custom', string> = {
  starter: 'Starter ($178/mo)',
  team: 'Team ($288/mo)',
  growth: 'Growth ($372/mo)',
  enterprise: 'Enterprise ($582/mo)',
  custom: 'Custom Plan',
};

export function computeTrialDates(startedAt: Date = new Date()): {
  trialStartedAt: Date;
  trialEndsAt: Date;
  trialReadOnlyEndsAt: Date;
} {
  const trialStartedAt = new Date(startedAt.getTime());
  const trialEndsAt = new Date(trialStartedAt.getTime() + TRIAL_DURATION_DAYS * DAY_MS);
  const trialReadOnlyEndsAt = new Date(
    trialEndsAt.getTime() + TRIAL_READ_ONLY_GRACE_DAYS * DAY_MS
  );
  return { trialStartedAt, trialEndsAt, trialReadOnlyEndsAt };
}

/**
 * Evaluates 14-day trial window + 15-day post-expiry read-only grace period purely from subscription timestamps.
 */
export function evaluateTrialLifecyclePure(
  input: {
    planCode?: string | null;
    billingStatus?: string | null;
    billingSubscriptionId?: string | null;
    billingCancelAtPeriodEnd?: boolean | null;
    billingCurrentPeriodEnd?: Date | string | null;
    trialStartedAt?: Date | string | null;
    trialEndsAt?: Date | string | null;
    trialReadOnlyEndsAt?: Date | string | null;
    companyDomain?: string | null;
    createdAt?: Date | string | null;
  } | null,
  now: Date = new Date()
): TrialLifecycleState {
  const planCode = String(input?.planCode || 'free').trim().toLowerCase();
  const companyDomain = input?.companyDomain || null;
  const billingStatusLower = String(input?.billingStatus || '').trim().toLowerCase();
  const periodEndDate = input?.billingCurrentPeriodEnd ? new Date(input.billingCurrentPeriodEnd) : null;
  const hasValidPeriodEnd = Boolean(periodEndDate && Number.isFinite(periodEndDate.getTime()));
  const periodEndExpiredNow = Boolean(hasValidPeriodEnd && periodEndDate!.getTime() <= now.getTime());
  // Allow 24h webhook delivery margin for active auto-renewing subscriptions; cancel-at-period-end expires at period end
  const gatewayPeriodLapsed = Boolean(
    input?.billingSubscriptionId &&
      hasValidPeriodEnd &&
      periodEndDate!.getTime() + 24 * 60 * 60 * 1000 < now.getTime()
  );
  const cancelledPeriodEnded = Boolean(input?.billingCancelAtPeriodEnd && periodEndExpiredNow);
  const statusRevoked =
    billingStatusLower === 'canceled' ||
    billingStatusLower === 'cancelled' ||
    billingStatusLower === 'expired';

  if (
    !statusRevoked &&
    !cancelledPeriodEnded &&
    !gatewayPeriodLapsed &&
    (planCode !== 'free' || (input?.billingSubscriptionId && input?.billingStatus === 'active'))
  ) {
    return {
      isTrial: false,
      status: 'paid',
      trialStartedAt: input?.trialStartedAt ? new Date(input.trialStartedAt).toISOString() : null,
      trialEndsAt: input?.trialEndsAt ? new Date(input.trialEndsAt).toISOString() : null,
      trialReadOnlyEndsAt: input?.trialReadOnlyEndsAt
        ? new Date(input.trialReadOnlyEndsAt).toISOString()
        : null,
      daysRemaining: null,
      readOnlyDaysRemaining: null,
      companyDomain,
    };
  }

  const startDate = input?.trialStartedAt
    ? new Date(input.trialStartedAt)
    : input?.createdAt
      ? new Date(input.createdAt)
      : now;
  const endDate = input?.trialEndsAt
    ? new Date(input.trialEndsAt)
    : new Date(startDate.getTime() + TRIAL_DURATION_DAYS * DAY_MS);
  const readOnlyEndDate = input?.trialReadOnlyEndsAt
    ? new Date(input.trialReadOnlyEndsAt)
    : new Date(endDate.getTime() + TRIAL_READ_ONLY_GRACE_DAYS * DAY_MS);

  const nowMs = now.getTime();
  const endMs = endDate.getTime();
  const readOnlyEndMs = readOnlyEndDate.getTime();

  if (nowMs <= endMs) {
    return {
      isTrial: true,
      status: 'trial_active',
      trialStartedAt: startDate.toISOString(),
      trialEndsAt: endDate.toISOString(),
      trialReadOnlyEndsAt: readOnlyEndDate.toISOString(),
      daysRemaining: Math.max(0, Math.ceil((endMs - nowMs) / DAY_MS)),
      readOnlyDaysRemaining: TRIAL_READ_ONLY_GRACE_DAYS,
      companyDomain,
    };
  }

  if (nowMs <= readOnlyEndMs) {
    return {
      isTrial: true,
      status: 'trial_read_only',
      trialStartedAt: startDate.toISOString(),
      trialEndsAt: endDate.toISOString(),
      trialReadOnlyEndsAt: readOnlyEndDate.toISOString(),
      daysRemaining: 0,
      readOnlyDaysRemaining: Math.max(0, Math.ceil((readOnlyEndMs - nowMs) / DAY_MS)),
      companyDomain,
    };
  }

  return {
    isTrial: true,
    status: 'trial_deletion_due',
    trialStartedAt: startDate.toISOString(),
    trialEndsAt: endDate.toISOString(),
    trialReadOnlyEndsAt: readOnlyEndDate.toISOString(),
    daysRemaining: 0,
    readOnlyDaysRemaining: 0,
    companyDomain,
  };
}

export function evaluateSeatQuotaPure(params: {
  planCode: string;
  currentUsers: number;
  additionalSeats?: number;
  includedUsers: number | null;
  maxUsers: number | null;
  purchasedExtraSeats?: number;
  extraUserMonthlyCents?: number;
}): {
  allowed: boolean;
  currentUsers: number;
  projectedUsers: number;
  includedUsers: number | null;
  effectiveSeatsAllowed: number | null;
  maxUsers: number | null;
  canAddExtraSeat: boolean;
  extraSeatMonthlyCents: number;
  requiredPlan: string | null;
  reason?: string;
} {
  const currentUsers = Math.max(0, Math.floor(params.currentUsers || 0));
  const additional = Math.max(1, Math.floor(params.additionalSeats ?? 1));
  const projectedUsers = currentUsers + additional;
  const extraSeats = Math.max(0, Math.floor(params.purchasedExtraSeats || 0));
  const extraPriceCents = Math.max(0, Math.floor(params.extraUserMonthlyCents || 0));

  let effectiveSeatsAllowed: number | null = null;
  if (params.includedUsers !== null) {
    effectiveSeatsAllowed = params.includedUsers + extraSeats;
    if (params.maxUsers !== null) {
      effectiveSeatsAllowed = Math.min(effectiveSeatsAllowed, params.maxUsers);
    }
  } else if (params.maxUsers !== null) {
    effectiveSeatsAllowed = params.maxUsers;
  }

  if (effectiveSeatsAllowed === null || projectedUsers <= effectiveSeatsAllowed) {
    return {
      allowed: true,
      currentUsers,
      projectedUsers,
      includedUsers: params.includedUsers,
      effectiveSeatsAllowed,
      maxUsers: params.maxUsers,
      canAddExtraSeat: false,
      extraSeatMonthlyCents: extraPriceCents,
      requiredPlan: null,
    };
  }

  const canBuyExtraSeat =
    params.planCode !== 'free' &&
    extraPriceCents > 0 &&
    (params.maxUsers === null || projectedUsers <= params.maxUsers);

  const nextPlan = nextUpgradePlanForCode(params.planCode);
  const nextPlanName =
    nextPlan === 'team'
      ? 'Team'
      : nextPlan === 'growth'
        ? 'Growth'
        : nextPlan === 'enterprise'
          ? 'Enterprise'
          : nextPlan === 'starter'
            ? 'Starter'
            : 'Custom Plan';
  const nextPlanLabel = PLAN_UPGRADE_LABELS[nextPlan];

  if (canBuyExtraSeat) {
    const extraUsd = Math.round(extraPriceCents / 100);
    const extraSeatHint =
      params.maxUsers !== null ? ` ($${extraUsd}/mo, up to ${params.maxUsers} seats)` : ` ($${extraUsd}/mo each)`;
    return {
      allowed: false,
      currentUsers,
      projectedUsers,
      includedUsers: params.includedUsers,
      effectiveSeatsAllowed,
      maxUsers: params.maxUsers,
      canAddExtraSeat: true,
      extraSeatMonthlyCents: extraPriceCents,
      requiredPlan: nextPlan,
      reason: `You are using all ${effectiveSeatsAllowed} active seats on ${params.planCode}. Add an extra seat${extraSeatHint} or upgrade to ${nextPlanName}.`,
    };
  }

  return {
    allowed: false,
    currentUsers,
    projectedUsers,
    includedUsers: params.includedUsers,
    effectiveSeatsAllowed,
    maxUsers: params.maxUsers,
    canAddExtraSeat: false,
    extraSeatMonthlyCents: extraPriceCents,
    requiredPlan: nextPlan,
    reason:
      params.planCode === 'free'
        ? `Your 14-Day Starter Trial is limited to ${effectiveSeatsAllowed} team users. Upgrade to Starter ($178/mo) for 3 seats or Team ($288/mo) for 6 seats.`
        : `You have reached the ${effectiveSeatsAllowed}-user maximum for your current plan. Upgrade to ${nextPlanLabel} to add more users.`,
  };
}

export function evaluateResourceQuotaPure(params: {
  planCode: string;
  currentCount: number;
  incrementBy?: number;
  limit: number | null;
  limitType: PlanLimitResource;
  unitLabel: string;
}): {
  allowed: boolean;
  currentCount: number;
  projectedCount: number;
  limit: number | null;
  requiredPlan: string | null;
  reason?: string;
} {
  const currentCount = Math.max(0, Math.floor(params.currentCount || 0));
  const incrementBy = Math.max(1, Math.floor(params.incrementBy ?? 1));
  const projectedCount = currentCount + incrementBy;

  if (params.limit === null || projectedCount <= params.limit) {
    return {
      allowed: true,
      currentCount,
      projectedCount,
      limit: params.limit,
      requiredPlan: null,
    };
  }

  const nextPlan = nextUpgradePlanForCode(params.planCode);
  const upgradeTargetLabel = PLAN_UPGRADE_LABELS[nextPlan];

  return {
    allowed: false,
    currentCount,
    projectedCount,
    limit: params.limit,
    requiredPlan: nextPlan,
    reason: `Plan limit reached: ${currentCount.toLocaleString()}/${params.limit.toLocaleString()} ${params.unitLabel} used. Upgrade to ${upgradeTargetLabel} to increase your capacity.`,
  };
}

export interface WorkspacePlanPolicySnapshot {
  planCode: string;
  planName: string;
  isCustom: boolean;
  includedUsers: number | null;
  maxUsers: number | null;
  extraUserMonthlyCents: number;
  purchasedExtraSeats: number;
  maxCandidates: number | null;
  maxCvFiles: number | null;
  maxStorageMb: number | null;
  maxActiveRequirements: number | null;
  maxPublicIntakeLinks: number | null;
  maxAutomationRules: number | null;
  maxCustomFields: number | null;
  auditLogRetentionDays: number | null;
  aiCreditsOneTime: boolean;
  bulkUploadEnabled: boolean;
  csvImportEnabled: boolean;
  customFormsEnabled: boolean;
  rateMaskingEnabled: boolean;
  roleBasedRateClearance: boolean;
  complianceExportsEnabled: boolean;
  topUpsEnabled: boolean;
  actionCenterAgentEnabled: boolean;
  billingStatus?: string | null;
  trial: TrialLifecycleState;
}

export interface WorkspaceUsageCounters {
  users: number;
  candidates: number;
  cvFiles: number;
  storageBytes: number;
  storageMb: number;
  activeRequirements: number;
  publicIntakeLinks: number;
  automationRules: number;
  customFields: number;
}

const FEATURE_META: Record<
  PlanFeatureKey,
  { limitType: string; label: string; minPlan: 'starter' | 'team' | 'growth' | 'enterprise' | 'custom' }
> = {
  bulkUploadEnabled: { limitType: 'bulk_upload', label: 'Bulk Resume Upload', minPlan: 'starter' },
  csvImportEnabled: { limitType: 'csv_import', label: 'CSV Candidate Import', minPlan: 'starter' },
  actionCenterAgentEnabled: { limitType: 'action_center_agent', label: 'Action Center AI Agent', minPlan: 'starter' },
  rateMaskingEnabled: { limitType: 'rate_masking', label: 'Rate Masking & C2C Margin Tracking', minPlan: 'starter' },
  topUpsEnabled: { limitType: 'top_ups', label: 'AI Credit Top-Up Packs', minPlan: 'starter' },
  customFormsEnabled: { limitType: 'custom_forms', label: 'Custom Candidate Intake Form Builder', minPlan: 'team' },
  roleBasedRateClearance: { limitType: 'role_rate_clearance', label: 'Role-Based Rate Clearance', minPlan: 'growth' },
  complianceExportsEnabled: { limitType: 'compliance_exports', label: 'Full Audit History & Compliance Exports', minPlan: 'growth' },
};

/**
 * Resolves effective workspace resource limits, feature booleans, trial lifecycle state,
 * and throws structured `PlanUpgradeError` when any limit or feature gate is crossed.
 */
export class PlanEnforcementService {
  /**
   * Materializes a pending scheduled downgrade once `scheduledChangeEffectiveAt` has arrived,
   * ensuring workspaces retain their paid tier & seats through the end of the current billing period.
   */
  async materializeDueScheduledDowngrade<T extends Record<string, any> | null | undefined>(
    tenantId: string,
    existingSub?: T
  ): Promise<T> {
    const sub = existingSub;
    if (!sub?.scheduledChangeEffectiveAt) {
      return sub as T;
    }

    const effectiveMs = new Date(sub.scheduledChangeEffectiveAt).getTime();
    if (!Number.isFinite(effectiveMs) || effectiveMs > Date.now()) {
      return sub as T;
    }

    const hasPendingTarget = Boolean(
      sub.scheduledPlanCode ||
        sub.scheduledBillingInterval ||
        (sub.scheduledExtraSeats !== null && sub.scheduledExtraSeats !== undefined)
    );
    if (!hasPendingTarget) {
      return sub as T;
    }

    try {
      const targetCode = sub.scheduledPlanCode
        ? String(sub.scheduledPlanCode).trim().toLowerCase()
        : null;
      const targetPlan = targetCode
        ? await prisma.subscriptionPlan.findUnique({ where: { code: targetCode } })
        : null;

      const updated = await prisma.tenantSubscription.update({
        where: { tenantId },
        data: {
          ...(targetPlan
            ? {
                planId: targetPlan.id,
                customPlanName: null,
                customMonthlyCredits: null,
                customMaxUsers: null,
                customMaxCandidates: null,
                customMaxStorageMb: null,
                customAllowByoKey: null,
                customActionCenterAgent: null,
                customComplianceExports: null,
              }
            : {}),
          ...(sub.scheduledBillingInterval
            ? { billingInterval: sub.scheduledBillingInterval }
            : {}),
          ...(sub.scheduledExtraSeats !== null && sub.scheduledExtraSeats !== undefined
            ? { purchasedExtraSeats: Math.max(0, sub.scheduledExtraSeats) }
            : {}),
          scheduledPlanCode: null,
          scheduledBillingInterval: null,
          scheduledExtraSeats: null,
          scheduledChangeEffectiveAt: null,
        },
        include: { plan: true },
      });

      return updated as unknown as T;
    } catch {
      return sub as T;
    }
  }

  async getPolicySnapshot(tenantId = 'squadpipe-agency'): Promise<WorkspacePlanPolicySnapshot> {
    let sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (sub) {
      sub = await this.materializeDueScheduledDowngrade(tenantId, sub);
    }

    const plan = sub?.plan;
    const planCode = plan?.code || 'free';
    const customMaxUsers =
      sub?.customMaxUsers !== null && sub?.customMaxUsers !== undefined ? sub.customMaxUsers : null;
    const customMaxCandidates =
      sub?.customMaxCandidates !== null && sub?.customMaxCandidates !== undefined
        ? sub.customMaxCandidates
        : null;
    const customMaxStorageMb =
      sub?.customMaxStorageMb !== null && sub?.customMaxStorageMb !== undefined
        ? sub.customMaxStorageMb
        : null;

    const trial = evaluateTrialLifecyclePure(
      sub
        ? {
            planCode,
            billingStatus: sub.billingStatus,
            billingSubscriptionId: sub.billingSubscriptionId,
            billingCancelAtPeriodEnd: sub.billingCancelAtPeriodEnd,
            billingCurrentPeriodEnd: sub.billingCurrentPeriodEnd,
            trialStartedAt: sub.trialStartedAt,
            trialEndsAt: sub.trialEndsAt,
            trialReadOnlyEndsAt: sub.trialReadOnlyEndsAt,
            companyDomain: sub.companyDomain,
            createdAt: sub.createdAt,
          }
        : null
    );

    const resolvedPlanMaxUsers =
      plan && plan.maxUsers !== undefined ? plan.maxUsers : 2;
    const effectiveMaxUsers =
      customMaxUsers !== null ? (customMaxUsers === 0 ? null : customMaxUsers) : resolvedPlanMaxUsers;
    const effectiveIncludedUsers =
      customMaxUsers !== null
        ? customMaxUsers === 0
          ? null
          : customMaxUsers
        : plan && plan.includedUsers !== undefined
          ? plan.includedUsers
          : effectiveMaxUsers;

    return {
      planCode,
      planName: sub?.customPlanName || plan?.name || '14-Day Starter Trial',
      isCustom: Boolean(plan?.isCustom || sub?.customPlanName || customMaxUsers !== null),
      includedUsers: effectiveIncludedUsers,
      maxUsers: effectiveMaxUsers,
      extraUserMonthlyCents: plan?.extraUserMonthlyCents ?? 0,
      purchasedExtraSeats: Math.max(0, sub?.purchasedExtraSeats ?? 0),
      maxCandidates:
        customMaxCandidates !== null
          ? customMaxCandidates === 0
            ? null
            : customMaxCandidates
          : plan?.maxCandidates ?? 50,
      maxCvFiles:
        customMaxCandidates !== null
          ? customMaxCandidates === 0
            ? null
            : customMaxCandidates
          : plan?.maxCvFiles ?? 50,
      maxStorageMb:
        customMaxStorageMb !== null
          ? customMaxStorageMb === 0
            ? null
            : customMaxStorageMb
          : plan?.maxStorageMb ?? 100,
      maxActiveRequirements: plan?.maxActiveRequirements ?? (planCode === 'free' ? 5 : null),
      maxPublicIntakeLinks: plan?.maxPublicIntakeLinks ?? (planCode === 'free' ? 1 : null),
      maxAutomationRules: plan?.maxAutomationRules ?? (planCode === 'free' ? 0 : null),
      maxCustomFields: plan?.maxCustomFields ?? (planCode === 'free' ? 0 : null),
      auditLogRetentionDays: plan?.auditLogRetentionDays ?? (planCode === 'free' ? 0 : null),
      aiCreditsOneTime: plan?.aiCreditsOneTime ?? planCode === 'free',
      bulkUploadEnabled: plan?.bulkUploadEnabled ?? planCode !== 'free',
      csvImportEnabled: plan?.csvImportEnabled ?? planCode !== 'free',
      customFormsEnabled: plan?.customFormsEnabled ?? (planCode === 'team' || planCode === 'growth' || planCode === 'custom' || planCode === 'enterprise'),
      rateMaskingEnabled: plan?.rateMaskingEnabled ?? true,
      roleBasedRateClearance:
        plan?.roleBasedRateClearance ?? (planCode === 'growth' || planCode === 'custom' || planCode === 'enterprise'),
      complianceExportsEnabled:
        typeof sub?.customComplianceExports === 'boolean'
          ? sub.customComplianceExports
          : plan?.complianceExportsEnabled ??
            (planCode === 'growth' || planCode === 'custom' || planCode === 'enterprise'),
      topUpsEnabled: plan?.topUpsEnabled ?? planCode !== 'free',
      actionCenterAgentEnabled:
        typeof sub?.customActionCenterAgent === 'boolean'
          ? sub.customActionCenterAgent
          : plan?.actionCenterAgentEnabled ?? planCode !== 'free',
      billingStatus: sub?.billingStatus ?? null,
      trial,
    };
  }

  async getUsageCounters(tenantId = 'squadpipe-agency'): Promise<WorkspaceUsageCounters> {
    try {
      const [
        users,
        candidates,
        cvFiles,
        activeRequirements,
        publicIntakeLinks,
        automationRules,
        customFields,
        storageUsage,
      ] = await Promise.all([
        prisma.user.count({ where: { tenantId, status: { in: ['ACTIVE', 'INVITED'] } } }),
        prisma.candidate.count({ where: { tenantId } }),
        prisma.candidate.count({ where: { tenantId, resumeFileUrl: { not: null } } }),
        prisma.requirement.count({
          where: {
            tenantId,
            status: { notIn: ['CLOSED', 'FILLED', 'REJECTED', 'DROPPED', 'CANCELLED'] },
          },
        }),
        prisma.requirement.count({ where: { tenantId, publicFormEnabled: true } }),
        prisma.automationRule.count({ where: { tenantId } }),
        prisma.customFieldDefinition.count({ where: { tenantId } }),
        analyticsService.getWorkspaceStorageUsage(tenantId).catch(() => null),
      ]);

      const storageBytes = storageUsage?.measuredBytes ?? 0;
      const storageMb = Math.round((storageBytes / (1024 * 1024)) * 100) / 100;

      return {
        users,
        candidates,
        cvFiles,
        storageBytes,
        storageMb,
        activeRequirements,
        publicIntakeLinks,
        automationRules,
        customFields,
      };
    } catch {
      return {
        users: 0,
        candidates: 0,
        cvFiles: 0,
        storageBytes: 0,
        storageMb: 0,
        activeRequirements: 0,
        publicIntakeLinks: 0,
        automationRules: 0,
        customFields: 0,
      };
    }
  }

  async assertWorkspaceWriteAllowed(tenantId = 'squadpipe-agency'): Promise<WorkspacePlanPolicySnapshot> {
    const policy = await this.getPolicySnapshot(tenantId);
    if (policy.billingStatus === 'paused') {
      throw createPlanUpgradeError({
        code: 'SUBSCRIPTION_SUSPENDED',
        statusCode: 403,
        limitType: 'subscription_paused',
        requiredPlan: policy.planCode !== 'free' ? policy.planCode : 'starter',
        message:
          'Your subscription is currently paused. Unpause your subscription under Manage Billing & Invoices to resume editing.',
      });
    }
    if (policy.billingStatus === 'on_hold') {
      throw createPlanUpgradeError({
        code: 'SUBSCRIPTION_SUSPENDED',
        statusCode: 403,
        limitType: 'subscription_on_hold',
        requiredPlan: policy.planCode !== 'free' ? policy.planCode : 'starter',
        message:
          'Your subscription is on hold due to a failed renewal payment. Update your payment method under Manage Billing & Invoices to restore full access.',
      });
    }
    if (policy.trial.isTrial && policy.trial.status !== 'trial_active') {
      const graceNote =
        policy.trial.readOnlyDaysRemaining && policy.trial.readOnlyDaysRemaining > 0
          ? ` Your workspace is in read-only mode for ${policy.trial.readOnlyDaysRemaining} more day${policy.trial.readOnlyDaysRemaining === 1 ? '' : 's'} before scheduled cleanup.`
          : ' Upgrade now to restore editing and prevent scheduled deletion.';
      throw createPlanUpgradeError({
        code: 'TRIAL_EXPIRED',
        statusCode: 403,
        limitType: 'workspace_read_only',
        requiredPlan: 'starter',
        message: `Your 14-day Starter Trial has ended.${graceNote} Upgrade to Starter ($178/mo) to continue.`,
      });
    }
    return policy;
  }

  async assertFeatureEnabled(tenantId: string, feature: PlanFeatureKey): Promise<void> {
    const policy = await this.assertWorkspaceWriteAllowed(tenantId);
    if (!policy[feature]) {
      const meta = FEATURE_META[feature];
      const planLabel = PLAN_UPGRADE_LABELS[meta.minPlan];
      throw createPlanUpgradeError({
        code: 'PLAN_FEATURE_LOCKED',
        statusCode: 403,
        limitType: meta.limitType,
        requiredPlan: meta.minPlan,
        message: `${meta.label} is not available on ${policy.planName}. Upgrade to ${planLabel} to unlock this feature.`,
      });
    }
  }

  async assertSeatAvailable(tenantId: string, additionalSeats = 1): Promise<void> {
    const policy = await this.assertWorkspaceWriteAllowed(tenantId);
    const currentUsers = await prisma.user.count({
      where: { tenantId, status: { in: ['ACTIVE', 'INVITED'] } },
    });
    const evalResult = evaluateSeatQuotaPure({
      planCode: policy.planCode,
      currentUsers,
      additionalSeats,
      includedUsers: policy.includedUsers,
      maxUsers: policy.maxUsers,
      purchasedExtraSeats: policy.purchasedExtraSeats,
      extraUserMonthlyCents: policy.extraUserMonthlyCents,
    });
    if (!evalResult.allowed) {
      throw createPlanUpgradeError({
        code: 'PLAN_LIMIT_REACHED',
        statusCode: 403,
        limitType: 'users',
        current: evalResult.currentUsers,
        limit: evalResult.effectiveSeatsAllowed,
        requiredPlan: evalResult.requiredPlan,
        canAddExtraSeat: evalResult.canAddExtraSeat,
        extraSeatMonthlyCents: evalResult.extraSeatMonthlyCents,
        message: evalResult.reason || 'Team user seat limit reached. Upgrade your plan to add more users.',
      });
    }
  }

  async assertQuotaLimit(
    tenantId: string,
    resource: PlanLimitResource,
    incrementBy = 1
  ): Promise<void> {
    const policy = await this.assertWorkspaceWriteAllowed(tenantId);

    const limitMap: Record<PlanLimitResource, { limit: number | null; unitLabel: string }> = {
      candidates: { limit: policy.maxCandidates, unitLabel: 'candidates' },
      cvFiles: { limit: policy.maxCvFiles, unitLabel: 'resumes' },
      storageMb: { limit: policy.maxStorageMb, unitLabel: 'MB storage' },
      activeRequirements: { limit: policy.maxActiveRequirements, unitLabel: 'open jobs' },
      publicIntakeLinks: { limit: policy.maxPublicIntakeLinks, unitLabel: 'public intake links' },
      automationRules: { limit: policy.maxAutomationRules, unitLabel: 'automation rules' },
      customFields: { limit: policy.maxCustomFields, unitLabel: 'custom fields' },
    };

    const meta = limitMap[resource];
    if (meta.limit === null) return;

    let currentCount = 0;
    if (resource === 'candidates') {
      currentCount = await prisma.candidate.count({ where: { tenantId } });
    } else if (resource === 'cvFiles') {
      currentCount = await prisma.candidate.count({ where: { tenantId, resumeFileUrl: { not: null } } });
    } else if (resource === 'storageMb') {
      const storage = await analyticsService.getWorkspaceStorageUsage(tenantId).catch(() => null);
      currentCount = storage ? storage.measuredBytes / (1024 * 1024) : 0;
    } else if (resource === 'activeRequirements') {
      currentCount = await prisma.requirement.count({
        where: {
          tenantId,
          status: { notIn: ['CLOSED', 'FILLED', 'REJECTED', 'DROPPED', 'CANCELLED'] },
        },
      });
    } else if (resource === 'publicIntakeLinks') {
      currentCount = await prisma.requirement.count({
        where: { tenantId, publicFormEnabled: true },
      });
    } else if (resource === 'automationRules') {
      currentCount = await prisma.automationRule.count({ where: { tenantId } });
    } else if (resource === 'customFields') {
      currentCount = await prisma.customFieldDefinition.count({ where: { tenantId } });
    }

    const result = evaluateResourceQuotaPure({
      planCode: policy.planCode,
      currentCount,
      incrementBy,
      limit: meta.limit,
      limitType: resource,
      unitLabel: meta.unitLabel,
    });

    if (!result.allowed) {
      throw createPlanUpgradeError({
        code: 'PLAN_LIMIT_REACHED',
        statusCode: 403,
        limitType: resource,
        current: result.currentCount,
        limit: result.limit,
        requiredPlan: result.requiredPlan,
        message: result.reason || `Plan limit reached for ${meta.unitLabel}. Upgrade to continue.`,
      });
    }
  }
}

export const planEnforcementService = new PlanEnforcementService();

export function validateTrialSignupEmailPure(params: {
  email: string;
  existingDomainTenantId?: string | null;
  allowFreeEmailSignup?: boolean;
}): { domain: string | null } {
  const domain = extractWorkEmailDomainPure(params.email);
  if (!domain) {
    throw createPlanUpgradeError({
      code: 'WORK_EMAIL_REQUIRED',
      statusCode: 400,
      limitType: 'work_email',
      message: 'A valid corporate work email address is required.',
    });
  }

  if (!params.allowFreeEmailSignup && isFreeConsumerEmailDomain(domain)) {
    throw createPlanUpgradeError({
      code: 'WORK_EMAIL_REQUIRED',
      statusCode: 400,
      limitType: 'work_email',
      message:
        'Please sign up with your company work email address. Free webmail domains (such as Gmail or Yahoo) cannot open a 14-day company trial.',
    });
  }

  if (params.existingDomainTenantId) {
    throw createPlanUpgradeError({
      code: 'PLAN_LIMIT_REACHED',
      statusCode: 409,
      limitType: 'company_trial',
      requiredPlan: 'starter',
      message: `A SquadPipe trial workspace already exists for "${domain}". Ask your workspace administrator to invite you or upgrade an existing workspace.`,
    });
  }

  return { domain };
}

/**
 * Validates work-email requirement and single-trial-per-company-domain policy before creating a workspace.
 */
export async function assertTrialSignupEmailEligible(
  email: string,
  options?: { isDemoDomain?: boolean; excludeTenantId?: string; env?: NodeJS.ProcessEnv }
): Promise<{ domain: string | null }> {
  const env = options?.env || process.env;
  const allowFreeEmailSignup = String(env.ALLOW_FREE_EMAIL_TRIAL_SIGNUP || '').toLowerCase() === 'true';
  const domain = extractWorkEmailDomainPure(email);

  let existingDomainTenantId: string | null = null;
  if (domain && !options?.isDemoDomain && !isFreeConsumerEmailDomain(domain)) {
    try {
      const existing = await prisma.tenantSubscription.findFirst({
        where: {
          companyDomain: domain,
          ...(options?.excludeTenantId ? { tenantId: { not: options.excludeTenantId } } : {}),
        },
        select: { tenantId: true },
      });
      existingDomainTenantId = existing?.tenantId || null;
    } catch {
      existingDomainTenantId = null;
    }
  }

  return validateTrialSignupEmailPure({
    email,
    existingDomainTenantId,
    allowFreeEmailSignup,
  });
}

export function serializePlanUpgradeError(error: any): Record<string, any> | null {
  if (!(error instanceof PlanUpgradeError) && error?.name !== 'PlanUpgradeError') {
    return null;
  }
  return {
    success: false,
    code: error.code,
    limitType: error.limitType,
    current: error.current ?? null,
    limit: error.limit ?? null,
    requiredPlan: error.requiredPlan ?? null,
    upgradeUrl: error.upgradeUrl || '/billing',
    canAddExtraSeat: Boolean(error.canAddExtraSeat),
    extraSeatMonthlyCents: error.extraSeatMonthlyCents ?? 0,
    message: error.message || 'Plan limit reached. Upgrade your plan to continue.',
  };
}

export function sendControllerError(
  res: Response,
  error: any,
  fallbackStatus = 500,
  fallbackMessage = 'Unable to complete this request.'
) {
  const planBody = serializePlanUpgradeError(error);
  if (planBody) {
    return res.status(error.statusCode || 403).json(planBody);
  }
  const status = typeof error?.statusCode === 'number' ? error.statusCode : fallbackStatus;
  if (status >= 500) {
    console.error(`[Controller Error ${status}]`, error?.message || error);
  }
  return res.status(status).json({
    success: false,
    ...(status < 500 && typeof error?.code === 'string' && error.code ? { code: error.code } : {}),
    message: sanitizeThrownError(error, fallbackMessage, status >= 500),
  });
}

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const TRIAL_READ_ONLY_EXEMPT_PREFIXES = [
  '/auth/',
  '/billing/',
  '/platform/',
  '/webhooks/',
  '/candidates/match-search',
];

/**
 * Blocks workspace mutations after the 14-day trial ends while allowing read operations,
 * authentication, and billing upgrades during the 15-day read-only grace period.
 */
export async function trialReadOnlyWriteGuard(
  req: Request,
  res: Response,
  next: NextFunction
) {
  if (!MUTATING_METHODS.has(req.method.toUpperCase())) {
    return next();
  }

  const reqPath = req.path || '';
  if (TRIAL_READ_ONLY_EXEMPT_PREFIXES.some((prefix) => reqPath.startsWith(prefix))) {
    return next();
  }

  const tenantId = req.user?.tenantId;
  if (!tenantId) {
    return next();
  }

  try {
    await planEnforcementService.assertWorkspaceWriteAllowed(tenantId);
    return next();
  } catch (error: any) {
    if (error instanceof PlanUpgradeError || error?.name === 'PlanUpgradeError') {
      return sendControllerError(res, error);
    }
    return next();
  }
}
