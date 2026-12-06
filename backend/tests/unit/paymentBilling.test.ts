import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { prisma } from '../../src/config/prisma.config';
import {
  getPublicPaymentConfig,
  resolveCatalogItemByExternalId,
  resolvePaymentConfig,
} from '../../src/config/payment.config';
import { DEFAULT_SAAS_PLANS } from '../../src/services/ai/aiUsage.service';
import { PlanUpgradeError, planEnforcementService } from '../../src/services/billing/planLimits';
import {
  PaymentGatewayService,
  type UpgradeConfirmationNotice,
  classifyPlanChangePure,
  verifyDodoSignaturePure,
  verifyPaddleSignaturePure,
} from '../../src/services/billing/paymentGateway.service';
import { renderUpgradeConfirmationEmail } from '../../src/services/emailTemplate.service';
import { canUserManageBillingPure } from '../../src/middlewares/auth.middleware';
import { sanitizeErrorMessage } from '../../src/utils/errorSanitizer';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

export const runPaymentBillingTests = async () => {
  console.log('--- Running Payment Gateway (.env Switch, Paddle & Dodo Webhooks) Tests ---');

  // 1. Env resolution across none, paddle (sandbox vs production), dodopayments (sandbox vs production)
  const noneCfg = resolvePaymentConfig({});
  assert.equal(noneCfg.provider, 'none');
  assert.equal(noneCfg.paymentEnvironment, 'sandbox');
  assert.equal(noneCfg.configured, false);

  const paddleSandboxCfg = resolvePaymentConfig({
    PAYMENT_PROVIDER: 'paddle',
    PAYMENT_ENVIRONMENT: 'sandbox',
    PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_apikey_123',
    PADDLE_SANDBOX_WEBHOOK_SECRET: 'pdl_ntfset_sdbx_secret',
    PADDLE_SANDBOX_CLIENT_TOKEN: 'test_client_tok_abc',
    PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_sdbx_starter_mo',
    PADDLE_SANDBOX_PRICE_ENTERPRISE_MONTHLY: 'pri_sdbx_enterprise_mo',
    PADDLE_PRODUCTION_API_KEY: 'pdl_live_apikey_999',
    PADDLE_PRODUCTION_PRICE_STARTER_MONTHLY: 'pri_prod_starter_mo',
  });
  assert.equal(paddleSandboxCfg.provider, 'paddle');
  assert.equal(paddleSandboxCfg.paymentEnvironment, 'sandbox');
  assert.equal(paddleSandboxCfg.apiBaseUrl, 'https://sandbox-api.paddle.com');
  assert.equal(paddleSandboxCfg.apiKey, 'pdl_sdbx_apikey_123');
  assert.equal(paddleSandboxCfg.clientToken, 'test_client_tok_abc');
  assert.equal(paddleSandboxCfg.catalogIds.starter_monthly, 'pri_sdbx_starter_mo');
  assert.equal(paddleSandboxCfg.catalogIds.enterprise_monthly, 'pri_sdbx_enterprise_mo');
  assert.equal(paddleSandboxCfg.selfServeEnabled, true);

  const paddleProdCfg = resolvePaymentConfig({
    PAYMENT_PROVIDER: 'paddle',
    PAYMENT_ENVIRONMENT: 'production',
    PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_apikey_123',
    PADDLE_PRODUCTION_API_KEY: 'pdl_live_apikey_999',
    PADDLE_PRODUCTION_WEBHOOK_SECRET: 'pdl_ntfset_prod_secret',
    PADDLE_PRODUCTION_PRICE_GROWTH_ANNUAL: 'pri_prod_growth_yr',
  });
  assert.equal(paddleProdCfg.paymentEnvironment, 'production');
  assert.equal(paddleProdCfg.apiBaseUrl, 'https://api.paddle.com');
  assert.equal(paddleProdCfg.apiKey, 'pdl_live_apikey_999');
  assert.equal(paddleProdCfg.catalogIds.growth_annual, 'pri_prod_growth_yr');

  const dodoSandboxCfg = resolvePaymentConfig({
    PAYMENT_PROVIDER: 'dodopayments',
    PAYMENT_ENVIRONMENT: 'sandbox',
    DODO_SANDBOX_API_KEY: 'dodo_test_key_abc',
    DODO_SANDBOX_WEBHOOK_SECRET: 'whsec_c2VjcmV0',
    DODO_SANDBOX_PRODUCT_CREDITS_1000: 'pdt_sdbx_1k',
  });
  assert.equal(dodoSandboxCfg.provider, 'dodopayments');
  assert.equal(dodoSandboxCfg.paymentEnvironment, 'sandbox');
  assert.equal(dodoSandboxCfg.apiBaseUrl, 'https://test.dodopayments.com');
  assert.equal(dodoSandboxCfg.apiKey, 'dodo_test_key_abc');

  const dodoProdCfg = resolvePaymentConfig({
    PAYMENT_PROVIDER: 'dodopayments',
    PAYMENT_ENVIRONMENT: 'production',
    DODO_PRODUCTION_API_KEY: 'dodo_live_key_xyz',
    DODO_PRODUCTION_PRODUCT_STARTER_MONTHLY: 'pdt_prod_starter_mo',
  });
  assert.equal(dodoProdCfg.apiBaseUrl, 'https://live.dodopayments.com');
  assert.equal(dodoProdCfg.apiKey, 'dodo_live_key_xyz');
  assert.equal(dodoProdCfg.selfServeEnabled, true);

  // Explicit SELF_SERVE_PAYMENT=false disables self-serve checkout even with provider keys + catalog IDs present
  const selfServeDisabledCfg = resolvePaymentConfig({
    PAYMENT_PROVIDER: 'dodopayments',
    PAYMENT_ENVIRONMENT: 'production',
    SELF_SERVE_PAYMENT: 'false',
    DODO_PRODUCTION_API_KEY: 'dodo_live_key_xyz',
    DODO_PRODUCTION_PRODUCT_STARTER_MONTHLY: 'pdt_prod_starter_mo',
  });
  assert.equal(selfServeDisabledCfg.configured, true);
  assert.equal(selfServeDisabledCfg.selfServeEnabled, false);
  assert.equal(getPublicPaymentConfig(selfServeDisabledCfg).selfServeEnabled, false);

  const publicCfg = getPublicPaymentConfig(paddleSandboxCfg);
  const publicJson = JSON.stringify(publicCfg);
  assert.equal(publicJson.includes('pdl_sdbx_apikey_123'), false);
  assert.equal(publicJson.includes('pdl_ntfset_sdbx_secret'), false);
  assert.equal(publicCfg.paymentEnvironment, 'sandbox');
  assert.equal(resolveCatalogItemByExternalId(paddleSandboxCfg, 'pri_sdbx_starter_mo')?.planCode, 'starter');
  assert.equal(resolveCatalogItemByExternalId(paddleSandboxCfg, 'pri_sdbx_enterprise_mo')?.planCode, 'enterprise');
  assert.equal(resolveCatalogItemByExternalId(paddleSandboxCfg, 'pri_sdbx_enterprise_mo')?.priceCents, 69900);

  // Error sanitizer redacts payment secrets & env names
  assert.equal(
    sanitizeErrorMessage('Bad PADDLE_PRODUCTION_API_KEY token pdl_live_secret123', 'Redacted', false),
    'Redacted'
  );
  assert.equal(
    sanitizeErrorMessage('Failed with whsec_abc123def456==', 'Redacted', false),
    'Redacted'
  );

  // 2. Paddle HMAC Signature Verification & Replay Tolerance
  const fixedNow = 1796000000;
  const paddleRaw = JSON.stringify({ event_id: 'evt_pdl_1', event_type: 'transaction.completed' });
  const paddleSecret = 'pdl_ntfset_test_secret_123';
  const paddleH1 = crypto
    .createHmac('sha256', paddleSecret)
    .update(`${fixedNow}:${paddleRaw}`)
    .digest('hex');

  assert.equal(
    verifyPaddleSignaturePure({
      rawBody: paddleRaw,
      signatureHeader: `ts=${fixedNow};h1=${paddleH1}`,
      webhookSecret: paddleSecret,
      nowSeconds: fixedNow + 20,
    }).valid,
    true
  );
  assert.equal(
    verifyPaddleSignaturePure({
      rawBody: `${paddleRaw} `,
      signatureHeader: `ts=${fixedNow};h1=${paddleH1}`,
      webhookSecret: paddleSecret,
      nowSeconds: fixedNow + 20,
    }).valid,
    false
  );
  assert.equal(
    verifyPaddleSignaturePure({
      rawBody: paddleRaw,
      signatureHeader: `ts=${fixedNow};h1=${paddleH1}`,
      webhookSecret: paddleSecret,
      nowSeconds: fixedNow + 900,
    }).valid,
    false
  );

  // 3. Dodo Standard Webhooks Signature Verification (whsec_ base64 key)
  const dodoSecretBytes = Buffer.from('super_secret_dodo_signing_key_32', 'utf8');
  const dodoWhsec = `whsec_${dodoSecretBytes.toString('base64')}`;
  const dodoId = 'msg_dodo_1001';
  const dodoBody = JSON.stringify({ type: 'payment.succeeded', data: { payment_id: 'pay_123' } });
  const dodoSigB64 = crypto
    .createHmac('sha256', dodoSecretBytes)
    .update(`${dodoId}.${fixedNow}.${dodoBody}`)
    .digest('base64');

  assert.equal(
    verifyDodoSignaturePure({
      rawBody: dodoBody,
      headers: {
        'webhook-id': dodoId,
        'webhook-timestamp': String(fixedNow),
        'webhook-signature': `v1,${dodoSigB64}`,
      },
      webhookSecret: dodoWhsec,
      nowSeconds: fixedNow + 15,
    }).valid,
    true
  );
  assert.equal(
    verifyDodoSignaturePure({
      rawBody: dodoBody,
      headers: {
        'webhook-id': dodoId,
        'webhook-timestamp': String(fixedNow),
        'webhook-signature': 'v1,invalid_signature==',
      },
      webhookSecret: dodoWhsec,
      nowSeconds: fixedNow + 15,
    }).valid,
    false
  );

  // 4. Checkout, Portal, Webhook Fulfillment & Idempotency (Mocked Fetch + Prisma)
  const origSubFind = prisma.tenantSubscription.findUnique;
  const origSubFindFirst = prisma.tenantSubscription.findFirst;
  const origSubUpdate = prisma.tenantSubscription.update;
  const origPlanFindUnique = prisma.subscriptionPlan.findUnique;
  const origPlanCreateMany = prisma.subscriptionPlan.createMany;
  const origPurchaseFindFirst = prisma.aiCreditPurchase.findFirst;
  const origPurchaseCreate = prisma.aiCreditPurchase.create;
  const origPurchaseUpdate = prisma.aiCreditPurchase.update;
  const origWebhookEventFindMany = (prisma as any).paymentWebhookEvent?.findMany;
  const origWebhookEventFindFirst = (prisma as any).paymentWebhookEvent?.findFirst;
  const origWebhookEventUpsert = (prisma as any).paymentWebhookEvent?.upsert;
  const origUserCount = prisma.user.count;
  const origUserFindMany = prisma.user.findMany;
  const origTransaction = prisma.$transaction;

  try {
    (prisma.user as any).count = async () => 1;
    (prisma.user as any).findMany = async () => [];
    if ((prisma as any).paymentWebhookEvent) {
      (prisma as any).paymentWebhookEvent.findMany = async () => [];
      (prisma as any).paymentWebhookEvent.findFirst = async () => null;
    }
    (prisma.subscriptionPlan as any).createMany = async () => ({ count: 5 });
    (prisma.subscriptionPlan as any).findUnique = async ({ where }: any) =>
      DEFAULT_SAAS_PLANS.find((p) => p.code === where?.code) || null;

    // 4a. Trial blocks purchasing credit top-ups before calling gateway
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'sub_trial_1',
      tenantId: 'tenant_trial_1',
      plan: DEFAULT_SAAS_PLANS[0],
      billingStatus: 'trialing',
    });

    const paddleSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        FRONTEND_URL: 'https://app.squadpipe.com',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
        PADDLE_SANDBOX_PRICE_CREDITS_1000: 'pri_credits_1k',
      }),
      fetchImpl: async (url, init) => {
        if (url === 'https://sandbox-api.paddle.com/transactions') {
          const parsed = JSON.parse(String(init?.body || '{}'));
          assert.equal(parsed.items.length, 2);
          assert.equal(parsed.items[0].price_id, 'pri_starter_mo');
          assert.equal(parsed.items[0].quantity, 1);
          assert.equal(parsed.items[1].price_id, 'pri_seat_mo');
          assert.equal(parsed.items[1].quantity, 2);
          assert.equal(parsed.custom_data?.extraSeats, '2');
          return jsonResponse({
            data: { id: 'txn_sdbx_1', checkout: { url: 'https://sandbox-buy.paddle.com/checkout/txn_sdbx_1' } },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/customers/ctm_123/portal-sessions') {
          return jsonResponse({
            data: { urls: { general: { overview: 'https://sandbox-billing.paddle.com/portal/tok' } } },
          });
        }
        throw new Error(`Unexpected Paddle URL: ${url}`);
      },
    });

    await assert.rejects(
      () =>
        paddleSvc.createCheckoutForTenant({
          tenantId: 'tenant_trial_1',
          userEmail: 'admin@agency.com',
          userName: 'Admin',
          input: { kind: 'credits', packCode: 'credits_1000' },
        }),
      (err: any) => err instanceof PlanUpgradeError && err.code === 'PLAN_FEATURE_LOCKED'
    );

    const paddleCheckout = await paddleSvc.createCheckoutForTenant({
      tenantId: 'tenant_trial_1',
      userEmail: 'admin@agency.com',
      userName: 'Admin',
      input: { kind: 'plan', planCode: 'starter', billingInterval: 'monthly', extraSeats: 2 },
    });
    assert.equal(paddleCheckout.provider, 'paddle');
    assert.equal(paddleCheckout.paymentEnvironment, 'sandbox');
    assert.ok(paddleCheckout.checkoutUrl.includes('txn_sdbx_1'));

    // 4b. Paddle Webhook subscription.activated + duplicate deduplication
    const seenEvents = new Map<string, any>();
    const dbSubState: Record<string, any> = {
      id: 'sub_trial_1',
      tenantId: 'tenant_trial_1',
      planId: 'plan_free',
      purchasedExtraSeats: 0,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingCustomerId: 'ctm_123',
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      plan: DEFAULT_SAAS_PLANS[0],
    };
    const purchaseLogs: any[] = [];

    (prisma as any).$transaction = async (fn: (tx: any) => Promise<any>) => {
      const txProxy = {
        paymentWebhookEvent: {
          create: async ({ data }: any) => {
            const k = `${data.provider}:${data.eventId}`;
            if (seenEvents.has(k)) {
              const dup: any = new Error('Unique constraint');
              dup.code = 'P2002';
              throw dup;
            }
            const row = { id: `whe_${seenEvents.size + 1}`, ...data };
            seenEvents.set(k, row);
            return row;
          },
          findFirst: async ({ where }: any) => {
            if (where?.provider && where?.eventId) {
              return seenEvents.get(`${where.provider}:${where.eventId}`) || null;
            }
            return null;
          },
        },
        tenantSubscription: {
          findUnique: async () => ({ ...dbSubState }),
          findFirst: async () => ({ ...dbSubState }),
          update: async ({ data }: any) => {
            for (const [k, v] of Object.entries(data || {})) {
              if (v && typeof v === 'object' && 'increment' in v) {
                dbSubState[k] = (Number(dbSubState[k]) || 0) + Number((v as any).increment);
              } else if (v !== undefined) {
                dbSubState[k] = v;
              }
            }
            if (data?.planId) {
              const matchedPlan = DEFAULT_SAAS_PLANS.find((p) => p.id === data.planId);
              if (matchedPlan) dbSubState.plan = matchedPlan;
            }
            return dbSubState;
          },
        },
        subscriptionPlan: {
          findUnique: async ({ where }: any) =>
            DEFAULT_SAAS_PLANS.find((p) => p.code === where?.code) || null,
        },
        aiCreditPurchase: {
          findFirst: async ({ where }: any) => {
            if (where?.referenceId) {
              return purchaseLogs.find((p) => p.referenceId === where.referenceId) || null;
            }
            if (Array.isArray(where?.OR)) {
              return (
                purchaseLogs.find((p) =>
                  where.OR.some(
                    (cond: any) =>
                      (cond.paymentId && p.paymentId === cond.paymentId) ||
                      (cond.referenceId && p.referenceId === cond.referenceId)
                  )
                ) || null
              );
            }
            return null;
          },
          create: async ({ data }: any) => {
            const row = { id: `pur_${purchaseLogs.length + 1}`, ...data };
            purchaseLogs.push(row);
            return row;
          },
          update: async ({ where, data }: any) => {
            const target = purchaseLogs.find((p) => p.id === where?.id);
            if (target) Object.assign(target, data);
            return target || null;
          },
        },
      };
      return fn(txProxy);
    };

    const subPayload = JSON.stringify({
      event_id: 'evt_sub_act_1',
      event_type: 'subscription.activated',
      data: {
        id: 'sub_pdl_999',
        customer_id: 'ctm_123',
        status: 'active',
        custom_data: { tenantId: 'tenant_trial_1', planCode: 'starter', billingInterval: 'monthly', extraSeats: '2' },
        items: [
          { price: { id: 'pri_starter_mo' }, quantity: 1 },
          { price: { id: 'pri_seat_mo' }, quantity: 2 },
        ],
        current_billing_period: { ends_at: '2027-01-01T00:00:00.000Z' },
      },
    });
    const subSig = crypto
      .createHmac('sha256', paddleSecret)
      .update(`${fixedNow}:${subPayload}`)
      .digest('hex');

    const actRes = await paddleSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: subPayload,
      headers: { 'paddle-signature': `ts=${fixedNow};h1=${subSig}` },
      nowSeconds: fixedNow + 5,
    });
    assert.equal(actRes.action, 'sync_subscription');
    assert.equal(dbSubState.planId, 'plan_starter');
    assert.equal(dbSubState.purchasedExtraSeats, 2);
    assert.equal(dbSubState.billingSubscriptionId, 'sub_pdl_999');

    // Replay same event must deduplicate without double execution
    const replayRes = await paddleSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: subPayload,
      headers: { 'paddle-signature': `ts=${fixedNow};h1=${subSig}` },
      nowSeconds: fixedNow + 5,
    });
    assert.equal(replayRes.deduplicated, true);

    // 4c. Dodo Checkout + Portal + payment.succeeded credit pack + subscription.cancelled downgrade
    Object.assign(dbSubState, {
      billingProvider: 'dodopayments',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'cus_dodo_1',
      billingSubscriptionId: 'sub_dodo_1',
    });
    (prisma.tenantSubscription as any).findUnique = async () => ({
      ...dbSubState,
      plan: DEFAULT_SAAS_PLANS[1],
    });
    const dodoSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'dodopayments',
        PAYMENT_ENVIRONMENT: 'sandbox',
        FRONTEND_URL: 'https://app.squadpipe.com',
        DODO_SANDBOX_API_KEY: 'dodo_test_key',
        DODO_SANDBOX_WEBHOOK_SECRET: dodoWhsec,
        DODO_SANDBOX_PRODUCT_GROWTH_MONTHLY: 'pdt_growth_mo',
        DODO_SANDBOX_PRODUCT_CREDITS_1000: 'pdt_credits_1k',
      }),
      fetchImpl: async (url) => {
        if (url === 'https://test.dodopayments.com/checkouts') {
          return jsonResponse({
            checkout_url: 'https://test.checkout.dodopayments.com/session/sess_dodo_1',
            session_id: 'sess_dodo_1',
          });
        }
        if (url === 'https://test.dodopayments.com/customers/cus_dodo_1/customer-portal/session') {
          return jsonResponse({ link: 'https://test.portal.dodopayments.com/sess_1' });
        }
        throw new Error(`Unexpected Dodo URL: ${url}`);
      },
    });

    const dodoCheckout = await dodoSvc.createCheckoutForTenant({
      tenantId: 'tenant_trial_1',
      userEmail: 'admin@agency.com',
      userName: 'Admin',
      input: { kind: 'credits', packCode: 'credits_1000' },
    });
    assert.equal(dodoCheckout.provider, 'dodopayments');
    assert.ok(dodoCheckout.checkoutUrl.includes('sess_dodo_1'));

    const portal = await dodoSvc.createPortalForTenant('tenant_trial_1');
    assert.ok(portal.portalUrl.includes('portal.dodopayments.com'));

    const dodoPayBody = JSON.stringify({
      type: 'payment.succeeded',
      data: {
        payment_id: 'pay_dodo_77',
        product_cart: [{ product_id: 'pdt_credits_1k', quantity: 1 }],
        customer: { customer_id: 'cus_dodo_1' },
        metadata: { tenantId: 'tenant_trial_1', packCode: 'credits_1000', credits: '1000' },
      },
    });
    const dodoPayId = 'msg_dodo_pay_77';
    const dodoPaySig = crypto
      .createHmac('sha256', dodoSecretBytes)
      .update(`${dodoPayId}.${fixedNow}.${dodoPayBody}`)
      .digest('base64');

    await dodoSvc.handleWebhook({
      providerParam: 'dodopayments',
      rawBody: dodoPayBody,
      headers: {
        'webhook-id': dodoPayId,
        'webhook-timestamp': String(fixedNow),
        'webhook-signature': `v1,${dodoPaySig}`,
      },
      nowSeconds: fixedNow + 5,
    });
    assert.equal(dbSubState.purchasedCreditsBalance, 1000);
    assert.equal(purchaseLogs.length, 1);
    assert.equal(purchaseLogs[0].creditsAdded, 1000);

    const dodoCancelBody = JSON.stringify({
      type: 'subscription.cancelled',
      data: {
        subscription_id: 'sub_dodo_1',
        customer: { customer_id: 'cus_dodo_1' },
        status: 'cancelled',
        cancel_at_next_billing_date: false,
        metadata: { tenantId: 'tenant_trial_1' },
      },
    });
    const dodoCancelId = 'msg_dodo_cancel_1';
    const dodoCancelSig = crypto
      .createHmac('sha256', dodoSecretBytes)
      .update(`${dodoCancelId}.${fixedNow}.${dodoCancelBody}`)
      .digest('base64');

    const cancelRes = await dodoSvc.handleWebhook({
      providerParam: 'dodopayments',
      rawBody: dodoCancelBody,
      headers: {
        'webhook-id': dodoCancelId,
        'webhook-timestamp': String(fixedNow),
        'webhook-signature': `v1,${dodoCancelSig}`,
      },
      nowSeconds: fixedNow + 5,
    });
    assert.equal(cancelRes.action, 'cancel_subscription');
    assert.equal(dbSubState.planId, 'plan_free');
    assert.equal(dbSubState.billingStatus, 'canceled');
    assert.equal(dbSubState.purchasedExtraSeats, 0);

    // 4d. Active subscription upgrades ALWAYS ask for checkout + balance adjustment (never silent in-place)
    let changePlanCalledUrl = '';
    let changePlanBody: any = null;
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'sub_active_1',
      tenantId: 'tenant_active_1',
      planId: 'plan_starter',
      billingProvider: 'dodopayments',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'cus_dodo_active',
      billingSubscriptionId: 'sub_dodo_active',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      billingCurrentPeriodEnd: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000),
      plan: DEFAULT_SAAS_PLANS[1],
    });
    const dodoUpgradeSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'dodopayments',
        PAYMENT_ENVIRONMENT: 'sandbox',
        DODO_SANDBOX_API_KEY: 'dodo_test_key',
        DODO_SANDBOX_WEBHOOK_SECRET: dodoWhsec,
        DODO_SANDBOX_PRODUCT_GROWTH_MONTHLY: 'pdt_growth_mo',
      }),
      fetchImpl: async (url, init) => {
        if (url.endsWith('/change-plan/preview')) {
          return jsonResponse({ immediate_charge: { credit: 9950, currency: 'USD' } });
        }
        changePlanCalledUrl = url;
        changePlanBody = JSON.parse(String(init?.body || '{}'));
        return jsonResponse({
          payment_id: 'pay_dodo_chg_1',
          payment_link: 'https://test.checkout.dodopayments.com/pay_dodo_chg_1',
        });
      },
    });
    const dodoCheckoutRes = await dodoUpgradeSvc.createCheckoutForTenant({
      tenantId: 'tenant_active_1',
      userEmail: 'admin@agency.com',
      userName: 'Admin',
      input: { kind: 'plan', planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(dodoCheckoutRes.isPlanSwitch, true);
    assert.equal(dodoCheckoutRes.balanceAdjustmentCents, 9950);
    assert.equal(
      dodoCheckoutRes.checkoutUrl,
      'https://test.checkout.dodopayments.com/pay_dodo_chg_1'
    );
    assert.equal(
      changePlanCalledUrl,
      'https://test.dodopayments.com/subscriptions/sub_dodo_active/change-plan'
    );
    assert.equal(changePlanBody?.collect_via_payment_link, true);
    assert.equal(changePlanBody?.on_payment_failure, 'prevent_change');

    // Paddle active single-subscription upgrade:
    // (1) Previews exact PATCH /subscriptions/{id}/preview breakdown
    // (2) Attempts direct PATCH /subscriptions/{id} (on_payment_failure: prevent_change) first -> zero checkout
    // (3) If card requires 3DS / OTP, leaves subscription untouched and opens 1-time checkout + customerAuthToken,
    //     applying DB upgrade & do_not_bill PATCH sync after payment completes.
    let paddle3dsRequiredMode = false;
    let paddleLineItemCreditMode = false;
    let paddleUpgradePatchPayloads: any[] = [];
    let paddleFallbackTxnBody: any = null;
    Object.assign(dbSubState, {
      id: 'sub_pdl_active_row',
      tenantId: 'tenant_pdl_upg',
      planId: 'plan_starter',
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_pdl_upg',
      billingSubscriptionId: 'sub_pdl_old',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      billingCancelAtPeriodEnd: false,
      billingCurrentPeriodEnd: new Date(Date.now() + 20 * 24 * 60 * 60 * 1000),
      plan: DEFAULT_SAAS_PLANS[1],
    });
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) =>
      where?.tenantId === 'tenant_pdl_upg' ? { ...dbSubState } : null;
    (prisma.tenantSubscription as any).findFirst = async ({ where }: any) =>
      where?.billingSubscriptionId === dbSubState.billingSubscriptionId
        ? { ...dbSubState }
        : null;

    const paddleUpgradeSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_upg_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_CLIENT_TOKEN: 'test_tok_upg',
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_old/preview') {
          if (paddleLineItemCreditMode) {
            return jsonResponse({
              data: {
                update_summary: {
                  credit: { amount: '0', currency_code: 'USD' },
                  charge: { amount: '19997', currency_code: 'USD' },
                  result: { action: 'charge', amount: '19997', currency_code: 'USD' },
                },
                immediate_transaction: {
                  currency_code: 'USD',
                  details: {
                    line_items: [
                      { totals: { subtotal: '-19897' } },
                      { totals: { subtotal: '39894' } },
                    ],
                    totals: {
                      subtotal: '19997',
                      discount: '0',
                      tax: '7181',
                      total: '27178',
                      credit: '0',
                      grand_total: '23597',
                      grand_total_tax: '3600',
                      currency_code: 'USD',
                    },
                  },
                },
              },
            });
          }
          if (paddle3dsRequiredMode) {
            return jsonResponse({
              data: {
                update_summary: {
                  credit: { amount: '20000', currency_code: 'USD' },
                  charge: { amount: '20000', currency_code: 'USD' },
                  result: { action: 'credit', amount: '0', currency_code: 'USD' },
                },
              },
            });
          }
          return jsonResponse({
            data: {
              update_summary: {
                credit: { amount: '15000', currency_code: 'USD' },
                charge: { amount: '30000', currency_code: 'USD' },
                result: { action: 'charge', amount: '15000', currency_code: 'USD' },
              },
              immediate_transaction: {
                details: {
                  totals: {
                    subtotal: '15000',
                    tax: '2700',
                    total: '17700',
                    currency_code: 'USD',
                  },
                },
              },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_old' && method === 'PATCH') {
          paddleUpgradePatchPayloads.push(body);
          return jsonResponse({
            data: {
              id: 'sub_pdl_old',
              customer_id: 'ctm_pdl_upg',
              status: 'active',
              custom_data: { tenantId: 'tenant_pdl_upg' },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
              current_billing_period: { ends_at: '2027-02-01T00:00:00.000Z' },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/customers/ctm_pdl_upg/auth-token' && method === 'POST') {
          return jsonResponse({ data: { customer_auth_token: 'cus_tok_pdl_upg_3ds' } });
        }
        if (url === 'https://sandbox-api.paddle.com/prices/pri_growth_mo' && method === 'GET') {
          return jsonResponse({ data: { id: 'pri_growth_mo', product_id: 'pro_growth_mo' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions' && method === 'POST') {
          paddleFallbackTxnBody = body;
          return jsonResponse({
            data: { id: 'txn_upg_3ds_1', checkout: { url: 'https://checkout.paddle.com/txn_upg_3ds_1' } },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_upg_3ds_1' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'txn_upg_3ds_1',
              status: 'completed',
              customer_id: 'ctm_pdl_upg',
              custom_data: paddleFallbackTxnBody?.custom_data || {
                tenantId: 'tenant_pdl_upg',
                itemKind: 'subscription_upgrade_3ds',
                subscriptionId: 'sub_pdl_old',
                planCode: 'growth',
                billingInterval: 'monthly',
                planExternalId: 'pri_growth_mo',
                extraSeats: '0',
                balanceAdjustmentCents: '15000',
                rawCents: '30000',
              },
              items: paddleFallbackTxnBody?.items || [],
            },
          });
        }
        throw new Error(`Unexpected Paddle upgrade URL: ${method} ${url}`);
      },
    });

    const previewRes = await paddleUpgradeSvc.previewCheckoutForTenant({
      tenantId: 'tenant_pdl_upg',
      input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(previewRes.isUpgradeFromActive, true);
    assert.equal(previewRes.isDirectSubscriptionUpdate, true);
    assert.equal(previewRes.proratedNewPlanChargeCents, 30000);
    assert.equal(previewRes.appliedCreditCents, 15000);
    assert.equal(previewRes.estimatedDueTodayCents, 15000);
    assert.equal(previewRes.immediateTaxCents, 2700);
    assert.equal(previewRes.immediateTotalCents, 17700);

    // Path 1 (Positive charge): ALWAYS redirects to /checkout with customerAuthToken (no accidental in-place charge!)
    const upgradeCheckoutRes = await paddleUpgradeSvc.createCheckoutForTenant({
      tenantId: 'tenant_pdl_upg',
      userEmail: 'admin@agency.com',
      userName: 'Admin',
      input: { kind: 'plan', planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(upgradeCheckoutRes.completedDirectly, undefined);
    assert.equal(upgradeCheckoutRes.sessionId, 'txn_upg_3ds_1');
    assert.equal(upgradeCheckoutRes.customerAuthToken, 'cus_tok_pdl_upg_3ds');
    assert.equal(paddleFallbackTxnBody?.items?.[0]?.price?.unit_price?.amount, '15000');
    assert.equal(paddleFallbackTxnBody?.items?.[0]?.price?.tax_mode, 'external');
    assert.equal(paddleFallbackTxnBody?.custom_data?.itemKind, 'subscription_upgrade_3ds');
    assert.equal(upgradeCheckoutRes.rawChargeSubtotalCents, 30000);
    assert.equal(upgradeCheckoutRes.isUpgradeCreditCheckout, true);
    // Subscription MUST stay safely untouched BEFORE user pays on /checkout!
    assert.equal(paddleUpgradePatchPayloads.length, 0);
    assert.equal(dbSubState.planId, 'plan_starter');

    const ctx3ds = await paddleUpgradeSvc.getCheckoutContextForTenant('tenant_pdl_upg', 'txn_upg_3ds_1');
    assert.equal(ctx3ds.planParam, 'upgrade_3ds');
    assert.equal(ctx3ds.balanceCreditCents, 15000);
    assert.equal(ctx3ds.rawCents, 30000);
    assert.equal(ctx3ds.customerAuthToken, 'cus_tok_pdl_upg_3ds');

    const syncUpgRes = await paddleUpgradeSvc.syncTransactionForTenant('tenant_pdl_upg', 'txn_upg_3ds_1');
    assert.equal(syncUpgRes.synced, true);
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_pdl_old');
    assert.equal(paddleUpgradePatchPayloads[0]?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(paddleUpgradePatchPayloads[0]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
    ]);

    // Path 2 ($0.00 due today covered 100% by balance credit): applies directly via PATCH with zero charge
    seenEvents.clear();
    paddleUpgradePatchPayloads = [];
    paddle3dsRequiredMode = true;
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingSubscriptionId: 'sub_pdl_old',
    });

    const zeroDueDirectRes = await paddleUpgradeSvc.createCheckoutForTenant({
      tenantId: 'tenant_pdl_upg',
      userEmail: 'admin@agency.com',
      userName: 'Admin',
      input: { kind: 'plan', planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(zeroDueDirectRes.completedDirectly, true);
    assert.equal(zeroDueDirectRes.checkoutUrl, null);
    assert.equal(zeroDueDirectRes.sessionId, 'sub_pdl_old');
    assert.equal(paddleUpgradePatchPayloads[0]?.proration_billing_mode, 'prorated_immediately');
    assert.equal(paddleUpgradePatchPayloads[0]?.on_payment_failure, 'prevent_change');
    assert.equal(dbSubState.planId, 'plan_growth');
    paddle3dsRequiredMode = false;

    // Negative line_items proration + grand_total/grand_total_tax extracts Starter balance credit cleanly
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingSubscriptionId: 'sub_pdl_old',
    });
    paddleLineItemCreditMode = true;
    const lineItemPreview = await paddleUpgradeSvc.previewCheckoutForTenant({
      tenantId: 'tenant_pdl_upg',
      input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(lineItemPreview.appliedCreditCents, 19897);
    assert.equal(lineItemPreview.proratedNewPlanChargeCents, 39894);
    assert.equal(lineItemPreview.estimatedDueTodayCents, 19997);
    assert.equal(lineItemPreview.immediateTaxCents, 3600);
    assert.equal(lineItemPreview.immediateTotalCents, 23597);
    paddleLineItemCreditMode = false;
    Object.assign(dbSubState, {
      planId: 'plan_growth',
      plan: DEFAULT_SAAS_PLANS[2],
    });

    // Stale subscription.canceled webhook from old unregistered subscription MUST NOT downgrade Growth
    const staleOldCancelBody = JSON.stringify({
      event_id: 'evt_stale_old_cancel',
      event_type: 'subscription.canceled',
      data: {
        id: 'sub_pdl_unrelated_old',
        customer_id: 'ctm_pdl_upg',
        status: 'canceled',
        custom_data: { tenantId: 'tenant_pdl_upg' },
      },
    });
    const fixedTsUpg = 1_700_000_500;
    const staleSig = `ts=${fixedTsUpg};h1=${crypto
      .createHmac('sha256', paddleSecret)
      .update(`${fixedTsUpg}:${staleOldCancelBody}`)
      .digest('hex')}`;
    const staleRes = await paddleUpgradeSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: staleOldCancelBody,
      headers: { 'paddle-signature': staleSig },
      nowSeconds: fixedTsUpg + 5,
    });
    assert.equal(staleRes.action, 'ignore');
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_pdl_old');

    // 4e. Enterprise ($699/mo) self-serve checkout & unlimited extra seats (>20 extra seats allowed)
    let enterprisePayload: any = null;
    let enterprisePatchPayload: any = null;
    const paddleEnterpriseSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_ent_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: 'pdl_ntfset_ent_secret',
        PADDLE_SANDBOX_PRICE_ENTERPRISE_MONTHLY: 'pri_ent_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (url.includes('/prices/pri_seat_mo')) {
          return jsonResponse({ data: { id: 'pri_seat_mo', product_id: 'pro_seat_mo' } });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_ent_1' && method === 'PATCH') {
          enterprisePatchPayload = body;
          return jsonResponse({ data: { id: 'sub_pdl_ent_1', status: 'active' } });
        }
        if (url.includes('/transactions')) {
          enterprisePayload = body;
          return jsonResponse({
            data: {
              id: 'txn_ent_1',
              checkout: { url: 'https://checkout.paddle.com/txn_ent_1' },
            },
          });
        }
        return jsonResponse({ data: {} });
      },
    });
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'sub_free_ent',
      tenantId: 'tenant_ent_1',
      planId: 'plan_free',
      billingStatus: 'trialing',
      purchasedExtraSeats: 0,
      plan: DEFAULT_SAAS_PLANS[0],
    });
    const entCheckout = await paddleEnterpriseSvc.createCheckoutForTenant({
      tenantId: 'tenant_ent_1',
      userEmail: 'ops@staffing.com',
      userName: 'Ops Admin',
      input: { kind: 'plan', planCode: 'enterprise', billingInterval: 'monthly', extraSeats: 10 },
    });
    assert.equal(entCheckout.checkoutUrl, 'https://checkout.paddle.com/txn_ent_1');
    assert.equal(enterprisePayload.items.length, 2);
    assert.equal(enterprisePayload.items[0].price_id, 'pri_ent_mo');
    assert.equal(enterprisePayload.items[1].price_id, 'pri_seat_mo');
    assert.equal(enterprisePayload.items[1].quantity, 10);
    assert.equal(enterprisePayload.custom_data?.extraSeats, '10');

    // 21 extra seats on Enterprise (51 total seats) sends user to checkout for the add-on (no accidental silent charge)
    Object.assign(dbSubState, {
      id: 'sub_ent_1',
      tenantId: 'tenant_ent_1',
      planId: 'plan_enterprise',
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingSubscriptionId: 'sub_pdl_ent_1',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      plan: DEFAULT_SAAS_PLANS[3],
    });
    (prisma.tenantSubscription as any).findUnique = async () => ({ ...dbSubState });
    (prisma.tenantSubscription as any).update = async ({ data }: any) => {
      Object.assign(dbSubState, data);
      return { ...dbSubState };
    };
    const entAddSeats21 = await paddleEnterpriseSvc.updateExtraSeatsForTenant('tenant_ent_1', 21);
    assert.equal(entAddSeats21.requiresCheckout, true);
    assert.equal(entAddSeats21.addedSeats, 21);
    assert.equal(enterprisePatchPayload, null);
    assert.equal(enterprisePayload?.custom_data?.itemKind, 'extra_seats_addon');
    assert.equal(enterprisePayload?.custom_data?.targetExtraSeats, '21');

    // 4f. Upstream 4xx from Paddle returns 400 (never raw 502) with clear actionable message
    const paddleMissingLinkSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_ent_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: 'pdl_ntfset_ent_secret',
        PADDLE_SANDBOX_CLIENT_TOKEN: 'test_client_tok_123',
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
      }),
      fetchImpl: async () =>
        jsonResponse(
          {
            error: {
              type: 'request_error',
              code: 'transaction_default_checkout_url_not_set',
              detail: 'Default checkout url is not set',
            },
          },
          400
        ),
    });
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'sub_free_err',
      tenantId: 'tenant_err_1',
      planId: 'plan_free',
      billingStatus: 'trialing',
      purchasedExtraSeats: 0,
      plan: DEFAULT_SAAS_PLANS[0],
    });
    await assert.rejects(
      () =>
        paddleMissingLinkSvc.createCheckoutForTenant({
          tenantId: 'tenant_err_1',
          userEmail: 'ops@staffing.com',
          userName: 'Ops Admin',
          input: { kind: 'plan', planCode: 'starter', billingInterval: 'monthly', extraSeats: 0 },
        }),
      (err: any) =>
        err?.statusCode === 400 &&
        String(err?.message || '').includes('Default Payment Link is not set')
    );

    const paddleAuthRejectSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_bad_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: 'pdl_ntfset_ent_secret',
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
      }),
      fetchImpl: async () =>
        jsonResponse(
          {
            error: {
              type: 'request_error',
              code: 'authentication_malformed',
              detail: 'API key malformed',
            },
          },
          401
        ),
    });
    await assert.rejects(
      () =>
        paddleAuthRejectSvc.createCheckoutForTenant({
          tenantId: 'tenant_err_1',
          userEmail: 'ops@staffing.com',
          userName: 'Ops Admin',
          input: { kind: 'plan', planCode: 'starter', billingInterval: 'monthly', extraSeats: 0 },
        }),
      (err: any) => err?.statusCode === 503
    );

    // 4g. Direct transaction sync immediately credits top-up packs (including qty > 1) and deduplicates cleanly
    dbSubState.tenantId = 'tenant_sync_1';
    dbSubState.billingCustomerId = 'ctm_sync_1';
    dbSubState.purchasedCreditsBalance = 0;
    dbSubState.purchasedCreditsTotal = 0;
    purchaseLogs.length = 0;

    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) =>
      where?.tenantId === 'tenant_sync_1' ? dbSubState : null;

    const syncSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_CREDITS_1000: 'pri_credits_1k',
      }),
      fetchImpl: async (url) => {
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_sync_1') {
          return jsonResponse({
            data: {
              id: 'txn_sync_1',
              status: 'completed',
              customer_id: 'ctm_sync_1',
              custom_data: { tenantId: 'tenant_sync_1', itemKind: 'credits', packCode: 'credits_1000' },
              items: [{ price: { id: 'pri_credits_1k' }, quantity: 2 }],
            },
          });
        }
        throw new Error(`Unexpected URL: ${url}`);
      },
    });

    const firstSync = await syncSvc.syncTransactionForTenant('tenant_sync_1', 'txn_sync_1');
    assert.equal(firstSync.synced, true);
    assert.equal(firstSync.alreadyApplied, false);
    assert.equal(firstSync.creditsAdded, 2000);
    assert.equal(dbSubState.purchasedCreditsBalance, 2000);

    // Repeating sync OR subsequent webhook must not double-credit
    const repeatSync = await syncSvc.syncTransactionForTenant('tenant_sync_1', 'txn_sync_1');
    assert.equal(repeatSync.synced, true);
    assert.equal(repeatSync.alreadyApplied, true);
    assert.equal(dbSubState.purchasedCreditsBalance, 2000);

    // Webhook arriving after sync-transaction sees existing referenceId -> no double credit
    const webhookAfterSyncBody = JSON.stringify({
      event_id: 'evt_paddle_after_sync',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_sync_1',
        status: 'completed',
        customer_id: 'ctm_sync_1',
        custom_data: { tenantId: 'tenant_sync_1', packCode: 'credits_1000' },
        items: [{ price: { id: 'pri_credits_1k' }, quantity: 2 }],
      },
    });
    const fixedTsSync = 1_700_000_999;
    const afterSyncSig = `ts=${fixedTsSync};h1=${crypto
      .createHmac('sha256', paddleSecret)
      .update(`${fixedTsSync}:${webhookAfterSyncBody}`)
      .digest('hex')}`;
    await syncSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: webhookAfterSyncBody,
      headers: { 'paddle-signature': afterSyncSig },
      nowSeconds: fixedTsSync + 5,
    });
    assert.equal(dbSubState.purchasedCreditsBalance, 2000);

    // Cross-tenant transaction sync is rejected cleanly (403)
    await assert.rejects(
      () => syncSvc.syncTransactionForTenant('tenant_other', 'txn_sync_1'),
      (err: any) => err?.statusCode === 403
    );

    // 4h. Live subscription pull-sync & in-app cancel keep DB synchronized even when webhooks miss
    Object.assign(dbSubState, {
      id: 'sub_live_cancel_1',
      tenantId: 'tenant_live_cancel',
      planId: 'plan_growth',
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_live_1',
      billingSubscriptionId: 'sub_pdl_live_1',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 2,
      billingCancelAtPeriodEnd: false,
      billingCurrentPeriodEnd: new Date(Date.now() + 25 * 24 * 60 * 60 * 1000),
      plan: DEFAULT_SAAS_PLANS[2],
    });
    let portalMode: 'scheduled_cancel' | 'canceled_now' = 'scheduled_cancel';
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) =>
      where?.tenantId === 'tenant_live_cancel' ? { ...dbSubState } : null;
    (prisma.tenantSubscription as any).findFirst = async ({ where }: any) =>
      where?.billingSubscriptionId === 'sub_pdl_live_1' ? { ...dbSubState } : null;

    const liveSyncSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_live_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
      }),
      fetchImpl: async (url, init) => {
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_live_1') {
          if (portalMode === 'scheduled_cancel') {
            return jsonResponse({
              data: {
                id: 'sub_pdl_live_1',
                status: 'active',
                customer_id: 'ctm_live_1',
                scheduled_change: { action: 'cancel', effective_at: '2027-03-01T00:00:00.000Z' },
                custom_data: { tenantId: 'tenant_live_cancel' },
              },
            });
          }
          return jsonResponse({
            data: {
              id: 'sub_pdl_live_1',
              status: 'canceled',
              customer_id: 'ctm_live_1',
              custom_data: { tenantId: 'tenant_live_cancel' },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_live_1/cancel') {
          const parsedBody = JSON.parse(String(init?.body || '{}'));
          const immediate = parsedBody?.effective_from === 'immediately';
          return jsonResponse({
            data: {
              id: 'sub_pdl_live_1',
              status: immediate ? 'canceled' : 'active',
              customer_id: 'ctm_live_1',
              ...(immediate
                ? {}
                : { scheduled_change: { action: 'cancel', effective_at: '2027-03-01T00:00:00.000Z' } }),
              custom_data: { tenantId: 'tenant_live_cancel' },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_abandoned_1') {
          return jsonResponse({
            data: {
              id: 'txn_abandoned_1',
              status: 'canceled',
              customer_id: 'ctm_live_1',
              custom_data: { tenantId: 'tenant_live_cancel' },
            },
          });
        }
        throw new Error(`Unexpected live-sync URL: ${url}`);
      },
    });

    // Abandoned / canceled checkout transaction reports cancelled=true without modifying active plan
    const abandonedRes = await liveSyncSvc.syncTransactionForTenant(
      'tenant_live_cancel',
      'txn_abandoned_1'
    );
    assert.equal(abandonedRes.synced, false);
    assert.equal(abandonedRes.cancelled, true);
    assert.equal(dbSubState.billingStatus, 'active');

    // Syncing from Paddle detects scheduled cancel made inside Customer Portal
    const portalScheduled = await liveSyncSvc.syncSubscriptionStatusForTenant('tenant_live_cancel');
    assert.equal(portalScheduled.synced, true);
    assert.equal(portalScheduled.cancelAtPeriodEnd, true);
    assert.equal(dbSubState.billingCancelAtPeriodEnd, true);

    // Syncing from Paddle when Portal canceled immediately reverts to canceled + free read-only state
    portalMode = 'canceled_now';
    const portalCanceledNow = await liveSyncSvc.syncSubscriptionStatusForTenant('tenant_live_cancel');
    assert.equal(portalCanceledNow.synced, true);
    assert.equal(dbSubState.billingStatus, 'canceled');
    assert.equal(dbSubState.planId, 'plan_free');
    assert.equal(dbSubState.billingSubscriptionId, null);

    // Direct in-app cancel updates state synchronously too
    dbSubState.planId = 'plan_growth';
    dbSubState.billingStatus = 'active';
    dbSubState.billingSubscriptionId = 'sub_pdl_live_1';
    dbSubState.billingCancelAtPeriodEnd = false;
    const directCancel = await liveSyncSvc.cancelSubscriptionForTenant('tenant_live_cancel', {
      immediately: true,
    });
    assert.equal(directCancel.cancelled, true);
    assert.equal(dbSubState.billingStatus, 'canceled');
    assert.equal(dbSubState.planId, 'plan_free');

    // 4i. Classification, Add-On Extra Seats (no base plan / balance adjustment), and Deferred End-of-Month Downgrades
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: false,
        currentPlanCode: 'free',
        currentInterval: 'monthly',
        currentExtraSeats: 0,
        targetPlanCode: 'starter',
        targetInterval: 'monthly',
        targetExtraSeats: 0,
      }),
      'new_subscription'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'starter',
        currentInterval: 'monthly',
        currentExtraSeats: 2,
        targetPlanCode: 'growth',
        targetInterval: 'monthly',
        targetExtraSeats: 0,
      }),
      'upgrade'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'growth',
        currentInterval: 'monthly',
        currentExtraSeats: 3,
        targetPlanCode: 'growth',
        targetInterval: 'monthly',
        targetExtraSeats: 5,
      }),
      'addon_seats'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'growth',
        currentInterval: 'monthly',
        currentExtraSeats: 3,
        targetPlanCode: 'starter',
        targetInterval: 'monthly',
        targetExtraSeats: 0,
      }),
      'downgrade'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'growth',
        currentInterval: 'annual',
        currentExtraSeats: 3,
        targetPlanCode: 'growth',
        targetInterval: 'monthly',
        targetExtraSeats: 3,
      }),
      'downgrade'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'growth',
        currentInterval: 'monthly',
        currentExtraSeats: 0,
        targetPlanCode: 'starter',
        targetInterval: 'annual',
        targetExtraSeats: 0,
      }),
      'upgrade'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'starter',
        currentInterval: 'annual',
        currentExtraSeats: 0,
        targetPlanCode: 'growth',
        targetInterval: 'monthly',
        targetExtraSeats: 0,
      }),
      'downgrade'
    );
    assert.equal(
      classifyPlanChangePure({
        isActivePaid: true,
        currentPlanCode: 'growth',
        currentInterval: 'monthly',
        currentExtraSeats: 3,
        targetPlanCode: 'growth',
        targetInterval: 'monthly',
        targetExtraSeats: 1,
      }),
      'downgrade'
    );

    const futureCycleEnd = new Date(Date.now() + 18 * 24 * 60 * 60 * 1000);
    Object.assign(dbSubState, {
      id: 'sub_addon_1',
      tenantId: 'tenant_addon_1',
      planId: 'plan_growth',
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_addon_1',
      billingSubscriptionId: 'sub_pdl_addon_1',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      billingCancelAtPeriodEnd: false,
      billingCurrentPeriodEnd: futureCycleEnd,
      scheduledPlanCode: null,
      scheduledBillingInterval: null,
      scheduledExtraSeats: null,
      scheduledChangeEffectiveAt: null,
      plan: DEFAULT_SAAS_PLANS[2],
    });
    if ((prisma as any).paymentWebhookEvent) {
      (prisma as any).paymentWebhookEvent.findFirst = async ({ where }: any) => {
        if (where?.provider && where?.eventId) {
          return seenEvents.get(`${where.provider}:${where.eventId}`) || null;
        }
        return null;
      };
    }
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) =>
      where?.tenantId === 'tenant_addon_1' ? { ...dbSubState } : null;
    (prisma.tenantSubscription as any).findFirst = async ({ where }: any) =>
      where?.billingSubscriptionId === 'sub_pdl_addon_1' ? { ...dbSubState } : null;
    (prisma.tenantSubscription as any).update = async ({ data }: any) => {
      for (const [k, v] of Object.entries(data || {})) {
        if (v !== undefined) dbSubState[k] = v;
      }
      if (data?.planId) {
        const matched = DEFAULT_SAAS_PLANS.find((p) => p.id === data.planId);
        if (matched) dbSubState.plan = matched;
      }
      return { ...dbSubState };
    };

    const recordedPlanPatchPayloads: any[] = [];
    const recordedTransactionPayloads: any[] = [];
    let mockAddonPreviewMode:
      | 'normal'
      | 'grand_total_credit'
      | 'null_immediate_100pct'
      | 'unapplied_100pct' = 'normal';
    let mockSubDiscount: { id: string; status: string } | null = null;
    let addon3dsRequired = false;
    const addOnDowngradeSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_addon_key',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_addon_1/preview') {
          if (mockAddonPreviewMode === 'grand_total_credit') {
            return jsonResponse({
              data: {
                immediate_transaction: {
                  currency_code: 'USD',
                  details: {
                    totals: {
                      subtotal: '40000',
                      discount: '0',
                      tax: '7200',
                      total: '47200',
                      credit: '5900',
                      grand_total: '41300',
                      grand_total_tax: '6300',
                      currency_code: 'USD',
                    },
                  },
                },
              },
            });
          }
          if (mockAddonPreviewMode === 'null_immediate_100pct') {
            return jsonResponse({
              data: {
                currency_code: 'USD',
                immediate_transaction: null,
                update_summary: {
                  result: {
                    amount: '0',
                    currency_code: 'USD',
                  },
                },
              },
            });
          }
          if (mockAddonPreviewMode === 'unapplied_100pct') {
            return jsonResponse({
              data: {
                currency_code: 'USD',
                immediate_transaction: {
                  currency_code: 'USD',
                  details: {
                    totals: {
                      subtotal: '3500',
                      tax: '0',
                      total: '3500',
                      currency_code: 'USD',
                    },
                  },
                },
              },
            });
          }
          return jsonResponse({
            data: {
              immediate_transaction: {
                currency_code: 'USD',
                details: {
                  totals: {
                    subtotal: '4200',
                    tax: '756',
                    total: '4956',
                    currency_code: 'USD',
                  },
                },
              },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_addon_1') {
          if (method === 'GET') {
            return jsonResponse({
              data: {
                id: 'sub_pdl_addon_1',
                status: 'active',
                discount: mockSubDiscount,
                current_billing_period: { ends_at: futureCycleEnd.toISOString() },
              },
            });
          }
          const parsedBody = JSON.parse(String(init?.body || '{}'));
          recordedPlanPatchPayloads.push(parsedBody);
          if (addon3dsRequired && parsedBody?.proration_billing_mode === 'prorated_immediately') {
            return jsonResponse(
              {
                error: {
                  type: 'request_error',
                  code: 'transaction_payment_failed',
                  detail: '3DS OTP authentication required',
                },
              },
              400
            );
          }
          return jsonResponse({ data: { id: 'sub_pdl_addon_1', status: 'active' } });
        }
        if (url === 'https://sandbox-api.paddle.com/customers/ctm_addon_1/auth-token' && method === 'POST') {
          return jsonResponse({ data: { customer_auth_token: 'cus_tok_addon_1' } });
        }
        if (url === 'https://sandbox-api.paddle.com/discounts/dsc_100_off') {
          return jsonResponse({
            data: {
              id: 'dsc_100_off',
              code: 'FREE100',
              type: 'percentage',
              amount: '100',
              status: 'active',
              recur: true,
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/prices/pri_seat_mo') {
          return jsonResponse({
            data: {
              id: 'pri_seat_mo',
              product_id: 'pro_seat_mo',
              unit_price: { amount: '3500', currency_code: 'USD' },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions') {
          const parsedBody = JSON.parse(String(init?.body || '{}'));
          recordedTransactionPayloads.push(parsedBody);
          const txnId = `txn_addon_seats_${recordedTransactionPayloads.length}`;
          return jsonResponse({
            data: {
              id: txnId,
              status: 'ready',
              checkout: { url: `https://pay.paddle.io/${txnId}` },
              custom_data: parsedBody.custom_data,
            },
          });
        }
        if (url.startsWith('https://sandbox-api.paddle.com/transactions/txn_addon_seats_')) {
          const txnId = url.split('/').pop()!;
          const idx = Math.max(0, recordedTransactionPayloads.length - 1);
          const lastReq = recordedTransactionPayloads[idx] || {};
          return jsonResponse({
            data: {
              id: txnId,
              status: 'completed',
              customer_id: 'ctm_addon_1',
              subscription_id: 'sub_pdl_addon_1',
              custom_data: lastReq.custom_data || {
                tenantId: 'tenant_addon_1',
                itemKind: 'extra_seats_addon',
                planCode: 'growth',
                billingInterval: 'monthly',
                targetExtraSeats: '5',
                addedSeats: '2',
              },
              items: lastReq.items || [],
            },
          });
        }
        throw new Error(`Unexpected add-on/downgrade URL: ${method} ${url}`);
      },
    });

    // Adding seats must reject full-plan replacement checkout on same tier/interval
    await assert.rejects(
      () =>
        addOnDowngradeSvc.createCheckoutForTenant({
          tenantId: 'tenant_addon_1',
          userEmail: 'ops@agency.com',
          userName: 'Ops',
          input: { kind: 'plan', planCode: 'growth', billingInterval: 'monthly', extraSeats: 3 },
        }),
      (err: any) => err?.statusCode === 400
    );

    // Adding extra seats (0 -> 3 -> 5): ALWAYS opens /checkout with customerAuthToken first (zero silent charge),
    // keeps DB purchasedExtraSeats untouched until checkout completes, then syncs sub_pdl_addon_1 with do_not_bill
    const firstSeatRes = await addOnDowngradeSvc.updateExtraSeatsForTenant('tenant_addon_1', 3);
    assert.equal(firstSeatRes.requiresCheckout, true);
    assert.equal(firstSeatRes.sessionId, 'txn_addon_seats_1');
    assert.equal(firstSeatRes.customerAuthToken, 'cus_tok_addon_1');
    assert.equal(recordedTransactionPayloads[0]?.items?.[0]?.price?.tax_mode, 'external');
    assert.equal(recordedTransactionPayloads[0]?.items?.[0]?.price?.unit_price?.amount, '4200');
    assert.equal(dbSubState.purchasedExtraSeats, 0);
    assert.equal(recordedPlanPatchPayloads.length, 0);

    // grand_total - grand_total_tax keeps immediateSubtotalCents strictly excluding tax even when credit adjusts totals
    mockAddonPreviewMode = 'grand_total_credit';
    const grandTotalSeatPreview = await addOnDowngradeSvc.previewExtraSeatAddOnForTenant(
      'tenant_addon_1',
      10
    );
    assert.equal(grandTotalSeatPreview.immediateSubtotalCents, 35000);
    assert.equal(grandTotalSeatPreview.immediateTaxCents, 6300);
    assert.equal(grandTotalSeatPreview.immediateTotalCents, 41300);
    mockAddonPreviewMode = 'normal';

    const syncFirstRes = await addOnDowngradeSvc.syncTransactionForTenant(
      'tenant_addon_1',
      'txn_addon_seats_1'
    );
    assert.equal(syncFirstRes.synced, true);
    assert.equal(dbSubState.purchasedExtraSeats, 3);
    assert.equal(recordedPlanPatchPayloads[0]?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(recordedPlanPatchPayloads[0]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 3 },
    ]);

    // Increasing extra seats (3 -> 5): previews exact add-on & opens checkout, then syncs do_not_bill
    const seatPreview = await addOnDowngradeSvc.previewExtraSeatAddOnForTenant('tenant_addon_1', 5);
    assert.equal(seatPreview.addedSeats, 2);
    assert.equal(seatPreview.addedRecurringCents, 7000);
    assert.equal(seatPreview.immediateSubtotalCents, 4200);
    assert.equal(seatPreview.immediateTaxCents, 756);
    assert.equal(seatPreview.immediateTotalCents, 4956);
    assert.equal('appliedCreditCents' in (seatPreview as any), false);

    const addSeatsRes = await addOnDowngradeSvc.updateExtraSeatsForTenant('tenant_addon_1', 5);
    assert.equal(addSeatsRes.scheduled, false);
    assert.equal(addSeatsRes.requiresCheckout, true);
    assert.equal(addSeatsRes.sessionId, 'txn_addon_seats_2');
    assert.equal(addSeatsRes.customerAuthToken, 'cus_tok_addon_1');
    assert.equal(addSeatsRes.addedSeats, 2);
    assert.equal(addSeatsRes.checkoutUrl, 'https://pay.paddle.io/txn_addon_seats_2');
    assert.equal(dbSubState.purchasedExtraSeats, 3);
    assert.equal(
      recordedTransactionPayloads[1]?.items?.[0]?.price?.unit_price?.amount,
      '4200'
    );

    const syncAddonSeatsRes = await addOnDowngradeSvc.syncTransactionForTenant(
      'tenant_addon_1',
      'txn_addon_seats_2'
    );
    assert.equal(syncAddonSeatsRes.synced, true);
    assert.equal(syncAddonSeatsRes.status, 'completed');
    assert.equal(dbSubState.purchasedExtraSeats, 5);
    assert.equal(dbSubState.planId, 'plan_growth');
    const lastSyncPatch = recordedPlanPatchPayloads[recordedPlanPatchPayloads.length - 1];
    assert.equal(lastSyncPatch?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(lastSyncPatch?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 5 },
    ]);

    // 100% discount code active on subscription -> $0 add-on preview & checkout
    dbSubState.purchasedExtraSeats = 3;
    mockSubDiscount = { id: 'dsc_100_off', status: 'active' };
    mockAddonPreviewMode = 'null_immediate_100pct';
    const zeroDiscountPreview = await addOnDowngradeSvc.previewExtraSeatAddOnForTenant(
      'tenant_addon_1',
      4
    );
    assert.equal(zeroDiscountPreview.immediateSubtotalCents, 0);
    assert.equal(zeroDiscountPreview.immediateTotalCents, 0);
    assert.equal(zeroDiscountPreview.discountedAddedRecurringCents, 0);
    assert.equal(zeroDiscountPreview.discountPercent, 100);
    assert.equal(zeroDiscountPreview.discountCode, 'FREE100');

    // Even if Paddle preview omits discount for extra-seat price item, subscription % discount still zeroes it cleanly
    mockAddonPreviewMode = 'unapplied_100pct';
    const forcedDiscountPreview = await addOnDowngradeSvc.previewExtraSeatAddOnForTenant(
      'tenant_addon_1',
      4
    );
    assert.equal(forcedDiscountPreview.rawImmediateSubtotalCents, 3500);
    assert.equal(forcedDiscountPreview.discountAmountCents, 3500);
    assert.equal(forcedDiscountPreview.immediateSubtotalCents, 0);
    assert.equal(forcedDiscountPreview.immediateTotalCents, 0);

    const zeroAddonCheckout = await addOnDowngradeSvc.updateExtraSeatsForTenant('tenant_addon_1', 4);
    assert.equal(zeroAddonCheckout.requiresCheckout, true);
    assert.equal(zeroAddonCheckout.sessionId, 'txn_addon_seats_3');
    assert.equal(recordedTransactionPayloads[2]?.items?.[0]?.price?.unit_price?.amount, '0');
    addon3dsRequired = false;
    dbSubState.purchasedExtraSeats = 5;
    mockSubDiscount = null;
    mockAddonPreviewMode = 'normal';

    // Super Admin vs regular Administrator billing permission matrix
    assert.equal(
      canUserManageBillingPure({ role: 'RECRUITER', isSuperAdmin: false, canManageBilling: true }),
      false
    );
    assert.equal(
      canUserManageBillingPure({
        role: 'ADMINISTRATOR',
        isSuperAdmin: false,
        canManageBilling: false,
      }),
      false
    );
    assert.equal(
      canUserManageBillingPure({
        role: 'ADMINISTRATOR',
        isSuperAdmin: false,
        canManageBilling: true,
      }),
      true
    );
    assert.equal(
      canUserManageBillingPure({
        role: 'ADMINISTRATOR',
        isSuperAdmin: true,
        canManageBilling: false,
      }),
      true
    );

    // Seat reduction is scheduled on sub_pdl_addon_1 with do_not_bill (keeps 5 seats until period end)
    recordedPlanPatchPayloads.length = 0;
    const seatReduceRes = await addOnDowngradeSvc.updateExtraSeatsForTenant('tenant_addon_1', 2);
    assert.equal(seatReduceRes.scheduled, true);
    assert.equal(seatReduceRes.scheduledExtraSeats, 2);
    assert.equal(dbSubState.purchasedExtraSeats, 5);
    assert.equal(dbSubState.scheduledPlanCode, null);
    assert.equal(dbSubState.scheduledExtraSeats, 2);
    assert.equal(recordedPlanPatchPayloads.length, 1);
    assert.equal(recordedPlanPatchPayloads[0]?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(recordedPlanPatchPayloads[0]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 2 },
    ]);

    // Clear seat reduction back to 5 before scheduling tier downgrade test
    await addOnDowngradeSvc.cancelScheduledDowngradeForTenant('tenant_addon_1');
    assert.equal(dbSubState.scheduledExtraSeats, null);

    // Immediate partial seat reduction (5 -> 3) sends prorated_immediately and updates DB right away
    recordedPlanPatchPayloads.length = 0;
    const immediatePartialRes = await addOnDowngradeSvc.updateExtraSeatsForTenant(
      'tenant_addon_1',
      3,
      { immediately: true }
    );
    assert.equal(immediatePartialRes.scheduled, false);
    assert.equal(immediatePartialRes.immediately, true);
    assert.equal(immediatePartialRes.completedDirectly, true);
    assert.equal(immediatePartialRes.purchasedExtraSeats, 3);
    assert.equal(dbSubState.purchasedExtraSeats, 3);
    assert.equal(dbSubState.scheduledExtraSeats, null);
    assert.equal(recordedPlanPatchPayloads.length, 1);
    assert.equal(recordedPlanPatchPayloads[0]?.proration_billing_mode, 'prorated_immediately');
    assert.deepEqual(recordedPlanPatchPayloads[0]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 3 },
    ]);

    // Immediate reduction blocks safely if active users exceed the target seat cap
    (prisma.user as any).count = async () => 500;
    try {
      await assert.rejects(
        () =>
          addOnDowngradeSvc.updateExtraSeatsForTenant('tenant_addon_1', 1, { immediately: true }),
        (err: any) => err?.code === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT'
      );
    } finally {
      (prisma.user as any).count = async () => 1;
    }

    // Immediate full cancellation of all extra seats (3 -> 0) drops pri_seat_mo right away
    recordedPlanPatchPayloads.length = 0;
    const immediateCancelAllRes = await addOnDowngradeSvc.updateExtraSeatsForTenant(
      'tenant_addon_1',
      0,
      { immediately: true }
    );
    assert.equal(immediateCancelAllRes.scheduled, false);
    assert.equal(immediateCancelAllRes.immediately, true);
    assert.equal(immediateCancelAllRes.completedDirectly, true);
    assert.equal(immediateCancelAllRes.purchasedExtraSeats, 0);
    assert.equal(dbSubState.purchasedExtraSeats, 0);
    assert.equal(recordedPlanPatchPayloads.length, 1);
    assert.equal(recordedPlanPatchPayloads[0]?.proration_billing_mode, 'prorated_immediately');
    assert.deepEqual(recordedPlanPatchPayloads[0]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
    ]);

    // Restore 5 seats in mock state before scheduling tier downgrade assertions
    dbSubState.purchasedExtraSeats = 5;

    // Scheduling a tier downgrade to Starter keeps Growth active until futureCycleEnd AND carries extra seats (or explicit 0)
    recordedPlanPatchPayloads.length = 0;
    const tierDowngradeRes = await addOnDowngradeSvc.scheduleDowngradeForTenant('tenant_addon_1', {
      planCode: 'starter',
      billingInterval: 'monthly',
      extraSeats: 0,
    });
    assert.equal(tierDowngradeRes.scheduled, true);
    assert.equal(tierDowngradeRes.targetPlanCode, 'starter');
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.scheduledPlanCode, 'starter');
    assert.equal(dbSubState.scheduledExtraSeats, 0);
    assert.equal(recordedPlanPatchPayloads.length, 1);
    assert.equal(recordedPlanPatchPayloads[0]?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(recordedPlanPatchPayloads[0]?.items, [
      { price_id: 'pri_starter_mo', quantity: 1 },
    ]);

    // Mid-cycle subscription.updated webhook from Paddle must NOT prematurely apply Starter
    const midCycleBody = JSON.stringify({
      event_id: 'evt_mid_cycle_downgrade_1',
      event_type: 'subscription.updated',
      data: {
        id: 'sub_pdl_addon_1',
        customer_id: 'ctm_addon_1',
        status: 'active',
        custom_data: { tenantId: 'tenant_addon_1', planCode: 'growth' },
        items: [{ price: { id: 'pri_starter_mo' }, quantity: 1 }],
        current_billing_period: { ends_at: futureCycleEnd.toISOString() },
      },
    });
    const tsMid = 1_700_002_000;
    const midSig = `ts=${tsMid};h1=${crypto
      .createHmac('sha256', paddleSecret)
      .update(`${tsMid}:${midCycleBody}`)
      .digest('hex')}`;
    await addOnDowngradeSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: midCycleBody,
      headers: { 'paddle-signature': midSig },
      nowSeconds: tsMid + 5,
    });
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.scheduledPlanCode, 'starter');

    // Even a $0 do_not_bill transaction.completed webhook mid-cycle must preserve Growth + scheduled Starter
    const midCycleTxnBody = JSON.stringify({
      event_id: 'evt_mid_cycle_txn_1',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_mid_cycle_0',
        subscription_id: 'sub_pdl_addon_1',
        customer_id: 'ctm_addon_1',
        status: 'completed',
        custom_data: { tenantId: 'tenant_addon_1' },
        items: [{ price: { id: 'pri_starter_mo' }, quantity: 1 }],
        billing_period: { ends_at: futureCycleEnd.toISOString() },
      },
    });
    const midTxnSig = `ts=${tsMid};h1=${crypto
      .createHmac('sha256', paddleSecret)
      .update(`${tsMid}:${midCycleTxnBody}`)
      .digest('hex')}`;
    await addOnDowngradeSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: midCycleTxnBody,
      headers: { 'paddle-signature': midTxnSig },
      nowSeconds: tsMid + 5,
    });
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.scheduledPlanCode, 'starter');

    // Canceling scheduled downgrade restores Paddle items to Growth plan + 5 extra seats cleanly
    await addOnDowngradeSvc.cancelScheduledDowngradeForTenant('tenant_addon_1');
    assert.equal(dbSubState.scheduledPlanCode, null);
    assert.equal(dbSubState.scheduledChangeEffectiveAt, null);
    assert.equal(recordedPlanPatchPayloads[1]?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(recordedPlanPatchPayloads[1]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 5 },
    ]);

    // Once current period ends (effectiveAt <= now), materializeDueScheduledDowngrade transitions DB plan to Starter
    // while keeping scheduledExtraSeats null (or preserving 5 extra seats)!
    dbSubState.scheduledPlanCode = 'starter';
    dbSubState.scheduledBillingInterval = 'monthly';
    dbSubState.scheduledExtraSeats = null;
    dbSubState.scheduledChangeEffectiveAt = new Date(Date.now() - 60_000);
    const materialized = await planEnforcementService.materializeDueScheduledDowngrade(
      'tenant_addon_1',
      { ...dbSubState }
    );
    assert.equal(materialized?.planId, 'plan_starter');
    assert.equal(materialized?.purchasedExtraSeats, 5);
    assert.equal(materialized?.scheduledPlanCode, null);
    assert.equal(materialized?.scheduledChangeEffectiveAt, null);

    // 5. Full Dodo Payments Switch: DODO_PAYMENTS_* env, checkout addons & trial_period_days=0,
    // strict monthly/annual addon matching, change-plan preview & payment link, scheduled downgrades,
    // transaction sync (cks_/pay_), paused/on_hold/past_due/failed/expired webhooks & refunds!
    const dodoEnvCfg = resolvePaymentConfig({
      DODO_PAYMENTS_API_KEY: 'dodo_test_primary_key',
      DODO_PAYMENTS_WEBHOOK_KEY: dodoWhsec,
      DODO_PAYMENTS_ENVIRONMENT: 'test_mode',
      DODO_PAYMENTS_PRODUCT_STARTER_MONTHLY: 'pdt_dodo_starter_mo',
      DODO_PAYMENTS_PRODUCT_STARTER_ANNUAL: 'pdt_dodo_starter_yr',
      DODO_PAYMENTS_PRODUCT_GROWTH_MONTHLY: 'pdt_dodo_growth_mo',
      DODO_PAYMENTS_ADDON_EXTRA_SEAT_MONTHLY: 'adn_dodo_seat_mo',
      DODO_PAYMENTS_ADDON_EXTRA_SEAT_ANNUAL: 'adn_dodo_seat_yr',
      DODO_PAYMENTS_PRODUCT_CREDITS_1000: 'pdt_dodo_cred_1k',
    });
    assert.equal(dodoEnvCfg.provider, 'dodopayments');
    assert.equal(dodoEnvCfg.paymentEnvironment, 'sandbox');
    assert.equal(dodoEnvCfg.apiBaseUrl, 'https://test.dodopayments.com');
    assert.equal(dodoEnvCfg.apiKey, 'dodo_test_primary_key');
    assert.equal(dodoEnvCfg.webhookSecret, dodoWhsec);
    assert.equal(dodoEnvCfg.catalogIds.extra_seat_annual, 'adn_dodo_seat_yr');
    assert.equal(dodoEnvCfg.selfServeEnabled, true);

    const dodoLiveEnvCfg = resolvePaymentConfig({
      DODO_PAYMENTS_API_KEY: 'dodo_live_primary_key',
      DODO_PAYMENTS_ENVIRONMENT: 'live_mode',
      DODO_PAYMENTS_PRODUCT_GROWTH_MONTHLY: 'pdt_live_growth_mo',
    });
    assert.equal(dodoLiveEnvCfg.paymentEnvironment, 'production');
    assert.equal(dodoLiveEnvCfg.apiBaseUrl, 'https://live.dodopayments.com');

    // Cross-cycle guard: annual plan MUST reject if extra_seat_annual is missing (never attach monthly addon!)
    const crossCycleGuardSvc = new PaymentGatewayService({
      getEnv: () => ({
        DODO_PAYMENTS_API_KEY: 'dodo_test_key',
        DODO_PAYMENTS_WEBHOOK_KEY: dodoWhsec,
        DODO_PAYMENTS_ENVIRONMENT: 'test_mode',
        DODO_PAYMENTS_PRODUCT_STARTER_ANNUAL: 'pdt_dodo_starter_yr',
        DODO_PAYMENTS_ADDON_EXTRA_SEAT_MONTHLY: 'adn_dodo_seat_mo',
      }),
      fetchImpl: async () => jsonResponse({}),
    });
    Object.assign(dbSubState, {
      id: 'sub_dodo_trial_1',
      tenantId: 'tenant_dodo_flow',
      planId: 'plan_free',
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
      plan: DEFAULT_SAAS_PLANS[0],
    });
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) =>
      where?.tenantId === 'tenant_dodo_flow' ? { ...dbSubState } : null;
    (prisma.tenantSubscription as any).findFirst = async ({ where }: any) => {
      if (where?.billingSubscriptionId && dbSubState.billingSubscriptionId === where.billingSubscriptionId) {
        return { ...dbSubState };
      }
      if (where?.billingCustomerId && dbSubState.billingCustomerId === where.billingCustomerId) {
        return { ...dbSubState };
      }
      return null;
    };

    await assert.rejects(
      () =>
        crossCycleGuardSvc.createCheckoutForTenant({
          tenantId: 'tenant_dodo_flow',
          userEmail: 'founder@staffing.io',
          userName: 'Founder',
          input: { kind: 'plan', planCode: 'starter', billingInterval: 'annual', extraSeats: 1 },
        }),
      (err: any) => err?.statusCode === 503 && String(err?.message || '').includes('extra_seat_annual')
    );

    const dodoApiCalls: Array<{ method: string; url: string; body?: any }> = [];
    const dodoFlowSvc = new PaymentGatewayService({
      getEnv: () => ({
        DODO_PAYMENTS_API_KEY: 'dodo_test_key',
        DODO_PAYMENTS_WEBHOOK_KEY: dodoWhsec,
        DODO_PAYMENTS_ENVIRONMENT: 'test_mode',
        FRONTEND_URL: 'https://app.squadpipe.com',
        DODO_PAYMENTS_PRODUCT_STARTER_MONTHLY: 'pdt_dodo_starter_mo',
        DODO_PAYMENTS_PRODUCT_STARTER_ANNUAL: 'pdt_dodo_starter_yr',
        DODO_PAYMENTS_PRODUCT_GROWTH_MONTHLY: 'pdt_dodo_growth_mo',
        DODO_PAYMENTS_PRODUCT_GROWTH_ANNUAL: 'pdt_dodo_growth_yr',
        DODO_PAYMENTS_PRODUCT_ENTERPRISE_ANNUAL: 'pdt_dodo_enterprise_yr',
        DODO_PAYMENTS_ADDON_EXTRA_SEAT_MONTHLY: 'adn_dodo_seat_mo',
        DODO_PAYMENTS_ADDON_EXTRA_SEAT_ANNUAL: 'adn_dodo_seat_yr',
        DODO_PAYMENTS_PRODUCT_CREDITS_1000: 'pdt_dodo_cred_1k',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        dodoApiCalls.push({ method, url, body });

        if (method === 'POST' && url === 'https://test.dodopayments.com/checkouts') {
          return jsonResponse({
            checkout_url: 'https://test.checkout.dodopayments.com/session/cks_dodo_1',
            session_id: 'cks_dodo_1',
          });
        }
        if (method === 'GET' && url === 'https://test.dodopayments.com/checkouts/cks_dodo_1') {
          return jsonResponse({
            id: 'cks_dodo_1',
            payment_id: 'pay_dodo_sub_1',
            payment_status: 'succeeded',
          });
        }
        if (method === 'GET' && url === 'https://test.dodopayments.com/payments/pay_dodo_sub_1') {
          return jsonResponse({
            payment_id: 'pay_dodo_sub_1',
            status: 'succeeded',
            subscription_id: 'sub_dodo_live_1',
            customer: { customer_id: 'cus_dodo_live_1' },
            metadata: { workspace_id: 'tenant_dodo_flow', purchase_type: 'subscription' },
          });
        }
        if (method === 'GET' && url === 'https://test.dodopayments.com/subscriptions/sub_dodo_live_1') {
          return jsonResponse({
            subscription_id: 'sub_dodo_live_1',
            status: 'active',
            product_id: 'pdt_dodo_starter_yr',
            addons: [{ addon_id: 'adn_dodo_seat_yr', quantity: 2 }],
            customer: { customer_id: 'cus_dodo_live_1' },
            next_billing_date: futureCycleEnd.toISOString(),
            cancel_at_next_billing_date: false,
            metadata: { workspace_id: 'tenant_dodo_flow' },
          });
        }
        if (
          method === 'POST' &&
          url === 'https://test.dodopayments.com/subscriptions/sub_dodo_live_1/change-plan/preview'
        ) {
          if (body?.proration_billing_mode === 'prorated_immediately_keep_cycle') {
            return jsonResponse({
              immediate_charge: {
                summary: { total_amount: 20592, tax: 3192, currency: 'USD' },
                line_items: [{ type: 'addon', unit_price: 34800, quantity: 1, proration_factor: 0.5 }],
              },
            });
          }
          return jsonResponse({
            immediate_charge: {
              summary: { total_amount: 31000, currency: 'USD' },
              line_items: [
                { type: 'subscription', unit_price: 198000, quantity: 1, proration_factor: -0.5 },
                { type: 'addon', unit_price: 34800, quantity: 2, proration_factor: -0.5 },
                { type: 'subscription', unit_price: 39900, quantity: 1, proration_factor: 1 },
              ],
            },
          });
        }
        if (
          method === 'POST' &&
          url === 'https://test.dodopayments.com/subscriptions/sub_dodo_live_1/change-plan'
        ) {
          if (body?.product_id === 'pdt_dodo_enterprise_yr' || body?.product_id === 'pdt_dodo_enterprise_mo') {
            return new Response(
              JSON.stringify({
                code: 'PLAN_CHANGE_PAYMENT_IN_PROGRESS',
                message: 'A pending plan change already exists for this subscription.',
              }),
              { status: 409, headers: { 'Content-Type': 'application/json' } }
            );
          }
          if (body?.collect_via_payment_link) {
            return jsonResponse({
              payment_id: 'pay_dodo_upg_1',
              payment_link: 'https://test.checkout.dodopayments.com/pay_dodo_upg_1',
            });
          }
          return jsonResponse({ subscription_id: 'sub_dodo_live_1', status: 'active' });
        }
        if (
          method === 'DELETE' &&
          url === 'https://test.dodopayments.com/subscriptions/sub_dodo_live_1/change-plan/scheduled'
        ) {
          return new Response(null, { status: 204 });
        }
        if (
          method === 'PATCH' &&
          url === 'https://test.dodopayments.com/subscriptions/sub_dodo_live_1'
        ) {
          return jsonResponse({
            subscription_id: 'sub_dodo_live_1',
            status: body?.status || 'active',
            cancel_at_next_billing_date: Boolean(body?.cancel_at_next_billing_date),
            product_id: 'pdt_dodo_starter_yr',
            next_billing_date: futureCycleEnd.toISOString(),
            metadata: { workspace_id: 'tenant_dodo_flow' },
          });
        }
        if (
          method === 'GET' &&
          url === 'https://test.dodopayments.com/payments?subscription_id=sub_dodo_live_1&page_size=10'
        ) {
          return jsonResponse({
            items: [
              {
                payment_id: 'pay_in_progress_1',
                status: 'processing',
                payment_link: 'https://test.checkout.dodopayments.com/pay_in_progress_1',
                product_cart: [{ product_id: 'pdt_dodo_enterprise_yr', quantity: 1 }],
              },
            ],
          });
        }
        if (method === 'GET' && url === 'https://test.dodopayments.com/payments/pay_dodo_pack_1') {
          return jsonResponse({
            payment_id: 'pay_dodo_pack_1',
            status: 'succeeded',
            product_cart: [{ product_id: 'pdt_dodo_cred_1k', quantity: 1 }],
            customer: { customer_id: 'cus_dodo_live_1' },
            metadata: { workspace_id: 'tenant_dodo_flow', purchase_type: 'credit_pack', packCode: 'credits_1000' },
          });
        }
        throw new Error(`Unexpected Dodo call: ${method} ${url}`);
      },
    });

    // 5a. Dodo subscription checkout sends nested addons, trial_period_days: 0, allow_editing_addons: true, and brief metadata
    const subCheckout = await dodoFlowSvc.createCheckoutForTenant({
      tenantId: 'tenant_dodo_flow',
      userEmail: 'founder@staffing.io',
      userName: 'Founder',
      input: { kind: 'plan', planCode: 'starter', billingInterval: 'annual', extraSeats: 2 },
    });
    assert.equal(subCheckout.checkoutUrl, 'https://test.checkout.dodopayments.com/session/cks_dodo_1');
    const createdSessionPayload = dodoApiCalls[0].body;
    assert.equal(createdSessionPayload.product_cart.length, 1);
    assert.equal(createdSessionPayload.product_cart[0].product_id, 'pdt_dodo_starter_yr');
    assert.deepEqual(createdSessionPayload.product_cart[0].addons, [
      { addon_id: 'adn_dodo_seat_yr', quantity: 2 },
    ]);
    assert.equal(createdSessionPayload.subscription_data?.trial_period_days, 0);
    assert.equal(createdSessionPayload.feature_flags?.allow_editing_addons, true);
    assert.equal(createdSessionPayload.return_url, 'https://app.squadpipe.com/billing');
    assert.equal(createdSessionPayload.metadata?.workspace_id, 'tenant_dodo_flow');
    assert.equal(createdSessionPayload.metadata?.plan_id, 'starter');
    assert.equal(createdSessionPayload.metadata?.purchase_type, 'subscription');

    // 5b. Dodo sync-transaction resolves cks_ -> payment -> subscription and activates Starter Annual + 2 seats
    const dodoSyncRes = await dodoFlowSvc.syncTransactionForTenant('tenant_dodo_flow', 'cks_dodo_1');
    assert.equal(dodoSyncRes.synced, true);
    assert.equal(dbSubState.planId, 'plan_starter');
    assert.equal(dbSubState.billingInterval, 'annual');
    assert.equal(dbSubState.purchasedExtraSeats, 2);
    assert.equal(dbSubState.billingSubscriptionId, 'sub_dodo_live_1');

    // 5c. Dodo previewExtraSeatAddOn uses prorated_immediately_keep_cycle & parses summary tax/total
    const dodoSeatPreview = await dodoFlowSvc.previewExtraSeatAddOnForTenant('tenant_dodo_flow', 3);
    assert.equal(dodoSeatPreview.previewSource, 'gateway_preview');
    assert.equal(dodoSeatPreview.immediateSubtotalCents, 17400);
    assert.equal(dodoSeatPreview.immediateTaxCents, 3192);
    assert.equal(dodoSeatPreview.immediateTotalCents, 20592);

    // Dodo add extra seats uses prorated_immediately_keep_cycle and annual addon
    const dodoSeatAddRes = await dodoFlowSvc.updateExtraSeatsForTenant('tenant_dodo_flow', 3);
    assert.equal(dodoSeatAddRes.purchasedExtraSeats, 3);
    const seatChangeCall = dodoApiCalls.find(
      (c) =>
        c.url.endsWith('/sub_dodo_live_1/change-plan') &&
        c.body?.proration_billing_mode === 'prorated_immediately_keep_cycle'
    );
    assert.ok(seatChangeCall);
    assert.deepEqual(seatChangeCall.body?.addons, [{ addon_id: 'adn_dodo_seat_yr', quantity: 3 }]);

    // 5d. Dodo previewSubscriptionCredit parses negative line_items & changePlanCheckoutSession includes return_url
    const dodoUpgPreview = await dodoFlowSvc.previewCheckoutForTenant({
      tenantId: 'tenant_dodo_flow',
      input: { planCode: 'growth', billingInterval: 'annual', extraSeats: 0 },
    });
    assert.equal(dodoUpgPreview.creditSource, 'gateway_preview');
    assert.equal(dodoUpgPreview.unusedCreditCents, 133800); // 198000*0.5 + 34800*2*0.5 = 99000 + 34800
    const dodoUpgCheckout = await dodoFlowSvc.createCheckoutForTenant({
      tenantId: 'tenant_dodo_flow',
      userEmail: 'founder@staffing.io',
      userName: 'Founder',
      input: { kind: 'plan', planCode: 'growth', billingInterval: 'annual', extraSeats: 0 },
    });
    assert.equal(dodoUpgCheckout.checkoutUrl, 'https://test.checkout.dodopayments.com/pay_dodo_upg_1');
    const dodoUpgCall = dodoApiCalls.find((c) => c.body?.collect_via_payment_link === true);
    assert.equal(dodoUpgCall?.body?.cancel_older_payment_link, true);
    assert.equal(dodoUpgCall?.body?.return_url, 'https://app.squadpipe.com/billing');

    // Resumes same-plan pending payment link automatically if Dodo returns 409 PLAN_CHANGE_PAYMENT_IN_PROGRESS
    const resumedConflictCheckout = await dodoFlowSvc.createCheckoutForTenant({
      tenantId: 'tenant_dodo_flow',
      userEmail: 'founder@staffing.io',
      userName: 'Founder',
      input: { kind: 'plan', planCode: 'enterprise', billingInterval: 'annual', extraSeats: 0 },
    });
    assert.equal(
      resumedConflictCheckout.checkoutUrl,
      'https://test.checkout.dodopayments.com/pay_in_progress_1'
    );

    // Annual -> Monthly (even higher tier Growth Monthly) defers after annual term ends instead of checkout
    await assert.rejects(
      () =>
        dodoFlowSvc.previewCheckoutForTenant({
          tenantId: 'tenant_dodo_flow',
          input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
        }),
      (err: any) =>
        err?.statusCode === 400 &&
        String(err?.message || '').includes('Annual plan to a Monthly plan takes effect after your current annual term ends')
    );
    await dodoFlowSvc.scheduleDowngradeForTenant('tenant_dodo_flow', {
      planCode: 'growth',
      billingInterval: 'monthly',
      extraSeats: 0,
    });
    assert.ok(
      dodoApiCalls.some(
        (c) =>
          c.body?.effective_at === 'next_billing_date' &&
          c.body?.product_id === 'pdt_dodo_growth_mo'
      )
    );
    await dodoFlowSvc.cancelScheduledDowngradeForTenant('tenant_dodo_flow');

    // Monthly -> Annual (even Growth Monthly -> Starter Annual) goes through immediate checkout, NOT downgrade
    dbSubState.planId = 'plan_growth';
    dbSubState.plan = DEFAULT_SAAS_PLANS[2];
    dbSubState.billingInterval = 'monthly';
    dbSubState.purchasedExtraSeats = 0;
    const growthMonthlyToStarterAnnual = await dodoFlowSvc.createCheckoutForTenant({
      tenantId: 'tenant_dodo_flow',
      userEmail: 'founder@staffing.io',
      userName: 'Founder',
      input: { kind: 'plan', planCode: 'starter', billingInterval: 'annual', extraSeats: 0 },
    });
    assert.equal(
      growthMonthlyToStarterAnnual.checkoutUrl,
      'https://test.checkout.dodopayments.com/pay_dodo_upg_1'
    );
    assert.ok(
      dodoApiCalls.some(
        (c) =>
          c.body?.collect_via_payment_link === true &&
          c.body?.product_id === 'pdt_dodo_starter_yr'
      )
    );
    dbSubState.planId = 'plan_starter';
    dbSubState.plan = DEFAULT_SAAS_PLANS[1];
    dbSubState.billingInterval = 'annual';
    dbSubState.purchasedExtraSeats = 3;

    // Cancel -> Revoke Cancellation -> Plan-wise switch revokes pending cancellation
    await dodoFlowSvc.cancelSubscriptionForTenant('tenant_dodo_flow', { immediately: false });
    assert.equal(dbSubState.billingCancelAtPeriodEnd, true);
    const revokedRes = await dodoFlowSvc.revokeCancellationForTenant('tenant_dodo_flow');
    assert.equal(revokedRes.revoked, true);
    assert.equal(dbSubState.billingCancelAtPeriodEnd, false);

    // Cancel again, then switch plan via scheduleDowngrade (Starter -> Growth -> back to Starter Monthly) revokes cancel cleanly
    await dodoFlowSvc.cancelSubscriptionForTenant('tenant_dodo_flow', { immediately: false });
    assert.equal(dbSubState.billingCancelAtPeriodEnd, true);
    dbSubState.planId = 'plan_growth';
    dbSubState.plan = DEFAULT_SAAS_PLANS[2];
    dbSubState.billingInterval = 'monthly';
    await dodoFlowSvc.scheduleDowngradeForTenant('tenant_dodo_flow', {
      planCode: 'starter',
      billingInterval: 'monthly',
      extraSeats: 0,
    });
    assert.equal(dbSubState.billingCancelAtPeriodEnd, false);
    assert.equal(dbSubState.scheduledPlanCode, 'starter');
    await dodoFlowSvc.cancelScheduledDowngradeForTenant('tenant_dodo_flow');
    dbSubState.planId = 'plan_starter';
    dbSubState.plan = DEFAULT_SAAS_PLANS[1];
    dbSubState.billingInterval = 'annual';

    // 5e. Dodo scheduled downgrade uses effective_at=next_billing_date + full_immediately, and cancel uses DELETE /scheduled
    await dodoFlowSvc.scheduleDowngradeForTenant('tenant_dodo_flow', {
      planCode: 'starter',
      billingInterval: 'monthly',
      extraSeats: 0,
    });
    const dodoDowngradeCall = [...dodoApiCalls]
      .reverse()
      .find((c) => c.body?.effective_at === 'next_billing_date');
    assert.equal(dodoDowngradeCall?.body?.proration_billing_mode, 'full_immediately');
    assert.equal(dodoDowngradeCall?.body?.product_id, 'pdt_dodo_starter_mo');
    await dodoFlowSvc.cancelScheduledDowngradeForTenant('tenant_dodo_flow');
    assert.ok(
      dodoApiCalls.some(
        (c) =>
          c.method === 'DELETE' &&
          c.url === 'https://test.dodopayments.com/subscriptions/sub_dodo_live_1/change-plan/scheduled'
      )
    );

    // 5f. Dodo webhook events: paused -> unpaused -> past_due -> on_hold -> credit pack purchase & refund -> subscription refund
    const sendSignedDodoWebhook = async (eventId: string, type: string, data: Record<string, any>) => {
      const rawBody = JSON.stringify({ type, data });
      const ts = 1_796_000_000;
      const sig = crypto
        .createHmac('sha256', dodoSecretBytes)
        .update(`${eventId}.${ts}.${rawBody}`)
        .digest('base64');
      return dodoFlowSvc.handleWebhook({
        providerParam: 'dodopayments',
        rawBody,
        headers: {
          'webhook-id': eventId,
          'webhook-timestamp': String(ts),
          'webhook-signature': `v1,${sig}`,
        },
        nowSeconds: ts + 5,
      });
    };

    const pausedRes = await sendSignedDodoWebhook('msg_dodo_paused_1', 'subscription.paused', {
      subscription_id: 'sub_dodo_live_1',
      status: 'paused',
      metadata: { workspace_id: 'tenant_dodo_flow' },
    });
    assert.equal(pausedRes.action, 'pause_subscription');
    assert.equal(dbSubState.billingStatus, 'paused');

    // Guard check: paused subscriptions must not accrue free seats or create duplicate checkouts
    dbSubState.purchasedExtraSeats = 2;
    await assert.rejects(
      () => dodoFlowSvc.updateExtraSeatsForTenant('tenant_dodo_flow', 3),
      (err: any) => err?.code === 'SUBSCRIPTION_SUSPENDED' && err?.limitType === 'subscription_paused'
    );
    assert.equal(dbSubState.purchasedExtraSeats, 2);
    dbSubState.purchasedExtraSeats = 3;
    await assert.rejects(
      () =>
        dodoFlowSvc.createCheckoutForTenant({
          tenantId: 'tenant_dodo_flow',
          userEmail: 'founder@staffing.io',
          userName: 'Founder',
          input: { kind: 'plan', planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
        }),
      (err: any) => err?.code === 'SUBSCRIPTION_SUSPENDED' && err?.limitType === 'subscription_paused'
    );

    const unpausedRes = await sendSignedDodoWebhook('msg_dodo_unpaused_1', 'subscription.unpaused', {
      subscription_id: 'sub_dodo_live_1',
      status: 'active',
      product_id: 'pdt_dodo_starter_yr',
      addons: [{ addon_id: 'adn_dodo_seat_yr', quantity: 3 }],
      next_billing_date: futureCycleEnd.toISOString(),
      metadata: { workspace_id: 'tenant_dodo_flow' },
    });
    assert.equal(unpausedRes.action, 'sync_subscription');
    assert.equal(dbSubState.billingStatus, 'active');

    // Scheduled downgrade cleared via subscription.updated when Dodo explicitly reports scheduled_change: null
    dbSubState.scheduledPlanCode = 'starter';
    dbSubState.scheduledBillingInterval = 'monthly';
    dbSubState.scheduledExtraSeats = 0;
    dbSubState.scheduledChangeEffectiveAt = futureCycleEnd;
    const portalCancelScheduledRes = await sendSignedDodoWebhook(
      'msg_dodo_clear_sched_1',
      'subscription.updated',
      {
        subscription_id: 'sub_dodo_live_1',
        status: 'active',
        product_id: 'pdt_dodo_starter_yr',
        addons: [{ addon_id: 'adn_dodo_seat_yr', quantity: 3 }],
        scheduled_change: null,
        next_billing_date: futureCycleEnd.toISOString(),
        metadata: { workspace_id: 'tenant_dodo_flow' },
      }
    );
    assert.equal(portalCancelScheduledRes.action, 'sync_subscription');
    assert.equal(dbSubState.scheduledPlanCode, null);
    assert.equal(dbSubState.scheduledChangeEffectiveAt, null);

    const pastDueRes = await sendSignedDodoWebhook('msg_dodo_past_due_1', 'subscription.past_due', {
      subscription_id: 'sub_dodo_live_1',
      status: 'past_due',
      metadata: { workspace_id: 'tenant_dodo_flow' },
    });
    assert.equal(pastDueRes.action, 'past_due');
    assert.equal(dbSubState.billingStatus, 'past_due');

    const onHoldRes = await sendSignedDodoWebhook('msg_dodo_on_hold_1', 'subscription.on_hold', {
      subscription_id: 'sub_dodo_live_1',
      status: 'on_hold',
      metadata: { workspace_id: 'tenant_dodo_flow' },
    });
    assert.equal(onHoldRes.action, 'on_hold');
    assert.equal(dbSubState.billingStatus, 'on_hold');
    await assert.rejects(
      () => dodoFlowSvc.updateExtraSeatsForTenant('tenant_dodo_flow', 2),
      (err: any) => err?.code === 'SUBSCRIPTION_SUSPENDED' && err?.limitType === 'subscription_on_hold'
    );

    // Syncing credit pack purchase by payment_id + refunding unused credit pack via refund.succeeded
    purchaseLogs.length = 0;
    dbSubState.purchasedCreditsBalance = 0;
    dbSubState.purchasedCreditsTotal = 0;
    (prisma.aiCreditPurchase as any).findFirst = async ({ where }: any) => {
      if (Array.isArray(where?.OR)) {
        return (
          purchaseLogs.find((p) =>
            where.OR.some(
              (cond: any) =>
                (cond.paymentId && p.paymentId === cond.paymentId) ||
                (cond.referenceId && p.referenceId === cond.referenceId)
            )
          ) || null
        );
      }
      return null;
    };
    const packSync = await dodoFlowSvc.syncTransactionForTenant('tenant_dodo_flow', 'pay_dodo_pack_1');
    assert.equal(packSync.synced, true);
    assert.equal(packSync.creditsAdded, 1000);
    assert.equal(dbSubState.purchasedCreditsBalance, 1000);
    assert.equal(purchaseLogs[0].paymentId, 'pay_dodo_pack_1');
    assert.equal(purchaseLogs[0].creditsRemaining, 1000);

    const packRefundRes = await sendSignedDodoWebhook('msg_dodo_pack_refund_1', 'refund.succeeded', {
      refund_id: 'ref_pack_1',
      payment_id: 'pay_dodo_pack_1',
      is_partial: false,
      status: 'succeeded',
    });
    assert.equal(packRefundRes.action, 'refund_completed');
    assert.equal(dbSubState.purchasedCreditsBalance, 0);
    assert.equal(purchaseLogs[0].refundStatus, 'refunded');
    assert.equal(purchaseLogs[0].creditsRemaining, 0);

    // Refunding paid subscription ends paid workspace access immediately
    dbSubState.billingStatus = 'active';
    dbSubState.planId = 'plan_starter';
    const subRefundRes = await sendSignedDodoWebhook('msg_dodo_sub_refund_1', 'refund.succeeded', {
      refund_id: 'ref_sub_1',
      payment_id: 'pay_dodo_sub_1',
      is_partial: false,
      status: 'succeeded',
    });
    assert.equal(subRefundRes.action, 'refund_completed');
    assert.equal(dbSubState.planId, 'plan_free');
    assert.equal(dbSubState.billingStatus, 'canceled');
    assert.equal(dbSubState.billingSubscriptionId, null);
    assert.equal(dbSubState.billingInterval, null);
    assert.equal(dbSubState.billingCurrentPeriodEnd, null);

    // 6. Payment Security Hardening Tests (Replay, Stockpiled Discount, Paddle Refunds, Seat Fail-Closed, Config Fail-Closed)
    // 6a. Production config fails closed if PAYMENT_ENVIRONMENT is missing or left sandbox without override
    const prodMissingEnvCfg = resolvePaymentConfig({
      NODE_ENV: 'production',
      PAYMENT_PROVIDER: 'paddle',
      PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_secret',
      PADDLE_PRODUCTION_API_KEY: 'pdl_prod_secret',
    });
    assert.equal(prodMissingEnvCfg.configured, false);
    assert.equal(prodMissingEnvCfg.selfServeEnabled, false);

    const prodExplicitSandboxRejected = resolvePaymentConfig({
      NODE_ENV: 'production',
      PAYMENT_PROVIDER: 'paddle',
      PAYMENT_ENVIRONMENT: 'sandbox',
      PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_secret',
      PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_sdbx_starter_mo',
    });
    assert.equal(prodExplicitSandboxRejected.configured, false);
    assert.equal(prodExplicitSandboxRejected.selfServeEnabled, false);

    // 6b. Replay attack on completed subscription transaction after immediate cancellation is blocked
    const replaySubId = 'sub_pdl_replay_1';
    let replaySubStatus = 'active';
    const cancelledSubUrls: string[] = [];
    const patchedSeatPayloads: any[] = [];
    Object.assign(dbSubState, {
      id: 'sub_sec_row_1',
      tenantId: 'tenant_sec_1',
      planId: 'plan_free',
      purchasedExtraSeats: 0,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_sec_1',
      billingSubscriptionId: null,
      billingStatus: 'canceled',
      billingInterval: null,
      billingCancelAtPeriodEnd: false,
      billingCurrentPeriodEnd: null,
      plan: DEFAULT_SAAS_PLANS[0],
    });
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) =>
      where?.tenantId === 'tenant_sec_1' ? { ...dbSubState } : null;
    (prisma.tenantSubscription as any).findFirst = async ({ where }: any) => {
      if (where?.billingSubscriptionId && dbSubState.billingSubscriptionId === where.billingSubscriptionId) {
        return { ...dbSubState };
      }
      if (where?.billingCustomerId && dbSubState.billingCustomerId === where.billingCustomerId) {
        return { ...dbSubState };
      }
      return null;
    };
    const secFutureEnd = new Date(Date.now() + 25 * 24 * 60 * 60 * 1000).toISOString();
    const secPastEnd = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    const secPaddleSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_sec',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
        PADDLE_SANDBOX_PRICE_CREDITS_1000: 'pri_credits_1k',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_sec_plan_1') {
          return jsonResponse({
            data: {
              id: 'txn_sec_plan_1',
              status: 'completed',
              customer_id: 'ctm_sec_1',
              subscription_id: replaySubId,
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'plan',
                planCode: 'starter',
                billingInterval: 'monthly',
                extraSeats: '0',
              },
              items: [{ price: { id: 'pri_starter_mo' }, quantity: 1 }],
              billing_period: { ends_at: secFutureEnd },
            },
          });
        }
        if (url === `https://sandbox-api.paddle.com/subscriptions/${replaySubId}`) {
          return jsonResponse({ data: { id: replaySubId, status: replaySubStatus } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_sec_expired_1') {
          return jsonResponse({
            data: {
              id: 'txn_sec_expired_1',
              status: 'completed',
              customer_id: 'ctm_sec_1',
              subscription_id: 'sub_pdl_exp_1',
              custom_data: { tenantId: 'tenant_sec_1', planCode: 'growth', billingInterval: 'monthly' },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
              billing_period: { ends_at: secPastEnd },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_pdl_exp_1') {
          return jsonResponse({ data: { id: 'sub_pdl_exp_1', status: 'active' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_stockpile_1') {
          return jsonResponse({
            data: {
              id: 'txn_stockpile_1',
              status: 'completed',
              customer_id: 'ctm_sec_1',
              subscription_id: 'sub_growth_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                planCode: 'growth',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_sec_active_src',
                balanceAdjustmentCents: '19000',
                upgradeQuotedAt: String(Date.now()),
              },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
              billing_period: { ends_at: secFutureEnd },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_growth_1') {
          return jsonResponse({ data: { id: 'sub_growth_1', status: 'active' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_stockpile_2') {
          return jsonResponse({
            data: {
              id: 'txn_stockpile_2',
              status: 'completed',
              customer_id: 'ctm_sec_1',
              subscription_id: 'sub_growth_2',
              custom_data: {
                tenantId: 'tenant_sec_1',
                planCode: 'growth',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_sec_active_src',
                balanceAdjustmentCents: '19000',
                upgradeQuotedAt: String(Date.now()),
              },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
              billing_period: { ends_at: secFutureEnd },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_growth_2') {
          return jsonResponse({ data: { id: 'sub_growth_2', status: 'active' } });
        }
        if (url.endsWith('/cancel') && method === 'POST') {
          cancelledSubUrls.push(url);
          return jsonResponse({ data: { status: 'canceled' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_sec_addon_1') {
          return jsonResponse({
            data: {
              id: 'txn_sec_addon_1',
              status: 'completed',
              customer_id: 'ctm_sec_1',
              subscription_id: null,
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'extra_seats_addon',
                subscriptionId: 'sub_growth_1',
                planCode: 'growth',
                billingInterval: 'monthly',
                targetExtraSeats: '3',
                addedSeats: '2',
                planExternalId: 'pri_growth_mo',
                extraSeatExternalId: 'pri_seat_mo',
              },
              items: [],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_sec_cred_1') {
          return jsonResponse({
            data: {
              id: 'txn_sec_cred_1',
              status: 'completed',
              customer_id: 'ctm_sec_1',
              custom_data: { tenantId: 'tenant_sec_1', itemKind: 'credits', packCode: 'credits_1000' },
              items: [{ price: { id: 'pri_credits_1k' }, quantity: 1 }],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_growth_1' && method === 'PATCH') {
          patchedSeatPayloads.push(JSON.parse(String(init?.body || '{}')));
          return jsonResponse({ data: { id: 'sub_growth_1', status: 'active' } });
        }
        throw new Error(`Unexpected security test URL: ${method} ${url}`);
      },
    });

    const firstPlanSync = await secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_sec_plan_1');
    assert.equal(firstPlanSync.synced, true);
    assert.equal(firstPlanSync.alreadyApplied, false);
    assert.equal(dbSubState.planId, 'plan_starter');

    // Simulate immediate local cancellation, then attacker replays txn_sec_plan_1
    Object.assign(dbSubState, {
      planId: 'plan_free',
      plan: DEFAULT_SAAS_PLANS[0],
      billingStatus: 'canceled',
      billingSubscriptionId: null,
    });
    const replayBlockedRes = await secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_sec_plan_1');
    assert.equal(replayBlockedRes.alreadyApplied, true);
    assert.equal(dbSubState.planId, 'plan_free');
    assert.equal(dbSubState.billingStatus, 'canceled');

    // Syncing transaction whose subscription on Paddle is canceled or period already expired fails closed
    replaySubStatus = 'canceled';
    const cancelledRemoteSync = await secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_sec_plan_1');
    assert.equal(cancelledRemoteSync.synced, false);
    assert.equal(cancelledRemoteSync.cancelled, true);

    await assert.rejects(
      () => secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_sec_expired_1'),
      (err: any) => err?.statusCode === 400
    );

    // 6c. Stockpiled upgrade discount transaction cannot consume same source subscription credit twice
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingStatus: 'active',
      billingSubscriptionId: 'sub_sec_active_src',
      billingCurrentPeriodEnd: new Date(secFutureEnd),
      purchasedExtraSeats: 0,
    });
    const firstUpg = await secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_stockpile_1');
    assert.equal(firstUpg.synced, true);
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_growth_1');

    await assert.rejects(
      () => secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_stockpile_2'),
      (err: any) => err?.statusCode === 409
    );
    assert.equal(dbSubState.billingSubscriptionId, 'sub_growth_1');
    assert.ok(cancelledSubUrls.some((u) => u.endsWith('/sub_growth_2/cancel')));

    // 6d. Fail-closed updateExtraSeatsForTenant without an active matching gateway subscription
    Object.assign(dbSubState, { billingProvider: 'dodopayments' });
    await assert.rejects(
      () => secPaddleSvc.updateExtraSeatsForTenant('tenant_sec_1', 2),
      (err: any) => err?.statusCode === 403
    );
    Object.assign(dbSubState, { billingProvider: 'paddle' });

    // 6e. Paddle adjustment.created refund reverts add-on extra seats cleanly AND claws back credit packs
    Object.assign(dbSubState, { purchasedExtraSeats: 1 });
    await secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_sec_addon_1');
    assert.equal(dbSubState.purchasedExtraSeats, 3);

    const signPaddle = (raw: string, ts = 1_796_100_000) => ({
      ts,
      sig: `ts=${ts};h1=${crypto.createHmac('sha256', paddleSecret).update(`${ts}:${raw}`).digest('hex')}`,
    });

    const seatRefundRaw = JSON.stringify({
      event_id: 'evt_pdl_adj_seat_1',
      event_type: 'adjustment.created',
      data: {
        id: 'adj_seat_1',
        action: 'refund',
        status: 'approved',
        type: 'partial',
        transaction_id: 'txn_sec_addon_1',
        subscription_id: 'sub_growth_1',
        customer_id: 'ctm_sec_1',
      },
    });
    const seatAdj = signPaddle(seatRefundRaw);
    const seatRefundOutcome = await secPaddleSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: seatRefundRaw,
      headers: { 'paddle-signature': seatAdj.sig },
      nowSeconds: seatAdj.ts + 5,
    });
    assert.equal(seatRefundOutcome.action, 'refund_completed');
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.purchasedExtraSeats, 1);

    purchaseLogs.length = 0;
    dbSubState.purchasedCreditsBalance = 0;
    await secPaddleSvc.syncTransactionForTenant('tenant_sec_1', 'txn_sec_cred_1');
    assert.equal(dbSubState.purchasedCreditsBalance, 1000);
    const chargebackRaw = JSON.stringify({
      event_id: 'evt_pdl_adj_cb_1',
      event_type: 'adjustment.created',
      data: {
        id: 'adj_cb_1',
        action: 'chargeback',
        status: 'pending_approval',
        type: 'full',
        transaction_id: 'txn_sec_cred_1',
        customer_id: 'ctm_sec_1',
      },
    });
    const cbSig = signPaddle(chargebackRaw);
    const cbOutcome = await secPaddleSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: chargebackRaw,
      headers: { 'paddle-signature': cbSig.sig },
      nowSeconds: cbSig.ts + 5,
    });
    assert.equal(cbOutcome.action, 'refund_completed');
    assert.equal(dbSubState.purchasedCreditsBalance, 0);
    assert.equal(purchaseLogs[0].refundStatus, 'refunded');

    // 6f. Active provider mismatch rejects rogue Dodo webhook when active server uses Paddle
    const wrongProv = signPaddle(chargebackRaw);
    await assert.rejects(
      () =>
        secPaddleSvc.handleWebhook({
          providerParam: 'dodopayments',
          rawBody: chargebackRaw,
          headers: { 'paddle-signature': wrongProv.sig },
          nowSeconds: wrongProv.ts + 5,
        }),
      (err: any) => err?.statusCode === 403
    );

    // 6g. Dodo dispute.opened holds active subscription and Dodo sync rejects cancelled subscription
    let dodoSubStatusSec = 'cancelled';
    const dodoSecSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'dodopayments',
        PAYMENT_ENVIRONMENT: 'sandbox',
        DODO_SANDBOX_API_KEY: 'dodo_sdbx_sec',
        DODO_SANDBOX_WEBHOOK_SECRET: dodoWhsec,
        DODO_SANDBOX_PRODUCT_STARTER_MONTHLY: 'pdt_dodo_starter_mo',
        DODO_SANDBOX_PRODUCT_CREDITS_1000: 'pdt_dodo_cred_1k',
      }),
      fetchImpl: async (url) => {
        if (url === 'https://test.dodopayments.com/payments/pay_dodo_cancelled_sub') {
          return jsonResponse({
            payment_id: 'pay_dodo_cancelled_sub',
            status: 'succeeded',
            subscription_id: 'sub_dodo_cancelled_sec',
            product_cart: [{ product_id: 'pdt_dodo_starter_mo', quantity: 1 }],
            customer: { customer_id: 'cus_dodo_sec_1' },
            metadata: { workspace_id: 'tenant_sec_1', planCode: 'starter', billingInterval: 'monthly' },
          });
        }
        if (url === 'https://test.dodopayments.com/subscriptions/sub_dodo_cancelled_sec') {
          return jsonResponse({
            subscription_id: 'sub_dodo_cancelled_sec',
            status: dodoSubStatusSec,
            product_id: 'pdt_dodo_starter_mo',
            customer: { customer_id: 'cus_dodo_sec_1' },
            metadata: { workspace_id: 'tenant_sec_1' },
          });
        }
        throw new Error(`Unexpected Dodo security URL: ${url}`);
      },
    });

    Object.assign(dbSubState, {
      planId: 'plan_free',
      plan: DEFAULT_SAAS_PLANS[0],
      billingProvider: 'dodopayments',
      billingStatus: 'canceled',
      billingCustomerId: 'cus_dodo_sec_1',
      billingSubscriptionId: null,
    });
    const dodoCancelledSync = await dodoSecSvc.syncTransactionForTenant(
      'tenant_sec_1',
      'pay_dodo_cancelled_sub'
    );
    assert.equal(dodoCancelledSync.synced, false);
    assert.equal(dodoCancelledSync.cancelled, true);
    assert.equal(dbSubState.planId, 'plan_free');

    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingStatus: 'active',
      billingSubscriptionId: 'sub_dodo_live_sec',
    });
    const disputeBody = JSON.stringify({
      type: 'dispute.opened',
      data: {
        dispute_id: 'dsp_sec_1',
        payment_id: 'pay_dodo_sub_dsp',
        subscription_id: 'sub_dodo_live_sec',
        customer: { customer_id: 'cus_dodo_sec_1' },
        metadata: { workspace_id: 'tenant_sec_1' },
      },
    });
    const dspId = 'msg_dodo_dispute_open_1';
    const dspTs = 1_796_200_000;
    const dspSig = crypto
      .createHmac('sha256', dodoSecretBytes)
      .update(`${dspId}.${dspTs}.${disputeBody}`)
      .digest('base64');
    const disputeRes = await dodoSecSvc.handleWebhook({
      providerParam: 'dodopayments',
      rawBody: disputeBody,
      headers: {
        'webhook-id': dspId,
        'webhook-timestamp': String(dspTs),
        'webhook-signature': `v1,${dspSig}`,
      },
      nowSeconds: dspTs + 5,
    });
    assert.equal(disputeRes.action, 'on_hold');
    assert.equal(dbSubState.billingStatus, 'on_hold');

    // 6h. Free trial cannot add extra seats, while paid plans allow unlimited extra seats
    const unlimitedSeatCalls: Array<{ url: string; body: any }> = [];
    const unlimitedSeatsSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'dodopayments',
        PAYMENT_ENVIRONMENT: 'sandbox',
        DODO_SANDBOX_API_KEY: 'dodo_sdbx_unlim',
        DODO_SANDBOX_PRODUCT_STARTER_MONTHLY: 'pdt_dodo_starter_mo',
        DODO_SANDBOX_PRODUCT_ENTERPRISE_MONTHLY: 'pdt_dodo_enterprise_mo',
        DODO_SANDBOX_ADDON_EXTRA_SEAT_MONTHLY: 'adn_dodo_seat_mo',
      }),
      fetchImpl: async (url, init) => {
        const parsedBody = init?.body ? JSON.parse(String(init.body)) : undefined;
        unlimitedSeatCalls.push({ url, body: parsedBody });
        if (url === 'https://test.dodopayments.com/checkouts') {
          return jsonResponse({
            session_id: 'cks_unlim_25',
            checkout_url: 'https://test.checkout.dodopayments.com/cks_unlim_25',
          });
        }
        if (url === 'https://test.dodopayments.com/subscriptions/sub_dodo_unlim_1/change-plan/preview') {
          return jsonResponse({
            immediate_charge: {
              summary: { total_amount: 122500, tax: 0, currency: 'USD' },
              line_items: [],
            },
          });
        }
        if (url === 'https://test.dodopayments.com/subscriptions/sub_dodo_unlim_1/change-plan') {
          return jsonResponse({ subscription_id: 'sub_dodo_unlim_1', status: 'active' });
        }
        throw new Error(`Unexpected unlimited-seats Dodo URL: ${url}`);
      },
    });

    Object.assign(dbSubState, {
      planId: 'plan_free',
      plan: DEFAULT_SAAS_PLANS[0],
      billingStatus: 'trialing',
      billingSubscriptionId: null,
      purchasedExtraSeats: 0,
      billingCurrentPeriodEnd: futureCycleEnd,
    });
    await assert.rejects(
      () => unlimitedSeatsSvc.previewExtraSeatAddOnForTenant('tenant_sec_1', 1),
      (err: any) => err?.statusCode === 403 && err?.code === 'PLAN_FEATURE_LOCKED'
    );
    await assert.rejects(
      () => unlimitedSeatsSvc.updateExtraSeatsForTenant('tenant_sec_1', 1),
      (err: any) => err?.statusCode === 403 && err?.code === 'PLAN_FEATURE_LOCKED'
    );

    await unlimitedSeatsSvc.createCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      userEmail: 'founder@agency.com',
      userName: 'Founder',
      input: { kind: 'plan', planCode: 'starter', billingInterval: 'monthly', extraSeats: 25 },
    });
    assert.deepEqual(unlimitedSeatCalls[0]?.body?.product_cart?.[0]?.addons, [
      { addon_id: 'adn_dodo_seat_mo', quantity: 25 },
    ]);

    Object.assign(dbSubState, {
      planId: 'plan_enterprise',
      plan: DEFAULT_SAAS_PLANS[3],
      billingProvider: 'dodopayments',
      billingStatus: 'active',
      billingInterval: 'monthly',
      billingSubscriptionId: 'sub_dodo_unlim_1',
      purchasedExtraSeats: 0,
      billingCurrentPeriodEnd: futureCycleEnd,
    });
    const unlimPreview = await unlimitedSeatsSvc.previewExtraSeatAddOnForTenant('tenant_sec_1', 35);
    assert.equal(unlimPreview.targetExtraSeats, 35);
    assert.equal(unlimPreview.addedSeats, 35);

    const unlimAddRes = await unlimitedSeatsSvc.updateExtraSeatsForTenant('tenant_sec_1', 35);
    assert.equal(unlimAddRes.purchasedExtraSeats, 35);
    assert.equal(unlimAddRes.effectiveSeatsAllowed, 65);

    dbSubState.purchasedExtraSeats = 35;
    const unlimDowngradeRes = await unlimitedSeatsSvc.scheduleDowngradeForTenant('tenant_sec_1', {
      planCode: 'starter',
      billingInterval: 'monthly',
      extraSeats: 12,
    });
    assert.equal(unlimDowngradeRes.targetPlanCode, 'starter');
    assert.equal(unlimDowngradeRes.targetExtraSeats, 12);

    // 6i. Checkout context lookup returns server-verified summary & blocks cross-tenant access
    const ctxSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_ctx',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
      }),
      fetchImpl: async (url) => {
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_ctx_upg_1') {
          return jsonResponse({
            data: {
              id: 'txn_ctx_upg_1',
              status: 'ready',
              customer_id: 'ctm_sec_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                catalogKey: 'growth_monthly',
                planCode: 'growth',
                billingInterval: 'monthly',
                extraSeats: '0',
                balanceAdjustmentCents: '19900',
                prevPlanName: 'Starter',
                replaceSubscriptionId: 'sub_pdl_prev',
              },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_ctx_addon_1') {
          return jsonResponse({
            data: {
              id: 'txn_ctx_addon_1',
              status: 'ready',
              customer_id: 'ctm_sec_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'extra_seats_addon',
                planCode: 'growth',
                billingInterval: 'monthly',
                addedSeats: '2',
                rawCents: '7000',
                discountAmountCents: '7000',
                discountPercent: '100',
                discountCode: 'FREE100',
              },
              items: [],
            },
          });
        }
        throw new Error(`Unexpected checkout context URL: ${url}`);
      },
    });

    const upgCtx = await ctxSvc.getCheckoutContextForTenant('tenant_sec_1', 'txn_ctx_upg_1');
    assert.equal(upgCtx.catalog, 'growth_monthly');
    assert.equal(upgCtx.balanceCreditCents, 19900);
    assert.equal(upgCtx.prevPlan, 'Starter');
    assert.equal(upgCtx.lockUpgradeCreditDiscount, true);

    const addonCtx = await ctxSvc.getCheckoutContextForTenant('tenant_sec_1', 'txn_ctx_addon_1');
    assert.equal(addonCtx.catalog, 'extra_seats');
    assert.equal(addonCtx.planParam, 'growth_monthly');
    assert.equal(addonCtx.extraSeats, 2);
    assert.equal(addonCtx.rawCents, 7000);
    assert.equal(addonCtx.discountAmountCents, 7000);
    assert.equal(addonCtx.discountPercent, 100);
    assert.equal(addonCtx.discountCode, 'FREE100');
    assert.equal(addonCtx.lockUpgradeCreditDiscount, false);

    await assert.rejects(
      () => ctxSvc.getCheckoutContextForTenant('tenant_attacker', 'txn_ctx_upg_1'),
      (err: any) => err?.statusCode === 403
    );

    // 6j. Returning Paddle customers keep customer_id but do not reuse old payment address_id (user enters country & PIN/ZIP on checkout)
    let addrTxnPayload: any = null;
    let addressesEndpointCalled = false;
    const savedAddrSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_addr',
        PADDLE_SANDBOX_PRICE_ENTERPRISE_MONTHLY: 'pri_ent_mo',
        PADDLE_SANDBOX_PRICE_CREDITS_1000: 'pri_credits_1k',
      }),
      fetchImpl: async (url, init) => {
        if (url.includes('/addresses')) {
          addressesEndpointCalled = true;
          return jsonResponse({ data: [{ id: 'add_01saved_in', country_code: 'US', postal_code: '35037' }] });
        }
        if (url === 'https://sandbox-api.paddle.com/customers/ctm_sec_1/auth-token') {
          return jsonResponse({ data: { customer_auth_token: 'cus_tok_addr_1' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions') {
          addrTxnPayload = JSON.parse(String(init?.body || '{}'));
          return jsonResponse({
            data: { id: 'txn_addr_fresh', checkout: { url: 'https://checkout.paddle.com/txn_addr_fresh' } },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_addr_prev/preview') {
          return jsonResponse({
            data: { update_summary: { credit: { amount: '19900', currency_code: 'USD' } } },
          });
        }
        throw new Error(`Unexpected checkout URL: ${url}`);
      },
    });
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_sec_1',
      billingSubscriptionId: 'sub_addr_prev',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      billingCurrentPeriodEnd: futureCycleEnd,
    });
    const addrCheckoutRes = await savedAddrSvc.createCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      userEmail: 'founder@agency.com',
      userName: 'Founder',
      input: { kind: 'credits', packCode: 'credits_1000' },
    });
    assert.equal(addressesEndpointCalled, false);
    assert.equal(addrTxnPayload?.customer_id, 'ctm_sec_1');
    assert.equal(addrTxnPayload?.address_id, undefined);
    assert.equal(addrCheckoutRes.customerAuthToken, 'cus_tok_addr_1');

    // 6k. Failed or incomplete upgrade payment MUST NEVER cancel current subscription;
    //     only after new subscription is confirmed active should the previous subscription be canceled.
    const upgSafetyCancelledUrls: string[] = [];
    const upgradeEmailNotices: UpgradeConfirmationNotice[] = [];
    let txnMissingSubReturnedSubId: string | null = null;
    const upgSafetySvc = new PaymentGatewayService({
      sendUpgradeConfirmationEmail: (notice) => {
        upgradeEmailNotices.push(notice);
      },
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_safety',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_ENTERPRISE_MONTHLY: 'pri_ent_mo',
        PADDLE_SANDBOX_PRICE_CREDITS_1000: 'pri_credits_1k',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_upg_failed_1') {
          return jsonResponse({
            data: {
              id: 'txn_upg_failed_1',
              status: 'past_due',
              customer_id: 'ctm_sec_1',
              subscription_id: 'sub_ent_failed_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'plan',
                planCode: 'enterprise',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_current_keep_1',
                balanceAdjustmentCents: '19900',
              },
              items: [{ price: { id: 'pri_ent_mo' }, quantity: 1 }],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_upg_paid_nosub') {
          return jsonResponse({
            data: {
              id: 'txn_upg_paid_nosub',
              status: 'paid',
              customer_id: 'ctm_sec_1',
              subscription_id: txnMissingSubReturnedSubId,
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'plan',
                planCode: 'enterprise',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_current_keep_1',
                balanceAdjustmentCents: '19900',
                upgradeQuotedAt: String(Date.now()),
              },
              items: [{ price: { id: 'pri_ent_mo' }, quantity: 1 }],
              billing_period: { ends_at: secFutureEnd },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_ent_activated_1') {
          return jsonResponse({ data: { id: 'sub_ent_activated_1', status: 'active' } });
        }
        if (url.endsWith('/cancel') && method === 'POST') {
          upgSafetyCancelledUrls.push(url);
          return jsonResponse({ data: { status: 'canceled' } });
        }
        throw new Error(`Unexpected upgrade-safety URL: ${method} ${url}`);
      },
    });

    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_sec_1',
      billingSubscriptionId: 'sub_current_keep_1',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      billingCurrentPeriodEnd: futureCycleEnd,
    });

    // (i) Failed upgrade sync + past_due/canceled webhook on failed sub leaves current plan active
    const failedSyncRes = await upgSafetySvc.syncTransactionForTenant('tenant_sec_1', 'txn_upg_failed_1');
    assert.equal(failedSyncRes.synced, false);
    assert.equal(dbSubState.planId, 'plan_starter');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_current_keep_1');
    assert.equal(upgSafetyCancelledUrls.length, 0);

    const failedCancelBody = JSON.stringify({
      event_id: 'evt_failed_upg_sub_cancel',
      event_type: 'subscription.canceled',
      data: {
        id: 'sub_ent_failed_1',
        customer_id: 'ctm_sec_1',
        status: 'canceled',
        custom_data: {
          tenantId: 'tenant_sec_1',
          replaceSubscriptionId: 'sub_current_keep_1',
        },
      },
    });
    const failedCancelSig = signPaddle(failedCancelBody, 1_700_002_000);
    const failedCancelWebhookRes = await upgSafetySvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: failedCancelBody,
      headers: { 'paddle-signature': failedCancelSig.sig },
      nowSeconds: failedCancelSig.ts + 2,
    });
    assert.equal(failedCancelWebhookRes.action, 'ignore');
    assert.equal(dbSubState.planId, 'plan_starter');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_current_keep_1');

    // (ii) Transaction status 'paid' with subscription_id=null MUST NOT cancel old sub or wipe DB
    const processingSync = await upgSafetySvc.syncTransactionForTenant('tenant_sec_1', 'txn_upg_paid_nosub');
    assert.equal(processingSync.synced, false);
    assert.equal(processingSync.status, 'processing');
    assert.equal(dbSubState.planId, 'plan_starter');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_current_keep_1');
    assert.equal(upgSafetyCancelledUrls.length, 0);

    // (iii) Once new subscription is active, transaction sync upgrades plan and cancels old sub;
    //       follow-up subscription.activated for SAME new sub must succeed without self-cancelling!
    txnMissingSubReturnedSubId = 'sub_ent_activated_1';
    const completedUpgradeSync = await upgSafetySvc.syncTransactionForTenant(
      'tenant_sec_1',
      'txn_upg_paid_nosub'
    );
    assert.equal(completedUpgradeSync.synced, true);
    assert.equal(dbSubState.planId, 'plan_enterprise');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_ent_activated_1');
    assert.equal(upgSafetyCancelledUrls.length, 1);
    assert.ok(upgSafetyCancelledUrls[0].endsWith('/sub_current_keep_1/cancel'));

    const oldReplacedCancelBody = JSON.stringify({
      event_id: 'evt_old_replaced_cancel_1',
      event_type: 'subscription.canceled',
      data: {
        id: 'sub_current_keep_1',
        customer_id: 'ctm_sec_1',
        status: 'canceled',
        custom_data: { tenantId: 'tenant_sec_1' },
      },
    });
    const oldReplacedSig = signPaddle(oldReplacedCancelBody, 1_700_002_000);
    const oldCancelRes = await upgSafetySvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: oldReplacedCancelBody,
      headers: { 'paddle-signature': oldReplacedSig.sig },
      nowSeconds: oldReplacedSig.ts + 2,
    });
    assert.equal(oldCancelRes.action, 'ignore');
    assert.equal(dbSubState.planId, 'plan_enterprise');
    assert.equal(dbSubState.billingStatus, 'active');

    // Follow-up subscription.activated webhook for same winning sub MUST NOT hit P2002 self-cancel
    const followUpSubActivatedBody = JSON.stringify({
      event_id: 'evt_new_sub_activated_followup',
      event_type: 'subscription.activated',
      data: {
        id: 'sub_ent_activated_1',
        customer_id: 'ctm_sec_1',
        status: 'active',
        custom_data: {
          tenantId: 'tenant_sec_1',
          itemKind: 'plan',
          planCode: 'enterprise',
          billingInterval: 'monthly',
          replaceSubscriptionId: 'sub_current_keep_1',
          balanceAdjustmentCents: '19900',
          upgradeQuotedAt: String(Date.now()),
        },
        items: [{ price: { id: 'pri_ent_mo' }, quantity: 1 }],
        current_billing_period: { ends_at: secFutureEnd },
      },
    });
    const followUpSig = signPaddle(followUpSubActivatedBody, 1_700_002_000);
    await upgSafetySvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: followUpSubActivatedBody,
      headers: { 'paddle-signature': followUpSig.sig },
      nowSeconds: followUpSig.ts + 2,
    });
    assert.equal(dbSubState.planId, 'plan_enterprise');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_ent_activated_1');
    assert.equal(
      upgSafetyCancelledUrls.some((u) => u.endsWith('/sub_ent_activated_1/cancel')),
      false
    );
    assert.equal(upgSafetyCancelledUrls.length, 1);
    assert.equal(upgradeEmailNotices.length, 1);
    assert.equal(upgradeEmailNotices[0].previousPlanLabel, 'Starter');
    assert.equal(upgradeEmailNotices[0].newPlanLabel, 'Enterprise');
    assert.equal(upgradeEmailNotices[0].previousSubscriptionId, 'sub_current_keep_1');
    assert.equal(upgradeEmailNotices[0].newSubscriptionId, 'sub_ent_activated_1');

    const renderedUpgradeMail = renderUpgradeConfirmationEmail({
      brandName: 'Acme Staffing',
      recipientName: 'Nakul Das',
      newPlanLabel: upgradeEmailNotices[0].newPlanLabel,
      previousPlanLabel: upgradeEmailNotices[0].previousPlanLabel,
      billingInterval: upgradeEmailNotices[0].billingInterval,
      billingUrl: 'https://app.squadpipe.com/billing',
    });
    assert.ok(renderedUpgradeMail.subject.includes('Enterprise'));
    assert.ok(renderedUpgradeMail.html.includes('Starter'));
    assert.ok(renderedUpgradeMail.html.includes('ignore it'));

    // (iv) Failed gateway checkout on a Custom/Manual plan (no billingSubscriptionId) must NEVER cancel it
    Object.assign(dbSubState, {
      planId: 'plan_custom',
      plan: { id: 'plan_custom', code: 'custom', name: 'Custom' },
      billingProvider: 'custom',
      billingSubscriptionId: null,
      billingStatus: 'active',
    });
    const customFailedCancelBody = JSON.stringify({
      event_id: 'evt_custom_failed_sub_cancel',
      event_type: 'subscription.canceled',
      data: {
        id: 'sub_custom_failed_attempt',
        customer_id: 'ctm_sec_1',
        status: 'canceled',
        custom_data: { tenantId: 'tenant_sec_1' },
      },
    });
    const customSig = signPaddle(customFailedCancelBody, 1_700_002_000);
    const customFailedRes = await upgSafetySvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: customFailedCancelBody,
      headers: { 'paddle-signature': customSig.sig },
      nowSeconds: customSig.ts + 2,
    });
    assert.equal(customFailedRes.action, 'ignore');
    assert.equal(dbSubState.planId, 'plan_custom');
    assert.equal(dbSubState.billingStatus, 'active');

    // 6l. Paginated invoice listing returns all pages of billing history & PDF download enforces tenant ownership
    const invSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_inv',
      }),
      fetchImpl: async (url) => {
        if (
          url ===
          'https://sandbox-api.paddle.com/transactions?customer_id=ctm_inv_1&per_page=100&order_by=created_at[DESC]'
        ) {
          return jsonResponse({
            data: [
              {
                id: 'txn_inv_page1_completed',
                status: 'completed',
                invoice_number: 'INV-1002',
                currency_code: 'USD',
                billed_at: '2026-12-05T12:00:00.000Z',
                created_at: '2026-12-05T11:59:00.000Z',
                details: { totals: { subtotal: '39900', tax: '7182', grand_total: '47082', discount: '0' } },
                custom_data: { planCode: 'growth', billingInterval: 'monthly' },
                items: [],
              },
              {
                id: 'txn_inv_draft_skip',
                status: 'draft',
                created_at: '2026-12-05T13:00:00.000Z',
                items: [],
              },
            ],
            meta: {
              pagination: {
                has_more: true,
                next: 'https://sandbox-api.paddle.com/transactions?customer_id=ctm_inv_1&after=txn_inv_page1_completed',
              },
            },
          });
        }
        if (
          url ===
          'https://sandbox-api.paddle.com/transactions?customer_id=ctm_inv_1&after=txn_inv_page1_completed'
        ) {
          return jsonResponse({
            data: [
              {
                id: 'txn_inv_page2_pastdue',
                status: 'past_due',
                currency_code: 'USD',
                created_at: '2026-11-20T10:00:00.000Z',
                details: { totals: { grand_total: '19900', tax: '0', discount: '0' } },
                custom_data: { planCode: 'starter', billingInterval: 'monthly' },
                payments: [{ status: 'error' }],
                items: [],
              },
            ],
            meta: { pagination: { has_more: false, next: null } },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_inv_page1_completed') {
          return jsonResponse({
            data: {
              id: 'txn_inv_page1_completed',
              customer_id: 'ctm_inv_1',
              custom_data: { tenantId: 'tenant_sec_1' },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_inv_page1_completed/invoice?disposition=attachment') {
          return jsonResponse({ data: { url: 'https://billing.paddle.com/invoice/pdf/txn_inv_page1_completed' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_inv_other_tenant') {
          return jsonResponse({
            data: {
              id: 'txn_inv_other_tenant',
              customer_id: 'ctm_attacker',
              custom_data: { tenantId: 'tenant_other' },
            },
          });
        }
        throw new Error(`Unexpected invoice URL: ${url}`);
      },
    });
    Object.assign(dbSubState, {
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_inv_1',
      billingSubscriptionId: 'sub_inv_1',
    });
    const invList = await invSvc.listInvoicesForTenant('tenant_sec_1');
    assert.equal(invList.invoices.length, 2);
    assert.equal(invList.invoices[0].id, 'txn_inv_page1_completed');
    assert.equal(invList.invoices[0].invoiceNumber, 'INV-1002');
    assert.equal(invList.invoices[0].amountCents, 47082);
    assert.equal(invList.invoices[0].taxCents, 7182);
    assert.equal(invList.invoices[0].downloadable, true);
    assert.equal(invList.invoices[1].id, 'txn_inv_page2_pastdue');
    assert.equal(invList.invoices[1].status, 'past_due');
    assert.equal(invList.invoices[1].downloadable, false);

    const dlRes = await invSvc.downloadInvoiceForTenant('tenant_sec_1', 'txn_inv_page1_completed');
    assert.equal(dlRes.kind, 'url');
    assert.ok(dlRes.url?.includes('txn_inv_page1_completed'));

    await assert.rejects(
      () => invSvc.downloadInvoiceForTenant('tenant_sec_1', 'txn_inv_other_tenant'),
      (err: any) => err?.statusCode === 403
    );

    // 6m. Regression: Starter -> Growth concurrent webhook + sync-transaction race under strict PostgreSQL
    //     advisory-lock serialization and 25P02 transaction-abort semantics must NEVER self-cancel sub_growth_new.
    seenEvents.clear();
    Object.assign(dbSubState, {
      id: 'sub_pg_race_row_1',
      tenantId: 'tenant_sec_1',
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'starter') || DEFAULT_SAAS_PLANS[1],
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_pg_race_1',
      billingSubscriptionId: 'sub_starter_pg_old',
      billingStatus: 'active',
      billingInterval: 'monthly',
      billingCancelAtPeriodEnd: false,
      billingCurrentPeriodEnd: futureCycleEnd,
      purchasedExtraSeats: 0,
    });

    const pgRaceCancelledUrls: string[] = [];
    const pgRaceEmails: UpgradeConfirmationNotice[] = [];
    let p2002InsideApplyCount = 0;
    let aborted25P02Count = 0;
    let lockAcquiredBeforeSubReadCount = 0;
    let advisoryQueue: Promise<void> = Promise.resolve();

    (prisma as any).$transaction = async (fn: (tx: any) => Promise<any>) => {
      let releaseLock: () => void = () => {};
      let hasAdvisoryLock = false;
      let outerEventCreated = false;
      let txAborted = false;
      const pendingEvents = new Map<string, any>();
      const pendingSubPatch: Record<string, any> = {};

      const assertNotAborted = () => {
        if (txAborted) {
          aborted25P02Count += 1;
          const err: any = new Error('current transaction is aborted, commands ignored until end of transaction block');
          err.code = '25P02';
          throw err;
        }
      };

      const stagedEventLookup = (provider: string, eventId: string) => {
        const k = `${provider}:${eventId}`;
        return pendingEvents.get(k) || seenEvents.get(k) || null;
      };

      const stagedSubSnapshot = () => {
        const snap = { ...dbSubState, ...pendingSubPatch };
        if (pendingSubPatch.planId) {
          const matchedPlan = DEFAULT_SAAS_PLANS.find((p) => p.id === pendingSubPatch.planId);
          if (matchedPlan) snap.plan = matchedPlan;
        }
        return snap;
      };

      const strictPgTx = {
        $executeRaw: async () => {
          assertNotAborted();
          if (hasAdvisoryLock) return 1;
          const prev = advisoryQueue;
          let unlocked = false;
          const gate = new Promise<void>((resolve) => {
            releaseLock = () => {
              if (!unlocked) {
                unlocked = true;
                resolve();
              }
            };
          });
          advisoryQueue = prev.then(() => gate);
          await prev;
          hasAdvisoryLock = true;
          return 1;
        },
        paymentWebhookEvent: {
          findFirst: async ({ where }: any) => {
            assertNotAborted();
            if (where?.provider && where?.eventId) {
              return stagedEventLookup(where.provider, where.eventId);
            }
            return null;
          },
          upsert: async ({ where, create, update }: any) => {
            assertNotAborted();
            const prov = where?.provider_eventId?.provider || create?.provider;
            const eid = where?.provider_eventId?.eventId || create?.eventId;
            const k = `${prov}:${eid}`;
            const existing = stagedEventLookup(prov, eid);
            const row = existing
              ? { ...existing, ...update }
              : { id: `whe_pg_${seenEvents.size + pendingEvents.size + 1}`, ...create };
            pendingEvents.set(k, row);
            return row;
          },
          update: async ({ where, data }: any) => {
            assertNotAborted();
            for (const map of [pendingEvents, seenEvents]) {
              for (const [k, row] of map.entries()) {
                if (row?.id === where?.id) {
                  const updated = { ...row, ...data };
                  pendingEvents.set(k, updated);
                  return updated;
                }
              }
            }
            return null;
          },
          create: async ({ data }: any) => {
            assertNotAborted();
            const isOuterWebhookRow =
              !String(data.eventId || '').includes(':') && String(data.eventId || '').startsWith('evt_');
            if (stagedEventLookup(data.provider, data.eventId)) {
              if (!isOuterWebhookRow || outerEventCreated) {
                p2002InsideApplyCount += 1;
              }
              txAborted = true;
              const dup: any = new Error('Unique constraint');
              dup.code = 'P2002';
              throw dup;
            }
            if (isOuterWebhookRow) outerEventCreated = true;
            const row = { id: `whe_pg_${seenEvents.size + pendingEvents.size + 1}`, ...data };
            pendingEvents.set(`${data.provider}:${data.eventId}`, row);
            return row;
          },
          deleteMany: async ({ where }: any) => {
            assertNotAborted();
            const prefix = String(where?.eventId?.startsWith || '');
            const prov = where?.provider ? `${where.provider}:` : '';
            for (const k of Array.from(seenEvents.keys())) {
              if ((!prov || k.startsWith(prov)) && (!prefix || k.includes(prefix))) {
                seenEvents.delete(k);
              }
            }
            for (const k of Array.from(pendingEvents.keys())) {
              if ((!prov || k.startsWith(prov)) && (!prefix || k.includes(prefix))) {
                pendingEvents.delete(k);
              }
            }
            return { count: 1 };
          },
        },
        tenantSubscription: {
          findUnique: async () => {
            assertNotAborted();
            if (hasAdvisoryLock) lockAcquiredBeforeSubReadCount += 1;
            return stagedSubSnapshot();
          },
          findFirst: async () => {
            assertNotAborted();
            return stagedSubSnapshot();
          },
          update: async ({ data }: any) => {
            assertNotAborted();
            for (const [k, v] of Object.entries(data || {})) {
              if (v !== undefined) pendingSubPatch[k] = v;
            }
            return stagedSubSnapshot();
          },
        },
        subscriptionPlan: {
          findUnique: async ({ where }: any) => {
            assertNotAborted();
            return DEFAULT_SAAS_PLANS.find((p) => p.code === where?.code) || null;
          },
        },
        aiCreditPurchase: {
          findFirst: async () => {
            assertNotAborted();
            return null;
          },
          create: async () => {
            assertNotAborted();
            return null;
          },
          update: async () => {
            assertNotAborted();
            return null;
          },
        },
      };

      try {
        const res = await fn(strictPgTx);
        if (!txAborted) {
          for (const [k, v] of pendingEvents.entries()) seenEvents.set(k, v);
          Object.assign(dbSubState, pendingSubPatch);
          if (pendingSubPatch.planId) {
            const matchedPlan = DEFAULT_SAAS_PLANS.find((p) => p.id === pendingSubPatch.planId);
            if (matchedPlan) dbSubState.plan = matchedPlan;
          }
        }
        return res;
      } finally {
        releaseLock();
      }
    };

    const pgRaceQuotedAt = String(Date.now());
    const pgRaceSvc = new PaymentGatewayService({
      sendUpgradeConfirmationEmail: (notice) => {
        pgRaceEmails.push(notice);
      },
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_pgrace',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_growth_pg_1') {
          return jsonResponse({
            data: {
              id: 'txn_growth_pg_1',
              status: 'completed',
              customer_id: 'ctm_pg_race_1',
              subscription_id: 'sub_growth_pg_new',
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'plan',
                planCode: 'growth',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_starter_pg_old',
                balanceAdjustmentCents: '19900',
                upgradeQuotedAt: pgRaceQuotedAt,
              },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
              billing_period: { ends_at: secFutureEnd },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_growth_pg_new') {
          return jsonResponse({
            data: {
              id: 'sub_growth_pg_new',
              status: 'active',
              current_billing_period: { ends_at: secFutureEnd },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
            },
          });
        }
        if (method === 'POST' && url.endsWith('/cancel')) {
          pgRaceCancelledUrls.push(url);
          return jsonResponse({ data: { id: url.split('/').slice(-2)[0], status: 'canceled' } });
        }
        throw new Error(`Unexpected pgRace URL: ${url}`);
      },
    });

    const pgTxnWebhookBody = JSON.stringify({
      event_id: 'evt_pg_race_txn_completed',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_growth_pg_1',
        status: 'completed',
        customer_id: 'ctm_pg_race_1',
        subscription_id: 'sub_growth_pg_new',
        custom_data: {
          tenantId: 'tenant_sec_1',
          itemKind: 'plan',
          planCode: 'growth',
          billingInterval: 'monthly',
          replaceSubscriptionId: 'sub_starter_pg_old',
          balanceAdjustmentCents: '19900',
          upgradeQuotedAt: pgRaceQuotedAt,
        },
        items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
        billing_period: { ends_at: secFutureEnd },
      },
    });
    const pgSubActivatedWebhookBody = JSON.stringify({
      event_id: 'evt_pg_race_sub_activated',
      event_type: 'subscription.activated',
      data: {
        id: 'sub_growth_pg_new',
        customer_id: 'ctm_pg_race_1',
        status: 'active',
        custom_data: {
          tenantId: 'tenant_sec_1',
          itemKind: 'plan',
          planCode: 'growth',
          billingInterval: 'monthly',
          replaceSubscriptionId: 'sub_starter_pg_old',
          balanceAdjustmentCents: '19900',
          upgradeQuotedAt: pgRaceQuotedAt,
        },
        items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
        current_billing_period: { ends_at: secFutureEnd },
      },
    });
    const pgTxnSig = signPaddle(pgTxnWebhookBody, 1_700_002_100);
    const pgSubSig = signPaddle(pgSubActivatedWebhookBody, 1_700_002_100);

    const [whTxnRes, whSubRes, syncTxnRes] = await Promise.all([
      pgRaceSvc.handleWebhook({
        providerParam: 'paddle',
        rawBody: pgTxnWebhookBody,
        headers: { 'paddle-signature': pgTxnSig.sig },
        nowSeconds: pgTxnSig.ts + 2,
      }),
      pgRaceSvc.handleWebhook({
        providerParam: 'paddle',
        rawBody: pgSubActivatedWebhookBody,
        headers: { 'paddle-signature': pgSubSig.sig },
        nowSeconds: pgSubSig.ts + 2,
      }),
      pgRaceSvc.syncTransactionForTenant('tenant_sec_1', 'txn_growth_pg_1'),
    ]);

    assert.equal(whTxnRes.ok, true);
    assert.equal(whSubRes.ok, true);
    assert.equal(syncTxnRes.synced, true);
    assert.equal(p2002InsideApplyCount, 0);
    assert.equal(aborted25P02Count, 0);
    assert.ok(lockAcquiredBeforeSubReadCount >= 3);
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_growth_pg_new');
    assert.equal(pgRaceCancelledUrls.length, 1);
    assert.ok(pgRaceCancelledUrls[0].endsWith('/sub_starter_pg_old/cancel'));
    assert.equal(
      pgRaceCancelledUrls.some((u) => u.includes('sub_growth_pg_new')),
      false
    );
    assert.equal(pgRaceEmails.length, 1);
    assert.equal(pgRaceEmails[0].previousPlanLabel, 'Starter');
    assert.equal(pgRaceEmails[0].newPlanLabel, 'Growth');

    const pgOldCancelBody = JSON.stringify({
      event_id: 'evt_pg_race_old_canceled',
      event_type: 'subscription.canceled',
      data: {
        id: 'sub_starter_pg_old',
        customer_id: 'ctm_pg_race_1',
        status: 'canceled',
        custom_data: { tenantId: 'tenant_sec_1' },
      },
    });
    const pgOldCancelSig = signPaddle(pgOldCancelBody, 1_700_002_105);
    const pgOldCancelRes = await pgRaceSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: pgOldCancelBody,
      headers: { 'paddle-signature': pgOldCancelSig.sig },
      nowSeconds: pgOldCancelSig.ts + 2,
    });
    assert.equal(pgOldCancelRes.action, 'ignore');
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_growth_pg_new');

    // 6n. Loophole closure regressions:
    //     (i) Block adding seats while a plan downgrade is scheduled & preserve downgrade on in-flight add-on
    //     (ii) Discount-aware upgrade credit fallback + authoritative $0 gateway preview
    //     (iii) Seat-sync retry + self-healing renewal protection when PATCH transiently fails
    //     (iv) Duplicate upgrade auto-refund + duplicate refund webhook immunity + expired quote flag
    seenEvents.clear();
    let patchSeatFailRemaining = 0;
    let previewMode: 'authoritative_zero' | 'discount_fallback_error' = 'authoritative_zero';
    const loopPatchCalls: any[] = [];
    const loopCancelCalls: string[] = [];
    const loopRefundCalls: any[] = [];
    const expiredQuoteMs = String(Date.now() - 3 * 60 * 60 * 1000);

    const loopSvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_loop',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
        PADDLE_SANDBOX_PRICE_ENTERPRISE_MONTHLY: 'pri_ent_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;

        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_disc_1/preview') {
          if (previewMode === 'authoritative_zero') {
            return jsonResponse({
              data: {
                update_summary: {
                  credit: { amount: '0', currency_code: 'USD' },
                  result: { action: 'charge', amount: '39900' },
                },
              },
            });
          }
          return new Response(JSON.stringify({ error: { detail: 'Preview unavailable' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_disc_1' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'sub_loop_disc_1',
              status: 'active',
              discount: { id: 'dsc_half_off' },
              current_billing_period: { ends_at: futureCycleEnd.toISOString() },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/discounts/dsc_half_off' && method === 'GET') {
          return jsonResponse({
            data: { id: 'dsc_half_off', type: 'percentage', amount: '50', recur: true },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_seat_1' && method === 'PATCH') {
          loopPatchCalls.push(body);
          if (patchSeatFailRemaining > 0) {
            patchSeatFailRemaining -= 1;
            return new Response(JSON.stringify({ error: { detail: 'Transient error' } }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return jsonResponse({ data: { id: 'sub_loop_seat_1', status: 'active' } });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_seat_1' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'sub_loop_seat_1',
              status: 'active',
              custom_data: { tenantId: 'tenant_sec_1', itemKind: 'extra_seats_subscription' },
              current_billing_period: { ends_at: futureCycleEnd.toISOString() },
              items: [{ price: { id: 'pri_seat_mo' }, quantity: 2 }],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions' && method === 'POST') {
          return jsonResponse({
            data: {
              id: 'txn_loop_sep_seat_1',
              checkout: { url: 'https://checkout.paddle.com/txn_loop_sep_seat_1' },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_active_1' && method === 'PATCH') {
          loopPatchCalls.push(body);
          if (patchSeatFailRemaining > 0) {
            patchSeatFailRemaining -= 1;
            return new Response(JSON.stringify({ error: { detail: 'Transient error' } }), {
              status: 503,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return jsonResponse({ data: { id: 'sub_loop_active_1', status: 'active' } });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_active_1' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'sub_loop_active_1',
              status: 'active',
              current_billing_period: { ends_at: futureCycleEnd.toISOString() },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_loop_dup_1') {
          return jsonResponse({
            data: {
              id: 'txn_loop_dup_1',
              status: 'completed',
              customer_id: 'ctm_loop_1',
              subscription_id: 'sub_loop_dup_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'plan',
                planCode: 'enterprise',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_loop_src_old',
                balanceAdjustmentCents: '19900',
                upgradeQuotedAt: String(Date.now()),
              },
              items: [{ price: { id: 'pri_ent_mo' }, quantity: 1 }],
              billing_period: { ends_at: secFutureEnd },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_loop_expired_ctx') {
          return jsonResponse({
            data: {
              id: 'txn_loop_expired_ctx',
              customer_id: 'ctm_loop_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'plan',
                catalogKey: 'growth_monthly',
                planCode: 'growth',
                billingInterval: 'monthly',
                replaceSubscriptionId: 'sub_loop_active_1',
                balanceAdjustmentCents: '15000',
                upgradeQuotedAt: expiredQuoteMs,
              },
              items: [{ price: { id: 'pri_growth_mo' }, quantity: 1 }],
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_loop_dup_1' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'sub_loop_dup_1',
              status: 'active',
              current_billing_period: { ends_at: secFutureEnd },
              items: [{ price: { id: 'pri_ent_mo' }, quantity: 1 }],
            },
          });
        }
        if (method === 'POST' && url.endsWith('/cancel')) {
          loopCancelCalls.push(url);
          return jsonResponse({ data: { status: 'canceled' } });
        }
        if (method === 'POST' && url === 'https://sandbox-api.paddle.com/adjustments') {
          loopRefundCalls.push(body);
          return jsonResponse({ data: { id: `adj_${loopRefundCalls.length}`, status: 'pending_approval' } });
        }
        throw new Error(`Unexpected loop URL: ${method} ${url}`);
      },
    });

    // (i) Adding extra seats while a plan downgrade is scheduled blocks cleanly with 409 conflict
    //     until the scheduled downgrade is cancelled or completes.
    Object.assign(dbSubState, {
      planId: 'plan_growth',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'growth') || DEFAULT_SAAS_PLANS[2],
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_loop_1',
      billingSubscriptionId: 'sub_loop_active_1',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 0,
      billingCurrentPeriodEnd: futureCycleEnd,
      scheduledPlanCode: 'starter',
      scheduledBillingInterval: 'monthly',
      scheduledExtraSeats: null,
      scheduledChangeEffectiveAt: futureCycleEnd,
    });
    if ((prisma as any).paymentWebhookEvent) {
      (prisma as any).paymentWebhookEvent.findFirst = async ({ where }: any) => {
        if (where?.provider && where?.eventId) {
          return seenEvents.get(`${where.provider}:${where.eventId}`) || null;
        }
        return null;
      };
    }

    await assert.rejects(
      () => loopSvc.previewExtraSeatAddOnForTenant('tenant_sec_1', 2),
      (err: any) => err?.statusCode === 409 && err?.code === 'SCHEDULED_DOWNGRADE_CONFLICT'
    );
    await assert.rejects(
      () => loopSvc.updateExtraSeatsForTenant('tenant_sec_1', 2),
      (err: any) => err?.statusCode === 409 && err?.code === 'SCHEDULED_DOWNGRADE_CONFLICT'
    );
    assert.equal(loopPatchCalls.length, 0);

    // Clear scheduled downgrade before running fallback credit & seat-sync retry tests
    Object.assign(dbSubState, {
      scheduledPlanCode: null,
      scheduledBillingInterval: null,
      scheduledExtraSeats: null,
      scheduledChangeEffectiveAt: null,
    });

    // (ii) Authoritative $0 preview stays $0; fallback deducts 50% coupon discount
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'starter') || DEFAULT_SAAS_PLANS[1],
      billingSubscriptionId: 'sub_loop_disc_1',
      purchasedExtraSeats: 0,
      scheduledPlanCode: null,
      scheduledBillingInterval: null,
      scheduledExtraSeats: null,
      scheduledChangeEffectiveAt: null,
    });
    previewMode = 'authoritative_zero';
    const authZeroPreview = await loopSvc.previewCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(authZeroPreview.unusedCreditCents, 0);
    assert.equal(authZeroPreview.estimatedDueTodayCents, 39900);
    assert.equal(authZeroPreview.creditSource, 'gateway_preview');

    previewMode = 'discount_fallback_error';
    const discountedFallbackPreview = await loopSvc.previewCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(discountedFallbackPreview.creditSource, 'period_estimate');
    assert.ok(discountedFallbackPreview.unusedCreditCents > 0);
    assert.ok(discountedFallbackPreview.unusedCreditCents <= 10500);

    // (iii) Failed extra-seat PATCH on sub_loop_active_1 retries twice, persists pending_seat_sync,
    //       preserves seats across a seat sync lacking target count, and self-heals sub_loop_active_1.
    loopPatchCalls.length = 0;
    Object.assign(dbSubState, {
      planId: 'plan_growth',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'growth') || DEFAULT_SAAS_PLANS[2],
      billingSubscriptionId: 'sub_loop_active_1',
      purchasedExtraSeats: 2,
    });
    patchSeatFailRemaining = 2; // Fails both initial attempt + 1st retry
    const seatFailAddonBody = JSON.stringify({
      event_id: 'evt_loop_seat_sync_fail',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_loop_seat_sync_fail',
        status: 'completed',
        customer_id: 'ctm_loop_1',
        custom_data: {
          tenantId: 'tenant_sec_1',
          itemKind: 'extra_seats_addon',
          subscriptionId: 'sub_loop_active_1',
          planCode: 'growth',
          billingInterval: 'monthly',
          targetExtraSeats: '3',
          addedSeats: '1',
        },
        items: [],
      },
    });
    const seatFailSig = signPaddle(seatFailAddonBody, 1_700_002_210);
    await loopSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: seatFailAddonBody,
      headers: { 'paddle-signature': seatFailSig.sig },
      nowSeconds: seatFailSig.ts + 2,
    });
    assert.equal(loopPatchCalls.length, 2);
    assert.equal(dbSubState.purchasedExtraSeats, 3);
    assert.ok(seenEvents.has('paddle:pending_seat_sync:sub_loop_active_1:3'));

    // Next sync self-heals sub_loop_active_1 from stale 2 -> 3 seats and clears pending marker while keeping Growth
    patchSeatFailRemaining = 0;
    loopPatchCalls.length = 0;
    await loopSvc.syncSubscriptionStatusForTenant('tenant_sec_1');
    assert.equal(dbSubState.purchasedExtraSeats, 3);
    assert.equal(loopPatchCalls.length, 1);
    assert.deepEqual(loopPatchCalls[0]?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 3 },
    ]);
    assert.equal(seenEvents.has('paddle:pending_seat_sync:sub_loop_active_1:3'), false);

    // (iv) Duplicate upgrade rejection auto-refunds once & refund webhook never wipes active plan + expired context flag
    Object.assign(dbSubState, {
      planId: 'plan_growth',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'growth') || DEFAULT_SAAS_PLANS[2],
      billingSubscriptionId: 'sub_loop_winner_1',
      billingStatus: 'active',
      purchasedExtraSeats: 0,
    });
    await prisma.$transaction((tx) =>
      tx.paymentWebhookEvent.create({
        data: {
          provider: 'paddle',
          eventId: 'upgrade_credit_consumed:sub_loop_src_old',
          eventType: 'upgrade_credit.consumed:sub_loop_winner_1',
          tenantId: 'tenant_sec_1',
          payloadHash: 'h_loop',
        },
      })
    );

    await assert.rejects(
      () => loopSvc.syncTransactionForTenant('tenant_sec_1', 'txn_loop_dup_1'),
      (err: any) => err?.statusCode === 409
    );
    assert.ok(loopCancelCalls.some((u) => u.endsWith('/sub_loop_dup_1/cancel')));
    assert.equal(loopRefundCalls.length, 1);
    assert.equal(loopRefundCalls[0]?.transaction_id, 'txn_loop_dup_1');
    assert.equal(loopRefundCalls[0]?.type, 'full');

    // Duplicate webhook for same rejected transaction must NOT trigger a second refund
    const dupWebhookBody = JSON.stringify({
      event_id: 'evt_loop_dup_webhook',
      event_type: 'transaction.completed',
      data: {
        id: 'txn_loop_dup_1',
        status: 'completed',
        customer_id: 'ctm_loop_1',
        subscription_id: 'sub_loop_dup_1',
        custom_data: {
          tenantId: 'tenant_sec_1',
          itemKind: 'plan',
          planCode: 'enterprise',
          billingInterval: 'monthly',
          replaceSubscriptionId: 'sub_loop_src_old',
          balanceAdjustmentCents: '19900',
          upgradeQuotedAt: String(Date.now()),
        },
        items: [{ price: { id: 'pri_ent_mo' }, quantity: 1 }],
        billing_period: { ends_at: secFutureEnd },
      },
    });
    const dupWhSig = signPaddle(dupWebhookBody, 1_700_002_220);
    await loopSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: dupWebhookBody,
      headers: { 'paddle-signature': dupWhSig.sig },
      nowSeconds: dupWhSig.ts + 2,
    });
    assert.equal(loopRefundCalls.length, 1);

    // Subsequent adjustment.updated webhook for txn_loop_dup_1 leaves winning Growth plan active
    const dupRefundAdjBody = JSON.stringify({
      event_id: 'evt_loop_dup_adj_refund',
      event_type: 'adjustment.updated',
      data: {
        id: 'adj_1',
        action: 'refund',
        status: 'approved',
        type: 'full',
        transaction_id: 'txn_loop_dup_1',
        subscription_id: 'sub_loop_dup_1',
        customer_id: 'ctm_loop_1',
        custom_data: { tenantId: 'tenant_sec_1' },
      },
    });
    const dupAdjSig = signPaddle(dupRefundAdjBody, 1_700_002_225);
    const dupAdjRes = await loopSvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: dupRefundAdjBody,
      headers: { 'paddle-signature': dupAdjSig.sig },
      nowSeconds: dupAdjSig.ts + 2,
    });
    assert.equal(dupAdjRes.action, 'ignore');
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingStatus, 'active');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_loop_winner_1');

    const expiredCtxRes = await loopSvc.getCheckoutContextForTenant('tenant_sec_1', 'txn_loop_expired_ctx');
    assert.equal(expiredCtxRes.quoteExpired, true);

    // (v) Single-Subscription Starter + 10 Extra Seats -> Growth Upgrade:
    //     Preview & direct PATCH include BOTH [pri_growth_mo x 1, pri_seat_mo x 10] on sub_starter_10seats,
    //     activating Growth ($399) directly in-place while keeping all 10 carried extra seats (15 + 10 = 25 total seats).
    seenEvents.clear();
    let seatCarryPreviewItems: any[] = [];
    let seatCarryPatchPayloads: any[] = [];
    let portalSubIdsRequested: string[] = [];
    const sepCancelledSubUrls: string[] = [];
    const sepRevokedSubUrls: string[] = [];
    let sepCreditNullMode = false;
    const sepFutureEnd = new Date(Date.now() + 29.5 * 24 * 60 * 60 * 1000);
    const seatCarrySvc = new PaymentGatewayService({
      getEnv: () => ({
        PAYMENT_PROVIDER: 'paddle',
        PAYMENT_ENVIRONMENT: 'sandbox',
        PADDLE_SANDBOX_API_KEY: 'pdl_sdbx_seatcarry',
        PADDLE_SANDBOX_WEBHOOK_SECRET: paddleSecret,
        PADDLE_SANDBOX_CLIENT_TOKEN: 'tok_seatcarry',
        PADDLE_SANDBOX_PRICE_STARTER_MONTHLY: 'pri_starter_mo',
        PADDLE_SANDBOX_PRICE_GROWTH_MONTHLY: 'pri_growth_mo',
        PADDLE_SANDBOX_PRICE_EXTRA_SEAT_MONTHLY: 'pri_seat_mo',
      }),
      fetchImpl: async (url, init) => {
        const method = String(init?.method || 'GET').toUpperCase();
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_starter_10seats/preview') {
          seatCarryPreviewItems = body?.items || [];
          if (sepCreditNullMode) {
            return jsonResponse({
              data: {
                update_summary: {
                  credit: null,
                  charge: { amount: '39900', currency_code: 'USD' },
                  result: { action: 'charge', amount: '39900', currency_code: 'USD' },
                },
              },
            });
          }
          return jsonResponse({
            data: {
              update_summary: {
                credit: { amount: '19356', currency_code: 'USD' },
                charge: { amount: '39900', currency_code: 'USD' },
                result: { action: 'charge', amount: '20544', currency_code: 'USD' },
              },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/subscriptions/sub_starter_10seats' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'sub_starter_10seats',
              status: 'active',
              current_billing_period: { ends_at: sepFutureEnd.toISOString() },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/customers/ctm_loop_1/portal-sessions') {
          portalSubIdsRequested = body?.subscription_ids || [];
          return jsonResponse({
            data: { urls: { general: { overview: 'https://portal.paddle.com/multi' } } },
          });
        }
        if (method === 'POST' && url.endsWith('/cancel')) {
          sepCancelledSubUrls.push(`${url}:${body?.effective_from || ''}`);
          const subId = url.split('/').slice(-2)[0];
          const isImmediate = body?.effective_from === 'immediately';
          return jsonResponse({
            data: {
              id: subId,
              status: isImmediate ? 'canceled' : 'active',
              scheduled_change: isImmediate
                ? null
                : { action: 'cancel', effective_at: sepFutureEnd.toISOString() },
              current_billing_period: { ends_at: sepFutureEnd.toISOString() },
              custom_data: {
                tenantId: 'tenant_sec_1',
                ...(subId.startsWith('sub_sep_seats')
                  ? { itemKind: 'extra_seats_subscription' }
                  : { planCode: 'growth', billingInterval: 'monthly' }),
              },
            },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/prices/pri_growth_mo' && method === 'GET') {
          return jsonResponse({ data: { id: 'pri_growth_mo', product_id: 'pro_growth_mo' } });
        }
        if (url === 'https://sandbox-api.paddle.com/customers/ctm_loop_1/auth-token' && method === 'POST') {
          return jsonResponse({ data: { customer_auth_token: 'cus_tok_loop_1' } });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions' && method === 'POST') {
          seatCarryPatchPayloads.push(body);
          return jsonResponse({
            data: { id: 'txn_growth_carry_1', checkout: { url: 'https://checkout.paddle.com/txn_growth_carry_1' } },
          });
        }
        if (url === 'https://sandbox-api.paddle.com/transactions/txn_growth_carry_1' && method === 'GET') {
          return jsonResponse({
            data: {
              id: 'txn_growth_carry_1',
              status: 'completed',
              customer_id: 'ctm_loop_1',
              custom_data: {
                tenantId: 'tenant_sec_1',
                itemKind: 'subscription_upgrade_3ds',
                subscriptionId: 'sub_starter_10seats',
                planCode: 'growth',
                billingInterval: 'monthly',
                planExternalId: 'pri_growth_mo',
                extraSeatExternalId: 'pri_seat_mo',
                extraSeats: '10',
                balanceAdjustmentCents: '19356',
              },
              items: [],
            },
          });
        }
        if (method === 'PATCH' && url.includes('/subscriptions/')) {
          seatCarryPatchPayloads.push(body);
          sepRevokedSubUrls.push(url);
          const subId = url.split('/').pop()!;
          return jsonResponse({
            data: {
              id: subId,
              customer_id: 'ctm_loop_1',
              status: 'active',
              scheduled_change: null,
              current_billing_period: { ends_at: sepFutureEnd.toISOString() },
              items:
                body?.items ||
                (subId === 'sub_starter_10seats'
                  ? [
                      { price: { id: 'pri_growth_mo' }, quantity: 1 },
                      { price: { id: 'pri_seat_mo' }, quantity: 10 },
                    ]
                  : []),
              custom_data: {
                tenantId: 'tenant_sec_1',
                ...(subId.startsWith('sub_sep_seats')
                  ? { itemKind: 'extra_seats_subscription' }
                  : { planCode: 'growth', billingInterval: 'monthly' }),
              },
            },
          });
        }
        throw new Error(`Unexpected seatCarry URL: ${method} ${url}`);
      },
    });

    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'starter') || DEFAULT_SAAS_PLANS[1],
      billingProvider: 'paddle',
      billingEnvironment: 'sandbox',
      billingCustomerId: 'ctm_loop_1',
      billingSubscriptionId: 'sub_starter_10seats',
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 10,
      billingCurrentPeriodEnd: sepFutureEnd,
    });
    const carryCheckoutRes = await seatCarrySvc.createCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      userEmail: 'founder@agency.com',
      userName: 'Founder',
      input: {
        kind: 'plan',
        planCode: 'growth',
        billingInterval: 'monthly',
        extraSeats: 0,
      },
    });
    assert.deepEqual(seatCarryPreviewItems, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 10 },
    ]);
    assert.equal(carryCheckoutRes.sessionId, 'txn_growth_carry_1');
    assert.equal(carryCheckoutRes.customerAuthToken, 'cus_tok_loop_1');
    assert.equal(carryCheckoutRes.balanceAdjustmentCents, 19356);
    assert.equal(carryCheckoutRes.targetSubtotalCents, 74900); // $399 + 10 * $35
    assert.equal(carryCheckoutRes.estimatedDueTodayCents, 20544);
    assert.equal(dbSubState.planId, 'plan_starter'); // Untouched until user pays on checkout!

    await seatCarrySvc.syncTransactionForTenant('tenant_sec_1', 'txn_growth_carry_1');
    const carrySyncPatch = seatCarryPatchPayloads[seatCarryPatchPayloads.length - 1];
    assert.equal(carrySyncPatch?.proration_billing_mode, 'do_not_bill');
    assert.deepEqual(carrySyncPatch?.items, [
      { price_id: 'pri_growth_mo', quantity: 1 },
      { price_id: 'pri_seat_mo', quantity: 10 },
    ]);
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingSubscriptionId, 'sub_starter_10seats');
    assert.equal(dbSubState.purchasedExtraSeats, 10);

    // (vi) Credit fallback when gateway credit is null credits Starter + carried seats cleanly
    sepCreditNullMode = true;
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'starter') || DEFAULT_SAAS_PLANS[1],
      billingSubscriptionId: 'sub_starter_10seats',
      purchasedExtraSeats: 10,
    });
    const sepNullFallbackPreview = await seatCarrySvc.previewCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 0 },
    });
    assert.equal(sepNullFallbackPreview.creditSource, 'gateway_preview');
    assert.equal(sepNullFallbackPreview.unusedCreditCents, 0);
    assert.equal(sepNullFallbackPreview.targetSubtotalCents, 74900);

    // (vii) Portal + Legacy Separate Seat Sub Co-Cancellation & Revoke Support + Active-User Guard
    await prisma.$transaction(async (tx) => {
      await tx.paymentWebhookEvent.upsert({
        where: { provider_eventId: { provider: 'paddle', eventId: 'active_seat_sub:tenant_sec_1' } },
        create: {
          provider: 'paddle',
          eventId: 'active_seat_sub:tenant_sec_1',
          eventType: `seat_sub_state:${JSON.stringify({
            subscriptionId: 'sub_sep_seats_10',
            customerId: 'ctm_loop_1',
            billingInterval: 'monthly',
            seats: 10,
            status: 'active',
            currentPeriodEnd: sepFutureEnd.toISOString(),
            cancelAtPeriodEnd: false,
            initialRecorded: true,
          })}`,
          tenantId: 'tenant_sec_1',
          payloadHash: 'sub_sep_seats_10',
        },
        update: {
          eventType: `seat_sub_state:${JSON.stringify({
            subscriptionId: 'sub_sep_seats_10',
            customerId: 'ctm_loop_1',
            billingInterval: 'monthly',
            seats: 10,
            status: 'active',
            currentPeriodEnd: sepFutureEnd.toISOString(),
            cancelAtPeriodEnd: false,
            initialRecorded: true,
          })}`,
          payloadHash: 'sub_sep_seats_10',
        },
      });
      await tx.paymentWebhookEvent.create({
        data: {
          provider: 'paddle',
          eventId: 'seat_sub_ref:sub_sep_seats_10',
          eventType: 'seat_sub_ref',
          tenantId: 'tenant_sec_1',
          payloadHash: 'sub_sep_seats_10',
        },
      });
    });

    // With an active legacy separate seat sub, upgrading Starter -> Growth never duplicates pri_seat_mo onto the plan sub
    sepCreditNullMode = false;
    seatCarryPreviewItems = [];
    Object.assign(dbSubState, {
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'starter') || DEFAULT_SAAS_PLANS[1],
      billingSubscriptionId: 'sub_starter_10seats',
      purchasedExtraSeats: 10,
      billingCancelAtPeriodEnd: false,
    });
    const legacyUpgradePreview = await seatCarrySvc.previewCheckoutForTenant({
      tenantId: 'tenant_sec_1',
      input: { planCode: 'growth', billingInterval: 'monthly', extraSeats: 10 },
    });
    assert.deepEqual(seatCarryPreviewItems, [{ price_id: 'pri_growth_mo', quantity: 1 }]);
    assert.equal(legacyUpgradePreview.targetExtraSeats, 10);

    Object.assign(dbSubState, {
      planId: 'plan_growth',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'growth') || DEFAULT_SAAS_PLANS[2],
      billingSubscriptionId: 'sub_growth_only_1',
      purchasedExtraSeats: 10,
      billingCancelAtPeriodEnd: false,
    });
    await seatCarrySvc.createPortalForTenant('tenant_sec_1');
    assert.deepEqual(portalSubIdsRequested.sort(), ['sub_growth_only_1', 'sub_sep_seats_10'].sort());

    // Canceling seats (10 -> 0) schedules cancellation ONLY on sub_sep_seats_10; final seat cancel leaves Growth intact!
    sepCancelledSubUrls.length = 0;
    const scheduleSeatZero = await seatCarrySvc.updateExtraSeatsForTenant('tenant_sec_1', 0);
    assert.equal(scheduleSeatZero.scheduled, true);
    assert.equal(scheduleSeatZero.scheduledExtraSeats, 0);
    assert.ok(sepCancelledSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_sep_seats_10/cancel:next_billing_period'));
    assert.equal(dbSubState.billingCancelAtPeriodEnd, false);

    const seatSubEndedBody = JSON.stringify({
      event_id: 'evt_sep_seats_canceled',
      event_type: 'subscription.canceled',
      data: {
        id: 'sub_sep_seats_10',
        status: 'canceled',
        customer_id: 'ctm_loop_1',
        custom_data: { tenantId: 'tenant_sec_1', itemKind: 'extra_seats_subscription' },
      },
    });
    const seatEndSig = signPaddle(seatSubEndedBody, 1_700_002_250);
    await seatCarrySvc.handleWebhook({
      providerParam: 'paddle',
      rawBody: seatSubEndedBody,
      headers: { 'paddle-signature': seatEndSig.sig },
      nowSeconds: seatEndSig.ts + 2,
    });
    assert.equal(dbSubState.purchasedExtraSeats, 0);
    assert.equal(dbSubState.planId, 'plan_growth');
    assert.equal(dbSubState.billingStatus, 'active');

    // Re-register active seat sub, then cancel main Growth plan -> BOTH Growth AND extra seats cancel & revoke together!
    await prisma.$transaction(async (tx) => {
      await tx.paymentWebhookEvent.upsert({
        where: { provider_eventId: { provider: 'paddle', eventId: 'active_seat_sub:tenant_sec_1' } },
        create: {
          provider: 'paddle',
          eventId: 'active_seat_sub:tenant_sec_1',
          eventType: '',
          tenantId: 'tenant_sec_1',
          payloadHash: 'sub_sep_seats_2',
        },
        update: {
          eventType: `seat_sub_state:${JSON.stringify({
            subscriptionId: 'sub_sep_seats_2',
            customerId: 'ctm_loop_1',
            billingInterval: 'monthly',
            seats: 8,
            status: 'active',
            currentPeriodEnd: sepFutureEnd.toISOString(),
            cancelAtPeriodEnd: false,
            initialRecorded: true,
          })}`,
          payloadHash: 'sub_sep_seats_2',
        },
      });
    });
    dbSubState.purchasedExtraSeats = 8;

    // Active-users guard blocks reducing or canceling extra seats when active/invited users exceed remaining capacity
    Object.assign(dbSubState, {
      planId: 'plan_growth',
      plan: DEFAULT_SAAS_PLANS.find((p) => p.code === 'growth') || DEFAULT_SAAS_PLANS[2],
      billingStatus: 'active',
      billingInterval: 'monthly',
      purchasedExtraSeats: 8,
    });
    (prisma.user as any).count = async () => 20;
    await assert.rejects(
      () => seatCarrySvc.updateExtraSeatsForTenant('tenant_sec_1', 0),
      (err: any) =>
        err?.statusCode === 400 &&
        err?.code === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT' &&
        String(err?.message || '').includes('at least 5')
    );
    await assert.rejects(
      () => seatCarrySvc.updateExtraSeatsForTenant('tenant_sec_1', 3),
      (err: any) =>
        err?.statusCode === 400 &&
        err?.code === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT' &&
        String(err?.message || '').includes('at least 2')
    );

    // Reducing to 3 extra seats succeeds once active users fit (15 + 3 >= 17), and scoped cancel('seats') preserves scheduled plan switches
    (prisma.user as any).count = async () => 17;
    const seatPartialReduce = await seatCarrySvc.updateExtraSeatsForTenant('tenant_sec_1', 3);
    assert.equal(seatPartialReduce.scheduled, true);
    assert.equal(seatPartialReduce.scheduledExtraSeats, 3);
    dbSubState.scheduledPlanCode = 'starter';
    dbSubState.scheduledBillingInterval = 'monthly';
    dbSubState.scheduledExtraSeats = 0;
    dbSubState.scheduledChangeEffectiveAt = sepFutureEnd;
    sepRevokedSubUrls.length = 0;

    await seatCarrySvc.cancelScheduledDowngradeForTenant('tenant_sec_1', { scope: 'seats' });
    assert.ok(sepRevokedSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_sep_seats_2'));
    assert.equal(dbSubState.scheduledPlanCode, 'starter');

    await seatCarrySvc.cancelScheduledDowngradeForTenant('tenant_sec_1', { scope: 'plan' });
    assert.equal(dbSubState.scheduledPlanCode, null);
    assert.equal(dbSubState.scheduledChangeEffectiveAt, null);

    // Scheduling a plan downgrade (Growth 15 + 8 extra = 23 -> Starter 5 + 8 extra = 13) blocks if 16 users exist
    (prisma.user as any).count = async () => 16;
    await assert.rejects(
      () =>
        seatCarrySvc.scheduleDowngradeForTenant('tenant_sec_1', {
          planCode: 'starter',
          billingInterval: 'monthly',
        }),
      (err: any) =>
        err?.statusCode === 400 &&
        err?.code === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT' &&
        String(err?.message || '').includes('at least 3')
    );

    // Canceling the main plan blocks before calling gateway if > 1 user remains in workspace
    (prisma.user as any).count = async () => 4;
    sepCancelledSubUrls.length = 0;
    await assert.rejects(
      () => seatCarrySvc.cancelSubscriptionForTenant('tenant_sec_1', { immediately: false }),
      (err: any) =>
        err?.statusCode === 400 &&
        err?.code === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT' &&
        String(err?.message || '').includes('at least 3')
    );
    assert.equal(sepCancelledSubUrls.length, 0);

    // Once extra team members are removed (only 1 primary admin remains), cancellation proceeds cleanly
    (prisma.user as any).count = async () => 1;

    sepCancelledSubUrls.length = 0;
    await seatCarrySvc.cancelSubscriptionForTenant('tenant_sec_1', { immediately: false });
    assert.ok(sepCancelledSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_growth_only_1/cancel:next_billing_period'));
    assert.ok(sepCancelledSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_sep_seats_2/cancel:next_billing_period'));

    await seatCarrySvc.revokeCancellationForTenant('tenant_sec_1');
    assert.ok(sepRevokedSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_growth_only_1'));
    assert.ok(sepRevokedSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_sep_seats_2'));

    sepCancelledSubUrls.length = 0;
    await seatCarrySvc.cancelSubscriptionForTenant('tenant_sec_1', { immediately: true });
    assert.ok(sepCancelledSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_growth_only_1/cancel:immediately'));
    assert.ok(sepCancelledSubUrls.includes('https://sandbox-api.paddle.com/subscriptions/sub_sep_seats_2/cancel:immediately'));
    assert.equal(dbSubState.purchasedExtraSeats, 0);

    // Reactivating a canceled workspace onto Starter (5 seats) blocks if > 5 users exist
    Object.assign(dbSubState, {
      planId: 'plan_free',
      plan: DEFAULT_SAAS_PLANS[0],
      billingStatus: 'canceled',
      billingSubscriptionId: null,
      purchasedExtraSeats: 0,
    });
    (prisma.user as any).count = async () => 7;
    await assert.rejects(
      () =>
        seatCarrySvc.createCheckoutForTenant({
          tenantId: 'tenant_sec_1',
          userEmail: 'founder@agency.com',
          userName: 'Founder',
          input: { kind: 'plan', planCode: 'starter', billingInterval: 'monthly', extraSeats: 0 },
        }),
      (err: any) =>
        err?.statusCode === 400 &&
        err?.code === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT' &&
        String(err?.message || '').includes('at least 2')
    );
    (prisma.user as any).count = async () => 1;
  } finally {
    prisma.tenantSubscription.findUnique = origSubFind;
    prisma.tenantSubscription.findFirst = origSubFindFirst;
    prisma.tenantSubscription.update = origSubUpdate;
    prisma.subscriptionPlan.findUnique = origPlanFindUnique;
    prisma.subscriptionPlan.createMany = origPlanCreateMany;
    prisma.aiCreditPurchase.findFirst = origPurchaseFindFirst;
    prisma.aiCreditPurchase.create = origPurchaseCreate;
    prisma.aiCreditPurchase.update = origPurchaseUpdate;
    if ((prisma as any).paymentWebhookEvent && origWebhookEventFindMany) {
      (prisma as any).paymentWebhookEvent.findMany = origWebhookEventFindMany;
    }
    if ((prisma as any).paymentWebhookEvent && origWebhookEventFindFirst) {
      (prisma as any).paymentWebhookEvent.findFirst = origWebhookEventFindFirst;
    }
    if ((prisma as any).paymentWebhookEvent && origWebhookEventUpsert) {
      (prisma as any).paymentWebhookEvent.upsert = origWebhookEventUpsert;
    }
    prisma.user.count = origUserCount;
    prisma.user.findMany = origUserFindMany;
    prisma.$transaction = origTransaction;
  }

  console.log('✅ Payment Gateway (.env Switch, Paddle & Dodo Webhooks) Tests: PASSED');
};
