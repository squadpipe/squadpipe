import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CreditCard,
  Loader2,
  Lock,
  ShieldCheck,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import {
  openPaddleInlineCheckout,
  type PaddleCheckoutEventData,
} from '../../utils/paddleCheckout';

interface BillingConfigPlan {
  code: string;
  name: string;
  priceMonthlyCents?: number;
  priceAnnualCents?: number;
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
    clientToken?: string;
    extraSeatMonthlyCents?: number;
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
    return { transactionId, paymentStatus, catalog, extraSeats, balanceCreditCents, prevPlan };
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
      frameInitialHeight: 500,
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

  const fallbackSelection = useMemo(() => {
    const key = queryParams.catalog;
    if (!config || !key) return null;

    const pack = config.creditPacks.find((p) => p.code === key);
    if (pack) {
      return {
        title: pack.name,
        subtitle: `${pack.credits.toLocaleString()} non-expiring SquadAI credits (one-time)`,
        amountUsd: pack.priceCents / 100,
        intervalLabel: 'One-time purchase',
      };
    }

    const [planCode, interval] = key.split('_');
    const plan = config.plans.find((p) => p.code === planCode);
    if (!plan) return null;

    const isAnnual = interval === 'annual';
    const baseCents = isAnnual
      ? plan.priceAnnualCents ?? (plan.priceMonthlyCents || 0) * 12
      : plan.priceMonthlyCents || 0;
    const seatMonthlyCents = config.payment?.extraSeatMonthlyCents || 3500;
    const seatAnnualCents = 34800;
    const extraSeatCents =
      queryParams.extraSeats * (isAnnual ? seatAnnualCents : seatMonthlyCents);

    return {
      title: `${plan.name} Plan (${isAnnual ? 'Annual' : 'Monthly'})`,
      subtitle:
        queryParams.extraSeats > 0
          ? `Includes ${queryParams.extraSeats} extra seat${queryParams.extraSeats === 1 ? '' : 's'}`
          : 'Workspace subscription',
      amountUsd: (baseCents + extraSeatCents) / 100,
      intervalLabel: isAnnual ? 'Billed annually' : 'Billed monthly',
    };
  }, [config, queryParams.catalog, queryParams.extraSeats]);

  const currencyCode = checkoutData?.currency_code || 'USD';
  const liveTotals = checkoutData?.totals;
  const formattedTotals = checkoutData?.formatted_totals;
  const liveItems = Array.isArray(checkoutData?.items) ? checkoutData.items : [];
  const isDodoProvider = config?.payment?.provider !== 'paddle';
  const merchantOfRecordLabel = isDodoProvider ? 'Dodo Payments' : 'Paddle.com';
  const balanceAdjustmentUsd = queryParams.balanceCreditCents / 100;
  const fallbackDueTodayUsd = fallbackSelection
    ? Math.max(0, fallbackSelection.amountUsd - balanceAdjustmentUsd)
    : 0;
  const hasBalanceAdjustment =
    queryParams.balanceCreditCents > 0 ||
    (liveTotals?.discount !== undefined && liveTotals.discount > 0);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Checkout Header */}
      <header className="bg-white border-b border-slate-200/80">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onBackToUsage(completed ? 'success' : 'cancelled', queryParams.transactionId)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{completed ? 'Back to Billing & Plans' : 'Cancel & Return to Billing'}</span>
            </button>
            <span className="h-4 w-px bg-slate-200" />
            <span className="text-xs font-bold tracking-tight text-slate-900">
              SquadPipe Checkout
            </span>
          </div>

          <div className="flex items-center gap-2">
            {config?.payment?.paymentEnvironment === 'sandbox' && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                {isDodoProvider ? 'Test Mode' : 'Sandbox Test Mode'}
              </span>
            )}
            <span className="inline-flex items-center gap-1 text-[11px] text-slate-500 font-medium">
              <Lock className="w-3 h-3 text-emerald-600" />
              <span>Secured by {merchantOfRecordLabel}</span>
            </span>
          </div>
        </div>
      </header>

      {/* Main Two-Column Payment Page */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-8">
        {completed ? (
          <div className="max-w-lg mx-auto bg-white border border-emerald-200 rounded-2xl p-8 text-center shadow-xs space-y-3">
            <div className="w-11 h-11 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <h1 className="text-base font-bold text-slate-900">Payment Successful</h1>
            <p className="text-xs text-slate-600 leading-relaxed">
              Your transaction has been completed. Redirecting back to Billing &amp; Plans to sync your workspace...
            </p>
            <button
              type="button"
              onClick={() => onBackToUsage('success', queryParams.transactionId)}
              className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs cursor-pointer"
            >
              Return to Billing &amp; Plans
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Left Column: Live Order Summary (required by Paddle inline checkout) */}
            <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs space-y-5">
              <div className="space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Order Summary
                </span>
                <h1 className="text-base font-bold text-slate-900">
                  {(() => {
                    const firstItem = liveItems[0];
                    const mapped = firstItem?.price_id
                      ? config?.payment?.catalogLabelsByExternalId?.[firstItem.price_id]
                      : undefined;
                    if (mapped?.title) return mapped.title;
                    if (fallbackSelection?.title) return fallbackSelection.title;
                    const rawProd = String(firstItem?.product?.name || '').trim();
                    if (rawProd && rawProd.toLowerCase() !== 'squadpipe') return rawProd;
                    return 'SquadPipe Subscription';
                  })()}
                </h1>
                {!liveItems.length && fallbackSelection?.subtitle && (
                  <p className="text-xs text-slate-500">{fallbackSelection.subtitle}</p>
                )}
              </div>

              {liveItems.length > 0 ? (
                <div className="space-y-2.5 pt-2 border-t border-slate-100">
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
                          : idx === 0 && fallbackSelection?.title
                            ? fallbackSelection.title
                            : 'Subscription Item');
                    return (
                      <div
                        key={`${item.price_id || idx}`}
                        className="flex items-start justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-800 truncate">{itemTitle}</div>
                          <div className="text-[11px] text-slate-500">
                            Qty {item.quantity ?? 1}
                            {item.billing_cycle?.interval
                              ? ` · Billed every ${
                                  item.billing_cycle.frequency && item.billing_cycle.frequency > 1
                                    ? `${item.billing_cycle.frequency} `
                                    : ''
                                }${item.billing_cycle.interval}`
                              : ' · One-time'}
                          </div>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 shrink-0">
                          {item.formatted_totals?.subtotal ||
                            formatCurrencyAmount(item.totals?.subtotal, currencyCode)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : fallbackSelection ? (
                <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-100">
                  <span className="text-slate-600">{fallbackSelection.intervalLabel}</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {formatCurrencyAmount(fallbackSelection.amountUsd, currencyCode)}
                  </span>
                </div>
              ) : null}

              <div className="space-y-2 pt-3 border-t border-slate-100 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono tabular-nums">
                    {formattedTotals?.subtotal ||
                      (liveTotals
                        ? formatCurrencyAmount(liveTotals.subtotal, currencyCode)
                        : fallbackSelection
                          ? formatCurrencyAmount(fallbackSelection.amountUsd, currencyCode)
                          : 'Calculating...')}
                  </span>
                </div>
                {hasBalanceAdjustment && (
                  <div className="flex items-center justify-between text-emerald-700 font-medium">
                    <span>
                      {queryParams.balanceCreditCents > 0
                        ? `Balance Adjustment${queryParams.prevPlan ? ` (${queryParams.prevPlan} credit)` : ''}`
                        : 'Discount'}
                    </span>
                    <span className="font-mono tabular-nums">
                      -
                      {liveTotals?.discount !== undefined && liveTotals.discount > 0
                        ? formattedTotals?.discount || formatCurrencyAmount(liveTotals.discount, currencyCode)
                        : formatCurrencyAmount(balanceAdjustmentUsd, currencyCode)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-slate-600">
                  <span>Estimated Tax / GST</span>
                  <span className="font-mono tabular-nums">
                    {formattedTotals?.tax ||
                      (liveTotals
                        ? formatCurrencyAmount(liveTotals.tax, currencyCode)
                        : 'Calculated on billing address')}
                  </span>
                </div>
                <div className="flex items-center justify-between pt-2.5 border-t border-slate-200 text-sm font-bold text-slate-900">
                  <span>Total Due Today</span>
                  <span className="font-mono tabular-nums text-base">
                    {formattedTotals?.total ||
                      (liveTotals
                        ? formatCurrencyAmount(liveTotals.total, currencyCode)
                        : fallbackSelection
                          ? formatCurrencyAmount(fallbackDueTodayUsd, currencyCode)
                          : '—')}
                  </span>
                </div>
              </div>

              {queryParams.balanceCreditCents > 0 && (
                <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3 text-[11px] text-emerald-800 leading-relaxed">
                  <strong>Prorated upgrade:</strong> Your unused balance from{' '}
                  {queryParams.prevPlan || 'your current plan'} is deducted automatically. Your previous subscription will be replaced once payment succeeds so you are never double-charged.
                </div>
              )}

              <div className="rounded-xl bg-slate-50 border border-slate-200/70 p-3.5 text-[11px] text-slate-600 space-y-1.5 leading-relaxed">
                <div className="flex items-center gap-1.5 font-semibold text-slate-800">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Merchant of Record: {merchantOfRecordLabel}</span>
                </div>
                <p>
                  Applicable sales tax, VAT, or GST is automatically calculated from your billing country/ZIP. Subscriptions renew automatically until cancelled anytime from Manage Billing &amp; Invoices.
                </p>
              </div>
            </div>

            {/* Right Column: Full-Page Paddle Inline Checkout Frame */}
            <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-brand-600" />
                  <h2 className="text-sm font-bold text-slate-900">Payment Details</h2>
                </div>
                <span className="text-[11px] text-slate-400 font-mono">
                  {queryParams.transactionId ? `${queryParams.transactionId.slice(0, 14)}…` : ''}
                </span>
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
                    <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                      <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                      <span>Loading secure payment form...</span>
                    </div>
                  )}
                  <div
                    id={FRAME_TARGET_CLASS}
                    className={`${FRAME_TARGET_CLASS} w-full ${
                      loadingConfig || !frameReady ? 'min-h-[200px]' : 'min-h-[480px]'
                    }`}
                  />
                </div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
