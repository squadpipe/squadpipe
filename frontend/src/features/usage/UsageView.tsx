import React, { useEffect, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Database,
  ExternalLink,
  FileText,
  FileType,
  HardDrive,
  Hash,
  Loader2,
  Lock,
  Minus,
  Plus,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  User,
  Users,
  Wallet,
} from 'lucide-react';
import { AiMark } from '../../components/shared/AiBrand';
import { apiClient } from '../../config/api.config';
import {
  ensurePaddleInitialized,
  openPaddleCheckoutOverlay,
} from '../../utils/paddleCheckout';
import { ActionButton } from '../../components/shared/ActionButton';
import { PageHeader } from '../../components/shared/PageHeader';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { TablePagination } from '../../components/shared/TablePagination';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_FRAME_CLASS,
  STAFFING_GRID_ROW_STATIC_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_THEAD_CLASS,
  STAFFING_GRID_TH_CLASS,
} from '../../components/shared/StaffingGrid';
import { useClientPagination } from '../../utils/usePagination';

interface AiCreditHistoryEntry {
  id: string;
  feature: string;
  creditsUsed: number;
  creditSource?: string;
  userId: string | null;
  userName: string;
  userEmail: string | null;
  latencyMs: number;
  createdAt: string;
}

interface AiCreditPurchaseEntry {
  id: string;
  creditsAdded: number;
  source: string;
  referenceId: string | null;
  notes: string | null;
  createdAt: string;
}

interface SubscriptionPlanOption {
  id: string;
  code: string;
  name: string;
  description: string;
  monthlyAiCredits: number;
  priceMonthlyCents?: number;
  priceAnnualCents?: number;
  includedUsers?: number | null;
  maxUsers?: number | null;
  extraUserMonthlyCents?: number;
  maxCandidates?: number | null;
  maxCvFiles?: number | null;
  maxStorageMb?: number | null;
  maxActiveRequirements?: number | null;
  maxPublicIntakeLinks?: number | null;
  maxAutomationRules?: number | null;
  maxCustomFields?: number | null;
  auditLogRetentionDays?: number | null;
  aiCreditsOneTime?: boolean;
  bulkUploadEnabled?: boolean;
  csvImportEnabled?: boolean;
  customFormsEnabled?: boolean;
  rateMaskingEnabled?: boolean;
  roleBasedRateClearance?: boolean;
  complianceExportsEnabled?: boolean;
  topUpsEnabled?: boolean;
  allowByoKey: boolean;
  actionCenterAgentEnabled: boolean;
  isCustom: boolean;
}

interface TrialLifecycleInfo {
  isTrial: boolean;
  status: 'paid' | 'trial_active' | 'trial_read_only' | 'trial_deletion_due';
  trialStartedAt: string | null;
  trialEndsAt: string | null;
  trialReadOnlyEndsAt: string | null;
  daysRemaining: number | null;
  readOnlyDaysRemaining: number | null;
}

interface PublicPaymentConfig {
  provider: 'none' | 'paddle' | 'dodopayments';
  paymentEnvironment: 'sandbox' | 'production';
  configured: boolean;
  selfServeEnabled: boolean;
  clientToken?: string;
  extraSeatMonthlyCents: number;
  catalogAvailability?: Record<string, boolean>;
}

interface CreditPackOption {
  code: 'credits_1000' | 'credits_5000';
  name: string;
  credits: number;
  priceCents: number;
}

interface WorkspaceLimitsOverview {
  planCode: string;
  planName: string;
  isCustom: boolean;
  includedUsers: number | null;
  maxUsers: number | null;
  extraUserMonthlyCents: number;
  purchasedExtraSeats: number;
  maxCandidates: number | null;
  maxCvFiles: number | null;
  maxStorageMb: number | null;
  maxActiveRequirements: number | null;
  maxPublicIntakeLinks: number | null;
  maxAutomationRules: number | null;
  maxCustomFields: number | null;
  auditLogRetentionDays: number | null;
  aiCreditsOneTime: boolean;
  topUpsEnabled: boolean;
  usage: {
    users: number;
    candidates: number;
    cvFiles: number;
    storageBytes: number;
    storageMb: number;
    activeRequirements: number;
    publicIntakeLinks: number;
    automationRules: number;
    customFields: number;
  };
}

interface AiUsageSummaryResponse {
  tenantId: string;
  monthStart: string;
  resetsAt: string;
  aiConfigured: boolean;
  usingByoKey: boolean;
  allowByoKey: boolean;
  planTier: string;
  plan: {
    code: string;
    name: string;
    description: string;
    isCustom: boolean;
    monthlyCredits: number;
    aiCreditsOneTime?: boolean;
  };
  availablePlans: SubscriptionPlanOption[];
  aiDisabledByPlan: boolean;
  creditsUsed: number;
  planCreditsUsed: number;
  purchasedCreditsUsedThisMonth: number;
  creditLimit: number;
  planCreditLimit: number;
  creditsRemaining: number | null;
  planCreditsRemaining: number | null;
  purchasedCreditsRemaining: number;
  purchasedCreditsTotal: number;
  totalCreditsRemaining: number | null;
  quotaExceeded: boolean;
  quotaReason?: string;
  byFeature: Record<string, { credits: number; actions: number }>;
  creditHistory: AiCreditHistoryEntry[];
  purchaseHistory: AiCreditPurchaseEntry[];
  limits?: WorkspaceLimitsOverview;
  trial?: TrialLifecycleInfo;
  billing?: {
    provider: string | null;
    environment: string | null;
    status: string | null;
    interval: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd: boolean;
    purchasedExtraSeats: number;
    topUpsEnabled: boolean;
  };
}

const CREDIT_SOURCE_META: Record<string, { label: string; badgeClass: string }> = {
  plan: {
    label: 'Plan',
    badgeClass: 'bg-slate-100 border-slate-200 text-slate-700',
  },
  purchased: {
    label: 'Add-on',
    badgeClass: 'bg-emerald-50 border-emerald-200 text-emerald-700',
  },
  unlimited: {
    label: 'Unlimited',
    badgeClass: 'bg-brand-50 border-brand-100 text-brand-700',
  },
  byo: {
    label: 'BYO Key',
    badgeClass: 'bg-indigo-50 border-indigo-200 text-indigo-700',
  },
};

interface StorageUsageSummaryResponse {
  provider: 'local' | 's3' | 'cloudflare';
  storageLimitMb: number | null;
  totalFiles: number;
  candidatesWithCv: number;
  totalCandidates: number;
  measuredBytes: number;
  measuredFileCount: number;
  byFormat: Array<{ format: string; count: number; bytes: number }>;
  recentFiles: Array<{
    candidateId: string;
    fullName: string;
    fileName: string;
    format: string;
    provider: string;
    bytes: number | null;
    updatedAt: string;
  }>;
  recordCounts: {
    candidates: number;
    requirements: number;
    submissions: number;
    clients: number;
    vendors: number;
    placements: number;
    emailLogs: number;
  };
}

interface UsageViewProps {
  showToast: (title: string, message: string, icon?: string) => void;
}

const PLAN_DISPLAY_LABELS: Record<'starter' | 'growth' | 'enterprise', string> = {
  starter: 'Starter',
  growth: 'Growth',
  enterprise: 'Enterprise',
};

function getMaxExtraSeatsForPlan(planCode?: string | null): number {
  if (planCode === 'starter') return 3;
  if (planCode === 'growth') return 5;
  if (planCode === 'enterprise') return 20;
  return 0;
}

const AI_FEATURE_LABELS: Record<string, string> = {
  resume_parse: 'Resume Parse',
  email_parse: 'Email to Job',
  capability_check: 'Capability Check',
  match_rank: 'Match Rank',
  pitch_draft: 'Pitch Draft',
  agent_prep: 'Action Center',
};

function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const val = bytes / Math.pow(1024, idx);
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

const DEFAULT_CREDIT_PACKS: readonly CreditPackOption[] = [
  { code: 'credits_1000', name: '1,000 SquadAI Credits Pack', credits: 1000, priceCents: 5900 },
  { code: 'credits_5000', name: '5,000 SquadAI Credits Pack', credits: 5000, priceCents: 24900 },
];

export const UsageView: React.FC<UsageViewProps> = ({ showToast }) => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [storage, setStorage] = useState<StorageUsageSummaryResponse | null>(null);
  const [aiUsage, setAiUsage] = useState<AiUsageSummaryResponse | null>(null);
  const [paymentConfig, setPaymentConfig] = useState<PublicPaymentConfig | null>(null);
  const [creditPacks, setCreditPacks] = useState<readonly CreditPackOption[]>(DEFAULT_CREDIT_PACKS);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');
  const [checkoutExtraSeats, setCheckoutExtraSeats] = useState<Record<string, number>>({
    starter: 0,
    growth: 0,
  });
  const [pendingExtraSeats, setPendingExtraSeats] = useState<number>(0);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const loadUsageData = async (manualRefresh = false) => {
    if (manualRefresh) setRefreshing(true);
    try {
      const [storageRes, aiRes, billingRes] = await Promise.allSettled([
        apiClient.get('/settings/storage-usage'),
        apiClient.get('/settings/ai-usage'),
        apiClient.get('/billing/config'),
      ]);

      if (storageRes.status === 'fulfilled' && storageRes.value.data?.data) {
        setStorage(storageRes.value.data.data);
      }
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
          'Usage Refreshed',
          'Workspace storage and usage metrics updated.',
          'refresh'
        );
      }
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadUsageData(false);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const checkoutStatus = params.get('checkout');
      if (checkoutStatus === 'success') {
        showToast(
          'Checkout Complete',
          'Your payment was received. Plan updates and credits sync automatically within a few seconds.',
          'success'
        );
        params.delete('checkout');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      } else if (checkoutStatus === 'cancelled') {
        showToast(
          'Checkout Cancelled',
          'No charges were made to your workspace.',
          'info'
        );
        params.delete('checkout');
        const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
        window.history.replaceState({}, '', nextUrl);
      }
    }
  }, []);

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      paymentConfig?.provider !== 'paddle' ||
      !paymentConfig?.clientToken
    ) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    if (!params.get('_ptxn')) return;

    void ensurePaddleInitialized({
      environment: paymentConfig.paymentEnvironment,
      clientToken: paymentConfig.clientToken,
      onCompleted: () => {
        showToast(
          'Checkout Complete',
          'Payment received. Plan updates and credits sync automatically within a few seconds.',
          'success'
        );
        void loadUsageData(false);
      },
    }).catch(() => undefined);
  }, [paymentConfig?.provider, paymentConfig?.paymentEnvironment, paymentConfig?.clientToken]);

  const launchGatewayCheckout = async (
    checkoutData: {
      provider?: 'paddle' | 'dodopayments';
      paymentEnvironment?: 'sandbox' | 'production';
      checkoutUrl?: string | null;
      sessionId?: string | null;
      upgradedInPlace?: boolean;
    },
    inPlaceToastMessage?: string
  ) => {
    if (checkoutData?.upgradedInPlace) {
      showToast(
        'Plan Updated',
        inPlaceToastMessage || 'Workspace subscription updated with immediate proration.',
        'success'
      );
      await loadUsageData(false);
      return;
    }

    const activeProvider = checkoutData?.provider || paymentConfig?.provider;
    const activeEnv =
      checkoutData?.paymentEnvironment || paymentConfig?.paymentEnvironment || 'sandbox';

    if (activeProvider === 'paddle' && checkoutData?.sessionId) {
      const clientToken = paymentConfig?.clientToken?.trim() || '';
      if (!clientToken) {
        showToast(
          'Paddle Client Token Missing',
          'Set PADDLE_SANDBOX_CLIENT_TOKEN (or PADDLE_PRODUCTION_CLIENT_TOKEN) on the server so Paddle Checkout overlay can open.',
          'warning'
        );
        return;
      }

      const successUrl =
        typeof window !== 'undefined'
          ? `${window.location.origin}/usage?checkout=success`
          : undefined;
      await openPaddleCheckoutOverlay({
        transactionId: checkoutData.sessionId,
        environment: activeEnv,
        clientToken,
        successUrl,
        onCompleted: () => {
          showToast(
            'Checkout Complete',
            'Your payment was received. Plan updates and credits sync automatically within a few seconds.',
            'success'
          );
          void loadUsageData(false);
        },
      });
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
      const res = await apiClient.post('/billing/checkout', {
        kind: 'plan',
        planCode,
        billingInterval,
        extraSeats: checkoutExtraSeats[planCode] || 0,
        returnPath: '/usage',
      });
      await launchGatewayCheckout(
        res.data?.data || {},
        `Workspace subscription switched to ${PLAN_DISPLAY_LABELS[planCode]} (${billingInterval}) with immediate proration.`
      );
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
        returnPath: '/usage',
      });
      await launchGatewayCheckout(res.data?.data || {});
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
        await loadUsageData(false);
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

  // Show AI credits details when AI is active (or historical credits exist) and not disabled by plan
  const isAiActive = Boolean(
    aiUsage &&
      !aiUsage.aiDisabledByPlan &&
      (aiUsage.aiConfigured || aiUsage.creditsUsed > 0 || aiUsage.creditLimit > 0)
  );

  const filesPg = useClientPagination(
    storage?.recentFiles || [],
    10,
    `files|${storage?.totalFiles || 0}`
  );
  const historyPg = useClientPagination(
    aiUsage?.creditHistory || [],
    10,
    `ai-history|${aiUsage?.creditHistory?.length || 0}`
  );

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto py-16 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-brand-600" />
        <span>Loading workspace storage and usage metrics...</span>
      </div>
    );
  }

  const totalDbRecords = storage
    ? Object.values(storage.recordCounts).reduce((sum, n) => sum + n, 0)
    : 0;
  const cvCoveragePct =
    storage && storage.totalCandidates > 0
      ? Math.round((storage.candidatesWithCv / storage.totalCandidates) * 100)
      : 0;
  const storageLimitBytes =
    storage?.storageLimitMb && storage.storageLimitMb > 0
      ? storage.storageLimitMb * 1024 * 1024
      : null;
  const storageUsedPct =
    storageLimitBytes && storage
      ? Math.min(100, Math.round((storage.measuredBytes / storageLimitBytes) * 100))
      : null;

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <PageHeader
        title="Usage & Storage"
        subtitle={
          isAiActive
            ? 'Monitor resume storage, workspace records, and active AI usage.'
            : 'Monitor uploaded resume storage, file formats, and workspace records.'
        }
        actions={
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadUsageData(true)}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-brand-600 hover:bg-slate-50 disabled:opacity-60 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        }
      />

      {/* Standalone 4-Column Storage & Footprint Summary Card */}
      <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-100 text-xs">
          <div className="px-6 py-4 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">CV File Storage Used</div>
            <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
              {storage
                ? storage.measuredFileCount > 0 || storage.provider === 'local'
                  ? formatBytes(storage.measuredBytes)
                  : `${storage.totalFiles} Objects`
                : '—'}
              {storageLimitBytes && (
                <span className="text-xs font-semibold text-slate-400">
                  {' '}
                  / {formatBytes(storageLimitBytes)}
                </span>
              )}
            </div>
            {storageUsedPct !== null ? (
              <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                <div
                  className={`h-full rounded-full ${storageUsedPct >= 90 ? 'bg-amber-500' : 'bg-brand-600'
                    }`}
                  style={{ width: `${storageUsedPct}%` }}
                />
              </div>
            ) : (
              <div className="text-[11px] text-slate-500">
                Uploaded candidate CV &amp; resume documents
              </div>
            )}
          </div>

          <div className="px-6 py-4 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Stored CV Documents</div>
            <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
              {storage ? storage.totalFiles.toLocaleString() : '0'}
            </div>
            <div className="text-[11px] text-slate-500">
              {storage
                ? `${cvCoveragePct}% of ${storage.totalCandidates} consultants have CVs`
                : 'No CV files indexed'}
            </div>
          </div>

          <div className="px-6 py-4 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Total CRM Records</div>
            <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
              {totalDbRecords.toLocaleString()}
            </div>
            <div className="text-[11px] text-slate-500">
              {storage
                ? `${storage.recordCounts.requirements} Reqs · ${storage.recordCounts.submissions} Subs`
                : 'Database entities'}
            </div>
          </div>

          <div className="px-6 py-4 space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Accounts &amp; Dispatch Logs</div>
            <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
              {storage
                ? `${storage.recordCounts.clients} ${storage.recordCounts.clients === 1 ? 'Client' : 'Clients'
                } · ${storage.recordCounts.vendors} ${storage.recordCounts.vendors === 1 ? 'Vendor' : 'Vendors'
                }`
                : '0 Clients · 0 Vendors'}
            </div>
            <div className="text-[11px] text-slate-500">
              {storage
                ? `${storage.recordCounts.placements} ${storage.recordCounts.placements === 1 ? 'Placement' : 'Placements'
                } · ${storage.recordCounts.emailLogs} ${storage.recordCounts.emailLogs === 1 ? 'Email' : 'Emails'
                }`
                : 'Directory & notifications'}
            </div>
          </div>
        </div>
      </div>

      {/* Storage Breakdown Grid: CRM Record Distribution (left) + By File Format (right) */}
      {storage && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Database Record Footprint */}
          <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
            <div className="px-6 py-3.5 border-b border-slate-100 bg-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-brand-600" />
                <h2 className="font-semibold text-slate-900">Workspace Record Distribution</h2>
              </div>
              <span className="text-[11px] text-slate-400">
                {totalDbRecords.toLocaleString()} rows
              </span>
            </div>
            <dl className="divide-y divide-slate-100">
              {(
                [
                  ['Consultants Directory', storage.recordCounts.candidates],
                  ['Job Requirements', storage.recordCounts.requirements],
                  ['Candidate Submissions', storage.recordCounts.submissions],
                  ['Billable Placements', storage.recordCounts.placements],
                  ['Client Accounts', storage.recordCounts.clients],
                  ['Staffing Vendors', storage.recordCounts.vendors],
                  ['Outbound Email Logs', storage.recordCounts.emailLogs],
                ] as const
              ).map(([label, count]) => (
                <div key={label} className="px-6 py-2.5 flex items-center justify-between">
                  <dt className="text-slate-600 font-medium">{label}</dt>
                  <dd className="font-mono font-bold text-slate-900 tabular-nums">
                    {count.toLocaleString()}
                  </dd>
                </div>
              ))}
            </dl>
          </div>

          {/* Format Breakdown */}
          <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
            <div className="px-6 py-3.5 border-b border-slate-100 bg-white flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FileText className="w-3.5 h-3.5 text-brand-600" />
                <h2 className="font-semibold text-slate-900">Storage by File Format</h2>
              </div>
              <span className="text-[11px] text-slate-400">
                {storage.byFormat.length} {storage.byFormat.length === 1 ? 'format' : 'formats'}
              </span>
            </div>

            {storage.byFormat.length === 0 ? (
              <div className="py-12 text-center text-slate-400">
                No uploaded CV files stored yet.
              </div>
            ) : (
              <div className="p-6 space-y-3.5">
                {storage.byFormat.map((bucket) => {
                  const pct =
                    storage.measuredBytes > 0
                      ? Math.max(4, Math.round((bucket.bytes / storage.measuredBytes) * 100))
                      : storage.totalFiles > 0
                        ? Math.round((bucket.count / storage.totalFiles) * 100)
                        : 0;
                  return (
                    <div key={bucket.format} className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700">
                            {bucket.format}
                          </span>
                          <span className="text-slate-600 font-medium">
                            {bucket.count} {bucket.count === 1 ? 'file' : 'files'}
                          </span>
                        </div>
                        <span className="font-mono font-semibold text-slate-900 tabular-nums">
                          {bucket.bytes > 0 ? formatBytes(bucket.bytes) : `${pct}%`}
                        </span>
                      </div>
                      <div className="w-full h-1.5 rounded-full bg-slate-100 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-brand-600"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Stored CV Files List */}
      {storage && storage.recentFiles.length > 0 && (
        <div className={`${STAFFING_GRID_FRAME_CLASS} text-xs`}>
          <div className="px-5 py-3 border-b border-slate-200/80 bg-white flex items-center justify-between">
            <h2 className="font-semibold text-slate-900">
              Stored CV Files ({storage.totalFiles})
            </h2>
            <span className="text-[11px] text-slate-400">Most recently updated candidate CVs</span>
          </div>
          <div className="overflow-x-auto">
            <table className={STAFFING_GRID_TABLE_CLASS}>
              <thead className={STAFFING_GRID_THEAD_CLASS}>
                <tr>
                  <GridColumnHeader
                    icon={<User className="w-3 h-3" />}
                    label="Consultant"
                    className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                  />
                  <GridColumnHeader
                    icon={<FileText className="w-3 h-3" />}
                    label="Document File"
                  />
                  <GridColumnHeader
                    icon={<FileType className="w-3 h-3" />}
                    label="Format"
                  />
                  <GridColumnHeader
                    icon={<Calendar className="w-3 h-3" />}
                    label="Updated"
                  />
                  <GridColumnHeader
                    icon={<HardDrive className="w-3 h-3" />}
                    label="Size"
                    align="right"
                  />
                </tr>
              </thead>
              <tbody className="text-slate-700">
                {filesPg.pagedItems.map((file) => (
                  <tr key={file.candidateId} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                    <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} font-semibold text-slate-900 whitespace-nowrap`}>
                      {file.fullName}
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-600 max-w-xs truncate`}>{file.fileName}</td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                      <span className="text-[11px] font-mono font-bold px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700">
                        {file.format}
                      </span>
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-500 whitespace-nowrap`}>
                      {file.updatedAt ? new Date(file.updatedAt).toLocaleDateString() : '—'}
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} text-right font-mono font-semibold text-slate-800 whitespace-nowrap tabular-nums`}>
                      {formatBytes(file.bytes)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={filesPg.page}
            limit={filesPg.limit}
            total={filesPg.total}
            onPageChange={filesPg.setPage}
            onLimitChange={filesPg.setLimit}
            itemLabel="files"
            pageSizeOptions={[10, 20, 50]}
          />
        </div>
      )}

      {/* Workspace Plan Limits, Seats & Billing Lifecycle */}
      {aiUsage?.limits && (
        <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
          <div className="px-6 py-3.5 border-b border-slate-100 bg-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-brand-50 text-brand-600 border border-brand-100">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Workspace Plan, Seat Allocation &amp; Resource Limits
                </h2>
                <p className="text-[11px] text-slate-500">
                  Live seat, candidate, resume storage, and automation usage against your active tier limits.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge
                label={`Tier: ${aiUsage.limits.planName}`}
                tone="brand"
                size="xs"
              />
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
              {paymentConfig && paymentConfig.provider !== 'none' && paymentConfig.paymentEnvironment === 'sandbox' && (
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
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Candidate Profiles
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.limits.usage.candidates.toLocaleString()}
                  {aiUsage.limits.maxCandidates !== null && (
                    <span className="text-xs font-semibold text-slate-400">
                      {' '}
                      / {aiUsage.limits.maxCandidates.toLocaleString()}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500">
                  {aiUsage.limits.maxCandidates === null
                    ? 'Unlimited candidate roster'
                    : `${Math.max(0, aiUsage.limits.maxCandidates - aiUsage.limits.usage.candidates).toLocaleString()} profiles remaining`}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Resumes &amp; Plan Storage
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.limits.usage.cvFiles.toLocaleString()}
                  {aiUsage.limits.maxCvFiles !== null && (
                    <span className="text-xs font-semibold text-slate-400">
                      {' '}
                      / {aiUsage.limits.maxCvFiles.toLocaleString()} CVs
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {aiUsage.limits.usage.storageMb} MB used
                  {aiUsage.limits.maxStorageMb !== null
                    ? ` of ${
                        aiUsage.limits.maxStorageMb >= 1024
                          ? `${Math.round(aiUsage.limits.maxStorageMb / 1024)} GB`
                          : `${aiUsage.limits.maxStorageMb} MB`
                      } plan cap`
                    : ' · Unlimited storage'}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Jobs, Rules &amp; Fields
                </div>
                <div className="text-xs font-semibold text-slate-800 space-y-1 pt-0.5">
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-normal">Open Jobs:</span>
                    <span className="font-mono tabular-nums">
                      {aiUsage.limits.usage.activeRequirements}
                      {aiUsage.limits.maxActiveRequirements !== null
                        ? ` / ${aiUsage.limits.maxActiveRequirements}`
                        : ' / ∞'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-normal">Automation Rules:</span>
                    <span className="font-mono tabular-nums">
                      {aiUsage.limits.usage.automationRules}
                      {aiUsage.limits.maxAutomationRules !== null
                        ? ` / ${aiUsage.limits.maxAutomationRules}`
                        : ' / ∞'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-500 font-normal">Custom Fields:</span>
                    <span className="font-mono tabular-nums">
                      {aiUsage.limits.usage.customFields}
                      {aiUsage.limits.maxCustomFields !== null
                        ? ` / ${aiUsage.limits.maxCustomFields}`
                        : ' / ∞'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SquadAI Plan, Add-on Credits & Usage History */}
      {aiUsage && aiUsage.aiDisabledByPlan && (
        <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
          <div className="px-6 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <AiMark size="sm" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">SquadAI Plan &amp; Credits</h2>
                <p className="text-[11px] text-slate-500">
                  Workspace subscription plan and monthly AI credit allowance.
                </p>
              </div>
            </div>
            <StatusBadge
              label={`Plan: ${aiUsage.plan?.name || aiUsage.planTier}`}
              tone="slate"
              size="xs"
            />
          </div>
          <div className="p-5 text-[11px] text-slate-600 bg-slate-50/60">
            SquadAI actions are disabled on your current workspace plan. Upgrade your plan or contact your platform administrator to enable AI credits.
          </div>
        </div>
      )}

      {isAiActive && aiUsage && (
        <div className="bg-white rounded-xl border border-slate-200/90 card-shadow overflow-hidden text-xs">
          <div className="px-6 py-3.5 border-b border-slate-100 bg-white flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <AiMark size="sm" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  SquadAI Plan, Credits &amp; Usage History
                </h2>
                <p className="text-[11px] text-slate-500">
                  Subscription plan allowance, non-expiring purchased AI credits, per-feature consumption, and activity history (1 credit per AI action).
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge
                label={`Plan: ${aiUsage.plan?.name || aiUsage.planTier}`}
                tone="slate"
                size="xs"
              />
              {aiUsage.plan?.isCustom && (
                <StatusBadge label="Custom Plan" tone="brand" size="xs" />
              )}
              <StatusBadge
                label={
                  aiUsage.quotaExceeded
                    ? 'Credits Exhausted'
                    : aiUsage.usingByoKey
                      ? 'Active · BYO Key'
                      : aiUsage.planCreditsRemaining === 0 && aiUsage.purchasedCreditsRemaining > 0
                        ? 'Using Add-on Credits'
                        : 'Active'
                }
                tone={aiUsage.quotaExceeded ? 'amber' : 'emerald'}
                size="xs"
              />
            </div>
          </div>

          <div className="p-6 space-y-5">
            {aiUsage.quotaReason && (
              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] font-medium">
                {aiUsage.quotaReason}
              </div>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              <div className="p-5 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  {aiUsage.plan?.code === 'free' ? 'Trial Credits Used' : 'Monthly Plan Credits Used'}
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.creditLimit > 0
                    ? aiUsage.planCreditsUsed.toLocaleString()
                    : aiUsage.creditsUsed.toLocaleString()}
                  {aiUsage.creditLimit > 0 && (
                    <span className="text-xs font-semibold text-slate-400">
                      {' '}
                      / {aiUsage.creditLimit.toLocaleString()}
                    </span>
                  )}
                </div>
                {aiUsage.creditLimit > 0 ? (
                  <div className="space-y-1">
                    <div className="w-full h-1.5 rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          aiUsage.planCreditsRemaining === 0 && aiUsage.purchasedCreditsRemaining === 0
                            ? 'bg-amber-500'
                            : 'bg-brand-600'
                        }`}
                        style={{
                          width: `${Math.min(
                            100,
                            Math.round((aiUsage.planCreditsUsed / aiUsage.creditLimit) * 100)
                          )}%`,
                        }}
                      />
                    </div>
                    <div className="text-[11px] text-slate-500 tabular-nums">
                      {Math.min(
                        100,
                        Math.round((aiUsage.planCreditsUsed / aiUsage.creditLimit) * 100)
                      )}
                      % of {aiUsage.plan?.name || 'plan'} quota
                      {aiUsage.creditsUsed > aiUsage.planCreditsUsed && (
                        <span> · {aiUsage.creditsUsed.toLocaleString()} total actions/mo</span>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500">
                    {aiUsage.usingByoKey
                      ? 'Unlimited on your BYO key'
                      : `Unlimited on ${aiUsage.plan?.name || 'current'} plan`}
                  </div>
                )}
              </div>

              <div className="p-5 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <span>Add-on Credits Wallet</span>
                  <Wallet className="w-3.5 h-3.5 text-slate-400" />
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.purchasedCreditsRemaining.toLocaleString()}
                </div>
                <div className="text-[11px] text-slate-500 tabular-nums">
                  {aiUsage.purchasedCreditsTotal.toLocaleString()} purchased total &bull; Never resets
                  {aiUsage.purchasedCreditsUsedThisMonth > 0 && (
                    <span> &bull; {aiUsage.purchasedCreditsUsedThisMonth} used this mo</span>
                  )}
                </div>
              </div>

              <div className="p-5 rounded-xl bg-slate-50/60 border border-slate-200/90 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Total Credits Remaining
                </div>
                <div className="text-lg font-bold font-mono text-slate-900 tabular-nums">
                  {aiUsage.totalCreditsRemaining !== null
                    ? aiUsage.totalCreditsRemaining.toLocaleString()
                    : 'Unlimited'}
                </div>
                <div className="text-[11px] text-slate-500">
                  {aiUsage.planCreditsRemaining !== null && (
                    <span className="tabular-nums">
                      {aiUsage.plan?.code === 'free' ? 'Trial' : 'Plan'}:{' '}
                      {aiUsage.planCreditsRemaining.toLocaleString()} + Add-on:{' '}
                      {aiUsage.purchasedCreditsRemaining.toLocaleString()}
                      {aiUsage.plan?.code !== 'free' ? ' • ' : ''}
                    </span>
                  )}
                  {aiUsage.plan?.code !== 'free' && (
                    <>
                      Resets{' '}
                      {new Date(aiUsage.resetsAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                        timeZone: 'UTC',
                      })}{' '}
                      (UTC)
                    </>
                  )}
                </div>
              </div>

              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1.5">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Credits by Feature
                </div>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {Object.entries(aiUsage.byFeature).map(([feature, stats]) => (
                    <span
                      key={feature}
                      className={`px-2 py-0.5 rounded text-[11px] border ${
                        stats.credits > 0
                          ? 'bg-white border-slate-200 text-slate-800 font-semibold'
                          : 'bg-slate-100/70 border-slate-200/60 text-slate-400 font-medium'
                      }`}
                    >
                      {AI_FEATURE_LABELS[feature] || feature}: {stats.credits}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {aiUsage.availablePlans && aiUsage.availablePlans.length > 0 && (
              <div className="rounded-xl border border-slate-200/80 bg-slate-50/40 p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
                    <Tag className="w-3.5 h-3.5 text-brand-600" />
                    <span>SquadPipe Plans &amp; Add-On AI Credit Top-Ups</span>
                  </div>
                  <div className="inline-flex items-center rounded-lg bg-slate-200/70 p-0.5 text-[11px] font-semibold">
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
                            {p.isCustom ? (
                              <span className="text-base font-bold text-slate-900">
                                From $699/mo
                              </span>
                            ) : (
                              <>
                                <span className="text-lg font-extrabold font-mono text-slate-900 tabular-nums">
                                  ${monthlyUsd.toLocaleString()}
                                </span>
                                <span className="text-[11px] text-slate-500">
                                  {p.code === 'free' ? ' · 14 days' : '/mo'}
                                </span>
                              </>
                            )}
                          </div>
                          {billingInterval === 'annual' && isPaidTier && p.priceAnnualCents ? (
                            <div className="text-[10px] font-medium text-emerald-700">
                              Billed ${(p.priceAnnualCents / 100).toLocaleString()}/year (2 months free)
                            </div>
                          ) : null}

                          <div className="text-[11px] font-semibold text-slate-800 pt-1 border-t border-slate-100">
                            {isCurrent && aiUsage.plan?.isCustom
                              ? aiUsage.creditLimit > 0
                                ? `${aiUsage.creditLimit.toLocaleString()} credits/mo`
                                : 'Unlimited AI credits'
                              : p.monthlyAiCredits > 0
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

            {aiUsage.purchaseHistory && aiUsage.purchaseHistory.length > 0 && (
              <div className={STAFFING_GRID_FRAME_CLASS}>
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

            <div className={STAFFING_GRID_FRAME_CLASS}>
              <div className="px-4 py-2.5 bg-white border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
                <div className="flex items-center gap-2">
                  <Coins className="w-3.5 h-3.5 text-brand-600" />
                  <span>AI Credits Usage History</span>
                </div>
                <span className="text-slate-400 font-normal">
                  Showing {aiUsage.creditHistory.length} recent{' '}
                  {aiUsage.creditHistory.length === 1 ? 'action' : 'actions'} this billing month
                </span>
              </div>
              {historyPg.total === 0 ? (
                <div className="px-4 py-6 text-center text-[11px] text-slate-500">
                  No AI credits have been used yet in the current billing cycle.
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className={STAFFING_GRID_TABLE_CLASS}>
                      <thead className={STAFFING_GRID_THEAD_CLASS}>
                        <tr>
                          <GridColumnHeader
                            icon={<Coins className="w-3 h-3" />}
                            label="Feature"
                            className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                          />
                          <GridColumnHeader
                            icon={<User className="w-3 h-3" />}
                            label="Triggered By"
                          />
                          <GridColumnHeader
                            icon={<Wallet className="w-3 h-3" />}
                            label="Credit Pool"
                          />
                          <GridColumnHeader
                            icon={<Hash className="w-3 h-3" />}
                            label="Credits"
                            align="right"
                          />
                          <GridColumnHeader
                            icon={<Clock className="w-3 h-3" />}
                            label="Response Time"
                            align="right"
                          />
                          <GridColumnHeader
                            icon={<Calendar className="w-3 h-3" />}
                            label="Timestamp"
                            align="right"
                          />
                        </tr>
                      </thead>
                      <tbody className="text-slate-700">
                        {historyPg.pagedItems.map((entry) => {
                          const srcMeta =
                            CREDIT_SOURCE_META[entry.creditSource || 'plan'] ||
                            CREDIT_SOURCE_META.plan;
                          return (
                            <tr key={entry.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                              <td
                                className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} whitespace-nowrap`}
                              >
                                <span className="inline-flex items-center px-2 py-0.5 rounded bg-brand-50 border border-brand-100 text-brand-700 font-semibold text-[11px]">
                                  {AI_FEATURE_LABELS[entry.feature] || entry.feature}
                                </span>
                              </td>
                              <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                                <span className="font-medium text-slate-800">{entry.userName}</span>
                                {entry.userEmail && (
                                  <span className="ml-1.5 text-[11px] text-slate-400">
                                    ({entry.userEmail})
                                  </span>
                                )}
                              </td>
                              <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                                <span
                                  className={`inline-flex items-center px-2 py-0.5 rounded border font-semibold text-[11px] ${srcMeta.badgeClass}`}
                                >
                                  {srcMeta.label}
                                </span>
                              </td>
                              <td
                                className={`${STAFFING_GRID_CELL_CLASS} text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap`}
                              >
                                {entry.creditsUsed}{' '}
                                {entry.creditsUsed === 1 ? 'credit' : 'credits'}
                              </td>
                              <td
                                className={`${STAFFING_GRID_CELL_CLASS} text-right text-slate-500 tabular-nums whitespace-nowrap`}
                              >
                                {entry.latencyMs > 0 ? `${entry.latencyMs} ms` : '—'}
                              </td>
                              <td
                                className={`${STAFFING_GRID_CELL_CLASS} text-right text-slate-500 tabular-nums whitespace-nowrap`}
                              >
                                {new Date(entry.createdAt).toLocaleString()}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <TablePagination
                    page={historyPg.page}
                    limit={historyPg.limit}
                    total={historyPg.total}
                    onPageChange={historyPg.setPage}
                    onLimitChange={historyPg.setLimit}
                    itemLabel="credit entries"
                    pageSizeOptions={[10, 25, 50]}
                  />
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
