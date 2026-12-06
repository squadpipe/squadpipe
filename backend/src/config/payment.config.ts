export type PaymentProviderName = 'none' | 'paddle' | 'dodopayments';
export type PaymentEnvironmentName = 'sandbox' | 'production';

export type BillingCatalogKey =
  | 'starter_monthly'
  | 'starter_annual'
  | 'team_monthly'
  | 'team_annual'
  | 'growth_monthly'
  | 'growth_annual'
  | 'enterprise_monthly'
  | 'enterprise_annual'
  | 'extra_seat_monthly'
  | 'extra_seat_annual'
  | 'credits_1000'
  | 'credits_5000';

export interface BillingCatalogItemMeta {
  key: BillingCatalogKey;
  kind: 'plan' | 'extra_seat' | 'credits';
  planCode?: 'starter' | 'team' | 'growth' | 'enterprise';
  billingInterval?: 'monthly' | 'annual';
  credits?: number;
  priceCents: number;
  label: string;
}

export interface ResolvedPaymentConfig {
  provider: PaymentProviderName;
  paymentEnvironment: PaymentEnvironmentName;
  configured: boolean;
  selfServeEnabled: boolean;
  timeoutMs: number;
  apiBaseUrl: string;
  apiKey: string;
  webhookSecret: string;
  clientToken: string;
  catalogIds: Record<BillingCatalogKey, string>;
}

export interface PublicPaymentConfig {
  provider: PaymentProviderName;
  paymentEnvironment: PaymentEnvironmentName;
  configured: boolean;
  selfServeEnabled: boolean;
  canManageBilling?: boolean;
  clientToken: string;
  extraSeatMonthlyCents: number;
  extraSeatAnnualCents: number;
  catalogAvailability: Record<BillingCatalogKey, boolean>;
  catalogLabelsByExternalId: Record<string, { title: string; subtitle: string; kind: 'plan' | 'extra_seat' | 'credits' }>;
}

export const BILLING_CATALOG_META: Record<BillingCatalogKey, BillingCatalogItemMeta> = {
  starter_monthly: {
    key: 'starter_monthly',
    kind: 'plan',
    planCode: 'starter',
    billingInterval: 'monthly',
    priceCents: 17800,
    label: 'Starter Monthly ($178/mo)',
  },
  starter_annual: {
    key: 'starter_annual',
    kind: 'plan',
    planCode: 'starter',
    billingInterval: 'annual',
    priceCents: 177600,
    label: 'Starter Annual ($1,776/yr)',
  },
  team_monthly: {
    key: 'team_monthly',
    kind: 'plan',
    planCode: 'team',
    billingInterval: 'monthly',
    priceCents: 28800,
    label: 'Team Monthly ($288/mo)',
  },
  team_annual: {
    key: 'team_annual',
    kind: 'plan',
    planCode: 'team',
    billingInterval: 'annual',
    priceCents: 285600,
    label: 'Team Annual ($2,856/yr)',
  },
  growth_monthly: {
    key: 'growth_monthly',
    kind: 'plan',
    planCode: 'growth',
    billingInterval: 'monthly',
    priceCents: 37200,
    label: 'Growth Monthly ($372/mo)',
  },
  growth_annual: {
    key: 'growth_annual',
    kind: 'plan',
    planCode: 'growth',
    billingInterval: 'annual',
    priceCents: 374400,
    label: 'Growth Annual ($3,744/yr)',
  },
  enterprise_monthly: {
    key: 'enterprise_monthly',
    kind: 'plan',
    planCode: 'enterprise',
    billingInterval: 'monthly',
    priceCents: 58200,
    label: 'Enterprise Monthly ($582/mo)',
  },
  enterprise_annual: {
    key: 'enterprise_annual',
    kind: 'plan',
    planCode: 'enterprise',
    billingInterval: 'annual',
    priceCents: 580800,
    label: 'Enterprise Annual ($5,808/yr)',
  },
  extra_seat_monthly: {
    key: 'extra_seat_monthly',
    kind: 'extra_seat',
    billingInterval: 'monthly',
    priceCents: 3500,
    label: 'Extra User Seat ($35/mo)',
  },
  extra_seat_annual: {
    key: 'extra_seat_annual',
    kind: 'extra_seat',
    billingInterval: 'annual',
    priceCents: 34800,
    label: 'Extra User Seat Annual ($29/mo billed yearly)',
  },
  credits_1000: {
    key: 'credits_1000',
    kind: 'credits',
    credits: 1000,
    priceCents: 5800,
    label: '1,000 SquadAI Credits Pack ($58)',
  },
  credits_5000: {
    key: 'credits_5000',
    kind: 'credits',
    credits: 5000,
    priceCents: 23800,
    label: '5,000 SquadAI Credits Pack ($238)',
  },
};

function pickEnv(env: NodeJS.ProcessEnv, ...keys: string[]): string {
  for (const key of keys) {
    const val = String(env[key] ?? '').trim();
    if (val) return val;
  }
  return '';
}

export function normalizePaymentProvider(raw?: string | null): PaymentProviderName {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'paddle') return 'paddle';
  if (clean === 'dodopayments' || clean === 'dodo' || clean === 'dodo_payments') {
    return 'dodopayments';
  }
  return 'none';
}

export function normalizePaymentEnvironment(raw?: string | null): PaymentEnvironmentName {
  const clean = String(raw ?? '').trim().toLowerCase();
  if (clean === 'production' || clean === 'prod' || clean === 'live' || clean === 'live_mode') {
    return 'production';
  }
  return 'sandbox';
}

function isRecognizedPaymentEnvironment(raw?: string | null): boolean {
  const clean = String(raw ?? '').trim().toLowerCase();
  return (
    clean === 'production' ||
    clean === 'prod' ||
    clean === 'live' ||
    clean === 'live_mode' ||
    clean === 'sandbox' ||
    clean === 'test' ||
    clean === 'test_mode'
  );
}

export function parseSelfServePaymentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = pickEnv(
    env,
    'SELF_SERVE_PAYMENT',
    'SELF_SERVE_PAYMENTS',
    'PAYMENT_SELF_SERVE',
    'PAYMENT_SELF_SERVE_ENABLED',
    'ENABLE_SELF_SERVE_PAYMENT'
  ).toLowerCase();
  if (!raw) return true;
  if (raw === 'false' || raw === '0' || raw === 'no' || raw === 'off') return false;
  if (raw === 'true' || raw === '1' || raw === 'yes' || raw === 'on') return true;
  return true;
}

function buildPaddleCatalogIds(
  env: NodeJS.ProcessEnv,
  isProd: boolean
): Record<BillingCatalogKey, string> {
  const prefix = isProd ? 'PADDLE_PRODUCTION' : 'PADDLE_SANDBOX';
  const altPrefix = isProd ? 'PADDLE_LIVE' : 'PADDLE_SANDBOX';
  return {
    starter_monthly: pickEnv(env, `${prefix}_PRICE_STARTER_MONTHLY`, `${altPrefix}_PRICE_STARTER_MONTHLY`),
    starter_annual: pickEnv(env, `${prefix}_PRICE_STARTER_ANNUAL`, `${altPrefix}_PRICE_STARTER_ANNUAL`),
    team_monthly: pickEnv(env, `${prefix}_PRICE_TEAM_MONTHLY`, `${altPrefix}_PRICE_TEAM_MONTHLY`),
    team_annual: pickEnv(env, `${prefix}_PRICE_TEAM_ANNUAL`, `${altPrefix}_PRICE_TEAM_ANNUAL`),
    growth_monthly: pickEnv(env, `${prefix}_PRICE_GROWTH_MONTHLY`, `${altPrefix}_PRICE_GROWTH_MONTHLY`),
    growth_annual: pickEnv(env, `${prefix}_PRICE_GROWTH_ANNUAL`, `${altPrefix}_PRICE_GROWTH_ANNUAL`),
    enterprise_monthly: pickEnv(env, `${prefix}_PRICE_ENTERPRISE_MONTHLY`, `${altPrefix}_PRICE_ENTERPRISE_MONTHLY`),
    enterprise_annual: pickEnv(env, `${prefix}_PRICE_ENTERPRISE_ANNUAL`, `${altPrefix}_PRICE_ENTERPRISE_ANNUAL`),
    extra_seat_monthly: pickEnv(env, `${prefix}_PRICE_EXTRA_SEAT_MONTHLY`, `${altPrefix}_PRICE_EXTRA_SEAT_MONTHLY`),
    extra_seat_annual: pickEnv(env, `${prefix}_PRICE_EXTRA_SEAT_ANNUAL`, `${altPrefix}_PRICE_EXTRA_SEAT_ANNUAL`),
    credits_1000: pickEnv(env, `${prefix}_PRICE_CREDITS_1000`, `${altPrefix}_PRICE_CREDITS_1000`),
    credits_5000: pickEnv(env, `${prefix}_PRICE_CREDITS_5000`, `${altPrefix}_PRICE_CREDITS_5000`),
  };
}

function buildDodoCatalogIds(
  env: NodeJS.ProcessEnv,
  isProd: boolean
): Record<BillingCatalogKey, string> {
  const prefix = isProd ? 'DODO_PRODUCTION' : 'DODO_SANDBOX';
  const altPrefix = isProd ? 'DODO_LIVE' : 'DODO_TEST';
  return {
    starter_monthly: pickEnv(
      env,
      `${prefix}_PRODUCT_STARTER_MONTHLY`,
      `${altPrefix}_PRODUCT_STARTER_MONTHLY`,
      'DODO_PAYMENTS_PRODUCT_STARTER_MONTHLY',
      'DODO_PRODUCT_STARTER_MONTHLY'
    ),
    starter_annual: pickEnv(
      env,
      `${prefix}_PRODUCT_STARTER_ANNUAL`,
      `${altPrefix}_PRODUCT_STARTER_ANNUAL`,
      'DODO_PAYMENTS_PRODUCT_STARTER_ANNUAL',
      'DODO_PRODUCT_STARTER_ANNUAL'
    ),
    team_monthly: pickEnv(
      env,
      `${prefix}_PRODUCT_TEAM_MONTHLY`,
      `${altPrefix}_PRODUCT_TEAM_MONTHLY`,
      'DODO_PAYMENTS_PRODUCT_TEAM_MONTHLY',
      'DODO_PRODUCT_TEAM_MONTHLY'
    ),
    team_annual: pickEnv(
      env,
      `${prefix}_PRODUCT_TEAM_ANNUAL`,
      `${altPrefix}_PRODUCT_TEAM_ANNUAL`,
      'DODO_PAYMENTS_PRODUCT_TEAM_ANNUAL',
      'DODO_PRODUCT_TEAM_ANNUAL'
    ),
    growth_monthly: pickEnv(
      env,
      `${prefix}_PRODUCT_GROWTH_MONTHLY`,
      `${altPrefix}_PRODUCT_GROWTH_MONTHLY`,
      'DODO_PAYMENTS_PRODUCT_GROWTH_MONTHLY',
      'DODO_PRODUCT_GROWTH_MONTHLY'
    ),
    growth_annual: pickEnv(
      env,
      `${prefix}_PRODUCT_GROWTH_ANNUAL`,
      `${altPrefix}_PRODUCT_GROWTH_ANNUAL`,
      'DODO_PAYMENTS_PRODUCT_GROWTH_ANNUAL',
      'DODO_PRODUCT_GROWTH_ANNUAL'
    ),
    enterprise_monthly: pickEnv(
      env,
      `${prefix}_PRODUCT_ENTERPRISE_MONTHLY`,
      `${altPrefix}_PRODUCT_ENTERPRISE_MONTHLY`,
      'DODO_PAYMENTS_PRODUCT_ENTERPRISE_MONTHLY',
      'DODO_PRODUCT_ENTERPRISE_MONTHLY'
    ),
    enterprise_annual: pickEnv(
      env,
      `${prefix}_PRODUCT_ENTERPRISE_ANNUAL`,
      `${altPrefix}_PRODUCT_ENTERPRISE_ANNUAL`,
      'DODO_PAYMENTS_PRODUCT_ENTERPRISE_ANNUAL',
      'DODO_PRODUCT_ENTERPRISE_ANNUAL'
    ),
    extra_seat_monthly: pickEnv(
      env,
      `${prefix}_ADDON_EXTRA_SEAT_MONTHLY`,
      `${prefix}_PRODUCT_EXTRA_SEAT_MONTHLY`,
      `${altPrefix}_ADDON_EXTRA_SEAT_MONTHLY`,
      `${altPrefix}_PRODUCT_EXTRA_SEAT_MONTHLY`,
      'DODO_PAYMENTS_ADDON_EXTRA_SEAT_MONTHLY',
      'DODO_PAYMENTS_PRODUCT_EXTRA_SEAT_MONTHLY',
      'DODO_ADDON_EXTRA_SEAT_MONTHLY',
      'DODO_PRODUCT_EXTRA_SEAT_MONTHLY'
    ),
    extra_seat_annual: pickEnv(
      env,
      `${prefix}_ADDON_EXTRA_SEAT_ANNUAL`,
      `${prefix}_PRODUCT_EXTRA_SEAT_ANNUAL`,
      `${altPrefix}_ADDON_EXTRA_SEAT_ANNUAL`,
      `${altPrefix}_PRODUCT_EXTRA_SEAT_ANNUAL`,
      'DODO_PAYMENTS_ADDON_EXTRA_SEAT_ANNUAL',
      'DODO_PAYMENTS_PRODUCT_EXTRA_SEAT_ANNUAL',
      'DODO_ADDON_EXTRA_SEAT_ANNUAL',
      'DODO_PRODUCT_EXTRA_SEAT_ANNUAL'
    ),
    credits_1000: pickEnv(
      env,
      `${prefix}_PRODUCT_CREDITS_1000`,
      `${altPrefix}_PRODUCT_CREDITS_1000`,
      'DODO_PAYMENTS_PRODUCT_CREDITS_1000',
      'DODO_PRODUCT_CREDITS_1000'
    ),
    credits_5000: pickEnv(
      env,
      `${prefix}_PRODUCT_CREDITS_5000`,
      `${altPrefix}_PRODUCT_CREDITS_5000`,
      'DODO_PAYMENTS_PRODUCT_CREDITS_5000',
      'DODO_PRODUCT_CREDITS_5000'
    ),
  };
}

function hasAnySelfServePlanCatalogId(catalogIds: Record<BillingCatalogKey, string>): boolean {
  return Boolean(
    catalogIds.starter_monthly ||
      catalogIds.starter_annual ||
      catalogIds.team_monthly ||
      catalogIds.team_annual ||
      catalogIds.growth_monthly ||
      catalogIds.growth_annual ||
      catalogIds.enterprise_monthly ||
      catalogIds.enterprise_annual
  );
}

/**
 * Resolves payment gateway credentials, base URLs, and product/add-on catalog IDs
 * from `PAYMENT_PROVIDER` / `DODO_PAYMENTS_*` and `PAYMENT_ENVIRONMENT` / `DODO_PAYMENTS_ENVIRONMENT`.
 */
export function resolvePaymentConfig(
  env: NodeJS.ProcessEnv = process.env,
  providerOverride?: PaymentProviderName
): ResolvedPaymentConfig {
  const rawExplicitProvider = String(env.PAYMENT_PROVIDER ?? '').trim();
  let provider = providerOverride ?? normalizePaymentProvider(rawExplicitProvider);
  if (!providerOverride && !rawExplicitProvider) {
    if (pickEnv(env, 'DODO_PAYMENTS_API_KEY', 'DODO_SANDBOX_API_KEY', 'DODO_PRODUCTION_API_KEY', 'DODO_LIVE_API_KEY')) {
      provider = 'dodopayments';
    } else if (pickEnv(env, 'PADDLE_SANDBOX_API_KEY', 'PADDLE_PRODUCTION_API_KEY', 'PADDLE_LIVE_API_KEY')) {
      provider = 'paddle';
    }
  }

  const rawEnv =
    provider === 'dodopayments'
      ? pickEnv(env, 'DODO_PAYMENTS_ENVIRONMENT', 'PAYMENT_ENVIRONMENT', 'PAYMENT_ENV')
      : pickEnv(env, 'PAYMENT_ENVIRONMENT', 'PAYMENT_ENV');
  const paymentEnvironment = normalizePaymentEnvironment(rawEnv);
  const isNodeProduction = String(env.NODE_ENV ?? '').trim().toLowerCase() === 'production';
  const allowSandboxInProd =
    String(env.ALLOW_SANDBOX_PAYMENTS_IN_PROD ?? '').trim().toLowerCase() === 'true';
  const invalidOrSandboxInProd =
    isNodeProduction &&
    (!isRecognizedPaymentEnvironment(rawEnv) ||
      (paymentEnvironment === 'sandbox' && !allowSandboxInProd));
  const isProd = paymentEnvironment === 'production';

  const parsedTimeout = Number.parseInt(String(env.PAYMENT_TIMEOUT_MS || ''), 10);
  const timeoutMs =
    Number.isFinite(parsedTimeout) && parsedTimeout >= 2000 && parsedTimeout <= 60000
      ? parsedTimeout
      : 15000;
  const selfServeFlagEnabled = parseSelfServePaymentEnabled(env);

  if (provider === 'paddle') {
    const apiBaseUrl = isProd
      ? 'https://api.paddle.com'
      : 'https://sandbox-api.paddle.com';
    const apiKey = invalidOrSandboxInProd
      ? ''
      : isProd
        ? pickEnv(env, 'PADDLE_PRODUCTION_API_KEY', 'PADDLE_LIVE_API_KEY')
        : pickEnv(env, 'PADDLE_SANDBOX_API_KEY');
    const webhookSecret = invalidOrSandboxInProd
      ? ''
      : isProd
        ? pickEnv(env, 'PADDLE_PRODUCTION_WEBHOOK_SECRET', 'PADDLE_LIVE_WEBHOOK_SECRET')
        : pickEnv(env, 'PADDLE_SANDBOX_WEBHOOK_SECRET');
    const clientToken = invalidOrSandboxInProd
      ? ''
      : isProd
        ? pickEnv(env, 'PADDLE_PRODUCTION_CLIENT_TOKEN', 'PADDLE_LIVE_CLIENT_TOKEN')
        : pickEnv(env, 'PADDLE_SANDBOX_CLIENT_TOKEN');
    const catalogIds = buildPaddleCatalogIds(env, isProd);
    const configured = Boolean(apiKey) && !invalidOrSandboxInProd;
    const selfServeEnabled =
      !invalidOrSandboxInProd && selfServeFlagEnabled && configured && hasAnySelfServePlanCatalogId(catalogIds);

    return {
      provider,
      paymentEnvironment,
      configured,
      selfServeEnabled,
      timeoutMs,
      apiBaseUrl,
      apiKey,
      webhookSecret,
      clientToken,
      catalogIds,
    };
  }

  if (provider === 'dodopayments') {
    const apiBaseUrl = isProd
      ? 'https://live.dodopayments.com'
      : 'https://test.dodopayments.com';
    const apiKey = invalidOrSandboxInProd
      ? ''
      : isProd
        ? pickEnv(env, 'DODO_PRODUCTION_API_KEY', 'DODO_LIVE_API_KEY', 'DODO_PAYMENTS_API_KEY')
        : pickEnv(env, 'DODO_SANDBOX_API_KEY', 'DODO_PAYMENTS_API_KEY');
    const webhookSecret = invalidOrSandboxInProd
      ? ''
      : isProd
        ? pickEnv(
            env,
            'DODO_PRODUCTION_WEBHOOK_SECRET',
            'DODO_LIVE_WEBHOOK_SECRET',
            'DODO_PRODUCTION_WEBHOOK_KEY',
            'DODO_PAYMENTS_WEBHOOK_KEY',
            'DODO_WEBHOOK_KEY'
          )
        : pickEnv(
            env,
            'DODO_SANDBOX_WEBHOOK_SECRET',
            'DODO_SANDBOX_WEBHOOK_KEY',
            'DODO_PAYMENTS_WEBHOOK_KEY',
            'DODO_WEBHOOK_KEY'
          );
    const catalogIds = buildDodoCatalogIds(env, isProd);
    const configured = Boolean(apiKey) && !invalidOrSandboxInProd;
    const selfServeEnabled =
      !invalidOrSandboxInProd && selfServeFlagEnabled && configured && hasAnySelfServePlanCatalogId(catalogIds);

    return {
      provider,
      paymentEnvironment,
      configured,
      selfServeEnabled,
      timeoutMs,
      apiBaseUrl,
      apiKey,
      webhookSecret,
      clientToken: '',
      catalogIds,
    };
  }

  return {
    provider: 'none',
    paymentEnvironment,
    configured: false,
    selfServeEnabled: false,
    timeoutMs,
    apiBaseUrl: '',
    apiKey: '',
    webhookSecret: '',
    clientToken: '',
    catalogIds: {
      starter_monthly: '',
      starter_annual: '',
      team_monthly: '',
      team_annual: '',
      growth_monthly: '',
      growth_annual: '',
      enterprise_monthly: '',
      enterprise_annual: '',
      extra_seat_monthly: '',
      extra_seat_annual: '',
      credits_1000: '',
      credits_5000: '',
    },
  };
}

export function resolveCatalogItemByExternalId(
  config: ResolvedPaymentConfig,
  externalId?: string | null
): BillingCatalogItemMeta | null {
  const cleanId = String(externalId || '').trim();
  if (!cleanId) return null;
  for (const key of Object.keys(config.catalogIds) as BillingCatalogKey[]) {
    if (config.catalogIds[key] && config.catalogIds[key] === cleanId) {
      return BILLING_CATALOG_META[key];
    }
  }
  return null;
}

export function getPublicPaymentConfig(
  config: ResolvedPaymentConfig = resolvePaymentConfig()
): PublicPaymentConfig {
  const catalogAvailability = {} as Record<BillingCatalogKey, boolean>;
  const catalogLabelsByExternalId: PublicPaymentConfig['catalogLabelsByExternalId'] = {};
  for (const key of Object.keys(config.catalogIds) as BillingCatalogKey[]) {
    const extId = config.catalogIds[key];
    catalogAvailability[key] = Boolean(extId);
    if (extId) {
      const meta = BILLING_CATALOG_META[key];
      catalogLabelsByExternalId[extId] = {
        title: meta.label.replace(/\s*\(\$[^)]+\)$/, ''),
        subtitle: meta.label,
        kind: meta.kind,
      };
    }
  }
  return {
    provider: config.provider,
    paymentEnvironment: config.paymentEnvironment,
    configured: config.configured,
    selfServeEnabled: config.selfServeEnabled,
    clientToken: config.clientToken,
    extraSeatMonthlyCents: 0,
    extraSeatAnnualCents: 0,
    catalogAvailability,
    catalogLabelsByExternalId,
  };
}
