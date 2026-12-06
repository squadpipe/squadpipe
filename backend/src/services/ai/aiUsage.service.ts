import { Prisma } from '@prisma/client';
import {
  resolveAiConfig,
  type AiCapabilities,
  type AiProviderName,
  type ResolvedAiConfig,
} from '../../config/ai.config';
import { prisma } from '../../config/prisma.config';
import { decryptSecret, encryptSecret } from '../../utils/cryptoSecret';
import { complianceService } from '../compliance.service';
import { assertPlatformCustomMutationAllowed } from '../../platform-admin/platformOwnership';
import {
  computeTrialDates,
  evaluateTrialLifecyclePure,
  planEnforcementService,
  type TrialLifecycleState,
  type WorkspacePlanPolicySnapshot,
  type WorkspaceUsageCounters,
} from '../billing/planLimits';

export const AI_USAGE_FEATURES = [
  'resume_parse',
  'email_parse',
  'capability_check',
  'match_rank',
  'pitch_draft',
  'agent_prep',
] as const;

export type AiUsageFeature = (typeof AI_USAGE_FEATURES)[number];

export type AiCreditSource = 'plan' | 'purchased' | 'unlimited' | 'byo';

export interface SeedPlanDefinition {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyAiCredits: number;
  priceMonthlyCents: number;
  priceAnnualCents: number;
  includedUsers: number | null;
  maxUsers: number | null;
  extraUserMonthlyCents: number;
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
  aiEnabled: boolean;
  allowByoKey: boolean;
  actionCenterAgentEnabled: boolean;
  isCustom: boolean;
  active: boolean;
  sortOrder: number;
}

export interface CreditTopUpPackDefinition {
  code: 'credits_1000' | 'credits_5000';
  name: string;
  credits: number;
  priceCents: number;
}

export const CREDIT_TOPUP_PACKS: readonly CreditTopUpPackDefinition[] = [
  {
    code: 'credits_1000',
    name: '1,000 SquadAI Credits Pack',
    credits: 1000,
    priceCents: 5800,
  },
  {
    code: 'credits_5000',
    name: '5,000 SquadAI Credits Pack',
    credits: 5000,
    priceCents: 23800,
  },
];

export const DEFAULT_SAAS_PLANS: readonly SeedPlanDefinition[] = [
  {
    id: 'plan_free',
    code: 'free',
    name: '14-Day Starter Trial',
    description:
      '14-day workspace evaluation (no card required): 2 users, 50 candidates, 50 resumes (100 MB), 5 open jobs, 1 public intake link, and 100 one-time SquadAI credits.',
    monthlyAiCredits: 100,
    priceMonthlyCents: 0,
    priceAnnualCents: 0,
    includedUsers: 2,
    maxUsers: 2,
    extraUserMonthlyCents: 0,
    maxCandidates: 50,
    maxCvFiles: 50,
    maxStorageMb: 100,
    maxActiveRequirements: 5,
    maxPublicIntakeLinks: 1,
    maxAutomationRules: 0,
    maxCustomFields: 0,
    auditLogRetentionDays: 0,
    aiCreditsOneTime: true,
    bulkUploadEnabled: false,
    csvImportEnabled: false,
    customFormsEnabled: false,
    rateMaskingEnabled: true,
    roleBasedRateClearance: false,
    complianceExportsEnabled: false,
    topUpsEnabled: false,
    aiEnabled: true,
    allowByoKey: false,
    actionCenterAgentEnabled: false,
    isCustom: false,
    active: true,
    sortOrder: 1,
  },
  {
    id: 'plan_starter',
    code: 'starter',
    name: 'Starter',
    description:
      'For solo & boutique staffing desks ($178/mo): 3 users included, 4,000 candidates, 10 GB CV storage, 1,500 monthly AI credits, and Action Center AI.',
    monthlyAiCredits: 1500,
    priceMonthlyCents: 17800,
    priceAnnualCents: 177600,
    includedUsers: 3,
    maxUsers: 3,
    extraUserMonthlyCents: 0,
    maxCandidates: 4000,
    maxCvFiles: 4000,
    maxStorageMb: 10240,
    maxActiveRequirements: null,
    maxPublicIntakeLinks: null,
    maxAutomationRules: 3,
    maxCustomFields: 5,
    auditLogRetentionDays: 30,
    aiCreditsOneTime: false,
    bulkUploadEnabled: true,
    csvImportEnabled: true,
    customFormsEnabled: false,
    rateMaskingEnabled: true,
    roleBasedRateClearance: false,
    complianceExportsEnabled: false,
    topUpsEnabled: true,
    aiEnabled: true,
    allowByoKey: false,
    actionCenterAgentEnabled: true,
    isCustom: false,
    active: true,
    sortOrder: 2,
  },
  {
    id: 'plan_team',
    code: 'team',
    name: 'Team',
    description:
      'For growing 4-6 person recruiting desks ($288/mo): 6 users included, 12,000 candidates, 25 GB CV storage, 4,000 monthly AI credits, and Custom Intake Forms.',
    monthlyAiCredits: 4000,
    priceMonthlyCents: 28800,
    priceAnnualCents: 285600,
    includedUsers: 6,
    maxUsers: 6,
    extraUserMonthlyCents: 0,
    maxCandidates: 12000,
    maxCvFiles: 12000,
    maxStorageMb: 25600,
    maxActiveRequirements: null,
    maxPublicIntakeLinks: null,
    maxAutomationRules: 10,
    maxCustomFields: 10,
    auditLogRetentionDays: 60,
    aiCreditsOneTime: false,
    bulkUploadEnabled: true,
    csvImportEnabled: true,
    customFormsEnabled: true,
    rateMaskingEnabled: true,
    roleBasedRateClearance: false,
    complianceExportsEnabled: false,
    topUpsEnabled: true,
    aiEnabled: true,
    allowByoKey: false,
    actionCenterAgentEnabled: true,
    isCustom: false,
    active: true,
    sortOrder: 3,
  },
  {
    id: 'plan_growth',
    code: 'growth',
    name: 'Growth',
    description:
      'Recommended for scaling multi-desk US agencies ($372/mo): 12 users included, 30,000 candidates, 60 GB CV storage, 8,000 monthly AI credits, and compliance exports.',
    monthlyAiCredits: 8000,
    priceMonthlyCents: 37200,
    priceAnnualCents: 374400,
    includedUsers: 12,
    maxUsers: 12,
    extraUserMonthlyCents: 0,
    maxCandidates: 30000,
    maxCvFiles: 30000,
    maxStorageMb: 61440,
    maxActiveRequirements: null,
    maxPublicIntakeLinks: null,
    maxAutomationRules: null,
    maxCustomFields: null,
    auditLogRetentionDays: null,
    aiCreditsOneTime: false,
    bulkUploadEnabled: true,
    csvImportEnabled: true,
    customFormsEnabled: true,
    rateMaskingEnabled: true,
    roleBasedRateClearance: true,
    complianceExportsEnabled: true,
    topUpsEnabled: true,
    aiEnabled: true,
    allowByoKey: false,
    actionCenterAgentEnabled: true,
    isCustom: false,
    active: true,
    sortOrder: 4,
  },
  {
    id: 'plan_enterprise',
    code: 'enterprise',
    name: 'Enterprise',
    description:
      'For high-volume multi-office teams up to 24 seats ($582/mo): 24 users included, 100,000 candidates, 200 GB CV storage, 20,000 monthly AI credits, and compliance exports.',
    monthlyAiCredits: 20000,
    priceMonthlyCents: 58200,
    priceAnnualCents: 580800,
    includedUsers: 24,
    maxUsers: 24,
    extraUserMonthlyCents: 0,
    maxCandidates: 100000,
    maxCvFiles: 100000,
    maxStorageMb: 204800,
    maxActiveRequirements: null,
    maxPublicIntakeLinks: null,
    maxAutomationRules: null,
    maxCustomFields: null,
    auditLogRetentionDays: null,
    aiCreditsOneTime: false,
    bulkUploadEnabled: true,
    csvImportEnabled: true,
    customFormsEnabled: true,
    rateMaskingEnabled: true,
    roleBasedRateClearance: true,
    complianceExportsEnabled: true,
    topUpsEnabled: true,
    aiEnabled: true,
    allowByoKey: false,
    actionCenterAgentEnabled: true,
    isCustom: false,
    active: true,
    sortOrder: 5,
  },
  {
    id: 'plan_custom',
    code: 'custom',
    name: 'Custom Plan',
    description:
      'For 25+ users or bespoke operations: custom seats, candidate caps, storage, AI credits, retention, and optional BYO AI key.',
    monthlyAiCredits: 0,
    priceMonthlyCents: 0,
    priceAnnualCents: 0,
    includedUsers: null,
    maxUsers: null,
    extraUserMonthlyCents: 0,
    maxCandidates: null,
    maxCvFiles: null,
    maxStorageMb: null,
    maxActiveRequirements: null,
    maxPublicIntakeLinks: null,
    maxAutomationRules: null,
    maxCustomFields: null,
    auditLogRetentionDays: null,
    aiCreditsOneTime: false,
    bulkUploadEnabled: true,
    csvImportEnabled: true,
    customFormsEnabled: true,
    rateMaskingEnabled: true,
    roleBasedRateClearance: true,
    complianceExportsEnabled: true,
    topUpsEnabled: true,
    aiEnabled: true,
    allowByoKey: true,
    actionCenterAgentEnabled: true,
    isCustom: true,
    active: true,
    sortOrder: 6,
  },
];

export interface SubscriptionPlanSummary {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyAiCredits: number;
  priceMonthlyCents: number;
  priceAnnualCents: number;
  includedUsers: number | null;
  maxUsers: number | null;
  extraUserMonthlyCents: number;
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
  aiEnabled: boolean;
  allowByoKey: boolean;
  actionCenterAgentEnabled: boolean;
  isCustom: boolean;
  active: boolean;
  sortOrder: number;
}

export interface TenantSubscriptionSnapshot {
  tenantId?: string;
  aiEnabled: boolean;
  customPlanName?: string | null;
  customMonthlyCredits?: number | null;
  customMaxUsers?: number | null;
  customMaxCandidates?: number | null;
  customMaxStorageMb?: number | null;
  customAllowByoKey?: boolean | null;
  customActionCenterAgent?: boolean | null;
  customComplianceExports?: boolean | null;
  companyDomain?: string | null;
  trialStartedAt?: Date | string | null;
  trialEndsAt?: Date | string | null;
  trialReadOnlyEndsAt?: Date | string | null;
  trialWarningStage?: number;
  purchasedExtraSeats?: number;
  purchasedCreditsBalance: number;
  purchasedCreditsTotal: number;
  billingProvider?: string | null;
  billingEnvironment?: string | null;
  billingCustomerId?: string | null;
  billingSubscriptionId?: string | null;
  billingStatus?: string | null;
  billingInterval?: string | null;
  billingCurrentPeriodEnd?: Date | string | null;
  billingCancelAtPeriodEnd?: boolean;
  scheduledPlanCode?: string | null;
  scheduledBillingInterval?: string | null;
  scheduledExtraSeats?: number | null;
  scheduledChangeEffectiveAt?: Date | string | null;
  customInvoiceReference?: string | null;
  customContractNotes?: string | null;
  customDealAmountDisplay?: string | null;
  customUpdatedAt?: Date | string | null;
  createdAt?: Date | string | null;
  plan: {
    id?: string;
    code: string;
    name: string;
    description?: string | null;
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
    aiEnabled: boolean;
    allowByoKey: boolean;
    actionCenterAgentEnabled: boolean;
    isCustom: boolean;
  };
}

export interface ResolvedPlanEntitlement {
  planCode: string;
  planName: string;
  planDescription: string;
  isCustomPlan: boolean;
  aiEnabled: boolean;
  monthlyPlanCredits: number;
  aiCreditsOneTime: boolean;
  allowByoKey: boolean;
  actionCenterAgentEnabled: boolean;
  includedUsers: number | null;
  maxUsers: number | null;
  extraUserMonthlyCents: number;
  purchasedExtraSeats: number;
  topUpsEnabled: boolean;
  purchasedCreditsBalance: number;
  purchasedCreditsTotal: number;
  trial: TrialLifecycleState;
  billingProvider: string | null;
  billingEnvironment: string | null;
  billingStatus: string | null;
  billingInterval: string | null;
  billingCurrentPeriodEnd: string | null;
  billingCancelAtPeriodEnd: boolean;
  scheduledChange: {
    planCode: string;
    planName: string;
    billingInterval: string;
    extraSeats: number;
    effectiveAt: string;
  } | null;
  scheduledSeatChange: {
    targetExtraSeats: number;
    effectiveAt: string;
  } | null;
}

export interface StoredTenantAiConfig {
  byoEnabled: boolean;
  byoProvider?: AiProviderName;
  byoApiKeyEncrypted?: string;
  maskedKeyHint?: string;
  cloudflareAccountId?: string;
  customBaseUrl?: string;
  modelFast?: string;
  modelSmart?: string;
}

export interface PublicTenantByoConfig {
  byoEnabled: boolean;
  byoProvider: AiProviderName;
  hasApiKey: boolean;
  maskedKeyHint: string;
  cloudflareAccountId: string;
  customBaseUrl: string;
  modelFast: string;
  modelSmart: string;
}

export interface QuotaCheckResult {
  exceeded: boolean;
  reason?: string;
  planCreditsUsed: number;
  totalCreditsUsedThisMonth: number;
  planCreditsLimit: number;
  planCreditsRemaining: number | null;
  purchasedCreditsRemaining: number;
  totalCreditsRemaining: number | null;
}

export interface AiCreditHistoryEntry {
  id: string;
  feature: AiUsageFeature | string;
  creditsUsed: number;
  creditSource: AiCreditSource | string;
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

export interface TenantAiUsageSummary {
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
    priceMonthlyCents?: number;
    priceAnnualCents?: number;
  };
  availablePlans: SubscriptionPlanSummary[];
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
  byFeature: Record<AiUsageFeature, { credits: number; actions: number }>;
  creditHistory: AiCreditHistoryEntry[];
  purchaseHistory: AiCreditPurchaseEntry[];
  seatPurchaseHistory?: SeatPurchaseEntry[];
  byo: PublicTenantByoConfig;
  limits?: WorkspacePlanPolicySnapshot & { usage: WorkspaceUsageCounters };
  trial?: TrialLifecycleState;
  billing?: {
    provider: string | null;
    environment: string | null;
    status: string | null;
    interval: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    purchasedExtraSeats: number;
    topUpsEnabled: boolean;
    scheduledChange?: ResolvedPlanEntitlement['scheduledChange'];
    scheduledSeatChange?: ResolvedPlanEntitlement['scheduledSeatChange'];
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

const VALID_BYO_PROVIDERS = new Set<AiProviderName>([
  'openai',
  'anthropic',
  'gemini',
  'cloudflare',
  'ollama',
  'custom',
]);

const DEFAULT_BYO_FAST: Partial<Record<AiProviderName, string>> = {
  cloudflare: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
  openai: 'gpt-4o-mini',
  gemini: 'gemini-2.5-flash',
  anthropic: 'claude-3-5-haiku-latest',
  ollama: 'llama3.1:8b',
  custom: 'gpt-4o-mini',
};

const DEFAULT_BYO_SMART: Partial<Record<AiProviderName, string>> = {
  cloudflare: '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
  openai: 'gpt-4.1-mini',
  gemini: 'gemini-2.5-pro',
  anthropic: 'claude-sonnet-4-0',
  ollama: 'qwen2.5:32b',
  custom: 'gpt-4.1-mini',
};

const tenantAiConfigCache = new Map<string, StoredTenantAiConfig>();
let defaultPlansEnsured = false;

export function getUtcMonthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0));
}

export function getUtcNextMonthStart(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1, 0, 0, 0, 0));
}

export function maskApiKeyHint(secret?: string | null): string {
  const clean = String(secret || '').trim();
  if (!clean) return '';
  if (clean.length <= 8) return '••••••••';
  return `${clean.slice(0, 3)}••••${clean.slice(-4)}`;
}

export function normalizePlanCode(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function defaultFreeSubscriptionSnapshot(): TenantSubscriptionSnapshot {
  const free = DEFAULT_SAAS_PLANS[0];
  return {
    aiEnabled: true,
    customPlanName: null,
    customMonthlyCredits: null,
    customMaxUsers: null,
    customMaxCandidates: null,
    customMaxStorageMb: null,
    customAllowByoKey: null,
    customActionCenterAgent: null,
    customComplianceExports: null,
    companyDomain: null,
    trialStartedAt: null,
    trialEndsAt: null,
    trialReadOnlyEndsAt: null,
    trialWarningStage: 0,
    purchasedExtraSeats: 0,
    purchasedCreditsBalance: 0,
    purchasedCreditsTotal: 0,
    billingProvider: null,
    billingEnvironment: null,
    billingCustomerId: null,
    billingSubscriptionId: null,
    billingStatus: 'trialing',
    billingInterval: null,
    billingCurrentPeriodEnd: null,
    billingCancelAtPeriodEnd: false,
    scheduledPlanCode: null,
    scheduledBillingInterval: null,
    scheduledExtraSeats: null,
    scheduledChangeEffectiveAt: null,
    plan: {
      id: free.id,
      code: free.code,
      name: free.name,
      description: free.description,
      monthlyAiCredits: free.monthlyAiCredits,
      priceMonthlyCents: free.priceMonthlyCents,
      priceAnnualCents: free.priceAnnualCents,
      includedUsers: free.includedUsers,
      maxUsers: free.maxUsers,
      extraUserMonthlyCents: free.extraUserMonthlyCents,
      maxCandidates: free.maxCandidates,
      maxCvFiles: free.maxCvFiles,
      maxStorageMb: free.maxStorageMb,
      maxActiveRequirements: free.maxActiveRequirements,
      maxPublicIntakeLinks: free.maxPublicIntakeLinks,
      maxAutomationRules: free.maxAutomationRules,
      maxCustomFields: free.maxCustomFields,
      auditLogRetentionDays: free.auditLogRetentionDays,
      aiCreditsOneTime: free.aiCreditsOneTime,
      bulkUploadEnabled: free.bulkUploadEnabled,
      csvImportEnabled: free.csvImportEnabled,
      customFormsEnabled: free.customFormsEnabled,
      rateMaskingEnabled: free.rateMaskingEnabled,
      roleBasedRateClearance: free.roleBasedRateClearance,
      complianceExportsEnabled: free.complianceExportsEnabled,
      topUpsEnabled: free.topUpsEnabled,
      aiEnabled: free.aiEnabled,
      allowByoKey: free.allowByoKey,
      actionCenterAgentEnabled: free.actionCenterAgentEnabled,
      isCustom: free.isCustom,
    },
  };
}

function serializePlanRow(row: {
  id: string;
  code: string;
  name: string;
  description: string | null;
  monthlyAiCredits: number;
  priceMonthlyCents?: number | null;
  priceAnnualCents?: number | null;
  includedUsers?: number | null;
  maxUsers?: number | null;
  extraUserMonthlyCents?: number | null;
  maxCandidates?: number | null;
  maxCvFiles?: number | null;
  maxStorageMb?: number | null;
  maxActiveRequirements?: number | null;
  maxPublicIntakeLinks?: number | null;
  maxAutomationRules?: number | null;
  maxCustomFields?: number | null;
  auditLogRetentionDays?: number | null;
  aiCreditsOneTime?: boolean | null;
  bulkUploadEnabled?: boolean | null;
  csvImportEnabled?: boolean | null;
  customFormsEnabled?: boolean | null;
  rateMaskingEnabled?: boolean | null;
  roleBasedRateClearance?: boolean | null;
  complianceExportsEnabled?: boolean | null;
  topUpsEnabled?: boolean | null;
  aiEnabled: boolean;
  allowByoKey: boolean;
  actionCenterAgentEnabled: boolean;
  isCustom: boolean;
  active: boolean;
  sortOrder: number;
}): SubscriptionPlanSummary {
  const fallback = DEFAULT_SAAS_PLANS.find((p) => p.code === row.code);
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    description: row.description || '',
    monthlyAiCredits: Math.max(0, Math.floor(row.monthlyAiCredits)),
    priceMonthlyCents: Math.max(0, Math.floor(row.priceMonthlyCents ?? fallback?.priceMonthlyCents ?? 0)),
    priceAnnualCents: Math.max(0, Math.floor(row.priceAnnualCents ?? fallback?.priceAnnualCents ?? 0)),
    includedUsers: row.includedUsers !== undefined ? row.includedUsers : fallback?.includedUsers ?? null,
    maxUsers: row.maxUsers !== undefined ? row.maxUsers : fallback?.maxUsers ?? null,
    extraUserMonthlyCents: Math.max(
      0,
      Math.floor(row.extraUserMonthlyCents ?? fallback?.extraUserMonthlyCents ?? 0)
    ),
    maxCandidates: row.maxCandidates !== undefined ? row.maxCandidates : fallback?.maxCandidates ?? null,
    maxCvFiles: row.maxCvFiles !== undefined ? row.maxCvFiles : fallback?.maxCvFiles ?? null,
    maxStorageMb: row.maxStorageMb !== undefined ? row.maxStorageMb : fallback?.maxStorageMb ?? null,
    maxActiveRequirements:
      row.maxActiveRequirements !== undefined
        ? row.maxActiveRequirements
        : fallback?.maxActiveRequirements ?? null,
    maxPublicIntakeLinks:
      row.maxPublicIntakeLinks !== undefined
        ? row.maxPublicIntakeLinks
        : fallback?.maxPublicIntakeLinks ?? null,
    maxAutomationRules:
      row.maxAutomationRules !== undefined
        ? row.maxAutomationRules
        : fallback?.maxAutomationRules ?? null,
    maxCustomFields:
      row.maxCustomFields !== undefined ? row.maxCustomFields : fallback?.maxCustomFields ?? null,
    auditLogRetentionDays:
      row.auditLogRetentionDays !== undefined
        ? row.auditLogRetentionDays
        : fallback?.auditLogRetentionDays ?? null,
    aiCreditsOneTime: Boolean(row.aiCreditsOneTime ?? fallback?.aiCreditsOneTime ?? false),
    bulkUploadEnabled: Boolean(row.bulkUploadEnabled ?? fallback?.bulkUploadEnabled ?? false),
    csvImportEnabled: Boolean(row.csvImportEnabled ?? fallback?.csvImportEnabled ?? false),
    customFormsEnabled: Boolean(row.customFormsEnabled ?? fallback?.customFormsEnabled ?? false),
    rateMaskingEnabled: Boolean(row.rateMaskingEnabled ?? fallback?.rateMaskingEnabled ?? false),
    roleBasedRateClearance: Boolean(
      row.roleBasedRateClearance ?? fallback?.roleBasedRateClearance ?? false
    ),
    complianceExportsEnabled: Boolean(
      row.complianceExportsEnabled ?? fallback?.complianceExportsEnabled ?? false
    ),
    topUpsEnabled: Boolean(row.topUpsEnabled ?? fallback?.topUpsEnabled ?? false),
    aiEnabled: Boolean(row.aiEnabled),
    allowByoKey: Boolean(row.allowByoKey),
    actionCenterAgentEnabled: Boolean(row.actionCenterAgentEnabled),
    isCustom: Boolean(row.isCustom),
    active: Boolean(row.active),
    sortOrder: row.sortOrder,
  };
}

/**
 * Resolves a tenant's database plan and optional custom overrides cleanly with zero `.env` limits.
 */
export function resolveTenantPlanEntitlementPure(
  baseConfig: ResolvedAiConfig,
  subscription?: TenantSubscriptionSnapshot | null,
  now: Date = new Date()
): ResolvedPlanEntitlement {
  const snap = subscription || defaultFreeSubscriptionSnapshot();
  const plan = snap.plan;
  const fallback = DEFAULT_SAAS_PLANS.find((p) => p.code === (plan.code || 'free'));
  const aiEnabled = Boolean(snap.aiEnabled && plan.aiEnabled);
  const hasCustomLimit =
    typeof snap.customMonthlyCredits === 'number' && Number.isFinite(snap.customMonthlyCredits);
  const monthlyPlanCredits = hasCustomLimit
    ? Math.max(0, Math.floor(snap.customMonthlyCredits as number))
    : Math.max(0, Math.floor(plan.monthlyAiCredits || 0));

  const customPlanName = snap.customPlanName ? snap.customPlanName.trim() : '';
  const hasCustomSeats =
    typeof snap.customMaxUsers === 'number' && Number.isFinite(snap.customMaxUsers);
  const isCustomPlan = Boolean(plan.isCustom || hasCustomLimit || hasCustomSeats || customPlanName);
  const allowByoKey = aiEnabled
    ? typeof snap.customAllowByoKey === 'boolean'
      ? snap.customAllowByoKey
      : Boolean(plan.allowByoKey)
    : false;
  const actionCenterAgentEnabled = aiEnabled
    ? typeof snap.customActionCenterAgent === 'boolean'
      ? snap.customActionCenterAgent
      : Boolean(plan.actionCenterAgentEnabled)
    : false;

  const planCode = plan.code || 'free';
  const trial = evaluateTrialLifecyclePure(
    {
      planCode,
      billingStatus: snap.billingStatus,
      billingSubscriptionId: snap.billingSubscriptionId,
      trialStartedAt: snap.trialStartedAt,
      trialEndsAt: snap.trialEndsAt,
      trialReadOnlyEndsAt: snap.trialReadOnlyEndsAt,
      companyDomain: snap.companyDomain,
      createdAt: snap.createdAt,
    },
    now
  );

  const resolvedMaxUsers = hasCustomSeats
    ? snap.customMaxUsers === 0
      ? null
      : Math.max(1, Math.floor(snap.customMaxUsers as number))
    : plan.maxUsers !== undefined
      ? plan.maxUsers
      : fallback?.maxUsers ?? null;
  const resolvedIncludedUsers = hasCustomSeats
    ? resolvedMaxUsers
    : plan.includedUsers !== undefined
      ? plan.includedUsers
      : fallback?.includedUsers ?? resolvedMaxUsers;

  return {
    planCode,
    planName: customPlanName || plan.name || '14-Day Starter Trial',
    planDescription: plan.description || '',
    isCustomPlan,
    aiEnabled,
    monthlyPlanCredits,
    aiCreditsOneTime: Boolean(plan.aiCreditsOneTime ?? fallback?.aiCreditsOneTime ?? planCode === 'free'),
    allowByoKey,
    actionCenterAgentEnabled,
    includedUsers: resolvedIncludedUsers,
    maxUsers: resolvedMaxUsers,
    extraUserMonthlyCents: Math.max(
      0,
      Math.floor(plan.extraUserMonthlyCents ?? fallback?.extraUserMonthlyCents ?? 0)
    ),
    purchasedExtraSeats: Math.max(0, Math.floor(snap.purchasedExtraSeats || 0)),
    topUpsEnabled: Boolean(plan.topUpsEnabled ?? fallback?.topUpsEnabled ?? planCode !== 'free'),
    purchasedCreditsBalance: Math.max(0, Math.floor(snap.purchasedCreditsBalance || 0)),
    purchasedCreditsTotal: Math.max(0, Math.floor(snap.purchasedCreditsTotal || 0)),
    trial,
    billingProvider: snap.billingProvider || null,
    billingEnvironment: snap.billingEnvironment || null,
    billingStatus: snap.billingStatus || (trial.isTrial ? trial.status : null),
    billingInterval: snap.billingInterval || null,
    billingCurrentPeriodEnd: snap.billingCurrentPeriodEnd
      ? new Date(snap.billingCurrentPeriodEnd).toISOString()
      : null,
    billingCancelAtPeriodEnd: Boolean(snap.billingCancelAtPeriodEnd),
    scheduledChange: (() => {
      if (!snap.scheduledChangeEffectiveAt) return null;
      const targetPlanCode = snap.scheduledPlanCode
        ? String(snap.scheduledPlanCode).trim().toLowerCase()
        : null;
      const currentIntervalNorm = String(snap.billingInterval || 'monthly').trim().toLowerCase();
      const targetIntervalNorm = snap.scheduledBillingInterval
        ? String(snap.scheduledBillingInterval).trim().toLowerCase()
        : currentIntervalNorm;
      const planChanged = Boolean(targetPlanCode && targetPlanCode !== planCode);
      const intervalChanged = Boolean(
        snap.scheduledBillingInterval && targetIntervalNorm !== currentIntervalNorm
      );
      if (!planChanged && !intervalChanged) {
        return null;
      }
      const resolvedCode = targetPlanCode || planCode;
      const targetDef = DEFAULT_SAAS_PLANS.find((p) => p.code === resolvedCode);
      return {
        planCode: resolvedCode,
        planName: targetDef?.name || resolvedCode,
        billingInterval: targetIntervalNorm,
        extraSeats:
          snap.scheduledExtraSeats !== null && snap.scheduledExtraSeats !== undefined
            ? Math.max(0, Math.floor(snap.scheduledExtraSeats))
            : Math.max(0, Math.floor(snap.purchasedExtraSeats || 0)),
        effectiveAt: new Date(snap.scheduledChangeEffectiveAt).toISOString(),
      };
    })(),
    scheduledSeatChange: (() => {
      if (!snap.scheduledChangeEffectiveAt) return null;
      if (snap.scheduledExtraSeats === null || snap.scheduledExtraSeats === undefined) {
        return null;
      }
      const targetPlanCode = snap.scheduledPlanCode
        ? String(snap.scheduledPlanCode).trim().toLowerCase()
        : null;
      const currentIntervalNorm = String(snap.billingInterval || 'monthly').trim().toLowerCase();
      const targetIntervalNorm = snap.scheduledBillingInterval
        ? String(snap.scheduledBillingInterval).trim().toLowerCase()
        : currentIntervalNorm;
      const planOrIntervalChanged = Boolean(
        (targetPlanCode && targetPlanCode !== planCode) ||
          (snap.scheduledBillingInterval && targetIntervalNorm !== currentIntervalNorm)
      );
      if (planOrIntervalChanged) return null;
      return {
        targetExtraSeats: Math.max(0, Math.floor(snap.scheduledExtraSeats)),
        effectiveAt: new Date(snap.scheduledChangeEffectiveAt).toISOString(),
      };
    })(),
  };
}

/**
 * Evaluates monthly or one-time plan credits plus non-expiring purchased add-on AI credits.
 */
export function evaluateCreditQuotaPure(params: {
  planCreditsUsed: number;
  totalCreditsUsedThisMonth: number;
  planCreditsLimit: number;
  purchasedCreditsBalance: number;
  usingByoKey: boolean;
  aiEnabled: boolean;
  aiCreditsOneTime?: boolean;
}): QuotaCheckResult {
  const planCreditsUsed = Math.max(0, Math.floor(params.planCreditsUsed || 0));
  const totalCreditsUsedThisMonth = Math.max(
    planCreditsUsed,
    Math.floor(params.totalCreditsUsedThisMonth || 0)
  );
  const planCreditsLimit = Math.max(0, Math.floor(params.planCreditsLimit || 0));
  const purchasedCreditsRemaining = Math.max(0, Math.floor(params.purchasedCreditsBalance || 0));

  if (!params.aiEnabled) {
    return {
      exceeded: true,
      reason: 'SquadAI is disabled on your current workspace plan. Upgrade your plan to enable AI features.',
      planCreditsUsed,
      totalCreditsUsedThisMonth,
      planCreditsLimit,
      planCreditsRemaining: 0,
      purchasedCreditsRemaining,
      totalCreditsRemaining: 0,
    };
  }

  if (params.usingByoKey || planCreditsLimit === 0) {
    return {
      exceeded: false,
      planCreditsUsed,
      totalCreditsUsedThisMonth,
      planCreditsLimit: 0,
      planCreditsRemaining: null,
      purchasedCreditsRemaining,
      totalCreditsRemaining: null,
    };
  }

  const planCreditsRemaining = Math.max(0, planCreditsLimit - planCreditsUsed);
  const totalCreditsRemaining = planCreditsRemaining + purchasedCreditsRemaining;

  if (totalCreditsRemaining <= 0) {
    return {
      exceeded: true,
      reason: params.aiCreditsOneTime
        ? 'Your 100 one-time Starter Trial AI credits are used up. Upgrade to Starter ($178/mo) for 1,500 monthly credits.'
        : 'Monthly SquadAI credits exhausted (0 remaining). Upgrade your plan or buy AI credits to continue. Using standard matching mode.',
      planCreditsUsed,
      totalCreditsUsedThisMonth,
      planCreditsLimit,
      planCreditsRemaining: 0,
      purchasedCreditsRemaining: 0,
      totalCreditsRemaining: 0,
    };
  }

  return {
    exceeded: false,
    planCreditsUsed,
    totalCreditsUsedThisMonth,
    planCreditsLimit,
    planCreditsRemaining,
    purchasedCreditsRemaining,
    totalCreditsRemaining,
  };
}

export function sanitizeStoredTenantAiConfig(
  stored?: StoredTenantAiConfig | null
): PublicTenantByoConfig {
  const cfg = stored || { byoEnabled: false };
  const provider =
    cfg.byoProvider && VALID_BYO_PROVIDERS.has(cfg.byoProvider) ? cfg.byoProvider : 'openai';

  return {
    byoEnabled: Boolean(cfg.byoEnabled),
    byoProvider: provider,
    hasApiKey: Boolean(cfg.byoApiKeyEncrypted),
    maskedKeyHint: cfg.maskedKeyHint || (cfg.byoApiKeyEncrypted ? '••••••••' : ''),
    cloudflareAccountId: String(cfg.cloudflareAccountId || ''),
    customBaseUrl: String(cfg.customBaseUrl || ''),
    modelFast: String(cfg.modelFast || ''),
    modelSmart: String(cfg.modelSmart || ''),
  };
}

/**
 * Pure resolver applying database plan entitlement and encrypted tenant BYO key onto AI config.
 */
export function applyTenantEntitlementAndByoPure(
  baseConfig: ResolvedAiConfig,
  entitlement: ResolvedPlanEntitlement,
  stored?: StoredTenantAiConfig | null
): {
  config: ResolvedAiConfig;
  usingByoKey: boolean;
  aiDisabledByPlan: boolean;
  entitlement: ResolvedPlanEntitlement;
} {
  if (!entitlement.aiEnabled) {
    return {
      usingByoKey: false,
      aiDisabledByPlan: true,
      entitlement,
      config: {
        ...baseConfig,
        provider: 'none',
        configured: false,
        allowByoKey: false,
        actionCenterAgentEnabled: false,
        credentials: {
          openaiApiKey: '',
          geminiApiKey: '',
          anthropicApiKey: '',
          cloudflareAccountId: '',
          cloudflareApiToken: '',
          customBaseUrl: '',
          customApiKey: '',
        },
      },
    };
  }

  const nonByoConfig: ResolvedAiConfig = {
    ...baseConfig,
    allowByoKey: entitlement.allowByoKey,
    actionCenterAgentEnabled: entitlement.actionCenterAgentEnabled,
  };

  if (!stored || !entitlement.allowByoKey || !stored.byoEnabled || !stored.byoProvider) {
    return {
      config: nonByoConfig,
      usingByoKey: false,
      aiDisabledByPlan: false,
      entitlement,
    };
  }

  const provider = stored.byoProvider;
  if (!VALID_BYO_PROVIDERS.has(provider)) {
    return {
      config: nonByoConfig,
      usingByoKey: false,
      aiDisabledByPlan: false,
      entitlement,
    };
  }

  let decryptedKey = '';
  if (stored.byoApiKeyEncrypted) {
    try {
      decryptedKey = decryptSecret(stored.byoApiKeyEncrypted).trim();
    } catch {
      decryptedKey = '';
    }
  }

  const credentials = { ...baseConfig.credentials };
  let byoReady = false;

  switch (provider) {
    case 'openai':
      if (decryptedKey) {
        credentials.openaiApiKey = decryptedKey;
        byoReady = true;
      }
      break;
    case 'gemini':
      if (decryptedKey) {
        credentials.geminiApiKey = decryptedKey;
        byoReady = true;
      }
      break;
    case 'anthropic':
      if (decryptedKey) {
        credentials.anthropicApiKey = decryptedKey;
        byoReady = true;
      }
      break;
    case 'cloudflare':
      if (decryptedKey && stored.cloudflareAccountId?.trim()) {
        credentials.cloudflareAccountId = stored.cloudflareAccountId.trim();
        credentials.cloudflareApiToken = decryptedKey;
        byoReady = true;
      }
      break;
    case 'ollama':
    case 'custom':
      if (stored.customBaseUrl?.trim()) {
        credentials.customBaseUrl = stored.customBaseUrl.trim();
        credentials.customApiKey = decryptedKey;
        byoReady = true;
      }
      break;
  }

  if (!byoReady) {
    return {
      config: nonByoConfig,
      usingByoKey: false,
      aiDisabledByPlan: false,
      entitlement,
    };
  }

  return {
    usingByoKey: true,
    aiDisabledByPlan: false,
    entitlement,
    config: {
      ...baseConfig,
      provider,
      configured: true,
      allowByoKey: entitlement.allowByoKey,
      actionCenterAgentEnabled: entitlement.actionCenterAgentEnabled,
      modelFast:
        stored.modelFast?.trim() ||
        DEFAULT_BYO_FAST[provider] ||
        baseConfig.modelFast,
      modelSmart:
        stored.modelSmart?.trim() ||
        DEFAULT_BYO_SMART[provider] ||
        baseConfig.modelSmart,
      credentials,
    },
  };
}

/**
 * Pure state transition for tenant-admin BYO key updates (`PUT /settings/ai-config`).
 * Workspace admins can never alter plans, monthly credits, or purchased credit balances here.
 */
export function mergeTenantAiConfigPure(
  existing: StoredTenantAiConfig,
  input: {
    byoEnabled?: boolean;
    byoProvider?: string;
    apiKey?: string;
    clearApiKey?: boolean;
    cloudflareAccountId?: string;
    customBaseUrl?: string;
    modelFast?: string;
    modelSmart?: string;
  },
  entitlement: Pick<ResolvedPlanEntitlement, 'aiEnabled' | 'allowByoKey'>
): StoredTenantAiConfig {
  const aiDisabledByPlan = !entitlement.aiEnabled;
  const effectiveAllowByoKey = aiDisabledByPlan ? false : entitlement.allowByoKey;

  const tryingByoChanges =
    input.byoEnabled === true ||
    Boolean(input.apiKey && String(input.apiKey).trim()) ||
    input.clearApiKey === true;

  if (!effectiveAllowByoKey && tryingByoChanges) {
    const err: any = new Error(
      aiDisabledByPlan
        ? 'AI features are disabled on this workspace plan.'
        : 'BYO AI key configuration is disabled on this workspace plan.'
    );
    err.statusCode = 403;
    throw err;
  }

  let nextEncrypted = existing.byoApiKeyEncrypted;
  let nextHint = existing.maskedKeyHint;

  if (input.clearApiKey === true) {
    nextEncrypted = undefined;
    nextHint = undefined;
  } else if (input.apiKey && String(input.apiKey).trim()) {
    const rawKey = String(input.apiKey).trim();
    nextEncrypted = encryptSecret(rawKey);
    nextHint = maskApiKeyHint(rawKey);
  }

  const reqProvider = String(input.byoProvider || existing.byoProvider || 'openai')
    .trim()
    .toLowerCase() as AiProviderName;

  return {
    byoEnabled:
      effectiveAllowByoKey && input.byoEnabled !== undefined
        ? Boolean(input.byoEnabled)
        : Boolean(existing.byoEnabled && effectiveAllowByoKey),
    byoProvider: VALID_BYO_PROVIDERS.has(reqProvider)
      ? reqProvider
      : existing.byoProvider || 'openai',
    ...(nextEncrypted ? { byoApiKeyEncrypted: nextEncrypted } : {}),
    ...(nextHint ? { maskedKeyHint: nextHint } : {}),
    cloudflareAccountId:
      input.cloudflareAccountId !== undefined
        ? String(input.cloudflareAccountId || '').trim()
        : existing.cloudflareAccountId || '',
    customBaseUrl:
      input.customBaseUrl !== undefined
        ? String(input.customBaseUrl || '').trim()
        : existing.customBaseUrl || '',
    modelFast:
      input.modelFast !== undefined
        ? String(input.modelFast || '').trim()
        : existing.modelFast || '',
    modelSmart:
      input.modelSmart !== undefined
        ? String(input.modelSmart || '').trim()
        : existing.modelSmart || '',
  };
}

function normalizeOptionalCredits(val: unknown): number | null | undefined {
  if (val === undefined) return undefined;
  if (val === null || val === '') return null;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.floor(num);
}

export class AiUsageService {
  async ensureDefaultPlansSeeded(): Promise<void> {
    if (defaultPlansEnsured) return;
    try {
      await prisma.subscriptionPlan.createMany({
        data: DEFAULT_SAAS_PLANS.map((plan) => ({
          id: plan.id,
          code: plan.code,
          name: plan.name,
          description: plan.description,
          monthlyAiCredits: plan.monthlyAiCredits,
          priceMonthlyCents: plan.priceMonthlyCents,
          priceAnnualCents: plan.priceAnnualCents,
          includedUsers: plan.includedUsers,
          maxUsers: plan.maxUsers,
          extraUserMonthlyCents: plan.extraUserMonthlyCents,
          maxCandidates: plan.maxCandidates,
          maxCvFiles: plan.maxCvFiles,
          maxStorageMb: plan.maxStorageMb,
          maxActiveRequirements: plan.maxActiveRequirements,
          maxPublicIntakeLinks: plan.maxPublicIntakeLinks,
          maxAutomationRules: plan.maxAutomationRules,
          maxCustomFields: plan.maxCustomFields,
          auditLogRetentionDays: plan.auditLogRetentionDays,
          aiCreditsOneTime: plan.aiCreditsOneTime,
          bulkUploadEnabled: plan.bulkUploadEnabled,
          csvImportEnabled: plan.csvImportEnabled,
          customFormsEnabled: plan.customFormsEnabled,
          rateMaskingEnabled: plan.rateMaskingEnabled,
          roleBasedRateClearance: plan.roleBasedRateClearance,
          complianceExportsEnabled: plan.complianceExportsEnabled,
          topUpsEnabled: plan.topUpsEnabled,
          aiEnabled: plan.aiEnabled,
          allowByoKey: plan.allowByoKey,
          actionCenterAgentEnabled: plan.actionCenterAgentEnabled,
          isCustom: plan.isCustom,
          active: plan.active,
          sortOrder: plan.sortOrder,
        })),
        skipDuplicates: true,
      });
      defaultPlansEnsured = true;
    } catch {
      // Safe fallback when running offline or in mocked unit tests without Postgres
    }
  }

  async attachDefaultFreePlan(
    tenantId = 'squadpipe-agency',
    options?: { companyDomain?: string | null; now?: Date }
  ): Promise<void> {
    const key = (tenantId || 'squadpipe-agency').trim() || 'squadpipe-agency';
    try {
      const existing = await prisma.tenantSubscription.findUnique({
        where: { tenantId: key },
        select: { id: true },
      });
      if (existing) return;

      await this.ensureDefaultPlansSeeded();
      const freePlan = await prisma.subscriptionPlan.findUnique({
        where: { code: 'free' },
        select: { id: true },
      });
      if (!freePlan) return;

      const trialDates = computeTrialDates(options?.now || new Date());
      await prisma.tenantSubscription.upsert({
        where: { tenantId: key },
        update: {},
        create: {
          tenantId: key,
          planId: freePlan.id,
          aiEnabled: true,
          ...(options?.companyDomain ? { companyDomain: options.companyDomain } : {}),
          trialStartedAt: trialDates.trialStartedAt,
          trialEndsAt: trialDates.trialEndsAt,
          trialReadOnlyEndsAt: trialDates.trialReadOnlyEndsAt,
          billingStatus: 'trialing',
        },
      });
    } catch {
      // Do not break auth/registration if subscription provisioning races or runs offline
    }
  }

  async getTenantSubscriptionSnapshot(
    tenantId = 'squadpipe-agency'
  ): Promise<TenantSubscriptionSnapshot> {
    const key = (tenantId || 'squadpipe-agency').trim() || 'squadpipe-agency';
    try {
      let row = await prisma.tenantSubscription.findUnique({
        where: { tenantId: key },
        include: { plan: true },
      });

      if (!row) {
        await this.attachDefaultFreePlan(key);
        row = await prisma.tenantSubscription.findUnique({
          where: { tenantId: key },
          include: { plan: true },
        });
      }

      if (!row || !row.plan) {
        return defaultFreeSubscriptionSnapshot();
      }

      row = await planEnforcementService.materializeDueScheduledDowngrade(key, row);

      return {
        tenantId: row.tenantId,
        aiEnabled: row.aiEnabled,
        customPlanName: row.customPlanName,
        customMonthlyCredits: row.customMonthlyCredits,
        customMaxUsers: row.customMaxUsers,
        customMaxCandidates: row.customMaxCandidates,
        customMaxStorageMb: row.customMaxStorageMb,
        customAllowByoKey: row.customAllowByoKey,
        customActionCenterAgent: row.customActionCenterAgent,
        customComplianceExports: row.customComplianceExports,
        companyDomain: row.companyDomain,
        trialStartedAt: row.trialStartedAt,
        trialEndsAt: row.trialEndsAt,
        trialReadOnlyEndsAt: row.trialReadOnlyEndsAt,
        trialWarningStage: row.trialWarningStage,
        purchasedExtraSeats: row.purchasedExtraSeats,
        purchasedCreditsBalance: row.purchasedCreditsBalance,
        purchasedCreditsTotal: row.purchasedCreditsTotal,
        billingProvider: row.billingProvider,
        billingEnvironment: row.billingEnvironment,
        billingCustomerId: row.billingCustomerId,
        billingSubscriptionId: row.billingSubscriptionId,
        billingStatus: row.billingStatus,
        billingInterval: row.billingInterval,
        billingCurrentPeriodEnd: row.billingCurrentPeriodEnd,
        billingCancelAtPeriodEnd: row.billingCancelAtPeriodEnd,
        scheduledPlanCode: row.scheduledPlanCode,
        scheduledBillingInterval: row.scheduledBillingInterval,
        scheduledExtraSeats: row.scheduledExtraSeats,
        scheduledChangeEffectiveAt: row.scheduledChangeEffectiveAt,
        createdAt: row.createdAt,
        plan: {
          id: row.plan.id,
          code: row.plan.code,
          name: row.plan.name,
          description: row.plan.description,
          monthlyAiCredits: row.plan.monthlyAiCredits,
          priceMonthlyCents: row.plan.priceMonthlyCents,
          priceAnnualCents: row.plan.priceAnnualCents,
          includedUsers: row.plan.includedUsers,
          maxUsers: row.plan.maxUsers,
          extraUserMonthlyCents: row.plan.extraUserMonthlyCents,
          maxCandidates: row.plan.maxCandidates,
          maxCvFiles: row.plan.maxCvFiles,
          maxStorageMb: row.plan.maxStorageMb,
          maxActiveRequirements: row.plan.maxActiveRequirements,
          maxPublicIntakeLinks: row.plan.maxPublicIntakeLinks,
          maxAutomationRules: row.plan.maxAutomationRules,
          maxCustomFields: row.plan.maxCustomFields,
          auditLogRetentionDays: row.plan.auditLogRetentionDays,
          aiCreditsOneTime: row.plan.aiCreditsOneTime,
          bulkUploadEnabled: row.plan.bulkUploadEnabled,
          csvImportEnabled: row.plan.csvImportEnabled,
          customFormsEnabled: row.plan.customFormsEnabled,
          rateMaskingEnabled: row.plan.rateMaskingEnabled,
          roleBasedRateClearance: row.plan.roleBasedRateClearance,
          complianceExportsEnabled: row.plan.complianceExportsEnabled,
          topUpsEnabled: row.plan.topUpsEnabled,
          aiEnabled: row.plan.aiEnabled,
          allowByoKey: row.plan.allowByoKey,
          actionCenterAgentEnabled: row.plan.actionCenterAgentEnabled,
          isCustom: row.plan.isCustom,
        },
      };
    } catch {
      return defaultFreeSubscriptionSnapshot();
    }
  }

  async listSubscriptionPlans(includeInactive = false): Promise<SubscriptionPlanSummary[]> {
    try {
      await this.ensureDefaultPlansSeeded();
      const rows = await prisma.subscriptionPlan.findMany({
        ...(includeInactive ? {} : { where: { active: true } }),
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });
      if (rows.length > 0) {
        return rows.map(serializePlanRow);
      }
    } catch {
      // Fallback to static plan list if DB is temporarily unavailable
    }

    return DEFAULT_SAAS_PLANS.filter((p) => includeInactive || p.active).map((p) => ({
      ...p,
    }));
  }

  async upsertSubscriptionPlan(input: {
    code: string;
    name: string;
    description?: string;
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
    aiEnabled?: boolean;
    allowByoKey?: boolean;
    actionCenterAgentEnabled?: boolean;
    isCustom?: boolean;
    active?: boolean;
    sortOrder?: number;
  }): Promise<SubscriptionPlanSummary> {
    const code = normalizePlanCode(input.code);
    if (!code || code.length < 2 || code.length > 48) {
      const err: any = new Error('Plan code must be 2–48 alphanumeric/hyphen characters.');
      err.statusCode = 400;
      throw err;
    }

    const name = String(input.name || '').trim();
    if (!name) {
      const err: any = new Error('Plan name is required.');
      err.statusCode = 400;
      throw err;
    }

    const monthlyAiCredits = Math.max(0, Math.floor(Number(input.monthlyAiCredits ?? 0) || 0));
    await this.ensureDefaultPlansSeeded();

    const optionalFields: Record<string, any> = {
      ...(input.priceMonthlyCents !== undefined
        ? { priceMonthlyCents: Math.max(0, Math.floor(Number(input.priceMonthlyCents) || 0)) }
        : {}),
      ...(input.priceAnnualCents !== undefined
        ? { priceAnnualCents: Math.max(0, Math.floor(Number(input.priceAnnualCents) || 0)) }
        : {}),
      ...(input.includedUsers !== undefined ? { includedUsers: input.includedUsers } : {}),
      ...(input.maxUsers !== undefined ? { maxUsers: input.maxUsers } : {}),
      ...(input.extraUserMonthlyCents !== undefined
        ? { extraUserMonthlyCents: Math.max(0, Math.floor(Number(input.extraUserMonthlyCents) || 0)) }
        : {}),
      ...(input.maxCandidates !== undefined ? { maxCandidates: input.maxCandidates } : {}),
      ...(input.maxCvFiles !== undefined ? { maxCvFiles: input.maxCvFiles } : {}),
      ...(input.maxStorageMb !== undefined ? { maxStorageMb: input.maxStorageMb } : {}),
      ...(input.maxActiveRequirements !== undefined
        ? { maxActiveRequirements: input.maxActiveRequirements }
        : {}),
      ...(input.maxPublicIntakeLinks !== undefined
        ? { maxPublicIntakeLinks: input.maxPublicIntakeLinks }
        : {}),
      ...(input.maxAutomationRules !== undefined
        ? { maxAutomationRules: input.maxAutomationRules }
        : {}),
      ...(input.maxCustomFields !== undefined ? { maxCustomFields: input.maxCustomFields } : {}),
      ...(input.auditLogRetentionDays !== undefined
        ? { auditLogRetentionDays: input.auditLogRetentionDays }
        : {}),
      ...(input.aiCreditsOneTime !== undefined
        ? { aiCreditsOneTime: Boolean(input.aiCreditsOneTime) }
        : {}),
      ...(input.bulkUploadEnabled !== undefined
        ? { bulkUploadEnabled: Boolean(input.bulkUploadEnabled) }
        : {}),
      ...(input.csvImportEnabled !== undefined
        ? { csvImportEnabled: Boolean(input.csvImportEnabled) }
        : {}),
      ...(input.customFormsEnabled !== undefined
        ? { customFormsEnabled: Boolean(input.customFormsEnabled) }
        : {}),
      ...(input.rateMaskingEnabled !== undefined
        ? { rateMaskingEnabled: Boolean(input.rateMaskingEnabled) }
        : {}),
      ...(input.roleBasedRateClearance !== undefined
        ? { roleBasedRateClearance: Boolean(input.roleBasedRateClearance) }
        : {}),
      ...(input.complianceExportsEnabled !== undefined
        ? { complianceExportsEnabled: Boolean(input.complianceExportsEnabled) }
        : {}),
      ...(input.topUpsEnabled !== undefined
        ? { topUpsEnabled: Boolean(input.topUpsEnabled) }
        : {}),
    };

    const row = await prisma.subscriptionPlan.upsert({
      where: { code },
      create: {
        code,
        name,
        description: input.description ? String(input.description).trim() : null,
        monthlyAiCredits,
        aiEnabled: input.aiEnabled !== undefined ? Boolean(input.aiEnabled) : true,
        allowByoKey: input.allowByoKey !== undefined ? Boolean(input.allowByoKey) : false,
        actionCenterAgentEnabled:
          input.actionCenterAgentEnabled !== undefined
            ? Boolean(input.actionCenterAgentEnabled)
            : monthlyAiCredits !== 100,
        isCustom: input.isCustom !== undefined ? Boolean(input.isCustom) : true,
        active: input.active !== undefined ? Boolean(input.active) : true,
        sortOrder:
          typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
            ? Math.floor(input.sortOrder)
            : 100,
        ...optionalFields,
      },
      update: {
        name,
        ...(input.description !== undefined
          ? { description: input.description ? String(input.description).trim() : null }
          : {}),
        monthlyAiCredits,
        ...(input.aiEnabled !== undefined ? { aiEnabled: Boolean(input.aiEnabled) } : {}),
        ...(input.allowByoKey !== undefined ? { allowByoKey: Boolean(input.allowByoKey) } : {}),
        ...(input.actionCenterAgentEnabled !== undefined
          ? { actionCenterAgentEnabled: Boolean(input.actionCenterAgentEnabled) }
          : {}),
        ...(input.isCustom !== undefined ? { isCustom: Boolean(input.isCustom) } : {}),
        ...(input.active !== undefined ? { active: Boolean(input.active) } : {}),
        ...(typeof input.sortOrder === 'number' && Number.isFinite(input.sortOrder)
          ? { sortOrder: Math.floor(input.sortOrder) }
          : {}),
        ...optionalFields,
      },
    });

    return serializePlanRow(row);
  }

  async getStoredTenantAiConfig(tenantId = 'squadpipe-agency'): Promise<StoredTenantAiConfig> {
    const key = tenantId || 'squadpipe-agency';
    try {
      const row = await prisma.tenantSettings.findUnique({
        where: { tenantId: key },
        select: { aiConfig: true },
      });
      const parsed =
        row?.aiConfig && typeof row.aiConfig === 'object'
          ? (row.aiConfig as unknown as StoredTenantAiConfig)
          : { byoEnabled: false };
      tenantAiConfigCache.set(key, parsed);
      return parsed;
    } catch {
      return tenantAiConfigCache.get(key) || { byoEnabled: false };
    }
  }

  async saveTenantAiConfig(
    tenantId: string,
    input: {
      byoEnabled?: boolean;
      byoProvider?: string;
      apiKey?: string;
      clearApiKey?: boolean;
      cloudflareAccountId?: string;
      customBaseUrl?: string;
      modelFast?: string;
      modelSmart?: string;
    }
  ): Promise<PublicTenantByoConfig> {
    const key = tenantId || 'squadpipe-agency';
    const [existing, runtime] = await Promise.all([
      this.getStoredTenantAiConfig(key),
      this.resolveEffectiveRuntimeConfig(key),
    ]);
    const nextStored = mergeTenantAiConfigPure(existing, input, runtime.entitlement);

    await prisma.tenantSettings.upsert({
      where: { tenantId: key },
      create: {
        tenantId: key,
        generalConfig: {},
        aiConfig: nextStored as unknown as Prisma.InputJsonValue,
      },
      update: {
        aiConfig: nextStored as unknown as Prisma.InputJsonValue,
      },
    });
    tenantAiConfigCache.set(key, nextStored);

    return sanitizeStoredTenantAiConfig(nextStored);
  }

  async savePlatformAiEntitlement(
    tenantId: string,
    input: {
      planCode?: string;
      planTier?: string;
      customPlanName?: string | null;
      customMonthlyCredits?: number | null;
      monthlyActionLimit?: number | null;
      customMaxUsers?: number | null;
      customMaxCandidates?: number | null;
      customMaxStorageMb?: number | null;
      purchasedExtraSeats?: number | null;
      extendTrialDays?: number | null;
      billingStatus?: string | null;
      billingInterval?: string | null;
      billingCurrentPeriodEnd?: Date | string | null;
      billingProvider?: string | null;
      aiEnabled?: boolean | null;
      allowByoKey?: boolean | null;
      actionCenterAgentEnabled?: boolean | null;
      customComplianceExports?: boolean | null;
      customInvoiceReference?: string | null;
      customContractNotes?: string | null;
      customDealAmountDisplay?: string | null;
      auditContext?: {
        actorEmail?: string | null;
        actorRole?: string | null;
        ipAddress?: string | null;
        userAgent?: string | null;
        reason?: string | null;
        action?: string | null;
      };
    }
  ): Promise<ResolvedPlanEntitlement> {
    const key = (tenantId || 'squadpipe-agency').trim() || 'squadpipe-agency';
    await this.ensureDefaultPlansSeeded();
    await this.attachDefaultFreePlan(key);

    const current = await prisma.tenantSubscription.findUnique({
      where: { tenantId: key },
      include: { plan: true },
    });

    const ownership = assertPlatformCustomMutationAllowed(
      current,
      input as Record<string, unknown>
    );

    if (input.billingProvider !== undefined && input.billingProvider !== null) {
      const normalizedProvider = String(input.billingProvider).trim().toLowerCase();
      if (normalizedProvider && !['manual', 'custom', 'none'].includes(normalizedProvider)) {
        const err: any = new Error(
          'Platform admins can only set billingProvider to manual, custom, none, or null. Gateway providers are managed by webhooks.'
        );
        err.statusCode = 400;
        throw err;
      }
    }

    let parsedPeriodEnd: Date | null | undefined = undefined;
    if (input.billingCurrentPeriodEnd !== undefined) {
      if (input.billingCurrentPeriodEnd === null || input.billingCurrentPeriodEnd === '') {
        parsedPeriodEnd = null;
      } else {
        const candidateDate = new Date(input.billingCurrentPeriodEnd);
        if (Number.isNaN(candidateDate.getTime())) {
          const err: any = new Error('Invalid billingCurrentPeriodEnd date.');
          err.statusCode = 400;
          throw err;
        }
        parsedPeriodEnd = candidateDate;
      }
    }

    const requestedCode = normalizePlanCode(input.planCode ?? input.planTier);
    const customMonthlyInput = normalizeOptionalCredits(
      input.customMonthlyCredits !== undefined
        ? input.customMonthlyCredits
        : input.monthlyActionLimit
    );

    let targetPlan = requestedCode
      ? await prisma.subscriptionPlan.findUnique({ where: { code: requestedCode } })
      : null;

    let inferredCustomName: string | null | undefined =
      input.customPlanName !== undefined
        ? input.customPlanName
          ? String(input.customPlanName).trim()
          : null
        : undefined;

    if (requestedCode && !targetPlan) {
      // Unknown planTier/planCode maps onto the reusable `custom` plan with bespoke label
      targetPlan = await prisma.subscriptionPlan.findUnique({ where: { code: 'custom' } });
      if (inferredCustomName === undefined) {
        inferredCustomName = String(input.planCode ?? input.planTier ?? '').trim() || null;
      }
    }

    const switchingPlans = Boolean(targetPlan);
    const planId = targetPlan?.id || current?.planId;
    if (!planId) {
      const err: any = new Error('Target subscription plan not found.');
      err.statusCode = 404;
      throw err;
    }

    const normalizeOptionalLimit = (raw?: number | null): number | null | undefined => {
      if (raw === undefined) return undefined;
      if (raw === null) return null;
      const n = Math.floor(Number(raw));
      return Number.isFinite(n) && n >= 0 ? n : null;
    };

    const normalizeOptionalText = (raw?: string | null, maxLen = 500): string | null | undefined => {
      if (raw === undefined) return undefined;
      if (raw === null) return null;
      const trimmed = String(raw).trim();
      return trimmed ? trimmed.slice(0, maxLen) : null;
    };

    const customMaxUsersInput = normalizeOptionalLimit(input.customMaxUsers);
    const customMaxCandidatesInput = normalizeOptionalLimit(input.customMaxCandidates);
    const customMaxStorageMbInput = normalizeOptionalLimit(input.customMaxStorageMb);
    const extraSeatsInput =
      typeof input.purchasedExtraSeats === 'number' && Number.isFinite(input.purchasedExtraSeats)
        ? Math.max(0, Math.floor(input.purchasedExtraSeats))
        : undefined;

    const customInvoiceReferenceInput = normalizeOptionalText(input.customInvoiceReference, 120);
    const customContractNotesInput = normalizeOptionalText(input.customContractNotes, 2000);
    const customDealAmountDisplayInput = normalizeOptionalText(input.customDealAmountDisplay, 120);
    const billingProviderInput =
      input.billingProvider !== undefined
        ? normalizeOptionalText(input.billingProvider, 40)?.toLowerCase() ?? null
        : undefined;
    const billingIntervalInput =
      input.billingInterval !== undefined
        ? normalizeOptionalText(input.billingInterval, 40)?.toLowerCase() ?? null
        : undefined;

    const trialUpdate: Record<string, any> = {};
    if (typeof input.extendTrialDays === 'number' && Number.isFinite(input.extendTrialDays)) {
      const days = Math.max(1, Math.min(90, Math.floor(input.extendTrialDays)));
      const now = new Date();
      const baseEnd = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
      trialUpdate.trialStartedAt = current?.trialStartedAt || now;
      trialUpdate.trialEndsAt = baseEnd;
      trialUpdate.trialReadOnlyEndsAt = new Date(baseEnd.getTime() + 15 * 24 * 60 * 60 * 1000);
      trialUpdate.trialWarningStage = 0;
      trialUpdate.billingStatus = 'trialing';
    } else if (switchingPlans && targetPlan?.code === 'free') {
      if (!current?.trialStartedAt) {
        const dates = computeTrialDates();
        trialUpdate.trialStartedAt = dates.trialStartedAt;
        trialUpdate.trialEndsAt = dates.trialEndsAt;
        trialUpdate.trialReadOnlyEndsAt = dates.trialReadOnlyEndsAt;
      }
      trialUpdate.billingStatus = input.billingStatus ?? 'trialing';
    } else if (switchingPlans && targetPlan && targetPlan.code !== 'free') {
      trialUpdate.billingStatus = input.billingStatus ?? 'active';
    } else if (input.billingStatus !== undefined) {
      trialUpdate.billingStatus = input.billingStatus;
    }

    const updated = await prisma.tenantSubscription.update({
      where: { tenantId: key },
      data: {
        planId,
        ...trialUpdate,
        ...(input.aiEnabled !== undefined && input.aiEnabled !== null
          ? { aiEnabled: Boolean(input.aiEnabled) }
          : {}),
        ...(inferredCustomName !== undefined
          ? { customPlanName: inferredCustomName }
          : switchingPlans && targetPlan?.code !== 'custom'
            ? { customPlanName: null }
            : {}),
        ...(customMonthlyInput !== undefined
          ? { customMonthlyCredits: customMonthlyInput }
          : switchingPlans && targetPlan?.code !== 'custom'
            ? { customMonthlyCredits: null }
            : {}),
        ...(customMaxUsersInput !== undefined
          ? { customMaxUsers: customMaxUsersInput }
          : switchingPlans && targetPlan?.code !== 'custom'
            ? { customMaxUsers: null }
            : {}),
        ...(customMaxCandidatesInput !== undefined
          ? { customMaxCandidates: customMaxCandidatesInput }
          : switchingPlans && targetPlan?.code !== 'custom'
            ? { customMaxCandidates: null }
            : {}),
        ...(customMaxStorageMbInput !== undefined
          ? { customMaxStorageMb: customMaxStorageMbInput }
          : switchingPlans && targetPlan?.code !== 'custom'
            ? { customMaxStorageMb: null }
            : {}),
        ...(extraSeatsInput !== undefined ? { purchasedExtraSeats: extraSeatsInput } : {}),
        ...(input.allowByoKey !== undefined ? { customAllowByoKey: input.allowByoKey } : {}),
        ...(input.actionCenterAgentEnabled !== undefined
          ? { customActionCenterAgent: input.actionCenterAgentEnabled }
          : {}),
        ...(input.customComplianceExports !== undefined
          ? { customComplianceExports: input.customComplianceExports }
          : {}),
        ...(billingProviderInput !== undefined ? { billingProvider: billingProviderInput } : {}),
        ...(billingIntervalInput !== undefined ? { billingInterval: billingIntervalInput } : {}),
        ...(parsedPeriodEnd !== undefined ? { billingCurrentPeriodEnd: parsedPeriodEnd } : {}),
        ...(customInvoiceReferenceInput !== undefined
          ? { customInvoiceReference: customInvoiceReferenceInput }
          : {}),
        ...(customContractNotesInput !== undefined
          ? { customContractNotes: customContractNotesInput }
          : {}),
        ...(customDealAmountDisplayInput !== undefined
          ? { customDealAmountDisplay: customDealAmountDisplayInput }
          : {}),
        customUpdatedAt: new Date(),
      },
      include: { plan: true },
    });

    const previousExtraSeats = Math.max(0, Number(current?.purchasedExtraSeats ?? 0));
    if (
      extraSeatsInput !== undefined &&
      extraSeatsInput > previousExtraSeats &&
      typeof (prisma as any)?.paymentWebhookEvent?.create === 'function'
    ) {
      const addedSeatsDelta = extraSeatsInput - previousExtraSeats;
      await (prisma as any).paymentWebhookEvent
        .create({
          data: {
            provider: String(updated.billingProvider || 'manual').trim().toLowerCase() || 'manual',
            eventId: `seat_grant:${updated.id}:${Date.now()}`,
            eventType: `seat_grant.applied:${addedSeatsDelta}`,
            tenantId: key,
            payloadHash: input.auditContext?.actorEmail || null,
          },
        })
        .catch(() => null);
    }

    await complianceService.recordSecurityAuditEvent({
      tenantId: key,
      actorEmail: input.auditContext?.actorEmail || 'platform-admin',
      actorRole: input.auditContext?.actorRole || 'PLATFORM_ADMIN',
      action: input.auditContext?.action || 'PLATFORM_ADMIN_ENTITLEMENT_UPDATED',
      targetType: 'TENANT_SUBSCRIPTION',
      targetId: updated.id,
      ipAddress: input.auditContext?.ipAddress || null,
      userAgent: input.auditContext?.userAgent || null,
      metadata: {
        reason: input.auditContext?.reason || null,
        billingMode: ownership.mode,
        before: current
          ? {
              planCode: current.plan?.code || null,
              billingProvider: current.billingProvider,
              billingStatus: current.billingStatus,
              billingInterval: current.billingInterval,
              billingCurrentPeriodEnd: current.billingCurrentPeriodEnd,
              aiEnabled: current.aiEnabled,
              customPlanName: current.customPlanName,
              customMaxUsers: current.customMaxUsers,
              customMaxCandidates: current.customMaxCandidates,
              customMaxStorageMb: current.customMaxStorageMb,
              customMonthlyCredits: current.customMonthlyCredits,
              customInvoiceReference: current.customInvoiceReference ?? null,
            }
          : null,
        after: {
          planCode: updated.plan?.code || null,
          billingProvider: updated.billingProvider,
          billingStatus: updated.billingStatus,
          billingInterval: updated.billingInterval,
          billingCurrentPeriodEnd: updated.billingCurrentPeriodEnd,
          aiEnabled: updated.aiEnabled,
          customPlanName: updated.customPlanName,
          customMaxUsers: updated.customMaxUsers,
          customMaxCandidates: updated.customMaxCandidates,
          customMaxStorageMb: updated.customMaxStorageMb,
          customMonthlyCredits: updated.customMonthlyCredits,
          customInvoiceReference: updated.customInvoiceReference ?? null,
        },
      },
    });

    return resolveTenantPlanEntitlementPure(resolveAiConfig(), updated);
  }

  async addPurchasedAiCredits(
    tenantId: string,
    input: {
      credits: number;
      source?: 'PURCHASE' | 'PLATFORM_GRANT' | 'PLAN_BONUS';
      referenceId?: string;
      notes?: string;
      userId?: string;
      auditContext?: {
        actorEmail?: string | null;
        actorRole?: string | null;
        ipAddress?: string | null;
        userAgent?: string | null;
        reason?: string | null;
      };
    }
  ): Promise<{
    purchase: AiCreditPurchaseEntry;
    entitlement: ResolvedPlanEntitlement;
  }> {
    const key = (tenantId || 'squadpipe-agency').trim() || 'squadpipe-agency';
    const credits = Math.floor(Number(input.credits));
    if (!Number.isFinite(credits) || credits <= 0 || credits > 10_000_000) {
      const err: any = new Error('Credits to add must be an integer between 1 and 10,000,000.');
      err.statusCode = 400;
      throw err;
    }

    await this.ensureDefaultPlansSeeded();
    await this.attachDefaultFreePlan(key);

    const source = input.source || 'PURCHASE';
    const result = await prisma.$transaction(async (tx) => {
      const sub = await tx.tenantSubscription.update({
        where: { tenantId: key },
        data: {
          purchasedCreditsBalance: { increment: credits },
          purchasedCreditsTotal: { increment: credits },
        },
        include: { plan: true },
      });

      const purchase = await tx.aiCreditPurchase.create({
        data: {
          tenantId: key,
          subscriptionId: sub.id,
          userId: input.userId || null,
          creditsAdded: credits,
          creditsRemaining: credits,
          creditsUsed: 0,
          source,
          paymentId: input.referenceId ? String(input.referenceId).trim() : null,
          referenceId: input.referenceId ? String(input.referenceId).trim() : null,
          notes: input.notes ? String(input.notes).trim() : null,
        },
      });

      return { sub, purchase };
    });

    if (source !== 'PURCHASE' || input.auditContext) {
      await complianceService.recordSecurityAuditEvent({
        tenantId: key,
        actorEmail: input.auditContext?.actorEmail || 'platform-admin',
        actorRole: input.auditContext?.actorRole || 'PLATFORM_ADMIN',
        action: 'PLATFORM_ADMIN_CREDITS_GRANTED',
        targetType: 'AI_CREDIT_PURCHASE',
        targetId: result.purchase.id,
        ipAddress: input.auditContext?.ipAddress || null,
        userAgent: input.auditContext?.userAgent || null,
        metadata: {
          creditsAdded: credits,
          source,
          referenceId: result.purchase.referenceId,
          notes: result.purchase.notes,
          reason: input.auditContext?.reason || null,
          balanceAfter: result.sub.purchasedCreditsBalance,
        },
      });
    }

    return {
      purchase: {
        id: result.purchase.id,
        creditsAdded: result.purchase.creditsAdded,
        creditsRemaining: result.purchase.creditsRemaining,
        creditsUsed: result.purchase.creditsUsed,
        source: result.purchase.source,
        packCode: result.purchase.packCode,
        paymentId: result.purchase.paymentId,
        referenceId: result.purchase.referenceId,
        refundStatus: result.purchase.refundStatus,
        refundedAt: result.purchase.refundedAt ? result.purchase.refundedAt.toISOString() : null,
        refundEligible: false,
        notes: result.purchase.notes,
        createdAt: result.purchase.createdAt.toISOString(),
      },
      entitlement: resolveTenantPlanEntitlementPure(resolveAiConfig(), result.sub),
    };
  }

  async resolveEffectiveRuntimeConfig(
    tenantId?: string,
    env: NodeJS.ProcessEnv = process.env
  ): Promise<{
    config: ResolvedAiConfig;
    entitlement: ResolvedPlanEntitlement;
    usingByoKey: boolean;
    aiDisabledByPlan: boolean;
    stored: StoredTenantAiConfig;
  }> {
    const baseConfig = resolveAiConfig(env);
    if (!tenantId) {
      const entitlement = resolveTenantPlanEntitlementPure(baseConfig, null);
      return {
        config: {
          ...baseConfig,
          allowByoKey: entitlement.allowByoKey,
          actionCenterAgentEnabled: entitlement.actionCenterAgentEnabled,
        },
        entitlement,
        usingByoKey: false,
        aiDisabledByPlan: false,
        stored: { byoEnabled: false },
      };
    }

    const [stored, snapshot] = await Promise.all([
      this.getStoredTenantAiConfig(tenantId),
      this.getTenantSubscriptionSnapshot(tenantId),
    ]);
    const entitlement = resolveTenantPlanEntitlementPure(baseConfig, snapshot);
    const merged = applyTenantEntitlementAndByoPure(baseConfig, entitlement, stored);
    return { ...merged, stored };
  }

  async checkQuota(
    tenantId = 'squadpipe-agency',
    effectiveConfig?: ResolvedAiConfig
  ): Promise<QuotaCheckResult> {
    const runtime = await this.resolveEffectiveRuntimeConfig(tenantId);
    const usingByoKey =
      effectiveConfig && !runtime.usingByoKey
        ? false
        : runtime.usingByoKey;
    const monthStart = getUtcMonthStart();
    const isOneTimeTrial = runtime.entitlement.aiCreditsOneTime;

    if (runtime.entitlement.trial?.isTrial && runtime.entitlement.trial.status !== 'trial_active') {
      return {
        exceeded: true,
        reason:
          'Your 14-day Starter Trial has ended. Upgrade to Starter ($178/mo) to restore SquadAI features.',
        planCreditsUsed: runtime.entitlement.monthlyPlanCredits,
        totalCreditsUsedThisMonth: 0,
        planCreditsLimit: runtime.entitlement.monthlyPlanCredits,
        planCreditsRemaining: 0,
        purchasedCreditsRemaining: runtime.entitlement.purchasedCreditsBalance,
        totalCreditsRemaining: 0,
      };
    }

    try {
      const [planCreditsUsed, totalCreditsUsedThisMonth] = await Promise.all([
        prisma.aiUsageLog.count({
          where: {
            tenantId,
            creditSource: 'plan',
            ...(isOneTimeTrial ? {} : { createdAt: { gte: monthStart } }),
          },
        }),
        prisma.aiUsageLog.count({
          where: {
            tenantId,
            createdAt: { gte: monthStart },
          },
        }),
      ]);

      return evaluateCreditQuotaPure({
        planCreditsUsed,
        totalCreditsUsedThisMonth,
        planCreditsLimit: runtime.entitlement.monthlyPlanCredits,
        purchasedCreditsBalance: runtime.entitlement.purchasedCreditsBalance,
        usingByoKey,
        aiEnabled: runtime.entitlement.aiEnabled,
        aiCreditsOneTime: isOneTimeTrial,
      });
    } catch {
      return evaluateCreditQuotaPure({
        planCreditsUsed: 0,
        totalCreditsUsedThisMonth: 0,
        planCreditsLimit: runtime.entitlement.monthlyPlanCredits,
        purchasedCreditsBalance: runtime.entitlement.purchasedCreditsBalance,
        usingByoKey,
        aiEnabled: runtime.entitlement.aiEnabled,
        aiCreditsOneTime: isOneTimeTrial,
      });
    }
  }

  async recordUsage(params: {
    tenantId?: string;
    userId?: string;
    provider: string;
    model: string;
    feature: AiUsageFeature;
    inputTokens?: number;
    outputTokens?: number;
    latencyMs?: number;
  }) {
    const tenantId = params.tenantId || 'squadpipe-agency';
    try {
      const runtime = await this.resolveEffectiveRuntimeConfig(tenantId);
      const monthStart = getUtcMonthStart();
      const isOneTimeTrial = runtime.entitlement.aiCreditsOneTime;

      await prisma.$transaction(async (tx) => {
        let creditSource: AiCreditSource = 'plan';

        if (runtime.usingByoKey) {
          creditSource = 'byo';
        } else if (runtime.entitlement.monthlyPlanCredits === 0) {
          creditSource = 'unlimited';
        } else {
          const planUsed = await tx.aiUsageLog.count({
            where: {
              tenantId,
              creditSource: 'plan',
              ...(isOneTimeTrial ? {} : { createdAt: { gte: monthStart } }),
            },
          });
          if (planUsed < runtime.entitlement.monthlyPlanCredits) {
            creditSource = 'plan';
          } else {
            const debited = await tx.tenantSubscription.updateMany({
              where: {
                tenantId,
                purchasedCreditsBalance: { gt: 0 },
              },
              data: {
                purchasedCreditsBalance: { decrement: 1 },
              },
            });
            creditSource = debited.count > 0 ? 'purchased' : 'plan';
            if (debited.count > 0 && typeof tx.aiCreditPurchase?.findFirst === 'function') {
              const oldestPack = await tx.aiCreditPurchase.findFirst({
                where: {
                  tenantId,
                  refundStatus: null,
                  creditsRemaining: { gt: 0 },
                },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                select: { id: true },
              });
              if (oldestPack?.id && typeof tx.aiCreditPurchase?.updateMany === 'function') {
                await tx.aiCreditPurchase.updateMany({
                  where: { id: oldestPack.id, creditsRemaining: { gt: 0 } },
                  data: {
                    creditsRemaining: { decrement: 1 },
                    creditsUsed: { increment: 1 },
                  },
                });
              }
            }
          }
        }

        await tx.aiUsageLog.create({
          data: {
            tenantId,
            userId: params.userId || null,
            provider: params.provider,
            model: params.model,
            feature: params.feature,
            creditSource,
            inputTokens: Math.max(0, Math.round(params.inputTokens || 0)),
            outputTokens: Math.max(0, Math.round(params.outputTokens || 0)),
            latencyMs: Math.max(0, Math.round(params.latencyMs || 0)),
          },
        });
      });
    } catch {
      // Usage telemetry must never block user-facing workflows
    }
  }

  async getEffectivePublicAiCapabilities(tenantId?: string): Promise<AiCapabilities> {
    const { config } = await this.resolveEffectiveRuntimeConfig(tenantId);
    if (!config.configured) {
      return {
        enabled: false,
        provider: 'none',
        allowByoKey: config.allowByoKey,
        quotaExceeded: false,
        features: {
          resumeParser: false,
          emailIntake: false,
          capabilityCheck: false,
          pitchDraft: false,
          actionCenterAgent: false,
        },
      };
    }

    const quota = tenantId
      ? await this.checkQuota(tenantId, config)
      : { exceeded: false };

    const active = config.configured && !quota.exceeded;
    return {
      enabled: active,
      provider: config.provider,
      allowByoKey: config.allowByoKey,
      quotaExceeded: quota.exceeded,
      features: {
        resumeParser: active,
        emailIntake: active,
        capabilityCheck: active,
        pitchDraft: active,
        actionCenterAgent: active && config.actionCenterAgentEnabled,
      },
    };
  }

  async getPlatformAiEntitlement(tenantId = 'squadpipe-agency'): Promise<ResolvedPlanEntitlement> {
    const snapshot = await this.getTenantSubscriptionSnapshot(tenantId);
    return resolveTenantPlanEntitlementPure(resolveAiConfig(), snapshot);
  }

  async getMonthlyUsageSummary(tenantId = 'squadpipe-agency'): Promise<TenantAiUsageSummary> {
    const key = (tenantId || 'squadpipe-agency').trim() || 'squadpipe-agency';
    const now = new Date();
    const monthStart = getUtcMonthStart(now);
    const resetsAt = getUtcNextMonthStart(now);
    const [{ config, entitlement, usingByoKey, aiDisabledByPlan, stored }, allPlans] =
      await Promise.all([
        this.resolveEffectiveRuntimeConfig(key),
        this.listSubscriptionPlans(false),
      ]);

    const byFeature: TenantAiUsageSummary['byFeature'] = {
      resume_parse: { credits: 0, actions: 0 },
      email_parse: { credits: 0, actions: 0 },
      capability_check: { credits: 0, actions: 0 },
      match_rank: { credits: 0, actions: 0 },
      pitch_draft: { credits: 0, actions: 0 },
      agent_prep: { credits: 0, actions: 0 },
    };

    let creditsUsed = 0;
    let planCreditsUsed = 0;
    let purchasedCreditsUsedThisMonth = 0;
    let creditHistory: AiCreditHistoryEntry[] = [];
    let purchaseHistory: AiCreditPurchaseEntry[] = [];
    let seatPurchaseHistory: SeatPurchaseEntry[] = [];
    let seatSubscription: {
      active: boolean;
      subscriptionId: string;
      seats: number;
      billingInterval: 'monthly' | 'annual';
      status: string;
      currentPeriodEnd: string | null;
      cancelAtPeriodEnd: boolean;
      scheduledSeats: number | null;
      scheduledEffectiveAt: string | null;
    } | null = null;

    try {
      const canQuerySeatEvents = typeof (prisma as any)?.paymentWebhookEvent?.findMany === 'function';
      const [grouped, recentLogs, purchases, seatEvents] = await Promise.all([
        prisma.aiUsageLog.groupBy({
          by: ['feature', 'creditSource'],
          where: {
            tenantId: key,
            createdAt: { gte: monthStart },
          },
          _count: { _all: true },
        }),
        prisma.aiUsageLog.findMany({
          where: {
            tenantId: key,
            createdAt: { gte: monthStart },
          },
          select: {
            id: true,
            feature: true,
            creditSource: true,
            userId: true,
            latencyMs: true,
            createdAt: true,
          },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          take: 100,
        }),
        prisma.aiCreditPurchase.findMany({
          where: { tenantId: key },
          orderBy: { createdAt: 'desc' },
          take: 100,
        }),
        canQuerySeatEvents
          ? (prisma as any).paymentWebhookEvent
              .findMany({
                where: {
                  tenantId: key,
                  OR: [
                    { eventType: { startsWith: 'extra_seats_addon.applied:' } },
                    { eventType: { startsWith: 'seat_grant.applied:' } },
                    { eventId: { startsWith: 'addon_refunded:' } },
                    { eventId: `active_seat_sub:${key}` },
                  ],
                },
                orderBy: { processedAt: 'desc' },
                take: 150,
              })
              .catch(() => [])
          : Promise.resolve([]),
      ]);

      for (const row of grouped) {
        const count = row._count._all || 0;
        creditsUsed += count;
        if (row.creditSource === 'purchased') {
          purchasedCreditsUsedThisMonth += count;
        } else if (row.creditSource === 'plan') {
          planCreditsUsed += count;
        }

        if (row.feature in byFeature) {
          const feat = row.feature as AiUsageFeature;
          byFeature[feat] = {
            credits: byFeature[feat].credits + count,
            actions: byFeature[feat].actions + count,
          };
        }
      }

      const actorIds = Array.from(
        new Set(recentLogs.map((r) => r.userId).filter((id): id is string => Boolean(id)))
      );
      const actors =
        actorIds.length > 0
          ? await prisma.user.findMany({
              where: { tenantId: key, id: { in: actorIds } },
              select: { id: true, fullName: true, email: true },
            })
          : [];
      const actorMap = new Map(actors.map((u) => [u.id, u]));

      creditHistory = recentLogs.map((log) => {
        const actor = log.userId ? actorMap.get(log.userId) : undefined;
        return {
          id: log.id,
          feature: log.feature,
          creditsUsed: 1,
          creditSource: log.creditSource || 'plan',
          userId: log.userId || null,
          userName: actor?.fullName || 'Workspace User',
          userEmail: actor?.email || null,
          latencyMs: log.latencyMs || 0,
          createdAt: log.createdAt.toISOString(),
        };
      });

      const refundWindowMs = 14 * 24 * 60 * 60 * 1000;
      purchaseHistory = purchases.map((p: any) => {
        const used = Math.max(0, Number(p.creditsUsed ?? 0));
        const ageMs = now.getTime() - new Date(p.createdAt).getTime();
        const refundEligible =
          p.source === 'PURCHASE' &&
          !p.refundStatus &&
          used === 0 &&
          ageMs <= refundWindowMs;
        return {
          id: p.id,
          creditsAdded: p.creditsAdded,
          creditsRemaining: Number(p.creditsRemaining ?? 0),
          creditsUsed: used,
          source: p.source,
          packCode: p.packCode ?? null,
          paymentId: p.paymentId ?? null,
          referenceId: p.referenceId,
          refundStatus: p.refundStatus ?? null,
          refundedAt: p.refundedAt ? new Date(p.refundedAt).toISOString() : null,
          refundEligible,
          notes: p.notes,
          createdAt: p.createdAt.toISOString(),
        };
      });

      const activeSeatSubRow = (Array.isArray(seatEvents) ? seatEvents : []).find(
        (ev: any) =>
          ev?.eventId === `active_seat_sub:${key}` &&
          (!entitlement.billingProvider ||
            ev?.provider === entitlement.billingProvider) &&
          typeof ev?.eventType === 'string' &&
          ev.eventType.startsWith('seat_sub_state:')
      );
      if (activeSeatSubRow) {
        try {
          const parsed = JSON.parse(
            String(activeSeatSubRow.eventType).slice('seat_sub_state:'.length)
          );
          if (parsed && parsed.subscriptionId && String(parsed.status || '').toLowerCase() !== 'canceled') {
            seatSubscription = {
              active: String(parsed.status || 'active').toLowerCase() === 'active',
              subscriptionId: String(parsed.subscriptionId),
              seats: Math.max(0, Math.floor(Number(parsed.seats) || 0)),
              billingInterval: parsed.billingInterval === 'annual' ? 'annual' : 'monthly',
              status: String(parsed.status || 'active').toLowerCase(),
              currentPeriodEnd: parsed.currentPeriodEnd ? String(parsed.currentPeriodEnd) : null,
              cancelAtPeriodEnd: Boolean(parsed.cancelAtPeriodEnd),
              scheduledSeats:
                parsed.scheduledSeats !== null && parsed.scheduledSeats !== undefined
                  ? Math.max(0, Math.floor(Number(parsed.scheduledSeats) || 0))
                  : null,
              scheduledEffectiveAt: parsed.scheduledEffectiveAt
                ? String(parsed.scheduledEffectiveAt)
                : null,
            };
          }
        } catch {
          seatSubscription = null;
        }
      }

      const refundedSeatPaymentIds = new Set<string>();
      for (const ev of Array.isArray(seatEvents) ? seatEvents : []) {
        const eid = String(ev?.eventId || '');
        if (eid.startsWith('addon_refunded:')) {
          const payId = eid.slice('addon_refunded:'.length).trim();
          if (payId) refundedSeatPaymentIds.add(payId);
        }
      }

      seatPurchaseHistory = (Array.isArray(seatEvents) ? seatEvents : [])
        .map((ev: any): SeatPurchaseEntry | null => {
          const etype = String(ev?.eventType || '');
          const eid = String(ev?.eventId || '');
          const processedAt = ev?.processedAt
            ? new Date(ev.processedAt).toISOString()
            : now.toISOString();
          if (etype.startsWith('extra_seats_addon.applied:')) {
            const seatsAdded = Math.max(
              0,
              Number.parseInt(etype.slice('extra_seats_addon.applied:'.length), 10) || 0
            );
            if (seatsAdded <= 0) return null;
            const paymentId = eid.startsWith('addon_applied:')
              ? eid.slice('addon_applied:'.length).trim()
              : eid;
            const providerLabel = String(ev?.provider || '').trim() || 'gateway';
            return {
              id: ev.id || eid,
              seatsAdded,
              source: 'PURCHASE',
              paymentId: paymentId || null,
              referenceId: paymentId ? `${providerLabel}:${paymentId}` : eid,
              provider: providerLabel,
              refundStatus: paymentId && refundedSeatPaymentIds.has(paymentId) ? 'refunded' : null,
              notes: `Extra Team Seats Add-on (+${seatsAdded} ${seatsAdded === 1 ? 'seat' : 'seats'}) (${providerLabel})`,
              createdAt: processedAt,
            };
          }
          if (etype.startsWith('seat_grant.applied:')) {
            const seatsAdded = Math.max(
              0,
              Number.parseInt(etype.slice('seat_grant.applied:'.length), 10) || 0
            );
            if (seatsAdded <= 0) return null;
            return {
              id: ev.id || eid,
              seatsAdded,
              source: 'PLATFORM_GRANT',
              paymentId: null,
              referenceId: eid,
              provider: String(ev?.provider || 'manual').trim(),
              refundStatus: null,
              notes: `Extra Team Seats Granted (+${seatsAdded} ${seatsAdded === 1 ? 'seat' : 'seats'})`,
              createdAt: processedAt,
            };
          }
          return null;
        })
        .filter((item): item is SeatPurchaseEntry => item !== null);
    } catch {
      // Graceful zero usage if table/query is unavailable
    }

    const lifetimePlanCreditsUsed = entitlement.aiCreditsOneTime
      ? await prisma.aiUsageLog
          .count({
            where: {
              tenantId: key,
              creditSource: 'plan',
            },
          })
          .catch(() => planCreditsUsed)
      : planCreditsUsed;

    const effectivePlanCreditsUsed = entitlement.aiCreditsOneTime
      ? Math.max(planCreditsUsed, lifetimePlanCreditsUsed)
      : planCreditsUsed;

    const quota = evaluateCreditQuotaPure({
      planCreditsUsed: effectivePlanCreditsUsed,
      totalCreditsUsedThisMonth: creditsUsed,
      planCreditsLimit: entitlement.monthlyPlanCredits,
      purchasedCreditsBalance: entitlement.purchasedCreditsBalance,
      usingByoKey,
      aiEnabled: entitlement.aiEnabled,
      aiCreditsOneTime: entitlement.aiCreditsOneTime,
    });

    const [policySnapshot, usageCounters] = await Promise.all([
      planEnforcementService.getPolicySnapshot(key).catch(() => null),
      planEnforcementService.getUsageCounters(key).catch(() => null),
    ]);

    const availablePlans = allPlans.filter((p) => !p.isCustom || p.code === entitlement.planCode);

    return {
      tenantId: key,
      monthStart: monthStart.toISOString(),
      resetsAt: resetsAt.toISOString(),
      aiConfigured: config.configured,
      usingByoKey,
      allowByoKey: config.allowByoKey,
      planTier: entitlement.planCode,
      plan: {
        code: entitlement.planCode,
        name: entitlement.planName,
        description: entitlement.planDescription,
        isCustom: entitlement.isCustomPlan,
        monthlyCredits: quota.planCreditsLimit,
        aiCreditsOneTime: entitlement.aiCreditsOneTime,
      },
      availablePlans,
      aiDisabledByPlan,
      creditsUsed,
      planCreditsUsed: effectivePlanCreditsUsed,
      purchasedCreditsUsedThisMonth,
      creditLimit: quota.planCreditsLimit,
      planCreditLimit: quota.planCreditsLimit,
      creditsRemaining: quota.totalCreditsRemaining,
      planCreditsRemaining: quota.planCreditsRemaining,
      purchasedCreditsRemaining: quota.purchasedCreditsRemaining,
      purchasedCreditsTotal: entitlement.purchasedCreditsTotal,
      totalCreditsRemaining: quota.totalCreditsRemaining,
      quotaExceeded: quota.exceeded,
      ...(quota.reason ? { quotaReason: quota.reason } : {}),
      byFeature,
      creditHistory,
      purchaseHistory,
      seatPurchaseHistory,
      byo: sanitizeStoredTenantAiConfig(stored),
      ...(policySnapshot && usageCounters
        ? { limits: { ...policySnapshot, usage: usageCounters } }
        : {}),
      trial: entitlement.trial,
      billing: {
        provider: entitlement.billingProvider,
        environment: entitlement.billingEnvironment,
        status: entitlement.billingStatus,
        interval: entitlement.billingInterval,
        currentPeriodEnd: entitlement.billingCurrentPeriodEnd,
        cancelAtPeriodEnd: entitlement.billingCancelAtPeriodEnd,
        purchasedExtraSeats: entitlement.purchasedExtraSeats,
        topUpsEnabled: entitlement.topUpsEnabled,
        scheduledChange: entitlement.scheduledChange,
        scheduledSeatChange:
          seatSubscription &&
          seatSubscription.scheduledSeats !== null &&
          seatSubscription.scheduledSeats !== undefined
            ? {
                targetExtraSeats: seatSubscription.scheduledSeats,
                effectiveAt:
                  seatSubscription.scheduledEffectiveAt ||
                  seatSubscription.currentPeriodEnd ||
                  new Date().toISOString(),
              }
            : entitlement.scheduledSeatChange,
        seatSubscription,
      },
    };
  }
}

export const aiUsageService = new AiUsageService();
