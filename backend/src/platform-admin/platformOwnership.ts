export type PlatformBillingControlMode = 'gateway_managed' | 'custom_or_trial';

export interface PlatformBillingOwnershipSubject {
  billingProvider?: string | null;
  billingSubscriptionId?: string | null;
  billingStatus?: string | null;
}

export interface PlatformBillingOwnership {
  mode: PlatformBillingControlMode;
  billingProvider: string | null;
  billingSubscriptionId: string | null;
  billingStatus: string | null;
  lockReason: string | null;
  canEditPlanOrQuotas: boolean;
  canEditCustomDeal: boolean;
  canExtendTrial: boolean;
  canGrantBonusCredits: boolean;
  canToggleAi: boolean;
  canSyncGateway: boolean;
}

const GATEWAY_MANAGED_PROVIDERS = new Set(['dodopayments', 'paddle']);
const TERMINAL_GATEWAY_STATUSES = new Set(['canceled', 'cancelled', 'expired', 'failed']);

/**
 * Classifies whether billing/quotas are owned by an external payment gateway webhook lifecycle
 * or controllable directly by Platform Admins (custom offline deals, manual, free trial, or post-cancel).
 */
export function resolvePlatformBillingOwnership(
  sub?: PlatformBillingOwnershipSubject | null
): PlatformBillingOwnership {
  const providerRaw = String(sub?.billingProvider || '').trim();
  const provider = providerRaw.toLowerCase();
  const subId = String(sub?.billingSubscriptionId || '').trim() || null;
  const statusRaw = String(sub?.billingStatus || '').trim();
  const status = statusRaw.toLowerCase();

  const isGatewayProvider = GATEWAY_MANAGED_PROVIDERS.has(provider);
  const isTerminal = TERMINAL_GATEWAY_STATUSES.has(status);
  const isGatewayManaged = Boolean(isGatewayProvider && subId && !isTerminal);

  const canSyncGateway = Boolean(provider === 'dodopayments' && subId);

  if (isGatewayManaged) {
    const providerLabel = provider === 'dodopayments' ? 'DodoPayments' : 'Paddle';
    return {
      mode: 'gateway_managed',
      billingProvider: providerRaw || null,
      billingSubscriptionId: subId,
      billingStatus: statusRaw || null,
      lockReason: `Billing is managed by ${providerLabel} (subscription ${subId}${statusRaw ? `, status: ${statusRaw}` : ''}). Plan tier, seats, billing status, and quotas are read-only until canceled in the gateway.`,
      canEditPlanOrQuotas: false,
      canEditCustomDeal: false,
      canExtendTrial: false,
      canGrantBonusCredits: true,
      canToggleAi: true,
      canSyncGateway,
    };
  }

  return {
    mode: 'custom_or_trial',
    billingProvider: providerRaw || null,
    billingSubscriptionId: subId,
    billingStatus: statusRaw || null,
    lockReason: null,
    canEditPlanOrQuotas: true,
    canEditCustomDeal: true,
    canExtendTrial: true,
    canGrantBonusCredits: true,
    canToggleAi: true,
    canSyncGateway,
  };
}

export const GATEWAY_LOCKED_ENTITLEMENT_FIELDS = [
  'planCode',
  'planTier',
  'customPlanName',
  'customMonthlyCredits',
  'monthlyActionLimit',
  'customMaxUsers',
  'customMaxCandidates',
  'customMaxStorageMb',
  'purchasedExtraSeats',
  'extendTrialDays',
  'billingStatus',
  'billingInterval',
  'billingCurrentPeriodEnd',
  'billingProvider',
  'allowByoKey',
  'actionCenterAgentEnabled',
  'customComplianceExports',
  'customInvoiceReference',
  'customContractNotes',
  'customDealAmountDisplay',
] as const;

export function findAttemptedLockedEntitlementFields(
  input: Record<string, unknown> | null | undefined
): string[] {
  if (!input || typeof input !== 'object') return [];
  const attempted: string[] = [];
  for (const field of GATEWAY_LOCKED_ENTITLEMENT_FIELDS) {
    if (input[field] !== undefined) {
      attempted.push(field);
    }
  }
  return attempted;
}

/**
 * Throws 409 Conflict when an operator attempts to mutate gateway-owned plan, seat, status,
 * trial, or quota fields on an active DodoPayments/Paddle workspace.
 */
export function assertPlatformCustomMutationAllowed(
  sub: PlatformBillingOwnershipSubject | null | undefined,
  attemptedInput: Record<string, unknown> | null | undefined
): PlatformBillingOwnership {
  const ownership = resolvePlatformBillingOwnership(sub);
  if (ownership.mode === 'custom_or_trial') {
    return ownership;
  }

  const attemptedLocked = findAttemptedLockedEntitlementFields(attemptedInput);
  if (attemptedLocked.length === 0) {
    return ownership;
  }

  const err: any = new Error(
    `${ownership.lockReason} Blocked fields: ${attemptedLocked.join(', ')}. Use Sync Gateway or Grant Bonus AI Credits instead.`
  );
  err.statusCode = 409;
  err.code = 'GATEWAY_BILLING_LOCKED';
  err.details = {
    ownership,
    blockedFields: attemptedLocked,
  };
  throw err;
}
