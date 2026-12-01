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
import { createPlanUpgradeError, planEnforcementService } from './planLimits';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export type SelfServePlanCode = 'starter' | 'growth' | 'enterprise';

const SELF_SERVE_PLAN_SEATS: Record<SelfServePlanCode, { included: number; maxExtra: number }> = {
  starter: { included: 5, maxExtra: 3 },
  growth: { included: 15, maxExtra: 5 },
  enterprise: { included: 30, maxExtra: 20 },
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
} as const;

export interface CreateCheckoutInput {
  kind: 'plan' | 'credits';
  planCode?: SelfServePlanCode;
  billingInterval?: 'monthly' | 'annual';
  extraSeats?: number;
  packCode?: 'credits_1000' | 'credits_5000';
  returnPath?: string;
}

export interface NormalizedWebhookEvent {
  provider: Exclude<PaymentProviderName, 'none'>;
  eventId: string;
  eventType: string;
  action: 'sync_subscription' | 'cancel_subscription' | 'past_due' | 'payment_completed' | 'ignore';
  tenantId: string | null;
  customerId: string | null;
  subscriptionId: string | null;
  billingStatus: string | null;
  planCode: SelfServePlanCode | null;
  billingInterval: 'monthly' | 'annual' | null;
  extraSeats: number | null;
  creditsPackCode: 'credits_1000' | 'credits_5000' | null;
  creditsToAdd: number | null;
  paymentReferenceId: string | null;
  currentPeriodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
}

interface ProviderCheckoutParams {
  catalogKey: BillingCatalogKey;
  externalId: string;
  extraSeatExternalId?: string;
  extraSeats: number;
  tenantId: string;
  customerId?: string | null;
  customerEmail: string;
  customerName: string;
  returnUrl: string;
  metadata: Record<string, string>;
}

interface ProviderPortalParams {
  customerId: string;
  subscriptionId?: string | null;
}

interface ProviderUpdateSeatsParams {
  subscriptionId: string;
  planExternalId: string;
  extraSeatExternalId: string;
  extraSeats: number;
}

interface PaymentGatewayAdapter {
  createCheckoutSession(params: ProviderCheckoutParams): Promise<{ checkoutUrl: string; sessionId: string }>;
  createPortalSession(params: ProviderPortalParams): Promise<{ portalUrl: string }>;
  updateExtraSeats(params: ProviderUpdateSeatsParams): Promise<void>;
  fetchAndNormalizeTransaction?(transactionId: string): Promise<{
    completed: boolean;
    status: string;
    event: NormalizedWebhookEvent | null;
  }>;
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
  method?: 'GET' | 'POST' | 'PATCH';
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

function parseOptionalDate(val: unknown): Date | null {
  if (!val) return null;
  const d = new Date(String(val));
  return Number.isNaN(d.getTime()) ? null : d;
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
    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/customers/${encodeURIComponent(params.customerId)}/portal-sessions`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: params.subscriptionId ? { subscription_ids: [params.subscriptionId] } : {},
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

  async updateExtraSeats(params: ProviderUpdateSeatsParams) {
    const items: Array<{ price_id: string; quantity: number }> = [
      { price_id: params.planExternalId, quantity: 1 },
    ];
    if (params.extraSeats > 0) {
      items.push({ price_id: params.extraSeatExternalId, quantity: params.extraSeats });
    }

    await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/subscriptions/${encodeURIComponent(params.subscriptionId)}`,
      method: 'PATCH',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Paddle',
      body: {
        items,
        proration_billing_mode: 'prorated_immediately',
      },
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
    for (const item of items) {
      const priceId = String(item?.price?.id || item?.price_id || '').trim();
      const catalog = resolveCatalogItemByExternalId(this.config, priceId);
      if (!catalog) continue;
      if (catalog.kind === 'plan') {
        planCode = catalog.planCode || planCode;
        billingInterval = catalog.billingInterval || billingInterval;
      } else if (catalog.kind === 'extra_seat') {
        extraSeats = parseOptionalInt(item?.quantity) ?? extraSeats;
      } else if (catalog.kind === 'credits' && catalog.credits) {
        const qty = Math.max(1, parseOptionalInt(item?.quantity) ?? 1);
        packFromMeta = {
          code: catalog.key as 'credits_1000' | 'credits_5000',
          credits: catalog.credits,
        };
        creditsFromItems = (creditsFromItems ?? 0) + catalog.credits * qty;
      }
    }

    const scheduledCancel = data?.scheduled_change?.action === 'cancel';
    const rawStatus = String(data?.status || '').trim().toLowerCase();

    let action: NormalizedWebhookEvent['action'] = 'ignore';
    if (
      eventType === 'subscription.created' ||
      eventType === 'subscription.activated' ||
      eventType === 'subscription.updated'
    ) {
      action = rawStatus === 'past_due' ? 'past_due' : rawStatus === 'canceled' ? 'cancel_subscription' : 'sync_subscription';
    } else if (eventType === 'subscription.canceled') {
      action = 'cancel_subscription';
    } else if (eventType === 'subscription.past_due') {
      action = 'past_due';
    } else if (eventType === 'transaction.completed') {
      action = 'payment_completed';
    }

    return {
      provider: 'paddle',
      eventId: params.eventId,
      eventType,
      action,
      tenantId: customData?.tenantId ? String(customData.tenantId).trim() : null,
      customerId: data?.customer_id ? String(data.customer_id).trim() : null,
      subscriptionId: eventType.startsWith('subscription.')
        ? data?.id
          ? String(data.id).trim()
          : null
        : data?.subscription_id
          ? String(data.subscription_id).trim()
          : null,
      billingStatus: rawStatus || null,
      planCode,
      billingInterval,
      extraSeats,
      creditsPackCode: packFromMeta?.code || null,
      creditsToAdd: creditsFromItems ?? packFromMeta?.credits ?? parseOptionalInt(customData?.credits),
      paymentReferenceId: data?.id ? String(data.id).trim() : params.eventId,
      currentPeriodEnd: parseOptionalDate(
        data?.current_billing_period?.ends_at || data?.billing_period?.ends_at
      ),
      cancelAtPeriodEnd: scheduledCancel,
    };
  }

  async fetchAndNormalizeTransaction(transactionId: string): Promise<{
    completed: boolean;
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
    const isCompleted = status === 'completed' || status === 'paid';
    if (!isCompleted) {
      return { completed: false, status: status || 'unknown', event: null };
    }

    const txnId = String(data?.id || transactionId).trim();
    return {
      completed: true,
      status,
      event: this.normalizePaddleTransactionData({
        eventType: 'transaction.completed',
        eventId: `sync_${txnId}`,
        data,
      }),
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
}

class DodoPaymentsAdapter implements PaymentGatewayAdapter {
  constructor(
    private readonly config: ResolvedPaymentConfig,
    private readonly fetchImpl: FetchLike
  ) {}

  async createCheckoutSession(params: ProviderCheckoutParams) {
    const productCart: Array<{ product_id: string; quantity: number }> = [
      { product_id: params.externalId, quantity: 1 },
    ];
    if (params.extraSeats > 0 && params.extraSeatExternalId) {
      productCart.push({ product_id: params.extraSeatExternalId, quantity: params.extraSeats });
    }

    const res = await requestProviderJson({
      fetchImpl: this.fetchImpl,
      url: `${this.config.apiBaseUrl}/checkouts`,
      method: 'POST',
      apiKey: this.config.apiKey,
      timeoutMs: this.config.timeoutMs,
      providerLabel: 'Dodo Payments',
      body: {
        product_cart: productCart,
        customer: params.customerId
          ? { customer_id: params.customerId }
          : { email: params.customerEmail, name: params.customerName },
        return_url: params.returnUrl,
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
    await requestProviderJson({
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
        addons:
          params.extraSeats > 0
            ? [{ addon_id: params.extraSeatExternalId, quantity: params.extraSeats }]
            : [],
      },
    });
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
    const metadata = data?.metadata || {};
    const headerEventId = readHeaderIgnoreCase(params.headers, 'webhook-id').trim();
    const eventId =
      headerEventId ||
      String(data?.payment_id || data?.subscription_id || payload?.timestamp || '').trim();

    let planCode = resolveMetadataPlanCode(metadata?.planCode);
    let billingInterval = resolveMetadataInterval(metadata?.billingInterval);
    let extraSeats = parseOptionalInt(metadata?.extraSeats);
    let packFromMeta = resolveMetadataCreditPack(metadata?.packCode);
    let creditsFromItems: number | null = null;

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
      for (const addon of data.addons) {
        const addonId = String(addon?.addon_id || '').trim();
        const catalog = resolveCatalogItemByExternalId(this.config, addonId);
        if (catalog?.kind === 'extra_seat') {
          extraSeats = parseOptionalInt(addon?.quantity) ?? extraSeats;
        }
      }
    }

    const rawStatus = String(data?.status || '').trim().toLowerCase();
    let action: NormalizedWebhookEvent['action'] = 'ignore';
    if (
      eventType === 'subscription.active' ||
      eventType === 'subscription.renewed' ||
      eventType === 'subscription.updated'
    ) {
      action =
        rawStatus === 'cancelled' || rawStatus === 'expired'
          ? 'cancel_subscription'
          : rawStatus === 'on_hold' || rawStatus === 'failed'
            ? 'past_due'
            : 'sync_subscription';
    } else if (eventType === 'subscription.cancelled' || eventType === 'subscription.expired') {
      action = 'cancel_subscription';
    } else if (eventType === 'subscription.on_hold' || eventType === 'subscription.failed') {
      action = 'past_due';
    } else if (eventType === 'payment.succeeded') {
      action = 'payment_completed';
    }

    const customerId = data?.customer?.customer_id
      ? String(data.customer.customer_id).trim()
      : data?.customer_id
        ? String(data.customer_id).trim()
        : null;

    return {
      provider: 'dodopayments',
      eventId,
      eventType,
      action,
      tenantId: metadata?.tenantId ? String(metadata.tenantId).trim() : null,
      customerId,
      subscriptionId: data?.subscription_id ? String(data.subscription_id).trim() : null,
      billingStatus: rawStatus || null,
      planCode,
      billingInterval,
      extraSeats,
      creditsPackCode: packFromMeta?.code || null,
      creditsToAdd: creditsFromItems ?? packFromMeta?.credits ?? parseOptionalInt(metadata?.credits),
      paymentReferenceId: data?.payment_id
        ? String(data.payment_id).trim()
        : data?.subscription_id
          ? String(data.subscription_id).trim()
          : eventId,
      currentPeriodEnd: parseOptionalDate(data?.next_billing_date),
      cancelAtPeriodEnd: Boolean(data?.cancel_at_next_billing_date),
    };
  }
}

export class PaymentGatewayService {
  private readonly fetchImpl: FetchLike;
  private readonly getEnv: () => NodeJS.ProcessEnv;

  constructor(deps?: { fetchImpl?: FetchLike; getEnv?: () => NodeJS.ProcessEnv }) {
    this.fetchImpl = deps?.fetchImpl || ((url, init) => fetch(url, init));
    this.getEnv = deps?.getEnv || (() => process.env);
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
    upgradedInPlace?: boolean;
  }> {
    const { config, adapter } = this.resolveConfiguredGateway();
    const policy = await planEnforcementService.getPolicySnapshot(params.tenantId);

    const sub = await prisma.tenantSubscription.findUnique({
      where: { tenantId: params.tenantId },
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
    const returnUrl = `${baseFrontend}${safeReturnPath}?checkout=success`;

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
        catalogKey: packCode,
        externalId,
        extraSeats: 0,
        tenantId: params.tenantId,
        customerId: reusableCustomerId,
        customerEmail: params.userEmail,
        customerName: params.userName,
        returnUrl,
        metadata: {
          tenantId: params.tenantId,
          itemKind: 'credits',
          catalogKey: packCode,
          packCode,
          credits: String(pack.credits),
        },
      });

      return {
        provider: config.provider as Exclude<PaymentProviderName, 'none'>,
        paymentEnvironment: config.paymentEnvironment,
        ...created,
      };
    }

    const planCode = params.input.planCode;
    if (planCode !== 'starter' && planCode !== 'growth' && planCode !== 'enterprise') {
      const err: any = new Error('Self-serve checkout supports starter, growth, or enterprise plans only.');
      err.statusCode = 400;
      throw err;
    }

    const seatMeta = SELF_SERVE_PLAN_SEATS[planCode];
    const interval: 'monthly' | 'annual' =
      params.input.billingInterval === 'annual' ? 'annual' : 'monthly';
    const rawExtra = parseOptionalInt(params.input.extraSeats) ?? 0;
    const extraSeats = Math.min(seatMeta.maxExtra, Math.max(0, rawExtra));

    const catalogKey: BillingCatalogKey = `${planCode}_${interval}`;
    const externalId = config.catalogIds[catalogKey];
    if (!externalId) {
      const err: any = new Error(
        `Billing catalog ID missing for ${catalogKey} (${config.paymentEnvironment}).`
      );
      err.statusCode = 503;
      throw err;
    }

    const seatCatalogKey: BillingCatalogKey =
      interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
    const extraSeatExternalId = config.catalogIds[seatCatalogKey] || config.catalogIds.extra_seat_monthly;

    if (extraSeats > 0 && !extraSeatExternalId) {
      const err: any = new Error(
        `Extra seat catalog ID missing for ${seatCatalogKey} (${config.paymentEnvironment}).`
      );
      err.statusCode = 503;
      throw err;
    }

    // Prevent creating a second parallel subscription when an active subscription already exists
    // on the same gateway + environment; modify the active subscription in place with proration instead.
    if (
      sub?.billingSubscriptionId &&
      sub.billingStatus === 'active' &&
      sub.billingProvider === config.provider &&
      sub.billingEnvironment === config.paymentEnvironment
    ) {
      const currentSeatCap =
        policy.includedUsers !== null && policy.includedUsers !== undefined
          ? policy.includedUsers + (policy.purchasedExtraSeats ?? 0)
          : Number.POSITIVE_INFINITY;
      const targetSeatCap = seatMeta.included + extraSeats;
      if (targetSeatCap < currentSeatCap) {
        const activeUsersCount = await prisma.user.count({
          where: { tenantId: params.tenantId, status: { in: ['ACTIVE', 'INVITED'] } },
        });
        if (activeUsersCount > targetSeatCap) {
          const err: any = new Error(
            `Cannot switch to ${planCode} (${targetSeatCap} seats) while ${activeUsersCount} users remain active/invited.`
          );
          err.statusCode = 400;
          throw err;
        }
      }

      await adapter.updateExtraSeats({
        subscriptionId: sub.billingSubscriptionId,
        planExternalId: externalId,
        extraSeatExternalId: extraSeatExternalId || '',
        extraSeats,
      });

      const targetPlanRow = await prisma.subscriptionPlan.findUnique({ where: { code: planCode } });
      await prisma.tenantSubscription.update({
        where: { tenantId: params.tenantId },
        data: {
          ...(targetPlanRow ? { planId: targetPlanRow.id } : {}),
          ...CLEAR_CUSTOM_PLAN_OVERRIDES,
          billingInterval: interval,
          purchasedExtraSeats: extraSeats,
          billingCancelAtPeriodEnd: false,
        },
      });

      return {
        provider: config.provider as Exclude<PaymentProviderName, 'none'>,
        paymentEnvironment: config.paymentEnvironment,
        checkoutUrl: null,
        sessionId: sub.billingSubscriptionId,
        upgradedInPlace: true,
      };
    }

    const created = await adapter.createCheckoutSession({
      catalogKey,
      externalId,
      extraSeatExternalId: extraSeats > 0 ? extraSeatExternalId : undefined,
      extraSeats,
      tenantId: params.tenantId,
      customerId: reusableCustomerId,
      customerEmail: params.userEmail,
      customerName: params.userName,
      returnUrl,
      metadata: {
        tenantId: params.tenantId,
        itemKind: 'plan',
        catalogKey,
        planCode,
        billingInterval: interval,
        extraSeats: String(extraSeats),
      },
    });

    return {
      provider: config.provider as Exclude<PaymentProviderName, 'none'>,
      paymentEnvironment: config.paymentEnvironment,
      ...created,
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

    return adapter.createPortalSession({
      customerId: sub.billingCustomerId,
      subscriptionId: sub.billingSubscriptionId,
    });
  }

  async updateExtraSeatsForTenant(tenantId: string, targetExtraSeatsInput: number): Promise<{
    purchasedExtraSeats: number;
    effectiveSeatsAllowed: number | null;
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

    const seatMeta = SELF_SERVE_PLAN_SEATS[planCode];
    const maxExtra = seatMeta.maxExtra;
    const includedSeats = sub.plan.includedUsers ?? seatMeta.included;
    const targetExtraSeats = Math.max(0, Math.floor(Number(targetExtraSeatsInput) || 0));

    if (targetExtraSeats > maxExtra) {
      const nextRequiredPlan =
        planCode === 'starter' ? 'growth' : planCode === 'growth' ? 'enterprise' : 'custom';
      const limitMessage =
        planCode === 'starter'
          ? 'Starter supports at most 8 total seats (5 included + 3 extra). Upgrade to Growth ($399/mo) for 15–20 seats.'
          : planCode === 'growth'
            ? 'Growth supports at most 20 total seats (15 included + 5 extra). Upgrade to Enterprise ($699/mo) for 30–50 seats.'
            : 'Enterprise supports at most 50 total seats (30 included + 20 extra). Contact us for a Custom Plan (51+ users).';

      throw createPlanUpgradeError({
        code: 'PLAN_LIMIT_REACHED',
        statusCode: 403,
        limitType: 'users',
        current: includedSeats + targetExtraSeats,
        limit: includedSeats + maxExtra,
        requiredPlan: nextRequiredPlan,
        message: limitMessage,
      });
    }

    const activeUsersCount = await prisma.user.count({
      where: { tenantId, status: { in: ['ACTIVE', 'INVITED'] } },
    });
    if (activeUsersCount > includedSeats + targetExtraSeats) {
      const err: any = new Error(
        `Cannot reduce seats to ${includedSeats + targetExtraSeats} while ${activeUsersCount} users remain active/invited.`
      );
      err.statusCode = 400;
      throw err;
    }

    const config = resolvePaymentConfig(this.getEnv());
    if (
      sub.billingSubscriptionId &&
      sub.billingProvider === config.provider &&
      sub.billingEnvironment === config.paymentEnvironment &&
      config.provider !== 'none' &&
      config.configured
    ) {
      const interval: 'monthly' | 'annual' =
        sub.billingInterval === 'annual' ? 'annual' : 'monthly';
      const planCatalogKey: BillingCatalogKey = `${planCode}_${interval}`;
      const seatCatalogKey: BillingCatalogKey =
        interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
      const planExternalId = config.catalogIds[planCatalogKey];
      const extraSeatExternalId =
        config.catalogIds[seatCatalogKey] || config.catalogIds.extra_seat_monthly;

      if (!planExternalId || (targetExtraSeats > 0 && !extraSeatExternalId)) {
        const err: any = new Error(
          `Catalog ID missing to update seats for ${planCatalogKey} (${config.paymentEnvironment}).`
        );
        err.statusCode = 503;
        throw err;
      }

      const adapter = this.buildAdapter(config);
      await adapter.updateExtraSeats({
        subscriptionId: sub.billingSubscriptionId,
        planExternalId,
        extraSeatExternalId,
        extraSeats: targetExtraSeats,
      });
    }

    await prisma.tenantSubscription.update({
      where: { tenantId },
      data: { purchasedExtraSeats: targetExtraSeats },
    });

    return {
      purchasedExtraSeats: targetExtraSeats,
      effectiveSeatsAllowed: includedSeats + targetExtraSeats,
    };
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
  }> {
    const { config, normalized } = params;

    let targetSub = normalized.tenantId
      ? await tx.tenantSubscription.findUnique({
          where: { tenantId: normalized.tenantId },
          include: { plan: true },
        })
      : null;

    if (!targetSub && normalized.subscriptionId) {
      targetSub = await tx.tenantSubscription.findFirst({
        where: {
          billingProvider: normalized.provider,
          billingSubscriptionId: normalized.subscriptionId,
        },
        include: { plan: true },
      });
    }

    if (!targetSub && normalized.customerId) {
      targetSub = await tx.tenantSubscription.findFirst({
        where: {
          billingProvider: normalized.provider,
          billingCustomerId: normalized.customerId,
        },
        include: { plan: true },
      });
    }

    const resolvedTenantId = normalized.tenantId || targetSub?.tenantId || null;
    if (!resolvedTenantId) {
      return { ok: true, applied: false, action: normalized.action, tenantId: null };
    }

    if (typeof tx.$executeRaw === 'function') {
      try {
        const lockKey = `billing:${resolvedTenantId}`;
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
      } catch {
        // Skip advisory lock in mocked non-Postgres unit test transactions
      }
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

    if (normalized.action === 'payment_completed' && normalized.creditsToAdd && normalized.creditsToAdd > 0) {
      const refId = `${normalized.provider}:${normalized.paymentReferenceId || normalized.eventId}`;
      const existingPurchase = await tx.aiCreditPurchase.findFirst({
        where: { tenantId: resolvedTenantId, referenceId: refId },
        select: { id: true },
      });
      if (!existingPurchase) {
        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            purchasedCreditsBalance: { increment: normalized.creditsToAdd },
            purchasedCreditsTotal: { increment: normalized.creditsToAdd },
            ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
            billingProvider: normalized.provider,
            billingEnvironment: normalizePaymentEnvironment(
              this.getEnv().PAYMENT_ENVIRONMENT ?? this.getEnv().PAYMENT_ENV
            ),
          },
        });
        await tx.aiCreditPurchase.create({
          data: {
            tenantId: resolvedTenantId,
            subscriptionId: targetSub.id,
            creditsAdded: normalized.creditsToAdd,
            source: 'PURCHASE',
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

    if (
      normalized.action === 'sync_subscription' ||
      (normalized.action === 'payment_completed' && normalized.planCode)
    ) {
      const nextPlan = normalized.planCode
        ? await tx.subscriptionPlan.findUnique({ where: { code: normalized.planCode } })
        : null;

      await tx.tenantSubscription.update({
        where: { id: targetSub.id },
        data: {
          ...(nextPlan ? { planId: nextPlan.id, ...CLEAR_CUSTOM_PLAN_OVERRIDES } : {}),
          ...(normalized.extraSeats !== null
            ? { purchasedExtraSeats: normalized.extraSeats }
            : {}),
          billingProvider: normalized.provider,
          billingEnvironment: config.paymentEnvironment,
          ...(normalized.customerId ? { billingCustomerId: normalized.customerId } : {}),
          ...(normalized.subscriptionId ? { billingSubscriptionId: normalized.subscriptionId } : {}),
          billingStatus: 'active',
          ...(normalized.billingInterval ? { billingInterval: normalized.billingInterval } : {}),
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
        planCode: normalized.planCode,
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

    if (normalized.action === 'cancel_subscription') {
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
          },
        });
      } else {
        const freePlan = await tx.subscriptionPlan.findUnique({ where: { code: 'free' } });
        const now = new Date();
        const expiredEnd = new Date(now.getTime() - 1000);
        const graceEnd = new Date(now.getTime() + 15 * 24 * 60 * 60 * 1000);

        await tx.tenantSubscription.update({
          where: { id: targetSub.id },
          data: {
            ...(freePlan ? { planId: freePlan.id } : {}),
            purchasedExtraSeats: 0,
            billingStatus: 'canceled',
            billingSubscriptionId: null,
            billingCancelAtPeriodEnd: false,
            trialStartedAt: targetSub.trialStartedAt || new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000),
            trialEndsAt: expiredEnd,
            trialReadOnlyEndsAt: graceEnd,
            trialWarningStage: 2,
          },
        });
      }
      return { ok: true, applied: true, action: normalized.action, tenantId: resolvedTenantId };
    }

    return { ok: true, applied: false, action: normalized.action, tenantId: resolvedTenantId };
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
      return { synced: false, status: fetched.status };
    }

    const normalized = fetched.event;
    const sub = await prisma.tenantSubscription.findUnique({ where: { tenantId } });
    const ownedByTenant =
      (normalized.tenantId && normalized.tenantId === tenantId) ||
      (!normalized.tenantId &&
        Boolean(sub?.billingCustomerId && normalized.customerId === sub.billingCustomerId));

    if (!ownedByTenant) {
      const err: any = new Error('Transaction does not belong to the active workspace.');
      err.statusCode = 403;
      throw err;
    }

    normalized.tenantId = tenantId;
    await aiUsageService.ensureDefaultPlansSeeded();

    const outcome = await prisma.$transaction((tx) =>
      this.applyNormalizedBillingEvent(tx, { config, normalized })
    );

    return {
      synced: true,
      alreadyApplied: !outcome.applied,
      status: fetched.status,
      creditsAdded: outcome.creditsAdded,
      planCode: outcome.planCode,
    };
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

    const config = resolvePaymentConfig(this.getEnv(), provider);
    const adapter = this.buildAdapter(config);
    const rawStr = Buffer.isBuffer(params.rawBody)
      ? params.rawBody.toString('utf8')
      : String(params.rawBody || '');

    const normalized = adapter.verifyAndNormalizeWebhook({
      rawBody: rawStr,
      headers: params.headers,
      nowSeconds: params.nowSeconds,
    });

    if (!normalized.eventId) {
      const err: any = new Error('Webhook missing event identifier.');
      err.statusCode = 400;
      throw err;
    }

    const payloadHash = crypto.createHash('sha256').update(rawStr).digest('hex');

    await aiUsageService.ensureDefaultPlansSeeded();

    return prisma.$transaction(async (tx) => {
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
      };
    });
  }
}

export const paymentGatewayService = new PaymentGatewayService();
