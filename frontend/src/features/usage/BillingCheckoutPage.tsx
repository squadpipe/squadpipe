import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { BrandLogo, BrandMark } from '../../components/shared/BrandMark';
import { apiClient } from '../../config/api.config';
import {
  openPaddleInlineCheckout,
  type PaddleCheckoutEventData,
} from '../../utils/paddleCheckout';

interface BillingConfigPlan {
  code: string;
  name: string;
  description?: string;
  monthlyAiCredits?: number;
  priceMonthlyCents?: number;
  priceAnnualCents?: number;
  includedUsers?: number | null;
  maxUsers?: number | null;
  maxCandidates?: number | null;
  maxStorageMb?: number | null;
  maxAutomationRules?: number | null;
  maxCustomFields?: number | null;
  bulkUploadEnabled?: boolean;
  csvImportEnabled?: boolean;
  customFormsEnabled?: boolean;
  roleBasedRateClearance?: boolean;
  complianceExportsEnabled?: boolean;
  actionCenterAgentEnabled?: boolean;
}

interface BillingConfigPack {
  code: string;
  name: string;
  credits: number;
  priceCents: number;
}

interface BillingConfigData {
  payment: {
    provider: 'none' | 'paddle' | 'dodopayments';
    paymentEnvironment: 'sandbox' | 'production';
    configured: boolean;
    selfServeEnabled: boolean;
    canManageBilling?: boolean;
    clientToken?: string;
    extraSeatMonthlyCents?: number;
    extraSeatAnnualCents?: number;
    catalogLabelsByExternalId?: Record<
      string,
      { title: string; subtitle: string; kind: 'plan' | 'extra_seat' | 'credits' }
    >;
  };
  plans: BillingConfigPlan[];
  creditPacks: BillingConfigPack[];
}

interface BillingCheckoutPageProps {
  onBackToUsage: (checkoutStatus?: 'success' | 'cancelled', transactionId?: string) => void;
}

const FRAME_TARGET_CLASS = 'paddle-inline-checkout-frame';

const PLAN_SUMMARY_TAGLINES: Record<string, string> = {
  starter: 'For solo & boutique US/UK staffing desks managing end-to-end pipelines.',
  growth: 'Built for scaling multi-desk recruitment agencies with workflow automation.',
  enterprise: 'For multi-office & high-volume staffing teams requiring enterprise scale.',
};

function formatCurrencyAmount(value: number | undefined | null, currencyCode = 'USD'): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode || 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  } catch {
    return `$${value.toFixed(2)}`;
  }
}

function formatStorageQuota(maxStorageMb?: number | null): string {
  if (!maxStorageMb || maxStorageMb <= 0) return 'Custom';
  if (maxStorageMb >= 1024) {
    return `${Math.round(maxStorageMb / 1024)} GB`;
  }
  return `${maxStorageMb} MB`;
}

export const BillingCheckoutPage: React.FC<BillingCheckoutPageProps> = ({
  onBackToUsage,
}) => {
  const queryParams = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        transactionId: '',
        paymentStatus: '',
        catalog: '',
        extraSeats: 0,
        balanceCreditCents: 0,
        prevPlan: '',
        planParam: '',
        rawCents: 0,
        discountAmountCents: 0,
        discountPercent: null as number | null,
        discountCode: '',
      };
    }
    const params = new URLSearchParams(window.location.search);
    const transactionId = String(
      params.get('payment_id') ||
        params.get('session_id') ||
        params.get('txn') ||
        params.get('_ptxn') ||
        ''
    ).trim();
    const paymentStatus = String(params.get('status') || '').trim().toLowerCase();
    const catalog = String(params.get('catalog') || '').trim();
    const extraSeats = Math.max(0, Number.parseInt(params.get('seats') || '0', 10) || 0);
    const balanceCreditCents = Math.max(0, Number.parseInt(params.get('credit') || '0', 10) || 0);
    const prevPlan = String(params.get('prevPlan') || '').trim();
    const planParam = String(params.get('plan') || '').trim();
    const rawCents = Math.max(0, Number.parseInt(params.get('rawCents') || '0', 10) || 0);
    const discountAmountCents = Math.max(
      0,
      Number.parseInt(params.get('discountAmt') || '0', 10) || 0
    );
    const discountPctParsed = Number.parseFloat(params.get('discountPct') || '');
    const discountPercent =
      Number.isFinite(discountPctParsed) && discountPctParsed > 0 ? discountPctParsed : null;
    const discountCode = String(params.get('discountCode') || '').trim();
    return {
      transactionId,
      paymentStatus,
      catalog,
      extraSeats,
      balanceCreditCents,
      prevPlan,
      planParam,
      rawCents,
      discountAmountCents,
      discountPercent,
      discountCode,
    };
  }, []);

  const [config, setConfig] = useState<BillingConfigData | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [frameReady, setFrameReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [paymentWarning, setPaymentWarning] = useState<string | null>(null);
  const [checkoutData, setCheckoutData] = useState<PaddleCheckoutEventData | null>(null);
  const [completed, setCompleted] = useState(false);
  const openedTxnRef = useRef<string | null>(null);
  const completionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const loadConfig = async () => {
      setLoadingConfig(true);
      setErrorMessage(null);
      try {
        const res = await apiClient.get('/billing/config');
        if (!active) return;
        setConfig(res.data?.data || null);
      } catch (err: any) {
        if (!active) return;
        setErrorMessage(
          err?.response?.data?.message ||
            err?.message ||
            'Unable to load payment configuration.'
        );
      } finally {
        if (active) setLoadingConfig(false);
      }
    };
    void loadConfig();

    return () => {
      active = false;
      if (completionTimerRef.current) {
        window.clearTimeout(completionTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (loadingConfig || !config || errorMessage) return;

    if (config.payment?.canManageBilling === false) {
      setErrorMessage(
        'You do not have permission to complete workspace billing transactions. Ask the Workspace Super Admin to grant billing management access.'
      );
      return;
    }

    const txnId = queryParams.transactionId;
    if (config.payment?.provider === 'dodopayments') {
      if (queryParams.paymentStatus === 'failed' || queryParams.paymentStatus === 'cancelled') {
        onBackToUsage('cancelled', txnId || undefined);
        return;
      }
      if (txnId) {
        apiClient
          .post('/billing/sync-transaction', { transactionId: txnId })
          .then(() => {
            setCompleted(true);
            completionTimerRef.current = window.setTimeout(() => {
              onBackToUsage('success', txnId);
            }, 600);
          })
          .catch(() => {
            onBackToUsage('success', txnId);
          });
      } else {
        onBackToUsage();
      }
      return;
    }

    if (!txnId) {
      setErrorMessage('Missing checkout transaction ID. Please start checkout from Billing & Plans.');
      return;
    }

    const clientToken = config.payment?.clientToken?.trim() || '';
    if (config.payment?.provider !== 'paddle' || !clientToken) {
      setErrorMessage(
        'Checkout provider is not configured on this server. Return to Billing & Plans to check configuration.'
      );
      return;
    }

    const renderKey = `${txnId}:${config.payment.paymentEnvironment}:${clientToken}`;
    if (openedTxnRef.current === renderKey) return;
    openedTxnRef.current = renderKey;

    const successUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}/billing?checkout=success&txn=${encodeURIComponent(txnId)}`
        : undefined;

    void openPaddleInlineCheckout({
      transactionId: txnId,
      environment: config.payment.paymentEnvironment || 'sandbox',
      clientToken,
      frameTarget: FRAME_TARGET_CLASS,
      frameInitialHeight: 340,
      theme: 'light',
      variant: 'one-page',
      successUrl,
      onLoaded: (data) => {
        setCheckoutData(data || null);
        setFrameReady(true);
      },
      onUpdated: (data) => {
        setCheckoutData(data || null);
      },
      onCompleted: async (data) => {
        setCheckoutData(data || null);
        setPaymentWarning(null);
        setCompleted(true);
        const completedTxnId = String(data?.transaction_id || txnId).trim();
        await apiClient
          .post('/billing/sync-transaction', { transactionId: completedTxnId })
          .catch(() => null);
        completionTimerRef.current = window.setTimeout(() => {
          onBackToUsage('success', completedTxnId);
        }, 900);
      },
      onClosed: () => {
        onBackToUsage('cancelled', txnId);
      },
      onPaymentFailed: (msg) => {
        setPaymentWarning(msg);
      },
      onError: (msg) => {
        setErrorMessage(msg);
      },
    }).catch((err: any) => {
      setErrorMessage(err?.message || 'Failed to load Paddle Checkout.');
    });
  }, [loadingConfig, config, queryParams.transactionId, errorMessage, onBackToUsage]);

  const liveItems = Array.isArray(checkoutData?.items) ? checkoutData.items : [];

  const resolvedProductContext = useMemo(() => {
    if (!config) return null;

    let catalogKey = queryParams.catalog;
    if (!catalogKey && liveItems.length > 0) {
      for (const item of liveItems) {
        const mapped = item.price_id
          ? config.payment?.catalogLabelsByExternalId?.[item.price_id]
          : undefined;
        const titleLower = String(mapped?.title || item.price_name || '').toLowerCase();
        if (mapped?.kind === 'credits') {
          if (titleLower.includes('5,000') || titleLower.includes('5000')) catalogKey = 'credits_5000';
          else if (titleLower.includes('1,000') || titleLower.includes('1000')) catalogKey = 'credits_1000';
          break;
        }
        if (mapped?.kind === 'extra_seat') {
          catalogKey = 'extra_seats';
          break;
        }
        if (mapped?.kind === 'plan') {
          const isYr = item.billing_cycle?.interval === 'year' || titleLower.includes('annual');
          const suffix = isYr ? 'annual' : 'monthly';
          if (titleLower.includes('starter')) catalogKey = `starter_${suffix}`;
          else if (titleLower.includes('growth')) catalogKey = `growth_${suffix}`;
          else if (titleLower.includes('enterprise')) catalogKey = `enterprise_${suffix}`;
          break;
        }
      }
    }

    if (!catalogKey) return null;

    const pack = config.creditPacks.find((p) => p.code === catalogKey);
    if (pack) {
      return {
        kind: 'credits' as const,
        kicker: 'One-Time AI Credit Top-Up',
        title: `SquadPipe ${pack.name}`,
        tagline: 'Non-expiring SquadAI credits added immediately to your workspace wallet.',
        periodSuffix: 'one-time',
        intervalLabel: 'One-time purchase · Never expires',
        baseAmountUsd: pack.priceCents / 100,
        extraSeatCount: 0,
        extraSeatSubtotalUsd: 0,
        totalFallbackUsd: pack.priceCents / 100,
        features: [
          `+${pack.credits.toLocaleString()} SquadAI credits credited immediately`,
          'Never expires — automatically used after monthly plan credits',
          'Covers CV parsing, capability checks, matching & client pitches',
        ],
      };
    }

    if (catalogKey === 'extra_seats') {
      const [planCode, interval] = (queryParams.planParam || '').split('_');
      const matchedPlan = config.plans.find((p) => p.code === planCode);
      const isAnnual = interval === 'annual';
      const seatMonthlyCents = config.payment?.extraSeatMonthlyCents || 3500;
      const seatAnnualCents = config.payment?.extraSeatAnnualCents || 34800;
      const seatUnitCents = isAnnual ? seatAnnualCents : seatMonthlyCents;
      const addedSeats = Math.max(1, queryParams.extraSeats || 1);
      const fallbackSubtotalCents =
        queryParams.rawCents > 0 ? queryParams.rawCents : addedSeats * seatUnitCents;

      return {
        kind: 'extra_seats' as const,
        kicker: 'Workspace Team Seat Add-On',
        title: `+${addedSeats} Extra Team Seat${addedSeats === 1 ? '' : 's'}`,
        tagline: `Prorated add-on to your ${matchedPlan?.name ? `${matchedPlan.name} ` : ''}workspace subscription (${isAnnual ? 'Annual' : 'Monthly'}).`,
        periodSuffix: 'one-time prorated',
        intervalLabel: 'Prorated today · Syncs with existing billing cycle',
        baseAmountUsd: fallbackSubtotalCents / 100,
        extraSeatCount: addedSeats,
        extraSeatSubtotalUsd: fallbackSubtotalCents / 100,
        extraSeatUnitUsd: seatUnitCents / 100,
        totalFallbackUsd: fallbackSubtotalCents / 100,
        features: [
          `+${addedSeats} additional team seat${addedSeats === 1 ? '' : 's'} unlocked upon payment confirmation`,
          `Existing ${matchedPlan?.name || 'workspace'} plan rate, cycle & discounts remain unchanged`,
          'Prorated through the end of your current billing period',
        ],
      };
    }

    const [planCode, interval] = catalogKey.split('_');
    const plan = config.plans.find((p) => p.code === planCode);
    if (!plan) return null;

    const isAnnual = interval === 'annual';
    const baseCents = isAnnual
      ? plan.priceAnnualCents ?? (plan.priceMonthlyCents || 0) * 12
      : plan.priceMonthlyCents || 0;
    const seatMonthlyCents = config.payment?.extraSeatMonthlyCents || 3500;
    const seatAnnualCents = config.payment?.extraSeatAnnualCents || 34800;
    const seatUnitCents = isAnnual ? seatAnnualCents : seatMonthlyCents;
    const extraSeatCents = queryParams.extraSeats * seatUnitCents;

    const features: string[] = [];
    if (plan.includedUsers) {
      features.push(
        plan.maxUsers && plan.maxUsers > plan.includedUsers
          ? `${plan.includedUsers} user seats included (expandable up to ${plan.maxUsers})`
          : `${plan.includedUsers} team member seats included`
      );
    }
    if (plan.maxCandidates) {
      features.push(
        `${plan.maxCandidates.toLocaleString()} candidates · ${formatStorageQuota(plan.maxStorageMb)} CV storage`
      );
    }
    if (plan.monthlyAiCredits) {
      features.push(
        `${plan.monthlyAiCredits.toLocaleString()} SquadAI credits / month (resets monthly)`
      );
    }
    if (plan.customFormsEnabled) {
      features.push(
        plan.complianceExportsEnabled
          ? 'Custom intake forms, unlimited rules & compliance exports'
          : 'Custom intake forms & unlimited workflow rules'
      );
    } else if (plan.bulkUploadEnabled || plan.actionCenterAgentEnabled) {
      features.push('Bulk CV queue, CSV import & AI Action Center');
    }
    features.push(
      plan.roleBasedRateClearance
        ? 'Role-based bill/pay rate clearance & commercial controls'
        : 'Commercial rate masking & billable placement tracking'
    );

    return {
      kind: 'plan' as const,
      kicker:
        queryParams.balanceCreditCents > 0
          ? `Prorated Plan Upgrade · ${isAnnual ? 'Annual' : 'Monthly'}`
          : `${isAnnual ? 'Annual' : 'Monthly'} Workspace Plan`,
      title: `SquadPipe ${plan.name} (${isAnnual ? 'Annual' : 'Monthly'})`,
      tagline:
        PLAN_SUMMARY_TAGLINES[plan.code] ||
        'Full IT recruitment pipeline, bench rosters & billable placements.',
      periodSuffix: isAnnual ? '/yr' : '/mo',
      intervalLabel: isAnnual ? 'Billed annually · cancel anytime' : 'Billed monthly · cancel anytime',
      baseAmountUsd: baseCents / 100,
      extraSeatCount: queryParams.extraSeats,
      extraSeatSubtotalUsd: extraSeatCents / 100,
      extraSeatUnitUsd: seatUnitCents / 100,
      totalFallbackUsd: (baseCents + extraSeatCents) / 100,
      features,
    };
  }, [
    config,
    queryParams.catalog,
    queryParams.extraSeats,
    queryParams.balanceCreditCents,
    queryParams.planParam,
    queryParams.rawCents,
    liveItems,
  ]);

  const currencyCode = checkoutData?.currency_code || 'USD';
  const liveTotals = checkoutData?.totals;
  const formattedTotals = checkoutData?.formatted_totals;
  const isDodoProvider = config?.payment?.provider !== 'paddle';
  const merchantOfRecordLabel = isDodoProvider ? 'Dodo Payments' : 'Paddle.com';
  const balanceAdjustmentUsd = queryParams.balanceCreditCents / 100;
  const addonDiscountUsd = queryParams.discountAmountCents / 100;
  const fallbackDueTodayUsd = resolvedProductContext
    ? Math.max(0, resolvedProductContext.totalFallbackUsd - balanceAdjustmentUsd - addonDiscountUsd)
    : 0;
  const hasBalanceAdjustment =
    queryParams.balanceCreditCents > 0 ||
    queryParams.discountAmountCents > 0 ||
    (liveTotals?.discount !== undefined && liveTotals.discount > 0);

  const heroTitle = useMemo(() => {
    if (resolvedProductContext?.title) return resolvedProductContext.title;
    const firstItem = liveItems[0];
    const mapped = firstItem?.price_id
      ? config?.payment?.catalogLabelsByExternalId?.[firstItem.price_id]
      : undefined;
    if (mapped?.title) return `SquadPipe ${mapped.title}`;
    const rawProd = String(firstItem?.product?.name || '').trim();
    if (rawProd && rawProd.toLowerCase() !== 'squadpipe') return rawProd;
    return 'SquadPipe Subscription';
  }, [resolvedProductContext, liveItems, config]);

  const heroPriceText = useMemo(() => {
    const firstItem = liveItems[0];
    if (firstItem?.formatted_totals?.subtotal) return firstItem.formatted_totals.subtotal;
    if (typeof firstItem?.totals?.subtotal === 'number') {
      return formatCurrencyAmount(firstItem.totals.subtotal, currencyCode);
    }
    if (resolvedProductContext) {
      return formatCurrencyAmount(resolvedProductContext.baseAmountUsd, currencyCode);
    }
    return null;
  }, [liveItems, resolvedProductContext, currencyCode]);

  if (completed) {
    return (
      <div className="min-h-screen bg-[#FAFAFA] flex flex-col">
        <header className="bg-[#141615] border-b border-white/[0.08] px-6 h-14 flex items-center justify-between">
          <BrandLogo size="sm" surface="dark" />
          <span className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 font-medium">
            <Lock className="w-3 h-3 text-[#4DA89C]" />
            <span>Secured by {merchantOfRecordLabel}</span>
          </span>
        </header>
        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200/90 rounded-2xl p-8 text-center shadow-sm space-y-4">
            <div className="w-12 h-12 rounded-full bg-brand-50 border border-brand-200 text-brand-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-lg font-bold text-slate-900">Payment Successful</h1>
              <p className="text-xs text-slate-600 leading-relaxed">
                Your transaction has been confirmed. Redirecting to Billing &amp; Plans to activate your updated workspace quotas...
              </p>
            </div>
            <button
              type="button"
              onClick={() => onBackToUsage('success', queryParams.transactionId)}
              className="w-full h-10 px-4 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs transition-colors cursor-pointer"
            >
              Return to Billing &amp; Plans
            </button>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col lg:grid lg:grid-cols-12 bg-white">
      {/* Left 50%: Sticky Obsidian + Deep Spruce Pine SquadPipe Product & Order Summary */}
      <aside
        className="lg:col-span-6 lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto bg-[#121413] text-white border-b lg:border-b-0 lg:border-r border-white/[0.08] flex flex-col relative"
        style={{
          backgroundImage:
            'radial-gradient(circle at 10% 6%, rgba(15, 92, 86, 0.28), transparent 46%), radial-gradient(circle at 90% 94%, rgba(15, 92, 86, 0.14), transparent 42%), radial-gradient(rgba(255, 255, 255, 0.045) 1px, transparent 1px)',
          backgroundSize: '100% 100%, 100% 100%, 24px 24px',
        }}
      >
        <div className="max-w-[480px] w-full mx-auto px-6 sm:px-9 py-6 lg:py-9 flex flex-col gap-5 relative z-10">
          {/* Top Cluster: Header + Plan Hero + Features + Unified Order Summary */}
          <div className="space-y-5">
            {/* Brand + Back Navigation */}
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-white/[0.07]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={() => onBackToUsage('cancelled', queryParams.transactionId)}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span className="underline underline-offset-4 decoration-slate-500 hover:decoration-white">
                    Back
                  </span>
                </button>
                <div className="h-4 w-px bg-white/10" aria-hidden="true" />
                <BrandLogo size="sm" surface="dark" />
              </div>

              {config?.payment?.paymentEnvironment === 'sandbox' && (
                <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[11px] font-semibold shrink-0">
                  Sandbox Test Mode
                </span>
              )}
            </div>

            {/* Clean Product Hero Header */}
            <div className="space-y-3">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#0F5C56]/25 border border-[#4DA89C]/35 text-[11px] font-semibold text-[#8ABFB1]">
                <Sparkles className="w-3 h-3 text-[#4DA89C]" />
                <span>{resolvedProductContext?.kicker || 'SquadPipe Checkout'}</span>
              </div>

              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#1C211F] border border-white/[0.12] p-1.5 flex items-center justify-center shrink-0 shadow-sm mt-0.5">
                  <BrandMark className="w-full h-full rounded-[4px]" surface="dark" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-baseline justify-between gap-3 flex-wrap">
                    <h1 className="text-lg sm:text-[21px] font-bold tracking-tight text-white leading-snug">
                      {heroTitle}
                    </h1>
                    {heroPriceText && (
                      <div className="flex items-baseline gap-1 shrink-0">
                        <span className="text-lg sm:text-[21px] font-extrabold font-mono tabular-nums text-white">
                          {heroPriceText}
                        </span>
                        {resolvedProductContext?.periodSuffix && (
                          <span className="text-xs text-slate-400 font-medium">
                            {resolvedProductContext.periodSuffix}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                    {resolvedProductContext?.tagline ||
                      'IT recruitment pipeline, bench rosters, and SquadAI matching in one workspace.'}
                  </p>
                </div>
              </div>
            </div>

            {/* Included Plan / Pack Capabilities */}
            {resolvedProductContext && resolvedProductContext.features.length > 0 && (
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.08] p-4 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8ABFB1]">
                    What&apos;s Included
                  </span>
                  <span className="text-[11px] text-slate-400">
                    {resolvedProductContext.kind === 'credits'
                      ? 'Never expires'
                      : resolvedProductContext.kind === 'extra_seats'
                        ? 'Instant seat access'
                        : 'Full workspace access'}
                  </span>
                </div>
                <ul className="space-y-1.5">
                  {resolvedProductContext.features.map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2.5 text-xs text-slate-200 leading-snug"
                    >
                      <span className="w-4 h-4 rounded-full bg-[#0F5C56]/45 border border-[#4DA89C]/40 flex items-center justify-center shrink-0 mt-0.5">
                        <Check className="w-2.5 h-2.5 text-[#8ABFB1]" />
                      </span>
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {queryParams.balanceCreditCents > 0 && (
              <div className="rounded-xl bg-[#0F5C56]/25 border border-[#4DA89C]/35 px-3.5 py-2.5 text-[11px] text-[#DCECE7] leading-relaxed">
                <strong className="text-white">Prorated upgrade:</strong> Unused balance credit from{' '}
                {queryParams.prevPlan || 'your current plan'} is applied automatically below.
              </div>
            )}

            {/* Unified Order Summary & Tax Breakdown Card */}
            <div className="rounded-xl bg-[#0D0F0E]/90 border border-white/[0.09] overflow-hidden">
              {/* Itemized Line Items (only shown when order has 2+ items such as Base Plan + Extra Seats) */}
              {liveItems.length > 1 ? (
                <div className="divide-y divide-white/[0.06] border-b border-white/[0.07]">
                  {liveItems.map((item, idx) => {
                    const mapped = item.price_id
                      ? config?.payment?.catalogLabelsByExternalId?.[item.price_id]
                      : undefined;
                    const rawName = String(item.price_name || '').trim();
                    const looksInternalPriceName =
                      !rawName || /^PRICE_/i.test(rawName) || /^\d+$/.test(rawName);
                    const rawProd = String(item.product?.name || '').trim();
                    const itemTitle =
                      mapped?.title ||
                      (!looksInternalPriceName
                        ? rawName
                        : rawProd && rawProd.toLowerCase() !== 'squadpipe'
                          ? rawProd
                          : idx === 0 && resolvedProductContext?.title
                            ? resolvedProductContext.title
                            : 'Subscription Item');

                    return (
                      <div
                        key={`${item.price_id || idx}`}
                        className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-100 truncate">
                            {itemTitle}
                            {(item.quantity ?? 1) > 1 ? ` × ${item.quantity}` : ''}
                          </div>
                          <div className="text-[11px] text-slate-400">
                            {item.billing_cycle?.interval
                              ? `Billed every ${
                                  item.billing_cycle.frequency && item.billing_cycle.frequency > 1
                                    ? `${item.billing_cycle.frequency} `
                                    : ''
                                }${item.billing_cycle.interval}`
                              : 'One-time charge'}
                          </div>
                        </div>
                        <span className="font-mono font-semibold text-white shrink-0 tabular-nums">
                          {item.formatted_totals?.subtotal ||
                            formatCurrencyAmount(item.totals?.subtotal, currencyCode)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : resolvedProductContext &&
                resolvedProductContext.kind === 'plan' &&
                resolvedProductContext.extraSeatCount > 0 ? (
                <div className="divide-y divide-white/[0.06] border-b border-white/[0.07]">
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-medium text-slate-100">{heroTitle}</div>
                      <div className="text-[11px] text-slate-400">Base workspace plan</div>
                    </div>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {formatCurrencyAmount(resolvedProductContext.baseAmountUsd, currencyCode)}
                    </span>
                  </div>
                  <div className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-medium text-slate-100">
                        Extra Team Seats × {resolvedProductContext.extraSeatCount}
                      </div>
                      <div className="text-[11px] text-slate-400">
                        {formatCurrencyAmount(resolvedProductContext.extraSeatUnitUsd, currencyCode)}/seat{' '}
                        {resolvedProductContext.periodSuffix}
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {formatCurrencyAmount(resolvedProductContext.extraSeatSubtotalUsd, currencyCode)}
                    </span>
                  </div>
                </div>
              ) : null}

              {/* Subtotal, Discount / Credit & Tax */}
              <div className="px-4 py-3 space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {formattedTotals?.subtotal ||
                      (liveTotals
                        ? formatCurrencyAmount(liveTotals.subtotal, currencyCode)
                        : resolvedProductContext
                          ? formatCurrencyAmount(resolvedProductContext.totalFallbackUsd, currencyCode)
                          : 'Calculating...')}
                  </span>
                </div>

                {hasBalanceAdjustment && (
                  <div className="flex items-center justify-between text-[#8ABFB1] font-medium">
                    <span>
                      {queryParams.balanceCreditCents > 0
                        ? `Balance Credit${queryParams.prevPlan ? ` (${queryParams.prevPlan})` : ''}`
                        : `Discount${
                            checkoutData?.discount?.code || queryParams.discountCode
                              ? ` (${checkoutData?.discount?.code || queryParams.discountCode})`
                              : ''
                          }${queryParams.discountPercent ? ` · ${queryParams.discountPercent}% off` : ''}`}
                    </span>
                    <span className="font-mono tabular-nums">
                      -
                      {liveTotals?.discount !== undefined && liveTotals.discount > 0
                        ? formattedTotals?.discount || formatCurrencyAmount(liveTotals.discount, currencyCode)
                        : formatCurrencyAmount(
                            queryParams.balanceCreditCents > 0 ? balanceAdjustmentUsd : addonDiscountUsd,
                            currencyCode
                          )}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between text-slate-400">
                  <span>Estimated Tax / VAT / GST</span>
                  <span className="font-mono tabular-nums text-slate-200">
                    {formattedTotals?.tax ||
                      (liveTotals
                        ? formatCurrencyAmount(liveTotals.tax, currencyCode)
                        : 'Calculated by address')}
                  </span>
                </div>
              </div>

              {/* Total Due Today */}
              <div className="px-4 py-3.5 bg-[#0F5C56]/15 border-t border-[#4DA89C]/25 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-bold text-white">Total Due Today</div>
                  <div className="text-[11px] text-slate-300/90 mt-0.5">
                    {checkoutData?.formatted_recurring_totals?.total && resolvedProductContext?.periodSuffix
                      ? `Then ${checkoutData.formatted_recurring_totals.total}${resolvedProductContext.periodSuffix} · Cancel anytime`
                      : resolvedProductContext?.intervalLabel || 'Calculated automatically'}
                  </div>
                </div>
                <span className="font-mono tabular-nums text-xl font-extrabold text-white shrink-0">
                  {formattedTotals?.total ||
                    (liveTotals
                      ? formatCurrencyAmount(liveTotals.total, currencyCode)
                      : resolvedProductContext
                        ? formatCurrencyAmount(fallbackDueTodayUsd, currencyCode)
                        : '—')}
                </span>
              </div>
            </div>
          </div>

          {/* Bottom Merchant Trust Note */}
          <div className="flex items-start gap-2 pt-3 border-t border-white/[0.06] text-[11px] text-slate-400 leading-relaxed">
            <ShieldCheck className="w-4 h-4 text-[#4DA89C] shrink-0 mt-0.5" />
            <span>
              Merchant of Record: <strong className="text-slate-200">{merchantOfRecordLabel}</strong>. Global VAT, GST &amp; US sales tax are calculated from your billing address.
            </span>
          </div>
        </div>
      </aside>

      {/* Right 50%: Clean White Hosted Inline Payment Column */}
      <main className="lg:col-span-6 bg-white text-slate-900 flex flex-col">
        <div className="max-w-[500px] w-full mx-auto px-6 sm:px-10 py-6 lg:py-9 flex flex-col gap-5">
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-brand-50 border border-brand-100 text-brand-600 flex items-center justify-center">
                  <CreditCard className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Payment Details</h2>
                  <p className="text-[11px] text-slate-500">
                    Complete billing details below to activate immediately
                  </p>
                </div>
              </div>
              <div className="text-right shrink-0">
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-brand-700">
                  <Lock className="w-3 h-3" />
                  <span>Encrypted</span>
                </span>
                {queryParams.transactionId && (
                  <div className="text-[10px] text-slate-400 font-mono mt-0.5">
                    {`${queryParams.transactionId.slice(0, 14)}…`}
                  </div>
                )}
              </div>
            </div>

            {paymentWarning && !errorMessage && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 flex items-start justify-between gap-3 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <div className="font-bold">Payment Not Completed</div>
                    <p className="mt-0.5 leading-relaxed">{paymentWarning}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onBackToUsage('cancelled', queryParams.transactionId)}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-[11px] font-semibold shrink-0 cursor-pointer"
                >
                  Cancel &amp; Go Back
                </button>
              </div>
            )}

            {errorMessage ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
                <div className="flex items-start gap-2.5 text-rose-800">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <div className="space-y-1 text-xs">
                    <div className="font-bold">Unable to Load Payment Form</div>
                    <p className="leading-relaxed">{errorMessage}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onBackToUsage()}
                  className="px-3.5 py-2 rounded-lg bg-white border border-rose-200 text-rose-800 hover:bg-rose-100 text-xs font-semibold cursor-pointer"
                >
                  Return to Billing &amp; Plans
                </button>
              </div>
            ) : (
              <div className="relative">
                {(loadingConfig || !frameReady) && (
                  <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-xs text-slate-500">
                    <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                    <span>Loading secure payment form...</span>
                  </div>
                )}
                <div
                  id={FRAME_TARGET_CLASS}
                  className={`${FRAME_TARGET_CLASS} w-full`}
                />
              </div>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap text-[11px] text-slate-400">
            <span>Workspace access activates automatically upon confirmation.</span>
            <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
              <Lock className="w-3 h-3 text-brand-600" />
              <span>Powered by {merchantOfRecordLabel}</span>
            </span>
          </div>
        </div>
      </main>
    </div>
  );
};
