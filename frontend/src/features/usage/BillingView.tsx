import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  FileText,
  HardDrive,
  Loader2,
  Lock,
  Minus,
  Plus,
  PlusCircle,
  RefreshCw,
  Tag,
  Users,
  Wallet,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { PageHeader } from '../../components/shared/PageHeader';
import { StatusBadge } from '../../components/shared/StatusBadge';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_FRAME_CLASS,
  STAFFING_GRID_ROW_STATIC_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_TH_CLASS,
  STAFFING_GRID_THEAD_CLASS,
} from '../../components/shared/StaffingGrid';
import {
  DEFAULT_CREDIT_PACKS,
  PLAN_DISPLAY_LABELS,
  getMaxExtraSeatsForPlan,
  type AiUsageSummaryResponse,
  type CreditPackOption,
  type PublicPaymentConfig,
} from './billingTypes';

interface BillingViewProps {
  showToast: (title: string, message: string, icon?: string) => void;
  onOpenUsage?: () => void;
}

export const BillingView: React.FC<BillingViewProps> = ({ showToast, onOpenUsage }) => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageSummaryResponse | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(null);
  const [creditPacks, setCreditPacks] = useState<readonly CreditPackOption[]>(DEFAULT_CREDIT_PACKS);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');
  const [checkoutExtraSeats, setCheckoutExtraSeats] = useState<Record<string, number>>({
    starter: 0,
    growth: 0,
    enterprise: 0,
  });
  const [pendingExtraSeats, setPendingExtraSeats] = useState<number>(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadBillingData = async (manualRefresh = false) => {
    if (manualRefresh) setRefreshing(true);
    try {
      const [aiRes, billingRes] = await Promise.allSettled([
        apiClient.get('/settings/ai-usage'),
        apiClient.get('/billing/config'),
      ]);

      if (aiRes.status === 'fulfilled' && aiRes.value.data?.data) {
        const usagePayload = aiRes.value.data.data as AiUsageSummaryResponse;
        setAiUsage(usagePayload);
        setPendingExtraSeats(usagePayload.limits?.purchasedExtraSeats ?? 0);
        if (aiRes.value.data?.payment) {
          setPaymentConfig(aiRes.value.data.payment);
        }
        window.dispatchEvent(new Event('squadpipe:billing-updated'));
      }
      if (billingRes.status === 'fulfilled' && billingRes.value.data?.data) {
        const bData = billingRes.value.data.data;
        if (bData.payment) setPaymentConfig(bData.payment);
        if (Array.isArray(bData.creditPacks) && bData.creditPacks.length > 0) {
          setCreditPacks(bData.creditPacks);
        }
      }
      if (manualRefresh) {
        showToast(
          'Billing Refreshed',
          'Subscription status, seats, and AI credit wallet updated.',
          'refresh'
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    let followupTimer1: number | null = null;
    let followupTimer2: number | null = null;
    let active = true;

    const init = async () => {
      let postCheckoutReturn = false;
      let txnToSync = '';

      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const ptxn = params.get('_ptxn');
        if (ptxn) {
          window.location.replace(`/checkout?_ptxn=${encodeURIComponent(ptxn)}`);
          return;
        }

        const checkoutStatus = params.get('checkout');
        txnToSync = String(params.get('txn') || '').trim();
        if (checkoutStatus === 'success') {
          postCheckoutReturn = true;
          showToast(
            'Payment Received',
            'Verifying your transaction and updating your plan & SquadAI credit wallet...',
            'success'
          );
          params.delete('checkout');
          params.delete('txn');
          const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
          window.history.replaceState({}, '', nextUrl);
        } else if (checkoutStatus === 'cancelled') {
          showToast(
            'Checkout Cancelled',
            'No charges were made to your workspace.',
            'info'
          );
          params.delete('checkout');
          params.delete('txn');
          const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
          window.history.replaceState({}, '', nextUrl);
        }
      }

      if (postCheckoutReturn && txnToSync) {
        const syncRes = await apiClient
          .post('/billing/sync-transaction', { transactionId: txnToSync })
          .catch(() => null);
        if (active && !syncRes?.data?.data?.synced) {
          followupTimer1 = window.setTimeout(async () => {
            await apiClient
              .post('/billing/sync-transaction', { transactionId: txnToSync })
              .catch(() => null);
            if (active) void loadBillingData(false);
          }, 1800);
        }
      }

      if (active) {
        await loadBillingData(false);
      }

      if (active && postCheckoutReturn) {
        followupTimer2 = window.setTimeout(() => {
          if (active) void loadBillingData(false);
        }, 4000);
      }
    };

    void init();

    return () => {
      active = false;
      if (followupTimer1) window.clearTimeout(followupTimer1);
      if (followupTimer2) window.clearTimeout(followupTimer2);
    };
  }, []);

  const launchGatewayCheckout = async (
    checkoutData: {
      provider?: 'paddle' | 'dodopayments';
      paymentEnvironment?: 'sandbox' | 'production';
      checkoutUrl?: string | null;
      sessionId?: string | null;
      upgradedInPlace?: boolean;
    },
    options?: {
      inPlaceToastMessage?: string;
      catalogKey?: string;
      extraSeats?: number;
    }
  ) => {
    if (checkoutData?.upgradedInPlace) {
      showToast(
        'Plan Updated',
        options?.inPlaceToastMessage || 'Workspace subscription updated with immediate proration.',
        'success'
      );
      await loadBillingData(false);
      return;
    }

    const activeProvider = checkoutData?.provider || paymentConfig?.provider;
    if (activeProvider === 'paddle' && checkoutData?.sessionId) {
      const clientToken = paymentConfig?.clientToken?.trim() || '';
      if (!clientToken) {
        showToast(
          'Paddle Client Token Missing',
          'Set PADDLE_SANDBOX_CLIENT_TOKEN (or PADDLE_PRODUCTION_CLIENT_TOKEN) on the server to open the payment page.',
          'warning'
        );
        return;
      }

      const nextParams = new URLSearchParams({
        txn: checkoutData.sessionId,
      });
      if (options?.catalogKey) {
        nextParams.set('catalog', options.catalogKey);
      }
      if (options?.extraSeats && options.extraSeats > 0) {
        nextParams.set('seats', String(options.extraSeats));
      }
      window.location.assign(`/checkout?${nextParams.toString()}`);
      return;
    }

    if (checkoutData?.checkoutUrl) {
      window.location.assign(checkoutData.checkoutUrl);
      return;
    }

    showToast('Checkout Unavailable', 'No checkout session returned by payment gateway.', 'error');
  };

  const handlePlanCheckout = async (planCode: 'starter' | 'growth' | 'enterprise') => {
    if (!paymentConfig?.selfServeEnabled) {
      showToast(
        'Self-Serve Billing Not Active',
        'Payment checkout is not enabled on this server yet. Contact sales@squadpipe.com to activate your plan.',
        'info'
      );
      return;
    }

    setBusyAction(`plan_${planCode}`);
    try {
      const extraSeats = checkoutExtraSeats[planCode] || 0;
      const res = await apiClient.post('/billing/checkout', {
        kind: 'plan',
        planCode,
        billingInterval,
        extraSeats,
        returnPath: '/billing',
      });
      await launchGatewayCheckout(res.data?.data || {}, {
        inPlaceToastMessage: `Workspace subscription switched to ${PLAN_DISPLAY_LABELS[planCode]} (${billingInterval}) with immediate proration.`,
        catalogKey: `${planCode}_${billingInterval}`,
        extraSeats,
      });
    } catch (err: any) {
      showToast(
        'Checkout Error',
        err?.response?.data?.message || err?.message || 'Unable to launch checkout.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreditPackCheckout = async (packCode: 'credits_1000' | 'credits_5000') => {
    if (aiUsage?.plan?.code === 'free') {
      showToast(
        'Paid Plan Required',
        'AI credit top-ups are available on Starter ($199/mo), Growth ($399/mo), Enterprise ($699/mo), and Custom plans.',
        'warning'
      );
      return;
    }
    if (!paymentConfig?.selfServeEnabled) {
      showToast(
        'Self-Serve Billing Not Active',
        'Payment checkout is not enabled on this server yet. Contact sales@squadpipe.com to purchase credit packs.',
        'info'
      );
      return;
    }

    setBusyAction(`pack_${packCode}`);
    try {
      const res = await apiClient.post('/billing/checkout', {
        kind: 'credits',
        packCode,
        returnPath: '/billing',
      });
      await launchGatewayCheckout(res.data?.data || {}, {
        catalogKey: packCode,
      });
    } catch (err: any) {
      showToast(
        'Checkout Error',
        err?.response?.data?.message || err?.message || 'Unable to launch credit pack checkout.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenBillingPortal = async () => {
    setBusyAction('portal');
    try {
      const res = await apiClient.post('/billing/portal', {});
      const portalUrl = res.data?.data?.portalUrl;
      if (portalUrl) {
        window.open(portalUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      showToast(
        'Billing Portal Unavailable',
        err?.response?.data?.message || err?.message || 'Unable to open customer portal.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveExtraSeats = async () => {
    setBusyAction('extra_seats');
    try {
      const res = await apiClient.post('/billing/extra-seats', {
        extraSeats: pendingExtraSeats,
      });
      if (res.data?.success) {
        showToast(
          'Seats Updated',
          res.data?.message || 'Workspace extra seats updated.',
          'success'
        );
        await loadBillingData(false);
      }
    } catch (err: any) {
      showToast(
        'Seat Update Failed',
        err?.response?.data?.message || err?.message || 'Unable to update extra seats.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto py-16 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
        <span>Loading workspace billing and subscription plans...</span>
      </div>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <PageHeader
        title="Billing & Plans"
        subtitle="Manage your SquadPipe subscription tier, extra team seats, invoices, and add-on SquadAI credits."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {onOpenUsage && (
              <button
                type="button"
                onClick={onOpenUsage}
                className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-brand-600 hover:bg-slate-50 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <HardDrive className="w-3.5 h-3.5" />
                <span>Usage &amp; Storage</span>
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadBillingData(true)}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-brand-600 hover:bg-slate-50 disabled:opacity-60 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {/* Active Subscription Status, Seat Allocation & Tier Quotas */}
      {aiUsage?.limits && (
        <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
          <div className="px-6 py-3.5 border-b border-slate-100 bg-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-brand-50 text-brand-600 border border-brand-100">
                <CreditCard className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Active Subscription &amp; Seat Allocation
                </h2>
                <p className="text-[11px] text-slate-500">
                  Manage team seat add-ons, track tier capacity, and access invoices or payment methods.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge label={`Tier: ${aiUsage.limits.planName}`} tone="brand" size="xs" />
              {aiUsage.trial?.isTrial && (
                <StatusBadge
                  label={
                    aiUsage.trial.status === 'trial_active'
                      ? `Trial · ${aiUsage.trial.daysRemaining ?? 0}d left`
                      : `Read-Only · ${aiUsage.trial.readOnlyDaysRemaining ?? 0}d left`
                  }
                  tone={aiUsage.trial.status === 'trial_active' ? 'amber' : 'rose'}
                  size="xs"
                />
              )}
              {paymentConfig &&
                paymentConfig.provider !== 'none' &&
                paymentConfig.paymentEnvironment === 'sandbox' && (
                  <StatusBadge label="Sandbox Billing Mode" tone="amber" size="xs" />
                )}
              {aiUsage.billing?.status === 'active' && paymentConfig?.configured && (
                <button
                  type="button"
                  disabled={busyAction === 'portal'}
                  onClick={() => void handleOpenBillingPortal()}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {busyAction === 'portal' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3 h-3" />
                  )}
                  <span>Manage Billing &amp; Invoices</span>
                </button>
              )}
            </div>
          </div>

          <div className="p-6 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {(() => {
                const lim = aiUsage.limits!;
                const effectiveSeatCap =
                  lim.includedUsers !== null
                    ? lim.maxUsers !== null
                      ? Math.min(lim.includedUsers + lim.purchasedExtraSeats, lim.maxUsers)
                      : lim.includedUsers + lim.purchasedExtraSeats
                    : lim.maxUsers;
                const maxExtraAllowed = getMaxExtraSeatsForPlan(lim.planCode);
                const canManageExtraSeats = maxExtraAllowed > 0;

                return (
                  <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Team Users</span>
                      <Users className="w-3.5 h-3.5 text-slate-400" />
                    </div>
                    <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                      {lim.usage.users.toLocaleString()}
                      {effectiveSeatCap !== null && (
                        <span className="text-xs font-semibold text-slate-400">
                          {' '}
                          / {effectiveSeatCap.toLocaleString()}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {effectiveSeatCap === null
                        ? 'Unlimited workspace seats'
                        : lim.purchasedExtraSeats > 0
                          ? `${lim.includedUsers} included + ${lim.purchasedExtraSeats} extra ($35/mo ea)`
                          : `Up to ${effectiveSeatCap} active/invited users`}
                    </div>
                    {canManageExtraSeats && (
                      <div className="pt-1.5 flex items-center justify-between gap-2 border-t border-slate-200/70">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPendingExtraSeats((v) => Math.max(0, v - 1))}
                            disabled={pendingExtraSeats <= 0 || busyAction === 'extra_seats'}
                            className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                            title="Remove extra seat"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="px-1.5 font-mono text-[11px] font-semibold text-slate-800">
                            +{pendingExtraSeats} seat{pendingExtraSeats === 1 ? '' : 's'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingExtraSeats((v) => Math.min(maxExtraAllowed, v + 1))
                            }
                            disabled={
                              pendingExtraSeats >= maxExtraAllowed || busyAction === 'extra_seats'
                            }
                            className="p-1 rounded border border-slate-200 bg-white text-slate-600 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                            title="Add extra seat ($35/mo)"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                        {pendingExtraSeats !== lim.purchasedExtraSeats && (
                          <button
                            type="button"
                            disabled={busyAction === 'extra_seats'}
                            onClick={() => void handleSaveExtraSeats()}
                            className="px-2 py-1 rounded bg-brand-600 hover:bg-brand-700 text-white text-[10px] font-semibold cursor-pointer disabled:opacity-60"
                          >
                            {busyAction === 'extra_seats' ? 'Saving...' : 'Apply'}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Add-on Credits Wallet</span>
                  <Wallet className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.purchasedCreditsRemaining.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {aiUsage.purchasedCreditsTotal.toLocaleString()} purchased total &bull; Never resets
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {aiUsage.plan?.code === 'free' ? 'Trial AI Credits Left' : 'Monthly Plan Credits Left'}
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.planCreditsRemaining !== null
                    ? aiUsage.planCreditsRemaining.toLocaleString()
                    : 'Unlimited'}
                  {aiUsage.creditLimit > 0 && (
                    <span className="text-xs font-semibold text-slate-400">
                      {' '}
                      / {aiUsage.creditLimit.toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  {aiUsage.plan?.code === 'free'
                    ? 'One-time trial allowance'
                    : `Resets ${new Date(aiUsage.resetsAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        timeZone: 'UTC',
                      })} (UTC)`}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Plan Quotas &amp; Renewal
                </div>
                <div className="text-xs font-semibold text-slate-800 space-y-1 pt-0.5">
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-normal">Candidates:</span>
                    <span className="font-mono tabular-nums">
                      {aiUsage.limits.usage.candidates.toLocaleString()}
                      {aiUsage.limits.maxCandidates !== null
                        ? ` / ${aiUsage.limits.maxCandidates.toLocaleString()}`
                        : ' / ∞'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-normal">Storage:</span>
                    <span className="font-mono tabular-nums">
                      {aiUsage.limits.usage.storageMb} MB
                      {aiUsage.limits.maxStorageMb !== null
                        ? ` / ${
                            aiUsage.limits.maxStorageMb >= 1024
                              ? `${Math.round(aiUsage.limits.maxStorageMb / 1024)} GB`
                              : `${aiUsage.limits.maxStorageMb} MB`
                          }`
                        : ' / ∞'}
                    </span>
                  </div>
                  {aiUsage.billing?.currentPeriodEnd && (
                    <div className="flex justify-between">
                      <span className="text-slate-500 font-normal">Renews:</span>
                      <span className="font-mono tabular-nums">
                        {new Date(aiUsage.billing.currentPeriodEnd).toLocaleDateString()}
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Subscription Plans + Non-Expiring Add-On Credit Packs */}
      {aiUsage && aiUsage.availablePlans && aiUsage.availablePlans.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200/90 card-shadow p-6 text-xs space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Tag className="w-4 h-4 text-brand-600" />
              <span>SquadPipe Plans &amp; Add-On AI Credit Top-Ups</span>
            </div>
            <div className="inline-flex items-center rounded-lg bg-slate-100 p-0.5 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setBillingInterval('monthly')}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  billingInterval === 'monthly'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Monthly
              </button>
              <button
                type="button"
                onClick={() => setBillingInterval('annual')}
                className={`px-2.5 py-1 rounded-md transition-colors cursor-pointer ${
                  billingInterval === 'annual'
                    ? 'bg-white text-brand-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Annual (Save ~17%)
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {aiUsage.availablePlans
              .filter((p) => !p.isCustom)
              .map((p) => {
                const isCurrent = p.code === aiUsage.plan?.code;
                const isRecommended = p.code === 'growth';
                const isPaidTier =
                  p.code === 'starter' || p.code === 'growth' || p.code === 'enterprise';
                const monthlyUsd =
                  billingInterval === 'annual' && p.priceAnnualCents
                    ? Math.round(p.priceAnnualCents / 1200)
                    : Math.round((p.priceMonthlyCents || 0) / 100);
                const extraCount = checkoutExtraSeats[p.code] || 0;
                const maxExtraForCard = getMaxExtraSeatsForPlan(p.code);

                return (
                  <div
                    key={p.code}
                    className={`p-4 rounded-xl border bg-white flex flex-col justify-between gap-3 ${
                      isCurrent
                        ? 'border-brand-400 ring-1 ring-brand-200'
                        : isRecommended
                          ? 'border-brand-200 shadow-xs'
                          : 'border-slate-200/90'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900 text-xs">
                          {isCurrent ? aiUsage.plan.name : p.name}
                        </span>
                        {isCurrent ? (
                          <span className="px-1.5 py-0.5 rounded bg-brand-50 text-brand-700 text-[10px] font-semibold">
                            Current
                          </span>
                        ) : isRecommended ? (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold">
                            Recommended
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-baseline gap-1">
                        <span className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">
                          ${monthlyUsd.toLocaleString()}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {p.code === 'free' ? ' · 14 days' : '/mo'}
                        </span>
                      </div>
                      {billingInterval === 'annual' && isPaidTier && p.priceAnnualCents ? (
                        <div className="text-[10px] font-medium text-emerald-700">
                          Billed ${(p.priceAnnualCents / 100).toLocaleString()}/year (2 months free)
                        </div>
                      ) : null}

                      <div className="text-[11px] font-semibold text-slate-800 pt-1 border-t border-slate-100">
                        {p.monthlyAiCredits > 0
                          ? p.code === 'free' || p.aiCreditsOneTime
                            ? `${p.monthlyAiCredits.toLocaleString()} one-time AI credits`
                            : `${p.monthlyAiCredits.toLocaleString()} AI credits/mo`
                          : 'Custom / Unlimited AI credits'}
                      </div>

                      <ul className="space-y-1 text-[11px] text-slate-600 pt-1">
                        <li className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>
                            {p.includedUsers
                              ? `${p.includedUsers} users${p.maxUsers && p.maxUsers > p.includedUsers ? ` (max ${p.maxUsers} at +$35/seat)` : ''}`
                              : 'Custom team seats'}
                          </span>
                        </li>
                        <li className="flex items-center gap-1.5">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                          <span>
                            {p.maxCandidates
                              ? `${p.maxCandidates.toLocaleString()} candidates · ${
                                  p.maxStorageMb && p.maxStorageMb >= 1024
                                    ? `${Math.round(p.maxStorageMb / 1024)} GB`
                                    : `${p.maxStorageMb} MB`
                                }`
                              : 'Custom database & storage'}
                          </span>
                        </li>
                        <li className="flex items-center gap-1.5">
                          {p.bulkUploadEnabled ? (
                            <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                          ) : (
                            <Lock className="w-3 h-3 text-slate-400 shrink-0" />
                          )}
                          <span>
                            {p.bulkUploadEnabled
                              ? 'Bulk upload, CSV import & Action Center AI'
                              : 'Single CV upload & 5 open jobs max'}
                          </span>
                        </li>
                      </ul>
                    </div>

                    {isPaidTier && (
                      <div className="space-y-2 pt-2 border-t border-slate-100">
                        {!isCurrent && maxExtraForCard > 0 && (
                          <div className="flex items-center justify-between text-[11px] text-slate-600">
                            <span>Extra seats ($35/mo):</span>
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setCheckoutExtraSeats((prev) => ({
                                    ...prev,
                                    [p.code]: Math.max(0, (prev[p.code] || 0) - 1),
                                  }))
                                }
                                disabled={extraCount <= 0}
                                className="p-0.5 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="font-mono font-semibold w-5 text-center">
                                {extraCount}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setCheckoutExtraSeats((prev) => ({
                                    ...prev,
                                    [p.code]: Math.min(maxExtraForCard, (prev[p.code] || 0) + 1),
                                  }))
                                }
                                disabled={extraCount >= maxExtraForCard}
                                className="p-0.5 rounded border border-slate-200 hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        )}

                        <button
                          type="button"
                          disabled={
                            (isCurrent &&
                              aiUsage.billing?.status === 'active' &&
                              aiUsage.billing?.interval === billingInterval) ||
                            busyAction === `plan_${p.code}`
                          }
                          onClick={() =>
                            void handlePlanCheckout(
                              p.code as 'starter' | 'growth' | 'enterprise'
                            )
                          }
                          className={`w-full py-2 px-3 rounded-lg font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50 ${
                            isCurrent &&
                            aiUsage.billing?.status === 'active' &&
                            aiUsage.billing?.interval === billingInterval
                              ? 'bg-slate-100 text-slate-500 cursor-default'
                              : isRecommended
                                ? 'bg-brand-600 hover:bg-brand-700 text-white'
                                : 'bg-slate-900 hover:bg-slate-800 text-white'
                          }`}
                        >
                          {busyAction === `plan_${p.code}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CreditCard className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {isCurrent && aiUsage.billing?.status === 'active'
                              ? aiUsage.billing?.interval === billingInterval
                                ? 'Active Plan'
                                : `Switch to ${billingInterval === 'annual' ? 'Annual' : 'Monthly'}`
                              : `Upgrade to ${p.name}`}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>

          {/* Custom Plan — Manually Provisioned for 51+ Users / Bespoke Requirements */}
          <div
            className={`p-4 rounded-xl border bg-slate-50/70 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 ${
              aiUsage.plan?.isCustom
                ? 'border-brand-400 ring-1 ring-brand-200'
                : 'border-slate-200/90'
            }`}
          >
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900 text-xs">
                  {aiUsage.plan?.isCustom ? aiUsage.plan.name : 'Custom Plan'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-700 text-[10px] font-semibold">
                  51+ Users · Tailored Quote
                </span>
                {aiUsage.plan?.isCustom ? (
                  <span className="px-1.5 py-0.5 rounded bg-brand-50 text-brand-700 text-[10px] font-semibold">
                    Current (Manual Activation)
                  </span>
                ) : (
                  <span className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 text-[10px] font-medium">
                    Activated Manually via Sales
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600">
                Custom seats, candidate &amp; storage quotas, unlimited or custom AI credits, optional Bring-Your-Own AI Key (OpenAI / Claude / Gemini), custom data retention, SLA, and white-glove migration.
              </p>
            </div>
            <a
              href="mailto:sales@squadpipe.com?subject=SquadPipe%20Custom%20Plan%20Quote"
              className="shrink-0 py-2 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 transition-colors"
            >
              <span>{aiUsage.plan?.isCustom ? 'Contact Account Team' : 'Contact Sales'}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {/* Add-on AI Credit Packs */}
          <div className="pt-3 border-t border-slate-200/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-slate-700">
                Non-Expiring Add-On SquadAI Credit Packs (Paid Plans)
              </span>
              {aiUsage.plan?.code === 'free' && (
                <span className="text-[11px] font-medium text-amber-700">
                  Available once subscribed to a paid plan (Starter, Growth, or Enterprise)
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {creditPacks.map((pack) => {
                const disabledOnTrial = aiUsage.plan?.code === 'free';
                return (
                  <div
                    key={pack.code}
                    className="p-3.5 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        +{pack.credits.toLocaleString()} SquadAI Credits
                      </div>
                      <div className="text-[11px] text-slate-500">
                        One-time purchase · ${(pack.priceCents / 100).toLocaleString()} USD · Never expires
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={disabledOnTrial || busyAction === `pack_${pack.code}`}
                      onClick={() => void handleCreditPackCheckout(pack.code)}
                      className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-100 disabled:text-slate-400 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      {busyAction === `pack_${pack.code}` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : disabledOnTrial ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <PlusCircle className="w-3 h-3" />
                      )}
                      <span>Buy ${(pack.priceCents / 100).toLocaleString()}</span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="text-[11px] text-slate-500 pt-1 border-t border-slate-200/70">
            Monthly paid plan credits reset on the 1st of each month (UTC). Starter Trial AI credits (100) are granted one-time only. Purchased add-on credit packs activate automatically whenever plan credits reach 0 and stay in your wallet until consumed.
          </div>
        </div>
      )}

      {/* Top-Up & Granted Add-On Credits Ledger */}
      {aiUsage?.purchaseHistory && aiUsage.purchaseHistory.length > 0 && (
        <div className={`${STAFFING_GRID_FRAME_CLASS} text-xs`}>
          <div className="px-4 py-2.5 bg-white border-b border-slate-200/80 flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
            <div className="flex items-center gap-2">
              <PlusCircle className="w-3.5 h-3.5 text-emerald-600" />
              <span>Purchased &amp; Granted Add-on Credits</span>
            </div>
            <span className="text-slate-400 font-normal">
              {aiUsage.purchaseHistory.length} top-up{' '}
              {aiUsage.purchaseHistory.length === 1 ? 'record' : 'records'}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className={STAFFING_GRID_TABLE_CLASS}>
              <thead className={STAFFING_GRID_THEAD_CLASS}>
                <tr>
                  <GridColumnHeader
                    icon={<PlusCircle className="w-3 h-3" />}
                    label="Credits Added"
                    className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                  />
                  <GridColumnHeader icon={<Tag className="w-3 h-3" />} label="Source" />
                  <GridColumnHeader icon={<FileText className="w-3 h-3" />} label="Reference / Notes" />
                  <GridColumnHeader
                    icon={<Calendar className="w-3 h-3" />}
                    label="Added On"
                    align="right"
                  />
                </tr>
              </thead>
              <tbody className="text-slate-700">
                {aiUsage.purchaseHistory.map((p) => (
                  <tr key={p.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                    <td
                      className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} font-mono font-semibold text-emerald-700 tabular-nums whitespace-nowrap`}
                    >
                      +{p.creditsAdded.toLocaleString()} credits
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-medium text-[11px]">
                        {p.source}
                      </span>
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-600`}>
                      {p.notes || p.referenceId || '—'}
                    </td>
                    <td
                      className={`${STAFFING_GRID_CELL_CLASS} text-right text-slate-500 tabular-nums whitespace-nowrap`}
                    >
                      {new Date(p.createdAt).toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};
