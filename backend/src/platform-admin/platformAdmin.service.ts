import crypto from 'node:crypto';
import { Prisma, UserStatus } from '@prisma/client';
import { prisma } from '../config/prisma.config';
import { FORCE_PASSWORD_CHANGE_PREFIX } from '../controllers/auth.controller';
import { resolveAiConfig } from '../config/ai.config';
import { clearTenantSettingsCache } from '../config/smtp.config';
import { cvStorageService } from '../services/cvStorage.service';
import {
  aiUsageService,
  resolveTenantPlanEntitlementPure,
  type TenantSubscriptionSnapshot,
} from '../services/ai/aiUsage.service';
import { complianceService } from '../services/compliance.service';
import { paymentGatewayService } from '../services/billing/paymentGateway.service';
import {
  evaluateSeatQuotaPure,
  planEnforcementService,
  type WorkspacePlanPolicySnapshot,
  type WorkspaceUsageCounters,
} from '../services/billing/planLimits';
import {
  assertPlatformCustomMutationAllowed,
  resolvePlatformBillingOwnership,
  type PlatformBillingOwnership,
} from './platformOwnership';
import {
  tenantAccountRequestService,
  type AccountRequestDto,
} from './tenantAccountRequest.service';

export interface PlatformAdminAuditActor {
  actorEmail: string;
  actorRole?: string;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export type PlatformTenantModeCategory =
  | 'gateway_active'
  | 'custom_active'
  | 'trial_active'
  | 'trial_grace'
  | 'trial_expired'
  | 'past_due'
  | 'paused'
  | 'canceled'
  | 'archived';

export interface PlatformTenantListItem {
  tenantId: string;
  agencyName: string;
  ownerEmail: string | null;
  userCount: number;
  activeUserCount: number;
  pendingVerificationCount: number;
  lastActiveAt: string | null;
  createdAt: string | null;
  companyDomain: string | null;
  billingOwnership: PlatformBillingOwnership;
  modeCategory: PlatformTenantModeCategory;
  isArchived: boolean;
  archivedAt: string | null;
  archiveReason: string | null;
  archivedByEmail: string | null;
  canArchive: boolean;
  archiveBlockReason: string | null;
  planCode: string;
  planName: string;
  isCustomPlan: boolean;
  aiEnabled: boolean;
  billingProvider: string | null;
  billingEnvironment: string | null;
  billingCustomerId: string | null;
  billingSubscriptionId: string | null;
  billingStatus: string | null;
  billingInterval: string | null;
  billingCurrentPeriodEnd: string | null;
  billingCancelAtPeriodEnd: boolean;
  trialEndsAt: string | null;
  trialReadOnlyEndsAt: string | null;
  trialDaysRemaining: number | null;
  effectiveSeatsAllowed: number | null;
  includedUsers: number | null;
  maxUsers: number | null;
  purchasedExtraSeats: number;
  monthlyPlanCredits: number;
  purchasedCreditsBalance: number;
  customInvoiceReference: string | null;
  customDealAmountDisplay: string | null;
  customUpdatedAt: string | null;
}

export interface PlatformOverviewSummary {
  totalWorkspaces: number;
  gatewayActive: number;
  customActive: number;
  trialsActive: number;
  trialsExpiringSoon: number;
  trialsInGrace: number;
  attentionNeeded: number;
  canceledCount: number;
  archivedCount: number;
  aiCallsLast30Days: number;
  openAccountRequests: number;
  recentWebhooks: Array<{
    id: string;
    provider: string;
    eventId: string;
    eventType: string;
    tenantId: string | null;
    processedAt: string;
  }>;
  recentAuditLogs: Array<{
    id: string;
    tenantId: string;
    actorEmail: string | null;
    action: string;
    targetType: string | null;
    targetId: string | null;
    metadata: unknown;
    createdAt: string;
  }>;
}

interface TenantUserAggregate {
  tenantId: string;
  agencyName: string | null;
  ownerEmail: string | null;
  hasAdminOwner: boolean;
  userCount: number;
  activeUserCount: number;
  pendingVerificationCount: number;
  lastActiveAt: Date | null;
  earliestCreatedAt: Date | null;
}

const VALID_CUSTOM_BILLING_STATUSES = new Set(['active', 'paused', 'trialing', 'canceled']);
const VALID_BILLING_INTERVALS = new Set(['monthly', 'annual', 'custom']);
const VALID_CUSTOM_PROVIDERS = new Set(['manual', 'custom', 'none']);

function normalizeRequiredReason(reason: unknown): string {
  const clean = typeof reason === 'string' ? reason.trim() : '';
  if (clean.length < 3) {
    const err: any = new Error('An audit reason (at least 3 characters) is required for platform admin changes.');
    err.statusCode = 400;
    throw err;
  }
  return clean.slice(0, 500);
}

export function normalizePageParamsPure(
  params: { page?: number; limit?: number },
  defaultLimit: number
) {
  const limit = Math.max(1, Math.min(100, Math.floor(params.limit || defaultLimit)));
  const page = Math.max(1, Math.floor(params.page || 1));
  return { limit, page, skip: (page - 1) * limit };
}

export function buildPaginationMetaPure(total: number, page: number, limit: number) {
  const totalPages = Math.max(1, Math.ceil(total / limit));
  return {
    page: Math.min(page, totalPages),
    limit,
    total,
    totalPages,
  };
}

export function computeCreditGrantAdjustmentPure(params: {
  source: string;
  currentAdded: number;
  currentRemaining: number;
  currentUsed: number;
  currentSubBalance: number;
  currentSubTotal: number;
  action: 'set_amount' | 'revert_unused';
  targetTotalCredits?: number;
}): {
  targetTotalCredits: number;
  nextRemaining: number;
  balanceDelta: number;
  nextSubBalance: number;
  nextSubTotal: number;
  nextRefundStatus: string | null;
  isRevert: boolean;
} {
  if (params.source !== 'PLATFORM_GRANT' && params.source !== 'PLAN_BONUS') {
    const err: any = new Error(
      'Only admin-granted credits (PLATFORM_GRANT or PLAN_BONUS) can be adjusted or reverted here. Paid credit packs follow gateway refunds.'
    );
    err.statusCode = 409;
    err.code = 'GATEWAY_PURCHASE_NOT_EDITABLE';
    throw err;
  }

  const used = Math.max(0, Math.floor(Number(params.currentUsed) || 0));
  const remaining = Math.max(0, Math.floor(Number(params.currentRemaining) || 0));
  const currentAdded = Math.max(used, Math.floor(Number(params.currentAdded) || 0));

  let targetTotalCredits: number;
  if (params.action === 'revert_unused') {
    if (remaining <= 0) {
      const err: any = new Error('This credit grant has no remaining unused credits to revert.');
      err.statusCode = 409;
      err.code = 'GRANT_NO_UNUSED_CREDITS';
      throw err;
    }
    targetTotalCredits = used;
  } else {
    const parsed = Number(params.targetTotalCredits);
    if (!Number.isFinite(parsed) || !Number.isInteger(parsed) || parsed < 0 || parsed > 10_000_000) {
      const err: any = new Error('Credits must be a whole number between 0 and 10,000,000.');
      err.statusCode = 400;
      err.code = 'INVALID_CREDIT_ADJUSTMENT';
      throw err;
    }
    if (parsed < used) {
      const err: any = new Error(
        `Cannot set grant total below ${used.toLocaleString('en-US')} because ${used.toLocaleString('en-US')} credits have already been used. Only the ${remaining.toLocaleString('en-US')} unused credits can be modified or reverted.`
      );
      err.statusCode = 400;
      err.code = 'INVALID_CREDIT_ADJUSTMENT';
      throw err;
    }
    targetTotalCredits = parsed;
  }

  const nextRemaining = targetTotalCredits - used;
  const balanceDelta = nextRemaining - remaining;
  const totalDelta = targetTotalCredits - currentAdded;
  const nextSubBalance = Math.max(0, Math.floor(Number(params.currentSubBalance) || 0) + balanceDelta);
  const nextSubTotal = Math.max(0, Math.floor(Number(params.currentSubTotal) || 0) + totalDelta);
  const isRevert = balanceDelta < 0 && nextRemaining === 0;
  const nextRefundStatus =
    nextRemaining === 0 && balanceDelta < 0
      ? used === 0
        ? 'reverted'
        : 'partial_reverted'
      : null;

  return {
    targetTotalCredits,
    nextRemaining,
    balanceDelta,
    nextSubBalance,
    nextSubTotal,
    nextRefundStatus,
    isRevert,
  };
}

export function extractArchiveMetaFromConfigPure(generalConfig: unknown): {
  isArchived: boolean;
  archivedAt: string | null;
  archiveReason: string | null;
  archivedByEmail: string | null;
  previousBillingStatus: string | null;
  previousUserStatuses: Record<string, string>;
} {
  const cfg =
    generalConfig && typeof generalConfig === 'object'
      ? (generalConfig as Record<string, any>)
      : null;
  const isArchived = Boolean(cfg?.archived);
  const rawStatuses =
    cfg?.previousUserStatuses && typeof cfg.previousUserStatuses === 'object'
      ? (cfg.previousUserStatuses as Record<string, string>)
      : {};
  return {
    isArchived,
    archivedAt: isArchived && typeof cfg?.archivedAt === 'string' ? cfg.archivedAt : null,
    archiveReason: isArchived && typeof cfg?.archiveReason === 'string' ? cfg.archiveReason : null,
    archivedByEmail:
      isArchived && typeof cfg?.archivedByEmail === 'string' ? cfg.archivedByEmail : null,
    previousBillingStatus:
      typeof cfg?.previousBillingStatus === 'string' ? cfg.previousBillingStatus : null,
    previousUserStatuses: rawStatuses,
  };
}

export function evaluateWorkspaceArchiveEligibilityPure(params: {
  tenantId: string;
  ownershipMode: 'gateway_managed' | 'custom_or_trial';
  planCode: string;
  billingStatus?: string | null;
  isArchived?: boolean;
}): { canArchive: boolean; blockReason: string | null } {
  if (params.tenantId === 'squadpipe-agency') {
    return {
      canArchive: false,
      blockReason: 'The built-in default workspace cannot be archived or deleted.',
    };
  }
  if (params.isArchived) {
    return {
      canArchive: false,
      blockReason: 'Workspace is already archived.',
    };
  }
  if (params.ownershipMode === 'gateway_managed') {
    return {
      canArchive: false,
      blockReason: 'Active payment gateway subscriptions cannot be archived.',
    };
  }
  const status = String(params.billingStatus || '').trim().toLowerCase();
  if (
    params.planCode !== 'free' &&
    status !== 'canceled' &&
    status !== 'cancelled' &&
    status !== 'expired'
  ) {
    return {
      canArchive: false,
      blockReason: 'Workspaces with an active paid or custom plan must be ended or canceled before archiving.',
    };
  }
  return { canArchive: true, blockReason: null };
}

function classifyModeCategory(
  ownership: PlatformBillingOwnership,
  billingStatusRaw: string | null | undefined,
  trial: { isTrial: boolean; status: string },
  isArchived = false
): PlatformTenantModeCategory {
  if (isArchived) return 'archived';
  const status = String(billingStatusRaw || '').trim().toLowerCase();
  if (status === 'paused') return 'paused';
  if (status === 'past_due' || status === 'on_hold' || status === 'failed') return 'past_due';
  if (status === 'canceled' || status === 'cancelled' || status === 'expired') return 'canceled';
  if (ownership.mode === 'gateway_managed') return 'gateway_active';

  if (trial.isTrial) {
    if (trial.status === 'trial_active') return 'trial_active';
    if (trial.status === 'trial_read_only') return 'trial_grace';
    return 'trial_expired';
  }
  return 'custom_active';
}

export function buildPlatformTenantDirectoryRowPure(params: {
  tenantId: string;
  subscription?: (TenantSubscriptionSnapshot & {
    id?: string;
    updatedAt?: Date | string | null;
  }) | null;
  userAgg?: TenantUserAggregate | null;
  settingsAgencyName?: string | null;
  generalConfig?: unknown;
  now?: Date;
}): PlatformTenantListItem {
  const now = params.now || new Date();
  const baseConfig = resolveAiConfig();
  const sub = params.subscription || null;
  const entitlement = resolveTenantPlanEntitlementPure(baseConfig, sub, now);
  const ownership = resolvePlatformBillingOwnership(sub);
  const archiveMeta = extractArchiveMetaFromConfigPure(params.generalConfig);
  const archiveEligibility = evaluateWorkspaceArchiveEligibilityPure({
    tenantId: params.tenantId,
    ownershipMode: ownership.mode,
    planCode: entitlement.planCode,
    billingStatus: sub?.billingStatus ?? entitlement.billingStatus,
    isArchived: archiveMeta.isArchived,
  });
  const seatEval = evaluateSeatQuotaPure({
    planCode: entitlement.planCode,
    currentUsers: params.userAgg?.activeUserCount || 0,
    additionalSeats: 1,
    includedUsers: entitlement.includedUsers,
    maxUsers: entitlement.maxUsers,
    purchasedExtraSeats: entitlement.purchasedExtraSeats,
    extraUserMonthlyCents: entitlement.extraUserMonthlyCents,
  });

  const modeCategory = classifyModeCategory(
    ownership,
    sub?.billingStatus ?? entitlement.billingStatus,
    entitlement.trial,
    archiveMeta.isArchived
  );

  const agencyName =
    (params.userAgg?.agencyName || '').trim() ||
    (params.settingsAgencyName || '').trim() ||
    'SquadPipe Workspace';

  const earliestCreated = sub?.createdAt || params.userAgg?.earliestCreatedAt || null;

  // Keep trial days accurate relative to `now` when evaluated in tests
  const trialDaysRemaining =
    entitlement.trial.isTrial && entitlement.trial.trialEndsAt
      ? entitlement.trial.daysRemaining
      : null;

  return {
    tenantId: params.tenantId,
    agencyName,
    ownerEmail: params.userAgg?.ownerEmail || null,
    userCount: params.userAgg?.userCount || 0,
    activeUserCount: params.userAgg?.activeUserCount || 0,
    pendingVerificationCount: params.userAgg?.pendingVerificationCount || 0,
    lastActiveAt: params.userAgg?.lastActiveAt ? params.userAgg.lastActiveAt.toISOString() : null,
    createdAt: earliestCreated ? new Date(earliestCreated).toISOString() : null,
    companyDomain: sub?.companyDomain || null,
    billingOwnership: ownership,
    modeCategory,
    isArchived: archiveMeta.isArchived,
    archivedAt: archiveMeta.archivedAt,
    archiveReason: archiveMeta.archiveReason,
    archivedByEmail: archiveMeta.archivedByEmail,
    canArchive: archiveEligibility.canArchive,
    archiveBlockReason: archiveEligibility.blockReason,
    planCode: entitlement.planCode,
    planName: entitlement.planName,
    isCustomPlan: entitlement.isCustomPlan,
    aiEnabled: entitlement.aiEnabled,
    billingProvider: entitlement.billingProvider,
    billingEnvironment: entitlement.billingEnvironment,
    billingCustomerId: sub?.billingCustomerId || null,
    billingSubscriptionId: sub?.billingSubscriptionId || null,
    billingStatus: sub?.billingStatus || entitlement.billingStatus,
    billingInterval: entitlement.billingInterval,
    billingCurrentPeriodEnd: entitlement.billingCurrentPeriodEnd,
    billingCancelAtPeriodEnd: entitlement.billingCancelAtPeriodEnd,
    trialEndsAt: entitlement.trial.trialEndsAt,
    trialReadOnlyEndsAt: entitlement.trial.trialReadOnlyEndsAt,
    trialDaysRemaining,
    effectiveSeatsAllowed: seatEval.effectiveSeatsAllowed,
    includedUsers: entitlement.includedUsers,
    maxUsers: entitlement.maxUsers,
    purchasedExtraSeats: entitlement.purchasedExtraSeats,
    monthlyPlanCredits: entitlement.monthlyPlanCredits,
    purchasedCreditsBalance: entitlement.purchasedCreditsBalance,
    customInvoiceReference: sub?.customInvoiceReference || null,
    customDealAmountDisplay: sub?.customDealAmountDisplay || null,
    customUpdatedAt: sub?.customUpdatedAt
      ? new Date(sub.customUpdatedAt).toISOString()
      : null,
  };
}

export function filterPlatformTenantsPure(
  rows: PlatformTenantListItem[],
  params: {
    search?: string;
    mode?: string;
    planCode?: string;
    expiringWithinDays?: number | null;
    sortBy?: string;
    sortDir?: string;
    now?: Date;
  } = {}
): PlatformTenantListItem[] {
  const nowMs = (params.now || new Date()).getTime();
  const search = String(params.search || '').trim().toLowerCase();
  const mode = String(params.mode || 'all').trim().toLowerCase();
  const planCode = String(params.planCode || '').trim().toLowerCase();
  const expDays =
    typeof params.expiringWithinDays === 'number' &&
    Number.isFinite(params.expiringWithinDays) &&
    params.expiringWithinDays > 0
      ? Math.floor(params.expiringWithinDays)
      : null;

  const filtered = rows.filter((row) => {
    if (search) {
      const haystack = [
        row.tenantId,
        row.agencyName,
        row.ownerEmail,
        row.companyDomain,
        row.billingCustomerId,
        row.billingSubscriptionId,
        row.planName,
        row.customInvoiceReference,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(search)) return false;
    }

    if (planCode && planCode !== 'all' && row.planCode.toLowerCase() !== planCode) {
      return false;
    }

    if (mode === 'archived') {
      if (!row.isArchived) return false;
    } else {
      if (row.isArchived) return false;
      if (mode === 'gateway' && row.billingOwnership.mode !== 'gateway_managed') return false;
      if (mode === 'custom') {
        const isCustom =
          row.billingOwnership.mode === 'custom_or_trial' &&
          (row.isCustomPlan || row.billingProvider === 'manual' || row.billingProvider === 'custom');
        if (!isCustom) return false;
      }
      if (mode === 'unverified') {
        if ((row.pendingVerificationCount || 0) <= 0) return false;
      }
      if (mode === 'trial') {
        if (
          row.modeCategory !== 'trial_active' &&
          row.modeCategory !== 'trial_grace' &&
          row.modeCategory !== 'trial_expired'
        ) {
          return false;
        }
      }
      if (mode === 'past_due' && row.modeCategory !== 'past_due') return false;
      if (mode === 'paused' && row.modeCategory !== 'paused') return false;
      if (mode === 'canceled' && row.modeCategory !== 'canceled') return false;
      if (mode === 'attention') {
        if (
          row.modeCategory !== 'past_due' &&
          row.modeCategory !== 'paused' &&
          row.modeCategory !== 'trial_grace' &&
          row.modeCategory !== 'trial_expired'
        ) {
          return false;
        }
      }
      if (mode === 'expiring_soon') {
        const cutoffMs = nowMs + 7 * 24 * 60 * 60 * 1000;
        const expDate = row.billingCurrentPeriodEnd || row.trialEndsAt;
        if (!expDate) return false;
        const expMs = new Date(expDate).getTime();
        if (!Number.isFinite(expMs) || expMs < nowMs || expMs > cutoffMs) return false;
      }
    }

    if (expDays !== null) {
      const cutoffMs = nowMs + expDays * 24 * 60 * 60 * 1000;
      const expDate = row.billingCurrentPeriodEnd || row.trialEndsAt;
      if (!expDate) return false;
      const expMs = new Date(expDate).getTime();
      if (!Number.isFinite(expMs) || expMs < nowMs || expMs > cutoffMs) return false;
    }

    return true;
  });

  const sortBy = String(params.sortBy || 'createdAt').trim();
  const sortDir = String(params.sortDir || 'desc').trim().toLowerCase() === 'asc' ? 1 : -1;

  return filtered.slice().sort((a, b) => {
    if (sortBy === 'users') {
      return (a.userCount - b.userCount) * sortDir;
    }
    if (sortBy === 'lastActiveAt') {
      const aTime = a.lastActiveAt ? new Date(a.lastActiveAt).getTime() : 0;
      const bTime = b.lastActiveAt ? new Date(b.lastActiveAt).getTime() : 0;
      return (aTime - bTime) * sortDir;
    }
    if (sortBy === 'periodEnd') {
      const aEnd = a.billingCurrentPeriodEnd || a.trialEndsAt;
      const bEnd = b.billingCurrentPeriodEnd || b.trialEndsAt;
      const aTime = aEnd ? new Date(aEnd).getTime() : 0;
      const bTime = bEnd ? new Date(bEnd).getTime() : 0;
      return (aTime - bTime) * sortDir;
    }
    if (sortBy === 'agencyName') {
      return a.agencyName.localeCompare(b.agencyName) * sortDir;
    }
    const aCreated = a.createdAt ? new Date(a.createdAt).getTime() : 0;
    const bCreated = b.createdAt ? new Date(b.createdAt).getTime() : 0;
    return (aCreated - bCreated) * sortDir;
  });
}

export function computePlatformOverviewStatsPure(
  rows: PlatformTenantListItem[],
  now: Date = new Date()
) {
  const nowMs = now.getTime();
  const soonCutoffMs = nowMs + 3 * 24 * 60 * 60 * 1000;

  let gatewayActive = 0;
  let customActive = 0;
  let trialsActive = 0;
  let trialsExpiringSoon = 0;
  let trialsInGrace = 0;
  let attentionNeeded = 0;
  let canceledCount = 0;
  let archivedCount = 0;
  let activeWorkspaceCount = 0;

  for (const row of rows) {
    if (row.isArchived || row.modeCategory === 'archived') {
      archivedCount += 1;
      continue;
    }
    activeWorkspaceCount += 1;
    switch (row.modeCategory) {
      case 'gateway_active':
        gatewayActive += 1;
        break;
      case 'custom_active':
        customActive += 1;
        break;
      case 'trial_active': {
        trialsActive += 1;
        if (row.trialEndsAt) {
          const endMs = new Date(row.trialEndsAt).getTime();
          if (Number.isFinite(endMs) && endMs >= nowMs && endMs <= soonCutoffMs) {
            trialsExpiringSoon += 1;
          }
        }
        break;
      }
      case 'trial_grace':
        trialsInGrace += 1;
        attentionNeeded += 1;
        break;
      case 'past_due':
      case 'paused':
      case 'trial_expired':
        attentionNeeded += 1;
        break;
      case 'canceled':
        canceledCount += 1;
        break;
    }
  }

  return {
    totalWorkspaces: activeWorkspaceCount,
    gatewayActive,
    customActive,
    trialsActive,
    trialsExpiringSoon,
    trialsInGrace,
    attentionNeeded,
    canceledCount,
    archivedCount,
  };
}

class PlatformAdminService {
  private async assertTenantExists(tenantId: string): Promise<{
    tenantId: string;
    subscription: any | null;
    userCount: number;
  }> {
    const [subscription, userCount, settingsRow] = await Promise.all([
      prisma.tenantSubscription.findUnique({
        where: { tenantId },
        include: { plan: true },
      }),
      prisma.user.count({ where: { tenantId } }),
      prisma.tenantSettings.findUnique({
        where: { tenantId },
        select: { tenantId: true },
      }),
    ]);

    if (!subscription && userCount === 0 && !settingsRow) {
      const err: any = new Error(`Tenant workspace "${tenantId}" was not found.`);
      err.statusCode = 404;
      throw err;
    }

    return { tenantId, subscription, userCount };
  }

  private async loadAllTenantRows(): Promise<PlatformTenantListItem[]> {
    const [users, subscriptions, settingsRows, pendingTokens] = await Promise.all([
      prisma.user.findMany({
        select: {
          id: true,
          tenantId: true,
          email: true,
          agencyName: true,
          role: true,
          status: true,
          lastActiveAt: true,
          createdAt: true,
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.tenantSubscription.findMany({
        include: { plan: true },
      }),
      prisma.tenantSettings.findMany({
        select: {
          tenantId: true,
          generalConfig: true,
        },
      }),
      typeof (prisma as any).refreshToken?.findMany === 'function'
        ? prisma.refreshToken.findMany({
            where: {
              token: { startsWith: 'signup_unverified_' },
              revokedAt: null,
            },
            select: { userId: true },
          })
        : Promise.resolve([]),
    ]);

    const pendingUserIds = new Set(pendingTokens.map((t) => t.userId));
    const userAggMap = new Map<string, TenantUserAggregate>();
    for (const user of users) {
      const key = user.tenantId;
      let agg = userAggMap.get(key);
      if (!agg) {
        agg = {
          tenantId: key,
          agencyName: user.agencyName || null,
          ownerEmail: null,
          hasAdminOwner: false,
          userCount: 0,
          activeUserCount: 0,
          pendingVerificationCount: 0,
          lastActiveAt: null,
          earliestCreatedAt: null,
        };
        userAggMap.set(key, agg);
      }

      agg.userCount += 1;
      if (user.status === 'ACTIVE' || user.status === 'INVITED') {
        agg.activeUserCount += 1;
      }
      if (pendingUserIds.has(user.id)) {
        agg.pendingVerificationCount += 1;
      }
      if (!agg.hasAdminOwner && user.role === 'ADMINISTRATOR') {
        agg.ownerEmail = user.email;
        agg.hasAdminOwner = true;
      } else if (!agg.ownerEmail) {
        agg.ownerEmail = user.email;
      }
      if (user.agencyName && !agg.agencyName) {
        agg.agencyName = user.agencyName;
      }
      if (user.lastActiveAt && (!agg.lastActiveAt || user.lastActiveAt > agg.lastActiveAt)) {
        agg.lastActiveAt = user.lastActiveAt;
      }
      if (user.createdAt && (!agg.earliestCreatedAt || user.createdAt < agg.earliestCreatedAt)) {
        agg.earliestCreatedAt = user.createdAt;
      }
    }

    const subMap = new Map<string, any>();
    for (const sub of subscriptions) {
      subMap.set(sub.tenantId, sub);
    }

    const settingsAgencyMap = new Map<string, string>();
    const settingsConfigMap = new Map<string, unknown>();
    for (const row of settingsRows) {
      settingsConfigMap.set(row.tenantId, row.generalConfig);
      const cfg =
        row.generalConfig && typeof row.generalConfig === 'object'
          ? (row.generalConfig as Record<string, any>)
          : null;
      const name = typeof cfg?.agencyName === 'string' ? cfg.agencyName.trim() : '';
      if (name) {
        settingsAgencyMap.set(row.tenantId, name);
      }
    }

    const allTenantIds = new Set<string>([
      ...userAggMap.keys(),
      ...subMap.keys(),
      ...settingsAgencyMap.keys(),
    ]);

    const now = new Date();
    const rows: PlatformTenantListItem[] = [];
    for (const tenantId of allTenantIds) {
      rows.push(
        buildPlatformTenantDirectoryRowPure({
          tenantId,
          subscription: subMap.get(tenantId) || null,
          userAgg: userAggMap.get(tenantId) || null,
          settingsAgencyName: settingsAgencyMap.get(tenantId) || null,
          generalConfig: settingsConfigMap.get(tenantId) || null,
          now,
        })
      );
    }
    return rows;
  }

  async getOverview(): Promise<PlatformOverviewSummary> {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const [rows, aiCallsLast30Days, openAccountRequests, recentWebhooks, recentAuditLogs] = await Promise.all([
      this.loadAllTenantRows(),
      prisma.aiUsageLog.count({ where: { createdAt: { gte: thirtyDaysAgo } } }),
      prisma.tenantAccountRequest.count({ where: { status: { in: ['OPEN', 'IN_REVIEW'] } } }),
      prisma.paymentWebhookEvent.findMany({
        orderBy: { processedAt: 'desc' },
        take: 10,
      }),
      prisma.securityAuditLog.findMany({
        where: {
          OR: [
            { actorRole: 'PLATFORM_ADMIN' },
            { action: { startsWith: 'PLATFORM_ADMIN_' } },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    const stats = computePlatformOverviewStatsPure(rows);
    return {
      ...stats,
      aiCallsLast30Days,
      openAccountRequests,
      recentWebhooks: recentWebhooks.map((w) => ({
        id: w.id,
        provider: w.provider,
        eventId: w.eventId,
        eventType: w.eventType,
        tenantId: w.tenantId,
        processedAt: w.processedAt.toISOString(),
      })),
      recentAuditLogs: recentAuditLogs.map((a) => ({
        id: a.id,
        tenantId: a.tenantId,
        actorEmail: a.actorEmail,
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        metadata: a.metadata,
        createdAt: a.createdAt.toISOString(),
      })),
    };
  }

  async listTenants(params: {
    search?: string;
    mode?: string;
    planCode?: string;
    expiringWithinDays?: number | null;
    sortBy?: string;
    sortDir?: string;
    page?: number;
    limit?: number;
  }) {
    const allRows = await this.loadAllTenantRows();
    const overviewStats = computePlatformOverviewStatsPure(allRows);
    const filtered = filterPlatformTenantsPure(allRows, params);

    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 25)));
    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const page = Math.max(1, Math.min(totalPages, Math.floor(params.page || 1)));
    const offset = (page - 1) * limit;

    return {
      items: filtered.slice(offset, offset + limit),
      pagination: {
        page,
        limit,
        total,
        totalPages,
      },
      summary: overviewStats,
    };
  }

  async getTenantDetail(tenantId: string): Promise<{
    tenantId: string;
    agencyName: string;
    ownerEmail: string | null;
    billingOwnership: PlatformBillingOwnership;
    modeCategory: PlatformTenantModeCategory;
    isArchived: boolean;
    archivedAt: string | null;
    archiveReason: string | null;
    archivedByEmail: string | null;
    canArchive: boolean;
    archiveBlockReason: string | null;
    subscription: Record<string, any> | null;
    entitlement: ReturnType<typeof resolveTenantPlanEntitlementPure>;
    policy: WorkspacePlanPolicySnapshot;
    usageCounters: WorkspaceUsageCounters;
    aiUsage: {
      usedThisMonth: number;
      usedPlanTotal: number;
      last30DaysCount: number;
      byFeature: Array<{ feature: string; count: number }>;
      recentLogs: Array<{
        id: string;
        provider: string;
        model: string;
        feature: string;
        creditSource: string;
        inputTokens: number;
        outputTokens: number;
        latencyMs: number;
        createdAt: string;
      }>;
    };
    users: Array<{
      id: string;
      email: string;
      fullName: string;
      agencyName: string;
      role: string;
      status: string;
      rateMasked: boolean;
      pendingVerification: boolean;
      lastActiveAt: string | null;
      createdAt: string;
    }>;
    creditPurchases: Array<{
      id: string;
      creditsAdded: number;
      creditsRemaining: number;
      creditsUsed: number;
      source: string;
      packCode: string | null;
      paymentId: string | null;
      referenceId: string | null;
      refundStatus: string | null;
      refundedAt: string | null;
      notes: string | null;
      createdAt: string;
    }>;
    webhooks: Array<{
      id: string;
      provider: string;
      eventId: string;
      eventType: string;
      payloadHash: string | null;
      processedAt: string;
    }>;
    auditLogs: Array<{
      id: string;
      actorEmail: string | null;
      actorRole: string | null;
      action: string;
      targetType: string | null;
      targetId: string | null;
      ipAddress: string | null;
      metadata: unknown;
      createdAt: string;
    }>;
    accountRequests: AccountRequestDto[];
  }> {
    const { subscription } = await this.assertTenantExists(tenantId);

    const now = new Date();
    const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [
      policy,
      usageCounters,
      users,
      creditPurchases,
      webhooks,
      auditLogs,
      settingsRow,
      usedThisMonth,
      usedPlanAllTime,
      last30DaysCount,
      aiGroupedByFeature,
      recentAiLogs,
      accountRequests,
    ] = await Promise.all([
      planEnforcementService.getPolicySnapshot(tenantId),
      planEnforcementService.getUsageCounters(tenantId),
      prisma.user.findMany({
        where: { tenantId },
        select: {
          id: true,
          email: true,
          fullName: true,
          agencyName: true,
          role: true,
          status: true,
          rateMasked: true,
          lastActiveAt: true,
          createdAt: true,
        },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
      }),
      prisma.aiCreditPurchase.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.paymentWebhookEvent.findMany({
        where: { tenantId },
        orderBy: { processedAt: 'desc' },
        take: 25,
      }),
      prisma.securityAuditLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      prisma.tenantSettings.findUnique({
        where: { tenantId },
        select: { generalConfig: true },
      }),
      prisma.aiUsageLog.count({
        where: { tenantId, creditSource: 'plan', createdAt: { gte: monthStart } },
      }),
      prisma.aiUsageLog.count({
        where: { tenantId, creditSource: 'plan' },
      }),
      prisma.aiUsageLog.count({
        where: { tenantId, createdAt: { gte: thirtyDaysAgo } },
      }),
      prisma.aiUsageLog.groupBy({
        by: ['feature'],
        where: { tenantId, createdAt: { gte: thirtyDaysAgo } },
        _count: { _all: true },
      }),
      prisma.aiUsageLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      tenantAccountRequestService.listRequestsForTenant(tenantId, 20),
    ]);

    const entitlement = resolveTenantPlanEntitlementPure(resolveAiConfig(), subscription);
    const ownership = resolvePlatformBillingOwnership(subscription);
    const archiveMeta = extractArchiveMetaFromConfigPure(settingsRow?.generalConfig);
    const archiveEligibility = evaluateWorkspaceArchiveEligibilityPure({
      tenantId,
      ownershipMode: ownership.mode,
      planCode: entitlement.planCode,
      billingStatus: subscription?.billingStatus ?? entitlement.billingStatus,
      isArchived: archiveMeta.isArchived,
    });
    const modeCategory = classifyModeCategory(
      ownership,
      subscription?.billingStatus ?? entitlement.billingStatus,
      entitlement.trial,
      archiveMeta.isArchived
    );

    const cfg =
      settingsRow?.generalConfig && typeof settingsRow.generalConfig === 'object'
        ? (settingsRow.generalConfig as Record<string, any>)
        : null;
    const settingsAgency = typeof cfg?.agencyName === 'string' ? cfg.agencyName.trim() : '';
    const adminUser = users.find((u) => u.role === 'ADMINISTRATOR') || users[0] || null;
    const agencyName = adminUser?.agencyName?.trim() || settingsAgency || 'SquadPipe Workspace';

    const userIds = users.map((u) => u.id);
    const pendingMarkers =
      userIds.length > 0 && typeof (prisma as any).refreshToken?.findMany === 'function'
        ? await prisma.refreshToken.findMany({
            where: {
              userId: { in: userIds },
              token: { startsWith: 'signup_unverified_' },
              revokedAt: null,
            },
            select: { userId: true },
          })
        : [];
    const pendingUserIdSet = new Set(pendingMarkers.map((m) => m.userId));

    return {
      tenantId,
      agencyName,
      ownerEmail: adminUser?.email || null,
      billingOwnership: ownership,
      modeCategory,
      isArchived: archiveMeta.isArchived,
      archivedAt: archiveMeta.archivedAt,
      archiveReason: archiveMeta.archiveReason,
      archivedByEmail: archiveMeta.archivedByEmail,
      canArchive: archiveEligibility.canArchive,
      archiveBlockReason: archiveEligibility.blockReason,
      subscription: subscription
        ? {
            id: subscription.id,
            planId: subscription.planId,
            planCode: subscription.plan?.code || entitlement.planCode,
            aiEnabled: subscription.aiEnabled,
            customPlanName: subscription.customPlanName,
            customMonthlyCredits: subscription.customMonthlyCredits,
            customMaxUsers: subscription.customMaxUsers,
            customMaxCandidates: subscription.customMaxCandidates,
            customMaxStorageMb: subscription.customMaxStorageMb,
            customAllowByoKey: subscription.customAllowByoKey,
            customActionCenterAgent: subscription.customActionCenterAgent,
            customComplianceExports: subscription.customComplianceExports,
            companyDomain: subscription.companyDomain,
            trialStartedAt: subscription.trialStartedAt
              ? subscription.trialStartedAt.toISOString()
              : null,
            trialEndsAt: subscription.trialEndsAt ? subscription.trialEndsAt.toISOString() : null,
            trialReadOnlyEndsAt: subscription.trialReadOnlyEndsAt
              ? subscription.trialReadOnlyEndsAt.toISOString()
              : null,
            trialWarningStage: subscription.trialWarningStage,
            purchasedExtraSeats: subscription.purchasedExtraSeats,
            purchasedCreditsBalance: subscription.purchasedCreditsBalance,
            purchasedCreditsTotal: subscription.purchasedCreditsTotal,
            billingProvider: subscription.billingProvider,
            billingEnvironment: subscription.billingEnvironment,
            billingCustomerId: subscription.billingCustomerId,
            billingSubscriptionId: subscription.billingSubscriptionId,
            billingStatus: subscription.billingStatus,
            billingInterval: subscription.billingInterval,
            billingCurrentPeriodEnd: subscription.billingCurrentPeriodEnd
              ? subscription.billingCurrentPeriodEnd.toISOString()
              : null,
            billingCancelAtPeriodEnd: subscription.billingCancelAtPeriodEnd,
            scheduledPlanCode: subscription.scheduledPlanCode,
            scheduledBillingInterval: subscription.scheduledBillingInterval,
            scheduledExtraSeats: subscription.scheduledExtraSeats,
            scheduledChangeEffectiveAt: subscription.scheduledChangeEffectiveAt
              ? subscription.scheduledChangeEffectiveAt.toISOString()
              : null,
            customInvoiceReference: subscription.customInvoiceReference ?? null,
            customContractNotes: subscription.customContractNotes ?? null,
            customDealAmountDisplay: subscription.customDealAmountDisplay ?? null,
            customUpdatedAt: subscription.customUpdatedAt
              ? subscription.customUpdatedAt.toISOString()
              : null,
            createdAt: subscription.createdAt.toISOString(),
            updatedAt: subscription.updatedAt.toISOString(),
          }
        : null,
      entitlement,
      policy,
      usageCounters,
      aiUsage: {
        usedThisMonth,
        usedPlanTotal: entitlement.aiCreditsOneTime ? usedPlanAllTime : usedThisMonth,
        last30DaysCount,
        byFeature: aiGroupedByFeature.map((entry) => ({
          feature: entry.feature,
          count: entry._count._all,
        })),
        recentLogs: recentAiLogs.map((log) => ({
          id: log.id,
          provider: log.provider,
          model: log.model,
          feature: log.feature,
          creditSource: log.creditSource,
          inputTokens: log.inputTokens,
          outputTokens: log.outputTokens,
          latencyMs: log.latencyMs,
          createdAt: log.createdAt.toISOString(),
        })),
      },
      users: users.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        agencyName: u.agencyName,
        role: u.role,
        status: u.status,
        rateMasked: u.rateMasked,
        pendingVerification: pendingUserIdSet.has(u.id),
        lastActiveAt: u.lastActiveAt ? u.lastActiveAt.toISOString() : null,
        createdAt: u.createdAt.toISOString(),
      })),
      creditPurchases: creditPurchases.map((p) => ({
        id: p.id,
        creditsAdded: p.creditsAdded,
        creditsRemaining: p.creditsRemaining,
        creditsUsed: p.creditsUsed,
        source: p.source,
        packCode: p.packCode,
        paymentId: p.paymentId,
        referenceId: p.referenceId,
        refundStatus: p.refundStatus,
        refundedAt: p.refundedAt ? p.refundedAt.toISOString() : null,
        notes: p.notes,
        createdAt: p.createdAt.toISOString(),
      })),
      webhooks: webhooks.map((w) => ({
        id: w.id,
        provider: w.provider,
        eventId: w.eventId,
        eventType: w.eventType,
        payloadHash: w.payloadHash,
        processedAt: w.processedAt.toISOString(),
      })),
      auditLogs: auditLogs.map((a) => ({
        id: a.id,
        actorEmail: a.actorEmail,
        actorRole: a.actorRole,
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        ipAddress: a.ipAddress,
        metadata: a.metadata,
        createdAt: a.createdAt.toISOString(),
      })),
      accountRequests,
    };
  }

  async updateCustomBilling(
    tenantId: string,
    input: {
      lifecycleAction?: 'save_custom_deal' | 'pause' | 'reactivate' | 'end_custom';
      endMode?: 'canceled' | 'free_expired';
      planCode?: string;
      customPlanName?: string | null;
      billingProvider?: string | null;
      billingStatus?: string | null;
      billingInterval?: string | null;
      billingCurrentPeriodEnd?: string | null;
      customMaxUsers?: number | null;
      customMaxCandidates?: number | null;
      customMaxStorageMb?: number | null;
      customMonthlyCredits?: number | null;
      purchasedExtraSeats?: number | null;
      aiEnabled?: boolean | null;
      allowByoKey?: boolean | null;
      actionCenterAgentEnabled?: boolean | null;
      customComplianceExports?: boolean | null;
      customInvoiceReference?: string | null;
      customContractNotes?: string | null;
      customDealAmountDisplay?: string | null;
      reason?: string;
    },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason);
    const { subscription: current } = await this.assertTenantExists(tenantId);

    const lifecycleAction = input.lifecycleAction || 'save_custom_deal';

    if (lifecycleAction === 'pause') {
      assertPlatformCustomMutationAllowed(current, { billingStatus: 'paused' });
      await aiUsageService.savePlatformAiEntitlement(tenantId, {
        billingStatus: 'paused',
        auditContext: {
          actorEmail: actor.actorEmail,
          actorRole: actor.actorRole || 'PLATFORM_ADMIN',
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          reason,
          action: 'PLATFORM_ADMIN_CUSTOM_PLAN_PAUSED',
        },
      });
      return this.getTenantDetail(tenantId);
    }

    if (lifecycleAction === 'reactivate') {
      assertPlatformCustomMutationAllowed(current, { billingStatus: 'active' });
      const targetStatus =
        current?.plan?.code === 'free' && !current?.customPlanName ? 'trialing' : 'active';
      await aiUsageService.savePlatformAiEntitlement(tenantId, {
        billingStatus: targetStatus,
        auditContext: {
          actorEmail: actor.actorEmail,
          actorRole: actor.actorRole || 'PLATFORM_ADMIN',
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          reason,
          action: 'PLATFORM_ADMIN_CUSTOM_PLAN_REACTIVATED',
        },
      });
      return this.getTenantDetail(tenantId);
    }

    if (lifecycleAction === 'end_custom') {
      assertPlatformCustomMutationAllowed(current, { billingStatus: 'canceled' });
      const resetToExpiredFree = input.endMode === 'free_expired';
      await aiUsageService.savePlatformAiEntitlement(tenantId, {
        ...(resetToExpiredFree
          ? {
              planCode: 'free',
              customPlanName: null,
              customMonthlyCredits: null,
              customMaxUsers: null,
              customMaxCandidates: null,
              customMaxStorageMb: null,
              allowByoKey: null,
              actionCenterAgentEnabled: null,
              customComplianceExports: null,
              billingProvider: 'none',
              billingInterval: null,
              billingCurrentPeriodEnd: null,
              billingStatus: 'canceled',
            }
          : {
              billingStatus: 'canceled',
            }),
        auditContext: {
          actorEmail: actor.actorEmail,
          actorRole: actor.actorRole || 'PLATFORM_ADMIN',
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          reason,
          action: 'PLATFORM_ADMIN_CUSTOM_PLAN_ENDED',
        },
      });
      return this.getTenantDetail(tenantId);
    }

    if (input.billingStatus !== undefined && input.billingStatus !== null) {
      const normalizedStatus = String(input.billingStatus).trim().toLowerCase();
      if (!VALID_CUSTOM_BILLING_STATUSES.has(normalizedStatus)) {
        const err: any = new Error(
          `Invalid billingStatus "${input.billingStatus}". Allowed values: active, paused, trialing, canceled.`
        );
        err.statusCode = 400;
        throw err;
      }
    }

    if (input.billingInterval !== undefined && input.billingInterval !== null) {
      const normalizedInterval = String(input.billingInterval).trim().toLowerCase();
      if (normalizedInterval && !VALID_BILLING_INTERVALS.has(normalizedInterval)) {
        const err: any = new Error(
          `Invalid billingInterval "${input.billingInterval}". Allowed values: monthly, annual, custom.`
        );
        err.statusCode = 400;
        throw err;
      }
    }

    if (input.billingProvider !== undefined && input.billingProvider !== null) {
      const normalizedProvider = String(input.billingProvider).trim().toLowerCase();
      if (normalizedProvider && !VALID_CUSTOM_PROVIDERS.has(normalizedProvider)) {
        const err: any = new Error(
          'Custom billing updates may only set billingProvider to manual, custom, or none.'
        );
        err.statusCode = 400;
        throw err;
      }
    }

    assertPlatformCustomMutationAllowed(current, {
      planCode: input.planCode ?? 'custom',
      billingStatus: input.billingStatus ?? 'active',
    });

    const currentProviderLower = String(current?.billingProvider || '').trim().toLowerCase();
    const resolvedProvider =
      input.billingProvider !== undefined
        ? input.billingProvider
        : currentProviderLower === 'manual' || currentProviderLower === 'custom'
          ? currentProviderLower
          : 'manual';

    await aiUsageService.savePlatformAiEntitlement(tenantId, {
      planCode: input.planCode || (current?.plan?.code === 'free' ? 'custom' : current?.plan?.code || 'custom'),
      ...(input.customPlanName !== undefined ? { customPlanName: input.customPlanName } : {}),
      billingProvider: resolvedProvider,
      billingStatus: input.billingStatus || 'active',
      ...(input.billingInterval !== undefined ? { billingInterval: input.billingInterval } : {}),
      ...(input.billingCurrentPeriodEnd !== undefined
        ? { billingCurrentPeriodEnd: input.billingCurrentPeriodEnd }
        : {}),
      ...(input.customMaxUsers !== undefined ? { customMaxUsers: input.customMaxUsers } : {}),
      ...(input.customMaxCandidates !== undefined
        ? { customMaxCandidates: input.customMaxCandidates }
        : {}),
      ...(input.customMaxStorageMb !== undefined
        ? { customMaxStorageMb: input.customMaxStorageMb }
        : {}),
      ...(input.customMonthlyCredits !== undefined
        ? { customMonthlyCredits: input.customMonthlyCredits }
        : {}),
      ...(input.purchasedExtraSeats !== undefined
        ? { purchasedExtraSeats: input.purchasedExtraSeats }
        : {}),
      ...(input.aiEnabled !== undefined ? { aiEnabled: input.aiEnabled } : {}),
      ...(input.allowByoKey !== undefined ? { allowByoKey: input.allowByoKey } : {}),
      ...(input.actionCenterAgentEnabled !== undefined
        ? { actionCenterAgentEnabled: input.actionCenterAgentEnabled }
        : {}),
      ...(input.customComplianceExports !== undefined
        ? { customComplianceExports: input.customComplianceExports }
        : {}),
      ...(input.customInvoiceReference !== undefined
        ? { customInvoiceReference: input.customInvoiceReference }
        : {}),
      ...(input.customContractNotes !== undefined
        ? { customContractNotes: input.customContractNotes }
        : {}),
      ...(input.customDealAmountDisplay !== undefined
        ? { customDealAmountDisplay: input.customDealAmountDisplay }
        : {}),
      auditContext: {
        actorEmail: actor.actorEmail,
        actorRole: actor.actorRole || 'PLATFORM_ADMIN',
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        reason,
        action: 'PLATFORM_ADMIN_CUSTOM_PLAN_UPDATED',
      },
    });

    // Clear any stale gateway scheduled downgrade fields on manual custom tenants
    await prisma.tenantSubscription
      .update({
        where: { tenantId },
        data: {
          scheduledPlanCode: null,
          scheduledBillingInterval: null,
          scheduledExtraSeats: null,
          scheduledChangeEffectiveAt: null,
          billingCancelAtPeriodEnd: false,
        },
      })
      .catch(() => {});

    return this.getTenantDetail(tenantId);
  }

  async extendTrial(
    tenantId: string,
    input: {
      extendDays?: number;
      trialEndsAt?: string;
      graceDays?: number;
      resetToTrial?: boolean;
      reason?: string;
    },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason);
    const { subscription: current } = await this.assertTenantExists(tenantId);

    assertPlatformCustomMutationAllowed(current, { extendTrialDays: 1 });

    if (
      current &&
      current.plan?.code !== 'free' &&
      current.billingStatus === 'active' &&
      !input.resetToTrial
    ) {
      const err: any = new Error(
        'Workspace is currently on an active non-trial plan. Pass resetToTrial: true to downgrade back to a trial, or edit the Custom Billing term instead.'
      );
      err.statusCode = 400;
      throw err;
    }

    const now = new Date();
    let newEndDate: Date;

    if (input.trialEndsAt) {
      newEndDate = new Date(input.trialEndsAt);
      if (Number.isNaN(newEndDate.getTime())) {
        const err: any = new Error('Invalid trialEndsAt date.');
        err.statusCode = 400;
        throw err;
      }
    } else {
      const days = Math.floor(Number(input.extendDays));
      if (!Number.isFinite(days) || days < 1 || days > 180) {
        const err: any = new Error('extendDays must be an integer between 1 and 180.');
        err.statusCode = 400;
        throw err;
      }
      const existingEnd =
        current?.trialEndsAt && new Date(current.trialEndsAt).getTime() > now.getTime()
          ? new Date(current.trialEndsAt)
          : now;
      newEndDate = new Date(existingEnd.getTime() + days * 24 * 60 * 60 * 1000);
    }

    const graceDays =
      input.graceDays !== undefined && Number.isFinite(Number(input.graceDays))
        ? Math.max(0, Math.min(60, Math.floor(Number(input.graceDays))))
        : 15;
    const newReadOnlyEnd = new Date(newEndDate.getTime() + graceDays * 24 * 60 * 60 * 1000);

    await aiUsageService.ensureDefaultPlansSeeded();
    await aiUsageService.attachDefaultFreePlan(tenantId);

    const freePlan = await prisma.subscriptionPlan.findUnique({ where: { code: 'free' } });
    if (!freePlan) {
      const err: any = new Error('Default free trial plan missing.');
      err.statusCode = 500;
      throw err;
    }

    const updated = await prisma.tenantSubscription.update({
      where: { tenantId },
      data: {
        planId: freePlan.id,
        customPlanName: null,
        customMonthlyCredits: null,
        customMaxUsers: null,
        customMaxCandidates: null,
        customMaxStorageMb: null,
        billingProvider: 'none',
        billingStatus: 'trialing',
        trialStartedAt: current?.trialStartedAt || now,
        trialEndsAt: newEndDate,
        trialReadOnlyEndsAt: newReadOnlyEnd,
        trialWarningStage: 0,
        customUpdatedAt: now,
      },
    });

    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_TRIAL_EXTENDED',
      targetType: 'TENANT_SUBSCRIPTION',
      targetId: updated.id,
      ipAddress: actor.ipAddress || null,
      userAgent: actor.userAgent || null,
      metadata: {
        reason,
        previousTrialEndsAt: current?.trialEndsAt || null,
        newTrialEndsAt: newEndDate.toISOString(),
        newReadOnlyEndsAt: newReadOnlyEnd.toISOString(),
      },
    });

    return this.getTenantDetail(tenantId);
  }

  async toggleAiKillSwitch(
    tenantId: string,
    input: { aiEnabled: unknown; reason?: string },
    actor: PlatformAdminAuditActor
  ) {
    if (typeof input.aiEnabled !== 'boolean') {
      const err: any = new Error('aiEnabled must be a boolean.');
      err.statusCode = 400;
      throw err;
    }
    const reason = normalizeRequiredReason(input.reason);
    await this.assertTenantExists(tenantId);

    await aiUsageService.savePlatformAiEntitlement(tenantId, {
      aiEnabled: input.aiEnabled,
      auditContext: {
        actorEmail: actor.actorEmail,
        actorRole: actor.actorRole || 'PLATFORM_ADMIN',
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        reason,
        action: 'PLATFORM_ADMIN_AI_TOGGLED',
      },
    });

    return this.getTenantDetail(tenantId);
  }

  async grantBonusAiCredits(
    tenantId: string,
    input: {
      credits: number;
      source?: 'PLATFORM_GRANT' | 'PLAN_BONUS';
      referenceId?: string;
      notes?: string;
      reason?: string;
    },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason ?? input.notes);
    await this.assertTenantExists(tenantId);

    const { purchase } = await aiUsageService.addPurchasedAiCredits(tenantId, {
      credits: input.credits,
      source: input.source === 'PLAN_BONUS' ? 'PLAN_BONUS' : 'PLATFORM_GRANT',
      referenceId: input.referenceId,
      notes: input.notes ? String(input.notes).trim() : reason,
      auditContext: {
        actorEmail: actor.actorEmail,
        actorRole: actor.actorRole || 'PLATFORM_ADMIN',
        ipAddress: actor.ipAddress,
        userAgent: actor.userAgent,
        reason,
      },
    });

    const detail = await this.getTenantDetail(tenantId);
    return { purchase, tenant: detail };
  }

  async adjustBonusAiCreditGrant(
    tenantId: string,
    purchaseId: string,
    input: {
      action?: 'set_amount' | 'revert_unused';
      credits?: number;
      notes?: string;
      reason?: string;
    },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason ?? input.notes);
    await this.assertTenantExists(tenantId);

    const action: 'set_amount' | 'revert_unused' =
      input.action === 'revert_unused' ? 'revert_unused' : 'set_amount';

    const outcome = await prisma.$transaction(async (tx) => {
      const grant = await tx.aiCreditPurchase.findUnique({
        where: { id: purchaseId },
      });
      if (!grant || grant.tenantId !== tenantId) {
        const err: any = new Error('Credit grant record not found for this workspace.');
        err.statusCode = 404;
        err.code = 'GRANT_NOT_FOUND';
        throw err;
      }

      const sub = await tx.tenantSubscription.findUnique({
        where: { tenantId },
      });
      if (!sub) {
        const err: any = new Error('Workspace subscription record not found.');
        err.statusCode = 404;
        throw err;
      }

      const plan = computeCreditGrantAdjustmentPure({
        source: grant.source,
        currentAdded: grant.creditsAdded,
        currentRemaining: grant.creditsRemaining,
        currentUsed: grant.creditsUsed,
        currentSubBalance: sub.purchasedCreditsBalance,
        currentSubTotal: sub.purchasedCreditsTotal,
        action,
        targetTotalCredits: input.credits,
      });

      const nextNotes =
        typeof input.notes === 'string' && input.notes.trim().length > 0
          ? input.notes.trim().slice(0, 500)
          : grant.notes;

      if (
        plan.targetTotalCredits === grant.creditsAdded &&
        plan.nextRemaining === grant.creditsRemaining &&
        nextNotes === grant.notes
      ) {
        const err: any = new Error('No changes requested for this credit grant.');
        err.statusCode = 400;
        throw err;
      }

      const optimisticUpdate = await tx.aiCreditPurchase.updateMany({
        where: {
          id: grant.id,
          creditsUsed: grant.creditsUsed,
          creditsRemaining: grant.creditsRemaining,
        },
        data: {
          creditsAdded: plan.targetTotalCredits,
          creditsRemaining: plan.nextRemaining,
          refundStatus: plan.nextRefundStatus,
          refundedAt: plan.nextRefundStatus ? new Date() : null,
          notes: nextNotes,
        },
      });

      if (optimisticUpdate.count === 0) {
        const err: any = new Error(
          'Credits from this grant were used while editing. Refresh and try again.'
        );
        err.statusCode = 409;
        err.code = 'CONCURRENT_CREDIT_USAGE';
        throw err;
      }

      await tx.tenantSubscription.update({
        where: { id: sub.id },
        data: {
          purchasedCreditsBalance: plan.nextSubBalance,
          purchasedCreditsTotal: plan.nextSubTotal,
        },
      });

      const refreshedGrant = await tx.aiCreditPurchase.findUnique({
        where: { id: grant.id },
      });

      return { grant, refreshedGrant, plan };
    });

    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: outcome.plan.isRevert
        ? 'PLATFORM_ADMIN_CREDITS_REVERTED'
        : 'PLATFORM_ADMIN_CREDITS_ADJUSTED',
      targetType: 'AI_CREDIT_PURCHASE',
      targetId: purchaseId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        source: outcome.grant.source,
        previousAdded: outcome.grant.creditsAdded,
        newAdded: outcome.plan.targetTotalCredits,
        creditsUsed: outcome.grant.creditsUsed,
        previousRemaining: outcome.grant.creditsRemaining,
        newRemaining: outcome.plan.nextRemaining,
        balanceDelta: outcome.plan.balanceDelta,
        balanceAfter: outcome.plan.nextSubBalance,
        reason,
      },
    });

    const tenant = await this.getTenantDetail(tenantId);
    return {
      purchase: outcome.refreshedGrant
        ? {
            id: outcome.refreshedGrant.id,
            creditsAdded: outcome.refreshedGrant.creditsAdded,
            creditsRemaining: outcome.refreshedGrant.creditsRemaining,
            creditsUsed: outcome.refreshedGrant.creditsUsed,
            source: outcome.refreshedGrant.source,
            packCode: outcome.refreshedGrant.packCode,
            paymentId: outcome.refreshedGrant.paymentId,
            referenceId: outcome.refreshedGrant.referenceId,
            refundStatus: outcome.refreshedGrant.refundStatus,
            refundedAt: outcome.refreshedGrant.refundedAt
              ? outcome.refreshedGrant.refundedAt.toISOString()
              : null,
            notes: outcome.refreshedGrant.notes,
            createdAt: outcome.refreshedGrant.createdAt.toISOString(),
          }
        : null,
      adjustment: outcome.plan,
      tenant,
    };
  }

  async bypassSignupVerification(
    tenantId: string,
    userId: string,
    input: { reason?: string; requirePasswordChange?: boolean },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason);
    const requirePasswordChange = input.requirePasswordChange !== false;
    await this.assertTenantExists(tenantId);

    const user = await prisma.user.findFirst({
      where: { id: userId, tenantId },
    });
    if (!user) {
      const err: any = new Error('User not found in this workspace.');
      err.statusCode = 404;
      err.code = 'USER_NOT_FOUND';
      throw err;
    }

    if (user.status === UserStatus.SUSPENDED) {
      const err: any = new Error(
        'Suspended user accounts cannot be activated via verification bypass.'
      );
      err.statusCode = 409;
      err.code = 'USER_SUSPENDED';
      throw err;
    }

    const normalizedEmail = String(user.email || '').trim().toLowerCase();
    const pendingMarker = await prisma.refreshToken.findFirst({
      where: {
        userId: user.id,
        token: `signup_unverified_${normalizedEmail}`,
        revokedAt: null,
      },
      select: { id: true },
    });

    if (!pendingMarker) {
      const err: any = new Error('This user signup email is already verified.');
      err.statusCode = 409;
      err.code = 'ALREADY_VERIFIED';
      throw err;
    }

    const now = new Date();
    const txOps: any[] = [
      prisma.user.update({
        where: { id: user.id },
        data: {
          status: UserStatus.ACTIVE,
        },
      }),
      prisma.refreshToken.updateMany({
        where: {
          userId: user.id,
          OR: [
            { token: { startsWith: `signup_otp_${normalizedEmail}_` } },
            { token: `signup_unverified_${normalizedEmail}` },
          ],
          revokedAt: null,
        },
        data: { revokedAt: now },
      }),
    ];

    if (requirePasswordChange) {
      txOps.push(
        prisma.refreshToken.create({
          data: {
            userId: user.id,
            token: `${FORCE_PASSWORD_CHANGE_PREFIX}${user.id}_${crypto.randomBytes(8).toString('hex')}`,
            expiresAt: new Date(now.getTime() + 90 * 24 * 60 * 60 * 1000),
          },
        })
      );
    }

    await prisma.$transaction(txOps);

    const domainPart = normalizedEmail.includes('@') ? normalizedEmail.split('@')[1] || null : null;
    await aiUsageService
      .attachDefaultFreePlan(tenantId, { companyDomain: domainPart })
      .catch(() => {});

    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_SIGNUP_VERIFICATION_BYPASSED',
      targetType: 'USER',
      targetId: user.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        targetEmail: normalizedEmail,
        previousStatus: user.status,
        requirePasswordChange,
        reason,
      },
    });

    const tenant = await this.getTenantDetail(tenantId);
    return {
      userId: user.id,
      email: normalizedEmail,
      verifiedByBypass: true,
      requirePasswordChange,
      tenant,
    };
  }

  async archiveInactiveWorkspace(
    tenantId: string,
    input: { reason?: string },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason);
    const { subscription } = await this.assertTenantExists(tenantId);
    const settingsRow = await prisma.tenantSettings.findUnique({
      where: { tenantId },
      select: { generalConfig: true },
    });
    const currentArchive = extractArchiveMetaFromConfigPure(settingsRow?.generalConfig);
    const entitlement = resolveTenantPlanEntitlementPure(resolveAiConfig(), subscription);
    const ownership = resolvePlatformBillingOwnership(subscription);
    const eligibility = evaluateWorkspaceArchiveEligibilityPure({
      tenantId,
      ownershipMode: ownership.mode,
      planCode: entitlement.planCode,
      billingStatus: subscription?.billingStatus ?? entitlement.billingStatus,
      isArchived: currentArchive.isArchived,
    });

    if (!eligibility.canArchive) {
      const err: any = new Error(eligibility.blockReason || 'Workspace cannot be archived.');
      err.statusCode = 409;
      err.code = 'ARCHIVE_NOT_ELIGIBLE';
      throw err;
    }

    const users = await prisma.user.findMany({
      where: { tenantId },
      select: { id: true, status: true },
    });
    const previousUserStatuses: Record<string, string> = {};
    for (const u of users) {
      previousUserStatuses[u.id] = u.status;
    }

    const existingCfg =
      settingsRow?.generalConfig && typeof settingsRow.generalConfig === 'object'
        ? (settingsRow.generalConfig as Record<string, any>)
        : {};
    const now = new Date();
    const nextCfg = {
      ...existingCfg,
      archived: true,
      archivedAt: now.toISOString(),
      archivedByEmail: actor.actorEmail,
      archiveReason: reason,
      previousBillingStatus: subscription?.billingStatus || null,
      previousUserStatuses,
    };

    await prisma.$transaction(async (tx) => {
      await tx.tenantSettings.upsert({
        where: { tenantId },
        update: { generalConfig: nextCfg as Prisma.InputJsonValue },
        create: {
          tenantId,
          generalConfig: nextCfg as Prisma.InputJsonValue,
        },
      });
      await tx.user.updateMany({
        where: { tenantId },
        data: {
          status: UserStatus.SUSPENDED,
          tokenVersion: { increment: 1 },
        },
      });
      await tx.refreshToken.updateMany({
        where: {
          user: { tenantId },
          token: { startsWith: 'sess_' },
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      if (subscription) {
        await tx.tenantSubscription.update({
          where: { tenantId },
          data: { billingStatus: 'canceled' },
        });
      }
    });

    clearTenantSettingsCache(tenantId);

    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_WORKSPACE_ARCHIVED',
      targetType: 'TENANT',
      targetId: tenantId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        usersSuspended: users.length,
        previousBillingStatus: subscription?.billingStatus || null,
        reason,
      },
    });

    return this.getTenantDetail(tenantId);
  }

  async restoreArchivedWorkspace(
    tenantId: string,
    input: { reason?: string },
    actor: PlatformAdminAuditActor
  ) {
    const reason = normalizeRequiredReason(input.reason);
    const { subscription } = await this.assertTenantExists(tenantId);
    const settingsRow = await prisma.tenantSettings.findUnique({
      where: { tenantId },
      select: { generalConfig: true },
    });
    const archiveMeta = extractArchiveMetaFromConfigPure(settingsRow?.generalConfig);
    if (!archiveMeta.isArchived) {
      const err: any = new Error('This workspace is not currently archived.');
      err.statusCode = 409;
      err.code = 'WORKSPACE_NOT_ARCHIVED';
      throw err;
    }

    const existingCfg =
      settingsRow?.generalConfig && typeof settingsRow.generalConfig === 'object'
        ? { ...(settingsRow.generalConfig as Record<string, any>) }
        : {};
    delete existingCfg.archived;
    delete existingCfg.archivedAt;
    delete existingCfg.archivedByEmail;
    delete existingCfg.archiveReason;
    delete existingCfg.previousBillingStatus;
    delete existingCfg.previousUserStatuses;

    const users = await prisma.user.findMany({
      where: { tenantId },
      select: { id: true, status: true },
    });

    await prisma.$transaction(async (tx) => {
      await tx.tenantSettings.upsert({
        where: { tenantId },
        update: { generalConfig: existingCfg as Prisma.InputJsonValue },
        create: {
          tenantId,
          generalConfig: existingCfg as Prisma.InputJsonValue,
        },
      });

      for (const u of users) {
        const prev = archiveMeta.previousUserStatuses[u.id];
        const restoredStatus =
          prev === 'INVITED'
            ? UserStatus.INVITED
            : prev === 'SUSPENDED'
              ? UserStatus.SUSPENDED
              : UserStatus.ACTIVE;
        await tx.user.update({
          where: { id: u.id },
          data: { status: restoredStatus },
        });
      }

      if (subscription && archiveMeta.previousBillingStatus) {
        await tx.tenantSubscription.update({
          where: { tenantId },
          data: { billingStatus: archiveMeta.previousBillingStatus },
        });
      }
    });

    clearTenantSettingsCache(tenantId);

    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_WORKSPACE_RESTORED',
      targetType: 'TENANT',
      targetId: tenantId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        restoredUsersCount: users.length,
        restoredBillingStatus: archiveMeta.previousBillingStatus,
        reason,
      },
    });

    return this.getTenantDetail(tenantId);
  }

  async permanentlyDeleteArchivedWorkspace(
    tenantId: string,
    input: { confirmText?: string; reason?: string },
    actor: PlatformAdminAuditActor
  ) {
    if (tenantId === 'squadpipe-agency') {
      const err: any = new Error('The default system workspace cannot be permanently deleted.');
      err.statusCode = 403;
      throw err;
    }

    const reason = normalizeRequiredReason(input.reason);
    const { subscription } = await this.assertTenantExists(tenantId);
    const settingsRow = await prisma.tenantSettings.findUnique({
      where: { tenantId },
      select: { generalConfig: true },
    });
    const archiveMeta = extractArchiveMetaFromConfigPure(settingsRow?.generalConfig);
    if (!archiveMeta.isArchived) {
      const err: any = new Error(
        'Workspace must be archived before permanent deletion. Archive it first, then delete from Archived.'
      );
      err.statusCode = 409;
      err.code = 'WORKSPACE_NOT_ARCHIVED';
      throw err;
    }

    const ownership = resolvePlatformBillingOwnership(subscription);
    if (ownership.mode === 'gateway_managed') {
      const err: any = new Error('Active gateway-managed subscriptions cannot be permanently deleted.');
      err.statusCode = 409;
      throw err;
    }

    const confirmText = String(input.confirmText || '').trim();
    const cfgObj =
      settingsRow?.generalConfig && typeof settingsRow.generalConfig === 'object'
        ? (settingsRow.generalConfig as Record<string, any>)
        : {};
    const agencyNameHint = typeof cfgObj.agencyName === 'string' ? cfgObj.agencyName.trim() : '';
    const confirmAccepted =
      confirmText === 'DELETE' ||
      confirmText === tenantId ||
      (agencyNameHint.length > 0 && confirmText === agencyNameHint);

    if (!confirmAccepted) {
      const err: any = new Error('Type DELETE (or the workspace ID) to confirm permanent deletion.');
      err.statusCode = 400;
      err.code = 'DELETE_CONFIRMATION_MISMATCH';
      throw err;
    }

    const [candidatesWithCv, tenantUsers] = await Promise.all([
      prisma.candidate.findMany({
        where: { tenantId, resumeFileUrl: { not: null } },
        select: { resumeFileUrl: true },
      }),
      prisma.user.findMany({
        where: { tenantId },
        select: { id: true, email: true, agencyName: true },
      }),
    ]);

    const resolvedAgencyName = tenantUsers[0]?.agencyName || agencyNameHint || tenantId;
    const userIds = tenantUsers.map((u) => u.id);

    await prisma.$transaction(async (tx) => {
      await tx.placement.deleteMany({ where: { tenantId } });
      await tx.submission.deleteMany({ where: { tenantId } });
      await tx.slaTask.deleteMany({ where: { tenantId } });
      await tx.automationAuditLog.deleteMany({
        where: { rule: { tenantId } },
      });
      await tx.automationRule.deleteMany({ where: { tenantId } });
      await tx.candidateChunk.deleteMany({ where: { tenantId } });
      await tx.candidate.deleteMany({ where: { tenantId } });
      await tx.clientContact.deleteMany({
        where: { client: { tenantId } },
      });
      await tx.client.deleteMany({ where: { tenantId } });
      await tx.vendorContact.deleteMany({
        where: { vendor: { tenantId } },
      });
      await tx.vendor.deleteMany({ where: { tenantId } });
      await tx.requirement.deleteMany({ where: { tenantId } });
      await tx.customFieldDefinition.deleteMany({ where: { tenantId } });
      await tx.masterTaxonomy.deleteMany({ where: { tenantId } });
      await tx.aiUsageLog.deleteMany({ where: { tenantId } });
      await tx.aiCreditPurchase.deleteMany({ where: { tenantId } });
      await tx.paymentWebhookEvent.deleteMany({ where: { tenantId } });
      await tx.emailLog.deleteMany({ where: { tenantId } });
      await tx.erasureOutbox.deleteMany({ where: { tenantId } });
      await tx.tenantAccountRequest.deleteMany({ where: { tenantId } });
      await tx.tenantSubscription.deleteMany({ where: { tenantId } });
      if (userIds.length > 0) {
        await tx.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
      }
      await tx.user.deleteMany({ where: { tenantId } });
      await tx.securityAuditLog.deleteMany({ where: { tenantId } });
      await tx.tenantSettings.deleteMany({ where: { tenantId } });
    });

    clearTenantSettingsCache(tenantId);

    const cvKeys = candidatesWithCv
      .map((c) => c.resumeFileUrl)
      .filter((key): key is string => Boolean(key));
    if (cvKeys.length > 0) {
      Promise.allSettled(cvKeys.map((key) => cvStorageService.deleteCv(key))).catch(() => {});
    }

    await complianceService.recordSecurityAuditEvent({
      tenantId: 'platform',
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_TENANT_PERMANENTLY_DELETED',
      targetType: 'TENANT',
      targetId: tenantId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        deletedTenantId: tenantId,
        deletedAgencyName: resolvedAgencyName,
        deletedUsersCount: tenantUsers.length,
        deletedEmails: tenantUsers.map((u) => u.email),
        reason,
      },
    });

    return {
      deleted: true,
      tenantId,
      agencyName: resolvedAgencyName,
      deletedUsersCount: tenantUsers.length,
    };
  }

  async syncTenantGateway(
    tenantId: string,
    input: { transactionId?: string; reason?: string },
    actor: PlatformAdminAuditActor
  ) {
    const reason = input.reason?.trim() || 'Manual platform admin gateway reconciliation';
    const { subscription: current } = await this.assertTenantExists(tenantId);

    const txnId = String(input.transactionId || '').trim();
    let syncResult: Record<string, any>;

    if (txnId) {
      syncResult = await paymentGatewayService.syncTransactionForTenant(tenantId, txnId);
    } else {
      const provider = String(current?.billingProvider || '').trim().toLowerCase();
      if (
        (provider !== 'dodopayments' && provider !== 'paddle') ||
        !current?.billingSubscriptionId
      ) {
        const err: any = new Error(
          'Workspace has no linked payment gateway subscription ID to synchronize. Provide a transactionId if reconciling a one-time checkout.'
        );
        err.statusCode = 400;
        throw err;
      }
      syncResult = await paymentGatewayService.syncSubscriptionStatusForTenant(tenantId);
    }

    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_GATEWAY_SYNCED',
      targetType: 'TENANT_SUBSCRIPTION',
      targetId: current?.id || tenantId,
      ipAddress: actor.ipAddress || null,
      userAgent: actor.userAgent || null,
      metadata: {
        reason,
        transactionId: txnId || null,
        syncResult,
      },
    });

    const tenant = await this.getTenantDetail(tenantId);
    return { syncResult, tenant };
  }

  async listWebhooks(params: {
    provider?: string;
    eventType?: string;
    tenantId?: string;
    page?: number;
    limit?: number;
  }) {
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 25)));
    const page = Math.max(1, Math.floor(params.page || 1));
    const where: Prisma.PaymentWebhookEventWhereInput = {};

    if (params.provider?.trim()) {
      where.provider = params.provider.trim().toLowerCase();
    }
    if (params.eventType?.trim()) {
      where.eventType = { contains: params.eventType.trim(), mode: 'insensitive' };
    }
    if (params.tenantId?.trim()) {
      where.tenantId = params.tenantId.trim();
    }

    const [total, items] = await Promise.all([
      prisma.paymentWebhookEvent.count({ where }),
      prisma.paymentWebhookEvent.findMany({
        where,
        orderBy: { processedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: items.map((w) => ({
        id: w.id,
        provider: w.provider,
        eventId: w.eventId,
        eventType: w.eventType,
        tenantId: w.tenantId,
        payloadHash: w.payloadHash,
        processedAt: w.processedAt.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async listAuditLogs(params: {
    tenantId?: string;
    action?: string;
    actorEmail?: string;
    includeTenantSecurityEvents?: boolean;
    page?: number;
    limit?: number;
  }) {
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 30)));
    const page = Math.max(1, Math.floor(params.page || 1));

    const where: Prisma.SecurityAuditLogWhereInput = {};
    if (!params.includeTenantSecurityEvents) {
      where.OR = [
        { actorRole: 'PLATFORM_ADMIN' },
        { action: { startsWith: 'PLATFORM_ADMIN_' } },
      ];
    }
    if (params.tenantId?.trim()) {
      where.tenantId = params.tenantId.trim();
    }
    if (params.action?.trim()) {
      where.action = { contains: params.action.trim().toUpperCase(), mode: 'insensitive' };
    }
    if (params.actorEmail?.trim()) {
      where.actorEmail = { contains: params.actorEmail.trim().toLowerCase(), mode: 'insensitive' };
    }

    const [total, items] = await Promise.all([
      prisma.securityAuditLog.count({ where }),
      prisma.securityAuditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);

    return {
      items: items.map((a) => ({
        id: a.id,
        tenantId: a.tenantId,
        actorEmail: a.actorEmail,
        actorRole: a.actorRole,
        action: a.action,
        targetType: a.targetType,
        targetId: a.targetId,
        ipAddress: a.ipAddress,
        userAgent: a.userAgent,
        metadata: a.metadata,
        createdAt: a.createdAt.toISOString(),
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async listTenantAiLogs(
    tenantId: string,
    params: { page?: number; limit?: number } = {}
  ) {
    await this.assertTenantExists(tenantId);
    const { limit, page, skip } = normalizePageParamsPure(params, 10);

    const [total, items] = await Promise.all([
      prisma.aiUsageLog.count({ where: { tenantId } }),
      prisma.aiUsageLog.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      items: items.map((log) => ({
        id: log.id,
        provider: log.provider,
        model: log.model,
        feature: log.feature,
        creditSource: log.creditSource,
        inputTokens: log.inputTokens,
        outputTokens: log.outputTokens,
        latencyMs: log.latencyMs,
        createdAt: log.createdAt.toISOString(),
      })),
      pagination: buildPaginationMetaPure(total, page, limit),
    };
  }

  async listTenantCreditPurchases(
    tenantId: string,
    params: { page?: number; limit?: number } = {}
  ) {
    await this.assertTenantExists(tenantId);
    const { limit, page, skip } = normalizePageParamsPure(params, 10);

    const [total, items] = await Promise.all([
      prisma.aiCreditPurchase.count({ where: { tenantId } }),
      prisma.aiCreditPurchase.findMany({
        where: { tenantId },
        orderBy: { createdAt: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      items: items.map((p) => ({
        id: p.id,
        creditsAdded: p.creditsAdded,
        creditsRemaining: p.creditsRemaining,
        creditsUsed: p.creditsUsed,
        source: p.source,
        packCode: p.packCode,
        paymentId: p.paymentId,
        referenceId: p.referenceId,
        refundStatus: p.refundStatus,
        refundedAt: p.refundedAt ? p.refundedAt.toISOString() : null,
        notes: p.notes,
        createdAt: p.createdAt.toISOString(),
      })),
      pagination: buildPaginationMetaPure(total, page, limit),
    };
  }

  async listTenantUsers(
    tenantId: string,
    params: { page?: number; limit?: number } = {}
  ) {
    await this.assertTenantExists(tenantId);
    const { limit, page, skip } = normalizePageParamsPure(params, 10);

    const [total, items] = await Promise.all([
      prisma.user.count({ where: { tenantId } }),
      prisma.user.findMany({
        where: { tenantId },
        select: {
          id: true,
          email: true,
          fullName: true,
          agencyName: true,
          role: true,
          status: true,
          rateMasked: true,
          lastActiveAt: true,
          createdAt: true,
        },
        orderBy: [{ role: 'asc' }, { createdAt: 'asc' }],
        skip,
        take: limit,
      }),
    ]);

    const pageUserIds = items.map((u) => u.id);
    const pendingMarkers =
      pageUserIds.length > 0 && typeof (prisma as any).refreshToken?.findMany === 'function'
        ? await prisma.refreshToken.findMany({
            where: {
              userId: { in: pageUserIds },
              token: { startsWith: 'signup_unverified_' },
              revokedAt: null,
            },
            select: { userId: true },
          })
        : [];
    const pendingUserIdSet = new Set(pendingMarkers.map((m) => m.userId));

    return {
      items: items.map((u) => ({
        id: u.id,
        email: u.email,
        fullName: u.fullName,
        agencyName: u.agencyName,
        role: u.role,
        status: u.status,
        rateMasked: u.rateMasked,
        pendingVerification: pendingUserIdSet.has(u.id),
        lastActiveAt: u.lastActiveAt ? u.lastActiveAt.toISOString() : null,
        createdAt: u.createdAt.toISOString(),
      })),
      pagination: buildPaginationMetaPure(total, page, limit),
    };
  }
}

export const platformAdminService = new PlatformAdminService();
