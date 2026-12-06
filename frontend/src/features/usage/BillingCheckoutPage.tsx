import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Loader2,
  Lock,
  Mail,
  X,
} from 'lucide-react';
import { BrandLogo, BrandMark } from '../../components/shared/BrandMark';
import { apiClient } from '../../config/api.config';
import {
  openPaddleInlineCheckout,
  type PaddleCheckoutEventData,
} from '../../utils/paddleCheckout';
import {
  readCheckoutContextCache,
  type CheckoutSessionContext,
} from './billingTypes';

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
  starter: 'For solo & boutique staffing desks managing up to 3 recruiters end-to-end.',
  team: 'For growing 4-6 person staffing desks needing custom intake forms and extra rules.',
  growth: 'Built for scaling multi-desk recruitment agencies with unlimited workflow automation.',
  enterprise: 'For high-volume multi-office staffing teams up to 24 seats.',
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
  const urlParams = useMemo(() => {
    if (typeof window === 'undefined') {
      return {
        transactionId: '',
        paymentStatus: '',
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
    return {
      transactionId,
      paymentStatus,
    };
  }, []);

  const [sessionContext, setSessionContext] = useState<CheckoutSessionContext>(() => {
    const cached = readCheckoutContextCache(urlParams.transactionId);
    return (
      cached || {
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
      }
    );
  });

  const queryParams = useMemo(
    () => ({
      transactionId: urlParams.transactionId,
      paymentStatus: urlParams.paymentStatus,
      catalog: sessionContext.catalog || '',
      extraSeats: Math.max(0, sessionContext.extraSeats || 0),
      balanceCreditCents: Math.max(0, sessionContext.balanceCreditCents || 0),
      prevPlan: sessionContext.prevPlan || '',
      planParam: sessionContext.planParam || '',
      rawCents: Math.max(0, sessionContext.rawCents || 0),
      discountAmountCents: Math.max(0, sessionContext.discountAmountCents || 0),
      discountPercent:
        typeof sessionContext.discountPercent === 'number' &&
          Number.isFinite(sessionContext.discountPercent) &&
          sessionContext.discountPercent > 0
          ? sessionContext.discountPercent
          : null,
      discountCode: sessionContext.discountCode || '',
      lockUpgradeCreditDiscount: Boolean(
        sessionContext.lockUpgradeCreditDiscount || (sessionContext.balanceCreditCents || 0) > 0
      ),
    }),
    [urlParams.transactionId, urlParams.paymentStatus, sessionContext]
  );

  const [config, setConfig] = useState<BillingConfigData | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [frameReady, setFrameReady] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [paymentWarning, setPaymentWarning] = useState<{
    title: string;
    message: string;
    isValidation?: boolean;
  } | null>(null);
  const [checkoutData, setCheckoutData] = useState<PaddleCheckoutEventData | null>(null);
  const [completed, setCompleted] = useState(false);
  const [completedTxnId, setCompletedTxnId] = useState('');
  const [completedAt, setCompletedAt] = useState<Date | null>(null);
  const [redirectSecondsLeft, setRedirectSecondsLeft] = useState(5);
  const [recalculatingTax, setRecalculatingTax] = useState(false);
  const [submittingPayment, setSubmittingPayment] = useState(false);
  const frameReadyRef = useRef(false);
  const completedRef = useRef(false);
  const onBackToUsageRef = useRef(onBackToUsage);
  onBackToUsageRef.current = onBackToUsage;
  const openedTxnRef = useRef<string | null>(null);
  const taxPulseTimerRef = useRef<number | null>(null);
  const lastTotalsRef = useRef<{ tax?: number; total?: number } | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !urlParams.transactionId || urlParams.paymentStatus) {
      return;
    }
    const expectedSearch = `?txn=${encodeURIComponent(urlParams.transactionId)}`;
    if (window.location.search !== expectedSearch) {
      window.history.replaceState(null, '', `/checkout${expectedSearch}`);
    }
  }, [urlParams.transactionId, urlParams.paymentStatus]);

  useEffect(() => {
    let active = true;
    const loadConfig = async () => {
      setLoadingConfig(true);
      setErrorMessage(null);
      try {
        const shouldFetchContext = Boolean(urlParams.transactionId && !urlParams.paymentStatus);
        const [configResult, contextResult] = await Promise.allSettled([
          apiClient.get('/billing/config'),
          shouldFetchContext
            ? apiClient.get('/billing/checkout-context', {
              params: { txn: urlParams.transactionId },
            })
            : Promise.resolve(null),
        ]);
        if (!active) return;

        if (configResult.status === 'rejected') {
          throw configResult.reason;
        }
        const loadedConfig = (configResult.value?.data?.data || null) as BillingConfigData | null;
        setConfig(loadedConfig);

        if (loadedConfig?.payment?.provider === 'paddle' && shouldFetchContext) {
          if (contextResult.status === 'rejected') {
            const err: any = contextResult.reason;
            const errStatus = err?.response?.status;
            // Block explicitly on invalid/unauthorized/missing transactions; allow graceful fallback on transient 5xx/rate-limit blips
            if (errStatus === 400 || errStatus === 401 || errStatus === 403 || errStatus === 404) {
              setErrorMessage(
                err?.response?.data?.message ||
                err?.message ||
                'Unable to load checkout session.'
              );
              return;
            }
          } else {
            const serverCtx = contextResult.value?.data?.data as CheckoutSessionContext | undefined;
            if (serverCtx) {
              if (serverCtx.quoteExpired) {
                setErrorMessage(
                  'This upgrade checkout quote has expired (quotes remain valid for 2 hours). Return to Billing & Plans to generate a fresh quote with your current proration credit.'
                );
                return;
              }
              setSessionContext(serverCtx);
            }
          }
        }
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
      if (taxPulseTimerRef.current) {
        window.clearTimeout(taxPulseTimerRef.current);
      }
    };
  }, [urlParams.transactionId, urlParams.paymentStatus]);

  useEffect(() => {
    if (!completed) return;
    let remaining = 5;
    setRedirectSecondsLeft(remaining);
    const targetTxnId = completedTxnId || queryParams.transactionId;
    const intervalId = window.setInterval(() => {
      remaining -= 1;
      if (remaining <= 0) {
        window.clearInterval(intervalId);
        onBackToUsageRef.current('success', targetTxnId);
        return;
      }
      setRedirectSecondsLeft(remaining);
    }, 1000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [completed, completedTxnId, queryParams.transactionId]);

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
            completedRef.current = true;
            setCompletedTxnId(txnId);
            setCompletedAt(new Date());
            setCompleted(true);
          })
          .catch(() => {
            completedRef.current = true;
            setCompletedTxnId(txnId);
            setCompletedAt(new Date());
            setCompleted(true);
          });
      } else {
        onBackToUsageRef.current();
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

    const lockUpgradeCreditDiscount = queryParams.lockUpgradeCreditDiscount;
    const customerAuthToken = sessionContext.customerAuthToken || null;
    const renderKey = `${txnId}:${config.payment.paymentEnvironment}:${clientToken}:${lockUpgradeCreditDiscount ? 'credit-locked' : 'std'}:${customerAuthToken ? 'auth' : 'anon'}`;
    if (openedTxnRef.current === renderKey) return;
    openedTxnRef.current = renderKey;

    void openPaddleInlineCheckout({
      transactionId: txnId,
      customerAuthToken,
      environment: config.payment.paymentEnvironment || 'sandbox',
      clientToken,
      frameTarget: FRAME_TARGET_CLASS,
      frameInitialHeight: 340,
      theme: 'light',
      variant: 'one-page',
      showAddDiscounts: lockUpgradeCreditDiscount ? false : true,
      allowDiscountRemoval: lockUpgradeCreditDiscount ? false : true,
      onLoaded: (data) => {
        setCheckoutData(data || null);
        lastTotalsRef.current = {
          tax: data?.totals?.tax,
          total: data?.totals?.total,
        };
        frameReadyRef.current = true;
        setFrameReady(true);
        setRecalculatingTax(false);
        setSubmittingPayment(false);
        setPaymentWarning(null);
      },
      onUpdated: (data, eventName) => {
        if (data) {
          setCheckoutData(data);
          if (data.totals) {
            const prev = lastTotalsRef.current;
            const totalsChanged = Boolean(
              prev && (prev.tax !== data.totals.tax || prev.total !== data.totals.total)
            );
            lastTotalsRef.current = {
              tax: data.totals.tax,
              total: data.totals.total,
            };
            if (totalsChanged) {
              setRecalculatingTax(true);
              if (taxPulseTimerRef.current) {
                window.clearTimeout(taxPulseTimerRef.current);
              }
              taxPulseTimerRef.current = window.setTimeout(() => {
                setRecalculatingTax(false);
              }, 550);
            }
          }
        }
        if (eventName === 'checkout.payment.initiated') {
          setSubmittingPayment(true);
        } else if (eventName === 'checkout.payment.dismissed') {
          setSubmittingPayment(false);
        }
        if (
          eventName === 'checkout.customer.updated' ||
          eventName === 'checkout.discount.applied' ||
          eventName === 'checkout.discount.removed' ||
          eventName === 'checkout.items.updated' ||
          eventName === 'checkout.payment.selected' ||
          eventName === 'checkout.payment.initiated'
        ) {
          setPaymentWarning(null);
        }
      },
      onCompleted: async (data) => {
        const resolvedCompletedTxnId = String(data?.transaction_id || txnId).trim();
        completedRef.current = true;
        setCheckoutData(data || null);
        setSubmittingPayment(false);
        setRecalculatingTax(false);
        setPaymentWarning(null);
        setCompletedTxnId(resolvedCompletedTxnId);
        setCompletedAt(new Date());
        setCompleted(true);
        await apiClient
          .post('/billing/sync-transaction', { transactionId: resolvedCompletedTxnId })
          .catch(() => null);
      },
      onClosed: () => {
        setSubmittingPayment(false);
        if (completedRef.current) return;
        onBackToUsageRef.current('cancelled', txnId);
      },
      onPaymentFailed: (msg) => {
        setSubmittingPayment(false);
        setRecalculatingTax(false);
        setPaymentWarning({
          title: 'Payment Not Completed',
          message: msg,
        });
      },
      onValidationError: (msg) => {
        setSubmittingPayment(false);
        setRecalculatingTax(false);
        setPaymentWarning({
          title: 'Please Check Your Details',
          message: msg,
          isValidation: true,
        });
      },
      onError: (msg) => {
        setSubmittingPayment(false);
        setRecalculatingTax(false);
        if (frameReadyRef.current) {
          setPaymentWarning({
            title: 'Please Check Your Details',
            message: msg,
            isValidation: true,
          });
        } else {
          setErrorMessage(msg);
        }
      },
    }).catch((err: any) => {
      setErrorMessage(err?.message || 'Unable to load payment form.');
    });
  }, [
    loadingConfig,
    config,
    queryParams.transactionId,
    queryParams.lockUpgradeCreditDiscount,
    sessionContext.customerAuthToken,
    errorMessage,
  ]);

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
      const rawParam = queryParams.planParam || '';
      const isBrandNewSeparateSub = rawParam.startsWith('separate_');
      const [planCode, intervalPart] = rawParam.split('_');
      const isAnnual = intervalPart === 'annual';
      const matchedPlan = isBrandNewSeparateSub
        ? undefined
        : config.plans.find((p) => p.code === planCode);
      const seatMonthlyCents = config.payment?.extraSeatMonthlyCents || 3500;
      const seatAnnualCents = config.payment?.extraSeatAnnualCents || 34800;
      const seatUnitCents = isAnnual ? seatAnnualCents : seatMonthlyCents;
      const addedSeats = Math.max(1, queryParams.extraSeats || 1);
      const fallbackSubtotalCents =
        queryParams.rawCents > 0 ? queryParams.rawCents : addedSeats * seatUnitCents;

      return {
        kind: 'extra_seats' as const,
        kicker: isBrandNewSeparateSub
          ? 'Separate Extra Team Seats Subscription'
          : 'Extra Team Seats Subscription Update',
        title: `+${addedSeats} Extra Team Seat${addedSeats === 1 ? '' : 's'}`,
        tagline: isBrandNewSeparateSub
          ? `Dedicated ${isAnnual ? 'Annual' : 'Monthly'} seat subscription — completely independent from plan upgrades.`
          : `Prorated add-on to your ${matchedPlan?.name ? `${matchedPlan.name} ` : 'Extra Team Seats '}subscription (${isAnnual ? 'Annual' : 'Monthly'}).`,
        periodSuffix: isBrandNewSeparateSub ? (isAnnual ? '/yr' : '/mo') : 'one-time prorated',
        intervalLabel: isBrandNewSeparateSub
          ? isAnnual
            ? 'Billed annually separately · cancel anytime'
            : 'Billed monthly separately · cancel anytime'
          : 'Prorated today · Syncs with existing billing cycle',
        baseAmountUsd: fallbackSubtotalCents / 100,
        extraSeatCount: addedSeats,
        extraSeatSubtotalUsd: fallbackSubtotalCents / 100,
        extraSeatUnitUsd: seatUnitCents / 100,
        totalFallbackUsd: fallbackSubtotalCents / 100,
        features: isBrandNewSeparateSub
          ? [
            `+${addedSeats} additional team seat${addedSeats === 1 ? '' : 's'} unlocked upon payment confirmation`,
            'Legacy separate seat subscription — manage or reduce anytime from Billing',
            'Stays active automatically across plan upgrades and downgrades',
          ]
          : [
            `+${addedSeats} additional team seat${addedSeats === 1 ? '' : 's'} unlocked upon payment confirmation`,
            `Your existing ${matchedPlan?.name || 'workspace'} plan subscription stays completely unchanged`,
            'Prorated through the end of your current seat billing period',
          ],
      };
    }

    const [planCode, interval] = catalogKey.split('_');
    const plan = config.plans.find((p) => p.code === planCode);
    if (!plan) return null;

    const isAnnual = interval === 'annual';
    const isUpgrade3dsFallback = queryParams.planParam === 'upgrade_3ds';
    const baseCents = isAnnual
      ? plan.priceAnnualCents ?? (plan.priceMonthlyCents || 0) * 12
      : plan.priceMonthlyCents || 0;
    const seatMonthlyCents = config.payment?.extraSeatMonthlyCents || 3500;
    const seatAnnualCents = config.payment?.extraSeatAnnualCents || 34800;
    const seatUnitCents = isAnnual ? seatAnnualCents : seatMonthlyCents;
    const extraSeatCents = queryParams.extraSeats * seatUnitCents;

    const features: string[] = [];
    if (plan.includedUsers) {
      if (queryParams.extraSeats > 0) {
        const totalSeats = plan.includedUsers + queryParams.extraSeats;
        features.push(
          `${totalSeats} total team seats (${plan.includedUsers} ${plan.name} included + ${queryParams.extraSeats} extra)`
        );
      } else {
        features.push(
          `${plan.includedUsers} team member seat${plan.includedUsers === 1 ? '' : 's'} included`
        );
      }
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
          : `Custom intake forms · ${
              plan.maxAutomationRules !== null && plan.maxAutomationRules !== undefined
                ? `${plan.maxAutomationRules} rules`
                : 'unlimited rules'
            }${
              plan.maxCustomFields !== null && plan.maxCustomFields !== undefined
                ? ` · ${plan.maxCustomFields} custom fields`
                : ''
            }`
      );
    } else if (plan.bulkUploadEnabled || plan.actionCenterAgentEnabled) {
      features.push('Bulk CV queue, CSV import & AI Action Center');
    }
    features.push(
      plan.roleBasedRateClearance
        ? 'Role-based bill/pay rate clearance & commercial controls'
        : 'Commercial rate masking & billable placement tracking'
    );

    const fallbackRawUpgradeCents =
      isUpgrade3dsFallback && queryParams.rawCents > 0 ? queryParams.rawCents : baseCents;

    return {
      kind: 'plan' as const,
      kicker: isUpgrade3dsFallback
        ? `Prorated Plan Upgrade · ${isAnnual ? 'Annual' : 'Monthly'}`
        : queryParams.balanceCreditCents > 0
          ? `Prorated Plan Upgrade · ${isAnnual ? 'Annual' : 'Monthly'}`
          : `${isAnnual ? 'Annual' : 'Monthly'} Workspace Plan`,
      title: `SquadPipe ${plan.name} (${isAnnual ? 'Annual' : 'Monthly'})`,
      tagline: isUpgrade3dsFallback
        ? 'Review your final total and complete payment to apply your prorated plan upgrade.'
        : PLAN_SUMMARY_TAGLINES[plan.code] ||
        'Full IT recruitment pipeline, bench rosters & billable placements.',
      periodSuffix: isUpgrade3dsFallback ? 'prorated today' : isAnnual ? '/yr' : '/mo',
      intervalLabel: isUpgrade3dsFallback
        ? `Updates your existing subscription · Renews ${isAnnual ? 'annually' : 'monthly'}`
        : isAnnual
          ? 'Billed annually · cancel anytime'
          : 'Billed monthly · cancel anytime',
      baseAmountUsd: fallbackRawUpgradeCents / 100,
      includedSeatCount: plan.includedUsers || 0,
      extraSeatCount: queryParams.extraSeats,
      extraSeatSubtotalUsd: isUpgrade3dsFallback ? 0 : extraSeatCents / 100,
      extraSeatUnitUsd: seatUnitCents / 100,
      totalFallbackUsd: isUpgrade3dsFallback
        ? fallbackRawUpgradeCents / 100
        : (baseCents + extraSeatCents) / 100,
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
  const hasLiveTotals = liveTotals !== undefined;
  const liveDiscountAmount = hasLiveTotals ? Number(liveTotals?.discount || 0) : 0;
  const hasLiveDiscount = hasLiveTotals && liveDiscountAmount > 0;
  const isUpgrade3dsOneTime = queryParams.planParam === 'upgrade_3ds';
  const showUpgradeCreditBanner =
    queryParams.balanceCreditCents > 0 && (isUpgrade3dsOneTime || !hasLiveTotals || hasLiveDiscount);
  const fallbackDueTodayUsd = resolvedProductContext
    ? Math.max(0, resolvedProductContext.totalFallbackUsd - balanceAdjustmentUsd - addonDiscountUsd)
    : 0;
  const hasBalanceAdjustment =
    queryParams.balanceCreditCents > 0 ||
    hasLiveDiscount ||
    (!hasLiveTotals && queryParams.discountAmountCents > 0);
  const currentLiveSubtotalUsd =
    typeof liveTotals?.subtotal === 'number' ? liveTotals.subtotal : fallbackDueTodayUsd;
  const grossUpgradeChargeUsd =
    isUpgrade3dsOneTime && queryParams.rawCents > 0
      ? queryParams.rawCents / 100
      : isUpgrade3dsOneTime && queryParams.balanceCreditCents > 0
        ? currentLiveSubtotalUsd + balanceAdjustmentUsd
        : resolvedProductContext?.baseAmountUsd ?? currentLiveSubtotalUsd;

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
    const finalTxnId = completedTxnId || queryParams.transactionId;
    const isUpgrade3ds = queryParams.planParam === 'upgrade_3ds';
    const isUpgradeSuccess = Boolean(
      isUpgrade3ds || queryParams.prevPlan || queryParams.balanceCreditCents > 0
    );
    const paidAmountDisplay =
      formattedTotals?.total ||
      (liveTotals
        ? formatCurrencyAmount(liveTotals.total, currencyCode)
        : resolvedProductContext
          ? formatCurrencyAmount(fallbackDueTodayUsd, currencyCode)
          : '—');
    const cardDetails = checkoutData?.payment?.method_details?.card;
    const methodType = String(checkoutData?.payment?.method_details?.type || '').trim();
    const paymentMethodDisplay = cardDetails?.last4
      ? `${cardDetails.type ? `${cardDetails.type.toUpperCase()} ` : ''}•••• ${cardDetails.last4}`
      : methodType
        ? methodType.charAt(0).toUpperCase() + methodType.slice(1)
        : '';
    const receiptEmail = String(checkoutData?.customer?.email || '').trim();
    const formattedPaidDate = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(completedAt || new Date());

    return (
      <div className="min-h-screen bg-[#fafaf8] flex flex-col text-[#0e100f]">
        <header className="w-full bg-[#f5f4f0] border-b border-[#e8e7e2]">
          <div className="max-w-6xl mx-auto px-6 sm:px-10 h-14 flex items-center justify-between">
            <span className="w-24 hidden sm:inline-block" aria-hidden="true" />
            <BrandLogo size="sm" surface="light" />
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#555958] font-medium">
              <Lock className="w-3 h-3 text-emerald-600" />
              <span>Encrypted receipt</span>
            </span>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="max-w-[430px] w-full bg-white border border-[#e8e7e2] rounded-2xl card-shadow px-6 py-8 sm:px-8 text-center space-y-5">
            {/* Green Tick Header */}
            <div className="space-y-3">
              <div className="w-14 h-14 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-600 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-7 h-7 stroke-[2.2]" />
              </div>
              <div className="space-y-1">
                <h1 className="text-xl font-bold tracking-tight text-emerald-700">
                  {isUpgradeSuccess ? 'Plan Upgraded & Paid!' : 'Payment Successful!'}
                </h1>
                <p className="text-xs text-[#555958] leading-relaxed max-w-xs mx-auto">
                  {isUpgradeSuccess
                    ? isUpgrade3ds
                      ? 'Your existing subscription was upgraded immediately with zero duplicate billing.'
                      : 'Your new plan is active immediately. Your prior billing schedule was closed automatically so you will never be billed twice.'
                    : 'Your payment has been processed successfully. Your workspace plan and quotas are now being updated.'}
                </p>
              </div>
            </div>

            {/* Clean Receipt Breakdown Card */}
            <div className="rounded-xl border border-[#e8e7e2] bg-[#fafaf8] p-4 text-left space-y-3">
              <div className="flex items-center justify-between gap-3 pb-3 border-b border-[#eeede7]">
                <span className="text-xs font-medium text-[#555958]">Amount</span>
                <span className="text-base font-bold text-[#0e100f] tabular-nums">
                  {paidAmountDisplay}
                </span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#555958]">Plan / Item</span>
                  <span className="font-medium text-[#0e100f] text-right truncate max-w-[210px]">
                    {heroTitle}
                  </span>
                </div>

                {resolvedProductContext?.kind === 'plan' &&
                  resolvedProductContext.extraSeatCount > 0 &&
                  'includedSeatCount' in resolvedProductContext && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[#555958]">Total Seats</span>
                      <span className="font-semibold text-[#0e100f] text-right">
                        {resolvedProductContext.includedSeatCount +
                          resolvedProductContext.extraSeatCount}{' '}
                        total ({resolvedProductContext.includedSeatCount} plan +{' '}
                        {resolvedProductContext.extraSeatCount} extra)
                      </span>
                    </div>
                  )}

                {isUpgradeSuccess && queryParams.prevPlan && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#555958]">Previous Plan</span>
                    <span className="font-medium text-[#555958] text-right">
                      {queryParams.prevPlan} ({isUpgrade3ds ? 'Upgraded' : 'Replaced'})
                    </span>
                  </div>
                )}

                {queryParams.balanceCreditCents > 0 && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#555958]">Balance Credit Applied</span>
                    <span className="font-semibold text-emerald-700 tabular-nums">
                      -{formatCurrencyAmount(balanceAdjustmentUsd, currencyCode)}
                    </span>
                  </div>
                )}

                {finalTxnId && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#555958] shrink-0">Transaction ID</span>
                    <span
                      title={finalTxnId}
                      className="px-2.5 py-0.5 rounded-full border border-[#e8e7e2] bg-white font-mono text-[11px] font-medium text-[#555958] truncate max-w-[190px]"
                    >
                      {finalTxnId}
                    </span>
                  </div>
                )}

                {paymentMethodDisplay && (
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[#555958]">Payment Method</span>
                    <span className="font-medium text-[#0e100f] tabular-nums">
                      {paymentMethodDisplay}
                    </span>
                  </div>
                )}

                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#555958]">Date</span>
                  <span className="font-medium text-[#0e100f]">{formattedPaidDate}</span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-[#555958]">Merchant</span>
                  <span className="font-medium text-[#0e100f]">{merchantOfRecordLabel}</span>
                </div>
              </div>
            </div>

            {/* Confirmation Email / Receipt Notice */}
            <div className="rounded-xl bg-[#eef7f5] border border-[#cde6df] px-3.5 py-2.5 text-left flex items-start gap-2 text-[11px] text-[#0e100f] leading-relaxed">
              <Mail className="w-3.5 h-3.5 text-[#0f5c56] shrink-0 mt-0.5" />
              <span>
                {isUpgradeSuccess ? (
                  <>
                    We sent your upgrade confirmation email. If {merchantOfRecordLabel} also sends an automatic notice ending your old schedule, you can safely ignore it — your new plan is active.
                  </>
                ) : receiptEmail ? (
                  `Receipt sent to ${receiptEmail}`
                ) : (
                  'Receipt and invoice saved in Invoices & History'
                )}
              </span>
            </div>

            {/* Go to Billings CTA + 5s Auto-Redirect */}
            <div className="space-y-2 pt-0.5">
              <button
                type="button"
                onClick={() => onBackToUsage('success', finalTxnId)}
                className="w-full h-10 px-4 rounded-full bg-[#0e100f] hover:bg-[#1c1f1e] text-white font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>Go to Billing &amp; Plans</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <p className="text-[11px] text-[#7c817f] tabular-nums">
                Redirecting automatically in {redirectSecondsLeft}s...
              </p>
            </div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#fafaf8] text-[#0e100f] flex flex-col">
      {/* Warm Stone Top Bar */}
      <header className="w-full bg-[#f5f4f0] border-b border-[#e8e7e2]">
        <div className="max-w-[1140px] mx-auto px-6 sm:px-10 h-14 flex items-center justify-between gap-4">
          <div className="flex-1 flex items-center">
            <button
              type="button"
              onClick={() => onBackToUsage('cancelled', queryParams.transactionId)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#555958] hover:text-[#0e100f] transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="underline underline-offset-4 decoration-[#b8b7af] hover:decoration-[#0e100f]">
                Back
              </span>
            </button>
          </div>

          <BrandLogo size="sm" surface="light" />

          <div className="flex-1 flex items-center justify-end gap-2 text-xs">
            <span className="hidden sm:inline-flex items-center gap-1.5 text-[11px] font-medium text-[#555958]">
              <Lock className="w-3 h-3 text-[#0f5c56]" />
              <span>Encrypted checkout</span>
            </span>
          </div>
        </div>
      </header>

      {/* Two-Column Clean Checkout Grid */}
      <main className="flex-1 w-full">
        <div className="max-w-[1140px] mx-auto px-6 sm:px-10 pt-6 pb-12 grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-16 items-start">
          {/* Left Column: Pay with (Inline Hosted Checkout Form) */}
          <section className="lg:col-span-6 order-2 lg:order-1 space-y-3">
            <h2 className="text-base font-medium tracking-tight text-[#0e100f]">Pay with</h2>

            {paymentWarning && !errorMessage && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50/90 p-3.5 flex items-start justify-between gap-3 text-xs text-amber-900">
                <div className="flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <div className="font-semibold">{paymentWarning.title}</div>
                    <p className="mt-0.5 leading-relaxed">{paymentWarning.message}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {!paymentWarning.isValidation && (
                    <button
                      type="button"
                      onClick={() => onBackToUsage('cancelled', queryParams.transactionId)}
                      className="px-3 py-1.5 rounded-full bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 text-[11px] font-semibold cursor-pointer"
                    >
                      Go Back
                    </button>
                  )}
                  <button
                    type="button"
                    aria-label="Dismiss message"
                    onClick={() => setPaymentWarning(null)}
                    className="p-1 rounded-full text-amber-700 hover:bg-amber-100/80 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {errorMessage ? (
              <div className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 space-y-3">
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
                  className="px-4 py-2 rounded-full bg-white border border-rose-200 text-rose-800 hover:bg-rose-100 text-xs font-semibold cursor-pointer"
                >
                  Return to Billing &amp; Plans
                </button>
              </div>
            ) : (
              <div className="relative">
                {(loadingConfig || !frameReady) && (
                  <div className="py-10 flex flex-col items-center justify-center gap-2.5 text-xs text-[#555958]">
                    <Loader2 className="w-5 h-5 animate-spin text-[#0f5c56]" />
                    <span>Loading secure payment form...</span>
                  </div>
                )}
                <div id={FRAME_TARGET_CLASS} className={`${FRAME_TARGET_CLASS} w-full`} />
              </div>
            )}
          </section>

          {/* Right Column: Plan Details Summary Card */}
          <aside className="lg:col-span-6 order-1 lg:order-2 lg:sticky lg:top-6 space-y-3">
            <h2 className="text-base font-medium tracking-tight text-[#0e100f]">Plan details</h2>

            <div className="rounded-2xl border border-[#e8e7e2] bg-white card-shadow p-6 sm:p-7 space-y-5">
              {/* Plan Identity Lockup */}
              <div className="flex items-center gap-3.5">
                <BrandMark className="w-12 h-12 rounded-xl shrink-0" surface="light" />
                <div className="min-w-0 space-y-0.5">
                  <div className="text-sm font-medium text-[#0e100f] truncate">
                    {heroTitle}
                  </div>
                  <div className="text-xs text-[#555958] leading-snug">
                    {!isUpgrade3dsOneTime &&
                      resolvedProductContext?.kind === 'plan' &&
                      queryParams.balanceCreditCents > 0 &&
                      hasLiveTotals &&
                      !hasLiveDiscount
                      ? `${resolvedProductContext.periodSuffix === '/yr' ? 'Annual' : 'Monthly'} Workspace Plan`
                      : resolvedProductContext?.kicker || 'Workspace Subscription'}
                  </div>
                  <div className="text-xs text-[#555958] leading-snug">
                    {!isUpgrade3dsOneTime &&
                      checkoutData?.formatted_recurring_totals?.total &&
                      resolvedProductContext?.periodSuffix
                      ? `Then ${checkoutData.formatted_recurring_totals.total}${resolvedProductContext.periodSuffix} · Cancel anytime`
                      : resolvedProductContext?.intervalLabel || 'Cancel anytime'}
                  </div>
                </div>
              </div>

              {/* Clean Checkmark Features List */}
              {resolvedProductContext && resolvedProductContext.features.length > 0 && (
                <ul className="space-y-2.5">
                  {resolvedProductContext.features.map((feat) => (
                    <li
                      key={feat}
                      className="flex items-start gap-2.5 text-[12.5px] text-[#555958] leading-snug"
                    >
                      <span className="w-4 h-4 rounded-full bg-[#0f5c56] text-white flex items-center justify-center shrink-0 mt-0.5">
                        <Check className="w-2.5 h-2.5 stroke-[2.75]" />
                      </span>
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              )}

              {showUpgradeCreditBanner && (
                <div className="rounded-xl bg-[#eef7f5] border border-[#cde6df] px-3.5 py-2.5 text-xs text-[#0e100f] leading-relaxed">
                  {isUpgrade3dsOneTime ? (
                    <>
                      Unused balance credit from <strong className="font-semibold">{queryParams.prevPlan || 'your current plan'}</strong> ({formatCurrencyAmount(balanceAdjustmentUsd, currencyCode)}) is adjusted below before tax.
                    </>
                  ) : (
                    <>
                      Unused balance from <strong className="font-semibold">{queryParams.prevPlan || 'your current plan'}</strong> is deducted automatically below.
                    </>
                  )}
                </div>
              )}

              {resolvedProductContext?.kind === 'plan' &&
                resolvedProductContext.extraSeatCount > 0 &&
                'includedSeatCount' in resolvedProductContext && (
                  <div className="rounded-xl bg-[#eef7f5] border border-[#cde6df] px-3.5 py-2.5 text-xs text-[#0e100f] leading-relaxed">
                    Seat total after upgrade:{' '}
                    <strong className="font-semibold text-[#0e100f]">
                      {resolvedProductContext.includedSeatCount +
                        resolvedProductContext.extraSeatCount}{' '}
                      total seats
                    </strong>{' '}
                    ({resolvedProductContext.includedSeatCount} included +{' '}
                    {resolvedProductContext.extraSeatCount} extra seats).
                  </div>
                )}

              {/* Order Line Items & Subtotal */}
              <div className="border-t border-[#eeede7] pt-4 space-y-2.5 text-[13px]">
                {!frameReady && !hasLiveTotals ? (
                  <div className="space-y-2.5 py-1">
                    <div className="flex items-center justify-between gap-3">
                      <span className="h-3.5 w-36 rounded bg-[#f5f4f0] animate-pulse" />
                      <span className="h-3.5 w-16 rounded bg-[#f5f4f0] animate-pulse" />
                    </div>
                    {queryParams.balanceCreditCents > 0 && (
                      <div className="flex items-center justify-between gap-3">
                        <span className="h-3.5 w-32 rounded bg-[#eef7f5] animate-pulse" />
                        <span className="h-3.5 w-14 rounded bg-[#eef7f5] animate-pulse" />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-3 text-[#7c817f] text-xs">
                      <span>Estimated Tax / VAT / GST</span>
                      <span className="inline-flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 animate-spin text-[#0f5c56]" />
                        <span>Loading...</span>
                      </span>
                    </div>
                  </div>
                ) : (
                  <>
                    {isUpgrade3dsOneTime && queryParams.balanceCreditCents > 0 ? (
                      <>
                        <div className="flex items-center justify-between gap-3 text-[#555958]">
                          <span>
                            Prorated {heroTitle}
                            {queryParams.extraSeats > 0
                              ? ` · +${queryParams.extraSeats} extra`
                              : ''}
                          </span>
                          <span className="tabular-nums text-[#0e100f]">
                            {formatCurrencyAmount(grossUpgradeChargeUsd, currencyCode)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-emerald-700 font-medium">
                          <span>
                            Balance Credit Adjusted
                            {queryParams.prevPlan ? ` (${queryParams.prevPlan})` : ''}
                          </span>
                          <span className="tabular-nums">
                            -{formatCurrencyAmount(balanceAdjustmentUsd, currencyCode)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-dashed border-[#d5d4ce] font-medium text-[#0e100f]">
                          <span>Net Upgrade Subtotal (excl. tax)</span>
                          <span className="tabular-nums text-[#0e100f]">
                            {formattedTotals?.subtotal ||
                              formatCurrencyAmount(currentLiveSubtotalUsd, currencyCode)}
                          </span>
                        </div>
                      </>
                    ) : liveItems.length > 1 ? (
                      liveItems.map((item, idx) => {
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
                            className="flex items-center justify-between gap-3 text-[#555958]"
                          >
                            <span>
                              {itemTitle}
                              {(item.quantity ?? 1) > 1 ? ` × ${item.quantity}` : ''}
                            </span>
                            <span className="tabular-nums text-[#0e100f]">
                              {item.formatted_totals?.subtotal ||
                                formatCurrencyAmount(item.totals?.subtotal, currencyCode)}
                            </span>
                          </div>
                        );
                      })
                    ) : resolvedProductContext &&
                      resolvedProductContext.kind === 'plan' &&
                      resolvedProductContext.extraSeatCount > 0 ? (
                      <>
                        <div className="flex items-center justify-between gap-3 text-[#555958]">
                          <span>{heroTitle}</span>
                          <span className="tabular-nums text-[#0e100f]">
                            {formatCurrencyAmount(resolvedProductContext.baseAmountUsd, currencyCode)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-3 text-[#555958]">
                          <span>Extra Team Seats × {resolvedProductContext.extraSeatCount}</span>
                          <span className="tabular-nums text-[#0e100f]">
                            {formatCurrencyAmount(resolvedProductContext.extraSeatSubtotalUsd, currencyCode)}
                          </span>
                        </div>
                      </>
                    ) : (
                      <div className="flex items-center justify-between gap-3 text-[#555958]">
                        <span>{heroTitle}</span>
                        <span className="tabular-nums text-[#0e100f]">
                          {formattedTotals?.subtotal ||
                            (liveTotals
                              ? formatCurrencyAmount(liveTotals.subtotal, currencyCode)
                              : resolvedProductContext
                                ? formatCurrencyAmount(resolvedProductContext.totalFallbackUsd, currencyCode)
                                : '—')}
                        </span>
                      </div>
                    )}

                    {hasBalanceAdjustment &&
                      !(isUpgrade3dsOneTime && queryParams.balanceCreditCents > 0) && (
                        <div className="flex items-center justify-between gap-3 text-[#0f5c56] font-medium">
                          <span>
                            {checkoutData?.discount?.code || queryParams.discountCode
                              ? `Discount (${checkoutData?.discount?.code || queryParams.discountCode})${queryParams.discountPercent ? ` · ${queryParams.discountPercent}% off` : ''
                              }`
                              : queryParams.balanceCreditCents > 0
                                ? `Balance Credit${queryParams.prevPlan ? ` (${queryParams.prevPlan})` : ''}`
                                : `Discount${queryParams.discountPercent ? ` · ${queryParams.discountPercent}% off` : ''}`}
                          </span>
                          <span className="tabular-nums">
                            -
                            {hasLiveDiscount
                              ? formattedTotals?.discount || formatCurrencyAmount(liveTotals?.discount, currencyCode)
                              : formatCurrencyAmount(
                                queryParams.balanceCreditCents > 0 ? balanceAdjustmentUsd : addonDiscountUsd,
                                currencyCode
                              )}
                          </span>
                        </div>
                      )}

                    <div className="flex items-center justify-between gap-3 text-[#555958]">
                      <span className="inline-flex items-center gap-1.5">
                        <span>Estimated Tax / VAT / GST</span>
                        {recalculatingTax && (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0f5c56]" />
                        )}
                      </span>
                      <span className="tabular-nums text-[#0e100f]">
                        {recalculatingTax
                          ? 'Calculating...'
                          : liveTotals?.tax !== undefined || formattedTotals?.tax
                            ? formattedTotals?.tax || formatCurrencyAmount(liveTotals?.tax, currencyCode)
                            : 'Calculated by address'}
                      </span>
                    </div>
                  </>
                )}
              </div>

              {/* Total Due Today */}
              <div className="border-t border-[#eeede7] pt-3.5 flex items-center justify-between gap-3">
                <span className="text-[13px] font-semibold text-[#0e100f] inline-flex items-center gap-2">
                  <span>Total Due Today ({currencyCode})</span>
                  {submittingPayment && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0f5c56]">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Processing...
                    </span>
                  )}
                </span>
                <span className="text-sm font-semibold tabular-nums text-[#0e100f]">
                  {(!frameReady && !hasLiveTotals) || recalculatingTax ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#555958]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0f5c56]" />
                      Updating...
                    </span>
                  ) : (
                    formattedTotals?.total ||
                    (liveTotals
                      ? formatCurrencyAmount(liveTotals.total, currencyCode)
                      : resolvedProductContext
                        ? formatCurrencyAmount(fallbackDueTodayUsd, currencyCode)
                        : '—')
                  )}
                </span>
              </div>
            </div>

            <p className="text-[11px] text-[#7c817f] text-center">
              Merchant of Record: {merchantOfRecordLabel} · Tax calculated by billing address.
            </p>
          </aside>
        </div>
      </main>
    </div>
  );
};
