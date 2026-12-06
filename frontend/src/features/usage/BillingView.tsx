import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  Database,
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
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  UserMinus,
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
  onOpenUsers?: () => void;
  onOpenSupport?: () => void;
  scrollToPlansNonce?: number;
  onConsumedPlansScroll?: () => void;
}

const PLAN_ORDER: Record<string, number> = {
  free: 0,
  starter: 1,
  team: 2,
  growth: 3,
  enterprise: 4,
  custom: 5,
};

const PLAN_AUDIENCE_HINT: Record<'starter' | 'team' | 'growth' | 'enterprise', string> = {
  starter: 'For 1–3 user recruiting desks',
  team: 'For 4–6 user recruiting teams',
  growth: 'For 7–12 user multi-desk agencies',
  enterprise: 'For 13–24 user multi-office teams',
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
  onOpenUsers,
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
  const [showPlanComparison, setShowPlanComparison] = useState(false);
  const [activeTab, setActiveTab] = useState<'plans' | 'addons' | 'history'>('plans');
  const [targetExtraSeats, setTargetExtraSeats] = useState<number>(1);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Unified Manage Extra Team Seats Modal State (Add, Edit/Reduce, or Cancel)
  const [seatModalOpen, setSeatModalOpen] = useState(false);
  const [seatReductionImmediately, setSeatReductionImmediately] = useState(false);
  const [seatModalSubmitting, setSeatModalSubmitting] = useState(false);
  const [seatModalServerError, setSeatModalServerError] = useState<string | null>(null);
  const [seatAddOnLoading, setSeatAddOnLoading] = useState(false);
  const [seatAddOnSummary, setSeatAddOnSummary] = useState<ExtraSeatAddOnPreviewSummary | null>(null);
  const [seatAddOnError, setSeatAddOnError] = useState<string | null>(null);

  // Upgrade & Balance Adjustment Preview Modal State
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewSummary, setPreviewSummary] = useState<CheckoutPreviewSummary | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<{
    planCode: 'starter' | 'team' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
  } | null>(null);

  // Scheduled End-of-Cycle Downgrade Modal State
  const [downgradeModalOpen, setDowngradeModalOpen] = useState(false);
  const [schedulingDowngrade, setSchedulingDowngrade] = useState(false);
  const [downgradeServerError, setDowngradeServerError] = useState<string | null>(null);
  const [downgradeTarget, setDowngradeTarget] = useState<{
    planCode: 'starter' | 'team' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
  } | null>(null);

  // In-app Cancel Subscription Modal State
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const [cancelImmediately, setCancelImmediately] = useState(false);
  const [cancellingPlan, setCancellingPlan] = useState(false);
  const [cancelServerError, setCancelServerError] = useState<string | null>(null);

  // Invoices & History State
  const [invoices, setInvoices] = useState<BillingInvoiceRecord[]>([]);
  const [invoicesLoading, setInvoicesLoading] = useState(true);
  const [invoicesError, setInvoicesError] = useState<string | null>(null);
  const [invoiceSearch, setInvoiceSearch] = useState('');
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<'all' | 'paid' | 'open' | 'failed'>('all');
  const [addonLedgerFilter, setAddonLedgerFilter] = useState<'all' | 'credits' | 'seats'>('all');
  const [downloadingInvoiceId, setDownloadingInvoiceId] = useState<string | null>(null);

  const portalOpenedAtRef = useRef<number>(0);
  const seatPreviewSeqRef = useRef<number>(0);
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
          const fetchedExtra = usagePayload.limits?.purchasedExtraSeats ?? 0;
          setTargetExtraSeats(fetchedExtra > 0 ? fetchedExtra : 1);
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

  const cleanTargetExtraSeats = Math.max(
    0,
    Math.floor(Number.isFinite(targetExtraSeats) ? targetExtraSeats : 0)
  );
  const currentExtraSeatsFromUsage = aiUsage?.limits?.purchasedExtraSeats ?? 0;
  const activeSeatIntervalFromUsage: 'monthly' | 'annual' =
    aiUsage?.billing?.seatSubscription?.billingInterval ||
    (aiUsage?.billing?.interval === 'annual' ? 'annual' : 'monthly');
  const activeSeatCatalogKeyFromUsage =
    activeSeatIntervalFromUsage === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
  const activeSeatAddOnComingSoonFromUsage = Boolean(
    paymentConfig?.configured &&
    paymentConfig?.provider &&
    paymentConfig.provider !== 'none' &&
    paymentConfig.catalogAvailability &&
    paymentConfig.catalogAvailability[activeSeatCatalogKeyFromUsage] === false
  );

  // Live preview whenever adding seats inside the unified Manage Extra Team Seats modal.
  // Declared unconditionally before early `loading` return so React hook order never changes.
  useEffect(() => {
    if (!seatModalOpen || cleanTargetExtraSeats <= currentExtraSeatsFromUsage) {
      setSeatAddOnLoading(false);
      setSeatAddOnSummary(null);
      setSeatAddOnError(null);
      return;
    }
    if (activeSeatAddOnComingSoonFromUsage) {
      setSeatAddOnLoading(false);
      setSeatAddOnSummary(null);
      setSeatAddOnError('Additional seats for this billing cycle are coming soon.');
      return;
    }
    const targetExtra = cleanTargetExtraSeats;
    const reqId = ++seatPreviewSeqRef.current;
    setSeatAddOnError(null);
    setSeatAddOnLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiClient.post('/billing/preview-extra-seats', {
          extraSeats: targetExtra,
        });
        if (reqId !== seatPreviewSeqRef.current) return;
        setSeatAddOnSummary(res.data?.data || null);
      } catch (err: any) {
        if (reqId !== seatPreviewSeqRef.current) return;
        setSeatAddOnError(
          err?.response?.data?.message ||
          err?.message ||
          'Unable to calculate add-on seat pricing.'
        );
      } finally {
        if (reqId === seatPreviewSeqRef.current) {
          setSeatAddOnLoading(false);
        }
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    seatModalOpen,
    cleanTargetExtraSeats,
    currentExtraSeatsFromUsage,
    activeSeatAddOnComingSoonFromUsage,
  ]);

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
      customerAuthToken?: string | null;
      balanceAdjustmentCents?: number;
      rawChargeSubtotalCents?: number;
      isUpgradeCreditCheckout?: boolean;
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
      showToast(
        'Plan Upgraded & Paid',
        'Your existing subscription was updated immediately using your saved payment method.',
        'success'
      );
      await loadBillingData({ syncSubscriptionFirst: false });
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
        ...(checkoutData.isUpgradeCreditCheckout ? { planParam: 'upgrade_3ds' } : {}),
        extraSeats: Math.max(0, options?.extraSeats ?? 0),
        balanceCreditCents: Math.max(0, checkoutData.balanceAdjustmentCents ?? 0),
        ...(checkoutData.rawChargeSubtotalCents && checkoutData.rawChargeSubtotalCents > 0
          ? { rawCents: checkoutData.rawChargeSubtotalCents }
          : {}),
        prevPlan: options?.prevPlanName || '',
        ...(checkoutData.customerAuthToken
          ? { customerAuthToken: checkoutData.customerAuthToken }
          : {}),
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
    planCode: 'starter' | 'team' | 'growth' | 'enterprise';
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
      const errCode = err?.response?.data?.code;
      const errMsg = err?.response?.data?.message || err?.message || 'Unable to launch checkout.';
      if (errCode === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT') {
        await loadBillingData({ syncSubscriptionFirst: false });
        showToast('Active Users Must Be Removed First', errMsg, 'error');
      } else {
        showToast('Checkout Error', errMsg, 'error');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreditPackCheckout = async (packCode: 'credits_1000' | 'credits_5000') => {
    if (!requireBillingPermission('purchase AI credit packs')) return;
    if (aiUsage?.plan?.code === 'free') {
      showToast(
        'Paid Plan Required',
        'AI credit top-ups are available on Starter ($178/mo), Team ($288/mo), Growth ($372/mo), Enterprise ($582/mo), and Custom plans.',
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

  const openManageSeatsPopup = (intent: 'add' | 'reduce' = 'add') => {
    if (!requireBillingPermission('manage extra team seats')) return;
    const initialTarget =
      intent === 'reduce' && currentExtraSeats > 0
        ? Math.max(0, currentExtraSeats - 1)
        : currentExtraSeats + 1;
    setTargetExtraSeats(initialTarget);
    setSeatReductionImmediately(false);
    setSeatModalServerError(null);
    setSeatAddOnSummary(null);
    setSeatAddOnError(null);
    setSeatAddOnLoading(initialTarget > currentExtraSeats);
    setSeatModalOpen(true);
  };

  const handleConfirmManageSeats = async () => {
    if (cleanTargetExtraSeats === currentExtraSeats) return;
    const addingSeats = cleanTargetExtraSeats > currentExtraSeats;
    if (!requireBillingPermission(addingSeats ? 'purchase extra team seats' : 'reduce extra team seats')) {
      return;
    }

    setSeatModalServerError(null);
    setSeatModalSubmitting(true);
    setBusyAction('extra_seats');
    try {
      const res = await apiClient.post('/billing/extra-seats', {
        extraSeats: cleanTargetExtraSeats,
        ...(!addingSeats ? { immediately: seatReductionImmediately } : {}),
      });
      const resData = res.data?.data;
      if (addingSeats && resData?.requiresCheckout && (resData?.checkoutUrl || resData?.sessionId)) {
        setSeatModalOpen(false);
        const activeProvider = resData.provider || paymentConfig?.provider;
        if (activeProvider === 'paddle' && resData.sessionId) {
          const rawCents = seatAddOnSummary
            ? seatAddOnSummary.rawImmediateSubtotalCents ??
            seatAddOnSummary.immediateSubtotalCents
            : 0;
          saveCheckoutContextCache(resData.sessionId, {
            catalog: 'extra_seats',
            planParam: seatAddOnSummary?.isSeparateSubscription
              ? `separate_${seatAddOnSummary.billingInterval || 'monthly'}`
              : seatAddOnSummary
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
            ...(resData.customerAuthToken ? { customerAuthToken: resData.customerAuthToken } : {}),
            lockUpgradeCreditDiscount: false,
          });
          window.location.assign(`/checkout?txn=${encodeURIComponent(resData.sessionId)}`);
          return;
        }
        window.location.assign(resData.checkoutUrl);
        return;
      }

      if (res.data?.success) {
        const isImmediateReduction = !addingSeats && seatReductionImmediately;
        showToast(
          addingSeats
            ? 'Extra Seats Added'
            : isImmediateReduction
              ? 'Extra Seats Updated Immediately'
              : cleanTargetExtraSeats === 0
                ? 'Extra Seats Cancellation Scheduled'
                : 'Seat Reduction Scheduled',
          res.data?.message ||
            (addingSeats
              ? 'Extra team seats have been added to your plan.'
              : isImmediateReduction
                ? 'Your extra seat limit has been reduced immediately.'
                : 'Your extra seat reduction will take effect at the end of the current billing period.'),
          addingSeats || isImmediateReduction ? 'success' : 'info'
        );
        setSeatModalOpen(false);
        await loadBillingData({ syncSubscriptionFirst: !resData?.completedDirectly });
      }
    } catch (err: any) {
      const errCode = err?.response?.data?.code;
      const errMsg = err?.response?.data?.message || err?.message || 'Unable to update extra seats.';
      if (errCode === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT') {
        setSeatModalServerError(errMsg);
        await loadBillingData({ syncSubscriptionFirst: false });
      } else {
        showToast('Seat Update Failed', errMsg, 'error');
      }
    } finally {
      setSeatModalSubmitting(false);
      setBusyAction(null);
    }
  };

  const openDowngradeModal = (target: {
    planCode: 'starter' | 'team' | 'growth' | 'enterprise';
    billingInterval: 'monthly' | 'annual';
    extraSeats: number;
  }) => {
    setDowngradeServerError(null);
    setDowngradeTarget(target);
    setDowngradeModalOpen(true);
  };

  const handleConfirmScheduleDowngrade = async () => {
    if (!requireBillingPermission('schedule a downgrade')) return;
    if (!downgradeTarget) return;
    setSchedulingDowngrade(true);
    setDowngradeServerError(null);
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
      const errCode = err?.response?.data?.code;
      const errMsg =
        err?.response?.data?.message || err?.message || 'Could not schedule downgrade.';
      if (errCode === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT') {
        setDowngradeServerError(errMsg);
        await loadBillingData({ syncSubscriptionFirst: false });
      } else {
        showToast('Unable to Schedule Downgrade', errMsg, 'error');
      }
    } finally {
      setSchedulingDowngrade(false);
    }
  };

  const cancelScheduledChangeByScope = async (scope: 'plan' | 'seats') => {
    if (
      !requireBillingPermission(
        scope === 'seats' ? 'cancel a scheduled seat change' : 'cancel a scheduled plan change'
      )
    ) {
      return;
    }
    setBusyAction(scope === 'seats' ? 'cancel_scheduled_seats' : 'cancel_scheduled_downgrade');
    try {
      const res = await apiClient.post('/billing/cancel-scheduled-downgrade', { scope });
      showToast(
        scope === 'seats' ? 'Scheduled Seat Change Cancelled' : 'Scheduled Downgrade Cancelled',
        res.data?.message ||
        (scope === 'seats'
          ? 'Your extra team seats will renew normally.'
          : 'Your current plan will renew normally.'),
        'success'
      );
      await loadBillingData({ syncSubscriptionFirst: false });
    } catch (err: any) {
      showToast(
        'Update Failed',
        err?.response?.data?.message ||
        err?.message ||
        (scope === 'seats'
          ? 'Unable to cancel scheduled seat change.'
          : 'Unable to cancel scheduled downgrade.'),
        'error'
      );
      await loadBillingData({ syncSubscriptionFirst: false });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCancelScheduledDowngrade = async () => {
    await cancelScheduledChangeByScope('plan');
  };

  const handleCancelScheduledSeatChange = async () => {
    await cancelScheduledChangeByScope('seats');
  };

  const handleConfirmCancelSubscription = async () => {
    if (!requireBillingPermission('cancel the subscription')) return;
    setCancellingPlan(true);
    setCancelServerError(null);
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
      const errCode = err?.response?.data?.code;
      const errMsg =
        err?.response?.data?.message || err?.message || 'Unable to cancel subscription.';
      if (errCode === 'ACTIVE_USERS_EXCEED_SEAT_LIMIT') {
        setCancelServerError(errMsg);
        await loadBillingData({ syncSubscriptionFirst: false });
      } else {
        showToast('Cancellation Failed', errMsg, 'error');
      }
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
      currentPlanCode === 'team' ||
      currentPlanCode === 'growth' ||
      currentPlanCode === 'enterprise');
  const isSubscriptionActive = billingInfo?.status === 'active';
  const isCancelScheduled = Boolean(isSubscriptionActive && billingInfo?.cancelAtPeriodEnd);
  const activeIntervalValue: 'monthly' | 'annual' =
    billingInfo?.interval === 'annual' ? 'annual' : 'monthly';
  const rawScheduledChange = billingInfo?.scheduledChange || null;
  const scheduledChange =
    rawScheduledChange &&
      (rawScheduledChange.planCode !== currentPlanCode ||
        rawScheduledChange.billingInterval !== activeIntervalValue)
      ? rawScheduledChange
      : null;
  const scheduledSeatChange = billingInfo?.scheduledSeatChange || null;
  const seatSubscription = billingInfo?.seatSubscription || null;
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

  const seatBillingInterval =
    seatSubscription?.billingInterval ||
    (billingInfo?.interval === 'annual' ? 'annual' : 'monthly');
  const activeSeatUnitCents = seatBillingInterval === 'annual' ? 2900 : 3500;
  const isCatalogKeyMissing = (catalogKey: string): boolean =>
    Boolean(
      paymentConfig?.configured &&
      paymentConfig?.provider &&
      paymentConfig.provider !== 'none' &&
      paymentConfig.catalogAvailability &&
      paymentConfig.catalogAvailability[catalogKey] === false
    );
  const activeSeatCatalogKey =
    seatBillingInterval === 'annual' ? 'extra_seat_annual' : 'extra_seat_monthly';
  const activeSeatAddOnComingSoon = isCatalogKeyMissing(activeSeatCatalogKey);
  const currentPlanRow = aiUsage?.availablePlans?.find((p) => p.code === currentPlanCode);
  const getIncludedSeatsForPlanCode = (code?: string | null): number | null => {
    const clean = String(code || '').trim().toLowerCase();
    const matched = aiUsage?.availablePlans?.find((p) => p.code === clean);
    if (matched?.includedUsers != null) return matched.includedUsers;
    if (clean === 'starter') return 3;
    if (clean === 'team') return 6;
    if (clean === 'growth') return 12;
    if (clean === 'enterprise') return 24;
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

  const activeUsersCount = lim?.usage?.users ?? 0;
  const includedUsersCount = lim?.includedUsers ?? 0;
  const totalSeatCapacity = includedUsersCount + currentExtraSeats;
  const openSeatCapacity = Math.max(0, totalSeatCapacity - activeUsersCount);
  const scheduledSeatTarget =
    seatSubscription?.scheduledSeats !== null && seatSubscription?.scheduledSeats !== undefined
      ? seatSubscription.scheduledSeats
      : scheduledSeatChange?.targetExtraSeats ?? null;
  const scheduledSeatEffectiveAt =
    seatSubscription?.scheduledEffectiveAt || scheduledSeatChange?.effectiveAt || null;
  const isSeatCancelScheduled = Boolean(
    currentExtraSeats > 0 &&
    (seatSubscription?.cancelAtPeriodEnd || scheduledSeatTarget === 0)
  );
  const hasPendingSeatReduction = Boolean(
    currentExtraSeats > 0 &&
    (isSeatCancelScheduled ||
      (scheduledSeatTarget !== null && scheduledSeatTarget < currentExtraSeats))
  );

  const seatDelta = cleanTargetExtraSeats - currentExtraSeats;
  const isAddingTargetSeats = seatDelta > 0;
  const isReducingTargetSeats = seatDelta < 0;
  const cleanSeatsToRemove = isReducingTargetSeats ? Math.abs(seatDelta) : 0;
  const isFullSeatCancelSelection = currentExtraSeats > 0 && cleanTargetExtraSeats === 0;
  const targetTotalSeatCapacity = includedUsersCount + cleanTargetExtraSeats;
  const excessUsersForSeatTarget = isReducingTargetSeats
    ? Math.max(0, activeUsersCount - targetTotalSeatCapacity)
    : 0;
  const excessUsersForPlanCancel = Math.max(0, activeUsersCount - 1);

  const usesSeparateSeatsModel = Boolean(seatSubscription?.active);
  const downgradeTargetIncludedSeats = downgradeTarget
    ? getIncludedSeatsForPlanCode(downgradeTarget.planCode) ?? 0
    : 0;
  const downgradeTargetExtraSeats = downgradeTarget ? downgradeTarget.extraSeats : 0;
  const downgradeTargetSeatCap = downgradeTargetIncludedSeats + downgradeTargetExtraSeats;
  const excessUsersForDowngrade = downgradeTarget
    ? Math.max(0, activeUsersCount - downgradeTargetSeatCap)
    : 0;

  const renderActiveUsersBlocker = (opts: {
    heading?: string;
    message: React.ReactNode;
    onCloseModal?: () => void;
  }) => (
    <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-3.5 space-y-2 text-rose-900">
      <div className="flex items-start gap-2">
        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        <div className="space-y-1 text-[11px] leading-relaxed">
          <div className="font-bold">
            {opts.heading || 'Active Team Users Must Be Removed First'}
          </div>
          <div>{opts.message}</div>
        </div>
      </div>
      {onOpenUsers && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => {
              opts.onCloseModal?.();
              onOpenUsers();
            }}
            className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Open Team Management</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  );

  const seatPercent =
    effectiveSeatCap && effectiveSeatCap > 0
      ? Math.min(100, Math.round((activeUsersCount / effectiveSeatCap) * 100))
      : 0;

  const billingTabs: Array<DetailTabItem<'plans' | 'addons' | 'history'>> = [
    {
      id: 'plans',
      label: isManualOrCustomAgreement ? 'Agreement & Plans' : 'Plans',
      icon: CreditCard,
    },
    {
      id: 'addons',
      label:
        currentExtraSeats > 0 || hasPendingSeatReduction
          ? 'Credits & Legacy Seats'
          : 'AI Credit Top-Ups',
      icon: Sparkles,
      ...(currentExtraSeats > 0
        ? { badge: `+${currentExtraSeats} legacy`, badgeTone: 'brand' as const }
        : (aiUsage?.purchasedCreditsRemaining ?? 0) > 0
          ? {
              badge: `${(aiUsage?.purchasedCreditsRemaining ?? 0).toLocaleString()} left`,
              badgeTone: 'emerald' as const,
            }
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
      message: `Your ${currentPlanName} plan stays active until ${billingInfo?.currentPeriodEnd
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
      message: `Switching to ${scheduledChange.planName} (${scheduledChange.billingInterval === 'annual' ? 'Annual' : 'Monthly'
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
        ? 'Pick Starter, Team, Growth, or Enterprise below anytime to unlock team seats, bulk CV uploads, and monthly AI credits.'
        : 'Contact our Account Team anytime to activate Starter, Team, Growth, Enterprise, or a custom agreement.',
      actionLabel: !isSelfServeEnabled ? 'Request Activation' : undefined,
      actionTone: 'primary',
      onAction: !isSelfServeEnabled ? () => openAccountRequestModal('CUSTOM_QUOTE') : undefined,
    };
  }

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-10 animate-fade-in">
      <PageHeader
        title="Billing & Plans"
        subtitle="Choose the right team plan, top up non-expiring AI credits, and download tax invoices."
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
          className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${priorityBanner.tone === 'rose'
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
              className={`px-3.5 py-1.5 rounded-lg font-semibold text-[11px] inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${priorityBanner.actionTone === 'danger'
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
                    setCancelServerError(null);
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
                        className={`h-full rounded-full transition-all ${seatPercent >= 90 ? 'bg-amber-500' : 'bg-brand-600'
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
              {isSelfServeEnabled && !isManualOrCustomAgreement && (
                currentExtraSeats > 0 ? (
                  <button
                    type="button"
                    onClick={() => navigateToBillingTab('addons')}
                    className="text-left text-[11px] font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Manage legacy extra seats</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() =>
                      currentPlanCode === 'enterprise'
                        ? openAccountRequestModal('CUSTOM_QUOTE')
                        : navigateToBillingTab('plans')
                    }
                    className="text-left text-[11px] font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>
                      {currentPlanCode === 'enterprise'
                        ? 'Need 25+ seats? Custom Scale'
                        : currentPlanCode === 'free'
                          ? 'Upgrade for 3–24 seats'
                          : 'Upgrade plan for more seats'}
                    </span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                )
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
              {isSelfServeEnabled && !isManualOrCustomAgreement && (
                <button
                  type="button"
                  onClick={() => navigateToBillingTab('addons')}
                  className="text-left text-[11px] font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>
                    {currentPlanCode === 'free' ? 'View credit top-up packs' : 'Buy credit top-ups'}
                  </span>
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
                      ? ` / ${lim.maxStorageMb >= 1024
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
                            Selecting Starter, Team, Growth, or Enterprise starts an automatic self-serve subscription and replaces your custom agreement pricing and quotas once checkout completes. Your current plan stays active until payment succeeds.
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
                        Clear seat-bucket pricing with instant prorated upgrades. Downgrades take effect cleanly at period end.
                      </p>
                    </div>
                    <div className="inline-flex items-center rounded-xl bg-slate-100/90 border border-slate-200/80 p-1 text-[11px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setBillingInterval('monthly')}
                        className={`px-3.5 py-1.5 rounded-lg transition-all cursor-pointer ${billingInterval === 'monthly'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        Monthly
                      </button>
                      <button
                        type="button"
                        onClick={() => setBillingInterval('annual')}
                        className={`px-3.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 transition-all cursor-pointer ${billingInterval === 'annual'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        <span>Annual</span>
                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-bold">
                          Save ~17%
                        </span>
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

                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
                    {[...aiUsage.availablePlans]
                      .filter(
                        (p) =>
                          p.code === 'starter' ||
                          p.code === 'team' ||
                          p.code === 'growth' ||
                          p.code === 'enterprise'
                      )
                      .sort((a, b) => (PLAN_ORDER[a.code] ?? 99) - (PLAN_ORDER[b.code] ?? 99))
                      .map((p) => {
                        const tierCode = p.code as 'starter' | 'team' | 'growth' | 'enterprise';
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

                        const tierIncludedSeats =
                          p.includedUsers ??
                          (tierCode === 'starter'
                            ? 3
                            : tierCode === 'team'
                              ? 6
                              : tierCode === 'growth'
                                ? 12
                                : 24);
                        const keepsSeparateExtraSeats =
                          isSubscriptionActive &&
                          currentExtraSeats > 0 &&
                          supportsExtraSeatsForPlan(tierCode);
                        const totalSeatsWithSeparateExtra =
                          tierIncludedSeats + (keepsSeparateExtraSeats ? currentExtraSeats : 0);

                        const monthlyUsd =
                          billingInterval === 'annual' && p.priceAnnualCents
                            ? Math.round(p.priceAnnualCents / 1200)
                            : Math.round((p.priceMonthlyCents || 0) / 100);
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
                        const isPlanComingSoon =
                          !isExactActiveSelection && isCatalogKeyMissing(catalogKeyForCard);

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

                        const checkoutSeatsForCard = keepsSeparateExtraSeats ? currentExtraSeats : 0;
                        const standardMonthlyUsd = Math.round((p.priceMonthlyCents || 0) / 100);
                        const perUserUsd = Math.round(monthlyUsd / Math.max(1, totalSeatsWithSeparateExtra));
                        const exceedsIncludedSeats =
                          Boolean(lim) &&
                          !isManualOrCustomAgreement &&
                          (lim?.usage.users ?? 0) > totalSeatsWithSeparateExtra;
                        const featureHeading =
                          tierCode === 'starter'
                            ? 'Core recruiting stack:'
                            : tierCode === 'team'
                              ? 'Everything in Starter, plus:'
                              : tierCode === 'growth'
                                ? 'Everything in Team, plus:'
                                : 'Everything in Growth, plus:';
                        const featureBullets: string[] =
                          tierCode === 'starter'
                            ? [
                                'Bulk CV upload & CSV import',
                                `${p.maxAutomationRules ?? 3} workflow rules · ${p.maxCustomFields ?? 5} custom fields`,
                                `${p.auditLogRetentionDays ?? 30}-day security audit log`,
                              ]
                            : tierCode === 'team'
                              ? [
                                  'Custom intake form builder',
                                  `${p.maxAutomationRules ?? 10} workflow rules · ${p.maxCustomFields ?? 10} custom fields`,
                                  `${p.auditLogRetentionDays ?? 60}-day security audit log`,
                                ]
                              : tierCode === 'growth'
                                ? [
                                    'Unlimited workflow rules & fields',
                                    'Rate clearance & compliance exports',
                                    'Full security audit history',
                                  ]
                                : [
                                    `${tierIncludedSeats} seats · 2× Growth capacity`,
                                    `${p.monthlyAiCredits.toLocaleString()} monthly AI credits`,
                                    'High-volume multi-office ready',
                                  ];

                        return (
                          <div
                            key={p.code}
                            className={`relative p-5 rounded-2xl border flex flex-col justify-between gap-4 transition-all ${isExactActiveSelection
                                ? 'border-brand-600 ring-2 ring-brand-500/15 bg-gradient-to-b from-brand-50/40 via-white to-white shadow-sm'
                                : isPlanComingSoon
                                  ? 'border-slate-200/90 bg-slate-50/40'
                                  : isRecommended
                                    ? 'border-brand-500/80 ring-1 ring-brand-200 bg-gradient-to-b from-brand-50/35 via-white to-white shadow-md'
                                    : 'border-slate-200/90 bg-white hover:border-slate-300 hover:shadow-sm'
                              }`}
                          >
                            <div className="space-y-4">
                              {/* Plan Identity & Status */}
                              <div className="space-y-1">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-base font-bold text-slate-900 tracking-tight">
                                    {p.name}
                                  </span>
                                  {isExactActiveSelection ? (
                                    <span className="px-2.5 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-bold shrink-0 whitespace-nowrap">
                                      Current Plan
                                    </span>
                                  ) : isPlanComingSoon ? (
                                    <span className="px-2 py-0.5 rounded-full bg-slate-200/80 text-slate-600 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                                      Coming Soon
                                    </span>
                                  ) : isCurrentPlan && isSubscriptionActive ? (
                                    <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-semibold shrink-0 whitespace-nowrap">
                                      On {currentIntervalValue === 'annual' ? 'Annual' : 'Monthly'}
                                    </span>
                                  ) : isRecommended ? (
                                    <span className="px-2.5 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-bold shrink-0 whitespace-nowrap">
                                      Most Popular
                                    </span>
                                  ) : null}
                                </div>
                                <p className="text-[11px] text-slate-500 leading-snug min-h-[16px]">
                                  {PLAN_AUDIENCE_HINT[tierCode]}
                                </p>
                              </div>

                              {/* Pricing & Effective Per-Seat Rate */}
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-1.5 flex-wrap">
                                  <div className="flex items-baseline gap-1">
                                    {billingInterval === 'annual' &&
                                      standardMonthlyUsd > monthlyUsd && (
                                        <span className="text-xs font-mono font-semibold text-slate-400 line-through tabular-nums">
                                          ${standardMonthlyUsd.toLocaleString()}
                                        </span>
                                      )}
                                    <span className="text-xl xl:text-2xl font-extrabold font-mono text-slate-900 tabular-nums tracking-tight">
                                      ${monthlyUsd.toLocaleString()}
                                    </span>
                                    <span className="text-[11px] font-medium text-slate-500">/mo</span>
                                  </div>
                                  <span className="px-1.5 py-0.5 rounded-md bg-slate-100 border border-slate-200/70 text-[10px] font-semibold text-slate-700 font-mono tabular-nums whitespace-nowrap">
                                    ~${perUserUsd}/user
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500 min-h-[18px]">
                                  {billingInterval === 'annual' && p.priceAnnualCents ? (
                                    <>
                                      <span>
                                        Billed ${(p.priceAnnualCents / 100).toLocaleString()}/yr
                                      </span>
                                      {annualSavingsUsd > 0 && (
                                        <span className="px-1.5 py-0.5 rounded-full bg-emerald-50 border border-emerald-200/80 text-emerald-700 text-[10px] font-bold">
                                          Save ${annualSavingsUsd.toLocaleString()}/yr
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    <span>Billed monthly · cancel anytime</span>
                                  )}
                                </div>
                              </div>

                              {/* Aligned 2x2 Core Quota Strip */}
                              <div className="rounded-xl bg-slate-50/90 border border-slate-200/80 p-2.5 grid grid-cols-2 gap-2">
                                <div className="bg-white rounded-lg border border-slate-200/60 px-2.5 py-2">
                                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                                    <Users className="w-3 h-3 text-brand-600 shrink-0" />
                                    <span>Team Users</span>
                                  </div>
                                  <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 tabular-nums">
                                    {totalSeatsWithSeparateExtra}{' '}
                                    <span className="font-sans font-medium text-slate-500">
                                      {totalSeatsWithSeparateExtra === 1 ? 'user' : 'users'}
                                    </span>
                                  </div>
                                </div>

                                <div className="bg-white rounded-lg border border-slate-200/60 px-2.5 py-2">
                                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                                    <Sparkles className="w-3 h-3 text-brand-600 shrink-0" />
                                    <span>AI Credits</span>
                                  </div>
                                  <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 tabular-nums">
                                    {p.monthlyAiCredits.toLocaleString()}
                                    <span className="font-sans font-medium text-slate-500">/mo</span>
                                  </div>
                                </div>

                                <div className="bg-white rounded-lg border border-slate-200/60 px-2.5 py-2">
                                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                                    <Database className="w-3 h-3 text-brand-600 shrink-0" />
                                    <span>Candidates</span>
                                  </div>
                                  <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 tabular-nums">
                                    {(p.maxCandidates ?? 0).toLocaleString()}
                                  </div>
                                </div>

                                <div className="bg-white rounded-lg border border-slate-200/60 px-2.5 py-2">
                                  <div className="flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                                    <HardDrive className="w-3 h-3 text-brand-600 shrink-0" />
                                    <span>CV Storage</span>
                                  </div>
                                  <div className="mt-0.5 text-xs font-bold font-mono text-slate-900 tabular-nums">
                                    {p.maxStorageMb && p.maxStorageMb >= 1024
                                      ? `${Math.round(p.maxStorageMb / 1024)} GB`
                                      : `${p.maxStorageMb} MB`}
                                  </div>
                                </div>
                              </div>

                              {exceedsIncludedSeats && (
                                <div className="rounded-lg bg-amber-50/90 border border-amber-200/80 px-2.5 py-1.5 text-[10.5px] text-amber-900 flex items-center gap-1.5">
                                  <AlertTriangle className="w-3 h-3 text-amber-600 shrink-0" />
                                  <span>
                                    Your workspace has <strong>{lim?.usage.users} active users</strong>
                                  </span>
                                </div>
                              )}

                              {/* Progressive Feature Unlocks */}
                              <div className="pt-1 space-y-2 text-[11px] text-slate-700">
                                <div className="text-[10.5px] font-semibold uppercase tracking-wide text-slate-400">
                                  {featureHeading}
                                </div>
                                <div className="space-y-1.5">
                                  {featureBullets.map((item) => (
                                    <div key={item} className="flex items-start gap-2">
                                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                                      <span className="leading-snug">{item}</span>
                                    </div>
                                  ))}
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
                              <div className="space-y-1.5 min-h-[58px] flex flex-col justify-end pt-1">
                                {!isExactActiveSelection &&
                                  !isCurrentPlan &&
                                  keepsSeparateExtraSeats &&
                                  !isPlanComingSoon &&
                                  !isSubscriptionSuspended && (
                                    <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 px-2.5 py-1.5 text-[10.5px] text-emerald-900 leading-snug">
                                      Carries forward your <strong>{currentExtraSeats} extra seats</strong> ({tierIncludedSeats} + {currentExtraSeats} ={' '}
                                      <strong>{totalSeatsWithSeparateExtra} total</strong>) automatically.
                                    </div>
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
                                        extraSeats: checkoutSeatsForCard,
                                      });
                                      return;
                                    }
                                    void openCheckoutPreviewModal({
                                      planCode: tierCode,
                                      billingInterval,
                                      extraSeats: checkoutSeatsForCard,
                                    });
                                  }}
                                  className={`w-full h-10 px-4 rounded-xl font-semibold text-xs inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${!hasBillingPermission || isPlanComingSoon
                                      ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                                      : isExactActiveSelection && isCancelScheduled
                                        ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer'
                                        : isExactActiveSelection
                                          ? 'bg-brand-50 text-brand-800 border border-brand-200 cursor-default'
                                          : isSubscriptionSuspended && !isManualOrCustomAgreement
                                            ? 'bg-rose-600 hover:bg-rose-700 text-white cursor-pointer'
                                            : isDowngradeSelection
                                              ? 'bg-white border border-slate-300 text-slate-800 hover:bg-slate-50 cursor-pointer'
                                              : isRecommended
                                                ? 'bg-brand-600 hover:bg-brand-700 text-white shadow-xs cursor-pointer'
                                                : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer'
                                    }`}
                                >
                                  {(isExactActiveSelection && isCancelScheduled && busyAction === 'revoke_cancel') ||
                                    busyAction === `plan_${tierCode}` ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : isPlanComingSoon ? (
                                    <Lock className="w-3.5 h-3.5" />
                                  ) : isExactActiveSelection && !isCancelScheduled ? (
                                    <CheckCircle2 className="w-3.5 h-3.5 text-brand-600" />
                                  ) : (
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
                                            : buttonLabel}
                                  </span>
                                </button>
                                {(isDowngradeSelection ||
                                  isPlanComingSoon ||
                                  isExactActiveSelection ||
                                  (isSubscriptionActive && !isExactActiveSelection && buttonSubtext)) && (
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

                  {/* Included in Every Paid Plan Baseline Bar */}
                  <div className="rounded-xl bg-slate-50/80 border border-slate-200/80 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-800">Included in all paid plans:</span>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                        Action Center AI &amp; bulk CV parser
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                        Rate masking &amp; intake links
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3 text-emerald-600 shrink-0" />
                        Eligible for AI top-up packs ($58 / $238)
                      </span>
                    </div>
                  </div>

                  {/* Optional Clean Feature & Limit Comparison Accordion */}
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => setShowPlanComparison((prev) => !prev)}
                      className="w-full flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50/80 hover:bg-slate-100/80 border border-slate-200/80 text-xs font-semibold text-slate-800 transition-colors cursor-pointer"
                    >
                      <span>Compare all plan limits &amp; features</span>
                      {showPlanComparison ? (
                        <ChevronUp className="w-4 h-4 text-slate-500" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500" />
                      )}
                    </button>

                    {showPlanComparison && (
                      <div className="mt-3 overflow-x-auto rounded-xl border border-slate-200/90">
                        <table className="w-full text-left text-[11px] border-collapse">
                          <thead>
                            <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                              <th className="py-2.5 px-3 font-semibold">Feature / Limit</th>
                              {(['starter', 'team', 'growth', 'enterprise'] as const).map((tierKey) => {
                                const tierRow = aiUsage.availablePlans.find((planRow) => planRow.code === tierKey);
                                const tierUsd =
                                  billingInterval === 'annual' && tierRow?.priceAnnualCents
                                    ? Math.round(tierRow.priceAnnualCents / 1200)
                                    : Math.round((tierRow?.priceMonthlyCents ?? 0) / 100);
                                const label = tierRow?.name || tierKey;
                                return (
                                  <th
                                    key={tierKey}
                                    className={`py-2.5 px-3 font-semibold ${tierKey === 'growth'
                                        ? 'text-brand-700 bg-brand-50/40'
                                        : 'text-slate-900'
                                      }`}
                                  >
                                    {label} (${tierUsd.toLocaleString()}/mo)
                                  </th>
                                );
                              })}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100 bg-white text-slate-700">
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Team Users</td>
                              <td className="py-2 px-3 font-mono">3 users</td>
                              <td className="py-2 px-3 font-mono">6 users</td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">12 users</td>
                              <td className="py-2 px-3 font-mono">24 users</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Monthly AI Credits</td>
                              <td className="py-2 px-3 font-mono">1,500 / mo</td>
                              <td className="py-2 px-3 font-mono">4,000 / mo</td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">8,000 / mo</td>
                              <td className="py-2 px-3 font-mono">20,000 / mo</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Candidates &amp; Resumes</td>
                              <td className="py-2 px-3 font-mono">4,000</td>
                              <td className="py-2 px-3 font-mono">12,000</td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">30,000</td>
                              <td className="py-2 px-3 font-mono">100,000</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">CV Storage</td>
                              <td className="py-2 px-3 font-mono">10 GB</td>
                              <td className="py-2 px-3 font-mono">25 GB</td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">60 GB</td>
                              <td className="py-2 px-3 font-mono">200 GB</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Bulk Resume &amp; CSV Import</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Workflow Automation Rules</td>
                              <td className="py-2 px-3 font-mono">3 rules</td>
                              <td className="py-2 px-3 font-mono">10 rules</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Unlimited</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Unlimited</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Custom CRM Fields</td>
                              <td className="py-2 px-3 font-mono">5 fields</td>
                              <td className="py-2 px-3 font-mono">10 fields</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Unlimited</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Unlimited</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Custom Intake Form Builder</td>
                              <td className="py-2 px-3 text-slate-400">Standard forms</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Included</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Included</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Included</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Role-Based Rate Clearance &amp; Exports</td>
                              <td className="py-2 px-3 text-slate-400">—</td>
                              <td className="py-2 px-3 text-slate-400">—</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Included</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Included</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">Security Audit History</td>
                              <td className="py-2 px-3 font-mono">30 days</td>
                              <td className="py-2 px-3 font-mono">60 days</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Full history</td>
                              <td className="py-2 px-3 font-semibold text-emerald-700">Full history</td>
                            </tr>
                            <tr>
                              <td className="py-2 px-3 font-medium text-slate-900">One-Time AI Top-Ups ($58 / $238)</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                              <td className="py-2 px-3 text-emerald-700 font-semibold">Included</td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>

                  {/* Custom Plan Row */}
                  <div
                    className={`p-5 rounded-2xl border flex flex-col md:flex-row md:items-center md:justify-between gap-4 ${aiUsage.plan?.isCustom
                        ? 'border-brand-500 ring-1 ring-brand-200 bg-brand-50/30'
                        : 'border-slate-900 bg-slate-900 text-white'
                      }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`font-bold text-sm ${aiUsage.plan?.isCustom ? 'text-slate-900' : 'text-white'}`}>
                          {aiUsage.plan?.isCustom ? aiUsage.plan.name : 'Custom Scale Plan'}
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[10px] font-semibold ${aiUsage.plan?.isCustom
                              ? 'bg-slate-200/80 text-slate-700'
                              : 'bg-white/10 text-slate-200 border border-white/15'
                            }`}
                        >
                          25+ Users · Tailored Quotas &amp; SLA
                        </span>
                        {aiUsage.plan?.isCustom && (
                          <span className="px-2 py-0.5 rounded-full bg-brand-600 text-white text-[10px] font-semibold">
                            Current Plan
                          </span>
                        )}
                      </div>
                      <p className={`text-[11px] max-w-2xl leading-relaxed ${aiUsage.plan?.isCustom ? 'text-slate-600' : 'text-slate-300'}`}>
                        Need 25+ seats, custom candidate/storage ceilings, high-volume AI credits, or bespoke enterprise invoicing? Activated directly with your account team.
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
                      className={`shrink-0 h-10 px-4 rounded-xl font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${aiUsage.plan?.isCustom
                          ? 'border border-slate-300 bg-white hover:bg-slate-100 text-slate-800'
                          : 'bg-white hover:bg-slate-100 text-slate-900'
                        }`}
                    >
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>{isManualOrCustomAgreement ? 'Contact Account Team' : 'Contact Sales'}</span>
                    </button>
                  </div>
                </div>
              )}
          </div>
        )}

      {/* TAB 2: AI Credit Top-Ups (& Legacy Seat Reductions Only When Active) */}
      {activeTab === 'addons' && (
        <div ref={extraSeatsRef} id="extra-seats-section" className="scroll-mt-4 space-y-5">
          {isManualOrCustomAgreement || !isSelfServeEnabled ? (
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
            <div className="space-y-5 text-xs">
              {/* Primary Card: Non-Expiring AI Credit Top-Up Packs */}
              <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-100">
                      <Sparkles className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-slate-900">AI Credit Top-Up Packs</h3>
                      <p className="text-[11px] text-slate-500">
                        One-time add-on credits that never expire and automatically cover monthly overflows.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800 tabular-nums">
                      Wallet Balance: {(aiUsage?.purchasedCreditsRemaining ?? 0).toLocaleString()} credits
                    </span>
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-[11px] font-medium text-slate-600 shrink-0">
                      One-time · Never expires
                    </span>
                  </div>
                </div>

                {currentPlanCode === 'free' && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/90 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-[11px] text-amber-950">
                    <div>
                      <strong>Paid plan required to buy top-ups:</strong> Pick Starter ($178/mo), Team ($288/mo), Growth ($372/mo), or Enterprise ($582/mo) to unlock one-time credit packs below.
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateToBillingTab('plans')}
                      className="px-3 py-1.5 rounded-lg bg-amber-900 hover:bg-amber-950 text-white font-semibold inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                    >
                      <span>Choose a Plan</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {creditPacks.map((pack) => {
                    const disabledOnTrial = currentPlanCode === 'free';
                    const packComingSoon = isCatalogKeyMissing(pack.code);
                    const isBestValue = pack.code === 'credits_5000';
                    const perThousandUsd = Math.round((pack.priceCents / Math.max(1, pack.credits)) * 10);
                    return (
                      <div
                        key={pack.code}
                        className={`p-5 rounded-xl border flex flex-col justify-between gap-4 transition-shadow ${
                          isBestValue
                            ? 'border-emerald-200 bg-emerald-50/30 shadow-xs'
                            : 'border-slate-200 bg-slate-50/50'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-sm font-bold text-slate-900">
                                +{pack.credits.toLocaleString()} SquadAI Credits
                              </span>
                              {isBestValue && (
                                <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                  Best Value · Save $52
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 mt-1">
                              ~${perThousandUsd}/1,000 credits · Credited immediately after checkout
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-xl font-extrabold font-mono text-slate-900 tabular-nums">
                              ${(pack.priceCents / 100).toLocaleString()}
                            </div>
                            <div className="text-[10px] text-slate-500">one-time · excl. tax</div>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={
                            packComingSoon ||
                            !hasBillingPermission ||
                            (!disabledOnTrial && busyAction === `pack_${pack.code}`)
                          }
                          onClick={() => {
                            if (packComingSoon || !hasBillingPermission) return;
                            if (disabledOnTrial) {
                              navigateToBillingTab('plans');
                              return;
                            }
                            void handleCreditPackCheckout(pack.code);
                          }}
                          title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                          className={`w-full h-10 px-4 rounded-xl font-semibold text-xs inline-flex items-center justify-center gap-1.5 transition-colors ${
                            packComingSoon || !hasBillingPermission
                              ? 'bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed'
                              : disabledOnTrial
                                ? 'bg-white hover:bg-slate-50 text-slate-800 border border-slate-300 cursor-pointer'
                                : 'bg-slate-900 hover:bg-slate-800 text-white cursor-pointer disabled:opacity-60'
                          }`}
                        >
                          {!disabledOnTrial && busyAction === `pack_${pack.code}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : packComingSoon || !hasBillingPermission || disabledOnTrial ? (
                            <Lock className="w-3.5 h-3.5 text-slate-400" />
                          ) : (
                            <PlusCircle className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {packComingSoon
                              ? 'Coming Soon'
                              : !hasBillingPermission
                                ? 'Super Admin Required'
                                : disabledOnTrial
                                  ? 'Choose a Paid Plan to Unlock'
                                  : `Buy Pack · $${(pack.priceCents / 100).toLocaleString()}`}
                          </span>
                          {disabledOnTrial && !packComingSoon && hasBillingPermission && (
                            <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
                          )}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Clean single-line team upgrade guidance for normal bucket accounts */}
                {currentExtraSeats === 0 && !hasPendingSeatReduction && (
                  <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>
                      Need more team users or larger monthly allowances? Upgrade your plan tier anytime ({' '}
                      <strong>Starter 3</strong> → <strong>Team 6</strong> → <strong>Growth 12</strong> →{' '}
                      <strong>Enterprise 24</strong> → <strong>Custom 25+</strong> ).
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        currentPlanCode === 'enterprise'
                          ? openAccountRequestModal('CUSTOM_QUOTE')
                          : navigateToBillingTab('plans')
                      }
                      className="font-semibold text-brand-700 hover:text-brand-800 inline-flex items-center gap-1 shrink-0 cursor-pointer"
                    >
                      <span>{currentPlanCode === 'enterprise' ? 'Request 25+ Seats' : 'Compare Plans'}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>

              {/* Legacy Extra Team Seats Card (ONLY shown to grandfathered workspaces that still hold/reduce legacy extra seats) */}
              {(currentExtraSeats > 0 || hasPendingSeatReduction) && (
                <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <div className="p-2 rounded-xl bg-slate-100 text-slate-700">
                        <Users className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900">Legacy Extra Team Seats</h3>
                        <p className="text-[11px] text-slate-500">
                          Grandfathered seat add-ons on your workspace · reduce or remove anytime
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {currentExtraSeats > 0 && (
                        <button
                          type="button"
                          disabled={
                            !hasBillingPermission ||
                            isSubscriptionSuspended ||
                            seatModalSubmitting
                          }
                          onClick={() => openManageSeatsPopup('reduce')}
                          title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                          className="px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed text-slate-800 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <UserMinus className="w-3.5 h-3.5 text-rose-600" />
                          <span>Reduce Legacy Extra Seats</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          currentPlanCode === 'enterprise'
                            ? openAccountRequestModal('CUSTOM_QUOTE')
                            : navigateToBillingTab('plans')
                        }
                        className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <ArrowRight className="w-3.5 h-3.5" />
                        <span>Upgrade Plan Bucket</span>
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 rounded-xl bg-slate-50 border border-slate-200/80 p-3.5">
                    <div className="bg-white rounded-lg border border-slate-200/70 px-3 py-2.5">
                      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Plan Included
                      </div>
                      <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                        {includedUsersCount} seats
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">{currentPlanName}</div>
                    </div>
                    <div className="bg-white rounded-lg border border-slate-200/70 px-3 py-2.5">
                      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Legacy Extra Seats
                      </div>
                      <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                        +{currentExtraSeats}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {seatBillingInterval === 'annual' ? 'Annual cycle' : 'Monthly cycle'}
                      </div>
                    </div>
                    <div className="bg-white rounded-lg border border-slate-200/70 px-3 py-2.5">
                      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Active / Invited Users
                      </div>
                      <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                        {activeUsersCount}{' '}
                        <span className="text-xs font-normal text-slate-500">
                          / {totalSeatCapacity}
                        </span>
                      </div>
                    </div>
                    <div className="bg-white rounded-lg border border-slate-200/70 px-3 py-2.5">
                      <div className="text-[10px] font-medium uppercase tracking-wide text-slate-500">
                        Available Slots
                      </div>
                      <div className="text-base font-bold text-slate-900 mt-0.5 tabular-nums">
                        {openSeatCapacity}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {openSeatCapacity === 0
                          ? 'At capacity limit'
                          : `${openSeatCapacity} open slot${openSeatCapacity === 1 ? '' : 's'}`}
                      </div>
                    </div>
                  </div>

                  {hasPendingSeatReduction && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5">
                        <Calendar className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <div className="text-[12px] font-bold text-amber-950">
                            {isSeatCancelScheduled
                              ? 'Scheduled: Cancel Legacy Extra Seats'
                              : `Scheduled: Reduce Extra Seats to ${scheduledSeatTarget ?? 0}`}
                          </div>
                          <p className="text-[11px] text-amber-900 leading-relaxed">
                            Your workspace keeps <strong>{totalSeatCapacity} total seats</strong> through{' '}
                            <strong>
                              {scheduledSeatEffectiveAt
                                ? new Date(scheduledSeatEffectiveAt).toLocaleDateString('en-US', {
                                  month: 'short',
                                  day: 'numeric',
                                  year: 'numeric',
                                })
                                : 'the end of your seat cycle'}
                            </strong>
                            , then changes to{' '}
                            <strong>
                              {includedUsersCount + (scheduledSeatTarget ?? 0)} total seat
                              {includedUsersCount + (scheduledSeatTarget ?? 0) === 1 ? '' : 's'}
                            </strong>
                            .
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!hasBillingPermission || busyAction === 'cancel_scheduled_seats'}
                        onClick={() => void handleCancelScheduledSeatChange()}
                        title={!hasBillingPermission ? 'Super Admin billing permission required' : undefined}
                        className="px-3.5 py-2 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
                      >
                        {busyAction === 'cancel_scheduled_seats' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                        <span>Keep All {currentExtraSeats} Extra Seats</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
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
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${addonLedgerFilter === opt.id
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
                            className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} font-mono font-semibold tabular-nums whitespace-nowrap ${entry.kind === 'seats' ? 'text-brand-700' : 'text-emerald-700'
                              }`}
                          >
                            {entry.kind === 'seats'
                              ? `+${entry.quantity.toLocaleString()} ${entry.quantity === 1 ? 'team seat' : 'team seats'}`
                              : `+${entry.quantity.toLocaleString()} AI credits`}
                          </td>
                          <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-2 py-0.5 rounded border font-semibold text-[10px] ${entry.kind === 'seats'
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
                      className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${invoiceStatusFilter === opt.id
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
              className="w-full max-w-lg max-h-[90vh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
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

              <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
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
                      {previewSummary.isDirectSubscriptionUpdate ? (
                        <>
                          <div className="flex items-center justify-between text-slate-600">
                            <span>
                              Prorated {previewSummary.targetPlanName} Charge (
                              {previewSummary.targetBillingInterval === 'annual' ? 'Annual' : 'Monthly'}
                              {previewSummary.targetExtraSeats > 0
                                ? ` · incl. ${previewSummary.targetExtraSeats} extra ${previewSummary.targetExtraSeats === 1 ? 'seat' : 'seats'}`
                                : ''}
                              )
                            </span>
                            <span className="font-mono font-semibold text-slate-900">
                              {formatUsdFromCents(
                                previewSummary.proratedNewPlanChargeCents ??
                                previewSummary.targetSubtotalCents,
                                previewSummary.currencyCode
                              )}
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-emerald-700 font-semibold">
                            <span>Unused {previewSummary.currentPlanName} Balance Credit</span>
                            <span className="font-mono">
                              -
                              {formatUsdFromCents(
                                previewSummary.appliedCreditCents,
                                previewSummary.currencyCode
                              )}
                            </span>
                          </div>

                          <div className="flex items-center justify-between pt-2.5 border-t border-slate-200 text-sm font-bold text-slate-900">
                            <span>
                              {previewSummary.estimatedDueTodayCents === 0
                                ? 'Due Today'
                                : 'Estimated Due Today (excl. tax)'}
                            </span>
                            <span className="font-mono text-base">
                              {formatUsdFromCents(
                                previewSummary.estimatedDueTodayCents,
                                previewSummary.currencyCode
                              )}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {previewSummary.estimatedDueTodayCents === 0
                              ? 'Covered completely by your existing plan balance credit.'
                              : 'Excluding tax — applicable VAT, GST, or sales tax is calculated by Paddle on the checkout page based on your billing address.'}
                          </div>
                        </>
                      ) : (
                        <>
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
                              <span>Unused {previewSummary.currentPlanName} Balance Credit</span>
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
                            <span>Estimated Due Today (excl. tax)</span>
                            <span className="font-mono text-base">
                              {formatUsdFromCents(
                                previewSummary.estimatedDueTodayCents,
                                previewSummary.currencyCode
                              )}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500">
                            Excluding tax — applicable VAT, GST, or sales tax is calculated at checkout based on your billing address.
                          </div>
                        </>
                      )}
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

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={busyAction === 'confirm_checkout'}
                  onClick={() => setPreviewModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold whitespace-nowrap cursor-pointer"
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
                    className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {busyAction === 'confirm_checkout' ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>
                          {previewSummary.isDirectSubscriptionUpdate &&
                            previewSummary.estimatedDueTodayCents === 0
                            ? 'Applying Upgrade...'
                            : 'Opening Checkout...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <span>
                          {previewSummary.isDirectSubscriptionUpdate
                            ? previewSummary.estimatedDueTodayCents === 0
                              ? 'Confirm Upgrade ($0.00)'
                              : `Continue to Checkout (${formatUsdFromCents(
                                previewSummary.estimatedDueTodayCents,
                                previewSummary.currencyCode
                              )})`
                            : 'Continue to Checkout'}
                        </span>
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
                {excessUsersForPlanCancel > 0 || cancelServerError ? (
                  <>
                    {renderActiveUsersBlocker({
                      heading: 'Remove Team Users Before Canceling',
                      message: cancelServerError ? (
                        cancelServerError
                      ) : (
                        <>
                          Your workspace still has <strong>{activeUsersCount}</strong> active or invited users (
                          <strong>
                            {excessUsersForPlanCancel} team{' '}
                            {excessUsersForPlanCancel === 1 ? 'member' : 'members'}
                          </strong>{' '}
                          besides your workspace admin account). Remove or suspend at least{' '}
                          <strong>
                            {excessUsersForPlanCancel} user{excessUsersForPlanCancel === 1 ? '' : 's'}
                          </strong>{' '}
                          in Team Management before canceling your <strong>{currentPlanName}</strong> plan.
                        </>
                      ),
                      onCloseModal: () => setCancelModalOpen(false),
                    })}

                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 space-y-1.5">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Current Active / Invited Users:</span>
                        <span className="font-semibold text-slate-900">{activeUsersCount} users</span>
                      </div>
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Allowed to Cancel:</span>
                        <span className="font-semibold text-slate-900">1 workspace owner only</span>
                      </div>
                      <div className="flex items-center justify-between text-rose-700 font-semibold pt-1 border-t border-slate-200/80">
                        <span>Users to Remove / Suspend First:</span>
                        <span>
                          {excessUsersForPlanCancel > 0 ? excessUsersForPlanCancel : 'Extra team members'}
                        </span>
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-slate-600 leading-relaxed">
                      Choose how you want to cancel your subscription. Your top-up credit wallet and workspace data will stay preserved.
                    </p>
                    {currentExtraSeats > 0 && (
                      <div className="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3 py-2 text-[11px] text-amber-900">
                        Your <strong>{currentExtraSeats}</strong> extra team seat
                        {currentExtraSeats === 1 ? '' : 's'} on this subscription will also cancel together with your workspace plan.
                      </div>
                    )}

                    <label
                      className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${!cancelImmediately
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
                      className={`block p-3.5 rounded-xl border cursor-pointer transition-colors ${cancelImmediately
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
                  </>
                )}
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
                  disabled={cancellingPlan || excessUsersForPlanCancel > 0 || Boolean(cancelServerError)}
                  onClick={() => void handleConfirmCancelSubscription()}
                  className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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

      {/* MODAL 3: Unified Manage Extra Team Seats Modal (Add, Edit/Reduce, or Cancel) */}
      {seatModalOpen && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-[120] bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4"
            onClick={() => !seatModalSubmitting && setSeatModalOpen(false)}
          >
            <div
              className="w-full max-w-lg max-h-[90vh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden text-xs"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-brand-600" />
                  <h3 className="text-sm font-bold text-slate-900">Manage Extra Team Seats</h3>
                </div>
                <button
                  type="button"
                  disabled={seatModalSubmitting}
                  onClick={() => setSeatModalOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-4 sm:p-5 space-y-3 overflow-y-auto flex-1">
                {/* Target Seat Stepper & Quick Presets */}
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/70 p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500">
                      Current: <strong className="text-slate-800">{currentExtraSeats} extra</strong> ({totalSeatCapacity} total)
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-md font-semibold text-[11px] ${
                        isAddingTargetSeats
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : isReducingTargetSeats
                            ? 'bg-amber-50 text-amber-800 border border-amber-200'
                            : 'bg-slate-100 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {isAddingTargetSeats
                        ? `Adding +${seatDelta} (${targetTotalSeatCapacity} total)`
                        : isReducingTargetSeats
                          ? cleanTargetExtraSeats === 0
                            ? `Removing all ${currentExtraSeats} (${targetTotalSeatCapacity} total)`
                            : `Removing -${cleanSeatsToRemove} (${targetTotalSeatCapacity} total)`
                          : `Unchanged (${totalSeatCapacity} total)`}
                    </span>
                  </div>

                  {/* Stepper Bar */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="inline-flex items-center rounded-xl border border-slate-300 bg-white overflow-hidden">
                      <button
                        type="button"
                        aria-label="Decrease extra seats"
                        disabled={seatModalSubmitting || cleanTargetExtraSeats <= 0}
                        onClick={() => {
                          setSeatModalServerError(null);
                          setTargetExtraSeats(Math.max(0, cleanTargetExtraSeats - 1));
                        }}
                        className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={currentExtraSeats}
                        step={1}
                        inputMode="numeric"
                        aria-label="Target number of extra team seats"
                        value={cleanTargetExtraSeats}
                        onChange={(e) => {
                          const parsed = Number.parseInt(e.target.value, 10);
                          setSeatModalServerError(null);
                          setTargetExtraSeats(
                            Number.isFinite(parsed) && parsed >= 0
                              ? Math.min(currentExtraSeats, parsed)
                              : 0
                          );
                        }}
                        disabled={seatModalSubmitting}
                        className="w-16 h-9 border-x border-slate-200 bg-white text-center font-mono font-bold text-sm text-slate-900 focus:outline-none"
                      />
                      <button
                        type="button"
                        aria-label="Increase extra seats"
                        disabled={seatModalSubmitting || cleanTargetExtraSeats >= currentExtraSeats}
                        onClick={() => {
                          setSeatModalServerError(null);
                          setTargetExtraSeats(Math.min(currentExtraSeats, cleanTargetExtraSeats + 1));
                        }}
                        className="w-9 h-9 flex items-center justify-center text-slate-700 hover:bg-slate-100 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-end gap-1.5">
                      {[-5, -1].map((delta) => {
                        if (cleanTargetExtraSeats < Math.abs(delta)) return null;
                        return (
                          <button
                            key={delta}
                            type="button"
                            disabled={seatModalSubmitting}
                            onClick={() => {
                              setSeatModalServerError(null);
                              setTargetExtraSeats(Math.max(0, cleanTargetExtraSeats + delta));
                            }}
                            className="px-2.5 py-1.5 rounded-lg text-[11px] font-mono font-semibold border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer disabled:opacity-40"
                          >
                            {delta}
                          </button>
                        );
                      })}
                      {currentExtraSeats > 0 && cleanTargetExtraSeats > 0 && (
                        <button
                          type="button"
                          disabled={seatModalSubmitting}
                          onClick={() => {
                            setSeatModalServerError(null);
                            setTargetExtraSeats(0);
                          }}
                          className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer disabled:opacity-40"
                        >
                          Remove All
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Branch A: Unchanged */}
                {!isAddingTargetSeats && !isReducingTargetSeats && (
                  <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3.5 text-[11px] text-slate-600 leading-relaxed">
                    Your workspace currently has{' '}
                    <strong>{currentExtraSeats} legacy extra</strong> seat
                    {currentExtraSeats === 1 ? '' : 's'} ({totalSeatCapacity} total including{' '}
                    {includedUsersCount} {currentPlanName} seats). Adjust below to reduce or remove them, or upgrade plans in the Plans tab for higher seat buckets.
                  </div>
                )}

                {/* Branch B: Adding Seats -> Live Prorated Checkout Preview */}
                {isAddingTargetSeats && (
                  <>
                    {seatAddOnLoading ? (
                      <div className="py-7 flex flex-col items-center justify-center gap-2 text-slate-500">
                        <Loader2 className="w-5 h-5 animate-spin text-brand-600" />
                        <span>Calculating extra team seat pricing...</span>
                      </div>
                    ) : seatAddOnError ? (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-rose-800 space-y-1.5">
                        <div className="font-bold">Unable to Add Seats</div>
                        <p className="text-[11px] leading-relaxed">{seatAddOnError}</p>
                      </div>
                    ) : seatAddOnSummary ? (
                      <>
                        <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-1">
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
                            Recurring extra seats: {seatAddOnSummary.currentExtraSeats} →{' '}
                            <strong>{seatAddOnSummary.targetExtraSeats}</strong>
                          </div>
                        </div>

                        <div className="space-y-1.5 pt-0.5">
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
                                  {seatAddOnSummary.discountCode ? ` (${seatAddOnSummary.discountCode})` : ''}
                                  {seatAddOnSummary.discountPercent ? ` · ${seatAddOnSummary.discountPercent}% off` : ''}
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
                            <span>Prorated for rest of current cycle (excl. tax)</span>
                            <span className="font-mono font-semibold text-slate-900">
                              {formatUsdFromCents(
                                seatAddOnSummary.immediateSubtotalCents,
                                seatAddOnSummary.currencyCode
                              )}
                            </span>
                          </div>
                          <div className="flex items-center justify-between pt-2 border-t border-slate-200 text-sm font-bold text-slate-900">
                            <span>Due Today (excl. tax)</span>
                            <span className="font-mono text-base">
                              {formatUsdFromCents(
                                seatAddOnSummary.immediateSubtotalCents,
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
                            /{seatAddOnSummary.billingInterval === 'annual' ? 'yr' : 'mo'} (excl. tax) to your{' '}
                            {seatAddOnSummary.planName} renewal.
                          </div>
                        </div>

                        <div className="rounded-xl bg-brand-50/60 border border-brand-200/70 px-3 py-2 text-[11px] text-slate-700 leading-relaxed">
                          All seat charges are calculated excluding tax. Applicable VAT, GST, or sales tax is calculated by Paddle on the checkout page based on your billing address.
                        </div>
                      </>
                    ) : null}
                  </>
                )}

                {/* Branch C: Reducing or Canceling Seats -> Active User Guard + Scheduled vs Instant Options */}
                {isReducingTargetSeats && (
                  <>
                    {excessUsersForSeatTarget > 0 || seatModalServerError ? (
                      renderActiveUsersBlocker({
                        heading: 'Active Team Users Must Be Removed First',
                        message: seatModalServerError ? (
                          seatModalServerError
                        ) : (
                          <>
                            You have <strong>{activeUsersCount}</strong> active/invited users, exceeding{' '}
                            <strong>{targetTotalSeatCapacity} total seats</strong> ({includedUsersCount} included +{' '}
                            {cleanTargetExtraSeats} extra). Remove or suspend at least{' '}
                            <strong>
                              {excessUsersForSeatTarget} user{excessUsersForSeatTarget === 1 ? '' : 's'}
                            </strong>{' '}
                            in Team Management before reducing to {cleanTargetExtraSeats} extra seats.
                          </>
                        ),
                        onCloseModal: () => setSeatModalOpen(false),
                      })
                    ) : (
                      <div className="space-y-2">
                        <label
                          className={`block p-3 rounded-xl border cursor-pointer transition-colors ${
                            !seatReductionImmediately
                              ? 'border-brand-500 bg-brand-50/40'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="radio"
                              name="seatReductionMode"
                              checked={!seatReductionImmediately}
                              onChange={() => setSeatReductionImmediately(false)}
                              className="mt-0.5 text-brand-600 cursor-pointer"
                            />
                            <div>
                              <div className="font-bold text-slate-900">
                                Apply at End of Billing Period (Recommended)
                              </div>
                              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                                Keep all <strong>{totalSeatCapacity} seats</strong> through{' '}
                                <strong>
                                  {(seatSubscription?.currentPeriodEnd || billingInfo?.currentPeriodEnd)
                                    ? new Date(
                                        seatSubscription?.currentPeriodEnd ||
                                          billingInfo!.currentPeriodEnd!
                                      ).toLocaleDateString('en-US', {
                                        month: 'short',
                                        day: 'numeric',
                                        year: 'numeric',
                                      })
                                    : 'renewal'}
                                </strong>
                                . Next invoice drops automatically (-
                                {formatUsdFromCents(cleanSeatsToRemove * activeSeatUnitCents)}/mo savings). Undo anytime before renewal.
                              </p>
                            </div>
                          </div>
                        </label>

                        <label
                          className={`block p-3 rounded-xl border cursor-pointer transition-colors ${
                            seatReductionImmediately
                              ? 'border-amber-500 bg-amber-50/40'
                              : 'border-slate-200 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-start gap-2.5">
                            <input
                              type="radio"
                              name="seatReductionMode"
                              checked={seatReductionImmediately}
                              onChange={() => setSeatReductionImmediately(true)}
                              className="mt-0.5 text-amber-600 cursor-pointer"
                            />
                            <div>
                              <div className="font-bold text-slate-900">Apply Immediately</div>
                              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                                Drop seats right now ({totalSeatCapacity} → {targetTotalSeatCapacity} seats). Unused remaining value is applied as a billing credit toward your next invoice.
                              </p>
                            </div>
                          </div>
                        </label>
                      </div>
                    )}

                    <div className="rounded-xl bg-slate-50 border border-slate-200/80 p-3 space-y-1.5">
                      <div className="flex items-center justify-between text-slate-600">
                        <span>Extra Seats After Change:</span>
                        <span className="font-bold text-slate-900">
                          {cleanTargetExtraSeats} extra ({targetTotalSeatCapacity} total)
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-emerald-700 font-semibold">
                        <span>Recurring Savings:</span>
                        <span>
                          -{formatUsdFromCents(cleanSeatsToRemove * activeSeatUnitCents)}/mo
                        </span>
                      </div>
                    </div>
                  </>
                )}
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={seatModalSubmitting}
                  onClick={() => setSeatModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold whitespace-nowrap cursor-pointer"
                >
                  Cancel
                </button>
                {isAddingTargetSeats && seatAddOnSummary && !seatAddOnError && (
                  <button
                    type="button"
                    disabled={seatModalSubmitting || seatAddOnLoading}
                    onClick={() => void handleConfirmManageSeats()}
                    className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {seatModalSubmitting ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Opening Checkout...</span>
                      </>
                    ) : (
                      <>
                        <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {`Continue to Checkout (+${seatAddOnSummary.addedSeats} Seat${
                            seatAddOnSummary.addedSeats === 1 ? '' : 's'
                          } · ${formatUsdFromCents(
                            seatAddOnSummary.immediateSubtotalCents,
                            seatAddOnSummary.currencyCode
                          )})`}
                        </span>
                      </>
                    )}
                  </button>
                )}
                {isReducingTargetSeats && (
                  <button
                    type="button"
                    disabled={
                      seatModalSubmitting ||
                      excessUsersForSeatTarget > 0 ||
                      Boolean(seatModalServerError) ||
                      (!seatReductionImmediately &&
                        hasPendingSeatReduction &&
                        scheduledSeatTarget === cleanTargetExtraSeats)
                    }
                    onClick={() => void handleConfirmManageSeats()}
                    className={`px-4 py-2 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
                      isFullSeatCancelSelection && seatReductionImmediately
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-slate-900 hover:bg-slate-800'
                    }`}
                  >
                    {seatModalSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>
                      {!seatReductionImmediately &&
                      hasPendingSeatReduction &&
                      scheduledSeatTarget === cleanTargetExtraSeats
                        ? `Already Scheduled (${cleanTargetExtraSeats} Extra)`
                        : seatReductionImmediately
                          ? isFullSeatCancelSelection
                            ? 'Remove All Seats Immediately'
                            : `Apply -${cleanSeatsToRemove} Seat${cleanSeatsToRemove === 1 ? '' : 's'} Now`
                          : isFullSeatCancelSelection
                            ? 'Schedule Seat Cancellation'
                            : `Schedule -${cleanSeatsToRemove} Seat${cleanSeatsToRemove === 1 ? '' : 's'}`}
                    </span>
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
                    {billingInfo?.interval === 'annual' &&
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
                {excessUsersForDowngrade > 0 || downgradeServerError ? (
                  renderActiveUsersBlocker({
                    heading: 'Active Team Users Must Be Removed First',
                    message: downgradeServerError ? (
                      downgradeServerError
                    ) : (
                      <>
                        Your workspace currently has <strong>{activeUsersCount}</strong> active or invited users,
                        exceeding the <strong>{downgradeTargetSeatCap} total seat{downgradeTargetSeatCap === 1 ? '' : 's'}</strong>{' '}
                        supported on <strong>{PLAN_DISPLAY_LABELS[downgradeTarget.planCode]}</strong>
                        {downgradeTargetExtraSeats > 0
                          ? ` (${downgradeTargetIncludedSeats} included + ${downgradeTargetExtraSeats} extra)`
                          : ''}
                        . Remove or suspend at least{' '}
                        <strong>
                          {excessUsersForDowngrade} user{excessUsersForDowngrade === 1 ? '' : 's'}
                        </strong>{' '}
                        in Team Management before scheduling this downgrade.
                      </>
                    ),
                    onCloseModal: () => setDowngradeModalOpen(false),
                  })
                ) : (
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
                )}

                {downgradeTargetExtraSeats > 0 && (
                  <div className="rounded-xl border border-emerald-200/80 bg-emerald-50/60 px-3.5 py-2.5 text-[11px] text-emerald-900 leading-relaxed">
                    Your <strong>{downgradeTargetExtraSeats}</strong> extra team seat
                    {downgradeTargetExtraSeats === 1 ? '' : 's'} remain active on your subscription (
                    {downgradeTargetSeatCap} total seats on {PLAN_DISPLAY_LABELS[downgradeTarget.planCode]}). Reduce seats anytime under{' '}
                    <strong>Credits &amp; Legacy Seats</strong>.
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
                    <span>Active / Invited Users:</span>
                    <span className="font-semibold text-slate-900">{activeUsersCount} users</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600">
                    <span>Next Billing Cycle:</span>
                    <span className="font-bold text-brand-700">
                      {PLAN_DISPLAY_LABELS[downgradeTarget.planCode]} (
                      {downgradeTarget.billingInterval === 'annual' ? 'Annual' : 'Monthly'}
                      {downgradeTargetExtraSeats > 0
                        ? ` · ${downgradeTargetSeatCap} seats (${downgradeTargetIncludedSeats} + ${downgradeTargetExtraSeats} extra)`
                        : ` · ${downgradeTargetIncludedSeats} seats`}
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
                  disabled={
                    schedulingDowngrade ||
                    excessUsersForDowngrade > 0 ||
                    Boolean(downgradeServerError)
                  }
                  onClick={() => void handleConfirmScheduleDowngrade()}
                  className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {schedulingDowngrade && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Schedule Downgrade</span>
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
