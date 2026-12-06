import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  Coins,
  CreditCard,
  FileText,
  HardDrive,
  Hash,
  Loader2,
  RefreshCw,
  User,
} from 'lucide-react';
import { AiMark } from '../../components/shared/AiBrand';
import { PageHeader } from '../../components/shared/PageHeader';
import { SegmentedControl } from '../../components/shared/SegmentedControl';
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
import { StatusBadge } from '../../components/shared/StatusBadge';
import { TablePagination } from '../../components/shared/TablePagination';
import { apiClient } from '../../config/api.config';
import { useClientPagination } from '../../utils/usePagination';
import {
  AI_FEATURE_LABELS,
  CREDIT_SOURCE_META,
  formatBytes,
  type AiUsageSummaryResponse,
  type StorageUsageSummaryResponse,
} from './billingTypes';

interface UsageViewProps {
  showToast: (title: string, message: string, icon?: string) => void;
  onOpenBilling?: () => void;
}

type DetailTab = 'ai' | 'files';

export const UsageView: React.FC<UsageViewProps> = ({ showToast, onOpenBilling }) => {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [storage, setStorage] = useState<StorageUsageSummaryResponse | null>(null);
  const [aiUsage, setAiUsage] = useState<AiUsageSummaryResponse | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('ai');

  const loadUsageData = async (manualRefresh = false) => {
    if (manualRefresh) setRefreshing(true);
    try {
      const [storageRes, aiRes] = await Promise.allSettled([
        apiClient.get('/settings/storage-usage'),
        apiClient.get('/settings/ai-usage'),
      ]);

      if (storageRes.status === 'fulfilled' && storageRes.value.data?.data) {
        setStorage(storageRes.value.data.data);
      }
      if (aiRes.status === 'fulfilled' && aiRes.value.data?.data) {
        setAiUsage(aiRes.value.data.data as AiUsageSummaryResponse);
        window.dispatchEvent(new Event('squadpipe:billing-updated'));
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
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const ptxn = params.get('_ptxn');
      if (ptxn) {
        window.location.replace(`/checkout?txn=${encodeURIComponent(ptxn)}`);
        return;
      }
      const checkoutStatus = params.get('checkout');
      const txn = params.get('txn');
      if (checkoutStatus || txn) {
        const nextParams = new URLSearchParams();
        if (checkoutStatus) nextParams.set('checkout', checkoutStatus);
        if (txn) nextParams.set('txn', txn);
        window.location.replace(`/billing?${nextParams.toString()}`);
        return;
      }
    }
    void loadUsageData(false);
  }, []);

  const isAiDisabled = Boolean(aiUsage?.aiDisabledByPlan);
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
      <div className="max-w-7xl mx-auto py-16 text-center text-xs text-[#7c817f] flex items-center justify-center gap-2">
        <Loader2 className="w-4 h-4 animate-spin text-[#0f5c56]" />
        <span>Loading workspace storage and usage metrics...</span>
      </div>
    );
  }

  const limits = aiUsage?.limits;
  const storageLimitBytes =
    storage?.storageLimitMb && storage.storageLimitMb > 0
      ? storage.storageLimitMb * 1024 * 1024
      : null;
  const storageUsedPct =
    storageLimitBytes && storage
      ? Math.min(100, Math.round((storage.measuredBytes / storageLimitBytes) * 100))
      : null;
  const cvCoveragePct =
    storage && storage.totalCandidates > 0
      ? Math.round((storage.candidatesWithCv / storage.totalCandidates) * 100)
      : 0;

  const candidateCount = limits?.usage.candidates ?? storage?.totalCandidates ?? 0;
  const maxCandidates = limits?.maxCandidates ?? null;
  const candidateUsedPct =
    maxCandidates && maxCandidates > 0
      ? Math.min(100, Math.round((candidateCount / maxCandidates) * 100))
      : null;
  const activeRequirementsCount =
    limits?.usage.activeRequirements ?? storage?.recordCounts.requirements ?? 0;
  const maxActiveRequirements = limits?.maxActiveRequirements ?? null;
  const placementsCount = storage?.recordCounts.placements ?? 0;

  const aiPlanUsedPct =
    aiUsage && aiUsage.creditLimit > 0
      ? Math.min(100, Math.round((aiUsage.planCreditsUsed / aiUsage.creditLimit) * 100))
      : null;

  const activeFeatureEntries = aiUsage
    ? Object.entries(aiUsage.byFeature)
        .filter(([, stats]) => stats.credits > 0 || stats.actions > 0)
        .sort((a, b) => b[1].credits - a[1].credits || b[1].actions - a[1].actions)
    : [];
  const totalFeatureCredits = activeFeatureEntries.reduce((sum, [, s]) => sum + s.credits, 0);

  const effectiveTab: DetailTab = isAiDisabled ? 'files' : detailTab;

  const aiResetLabel =
    aiUsage && aiUsage.plan?.code !== 'free' && !aiUsage.plan?.aiCreditsOneTime
      ? `Resets ${new Date(aiUsage.resetsAt).toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          timeZone: 'UTC',
        })}`
      : 'One-time trial allowance';

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <PageHeader
        title="Usage & Storage"
        subtitle="Monitor workspace quotas, CV storage, and AI credit consumption."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {onOpenBilling && (
              <button
                type="button"
                onClick={onOpenBilling}
                className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white text-[#0e100f] hover:bg-[#f5f4f0] inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5 text-[#0f5c56]" />
                <span>Billing &amp; Plans</span>
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadUsageData(true)}
              className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white text-[#0e100f] hover:bg-[#f5f4f0] disabled:opacity-60 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#555958] ${refreshing ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
            </button>
          </div>
        }
      />

      {aiUsage?.quotaExceeded && aiUsage.quotaReason && (
        <div className="px-4 py-3 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-medium">
            <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
            <span>{aiUsage.quotaReason}</span>
          </div>
          {onOpenBilling && (
            <button
              type="button"
              onClick={onOpenBilling}
              className="px-3.5 py-1.5 rounded-full bg-[#0f5c56] text-white font-semibold text-[11px] hover:bg-[#0b4641] transition-colors cursor-pointer shrink-0"
            >
              Go to Billing &amp; Plans
            </button>
          )}
        </div>
      )}

      {/* Unified 3-Column Quota Overview */}
      <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden">
        <div className="grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[#eeede7] text-xs">
          {/* CV Storage */}
          <div className="p-5 sm:p-6 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                CV Storage
              </span>
              {storageUsedPct !== null && (
                <span className="text-[11px] font-mono font-semibold text-[#555958] tabular-nums">
                  {storageUsedPct}%
                </span>
              )}
            </div>
            <div className="text-xl font-bold font-mono text-[#0e100f] tabular-nums">
              {storage
                ? storage.measuredFileCount > 0 || storage.provider === 'local'
                  ? formatBytes(storage.measuredBytes)
                  : `${storage.totalFiles} Files`
                : '—'}
              {storageLimitBytes && (
                <span className="text-xs font-semibold text-[#7c817f]">
                  {' '}
                  / {formatBytes(storageLimitBytes)}
                </span>
              )}
            </div>
            {storageUsedPct !== null && (
              <div className="w-full h-1.5 rounded-full bg-[#eeede7] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    storageUsedPct >= 90 ? 'bg-amber-500' : 'bg-[#0f5c56]'
                  }`}
                  style={{ width: `${storageUsedPct}%` }}
                />
              </div>
            )}
            <div className="text-[11px] text-[#555958]">
              {storage
                ? `${storage.totalFiles.toLocaleString()} ${
                    storage.totalFiles === 1 ? 'resume' : 'resumes'
                  } · ${cvCoveragePct}% of consultants covered`
                : 'No CV files indexed'}
            </div>
          </div>

          {/* Consultants & Pipeline Quota */}
          <div className="p-5 sm:p-6 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                Consultants
              </span>
              {candidateUsedPct !== null && (
                <span className="text-[11px] font-mono font-semibold text-[#555958] tabular-nums">
                  {candidateUsedPct}%
                </span>
              )}
            </div>
            <div className="text-xl font-bold font-mono text-[#0e100f] tabular-nums">
              {candidateCount.toLocaleString()}
              {maxCandidates !== null && (
                <span className="text-xs font-semibold text-[#7c817f]">
                  {' '}
                  / {maxCandidates.toLocaleString()}
                </span>
              )}
            </div>
            {candidateUsedPct !== null && (
              <div className="w-full h-1.5 rounded-full bg-[#eeede7] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    candidateUsedPct >= 90 ? 'bg-amber-500' : 'bg-[#0f5c56]'
                  }`}
                  style={{ width: `${candidateUsedPct}%` }}
                />
              </div>
            )}
            <div className="text-[11px] text-[#555958] tabular-nums">
              {activeRequirementsCount.toLocaleString()}
              {maxActiveRequirements !== null ? ` / ${maxActiveRequirements.toLocaleString()}` : ''}{' '}
              open {activeRequirementsCount === 1 && maxActiveRequirements === null ? 'req' : 'reqs'} ·{' '}
              {placementsCount.toLocaleString()}{' '}
              {placementsCount === 1 ? 'placement' : 'placements'}
            </div>
          </div>

          {/* SquadAI Credits */}
          <div className="p-5 sm:p-6 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                <AiMark size="sm" />
                <span>SquadAI Credits</span>
              </span>
              {aiUsage && (
                <StatusBadge
                  label={
                    aiUsage.aiDisabledByPlan
                      ? 'Unavailable'
                      : aiUsage.quotaExceeded
                        ? 'Exhausted'
                        : aiUsage.usingByoKey
                          ? 'BYO Key'
                          : 'Active'
                  }
                  tone={
                    aiUsage.aiDisabledByPlan
                      ? 'slate'
                      : aiUsage.quotaExceeded
                        ? 'amber'
                        : aiUsage.usingByoKey
                          ? 'brand'
                          : 'emerald'
                  }
                  size="xs"
                />
              )}
            </div>

            {!aiUsage || aiUsage.aiDisabledByPlan ? (
              <>
                <div className="text-xl font-bold font-mono text-[#7c817f]">Disabled</div>
                <div className="text-[11px] text-[#555958]">
                  AI features are not included in your current plan.
                </div>
              </>
            ) : aiUsage.creditLimit <= 0 || aiUsage.usingByoKey ? (
              <>
                <div className="text-xl font-bold font-mono text-[#0e100f] tabular-nums">
                  {aiUsage.creditsUsed.toLocaleString()}{' '}
                  <span className="text-xs font-sans font-semibold text-[#7c817f]">used</span>
                </div>
                <div className="text-[11px] text-[#555958]">
                  {aiUsage.usingByoKey
                    ? 'Unlimited actions via BYO API key'
                    : 'Unlimited monthly workspace allowance'}
                </div>
              </>
            ) : (
              <>
                <div className="text-xl font-bold font-mono text-[#0e100f] tabular-nums">
                  {(aiUsage.totalCreditsRemaining ?? 0).toLocaleString()}{' '}
                  <span className="text-xs font-sans font-semibold text-[#7c817f]">left</span>
                </div>
                {aiPlanUsedPct !== null && (
                  <div className="w-full h-1.5 rounded-full bg-[#eeede7] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        (aiUsage.totalCreditsRemaining ?? 0) === 0 || aiPlanUsedPct >= 90
                          ? 'bg-amber-500'
                          : 'bg-[#0f5c56]'
                      }`}
                      style={{ width: `${aiPlanUsedPct}%` }}
                    />
                  </div>
                )}
                <div className="text-[11px] text-[#555958] tabular-nums">
                  {aiUsage.planCreditsUsed.toLocaleString()} / {aiUsage.creditLimit.toLocaleString()}{' '}
                  used
                  {aiUsage.purchasedCreditsRemaining > 0
                    ? ` · +${aiUsage.purchasedCreditsRemaining.toLocaleString()} add-on`
                    : ` · ${aiResetLabel}`}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Symmetrical 2-Column Breakdown Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
        {/* Left: Storage by Format */}
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#eeede7] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <FileText className="w-3.5 h-3.5 text-[#0f5c56]" />
              <h2 className="font-semibold text-[#0e100f]">Storage by File Format</h2>
            </div>
            <span className="text-[11px] text-[#7c817f] tabular-nums">
              {storage ? `${storage.totalFiles.toLocaleString()} files` : '0 files'}
            </span>
          </div>

          {!storage || storage.byFormat.length === 0 ? (
            <div className="py-10 px-5 text-center text-[#7c817f] flex-1 flex items-center justify-center">
              No uploaded CV files stored yet.
            </div>
          ) : (
            <div className="p-5 space-y-3.5">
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
                        <span className="text-[11px] font-mono font-semibold px-2.5 py-0.5 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f]">
                          {bucket.format}
                        </span>
                        <span className="text-[#555958]">
                          {bucket.count} {bucket.count === 1 ? 'file' : 'files'}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-[#0e100f] tabular-nums">
                        {bucket.bytes > 0 ? formatBytes(bucket.bytes) : `${pct}%`}
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#eeede7] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0f5c56]"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: AI Credits by Feature */}
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs flex flex-col">
          <div className="px-5 py-3.5 border-b border-[#eeede7] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Coins className="w-3.5 h-3.5 text-[#0f5c56]" />
              <h2 className="font-semibold text-[#0e100f]">AI Usage by Feature</h2>
            </div>
            {isAiActive && aiUsage && (
              <span className="text-[11px] text-[#7c817f] tabular-nums">
                {aiUsage.creditsUsed.toLocaleString()} credits this cycle
              </span>
            )}
          </div>

          {!isAiActive ? (
            <div className="py-10 px-5 text-center text-[#7c817f] flex-1 flex items-center justify-center">
              {isAiDisabled
                ? 'SquadAI is not available on your current plan.'
                : 'AI usage tracking is not configured yet.'}
            </div>
          ) : activeFeatureEntries.length === 0 ? (
            <div className="py-10 px-5 text-center text-[#7c817f] flex-1 flex items-center justify-center">
              No AI credits used in the current cycle.
            </div>
          ) : (
            <div className="p-5 space-y-3.5">
              {activeFeatureEntries.map(([feature, stats]) => {
                const pct =
                  totalFeatureCredits > 0
                    ? Math.max(4, Math.round((stats.credits / totalFeatureCredits) * 100))
                    : 0;
                return (
                  <div key={feature} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-[#0e100f]">
                          {AI_FEATURE_LABELS[feature] || feature}
                        </span>
                        <span className="text-[11px] text-[#7c817f] tabular-nums">
                          {stats.actions} {stats.actions === 1 ? 'run' : 'runs'}
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-[#0e100f] tabular-nums">
                        {stats.credits.toLocaleString()} cr
                      </span>
                    </div>
                    <div className="w-full h-1.5 rounded-full bg-[#eeede7] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0f5c56]"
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

      {/* Unified Tabbed Details Grid */}
      <div className={`${STAFFING_GRID_FRAME_CLASS} text-xs`}>
        <div className="px-5 py-3.5 border-b border-[#eeede7] bg-[#f5f4f0] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {effectiveTab === 'ai' ? (
              <Coins className="w-3.5 h-3.5 text-[#0f5c56]" />
            ) : (
              <FileText className="w-3.5 h-3.5 text-[#0f5c56]" />
            )}
            <h2 className="font-semibold text-[#0e100f]">
              {effectiveTab === 'ai' ? 'AI Credit Activity' : 'Stored CV Files'}
            </h2>
          </div>

          {!isAiDisabled && (
            <SegmentedControl<DetailTab>
              value={effectiveTab}
              onChange={setDetailTab}
              ariaLabel="Usage details view"
              options={[
                {
                  value: 'ai',
                  label: `AI Activity (${aiUsage?.creditHistory.length ?? 0})`,
                },
                {
                  value: 'files',
                  label: `Stored CV Files (${storage?.totalFiles ?? 0})`,
                },
              ]}
            />
          )}
        </div>

        {effectiveTab === 'ai' ? (
          historyPg.total === 0 ? (
            <div className="py-10 px-5 text-center text-[#7c817f]">
              No AI activity recorded in the current billing cycle.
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
                        icon={<Hash className="w-3 h-3" />}
                        label="Credits"
                        align="right"
                      />
                      <GridColumnHeader
                        icon={<Calendar className="w-3 h-3" />}
                        label="Date"
                        align="right"
                      />
                    </tr>
                  </thead>
                  <tbody className="text-[#555958]">
                    {historyPg.pagedItems.map((entry) => {
                      const showSourceTag =
                        entry.creditSource === 'purchased' || entry.creditSource === 'byo';
                      const srcMeta = showSourceTag
                        ? CREDIT_SOURCE_META[entry.creditSource!]
                        : null;
                      return (
                        <tr key={entry.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                          <td
                            className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} whitespace-nowrap`}
                          >
                            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[#0f5c56] font-semibold text-[11px]">
                              {AI_FEATURE_LABELS[entry.feature] || entry.feature}
                            </span>
                          </td>
                          <td className={`${STAFFING_GRID_CELL_CLASS} font-medium text-[#0e100f] whitespace-nowrap`}>
                            {entry.userName}
                          </td>
                          <td
                            className={`${STAFFING_GRID_CELL_CLASS} text-right font-mono font-semibold text-[#0e100f] tabular-nums whitespace-nowrap`}
                          >
                            {srcMeta && (
                              <span
                                className={`mr-2 inline-flex items-center px-2 py-0.5 rounded-full border font-sans font-semibold text-[10px] ${srcMeta.badgeClass}`}
                              >
                                {srcMeta.label}
                              </span>
                            )}
                            {entry.creditsUsed}{' '}
                            {entry.creditsUsed === 1 ? 'credit' : 'credits'}
                          </td>
                          <td
                            className={`${STAFFING_GRID_CELL_CLASS} text-right text-[#555958] tabular-nums whitespace-nowrap`}
                          >
                            {new Date(entry.createdAt).toLocaleString(undefined, {
                              month: 'short',
                              day: 'numeric',
                              hour: 'numeric',
                              minute: '2-digit',
                            })}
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
                itemLabel="entries"
                pageSizeOptions={[10, 25, 50]}
              />
            </>
          )
        ) : filesPg.total === 0 ? (
          <div className="py-10 px-5 text-center text-[#7c817f]">
            No CV documents stored yet.
          </div>
        ) : (
          <>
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
                      label="Document"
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
                <tbody className="text-[#555958]">
                  {filesPg.pagedItems.map((file) => (
                    <tr key={file.candidateId} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} font-semibold text-[#0e100f] whitespace-nowrap`}
                      >
                        {file.fullName}
                      </td>
                      <td className={`${STAFFING_GRID_CELL_CLASS} text-[#555958] max-w-md`}>
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[10px] font-mono font-semibold px-2 py-0.5 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] shrink-0">
                            {file.format}
                          </span>
                          <span className="truncate">{file.fileName}</span>
                        </div>
                      </td>
                      <td className={`${STAFFING_GRID_CELL_CLASS} text-[#555958] whitespace-nowrap`}>
                        {file.updatedAt ? new Date(file.updatedAt).toLocaleDateString() : '—'}
                      </td>
                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} text-right font-mono font-semibold text-[#0e100f] whitespace-nowrap tabular-nums`}
                      >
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
          </>
        )}
      </div>
    </section>
  );
};
