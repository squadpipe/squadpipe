import crypto from 'node:crypto';
import { prisma } from '../../config/prisma.config';
import {
  BILLING_CATALOG_META,
  type BillingCatalogKey,
  type PaymentEnvironmentName,
  type PaymentProviderName,
  type ResolvedPaymentConfig,
  normalizePaymentEnvironment,
  resolveCatalogItemByExternalId,
  resolvePaymentConfig,
} from '../../config/payment.config';
import { CREDIT_TOPUP_PACKS, aiUsageService } from '../ai/aiUsage.service';
import { smtpService } from '../smtp.service';
import { renderUpgradeConfirmationEmail } from '../emailTemplate.service';
import { getTenantSettings } from '../../config/smtp.config';
import { createPlanUpgradeError, planEnforcementService } from './planLimits';

export interface UpgradeConfirmationNotice {
  tenantId: string;
  previousPlanLabel: string;
  newPlanLabel: string;
  billingInterval: 'monthly' | 'annual';
  currentPeriodEnd: string | null;
  previousSubscriptionId: string;
  newSubscriptionId: string | null;
}

const UPGRADE_CHECKOUT_MAX_AGE_MS = 2 * 60 * 60 * 1000;

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type SelfServePlanCode = 'starter' | 'growth' | 'enterprise';

const SELF_SERVE_PLAN_SEATS: Record<SelfServePlanCode, { included: number }> = {
  starter: { included: 5 },
  growth: { included: 15 },
  enterprise: { included: 30 },
};

const CLEAR_CUSTOM_PLAN_OVERRIDES = {
  customPlanName: null,
  customMonthlyCredits: null,
  customMaxUsers: null,
  customMaxCandidates: null,
  customMaxStorageMb: null,
  customAllowByoKey: null,
  customActionCenterAgent: null,
  customComplianceExports: null,
  customInvoiceReference: null,
  customContractNotes: null,
  customDealAmountDisplay: null,
  customUpdatedAt: null,
} as const;

export function isCustomManualSubscriptionPure(
  sub: {
    plan?: { code?: string | null; isCustom?: boolean | null } | null;
    customPlanName?: string | null;
    billingProvider?: string | null;
    billingStatus?: string | null;
    customMaxUsers?: number | null;
    customMaxCandidates?: number | null;
    customMaxStorageMb?: number | null;
    customMonthlyCredits?: number | null;
  } | null | undefined
): boolean {
  if (!sub) return false;
  const provider = String(sub.billingProvider || '').trim().toLowerCase();
  const planCode = String(sub.plan?.code || '').trim().toLowerCase();
  const status = String(sub.billingStatus || '').trim().toLowerCase();
  if (status === 'canceled' || status === 'cancelled' || status === 'expired') {
    return false;
  }
  if (provider === 'dodopayments' || provider === 'paddle') {
    return false;
  }
  const hasCustomOverride =
    Boolean(sub.plan?.isCustom) ||
    planCode === 'custom' ||
    Boolean(String(sub.customPlanName || '').trim()) ||
    sub.customMaxUsers != null ||
    sub.customMaxCandidates != null ||
    sub.customMaxStorageMb != null ||
    sub.customMonthlyCredits != null;
  return provider === 'manual' || provider === 'custom' || hasCustomOverride;
}

export function assertCustomDealSwitchConfirmedPure(
  sub: Parameters<typeof isCustomManualSubscriptionPure>[0],
  confirmSwitchFromCustom?: boolean
): void {
  if (isCustomManualSubscriptionPure(sub) && !confirmSwitchFromCustom) {
    const err: any = new Error(
      'Your workspace currently runs on a managed Custom Plan. Confirm that you want to switch to automatic self-serve billing before starting checkout.'
    );
    err.statusCode = 409;
    err.code = 'CUSTOM_PLAN_SWITCH_CONFIRMATION_REQUIRED';
    throw err;
  }
}

export interface CreateCheckoutInput {
  kind: 'plan' | 'credits';
  planCode?: SelfServePlanCode;
  billingInterval?: 'monthly' | 'annual';
  extraSeats?: number;
  packCode?: 'credits_1000' | 'credits_5000';
  returnPath?: string;
  confirmSwitchFromCustom?: boolean;
}

export type PlanChangeKind =
  | 'new_subscription'
  | 'upgrade'
  | 'addon_seats'
  | 'downgrade'
  | 'same';

export interface ExtraSeatAddOnPreviewSummary {
  provider: Exclude<PaymentProviderName, 'none'>;
  paymentEnvironment: PaymentEnvironmentName;
  planCode: SelfServePlanCode;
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

export interface ScheduledDowngradeResult {
  scheduled: true;
  currentPlanCode: string;
  targetPlanCode: SelfServePlanCode;
  targetPlanName: string;
  targetBillingInterval: 'monthly' | 'annual';
  targetExtraSeats: number;
  effectiveAt: string;
}

export interface CheckoutPreviewSummary {
  provider: Exclude<PaymentProviderName, 'none'>;
  paymentEnvironment: PaymentEnvironmentName;
  isUpgradeFromActive: boolean;
  requiresCheckout: boolean;
  currentPlanCode: string;
  currentPlanName: string;
  currentBillingInterval: 'monthly' | 'annual';
  currentExtraSeats: number;
  currentRecurringCents: number;
  targetPlanCode: SelfServePlanCode;
  targetPlanName: string;
  targetBillingInterval: 'monthly' | 'annual';
  targetExtraSeats: number;
  targetSubtotalCents: number;
  unusedCreditCents: number;
  appliedCreditCents: number;
  estimatedDueTodayCents: number;
  currencyCode: string;
  creditSource: 'gateway_preview' | 'period_estimate' | 'none';
  currentPeriodEnd: string | null;
  proratedNewPlanChargeCents?: number;
  immediateTaxCents?: number;
  immediateTotalCents?: number;
  isDirectSubscriptionUpdate?: boolean;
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
  provider: Exclude<PaymentProviderName, 'none'>;
}

export interface BillingInvoiceDownloadResult {
  kind: 'url' | 'buffer';
  url?: string;
  filename?: string;
  contentType?: string;
  data?: Buffer;
}

export interface CheckoutSessionContextSummary {
  transactionId: string;
  catalog: string;
  planParam: string;
  extraSeats: number;
  balanceCreditCents: number;
  prevPlan: string;
  rawCents: number;
  discountAmountCents: number;
  discountPercent: number | null;
  discountCode: string;
  lockUpgradeCreditDiscount: boolean;
  quoteExpired?: boolean;
  customerAuthToken?: string | null;
}

interface AdapterCheckoutContextPayload {
  tenantId: string | null;
  customerId: string | null;
  catalog: string;
  planParam: string;
  extraSeats: number;
  balanceCreditCents: number;
  prevPlan: string;
  rawCents: number;
  discountAmountCents: number;
  discountPercent: number | null;
  discountCode: string;
  lockUpgradeCreditDiscount: boolean;
  quoteExpired?: boolean;
}

export interface NormalizedWebhookEvent {
  provider: Exclude<PaymentProviderName, 'none'>;
  eventId: string;
  eventType: string;
  action:
    | 'sync_subscription'
    | 'cancel_subscription'
    | 'past_due'
    | 'on_hold'
    | 'pause_subscription'
    | 'subscription_failed'
    | 'payment_completed'
    | 'upgrade_3ds_completed'
    | 'add_extra_seats'
    | 'refund_completed'
    | 'ignore';
  tenantId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  billingStatus: string | null;
  planCode: SelfServePlanCode | null;
  billingInterval: 'monthly' | 'annual' | null;
  extraSeats: number | null;
  planExternalId?: string | null;
  extraSeatExternalId?: string | null;
  creditsPackCode: 'credits_1000' | 'credits_5000' | null;
  creditsToAdd: number | null;
  paymentReferenceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  replaceSubscriptionId?: string | null;
  balanceAdjustmentCents?: number | null;
  itemKind?: string | null;
  addedSeats?: number | null;
  upgradeQuotedAtMs?: number | null;
  isPartialRefund?: boolean;
  hasRemoteScheduledChange?: boolean | null;
  isExplicitInPlaceUpgrade?: boolean;
}

interface ProviderCheckoutParams {
  itemKind: 'plan' | 'credits';
  catalogKey: BillingCatalogKey;
  externalId: string;
  extraSeatExternalId?: string;
  extraSeats: number;
  tenantId: string;
  customerId?: string | null;
  customerEmail: string;
  customerName: string;
  returnUrl: string;
  currencyCode?: string;
  discount?: { amountCents: number; description: string } | null;
  metadata: Record<string, string>;
}

interface ProviderPortalParams {
  customerId: string;
  subscriptionId?: string | null;
  subscriptionIds?: string[];
}

interface ProviderUpdateSeatsParams {
  subscriptionId: string;
  planExternalId?: string;
  extraSeatExternalId?: string;
  extraSeats: number;
  prorationMode?: 'prorated_immediately' | 'do_not_bill' | 'full_next_billing_period';
  onPaymentFailure?: 'prevent_change' | 'apply_change';
  clearScheduledChange?: boolean;
  nextBilledAt?: Date | null;
}

interface ProviderOneTimeUpgradeCheckoutParams {
  tenantId: string;
  customerId?: string | null;
  subscriptionId: string;
  referencePriceId: string;
  planCode: SelfServePlanCode;
  billingInterval: 'monthly' | 'annual';
  planExternalId: string;
  extraSeatExternalId?: string;
  extraSeats: number;
  prevPlanName: string;
  immediateSubtotalCents: number;
  rawChargeSubtotalCents?: number;
  unusedCreditCents?: number;
  currencyCode?: string;
  returnUrl: string;
}

interface ProviderPreviewCreditParams {
  subscriptionId: string;
  planExternalId?: string;
  extraSeatExternalId?: string;
  extraSeats: number;
  addedSeats?: number;
  fallbackAddedRecurringCents?: number;
  currentPeriodEnd?: Date | null;
  billingInterval?: 'monthly' | 'annual';
}

interface ProviderCancelParams {
  subscriptionId: string;
  immediately?: boolean;
}

interface PaymentGatewayAdapter {
  createCheckoutSession(params: ProviderCheckoutParams): Promise<{ checkoutUrl: string; sessionId: string }>;
  createPortalSession(params: ProviderPortalParams): Promise<{ portalUrl: string }>;
  updateExtraSeats(params: ProviderUpdateSeatsParams): Promise<{ checkoutUrl?: string; sessionId?: string } | void>;
  previewSubscriptionUpdate?(params: {
    subscriptionId: string;
    planExternalId: string;
    extraSeatExternalId?: string;
    extraSeats: number;
    prorationMode?: 'prorated_immediately' | 'full_next_billing_period';
  }): Promise<{
    immediateSubtotalCents: number;
    immediateTaxCents: number;
    immediateTotalCents: number;
    rawChargeSubtotalCents: number;
    unusedCreditCents: number;
    currencyCode: string;
    authoritative?: boolean;
  } | null>;
  applySubscriptionUpdate?(params: ProviderUpdateSeatsParams): Promise<NormalizedWebhookEvent | null>;
  createCustomerAuthToken?(customerId: string): Promise<string | null>;
  createOneTimeUpgradeFallbackCheckout?(
    params: ProviderOneTimeUpgradeCheckoutParams
  ): Promise<{ checkoutUrl: string; sessionId: string }>;
  previewSubscriptionCredit?(
    params: ProviderPreviewCreditParams
  ): Promise<{ unusedCreditCents: number; currencyCode: string; authoritative?: boolean } | null>;
  getActiveSubscriptionDiscount?(
    subscriptionId: string
  ): Promise<{
    discountId?: string;
    code?: string | null;
    type: string;
    amount: number;
    recur?: boolean;
  } | null>;
  refundTransaction?(params: { transactionId: string; reason?: string }): Promise<void>;
  previewExtraSeatAddOn?(
    params: ProviderPreviewCreditParams
  ): Promise<{
    immediateSubtotalCents: number;
    immediateTaxCents: number;
    immediateTotalCents: number;
    currencyCode: string;
    rawImmediateSubtotalCents?: number;
    discountAmountCents?: number;
    discountPercent?: number | null;
    discountCode?: string | null;
    recurringDiscountPercent?: number | null;
  } | null>;
  createExtraSeatAddOnCheckoutSession?(params: {
    tenantId: string;
    customerId?: string | null;
    subscriptionId: string;
    planCode?: SelfServePlanCode;
    billingInterval: 'monthly' | 'annual';
    planExternalId?: string;
    extraSeatExternalId: string;
    currentExtraSeats: number;
    targetExtraSeats: number;
    addedSeats: number;
    immediateSubtotalCents: number;
    rawImmediateSubtotalCents?: number;
    discountAmountCents?: number;
    discountPercent?: number | null;
    discountCode?: string | null;
    currencyCode?: string;
    returnUrl: string;
  }): Promise<{ checkoutUrl: string; sessionId: string }>;
  createExtraSeatSubscriptionCheckoutSession?(params: {
    tenantId: string;
    customerId?: string | null;
    billingInterval: 'monthly' | 'annual';
    extraSeatExternalId: string;
    seatCount: number;
    seatUnitCents: number;
    currencyCode?: string;
    returnUrl: string;
  }): Promise<{ checkoutUrl: string; sessionId: string }>;
  changePlanCheckoutSession?(params: {
    subscriptionId: string;
    planExternalId: string;
    extraSeatExternalId?: string;
    extraSeats: number;
    returnUrl?: string;
  }): Promise<{ checkoutUrl: string | null; sessionId: string; completedDirectly?: boolean }>;
  scheduleDowngrade?(params: {
    subscriptionId: string;
    planExternalId: string;
    extraSeatExternalId?: string;
    extraSeats: number;
    nextBilledAt?: Date | null;
  }): Promise<void>;
  cancelScheduledDowngrade?(params: {
    subscriptionId: string;
    currentPlanExternalId: string;
    currentExtraSeatExternalId?: string;
    currentExtraSeats: number;
    nextBilledAt?: Date | null;
  }): Promise<void>;
  fetchSubscriptionStatus?(subscriptionId: string): Promise<NormalizedWebhookEvent | null>;
  cancelSubscription?(params: ProviderCancelParams): Promise<NormalizedWebhookEvent | null>;
  revokeCancellation?(params: { subscriptionId: string }): Promise<NormalizedWebhookEvent | null>;
  fetchAndNormalizeTransaction?(transactionId: string): Promise<{
    completed: boolean;
    cancelled?: boolean;
    status: string;
    event: NormalizedWebhookEvent | null;
  }>;
  fetchCheckoutSessionContext?(transactionId: string): Promise<AdapterCheckoutContextPayload | null>;
  listInvoices?(params: {
    customerId?: string | null;
    subscriptionId?: string | null;
  }): Promise<BillingInvoiceRecord[]>;
  getInvoiceDownload?(params: {
    transactionId: string;
    expectedTenantId: string;
    sub: { billingCustomerId?: string | null; billingSubscriptionId?: string | null } | null;
  }): Promise<BillingInvoiceDownloadResult>;
  enrichWebhookEvent?(normalized: NormalizedWebhookEvent): Promise<NormalizedWebhookEvent>;
  verifyAndNormalizeWebhook(params: {
    rawBody: string;
    headers: Record<string, string | string[] | undefined>;
    nowSeconds?: number;
  }): NormalizedWebhookEvent;
}

const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

function readHeaderIgnoreCase(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string {
  const lowerTarget = name.toLowerCase();
  for (const [k, v] of Object.entries(headers || {})) {
    if (k.toLowerCase() === lowerTarget) {
      return Array.isArray(v) ? String(v[0] || '') : String(v || '');
    }
  }
  return '';
}

function timingSafeCompareStrings(a: string, b: string, encoding: BufferEncoding = 'utf8'): boolean {
  const bufA = Buffer.from(a, encoding);
  const bufB = Buffer.from(b, encoding);
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function parseTimestampWithinTolerance(
  rawTs: string,
  nowSeconds: number,
  toleranceSeconds: number
): { valid: boolean; reason?: string; tsNum?: number } {
  const tsNum = Number.parseInt(String(rawTs || '').trim(), 10);
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { valid: false, reason: 'Invalid webhook timestamp.' };
  }
  if (Math.abs(nowSeconds - tsNum) > toleranceSeconds) {
    return { valid: false, reason: 'Webhook timestamp outside replay tolerance window.' };
  }
  return { valid: true, tsNum };
}

/**
 * Verifies Paddle Billing `Paddle-Signature: ts=<unix>;h1=<hex>` using timing-safe HMAC-SHA256.
 */
export function verifyPaddleSignaturePure(params: {
  rawBody: string;
  signatureHeader: string;
  webhookSecret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): { valid: boolean; reason?: string } {
  const secret = String(params.webhookSecret || '').trim();
  if (!secret) {
    return { valid: false, reason: 'Paddle webhook secret is not configured.' };
  }

  const header = String(params.signatureHeader || '').trim();
  if (!header) {
    return { valid: false, reason: 'Missing Paddle-Signature header.' };
  }

  let ts = '';
  const h1Signatures: string[] = [];
  for (const part of header.split(';')) {
    const [k, v] = part.split('=').map((s) => s.trim());
    if (k === 'ts' && v) ts = v;
    if (k === 'h1' && v) h1Signatures.push(v.toLowerCase());
  }

  if (!ts || h1Signatures.length === 0) {
    return { valid: false, reason: 'Malformed Paddle-Signature header.' };
  }

  const tsCheck = parseTimestampWithinTolerance(
    ts,
    params.nowSeconds ?? Math.floor(Date.now() / 1000),
    params.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS
  );
  if (!tsCheck.valid) return { valid: false, reason: tsCheck.reason };

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${ts}:${params.rawBody}`)
    .digest('hex')
    .toLowerCase();

  const matched = h1Signatures.some((sig) => timingSafeCompareStrings(sig, expectedHex, 'hex'));
  return matched ? { valid: true } : { valid: false, reason: 'Invalid Paddle webhook signature.' };
}

/**
 * Verifies Dodo Payments Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
 * using timing-safe HMAC-SHA256 with `whsec_` base64 key decoding.
 */
export function verifyDodoSignaturePure(params: {
  rawBody: string;
  headers: Record<string, string | string[] | undefined>;
  webhookSecret: string;
  nowSeconds?: number;
  toleranceSeconds?: number;
}): { valid: boolean; reason?: string } {
  const rawSecret = String(params.webhookSecret || '').trim();
  if (!rawSecret) {
    return { valid: false, reason: 'Dodo webhook secret is not configured.' };
  }

  const webhookId = readHeaderIgnoreCase(params.headers, 'webhook-id').trim();
  const webhookTs = readHeaderIgnoreCase(params.headers, 'webhook-timestamp').trim();
  const signatureHeader = readHeaderIgnoreCase(params.headers, 'webhook-signature').trim();

  if (!webhookId || !webhookTs || !signatureHeader) {
    return { valid: false, reason: 'Missing Standard Webhooks headers.' };
  }

  const tsCheck = parseTimestampWithinTolerance(
    webhookTs,
    params.nowSeconds ?? Math.floor(Date.now() / 1000),
    params.toleranceSeconds ?? DEFAULT_WEBHOOK_TOLERANCE_SECONDS
  );
  if (!tsCheck.valid) return { valid: false, reason: tsCheck.reason };

  const keyBytes = rawSecret.startsWith('whsec_')
    ? Buffer.from(rawSecret.slice('whsec_'.length), 'base64')
    : Buffer.from(rawSecret, 'utf8');

  const expectedB64 = crypto
    .createHmac('sha256', keyBytes)
    .update(`${webhookId}.${webhookTs}.${params.rawBody}`)
    .digest('base64');

  const candidateTokens = signatureHeader.split(/\s+/).filter(Boolean);
  for (const token of candidateTokens) {
    const [version, sig] = token.split(',');
    if (version === 'v1' && sig && timingSafeCompareStrings(sig, expectedB64, 'utf8')) {
      return { valid: true };
    }
  }

  return { valid: false, reason: 'Invalid Dodo webhook signature.' };
}

async function requestProviderJson(params: {
  fetchImpl: FetchLike;
  url: string;
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  apiKey: string;
  body?: unknown;
  timeoutMs: number;
  providerLabel: string;
}): Promise<any> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const response = await params.fetchImpl(params.url, {
      method: params.method || 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      ...(params.body !== undefined ? { body: JSON.stringify(params.body) } : {}),
      signal: controller.signal,
    });

    const text = await response.text();
    let parsed: any = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { raw: text };
    }

    if (!response.ok) {
      const upstreamCode = String(parsed?.error?.code || parsed?.code || '').trim();
      const fieldErrors = Array.isArray(parsed?.error?.errors)
        ? parsed.error.errors
            .map((e: any) => `${e?.field ? `${e.field}: ` : ''}${e?.message || ''}`.trim())
            .filter(Boolean)
            .slice(0, 3)
            .join('; ')
        : '';
      const rawUpstreamMsg =
        parsed?.error?.detail ||
        parsed?.error?.message ||
        parsed?.message ||
        `${params.providerLabel} API request failed (${response.status})`;
      const safePath = (() => {
        try {
          return new URL(params.url).pathname;
        } catch {
          return params.url;
        }
      })();
      console.error(
        `[PaymentGateway] ${params.providerLabel} ${params.method || 'POST'} ${safePath} failed (${response.status}):`,
        {
          code: upstreamCode || undefined,
          detail: String(rawUpstreamMsg),
          errors: fieldErrors || undefined,
        }
      );

      let clientMessage = String(rawUpstreamMsg);
      if (upstreamCode === 'transaction_default_checkout_url_not_set') {
        clientMessage =
          'Paddle Default Payment Link is not set yet. Set an approved Default Payment Link under Paddle Checkout Settings.';
      } else if (upstreamCode === 'transaction_checkout_url_domain_is_not_approved') {
        clientMessage =
          'Your checkout domain is not approved in Paddle yet. Approve it under Paddle Checkout > Website approval.';
      } else if (response.status === 401 || response.status === 403) {
        clientMessage =
          `${params.providerLabel} rejected the API credentials or permissions (${response.status}). Check your server API key and sandbox/production setting.`;
      } else if (fieldErrors && !clientMessage.includes(fieldErrors)) {
        clientMessage = `${clientMessage} (${fieldErrors})`;
      }

      const err: any = new Error(clientMessage);
      err.upstreamStatus = response.status;
      err.upstreamCode = upstreamCode;
      // Avoid raw 502 so reverse proxies/CDNs (e.g. Cloudflare) pass the JSON message cleanly to the browser
      err.statusCode = response.status === 401 || response.status === 403 || response.status >= 500 ? 503 : 400;
      throw err;
    }

    return parsed;
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error(`${params.providerLabel} gateway timed out.`);
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function parseOptionalInt(val: unknown): number | null {
  if (val === undefined || val === null || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : null;
}

async function requestProviderBinary(params: {
  fetchImpl: FetchLike;
  url: string;
  apiKey: string;
  timeoutMs: number;
  providerLabel: string;
}): Promise<{ buffer: Buffer; contentType: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs);
  try {
    const response = await params.fetchImpl(params.url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        Accept: 'application/pdf, application/octet-stream',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      const err: any = new Error(
        `${params.providerLabel} invoice download failed (${response.status}).`
      );
      err.statusCode = response.status === 404 ? 404 : 503;
      throw err;
    }
    const contentType = response.headers?.get?.('content-type') || 'application/pdf';
    const arrBuf = await response.arrayBuffer();
    return {
      buffer: Buffer.from(arrBuf),
      contentType,
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      const timeoutErr: any = new Error(`${params.providerLabel} gateway timed out.`);
      timeoutErr.statusCode = 504;
      throw timeoutErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function isInvoiceOwnedByTenant(
  meta: {
    tenantId?: string | null;
    customerId?: string | null;
    subscriptionId?: string | null;
  },
  expectedTenantId: string,
  sub: { billingCustomerId?: string | null; billingSubscriptionId?: string | null } | null | undefined
): boolean {
  if (meta.tenantId) {
    return meta.tenantId === expectedTenantId;
  }
  return Boolean(
    (sub?.billingCustomerId && meta.customerId === sub.billingCustomerId) ||
      (sub?.billingSubscriptionId && meta.subscriptionId === sub.billingSubscriptionId)
  );
}

function parseOptionalDate(val: unknown): Date | null {
  if (!val) return null;
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d;
}

function resolveSelfServeRecurringCents(params: {
  planCode: string | null | undefined;
  billingInterval: 'monthly' | 'annual';
  extraSeats: number;
}): number {
  const cleanPlan = resolveMetadataPlanCode(params.planCode);
  if (!cleanPlan) return 0;
  const planKey: BillingCatalogKey = `${cleanPlan}_${params.billingInterval}`;
  const seatKey: BillingCatalogKey =
    params.billingInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
  const baseCents = BILLING_CATALOG_META[planKey]?.priceCents ?? 0;
  const seatCents = BILLING_CATALOG_META[seatKey]?.priceCents ?? 3500;
  return baseCents + Math.max(0, params.extraSeats) * seatCents;
}

const PLAN_TIER_RANK: Record<string, number> = {
  free: 0,
  starter: 1,
  growth: 2,
  enterprise: 3,
  custom: 4,
};

const SELF_SERVE_PLAN_LABELS: Record<SelfServePlanCode, string> = {
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
};

function formatGatewayInvoiceDescription(params: {
  itemKind?: string | null;
  planCode?: SelfServePlanCode | null;
  billingInterval?: 'monthly' | 'annual' | null;
  creditsPackCode?: 'credits_1000' | 'credits_5000' | null;
  creditsToAdd?: number | null;
  extraSeats?: number | null;
  addedSeats?: number | null;
  fallbackLabel?: string | null;
}): string {
  if (params.creditsPackCode && BILLING_CATALOG_META[params.creditsPackCode]) {
    return BILLING_CATALOG_META[params.creditsPackCode].label;
  }
  if (params.creditsToAdd && params.creditsToAdd > 0) {
    return `${params.creditsToAdd.toLocaleString()} SquadAI Credits`;
  }
  if (params.itemKind === 'extra_seats_addon') {
    const count = params.addedSeats ?? params.extraSeats ?? 1;
    const planLabel = params.planCode ? `${SELF_SERVE_PLAN_LABELS[params.planCode]} ` : '';
    return `${planLabel}Extra Seats (+${count} ${count === 1 ? 'seat' : 'seats'})`;
  }
  if (params.planCode && SELF_SERVE_PLAN_LABELS[params.planCode]) {
    const intervalLabel = params.billingInterval === 'annual' ? 'Annual' : 'Monthly';
    const seatSuffix =
      params.extraSeats && params.extraSeats > 0
        ? ` + ${params.extraSeats} extra ${params.extraSeats === 1 ? 'seat' : 'seats'}`
        : '';
    return `SquadPipe ${SELF_SERVE_PLAN_LABELS[params.planCode]} (${intervalLabel})${seatSuffix}`;
  }
  const cleanFallback = String(params.fallbackLabel || '').trim();
  return cleanFallback || 'SquadPipe Billing Payment';
}

/**
 * Classifies a workspace billing change into new subscription, upgrade (checkout + balance credit),
 * same-plan extra seat add-on (no base-plan/balance adjustment), or deferred downgrade.
 */
export function classifyPlanChangePure(params: {
  isActivePaid: boolean;
  currentPlanCode: string;
  currentInterval: 'monthly' | 'annual';
  currentExtraSeats: number;
  targetPlanCode: SelfServePlanCode;
  targetInterval: 'monthly' | 'annual';
  targetExtraSeats: number;
}): PlanChangeKind {
  if (!params.isActivePaid) {
    return 'new_subscription';
  }
  // Moving Monthly -> Annual commits to a full annual term immediately (never a downgrade, even across tiers)
  if (params.currentInterval === 'monthly' && params.targetInterval === 'annual') {
    return 'upgrade';
  }
  // Moving Annual -> Monthly is deferred until the current annual term ends
  if (params.currentInterval === 'annual' && params.targetInterval === 'monthly') {
    return 'downgrade';
  }
  const currentRank = PLAN_TIER_RANK[String(params.currentPlanCode || 'free').toLowerCase()] ?? 0;
  const targetRank = PLAN_TIER_RANK[params.targetPlanCode] ?? 0;
  if (targetRank > currentRank) return 'upgrade';
  if (targetRank < currentRank) return 'downgrade';
  if (params.targetExtraSeats > params.currentExtraSeats) return 'addon_seats';
  if (params.targetExtraSeats < params.currentExtraSeats) return 'downgrade';
  return 'same';
}

function computeRemainingPeriodCreditCents(params: {
  recurringCents: number;
  currentPeriodEnd: Date | null | undefined;
  billingInterval: 'monthly' | 'annual';
  nowMs?: number;
}): number {
  if (params.recurringCents <= 0 || !params.currentPeriodEnd) return 0;
  const now = params.nowMs ?? Date.now();
  const remainingMs = params.currentPeriodEnd.getTime() - now;
  if (remainingMs <= 0) return 0;
  const cycleMs = (params.billingInterval === 'annual' ? 365 : 30) * 24 * 60 * 60 * 1000;
  const fraction = Math.min(1, Math.max(0, remainingMs / cycleMs));
  return Math.round(params.recurringCents * fraction);
}

function resolveMetadataPlanCode(raw?: string | null): SelfServePlanCode | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'starter') return 'starter';
  if (clean === 'growth') return 'growth';
  if (clean === 'enterprise') return 'enterprise';
  return null;
}

function resolveMetadataInterval(raw?: string | null): 'monthly' | 'annual' | null {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'annual' || clean === 'year' || clean === 'yearly') return 'annual';
  if (clean === 'monthly' || clean === 'month') return 'monthly';
  return null;
}

function resolveMetadataCreditPack(raw?: string | null): {
  code: 'credits_1000' | 'credits_5000';
  credits: number;
} | null {
  const clean = String(raw || '').trim().toLowerCase();
  const pack = CREDIT_TOPUP_PACKS.find((p) => p.code === clean);
  return pack ? { code: pack.code, credits: pack.credits } : null;
}

function isPaddlePaymentOr3dsError(err: any): boolean {
  const code = String(err?.upstreamCode || err?.code || '').trim().toLowerCase();
  const msg = String(err?.message || '').toLowerCase();
  const status = Number(err?.upstreamStatus || err?.statusCode || 0);
  if (
    code.includes('payment') ||
    code.includes('3ds') ||
    code.includes('sca') ||
    code.includes('auth') ||
    code.includes('declin') ||
    code === 'transaction_payment_failed' ||
    code === 'subscription_update_payment_failed' ||
    code === 'subscription_outstanding_transaction'
  ) {
    return true;
  }
  if (status >= 400 && status < 500) {
    return /payment|card|declin|insufficient|3d.?s|sca|otp|mandate|authenticat|charge|fund/i.test(msg);
  }
  return false;
}

class PaddleBillingAdapter implements PaymentGatewayAdapter {
  constructor(
    private readonly config: ResolvedPaymentConfig,
    private readonly fetchImpl: FetchLike
  ) {}

  async createCheckoutSession(params: ProviderCheckoutParams) {
    const items: Array<{ price_id: string; quantity: number }> = [
      { price_id: params.externalId, quantity: 1 },
    ];
    if (params.extraSeats > 0 && params.extraSeatExternalId) {
      items.push({ price_id: params.extraSeatExternalId, quantity: params.extraSeats });
    }

    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items,
        collection_mode: 'automatic',
        ...(params.customerId ? { customer_id: params.customerId } : {}),
        ...(params.discount && params.discount.amountCents > 0
          ? {
              currency_code: params.currencyCode || 'USD',
              discount: {
                description: params.discount.description.slice(0, 500),
                type: 'flat',
                amount: String(params.discount.amountCents),
                recur: false,
              },
            }
          : {}),
        custom_data: params.metadata,
      },
    });

    const checkoutUrl = String(res?.data?.checkout?.url || '').trim();
    const sessionId = String(res?.data?.id || '').trim();
    if (!checkoutUrl && !sessionId) {
      console.error('[PaymentGateway] Paddle transaction response missing both checkout.url and id:', res);
      const err: any = new Error(
        'Paddle transaction created without a checkout session. Ensure your Default Payment Link is set in Paddle Checkout Settings.'
      );
      err.statusCode = 400;
      throw err;
    }
    if (!checkoutUrl && !this.config.clientToken) {
      console.error('[PaymentGateway] Paddle transaction created without checkout.url or clientToken:', { sessionId });
      const err: any = new Error(
        'Paddle transaction created without a hosted checkout URL. Set your Default Payment Link and Client Token in Paddle settings.'
      );
      err.statusCode = 400;
      throw err;
    }

    return { checkoutUrl: checkoutUrl || params.returnUrl, sessionId };
  }

  async createPortalSession(params: ProviderPortalParams) {
    const subscriptionIds = Array.from(
      new Set(
        [...(params.subscriptionIds || []), params.subscriptionId].filter(
          (id): id is string => Boolean(id && String(id).trim())
        )
      )
    );
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/customers/${encodeURIComponent(params.customerId)}/portal-sessions`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: subscriptionIds.length > 0 ? { subscription_ids: subscriptionIds } : {},
    });

    const portalUrl = String(res?.data?.urls?.general?.overview || '').trim();
    if (!portalUrl) {
      console.error('[PaymentGateway] Paddle portal response missing portalUrl:', res);
      const err: any = new Error('Paddle did not return a customer portal URL.');
      err.statusCode = 400;
      throw err;
    }
    return { portalUrl };
  }

  private buildSubscriptionItems(params: {
    planExternalId?: string;
    extraSeatExternalId?: string;
    extraSeats: number;
  }): Array<{ price_id: string; quantity: number }> {
    const items: Array<{ price_id: string; quantity: number }> = [];
    if (params.planExternalId) {
      items.push({ price_id: params.planExternalId, quantity: 1 });
    }
    if (params.extraSeats > 0 && params.extraSeatExternalId) {
      items.push({ price_id: params.extraSeatExternalId, quantity: params.extraSeats });
    }
    return items;
  }

  async updateExtraSeats(params: ProviderUpdateSeatsParams) {
    await this.applySubscriptionUpdate(params);
  }

  async applySubscriptionUpdate(params: ProviderUpdateSeatsParams): Promise<NormalizedWebhookEvent | null> {
    const items = this.buildSubscriptionItems(params);
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items,
        proration_billing_mode: params.prorationMode || 'prorated_immediately',
        ...(params.onPaymentFailure ? { on_payment_failure: params.onPaymentFailure } : {}),
        ...(params.clearScheduledChange ? { scheduled_change: null } : {}),
        ...(params.nextBilledAt ? { next_billed_at: params.nextBilledAt.toISOString() } : {}),
      },
    });
    const data = res?.data;
    if (!data?.id) return null;
    return this.normalizePaddleTransactionData({
      eventType: 'subscription.updated',
      eventId: `update_sub_${data.id}_${Date.now()}`,
      data,
    });
  }

  async previewSubscriptionUpdate(params: {
    subscriptionId: string;
    planExternalId: string;
    extraSeatExternalId?: string;
    extraSeats: number;
    prorationMode?: 'prorated_immediately' | 'full_next_billing_period';
  }) {
    const items = this.buildSubscriptionItems(params);
    if (items.length === 0) return null;
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/preview`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items,
        proration_billing_mode: params.prorationMode || 'prorated_immediately',
      },
    });

    const summary = res?.data?.update_summary;
    const immediateTxn = res?.data?.immediate_transaction;
    const immediateTotals = immediateTxn?.details?.totals;
    if (!summary && !immediateTotals) return null;

    const lineItems = Array.isArray(immediateTxn?.details?.line_items)
      ? immediateTxn.details.line_items
      : [];
    let positiveLineSubtotalsCents = 0;
    let negativeLineSubtotalsCents = 0;
    for (const li of lineItems) {
      const liSub = Number(li?.totals?.subtotal ?? li?.unit_totals?.subtotal ?? NaN);
      if (!Number.isFinite(liSub)) continue;
      if (liSub > 0) positiveLineSubtotalsCents += Math.round(liSub);
      else if (liSub < 0) negativeLineSubtotalsCents += Math.round(Math.abs(liSub));
    }

    const resultAction = String(summary?.result?.action || '').trim().toLowerCase();
    const resultAmt = Math.max(0, parseOptionalInt(summary?.result?.amount) ?? 0);
    const creditObj = summary?.credit;
    const summaryCreditCents = Math.max(0, parseOptionalInt(creditObj?.amount) ?? 0);
    const chargeAmt = Math.max(0, parseOptionalInt(summary?.charge?.amount) ?? 0);

    const grandTotalCents = parseOptionalInt(immediateTotals?.grand_total);
    const grandTotalTaxCents = parseOptionalInt(immediateTotals?.grand_total_tax);
    const rawTaxCents = Math.max(0, parseOptionalInt(immediateTotals?.tax) ?? 0);
    const totalsCreditCents = Math.max(0, parseOptionalInt(immediateTotals?.credit) ?? 0);
    const totalsSubtotal = Math.max(
      0,
      (parseOptionalInt(immediateTotals?.subtotal) ?? 0) -
        Math.max(0, parseOptionalInt(immediateTotals?.discount) ?? 0)
    );

    const immediateSubtotalCents =
      resultAction === 'credit'
        ? 0
        : grandTotalCents !== null && grandTotalTaxCents !== null
          ? Math.max(0, grandTotalCents - grandTotalTaxCents)
          : summary?.result
            ? resultAmt
            : totalsSubtotal;
    const immediateTaxCents =
      resultAction === 'credit'
        ? 0
        : grandTotalTaxCents ?? rawTaxCents;
    const lineDerivedCreditCents =
      negativeLineSubtotalsCents > 0
        ? negativeLineSubtotalsCents
        : positiveLineSubtotalsCents > immediateSubtotalCents
          ? positiveLineSubtotalsCents - immediateSubtotalCents
          : totalsCreditCents > 0 &&
              grandTotalCents !== null &&
              grandTotalTaxCents !== null &&
              totalsSubtotal > immediateSubtotalCents
            ? totalsSubtotal - immediateSubtotalCents
            : 0;
    const unusedCreditCents = Math.max(summaryCreditCents, lineDerivedCreditCents);
    const rawChargeSubtotalCents =
      resultAction === 'credit'
        ? 0
        : Math.max(
            positiveLineSubtotalsCents,
            chargeAmt,
            immediateSubtotalCents + unusedCreditCents
          );
    const immediateTotalCents =
      resultAction === 'credit'
        ? 0
        : grandTotalCents !== null
          ? grandTotalCents
          : immediateSubtotalCents > 0 || !immediateTotals
            ? immediateSubtotalCents + immediateTaxCents
            : Math.max(
                0,
                parseOptionalInt(immediateTotals?.total) ?? immediateSubtotalCents + immediateTaxCents
              );

    const currencyCode = String(
      creditObj?.currency_code ||
        summary?.result?.currency_code ||
        immediateTotals?.currency_code ||
        res?.data?.currency_code ||
        'USD'
    )
      .trim()
      .toUpperCase();

    return {
      immediateSubtotalCents,
      immediateTaxCents,
      immediateTotalCents,
      rawChargeSubtotalCents,
      unusedCreditCents,
      currencyCode: currencyCode || 'USD',
      authoritative: true,
    };
  }

  async createCustomerAuthToken(customerId: string): Promise<string | null> {
    const cleanId = String(customerId || '').trim();
    if (!cleanId || !this.config.apiKey) return null;
    try {
      const res = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/customers/${encodeURIComponent(cleanId)}/auth-token`,
        method: 'POST',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Paddle',
        body: {},
      });
      const token = String(res?.data?.customer_auth_token || '').trim();
      return token || null;
    } catch {
      return null;
    }
  }

  private async resolveSubscriptionDiscountContext(subscriptionId: string): Promise<{
    discountId: string;
    code: string | null;
    type: string;
    amount: number;
    recur: boolean;
    currentPeriodEnd: Date | null;
  } | null> {
    try {
      const subRes = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`,
        method: 'GET',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Paddle',
      });
      const subData = subRes?.data;
      const subDiscount = subData?.discount;
      if (!subDiscount?.id) {
        return null;
      }

      const nowMs = Date.now();
      const startsAt = parseOptionalDate(subDiscount.starts_at);
      const endsAt = parseOptionalDate(subDiscount.ends_at);
      if ((startsAt && startsAt.getTime() > nowMs) || (endsAt && endsAt.getTime() <= nowMs)) {
        return null;
      }

      const discountId = String(subDiscount.id).trim();
      const discountRes = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/discounts/${encodeURIComponent(discountId)}`,
        method: 'GET',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Paddle',
      }).catch(() => null);

      const dData = discountRes?.data || subDiscount;
      const type = String(dData?.type || '').trim().toLowerCase();
      const parsedAmount = Number(dData?.amount);
      return {
        discountId,
        code: dData?.code ? String(dData.code).trim() : null,
        type,
        amount: Number.isFinite(parsedAmount) ? parsedAmount : 0,
        recur: Boolean(dData?.recur),
        currentPeriodEnd: parseOptionalDate(subData?.current_billing_period?.ends_at),
      };
    } catch {
      return null;
    }
  }

  async previewExtraSeatAddOn(params: ProviderPreviewCreditParams) {
    const items: Array<{ price_id: string; quantity: number }> = [];
    if (params.planExternalId) {
      items.push({ price_id: params.planExternalId, quantity: 1 });
    }
    if (params.extraSeats > 0 && params.extraSeatExternalId) {
      items.push({ price_id: params.extraSeatExternalId, quantity: params.extraSeats });
    }

    const discountCtxPromise = this.resolveSubscriptionDiscountContext(params.subscriptionId);
    let previewRes: any = null;
    let previewErr: any = null;
    try {
      previewRes = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/preview`,
        method: 'PATCH',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Paddle',
        body: {
          items,
          proration_billing_mode: 'prorated_immediately',
        },
      });
    } catch (err: any) {
      previewErr = err;
    }

    const discountCtx = await discountCtxPromise;

    if (previewErr) {
      // If a subscription-level percentage discount restricts adding items in preview, apply the active percentage cleanly
      if (discountCtx && discountCtx.type === 'percentage' && discountCtx.amount > 0) {
        const fallbackRaw = Math.max(
          0,
          computeRemainingPeriodCreditCents({
            recurringCents: params.fallbackAddedRecurringCents ?? 0,
            currentPeriodEnd: discountCtx.currentPeriodEnd || params.currentPeriodEnd || null,
            billingInterval: params.billingInterval || 'monthly',
          }) || (params.fallbackAddedRecurringCents ?? 0)
        );
        const pct = Math.min(100, discountCtx.amount);
        const discountAmountCents = Math.round((fallbackRaw * pct) / 100);
        const netCents = Math.max(0, fallbackRaw - discountAmountCents);
        return {
          immediateSubtotalCents: netCents,
          immediateTaxCents: 0,
          immediateTotalCents: netCents,
          currencyCode: 'USD',
          rawImmediateSubtotalCents: fallbackRaw,
          discountAmountCents,
          discountPercent: pct,
          discountCode: discountCtx.code,
          recurringDiscountPercent: discountCtx.recur ? pct : null,
        };
      }
      throw previewErr;
    }

    const immediateTotals = previewRes?.data?.immediate_transaction?.details?.totals;
    const summaryResult = previewRes?.data?.update_summary?.result;

    let rawSubtotalCents = 0;
    let immediateSubtotalCents = 0;
    let immediateTaxCents = 0;
    let immediateTotalCents = 0;
    let discountAmountCents = 0;
    let currencyCode = 'USD';

    if (immediateTotals) {
      const grandTotalCents = parseOptionalInt(immediateTotals.grand_total);
      const grandTotalTaxCents = parseOptionalInt(immediateTotals.grand_total_tax);
      const rawTaxCents = Math.max(0, parseOptionalInt(immediateTotals.tax) ?? 0);
      const totalsCreditCents = Math.max(0, parseOptionalInt(immediateTotals.credit) ?? 0);
      const totalsSubtotal = Math.max(0, parseOptionalInt(immediateTotals.subtotal) ?? 0);
      discountAmountCents = Math.max(0, parseOptionalInt(immediateTotals.discount) ?? 0);

      if (grandTotalCents !== null && grandTotalTaxCents !== null) {
        immediateTaxCents = grandTotalTaxCents;
        immediateTotalCents = grandTotalCents;
        immediateSubtotalCents = Math.max(0, grandTotalCents - grandTotalTaxCents);
        rawSubtotalCents = Math.max(totalsSubtotal, immediateSubtotalCents + discountAmountCents);
      } else {
        rawSubtotalCents = totalsSubtotal;
        const netBeforeCredit = Math.max(0, rawSubtotalCents - discountAmountCents);
        immediateTaxCents = rawTaxCents;
        immediateSubtotalCents =
          totalsCreditCents > 0 && grandTotalCents !== null
            ? Math.max(0, grandTotalCents - rawTaxCents)
            : netBeforeCredit;
        immediateTotalCents = Math.max(
          0,
          parseOptionalInt(immediateTotals.total) ?? immediateSubtotalCents + immediateTaxCents
        );
      }
      currencyCode = String(
        immediateTotals.currency_code ||
          previewRes?.data?.immediate_transaction?.currency_code ||
          previewRes?.data?.currency_code ||
          'USD'
      )
        .trim()
        .toUpperCase();
    } else if (summaryResult) {
      // Zero-amount prorations (e.g. 100% discount code) omit immediate_transaction and return update_summary.result.amount = "0"
      const resultAction = String(summaryResult.action || '').trim().toLowerCase();
      const resultAmt = Math.max(0, parseOptionalInt(summaryResult.amount) ?? 0);
      const chargeAmt = Math.max(
        resultAmt,
        parseOptionalInt(previewRes?.data?.update_summary?.charge?.amount) ?? resultAmt
      );
      immediateSubtotalCents = resultAction === 'credit' ? 0 : resultAmt;
      rawSubtotalCents = Math.max(immediateSubtotalCents, chargeAmt);
      discountAmountCents = Math.max(0, rawSubtotalCents - immediateSubtotalCents);
      immediateTaxCents = 0;
      immediateTotalCents = immediateSubtotalCents;
      currencyCode = String(
        summaryResult.currency_code || previewRes?.data?.currency_code || 'USD'
      )
        .trim()
        .toUpperCase();
    } else {
      return null;
    }

    let discountPercent: number | null = null;
    let recurringDiscountPercent: number | null = null;
    if (discountCtx?.type === 'percentage' && discountCtx.amount > 0) {
      const pct = Math.min(100, discountCtx.amount);
      discountPercent = pct;
      if (discountCtx.recur) {
        recurringDiscountPercent = pct;
      }
      if (discountAmountCents === 0 && immediateSubtotalCents > 0) {
        const extraDiscount = Math.round((immediateSubtotalCents * pct) / 100);
        rawSubtotalCents = immediateSubtotalCents;
        discountAmountCents = extraDiscount;
        immediateSubtotalCents = Math.max(0, rawSubtotalCents - extraDiscount);
        immediateTaxCents =
          immediateSubtotalCents === 0
            ? 0
            : Math.round((immediateTaxCents * immediateSubtotalCents) / Math.max(1, rawSubtotalCents));
        immediateTotalCents = immediateSubtotalCents + immediateTaxCents;
      }
    }

    return {
      immediateSubtotalCents,
      immediateTaxCents,
      immediateTotalCents,
      currencyCode: currencyCode || 'USD',
      ...(rawSubtotalCents > immediateSubtotalCents
        ? { rawImmediateSubtotalCents: rawSubtotalCents }
        : {}),
      ...(discountAmountCents > 0 ? { discountAmountCents } : {}),
      ...(discountPercent ? { discountPercent } : {}),
      ...(discountCtx?.code ? { discountCode: discountCtx.code } : {}),
      ...(recurringDiscountPercent ? { recurringDiscountPercent } : {}),
    };
  }

  private async createOneTimeCustomCheckoutTransaction(params: {
    referencePriceId: string;
    productMissingMessage: string;
    itemName: string;
    itemDescription: string;
    unitPriceCents: number;
    currencyCode?: string;
    customerId?: string | null;
    customData: Record<string, string>;
    returnUrl: string;
    missingSessionMessage: string;
  }): Promise<{ checkoutUrl: string; sessionId: string }> {
    const priceRes = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/prices/${encodeURIComponent(params.referencePriceId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
    });
    const productId = String(priceRes?.data?.product_id || '').trim();
    if (!productId) {
      const err: any = new Error(params.productMissingMessage);
      err.statusCode = 400;
      throw err;
    }

    const amountStr = String(Math.max(0, Math.round(params.unitPriceCents)));
    const txRes = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items: [
          {
            quantity: 1,
            price: {
              product_id: productId,
              name: params.itemName,
              description: params.itemDescription,
              billing_cycle: null,
              tax_mode: 'external',
              unit_price: {
                amount: amountStr,
                currency_code: params.currencyCode || 'USD',
              },
            },
          },
        ],
        collection_mode: 'automatic',
        ...(params.customerId ? { customer_id: params.customerId } : {}),
        custom_data: params.customData,
      },
    });

    const checkoutUrl = String(txRes?.data?.checkout?.url || '').trim();
    const sessionId = String(txRes?.data?.id || '').trim();
    if (!sessionId) {
      const err: any = new Error(params.missingSessionMessage);
      err.statusCode = 400;
      throw err;
    }

    return { checkoutUrl: checkoutUrl || params.returnUrl, sessionId };
  }

  async createOneTimeUpgradeFallbackCheckout(
    params: ProviderOneTimeUpgradeCheckoutParams
  ): Promise<{ checkoutUrl: string; sessionId: string }> {
    const intervalLabel = params.billingInterval === 'annual' ? 'Annual' : 'Monthly';
    const planLabel = SELF_SERVE_PLAN_LABELS[params.planCode];
    const seatSuffix =
      params.extraSeats > 0
        ? ` + ${params.extraSeats} extra ${params.extraSeats === 1 ? 'seat' : 'seats'}`
        : '';
    return this.createOneTimeCustomCheckoutTransaction({
      referencePriceId: params.referencePriceId,
      productMissingMessage: 'Unable to resolve Paddle Plan product ID for upgrade verification checkout.',
      itemName: `Prorated Upgrade to ${planLabel} (${intervalLabel})${seatSuffix}`,
      itemDescription: `One-time prorated difference from ${params.prevPlanName} on existing subscription`,
      unitPriceCents: params.immediateSubtotalCents,
      currencyCode: params.currencyCode || 'USD',
      customerId: params.customerId,
      returnUrl: params.returnUrl,
      missingSessionMessage: 'Paddle did not return an upgrade verification checkout transaction ID.',
      customData: {
        workspace_id: params.tenantId,
        tenantId: params.tenantId,
        itemKind: 'subscription_upgrade_3ds',
        subscriptionId: params.subscriptionId,
        planCode: params.planCode,
        billingInterval: params.billingInterval,
        catalogKey: `${params.planCode}_${params.billingInterval}`,
        planExternalId: params.planExternalId,
        ...(params.extraSeatExternalId ? { extraSeatExternalId: params.extraSeatExternalId } : {}),
        extraSeats: String(Math.max(0, params.extraSeats)),
        prevPlanName: params.prevPlanName,
        ...(params.unusedCreditCents && params.unusedCreditCents > 0
          ? { balanceAdjustmentCents: String(Math.round(params.unusedCreditCents)) }
          : {}),
        ...(params.rawChargeSubtotalCents && params.rawChargeSubtotalCents > 0
          ? { rawCents: String(Math.round(params.rawChargeSubtotalCents)) }
          : {}),
        upgradeQuotedAt: String(Date.now()),
      },
    });
  }

  async createExtraSeatAddOnCheckoutSession(params: {
    tenantId: string;
    customerId?: string | null;
    subscriptionId: string;
    planCode?: SelfServePlanCode;
    billingInterval: 'monthly' | 'annual';
    planExternalId?: string;
    extraSeatExternalId: string;
    currentExtraSeats: number;
    targetExtraSeats: number;
    addedSeats: number;
    immediateSubtotalCents: number;
    rawImmediateSubtotalCents?: number;
    discountAmountCents?: number;
    discountPercent?: number | null;
    discountCode?: string | null;
    currencyCode?: string;
    returnUrl: string;
  }): Promise<{ checkoutUrl: string; sessionId: string }> {
    const planDescriptionLabel =
      params.planCode && params.planCode in SELF_SERVE_PLAN_LABELS
        ? `${SELF_SERVE_PLAN_LABELS[params.planCode]} (${params.billingInterval})`
        : `Extra Team Seats (${params.billingInterval})`;
    return this.createOneTimeCustomCheckoutTransaction({
      referencePriceId: params.extraSeatExternalId,
      productMissingMessage: 'Unable to resolve Paddle Extra Seat product ID for checkout.',
      itemName: `Extra Team Seat Add-On (+${params.addedSeats} ${params.addedSeats === 1 ? 'seat' : 'seats'})`,
      itemDescription: `Prorated seats for ${planDescriptionLabel}`,
      unitPriceCents: params.immediateSubtotalCents,
      currencyCode: params.currencyCode || 'USD',
      customerId: params.customerId,
      returnUrl: params.returnUrl,
      missingSessionMessage: 'Paddle did not return an add-on checkout transaction ID.',
      customData: {
        workspace_id: params.tenantId,
        tenantId: params.tenantId,
        itemKind: 'extra_seats_addon',
        subscriptionId: params.subscriptionId,
        ...(params.planCode ? { planCode: params.planCode } : {}),
        billingInterval: params.billingInterval,
        ...(params.planExternalId ? { planExternalId: params.planExternalId } : {}),
        extraSeatExternalId: params.extraSeatExternalId,
        currentExtraSeats: String(params.currentExtraSeats),
        targetExtraSeats: String(params.targetExtraSeats),
        extraSeats: String(params.targetExtraSeats),
        addedSeats: String(params.addedSeats),
        ...(params.rawImmediateSubtotalCents && params.rawImmediateSubtotalCents > 0
          ? { rawCents: String(params.rawImmediateSubtotalCents) }
          : {}),
        ...(params.discountAmountCents && params.discountAmountCents > 0
          ? { discountAmountCents: String(params.discountAmountCents) }
          : {}),
        ...(params.discountPercent && params.discountPercent > 0
          ? { discountPercent: String(params.discountPercent) }
          : {}),
        ...(params.discountCode ? { discountCode: String(params.discountCode).trim() } : {}),
      },
    });
  }

  /**
   * Starts a standalone recurring Extra Team Seats subscription on Paddle completely
   * decoupled from the customer's Starter / Growth / Enterprise plan subscription.
   */
  async createExtraSeatSubscriptionCheckoutSession(params: {
    tenantId: string;
    customerId?: string | null;
    billingInterval: 'monthly' | 'annual';
    extraSeatExternalId: string;
    seatCount: number;
    seatUnitCents: number;
    currencyCode?: string;
    returnUrl: string;
  }): Promise<{ checkoutUrl: string; sessionId: string }> {
    const cleanSeats = Math.max(1, Math.floor(params.seatCount));
    const txRes = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items: [
          {
            price_id: params.extraSeatExternalId,
            quantity: cleanSeats,
          },
        ],
        collection_mode: 'automatic',
        ...(params.customerId ? { customer_id: params.customerId } : {}),
        custom_data: {
          workspace_id: params.tenantId,
          tenantId: params.tenantId,
          itemKind: 'extra_seats_subscription',
          billingInterval: params.billingInterval,
          extraSeatExternalId: params.extraSeatExternalId,
          seatCount: String(cleanSeats),
          addedSeats: String(cleanSeats),
          extraSeats: String(cleanSeats),
          seatUnitCents: String(params.seatUnitCents),
        },
      },
    });

    const checkoutUrl = String(txRes?.data?.checkout?.url || '').trim();
    const sessionId = String(txRes?.data?.id || '').trim();
    if (!checkoutUrl && !sessionId) {
      const err: any = new Error('Paddle did not return a separate Extra Seats checkout transaction.');
      err.statusCode = 400;
      throw err;
    }

    return { checkoutUrl: checkoutUrl || params.returnUrl, sessionId };
  }

  async getActiveSubscriptionDiscount(subscriptionId: string) {
    return this.resolveSubscriptionDiscountContext(subscriptionId);
  }

  async previewSubscriptionCredit(params: ProviderPreviewCreditParams) {
    if (!params.planExternalId) {
      return null;
    }
    const items: Array<{ price_id: string; quantity: number }> = [
      { price_id: params.planExternalId, quantity: 1 },
    ];

    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/preview`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items,
        proration_billing_mode: 'prorated_immediately',
      },
    });

    const summary = res?.data?.update_summary;
    const creditObj = summary?.credit;
    const hasExplicitCreditAmount =
      creditObj !== null &&
      creditObj !== undefined &&
      creditObj.amount !== undefined &&
      creditObj.amount !== null &&
      String(creditObj.amount).trim() !== '';
    const unusedCreditCents = Math.max(0, parseOptionalInt(creditObj?.amount) ?? 0);
    const currencyCode = String(
      creditObj?.currency_code ||
        res?.data?.currency_code ||
        res?.data?.immediate_transaction?.currency_code ||
        'USD'
    )
      .trim()
      .toUpperCase();
    return {
      unusedCreditCents,
      currencyCode: currencyCode || 'USD',
      authoritative: Boolean(summary && hasExplicitCreditAmount),
    };
  }

  async refundTransaction(params: { transactionId: string; reason?: string }): Promise<void> {
    await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/adjustments`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        action: 'refund',
        transaction_id: params.transactionId,
        reason: params.reason || 'auto_cancellation',
        type: 'full',
      },
    });
  }

  async fetchSubscriptionStatus(subscriptionId: string): Promise<NormalizedWebhookEvent | null> {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
    });

    const data = res?.data;
    if (!data?.id) return null;
    const status = String(data.status || '').trim().toLowerCase();
    const eventType =
      status === 'canceled'
        ? 'subscription.canceled'
        : status === 'paused'
          ? 'subscription.paused'
          : status === 'past_due'
            ? 'subscription.past_due'
            : 'subscription.updated';
    return this.normalizePaddleTransactionData({
      eventType,
      eventId: `sync_sub_${data.id}`,
      data,
    });
  }

  async cancelSubscription(params: ProviderCancelParams): Promise<NormalizedWebhookEvent | null> {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/cancel`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        effective_from: params.immediately ? 'immediately' : 'next_billing_period',
      },
    });

    const data = res?.data;
    if (!data?.id) return null;
    const status = String(data.status || '').trim().toLowerCase();
    const eventType = status === 'canceled' ? 'subscription.canceled' : 'subscription.updated';
    return this.normalizePaddleTransactionData({
      eventType,
      eventId: `cancel_sub_${data.id}`,
      data,
    });
  }

  async revokeCancellation(params: { subscriptionId: string }): Promise<NormalizedWebhookEvent | null> {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: { scheduled_change: null },
    });

    const data = res?.data;
    if (!data?.id) return null;
    return this.normalizePaddleTransactionData({
      eventType: 'subscription.updated',
      eventId: `revoke_cancel_sub_${data.id}`,
      data,
    });
  }

  private normalizePaddleTransactionData(params: {
    eventType: string;
    eventId: string;
    data: any;
  }): NormalizedWebhookEvent {
    const data = params.data || {};
    const customData = data?.custom_data || {};
    const eventType = params.eventType;

    let planCode = resolveMetadataPlanCode(customData?.planCode);
    let billingInterval = resolveMetadataInterval(customData?.billingInterval);
    let extraSeats = parseOptionalInt(customData?.extraSeats);
    let packFromMeta = resolveMetadataCreditPack(customData?.packCode);
    let creditsFromItems: number | null = null;

    const items = Array.isArray(data?.items) ? data.items : [];
    let matchedPlanInItems = false;
    let matchedExtraSeatQty: number | null = null;
    let matchedExtraSeatInterval: 'monthly' | 'annual' | null = null;
    for (const item of items) {
      const priceId = String(item?.price?.id || item?.price_id || '').trim();
      const catalog = resolveCatalogItemByExternalId(this.config, priceId);
      if (!catalog) continue;
      if (catalog.kind === 'plan') {
        matchedPlanInItems = true;
        planCode = catalog.planCode || planCode;
        billingInterval = catalog.billingInterval || billingInterval;
      } else if (catalog.kind === 'extra_seat') {
        matchedExtraSeatQty = parseOptionalInt(item?.quantity);
        matchedExtraSeatInterval = catalog.billingInterval || matchedExtraSeatInterval;
      } else if (catalog.kind === 'credits' && catalog.credits) {
        const qty = Math.max(1, parseOptionalInt(item?.quantity) ?? 1);
        packFromMeta = {
          code: catalog.key as 'credits_1000' | 'credits_5000',
          credits: catalog.credits,
        };
        creditsFromItems = (creditsFromItems ?? 0) + catalog.credits * qty;
      }
    }
    const explicitItemKind = String(customData?.itemKind || '').trim();
    const isSeatSubItemOnly = Boolean(
      matchedExtraSeatQty !== null && !matchedPlanInItems && !planCode && !creditsFromItems && !packFromMeta
    );
    const resolvedItemKind =
      explicitItemKind || (isSeatSubItemOnly ? 'extra_seats_subscription' : '');
    if (resolvedItemKind === 'extra_seats_subscription') {
      planCode = null;
      billingInterval = matchedExtraSeatInterval || billingInterval;
      extraSeats = matchedExtraSeatQty ?? parseOptionalInt(customData?.seatCount ?? customData?.extraSeats);
    } else if (matchedExtraSeatQty !== null) {
      extraSeats = matchedExtraSeatQty;
    }

    const rawStatus = String(data?.status || '').trim().toLowerCase();
    const isTerminated =
      rawStatus === 'canceled' ||
      rawStatus === 'paused' ||
      eventType === 'subscription.canceled' ||
      eventType === 'subscription.paused';
    const scheduledCancel = !isTerminated && data?.scheduled_change?.action === 'cancel';

    let action: NormalizedWebhookEvent['action'] = 'ignore';
    let isPartialAdjustment = false;
    if (
      eventType === 'subscription.created' ||
      eventType === 'subscription.activated' ||
      eventType === 'subscription.updated' ||
      eventType === 'subscription.resumed'
    ) {
      action =
        rawStatus === 'past_due'
          ? 'past_due'
          : rawStatus === 'canceled'
            ? 'cancel_subscription'
            : rawStatus === 'paused'
              ? 'pause_subscription'
              : rawStatus === 'active' || rawStatus === 'trialing' || !rawStatus
                ? 'sync_subscription'
                : 'subscription_failed';
    } else if (eventType === 'subscription.canceled') {
      action = 'cancel_subscription';
    } else if (eventType === 'subscription.paused') {
      action = 'pause_subscription';
    } else if (eventType === 'subscription.past_due') {
      action = 'past_due';
    } else if (eventType === 'transaction.completed') {
      action =
        customData?.itemKind === 'extra_seats_addon'
          ? 'add_extra_seats'
          : customData?.itemKind === 'subscription_upgrade_3ds'
            ? 'upgrade_3ds_completed'
            : 'payment_completed';
    } else if (eventType === 'transaction.payment_failed' && data?.subscription_id) {
      action = 'past_due';
    } else if (eventType === 'transaction.canceled') {
      action = 'ignore';
    } else if (eventType === 'adjustment.created' || eventType === 'adjustment.updated') {
      const adjAction = String(data?.action || '').trim().toLowerCase();
      const adjStatus = rawStatus;
      isPartialAdjustment = String(data?.type || '').trim().toLowerCase() === 'partial';
      const isApprovedRefund = adjAction === 'refund' && adjStatus === 'approved';
      const isActiveChargeback =
        adjAction === 'chargeback' && adjStatus !== 'rejected' && adjStatus !== 'reversed';
      if (isApprovedRefund || isActiveChargeback) {
        action = 'refund_completed';
      }
    }

    const targetSubFromMeta =
      (customData?.itemKind === 'extra_seats_addon' ||
        customData?.itemKind === 'subscription_upgrade_3ds') &&
      customData?.subscriptionId
        ? String(customData.subscriptionId).trim()
        : null;

    return {
      provider: 'paddle',
      eventId: params.eventId,
      eventType,
      action,
      tenantId: customData?.tenantId ? String(customData.tenantId).trim() : null,
      customerId: data?.customer_id ? String(data.customer_id).trim() : null,
      subscriptionId:
        targetSubFromMeta ||
        (eventType.startsWith('subscription.')
          ? data?.id
            ? String(data.id).trim()
            : null
          : data?.subscription_id
            ? String(data.subscription_id).trim()
            : null),
      billingStatus: rawStatus || null,
      planCode,
      billingInterval,
      extraSeats:
        customData?.itemKind === 'extra_seats_addon' ||
        customData?.itemKind === 'subscription_upgrade_3ds'
          ? parseOptionalInt(customData?.targetExtraSeats ?? customData?.extraSeats)
          : extraSeats,
      planExternalId: customData?.planExternalId ? String(customData.planExternalId).trim() : null,
      extraSeatExternalId: customData?.extraSeatExternalId
        ? String(customData.extraSeatExternalId).trim()
        : null,
      creditsPackCode: packFromMeta?.code || null,
      creditsToAdd:
        action === 'refund_completed'
          ? null
          : creditsFromItems ?? packFromMeta?.credits ?? parseOptionalInt(customData?.credits),
      paymentReferenceId:
        eventType.startsWith('adjustment.') && data?.transaction_id
          ? String(data.transaction_id).trim()
          : data?.id
            ? String(data.id).trim()
            : params.eventId,
      currentPeriodEnd: parseOptionalDate(
        scheduledCancel
          ? data?.scheduled_change?.effective_at ||
              data?.current_billing_period?.ends_at ||
              data?.billing_period?.ends_at
          : data?.current_billing_period?.ends_at || data?.billing_period?.ends_at
      ),
      cancelAtPeriodEnd: scheduledCancel,
      replaceSubscriptionId: customData?.replaceSubscriptionId
        ? String(customData.replaceSubscriptionId).trim()
        : null,
      balanceAdjustmentCents: parseOptionalInt(customData?.balanceAdjustmentCents),
      itemKind: resolvedItemKind || null,
      addedSeats: parseOptionalInt(customData?.addedSeats),
      upgradeQuotedAtMs: parseOptionalInt(customData?.upgradeQuotedAt),
      isPartialRefund: isPartialAdjustment,
    };
  }

  async enrichWebhookEvent(normalized: NormalizedWebhookEvent): Promise<NormalizedWebhookEvent> {
    if (
      normalized.action === 'refund_completed' &&
      normalized.paymentReferenceId &&
      (!normalized.tenantId || (!normalized.creditsPackCode && !normalized.addedSeats))
    ) {
      const localPack = await prisma.aiCreditPurchase
        .findFirst({
          where: {
            OR: [
              { paymentId: normalized.paymentReferenceId },
              { referenceId: `paddle:${normalized.paymentReferenceId}` },
            ],
          },
          select: { tenantId: true, packCode: true, creditsAdded: true },
        })
        .catch(() => null);
      if (localPack) {
        return {
          ...normalized,
          tenantId: normalized.tenantId || localPack.tenantId,
          creditsPackCode:
            (localPack.packCode as 'credits_1000' | 'credits_5000' | null) || normalized.creditsPackCode,
          creditsToAdd: localPack.creditsAdded,
        };
      }

      if (this.config.apiKey && normalized.paymentReferenceId.startsWith('txn_')) {
        try {
          const txnRes = await requestProviderJson({
            fetchImpl: this.fetchImpl,
            url: `${this.config.apiBaseUrl}/transactions/${encodeURIComponent(normalized.paymentReferenceId)}`,
            method: 'GET',
            apiKey: this.config.apiKey,
            timeoutMs: this.config.timeoutMs,
            providerLabel: 'Paddle',
          });
          const txData = txnRes?.data || {};
          const txCustom = txData?.custom_data || {};
          return {
            ...normalized,
            tenantId:
              normalized.tenantId ||
              (txCustom?.workspace_id || txCustom?.tenantId
                ? String(txCustom.workspace_id || txCustom.tenantId).trim()
                : null),
            customerId:
              normalized.customerId ||
              (txData?.customer_id ? String(txData.customer_id).trim() : null),
            subscriptionId:
              normalized.subscriptionId ||
              (txCustom?.subscriptionId
                ? String(txCustom.subscriptionId).trim()
                : txData?.subscription_id
                  ? String(txData.subscription_id).trim()
                  : null),
            itemKind:
              normalized.itemKind ||
              (txCustom?.itemKind ? String(txCustom.itemKind).trim() : null),
            addedSeats: normalized.addedSeats ?? parseOptionalInt(txCustom?.addedSeats),
            creditsPackCode:
              normalized.creditsPackCode ||
              resolveMetadataCreditPack(txCustom?.packCode)?.code ||
              null,
          };
        } catch {
          // Non-fatal offline fallback if transaction lookup unavailable
        }
      }
    }

    if (
      normalized.action === 'payment_completed' &&
      normalized.planCode &&
      !normalized.creditsToAdd &&
      normalized.itemKind !== 'extra_seats_addon' &&
      normalized.itemKind !== 'extra_seats_subscription' &&
      !normalized.subscriptionId &&
      normalized.paymentReferenceId?.startsWith('txn_') &&
      this.config.apiKey
    ) {
      try {
        const txnRes = await requestProviderJson({
          fetchImpl: this.fetchImpl,
          url: `${this.config.apiBaseUrl}/transactions/${encodeURIComponent(normalized.paymentReferenceId)}`,
          method: 'GET',
          apiKey: this.config.apiKey,
          timeoutMs: this.config.timeoutMs,
          providerLabel: 'Paddle',
        });
        const txData = txnRes?.data || {};
        const recoveredSubId = txData?.subscription_id ? String(txData.subscription_id).trim() : null;
        if (recoveredSubId) {
          return {
            ...normalized,
            subscriptionId: recoveredSubId,
            customerId:
              normalized.customerId ||
              (txData?.customer_id ? String(txData.customer_id).trim() : null),
            currentPeriodEnd:
              normalized.currentPeriodEnd ||
              parseOptionalDate(
                txData?.current_billing_period?.ends_at || txData?.billing_period?.ends_at
              ),
          };
        }
      } catch {
        // Ignore non-fatal transaction lookup failures; subscription.activated webhook will still sync
      }
    }
    return normalized;
  }

  async fetchAndNormalizeTransaction(transactionId: string): Promise<{
    completed: boolean;
    cancelled?: boolean;
    status: string;
    event: NormalizedWebhookEvent | null;
  }> {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions/${encodeURIComponent(transactionId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
    });

    const data = res?.data || {};
    const status = String(data?.status || '').trim().toLowerCase();
    const txnId = String(data?.id || transactionId).trim();
    const preNormalized = this.normalizePaddleTransactionData({
      eventType: 'transaction.completed',
      eventId: `sync_${txnId}`,
      data,
    });
    const isRecurringPlanTxn = Boolean(
      preNormalized.planCode &&
        !preNormalized.creditsToAdd &&
        preNormalized.itemKind !== 'extra_seats_addon' &&
        preNormalized.itemKind !== 'extra_seats_subscription' &&
        preNormalized.itemKind !== 'subscription_upgrade_3ds'
    );
    const isRecurringSeatSubTxn = preNormalized.itemKind === 'extra_seats_subscription';

    const isCompleted = status === 'completed' || status === 'paid';
    const isCancelled = status === 'canceled';
    if (!isCompleted) {
      return {
        completed: false,
        cancelled: isCancelled,
        status: status || 'unknown',
        event:
          status === 'past_due' && data?.subscription_id && !preNormalized.replaceSubscriptionId
            ? this.normalizePaddleTransactionData({
                eventType: 'transaction.payment_failed',
                eventId: `sync_${transactionId}`,
                data,
              })
            : null,
      };
    }

    const linkedSubId = data?.subscription_id ? String(data.subscription_id).trim() : '';
    if (isRecurringPlanTxn || isRecurringSeatSubTxn) {
      if (!linkedSubId) {
        return {
          completed: false,
          cancelled: false,
          status: 'processing',
          event: null,
        };
      }
      const subState = await this.fetchSubscriptionStatus(linkedSubId);
      if (!subState || subState.action !== 'sync_subscription') {
        return {
          completed: false,
          cancelled: subState?.action === 'cancel_subscription',
          status: subState?.billingStatus || 'failed',
          event: preNormalized.replaceSubscriptionId
            ? null
            : subState?.action === 'past_due'
              ? subState
              : null,
        };
      }
      return {
        completed: true,
        cancelled: false,
        status,
        event: {
          ...preNormalized,
          currentPeriodEnd: preNormalized.currentPeriodEnd || subState.currentPeriodEnd,
          billingInterval: preNormalized.billingInterval || subState.billingInterval,
        },
      };
    }

    if (linkedSubId) {
      const subState = await this.fetchSubscriptionStatus(linkedSubId);
      if (
        subState &&
        (subState.action === 'cancel_subscription' ||
          subState.action === 'pause_subscription' ||
          subState.action === 'past_due' ||
          subState.action === 'subscription_failed')
      ) {
        return {
          completed: false,
          cancelled: subState.action === 'cancel_subscription',
          status: subState.billingStatus || 'canceled',
          event: subState.action === 'past_due' ? subState : null,
        };
      }
    }

    return {
      completed: true,
      cancelled: false,
      status,
      event: preNormalized,
    };
  }

  /**
   * Fetches transaction metadata from Paddle so the frontend checkout page never relies on
   * exposed URL query parameters to reconstruct plan summary, credits, or discount locks.
   */
  async fetchCheckoutSessionContext(
    transactionId: string
  ): Promise<AdapterCheckoutContextPayload | null> {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions/${encodeURIComponent(transactionId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
    });

    const data = res?.data;
    if (!data?.id) return null;
    const customData = data?.custom_data || {};
    const tenantId =
      String(customData?.tenantId || customData?.workspace_id || '').trim() || null;
    const customerId = data?.customer_id ? String(data.customer_id).trim() : null;
    const itemKind = String(customData?.itemKind || '').trim().toLowerCase();

    if (itemKind === 'subscription_upgrade_3ds') {
      const planCode = resolveMetadataPlanCode(customData?.planCode);
      const billingInterval = resolveMetadataInterval(customData?.billingInterval) || 'monthly';
      return {
        tenantId,
        customerId,
        catalog: planCode ? `${planCode}_${billingInterval}` : String(customData?.catalogKey || '').trim(),
        planParam: 'upgrade_3ds',
        extraSeats: Math.max(0, parseOptionalInt(customData?.extraSeats) ?? 0),
        balanceCreditCents: Math.max(0, parseOptionalInt(customData?.balanceAdjustmentCents) ?? 0),
        prevPlan: String(customData?.prevPlanName || '').trim(),
        rawCents: Math.max(0, parseOptionalInt(customData?.rawCents) ?? 0),
        discountAmountCents: 0,
        discountPercent: null,
        discountCode: '',
        lockUpgradeCreditDiscount: true,
      };
    }

    if (itemKind === 'extra_seats_subscription') {
      const billingInterval = resolveMetadataInterval(customData?.billingInterval) || 'monthly';
      const seatCount = Math.max(
        1,
        parseOptionalInt(customData?.seatCount ?? customData?.addedSeats ?? customData?.extraSeats) ?? 1
      );
      const seatUnitCents =
        parseOptionalInt(customData?.seatUnitCents) ??
        (billingInterval === 'annual' ? 34800 : 3500);
      return {
        tenantId,
        customerId,
        catalog: 'extra_seats',
        planParam: `separate_${billingInterval}`,
        extraSeats: seatCount,
        balanceCreditCents: 0,
        prevPlan: '',
        rawCents: seatCount * seatUnitCents,
        discountAmountCents: 0,
        discountPercent: null,
        discountCode: '',
        lockUpgradeCreditDiscount: false,
      };
    }

    if (itemKind === 'extra_seats_addon') {
      const planCode = resolveMetadataPlanCode(customData?.planCode);
      const billingInterval = resolveMetadataInterval(customData?.billingInterval);
      const parsedPct = Number.parseFloat(String(customData?.discountPercent || ''));
      return {
        tenantId,
        customerId,
        catalog: 'extra_seats',
        planParam: planCode && billingInterval ? `${planCode}_${billingInterval}` : '',
        extraSeats: Math.max(
          1,
          parseOptionalInt(customData?.addedSeats ?? customData?.targetExtraSeats ?? customData?.extraSeats) ?? 1
        ),
        balanceCreditCents: 0,
        prevPlan: '',
        rawCents: parseOptionalInt(customData?.rawCents) ?? 0,
        discountAmountCents: parseOptionalInt(customData?.discountAmountCents) ?? 0,
        discountPercent: Number.isFinite(parsedPct) && parsedPct > 0 ? parsedPct : null,
        discountCode: String(customData?.discountCode || '').trim(),
        lockUpgradeCreditDiscount: false,
      };
    }

    const normalized = this.normalizePaddleTransactionData({
      eventType: 'transaction.completed',
      eventId: `ctx_${transactionId}`,
      data,
    });
    const catalog =
      String(customData?.catalogKey || '').trim() ||
      (normalized.creditsPackCode
        ? normalized.creditsPackCode
        : normalized.planCode && normalized.billingInterval
          ? `${normalized.planCode}_${normalized.billingInterval}`
          : '');
    const balanceCreditCents =
      parseOptionalInt(customData?.balanceAdjustmentCents ?? normalized.balanceAdjustmentCents) ??
      0;
    const isUpgradeReplace = Boolean(
      balanceCreditCents > 0 || String(customData?.replaceSubscriptionId || '').trim()
    );
    const quotedAtMs = parseOptionalInt(customData?.upgradeQuotedAt);
    const quoteAgeMs = quotedAtMs !== null ? Date.now() - quotedAtMs : null;
    const quoteExpired = Boolean(
      isUpgradeReplace &&
        quoteAgeMs !== null &&
        (quoteAgeMs < 0 || quoteAgeMs > UPGRADE_CHECKOUT_MAX_AGE_MS)
    );

    return {
      tenantId,
      customerId,
      catalog,
      planParam: '',
      extraSeats: normalized.creditsPackCode ? 0 : Math.max(0, normalized.extraSeats ?? 0),
      balanceCreditCents,
      prevPlan: String(customData?.prevPlanName || '').trim(),
      rawCents: 0,
      discountAmountCents: 0,
      discountPercent: null,
      discountCode: '',
      lockUpgradeCreditDiscount: isUpgradeReplace && balanceCreditCents > 0,
      ...(quoteExpired ? { quoteExpired: true } : {}),
    };
  }

  verifyAndNormalizeWebhook(params: {
    rawBody: string;
    headers: Record<string, string | string[] | undefined>;
    nowSeconds?: number;
  }): NormalizedWebhookEvent {
    const sigCheck = verifyPaddleSignaturePure({
      rawBody: params.rawBody,
      signatureHeader: readHeaderIgnoreCase(params.headers, 'paddle-signature'),
      webhookSecret: this.config.webhookSecret,
      nowSeconds: params.nowSeconds,
    });
    if (!sigCheck.valid) {
      const err: any = new Error(sigCheck.reason || 'Invalid webhook signature.');
      err.statusCode = 401;
      throw err;
    }

    const payload = JSON.parse(params.rawBody);
    const eventType = String(payload?.event_type || '').trim();
    const data = payload?.data || {};
    const eventId = String(payload?.event_id || data?.id || '').trim();

    return this.normalizePaddleTransactionData({ eventType, eventId, data });
  }

  async listInvoices(params: {
    customerId?: string | null;
    subscriptionId?: string | null;
  }): Promise<BillingInvoiceRecord[]> {
    const filterParam = params.customerId
      ? `customer_id=${encodeURIComponent(params.customerId)}`
      : params.subscriptionId
        ? `subscription_id=${encodeURIComponent(params.subscriptionId)}`
        : '';
    if (!filterParam) return [];

    let nextUrl: string | null =
      `${this.config.apiBaseUrl}/transactions?${filterParam}&per_page=100&order_by=created_at[DESC]`;
    const rawItems: any[] = [];
    let pagesFetched = 0;

    while (nextUrl && pagesFetched < 5) {
      const res = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: nextUrl,
        method: 'GET',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Paddle',
      });
      const batch = Array.isArray(res?.data) ? res.data : [];
      rawItems.push(...batch);
      pagesFetched += 1;
      const candidateNext = String(res?.meta?.pagination?.next || '').trim();
      nextUrl =
        res?.meta?.pagination?.has_more &&
        candidateNext &&
        candidateNext.startsWith(this.config.apiBaseUrl)
          ? candidateNext
          : null;
    }

    const records: BillingInvoiceRecord[] = [];
    for (const tx of rawItems) {
      const id = String(tx?.id || '').trim();
      if (!id) continue;
      const status = String(tx?.status || '').trim().toLowerCase();
      const hasPaymentAttempt = Array.isArray(tx?.payments) && tx.payments.length > 0;
      const isInvoiceWorthy =
        status === 'completed' ||
        status === 'paid' ||
        status === 'billed' ||
        status === 'past_due' ||
        Boolean(tx?.invoice_number) ||
        Boolean(tx?.billed_at) ||
        hasPaymentAttempt;
      if (!isInvoiceWorthy) continue;

      const parsed = this.normalizePaddleTransactionData({
        eventType: 'transaction.completed',
        eventId: `inv_${id}`,
        data: tx,
      });
      const firstItem = Array.isArray(tx?.items) ? tx.items[0] : null;
      const fallbackItemLabel = String(
        firstItem?.price?.name || firstItem?.price?.description || firstItem?.product?.name || ''
      ).trim();
      const totals = tx?.details?.totals || {};
      const amountCents =
        parseOptionalInt(totals?.grand_total ?? totals?.total ?? totals?.subtotal) ?? 0;
      const taxCents = parseOptionalInt(totals?.tax) ?? 0;
      const discountCents = parseOptionalInt(totals?.discount) ?? 0;
      const currencyCode =
        String(tx?.currency_code || totals?.currency_code || 'USD')
          .trim()
          .toUpperCase() || 'USD';
      const billedAt = tx?.billed_at ? new Date(String(tx.billed_at)).toISOString() : null;
      const createdAt = tx?.created_at
        ? new Date(String(tx.created_at)).toISOString()
        : billedAt || new Date().toISOString();

      records.push({
        id,
        invoiceNumber: tx?.invoice_number ? String(tx.invoice_number).trim() : null,
        status: status || 'unknown',
        description: formatGatewayInvoiceDescription({
          itemKind: parsed.itemKind,
          planCode: parsed.planCode,
          billingInterval: parsed.billingInterval,
          creditsPackCode: parsed.creditsPackCode,
          creditsToAdd: parsed.creditsToAdd,
          extraSeats: parsed.extraSeats,
          addedSeats: parsed.addedSeats,
          fallbackLabel: fallbackItemLabel,
        }),
        amountCents,
        taxCents,
        discountCents,
        currencyCode,
        createdAt,
        billedAt,
        downloadable: Boolean(
          status === 'completed' ||
            status === 'paid' ||
            status === 'billed' ||
            tx?.invoice_number
        ),
        provider: 'paddle',
      });
    }

    records.sort(
      (a, b) =>
        new Date(b.billedAt || b.createdAt).getTime() -
        new Date(a.billedAt || a.createdAt).getTime()
    );
    return records;
  }

  async getInvoiceDownload(params: {
    transactionId: string;
    expectedTenantId: string;
    sub: { billingCustomerId?: string | null; billingSubscriptionId?: string | null } | null;
  }): Promise<BillingInvoiceDownloadResult> {
    const txRes = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions/${encodeURIComponent(params.transactionId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
    });
    const txData = txRes?.data;
    if (!txData?.id) {
      const err: any = new Error('Invoice transaction not found.');
      err.statusCode = 404;
      throw err;
    }

    const customData = txData?.custom_data || {};
    const owned = isInvoiceOwnedByTenant(
      {
        tenantId:
          String(customData?.tenantId || customData?.workspace_id || '').trim() || null,
        customerId: txData?.customer_id ? String(txData.customer_id).trim() : null,
        subscriptionId: txData?.subscription_id ? String(txData.subscription_id).trim() : null,
      },
      params.expectedTenantId,
      params.sub
    );
    if (!owned) {
      const err: any = new Error('Invoice does not belong to the active workspace.');
      err.statusCode = 403;
      throw err;
    }

    const invRes = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/transactions/${encodeURIComponent(params.transactionId)}/invoice?disposition=attachment`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
    });
    const url = String(invRes?.data?.url || '').trim();
    if (!url) {
      const err: any = new Error('PDF invoice is not available for this transaction yet.');
      err.statusCode = 404;
      throw err;
    }
    return { kind: 'url', url };
  }
}

class DodoPaymentsAdapter implements PaymentGatewayAdapter {
  constructor(
    private readonly config: ResolvedPaymentConfig,
    private readonly fetchImpl: FetchLike
  ) {}

  async createCheckoutSession(params: ProviderCheckoutParams) {
    const productCartItem: Record<string, any> = {
      product_id: params.externalId,
      quantity: 1,
    };
    if (params.itemKind === 'plan' && params.extraSeats > 0 && params.extraSeatExternalId) {
      productCartItem.addons = [
        { addon_id: params.extraSeatExternalId, quantity: params.extraSeats },
      ];
    }

    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/checkouts`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {
        product_cart: [productCartItem],
        customer: params.customerId
          ? { customer_id: params.customerId }
          : { email: params.customerEmail, name: params.customerName },
        return_url: params.returnUrl,
        ...(params.itemKind === 'plan'
          ? {
              subscription_data: { trial_period_days: 0 },
              feature_flags: { allow_editing_addons: true },
            }
          : {}),
        metadata: params.metadata,
      },
    });

    const checkoutUrl = String(res?.checkout_url || '').trim();
    const sessionId = String(res?.session_id || '').trim();
    if (!checkoutUrl) {
      console.error('[PaymentGateway] Dodo checkouts response missing checkout_url:', res);
      const err: any = new Error('Dodo Payments did not return a checkout_url.');
      err.statusCode = 400;
      throw err;
    }

    return { checkoutUrl, sessionId };
  }

  async createPortalSession(params: ProviderPortalParams) {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/customers/${encodeURIComponent(params.customerId)}/customer-portal/session`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {},
    });

    const portalUrl = String(res?.link || '').trim();
    if (!portalUrl) {
      console.error('[PaymentGateway] Dodo portal response missing link:', res);
      const err: any = new Error('Dodo Payments did not return a customer portal link.');
      err.statusCode = 400;
      throw err;
    }
    return { portalUrl };
  }

  async updateExtraSeats(params: ProviderUpdateSeatsParams) {
    if (params.prorationMode === 'do_not_bill') {
      await this.scheduleDowngrade({
        subscriptionId: params.subscriptionId,
        planExternalId: params.planExternalId || '',
        extraSeatExternalId: params.extraSeatExternalId,
        extraSeats: params.extraSeats,
        nextBilledAt: params.nextBilledAt,
      });
      return;
    }

    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/change-plan`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {
        product_id: params.planExternalId,
        proration_billing_mode: 'prorated_immediately_keep_cycle',
        quantity: 1,
        effective_at: 'immediately',
        on_payment_failure: 'prevent_change',
        addons:
          params.extraSeats > 0 && params.extraSeatExternalId
            ? [{ addon_id: params.extraSeatExternalId, quantity: params.extraSeats }]
            : [],
      },
    });

    const paymentLink = String(res?.payment_link || res?.checkout_url || '').trim();
    if (paymentLink) {
      return {
        checkoutUrl: paymentLink,
        sessionId: String(res?.payment_id || res?.subscription_id || params.subscriptionId).trim(),
      };
    }
  }

  private parseImmediateChargeBreakdown(res: any): {
    unusedCreditCents: number;
    subtotalCents: number;
    taxCents: number;
    totalCents: number;
    currencyCode: string;
  } {
    const immediateCharge = res?.immediate_charge || {};
    const summary = immediateCharge?.summary || {};
    const lineItems = Array.isArray(immediateCharge?.line_items)
      ? immediateCharge.line_items
      : [];

    let lineItemCreditCents = 0;
    let lineItemNetCents = 0;
    let lineItemTaxCents = 0;

    for (const item of lineItems) {
      const unitPrice = Number(item?.unit_price);
      const qty = Math.max(1, Number(item?.quantity) || 1);
      const factor = Number(item?.proration_factor);
      const itemTax = Number(item?.tax);
      if (Number.isFinite(itemTax) && itemTax > 0) {
        lineItemTaxCents += Math.round(itemTax);
      }
      if (Number.isFinite(unitPrice) && Number.isFinite(factor)) {
        const delta = Math.round(unitPrice * qty * factor);
        lineItemNetCents += delta;
        if (delta < 0) {
          lineItemCreditCents += Math.abs(delta);
        }
      }
    }

    const explicitCredit =
      immediateCharge?.credit ??
      immediateCharge?.proration_credit ??
      res?.credit ??
      (Number(summary?.customer_credits) < 0 ? Math.abs(Number(summary.customer_credits)) : undefined);
    const unusedCreditCents =
      lineItemCreditCents > 0
        ? lineItemCreditCents
        : Math.max(0, parseOptionalInt(explicitCredit) ?? 0);

    const taxCents =
      parseOptionalInt(summary?.tax ?? summary?.settlement_tax) ??
      Math.max(0, lineItemTaxCents);

    const summaryTotal = parseOptionalInt(summary?.total_amount ?? summary?.settlement_amount);
    const totalCents =
      summaryTotal !== null ? Math.max(0, summaryTotal) : Math.max(0, lineItemNetCents + taxCents);

    const summarySubtotal = parseOptionalInt(summary?.subtotal);
    const subtotalCents =
      summarySubtotal !== null
        ? Math.max(0, summarySubtotal)
        : summaryTotal !== null
          ? Math.max(0, totalCents - taxCents)
          : Math.max(0, lineItemNetCents);

    const currencyCode =
      String(
        summary?.currency ||
          summary?.settlement_currency ||
          immediateCharge?.currency ||
          res?.currency ||
          'USD'
      )
        .trim()
        .toUpperCase() || 'USD';

    return {
      unusedCreditCents,
      subtotalCents,
      taxCents,
      totalCents,
      currencyCode,
    };
  }

  async previewExtraSeatAddOn(params: ProviderPreviewCreditParams) {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/change-plan/preview`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {
        product_id: params.planExternalId,
        proration_billing_mode: 'prorated_immediately_keep_cycle',
        quantity: 1,
        effective_at: 'immediately',
        addons:
          params.extraSeats > 0 && params.extraSeatExternalId
            ? [{ addon_id: params.extraSeatExternalId, quantity: params.extraSeats }]
            : [],
      },
    });

    if (!res?.immediate_charge) return null;
    const parsed = this.parseImmediateChargeBreakdown(res);
    return {
      immediateSubtotalCents: parsed.subtotalCents,
      immediateTaxCents: parsed.taxCents,
      immediateTotalCents: parsed.totalCents,
      currencyCode: parsed.currencyCode,
    };
  }

  async previewSubscriptionCredit(params: ProviderPreviewCreditParams) {
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/change-plan/preview`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {
        product_id: params.planExternalId,
        proration_billing_mode: 'prorated_immediately',
        quantity: 1,
        effective_at: 'immediately',
        addons:
          params.extraSeats > 0 && params.extraSeatExternalId
            ? [{ addon_id: params.extraSeatExternalId, quantity: params.extraSeats }]
            : [],
      },
    });

    const parsed = this.parseImmediateChargeBreakdown(res);
    return { unusedCreditCents: parsed.unusedCreditCents, currencyCode: parsed.currencyCode };
  }

  async changePlanCheckoutSession(params: {
    subscriptionId: string;
    planExternalId: string;
    extraSeatExternalId?: string;
    extraSeats: number;
    returnUrl?: string;
  }): Promise<{ checkoutUrl: string | null; sessionId: string; completedDirectly?: boolean }> {
    let res: any;
    try {
      res = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/change-plan`,
        method: 'POST',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Dodo Payments',
        body: {
          product_id: params.planExternalId,
          proration_billing_mode: 'prorated_immediately',
          quantity: 1,
          effective_at: 'immediately',
          on_payment_failure: 'prevent_change',
          collect_via_payment_link: true,
          cancel_older_payment_link: true,
          cancel_scheduled_change_plan: true,
          ...(params.returnUrl ? { return_url: params.returnUrl } : {}),
          addons:
            params.extraSeats > 0 && params.extraSeatExternalId
              ? [{ addon_id: params.extraSeatExternalId, quantity: params.extraSeats }]
              : [],
        },
      });
    } catch (err: any) {
      const msg = String(err?.message || '');
      const isPendingChangeConflict =
        err?.upstreamStatus === 409 ||
        err?.upstreamCode === 'PLAN_CHANGE_PAYMENT_IN_PROGRESS' ||
        /pending plan change already exists|payment_in_progress/i.test(msg);
      if (isPendingChangeConflict) {
        const listRes = await requestProviderJson({
          fetchImpl: this.fetchImpl,
          url: `${this.config.apiBaseUrl}/payments?subscription_id=${encodeURIComponent(params.subscriptionId)}&page_size=10`,
          method: 'GET',
          apiKey: this.config.apiKey,
          timeoutMs: this.config.timeoutMs,
          providerLabel: 'Dodo Payments',
        }).catch(() => null);
        const items: any[] = Array.isArray(listRes?.items)
          ? listRes.items
          : Array.isArray(listRes?.data)
            ? listRes.data
            : [];
        const pending = items.find((p) => {
          const st = String(p?.status || '').trim().toLowerCase();
          return st === 'processing' || st === 'requires_customer_action' || st === 'requires_payment_method';
        });
        let pendingLink = String(pending?.payment_link || '').trim();
        let pendingCart: any[] = Array.isArray(pending?.product_cart) ? pending.product_cart : [];
        if (pending?.payment_id && (!pendingLink || pendingCart.length === 0)) {
          const detail = await requestProviderJson({
            fetchImpl: this.fetchImpl,
            url: `${this.config.apiBaseUrl}/payments/${encodeURIComponent(String(pending.payment_id))}`,
            method: 'GET',
            apiKey: this.config.apiKey,
            timeoutMs: this.config.timeoutMs,
            providerLabel: 'Dodo Payments',
          }).catch(() => null);
          if (detail) {
            pendingLink = pendingLink || String(detail?.payment_link || '').trim();
            if (pendingCart.length === 0 && Array.isArray(detail?.product_cart)) {
              pendingCart = detail.product_cart;
            }
          }
        }
        const matchesRequestedPlan = pendingCart.some(
          (item) => String(item?.product_id || '').trim() === params.planExternalId
        );
        if (pendingLink && matchesRequestedPlan) {
          return {
            checkoutUrl: pendingLink,
            sessionId: String(pending?.payment_id || params.subscriptionId).trim(),
          };
        }
        const pendingStatus = String(pending?.status || '').trim().toLowerCase();
        const friendlyErr: any = new Error(
          pendingStatus === 'processing'
            ? 'An earlier plan-change payment is still In Progress on Dodo Payments awaiting bank/card confirmation. Check or wait for that payment to settle or expire in Manage Billing & Invoices before switching plans.'
            : 'A previous plan-change payment link is still awaiting confirmation on Dodo Payments. Complete or cancel it in Manage Billing & Invoices before starting a new plan change.'
        );
        friendlyErr.statusCode = 409;
        throw friendlyErr;
      }
      throw err;
    }

    const paymentLink = String(res?.payment_link || res?.checkout_url || '').trim();
    const sessionId = String(res?.payment_id || res?.subscription_id || params.subscriptionId).trim();
    if (!paymentLink) {
      if (res?.subscription_id && String(res?.status || '').trim().toLowerCase() === 'active') {
        return { checkoutUrl: null, sessionId, completedDirectly: true };
      }
      const err: any = new Error(
        'Dodo Payments did not return a plan change payment_link. Ensure "Collect Plan Change Payments by Payment Link" is enabled in Dodo Settings -> Subscriptions.'
      );
      err.statusCode = 400;
      throw err;
    }

    return { checkoutUrl: paymentLink, sessionId };
  }

  async scheduleDowngrade(params: {
    subscriptionId: string;
    planExternalId: string;
    extraSeatExternalId?: string;
    extraSeats: number;
    nextBilledAt?: Date | null;
  }): Promise<void> {
    await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/change-plan`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {
        product_id: params.planExternalId,
        proration_billing_mode: 'full_immediately',
        quantity: 1,
        effective_at: 'next_billing_date',
        on_payment_failure: 'prevent_change',
        cancel_scheduled_change_plan: true,
        addons:
          params.extraSeats > 0 && params.extraSeatExternalId
            ? [{ addon_id: params.extraSeatExternalId, quantity: params.extraSeats }]
            : [],
      },
    });
  }

  async cancelScheduledDowngrade(params: {
    subscriptionId: string;
  }): Promise<void> {
    await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}/change-plan/scheduled`,
      method: 'DELETE',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
    });
  }

  async fetchSubscriptionStatus(subscriptionId: string): Promise<NormalizedWebhookEvent | null> {
    const data = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(subscriptionId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
    });

    if (!data?.subscription_id) return null;
    const rawStatus = String(data?.status || '').trim().toLowerCase();
    const eventType =
      rawStatus === 'cancelled' || rawStatus === 'expired'
        ? 'subscription.cancelled'
        : rawStatus === 'paused'
          ? 'subscription.paused'
          : rawStatus === 'on_hold'
            ? 'subscription.on_hold'
            : rawStatus === 'past_due'
              ? 'subscription.past_due'
              : rawStatus === 'failed'
                ? 'subscription.failed'
                : 'subscription.updated';
    return this.normalizeDodoEventData({
      eventType,
      eventId: `sync_sub_${data.subscription_id}`,
      data,
    });
  }

  async cancelSubscription(params: ProviderCancelParams): Promise<NormalizedWebhookEvent | null> {
    const data = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: params.immediately ? { status: 'cancelled' } : { cancel_at_next_billing_date: true },
    });

    const rawStatus = String(data?.status || '').trim().toLowerCase();
    const eventType =
      rawStatus === 'cancelled' || params.immediately ? 'subscription.cancelled' : 'subscription.updated';
    return this.normalizeDodoEventData({
      eventType,
      eventId: `cancel_sub_${params.subscriptionId}`,
      data: { subscription_id: params.subscriptionId, cancel_at_next_billing_date: !params.immediately, ...data },
    });
  }

  async revokeCancellation(params: { subscriptionId: string }): Promise<NormalizedWebhookEvent | null> {
    const data = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: { cancel_at_next_billing_date: false },
    });

    return this.normalizeDodoEventData({
      eventType: 'subscription.updated',
      eventId: `revoke_cancel_sub_${params.subscriptionId}`,
      data: { subscription_id: params.subscriptionId, cancel_at_next_billing_date: false, ...data },
    });
  }

  async fetchAndNormalizeTransaction(txnOrSessionId: string): Promise<{
    completed: boolean;
    cancelled?: boolean;
    status: string;
    event: NormalizedWebhookEvent | null;
  }> {
    const cleanId = String(txnOrSessionId || '').trim();
    if (cleanId.startsWith('sub_')) {
      const subEvent = await this.fetchSubscriptionStatus(cleanId);
      const status = subEvent?.billingStatus || 'unknown';
      const isCompleted = status === 'active';
      return {
        completed: isCompleted,
        cancelled: status === 'cancelled' || status === 'expired',
        status,
        event: subEvent,
      };
    }

    let paymentId = cleanId;
    if (cleanId.startsWith('cks_')) {
      const session = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/checkouts/${encodeURIComponent(cleanId)}`,
        method: 'GET',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Dodo Payments',
      });
      const sessionPayStatus = String(session?.payment_status || '').trim().toLowerCase();
      paymentId = String(session?.payment_id || '').trim();
      if (!paymentId) {
        return {
          completed: false,
          cancelled: sessionPayStatus === 'cancelled',
          status: sessionPayStatus || 'pending',
          event: null,
        };
      }
    }

    const payment = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/payments/${encodeURIComponent(paymentId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
    });

    const status = String(payment?.status || '').trim().toLowerCase();
    const isSucceeded = status === 'succeeded';
    const isCancelled = status === 'cancelled';

    if (!isSucceeded) {
      const subId = payment?.subscription_id
        ? String(payment.subscription_id).trim()
        : Array.isArray(payment?.subscription_ids) && payment.subscription_ids[0]
          ? String(payment.subscription_ids[0]).trim()
          : '';
      let failedEvent: NormalizedWebhookEvent | null = null;
      if (status === 'failed' && subId) {
        const remoteSub = await this.fetchSubscriptionStatus(subId).catch(() => null);
        // Only propagate failure if the underlying subscription itself is no longer active
        // (prevents failed change-plan payments from marking an intact active plan past_due).
        if (!remoteSub || remoteSub.action !== 'sync_subscription') {
          failedEvent = this.normalizeDodoEventData({
            eventType: 'payment.failed',
            eventId: `sync_${paymentId}`,
            data: payment,
          });
        }
      }
      return {
        completed: false,
        cancelled: isCancelled,
        status: status || 'unknown',
        event: failedEvent,
      };
    }

    const paymentEvent = this.normalizeDodoEventData({
      eventType: 'payment.succeeded',
      eventId: `sync_${payment?.payment_id || paymentId}`,
      data: payment,
    });

    const subId = paymentEvent.subscriptionId;
    if (subId && !(paymentEvent.creditsToAdd && paymentEvent.creditsToAdd > 0)) {
      const subData = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(subId)}`,
        method: 'GET',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Dodo Payments',
      });
      if (subData?.subscription_id) {
        const subStatus = String(subData?.status || '').trim().toLowerCase();
        const mergedMeta = {
          ...(payment?.metadata || {}),
          ...(subData?.metadata || {}),
        };
        const subEventType =
          subStatus === 'cancelled' || subStatus === 'expired'
            ? 'subscription.cancelled'
            : subStatus === 'paused'
              ? 'subscription.paused'
              : subStatus === 'on_hold'
                ? 'subscription.on_hold'
                : subStatus === 'past_due'
                  ? 'subscription.past_due'
                  : 'subscription.active';
        const subEvent = this.normalizeDodoEventData({
          eventType: subEventType,
          eventId: `sync_${payment?.payment_id || paymentId}`,
          data: {
            ...subData,
            payment_id: payment?.payment_id || paymentId,
            metadata: mergedMeta,
          },
        });
        if (subStatus === 'cancelled' || subStatus === 'expired' || subStatus === 'paused' || subStatus === 'failed') {
          return {
            completed: false,
            cancelled: subStatus === 'cancelled' || subStatus === 'expired',
            status: subStatus,
            event: subEvent,
          };
        }
        return {
          completed: true,
          cancelled: false,
          status,
          event: subEvent,
        };
      }
    }

    return {
      completed: true,
      cancelled: false,
      status,
      event: paymentEvent,
    };
  }

  async enrichWebhookEvent(normalized: NormalizedWebhookEvent): Promise<NormalizedWebhookEvent> {
    if (
      normalized.action === 'refund_completed' &&
      normalized.paymentReferenceId &&
      (!normalized.tenantId || (!normalized.subscriptionId && !normalized.creditsPackCode))
    ) {
      const localPack = await prisma.aiCreditPurchase
        .findFirst({
          where: {
            OR: [
              { paymentId: normalized.paymentReferenceId },
              { referenceId: `dodopayments:${normalized.paymentReferenceId}` },
            ],
          },
          select: { tenantId: true, packCode: true, creditsAdded: true },
        })
        .catch(() => null);
      if (localPack) {
        return {
          ...normalized,
          tenantId: normalized.tenantId || localPack.tenantId,
          creditsPackCode:
            (localPack.packCode as 'credits_1000' | 'credits_5000' | null) || normalized.creditsPackCode,
          creditsToAdd: localPack.creditsAdded,
        };
      }

      if (this.config.apiKey) {
        try {
          const payment = await requestProviderJson({
            fetchImpl: this.fetchImpl,
            url: `${this.config.apiBaseUrl}/payments/${encodeURIComponent(normalized.paymentReferenceId)}`,
            method: 'GET',
            apiKey: this.config.apiKey,
            timeoutMs: this.config.timeoutMs,
            providerLabel: 'Dodo Payments',
          });
          const meta = payment?.metadata || {};
          const subId = payment?.subscription_id
            ? String(payment.subscription_id).trim()
            : Array.isArray(payment?.subscription_ids) && payment.subscription_ids[0]
              ? String(payment.subscription_ids[0]).trim()
              : null;
          const custId = payment?.customer?.customer_id
            ? String(payment.customer.customer_id).trim()
            : payment?.customer_id
              ? String(payment.customer_id).trim()
              : null;
          return {
            ...normalized,
            tenantId:
              normalized.tenantId ||
              (meta?.workspace_id || meta?.tenantId
                ? String(meta.workspace_id || meta.tenantId).trim()
                : null),
            customerId: normalized.customerId || custId,
            subscriptionId: normalized.subscriptionId || subId,
          };
        } catch {
          // Non-fatal fallback if payment lookup unavailable in offline test
        }
      }
    }
    return normalized;
  }

  private normalizeDodoEventData(params: {
    eventType: string;
    eventId: string;
    data: any;
  }): NormalizedWebhookEvent {
    const data = params.data || {};
    const metadata = data?.metadata || {};
    const eventType = params.eventType;
    const eventId = params.eventId;

    const purchaseType = String(metadata?.purchase_type || metadata?.itemKind || '').trim().toLowerCase();
    const isExplicitCreditMeta = purchaseType === 'credit_pack' || purchaseType === 'credits';

    let planCode = isExplicitCreditMeta
      ? null
      : resolveMetadataPlanCode(metadata?.planCode || metadata?.plan_id);
    let billingInterval = resolveMetadataInterval(metadata?.billingInterval);
    let extraSeats = parseOptionalInt(metadata?.extraSeats);
    let packFromMeta = resolveMetadataCreditPack(metadata?.packCode || metadata?.plan_id);
    let creditsFromItems: number | null = null;
    let planMatchedFromCatalog = false;

    const productEntries: Array<{ pid: string; qty: number }> = [];
    if (data?.product_id) productEntries.push({ pid: String(data.product_id), qty: 1 });
    if (Array.isArray(data?.product_cart)) {
      for (const item of data.product_cart) {
        if (item?.product_id) {
          productEntries.push({
            pid: String(item.product_id),
            qty: Math.max(1, parseOptionalInt(item?.quantity) ?? 1),
          });
        }
      }
    }

    for (const entry of productEntries) {
      const catalog = resolveCatalogItemByExternalId(this.config, entry.pid);
      if (!catalog) continue;
      if (catalog.kind === 'plan') {
        planMatchedFromCatalog = true;
        planCode = catalog.planCode || planCode;
        billingInterval = catalog.billingInterval || billingInterval;
      } else if (catalog.kind === 'credits' && catalog.credits) {
        packFromMeta = {
          code: catalog.key as 'credits_1000' | 'credits_5000',
          credits: catalog.credits,
        };
        creditsFromItems = (creditsFromItems ?? 0) + catalog.credits * entry.qty;
      }
    }

    if (Array.isArray(data?.addons)) {
      let foundExtraSeatAddon = false;
      for (const addon of data.addons) {
        const addonId = String(addon?.addon_id || '').trim();
        const catalog = resolveCatalogItemByExternalId(this.config, addonId);
        if (catalog?.kind === 'extra_seat') {
          foundExtraSeatAddon = true;
          extraSeats = parseOptionalInt(addon?.quantity) ?? extraSeats;
        }
      }
      if (!foundExtraSeatAddon && eventType.startsWith('subscription.')) {
        extraSeats = 0;
      }
    }

    const subscriptionId = data?.subscription_id
      ? String(data.subscription_id).trim()
      : Array.isArray(data?.subscription_ids) && data.subscription_ids[0]
        ? String(data.subscription_ids[0]).trim()
        : null;

    // On subscription renewal/payment.succeeded without product_cart, avoid applying stale checkout metadata planCode
    if (
      eventType === 'payment.succeeded' &&
      !planMatchedFromCatalog &&
      subscriptionId &&
      !creditsFromItems &&
      !packFromMeta
    ) {
      planCode = null;
    }

    const rawStatus = String(data?.status || '').trim().toLowerCase();
    let action: NormalizedWebhookEvent['action'] = 'ignore';
    if (
      eventType === 'subscription.active' ||
      eventType === 'subscription.renewed' ||
      eventType === 'subscription.updated' ||
      eventType === 'subscription.plan_changed' ||
      eventType === 'subscription.unpaused'
    ) {
      action =
        rawStatus === 'cancelled' || rawStatus === 'expired'
          ? 'cancel_subscription'
          : rawStatus === 'paused'
            ? 'pause_subscription'
            : rawStatus === 'on_hold'
              ? 'on_hold'
              : rawStatus === 'past_due'
                ? 'past_due'
                : rawStatus === 'failed'
                  ? 'subscription_failed'
                  : 'sync_subscription';
    } else if (eventType === 'subscription.cancelled' || eventType === 'subscription.expired') {
      action = 'cancel_subscription';
    } else if (eventType === 'subscription.paused') {
      action = 'pause_subscription';
    } else if (eventType === 'subscription.on_hold') {
      action = 'on_hold';
    } else if (eventType === 'subscription.past_due') {
      action = 'past_due';
    } else if (eventType === 'subscription.failed') {
      action = 'subscription_failed';
    } else if (eventType === 'payment.succeeded') {
      action = 'payment_completed';
    } else if (eventType === 'payment.failed' && subscriptionId) {
      action = 'past_due';
    } else if (eventType === 'payment.processing' || eventType === 'payment.cancelled') {
      action = 'ignore';
    } else if (eventType === 'refund.succeeded' || eventType === 'dispute.lost') {
      action = 'refund_completed';
    } else if (eventType === 'dispute.opened') {
      action = isExplicitCreditMeta || !subscriptionId ? 'refund_completed' : 'on_hold';
    } else if (eventType === 'refund.failed' || eventType === 'dispute.won') {
      action = 'ignore';
    }

    const customerId = data?.customer?.customer_id
      ? String(data.customer.customer_id).trim()
      : data?.customer_id
        ? String(data.customer_id).trim()
        : null;

    const rawTenantId = metadata?.workspace_id || metadata?.tenantId;

    return {
      provider: 'dodopayments',
      eventId,
      eventType,
      action,
      tenantId: rawTenantId ? String(rawTenantId).trim() : null,
      customerId,
      subscriptionId,
      billingStatus: rawStatus || null,
      planCode,
      billingInterval,
      extraSeats,
      creditsPackCode: packFromMeta?.code || null,
      creditsToAdd:
        eventType === 'refund.succeeded' || eventType === 'dispute.opened' || eventType === 'dispute.lost'
          ? null
          : creditsFromItems ?? packFromMeta?.credits ?? parseOptionalInt(metadata?.credits),
      paymentReferenceId: data?.payment_id
        ? String(data.payment_id).trim()
        : subscriptionId || eventId,
      currentPeriodEnd: parseOptionalDate(data?.next_billing_date),
      cancelAtPeriodEnd: Boolean(data?.cancel_at_next_billing_date),
      itemKind: metadata?.itemKind ? String(metadata.itemKind).trim() : null,
      addedSeats: parseOptionalInt(metadata?.addedSeats),
      upgradeQuotedAtMs: parseOptionalInt(metadata?.upgradeQuotedAt),
      isPartialRefund: Boolean(data?.is_partial),
      hasRemoteScheduledChange:
        data?.scheduled_change === null
          ? false
          : data?.scheduled_change && typeof data.scheduled_change === 'object'
            ? true
            : null,
    };
  }

  verifyAndNormalizeWebhook(params: {
    rawBody: string;
    headers: Record<string, string | string[] | undefined>;
    nowSeconds?: number;
  }): NormalizedWebhookEvent {
    const sigCheck = verifyDodoSignaturePure({
      rawBody: params.rawBody,
      headers: params.headers,
      webhookSecret: this.config.webhookSecret,
      nowSeconds: params.nowSeconds,
    });
    if (!sigCheck.valid) {
      const err: any = new Error(sigCheck.reason || 'Invalid Dodo webhook signature.');
      err.statusCode = 401;
      throw err;
    }

    const payload = JSON.parse(params.rawBody);
    const eventType = String(payload?.type || '').trim();
    const data = payload?.data || {};
    const headerEventId = readHeaderIgnoreCase(params.headers, 'webhook-id').trim();
    const eventId =
      headerEventId ||
      String(data?.refund_id || data?.payment_id || data?.subscription_id || payload?.timestamp || '').trim();

    return this.normalizeDodoEventData({ eventType, eventId, data });
  }

  async listInvoices(params: {
    customerId?: string | null;
    subscriptionId?: string | null;
  }): Promise<BillingInvoiceRecord[]> {
    const filterParam = params.customerId
      ? `customer_id=${encodeURIComponent(params.customerId)}`
      : params.subscriptionId
        ? `subscription_id=${encodeURIComponent(params.subscriptionId)}`
        : '';
    if (!filterParam) return [];

    const rawItems: any[] = [];
    for (let page = 0; page < 5; page += 1) {
      const res = await requestProviderJson({
        fetchImpl: this.fetchImpl,
        url: `${this.config.apiBaseUrl}/payments?${filterParam}&page_size=100&page_number=${page}`,
        method: 'GET',
        apiKey: this.config.apiKey,
        timeoutMs: this.config.timeoutMs,
        providerLabel: 'Dodo Payments',
      });
      const batch = Array.isArray(res?.items)
        ? res.items
        : Array.isArray(res?.data)
          ? res.data
          : [];
      rawItems.push(...batch);
      if (batch.length < 100) break;
    }

    const records: BillingInvoiceRecord[] = [];
    for (const payment of rawItems) {
      const id = String(payment?.payment_id || '').trim();
      if (!id) continue;
      const status = String(payment?.status || 'unknown').trim().toLowerCase();
      const parsed = this.normalizeDodoEventData({
        eventType: 'payment.succeeded',
        eventId: `inv_${id}`,
        data: payment,
      });
      const createdAt = payment?.created_at
        ? new Date(String(payment.created_at)).toISOString()
        : new Date().toISOString();

      records.push({
        id,
        invoiceNumber: payment?.invoice_id ? String(payment.invoice_id).trim() : null,
        status,
        description: formatGatewayInvoiceDescription({
          itemKind: parsed.itemKind,
          planCode: parsed.planCode,
          billingInterval: parsed.billingInterval,
          creditsPackCode: parsed.creditsPackCode,
          creditsToAdd: parsed.creditsToAdd,
          extraSeats: parsed.extraSeats,
          addedSeats: parsed.addedSeats,
        }),
        amountCents: parseOptionalInt(payment?.total_amount) ?? 0,
        taxCents: parseOptionalInt(payment?.tax) ?? 0,
        discountCents: parseOptionalInt(payment?.discount_amount) ?? 0,
        currencyCode:
          String(payment?.currency || 'USD')
            .trim()
            .toUpperCase() || 'USD',
        createdAt,
        billedAt: createdAt,
        downloadable: status === 'succeeded',
        provider: 'dodopayments',
      });
    }

    records.sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    return records;
  }

  async getInvoiceDownload(params: {
    transactionId: string;
    expectedTenantId: string;
    sub: { billingCustomerId?: string | null; billingSubscriptionId?: string | null } | null;
  }): Promise<BillingInvoiceDownloadResult> {
    const payment = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/payments/${encodeURIComponent(params.transactionId)}`,
      method: 'GET',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
    });
    const cleanPayId = String(payment?.payment_id || '').trim();
    if (!cleanPayId) {
      const err: any = new Error('Invoice payment not found.');
      err.statusCode = 404;
      throw err;
    }

    const metadata = payment?.metadata || {};
    const custId = payment?.customer?.customer_id
      ? String(payment.customer.customer_id).trim()
      : payment?.customer_id
        ? String(payment.customer_id).trim()
        : null;
    const subId = payment?.subscription_id
      ? String(payment.subscription_id).trim()
      : Array.isArray(payment?.subscription_ids) && payment.subscription_ids[0]
        ? String(payment.subscription_ids[0]).trim()
        : null;
    const owned = isInvoiceOwnedByTenant(
      {
        tenantId:
          String(metadata?.tenantId || metadata?.workspace_id || '').trim() || null,
        customerId: custId,
        subscriptionId: subId,
      },
      params.expectedTenantId,
      params.sub
    );
    if (!owned) {
      const err: any = new Error('Invoice does not belong to the active workspace.');
      err.statusCode = 403;
      throw err;
    }

    const pdf = await requestProviderBinary({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/invoices/payments/${encodeURIComponent(cleanPayId)}`,
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
    });
    return {
      kind: 'buffer',
      filename: `squadpipe-invoice-${cleanPayId}.pdf`,
      contentType: pdf.contentType || 'application/pdf',
      data: pdf.buffer,
    };
  }
}

export class PaymentGatewayService {
  private readonly fetchImpl: FetchLike;
  private readonly getEnv: () => NodeJS.ProcessEnv;
  private readonly customSendUpgradeConfirmationEmail?: (
    notice: UpgradeConfirmationNotice
  ) => Promise<void> | void;

  constructor(deps?: {
    fetchImpl?: FetchLike;
    getEnv?: () => NodeJS.ProcessEnv;
    sendUpgradeConfirmationEmail?: (notice: UpgradeConfirmationNotice) => Promise<void> | void;
  }) {
    this.fetchImpl = deps?.fetchImpl || ((url, init) => fetch(url, init));
    this.getEnv = deps?.getEnv || (() => process.env);
    this.customSendUpgradeConfirmationEmail = deps?.sendUpgradeConfirmationEmail;
  }

  private buildAdapter(config: ResolvedPaymentConfig): PaymentGatewayAdapter {
    if (config.provider === 'paddle') {
      return new PaddleBillingAdapter(config, this.fetchImpl);
    }
    if (config.provider === 'dodopayments') {
      return new DodoPaymentsAdapter(config, this.fetchImpl);
    }
    const err: any = new Error('Self-serve billing checkout is disabled on this workspace server.');
    err.statusCode = 503;
    throw err;
  }

  private resolveConfiguredGateway(): {
    config: ResolvedPaymentConfig;
    adapter: PaymentGatewayAdapter;
  } {
    const config = resolvePaymentConfig(this.getEnv());
    if (config.provider === 'none' || !config.configured) {
      const err: any = new Error(
        'Payment gateway is not enabled in server configuration yet. Contact sales or configure PAYMENT_PROVIDER.'
      );
      err.statusCode = 503;
      throw err;
    }
    return { config, adapter: this.buildAdapter(config) };
  }

  private usesSeparateSeatSubscriptionModel(_config: ResolvedPaymentConfig): boolean {
    return false;
  }

  private parseSeatSubscriptionRecord(rawEventType?: string | null): {
    subscriptionId: string;
    customerId?: string | null;
    billingInterval: 'monthly' | 'annual';
    seats: number;
    status: string;
    currentPeriodEnd?: string | null;
    cancelAtPeriodEnd?: boolean;
    scheduledSeats?: number | null;
    scheduledEffectiveAt?: string | null;
    initialRecorded?: boolean;
  } | null {
    const raw = String(rawEventType || '');
    if (!raw.startsWith('seat_sub_state:')) return null;
    try {
      const parsed = JSON.parse(raw.slice('seat_sub_state:'.length));
      if (!parsed || typeof parsed !== 'object' || !parsed.subscriptionId) return null;
      return {
        subscriptionId: String(parsed.subscriptionId).trim(),
        customerId: parsed.customerId ? String(parsed.customerId).trim() : null,
        billingInterval: parsed.billingInterval === 'annual' ? 'annual' : 'monthly',
        seats: Math.max(0, Math.floor(Number(parsed.seats) || 0)),
        status: String(parsed.status || 'active').trim().toLowerCase(),
        currentPeriodEnd: parsed.currentPeriodEnd ? String(parsed.currentPeriodEnd) : null,
        cancelAtPeriodEnd: Boolean(parsed.cancelAtPeriodEnd),
        scheduledSeats:
          parsed.scheduledSeats !== null && parsed.scheduledSeats !== undefined
            ? Math.max(0, Math.floor(Number(parsed.scheduledSeats) || 0))
            : null,
        scheduledEffectiveAt: parsed.scheduledEffectiveAt
          ? String(parsed.scheduledEffectiveAt)
          : null,
        initialRecorded: Boolean(parsed.initialRecorded),
      };
    } catch {
      return null;
    }
  }

  private async getSeatSubscriptionRecord(
    dbOrTx: any,
    provider: PaymentProviderName,
    tenantId: string
  ) {
    if (
      !tenantId ||
      provider === 'none' ||
      typeof dbOrTx?.paymentWebhookEvent?.findFirst !== 'function'
    ) {
      return null;
    }
    const row = await dbOrTx.paymentWebhookEvent
      .findFirst({
        where: {
          provider,
          eventId: `active_seat_sub:${tenantId}`,
        },
        select: { eventType: true },
      })
      .catch(() => null);
    return this.parseSeatSubscriptionRecord(row?.eventType);
  }

  private async saveSeatSubscriptionRecord(
    tx: any,
    params: {
      provider: Exclude<PaymentProviderName, 'none'>;
      tenantId: string;
      record: {
        subscriptionId: string;
        customerId?: string | null;
        billingInterval: 'monthly' | 'annual';
        seats: number;
        status: string;
        currentPeriodEnd?: string | null;
        cancelAtPeriodEnd?: boolean;
        scheduledSeats?: number | null;
        scheduledEffectiveAt?: string | null;
        initialRecorded?: boolean;
      };
    }
  ): Promise<void> {
    if (!params.tenantId || !params.record?.subscriptionId) return;
    const stateEventId = `active_seat_sub:${params.tenantId}`;
    const serialized = `seat_sub_state:${JSON.stringify(params.record)}`;

    if (typeof tx?.paymentWebhookEvent?.upsert === 'function') {
      await tx.paymentWebhookEvent
        .upsert({
          where: {
            provider_eventId: {
              provider: params.provider,
              eventId: stateEventId,
            },
          },
          create: {
            provider: params.provider,
            eventId: stateEventId,
            eventType: serialized,
            tenantId: params.tenantId,
            payloadHash: params.record.subscriptionId,
          },
          update: {
            eventType: serialized,
            tenantId: params.tenantId,
            payloadHash: params.record.subscriptionId,
            processedAt: new Date(),
          },
        })
        .catch(() => null);
    } else if (typeof tx?.paymentWebhookEvent?.findFirst === 'function') {
      const existing = await tx.paymentWebhookEvent
        .findFirst({
          where: { provider: params.provider, eventId: stateEventId },
        })
        .catch(() => null);
      if (existing) {
        if (typeof tx.paymentWebhookEvent?.update === 'function' && existing.id) {
          await tx.paymentWebhookEvent
            .update({
              where: { id: existing.id },
              data: {
                eventType: serialized,
                tenantId: params.tenantId,
                payloadHash: params.record.subscriptionId,
                processedAt: new Date(),
              },
            })
            .catch(() => null);
        } else {
          existing.eventType = serialized;
          existing.tenantId = params.tenantId;
          existing.payloadHash = params.record.subscriptionId;
          existing.processedAt = new Date();
        }
      } else if (typeof tx.paymentWebhookEvent?.create === 'function') {
        await tx.paymentWebhookEvent
          .create({
            data: {
              provider: params.provider,
              eventId: stateEventId,
              eventType: serialized,
              tenantId: params.tenantId,
              payloadHash: params.record.subscriptionId,
            },
          })
          .catch(() => null);
      }
    }

    await this.claimIdempotentWebhookMarker(tx, {
      provider: params.provider,
      eventId: `seat_sub_ref:${params.record.subscriptionId}`,
      eventType: 'seat_sub_ref',
      tenantId: params.tenantId,
    });
  }

  private async findTenantBySeatSubscriptionId(
    tx: any,
    provider: Exclude<PaymentProviderName, 'none'>,
    subscriptionId: string
  ): Promise<string | null> {
    if (!subscriptionId || typeof tx?.paymentWebhookEvent?.findFirst !== 'function') {
      return null;
    }
    const refRow = await tx.paymentWebhookEvent
      .findFirst({
        where: { provider, eventId: `seat_sub_ref:${subscriptionId}` },
        select: { tenantId: true },
      })
      .catch(() => null);
    return refRow?.tenantId || null;
  }

  private async resolveActiveUpgradeCredit(params: {
    config: ResolvedPaymentConfig;
    adapter: PaymentGatewayAdapter;
    sub: any;
    targetPlanCode: SelfServePlanCode;
    targetInterval: 'monthly' | 'annual';
    targetExtraSeats: number;
    hasActiveLegacySeatSub?: boolean;
    planExternalId: string;
    extraSeatExternalId?: string;
    targetSubtotalCents: number;
  }): Promise<{
    isUpgradeFromActive: boolean;
    currentPlanCode: string;
    currentPlanName: string;
    currentInterval: 'monthly' | 'annual';
    currentExtraSeats: number;
    currentRecurringCents: number;
    unusedCreditCents: number;
    appliedCreditCents: number;
    estimatedDueTodayCents: number;
    proratedNewPlanChargeCents?: number;
    immediateTaxCents?: number;
    immediateTotalCents?: number;
    isDirectSubscriptionUpdate?: boolean;
    currencyCode: string;
    creditSource: 'gateway_preview' | 'period_estimate' | 'none';
  }> {
    const currentPlanCode = String(params.sub?.plan?.code || 'free');
    const currentPlanName = String(params.sub?.plan?.name || 'Trial');
    const currentInterval: 'monthly' | 'annual' =
      params.sub?.billingInterval === 'annual' ? 'annual' : 'monthly';
    const currentExtraSeats = Math.max(0, Number(params.sub?.purchasedExtraSeats ?? 0) || 0);
    const seatsIncludedInPlanCredit =
      this.usesSeparateSeatSubscriptionModel(params.config) || params.hasActiveLegacySeatSub
        ? 0
        : currentExtraSeats;
    const currentRecurringCents = resolveSelfServeRecurringCents({
      planCode: currentPlanCode,
      billingInterval: currentInterval,
      extraSeats: seatsIncludedInPlanCredit,
    });

    const isUpgradeFromActive = Boolean(
      params.sub?.billingSubscriptionId &&
        params.sub.billingStatus === 'active' &&
        params.sub.billingProvider === params.config.provider &&
        params.sub.billingEnvironment === params.config.paymentEnvironment
    );

    if (!isUpgradeFromActive) {
      return {
        isUpgradeFromActive: false,
        currentPlanCode,
        currentPlanName,
        currentInterval,
        currentExtraSeats,
        currentRecurringCents,
        unusedCreditCents: 0,
        appliedCreditCents: 0,
        estimatedDueTodayCents: params.targetSubtotalCents,
        currencyCode: 'USD',
        creditSource: 'none',
      };
    }

    if (
      params.config.provider === 'paddle' &&
      typeof params.adapter.previewSubscriptionUpdate === 'function'
    ) {
      try {
        const directPreview = await params.adapter.previewSubscriptionUpdate({
          subscriptionId: params.sub.billingSubscriptionId,
          planExternalId: params.planExternalId,
          extraSeatExternalId:
            params.targetExtraSeats > 0 ? params.extraSeatExternalId : undefined,
          extraSeats: params.targetExtraSeats,
          prorationMode: 'prorated_immediately',
        });
        if (directPreview) {
          const proratedNewPlanChargeCents = Math.max(0, directPreview.rawChargeSubtotalCents);
          const unusedCreditCents = Math.max(0, directPreview.unusedCreditCents);
          const appliedCreditCents = Math.min(
            unusedCreditCents,
            proratedNewPlanChargeCents || params.targetSubtotalCents
          );
          return {
            isUpgradeFromActive: true,
            currentPlanCode,
            currentPlanName,
            currentInterval,
            currentExtraSeats,
            currentRecurringCents,
            unusedCreditCents,
            appliedCreditCents,
            estimatedDueTodayCents: directPreview.immediateSubtotalCents,
            proratedNewPlanChargeCents,
            immediateTaxCents: directPreview.immediateTaxCents,
            immediateTotalCents: directPreview.immediateTotalCents,
            isDirectSubscriptionUpdate: true,
            currencyCode: directPreview.currencyCode || 'USD',
            creditSource: 'gateway_preview',
          };
        }
      } catch (err: any) {
        console.warn(
          '[PaymentGateway] Paddle direct subscription update preview failed, falling back to credit estimate:',
          err?.message || err
        );
      }
    }

    let unusedCreditCents = 0;
    let currencyCode = 'USD';
    let creditSource: 'gateway_preview' | 'period_estimate' | 'none' = 'none';
    let authoritativeGatewayCredit = false;
    let cachedActiveDiscount: { type: string; amount: number } | null | undefined;
    const loadDiscountOnce = async () => {
      if (cachedActiveDiscount !== undefined) return cachedActiveDiscount;
      if (typeof params.adapter.getActiveSubscriptionDiscount === 'function') {
        try {
          cachedActiveDiscount = await params.adapter.getActiveSubscriptionDiscount(
            params.sub.billingSubscriptionId
          );
        } catch {
          cachedActiveDiscount = null;
        }
      } else {
        cachedActiveDiscount = null;
      }
      return cachedActiveDiscount;
    };
    const applySubscriptionDiscount = (rawCents: number, seatsCount: number, discount: { type: string; amount: number } | null) => {
      if (!discount || discount.amount <= 0 || rawCents <= 0) return rawCents;
      const discountType = String(discount.type || '').trim().toLowerCase();
      if (discountType === 'percentage') {
        const pct = Math.min(100, discount.amount);
        return Math.max(0, Math.round((rawCents * (100 - pct)) / 100));
      }
      if (discountType === 'flat') {
        return Math.max(0, rawCents - Math.round(discount.amount));
      }
      if (discountType === 'flat_per_seat') {
        return Math.max(0, rawCents - Math.round(discount.amount) * (1 + seatsCount));
      }
      return rawCents;
    };

    if (typeof params.adapter.previewSubscriptionCredit === 'function') {
      try {
        const preview = await params.adapter.previewSubscriptionCredit({
          subscriptionId: params.sub.billingSubscriptionId,
          planExternalId: params.planExternalId,
          extraSeatExternalId: params.extraSeatExternalId,
          extraSeats: params.targetExtraSeats,
        });
        if (preview) {
          if (preview.unusedCreditCents > 0) {
            unusedCreditCents = preview.unusedCreditCents;
            currencyCode = preview.currencyCode || 'USD';
            creditSource = 'gateway_preview';
            authoritativeGatewayCredit = true;
          } else if (preview.authoritative) {
            unusedCreditCents = 0;
            currencyCode = preview.currencyCode || 'USD';
            creditSource = 'gateway_preview';
            authoritativeGatewayCredit = true;
          }
        }
      } catch (err: any) {
        console.warn(
          '[PaymentGateway] Subscription credit preview failed, using cycle estimate fallback:',
          err?.message || err
        );
      }
    }

    if (!authoritativeGatewayCredit && unusedCreditCents === 0 && currentRecurringCents > 0) {
      const activeDiscount = await loadDiscountOnce();
      const effectiveRecurringCents = applySubscriptionDiscount(
        currentRecurringCents,
        seatsIncludedInPlanCredit,
        activeDiscount
      );

      const estimated = computeRemainingPeriodCreditCents({
        recurringCents: effectiveRecurringCents,
        currentPeriodEnd: params.sub?.billingCurrentPeriodEnd,
        billingInterval: currentInterval,
      });
      if (estimated > 0) {
        unusedCreditCents = estimated;
        creditSource = 'period_estimate';
      }
    }

    // Legacy single-subscription add-on fallback (when targetExtraSeats are carried on the same sub)
    if (
      !this.usesSeparateSeatSubscriptionModel(params.config) &&
      !params.hasActiveLegacySeatSub &&
      params.targetExtraSeats > 0 &&
      creditSource === 'gateway_preview' &&
      currentExtraSeats > 0 &&
      params.sub?.billingCurrentPeriodEnd &&
      typeof (prisma as any)?.paymentWebhookEvent?.findMany === 'function'
    ) {
      try {
        const periodEnd = new Date(params.sub.billingCurrentPeriodEnd);
        const cycleMs = (currentInterval === 'annual' ? 365 : 30) * 24 * 60 * 60 * 1000;
        const cycleStart = new Date(periodEnd.getTime() - cycleMs);
        const tenantIdForCredit = String(params.sub?.tenantId || '').trim();
        if (tenantIdForCredit && periodEnd.getTime() > Date.now()) {
          const seatEvents = await (prisma as any).paymentWebhookEvent
            .findMany({
              where: {
                tenantId: tenantIdForCredit,
                provider: params.config.provider,
                processedAt: { gte: cycleStart },
                OR: [
                  { eventType: { startsWith: 'extra_seats_addon.applied:' } },
                  { eventId: { startsWith: 'addon_refunded:' } },
                ],
              },
              select: { eventId: true, eventType: true },
            })
            .catch(() => []);
          const refundedPayIds = new Set<string>();
          for (const ev of Array.isArray(seatEvents) ? seatEvents : []) {
            const eid = String(ev?.eventId || '');
            if (eid.startsWith('addon_refunded:')) {
              refundedPayIds.add(eid.slice('addon_refunded:'.length).trim());
            }
          }
          let oneTimeCycleSeats = 0;
          for (const ev of Array.isArray(seatEvents) ? seatEvents : []) {
            const etype = String(ev?.eventType || '');
            const eid = String(ev?.eventId || '');
            if (!etype.startsWith('extra_seats_addon.applied:')) continue;
            const payId = eid.startsWith('addon_applied:')
              ? eid.slice('addon_applied:'.length).trim()
              : eid;
            if (payId && refundedPayIds.has(payId)) continue;
            const added = Math.max(
              0,
              parseOptionalInt(etype.slice('extra_seats_addon.applied:'.length)) ?? 0
            );
            oneTimeCycleSeats += added;
          }
          oneTimeCycleSeats = Math.min(currentExtraSeats, oneTimeCycleSeats);
          if (oneTimeCycleSeats > 0) {
            const seatKey: BillingCatalogKey =
              currentInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
            const seatUnitCents = BILLING_CATALOG_META[seatKey]?.priceCents ?? 3500;
            const activeDiscount = await loadDiscountOnce();
            const rawAddonRecurringCents = oneTimeCycleSeats * seatUnitCents;
            const effectiveAddonRecurringCents =
              activeDiscount?.type === 'percentage' && activeDiscount.amount > 0
                ? Math.max(
                    0,
                    Math.round(
                      (rawAddonRecurringCents * (100 - Math.min(100, activeDiscount.amount))) / 100
                    )
                  )
                : rawAddonRecurringCents;
            const addonRemainingCredit = computeRemainingPeriodCreditCents({
              recurringCents: effectiveAddonRecurringCents,
              currentPeriodEnd: periodEnd,
              billingInterval: currentInterval,
            });
            const fullRecurringEffective = applySubscriptionDiscount(
              currentRecurringCents,
              currentExtraSeats,
              activeDiscount
            );
            const fullCycleCreditCap = computeRemainingPeriodCreditCents({
              recurringCents: fullRecurringEffective,
              currentPeriodEnd: periodEnd,
              billingInterval: currentInterval,
            });
            if (addonRemainingCredit > 0) {
              const combinedCredit = unusedCreditCents + addonRemainingCredit;
              unusedCreditCents =
                fullCycleCreditCap > 0 ? Math.min(fullCycleCreditCap, combinedCredit) : combinedCredit;
            }
          }
        }
      } catch {
        // Non-fatal fallback to gateway preview credit alone
      }
    }

    const isDirectSubUpdate =
      params.config.provider === 'paddle' &&
      typeof params.adapter.applySubscriptionUpdate === 'function';
    const proratedTargetFallbackCents =
      isDirectSubUpdate && currentInterval === params.targetInterval
        ? computeRemainingPeriodCreditCents({
            recurringCents: params.targetSubtotalCents,
            currentPeriodEnd: params.sub?.billingCurrentPeriodEnd,
            billingInterval: currentInterval,
          }) || params.targetSubtotalCents
        : params.targetSubtotalCents;
    const appliedCreditCents = Math.min(unusedCreditCents, proratedTargetFallbackCents);
    const estimatedDueTodayCents = Math.max(0, proratedTargetFallbackCents - appliedCreditCents);

    return {
      isUpgradeFromActive: true,
      currentPlanCode,
      currentPlanName,
      currentInterval,
      currentExtraSeats,
      currentRecurringCents,
      unusedCreditCents,
      appliedCreditCents,
      estimatedDueTodayCents,
      ...(isDirectSubUpdate
        ? {
            proratedNewPlanChargeCents: proratedTargetFallbackCents,
            immediateTaxCents: 0,
            immediateTotalCents: estimatedDueTodayCents,
            isDirectSubscriptionUpdate: true,
          }
        : {}),
      currencyCode,
      creditSource,
    };
  }

  private async validatePlanTargetAndResolveCatalog(params: {
    tenantId: string;
    config: ResolvedPaymentConfig;
    planCode: SelfServePlanCode;
    billingInterval?: 'monthly' | 'annual';
    extraSeats?: number;
  }) {
    const planCode = params.planCode;
    if (planCode !== 'starter' && planCode !== 'growth' && planCode !== 'enterprise') {
      const err: any = new Error('Self-serve checkout supports starter, growth, or enterprise plans only.');
      err.statusCode = 400;
      throw err;
    }

    const policy = await planEnforcementService.getPolicySnapshot(params.tenantId);
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId: params.tenantId },
      include: { plan: true },
    });

    const seatMeta = SELF_SERVE_PLAN_SEATS[planCode];
    const interval: 'monthly' | 'annual' =
      params.billingInterval === 'annual' ? 'annual' : 'monthly';
    const rawExtra = parseOptionalInt(params.extraSeats) ?? 0;
    const ctx = this.getCurrentSubscriptionChangeContext(sub, params.config);
    const isSamePlanAndIntervalSeatBump = Boolean(
      ctx.isActivePaid &&
        ctx.currentPlanCode === planCode &&
        ctx.currentInterval === interval &&
        rawExtra > ctx.currentExtraSeats
    );
    const isPlanOrIntervalChange = Boolean(
      ctx.isActivePaid && (ctx.currentPlanCode !== planCode || ctx.currentInterval !== interval)
    );
    const extraSeats =
      this.usesSeparateSeatSubscriptionModel(params.config) && !isSamePlanAndIntervalSeatBump
        ? 0
        : isPlanOrIntervalChange
          ? Math.max(ctx.currentExtraSeats, Math.max(0, rawExtra))
          : ctx.isActivePaid && params.extraSeats === undefined
            ? ctx.currentExtraSeats
            : Math.max(0, rawExtra);

    const catalogKey: BillingCatalogKey = `${planCode}_${interval}`;
    const externalId = params.config.catalogIds[catalogKey];
    if (!externalId) {
      const err: any = new Error(
        `Billing catalog ID missing for ${catalogKey} (${params.config.paymentEnvironment}).`
      );
      err.statusCode = 503;
      throw err;
    }

    const seatCatalogKey: BillingCatalogKey =
      interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
    const extraSeatExternalId = params.config.catalogIds[seatCatalogKey];

    if (extraSeats > 0 && !extraSeatExternalId) {
      const err: any = new Error(
        `Extra seat catalog ID missing for ${seatCatalogKey} (${params.config.paymentEnvironment}).`
      );
      err.statusCode = 503;
      throw err;
    }

    const currentSeatCap =
      policy.includedUsers !== null && policy.includedUsers !== undefined
        ? policy.includedUsers + (policy.purchasedExtraSeats ?? 0)
        : Number.POSITIVE_INFINITY;
    const effectivePostSwitchExtraSeats = this.usesSeparateSeatSubscriptionModel(params.config)
      ? Math.max(0, sub?.purchasedExtraSeats ?? 0)
      : extraSeats;
    const targetSeatCap = seatMeta.included + effectivePostSwitchExtraSeats;
    const isCanceledWorkspace =
      String(sub?.billingStatus || '').trim().toLowerCase() === 'canceled';
    if (targetSeatCap < currentSeatCap || isCanceledWorkspace) {
      await this.assertActiveUsersWithinTargetSeats({
        tenantId: params.tenantId,
        targetSeatCap,
        actionLabel: isCanceledWorkspace
          ? `reactivate on ${SELF_SERVE_PLAN_LABELS[planCode]} (${targetSeatCap} seats)`
          : `switch to ${SELF_SERVE_PLAN_LABELS[planCode]} (${targetSeatCap} seats)`,
      });
    }

    const targetSubtotalCents = resolveSelfServeRecurringCents({
      planCode,
      billingInterval: interval,
      extraSeats,
    });
    const legacySeatSub =
      params.config.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(prisma, params.config.provider, params.tenantId)
        : null;
    const hasActiveLegacySeatSub = Boolean(
      legacySeatSub?.subscriptionId && legacySeatSub.status !== 'canceled'
    );
    const gatewayExtraSeats = hasActiveLegacySeatSub ? 0 : extraSeats;
    const gatewayTargetSubtotalCents = hasActiveLegacySeatSub
      ? resolveSelfServeRecurringCents({ planCode, billingInterval: interval, extraSeats: 0 })
      : targetSubtotalCents;

    return {
      policy,
      sub,
      planCode,
      interval,
      extraSeats,
      gatewayExtraSeats,
      hasActiveLegacySeatSub,
      catalogKey,
      externalId,
      extraSeatExternalId,
      targetSubtotalCents: gatewayTargetSubtotalCents,
    };
  }

  /**
   * Blocks self-serve plan/seat mutations when the active gateway subscription is paused,
   * on hold, or past due so tenants cannot accrue free DB seats or duplicate subscriptions.
   */
  private assertGatewaySubscriptionMutable(sub: any, config: ResolvedPaymentConfig): void {
    const hasSameGatewaySub = Boolean(
      sub?.billingSubscriptionId &&
        sub.billingProvider === config.provider &&
        sub.billingEnvironment === config.paymentEnvironment
    );
    if (!hasSameGatewaySub) return;

    const currentPlan =
      sub.plan?.code && sub.plan.code !== 'free' && sub.plan.code !== 'custom'
        ? sub.plan.code
        : 'starter';

    if (sub.billingStatus === 'paused') {
      throw createPlanUpgradeError({
        code: 'SUBSCRIPTION_SUSPENDED',
        statusCode: 403,
        limitType: 'subscription_paused',
        requiredPlan: currentPlan,
        message:
          'Your subscription is currently paused. Unpause your subscription under Manage Billing & Invoices before changing plans or seats.',
      });
    }

    if (sub.billingStatus === 'on_hold' || sub.billingStatus === 'past_due') {
      throw createPlanUpgradeError({
        code: 'SUBSCRIPTION_SUSPENDED',
        statusCode: 403,
        limitType: 'subscription_on_hold',
        requiredPlan: currentPlan,
        message:
          'Your subscription payment requires attention. Update your payment method under Manage Billing & Invoices before changing plans or seats.',
      });
    }
  }

  /**
   * Stops seat reductions, plan downgrades, or plan cancellations when active/invited team members
   * still exceed the remaining seat allowance, directing admins to Team Management first.
   */
  private async assertActiveUsersWithinTargetSeats(params: {
    tenantId: string;
    targetSeatCap: number;
    actionLabel: string;
    singleOwnerOnly?: boolean;
  }): Promise<void> {
    const activeUsersCount = await prisma.user.count({
      where: { tenantId: params.tenantId, status: { in: ['ACTIVE', 'INVITED'] } },
    });
    if (activeUsersCount > params.targetSeatCap) {
      const overflowUsers = activeUsersCount - params.targetSeatCap;
      const err: any = new Error(
        params.singleOwnerOnly
          ? `Cannot ${params.actionLabel}: ${activeUsersCount} active/invited users are currently in the workspace (${overflowUsers} team ${overflowUsers === 1 ? 'member' : 'members'} besides the primary admin). Remove or suspend at least ${overflowUsers} user${overflowUsers === 1 ? '' : 's'} from Team Management first.`
          : `Cannot ${params.actionLabel}: ${activeUsersCount} active/invited users are currently in the system. Remove or suspend at least ${overflowUsers} user${overflowUsers === 1 ? '' : 's'} from Team Management first.`
      );
      err.statusCode = 400;
      err.code = 'ACTIVE_USERS_EXCEED_SEAT_LIMIT';
      throw err;
    }
  }

  private buildImmediateCancellationResetData(
    freePlanId: string | null | undefined,
    existingTrialStartedAt?: Date | string | null
  ) {
    const now = new Date();
    const expiredEnd = new Date(now.getTime() - 1000);
    const graceEnd = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);
    return {
      ...(freePlanId ? { planId: freePlanId } : {}),
      purchasedExtraSeats: 0,
      billingStatus: 'canceled',
      billingSubscriptionId: null,
      billingCancelAtPeriodEnd: false,
      billingInterval: null,
      billingCurrentPeriodEnd: null,
      scheduledPlanCode: null,
      scheduledBillingInterval: null,
      scheduledExtraSeats: null,
      scheduledChangeEffectiveAt: null,
      trialStartedAt: existingTrialStartedAt || new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
      trialEndsAt: expiredEnd,
      trialReadOnlyEndsAt: graceEnd,
      trialWarningStage: 2,
    };
  }

  private isGatewaySubscriptionActive(sub: any, config: ResolvedPaymentConfig): boolean {
    return Boolean(
      sub?.billingSubscriptionId &&
        sub.billingStatus === 'active' &&
        sub.billingProvider === config.provider &&
        sub.billingEnvironment === config.paymentEnvironment
    );
  }

  private getCurrentSubscriptionChangeContext(sub: any, config: ResolvedPaymentConfig) {
    const currentPlanCode = String(sub?.plan?.code || 'free').trim().toLowerCase();
    const currentInterval: 'monthly' | 'annual' =
      sub?.billingInterval === 'annual' ? 'annual' : 'monthly';
    const currentExtraSeats = Math.max(0, Number(sub?.purchasedExtraSeats ?? 0) || 0);
    const isActivePaid =
      this.isGatewaySubscriptionActive(sub, config) ||
      (currentPlanCode !== 'free' &&
        currentPlanCode !== 'custom' &&
        sub?.billingStatus !== 'canceled' &&
        Boolean(sub?.billingCurrentPeriodEnd));

    return { currentPlanCode, currentInterval, currentExtraSeats, isActivePaid };
  }

  async previewCheckoutForTenant(params: {
    tenantId: string;
    input: {
      planCode: SelfServePlanCode;
      billingInterval?: 'monthly' | 'annual';
      extraSeats?: number;
    };
  }): Promise<CheckoutPreviewSummary> {
    const { config, adapter } = this.resolveConfiguredGateway();
    if (!config.selfServeEnabled) {
      const err: any = new Error('Self-serve billing checkout is disabled on this workspace server.');
      err.statusCode = 503;
      throw err;
    }
    const resolved = await this.validatePlanTargetAndResolveCatalog({
      tenantId: params.tenantId,
      config,
      planCode: params.input.planCode,
      billingInterval: params.input.billingInterval,
      extraSeats: params.input.extraSeats,
    });

    this.assertGatewaySubscriptionMutable(resolved.sub, config);
    const ctx = this.getCurrentSubscriptionChangeContext(resolved.sub, config);
    const changeKind = classifyPlanChangePure({
      isActivePaid: ctx.isActivePaid,
      currentPlanCode: ctx.currentPlanCode,
      currentInterval: ctx.currentInterval,
      currentExtraSeats: ctx.currentExtraSeats,
      targetPlanCode: resolved.planCode,
      targetInterval: resolved.interval,
      targetExtraSeats: resolved.extraSeats,
    });

    if (changeKind === 'downgrade') {
      const err: any = new Error(
        ctx.currentInterval === 'annual' && resolved.interval === 'monthly'
          ? 'Moving from an Annual plan to a Monthly plan takes effect after your current annual term ends and does not require checkout.'
          : 'Downgrades take effect automatically at the end of your current billing period and do not require checkout.'
      );
      err.statusCode = 400;
      throw err;
    }
    if (changeKind === 'addon_seats') {
      const err: any = new Error(
        'Adding extra seats updates your current plan add-ons directly without full-plan replacement checkout.'
      );
      err.statusCode = 400;
      throw err;
    }

    const creditSummary = await this.resolveActiveUpgradeCredit({
      config,
      adapter,
      sub: resolved.sub,
      targetPlanCode: resolved.planCode,
      targetInterval: resolved.interval,
      targetExtraSeats: resolved.gatewayExtraSeats,
      hasActiveLegacySeatSub: resolved.hasActiveLegacySeatSub,
      planExternalId: resolved.externalId,
      extraSeatExternalId: resolved.extraSeatExternalId,
      targetSubtotalCents: resolved.targetSubtotalCents,
    });

    const targetPlanLabel = SELF_SERVE_PLAN_LABELS[resolved.planCode];

    return {
      provider: config.provider as Exclude<PaymentProviderName, 'none'>,
      paymentEnvironment: config.paymentEnvironment,
      isUpgradeFromActive: creditSummary.isUpgradeFromActive,
      requiresCheckout: true,
      currentPlanCode: creditSummary.currentPlanCode,
      currentPlanName: creditSummary.currentPlanName,
      currentBillingInterval: creditSummary.currentInterval,
      currentExtraSeats: creditSummary.currentExtraSeats,
      currentRecurringCents: creditSummary.currentRecurringCents,
      targetPlanCode: resolved.planCode,
      targetPlanName: targetPlanLabel,
      targetBillingInterval: resolved.interval,
      targetExtraSeats: resolved.extraSeats,
      targetSubtotalCents: resolved.targetSubtotalCents,
      unusedCreditCents: creditSummary.unusedCreditCents,
      appliedCreditCents: creditSummary.appliedCreditCents,
      estimatedDueTodayCents: creditSummary.estimatedDueTodayCents,
      ...(creditSummary.proratedNewPlanChargeCents !== undefined
        ? { proratedNewPlanChargeCents: creditSummary.proratedNewPlanChargeCents }
        : {}),
      ...(creditSummary.immediateTaxCents !== undefined
        ? { immediateTaxCents: creditSummary.immediateTaxCents }
        : {}),
      ...(creditSummary.immediateTotalCents !== undefined
        ? { immediateTotalCents: creditSummary.immediateTotalCents }
        : {}),
      ...(creditSummary.isDirectSubscriptionUpdate ? { isDirectSubscriptionUpdate: true } : {}),
      currencyCode: creditSummary.currencyCode,
      creditSource: creditSummary.creditSource,
      currentPeriodEnd: resolved.sub?.billingCurrentPeriodEnd
        ? new Date(resolved.sub.billingCurrentPeriodEnd).toISOString()
        : null,
    };
  }

  async createCheckoutForTenant(params: {
    tenantId: string;
    userEmail: string;
    userName: string;
    input: CreateCheckoutInput;
  }): Promise<{
    provider: Exclude<PaymentProviderName, 'none'>;
    paymentEnvironment: PaymentEnvironmentName;
    checkoutUrl: string | null;
    sessionId: string;
    customerAuthToken?: string | null;
    balanceAdjustmentCents?: number;
    rawChargeSubtotalCents?: number;
    estimatedDueTodayCents?: number;
    immediateTotalCents?: number;
    targetSubtotalCents?: number;
    isPlanSwitch?: boolean;
    isUpgradeCreditCheckout?: boolean;
    completedDirectly?: boolean;
    isDirectSubscriptionUpdate?: boolean;
  }> {
    const { config, adapter } = this.resolveConfiguredGateway();
    if (!config.selfServeEnabled) {
      const err: any = new Error('Self-serve billing checkout is disabled on this workspace server.');
      err.statusCode = 503;
      throw err;
    }
    const policy = await planEnforcementService.getPolicySnapshot(params.tenantId);

    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId: params.tenantId },
      include: { plan: true },
    });

    const reusableCustomerId =
      sub?.billingCustomerId &&
      sub.billingProvider === config.provider &&
      sub.billingEnvironment === config.paymentEnvironment
        ? sub.billingCustomerId
        : null;

    const baseFrontend = (this.getEnv().FRONTEND_URL || 'https://app.squadpipe.com').replace(/\/+$/, '');
    const safeReturnPath =
      params.input.returnPath && params.input.returnPath.startsWith('/')
        ? params.input.returnPath
        : '/billing';
    const returnUrl =
      config.provider === 'dodopayments'
        ? `${baseFrontend}${safeReturnPath}`
        : `${baseFrontend}${safeReturnPath}?checkout=success`;

    if (params.input.kind === 'credits') {
      if (!policy.topUpsEnabled) {
        throw createPlanUpgradeError({
          code: 'PLAN_FEATURE_LOCKED',
          statusCode: 403,
          limitType: 'top_ups',
          requiredPlan: 'starter',
          message:
            'Add-on SquadAI credit top-ups require an active Starter ($199/mo), Growth ($399/mo), Enterprise ($699/mo), or Custom subscription.',
        });
      }

      const packCode = params.input.packCode;
      if (packCode !== 'credits_1000' && packCode !== 'credits_5000') {
        const err: any = new Error('Invalid credit pack code.');
        err.statusCode = 400;
        throw err;
      }

      const externalId = config.catalogIds[packCode];
      if (!externalId) {
        const err: any = new Error(
          `Billing catalog ID missing for ${packCode} (${config.paymentEnvironment}).`
        );
        err.statusCode = 503;
        throw err;
      }

      const pack = CREDIT_TOPUP_PACKS.find((p) => p.code === packCode)!;
      const created = await adapter.createCheckoutSession({
        itemKind: 'credits',
        catalogKey: packCode,
        externalId,
        extraSeats: 0,
        tenantId: params.tenantId,
        customerId: reusableCustomerId,
        customerEmail: params.userEmail,
        customerName: params.userName,
        returnUrl,
        metadata: {
          workspace_id: params.tenantId,
          tenantId: params.tenantId,
          plan_id: packCode,
          purchase_type: 'credit_pack',
          itemKind: 'credits',
          catalogKey: packCode,
          packCode,
          credits: String(pack.credits),
        },
      });

      const customerAuthToken =
        reusableCustomerId && typeof adapter.createCustomerAuthToken === 'function'
          ? await adapter.createCustomerAuthToken(reusableCustomerId)
          : null;

      return {
        provider: config.provider as Exclude<PaymentProviderName, 'none'>,
        paymentEnvironment: config.paymentEnvironment,
        ...created,
        ...(customerAuthToken ? { customerAuthToken } : {}),
      };
    }

    const resolved = await this.validatePlanTargetAndResolveCatalog({
      tenantId: params.tenantId,
      config,
      planCode: params.input.planCode as SelfServePlanCode,
      billingInterval: params.input.billingInterval,
      extraSeats: params.input.extraSeats,
    });

    this.assertGatewaySubscriptionMutable(resolved.sub, config);
    assertCustomDealSwitchConfirmedPure(resolved.sub, params.input.confirmSwitchFromCustom);
    const ctx = this.getCurrentSubscriptionChangeContext(resolved.sub, config);
    const changeKind = classifyPlanChangePure({
      isActivePaid: ctx.isActivePaid,
      currentPlanCode: ctx.currentPlanCode,
      currentInterval: ctx.currentInterval,
      currentExtraSeats: ctx.currentExtraSeats,
      targetPlanCode: resolved.planCode,
      targetInterval: resolved.interval,
      targetExtraSeats: resolved.extraSeats,
    });

    if (changeKind === 'downgrade') {
      const err: any = new Error(
        ctx.currentInterval === 'annual' && resolved.interval === 'monthly'
          ? 'Moving from an Annual plan to a Monthly plan takes effect after your current annual term ends and does not go through checkout.'
          : 'Downgrades take effect at the end of your current billing period and do not go through checkout.'
      );
      err.statusCode = 400;
      throw err;
    }
    if (changeKind === 'addon_seats') {
      const err: any = new Error(
        'Extra seat add-ons apply directly to your existing plan without full-plan replacement checkout.'
      );
      err.statusCode = 400;
      throw err;
    }

    const creditSummary = await this.resolveActiveUpgradeCredit({
      config,
      adapter,
      sub: resolved.sub,
      targetPlanCode: resolved.planCode,
      targetInterval: resolved.interval,
      targetExtraSeats: resolved.gatewayExtraSeats,
      hasActiveLegacySeatSub: resolved.hasActiveLegacySeatSub,
      planExternalId: resolved.externalId,
      extraSeatExternalId: resolved.extraSeatExternalId,
      targetSubtotalCents: resolved.targetSubtotalCents,
    });

    // Plan upgrades create an explicit checkout session with unused balance adjustment.
    // The existing subscription stays intact until checkout payment succeeds.
    if (
      creditSummary.isUpgradeFromActive &&
      config.provider === 'dodopayments' &&
      typeof adapter.changePlanCheckoutSession === 'function'
    ) {
      const createdDodo = await adapter.changePlanCheckoutSession({
        subscriptionId: resolved.sub!.billingSubscriptionId!,
        planExternalId: resolved.externalId,
        extraSeatExternalId: resolved.extraSeats > 0 ? resolved.extraSeatExternalId : undefined,
        extraSeats: resolved.extraSeats,
        returnUrl,
      });

      if (createdDodo.completedDirectly && typeof adapter.fetchSubscriptionStatus === 'function') {
        if (resolved.sub?.billingCancelAtPeriodEnd && typeof adapter.revokeCancellation === 'function') {
          await adapter
            .revokeCancellation({ subscriptionId: resolved.sub!.billingSubscriptionId! })
            .catch(() => null);
        }
        const live = await adapter.fetchSubscriptionStatus(resolved.sub!.billingSubscriptionId!);
        if (live) {
          live.tenantId = params.tenantId;
          live.cancelAtPeriodEnd = false;
          await aiUsageService.ensureDefaultPlansSeeded();
          await prisma.$transaction((tx) =>
            this.applyNormalizedBillingEvent(tx, { config, normalized: live })
          );
        }
      }

      return {
        provider: config.provider as Exclude<PaymentProviderName, 'none'>,
        paymentEnvironment: config.paymentEnvironment,
        checkoutUrl: createdDodo.checkoutUrl,
        sessionId: createdDodo.sessionId,
        balanceAdjustmentCents: creditSummary.appliedCreditCents,
        estimatedDueTodayCents: creditSummary.estimatedDueTodayCents,
        targetSubtotalCents: resolved.targetSubtotalCents,
        isPlanSwitch: true,
        ...(createdDodo.completedDirectly ? { completedDirectly: true } : {}),
      };
    }

    if (
      creditSummary.isUpgradeFromActive &&
      config.provider === 'paddle' &&
      typeof adapter.createOneTimeUpgradeFallbackCheckout === 'function'
    ) {
      // Only execute an immediate in-place PATCH when nothing is owed today ($0 due).
      // Any positive charge ALWAYS goes to /checkout (with saved-card customerAuthToken)
      // so the client sees the final invoice/GST and confirms payment explicitly.
      if (creditSummary.estimatedDueTodayCents <= 0 && typeof adapter.applySubscriptionUpdate === 'function') {
        if (resolved.sub?.billingCancelAtPeriodEnd && typeof adapter.revokeCancellation === 'function') {
          await adapter
            .revokeCancellation({ subscriptionId: resolved.sub!.billingSubscriptionId! })
            .catch(() => null);
        }
        const live = await adapter.applySubscriptionUpdate({
          subscriptionId: resolved.sub!.billingSubscriptionId!,
          planExternalId: resolved.externalId,
          extraSeatExternalId:
            resolved.gatewayExtraSeats > 0 ? resolved.extraSeatExternalId : undefined,
          extraSeats: resolved.gatewayExtraSeats,
          prorationMode: 'prorated_immediately',
          onPaymentFailure: 'prevent_change',
          clearScheduledChange: Boolean(
            resolved.sub?.scheduledChangeEffectiveAt || resolved.sub?.billingCancelAtPeriodEnd
          ),
        });
        await aiUsageService.ensureDefaultPlansSeeded();
        const eventToApply: NormalizedWebhookEvent = live
          ? {
              ...live,
              tenantId: params.tenantId,
              planCode: resolved.planCode,
              billingInterval: resolved.interval,
              extraSeats: resolved.extraSeats,
              cancelAtPeriodEnd: false,
              isExplicitInPlaceUpgrade: true,
            }
          : {
              provider: 'paddle',
              eventId: `inplace_upgrade_${resolved.sub!.billingSubscriptionId!}_${Date.now()}`,
              eventType: 'subscription.updated',
              action: 'sync_subscription',
              tenantId: params.tenantId,
              customerId: resolved.sub?.billingCustomerId || null,
              subscriptionId: resolved.sub!.billingSubscriptionId!,
              billingStatus: 'active',
              planCode: resolved.planCode,
              billingInterval: resolved.interval,
              extraSeats: resolved.extraSeats,
              creditsPackCode: null,
              creditsToAdd: null,
              paymentReferenceId: null,
              currentPeriodEnd: resolved.sub?.billingCurrentPeriodEnd
                ? new Date(resolved.sub.billingCurrentPeriodEnd)
                : null,
              cancelAtPeriodEnd: false,
              isExplicitInPlaceUpgrade: true,
            };
        const directOutcome = await prisma.$transaction((tx) =>
          this.applyNormalizedBillingEvent(tx, { config, normalized: eventToApply })
        );
        if (directOutcome.upgradeEmailNotice) {
          await this.sendUpgradeConfirmationSafely(directOutcome.upgradeEmailNotice);
        }

        return {
          provider: 'paddle',
          paymentEnvironment: config.paymentEnvironment,
          checkoutUrl: null,
          sessionId: resolved.sub!.billingSubscriptionId!,
          completedDirectly: true,
          isDirectSubscriptionUpdate: true,
          balanceAdjustmentCents: creditSummary.appliedCreditCents,
          estimatedDueTodayCents: 0,
          ...(creditSummary.immediateTotalCents !== undefined
            ? { immediateTotalCents: creditSummary.immediateTotalCents }
            : {}),
          targetSubtotalCents: resolved.targetSubtotalCents,
          isPlanSwitch: true,
        };
      }

      const dueTodayCents = creditSummary.estimatedDueTodayCents;
      const rawChargeCents = Math.max(
        dueTodayCents,
        creditSummary.proratedNewPlanChargeCents ?? dueTodayCents + creditSummary.appliedCreditCents
      );
      const fallback = await adapter.createOneTimeUpgradeFallbackCheckout({
        tenantId: params.tenantId,
        customerId: reusableCustomerId,
        subscriptionId: resolved.sub!.billingSubscriptionId!,
        referencePriceId: resolved.externalId,
        planCode: resolved.planCode,
        billingInterval: resolved.interval,
        planExternalId: resolved.externalId,
        extraSeatExternalId:
          resolved.gatewayExtraSeats > 0 ? resolved.extraSeatExternalId : undefined,
        extraSeats: resolved.gatewayExtraSeats,
        prevPlanName: creditSummary.currentPlanName,
        immediateSubtotalCents: dueTodayCents,
        rawChargeSubtotalCents: rawChargeCents,
        unusedCreditCents: creditSummary.appliedCreditCents,
        currencyCode: creditSummary.currencyCode || 'USD',
        returnUrl,
      });
      const customerAuthToken =
        reusableCustomerId && typeof adapter.createCustomerAuthToken === 'function'
          ? await adapter.createCustomerAuthToken(reusableCustomerId)
          : null;
      return {
        provider: 'paddle',
        paymentEnvironment: config.paymentEnvironment,
        checkoutUrl: fallback.checkoutUrl,
        sessionId: fallback.sessionId,
        ...(customerAuthToken ? { customerAuthToken } : {}),
        balanceAdjustmentCents: creditSummary.appliedCreditCents,
        rawChargeSubtotalCents: rawChargeCents,
        estimatedDueTodayCents: dueTodayCents,
        ...(creditSummary.immediateTotalCents !== undefined
          ? { immediateTotalCents: creditSummary.immediateTotalCents }
          : {}),
        targetSubtotalCents: resolved.targetSubtotalCents,
        isPlanSwitch: true,
        isUpgradeCreditCheckout: true,
      };
    }

    const discount =
      creditSummary.isUpgradeFromActive && creditSummary.appliedCreditCents > 0
        ? {
            amountCents: creditSummary.appliedCreditCents,
            description: `Balance adjustment credit from ${creditSummary.currentPlanName}`,
          }
        : null;

    const created = await adapter.createCheckoutSession({
      itemKind: 'plan',
      catalogKey: resolved.catalogKey,
      externalId: resolved.externalId,
      extraSeatExternalId: resolved.extraSeats > 0 ? resolved.extraSeatExternalId : undefined,
      extraSeats: resolved.extraSeats,
      tenantId: params.tenantId,
      customerId: reusableCustomerId,
      customerEmail: params.userEmail,
      customerName: params.userName,
      returnUrl,
      currencyCode: creditSummary.currencyCode || 'USD',
      discount,
      metadata: {
        workspace_id: params.tenantId,
        tenantId: params.tenantId,
        plan_id: resolved.planCode,
        purchase_type: 'subscription',
        itemKind: 'plan',
        catalogKey: resolved.catalogKey,
        planCode: resolved.planCode,
        billingInterval: resolved.interval,
        extraSeats: String(resolved.extraSeats),
        ...(creditSummary.isUpgradeFromActive && resolved.sub?.billingSubscriptionId
          ? {
              replaceSubscriptionId: resolved.sub.billingSubscriptionId,
              balanceAdjustmentCents: String(creditSummary.appliedCreditCents),
              prevPlanName: creditSummary.currentPlanName,
              upgradeQuotedAt: String(Date.now()),
            }
          : {}),
      },
    });

    const customerAuthToken =
      reusableCustomerId && typeof adapter.createCustomerAuthToken === 'function'
        ? await adapter.createCustomerAuthToken(reusableCustomerId)
        : null;

    return {
      provider: config.provider as Exclude<PaymentProviderName, 'none'>,
      paymentEnvironment: config.paymentEnvironment,
      ...created,
      ...(customerAuthToken ? { customerAuthToken } : {}),
      balanceAdjustmentCents: creditSummary.appliedCreditCents,
      estimatedDueTodayCents: creditSummary.estimatedDueTodayCents,
      targetSubtotalCents: resolved.targetSubtotalCents,
      isPlanSwitch: creditSummary.isUpgradeFromActive,
    };
  }

  async createPortalForTenant(tenantId: string): Promise<{ portalUrl: string }> {
    const { config, adapter } = this.resolveConfiguredGateway();
    const sub = await prisma.tenantSubscription.findUnique({ where: { tenantId } });

    if (
      !sub?.billingCustomerId ||
      sub.billingProvider !== config.provider ||
      sub.billingEnvironment !== config.paymentEnvironment
    ) {
      const err: any = new Error(
        'No active billing customer profile exists in this payment environment yet.'
      );
      err.statusCode = 404;
      throw err;
    }

    const seatSub =
      config.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId)
        : null;
    const portalSubIds = Array.from(
      new Set(
        [
          sub.billingSubscriptionId,
          seatSub && seatSub.status !== 'canceled' ? seatSub.subscriptionId : null,
        ].filter((id): id is string => Boolean(id))
      )
    );

    return adapter.createPortalSession({
      customerId: sub.billingCustomerId,
      subscriptionId: sub.billingSubscriptionId,
      ...(portalSubIds.length > 0 ? { subscriptionIds: portalSubIds } : {}),
    });
  }

  private resolvePendingPlanOrIntervalDowngrade(sub: any): {
    hasDowngrade: boolean;
    targetPlanCode: SelfServePlanCode | null;
    targetInterval: 'monthly' | 'annual';
    targetExtraSeats: number;
    targetPlanLabel: string;
    effectiveAt: Date | null;
  } {
    const currentPlanCode = String(sub?.plan?.code || 'free').trim().toLowerCase();
    const currentInterval: 'monthly' | 'annual' =
      sub?.billingInterval === 'annual' ? 'annual' : 'monthly';
    const effectiveAt = sub?.scheduledChangeEffectiveAt
      ? new Date(sub.scheduledChangeEffectiveAt)
      : null;
    const isFuture = Boolean(effectiveAt && effectiveAt.getTime() > Date.now());
    const scheduledPlan = sub?.scheduledPlanCode
      ? String(sub.scheduledPlanCode).trim().toLowerCase()
      : null;
    const scheduledInterval: 'monthly' | 'annual' =
      sub?.scheduledBillingInterval === 'annual'
        ? 'annual'
        : sub?.scheduledBillingInterval === 'monthly'
          ? 'monthly'
          : currentInterval;

    const planChanged = Boolean(
      scheduledPlan &&
        (scheduledPlan === 'starter' || scheduledPlan === 'growth' || scheduledPlan === 'enterprise') &&
        scheduledPlan !== currentPlanCode
    );
    const intervalChanged = Boolean(sub?.scheduledBillingInterval && scheduledInterval !== currentInterval);
    const hasDowngrade = isFuture && (planChanged || intervalChanged);
    const targetPlanCode: SelfServePlanCode | null =
      scheduledPlan === 'starter' || scheduledPlan === 'growth' || scheduledPlan === 'enterprise'
        ? scheduledPlan
        : currentPlanCode === 'starter' || currentPlanCode === 'growth' || currentPlanCode === 'enterprise'
          ? (currentPlanCode as SelfServePlanCode)
          : null;

    return {
      hasDowngrade,
      targetPlanCode,
      targetInterval: scheduledInterval,
      targetExtraSeats: Math.max(0, Number(sub?.scheduledExtraSeats ?? sub?.purchasedExtraSeats ?? 0) || 0),
      targetPlanLabel: targetPlanCode ? SELF_SERVE_PLAN_LABELS[targetPlanCode] : 'your scheduled plan',
      effectiveAt,
    };
  }

  private assertNoPendingPlanDowngradeForSeatAdd(sub: any): void {
    const pending = this.resolvePendingPlanOrIntervalDowngrade(sub);
    if (!pending.hasDowngrade) return;
    const effectiveDateLabel = pending.effectiveAt
      ? pending.effectiveAt.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        })
      : 'the end of your billing period';
    const err: any = new Error(
      `You have a scheduled change to ${pending.targetPlanLabel} (${pending.targetInterval}) taking effect on ${effectiveDateLabel}. Cancel that scheduled change before adding extra team seats.`
    );
    err.statusCode = 409;
    err.code = 'SCHEDULED_DOWNGRADE_CONFLICT';
    throw err;
  }

  /**
   * Previews ONLY the add-on seat delta (+N extra seats) without repeating the base plan
   * or applying full-plan balance adjustments.
   */
  async previewExtraSeatAddOnForTenant(
    tenantId: string,
    targetExtraSeatsInput: number
  ): Promise<ExtraSeatAddOnPreviewSummary> {
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!sub || !sub.plan) {
      const err: any = new Error('Subscription not found.');
      err.statusCode = 404;
      throw err;
    }

    const planCode = sub.plan.code;
    if (planCode !== 'starter' && planCode !== 'growth' && planCode !== 'enterprise') {
      throw createPlanUpgradeError({
        code: 'PLAN_FEATURE_LOCKED',
        statusCode: 403,
        limitType: 'extra_seats',
        requiredPlan: 'starter',
        message: 'Extra seats ($35/mo) can be added on active Starter, Growth, or Enterprise subscriptions.',
      });
    }

    const config = resolvePaymentConfig(this.getEnv());
    this.assertGatewaySubscriptionMutable(sub, config);

    const seatMeta = SELF_SERVE_PLAN_SEATS[planCode];
    const includedSeats = sub.plan.includedUsers ?? seatMeta.included;
    const currentExtraSeats = Math.max(0, sub.purchasedExtraSeats ?? 0);
    const targetExtraSeats = Math.max(0, Math.floor(Number(targetExtraSeatsInput) || 0));

    if (targetExtraSeats <= currentExtraSeats) {
      const err: any = new Error('Select more extra seats than currently active to add seats.');
      err.statusCode = 400;
      throw err;
    }

    const seatSub =
      config.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId)
        : null;
    const hasActiveSeatSub = Boolean(
      seatSub?.subscriptionId && seatSub.status !== 'canceled'
    );

    if (!hasActiveSeatSub) {
      this.assertNoPendingPlanDowngradeForSeatAdd(sub);
    }

    const interval: 'monthly' | 'annual' = hasActiveSeatSub
      ? seatSub!.billingInterval
      : sub.billingInterval === 'annual'
        ? 'annual'
        : 'monthly';
    const seatKey: BillingCatalogKey =
      interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
    const seatUnitRecurringCents = BILLING_CATALOG_META[seatKey]?.priceCents ?? 3500;
    const addedSeats = targetExtraSeats - currentExtraSeats;
    const addedRecurringCents = addedSeats * seatUnitRecurringCents;

    let immediateSubtotalCents = computeRemainingPeriodCreditCents({
      recurringCents: addedRecurringCents,
      currentPeriodEnd:
        hasActiveSeatSub && seatSub?.currentPeriodEnd
          ? new Date(seatSub.currentPeriodEnd)
          : sub.billingCurrentPeriodEnd
            ? new Date(sub.billingCurrentPeriodEnd)
            : null,
      billingInterval: interval,
    });
    if (immediateSubtotalCents <= 0) {
      immediateSubtotalCents = addedRecurringCents;
    }
    let immediateTaxCents = 0;
    let immediateTotalCents = immediateSubtotalCents;
    let rawImmediateSubtotalCents: number | undefined;
    let discountAmountCents: number | undefined;
    let discountPercent: number | null | undefined;
    let discountCode: string | null | undefined;
    let discountedAddedRecurringCents: number | undefined;
    let currencyCode = 'USD';
    let previewSource: 'gateway_preview' | 'period_estimate' = 'period_estimate';

    if (
      this.isGatewaySubscriptionActive(sub, config) &&
      config.provider !== 'none' &&
      config.configured
    ) {
      const adapter = this.buildAdapter(config);
      const extraSeatExternalId = config.catalogIds[seatKey];

      if (hasActiveSeatSub && seatSub?.subscriptionId && extraSeatExternalId && typeof adapter.previewExtraSeatAddOn === 'function') {
        try {
          const preview = await adapter.previewExtraSeatAddOn({
            subscriptionId: seatSub.subscriptionId,
            extraSeatExternalId,
            extraSeats: seatSub.seats + addedSeats,
            addedSeats,
            fallbackAddedRecurringCents: addedRecurringCents,
            currentPeriodEnd: seatSub.currentPeriodEnd ? new Date(seatSub.currentPeriodEnd) : null,
            billingInterval: interval,
          });
          if (preview) {
            immediateSubtotalCents = preview.immediateSubtotalCents;
            immediateTaxCents = preview.immediateTaxCents;
            immediateTotalCents = preview.immediateTotalCents;
            rawImmediateSubtotalCents = preview.rawImmediateSubtotalCents;
            discountAmountCents = preview.discountAmountCents;
            discountPercent = preview.discountPercent;
            discountCode = preview.discountCode;
            if (
              typeof preview.recurringDiscountPercent === 'number' &&
              preview.recurringDiscountPercent > 0
            ) {
              const pct = Math.min(100, preview.recurringDiscountPercent);
              discountedAddedRecurringCents = Math.max(
                0,
                Math.round((addedRecurringCents * (100 - pct)) / 100)
              );
            }
            currencyCode = preview.currencyCode || 'USD';
            previewSource = 'gateway_preview';
          }
        } catch (err: any) {
          console.warn(
            '[PaymentGateway] Extra seat subscription preview fell back to cycle estimate:',
            err?.message || err
          );
        }
      } else {
        const planCatalogKey: BillingCatalogKey = `${planCode}_${interval}`;
        const planExternalId = config.catalogIds[planCatalogKey];
        if (planExternalId && extraSeatExternalId && typeof adapter.previewExtraSeatAddOn === 'function') {
          try {
            const preview = await adapter.previewExtraSeatAddOn({
              subscriptionId: sub.billingSubscriptionId!,
              planExternalId,
              extraSeatExternalId,
              extraSeats: targetExtraSeats,
              addedSeats,
              fallbackAddedRecurringCents: addedRecurringCents,
              currentPeriodEnd: sub.billingCurrentPeriodEnd
                ? new Date(sub.billingCurrentPeriodEnd)
                : null,
              billingInterval: interval,
            });
            if (preview) {
              immediateSubtotalCents = preview.immediateSubtotalCents;
              immediateTaxCents = preview.immediateTaxCents;
              immediateTotalCents = preview.immediateTotalCents;
              rawImmediateSubtotalCents = preview.rawImmediateSubtotalCents;
              discountAmountCents = preview.discountAmountCents;
              discountPercent = preview.discountPercent;
              discountCode = preview.discountCode;
              if (
                typeof preview.recurringDiscountPercent === 'number' &&
                preview.recurringDiscountPercent > 0
              ) {
                const pct = Math.min(100, preview.recurringDiscountPercent);
                discountedAddedRecurringCents = Math.max(
                  0,
                  Math.round((addedRecurringCents * (100 - pct)) / 100)
                );
              }
              currencyCode = preview.currencyCode || 'USD';
              previewSource = 'gateway_preview';
            }
          } catch (err: any) {
            console.warn(
              '[PaymentGateway] Extra seat add-on preview fell back to cycle estimate:',
              err?.message || err
            );
          }
        }
      }
    }

    return {
      provider: (config.provider === 'none' ? 'dodopayments' : config.provider) as Exclude<
        PaymentProviderName,
        'none'
      >,
      paymentEnvironment: config.paymentEnvironment,
      planCode,
      planName: SELF_SERVE_PLAN_LABELS[planCode],
      billingInterval: interval,
      currentExtraSeats,
      targetExtraSeats,
      addedSeats,
      seatUnitRecurringCents,
      addedRecurringCents,
      ...(discountedAddedRecurringCents !== undefined ? { discountedAddedRecurringCents } : {}),
      ...(rawImmediateSubtotalCents !== undefined ? { rawImmediateSubtotalCents } : {}),
      ...(discountAmountCents !== undefined ? { discountAmountCents } : {}),
      ...(discountPercent !== undefined ? { discountPercent } : {}),
      ...(discountCode !== undefined ? { discountCode } : {}),
      immediateSubtotalCents,
      immediateTaxCents,
      immediateTotalCents,
      currencyCode,
      previewSource,
      currentPeriodEnd: hasActiveSeatSub
        ? seatSub?.currentPeriodEnd || null
        : sub.billingCurrentPeriodEnd
          ? new Date(sub.billingCurrentPeriodEnd).toISOString()
          : null,
      ...(hasActiveSeatSub
        ? {
            seatSubscriptionActive: true,
          }
        : {}),
    };
  }

  async updateExtraSeatsForTenant(
    tenantId: string,
    targetExtraSeatsInput: number,
    options?: { immediately?: boolean }
  ): Promise<{
    provider?: Exclude<PaymentProviderName, 'none'>;
    purchasedExtraSeats: number;
    effectiveSeatsAllowed: number | null;
    scheduled?: boolean;
    immediately?: boolean;
    effectiveAt?: string;
    scheduledExtraSeats?: number;
    completedDirectly?: boolean;
    requiresCheckout?: boolean;
    checkoutUrl?: string;
    sessionId?: string;
    customerAuthToken?: string | null;
    addedSeats?: number;
  }> {
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!sub || !sub.plan) {
      const err: any = new Error('Subscription not found.');
      err.statusCode = 404;
      throw err;
    }

    const planCode = sub.plan.code;
    if (planCode !== 'starter' && planCode !== 'growth' && planCode !== 'enterprise') {
      throw createPlanUpgradeError({
        code: 'PLAN_FEATURE_LOCKED',
        statusCode: 403,
        limitType: 'extra_seats',
        requiredPlan: 'starter',
        message: 'Extra seats ($35/mo) can be added on active Starter, Growth, or Enterprise subscriptions.',
      });
    }

    const config = resolvePaymentConfig(this.getEnv());
    this.assertGatewaySubscriptionMutable(sub, config);

    const seatMeta = SELF_SERVE_PLAN_SEATS[planCode];
    const includedSeats = sub.plan.includedUsers ?? seatMeta.included;
    const currentExtraSeats = Math.max(0, sub.purchasedExtraSeats ?? 0);
    const targetExtraSeats = Math.max(0, Math.floor(Number(targetExtraSeatsInput) || 0));
    const targetCap = includedSeats + targetExtraSeats;
    await this.assertActiveUsersWithinTargetSeats({
      tenantId,
      targetSeatCap: targetCap,
      actionLabel:
        targetExtraSeats === 0
          ? 'cancel extra seats'
          : `reduce total seats to ${targetCap}`,
    });

    const seatSub =
      config.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId)
        : null;
    const hasActiveSeatSub = Boolean(
      seatSub?.subscriptionId && seatSub.status !== 'canceled'
    );

    // Reducing extra seats: scheduled at cycle end (default) OR immediate proration credit when requested
    if (targetExtraSeats < currentExtraSeats) {
      const immediately = Boolean(options?.immediately);

      if (immediately) {
        if (config.provider === 'none' || !config.configured) {
          const err: any = new Error(
            'Payment gateway is not enabled in server configuration yet. Cannot update extra seats.'
          );
          err.statusCode = 503;
          throw err;
        }
        const onlySeatReductionPending =
          Boolean(sub.scheduledChangeEffectiveAt) &&
          (!sub.scheduledPlanCode || sub.scheduledPlanCode === planCode) &&
          (!sub.scheduledBillingInterval ||
            sub.scheduledBillingInterval === (sub.billingInterval || 'monthly'));

        if (hasActiveSeatSub && seatSub?.subscriptionId) {
          if (
            seatSub.status === 'paused' ||
            seatSub.status === 'on_hold' ||
            seatSub.status === 'past_due'
          ) {
            throw createPlanUpgradeError({
              code: 'SUBSCRIPTION_SUSPENDED',
              statusCode: 403,
              limitType: 'extra_seats',
              requiredPlan: planCode,
              message:
                'Your Extra Team Seats subscription requires attention. Update payment details under Manage Billing & Invoices before adjusting seats.',
            });
          }
          const seatInterval: 'monthly' | 'annual' = seatSub.billingInterval;
          const seatCatalogKey: BillingCatalogKey =
            seatInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
          const extraSeatExternalId = config.catalogIds[seatCatalogKey];
          if (targetExtraSeats > 0 && !extraSeatExternalId) {
            const err: any = new Error(
              `Catalog ID missing to update extra seats for ${seatCatalogKey} (${config.paymentEnvironment}).`
            );
            err.statusCode = 503;
            throw err;
          }
          const adapter = this.buildAdapter(config);
          if (targetExtraSeats === 0 && typeof adapter.cancelSubscription === 'function') {
            await adapter.cancelSubscription({
              subscriptionId: seatSub.subscriptionId,
              immediately: true,
            });
          } else {
            if (seatSub.cancelAtPeriodEnd && typeof adapter.revokeCancellation === 'function') {
              await adapter
                .revokeCancellation({ subscriptionId: seatSub.subscriptionId })
                .catch(() => null);
            }
            await adapter.updateExtraSeats({
              subscriptionId: seatSub.subscriptionId,
              extraSeatExternalId,
              extraSeats: targetExtraSeats,
              prorationMode: 'prorated_immediately',
            });
          }
          await prisma.$transaction((tx) =>
            this.saveSeatSubscriptionRecord(tx, {
              provider: config.provider as Exclude<PaymentProviderName, 'none'>,
              tenantId,
              record: {
                ...seatSub,
                seats: targetExtraSeats,
                status: targetExtraSeats === 0 ? 'canceled' : 'active',
                cancelAtPeriodEnd: false,
                scheduledSeats: null,
                scheduledEffectiveAt: null,
              },
            })
          );
          await prisma.tenantSubscription.update({
            where: { tenantId },
            data: {
              purchasedExtraSeats: targetExtraSeats,
              ...(onlySeatReductionPending
                ? {
                    scheduledPlanCode: null,
                    scheduledBillingInterval: null,
                    scheduledExtraSeats: null,
                    scheduledChangeEffectiveAt: null,
                  }
                : {}),
            },
          });
          return {
            provider: config.provider as Exclude<PaymentProviderName, 'none'>,
            purchasedExtraSeats: targetExtraSeats,
            effectiveSeatsAllowed: includedSeats + targetExtraSeats,
            scheduled: false,
            immediately: true,
            completedDirectly: true,
          };
        }

        if (!this.isGatewaySubscriptionActive(sub, config)) {
          throw createPlanUpgradeError({
            code: 'SUBSCRIPTION_SUSPENDED',
            statusCode: 403,
            limitType: 'extra_seats',
            requiredPlan: planCode,
            message:
              'An active paid subscription in the current payment gateway is required to adjust extra team seats immediately.',
          });
        }

        this.assertNoPendingPlanDowngradeForSeatAdd(sub);
        const interval: 'monthly' | 'annual' =
          sub.billingInterval === 'annual' ? 'annual' : 'monthly';
        const planCatalogKey: BillingCatalogKey = `${planCode}_${interval}`;
        const seatCatalogKey: BillingCatalogKey =
          interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
        const planExternalId = config.catalogIds[planCatalogKey];
        const extraSeatExternalId = config.catalogIds[seatCatalogKey];
        if (!planExternalId || (targetExtraSeats > 0 && !extraSeatExternalId)) {
          const err: any = new Error(
            `Catalog ID missing to update seats for ${planCatalogKey} (${config.paymentEnvironment}).`
          );
          err.statusCode = 503;
          throw err;
        }
        const adapter = this.buildAdapter(config);
        await adapter.updateExtraSeats({
          subscriptionId: sub.billingSubscriptionId!,
          planExternalId,
          extraSeatExternalId: targetExtraSeats > 0 ? extraSeatExternalId : undefined,
          extraSeats: targetExtraSeats,
          prorationMode: 'prorated_immediately',
        });
        await prisma.tenantSubscription.update({
          where: { tenantId },
          data: {
            purchasedExtraSeats: targetExtraSeats,
            ...(onlySeatReductionPending
              ? {
                  scheduledPlanCode: null,
                  scheduledBillingInterval: null,
                  scheduledExtraSeats: null,
                  scheduledChangeEffectiveAt: null,
                }
              : {}),
          },
        });
        return {
          provider: config.provider as Exclude<PaymentProviderName, 'none'>,
          purchasedExtraSeats: targetExtraSeats,
          effectiveSeatsAllowed: includedSeats + targetExtraSeats,
          scheduled: false,
          immediately: true,
          completedDirectly: true,
        };
      }

      if (hasActiveSeatSub && seatSub?.subscriptionId && config.provider !== 'none' && config.configured) {
        if (seatSub.status === 'paused' || seatSub.status === 'on_hold' || seatSub.status === 'past_due') {
          throw createPlanUpgradeError({
            code: 'SUBSCRIPTION_SUSPENDED',
            statusCode: 403,
            limitType: 'extra_seats',
            requiredPlan: planCode,
            message:
              'Your Extra Team Seats subscription requires attention. Update payment details under Manage Billing & Invoices before adjusting seats.',
          });
        }
        const seatInterval: 'monthly' | 'annual' = seatSub.billingInterval;
        const seatCatalogKey: BillingCatalogKey =
          seatInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
        const extraSeatExternalId = config.catalogIds[seatCatalogKey];
        if (targetExtraSeats > 0 && !extraSeatExternalId) {
          const err: any = new Error(
            `Catalog ID missing to update extra seats for ${seatCatalogKey} (${config.paymentEnvironment}).`
          );
          err.statusCode = 503;
          throw err;
        }
        const adapter = this.buildAdapter(config);
        let effectiveAt = seatSub.currentPeriodEnd ? new Date(seatSub.currentPeriodEnd) : null;
        if (
          (!effectiveAt || effectiveAt.getTime() <= Date.now()) &&
          typeof adapter.fetchSubscriptionStatus === 'function'
        ) {
          const liveSeat = await adapter.fetchSubscriptionStatus(seatSub.subscriptionId).catch(() => null);
          if (liveSeat?.currentPeriodEnd && liveSeat.currentPeriodEnd.getTime() > Date.now()) {
            effectiveAt = liveSeat.currentPeriodEnd;
          }
        }
        if (!effectiveAt || effectiveAt.getTime() <= Date.now()) {
          effectiveAt =
            sub.billingCurrentPeriodEnd && new Date(sub.billingCurrentPeriodEnd).getTime() > Date.now()
              ? new Date(sub.billingCurrentPeriodEnd)
              : new Date(Date.now() + (seatInterval === 'annual' ? 365 : 30) * 24 * 60 * 60 * 1000);
        }

        if (targetExtraSeats === 0) {
          if (typeof adapter.cancelSubscription === 'function') {
            await adapter.cancelSubscription({
              subscriptionId: seatSub.subscriptionId,
              immediately: false,
            });
          }
          await prisma.$transaction((tx) =>
            this.saveSeatSubscriptionRecord(tx, {
              provider: config.provider as Exclude<PaymentProviderName, 'none'>,
              tenantId,
              record: {
                ...seatSub,
                cancelAtPeriodEnd: true,
                scheduledSeats: 0,
                scheduledEffectiveAt: effectiveAt!.toISOString(),
                currentPeriodEnd: effectiveAt!.toISOString(),
              },
            })
          );
        } else {
          if (seatSub.cancelAtPeriodEnd && typeof adapter.revokeCancellation === 'function') {
            await adapter.revokeCancellation({ subscriptionId: seatSub.subscriptionId }).catch(() => null);
          }
          await adapter.updateExtraSeats({
            subscriptionId: seatSub.subscriptionId,
            extraSeatExternalId,
            extraSeats: targetExtraSeats,
            prorationMode: 'do_not_bill',
          });
          await prisma.$transaction((tx) =>
            this.saveSeatSubscriptionRecord(tx, {
              provider: config.provider as Exclude<PaymentProviderName, 'none'>,
              tenantId,
              record: {
                ...seatSub,
                cancelAtPeriodEnd: false,
                scheduledSeats: targetExtraSeats,
                scheduledEffectiveAt: effectiveAt!.toISOString(),
                currentPeriodEnd: effectiveAt!.toISOString(),
              },
            })
          );
        }

        // Only populate TenantSubscription's single scheduled slot if no plan change is pending
        if (!sub.scheduledPlanCode && !sub.scheduledBillingInterval) {
          await prisma.tenantSubscription.update({
            where: { tenantId },
            data: {
              scheduledPlanCode: null,
              scheduledBillingInterval: null,
              scheduledExtraSeats: targetExtraSeats,
              scheduledChangeEffectiveAt: effectiveAt,
            },
          });
        }

        return {
          purchasedExtraSeats: currentExtraSeats,
          effectiveSeatsAllowed: includedSeats + currentExtraSeats,
          scheduled: true,
          effectiveAt: effectiveAt.toISOString(),
          scheduledExtraSeats: targetExtraSeats,
        };
      }

      const scheduled = await this.scheduleDowngradeForTenant(tenantId, {
        extraSeats: targetExtraSeats,
      });
      return {
        purchasedExtraSeats: currentExtraSeats,
        effectiveSeatsAllowed: includedSeats + currentExtraSeats,
        scheduled: true,
        effectiveAt: scheduled.effectiveAt,
        scheduledExtraSeats: scheduled.targetExtraSeats,
      };
    }

    if (config.provider === 'none' || !config.configured) {
      const err: any = new Error(
        'Payment gateway is not enabled in server configuration yet. Cannot update extra seats.'
      );
      err.statusCode = 503;
      throw err;
    }

    if (!this.isGatewaySubscriptionActive(sub, config)) {
      throw createPlanUpgradeError({
        code: 'SUBSCRIPTION_SUSPENDED',
        statusCode: 403,
        limitType: 'extra_seats',
        requiredPlan: planCode,
        message:
          'An active paid subscription in the current payment gateway is required to add extra team seats.',
      });
    }

    if (!hasActiveSeatSub) {
      this.assertNoPendingPlanDowngradeForSeatAdd(sub);
    }

    {
      const interval: 'monthly' | 'annual' = hasActiveSeatSub
        ? seatSub!.billingInterval
        : sub.billingInterval === 'annual'
          ? 'annual'
          : 'monthly';
      const planCatalogKey: BillingCatalogKey = `${planCode}_${interval}`;
      const seatCatalogKey: BillingCatalogKey =
        interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
      const planExternalId = config.catalogIds[planCatalogKey];
      const extraSeatExternalId = config.catalogIds[seatCatalogKey];

      if (!extraSeatExternalId && targetExtraSeats > 0) {
        const err: any = new Error(
          `Catalog ID missing to update seats for ${seatCatalogKey} (${config.paymentEnvironment}).`
        );
        err.statusCode = 503;
        throw err;
      }

      const adapter = this.buildAdapter(config);
      const getCustomerAuthTokenSafe = async () =>
        sub.billingCustomerId && typeof adapter.createCustomerAuthToken === 'function'
          ? await adapter.createCustomerAuthToken(sub.billingCustomerId)
          : null;

      if (hasActiveSeatSub && seatSub?.subscriptionId && typeof adapter.createExtraSeatAddOnCheckoutSession === 'function') {
        if (seatSub.status === 'paused' || seatSub.status === 'on_hold' || seatSub.status === 'past_due') {
          throw createPlanUpgradeError({
            code: 'SUBSCRIPTION_SUSPENDED',
            statusCode: 403,
            limitType: 'extra_seats',
            requiredPlan: planCode,
            message:
              'Your Extra Team Seats subscription requires attention. Update payment details under Manage Billing & Invoices before adding seats.',
          });
        }
        const preview = await this.previewExtraSeatAddOnForTenant(tenantId, targetExtraSeats);
        const baseFrontend = (this.getEnv().FRONTEND_URL || 'https://app.squadpipe.com').replace(
          /\/+$/,
          ''
        );
        const addedSeats = targetExtraSeats - currentExtraSeats;
        const nextSeatSubQty = seatSub.seats + addedSeats;
        const createdAddon = await adapter.createExtraSeatAddOnCheckoutSession({
          tenantId,
          customerId: sub.billingCustomerId,
          subscriptionId: seatSub.subscriptionId,
          billingInterval: interval,
          extraSeatExternalId: extraSeatExternalId!,
          currentExtraSeats: seatSub.seats,
          targetExtraSeats: nextSeatSubQty,
          addedSeats,
          immediateSubtotalCents: preview.immediateSubtotalCents,
          rawImmediateSubtotalCents: preview.rawImmediateSubtotalCents,
          discountAmountCents: preview.discountAmountCents,
          discountPercent: preview.discountPercent,
          discountCode: preview.discountCode,
          currencyCode: preview.currencyCode,
          returnUrl: `${baseFrontend}/billing?checkout=success`,
        });
        const customerAuthToken = await getCustomerAuthTokenSafe();
        return {
          provider: config.provider as Exclude<PaymentProviderName, 'none'>,
          purchasedExtraSeats: currentExtraSeats,
          effectiveSeatsAllowed: includedSeats + currentExtraSeats,
          scheduled: false,
          requiresCheckout: true,
          checkoutUrl: createdAddon.checkoutUrl,
          sessionId: createdAddon.sessionId,
          ...(customerAuthToken ? { customerAuthToken } : {}),
          addedSeats,
        };
      }

      if (!planExternalId || (targetExtraSeats > 0 && !extraSeatExternalId)) {
        const err: any = new Error(
          `Catalog ID missing to update seats for ${planCatalogKey} (${config.paymentEnvironment}).`
        );
        err.statusCode = 503;
        throw err;
      }

      if (typeof adapter.createExtraSeatAddOnCheckoutSession === 'function') {
        const preview = await this.previewExtraSeatAddOnForTenant(tenantId, targetExtraSeats);
        const baseFrontend = (this.getEnv().FRONTEND_URL || 'https://app.squadpipe.com').replace(
          /\/+$/,
          ''
        );
        const createdAddon = await adapter.createExtraSeatAddOnCheckoutSession({
          tenantId,
          customerId: sub.billingCustomerId,
          subscriptionId: sub.billingSubscriptionId!,
          planCode,
          billingInterval: interval,
          planExternalId,
          extraSeatExternalId: extraSeatExternalId!,
          currentExtraSeats,
          targetExtraSeats,
          addedSeats: targetExtraSeats - currentExtraSeats,
          immediateSubtotalCents: preview.immediateSubtotalCents,
          rawImmediateSubtotalCents: preview.rawImmediateSubtotalCents,
          discountAmountCents: preview.discountAmountCents,
          discountPercent: preview.discountPercent,
          discountCode: preview.discountCode,
          currencyCode: preview.currencyCode,
          returnUrl: `${baseFrontend}/billing?checkout=success`,
        });
        const customerAuthToken = await getCustomerAuthTokenSafe();
        return {
          provider: config.provider as Exclude<PaymentProviderName, 'none'>,
          purchasedExtraSeats: currentExtraSeats,
          effectiveSeatsAllowed: includedSeats + currentExtraSeats,
          scheduled: false,
          requiresCheckout: true,
          checkoutUrl: createdAddon.checkoutUrl,
          sessionId: createdAddon.sessionId,
          ...(customerAuthToken ? { customerAuthToken } : {}),
          addedSeats: targetExtraSeats - currentExtraSeats,
        };
      }

      const seatUpdateOutcome = await adapter.updateExtraSeats({
        subscriptionId: sub.billingSubscriptionId!,
        planExternalId,
        extraSeatExternalId,
        extraSeats: targetExtraSeats,
        prorationMode: 'prorated_immediately',
      });
      if (seatUpdateOutcome && seatUpdateOutcome.checkoutUrl) {
        return {
          provider: config.provider as Exclude<PaymentProviderName, 'none'>,
          purchasedExtraSeats: currentExtraSeats,
          effectiveSeatsAllowed: includedSeats + currentExtraSeats,
          scheduled: false,
          requiresCheckout: true,
          checkoutUrl: seatUpdateOutcome.checkoutUrl,
          sessionId: seatUpdateOutcome.sessionId,
          addedSeats: targetExtraSeats - currentExtraSeats,
        };
      }
    }

    // Clear a same-plan pending seat reduction if we just added seats cleanly; preserve any pending plan downgrade
    const onlySeatReductionPending =
      Boolean(sub.scheduledChangeEffectiveAt) &&
      (!sub.scheduledPlanCode || sub.scheduledPlanCode === planCode) &&
      (!sub.scheduledBillingInterval || sub.scheduledBillingInterval === (sub.billingInterval || 'monthly'));

    await prisma.tenantSubscription.update({
      where: { tenantId },
      data: {
        purchasedExtraSeats: targetExtraSeats,
        ...(onlySeatReductionPending
          ? {
              scheduledPlanCode: null,
              scheduledBillingInterval: null,
              scheduledExtraSeats: null,
              scheduledChangeEffectiveAt: null,
            }
          : {}),
      },
    });

    return {
      purchasedExtraSeats: targetExtraSeats,
      effectiveSeatsAllowed: includedSeats + targetExtraSeats,
      scheduled: false,
    };
  }

  /**
   * Schedules a plan tier downgrade, annual->monthly downgrade, or seat reduction to take effect
   * at the end of the current billing period while preserving all current entitlements until then.
   */
  async scheduleDowngradeForTenant(
    tenantId: string,
    input: {
      planCode?: SelfServePlanCode;
      billingInterval?: 'monthly' | 'annual';
      extraSeats?: number;
    }
  ): Promise<ScheduledDowngradeResult> {
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!sub || !sub.plan) {
      const err: any = new Error('Subscription not found.');
      err.statusCode = 404;
      throw err;
    }

    const config = resolvePaymentConfig(this.getEnv());
    this.assertGatewaySubscriptionMutable(sub, config);
    const ctx = this.getCurrentSubscriptionChangeContext(sub, config);
    if (ctx.currentPlanCode === 'free' || ctx.currentPlanCode === 'custom') {
      const err: any = new Error('Scheduled downgrades apply to active paid Starter, Growth, or Enterprise plans.');
      err.statusCode = 400;
      throw err;
    }

    const targetPlanCode: SelfServePlanCode = (input.planCode ||
      ctx.currentPlanCode) as SelfServePlanCode;
    if (
      targetPlanCode !== 'starter' &&
      targetPlanCode !== 'growth' &&
      targetPlanCode !== 'enterprise'
    ) {
      const err: any = new Error('Target downgrade plan must be starter, growth, or enterprise.');
      err.statusCode = 400;
      throw err;
    }

    const targetInterval: 'monthly' | 'annual' = input.billingInterval
      ? input.billingInterval === 'annual'
        ? 'annual'
        : 'monthly'
      : ctx.currentInterval;

    const usesSeparate = this.usesSeparateSeatSubscriptionModel(config);
    const legacySeatSub =
      config.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId)
        : null;
    const hasActiveLegacySeatSub = Boolean(
      legacySeatSub?.subscriptionId && legacySeatSub.status !== 'canceled'
    );
    const keepLegacySeatsSeparate = usesSeparate || hasActiveLegacySeatSub;
    const isPlanOrIntervalDowngrade =
      targetPlanCode !== ctx.currentPlanCode || targetInterval !== ctx.currentInterval;
    const seatMeta = SELF_SERVE_PLAN_SEATS[targetPlanCode];
    const requestedExtraSeats =
      keepLegacySeatsSeparate && isPlanOrIntervalDowngrade
        ? 0
        : input.extraSeats !== undefined
          ? Number(input.extraSeats)
          : ctx.currentExtraSeats;
    const targetExtraSeats = Math.max(
      0,
      Math.floor(Number.isFinite(requestedExtraSeats) ? requestedExtraSeats : 0)
    );

    const changeKind = classifyPlanChangePure({
      isActivePaid: true,
      currentPlanCode: ctx.currentPlanCode,
      currentInterval: ctx.currentInterval,
      currentExtraSeats: ctx.currentExtraSeats,
      targetPlanCode,
      targetInterval,
      targetExtraSeats,
    });

    if (changeKind !== 'downgrade') {
      const err: any = new Error(
        'Selected change is not a downgrade. Use Upgrade Checkout or Add Extra Seats instead.'
      );
      err.statusCode = 400;
      throw err;
    }

    const preservedSeatsOnPlanDowngrade =
      keepLegacySeatsSeparate && isPlanOrIntervalDowngrade ? ctx.currentExtraSeats : targetExtraSeats;
    const targetSeatCap = seatMeta.included + preservedSeatsOnPlanDowngrade;
    await this.assertActiveUsersWithinTargetSeats({
      tenantId,
      targetSeatCap,
      actionLabel: `downgrade to ${SELF_SERVE_PLAN_LABELS[targetPlanCode]} (${targetSeatCap} seats)`,
    });

    let effectiveAt = sub.billingCurrentPeriodEnd ? new Date(sub.billingCurrentPeriodEnd) : null;
    if (
      (!effectiveAt || effectiveAt.getTime() <= Date.now()) &&
      this.isGatewaySubscriptionActive(sub, config) &&
      config.provider !== 'none' &&
      config.configured
    ) {
      try {
        const adapter = this.buildAdapter(config);
        if (typeof adapter.fetchSubscriptionStatus === 'function') {
          const live = await adapter.fetchSubscriptionStatus(sub.billingSubscriptionId!);
          if (live?.currentPeriodEnd && live.currentPeriodEnd.getTime() > Date.now()) {
            effectiveAt = live.currentPeriodEnd;
          }
        }
      } catch {
        // Ignore gateway fetch failure and fall back to cycle window below
      }
    }

    if (!effectiveAt || effectiveAt.getTime() <= Date.now()) {
      const cycleDays = ctx.currentInterval === 'annual' ? 365 : 30;
      effectiveAt = new Date(Date.now() + cycleDays * 24 * 60 * 60 * 1000);
    }

    const previousScheduleState = {
      scheduledPlanCode: sub.scheduledPlanCode ?? null,
      scheduledBillingInterval: sub.scheduledBillingInterval ?? null,
      scheduledExtraSeats: sub.scheduledExtraSeats ?? null,
      scheduledChangeEffectiveAt: sub.scheduledChangeEffectiveAt ?? null,
      billingCurrentPeriodEnd: sub.billingCurrentPeriodEnd ?? null,
      billingCancelAtPeriodEnd: Boolean(sub.billingCancelAtPeriodEnd),
    };

    // Persist scheduled downgrade intent BEFORE calling the gateway so an immediate webhook
    // during the request cannot beat the DB write and apply the downgrade mid-cycle.
    const pendingPlanForGateway =
      !isPlanOrIntervalDowngrade ? this.resolvePendingPlanOrIntervalDowngrade(sub) : null;
    const effectivePlanCodeForSchedule: SelfServePlanCode =
      !isPlanOrIntervalDowngrade && pendingPlanForGateway?.hasDowngrade && pendingPlanForGateway.targetPlanCode
        ? pendingPlanForGateway.targetPlanCode
        : targetPlanCode;
    const effectiveIntervalForSchedule: 'monthly' | 'annual' =
      !isPlanOrIntervalDowngrade && pendingPlanForGateway?.hasDowngrade
        ? pendingPlanForGateway.targetInterval
        : targetInterval;

    await prisma.tenantSubscription.update({
      where: { tenantId },
      data: {
        scheduledPlanCode:
          isPlanOrIntervalDowngrade || pendingPlanForGateway?.hasDowngrade
            ? effectivePlanCodeForSchedule
            : null,
        scheduledBillingInterval:
          isPlanOrIntervalDowngrade || pendingPlanForGateway?.hasDowngrade
            ? effectiveIntervalForSchedule
            : null,
        // Keep purchasedExtraSeats untouched when plan downgrade leaves separate extra seats active
        scheduledExtraSeats:
          keepLegacySeatsSeparate && isPlanOrIntervalDowngrade ? null : targetExtraSeats,
        scheduledChangeEffectiveAt: effectiveAt,
        billingCurrentPeriodEnd: sub.billingCurrentPeriodEnd || effectiveAt,
        billingCancelAtPeriodEnd: false,
      },
    });

    // Queue the lower items on next renewal with zero immediate charge/credit
    // while keeping DB on the current higher tier until effectiveAt.
    if (
      (config.provider === 'paddle' || config.provider === 'dodopayments') &&
      this.isGatewaySubscriptionActive(sub, config) &&
      config.configured
    ) {
      const planCatalogKey: BillingCatalogKey = `${effectivePlanCodeForSchedule}_${effectiveIntervalForSchedule}`;
      const seatCatalogKey: BillingCatalogKey =
        effectiveIntervalForSchedule === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
      const planExternalId = config.catalogIds[planCatalogKey];
      const gatewayScheduledExtraSeats =
        keepLegacySeatsSeparate && isPlanOrIntervalDowngrade ? 0 : targetExtraSeats;
      const extraSeatExternalId = config.catalogIds[seatCatalogKey];

      if (!planExternalId || (gatewayScheduledExtraSeats > 0 && !extraSeatExternalId)) {
        await prisma.tenantSubscription
          .update({ where: { tenantId }, data: previousScheduleState })
          .catch(() => {});
        const err: any = new Error(
          `Billing catalog ID missing for ${planCatalogKey} (${config.paymentEnvironment}).`
        );
        err.statusCode = 503;
        throw err;
      }

      const adapter = this.buildAdapter(config);
      try {
        if (sub.billingCancelAtPeriodEnd && typeof adapter.revokeCancellation === 'function') {
          await adapter.revokeCancellation({ subscriptionId: sub.billingSubscriptionId! });
        }
        if (typeof adapter.scheduleDowngrade === 'function') {
          await adapter.scheduleDowngrade({
            subscriptionId: sub.billingSubscriptionId!,
            planExternalId,
            extraSeatExternalId: gatewayScheduledExtraSeats > 0 ? extraSeatExternalId : undefined,
            extraSeats: gatewayScheduledExtraSeats,
            nextBilledAt: targetInterval !== ctx.currentInterval ? effectiveAt : undefined,
          });
        } else {
          await adapter.updateExtraSeats({
            subscriptionId: sub.billingSubscriptionId!,
            planExternalId,
            extraSeatExternalId: gatewayScheduledExtraSeats > 0 ? extraSeatExternalId : undefined,
            extraSeats: gatewayScheduledExtraSeats,
            prorationMode: 'do_not_bill',
            nextBilledAt: targetInterval !== ctx.currentInterval ? effectiveAt : undefined,
          });
        }
      } catch (err) {
        await prisma.tenantSubscription
          .update({ where: { tenantId }, data: previousScheduleState })
          .catch(() => {});
        throw err;
      }
    }

    return {
      scheduled: true,
      currentPlanCode: ctx.currentPlanCode,
      targetPlanCode,
      targetPlanName: SELF_SERVE_PLAN_LABELS[targetPlanCode],
      targetBillingInterval: targetInterval,
      targetExtraSeats: preservedSeatsOnPlanDowngrade,
      effectiveAt: effectiveAt.toISOString(),
    };
  }

  /**
   * Cancels a pending end-of-cycle downgrade and restores the gateway subscription items
   * back to the workspace's active tier/seats with zero charge.
   */
  async cancelScheduledDowngradeForTenant(
    tenantId: string,
    params?: { scope?: 'plan' | 'seats' | 'all' }
  ): Promise<{ cancelled: true; scope?: 'plan' | 'seats' | 'all' }> {
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!sub || !sub.plan) {
      const err: any = new Error('Subscription not found.');
      err.statusCode = 404;
      throw err;
    }

    const config = resolvePaymentConfig(this.getEnv());
    this.assertGatewaySubscriptionMutable(sub, config);
    const currentPlanCode = String(sub.plan.code || 'free').trim().toLowerCase();
    const currentInterval: 'monthly' | 'annual' =
      sub.billingInterval === 'annual' ? 'annual' : 'monthly';
    const currentExtraSeats = Math.max(0, sub.purchasedExtraSeats ?? 0);
    const seatSub =
      config.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId)
        : null;
    const hasPendingPlanOrIntervalChange = Boolean(
      (sub.scheduledPlanCode && sub.scheduledPlanCode !== currentPlanCode) ||
        (sub.scheduledBillingInterval && sub.scheduledBillingInterval !== currentInterval)
    );
    const hasPendingSeparateSeatChange = Boolean(
      seatSub &&
        seatSub.status !== 'canceled' &&
        (seatSub.cancelAtPeriodEnd ||
          (seatSub.scheduledSeats !== null && seatSub.scheduledSeats !== undefined))
    );
    const hasPendingLegacySeatOnlyChange = Boolean(
      !hasPendingPlanOrIntervalChange &&
        sub.scheduledChangeEffectiveAt &&
        sub.scheduledExtraSeats !== null &&
        sub.scheduledExtraSeats !== undefined
    );

    const requestedScope = params?.scope || 'all';
    if (
      !sub.scheduledChangeEffectiveAt &&
      !sub.scheduledPlanCode &&
      !hasPendingSeparateSeatChange
    ) {
      const err: any = new Error('No scheduled downgrade exists on this workspace.');
      err.statusCode = 400;
      throw err;
    }

    const cancelSeatScheduleOnly =
      requestedScope === 'seats' ||
      (requestedScope === 'all' &&
        !hasPendingPlanOrIntervalChange &&
        (hasPendingSeparateSeatChange || hasPendingLegacySeatOnlyChange));

    if (
      (config.provider === 'paddle' || config.provider === 'dodopayments') &&
      this.isGatewaySubscriptionActive(sub, config) &&
      config.configured &&
      (currentPlanCode === 'starter' || currentPlanCode === 'growth' || currentPlanCode === 'enterprise')
    ) {
      const adapter = this.buildAdapter(config);
      if (cancelSeatScheduleOnly && seatSub?.subscriptionId && seatSub.status !== 'canceled') {
        const seatInterval: 'monthly' | 'annual' = seatSub.billingInterval;
        const seatCatalogKey: BillingCatalogKey =
          seatInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
        const extraSeatExternalId = config.catalogIds[seatCatalogKey];
        if (seatSub.cancelAtPeriodEnd && typeof adapter.revokeCancellation === 'function') {
          await adapter.revokeCancellation({ subscriptionId: seatSub.subscriptionId });
        } else if (seatSub.seats > 0 && extraSeatExternalId) {
          await adapter.updateExtraSeats({
            subscriptionId: seatSub.subscriptionId,
            extraSeatExternalId,
            extraSeats: seatSub.seats,
            prorationMode: 'do_not_bill',
          });
        }
        await prisma.$transaction((tx) =>
          this.saveSeatSubscriptionRecord(tx, {
            provider: config.provider as Exclude<PaymentProviderName, 'none'>,
            tenantId,
            record: {
              ...seatSub,
              cancelAtPeriodEnd: false,
              scheduledSeats: null,
              scheduledEffectiveAt: null,
            },
          })
        );
      } else {
        const pendingPlan = this.resolvePendingPlanOrIntervalDowngrade(sub);
        const gatewayTargetPlan =
          cancelSeatScheduleOnly && pendingPlan.hasDowngrade && pendingPlan.targetPlanCode
            ? pendingPlan.targetPlanCode
            : currentPlanCode;
        const gatewayTargetInterval: 'monthly' | 'annual' =
          cancelSeatScheduleOnly && pendingPlan.hasDowngrade
            ? pendingPlan.targetInterval
            : currentInterval;
        const hasPendingSeatReduction = Boolean(
          sub.scheduledExtraSeats !== null &&
            sub.scheduledExtraSeats !== undefined &&
            sub.scheduledExtraSeats < currentExtraSeats
        );
        const hasActiveLegacySeatSub = Boolean(seatSub?.subscriptionId && seatSub.status !== 'canceled');
        const gatewayPlanExtraSeats = hasActiveLegacySeatSub
          ? 0
          : cancelSeatScheduleOnly
            ? currentExtraSeats
            : requestedScope === 'plan' && hasPendingSeatReduction
              ? Math.max(0, sub.scheduledExtraSeats!)
              : currentExtraSeats;
        const planCatalogKey: BillingCatalogKey = `${gatewayTargetPlan}_${gatewayTargetInterval}`;
        const seatCatalogKey: BillingCatalogKey =
          gatewayTargetInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
        const planExternalId = config.catalogIds[planCatalogKey];
        const extraSeatExternalId = config.catalogIds[seatCatalogKey];

        if (planExternalId) {
          const intervalChanged =
            !cancelSeatScheduleOnly &&
            Boolean(sub.scheduledBillingInterval) &&
            sub.scheduledBillingInterval !== currentInterval;
          if (typeof adapter.cancelScheduledDowngrade === 'function') {
            await adapter.cancelScheduledDowngrade({
              subscriptionId: sub.billingSubscriptionId!,
              currentPlanExternalId: planExternalId,
              currentExtraSeatExternalId:
                gatewayPlanExtraSeats > 0 ? extraSeatExternalId : undefined,
              currentExtraSeats: gatewayPlanExtraSeats,
              nextBilledAt:
                intervalChanged && sub.billingCurrentPeriodEnd
                  ? new Date(sub.billingCurrentPeriodEnd)
                  : undefined,
            });
          } else {
            await adapter.updateExtraSeats({
              subscriptionId: sub.billingSubscriptionId!,
              planExternalId,
              extraSeatExternalId:
                gatewayPlanExtraSeats > 0 ? extraSeatExternalId : undefined,
              extraSeats: gatewayPlanExtraSeats,
              prorationMode: 'do_not_bill',
              nextBilledAt:
                intervalChanged && sub.billingCurrentPeriodEnd
                  ? new Date(sub.billingCurrentPeriodEnd)
                  : undefined,
            });
          }
        }
      }
    } else if (cancelSeatScheduleOnly && seatSub?.subscriptionId && seatSub.status !== 'canceled' && config.provider !== 'none') {
      await prisma.$transaction((tx) =>
        this.saveSeatSubscriptionRecord(tx, {
          provider: config.provider as Exclude<PaymentProviderName, 'none'>,
          tenantId,
          record: {
            ...seatSub,
            cancelAtPeriodEnd: false,
            scheduledSeats: null,
            scheduledEffectiveAt: null,
          },
        })
      );
    }

    if (cancelSeatScheduleOnly) {
      if (!hasPendingPlanOrIntervalChange) {
        await prisma.tenantSubscription.update({
          where: { tenantId },
          data: {
            scheduledPlanCode: null,
            scheduledBillingInterval: null,
            scheduledExtraSeats: null,
            scheduledChangeEffectiveAt: null,
          },
        });
      } else {
        await prisma.tenantSubscription.update({
          where: { tenantId },
          data: { scheduledExtraSeats: null },
        });
      }
      return { cancelled: true, scope: 'seats' };
    }

    const preservePendingSeatReduction =
      requestedScope === 'plan' &&
      sub.scheduledExtraSeats !== null &&
      sub.scheduledExtraSeats !== undefined &&
      sub.scheduledExtraSeats < currentExtraSeats &&
      (!seatSub || seatSub.status === 'canceled');

    await prisma.tenantSubscription.update({
      where: { tenantId },
      data: {
        scheduledPlanCode: preservePendingSeatReduction ? currentPlanCode : null,
        scheduledBillingInterval: preservePendingSeatReduction ? currentInterval : null,
        ...(seatSub && seatSub.status !== 'canceled'
          ? {}
          : preservePendingSeatReduction
            ? {}
            : { scheduledExtraSeats: null }),
        ...(preservePendingSeatReduction ? {} : { scheduledChangeEffectiveAt: null }),
      },
    });

    return { cancelled: true, scope: requestedScope };
  }

  /**
   * Periodic cron sweep applying any end-of-cycle scheduled downgrades whose effective date passed.
   */
  async processDueScheduledDowngrades(): Promise<{ appliedCount: number }> {
    const now = new Date();
    let dueSubs: any[] = [];
    try {
      dueSubs = await prisma.tenantSubscription.findMany({
        where: {
          scheduledChangeEffectiveAt: { lte: now },
        },
        include: { plan: true },
        take: 50,
      });
    } catch {
      return { appliedCount: 0 };
    }

    let appliedCount = 0;
    const config = resolvePaymentConfig(this.getEnv());
    for (const sub of dueSubs) {
      try {
        if (
          config.provider === 'dodopayments' &&
          this.isGatewaySubscriptionActive(sub, config) &&
          config.configured &&
          sub.billingSubscriptionId
        ) {
          const adapter = this.buildAdapter(config);
          if (typeof adapter.fetchSubscriptionStatus === 'function') {
            const live = await adapter.fetchSubscriptionStatus(sub.billingSubscriptionId).catch(() => null);
            if (live && live.hasRemoteScheduledChange === false) {
              live.tenantId = sub.tenantId;
              await aiUsageService.ensureDefaultPlansSeeded();
              await prisma.$transaction((tx) =>
                this.applyNormalizedBillingEvent(tx, { config, normalized: live })
              );
              appliedCount += 1;
              continue;
            }
          }
        }
        await planEnforcementService.materializeDueScheduledDowngrade(sub.tenantId, sub);
        appliedCount += 1;
      } catch (err: any) {
        console.warn(
          `[PaymentGateway] Failed processing due downgrade for tenant ${sub.tenantId}:`,
          err?.message || err
        );
      }
    }

    return { appliedCount };
  }

  private async syncExtraSeatsWithGatewaySafely(
    adapter: PaymentGatewayAdapter,
    syncReq: {
      subscriptionId: string;
      planExternalId?: string;
      extraSeatExternalId?: string;
      extraSeats: number;
      provider?: Exclude<PaymentProviderName, 'none'>;
      tenantId?: string | null;
      syncPeriodEnd?: boolean;
    } | null | undefined
  ): Promise<boolean> {
    if (!syncReq) return true;
    let lastError: any = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        let updatedEvent: NormalizedWebhookEvent | null = null;
        if (typeof adapter.applySubscriptionUpdate === 'function') {
          updatedEvent = await adapter.applySubscriptionUpdate({
            subscriptionId: syncReq.subscriptionId,
            planExternalId: syncReq.planExternalId,
            extraSeatExternalId: syncReq.extraSeatExternalId,
            extraSeats: syncReq.extraSeats,
            prorationMode: 'do_not_bill',
          });
        } else {
          await adapter.updateExtraSeats({
            subscriptionId: syncReq.subscriptionId,
            planExternalId: syncReq.planExternalId,
            extraSeatExternalId: syncReq.extraSeatExternalId,
            extraSeats: syncReq.extraSeats,
            prorationMode: 'do_not_bill',
          });
        }
        await prisma
          .$transaction(async (tx) => {
            if (syncReq.syncPeriodEnd && syncReq.tenantId && updatedEvent?.currentPeriodEnd) {
              await tx.tenantSubscription
                .update({
                  where: { tenantId: syncReq.tenantId },
                  data: { billingCurrentPeriodEnd: updatedEvent.currentPeriodEnd },
                })
                .catch(() => null);
            }
            if (typeof tx.paymentWebhookEvent?.deleteMany === 'function') {
              await tx.paymentWebhookEvent.deleteMany({
                where: {
                  ...(syncReq.provider ? { provider: syncReq.provider } : {}),
                  eventId: { startsWith: `pending_seat_sync:${syncReq.subscriptionId}:` },
                },
              });
            }
          })
          .catch(() => null);
        return true;
      } catch (err: any) {
        lastError = err;
        if (attempt < 2) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
      }
    }

    console.error(
      `[PaymentGateway] Failed syncing add-on extra seats (${syncReq.extraSeats}) to subscription ${syncReq.subscriptionId} after retry:`,
      lastError?.message || lastError
    );
    if (syncReq.provider && syncReq.tenantId) {
      const pendingKey = `pending_seat_sync:${syncReq.subscriptionId}:${syncReq.extraSeats}`;
      await prisma
        .$transaction((tx) =>
          this.claimIdempotentWebhookMarker(tx, {
            provider: syncReq.provider!,
            eventId: pendingKey,
            eventType: `extra_seats_sync.pending:${syncReq.extraSeats}`,
            tenantId: syncReq.tenantId!,
          })
        )
        .catch(() => null);
    }
    return false;
  }

  private async refundDuplicateTransactionSafely(
    adapter: PaymentGatewayAdapter,
    transactionId: string | null | undefined
  ): Promise<boolean> {
    if (!transactionId || typeof adapter.refundTransaction !== 'function') {
      return false;
    }
    try {
      await adapter.refundTransaction({
        transactionId,
        reason: 'Duplicate or expired upgrade checkout cancellation',
      });
      console.log(
        `[PaymentGateway] Issued automatic full refund for duplicate/expired upgrade transaction ${transactionId}.`
      );
      return true;
    } catch (err: any) {
      console.warn(
        `[PaymentGateway] Non-fatal error refunding duplicate/expired transaction ${transactionId}:`,
        err?.message || err
      );
      return false;
    }
  }

  private async cancelPreviousSubscriptionSafely(
    adapter: PaymentGatewayAdapter,
    previousSubscriptionId: string
  ): Promise<void> {
    if (!previousSubscriptionId || typeof adapter.cancelSubscription !== 'function') {
      return;
    }
    try {
      await adapter.cancelSubscription({
        subscriptionId: previousSubscriptionId,
        immediately: true,
      });
      console.log(`[PaymentGateway] Cancelled replaced subscription ${previousSubscriptionId} immediately.`);
    } catch (err: any) {
      console.warn(
        `[PaymentGateway] Non-fatal error cancelling replaced subscription ${previousSubscriptionId}:`,
        err?.message || err
      );
    }
  }

  private async claimUpgradeEmailNotice(
    tx: any,
    params: {
      provider: Exclude<PaymentProviderName, 'none'>;
      dedupeSuffix: string;
      tenantId: string;
      previousPlanLabel: string;
      nextPlan: any;
      planCode: string | null | undefined;
      billingInterval: 'monthly' | 'annual';
      currentPeriodEnd: Date | null;
      previousSubscriptionId?: string | null;
      newSubscriptionId?: string | null;
    }
  ): Promise<UpgradeConfirmationNotice | null> {
    if (
      typeof tx.paymentWebhookEvent?.findFirst !== 'function' &&
      typeof tx.paymentWebhookEvent?.create !== 'function'
    ) {
      return null;
    }
    const nextPlanCodeLower = String(params.nextPlan?.code || params.planCode || '')
      .trim()
      .toLowerCase();
    const newPlanLabel =
      String(params.nextPlan?.name || '').trim() ||
      (nextPlanCodeLower && nextPlanCodeLower in SELF_SERVE_PLAN_LABELS
        ? SELF_SERVE_PLAN_LABELS[nextPlanCodeLower as SelfServePlanCode]
        : 'Updated Plan');
    const emailClaim = await this.claimIdempotentWebhookMarker(tx, {
      provider: params.provider,
      eventId: `upgrade_email_sent:${params.dedupeSuffix}`,
      eventType: 'upgrade_confirmation.sent',
      tenantId: params.tenantId,
    });
    if (!emailClaim.claimed) return null;
    return {
      tenantId: params.tenantId,
      previousPlanLabel: params.previousPlanLabel,
      newPlanLabel,
      billingInterval: params.billingInterval,
      currentPeriodEnd: params.currentPeriodEnd ? params.currentPeriodEnd.toISOString() : null,
      previousSubscriptionId: params.previousSubscriptionId || '',
      newSubscriptionId: params.newSubscriptionId || null,
    };
  }

  private async sendUpgradeConfirmationSafely(
    notice: UpgradeConfirmationNotice | null | undefined
  ): Promise<void> {
    if (!notice) return;
    if (this.customSendUpgradeConfirmationEmail) {
      try {
        await this.customSendUpgradeConfirmationEmail(notice);
      } catch (err: any) {
        console.warn('[PaymentGateway] Non-fatal error in custom upgrade confirmation hook:', err?.message || err);
      }
      return;
    }

    try {
      const recipients =
        typeof (prisma.user as any)?.findMany === 'function'
          ? await prisma.user.findMany({
              where: {
                tenantId: notice.tenantId,
                status: 'ACTIVE',
                OR: [{ role: 'ADMINISTRATOR' }, { canManageBilling: true }],
              },
              select: { email: true, fullName: true, agencyName: true },
              orderBy: { createdAt: 'asc' },
              take: 5,
            })
          : [];
      if (!recipients || recipients.length === 0) return;

      const tenantSettings = await getTenantSettings(notice.tenantId).catch(() => null);
      const brandName =
        String(
          tenantSettings?.general?.agencyName || recipients[0]?.agencyName || 'SquadPipe'
        ).trim() || 'SquadPipe';
      const baseFrontend = (this.getEnv().FRONTEND_URL || 'https://app.squadpipe.com').replace(
        /\/+$/,
        ''
      );
      const billingUrl = `${baseFrontend}/billing`;
      const renewalDateLabel = notice.currentPeriodEnd
        ? new Date(notice.currentPeriodEnd).toLocaleDateString('en-US', {
            month: 'short',
            day: 'numeric',
            year: 'numeric',
          })
        : null;

      const sentEmails = new Set<string>();
      for (const user of recipients) {
        const cleanEmail = String(user?.email || '').trim().toLowerCase();
        if (!cleanEmail || sentEmails.has(cleanEmail)) continue;
        sentEmails.add(cleanEmail);
        const tpl = renderUpgradeConfirmationEmail({
          brandName,
          recipientName: user?.fullName || 'Workspace Admin',
          newPlanLabel: notice.newPlanLabel,
          previousPlanLabel: notice.previousPlanLabel,
          billingInterval: notice.billingInterval,
          renewalDateLabel,
          billingUrl,
        });
        await smtpService
          .sendMail({
            to: user.email,
            recipientName: user.fullName || undefined,
            subject: tpl.subject,
            html: tpl.html,
            text: tpl.text,
            tenantId: notice.tenantId,
            noReply: true,
          })
          .catch(() => null);
      }
    } catch (err: any) {
      console.warn(
        `[PaymentGateway] Non-fatal error sending upgrade confirmation email for ${notice.tenantId}:`,
        err?.message || err
      );
    }
  }

  /**
   * Claims an idempotency / tracking marker in `paymentWebhookEvent` inside an advisory-locked
   * transaction without triggering a PostgreSQL `25P02` aborted-transaction state on duplicates.
   */
  private async claimIdempotentWebhookMarker(
    tx: any,
    params: {
      provider: Exclude<PaymentProviderName, 'none'> | 'none';
      eventId: string;
      eventType: string;
      tenantId: string;
    }
  ): Promise<{ claimed: boolean; existing: { id?: string; eventType?: string | null } | null }> {
    const canFindFirst = typeof tx.paymentWebhookEvent?.findFirst === 'function';
    const canCreate = typeof tx.paymentWebhookEvent?.create === 'function';
    if (!canFindFirst && !canCreate) {
      return { claimed: true, existing: null };
    }

    if (canFindFirst) {
      const existing = await tx.paymentWebhookEvent.findFirst({
        where: { provider: params.provider, eventId: params.eventId },
        select: { id: true, eventType: true },
      });
      if (existing) {
        return { claimed: false, existing };
      }
    }

    if (!canCreate) {
      return { claimed: true, existing: null };
    }

    try {
      await tx.paymentWebhookEvent.create({
        data: {
          provider: params.provider,
          eventId: params.eventId,
          eventType: params.eventType,
          tenantId: params.tenantId,
          payloadHash: crypto.createHash('sha256').update(params.eventId).digest('hex'),
        },
      });
      return { claimed: true, existing: null };
    } catch (err: any) {
      if (err?.code === 'P2002') {
        const existing = canFindFirst
          ? await tx.paymentWebhookEvent
              .findFirst({
                where: { provider: params.provider, eventId: params.eventId },
                select: { id: true, eventType: true },
              })
              .catch(() => null)
          : null;
        return { claimed: false, existing };
      }
      throw err;
    }
  }

  private async applyNormalizedBillingEvent(
    tx: any,
    params: {
      config: ResolvedPaymentConfig;
      normalized: NormalizedWebhookEvent;
    }
  ): Promise<{
    ok: true;
    applied: boolean;
    action: NormalizedWebhookEvent['action'];
    tenantId: string | null;
    creditsAdded?: number;
    planCode?: string | null;
    previousSubscriptionIdToCancel?: string | null;
    duplicateSubscriptionIdToCancel?: string | null;
    duplicateTransactionToRefund?: string | null;
    subscriptionIdToUncancel?: string | null;
    upgradeEmailNotice?: UpgradeConfirmationNotice | null;
    extraSeatSubToCancel?: { subscriptionId: string; immediately: boolean } | null;
    extraSeatSyncRequired?: {
      subscriptionId: string;
      planExternalId?: string;
      extraSeatExternalId?: string;
      extraSeats: number;
      provider?: Exclude<PaymentProviderName, 'none'>;
      tenantId?: string | null;
      syncPeriodEnd?: boolean;
    } | null;
  }> {
    const { config, normalized } = params;

    let resolvedTenantId = normalized.tenantId || null;
    let preLockSub: any = null;

    if (!resolvedTenantId && normalized.subscriptionId) {
      preLockSub = await tx.tenantSubscription.findFirst({
        where: {
          billingProvider: normalized.provider,
          billingSubscriptionId: normalized.subscriptionId,
        },
        include: { plan: true },
      });
      resolvedTenantId = preLockSub?.tenantId || null;
    }

    if (!resolvedTenantId && normalized.subscriptionId) {
      resolvedTenantId = await this.findTenantBySeatSubscriptionId(
        tx,
        normalized.provider,
        normalized.subscriptionId
      );
    }

    if (!resolvedTenantId && normalized.customerId) {
      preLockSub = await tx.tenantSubscription.findFirst({
        where: {
          billingProvider: normalized.provider,
          billingCustomerId: normalized.customerId,
        },
        include: { plan: true },
      });
      resolvedTenantId = preLockSub?.tenantId || null;
    }

    if (!resolvedTenantId) {
      return { ok: true, applied: false, action: normalized.action, tenantId: null };
    }

    let advisoryLocked = false;
    if (typeof tx.$executeRaw === 'function') {
      try {
        const lockKey = `billing:${resolvedTenantId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
        advisoryLocked = true;
      } catch {
        // Skip advisory lock in mocked non-Postgres unit test transactions
      }
    }

    let targetSub = await tx.tenantSubscription.findUnique({
      where: { tenantId: resolvedTenantId },
      include: { plan: true },
    });
    if (!targetSub && !advisoryLocked && preLockSub) {
      targetSub = preLockSub;
    }

    if (!targetSub) {
      const freePlan = await tx.subscriptionPlan.findUnique({ where: { code: 'free' } });
      if (freePlan) {
        targetSub = await tx.tenantSubscription.create({
          data: {
            tenantId: resolvedTenantId,
            planId: freePlan.id,
            aiEnabled: true,
          },
          include: { plan: true },
        });
      }
    }

    if (!targetSub) {
      return { ok: true, applied: false, action: normalized.action, tenantId: resolvedTenantId };
    }

    const usesSeparate = this.usesSeparateSeatSubscriptionModel(config);
    const existingSeatSub =
      usesSeparate || normalized.provider === 'paddle'
        ? await this.getSeatSubscriptionRecord(tx, normalized.provider, resolvedTenantId)
        : null;
    const isSeparateSeatSubEvent = Boolean(
      normalized.itemKind === 'extra_seats_subscription' ||
        (normalized.subscriptionId &&
          existingSeatSub?.subscriptionId &&
          normalized.subscriptionId === existingSeatSub.subscriptionId) ||
        (normalized.itemKind === 'extra_seats_addon' &&
          existingSeatSub?.subscriptionId &&
          (!normalized.subscriptionId ||
            normalized.subscriptionId === existingSeatSub.subscriptionId)) ||
        (!normalized.planCode &&
          !normalized.creditsToAdd &&
          normalized.extraSeats !== null &&
          normalized.subscriptionId &&
          targetSub.billingSubscriptionId &&
          normalized.subscriptionId !== targetSub.billingSubscriptionId)
    );

    if (isSeparateSeatSubEvent && normalized.action !== 'refund_completed') {
      const seatSubId = normalized.subscriptionId || existingSeatSub?.subscriptionId || '';
      const seatInterval: 'monthly' | 'annual' =
        normalized.billingInterval === 'annual'
          ? 'annual'
          : normalized.billingInterval === 'monthly'
            ? 'monthly'
            : existingSeatSub?.billingInterval ||
              (targetSub.billingInterval === 'annual' ? 'annual' : 'monthly');

      if (normalized.action === 'cancel_subscription') {
        if (
          normalized.cancelAtPeriodEnd &&
          normalized.currentPeriodEnd &&
          normalized.currentPeriodEnd.getTime() > Date.now()
        ) {
          if (seatSubId) {
            await this.saveSeatSubscriptionRecord(tx, {
              provider: normalized.provider,
              tenantId: resolvedTenantId,
              record: {
                ...(existingSeatSub || {
                  subscriptionId: seatSubId,
                  billingInterval: seatInterval,
                  seats: Math.max(0, Number(targetSub.purchasedExtraSeats ?? 0)),
                }),
                subscriptionId: seatSubId,
                status: 'active',
                cancelAtPeriodEnd: true,
                scheduledSeats: 0,
                scheduledEffectiveAt: normalized.currentPeriodEnd.toISOString(),
                currentPeriodEnd: normalized.currentPeriodEnd.toISOString(),
              },
            });
          }
          if (!targetSub.scheduledPlanCode && !targetSub.scheduledBillingInterval) {
            await tx.tenantSubscription.update({
              where: { id: targetSub.id },
              data: {
                scheduledPlanCode: null,
                scheduledBillingInterval: null,
                scheduledExtraSeats: 0,
                scheduledChangeEffectiveAt: normalized.currentPeriodEnd,
              },
            });
          }
        } else {
          if (seatSubId) {
            await this.saveSeatSubscriptionRecord(tx, {
              provider: normalized.provider,
              tenantId: resolvedTenantId,
              record: {
                ...(existingSeatSub || {
                  subscriptionId: seatSubId,
                  billingInterval: seatInterval,
                  seats: 0,
                }),
                subscriptionId: seatSubId,
                seats: 0,
                status: 'canceled',
                cancelAtPeriodEnd: false,
                scheduledSeats: null,
                scheduledEffectiveAt: null,
              },
            });
          }
          const clearSeatSchedule = !targetSub.scheduledPlanCode && !targetSub.scheduledBillingInterval;
          await tx.tenantSubscription.update({
            where: { id: targetSub.id },
            data: {
              purchasedExtraSeats: 0,
              ...(clearSeatSchedule
                ? {
                    scheduledPlanCode: null,
                    scheduledBillingInterval: null,
                    scheduledExtraSeats: null,
                    scheduledChangeEffectiveAt: null,
                  }
                : {}),
            },
          });
        }
        return {
          ok: true,
          applied: true,
          action: normalized.action,
          tenantId: resolvedTenantId,
          planCode: targetSub.plan?.code || null,
        };
      }

      if (
        normalized.action === 'past_due' ||
        normalized.action === 'on_hold' ||
        normalized.action === 'pause_subscription' ||
        normalized.action === 'subscription_failed'
      ) {
        if (seatSubId) {
          await this.saveSeatSubscriptionRecord(tx, {
            provider: normalized.provider,
            tenantId: resolvedTenantId,
            record: {
              ...(existingSeatSub || {
                subscriptionId: seatSubId,
                billingInterval: seatInterval,
                seats: Math.max(0, Number(targetSub.purchasedExtraSeats ?? 0)),
              }),
              subscriptionId: seatSubId,
              status:
                normalized.action === 'past_due'
                  ? 'past_due'
                  : normalized.action === 'on_hold'
                    ? 'on_hold'
                    : normalized.action === 'pause_subscription'
                      ? 'paused'
                      : 'failed',
            },
          });
        }
        return {
          ok: true,
          applied: true,
          action: normalized.action,
          tenantId: resolvedTenantId,
          planCode: targetSub.plan?.code || null,
        };
      }

      if (
        normalized.action === 'add_extra_seats' ||
        normalized.action === 'payment_completed' ||
        normalized.action === 'sync_subscription'
      ) {
        const isAddonDeltaOnExistingSeatSub =
          normalized.action === 'add_extra_seats' && normalized.itemKind === 'extra_seats_addon';
        const targetSeatsCount = isAddonDeltaOnExistingSeatSub
          ? Math.max(
              Number(targetSub.purchasedExtraSeats ?? 0),
              Math.max(0, Math.floor(normalized.extraSeats ?? 0))
            )
          : Math.max(
              0,
              Math.floor(normalized.extraSeats ?? existingSeatSub?.seats ?? targetSub.purchasedExtraSeats ?? 0)
            );

        const hasScheduledSeatReduction = Boolean(
          existingSeatSub &&
            existingSeatSub.scheduledSeats !== null &&
            existingSeatSub.scheduledSeats !== undefined &&
            existingSeatSub.scheduledEffectiveAt &&
            new Date(existingSeatSub.scheduledEffectiveAt).getTime() > Date.now()
        );
        const isMidCycleScheduledSeatReduction = Boolean(
          hasScheduledSeatReduction &&
            normalized.action === 'sync_subscription' &&
            targetSeatsCount <= (existingSeatSub?.scheduledSeats ?? 0)
        );
        if (isMidCycleScheduledSeatReduction && existingSeatSub) {
          await this.saveSeatSubscriptionRecord(tx, {
            provider: normalized.provider,
            tenantId: resolvedTenantId,
            record: {
              ...existingSeatSub,
              status: 'active',
              cancelAtPeriodEnd: normalized.cancelAtPeriodEnd,
              ...(normalized.currentPeriodEnd
                ? { currentPeriodEnd: normalized.currentPeriodEnd.toISOString() }
                : {}),
            },
          });
          return {
            ok: true,
            applied: true,
            action: normalized.action,
            tenantId: resolvedTenantId,
            planCode: targetSub.plan?.code || null,
          };
        }

        const txnRef = normalized.paymentReferenceId || normalized.eventId;
        let markInitialRecorded = Boolean(existingSeatSub?.initialRecorded);
        if (isAddonDeltaOnExistingSeatSub) {
          const addedSeatsCount = Math.max(
            0,
            normalized.addedSeats ??
              targetSeatsCount - Number(targetSub.purchasedExtraSeats ?? 0)
          );
          const addonClaim = await this.claimIdempotentWebhookMarker(tx, {
            provider: normalized.provider,
            eventId: `addon_applied:${txnRef}`,
            eventType: `extra_seats_addon.applied:${addedSeatsCount}`,
            tenantId: resolvedTenantId,
          });
          if (!addonClaim.claimed) {
            return {
              ok: true,
              applied: false,
              action: normalized.action,
              tenantId: resolvedTenantId,
            };
          }
          markInitialRecorded = true;
        } else if (normalized.action === 'payment_completed') {
          const isNewPurchaseOrIncrease = Boolean(
            !existingSeatSub ||
              !existingSeatSub.initialRecorded ||
              existingSeatSub.status === 'canceled' ||
              existingSeatSub.subscriptionId !== seatSubId ||
              targetSeatsCount > existingSeatSub.seats
          );
          if (isNewPurchaseOrIncrease) {
            const previousActiveSeats =
              existingSeatSub &&
              existingSeatSub.status !== 'canceled' &&
              existingSeatSub.subscriptionId === seatSubId
                ? existingSeatSub.seats
                : 0;
            const addedCount = Math.max(
              0,
              normalized.addedSeats ?? targetSeatsCount - previousActiveSeats
            );
            if (addedCount > 0) {
              await this.claimIdempotentWebhookMarker(tx, {
                provider: normalized.provider,
                eventId: `addon_applied:${txnRef}`,
                eventType: `extra_seats_addon.applied:${addedCount}`,
                tenantId: resolvedTenantId,
              });
            }
          }
          markInitialRecorded = true;
        }

        const seatOnlyScheduleMatches = Boolean(
          existingSeatSub &&
            existingSeatSub.scheduledSeats !== null &&
            existingSeatSub.scheduledSeats !== undefined &&
            (isAddonDeltaOnExistingSeatSub ||
              targetSeatsCount === existingSeatSub.scheduledSeats)
        );
        const clearTenantSeatSchedule = Boolean(
          targetSub.scheduledChangeEffectiveAt &&
            !targetSub.scheduledPlanCode &&
            !targetSub.scheduledBillingInterval
        );

        const currentSeatInDb = Math.max(0, Number(targetSub.purchasedExtraSeats ?? 0) || 0);
        let selfHealSeparateSeatSync = false;
        let resolvedTargetSeatsCount = targetSeatsCount;
        if (
          normalized.action === 'sync_subscription' &&
          !hasScheduledSeatReduction &&
          seatSubId &&
          currentSeatInDb > 0 &&
          resolvedTargetSeatsCount < currentSeatInDb &&
          typeof tx.paymentWebhookEvent?.findFirst === 'function'
        ) {
          const pendingSeatMarker = await tx.paymentWebhookEvent
            .findFirst({
              where: {
                provider: normalized.provider,
                eventId: `pending_seat_sync:${seatSubId}:${currentSeatInDb}`,
              },
              select: { id: true },
            })
            .catch(() => null);
          if (pendingSeatMarker) {
            resolvedTargetSeatsCount = currentSeatInDb;
            selfHealSeparateSeatSync = true;
          }
        }

        if (seatSubId) {
          await this.saveSeatSubscriptionRecord(tx, {
            provider: normalized.provider,
            tenantId: resolvedTenantId,
            record: {
              subscriptionId: seatSubId,
              customerId:
                normalized.customerId ||
                existingSeatSub?.customerId ||
                targetSub.billingCustomerId ||
                null,
              billingInterval: seatInterval,
              seats: resolvedTargetSeatsCount,
              status: normalized.billingStatus === 'paused' ? 'paused' : 'active',
              currentPeriodEnd: normalized.currentPeriodEnd
                ? normalized.currentPeriodEnd.toISOString()
                : existingSeatSub?.currentPeriodEnd || null,
              cancelAtPeriodEnd: isAddonDeltaOnExistingSeatSub
                ? false
                : normalized.cancelAtPeriodEnd,
              scheduledSeats: seatOnlyScheduleMatches
                ? null
                : existingSeatSub?.scheduledSeats ?? null,
              scheduledEffectiveAt: seatOnlyScheduleMatches
                ? null
                : existingSeatSub?.scheduledEffectiveAt ?? null,
              initialRecorded: markInitialRecorded,
            },
          });
        }

        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            purchasedExtraSeats: resolvedTargetSeatsCount,
            ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
            ...(clearTenantSeatSchedule
              ? {
                  scheduledPlanCode: null,
                  scheduledBillingInterval: null,
                  scheduledExtraSeats: null,
                  scheduledChangeEffectiveAt: null,
                }
              : {}),
          },
        });

        const syncTargetSeatExt =
          normalized.extraSeatExternalId ||
          config.catalogIds[
            seatInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'
          ] ||
          '';

        return {
          ok: true,
          applied: true,
          action: normalized.action,
          tenantId: resolvedTenantId,
          planCode: targetSub.plan?.code || null,
          extraSeatSyncRequired:
            (isAddonDeltaOnExistingSeatSub || selfHealSeparateSeatSync) &&
            seatSubId &&
            syncTargetSeatExt
              ? {
                  subscriptionId: seatSubId,
                  extraSeatExternalId: syncTargetSeatExt,
                  extraSeats: resolvedTargetSeatsCount,
                  provider: normalized.provider,
                  tenantId: resolvedTenantId,
                }
              : null,
        };
      }
    }

    if (normalized.action === 'upgrade_3ds_completed') {
      const txnRef = normalized.paymentReferenceId || normalized.eventId;
      const dedupeKey = `upgrade_3ds_applied:${txnRef}`;
      const upgradeClaim = await this.claimIdempotentWebhookMarker(tx, {
        provider: normalized.provider,
        eventId: dedupeKey,
        eventType: 'upgrade_3ds.applied',
        tenantId: resolvedTenantId,
      });
      if (!upgradeClaim.claimed) {
        return {
          ok: true,
          applied: false,
          action: normalized.action,
          tenantId: resolvedTenantId,
        };
      }

      const targetSubIsValid =
        targetSub.billingStatus === 'active' &&
        (!normalized.subscriptionId ||
          !targetSub.billingSubscriptionId ||
          targetSub.billingSubscriptionId === normalized.subscriptionId);

      if (!targetSubIsValid) {
        let duplicateTransactionToRefund: string | null = null;
        if (normalized.paymentReferenceId) {
          const refundClaim = await this.claimIdempotentWebhookMarker(tx, {
            provider: normalized.provider,
            eventId: `duplicate_tx_refunded:${normalized.paymentReferenceId}`,
            eventType: 'duplicate_checkout.refunded',
            tenantId: resolvedTenantId,
          });
          if (refundClaim.claimed) {
            duplicateTransactionToRefund = normalized.paymentReferenceId;
          }
        }
        return {
          ok: true,
          applied: false,
          action: 'ignore',
          tenantId: resolvedTenantId,
          planCode: targetSub.plan?.code || null,
          duplicateTransactionToRefund,
        };
      }

      const nextPlan = normalized.planCode
        ? await tx.subscriptionPlan.findUnique({ where: { code: normalized.planCode } })
        : null;
      const priorPlanCodeLower = String(targetSub.plan?.code || '').trim().toLowerCase();
      const priorPlanLabel =
        String(targetSub.customPlanName || targetSub.plan?.name || '').trim() ||
        (priorPlanCodeLower && priorPlanCodeLower in SELF_SERVE_PLAN_LABELS
          ? SELF_SERVE_PLAN_LABELS[priorPlanCodeLower as SelfServePlanCode]
          : '');
      const nextExtraSeats =
        normalized.extraSeats !== null
          ? Math.max(
              Number(targetSub.purchasedExtraSeats ?? 0),
              Math.max(0, Math.floor(normalized.extraSeats))
            )
          : Math.max(0, Number(targetSub.purchasedExtraSeats ?? 0));
      const nextInterval: 'monthly' | 'annual' =
        normalized.billingInterval === 'annual'
          ? 'annual'
          : normalized.billingInterval === 'monthly'
            ? 'monthly'
            : targetSub.billingInterval === 'annual'
              ? 'annual'
              : 'monthly';
      const nextPlanCodeLower = String(
        nextPlan?.code || normalized.planCode || priorPlanCodeLower || 'starter'
      )
        .trim()
        .toLowerCase();

      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          ...(nextPlan ? { planId: nextPlan.id, ...CLEAR_CUSTOM_PLAN_OVERRIDES } : {}),
          purchasedExtraSeats: nextExtraSeats,
          billingProvider: normalized.provider,
          billingEnvironment: config.paymentEnvironment,
          ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
          billingStatus: 'active',
          billingInterval: nextInterval,
          billingCancelAtPeriodEnd: false,
          scheduledPlanCode: null,
          scheduledBillingInterval: null,
          scheduledExtraSeats: null,
          scheduledChangeEffectiveAt: null,
        },
      });

      const resolvedSubId = normalized.subscriptionId || targetSub.billingSubscriptionId || '';
      const syncPlanExt =
        normalized.planExternalId ||
        config.catalogIds[`${nextPlanCodeLower}_${nextInterval}` as BillingCatalogKey] ||
        '';
      const syncSeatExt =
        normalized.extraSeatExternalId ||
        config.catalogIds[nextInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'] ||
        '';
      const upgradeEmailNotice = await this.claimUpgradeEmailNotice(tx, {
        provider: normalized.provider,
        dedupeSuffix: txnRef,
        tenantId: resolvedTenantId,
        previousPlanLabel: priorPlanLabel,
        nextPlan,
        planCode: nextPlanCodeLower,
        billingInterval: nextInterval,
        currentPeriodEnd: targetSub.billingCurrentPeriodEnd
          ? new Date(targetSub.billingCurrentPeriodEnd)
          : null,
        previousSubscriptionId: resolvedSubId,
        newSubscriptionId: resolvedSubId,
      });

      return {
        ok: true,
        applied: true,
        action: normalized.action,
        tenantId: resolvedTenantId,
        planCode: nextPlan?.code || normalized.planCode,
        upgradeEmailNotice,
        subscriptionIdToUncancel:
          targetSub.billingCancelAtPeriodEnd && resolvedSubId ? resolvedSubId : null,
        extraSeatSyncRequired:
          resolvedSubId && syncPlanExt && (nextExtraSeats === 0 || syncSeatExt)
            ? {
                subscriptionId: resolvedSubId,
                planExternalId: syncPlanExt,
                extraSeatExternalId: syncSeatExt || undefined,
                extraSeats: nextExtraSeats,
                provider: normalized.provider,
                tenantId: resolvedTenantId,
                syncPeriodEnd:
                  nextInterval !== (targetSub.billingInterval === 'annual' ? 'annual' : 'monthly'),
              }
            : null,
      };
    }

    if (normalized.action === 'add_extra_seats' && normalized.extraSeats !== null) {
      const txnRef = normalized.paymentReferenceId || normalized.eventId;
      const dedupeKey = `addon_applied:${txnRef}`;
      const addedSeatsCount = Math.max(
        0,
        normalized.addedSeats ??
          (Math.max(0, Math.floor(normalized.extraSeats)) - Number(targetSub.purchasedExtraSeats ?? 0))
      );
      const addonClaim = await this.claimIdempotentWebhookMarker(tx, {
        provider: normalized.provider,
        eventId: dedupeKey,
        eventType: `extra_seats_addon.applied:${addedSeatsCount}`,
        tenantId: resolvedTenantId,
      });
      if (!addonClaim.claimed) {
        return {
          ok: true,
          applied: false,
          action: normalized.action,
          tenantId: resolvedTenantId,
        };
      }

      const nextExtraSeats = Math.max(
        Number(targetSub.purchasedExtraSeats ?? 0),
        Math.max(0, Math.floor(normalized.extraSeats))
      );
      const planCodeLower = String(normalized.planCode || targetSub.plan?.code || 'starter')
        .trim()
        .toLowerCase();
      const intervalNorm: 'monthly' | 'annual' =
        normalized.billingInterval === 'annual' || targetSub.billingInterval === 'annual'
          ? 'annual'
          : 'monthly';
      const onlySeatReductionPending =
        Boolean(targetSub.scheduledChangeEffectiveAt) &&
        (!targetSub.scheduledPlanCode || targetSub.scheduledPlanCode === planCodeLower) &&
        (!targetSub.scheduledBillingInterval ||
          targetSub.scheduledBillingInterval === intervalNorm);

      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          purchasedExtraSeats: nextExtraSeats,
          ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
          ...(onlySeatReductionPending
            ? {
                scheduledPlanCode: null,
                scheduledBillingInterval: null,
                scheduledExtraSeats: null,
                scheduledChangeEffectiveAt: null,
              }
            : {}),
        },
      });

      const pendingDowngrade = this.resolvePendingPlanOrIntervalDowngrade(targetSub);
      const syncTargetPlanExt = pendingDowngrade.hasDowngrade && pendingDowngrade.targetPlanCode
        ? config.catalogIds[
            `${pendingDowngrade.targetPlanCode}_${pendingDowngrade.targetInterval}` as BillingCatalogKey
          ] || ''
        : normalized.planExternalId ||
          config.catalogIds[`${planCodeLower}_${intervalNorm}` as BillingCatalogKey] ||
          '';
      const syncTargetSeatExt = pendingDowngrade.hasDowngrade
        ? config.catalogIds[
            pendingDowngrade.targetInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'
          ] || ''
        : normalized.extraSeatExternalId ||
          config.catalogIds[
            intervalNorm === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'
          ] ||
          '';
      const syncTargetSeats = pendingDowngrade.hasDowngrade
        ? pendingDowngrade.targetExtraSeats
        : nextExtraSeats;
      const resolvedSubId = normalized.subscriptionId || targetSub.billingSubscriptionId || '';

      return {
        ok: true,
        applied: true,
        action: normalized.action,
        tenantId: resolvedTenantId,
        planCode: targetSub.plan?.code || normalized.planCode,
        extraSeatSyncRequired:
          resolvedSubId && syncTargetPlanExt && (syncTargetSeats === 0 || syncTargetSeatExt)
            ? {
                subscriptionId: resolvedSubId,
                planExternalId: syncTargetPlanExt,
                extraSeatExternalId: syncTargetSeatExt || undefined,
                extraSeats: syncTargetSeats,
                provider: normalized.provider,
                tenantId: resolvedTenantId,
              }
            : null,
      };
    }

    if (normalized.action === 'payment_completed' && normalized.creditsToAdd && normalized.creditsToAdd > 0) {
      const paymentId = normalized.paymentReferenceId || normalized.eventId;
      const refId = `${normalized.provider}:${paymentId}`;
      const existingPurchase = await tx.aiCreditPurchase.findFirst({
        where: { tenantId: resolvedTenantId, referenceId: refId },
        select: { id: true },
      });
      if (!existingPurchase) {
        const existingProviderLower = String(targetSub.billingProvider || '').trim().toLowerCase();
        const preserveExistingProvider =
          existingProviderLower === 'manual' || existingProviderLower === 'custom';

        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            purchasedCreditsBalance: { increment: normalized.creditsToAdd },
            purchasedCreditsTotal: { increment: normalized.creditsToAdd },
            ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
            ...(preserveExistingProvider
              ? {}
              : {
                  billingProvider: normalized.provider,
                  billingEnvironment: config.paymentEnvironment,
                }),
          },
        });
        await tx.aiCreditPurchase.create({
          data: {
            tenantId: resolvedTenantId,
            subscriptionId: targetSub.id,
            creditsAdded: normalized.creditsToAdd,
            creditsRemaining: normalized.creditsToAdd,
            creditsUsed: 0,
            source: 'PURCHASE',
            packCode: normalized.creditsPackCode || null,
            paymentId,
            referenceId: refId,
            notes: `${BILLING_CATALOG_META[normalized.creditsPackCode || 'credits_1000']?.label || `${normalized.creditsToAdd} Credits`} (${normalized.provider})`,
          },
        });
        return {
          ok: true,
          applied: true,
          action: normalized.action,
          tenantId: resolvedTenantId,
          creditsAdded: normalized.creditsToAdd,
        };
      }
      return {
        ok: true,
        applied: false,
        action: normalized.action,
        tenantId: resolvedTenantId,
        creditsAdded: normalized.creditsToAdd,
      };
    }

    if (normalized.action === 'refund_completed') {
      const paymentId = normalized.paymentReferenceId || normalized.eventId;
      if (paymentId && typeof tx.paymentWebhookEvent?.findFirst === 'function') {
        const duplicateRefundMarker = await tx.paymentWebhookEvent
          .findFirst({
            where: { provider: normalized.provider, eventId: `duplicate_tx_refunded:${paymentId}` },
            select: { id: true },
          })
          .catch(() => null);
        if (duplicateRefundMarker) {
          return { ok: true, applied: false, action: 'ignore', tenantId: resolvedTenantId };
        }
      }
      const refId = `${normalized.provider}:${paymentId}`;
      const packPurchase = await tx.aiCreditPurchase.findFirst({
        where: {
          tenantId: resolvedTenantId,
          OR: [{ paymentId }, { referenceId: refId }],
        },
      });
      if (packPurchase) {
        if (packPurchase.refundStatus !== 'refunded') {
          const remainingInPack =
            Number(packPurchase.creditsRemaining) > 0
              ? Number(packPurchase.creditsRemaining)
              : Number(packPurchase.creditsUsed) === 0
                ? Number(packPurchase.creditsAdded)
                : 0;
          const currentBalance = Math.max(0, Number(targetSub.purchasedCreditsBalance ?? 0));
          const toDeduct = Math.min(remainingInPack, currentBalance);
          await tx.aiCreditPurchase.update({
            where: { id: packPurchase.id },
            data: {
              refundStatus: 'refunded',
              refundedAt: new Date(),
              creditsRemaining: 0,
            },
          });
          if (toDeduct > 0) {
            await tx.tenantSubscription.update({
              where: { id: targetSub.id },
              data: {
                purchasedCreditsBalance: currentBalance - toDeduct,
              },
            });
          }
        }
        return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
      }

      const addonDedupeKey = `addon_applied:${paymentId}`;
      const addonEvent =
        typeof tx.paymentWebhookEvent?.findFirst === 'function'
          ? await tx.paymentWebhookEvent
              .findFirst({
                where: { provider: normalized.provider, eventId: addonDedupeKey },
                select: { eventType: true },
              })
              .catch(() => null)
          : null;
      const seatsFromEvent = addonEvent?.eventType?.startsWith('extra_seats_addon.applied:')
        ? parseOptionalInt(addonEvent.eventType.split(':')[1])
        : null;
      const seatsToRevert =
        normalized.addedSeats && normalized.addedSeats > 0
          ? normalized.addedSeats
          : seatsFromEvent && seatsFromEvent > 0
            ? seatsFromEvent
            : null;
      if (addonEvent || normalized.itemKind === 'extra_seats_addon' || normalized.itemKind === 'extra_seats_subscription') {
        const currentExtra = Math.max(0, Number(targetSub.purchasedExtraSeats ?? 0));
        const revertCount = seatsToRevert ?? (normalized.isPartialRefund ? 0 : currentExtra);
        if (revertCount > 0 && currentExtra > 0) {
          const nextExtraSeats = Math.max(0, currentExtra - revertCount);
          await tx.tenantSubscription.update({
            where: { id: targetSub.id },
            data: { purchasedExtraSeats: nextExtraSeats },
          });
          if (paymentId) {
            await this.claimIdempotentWebhookMarker(tx, {
              provider: normalized.provider,
              eventId: `addon_refunded:${paymentId}`,
              eventType: `extra_seats_addon.refunded:${revertCount}`,
              tenantId: resolvedTenantId,
            });
          }
          if (existingSeatSub?.subscriptionId) {
            const seatInterval: 'monthly' | 'annual' = existingSeatSub.billingInterval;
            const resolvedSeatExt =
              config.catalogIds[
                seatInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'
              ] || '';
            if (nextExtraSeats === 0) {
              await this.saveSeatSubscriptionRecord(tx, {
                provider: normalized.provider,
                tenantId: resolvedTenantId,
                record: {
                  ...existingSeatSub,
                  seats: 0,
                  status: 'canceled',
                  cancelAtPeriodEnd: false,
                },
              });
              return {
                ok: true,
                applied: true,
                action: normalized.action,
                tenantId: resolvedTenantId,
                extraSeatSubToCancel: {
                  subscriptionId: existingSeatSub.subscriptionId,
                  immediately: true,
                },
              };
            }
            await this.saveSeatSubscriptionRecord(tx, {
              provider: normalized.provider,
              tenantId: resolvedTenantId,
              record: {
                ...existingSeatSub,
                seats: nextExtraSeats,
              },
            });
            return {
              ok: true,
              applied: true,
              action: normalized.action,
              tenantId: resolvedTenantId,
              extraSeatSyncRequired: resolvedSeatExt
                ? {
                    subscriptionId: existingSeatSub.subscriptionId,
                    extraSeatExternalId: resolvedSeatExt,
                    extraSeats: nextExtraSeats,
                    provider: normalized.provider,
                    tenantId: resolvedTenantId,
                  }
                : null,
            };
          }
          const planCodeLower = String(targetSub.plan?.code || 'starter').trim().toLowerCase();
          const intervalNorm: 'monthly' | 'annual' =
            targetSub.billingInterval === 'annual' ? 'annual' : 'monthly';
          const resolvedPlanExt =
            config.catalogIds[`${planCodeLower}_${intervalNorm}` as BillingCatalogKey] || '';
          const resolvedSeatExt =
            config.catalogIds[
              intervalNorm === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'
            ] || '';
          const resolvedSubId = normalized.subscriptionId || targetSub.billingSubscriptionId || '';
          return {
            ok: true,
            applied: true,
            action: normalized.action,
            tenantId: resolvedTenantId,
            extraSeatSyncRequired:
              resolvedSubId && resolvedPlanExt && resolvedSeatExt
                ? {
                    subscriptionId: resolvedSubId,
                    planExternalId: resolvedPlanExt,
                    extraSeatExternalId: resolvedSeatExt,
                    extraSeats: nextExtraSeats,
                    provider: normalized.provider,
                    tenantId: resolvedTenantId,
                  }
                : null,
          };
        }
        return { ok: true, applied: false, action: normalized.action, tenantId: resolvedTenantId };
      }

      if (!normalized.isPartialRefund) {
        const freePlan = await tx.subscriptionPlan.findUnique({ where: { code: 'free' } });
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: this.buildImmediateCancellationResetData(freePlan?.id, targetSub.trialStartedAt),
        });
        return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
      }

      return { ok: true, applied: false, action: normalized.action, tenantId: resolvedTenantId };
    }

    if (
      normalized.action === 'payment_completed' &&
      !normalized.planCode &&
      normalized.subscriptionId &&
      targetSub.billingSubscriptionId === normalized.subscriptionId
    ) {
      if (targetSub.billingStatus === 'past_due' || targetSub.billingStatus === 'on_hold') {
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: { billingStatus: 'active' },
        });
        return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
      }
      return { ok: true, applied: false, action: normalized.action, tenantId: resolvedTenantId };
    }

    if (
      normalized.action === 'sync_subscription' ||
      (normalized.action === 'payment_completed' && normalized.planCode)
    ) {
      const isRecurringPlanEvent = Boolean(
        normalized.planCode && !normalized.creditsToAdd && normalized.itemKind !== 'extra_seats_addon'
      );
      if (isRecurringPlanEvent && !normalized.subscriptionId) {
        // Never activate a subscription plan or cancel the previous subscription until a confirmed
        // active subscriptionId exists from the gateway (e.g. avoid clearing sub on paid/incomplete tx).
        return {
          ok: true,
          applied: false,
          action: 'ignore',
          tenantId: resolvedTenantId,
          planCode: targetSub.plan?.code || null,
        };
      }

      if (normalized.action === 'payment_completed') {
        const txnRef = normalized.paymentReferenceId || normalized.eventId;
        const dedupeKey = `plan_tx_applied:${txnRef}`;
        const planTxClaim = await this.claimIdempotentWebhookMarker(tx, {
          provider: normalized.provider,
          eventId: dedupeKey,
          eventType: 'plan_payment.applied',
          tenantId: resolvedTenantId,
        });
        if (!planTxClaim.claimed) {
          return {
            ok: true,
            applied: false,
            action: normalized.action,
            tenantId: resolvedTenantId,
            planCode: targetSub.plan?.code || normalized.planCode,
          };
        }
      }

      const alreadyActiveOnSameSubscription = Boolean(
        normalized.subscriptionId &&
          targetSub.billingSubscriptionId === normalized.subscriptionId &&
          targetSub.billingStatus === 'active'
      );

      if (
        normalized.balanceAdjustmentCents &&
        normalized.balanceAdjustmentCents > 0 &&
        !alreadyActiveOnSameSubscription
      ) {
        const replaceSubId = normalized.replaceSubscriptionId
          ? String(normalized.replaceSubscriptionId).trim()
          : '';
        const quoteAgeMs =
          typeof normalized.upgradeQuotedAtMs === 'number'
            ? Date.now() - normalized.upgradeQuotedAtMs
            : null;
        const sourceMatches =
          Boolean(replaceSubId) &&
          targetSub.billingStatus === 'active' &&
          targetSub.billingSubscriptionId === replaceSubId;
        const quoteFresh =
          quoteAgeMs === null || (quoteAgeMs >= 0 && quoteAgeMs <= UPGRADE_CHECKOUT_MAX_AGE_MS);

        let creditLockAcquired = false;
        const creditLockId = `upgrade_credit_consumed:${replaceSubId}`;
        const canQueryMarkers =
          typeof tx.paymentWebhookEvent?.findFirst === 'function' ||
          typeof tx.paymentWebhookEvent?.create === 'function';

        if (canQueryMarkers) {
          const existingLock =
            typeof tx.paymentWebhookEvent?.findFirst === 'function'
              ? await tx.paymentWebhookEvent.findFirst({
                  where: { provider: normalized.provider, eventId: creditLockId },
                  select: { id: true, eventType: true },
                })
              : null;

          if (existingLock) {
            // Follow-up events (e.g. subscription.activated) for the SAME winning subscription must succeed
            const lockedSubId = existingLock.eventType?.startsWith('upgrade_credit.consumed:')
              ? existingLock.eventType.slice('upgrade_credit.consumed:'.length).trim()
              : '';
            creditLockAcquired = Boolean(
              lockedSubId && normalized.subscriptionId && lockedSubId === normalized.subscriptionId
            );
          } else if (sourceMatches && quoteFresh) {
            const lockClaim = await this.claimIdempotentWebhookMarker(tx, {
              provider: normalized.provider,
              eventId: creditLockId,
              eventType: normalized.subscriptionId
                ? `upgrade_credit.consumed:${normalized.subscriptionId}`
                : 'upgrade_credit.consumed',
              tenantId: resolvedTenantId,
            });
            if (lockClaim.claimed) {
              creditLockAcquired = true;
            } else {
              const lockedSubId = lockClaim.existing?.eventType?.startsWith('upgrade_credit.consumed:')
                ? lockClaim.existing.eventType.slice('upgrade_credit.consumed:'.length).trim()
                : '';
              creditLockAcquired = Boolean(
                lockedSubId && normalized.subscriptionId && lockedSubId === normalized.subscriptionId
              );
            }
          }
        } else {
          creditLockAcquired = sourceMatches && quoteFresh;
        }

        if (!creditLockAcquired) {
          const duplicateSubId =
            normalized.subscriptionId &&
            normalized.subscriptionId !== targetSub.billingSubscriptionId
              ? normalized.subscriptionId
              : null;
          let duplicateTransactionToRefund: string | null = null;
          if (normalized.action === 'payment_completed' && normalized.paymentReferenceId) {
            const refundClaim = await this.claimIdempotentWebhookMarker(tx, {
              provider: normalized.provider,
              eventId: `duplicate_tx_refunded:${normalized.paymentReferenceId}`,
              eventType: 'duplicate_checkout.refunded',
              tenantId: resolvedTenantId,
            });
            if (refundClaim.claimed) {
              duplicateTransactionToRefund = normalized.paymentReferenceId;
            }
          }
          return {
            ok: true,
            applied: false,
            action: 'ignore',
            tenantId: resolvedTenantId,
            planCode: targetSub.plan?.code || null,
            duplicateSubscriptionIdToCancel: duplicateSubId,
            duplicateTransactionToRefund,
          };
        }
      }

      const nextPlan = normalized.planCode
        ? await tx.subscriptionPlan.findUnique({ where: { code: normalized.planCode } })
        : null;

      const priorPlanCodeLower = String(targetSub.plan?.code || '').trim().toLowerCase();
      const priorPlanLabel =
        String(targetSub.customPlanName || targetSub.plan?.name || '').trim() ||
        (priorPlanCodeLower && priorPlanCodeLower in SELF_SERVE_PLAN_LABELS
          ? SELF_SERVE_PLAN_LABELS[priorPlanCodeLower as SelfServePlanCode]
          : '');
      const priorSubId = targetSub.billingSubscriptionId
        ? String(targetSub.billingSubscriptionId).trim()
        : null;
      const priorProvider = targetSub.billingProvider;
      let previousSubscriptionIdToCancel: string | null = null;

      if (
        normalized.replaceSubscriptionId &&
        normalized.replaceSubscriptionId !== normalized.subscriptionId
      ) {
        previousSubscriptionIdToCancel = normalized.replaceSubscriptionId;
      } else if (
        priorSubId &&
        normalized.subscriptionId &&
        priorSubId !== normalized.subscriptionId &&
        priorProvider === normalized.provider
      ) {
        previousSubscriptionIdToCancel = priorSubId;
      }

      if (
        previousSubscriptionIdToCancel &&
        alreadyActiveOnSameSubscription &&
        typeof tx.paymentWebhookEvent?.findFirst === 'function'
      ) {
        const alreadyReplaced = await tx.paymentWebhookEvent
          .findFirst({
            where: {
              provider: normalized.provider,
              eventId: `replaced_sub:${previousSubscriptionIdToCancel}`,
            },
            select: { id: true },
          })
          .catch(() => null);
        if (alreadyReplaced) {
          previousSubscriptionIdToCancel = null;
        }
      }

      const pendingEffectiveMs = targetSub.scheduledChangeEffectiveAt
        ? new Date(targetSub.scheduledChangeEffectiveAt).getTime()
        : 0;
      const hasFutureScheduledChange =
        pendingEffectiveMs > Date.now() &&
        Boolean(
          targetSub.scheduledPlanCode ||
            targetSub.scheduledBillingInterval ||
            (targetSub.scheduledExtraSeats !== null && targetSub.scheduledExtraSeats !== undefined)
        );
      const currentRank =
        PLAN_TIER_RANK[String(targetSub.plan?.code || 'free').trim().toLowerCase()] ?? 0;
      const normalizedRank = normalized.planCode
        ? PLAN_TIER_RANK[normalized.planCode] ?? 0
        : currentRank;
      const isExplicitUpgradeEvent =
        Boolean(normalized.replaceSubscriptionId) ||
        (Boolean(normalized.subscriptionId) &&
          Boolean(priorSubId) &&
          normalized.subscriptionId !== priorSubId) ||
        normalizedRank > currentRank ||
        (normalized.billingInterval === 'annual' && targetSub.billingInterval === 'monthly');
      const isDodoScheduledTransitionCompleted =
        normalized.provider === 'dodopayments' &&
        normalized.hasRemoteScheduledChange === false;

      const isMidCycleScheduledDowngradeWebhook =
        hasFutureScheduledChange &&
        !isExplicitUpgradeEvent &&
        !isDodoScheduledTransitionCompleted;

      if (isMidCycleScheduledDowngradeWebhook) {
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            billingStatus: 'active',
            ...(normalized.currentPeriodEnd
              ? { billingCurrentPeriodEnd: normalized.currentPeriodEnd }
              : {}),
            billingCancelAtPeriodEnd: normalized.cancelAtPeriodEnd,
          },
        });
        return {
          ok: true,
          applied: true,
          action: normalized.action,
          tenantId: resolvedTenantId,
          planCode: targetSub.plan?.code || normalized.planCode,
          previousSubscriptionIdToCancel: null,
        };
      }

      const preserveLocalSchedule =
        normalized.provider === 'dodopayments' &&
        hasFutureScheduledChange &&
        normalized.hasRemoteScheduledChange !== false &&
        !isExplicitUpgradeEvent;

      const currentExtraInDb = Math.max(0, Number(targetSub.purchasedExtraSeats ?? 0) || 0);
      let selfHealExtraSeatSync: {
        subscriptionId: string;
        planExternalId: string;
        extraSeatExternalId: string;
        extraSeats: number;
        provider?: Exclude<PaymentProviderName, 'none'>;
        tenantId?: string | null;
      } | null = null;
      let nextPurchasedExtraSeats =
        usesSeparate && (!normalized.extraSeats || normalized.extraSeats === 0)
          ? undefined
          : normalized.extraSeats !== null
            ? normalized.extraSeats
            : normalized.planCode && normalized.planCode !== targetSub.plan?.code
              ? usesSeparate
                ? undefined
                : 0
              : undefined;

      if (
        !usesSeparate &&
        alreadyActiveOnSameSubscription &&
        !isExplicitUpgradeEvent &&
        !hasFutureScheduledChange &&
        currentExtraInDb > 0 &&
        (normalized.extraSeats ?? 0) < currentExtraInDb &&
        targetSub.billingSubscriptionId &&
        typeof tx.paymentWebhookEvent?.findFirst === 'function'
      ) {
        const pendingSeatMarker = await tx.paymentWebhookEvent
          .findFirst({
            where: {
              provider: normalized.provider,
              eventId: `pending_seat_sync:${targetSub.billingSubscriptionId}:${currentExtraInDb}`,
            },
            select: { id: true },
          })
          .catch(() => null);
        if (pendingSeatMarker) {
          nextPurchasedExtraSeats = currentExtraInDb;
          const healPlanLower = String(normalized.planCode || targetSub.plan?.code || 'starter')
            .trim()
            .toLowerCase();
          const healInterval: 'monthly' | 'annual' =
            (normalized.billingInterval || targetSub.billingInterval) === 'annual'
              ? 'annual'
              : 'monthly';
          const healPlanExt =
            config.catalogIds[`${healPlanLower}_${healInterval}` as BillingCatalogKey] || '';
          const healSeatExt =
            config.catalogIds[
              healInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly'
            ] || '';
          if (healPlanExt && healSeatExt) {
            selfHealExtraSeatSync = {
              subscriptionId: targetSub.billingSubscriptionId,
              planExternalId: healPlanExt,
              extraSeatExternalId: healSeatExt,
              extraSeats: currentExtraInDb,
              provider: normalized.provider,
              tenantId: resolvedTenantId,
            };
          }
        }
      }

      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          ...(nextPlan ? { planId: nextPlan.id, ...CLEAR_CUSTOM_PLAN_OVERRIDES } : {}),
          ...(nextPurchasedExtraSeats !== undefined
            ? { purchasedExtraSeats: nextPurchasedExtraSeats }
            : {}),
          billingProvider: normalized.provider,
          billingEnvironment: config.paymentEnvironment,
          ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
          ...(normalized.subscriptionId
            ? { billingSubscriptionId: normalized.subscriptionId }
            : {}),
          billingStatus: 'active',
          ...(normalized.billingInterval ? { billingInterval: normalized.billingInterval } : {}),
          ...(normalized.currentPeriodEnd
            ? { billingCurrentPeriodEnd: normalized.currentPeriodEnd }
            : {}),
          billingCancelAtPeriodEnd: isExplicitUpgradeEvent ? false : normalized.cancelAtPeriodEnd,
          ...(preserveLocalSchedule
            ? {}
            : {
                scheduledPlanCode: null,
                scheduledBillingInterval: null,
                scheduledExtraSeats: null,
                scheduledChangeEffectiveAt: null,
              }),
        },
      });
      let upgradeEmailNotice: UpgradeConfirmationNotice | null = null;
      if (
        previousSubscriptionIdToCancel &&
        (typeof tx.paymentWebhookEvent?.findFirst === 'function' ||
          typeof tx.paymentWebhookEvent?.create === 'function')
      ) {
        const replacedKey = `replaced_sub:${previousSubscriptionIdToCancel}`;
        const replacedClaim = await this.claimIdempotentWebhookMarker(tx, {
          provider: normalized.provider,
          eventId: replacedKey,
          eventType: 'subscription.replaced',
          tenantId: resolvedTenantId,
        });
        if (!replacedClaim.claimed) {
          previousSubscriptionIdToCancel = null;
        }

        if (previousSubscriptionIdToCancel) {
          const nextInterval: 'monthly' | 'annual' =
            normalized.billingInterval === 'annual' ? 'annual' : 'monthly';
          upgradeEmailNotice = await this.claimUpgradeEmailNotice(tx, {
            provider: normalized.provider,
            dedupeSuffix: previousSubscriptionIdToCancel,
            tenantId: resolvedTenantId,
            previousPlanLabel: priorPlanLabel,
            nextPlan,
            planCode: normalized.planCode,
            billingInterval: nextInterval,
            currentPeriodEnd: normalized.currentPeriodEnd,
            previousSubscriptionId: previousSubscriptionIdToCancel,
            newSubscriptionId: normalized.subscriptionId,
          });
        }
      } else if (normalized.isExplicitInPlaceUpgrade && isExplicitUpgradeEvent) {
        const nextInterval: 'monthly' | 'annual' =
          normalized.billingInterval === 'annual' ? 'annual' : 'monthly';
        const inplaceSuffix = `inplace:${normalized.paymentReferenceId || normalized.eventId}`;
        upgradeEmailNotice = await this.claimUpgradeEmailNotice(tx, {
          provider: normalized.provider,
          dedupeSuffix: inplaceSuffix,
          tenantId: resolvedTenantId,
          previousPlanLabel: priorPlanLabel,
          nextPlan,
          planCode: normalized.planCode,
          billingInterval: nextInterval,
          currentPeriodEnd: normalized.currentPeriodEnd,
          previousSubscriptionId: priorSubId,
          newSubscriptionId: normalized.subscriptionId || priorSubId,
        });
      }
      return {
        ok: true,
        applied: true,
        action: normalized.action,
        tenantId: resolvedTenantId,
        planCode: normalized.planCode,
        previousSubscriptionIdToCancel,
        upgradeEmailNotice,
        extraSeatSyncRequired: selfHealExtraSeatSync,
        subscriptionIdToUncancel:
          isExplicitUpgradeEvent &&
          normalized.cancelAtPeriodEnd &&
          !previousSubscriptionIdToCancel &&
          normalized.subscriptionId
            ? normalized.subscriptionId
            : null,
      };
    }

    // Ignore stale/unlinked failure or cancellation events so an unsuccessful upgrade checkout
    // or a previously replaced subscription can NEVER cancel or suspend the active workspace plan.
    const isReplacedSubscription =
      Boolean(normalized.subscriptionId) &&
      typeof tx.paymentWebhookEvent?.findFirst === 'function'
        ? Boolean(
            await tx.paymentWebhookEvent
              .findFirst({
                where: {
                  provider: normalized.provider,
                  eventId: `replaced_sub:${normalized.subscriptionId}`,
                },
                select: { id: true },
              })
              .catch(() => null)
          )
        : false;
    const staleReplacedSubEvent =
      isReplacedSubscription ||
      (Boolean(targetSub.billingSubscriptionId) &&
        normalized.subscriptionId !== targetSub.billingSubscriptionId) ||
      (Boolean(normalized.replaceSubscriptionId) &&
        normalized.subscriptionId !== targetSub.billingSubscriptionId) ||
      (!targetSub.billingSubscriptionId && Boolean(normalized.subscriptionId));

    if (staleReplacedSubEvent) {
      return {
        ok: true,
        applied: false,
        action: 'ignore',
        tenantId: resolvedTenantId,
      };
    }

    if (normalized.action === 'past_due') {
      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          billingStatus: 'past_due',
        },
      });
      return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
    }

    if (normalized.action === 'on_hold') {
      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          billingStatus: 'on_hold',
        },
      });
      return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
    }

    if (normalized.action === 'pause_subscription') {
      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          billingStatus: 'paused',
        },
      });
      return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
    }

    if (normalized.action === 'subscription_failed') {
      if (targetSub.plan?.code === 'free' || !targetSub.billingSubscriptionId) {
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            billingStatus: 'failed',
          },
        });
        return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
      }
      return { ok: true, applied: false, action: 'ignore', tenantId: resolvedTenantId };
    }

    if (normalized.action === 'cancel_subscription') {
      let extraSeatSubToCancel: { subscriptionId: string; immediately: boolean } | null = null;
      const hasLiveSeatSub = Boolean(
        existingSeatSub?.subscriptionId && existingSeatSub.status !== 'canceled'
      );
      if (
        normalized.cancelAtPeriodEnd &&
        normalized.currentPeriodEnd &&
        normalized.currentPeriodEnd.getTime() > Date.now()
      ) {
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            billingCancelAtPeriodEnd: true,
            billingCurrentPeriodEnd: normalized.currentPeriodEnd,
            scheduledPlanCode: null,
            scheduledBillingInterval: null,
            scheduledExtraSeats: null,
            scheduledChangeEffectiveAt: null,
          },
        });
        if (hasLiveSeatSub && existingSeatSub) {
          extraSeatSubToCancel = {
            subscriptionId: existingSeatSub.subscriptionId,
            immediately: false,
          };
          await this.saveSeatSubscriptionRecord(tx, {
            provider: normalized.provider,
            tenantId: resolvedTenantId,
            record: {
              ...existingSeatSub,
              cancelAtPeriodEnd: true,
              scheduledSeats: 0,
              scheduledEffectiveAt: normalized.currentPeriodEnd.toISOString(),
            },
          });
        }
      } else {
        const freePlan = await tx.subscriptionPlan.findUnique({ where: { code: 'free' } });
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: this.buildImmediateCancellationResetData(freePlan?.id, targetSub.trialStartedAt),
        });
        if (hasLiveSeatSub && existingSeatSub) {
          extraSeatSubToCancel = {
            subscriptionId: existingSeatSub.subscriptionId,
            immediately: true,
          };
          await this.saveSeatSubscriptionRecord(tx, {
            provider: normalized.provider,
            tenantId: resolvedTenantId,
            record: {
              ...existingSeatSub,
              seats: 0,
              status: 'canceled',
              cancelAtPeriodEnd: false,
              scheduledSeats: null,
              scheduledEffectiveAt: null,
            },
          });
        }
      }
      return {
        ok: true,
        applied: true,
        action: normalized.action,
        tenantId: resolvedTenantId,
        ...(extraSeatSubToCancel ? { extraSeatSubToCancel } : {}),
      };
    }

    return { ok: true, applied: false, action: normalized.action, tenantId: resolvedTenantId };
  }

  private isTransactionOwnedByTenant(
    meta: { tenantId?: string | null; customerId?: string | null },
    expectedTenantId: string,
    sub: { billingCustomerId?: string | null } | null | undefined
  ): boolean {
    return Boolean(
      (meta.tenantId && meta.tenantId === expectedTenantId) ||
        (!meta.tenantId &&
          Boolean(sub?.billingCustomerId && meta.customerId === sub.billingCustomerId))
    );
  }

  /**
   * Returns server-verified checkout display context and upgrade-credit lock state for a gateway transaction.
   */
  async getCheckoutContextForTenant(
    tenantId: string,
    transactionIdInput: string
  ): Promise<CheckoutSessionContextSummary> {
    const cleanTxnId = String(transactionIdInput || '').trim();
    if (!cleanTxnId || cleanTxnId.length > 128) {
      const err: any = new Error('Invalid transaction ID.');
      err.statusCode = 400;
      throw err;
    }

    const { adapter } = this.resolveConfiguredGateway();
    if (typeof adapter.fetchCheckoutSessionContext !== 'function') {
      return {
        transactionId: cleanTxnId,
        catalog: '',
        planParam: '',
        extraSeats: 0,
        balanceCreditCents: 0,
        prevPlan: '',
        rawCents: 0,
        discountAmountCents: 0,
        discountPercent: null,
        discountCode: '',
        lockUpgradeCreditDiscount: false,
      };
    }

    const ctx = await adapter.fetchCheckoutSessionContext(cleanTxnId);
    if (!ctx) {
      const err: any = new Error('Checkout transaction not found.');
      err.statusCode = 404;
      throw err;
    }

    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!this.isTransactionOwnedByTenant(ctx, tenantId, sub)) {
      const err: any = new Error('Transaction does not belong to the active workspace.');
      err.statusCode = 403;
      throw err;
    }

    const fallbackPrevPlan =
      !ctx.prevPlan && ctx.balanceCreditCents > 0
        ? String(sub?.customPlanName || sub?.plan?.name || '').trim()
        : ctx.prevPlan;
    const customerId = ctx.customerId || sub?.billingCustomerId || null;
    const customerAuthToken =
      customerId && typeof adapter.createCustomerAuthToken === 'function'
        ? await adapter.createCustomerAuthToken(customerId)
        : null;

    return {
      transactionId: cleanTxnId,
      catalog: ctx.catalog,
      planParam: ctx.planParam,
      extraSeats: ctx.extraSeats,
      balanceCreditCents: ctx.balanceCreditCents,
      prevPlan: fallbackPrevPlan,
      rawCents: ctx.rawCents,
      discountAmountCents: ctx.discountAmountCents,
      discountPercent: ctx.discountPercent,
      discountCode: ctx.discountCode,
      lockUpgradeCreditDiscount: ctx.lockUpgradeCreditDiscount,
      ...(customerAuthToken ? { customerAuthToken } : {}),
      ...(ctx.quoteExpired ? { quoteExpired: true } : {}),
    };
  }

  /**
   * Verifies a checkout transaction directly with the payment gateway after browser completion
   * so top-ups and upgrades reflect immediately without waiting for async webhooks, while staying
   * strictly idempotent alongside webhooks via `AiCreditPurchase.referenceId` and advisory locks.
   */
  async syncTransactionForTenant(
    tenantId: string,
    transactionIdInput: string
  ): Promise<{
    synced: boolean;
    cancelled?: boolean;
    alreadyApplied?: boolean;
    status: string;
    creditsAdded?: number;
    planCode?: string | null;
  }> {
    const cleanTxnId = String(transactionIdInput || '').trim();
    if (!cleanTxnId || cleanTxnId.length > 128) {
      const err: any = new Error('Invalid transaction ID.');
      err.statusCode = 400;
      throw err;
    }

    const { config, adapter } = this.resolveConfiguredGateway();
    if (typeof adapter.fetchAndNormalizeTransaction !== 'function') {
      return { synced: false, status: 'unsupported_sync' };
    }

    const fetched = await adapter.fetchAndNormalizeTransaction(cleanTxnId);
    if (!fetched.completed || !fetched.event) {
      if (fetched.event) {
        const subCheck = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
        if (this.isTransactionOwnedByTenant(fetched.event, tenantId, subCheck)) {
          fetched.event.tenantId = tenantId;
          await prisma.$transaction((tx) =>
            this.applyNormalizedBillingEvent(tx, { config, normalized: fetched.event! })
          );
        }
      }
      return {
        synced: false,
        cancelled: Boolean(fetched.cancelled),
        status: fetched.status,
      };
    }

    const normalized = fetched.event;
    const sub = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    if (!this.isTransactionOwnedByTenant(normalized, tenantId, sub)) {
      const err: any = new Error('Transaction does not belong to the active workspace.');
      err.statusCode = 403;
      throw err;
    }

    if (
      normalized.planCode &&
      !normalized.creditsToAdd &&
      normalized.currentPeriodEnd &&
      normalized.currentPeriodEnd.getTime() <= Date.now()
    ) {
      const err: any = new Error('This subscription payment period has already expired.');
      err.statusCode = 400;
      throw err;
    }

    normalized.tenantId = tenantId;
    await aiUsageService.ensureDefaultPlansSeeded();

    const outcome = await prisma.$transaction((tx) =>
      this.applyNormalizedBillingEvent(tx, { config, normalized })
    );

    if (outcome.duplicateSubscriptionIdToCancel || outcome.duplicateTransactionToRefund) {
      if (outcome.duplicateSubscriptionIdToCancel) {
        await this.cancelPreviousSubscriptionSafely(adapter, outcome.duplicateSubscriptionIdToCancel);
      }
      if (outcome.duplicateTransactionToRefund) {
        await this.refundDuplicateTransactionSafely(adapter, outcome.duplicateTransactionToRefund);
      }
      const err: any = new Error(
        'This upgrade checkout discount is no longer valid because the underlying subscription changed or expired.'
      );
      err.statusCode = 409;
      throw err;
    }
    if (outcome.previousSubscriptionIdToCancel) {
      await this.cancelPreviousSubscriptionSafely(adapter, outcome.previousSubscriptionIdToCancel);
    }
    if (outcome.upgradeEmailNotice) {
      await this.sendUpgradeConfirmationSafely(outcome.upgradeEmailNotice);
    }
    if (outcome.subscriptionIdToUncancel && typeof adapter.revokeCancellation === 'function') {
      await adapter.revokeCancellation({ subscriptionId: outcome.subscriptionIdToUncancel }).catch(() => null);
    }
    if (outcome.extraSeatSubToCancel && typeof adapter.cancelSubscription === 'function') {
      await adapter.cancelSubscription(outcome.extraSeatSubToCancel).catch(() => null);
    }
    if (outcome.extraSeatSyncRequired) {
      await this.syncExtraSeatsWithGatewaySafely(adapter, outcome.extraSeatSyncRequired);
    }

    return {
      synced: true,
      cancelled: false,
      alreadyApplied: !outcome.applied,
      status: fetched.status,
      creditsAdded: outcome.creditsAdded,
      planCode: outcome.planCode,
    };
  }

  /**
   * Pulls live subscription status directly from Paddle / Dodo so cancellations or payment failures
   * performed in Customer Portal reflect immediately even if webhooks were delayed or missed.
   */
  async syncSubscriptionStatusForTenant(tenantId: string): Promise<{
    synced: boolean;
    billingStatus: string | null;
    cancelAtPeriodEnd: boolean;
  }> {
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });
    if (!sub) {
      return { synced: false, billingStatus: null, cancelAtPeriodEnd: false };
    }

    if (
      sub.billingCancelAtPeriodEnd &&
      sub.billingCurrentPeriodEnd &&
      new Date(sub.billingCurrentPeriodEnd).getTime() <= Date.now()
    ) {
      const freePlan = await prisma.subscriptionPlan.findUnique({ where: { code: 'free' } });
      await prisma.tenantSubscription.update({
        where: { id: sub.id },
        data: this.buildImmediateCancellationResetData(freePlan?.id, sub.trialStartedAt),
      });
      return { synced: true, billingStatus: 'canceled', cancelAtPeriodEnd: false };
    }

    const config = resolvePaymentConfig(this.getEnv());
    if (
      !config.configured ||
      config.provider === 'none' ||
      !sub.billingSubscriptionId ||
      sub.billingProvider !== config.provider ||
      sub.billingEnvironment !== config.paymentEnvironment
    ) {
      return {
        synced: false,
        billingStatus: sub.billingStatus || null,
        cancelAtPeriodEnd: Boolean(sub.billingCancelAtPeriodEnd),
      };
    }

    const adapter = this.buildAdapter(config);
    if (typeof adapter.fetchSubscriptionStatus !== 'function') {
      return {
        synced: false,
        billingStatus: sub.billingStatus || null,
        cancelAtPeriodEnd: Boolean(sub.billingCancelAtPeriodEnd),
      };
    }

    const liveEvent = await adapter.fetchSubscriptionStatus(sub.billingSubscriptionId);
    if (liveEvent) {
      liveEvent.tenantId = tenantId;
      await aiUsageService.ensureDefaultPlansSeeded();
      const syncOutcome = await prisma.$transaction((tx) =>
        this.applyNormalizedBillingEvent(tx, { config, normalized: liveEvent })
      );
      if (syncOutcome.extraSeatSubToCancel && typeof adapter.cancelSubscription === 'function') {
        await adapter.cancelSubscription(syncOutcome.extraSeatSubToCancel).catch(() => null);
      }
      if (syncOutcome.extraSeatSyncRequired) {
        await this.syncExtraSeatsWithGatewaySafely(adapter, syncOutcome.extraSeatSyncRequired);
      }
    }

    if (config.provider === 'paddle') {
      const seatSub = await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId);
      if (seatSub?.subscriptionId && seatSub.status !== 'canceled') {
        const liveSeatEvent = await adapter
          .fetchSubscriptionStatus(seatSub.subscriptionId)
          .catch(() => null);
        if (liveSeatEvent) {
          liveSeatEvent.tenantId = tenantId;
          liveSeatEvent.itemKind = 'extra_seats_subscription';
          const seatSyncOutcome = await prisma.$transaction((tx) =>
            this.applyNormalizedBillingEvent(tx, { config, normalized: liveSeatEvent })
          );
          if (seatSyncOutcome.extraSeatSyncRequired) {
            await this.syncExtraSeatsWithGatewaySafely(
              adapter,
              seatSyncOutcome.extraSeatSyncRequired
            );
          }
        }
      }
    }

    if (!liveEvent) {
      return {
        synced: false,
        billingStatus: sub.billingStatus || null,
        cancelAtPeriodEnd: Boolean(sub.billingCancelAtPeriodEnd),
      };
    }

    const refreshed = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    return {
      synced: true,
      billingStatus: refreshed?.billingStatus || liveEvent.billingStatus || null,
      cancelAtPeriodEnd: Boolean(refreshed?.billingCancelAtPeriodEnd),
    };
  }

  /**
   * Cancels the active gateway subscription directly from Billing & Plans (immediately or at period end)
   * and updates the local workspace subscription state synchronously.
   */
  async cancelSubscriptionForTenant(
    tenantId: string,
    params?: { immediately?: boolean }
  ): Promise<{
    cancelled: true;
    immediately: boolean;
    billingStatus: string | null;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
  }> {
    const { config, adapter } = this.resolveConfiguredGateway();
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });

    if (
      !sub?.billingSubscriptionId ||
      sub.billingProvider !== config.provider ||
      sub.billingEnvironment !== config.paymentEnvironment
    ) {
      const err: any = new Error('No active self-serve subscription found to cancel.');
      err.statusCode = 404;
      throw err;
    }

    if (typeof adapter.cancelSubscription !== 'function') {
      const err: any = new Error('Subscription cancellation is not supported for this provider.');
      err.statusCode = 501;
      throw err;
    }

    await this.assertActiveUsersWithinTargetSeats({
      tenantId,
      targetSeatCap: 1,
      actionLabel: 'cancel your subscription',
      singleOwnerOnly: true,
    });

    const immediately = Boolean(params?.immediately);
    const canceledEvent = await adapter.cancelSubscription({
      subscriptionId: sub.billingSubscriptionId,
      immediately,
    });

    let handledSeatCancelViaOutcome = false;
    if (canceledEvent) {
      canceledEvent.tenantId = tenantId;
      await aiUsageService.ensureDefaultPlansSeeded();
      const cancelOutcome = await prisma.$transaction((tx) =>
        this.applyNormalizedBillingEvent(tx, { config, normalized: canceledEvent })
      );
      if (cancelOutcome?.extraSeatSubToCancel) {
        handledSeatCancelViaOutcome = true;
        await adapter
          .cancelSubscription(cancelOutcome.extraSeatSubToCancel)
          .catch(() => null);
      }
    }

    if (!handledSeatCancelViaOutcome && config.provider === 'paddle') {
      const seatSub = await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId);
      if (seatSub?.subscriptionId && seatSub.status !== 'canceled') {
        await adapter
          .cancelSubscription({ subscriptionId: seatSub.subscriptionId, immediately })
          .catch(() => null);
        await prisma.$transaction((tx) =>
          this.saveSeatSubscriptionRecord(tx, {
            provider: config.provider as Exclude<PaymentProviderName, 'none'>,
            tenantId,
            record: {
              ...seatSub,
              ...(immediately
                ? {
                    seats: 0,
                    status: 'canceled',
                    cancelAtPeriodEnd: false,
                    scheduledSeats: null,
                    scheduledEffectiveAt: null,
                  }
                : {
                    cancelAtPeriodEnd: true,
                    scheduledSeats: 0,
                    scheduledEffectiveAt:
                      seatSub.currentPeriodEnd ||
                      (sub.billingCurrentPeriodEnd
                        ? new Date(sub.billingCurrentPeriodEnd).toISOString()
                        : null),
                  }),
            },
          })
        );
      }
    }

    const updated = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    return {
      cancelled: true,
      immediately,
      billingStatus: updated?.billingStatus || (immediately ? 'canceled' : 'active'),
      cancelAtPeriodEnd: Boolean(updated?.billingCancelAtPeriodEnd),
      currentPeriodEnd: updated?.billingCurrentPeriodEnd
        ? new Date(updated.billingCurrentPeriodEnd).toISOString()
        : null,
    };
  }

  /**
   * Revokes a pending end-of-period cancellation so the current subscription renews as normal.
   */
  async revokeCancellationForTenant(tenantId: string): Promise<{
    revoked: true;
    billingStatus: string | null;
    cancelAtPeriodEnd: boolean;
    currentPeriodEnd: string | null;
  }> {
    const { config, adapter } = this.resolveConfiguredGateway();
    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId },
      include: { plan: true },
    });

    if (
      !sub?.billingSubscriptionId ||
      sub.billingProvider !== config.provider ||
      sub.billingEnvironment !== config.paymentEnvironment
    ) {
      const err: any = new Error('No active self-serve subscription found to resume.');
      err.statusCode = 404;
      throw err;
    }

    if (sub.billingStatus === 'canceled') {
      const err: any = new Error(
        'This subscription has already ended. Choose any plan below to reactivate.'
      );
      err.statusCode = 400;
      throw err;
    }

    this.assertGatewaySubscriptionMutable(sub, config);

    if (!sub.billingCancelAtPeriodEnd) {
      const err: any = new Error('No pending cancellation exists on this subscription.');
      err.statusCode = 400;
      throw err;
    }

    if (typeof adapter.revokeCancellation !== 'function') {
      const err: any = new Error('Revoking cancellation is not supported for this provider.');
      err.statusCode = 501;
      throw err;
    }

    const resumedEvent = await adapter.revokeCancellation({
      subscriptionId: sub.billingSubscriptionId,
    });

    if (resumedEvent) {
      resumedEvent.tenantId = tenantId;
      resumedEvent.cancelAtPeriodEnd = false;
      await aiUsageService.ensureDefaultPlansSeeded();
      await prisma.$transaction((tx) =>
        this.applyNormalizedBillingEvent(tx, { config, normalized: resumedEvent })
      );
    } else {
      await prisma.tenantSubscription.update({
        where: { id: sub.id },
        data: { billingCancelAtPeriodEnd: false },
      });
    }

    if (config.provider === 'paddle') {
      const seatSub = await this.getSeatSubscriptionRecord(prisma, config.provider, tenantId);
      if (seatSub?.subscriptionId && seatSub.cancelAtPeriodEnd && seatSub.status !== 'canceled') {
        await adapter.revokeCancellation({ subscriptionId: seatSub.subscriptionId }).catch(() => null);
        await prisma.$transaction((tx) =>
          this.saveSeatSubscriptionRecord(tx, {
            provider: config.provider as Exclude<PaymentProviderName, 'none'>,
            tenantId,
            record: {
              ...seatSub,
              cancelAtPeriodEnd: false,
              scheduledSeats: null,
              scheduledEffectiveAt: null,
            },
          })
        );
      }
    }

    const updated = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    return {
      revoked: true,
      billingStatus: updated?.billingStatus || 'active',
      cancelAtPeriodEnd: Boolean(updated?.billingCancelAtPeriodEnd),
      currentPeriodEnd: updated?.billingCurrentPeriodEnd
        ? new Date(updated.billingCurrentPeriodEnd).toISOString()
        : null,
    };
  }

  async listInvoicesForTenant(tenantId: string): Promise<{
    provider: PaymentProviderName;
    paymentEnvironment: PaymentEnvironmentName;
    invoices: BillingInvoiceRecord[];
  }> {
    const config = resolvePaymentConfig(this.getEnv());
    if (!config.configured || config.provider === 'none') {
      return {
        provider: config.provider,
        paymentEnvironment: config.paymentEnvironment,
        invoices: [],
      };
    }

    const sub = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    if (
      !sub ||
      (!sub.billingCustomerId && !sub.billingSubscriptionId) ||
      sub.billingProvider !== config.provider ||
      sub.billingEnvironment !== config.paymentEnvironment
    ) {
      return {
        provider: config.provider,
        paymentEnvironment: config.paymentEnvironment,
        invoices: [],
      };
    }

    const adapter = this.buildAdapter(config);
    if (typeof adapter.listInvoices !== 'function') {
      return {
        provider: config.provider,
        paymentEnvironment: config.paymentEnvironment,
        invoices: [],
      };
    }

    const invoices = await adapter.listInvoices({
      customerId: sub.billingCustomerId,
      subscriptionId: sub.billingSubscriptionId,
    });
    return {
      provider: config.provider,
      paymentEnvironment: config.paymentEnvironment,
      invoices,
    };
  }

  async downloadInvoiceForTenant(
    tenantId: string,
    invoiceIdInput: string
  ): Promise<BillingInvoiceDownloadResult> {
    const cleanId = String(invoiceIdInput || '').trim();
    if (!cleanId || cleanId.length > 128) {
      const err: any = new Error('Invalid invoice ID.');
      err.statusCode = 400;
      throw err;
    }

    const { config, adapter } = this.resolveConfiguredGateway();
    if (typeof adapter.getInvoiceDownload !== 'function') {
      const err: any = new Error('Direct invoice download is not supported by this provider.');
      err.statusCode = 501;
      throw err;
    }

    const sub = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    if (
      !sub ||
      sub.billingProvider !== config.provider ||
      sub.billingEnvironment !== config.paymentEnvironment
    ) {
      const err: any = new Error(
        'No active billing profile exists for this payment environment yet.'
      );
      err.statusCode = 404;
      throw err;
    }

    return adapter.getInvoiceDownload({
      transactionId: cleanId,
      expectedTenantId: tenantId,
      sub,
    });
  }

  async handleWebhook(params: {
    providerParam: string;
    rawBody: Buffer | string;
    headers: Record<string, string | string[] | undefined>;
    nowSeconds?: number;
  }): Promise<{ ok: true; deduplicated?: boolean; action?: string; tenantId?: string | null }> {
    const providerClean = String(params.providerParam || '').trim().toLowerCase();
    const provider: PaymentProviderName =
      providerClean === 'paddle'
        ? 'paddle'
        : providerClean === 'dodopayments' || providerClean === 'dodo'
          ? 'dodopayments'
          : 'none';

    if (provider === 'none') {
      const err: any = new Error('Unknown payment webhook provider.');
      err.statusCode = 400;
      throw err;
    }

    const activeConfig = resolvePaymentConfig(this.getEnv());
    if (activeConfig.provider !== 'none' && activeConfig.provider !== provider) {
      const err: any = new Error('Webhook provider does not match the active configured payment provider.');
      err.statusCode = 403;
      throw err;
    }

    const config = resolvePaymentConfig(this.getEnv(), provider);
    const adapter = this.buildAdapter(config);
    const rawStr = Buffer.isBuffer(params.rawBody)
      ? params.rawBody.toString('utf8')
      : String(params.rawBody || '');

    let normalized = adapter.verifyAndNormalizeWebhook({
      rawBody: rawStr,
      headers: params.headers,
      nowSeconds: params.nowSeconds,
    });

    if (!normalized.eventId) {
      const err: any = new Error('Webhook missing event identifier.');
      err.statusCode = 400;
      throw err;
    }

    if (typeof adapter.enrichWebhookEvent === 'function') {
      normalized = await adapter.enrichWebhookEvent(normalized);
    }

    const payloadHash = crypto.createHash('sha256').update(rawStr).digest('hex');

    await aiUsageService.ensureDefaultPlansSeeded();

    const txResult = await prisma.$transaction(async (tx) => {
      try {
        await tx.paymentWebhookEvent.create({
          data: {
            provider: normalized.provider,
            eventId: normalized.eventId,
            eventType: normalized.eventType,
            tenantId: normalized.tenantId,
            payloadHash,
          },
        });
      } catch (err: any) {
        if (err?.code === 'P2002') {
          return { ok: true as const, deduplicated: true };
        }
        throw err;
      }

      const outcome = await this.applyNormalizedBillingEvent(tx, { config, normalized });
      return {
        ok: true as const,
        action: outcome.action,
        tenantId: outcome.tenantId,
        previousSubscriptionIdToCancel: outcome.previousSubscriptionIdToCancel,
        duplicateSubscriptionIdToCancel: outcome.duplicateSubscriptionIdToCancel,
        duplicateTransactionToRefund: outcome.duplicateTransactionToRefund,
        subscriptionIdToUncancel: outcome.subscriptionIdToUncancel,
        upgradeEmailNotice: outcome.upgradeEmailNotice,
        extraSeatSubToCancel: outcome.extraSeatSubToCancel,
        extraSeatSyncRequired: outcome.extraSeatSyncRequired,
      };
    });

    if ('duplicateSubscriptionIdToCancel' in txResult && txResult.duplicateSubscriptionIdToCancel) {
      await this.cancelPreviousSubscriptionSafely(adapter, txResult.duplicateSubscriptionIdToCancel);
    }
    if ('duplicateTransactionToRefund' in txResult && txResult.duplicateTransactionToRefund) {
      await this.refundDuplicateTransactionSafely(adapter, txResult.duplicateTransactionToRefund);
    }
    if ('previousSubscriptionIdToCancel' in txResult && txResult.previousSubscriptionIdToCancel) {
      await this.cancelPreviousSubscriptionSafely(adapter, txResult.previousSubscriptionIdToCancel);
    }
    if ('upgradeEmailNotice' in txResult && txResult.upgradeEmailNotice) {
      await this.sendUpgradeConfirmationSafely(txResult.upgradeEmailNotice);
    }
    if (
      'subscriptionIdToUncancel' in txResult &&
      txResult.subscriptionIdToUncancel &&
      typeof adapter.revokeCancellation === 'function'
    ) {
      await adapter.revokeCancellation({ subscriptionId: txResult.subscriptionIdToUncancel }).catch(() => null);
    }
    if (
      'extraSeatSubToCancel' in txResult &&
      txResult.extraSeatSubToCancel &&
      typeof adapter.cancelSubscription === 'function'
    ) {
      await adapter.cancelSubscription(txResult.extraSeatSubToCancel).catch(() => null);
    }
    if ('extraSeatSyncRequired' in txResult && txResult.extraSeatSyncRequired) {
      await this.syncExtraSeatsWithGatewaySafely(adapter, txResult.extraSeatSyncRequired);
    }

    const {
      previousSubscriptionIdToCancel: _omit,
      duplicateSubscriptionIdToCancel: _omitDup,
      duplicateTransactionToRefund: _omitDupRefund,
      subscriptionIdToUncancel: _omitUncancel,
      upgradeEmailNotice: _omitUpgradeEmail,
      extraSeatSubToCancel: _omitSeatCancel,
      extraSeatSyncRequired: _omitAddonSync,
      ...publicResult
    } = txResult as any;
    return publicResult;
  }
}

export const paymentGatewayService = new PaymentGatewayService();
