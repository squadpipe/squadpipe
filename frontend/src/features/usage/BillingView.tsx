import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  CreditCard,
  Download,
  ExternalLink,
  FileText,
  HardDrive,
  Info,
  Loader2,
  Lock,
  MessageSquare,
  Minus,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { ModalPortal } from '../../components/shared/ModalPortal';
import { PageHeader } from '../../components/shared/PageHeader';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { TablePagination } from '../../components/shared/TablePagination';
import { useClientPagination } from '../../utils/usePagination';
import {
  DetailTabItem,
  DetailUnderlineTabs,
} from '../../components/shared/DetailPageShell';
import { AccountRequestModal } from './AccountRequestModal';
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
  saveCheckoutContextCache,
  supportsExtraSeatsForPlan,
  type AccountRequestType,
  type AiUsageSummaryResponse,
  type BillingInvoiceRecord,
  type CheckoutPreviewSummary,
  type CreditPackOption,
  type ExtraSeatAddOnPreviewSummary,
  type PublicPaymentConfig,
} from './billingTypes';

interface BillingViewProps {
  showToast: (title: string, message: string, icon?: string) => void;
  canManageBilling?: boolean;
  onOpenUsage?: () => void;
  onOpenSupport?: () => void;
  scrollToPlansNonce?: number;
  onConsumedPlansScroll?: () => void;
}

const PLAN_ORDER: Record<string, number> = {
  free: 0,
  starter: 1,
  growth: 2,
  enterprise: 3,
  custom: 4,
};

const PLAN_AUDIENCE_HINT: Record<'starter' | 'growth' | 'enterprise', string> = {
  starter: 'For solo & boutique staffing desks',
  growth: 'For growing multi-desk staffing teams',
  enterprise: 'For multi-office & high-volume agencies',
};

function formatUsdFromCents(cents: number | null | undefined, currencyCode = 'USD'): string {
  const value = (Number(cents) || 0) / 100;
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

const INVOICE_STATUS_META: Record<
  string,
  { label: string; tone: 'emerald' | 'brand' | 'amber' | 'rose' | 'slate'; bucket: 'paid' | 'open' | 'failed' }
> = {
  completed: { label: 'Paid', tone: 'emerald', bucket: 'paid' },
  paid: { label: 'Paid', tone: 'emerald', bucket: 'paid' },
  succeeded: { label: 'Paid', tone: 'emerald', bucket: 'paid' },
  billed: { label: 'Billed', tone: 'brand', bucket: 'open' },
  ready: { label: 'Open', tone: 'amber', bucket: 'open' },
  processing: { label: 'Processing', tone: 'amber', bucket: 'open' },
  past_due: { label: 'Past Due', tone: 'rose', bucket: 'failed' },
  failed: { label: 'Failed', tone: 'rose', bucket: 'failed' },
  canceled: { label: 'Canceled', tone: 'slate', bucket: 'failed' },
  cancelled: { label: 'Canceled', tone: 'slate', bucket: 'failed' },
};

function getInvoiceStatusDisplay(rawStatus: string) {
  const key = String(rawStatus || '').trim().toLowerCase();
  if (INVOICE_STATUS_META[key]) return INVOICE_STATUS_META[key];
  return {
    label: key ? key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Unknown',
    tone: 'slate' as const,
    bucket: 'open' as const,
  };
}

export const BillingView: React.FC<BillingViewProps> = ({
  showToast,
  canManageBilling: canManageBillingProp = false,
  onOpenUsage,
  onOpenSupport,
  scrollToPlansNonce = 0,
  onConsumedPlansScroll,
}) => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [aiUsage, setAiUsage] = useState<AiUsageSummaryResponse | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(null);
  const [creditPacks, setCreditPacks] = useState<readonly CreditPackOption[]>(DEFAULT_CREDIT_PACKS);
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [requestModalPreset, setRequestModalPreset] = useState<AccountRequestType>('CUSTOM_QUOTE');
  const [showSelfServeSwitcher, setShowSelfServeSwitcher] = useState(false);
  const [confirmCustomSwitch, setConfirmCustomSwitch] = useState(false);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');
  const [activeTab, setActiveTab] = useState<'plans' | 'addons' | 'history'>('plans');
  const [pendingExtraSeats, setPendingExtraSeats] = useState<number>(0);
  const [dropCarriedSeatsByTier, setDropCarriedSeatsByTier] = useState<Record<string, boolean>>({});
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Upgrade & Balance Adjustment Preview Modal State
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSummary, setPreviewSummary] = useState<CheckoutPreviewSummary | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    planCode: 'starter' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
  } | null>(null);

  // Extra Seat Add-On Modal State (Add-on only — no base plan repeat or balance adjustment)
  const [seatAddOnModalOpen, setSeatAddOnModalOpen] = useState(false);
  const [seatAddOnLoading, setSeatAddOnLoading] = useState(false);
  const [seatAddOnSummary, setSeatAddOnSummary] = useState<ExtraSeatAddOnPreviewSummary | null>(null);
  const [seatAddOnError, setSeatAddOnError] = useState<string | null>(null);
  const [seatAddOnTarget, setSeatAddOnTarget] = useState<number | null>(null);

  // Scheduled End-of-Cycle Downgrade Modal State
  const [downgradeModalOpen, setDowngradeModalOpen] = useState(false);
  const [schedulingDowngrade, setSchedulingDowngrade] = useState(false);
  const [downgradeTarget, setDowngradeTarget] = useState<{
    planCode: 'starter' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
    isSeatReductionOnly?: boolean;
  } | null>(null);

  // In-app Cancel Subscription Modal State
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelImmediately, setCancelImmediately] = useState(false);
  const [cancellingPlan, setCancellingPlan] = useState(false);

  // Invoices & History State
  const [invoices, setInvoices] = useState<BillingInvoiceRecord[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(true);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'all' | 'paid' | 'open' | 'failed'>('all');
  const [addonLedgerFilter, setAddonLedgerFilter] = useState<'all' | 'credits' | 'seats'>('all');
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);

  const portalOpenedAtRef = useRef<number>(0);
  const plansSectionRef = useRef<HTMLDivElement | null>(null);
  const extraSeatsRef = useRef<HTMLDivElement | null>(null);
  const intervalInitializedRef = useRef<boolean>(false);
  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const onConsumedPlansScrollRef = useRef(onConsumedPlansScroll);
  onConsumedPlansScrollRef.current = onConsumedPlansScroll;

  useEffect(() => {
    if (!scrollToPlansNonce || loading) return;
    setActiveTab('plans');
    const frameId = window.requestAnimationFrame(() => {
      plansSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      onConsumedPlansScrollRef.current?.();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [scrollToPlansNonce, loading]);

  const navigateToBillingTab = (tab: 'plans' | 'addons' | 'history') => {
    setActiveTab(tab);
    window.requestAnimationFrame(() => {
      const targetEl = tab === 'addons' ? extraSeatsRef.current : plansSectionRef.current;
      targetEl?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const loadBillingData = useCallback(
    async (options?: { manualRefresh?: boolean; syncSubscriptionFirst?: boolean }) => {
      const manualRefresh = Boolean(options?.manualRefresh);
      if (manualRefresh) setRefreshing(true);

      try {
        if (options?.syncSubscriptionFirst) {
          await apiClient.post('/billing/sync-subscription', {}).catch(() => null);
        }

        setInvoicesError(null);
        const [aiRes, billingRes, invoicesRes] = await Promise.allSettled([
          apiClient.get('/settings/ai-usage'),
          apiClient.get('/billing/config'),
          apiClient.get('/billing/invoices'),
        ]);

        if (aiRes.status === 'fulfilled' && aiRes.value.data?.data) {
          const usagePayload = aiRes.value.data.data as AiUsageSummaryResponse;
          setAiUsage(usagePayload);
          setPendingExtraSeats(usagePayload.limits?.purchasedExtraSeats ?? 0);
          if (
            !intervalInitializedRef.current &&
            (usagePayload.billing?.interval === 'annual' ||
              usagePayload.billing?.interval === 'monthly')
          ) {
            intervalInitializedRef.current = true;
            setBillingInterval(usagePayload.billing.interval);
          }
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
        if (invoicesRes.status === 'fulfilled') {
          const invList = invoicesRes.value.data?.data?.invoices;
          setInvoices(Array.isArray(invList) ? invList : []);
        } else {
          const err: any = invoicesRes.reason;
          setInvoicesError(
            err?.response?.data?.message || err?.message || 'Unable to load invoices right now.'
          );
        }
        setInvoicesLoading(false);
        if (manualRefresh) {
          showToastRef.current(
            'Billing Synced',
            'Plan status, payment state, seats, and AI credit wallet are up to date.',
            'refresh'
          );
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    []
  );

  useEffect(() => {
    let followupTimer1: number | null = null;
    let followupTimer2: number | null = null;
    let active = true;

    const init = async () => {
      let postCheckoutReturn = false;
      let postCheckoutCancelled = false;
      let postCheckoutPending = false;
      let txnToSync = '';

      if (typeof window !== 'undefined') {
        const params = new URLSearchParams(window.location.search);
        const ptxn = params.get('_ptxn');
        if (ptxn) {
          window.location.replace(`/checkout?txn=${encodeURIComponent(ptxn)}`);
          return;
        }

        const checkoutStatus = params.get('checkout');
        const dodoStatus = String(params.get('status') || '').trim().toLowerCase();
        const dodoPaymentId = String(params.get('payment_id') || '').trim();
        const dodoSessionId = String(params.get('session_id') || '').trim();
        const dodoSubscriptionId = String(params.get('subscription_id') || '').trim();
        txnToSync = String(
          dodoPaymentId || dodoSessionId || params.get('txn') || dodoSubscriptionId || ''
        ).trim();

        const isDodoSuccess =
          dodoStatus === 'succeeded' || dodoStatus === 'active' || dodoStatus === 'completed';
        const isDodoFailure = dodoStatus === 'failed' || dodoStatus === 'cancelled';
        const isDodoPending =
          dodoStatus === 'processing' ||
          dodoStatus === 'pending' ||
          dodoStatus === 'requires_customer_action';

        const clearReturnParams = () => {
          params.delete('checkout');
          params.delete('txn');
          params.delete('status');
          params.delete('payment_id');
          params.delete('subscription_id');
          params.delete('session_id');
          params.delete('email');
          params.delete('license_key');
          const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
          window.history.replaceState({}, '', nextUrl);
        };

        if (isDodoSuccess || (!dodoStatus && checkoutStatus === 'success')) {
          postCheckoutReturn = true;
          showToastRef.current(
            'Payment Completed',
            'Confirming your payment and applying your updated plan, seats, or AI credits...',
            'success'
          );
          clearReturnParams();
        } else if (isDodoFailure || checkoutStatus === 'cancelled') {
          postCheckoutCancelled = true;
          showToastRef.current(
            dodoStatus === 'failed' ? 'Payment Failed' : 'Payment Cancelled',
            'No charges were completed. Your existing plan and billing remain unchanged.',
            dodoStatus === 'failed' ? 'error' : 'info'
          );
          clearReturnParams();
        } else if (isDodoPending) {
          postCheckoutPending = true;
          showToastRef.current(
            'Payment Processing',
            'Your payment is being processed. Your workspace will update automatically once confirmed.',
            'info'
          );
          clearReturnParams();
        }
      }

      if ((postCheckoutReturn || postCheckoutPending) && txnToSync) {
        const syncRes = await apiClient
          .post('/billing/sync-transaction', { transactionId: txnToSync })
          .catch(() => null);
        if (active && !syncRes?.data?.data?.synced) {
          followupTimer1 = window.setTimeout(async () => {
            await apiClient
              .post('/billing/sync-transaction', { transactionId: txnToSync })
              .catch(() => null);
            if (active) void loadBillingData({ syncSubscriptionFirst: true });
          }, 1800);
        }
      } else if (postCheckoutCancelled && txnToSync) {
        await apiClient
          .post('/billing/sync-transaction', { transactionId: txnToSync })
          .catch(() => null);
      }

      if (active) {
        await loadBillingData({ syncSubscriptionFirst: true });
      }

      if (active && (postCheckoutReturn || postCheckoutPending)) {
        followupTimer2 = window.setTimeout(() => {
          if (active) void loadBillingData({ syncSubscriptionFirst: true });
        }, 4000);
      }
    };

    void init();

    return () => {
      active = false;
      if (followupTimer1) window.clearTimeout(followupTimer1);
      if (followupTimer2) window.clearTimeout(followupTimer2);
    };
  }, [loadBillingData]);

  // Automatically re-sync with Dodo Payments / gateway when returning from Customer Portal
  useEffect(() => {
    const handleReturnFromPortal = () => {
      if (!portalOpenedAtRef.current) return;
      const elapsed = Date.now() - portalOpenedAtRef.current;
      if (elapsed > 1500 && elapsed < 10 * 60 * 1000) {
        portalOpenedAtRef.current = 0;
        void loadBillingData({ syncSubscriptionFirst: true });
      }
    };
    window.addEventListener('focus', handleReturnFromPortal);
    return () => window.removeEventListener('focus', handleReturnFromPortal);
  }, [loadBillingData]);

  const hasBillingPermission = Boolean(
    paymentConfig?.canManageBilling !== undefined
      ? paymentConfig.canManageBilling
      : canManageBillingProp
  );

  const requireBillingPermission = (actionLabel = 'modify workspace billing'): boolean => {
    if (hasBillingPermission) return true;
    showToast(
      'Billing Permission Required',
      `Only the Workspace Super Admin or an Administrator granted billing access can ${actionLabel}.`,
      'warning'
    );
    return false;
  };

  const openAccountRequestModal = (preset: AccountRequestType = 'CUSTOM_QUOTE') => {
    if (preset !== 'GENERAL_SUPPORT' && !requireBillingPermission('submit billing change requests')) {
      return;
    }
    setRequestModalPreset(preset);
    setRequestModalOpen(true);
  };

  const launchGatewayCheckout = async (
    checkoutData: {
      provider?: 'paddle' | 'dodopayments';
      paymentEnvironment?: 'sandbox' | 'production';
      checkoutUrl?: string | null;
      sessionId?: string | null;
      balanceAdjustmentCents?: number;
      completedDirectly?: boolean;
    },
    options?: {
      catalogKey?: string;
      extraSeats?: number;
      prevPlanName?: string;
    }
  ) => {
    if (checkoutData?.completedDirectly) {
      setPreviewModalOpen(false);
      showToast('Plan Updated', 'Your workspace subscription has been upgraded.', 'success');
      await loadBillingData({ syncSubscriptionFirst: true });
      return;
    }

    const activeProvider = checkoutData?.provider || paymentConfig?.provider;
    if (activeProvider === 'paddle' && checkoutData?.sessionId) {
      const clientToken = paymentConfig?.clientToken?.trim() || '';
      if (!clientToken) {
        showToast(
          'Checkout Configuration Incomplete',
          'Payment provider client token is missing on the server.',
          'warning'
        );
        return;
      }

      saveCheckoutContextCache(checkoutData.sessionId, {
        catalog: options?.catalogKey || '',
        extraSeats: Math.max(0, options?.extraSeats ?? 0),
        balanceCreditCents: Math.max(0, checkoutData.balanceAdjustmentCents ?? 0),
        prevPlan: options?.prevPlanName || '',
        lockUpgradeCreditDiscount: Boolean(
          checkoutData.balanceAdjustmentCents && checkoutData.balanceAdjustmentCents > 0
        ),
      });
      window.location.assign(`/checkout?txn=${encodeURIComponent(checkoutData.sessionId)}`);
      return;
    }

    if (checkoutData?.checkoutUrl) {
      window.location.assign(checkoutData.checkoutUrl);
      return;
    }

    showToast('Checkout Unavailable', 'No checkout session returned by payment gateway.', 'error');
  };

  const openCheckoutPreviewModal = async (target: {
    planCode: 'starter' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
  }) => {
    if (!requireBillingPermission('change plans or start checkout')) return;
    if (!paymentConfig?.selfServeEnabled) {
      openAccountRequestModal(isManualOrCustomAgreement ? 'SWITCH_TO_AUTOMATIC' : 'CUSTOM_QUOTE');
      showToast(
        'Self-Serve Billing Not Active',
        'Self-serve checkout is not enabled on this server yet. Submit your request below and our team will assist.',
        'info'
      );
      return;
    }

    setPreviewTarget(target);
    setConfirmCustomSwitch(false);
    setPreviewSummary(null);
    setPreviewError(null);
    setPreviewModalOpen(true);
    setPreviewLoading(true);

    try {
      const res = await apiClient.post('/billing/preview-checkout', target);
      setPreviewSummary(res.data?.data || null);
    } catch (err: any) {
      setPreviewError(
        err?.response?.data?.message || err?.message || 'Unable to calculate upgrade summary.'
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleDirectPlanCheckout = async (target: {
    planCode: 'starter' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
  }) => {
    if (!requireBillingPermission('change plans or start checkout')) return;
    if (!paymentConfig?.selfServeEnabled) {
      openAccountRequestModal(isManualOrCustomAgreement ? 'SWITCH_TO_AUTOMATIC' : 'CUSTOM_QUOTE');
      showToast(
        'Self-Serve Billing Not Active',
        'Self-serve checkout is not enabled on this server yet. Submit your request below and our team will assist.',
        'info'
      );
      return;
    }

    setBusyAction(`plan_${target.planCode}`);
    try {
      const res = await apiClient.post('/billing/checkout', {
        kind: 'plan',
        planCode: target.planCode,
        billingInterval: target.billingInterval,
        extraSeats: target.extraSeats,
        returnPath: '/billing',
      });
      const data = res.data?.data || {};
      await launchGatewayCheckout(data, {
        catalogKey: `${target.planCode}_${target.billingInterval}`,
        extraSeats: target.extraSeats,
        prevPlanName: data.isPlanSwitch ? currentPlanName : undefined,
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

  const handleConfirmPreviewCheckout = async () => {
    if (!requireBillingPermission('complete checkout')) return;
    if (!previewTarget) return;
    if (isManualOrCustomAgreement && !confirmCustomSwitch) {
      showToast(
        'Confirmation Required',
        'Please confirm that switching to self-serve replaces your current Custom Plan terms once payment finishes.',
        'warning'
      );
      return;
    }
    setBusyAction('confirm_checkout');
    try {
      const res = await apiClient.post('/billing/checkout', {
        kind: 'plan',
        planCode: previewTarget.planCode,
        billingInterval: previewTarget.billingInterval,
        extraSeats: previewTarget.extraSeats,
        returnPath: '/billing',
        ...(isManualOrCustomAgreement ? { confirmSwitchFromCustom: true } : {}),
      });
      await launchGatewayCheckout(res.data?.data || {}, {
        catalogKey: `${previewTarget.planCode}_${previewTarget.billingInterval}`,
        extraSeats: previewTarget.extraSeats,
        prevPlanName: previewSummary?.isUpgradeFromActive ? previewSummary.currentPlanName : undefined,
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
    if (!requireBillingPermission('purchase AI credit packs')) return;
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
    if (!requireBillingPermission('open the billing portal or manage payment methods')) return;
    setBusyAction('portal');
    try {
      const res = await apiClient.post('/billing/portal', {});
      const portalUrl = res.data?.data?.portalUrl;
      if (portalUrl) {
        portalOpenedAtRef.current = Date.now();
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

  const handleDownloadInvoice = async (inv: BillingInvoiceRecord) => {
    if (!requireBillingPermission('download billing invoices')) return;
    setDownloadingInvoiceId(inv.id);
    try {
      const res = await apiClient.get(
        `/billing/invoices/${encodeURIComponent(inv.id)}/download`,
        { responseType: 'blob' }
      );
      const contentType = String(res.headers?.['content-type'] || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const text = await (res.data as Blob).text();
        const parsed = JSON.parse(text || '{}');
        const downloadUrl = parsed?.data?.url;
        if (downloadUrl) {
          window.open(downloadUrl, '_blank', 'noopener,noreferrer');
          return;
        }
        throw new Error(parsed?.message || 'Invoice URL is unavailable.');
      }

      const blobUrl = window.URL.createObjectURL(res.data as Blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = `squadpipe-invoice-${inv.invoiceNumber || inv.id}.pdf`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1500);
    } catch (err: any) {
      let message = err?.message || 'Unable to download PDF invoice.';
      if (err?.response?.data instanceof Blob) {
        try {
          const txt = await err.response.data.text();
          const parsed = JSON.parse(txt);
          if (parsed?.message) message = parsed.message;
        } catch {
          // Keep fallback error message
        }
      } else if (err?.response?.data?.message) {
        message = err.response.data.message;
      }
      showToast('Invoice Download Unavailable', message, 'error');
    } finally {
      setDownloadingInvoiceId(null);
    }
  };

  const openSeatAddOnModal = async (targetExtraSeats: number) => {
    if (!requireBillingPermission('add extra team seats')) return;
    setSeatAddOnTarget(targetExtraSeats);
    setSeatAddOnSummary(null);
    setSeatAddOnError(null);
    setSeatAddOnModalOpen(true);
    setSeatAddOnLoading(true);
    try {
      const res = await apiClient.post('/billing/preview-extra-seats', {
        extraSeats: targetExtraSeats,
      });
      setSeatAddOnSummary(res.data?.data || null);
    } catch (err: any) {
      setSeatAddOnError(
        err?.response?.data?.message || err?.message || 'Unable to calculate add-on seat pricing.'
      );
    } finally {
      setSeatAddOnLoading(false);
    }
  };

  const handleConfirmSeatAddOn = async () => {
    if (!requireBillingPermission('purchase extra team seats')) return;
    if (seatAddOnTarget === null) return;
    setBusyAction('extra_seats');
    try {
      const res = await apiClient.post('/billing/extra-seats', {
        extraSeats: seatAddOnTarget,
      });
      const resData = res.data?.data;
      if (resData?.requiresCheckout && (resData?.checkoutUrl || resData?.sessionId)) {
        setSeatAddOnModalOpen(false);
        const activeProvider = resData.provider || paymentConfig?.provider;
        if (activeProvider === 'paddle' && resData.sessionId) {
          const rawCents = seatAddOnSummary
            ? seatAddOnSummary.rawImmediateSubtotalCents ??
              seatAddOnSummary.immediateSubtotalCents
            : 0;
          saveCheckoutContextCache(resData.sessionId, {
            catalog: 'extra_seats',
            planParam: seatAddOnSummary
              ? `${seatAddOnSummary.planCode}_${seatAddOnSummary.billingInterval}`
              : '',
            extraSeats: resData.addedSeats ?? seatAddOnSummary?.addedSeats ?? 1,
            balanceCreditCents: 0,
            rawCents: rawCents > 0 ? rawCents : 0,
            discountAmountCents:
              (seatAddOnSummary?.discountAmountCents ?? 0) > 0
                ? seatAddOnSummary?.discountAmountCents
                : 0,
            discountPercent:
              (seatAddOnSummary?.discountPercent ?? 0) > 0
                ? seatAddOnSummary?.discountPercent ?? null
                : null,
            discountCode: seatAddOnSummary?.discountCode || '',
            lockUpgradeCreditDiscount: false,
          });
          window.location.assign(`/checkout?txn=${encodeURIComponent(resData.sessionId)}`);
          return;
        }
        window.location.assign(resData.checkoutUrl);
        return;
      }
      if (res.data?.success) {
        showToast(
          'Extra Seats Added',
          res.data?.message || 'Extra team seats have been added to your plan.',
          'success'
        );
        setSeatAddOnModalOpen(false);
        await loadBillingData({ syncSubscriptionFirst: true });
      }
    } catch (err: any) {
      showToast(
        'Seat Update Failed',
        err?.response?.data?.message || err?.message || 'Unable to add extra seats.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const openDowngradeModal = (target: {
    planCode: 'starter' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
    isSeatReductionOnly?: boolean;
  }) => {
    setDowngradeTarget(target);
    setDowngradeModalOpen(true);
  };

  const handleConfirmScheduleDowngrade = async () => {
    if (!requireBillingPermission('schedule a downgrade')) return;
    if (!downgradeTarget) return;
    setSchedulingDowngrade(true);
    try {
      const res = await apiClient.post('/billing/schedule-downgrade', {
        planCode: downgradeTarget.planCode,
        billingInterval: downgradeTarget.billingInterval,
        extraSeats: downgradeTarget.extraSeats,
      });
      showToast(
        'Downgrade Scheduled',
        res.data?.message ||
          'Your downgrade will take effect automatically at the end of the current billing period.',
        'info'
      );
      setDowngradeModalOpen(false);
      await loadBillingData({ syncSubscriptionFirst: false });
    } catch (err: any) {
      showToast(
        'Unable to Schedule Downgrade',
        err?.response?.data?.message || err?.message || 'Could not schedule downgrade.',
        'error'
      );
    } finally {
      setSchedulingDowngrade(false);
    }
  };

  const handleCancelScheduledDowngrade = async () => {
    if (!requireBillingPermission('cancel a scheduled plan change')) return;
    setBusyAction('cancel_scheduled_downgrade');
    try {
      const res = await apiClient.post('/billing/cancel-scheduled-downgrade', {});
      showToast(
        'Scheduled Downgrade Cancelled',
        res.data?.message || 'Your current plan will renew normally.',
        'success'
      );
      await loadBillingData({ syncSubscriptionFirst: false });
    } catch (err: any) {
      showToast(
        'Update Failed',
        err?.response?.data?.message || err?.message || 'Unable to cancel scheduled downgrade.',
        'error'
      );
      await loadBillingData({ syncSubscriptionFirst: false });
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeatAdjustmentSubmit = async () => {
    if (!requireBillingPermission('adjust workspace seats')) return;
    const planCode = aiUsage?.limits?.planCode;
    if (planCode !== 'starter' && planCode !== 'growth' && planCode !== 'enterprise') {
      return;
    }

    const currentSeats = aiUsage?.limits?.purchasedExtraSeats ?? 0;
    const currentInterval: 'monthly' | 'annual' =
      aiUsage?.billing?.interval === 'annual' ? 'annual' : billingInterval;

    // Increasing extra seats is a pure add-on on the existing subscription (no base plan checkout / balance adjustment)
    if (pendingExtraSeats > currentSeats) {
      await openSeatAddOnModal(pendingExtraSeats);
      return;
    }

    // Reducing extra seats is a downgrade -> schedules cleanly for end of current billing period
    if (pendingExtraSeats < currentSeats) {
      openDowngradeModal({
        planCode,
        billingInterval: currentInterval,
        extraSeats: pendingExtraSeats,
        isSeatReductionOnly: true,
      });
    }
  };

  const handleConfirmCancelSubscription = async () => {
    if (!requireBillingPermission('cancel the subscription')) return;
    setCancellingPlan(true);
    try {
      const res = await apiClient.post('/billing/cancel-subscription', {
        immediately: cancelImmediately,
      });
      showToast(
        'Subscription Updated',
        res.data?.message ||
          (cancelImmediately
            ? 'Your subscription has been cancelled immediately.'
            : 'Your subscription will cancel at the end of the billing period.'),
        'info'
      );
      setCancelModalOpen(false);
      await loadBillingData({ syncSubscriptionFirst: true });
    } catch (err: any) {
      showToast(
        'Cancellation Failed',
        err?.response?.data?.message || err?.message || 'Unable to cancel subscription.',
        'error'
      );
    } finally {
      setCancellingPlan(false);
    }
  };

  const handleRevokeCancellation = async () => {
    if (!requireBillingPermission('revoke subscription cancellation')) return;
    setBusyAction('revoke_cancel');
    try {
      const res = await apiClient.post('/billing/revoke-cancellation', {});
      showToast(
        'Cancellation Revoked',
        res.data?.message ||
          'Your subscription cancellation has been revoked and will renew normally.',
        'success'
      );
      await loadBillingData({ syncSubscriptionFirst: true });
    } catch (err: any) {
      showToast(
        'Unable to Revoke Cancellation',
        err?.response?.data?.message || err?.message || 'Unable to revoke cancellation.',
        'error'
      );
    } finally {
      setBusyAction(null);
    }
  };

  const combinedAddonHistory = useMemo(() => {
    type AddonRow = {
      id: string;
      kind: 'credits' | 'seats';
      quantity: number;
      source: string;
      refundStatus: string | null;
      creditsRemaining?: number;
      refundEligible?: boolean;
      notes: string;
      paymentRef: string | null;
      amountCents?: number;
      currencyCode?: string;
      createdAt: string;
    };

    const invoiceById = new Map(invoices.map((inv) => [inv.id, inv]));
    const rows: AddonRow[] = [];
    const seenSeatPaymentIds = new Set<string>();

    for (const p of aiUsage?.purchaseHistory ?? []) {
      const matchedInv = p.paymentId ? invoiceById.get(p.paymentId) : undefined;
      rows.push({
        id: `credit:${p.id}`,
        kind: 'credits',
        quantity: p.creditsAdded,
        source: p.source,
        refundStatus: p.refundStatus ?? null,
        creditsRemaining: p.creditsRemaining,
        refundEligible: p.refundEligible,
        notes: p.notes || 'SquadAI Credit Top-Up',
        paymentRef: p.paymentId || p.referenceId || null,
        amountCents: matchedInv?.amountCents,
        currencyCode: matchedInv?.currencyCode,
        createdAt: p.createdAt,
      });
    }

    for (const s of aiUsage?.seatPurchaseHistory ?? []) {
      if (s.paymentId) seenSeatPaymentIds.add(s.paymentId);
      const matchedInv = s.paymentId ? invoiceById.get(s.paymentId) : undefined;
      rows.push({
        id: `seat:${s.id}`,
        kind: 'seats',
        quantity: s.seatsAdded,
        source: s.source,
        refundStatus: s.refundStatus ?? null,
        notes:
          matchedInv?.description ||
          s.notes ||
          `Extra Team Seats (+${s.seatsAdded} ${s.seatsAdded === 1 ? 'seat' : 'seats'})`,
        paymentRef: s.paymentId || s.referenceId || null,
        amountCents: matchedInv?.amountCents,
        currencyCode: matchedInv?.currencyCode,
        createdAt: s.createdAt,
      });
    }

    for (const inv of invoices) {
      if (seenSeatPaymentIds.has(inv.id)) continue;
      const stLower = String(inv.status || '').trim().toLowerCase();
      if (stLower !== 'paid' && stLower !== 'completed' && stLower !== 'billed' && stLower !== 'refunded') {
        continue;
      }
      const addonMatch = inv.description.match(/\(\+(\d+)\s*seats?\)/i);
      const planSeatMatch = inv.description.match(/\+\s*(\d+)\s*extra\s*seats?/i);
      const seatCount = addonMatch?.[1]
        ? Number.parseInt(addonMatch[1], 10)
        : planSeatMatch?.[1]
          ? Number.parseInt(planSeatMatch[1], 10)
          : 0;
      if (!Number.isFinite(seatCount) || seatCount <= 0) continue;

      seenSeatPaymentIds.add(inv.id);
      rows.push({
        id: `seat-inv:${inv.id}`,
        kind: 'seats',
        quantity: seatCount,
        source: 'PURCHASE',
        refundStatus: stLower === 'refunded' ? 'refunded' : null,
        notes: `${inv.description} (${inv.provider})`,
        paymentRef: inv.invoiceNumber ? `${inv.invoiceNumber} · ${inv.id}` : inv.id,
        amountCents: inv.amountCents,
        currencyCode: inv.currencyCode,
        createdAt: inv.billedAt || inv.createdAt,
      });
    }

    rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    return rows;
  }, [aiUsage?.purchaseHistory, aiUsage?.seatPurchaseHistory, invoices]);

  const filteredAddonHistory = useMemo(() => {
    if (addonLedgerFilter === 'all') return combinedAddonHistory;
    return combinedAddonHistory.filter((item) => item.kind === addonLedgerFilter);
  }, [combinedAddonHistory, addonLedgerFilter]);

  const filteredInvoices = useMemo(() => {
    const query = invoiceSearch.trim().toLowerCase();
    return invoices.filter((inv) => {
      if (invoiceStatusFilter !== 'all') {
        const meta = getInvoiceStatusDisplay(inv.status);
        if (meta.bucket !== invoiceStatusFilter) return false;
      }
      if (!query) return true;
      return (
        inv.id.toLowerCase().includes(query) ||
        (inv.invoiceNumber || '').toLowerCase().includes(query) ||
        inv.description.toLowerCase().includes(query) ||
        inv.status.toLowerCase().includes(query)
      );
    });
  }, [invoices, invoiceSearch, invoiceStatusFilter]);

  const invoicesPagination = useClientPagination(
    filteredInvoices,
    10,
    `${invoiceSearch}:${invoiceStatusFilter}:${invoices.length}`
  );
  const purchasesPagination = useClientPagination(
    filteredAddonHistory,
    10,
    `${addonLedgerFilter}:${filteredAddonHistory.length}`
  );

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto py-16 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
        <span>Loading your billing details and plans...</span>
      </div>
    );
  }

  const currentPlanCode = aiUsage?.plan?.code || 'free';
  const currentPlanName = aiUsage?.limits?.planName || aiUsage?.plan?.name || '14-Day Trial';
  const billingInfo = aiUsage?.billing;
  const trialInfo = aiUsage?.trial;
  const lim = aiUsage?.limits;
  const billingProviderLower = String(billingInfo?.provider || '').trim().toLowerCase();
  const isGatewayProvider =
    billingProviderLower === 'dodopayments' || billingProviderLower === 'paddle';
  const isManualOrCustomAgreement = Boolean(
    !isGatewayProvider &&
      (aiUsage?.plan?.isCustom ||
        aiUsage?.limits?.isCustom ||
        currentPlanCode === 'custom' ||
        billingProviderLower === 'manual' ||
        billingProviderLower === 'custom')
  );
  const isPaidSelfServePlan =
    !isManualOrCustomAgreement &&
    (currentPlanCode === 'starter' ||
      currentPlanCode === 'growth' ||
      currentPlanCode === 'enterprise');
  const isSubscriptionActive = billingInfo?.status === 'active';
  const isCancelScheduled = Boolean(isSubscriptionActive && billingInfo?.cancelAtPeriodEnd);
  const scheduledChange = billingInfo?.scheduledChange || null;
  const isSubscriptionPastDue = billingInfo?.status === 'past_due';
  const isSubscriptionOnHold = billingInfo?.status === 'on_hold';
  const isSubscriptionPaused = billingInfo?.status === 'paused';
  const isSubscriptionSuspended =
    isSubscriptionPaused || isSubscriptionOnHold || isSubscriptionPastDue;
  const isSubscriptionCanceled = billingInfo?.status === 'canceled';
  const isSelfServeEnabled = Boolean(paymentConfig?.selfServeEnabled);
  const canOpenPortal = Boolean(paymentConfig?.configured && isGatewayProvider);
  const canCancelInApp = Boolean(
    isSubscriptionActive &&
      !isCancelScheduled &&
      isPaidSelfServePlan &&
      isSelfServeEnabled
  );

  const currentPlanRank = PLAN_ORDER[currentPlanCode] ?? 0;
  const currentExtraSeats = lim?.purchasedExtraSeats ?? 0;
  const supportsExtraSeats = supportsExtraSeatsForPlan(currentPlanCode);
  const effectiveSeatCap =
    lim?.includedUsers !== null && lim?.includedUsers !== undefined
      ? lim.maxUsers !== null && lim.maxUsers !== undefined
        ? Math.min(lim.includedUsers + currentExtraSeats, lim.maxUsers)
        : lim.includedUsers + currentExtraSeats
      : lim?.maxUsers ?? null;

  const activeSeatUnitCents =
    billingInfo?.interval === 'annual' ? 2900 : 3500;
  const isCatalogKeyMissing = (catalogKey: string): boolean =>
    Boolean(
      paymentConfig?.configured &&
        paymentConfig?.provider &&
        paymentConfig.provider !== 'none' &&
        paymentConfig.catalogAvailability &&
        paymentConfig.catalogAvailability[catalogKey] === false
    );
  const activeSeatCatalogKey =
    billingInfo?.interval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
  const activeSeatAddOnComingSoon = isCatalogKeyMissing(activeSeatCatalogKey);
  const currentPlanRow = aiUsage?.availablePlans?.find((p) => p.code === currentPlanCode);
  const getIncludedSeatsForPlanCode = (code?: string | null): number | null => {
    const clean = String(code || '').trim().toLowerCase();
    const matched = aiUsage?.availablePlans?.find((p) => p.code === clean);
    if (matched?.includedUsers != null) return matched.includedUsers;
    if (clean === 'starter') return 5;
    if (clean === 'growth') return 15;
    if (clean === 'enterprise') return 30;
    return null;
  };
  const activePlanPriceLabel =
    currentPlanCode === 'free'
      ? 'Free 14-day evaluation'
      : aiUsage?.plan?.isCustom
        ? 'Custom agreement'
        : currentPlanRow
          ? billingInfo?.interval === 'annual' && currentPlanRow.priceAnnualCents
            ? `$${Math.round(currentPlanRow.priceAnnualCents / 1200).toLocaleString()}/mo (billed $${(currentPlanRow.priceAnnualCents / 100).toLocaleString()}/yr)`
            : `$${Math.round((currentPlanRow.priceMonthlyCents || 0) / 100).toLocaleString()}/mo`
          : '';

  const seatDelta = pendingExtraSeats - currentExtraSeats;
  const seatPercent =
    effectiveSeatCap && effectiveSeatCap > 0
      ? Math.min(100, Math.round(((lim?.usage?.users ?? 0) / effectiveSeatCap) * 100))
      : 0;

  const billingTabs: Array<DetailTabItem<'plans' | 'addons' | 'history'>> = [
    {
      id: 'plans',
      label: isManualOrCustomAgreement ? 'Agreement & Plans' : 'Plans',
      icon: CreditCard,
    },
    {
      id: 'addons',
      label: 'Seats & Credits',
      icon: Sparkles,
      ...(currentExtraSeats > 0
        ? { badge: `+${currentExtraSeats} seats`, badgeTone: 'brand' as const }
        : (aiUsage?.purchasedCreditsRemaining ?? 0) > 0
          ? { badge: 'Active', badgeTone: 'emerald' as const }
          : combinedAddonHistory.length > 0
            ? { badge: combinedAddonHistory.length, badgeTone: 'neutral' as const }
            : {}),
    },
    {
      id: 'history',
      label: 'Invoices & History',
      icon: FileText,
      ...(invoices.length > 0
        ? { badge: invoices.length, badgeTone: 'neutral' as const }
        : {}),
    },
  ];

  type PriorityBanner = {
    tone: 'rose' | 'amber' | 'brand' | 'slate';
    icon: React.ReactNode;
    title: string;
    message: string;
    actionLabel?: string;
    actionBusy?: boolean;
    onAction?: () => void;
    actionTone?: 'primary' | 'danger' | 'amber' | 'secondary';
  };

  let priorityBanner: PriorityBanner | null = null;
  if (isSubscriptionOnHold) {
    priorityBanner = {
      tone: 'rose',
      icon: <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />,
      title: 'Subscription On Hold — Workspace Read-Only',
      message:
        'A renewal charge failed. Update your payment method in the Customer Portal to restore full editing access.',
      actionLabel: canOpenPortal ? 'Update Payment Method' : undefined,
      actionBusy: busyAction === 'portal',
      actionTone: 'danger',
      onAction: canOpenPortal ? () => void handleOpenBillingPortal() : undefined,
    };
  } else if (isSubscriptionPastDue) {
    priorityBanner = {
      tone: 'rose',
      icon: <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />,
      title: 'Payment Past Due — Action Required',
      message: 'Your latest renewal payment did not go through. Update your card to keep your plan active.',
      actionLabel: canOpenPortal ? 'Update Payment Method' : undefined,
      actionBusy: busyAction === 'portal',
      actionTone: 'danger',
      onAction: canOpenPortal ? () => void handleOpenBillingPortal() : undefined,
    };
  } else if (isSubscriptionPaused) {
    priorityBanner = {
      tone: 'amber',
      icon: <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />,
      title: 'Subscription Paused — Workspace Read-Only',
      message: isManualOrCustomAgreement
        ? 'Your custom agreement billing is paused and edits are locked. Contact your account team to resume.'
        : 'Billing is paused and workspace edits are locked. Resume your subscription in the Customer Portal anytime.',
      actionLabel: canOpenPortal
        ? 'Open Customer Portal'
        : isManualOrCustomAgreement
          ? 'Contact Account Team'
          : undefined,
      actionBusy: busyAction === 'portal',
      actionTone: canOpenPortal ? 'amber' : 'primary',
      onAction: canOpenPortal
        ? () => void handleOpenBillingPortal()
        : isManualOrCustomAgreement
          ? () => openAccountRequestModal('PLAN_ADJUSTMENT')
          : undefined,
    };
  } else if (trialInfo?.isTrial && trialInfo.status !== 'trial_active' && !isSubscriptionCanceled && !isManualOrCustomAgreement) {
    priorityBanner = {
      tone: 'rose',
      icon: <Sparkles className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />,
      title: `Trial Ended · Read-Only Mode (${trialInfo.readOnlyDaysRemaining ?? 0} days left before archival)`,
      message: isSelfServeEnabled
        ? 'Your 14-day evaluation ended. Choose any plan below to immediately restore creating and editing.'
        : 'Your workspace is read-only. Contact our Account Team to activate a plan and restore access.',
      actionLabel: isSelfServeEnabled ? 'Choose a Plan' : 'Request Activation',
      actionTone: 'danger',
      onAction: isSelfServeEnabled
        ? () => navigateToBillingTab('plans')
        : () => openAccountRequestModal('CUSTOM_QUOTE'),
    };
  } else if (isCancelScheduled) {
    priorityBanner = {
      tone: 'amber',
      icon: <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />,
      title: 'Subscription Cancellation Scheduled',
      message: `Your ${currentPlanName} plan stays active until ${
        billingInfo?.currentPeriodEnd
          ? new Date(billingInfo.currentPeriodEnd).toLocaleDateString('en-US', {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })
          : 'period end'
      }. Resume renewing anytime before then.`,
      actionLabel: 'Revoke Cancellation',
      actionBusy: busyAction === 'revoke_cancel',
      actionTone: 'amber',
      onAction: () => void handleRevokeCancellation(),
    };
  } else if (scheduledChange) {
    priorityBanner = {
      tone: 'amber',
      icon: <Calendar className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />,
      title: 'Scheduled End-of-Cycle Plan Change',
      message: `Switching to ${scheduledChange.planName} (${
        scheduledChange.billingInterval === 'annual' ? 'Annual' : 'Monthly'
      }${
        scheduledChange.extraSeats > 0 ? ` + ${scheduledChange.extraSeats} seats` : ''
      }) on ${new Date(scheduledChange.effectiveAt).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      })}.`,
      actionLabel: 'Keep Current Plan',
      actionBusy: busyAction === 'cancel_scheduled_downgrade',
      actionTone: 'secondary',
      onAction: () => void handleCancelScheduledDowngrade(),
    };
  } else if (isSubscriptionCanceled && !isSubscriptionActive) {
    priorityBanner = {
      tone: 'slate',
      icon: <Info className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />,
      title: 'Previous Subscription Ended',
      message: 'No recurring charges are active. Select any plan below whenever you are ready to reactivate.',
      actionLabel: isSelfServeEnabled ? 'View Plans' : undefined,
      actionTone: 'primary',
      onAction: isSelfServeEnabled ? () => navigateToBillingTab('plans') : undefined,
    };
  } else if (trialInfo?.isTrial && !isManualOrCustomAgreement) {
    priorityBanner = {
      tone: 'brand',
      icon: <Sparkles className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />,
      title: `14-Day Free Trial · ${trialInfo.daysRemaining ?? 0} day${trialInfo.daysRemaining === 1 ? '' : 's'} remaining`,
      message: isSelfServeEnabled
        ? 'Pick Starter, Growth, or Enterprise below anytime to unlock team seats, bulk CV uploads, and monthly AI credits.'
        : 'Contact our Account Team anytime to activate Starter, Growth, Enterprise, or a custom agreement.',
      actionLabel: !isSelfServeEnabled ? 'Request Activation' : undefined,
      actionTone: 'primary',
      onAction: !isSelfServeEnabled ? () => openAccountRequestModal('CUSTOM_QUOTE') : undefined,
    };
  }

  return (
    <section className="max-w-6xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-10 animate-fade-in">
      <PageHeader
        title="Billing & Plans"
        subtitle="Manage your subscription, seats, AI credits, and invoices in one place."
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
              title={isSelfServeEnabled || isGatewayProvider ? 'Sync billing status with payment gateway' : 'Refresh'}
              onClick={() =>
                void loadBillingData({
                  manualRefresh: true,
                  syncSubscriptionFirst: isSelfServeEnabled || isGatewayProvider,
                })
              }
              className="h-8 w-8 rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-brand-600 hover:bg-slate-50 disabled:opacity-60 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            {canOpenPortal && (
              <button
                type="button"
                disabled={!hasBillingPermission || busyAction === 'portal'}
                onClick={() => void handleOpenBillingPortal()}
                title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                className="h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {busyAction === 'portal' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                <span>Invoices &amp; Card</span>
              </button>
            )}
          </div>
        }
      />

      {/* Consolidated Single Priority Status Banner (Never stacks multiple top alerts) */}
      {priorityBanner && (
        <div
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
            priorityBanner.tone === 'rose'
              ? 'border-rose-200 bg-rose-50/95 text-rose-900'
              : priorityBanner.tone === 'amber'
                ? 'border-amber-200 bg-amber-50/90 text-amber-900'
                : priorityBanner.tone === 'brand'
                  ? 'border-brand-200 bg-brand-50/60 text-slate-800'
                  : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0 flex-1">
            {priorityBanner.icon}
            <div className="min-w-0">
              <div className="font-bold">{priorityBanner.title}</div>
              <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">
                {priorityBanner.message}
              </p>
            </div>
          </div>
          {priorityBanner.actionLabel && priorityBanner.onAction && (
            <button
              type="button"
              disabled={!hasBillingPermission || Boolean(priorityBanner.actionBusy)}
              onClick={priorityBanner.onAction}
              title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
              className={`px-3.5 py-1.5 rounded-lg font-semibold text-[11px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
                priorityBanner.actionTone === 'danger'
                  ? 'bg-rose-600 hover:bg-rose-700 text-white'
                  : priorityBanner.actionTone === 'amber'
                    ? 'bg-amber-600 hover:bg-amber-700 text-white'
                    : priorityBanner.actionTone === 'secondary'
                      ? 'border border-amber-300 bg-white hover:bg-amber-100 text-amber-900'
                      : 'bg-slate-900 hover:bg-slate-800 text-white'
              }`}
            >
              {priorityBanner.actionBusy && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>{priorityBanner.actionLabel}</span>
            </button>
          )}
        </div>
      )}

      {/* SECTION 1: Clean Current Plan Overview Card */}
      {lim && (
        <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-xl bg-brand-50 text-brand-600 border border-brand-100">
                <CreditCard className="w-4 h-4" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-sm font-bold text-slate-900">{currentPlanName}</h2>
                  {isCancelScheduled ? (
                    <StatusBadge label="Cancels at Period End" tone="amber" size="xs" />
                  ) : isSubscriptionActive ? (
                    <StatusBadge label="Active" tone="emerald" size="xs" />
                  ) : isSubscriptionPastDue ? (
                    <StatusBadge label="Past Due" tone="rose" size="xs" />
                  ) : isSubscriptionOnHold ? (
                    <StatusBadge label="On Hold" tone="rose" size="xs" />
                  ) : isSubscriptionPaused ? (
                    <StatusBadge label="Paused" tone="amber" size="xs" />
                  ) : isSubscriptionCanceled ? (
                    <StatusBadge label="Cancelled" tone="rose" size="xs" />
                  ) : isManualOrCustomAgreement ? (
                    <StatusBadge label="Custom Agreement" tone="emerald" size="xs" />
                  ) : (
                    <StatusBadge label="Free Trial" tone="brand" size="xs" />
                  )}
                  {paymentConfig &&
                    paymentConfig.provider !== 'none' &&
                    isSelfServeEnabled &&
                    paymentConfig.configured &&
                    paymentConfig.paymentEnvironment === 'sandbox' && (
                      <StatusBadge label="Test Mode" tone="amber" size="xs" />
                    )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">{activePlanPriceLabel}</p>
              </div>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {!hasBillingPermission && (
                <span className="px-2.5 py-1 rounded-full bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800 inline-flex items-center gap-1">
                  <Lock className="w-3 h-3" />
                  <span>View-Only (Super Admin required)</span>
                </span>
              )}
              {isSelfServeEnabled && (currentPlanCode === 'free' || (isSubscriptionCanceled && !isSubscriptionActive)) && (
                <button
                  type="button"
                  onClick={() => navigateToBillingTab('plans')}
                  className="px-3.5 py-1.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <span>Choose a Plan</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
              {canCancelInApp && (
                <button
                  type="button"
                  disabled={!hasBillingPermission}
                  onClick={() => {
                    if (!requireBillingPermission('cancel the subscription')) return;
                    setCancelImmediately(false);
                    setCancelModalOpen(true);
                  }}
                  title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                  className="h-8 px-3 rounded-lg border border-rose-200/80 bg-white hover:bg-rose-50 hover:border-rose-300 text-rose-700 font-semibold text-[11px] inline-flex items-center gap-1.5 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  <span>Cancel Subscription</span>
                </button>
              )}
            </div>
          </div>

          <div className="p-6 grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Tile 1: Team Seats */}
            <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 flex flex-col justify-between gap-2.5">
              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Team Seats</span>
                  <Users className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div>
                  <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                    {lim.usage.users.toLocaleString()}
                    {effectiveSeatCap !== null ? (
                      <span className="text-xs font-semibold text-slate-500 font-sans">
                        {' '}
                        of {effectiveSeatCap.toLocaleString()} used
                      </span>
                    ) : (
                      <span className="text-xs font-semibold text-slate-500 font-sans"> · Unlimited</span>
                    )}
                  </div>
                  {effectiveSeatCap !== null && (
                    <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden mt-2">
                      <div
                        className={`h-full rounded-full transition-all ${
                          seatPercent >= 90 ? 'bg-amber-500' : 'bg-brand-600'
                        }`}
                        style={{ width: `${seatPercent}%` }}
                      />
                    </div>
                  )}
                </div>
                <div className="text-[11px] text-slate-600">
                  {effectiveSeatCap === null
                    ? 'Custom unlimited team seats enabled'
                    : currentExtraSeats > 0
                      ? `${lim.includedUsers} included + ${currentExtraSeats} extra seat${currentExtraSeats === 1 ? '' : 's'}`
                      : `Includes ${lim.includedUsers} member seats`}
                </div>
              </div>
              {isSelfServeEnabled && isPaidSelfServePlan && supportsExtraSeats && (
                <button
                  type="button"
                  onClick={() => navigateToBillingTab('addons')}
                  className="text-left text-[11px] font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Manage extra seats</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Tile 2: AI Credits */}
            <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 flex flex-col justify-between gap-2.5">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>AI Credits Left</span>
                  <Wallet className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-xl font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage?.totalCreditsRemaining !== null && aiUsage?.totalCreditsRemaining !== undefined
                    ? aiUsage.totalCreditsRemaining.toLocaleString()
                    : 'Unlimited'}
                  <span className="text-xs font-semibold text-slate-500 font-sans"> available</span>
                </div>
                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <div>
                    Monthly plan:{' '}
                    <strong className="font-mono">
                      {aiUsage?.planCreditsRemaining !== null &&
                      aiUsage?.planCreditsRemaining !== undefined
                        ? `${aiUsage.planCreditsRemaining.toLocaleString()} / ${aiUsage.creditLimit.toLocaleString()}`
                        : 'Unlimited'}
                    </strong>
                    {currentPlanCode === 'free'
                      ? ' (one-time)'
                      : ` · resets ${new Date(aiUsage!.resetsAt).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          timeZone: 'UTC',
                        })}`}
                  </div>
                  <div>
                    Top-up wallet:{' '}
                    <strong className="font-mono">
                      {(aiUsage?.purchasedCreditsRemaining ?? 0).toLocaleString()}
                    </strong>{' '}
                    (never expires)
                  </div>
                </div>
              </div>
              {isSelfServeEnabled && isPaidSelfServePlan && (
                <button
                  type="button"
                  onClick={() => navigateToBillingTab('addons')}
                  className="text-left text-[11px] font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Buy credit top-ups</span>
                  <ArrowRight className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Tile 3: Capacity & Cycle */}
            <div className="p-4 rounded-xl bg-slate-50/70 border border-slate-200/80 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <span>Workspace Capacity</span>
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
              </div>
              <div className="space-y-1.5 pt-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-500">Candidates:</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {lim.usage.candidates.toLocaleString()}
                    {lim.maxCandidates !== null ? ` / ${lim.maxCandidates.toLocaleString()}` : ' / ∞'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">CV Storage:</span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {lim.usage.storageMb} MB
                    {lim.maxStorageMb !== null
                      ? ` / ${
                          lim.maxStorageMb >= 1024
                            ? `${Math.round(lim.maxStorageMb / 1024)} GB`
                            : `${lim.maxStorageMb} MB`
                        }`
                      : ' / ∞'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">
                    {isCancelScheduled ? 'Ends On:' : currentPlanCode === 'free' ? 'Trial Ends:' : 'Next Renewal:'}
                  </span>
                  <span className="font-mono font-semibold text-slate-900 tabular-nums">
                    {billingInfo?.currentPeriodEnd
                      ? new Date(billingInfo.currentPeriodEnd).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })
                      : currentPlanCode === 'free' && trialInfo?.trialEndsAt
                        ? new Date(trialInfo.trialEndsAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })
                        : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Detail-page style underline tabs matching Placement / Client / Requirement Detail pages */}
      <DetailUnderlineTabs
        ariaLabel="Billing sections"
        tabs={billingTabs}
        activeTab={activeTab}
        onChange={setActiveTab}
      />

      {/* TAB 1: Plans */}
      {activeTab === 'plans' &&
        (isManualOrCustomAgreement ||
          (paymentConfig !== null && !isSelfServeEnabled) ||
          (isSelfServeEnabled && Boolean(aiUsage?.availablePlans?.length))) && (
      <div ref={plansSectionRef} id="billing-plans-section" className="scroll-mt-4 space-y-5">
      {/* SECTION 2A: Managed Custom Agreement Summary + Self-Serve Switch Opt-in */}
      {isManualOrCustomAgreement && (
        <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 text-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="p-1.5 rounded-lg bg-slate-900 text-white">
                  <Building2 className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold text-slate-900">Managed Custom Agreement</h2>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold">
                  {currentPlanName}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Your workspace quotas, AI credits, feature permissions, and invoicing ({billingInfo?.interval === 'annual' ? 'Annual' : billingInfo?.interval === 'custom' ? 'Custom' : 'Monthly'} term) are managed directly with your SquadPipe Account Team.
                {isSelfServeEnabled
                  ? ' Standard self-serve tiers are hidden while your custom agreement is active.'
                  : ''}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 shrink-0">
              <button
                type="button"
                disabled={!hasBillingPermission}
                onClick={() => openAccountRequestModal('PLAN_ADJUSTMENT')}
                title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Contact Account Team</span>
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <span className="text-slate-500">
              Need more seats, higher candidate caps, invoice updates, or a renewal change?{' '}
              {onOpenSupport && (
                <button
                  type="button"
                  onClick={onOpenSupport}
                  className="font-semibold text-slate-700 hover:text-brand-700 underline underline-offset-2 cursor-pointer ml-1"
                >
                  Track existing tickets in Help &amp; Support
                </button>
              )}
            </span>
            {isSelfServeEnabled && (
              <button
                type="button"
                onClick={() => setShowSelfServeSwitcher((prev) => !prev)}
                className="font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>
                  {showSelfServeSwitcher
                    ? 'Hide automatic self-serve plans'
                    : 'Switch to automatic self-serve billing'}
                </span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* SECTION 2A-ALT: Sales-Assisted Upgrade Card when Self-Serve Payments are disabled */}
      {paymentConfig !== null && !isSelfServeEnabled && !isManualOrCustomAgreement && (
        <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 text-xs space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1.5 max-w-2xl">
              <div className="flex items-center gap-2 flex-wrap">
                <div className="p-1.5 rounded-lg bg-slate-900 text-white">
                  <Building2 className="w-4 h-4" />
                </div>
                <h2 className="text-sm font-bold text-slate-900">Account-Managed Plan Upgrades</h2>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Self-serve card checkout is currently turned off. Submit a request to upgrade your workspace, adjust seat or candidate limits, request AI credit packs, or set up custom invoicing directly with our Account Team.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenSupport && (
                <button
                  type="button"
                  onClick={onOpenSupport}
                  className="h-9 px-3.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <span>View Tickets</span>
                </button>
              )}
              <button
                type="button"
                disabled={!hasBillingPermission}
                onClick={() => openAccountRequestModal('CUSTOM_QUOTE')}
                title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                className="h-9 px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Contact Account Team</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2B: Self-Serve Plan Cards (Only shown when Self-Serve Payment is enabled, and hidden on Custom Agreement unless toggled) */}
      {isSelfServeEnabled &&
        aiUsage?.availablePlans &&
        aiUsage.availablePlans.length > 0 &&
        (!isManualOrCustomAgreement || showSelfServeSwitcher) && (
        <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 text-xs space-y-5">
          {isManualOrCustomAgreement && (
            <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-amber-950">
              <div className="flex items-start gap-2.5 max-w-2xl">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold">Switching from Managed Custom Agreement</div>
                  <p className="text-amber-900 mt-0.5 leading-relaxed">
                    Selecting Starter, Growth, or Enterprise starts an automatic self-serve subscription and replaces your custom agreement pricing and quotas once checkout completes. Your current plan stays active until payment succeeds.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowSelfServeSwitcher(false)}
                className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold shrink-0 cursor-pointer"
              >
                Keep Custom Agreement
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                {isManualOrCustomAgreement ? 'Switch to an Automatic Plan' : 'Choose or Upgrade Your Plan'}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Upgrades go through secure checkout and deduct your unused active balance. Downgrades keep your current plan active until this billing period finishes.
              </p>
            </div>
            <div className="inline-flex items-center rounded-lg bg-slate-100 p-1 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setBillingInterval('monthly')}
                className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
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
                className={`px-3 py-1 rounded-md transition-colors cursor-pointer ${
                  billingInterval === 'annual'
                    ? 'bg-white text-brand-700 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Annual (Save ~17%)
              </button>
            </div>
          </div>

          {isSubscriptionActive && billingInfo?.interval === 'annual' && billingInterval === 'monthly' && (
            <div className="rounded-xl border border-brand-200/80 bg-brand-50/50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-800">
              <div className="flex items-start gap-2.5">
                <Info className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-900">
                    Monthly switches start after your Annual term ends (
                    {billingInfo?.currentPeriodEnd
                      ? new Date(billingInfo.currentPeriodEnd).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })
                      : 'term end'}
                    )
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    You keep full {currentPlanName} Annual access until renewal with zero extra charge today. Need a different tier right away with prorated annual credit?
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBillingInterval('annual')}
                className="px-3 py-1.5 rounded-lg border border-brand-200 bg-white hover:bg-brand-50 text-brand-700 font-semibold text-[11px] shrink-0 cursor-pointer transition-colors"
              >
                View Annual Plans
              </button>
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
            {aiUsage.availablePlans
              .filter(
                (p) =>
                  p.code === 'starter' || p.code === 'growth' || p.code === 'enterprise'
              )
              .map((p) => {
                const tierCode = p.code as 'starter' | 'growth' | 'enterprise';
                const currentIntervalValue: 'monthly' | 'annual' =
                  billingInfo?.interval === 'annual' ? 'annual' : 'monthly';
                const isCurrentPlan = !isManualOrCustomAgreement && tierCode === currentPlanCode;
                const isExactActiveSelection =
                  isCurrentPlan &&
                  isSubscriptionActive &&
                  currentIntervalValue === billingInterval;
                const isRecommended = tierCode === 'growth';
                const targetRank = PLAN_ORDER[tierCode] ?? 0;

                const isMonthlyToAnnualSwitch =
                  !isManualOrCustomAgreement &&
                  isSubscriptionActive &&
                  currentIntervalValue === 'monthly' &&
                  billingInterval === 'annual';
                const isAnnualToMonthlySwitch =
                  !isManualOrCustomAgreement &&
                  isSubscriptionActive &&
                  currentIntervalValue === 'annual' &&
                  billingInterval === 'monthly';
                const isDowngradeTier =
                  !isManualOrCustomAgreement &&
                  isSubscriptionActive &&
                  currentIntervalValue === billingInterval &&
                  currentPlanRank > targetRank;
                const isIntervalDowngrade = isAnnualToMonthlySwitch && isCurrentPlan;
                const isDowngradeSelection =
                  isAnnualToMonthlySwitch || isDowngradeTier;
                const isScheduledTargetCard = Boolean(
                  scheduledChange &&
                    scheduledChange.planCode === tierCode &&
                    scheduledChange.billingInterval === billingInterval
                );

                const activeUsersCount = lim?.usage?.users ?? 0;
                const tierIncludedSeats =
                  p.includedUsers ??
                  (tierCode === 'starter' ? 5 : tierCode === 'growth' ? 15 : 30);
                const minNeededExtraSeats = Math.max(0, activeUsersCount - tierIncludedSeats);
                const hasCarryableExtraSeats =
                  !isCurrentPlan &&
                  isSubscriptionActive &&
                  currentExtraSeats > 0 &&
                  supportsExtraSeatsForPlan(tierCode);
                const canOptOutCarriedSeats =
                  hasCarryableExtraSeats && minNeededExtraSeats < currentExtraSeats;
                const tierCarryKey = `${tierCode}_${billingInterval}`;
                const carryExtraSeatsSelected =
                  hasCarryableExtraSeats &&
                  (!canOptOutCarriedSeats || !dropCarriedSeatsByTier[tierCarryKey]);
                const smartExtraSeatsForTier = isCurrentPlan
                  ? currentExtraSeats
                  : carryExtraSeatsSelected
                    ? Math.max(currentExtraSeats, minNeededExtraSeats)
                    : minNeededExtraSeats;
                const totalSeatsForTier = tierIncludedSeats + smartExtraSeatsForTier;
                const seatUnitMonthlyUsd =
                  billingInterval === 'annual'
                    ? 29
                    : Math.round(
                        (paymentConfig?.extraSeatMonthlyCents ||
                          p.extraUserMonthlyCents ||
                          3500) / 100
                      );
                const extraSeatAnnualUnitCents =
                  paymentConfig?.extraSeatAnnualCents || 34800;

                const monthlyUsd =
                  billingInterval === 'annual' && p.priceAnnualCents
                    ? Math.round(p.priceAnnualCents / 1200)
                    : Math.round((p.priceMonthlyCents || 0) / 100);
                const perSeatUsd = Math.max(1, Math.round(monthlyUsd / Math.max(1, tierIncludedSeats)));
                const annualSavingsUsd =
                  p.priceAnnualCents && p.priceMonthlyCents
                    ? Math.max(0, Math.round((p.priceMonthlyCents * 12 - p.priceAnnualCents) / 100))
                    : 0;
                const renewalShortDate = billingInfo?.currentPeriodEnd
                  ? new Date(billingInfo.currentPeriodEnd).toLocaleDateString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : 'renewal';

                const catalogKeyForCard = `${tierCode}_${billingInterval}`;
                const seatCatalogKeyForCard =
                  billingInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
                const isPlanComingSoon =
                  !isExactActiveSelection &&
                  (isCatalogKeyMissing(catalogKeyForCard) ||
                    (smartExtraSeatsForTier > 0 && isCatalogKeyMissing(seatCatalogKeyForCard)));
                const monthlyRecurringWithSeatsUsd =
                  monthlyUsd + smartExtraSeatsForTier * seatUnitMonthlyUsd;
                const annualRecurringWithSeatsUsd = p.priceAnnualCents
                  ? Math.round(
                      (p.priceAnnualCents +
                        smartExtraSeatsForTier * extraSeatAnnualUnitCents) /
                        100
                    )
                  : monthlyRecurringWithSeatsUsd * 12;

                let buttonLabel = isManualOrCustomAgreement
                  ? `Switch to ${p.name}`
                  : isSubscriptionCanceled
                    ? `Reactivate ${p.name}`
                    : `Upgrade to ${p.name}`;
                let buttonSubtext: string | null = isManualOrCustomAgreement
                  ? 'Replaces custom plan after checkout'
                  : isCancelScheduled
                    ? 'Also revokes cancellation'
                    : isSubscriptionActive && !isExactActiveSelection
                      ? 'Applies today · prorated credit'
                      : null;

                if (isPlanComingSoon) {
                  buttonLabel = 'Coming Soon';
                  buttonSubtext = 'Available soon for self-serve';
                } else if (isSubscriptionSuspended && !isManualOrCustomAgreement) {
                  buttonLabel = isSubscriptionPaused
                    ? 'Unpause in Billing Portal'
                    : 'Update Payment in Portal';
                  buttonSubtext = 'Resolve via Manage Billing & Invoices';
                } else if (isExactActiveSelection && isCancelScheduled) {
                  buttonLabel = 'Revoke Cancellation';
                  buttonSubtext = `Cancels on ${renewalShortDate}`;
                } else if (isExactActiveSelection) {
                  buttonLabel = 'Current Active Plan';
                  buttonSubtext = `Active · renews ${renewalShortDate}`;
                } else if (isAnnualToMonthlySwitch) {
                  buttonLabel = isCurrentPlan ? 'Switch to Monthly' : `Schedule ${p.name}`;
                  buttonSubtext = `Starts ${renewalShortDate} (after annual)`;
                } else if (isMonthlyToAnnualSwitch && targetRank < currentPlanRank) {
                  buttonLabel = `Switch to ${p.name} Annual`;
                  buttonSubtext = isCancelScheduled
                    ? 'Starts today · revokes cancellation'
                    : '1-yr cycle · prorated today';
                } else if (isMonthlyToAnnualSwitch && isCurrentPlan) {
                  buttonLabel = 'Switch to Annual';
                  buttonSubtext = isCancelScheduled
                    ? 'Save ~17% · revokes cancellation'
                    : `Save $${annualSavingsUsd.toLocaleString()}/yr · prorated`;
                } else if (isDowngradeTier) {
                  buttonLabel = `Schedule ${p.name}`;
                  buttonSubtext = isCancelScheduled
                    ? `Starts ${renewalShortDate} · revokes cancel`
                    : `Starts ${renewalShortDate}`;
                }

                const checkoutSeatsForCard = smartExtraSeatsForTier;

                return (
                  <div
                    key={p.code}
                    className={`p-5 rounded-xl border bg-white flex flex-col justify-between gap-4 transition-shadow ${
                      isExactActiveSelection
                        ? 'border-brand-500 ring-1 ring-brand-200'
                        : isPlanComingSoon
                          ? 'border-slate-200/80 opacity-85'
                          : isRecommended
                            ? 'border-brand-200 shadow-sm'
                            : 'border-slate-200/90'
                    }`}
                  >
                    <div className="space-y-3.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900 text-sm">{p.name}</div>
                          <p className="text-[11px] text-slate-500 mt-0.5 min-h-[16px]">
                            {PLAN_AUDIENCE_HINT[tierCode]}
                          </p>
                        </div>
                        {isExactActiveSelection ? (
                          <span className="px-2 py-0.5 rounded-full bg-brand-50 border border-brand-200 text-brand-700 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                            Current
                          </span>
                        ) : isPlanComingSoon ? (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-500 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                            Coming Soon
                          </span>
                        ) : isCurrentPlan && isSubscriptionActive ? (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                            On {currentIntervalValue === 'annual' ? 'Annual' : 'Monthly'}
                          </span>
                        ) : isRecommended ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                            Most Popular
                          </span>
                        ) : null}
                      </div>

                      <div>
                        <div className="flex items-baseline gap-1.5 flex-wrap">
                          <span className="text-2xl font-extrabold font-mono text-slate-900 tabular-nums">
                            ${monthlyUsd.toLocaleString()}
                          </span>
                          <span className="text-xs text-slate-500">/mo</span>
                          <span className="ml-auto px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold">
                            ~${perSeatUsd}/seat
                          </span>
                        </div>
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500 mt-1 min-h-[18px]">
                          {billingInterval === 'annual' && p.priceAnnualCents ? (
                            <>
                              <span>
                                Billed ${(p.priceAnnualCents / 100).toLocaleString()}/yr
                              </span>
                              {annualSavingsUsd > 0 && (
                                <span className="text-emerald-700 font-semibold">
                                  · Save ${annualSavingsUsd.toLocaleString()}/yr
                                </span>
                              )}
                            </>
                          ) : (
                            <span>Billed monthly · cancel anytime</span>
                          )}
                        </div>
                      </div>

                      <div className="pt-3 border-t border-slate-100 space-y-2 text-[11px] text-slate-700">
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>
                            {isSubscriptionActive &&
                            !isExactActiveSelection &&
                            smartExtraSeatsForTier > 0 ? (
                              <>
                                <strong>
                                  {tierIncludedSeats} included + {smartExtraSeatsForTier} extra ={' '}
                                  {totalSeatsForTier} total seats
                                </strong>{' '}
                                <span className="text-slate-500">
                                  (+${seatUnitMonthlyUsd}/extra seat)
                                </span>
                              </>
                            ) : hasCarryableExtraSeats && !carryExtraSeatsSelected ? (
                              <>
                                <strong>{p.includedUsers} seats included</strong>{' '}
                                <span className="text-slate-500">
                                  (0 extra · {currentExtraSeats} old seats dropped)
                                </span>
                              </>
                            ) : (
                              <>
                                <strong>{p.includedUsers} seats included</strong>
                                {p.maxUsers && p.maxUsers > (p.includedUsers || 0)
                                  ? ` (up to ${p.maxUsers})`
                                  : ` (+$${billingInterval === 'annual' ? 29 : Math.round((p.extraUserMonthlyCents || 3500) / 100)}/extra seat)`}
                              </>
                            )}
                          </span>
                        </div>
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>
                            <strong>{p.monthlyAiCredits.toLocaleString()} AI credits</strong> / month
                          </span>
                        </div>
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>
                            <strong>{p.maxCandidates?.toLocaleString()} candidates</strong> ·{' '}
                            {p.maxStorageMb && p.maxStorageMb >= 1024
                              ? `${Math.round(p.maxStorageMb / 1024)} GB`
                              : `${p.maxStorageMb} MB`}{' '}
                            storage
                          </span>
                        </div>
                        <div className="flex items-start gap-2">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          <span>
                            {tierCode === 'starter'
                              ? 'Bulk CV upload, CSV import & AI Action Center'
                              : tierCode === 'growth'
                                ? 'Custom intake forms, unlimited rules & exports'
                                : 'Priority capacity, rate policies & multi-office scale'}
                          </span>
                        </div>
                      </div>
                    </div>

                    {isScheduledTargetCard && scheduledChange ? (
                      <div className="w-full rounded-xl border border-amber-200 bg-amber-50/90 px-3 py-2.5 text-center space-y-1 min-h-[58px] flex flex-col justify-center">
                        <div className="text-[11px] font-bold text-amber-900">
                          {isIntervalDowngrade
                            ? 'Scheduled: Switch to Monthly'
                            : `Scheduled: ${p.name} (${scheduledChange.billingInterval === 'annual' ? 'Annual' : 'Monthly'})`}
                        </div>
                        <div className="text-[10px] text-amber-800">
                          Starts{' '}
                          {new Date(scheduledChange.effectiveAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}{' '}
                          ·{' '}
                          <button
                            type="button"
                            disabled={!hasBillingPermission || busyAction === 'cancel_scheduled_downgrade'}
                            onClick={() => void handleCancelScheduledDowngrade()}
                            title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                            className="font-semibold underline hover:text-amber-950 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            Cancel Switch
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-2 min-h-[58px] flex flex-col justify-end">
                        {hasCarryableExtraSeats &&
                          !isExactActiveSelection &&
                          !isPlanComingSoon &&
                          !isSubscriptionSuspended && (
                            <label className="rounded-lg border border-brand-200/80 bg-brand-50/50 px-2.5 py-2 flex items-start gap-2 text-[10.5px] text-slate-700 cursor-pointer select-none">
                              <input
                                type="checkbox"
                                checked={carryExtraSeatsSelected}
                                disabled={!canOptOutCarriedSeats}
                                onChange={(e) =>
                                  setDropCarriedSeatsByTier((prev) => ({
                                    ...prev,
                                    [tierCarryKey]: !e.target.checked,
                                  }))
                                }
                                className="mt-0.5 rounded border-brand-300 text-brand-600 focus:ring-brand-500 cursor-pointer disabled:opacity-60"
                              />
                              <span className="leading-snug">
                                <strong className="text-slate-900">
                                  Keep {currentExtraSeats} existing extra seats
                                </strong>{' '}
                                ({currentExtraSeats} + {tierIncludedSeats} ={' '}
                                <strong>
                                  {tierIncludedSeats + Math.max(currentExtraSeats, minNeededExtraSeats)} total seats
                                </strong>
                                {carryExtraSeatsSelected && smartExtraSeatsForTier > 0
                                  ? billingInterval === 'annual'
                                    ? ` · $${annualRecurringWithSeatsUsd.toLocaleString()}/yr`
                                    : ` · $${monthlyRecurringWithSeatsUsd.toLocaleString()}/mo`
                                  : ''}
                                )
                                {!canOptOutCarriedSeats && ' (needed for team size)'}
                              </span>
                            </label>
                          )}
                        <button
                          type="button"
                          disabled={
                            !hasBillingPermission ||
                            isPlanComingSoon ||
                            (isExactActiveSelection && !isCancelScheduled) ||
                            busyAction === 'revoke_cancel' ||
                            busyAction === `plan_${tierCode}` ||
                            (isSubscriptionSuspended && !isManualOrCustomAgreement && !canOpenPortal)
                          }
                          title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                          onClick={() => {
                            if (!requireBillingPermission('change subscription plans')) return;
                            if (isPlanComingSoon) return;
                            if (isSubscriptionSuspended && !isManualOrCustomAgreement) {
                              if (canOpenPortal) void handleOpenBillingPortal();
                              return;
                            }
                            if (isExactActiveSelection && isCancelScheduled) {
                              void handleRevokeCancellation();
                              return;
                            }
                            if (isDowngradeSelection) {
                              openDowngradeModal({
                                planCode: tierCode,
                                billingInterval,
                                extraSeats: smartExtraSeatsForTier,
                              });
                              return;
                            }
                            if (isManualOrCustomAgreement) {
                              void openCheckoutPreviewModal({
                                planCode: tierCode,
                                billingInterval,
                                extraSeats: checkoutSeatsForCard,
                              });
                              return;
                            }
                            void handleDirectPlanCheckout({
                              planCode: tierCode,
                              billingInterval,
                              extraSeats: checkoutSeatsForCard,
                            });
                          }}
                          className={`w-full h-10 px-4 rounded-xl font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                            !hasBillingPermission || isPlanComingSoon
                              ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                              : isExactActiveSelection && isCancelScheduled
                                ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer'
                                : isExactActiveSelection
                                  ? 'bg-slate-100 text-slate-500 border border-slate-200 cursor-default'
                                  : isSubscriptionSuspended && !isManualOrCustomAgreement
                                    ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer'
                                    : isDowngradeSelection
                                      ? 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 cursor-pointer'
                                      : isRecommended
                                        ? 'bg-brand-600 hover:bg-brand-700 text-white cursor-pointer'
                                        : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                          }`}
                        >
                          {(isExactActiveSelection && isCancelScheduled && busyAction === 'revoke_cancel') ||
                          busyAction === `plan_${tierCode}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : isPlanComingSoon ? (
                            <Lock className="w-3.5 h-3.5" />
                          ) : (
                            !isExactActiveSelection &&
                            !isDowngradeSelection && <CreditCard className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {busyAction === `plan_${tierCode}`
                              ? 'Opening Checkout...'
                              : isSubscriptionSuspended && !isManualOrCustomAgreement
                                ? buttonLabel
                                : isExactActiveSelection && isCancelScheduled
                                  ? 'Revoke Cancellation'
                                  : isExactActiveSelection
                                    ? 'Current Plan'
                                    : isDowngradeSelection
                                      ? buttonLabel
                                      : buttonLabel}
                          </span>
                        </button>
                        {(isDowngradeSelection || isPlanComingSoon || (isExactActiveSelection && isCancelScheduled)) && (
                          <div className="text-[10px] text-center text-slate-500 min-h-[14px]">
                            {buttonSubtext || '\u00A0'}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
          </div>

          {/* Custom Plan Row */}
          <div
            className={`p-4 rounded-xl border bg-slate-50/80 flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${
              aiUsage.plan?.isCustom
                ? 'border-brand-400 ring-1 ring-brand-200'
                : 'border-slate-200/90'
            }`}
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900 text-xs">
                  {aiUsage.plan?.isCustom ? aiUsage.plan.name : 'Custom Scale Plan'}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 text-[10px] font-semibold">
                  Tailored Quotas · Dedicated SLA
                </span>
                {aiUsage.plan?.isCustom && (
                  <span className="px-2 py-0.5 rounded-full bg-brand-50 text-brand-700 text-[10px] font-semibold">
                    Current Plan
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-600">
                Need custom seat bundles, dedicated candidate/storage quotas, unlimited AI credits, or a dedicated SLA? Activated directly with your account team.
              </p>
            </div>
            <button
              type="button"
              disabled={!hasBillingPermission}
              onClick={() =>
                openAccountRequestModal(
                  isManualOrCustomAgreement ? 'PLAN_ADJUSTMENT' : 'CUSTOM_QUOTE'
                )
              }
              title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
              className="shrink-0 py-2 px-4 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 disabled:opacity-50 disabled:cursor-not-allowed text-slate-800 font-semibold text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{isManualOrCustomAgreement ? 'Contact Account Team' : 'Contact Sales'}</span>
            </button>
          </div>
        </div>
      )}
      </div>
      )}

      {/* TAB 2: Extra Team Seats & One-Time AI Credit Top-Ups */}
      {activeTab === 'addons' && (
        <div ref={extraSeatsRef} id="extra-seats-section" className="scroll-mt-4 space-y-5">
          {currentPlanCode === 'free' && !isManualOrCustomAgreement ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-8 text-center space-y-3 text-xs">
              <div className="w-10 h-10 rounded-xl bg-brand-50 text-brand-600 border border-brand-100 flex items-center justify-center mx-auto">
                <Sparkles className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md mx-auto">
                <h3 className="text-sm font-bold text-slate-900">
                  Extra Seats &amp; Credit Top-Ups Unlock on Paid Plans
                </h3>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Once your workspace is on Starter, Growth, or Enterprise, you can add extra team seats anytime (+$35/mo per seat) or buy non-expiring AI credit top-up packs here.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateToBillingTab('plans')}
                className="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <span>Compare Paid Plans</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : isManualOrCustomAgreement || !isSelfServeEnabled ? (
            <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 flex flex-wrap items-center justify-between gap-4 text-xs">
              <div className="space-y-1 max-w-2xl">
                <h3 className="text-sm font-bold text-slate-900">Account-Managed Seats &amp; AI Credits</h3>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Seat expansion and additional AI credit allocations for your workspace are handled directly by your Account Team.
                </p>
              </div>
              <button
                type="button"
                disabled={!hasBillingPermission}
                onClick={() =>
                  openAccountRequestModal(isManualOrCustomAgreement ? 'PLAN_ADJUSTMENT' : 'CUSTOM_QUOTE')
                }
                title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Request Seats or Credits</span>
              </button>
            </div>
          ) : (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 text-xs">
        {/* Extra Seats Add-On Card */}
        <div
          className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 flex flex-col justify-between gap-4"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700">
                  <Users className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">Extra Team Seats</h3>
              </div>
              <span className="text-[11px] font-mono font-semibold text-slate-600">
                {billingInfo?.interval === 'annual'
                  ? '+$29/mo per seat ($348/yr)'
                  : '+$35/mo per seat'}
              </span>
            </div>

            {isPaidSelfServePlan && supportsExtraSeats ? (
              <>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Your <strong>{currentPlanName}</strong> plan includes{' '}
                  <strong>{lim?.includedUsers ?? 0} seats</strong>. Add as many extra seats as your
                  team needs — adding seats charges only the new add-on seats for the rest of this
                  cycle; reducing seats applies after the current billing cycle finishes.
                </p>

                <div className="mt-3 p-4 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[11px] text-slate-500">Extra seats on your plan</div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5">
                      {pendingExtraSeats} extra seat{pendingExtraSeats === 1 ? '' : 's'}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({(lim?.includedUsers ?? 0) + pendingExtraSeats} total team seats)
                      </span>
                    </div>
                  </div>

                  <div className="inline-flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setPendingExtraSeats((v) => Math.max(0, v - 1))}
                      disabled={!hasBillingPermission || pendingExtraSeats <= 0 || busyAction === 'extra_seats' || isSubscriptionSuspended}
                      className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center cursor-pointer"
                      title={!hasBillingPermission ? 'Super Admin billing permission required' : 'Decrease extra seats'}
                    >
                      <Minus className="w-3.5 h-3.5" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      step={1}
                      inputMode="numeric"
                      aria-label="Extra team seats"
                      value={pendingExtraSeats}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        if (raw === '') {
                          setPendingExtraSeats(0);
                          return;
                        }
                        const parsed = Number.parseInt(raw, 10);
                        if (Number.isFinite(parsed)) {
                          setPendingExtraSeats(Math.max(0, parsed));
                        }
                      }}
                      disabled={!hasBillingPermission || busyAction === 'extra_seats' || isSubscriptionSuspended}
                      className="w-16 h-8 px-1.5 rounded-lg border border-slate-200 bg-white text-center font-mono font-bold text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 disabled:bg-slate-100 disabled:text-slate-400"
                    />
                    <button
                      type="button"
                      onClick={() => setPendingExtraSeats((v) => v + 1)}
                      disabled={
                        !hasBillingPermission ||
                        busyAction === 'extra_seats' ||
                        isSubscriptionSuspended ||
                        (pendingExtraSeats >= currentExtraSeats && activeSeatAddOnComingSoon)
                      }
                      className="w-8 h-8 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center justify-center cursor-pointer"
                      title={
                        !hasBillingPermission
                          ? 'Super Admin billing permission required'
                          : pendingExtraSeats >= currentExtraSeats && activeSeatAddOnComingSoon
                            ? 'Additional seats coming soon'
                            : 'Add extra seat'
                      }
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-[11px] text-slate-500 leading-relaxed pt-1">
                {currentPlanCode === 'free'
                  ? 'Extra seat add-ons become available as soon as you upgrade to Starter, Growth, or Enterprise.'
                  : 'Custom Plan seat limits are managed directly with your account team.'}
              </p>
            )}
          </div>

          {isPaidSelfServePlan && supportsExtraSeats && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="text-[11px] text-slate-600">
                {seatDelta > 0 ? (
                  <span className="font-semibold text-brand-700">
                    +{seatDelta} seat{seatDelta === 1 ? '' : 's'} (+
                    {formatUsdFromCents(seatDelta * activeSeatUnitCents)}/mo
                    {billingInfo?.interval === 'annual'
                      ? `, billed +${formatUsdFromCents(seatDelta * 34800)}/yr`
                      : ''}
                    )
                  </span>
                ) : seatDelta < 0 ? (
                  <span className="font-semibold text-slate-700">
                    {seatDelta} seat{Math.abs(seatDelta) === 1 ? '' : 's'} (applies after this cycle)
                  </span>
                ) : activeSeatAddOnComingSoon ? (
                  <span>
                    Currently {currentExtraSeats} extra seat{currentExtraSeats === 1 ? '' : 's'} active · Additional seats coming soon
                  </span>
                ) : (
                  <span>Currently {currentExtraSeats} extra seat{currentExtraSeats === 1 ? '' : 's'} active</span>
                )}
              </div>

              {scheduledChange &&
              scheduledChange.planCode === currentPlanCode &&
              scheduledChange.extraSeats < currentExtraSeats &&
              seatDelta === 0 ? (
                <div className="px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-semibold">
                  Scheduled drop to {scheduledChange.extraSeats} extra seat
                  {scheduledChange.extraSeats === 1 ? '' : 's'} on{' '}
                  {new Date(scheduledChange.effectiveAt).toLocaleDateString('en-US', {
                    month: 'short',
                    day: 'numeric',
                  })}
                </div>
              ) : (
                <button
                  type="button"
                  disabled={
                    !hasBillingPermission ||
                    seatDelta === 0 ||
                    busyAction === 'extra_seats' ||
                    isSubscriptionSuspended ||
                    (seatDelta > 0 && activeSeatAddOnComingSoon)
                  }
                  onClick={() => void handleSeatAdjustmentSubmit()}
                  title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                  className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-100 disabled:text-slate-400 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  {busyAction === 'extra_seats' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : seatDelta > 0 && activeSeatAddOnComingSoon ? (
                    <Lock className="w-3.5 h-3.5" />
                  ) : seatDelta > 0 ? (
                    <PlusCircle className="w-3.5 h-3.5" />
                  ) : null}
                  <span>
                    {seatDelta > 0 && activeSeatAddOnComingSoon
                      ? 'Coming Soon'
                      : seatDelta > 0
                        ? `Add +${seatDelta} Seat${seatDelta === 1 ? '' : 's'}`
                        : seatDelta < 0
                          ? 'Schedule Seat Reduction'
                          : 'No Seat Change'}
                  </span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Non-Expiring AI Credit Top-Ups Card */}
        <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-emerald-50 text-emerald-700">
                  <Sparkles className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">AI Credit Top-Up Packs</h3>
              </div>
              <span className="text-[11px] text-slate-500">One-time · Never expires</span>
            </div>

            <p className="text-[11px] text-slate-600 leading-relaxed">
              Top-up credits sit in your add-on wallet forever and are used automatically whenever your monthly plan credits run out.
            </p>

            <div className="space-y-2.5 pt-1">
              {creditPacks.map((pack) => {
                const disabledOnTrial = currentPlanCode === 'free';
                const packComingSoon = isCatalogKeyMissing(pack.code);
                return (
                  <div
                    key={pack.code}
                    className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/50 flex items-center justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-slate-900">
                        +{pack.credits.toLocaleString()} SquadAI Credits
                      </div>
                      <div className="text-[11px] text-slate-500">
                        ${(pack.priceCents / 100).toLocaleString()} USD one-time · Instant wallet credit
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={
                        !hasBillingPermission ||
                        disabledOnTrial ||
                        packComingSoon ||
                        busyAction === `pack_${pack.code}`
                      }
                      onClick={() => void handleCreditPackCheckout(pack.code)}
                      title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                      className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:bg-slate-100 disabled:text-slate-400 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
                    >
                      {busyAction === `pack_${pack.code}` ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : !hasBillingPermission || disabledOnTrial || packComingSoon ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <PlusCircle className="w-3 h-3" />
                      )}
                      <span>
                        {packComingSoon
                          ? 'Coming Soon'
                          : `Buy $${(pack.priceCents / 100).toLocaleString()}`}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {currentPlanCode === 'free' && (
            <div className="text-[11px] text-amber-700 pt-2 border-t border-slate-100">
              Subscribe to any paid plan above first to unlock one-time AI credit top-ups.
            </div>
          )}
        </div>
      </div>
          )}

          {/* Purchased & Granted Add-on Credits & Team Seats Ledger inside Seats & Credits Tab */}
          {combinedAddonHistory.length > 0 ? (
            <div className={`${STAFFING_GRID_FRAME_CLASS} text-xs`}>
              <div className="px-4 py-2.5 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
                <div className="flex items-center gap-2">
                  <PlusCircle className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Purchased &amp; Granted AI Credits &amp; Extra Seats</span>
                  <span className="text-slate-400 font-normal">
                    ({filteredAddonHistory.length}{' '}
                    {filteredAddonHistory.length === 1 ? 'record' : 'records'})
                  </span>
                </div>
                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'credits', label: 'AI Credits' },
                      { id: 'seats', label: 'Team Seats' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setAddonLedgerFilter(opt.id)}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                        addonLedgerFilter === opt.id
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className={STAFFING_GRID_TABLE_CLASS}>
                  <thead className={STAFFING_GRID_THEAD_CLASS}>
                    <tr>
                      <GridColumnHeader
                        icon={<PlusCircle className="w-3 h-3" />}
                        label="Add-on Added"
                        className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                      />
                      <GridColumnHeader icon={<Tag className="w-3 h-3" />} label="Type &amp; Status" />
                      <GridColumnHeader icon={<FileText className="w-3 h-3" />} label="Payment ID / Notes" />
                      <GridColumnHeader
                        icon={<Calendar className="w-3 h-3" />}
                        label="Added On"
                        align="right"
                      />
                    </tr>
                  </thead>
                  <tbody className="text-slate-700">
                    {purchasesPagination.pagedItems.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-4 py-6 text-center text-[11px] text-slate-500 bg-white"
                        >
                          No {addonLedgerFilter === 'seats' ? 'team seat' : 'AI credit'} add-on records match this filter.
                        </td>
                      </tr>
                    ) : (
                      purchasesPagination.pagedItems.map((entry) => (
                        <tr key={entry.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                          <td
                            className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} font-mono font-semibold tabular-nums whitespace-nowrap ${
                              entry.kind === 'seats' ? 'text-brand-700' : 'text-emerald-700'
                            }`}
                          >
                            {entry.kind === 'seats'
                              ? `+${entry.quantity.toLocaleString()} ${entry.quantity === 1 ? 'team seat' : 'team seats'}`
                              : `+${entry.quantity.toLocaleString()} AI credits`}
                          </td>
                          <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-2 py-0.5 rounded border font-semibold text-[10px] ${
                                  entry.kind === 'seats'
                                    ? 'bg-brand-50 border-brand-200 text-brand-700'
                                    : 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                                }`}
                              >
                                {entry.kind === 'seats' ? 'SEATS' : 'AI CREDITS'}
                              </span>
                              <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-700 font-medium text-[10px]">
                                {entry.source}
                              </span>
                              {entry.refundStatus === 'refunded' ? (
                                <span className="px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-semibold text-[10px]">
                                  Refunded
                                </span>
                              ) : entry.kind === 'credits' && entry.source === 'PURCHASE' ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium text-[10px]">
                                  {typeof entry.creditsRemaining === 'number'
                                    ? `${entry.creditsRemaining.toLocaleString()} left`
                                    : 'Active'}
                                  {entry.refundEligible ? ' · Unused' : ''}
                                </span>
                              ) : entry.kind === 'seats' ? (
                                <span className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200 text-slate-700 font-medium text-[10px]">
                                  Applied
                                </span>
                              ) : null}
                            </div>
                          </td>
                          <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-600`}>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span>{entry.notes}</span>
                              {typeof entry.amountCents === 'number' && entry.amountCents > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-mono text-[10px] font-semibold">
                                  {formatUsdFromCents(entry.amountCents, entry.currencyCode || 'USD')}
                                </span>
                              )}
                            </div>
                            {entry.paymentRef && (
                              <div className="text-[10px] font-mono text-slate-400 mt-0.5">
                                {entry.paymentRef}
                              </div>
                            )}
                          </td>
                          <td
                            className={`${STAFFING_GRID_CELL_CLASS} text-right text-slate-500 tabular-nums whitespace-nowrap`}
                          >
                            {new Date(entry.createdAt).toLocaleString()}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
              {filteredAddonHistory.length > 10 && (
                <TablePagination
                  page={purchasesPagination.page}
                  limit={purchasesPagination.limit}
                  total={purchasesPagination.total}
                  onPageChange={purchasesPagination.setPage}
                  onLimitChange={purchasesPagination.setLimit}
                  itemLabel="add-on entries"
                />
              )}
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200/90 p-6 text-center text-[11px] text-slate-500">
              No purchased or granted AI credits or extra seats recorded yet.
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Invoices, Payment History & Customer Portal */}
      {activeTab === 'history' && (
        <div className="space-y-5 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-2xl">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-lg bg-slate-100 text-slate-700">
                  <FileText className="w-4 h-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900">Invoices, Tax Receipts &amp; Card Details</h3>
              </div>
              <p className="text-[11px] text-slate-600 leading-relaxed">
                Download PDF tax invoices, update VAT/GST details, or change your saved payment card securely through{' '}
                <strong>{paymentConfig?.provider === 'paddle' ? 'Paddle.com' : 'Dodo Payments'}</strong>.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap shrink-0">
              {canOpenPortal ? (
                <button
                  type="button"
                  disabled={!hasBillingPermission || busyAction === 'portal'}
                  onClick={() => void handleOpenBillingPortal()}
                  title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                  className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  {busyAction === 'portal' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ExternalLink className="w-3.5 h-3.5" />
                  )}
                  <span>Open Customer Portal</span>
                </button>
              ) : (
                <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-medium">
                  Available once a paid self-serve subscription is active
                </span>
              )}
            </div>
          </div>

          <div className={`${STAFFING_GRID_FRAME_CLASS} text-xs`}>
            <div className="px-4 py-3 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <FileText className="w-3.5 h-3.5 text-brand-600" />
                <span className="text-[12px] font-bold text-slate-800">All Billing Invoices</span>
                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-semibold text-[11px] tabular-nums">
                  {filteredInvoices.length}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px]">
                  {(
                    [
                      { id: 'all', label: 'All' },
                      { id: 'paid', label: 'Paid' },
                      { id: 'open', label: 'Open' },
                      { id: 'failed', label: 'Failed / Canceled' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setInvoiceStatusFilter(opt.id)}
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                        invoiceStatusFilter === opt.id
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={invoiceSearch}
                    onChange={(e) => setInvoiceSearch(e.target.value)}
                    placeholder="Search invoice #, plan..."
                    className="h-7 w-48 sm:w-56 pl-8 pr-7 rounded-lg border border-slate-200 bg-white text-[11px] text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
                  />
                  {invoiceSearch && (
                    <button
                      type="button"
                      onClick={() => setInvoiceSearch('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      aria-label="Clear invoice search"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {invoicesLoading ? (
              <div className="py-12 flex items-center justify-center gap-2 text-slate-500 text-xs">
                <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
                <span>Loading billing invoices...</span>
              </div>
            ) : invoicesError ? (
              <div className="p-6 text-center space-y-2.5">
                <p className="text-xs text-rose-700 font-medium">{invoicesError}</p>
                <button
                  type="button"
                  onClick={() => void loadBillingData({ manualRefresh: true })}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              </div>
            ) : filteredInvoices.length === 0 ? (
              <div className="p-8 text-center space-y-1.5 text-[11px] text-slate-500">
                <div className="font-medium text-slate-700">
                  {invoices.length === 0
                    ? 'No billing invoices recorded yet'
                    : 'No invoices match the current filter'}
                </div>
                <p>
                  {invoices.length === 0
                    ? isManualOrCustomAgreement
                      ? 'Invoices for custom workspace agreements are issued directly by your Account Team.'
                      : 'Completed subscription payments, upgrades, extra seats, and credit top-ups will appear here with downloadable PDFs.'
                    : 'Try clearing the search query or switching to All.'}
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className={STAFFING_GRID_TABLE_CLASS}>
                    <thead className={STAFFING_GRID_THEAD_CLASS}>
                      <tr>
                        <GridColumnHeader
                          icon={<FileText className="w-3 h-3" />}
                          label="Invoice / ID"
                          className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                        />
                        <GridColumnHeader icon={<Tag className="w-3 h-3" />} label="Description" />
                        <GridColumnHeader icon={<CheckCircle2 className="w-3 h-3" />} label="Status" />
                        <GridColumnHeader
                          icon={<CreditCard className="w-3 h-3" />}
                          label="Amount"
                          align="right"
                        />
                        <GridColumnHeader
                          icon={<Calendar className="w-3 h-3" />}
                          label="Date"
                          align="right"
                        />
                        <GridColumnHeader label="Invoice PDF" align="right" />
                      </tr>
                    </thead>
                    <tbody className="text-slate-700">
                      {invoicesPagination.pagedItems.map((inv) => {
                        const statusMeta = getInvoiceStatusDisplay(inv.status);
                        const dateIso = inv.billedAt || inv.createdAt;
                        const isDownloading = downloadingInvoiceId === inv.id;
                        return (
                          <tr key={inv.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                            <td
                              className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} whitespace-nowrap`}
                            >
                              <div className="font-semibold text-slate-900 font-mono">
                                {inv.invoiceNumber || `#${inv.id.slice(0, 16)}${inv.id.length > 16 ? '…' : ''}`}
                              </div>
                              {inv.invoiceNumber && (
                                <div className="text-[10px] font-mono text-slate-400 mt-0.5 truncate max-w-[160px]">
                                  {inv.id}
                                </div>
                              )}
                            </td>
                            <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-700 font-medium`}>
                              {inv.description}
                            </td>
                            <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                              <StatusBadge label={statusMeta.label} tone={statusMeta.tone} />
                            </td>
                            <td
                              className={`${STAFFING_GRID_CELL_CLASS} text-right tabular-nums whitespace-nowrap`}
                            >
                              <div className="font-semibold text-slate-900">
                                {formatUsdFromCents(inv.amountCents, inv.currencyCode)}
                              </div>
                              {inv.taxCents > 0 && (
                                <div className="text-[10px] text-slate-400">
                                  incl. {formatUsdFromCents(inv.taxCents, inv.currencyCode)} tax
                                </div>
                              )}
                            </td>
                            <td
                              className={`${STAFFING_GRID_CELL_CLASS} text-right text-slate-500 tabular-nums whitespace-nowrap`}
                            >
                              {new Date(dateIso).toLocaleDateString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </td>
                            <td className={`${STAFFING_GRID_CELL_CLASS} text-right whitespace-nowrap`}>
                              {inv.downloadable ? (
                                <button
                                  type="button"
                                  disabled={!hasBillingPermission || isDownloading}
                                  onClick={() => void handleDownloadInvoice(inv)}
                                  title={
                                    !hasBillingPermission
                                      ? 'Super Admin billing permission required'
                                      : 'Download PDF tax invoice'
                                  }
                                  className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-50 disabled:cursor-not-allowed text-slate-700 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                                >
                                  {isDownloading ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Download className="w-3 h-3" />
                                  )}
                                  <span>PDF</span>
                                </button>
                              ) : (
                                <span className="text-slate-400 text-[11px]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <TablePagination
                  page={invoicesPagination.page}
                  limit={invoicesPagination.limit}
                  total={invoicesPagination.total}
                  onPageChange={invoicesPagination.setPage}
                  onLimitChange={invoicesPagination.setLimit}
                  itemLabel="invoices"
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* Merchant of Record & Billing Policy Alignment Footer */}
      <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>
            Payments &amp; tax invoices handled by{' '}
            <strong>
              {paymentConfig?.provider === 'paddle' ? 'Paddle.com' : 'Dodo Payments'}
            </strong>{' '}
            (Merchant of Record) · All prices in USD exclusive of applicable VAT, GST, or sales tax.
          </span>
        </div>
        <div className="flex items-center gap-3 flex-wrap text-[11px] font-medium">
          <a
            href="https://squadpipe.com/pricing"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-600 hover:text-brand-600 underline"
          >
            Pricing
          </a>
          <a
            href="https://squadpipe.com/refund-policy"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-600 hover:text-brand-600 underline"
          >
            Refund Policy
          </a>
          <a
            href="https://squadpipe.com/legal"
            target="_blank"
            rel="noopener noreferrer"
            className="text-slate-600 hover:text-brand-600 underline"
          >
            Terms &amp; Privacy
          </a>
          <a
            href="mailto:sales@squadpipe.com"
            className="text-slate-600 hover:text-brand-600 underline"
          >
            sales@squadpipe.com
          </a>
        </div>
      </div>

      {/* MODAL 1: Checkout & Balance Adjustment Confirmation Modal */}
      {previewModalOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={() => !busyAction && setPreviewModalOpen(false)}
          >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CreditCard className="w-4 h-4 text-brand-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Review Checkout &amp; Balance Adjustment
                </h3>
              </div>
              <button
                type="button"
                disabled={busyAction === 'confirm_checkout'}
                onClick={() => setPreviewModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {previewLoading ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                  <span>Calculating unused plan balance and checkout total...</span>
                </div>
              ) : previewError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-rose-800 space-y-2">
                  <div className="font-bold">Unable to Prepare Checkout Preview</div>
                  <p className="text-[11px] leading-relaxed">{previewError}</p>
                </div>
              ) : previewSummary ? (
                <>
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">
                      Plan Change Summary
                    </div>
                    <div className="flex items-center justify-between text-xs font-semibold text-slate-800">
                      <span>Current:</span>
                      <span>
                        {previewSummary.currentPlanName} (
                        {previewSummary.currentBillingInterval === 'annual' ? 'Annual' : 'Monthly'}
                        {previewSummary.currentExtraSeats > 0
                          ? ` · ${(getIncludedSeatsForPlanCode(previewSummary.currentPlanCode) ?? 0) + previewSummary.currentExtraSeats} seats (${getIncludedSeatsForPlanCode(previewSummary.currentPlanCode) ?? 0} + ${previewSummary.currentExtraSeats} extra)`
                          : ''}
                        )
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs font-bold text-brand-700">
                      <span>New Selection:</span>
                      <span>
                        {PLAN_DISPLAY_LABELS[previewSummary.targetPlanCode]} (
                        {previewSummary.targetBillingInterval === 'annual' ? 'Annual' : 'Monthly'}
                        {previewSummary.targetExtraSeats > 0
                          ? ` · ${(getIncludedSeatsForPlanCode(previewSummary.targetPlanCode) ?? 0) + previewSummary.targetExtraSeats} seats (${getIncludedSeatsForPlanCode(previewSummary.targetPlanCode) ?? 0} + ${previewSummary.targetExtraSeats} extra)`
                          : ''}
                        )
                      </span>
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    <div className="flex items-center justify-between text-slate-600">
                      <span>
                        New Plan Subtotal (
                        {previewSummary.targetBillingInterval === 'annual' ? '1 year' : '1 month'})
                      </span>
                      <span className="font-mono font-semibold text-slate-900">
                        {formatUsdFromCents(
                          previewSummary.targetSubtotalCents,
                          previewSummary.currencyCode
                        )}
                      </span>
                    </div>

                    {previewSummary.isUpgradeFromActive && (
                      <div className="flex items-center justify-between text-emerald-700 font-semibold">
                        <span>
                          Unused {previewSummary.currentPlanName} Balance Credit
                        </span>
                        <span className="font-mono">
                          -
                          {formatUsdFromCents(
                            previewSummary.appliedCreditCents,
                            previewSummary.currencyCode
                          )}
                        </span>
                      </div>
                    )}

                    <div className="flex items-center justify-between pt-2.5 border-t border-slate-200 text-sm font-bold text-slate-900">
                      <span>Estimated Due at Checkout</span>
                      <span className="font-mono text-base">
                        {formatUsdFromCents(
                          previewSummary.estimatedDueTodayCents,
                          previewSummary.currencyCode
                        )}
                      </span>
                    </div>
                    <div className="text-[10px] text-slate-500">
                      Plus applicable tax/GST based on your billing address on the checkout page.
                    </div>
                  </div>

                  {isManualOrCustomAgreement ? (
                    <label className="rounded-xl border border-amber-200 bg-amber-50/90 p-3 flex items-start gap-2.5 text-[11px] text-amber-950 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={confirmCustomSwitch}
                        onChange={(e) => setConfirmCustomSwitch(e.target.checked)}
                        className="mt-0.5 rounded border-amber-400 text-brand-600 focus:ring-brand-500 cursor-pointer"
                      />
                      <span>
                        <strong>Confirm switch from {currentPlanName}:</strong> Starting self-serve card checkout replaces your managed custom agreement pricing and quotas once payment finishes.
                      </span>
                    </label>
                  ) : (
                    <div className="rounded-xl bg-emerald-50/70 border border-emerald-200/80 p-3 flex items-start gap-2 text-[11px] text-emerald-900 leading-relaxed">
                      <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>
                        {previewSummary.isUpgradeFromActive
                          ? currentPlanRank > (PLAN_ORDER[previewSummary.targetPlanCode] ?? 0)
                            ? `Switching from Monthly to Annual starts a 1-year ${PLAN_DISPLAY_LABELS[previewSummary.targetPlanCode]} cycle right away with prorated balance credit from your current plan and updates quotas to ${PLAN_DISPLAY_LABELS[previewSummary.targetPlanCode]} limits.${isCancelScheduled ? ' Completing this switch also revokes your pending cancellation.' : ''}`
                            : `Your current plan stays active until payment finishes. Once completed, your workspace moves to ${PLAN_DISPLAY_LABELS[previewSummary.targetPlanCode]} immediately.${isCancelScheduled ? ' This also revokes your pending cancellation.' : ''}`
                          : 'You will review your final total including tax on the secure checkout page before paying.'}
                      </span>
                    </div>
                  )}
                </>
              ) : null}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction === 'confirm_checkout'}
                onClick={() => setPreviewModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              {previewSummary && !previewError && (
                <button
                  type="button"
                  disabled={
                    busyAction === 'confirm_checkout' ||
                    previewLoading ||
                    (isManualOrCustomAgreement && !confirmCustomSwitch)
                  }
                  onClick={() => void handleConfirmPreviewCheckout()}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyAction === 'confirm_checkout' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Opening Checkout...</span>
                    </>
                  ) : (
                    <>
                      <span>Continue to Checkout</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
          </div>
        </ModalPortal>
      )}

      {/* MODAL 2: Cancel Subscription Modal */}
      {cancelModalOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={() => !cancellingPlan && setCancelModalOpen(false)}
          >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
                <h3 className="text-sm font-bold text-slate-900">Cancel {currentPlanName} Plan</h3>
              </div>
              <button
                type="button"
                disabled={cancellingPlan}
                onClick={() => setCancelModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3">
              <p className="text-slate-600 leading-relaxed">
                Choose how you want to cancel your subscription. Your top-up credit wallet and workspace data will stay preserved.
              </p>

              <label
                className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  !cancelImmediately
                    ? 'border-brand-500 bg-brand-50/40'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="cancelTiming"
                    checked={!cancelImmediately}
                    onChange={() => setCancelImmediately(false)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-slate-900">
                      Cancel at end of billing period (Recommended)
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      Keep full access until{' '}
                      {billingInfo?.currentPeriodEnd
                        ? new Date(billingInfo.currentPeriodEnd).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })
                        : 'your renewal date'}{' '}
                      and stop future renewals.
                    </div>
                  </div>
                </div>
              </label>

              <label
                className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${
                  cancelImmediately
                    ? 'border-rose-500 bg-rose-50/50'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  <input
                    type="radio"
                    name="cancelTiming"
                    checked={cancelImmediately}
                    onChange={() => setCancelImmediately(true)}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-rose-900">Cancel immediately</div>
                    <div className="text-[11px] text-rose-700 mt-0.5">
                      End paid billing right away and switch workspace to read-only grace mode.
                    </div>
                  </div>
                </div>
              </label>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={cancellingPlan}
                onClick={() => setCancelModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
              >
                Keep Subscription
              </button>
              <button
                type="button"
                disabled={cancellingPlan}
                onClick={() => void handleConfirmCancelSubscription()}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {cancellingPlan && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {cancelImmediately ? 'Cancel Immediately' : 'Confirm Cancellation'}
                </span>
              </button>
            </div>
          </div>
          </div>
        </ModalPortal>
      )}

      {/* MODAL 3: Extra Seat Add-On Modal (Add-on only — never repeats base plan or balance adjustment) */}
      {seatAddOnModalOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={() => busyAction !== 'extra_seats' && setSeatAddOnModalOpen(false)}
          >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-brand-600" />
                <h3 className="text-sm font-bold text-slate-900">Add Extra Team Seats</h3>
              </div>
              <button
                type="button"
                disabled={busyAction === 'extra_seats'}
                onClick={() => setSeatAddOnModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              {seatAddOnLoading ? (
                <div className="py-8 flex flex-col items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                  <span>Calculating prorated add-on cost for new seats...</span>
                </div>
              ) : seatAddOnError ? (
                <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-rose-800 space-y-1.5">
                  <div className="font-bold">Unable to Add Seats</div>
                  <p className="text-[11px] leading-relaxed">{seatAddOnError}</p>
                </div>
              ) : seatAddOnSummary ? (
                <>
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
                    <div className="text-[11px] text-slate-500 uppercase tracking-wider font-semibold">
                      Add-On Summary ({seatAddOnSummary.planName} Plan)
                    </div>
                    <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                      <span>
                        +{seatAddOnSummary.addedSeats} New Extra Seat
                        {seatAddOnSummary.addedSeats === 1 ? '' : 's'}
                      </span>
                      <span className="font-mono">
                        {formatUsdFromCents(
                          seatAddOnSummary.seatUnitRecurringCents,
                          seatAddOnSummary.currencyCode
                        )}
                        /{seatAddOnSummary.billingInterval === 'annual' ? 'yr' : 'mo'} ea
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Extra seats: {seatAddOnSummary.currentExtraSeats} →{' '}
                      <strong>{seatAddOnSummary.targetExtraSeats}</strong>
                    </div>
                  </div>

                  <div className="space-y-2 pt-1">
                    {(seatAddOnSummary.discountAmountCents ?? 0) > 0 && (
                      <>
                        <div className="flex items-center justify-between text-slate-600">
                          <span>Prorated before discount</span>
                          <span className="font-mono text-slate-700">
                            {formatUsdFromCents(
                              seatAddOnSummary.rawImmediateSubtotalCents ??
                                seatAddOnSummary.immediateSubtotalCents +
                                  (seatAddOnSummary.discountAmountCents ?? 0),
                              seatAddOnSummary.currencyCode
                            )}
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-emerald-700 font-medium">
                          <span>
                            Subscription Discount
                            {seatAddOnSummary.discountCode
                              ? ` (${seatAddOnSummary.discountCode})`
                              : ''}
                            {seatAddOnSummary.discountPercent
                              ? ` · ${seatAddOnSummary.discountPercent}% off`
                              : ''}
                          </span>
                          <span className="font-mono">
                            -
                            {formatUsdFromCents(
                              seatAddOnSummary.discountAmountCents ?? 0,
                              seatAddOnSummary.currencyCode
                            )}
                          </span>
                        </div>
                      </>
                    )}
                    <div className="flex items-center justify-between text-slate-600">
                      <span>Prorated for rest of current cycle</span>
                      <span className="font-mono font-semibold text-slate-900">
                        {formatUsdFromCents(
                          seatAddOnSummary.immediateSubtotalCents,
                          seatAddOnSummary.currencyCode
                        )}
                      </span>
                    </div>
                    {seatAddOnSummary.immediateTaxCents > 0 && (
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Estimated Tax / GST</span>
                        <span className="font-mono text-slate-900">
                          {formatUsdFromCents(
                            seatAddOnSummary.immediateTaxCents,
                            seatAddOnSummary.currencyCode
                          )}
                        </span>
                      </div>
                    )}
                    <div className="flex items-center justify-between pt-2.5 border-t border-slate-200 text-sm font-bold text-slate-900">
                      <span>Due Today (Add-On Only)</span>
                      <span className="font-mono text-base">
                        {formatUsdFromCents(
                          seatAddOnSummary.immediateTotalCents,
                          seatAddOnSummary.currencyCode
                        )}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Adds +
                      {formatUsdFromCents(
                        seatAddOnSummary.discountedAddedRecurringCents ??
                          seatAddOnSummary.addedRecurringCents,
                        seatAddOnSummary.currencyCode
                      )}
                      /{seatAddOnSummary.billingInterval === 'annual' ? 'yr' : 'mo'}
                      {seatAddOnSummary.discountedAddedRecurringCents !== undefined &&
                      seatAddOnSummary.discountedAddedRecurringCents !==
                        seatAddOnSummary.addedRecurringCents
                        ? ` (${formatUsdFromCents(
                            seatAddOnSummary.addedRecurringCents,
                            seatAddOnSummary.currencyCode
                          )} before discount)`
                        : ''}{' '}
                      starting on your next renewal.
                    </div>
                  </div>

                  <div className="rounded-xl bg-brand-50/60 border border-brand-200/70 p-3 text-[11px] text-slate-700 leading-relaxed">
                    {seatAddOnSummary.provider === 'paddle'
                      ? "You'll complete this add-on cleanly on checkout. Your existing "
                      : 'Only these new add-on seats are charged using your active payment method. Your existing '}
                    <strong>{seatAddOnSummary.planName}</strong> subscription stays unchanged.
                  </div>
                </>
              ) : null}
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={busyAction === 'extra_seats'}
                onClick={() => setSeatAddOnModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              {seatAddOnSummary && !seatAddOnError && (
                <button
                  type="button"
                  disabled={busyAction === 'extra_seats' || seatAddOnLoading}
                  onClick={() => void handleConfirmSeatAddOn()}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {busyAction === 'extra_seats' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Adding Seats...</span>
                    </>
                  ) : (
                    <>
                      <PlusCircle className="w-3.5 h-3.5" />
                      <span>
                        {seatAddOnSummary.provider === 'paddle'
                          ? `Continue to Checkout (+${seatAddOnSummary.addedSeats} Seat${seatAddOnSummary.addedSeats === 1 ? '' : 's'})`
                          : `Confirm & Add +${seatAddOnSummary.addedSeats} Seat${seatAddOnSummary.addedSeats === 1 ? '' : 's'}`}
                      </span>
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
          </div>
        </ModalPortal>
      )}

      {/* MODAL 4: End-of-Month Downgrade Confirmation Modal */}
      {downgradeModalOpen && downgradeTarget && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={() => !schedulingDowngrade && setDowngradeModalOpen(false)}
          >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  {downgradeTarget.isSeatReductionOnly
                    ? 'Schedule Seat Reduction'
                    : billingInfo?.interval === 'annual' &&
                        downgradeTarget.billingInterval === 'monthly'
                      ? `Switch to ${PLAN_DISPLAY_LABELS[downgradeTarget.planCode]} (Monthly) After Annual Ends`
                      : `Downgrade to ${PLAN_DISPLAY_LABELS[downgradeTarget.planCode]}`}
                </h3>
              </div>
              <button
                type="button"
                disabled={schedulingDowngrade}
                onClick={() => setDowngradeModalOpen(false)}
                className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="rounded-xl bg-amber-50/80 border border-amber-200 p-3.5 space-y-1.5 text-amber-950">
                <div className="font-bold">
                  {billingInfo?.interval === 'annual' && downgradeTarget.billingInterval === 'monthly'
                    ? 'Applies After Your Annual Plan Ends'
                    : 'Applies Once This Billing Period Finishes'}
                </div>
                <p className="text-[11px] leading-relaxed text-amber-900">
                  Your current <strong>{currentPlanName}</strong> plan and seats remain fully active through{' '}
                  <strong>
                    {billingInfo?.currentPeriodEnd
                      ? new Date(billingInfo.currentPeriodEnd).toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric',
                        })
                      : 'the end of your current cycle'}
                  </strong>
                  . No mid-cycle charges or credits are applied.
                  {isCancelScheduled
                    ? ' Confirming this plan switch will also revoke your pending cancellation.'
                    : ''}
                </p>
              </div>

              {!downgradeTarget.isSeatReductionOnly &&
                supportsExtraSeatsForPlan(downgradeTarget.planCode) && (
                  <div className="rounded-xl border border-slate-200/80 bg-slate-50/60 px-3.5 py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-800">
                        Extra Seats for {PLAN_DISPLAY_LABELS[downgradeTarget.planCode]}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        Optional extra seats (+
                        {downgradeTarget.billingInterval === 'annual' ? '$29/mo annual' : '$35/mo'}{' '}
                        each)
                      </div>
                    </div>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={schedulingDowngrade || downgradeTarget.extraSeats <= 0}
                        onClick={() =>
                          setDowngradeTarget((prev) =>
                            prev ? { ...prev, extraSeats: Math.max(0, prev.extraSeats - 1) } : prev
                          )
                        }
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        step={1}
                        inputMode="numeric"
                        aria-label={`Extra seats for ${PLAN_DISPLAY_LABELS[downgradeTarget.planCode]}`}
                        disabled={schedulingDowngrade}
                        value={downgradeTarget.extraSeats}
                        onChange={(e) => {
                          const raw = e.target.value.trim();
                          const nextVal = raw === '' ? 0 : Math.max(0, Number.parseInt(raw, 10) || 0);
                          setDowngradeTarget((prev) =>
                            prev ? { ...prev, extraSeats: nextVal } : prev
                          );
                        }}
                        className="w-12 h-7 px-1 rounded-lg border border-slate-200 bg-white text-center font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-brand-500/20 focus:border-brand-500 disabled:bg-slate-100"
                      />
                      <button
                        type="button"
                        disabled={schedulingDowngrade}
                        onClick={() =>
                          setDowngradeTarget((prev) =>
                            prev
                              ? {
                                  ...prev,
                                  extraSeats: prev.extraSeats + 1,
                                }
                              : prev
                          )
                        }
                        className="w-7 h-7 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40 inline-flex items-center justify-center cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                )}

              <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
                <div className="flex items-center justify-between text-slate-600">
                  <span>Active Through Period End:</span>
                  <span className="font-semibold text-slate-900">
                    {currentPlanName} ({billingInfo?.interval === 'annual' ? 'Annual' : 'Monthly'}
                    {currentExtraSeats > 0
                      ? ` · ${(getIncludedSeatsForPlanCode(currentPlanCode) ?? 0) + currentExtraSeats} seats`
                      : ''}
                    )
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <span>Next Billing Cycle:</span>
                  <span className="font-bold text-brand-700">
                    {PLAN_DISPLAY_LABELS[downgradeTarget.planCode]} (
                    {downgradeTarget.billingInterval === 'annual' ? 'Annual' : 'Monthly'}
                    {downgradeTarget.extraSeats > 0
                      ? ` · ${(getIncludedSeatsForPlanCode(downgradeTarget.planCode) ?? 0) + downgradeTarget.extraSeats} seats (${getIncludedSeatsForPlanCode(downgradeTarget.planCode) ?? 0} + ${downgradeTarget.extraSeats} extra)`
                      : ''}
                    )
                  </span>
                </div>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                You can cancel this scheduled change anytime before your renewal date from Billing &amp; Plans.
              </p>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={schedulingDowngrade}
                onClick={() => setDowngradeModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold cursor-pointer"
              >
                Keep Current Plan
              </button>
              <button
                type="button"
                disabled={schedulingDowngrade}
                onClick={() => void handleConfirmScheduleDowngrade()}
                className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {schedulingDowngrade && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {downgradeTarget.isSeatReductionOnly
                    ? 'Confirm Scheduled Reduction'
                    : 'Schedule Downgrade'}
                </span>
              </button>
            </div>
          </div>
          </div>
        </ModalPortal>
      )}
      <AccountRequestModal
        open={requestModalOpen}
        initialRequestType={requestModalPreset}
        currentPlanName={currentPlanName}
        isCustomAgreement={isManualOrCustomAgreement}
        onClose={() => setRequestModalOpen(false)}
        onSubmitted={() => {
          onOpenSupport?.();
        }}
        showToast={showToast}
      />
    </section>
  );
};
