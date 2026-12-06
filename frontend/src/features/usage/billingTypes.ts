export interface AiCreditHistoryEntry {
  id: string;
  feature: string;
  creditsUsed: number;
  creditSource?: string;
  userId: string | null;
  userName: string;
  userEmail: string | null;
  latencyMs: number;
  createdAt: string;
}

export interface AiCreditPurchaseEntry {
  id: string;
  creditsAdded: number;
  creditsRemaining?: number;
  creditsUsed?: number;
  source: string;
  packCode?: string | null;
  paymentId?: string | null;
  referenceId: string | null;
  refundStatus?: string | null;
  refundedAt?: string | null;
  refundEligible?: boolean;
  notes: string | null;
  createdAt: string;
}

export interface SeatPurchaseEntry {
  id: string;
  seatsAdded: number;
  source: 'PURCHASE' | 'PLATFORM_GRANT';
  paymentId?: string | null;
  referenceId?: string | null;
  provider?: string | null;
  refundStatus?: string | null;
  notes: string | null;
  createdAt: string;
}

export interface SubscriptionPlanOption {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyAiCredits: number;
  priceMonthlyCents?: number;
  priceAnnualCents?: number;
  includedUsers?: number | null;
  maxUsers?: number | null;
  extraUserMonthlyCents?: number;
  maxCandidates?: number | null;
  maxCvFiles?: number | null;
  maxStorageMb?: number | null;
  maxActiveRequirements?: number | null;
  maxPublicIntakeLinks?: number | null;
  maxAutomationRules?: number | null;
  maxCustomFields?: number | null;
  auditLogRetentionDays?: number | null;
  aiCreditsOneTime?: boolean;
  bulkUploadEnabled?: boolean;
  csvImportEnabled?: boolean;
  customFormsEnabled?: boolean;
  rateMaskingEnabled?: boolean;
  roleBasedRateClearance?: boolean;
  complianceExportsEnabled?: boolean;
  topUpsEnabled?: boolean;
  allowByoKey: boolean;
  actionCenterAgentEnabled: boolean;
  isCustom: boolean;
}

export interface TrialLifecycleInfo {
  isTrial: boolean;
  status: 'paid' | 'trial_active' | 'trial_read_only' | 'trial_deletion_due';
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialReadOnlyEndsAt: string | null;
  daysRemaining: number | null;
  readOnlyDaysRemaining: number | null;
}

export interface PublicPaymentConfig {
  provider: 'none' | 'paddle' | 'dodopayments';
  paymentEnvironment: 'sandbox' | 'production';
  configured: boolean;
  selfServeEnabled: boolean;
  canManageBilling?: boolean;
  clientToken?: string;
  extraSeatMonthlyCents: number;
  extraSeatAnnualCents?: number;
  catalogAvailability?: Record<string, boolean>;
  catalogLabelsByExternalId?: Record<
    string,
    { title: string; subtitle: string; kind: 'plan' | 'extra_seat' | 'credits' }
  >;
}

export interface ExtraSeatAddOnPreviewSummary {
  provider: 'paddle' | 'dodopayments';
  paymentEnvironment: 'sandbox' | 'production';
  planCode: 'starter' | 'growth' | 'enterprise';
  planName: string;
  billingInterval: 'monthly' | 'annual';
  currentExtraSeats: number;
  targetExtraSeats: number;
  addedSeats: number;
  seatUnitRecurringCents: number;
  addedRecurringCents: number;
  discountedAddedRecurringCents?: number;
  rawImmediateSubtotalCents?: number;
  discountAmountCents?: number;
  discountPercent?: number | null;
  discountCode?: string | null;
  immediateSubtotalCents: number;
  immediateTaxCents: number;
  immediateTotalCents: number;
  currencyCode: string;
  previewSource: 'gateway_preview' | 'period_estimate';
  currentPeriodEnd: string | null;
  isSeparateSubscription?: boolean;
  seatSubscriptionActive?: boolean;
}

export interface ScheduledBillingChange {
  planCode: string;
  planName: string;
  billingInterval: string;
  extraSeats: number;
  effectiveAt: string;
}

export interface ScheduledSeatChange {
  targetExtraSeats: number;
  effectiveAt: string;
}

export interface CreditPackOption {
  code: 'credits_1000' | 'credits_5000';
  name: string;
  credits: number;
  priceCents: number;
}

export interface CheckoutPreviewSummary {
  provider: 'paddle' | 'dodopayments';
  paymentEnvironment: 'sandbox' | 'production';
  isUpgradeFromActive: boolean;
  requiresCheckout: boolean;
  currentPlanCode: string;
  currentPlanName: string;
  currentBillingInterval: 'monthly' | 'annual';
  currentExtraSeats: number;
  currentRecurringCents: number;
  targetPlanCode: 'starter' | 'growth' | 'enterprise';
  targetPlanName: string;
  targetBillingInterval: 'monthly' | 'annual';
  targetExtraSeats: number;
  targetSubtotalCents: number;
  unusedCreditCents: number;
  appliedCreditCents: number;
  estimatedDueTodayCents: number;
  proratedNewPlanChargeCents?: number;
  immediateTaxCents?: number;
  immediateTotalCents?: number;
  isDirectSubscriptionUpdate?: boolean;
  currencyCode: string;
  creditSource: 'gateway_preview' | 'period_estimate' | 'none';
  currentPeriodEnd: string | null;
}

export interface WorkspaceLimitsOverview {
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
  topUpsEnabled: boolean;
  usage: {
    users: number;
    candidates: number;
    cvFiles: number;
    storageBytes: number;
    storageMb: number;
    activeRequirements: number;
    publicIntakeLinks: number;
    automationRules: number;
    customFields: number;
  };
}

export interface WorkspacePlanPolicy {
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
  trial: TrialLifecycleInfo;
  usage: WorkspaceLimitsOverview['usage'];
}

export interface AiUsageSummaryResponse {
  tenantId: string;
  monthStart: string;
  resetsAt: string;
  aiConfigured: boolean;
  usingByoKey: boolean;
  allowByoKey: boolean;
  planTier: string;
  plan: {
    code: string;
    name: string;
    description: string;
    isCustom: boolean;
    monthlyCredits: number;
    aiCreditsOneTime?: boolean;
  };
  availablePlans: SubscriptionPlanOption[];
  aiDisabledByPlan: boolean;
  creditsUsed: number;
  planCreditsUsed: number;
  purchasedCreditsUsedThisMonth: number;
  creditLimit: number;
  planCreditLimit: number;
  creditsRemaining: number | null;
  planCreditsRemaining: number | null;
  purchasedCreditsRemaining: number;
  purchasedCreditsTotal: number;
  totalCreditsRemaining: number | null;
  quotaExceeded: boolean;
  quotaReason?: string;
  byFeature: Record<string, { credits: number; actions: number }>;
  creditHistory: AiCreditHistoryEntry[];
  purchaseHistory: AiCreditPurchaseEntry[];
  seatPurchaseHistory?: SeatPurchaseEntry[];
  limits?: WorkspaceLimitsOverview;
  trial?: TrialLifecycleInfo;
  billing?: {
    provider: string | null;
    environment: string | null;
    status: string | null;
    interval: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    purchasedExtraSeats: number;
    topUpsEnabled: boolean;
    scheduledChange?: ScheduledBillingChange | null;
    scheduledSeatChange?: ScheduledSeatChange | null;
    seatSubscription?: {
      active: boolean;
      subscriptionId: string;
      seats: number;
      billingInterval: 'monthly' | 'annual';
      status: string;
      currentPeriodEnd: string | null;
      cancelAtPeriodEnd: boolean;
      scheduledSeats: number | null;
      scheduledEffectiveAt: string | null;
    } | null;
  };
}

export interface StorageUsageSummaryResponse {
  provider: 'local' | 's3' | 'cloudflare';
  storageLimitMb: number | null;
  totalFiles: number;
  candidatesWithCv: number;
  totalCandidates: number;
  measuredBytes: number;
  measuredFileCount: number;
  byFormat: Array<{ format: string; count: number; bytes: number }>;
  recentFiles: Array<{
    candidateId: string;
    fullName: string;
    fileName: string;
    format: string;
    provider: string;
    bytes: number | null;
    updatedAt: string;
  }>;
  recordCounts: {
    candidates: number;
    requirements: number;
    submissions: number;
    clients: number;
    vendors: number;
    placements: number;
    emailLogs: number;
  };
}

export const CREDIT_SOURCE_META: Record<string, { label: string; badgeClass: string }> = {
  plan: {
    label: 'Plan',
    badgeClass: 'bg-slate-100 border-slate-200 text-slate-700',
  },
  purchased: {
    label: 'Add-on',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  },
  unlimited: {
    label: 'Unlimited',
    badgeClass: 'bg-brand-50 border-brand-100 text-brand-700',
  },
  byo: {
    label: 'BYO Key',
    badgeClass: 'bg-indigo-50 border-indigo-200 text-indigo-700',
  },
};

export const PLAN_DISPLAY_LABELS: Record<'starter' | 'growth' | 'enterprise', string> = {
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
};

export function supportsExtraSeatsForPlan(planCode?: string | null): boolean {
  return planCode === 'starter' || planCode === 'growth' || planCode === 'enterprise';
}

export const AI_FEATURE_LABELS: Record<string, string> = {
  resume_parse: 'Resume Parse',
  email_parse: 'Email to Job',
  capability_check: 'Capability Check',
  match_rank: 'Match Rank',
  pitch_draft: 'Pitch Draft',
  agent_prep: 'Action Center',
};

export const DEFAULT_CREDIT_PACKS: readonly CreditPackOption[] = [
  { code: 'credits_1000', name: '1,000 SquadAI Credits Pack', credits: 1000, priceCents: 5900 },
  { code: 'credits_5000', name: '5,000 SquadAI Credits Pack', credits: 5000, priceCents: 24900 },
];

export type AccountRequestType =
  | 'CUSTOM_QUOTE'
  | 'PLAN_ADJUSTMENT'
  | 'SWITCH_TO_AUTOMATIC'
  | 'BILLING_INVOICE'
  | 'GENERAL_SUPPORT';

export type AccountRequestStatus = 'OPEN' | 'IN_REVIEW' | 'COMPLETED' | 'DISMISSED';

export interface AccountRequestReplyRecord {
  id: string;
  requestId: string;
  authorType: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
  authorEmail: string;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export interface AccountRequestRecord {
  id: string;
  tenantId: string;
  requesterUserId: string | null;
  requesterEmail: string;
  requesterName: string | null;
  agencyName: string | null;
  requestType: AccountRequestType;
  requestTypeLabel: string;
  currentPlanCode: string | null;
  requestedSeats: number | null;
  requestedCandidates: number | null;
  requestedAiCredits: number | null;
  preferredInterval: string | null;
  contactPhone: string | null;
  message: string;
  status: AccountRequestStatus;
  adminNotes: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
  replies?: AccountRequestReplyRecord[];
  createdAt: string;
  updatedAt: string;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

export interface CheckoutSessionContext {
  transactionId?: string;
  catalog: string;
  planParam?: string;
  extraSeats: number;
  balanceCreditCents: number;
  prevPlan?: string;
  rawCents?: number;
  discountAmountCents?: number;
  discountPercent?: number | null;
  discountCode?: string;
  lockUpgradeCreditDiscount?: boolean;
  customerAuthToken?: string | null;
  quoteExpired?: boolean;
}

const CHECKOUT_CONTEXT_STORAGE_PREFIX = 'squadpipe:checkout:';

export function saveCheckoutContextCache(
  transactionId: string,
  context: CheckoutSessionContext
): void {
  const cleanId = String(transactionId || '').trim();
  if (!cleanId || typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(
      `${CHECKOUT_CONTEXT_STORAGE_PREFIX}${cleanId}`,
      JSON.stringify(context)
    );
  } catch {
    // Ignore storage quota or private browsing errors
  }
}

export interface BillingInvoiceRecord {
  id: string;
  invoiceNumber: string | null;
  status: string;
  description: string;
  amountCents: number;
  taxCents: number;
  discountCents: number;
  currencyCode: string;
  createdAt: string;
  billedAt: string | null;
  downloadable: boolean;
  provider: 'paddle' | 'dodopayments';
}

export function readCheckoutContextCache(transactionId: string): CheckoutSessionContext | null {
  const cleanId = String(transactionId || '').trim();
  if (!cleanId || typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(`${CHECKOUT_CONTEXT_STORAGE_PREFIX}${cleanId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as CheckoutSessionContext) : null;
  } catch {
    return null;
  }
}
