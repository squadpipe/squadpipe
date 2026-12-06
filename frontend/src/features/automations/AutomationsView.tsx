import React, { useState, useEffect } from 'react';
import {
  Activity,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Lock,
  Play,
  RefreshCw,
  Search,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { AutomationRule, AutomationAuditLog } from '../../types';
import { SortableTableHeader } from '../../components/shared/SortableTableHeader';
import {
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_FRAME_CLASS,
  STAFFING_GRID_ROW_STATIC_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_THEAD_CLASS,
  STAFFING_GRID_TH_CLASS,
} from '../../components/shared/StaffingGrid';
import { TablePagination } from '../../components/shared/TablePagination';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { PlanLimitBanner, PlanRestrictedView } from '../../components/shared/PlanRestrictedView';
import type { WorkspacePlanPolicy } from '../usage/billingTypes';
import { useDebounce } from '../../utils/useDebounce';
import { sortArrayByColumn, useTableSort } from '../../utils/tableSort';

interface AutomationsViewProps {
  rules: AutomationRule[];
  auditLogs: AutomationAuditLog[];
  tenantId?: string;
  canManageRules?: boolean;
  planPolicy?: WorkspacePlanPolicy | null;
  onUpgradePlan?: () => void;
  onBackToDashboard?: () => void;
  onTestTrigger?: (rule: AutomationRule) => void;
  onToggleRule?: (ruleId: string) => void;
  onRefreshAutomations?: () => void;
  showToast?: (title: string, message: string, icon?: string) => void;
}

interface ReminderPreset {
  key: string;
  title: string;
  description: string;
  backendCategory: string;
  triggerEvent: string;
  whenText: string;
  thresholdLabel: string;
  defaultThreshold: string;
  thresholdOptions: string[];
  thenSummary: string;
  Icon: React.FC<{ className?: string }>;
  iconBg: string;
}

const FRIENDLY_RULE_NAMES: Record<string, string> = {
  'Client Feedback Follow-Up': 'Client Feedback Reminder',
  'Stale Submission Follow-Up': 'Client Feedback Reminder',
  'Unsourced Job Order Sentinel': 'Jobs Without Applicants',
  'Unsourced Requirement Alert': 'Jobs Without Applicants',
  'Same-Day Interview Checklist': 'Interview Prep Reminder',
  'SOW Contract Expiry Sentinel': 'Contract Ending Soon',
  'Contract Expiry Alert': 'Contract Ending Soon',
  'Vendor COI & MSA Compliance Check': 'Vendor Agreement & Insurance',
  'Direct Candidate Submittal': 'Candidate Submitted',
  'Multi-Applicant Submittal': 'Candidates Submitted',
};

const formatFriendlyRuleName = (name?: string | null) => {
  const clean = String(name || '').trim();
  if (!clean) return 'Smart Reminder';
  return FRIENDLY_RULE_NAMES[clean] || clean;
};

const REMINDER_PRESETS: ReminderPreset[] = [
  {
    key: 'feedback',
    title: 'Client Feedback Reminder',
    description: 'Reminds you when a candidate was submitted and the client has not replied yet.',
    backendCategory: 'FEEDBACK',
    triggerEvent: 'FEEDBACK_DELAYED',
    whenText: 'Client has not replied after',
    thresholdLabel: 'Remind after:',
    defaultThreshold: '2 Days (48h)',
    thresholdOptions: ['24 Hours', '2 Days (48h)', '3 Days (72h)', '5 Days'],
    thenSummary: 'Add a follow-up reminder to your Action Center',
    Icon: Clock,
    iconBg: 'bg-amber-50 text-amber-600 border-amber-200',
  },
  {
    key: 'stale_req',
    title: 'Jobs Without Applicants',
    description: 'Alerts you when an open job requirement still has no candidates attached.',
    backendCategory: 'STALE_REQ',
    triggerEvent: 'STALE_REQ',
    whenText: 'Open job has no applicants for',
    thresholdLabel: 'Remind after:',
    defaultThreshold: '24 Hours',
    thresholdOptions: ['24 Hours', '2 Days (48h)', '3 Days (72h)'],
    thenSummary: 'Add a reminder to your Action Center',
    Icon: Bell,
    iconBg: 'bg-slate-100 text-slate-700 border-slate-200',
  },
  {
    key: 'interview',
    title: 'Interview Prep Reminder',
    description: 'Reminds you to prepare the candidate and collect feedback once moved to Interview.',
    backendCategory: 'INTERVIEW',
    triggerEvent: 'INTERVIEW_TODAY',
    whenText: 'Candidate reaches Interview stage',
    thresholdLabel: 'Remind:',
    defaultThreshold: 'Today',
    thresholdOptions: ['Immediate', 'Today'],
    thenSummary: 'Add an interview prep reminder to your Action Center',
    Icon: Calendar,
    iconBg: 'bg-brand-50 text-brand-700 border-brand-200',
  },
  {
    key: 'contract',
    title: 'Contract Ending Soon',
    description: 'Alerts you before a placement contract ends so you can plan an extension or renewal.',
    backendCategory: 'CONTRACT',
    triggerEvent: 'CONTRACT_ENDING',
    whenText: 'Active contract ends within',
    thresholdLabel: 'Remind within:',
    defaultThreshold: '30 Days to Expiry',
    thresholdOptions: ['14 Days', '30 Days to Expiry', '45 Days'],
    thenSummary: 'Add a renewal reminder to your Action Center',
    Icon: FileText,
    iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-200',
  },
  {
    key: 'compliance',
    title: 'Vendor Agreement & Insurance',
    description: 'Alerts you when a partner vendor has a pending agreement or expiring insurance.',
    backendCategory: 'COMPLIANCE',
    triggerEvent: 'VISA_EXPIRING',
    whenText: 'Partner vendor agreement is pending or insurance expires within',
    thresholdLabel: 'Remind within:',
    defaultThreshold: '30 Days',
    thresholdOptions: ['14 Days', '30 Days', '45 Days'],
    thenSummary: 'Add a follow-up reminder to your Action Center',
    Icon: ShieldCheck,
    iconBg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
];

export const AutomationsView: React.FC<AutomationsViewProps> = ({
  rules,
  auditLogs,
  canManageRules = true,
  planPolicy,
  onUpgradePlan,
  onBackToDashboard,
  onToggleRule,
  onRefreshAutomations,
  showToast = () => {},
}) => {
  const [activeRules, setActiveRules] = useState<any[]>(rules);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [isEvaluating, setIsEvaluating] = useState(false);

  // Paginated Activity Log state
  const [logSearch, setLogSearch] = useState('');
  const debouncedLogSearch = useDebounce(logSearch, 300);
  const [logsPage, setLogsPage] = useState(1);
  const [logsLimit, setLogsLimit] = useState(10);
  const logsSort = useTableSort<'createdAt' | 'ruleName' | 'target' | 'status'>();
  const [logRows, setLogRows] = useState<AutomationAuditLog[]>(auditLogs);
  const [totalLogs, setTotalLogs] = useState(auditLogs.length);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);
  const [logsRefreshKey, setLogsRefreshKey] = useState(0);

  useEffect(() => {
    setActiveRules(rules);
  }, [rules]);

  useEffect(() => {
    setLogsPage(1);
  }, [debouncedLogSearch, logsSort.sort.sortBy, logsSort.sort.sortDir]);

  useEffect(() => {
    let active = true;
    setIsLoadingLogs(true);
    apiClient
      .get('/automations/audit-logs', {
        params: {
          search: debouncedLogSearch.trim() || undefined,
          page: logsPage,
          limit: logsLimit,
          ...logsSort.sortParams,
        },
      })
      .then((res) => {
        if (!active) return;
        if (res.data?.success && Array.isArray(res.data.data)) {
          const mapped: AutomationAuditLog[] = res.data.data.map((lg: any) => ({
            id: lg.id,
            timestamp: lg.createdAt
              ? new Date(lg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
              : 'Now',
            ruleName: formatFriendlyRuleName(lg.ruleName),
            target: lg.target || '',
            conditionsMet: lg.conditionsMet || '',
            actionDispatched: lg.actionDispatched || lg.actionTaken || '',
            status: lg.status || 'Executed',
          }));
          setLogRows(mapped);
          setTotalLogs(res.data.pagination?.total ?? mapped.length);
        }
      })
      .catch(() => {
        if (!active) return;
        const q = debouncedLogSearch.toLowerCase();
        const filteredFallback = auditLogs.filter(
          (l) => !q || l.ruleName.toLowerCase().includes(q) || l.actionDispatched.toLowerCase().includes(q)
        );
        const sortedFallback = sortArrayByColumn(filteredFallback, logsSort.sort, {
          createdAt: (l) => l.timestamp,
          ruleName: (l) => l.ruleName,
          target: (l) => l.target,
          status: (l) => l.status,
        });
        setTotalLogs(sortedFallback.length);
        setLogRows(sortedFallback.slice((logsPage - 1) * logsLimit, logsPage * logsLimit));
      })
      .finally(() => {
        if (active) setIsLoadingLogs(false);
      });
    return () => {
      active = false;
    };
  }, [
    debouncedLogSearch,
    logsPage,
    logsLimit,
    logsRefreshKey,
    auditLogs,
    logsSort.sort.sortBy,
    logsSort.sort.sortDir,
    logsSort.sortParams,
  ]);

  const findRuleForPreset = (preset: ReminderPreset) =>
    activeRules.find(
      (r) => String(r.triggerEvent || '').toUpperCase() === preset.triggerEvent
    ) ||
    activeRules.find(
      (r) => String(r.category || '').toUpperCase() === preset.backendCategory
    );

  const handleTogglePreset = async (preset: ReminderPreset) => {
    const existing = findRuleForPreset(preset);
    setBusyKey(preset.key);
    try {
      if (existing) {
        await apiClient.patch(`/automations/rules/${existing.id}/toggle`);
        setActiveRules((prev) =>
          prev.map((r) => (r.id === existing.id ? { ...r, active: !r.active } : r))
        );
        if (onToggleRule) onToggleRule(existing.id);
        if (onRefreshAutomations) onRefreshAutomations();
        showToast(
          !existing.active ? 'Reminder On' : 'Reminder Off',
          `${preset.title} is now ${!existing.active ? 'turned on' : 'paused'}.`
        );
      } else {
        const res = await apiClient.post('/automations/rules', {
          name: preset.title,
          category: preset.backendCategory,
          triggerEvent: preset.triggerEvent,
          icon: preset.key,
          color: 'slate',
          whenText: preset.whenText,
          threshold: preset.defaultThreshold,
          thenSummary: preset.thenSummary,
          actionPills: [{ label: 'Action Center Alert', icon: 'bell', color: 'slate' }],
        });
        if (res.data?.data) {
          setActiveRules((prev) => [...prev, res.data.data]);
        }
        if (onRefreshAutomations) onRefreshAutomations();
        showToast('Reminder On', `${preset.title} is now turned on.`);
      }
    } catch (err: any) {
      const planCode = err?.response?.data?.code;
      if (planCode !== 'TRIAL_EXPIRED' && planCode !== 'PLAN_LIMIT_REACHED' && planCode !== 'PLAN_FEATURE_LOCKED') {
        showToast('Update Failed', err?.response?.data?.message || 'Could not update reminder.', 'error');
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleThresholdChange = async (rule: any, nextThreshold: string) => {
    const prevThreshold = rule.threshold;
    setActiveRules((prev) =>
      prev.map((r) => (r.id === rule.id ? { ...r, threshold: nextThreshold } : r))
    );
    try {
      await apiClient.patch(`/automations/rules/${rule.id}`, { threshold: nextThreshold });
      if (onRefreshAutomations) onRefreshAutomations();
      showToast('Timing Updated', `Reminder timing updated to ${nextThreshold}.`);
    } catch (err: any) {
      setActiveRules((prev) =>
        prev.map((r) => (r.id === rule.id ? { ...r, threshold: prevThreshold } : r))
      );
      const planCode = err?.response?.data?.code;
      if (planCode !== 'TRIAL_EXPIRED' && planCode !== 'PLAN_LIMIT_REACHED' && planCode !== 'PLAN_FEATURE_LOCKED') {
        showToast('Update Failed', err?.response?.data?.message || 'Could not update timing.', 'error');
      }
    }
  };

  const handleRunCheck = async (preset: ReminderPreset, rule: any) => {
    setBusyKey(preset.key);
    try {
      await apiClient.post(`/automations/rules/${rule.id}/test`);
      setLogsRefreshKey((k) => k + 1);
      if (onRefreshAutomations) onRefreshAutomations();
      showToast('Check Completed', `${preset.title} was checked and logged below.`);
    } catch (err: any) {
      showToast('Check Failed', err?.response?.data?.message || 'Could not run check.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleEvaluateAll = async () => {
    setIsEvaluating(true);
    try {
      const res = await apiClient.post('/sla-tasks/evaluate');
      const count = res.data?.data?.createdTasksCount ?? 0;
      setLogsRefreshKey((k) => k + 1);
      if (onRefreshAutomations) onRefreshAutomations();
      showToast('Reminders Checked', `Checked active reminders (${count} new alert${count === 1 ? '' : 's'} found).`);
    } catch (err: any) {
      showToast('Check Failed', err?.response?.data?.message || 'Could not check reminders.');
    } finally {
      setIsEvaluating(false);
    }
  };

  const activeCount = REMINDER_PRESETS.filter((p) => findRuleForPreset(p)?.active).length;

  if (planPolicy?.maxAutomationRules === 0) {
    return (
      <PlanRestrictedView
        moduleName="Smart Reminders & Workflow Automations"
        description="Automated follow-up reminders for client feedback delays, unsourced job orders, interview prep, and expiring SOW contracts unlock on Starter ($178/mo, up to 3 rules), Team ($288/mo, up to 10 rules), and Growth ($372/mo, unlimited rules)."
        currentPlanName={planPolicy.planName}
        requiredPlan="starter"
        isAdmin={canManageRules}
        onUpgradePlan={onUpgradePlan}
        onBackToDashboard={onBackToDashboard || (() => {})}
      />
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg sm:text-[19px] font-semibold text-slate-900 tracking-tight leading-snug">Smart Reminders</h1>
            <StatusBadge
              label={
                planPolicy?.maxAutomationRules
                  ? `${activeRules.length} / ${planPolicy.maxAutomationRules} Rules`
                  : `${activeCount} of ${REMINDER_PRESETS.length} On`
              }
              tone="emerald"
              size="xs"
            />
            {!canManageRules && (
              <StatusBadge label="View Only" tone="amber" size="xs" />
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Turn automatic reminders on or off. Alerts appear inside your Action Center — no email setup needed.
          </p>
        </div>

        <button
          type="button"
          onClick={handleEvaluateAll}
          disabled={isEvaluating}
          className="h-8 px-3.5 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isEvaluating ? 'animate-spin' : ''}`} />
          <span>{isEvaluating ? 'Checking...' : 'Check Now'}</span>
        </button>
      </div>

      {planPolicy?.maxAutomationRules &&
        planPolicy.maxAutomationRules > 0 &&
        activeRules.length >= planPolicy.maxAutomationRules && (
          <PlanLimitBanner
            title={`${planPolicy.maxAutomationRules}-Rule ${planPolicy.planName} Plan Limit`}
            description={
              planPolicy.planCode === 'starter'
                ? `Your Starter plan supports up to ${planPolicy.maxAutomationRules} automation rules. Upgrade to Team ($288/mo, 10 rules) or Growth ($372/mo, unlimited rules).`
                : `Your ${planPolicy.planName} plan supports up to ${planPolicy.maxAutomationRules} automation rules. Upgrade to Growth ($372/mo) for unlimited workflow rules.`
            }
            requiredPlan={planPolicy.planCode === 'starter' ? 'team' : 'growth'}
            isAdmin={canManageRules}
            onUpgradePlan={onUpgradePlan}
          />
        )}

      {!canManageRules && (
        <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl px-4 py-2.5 flex items-center gap-2.5 text-xs text-amber-900">
          <Lock className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
          <span>
            <strong>View-only mode for your role:</strong> you can inspect active reminder rules and run checks, while workspace <strong>Administrators</strong> manage rule switches and timing.
          </span>
        </div>
      )}

      {/* 4 Simple On/Off Smart Reminder Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {REMINDER_PRESETS.map((preset) => {
          const rule = findRuleForPreset(preset);
          const isActive = Boolean(rule?.active);
          const isBusy = busyKey === preset.key;
          const Icon = preset.Icon;
          const thresholdValue = rule?.threshold || preset.defaultThreshold;
          const thresholdOptions = Array.from(
            new Set([thresholdValue, ...preset.thresholdOptions])
          );

          return (
            <div
              key={preset.key}
              className={`bg-white rounded-xl border p-5 transition-all card-shadow flex flex-col justify-between gap-4 ${
                isActive ? 'border-slate-200/90' : 'border-slate-200/75 opacity-85'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center flex-shrink-0 ${preset.iconBg}`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-slate-900">{preset.title}</h3>
                    <p className="text-xs text-slate-500 mt-0.5 leading-relaxed">
                      {preset.description}
                    </p>
                  </div>
                </div>

                {/* Clean On/Off Switch */}
                <button
                  type="button"
                  disabled={isBusy || !canManageRules}
                  onClick={() => canManageRules && handleTogglePreset(preset)}
                  aria-label={`Toggle ${preset.title}`}
                  title={!canManageRules ? 'Only workspace administrators can modify reminder rules' : undefined}
                  className={`relative inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
                    canManageRules ? 'cursor-pointer' : 'opacity-60 cursor-not-allowed'
                  } ${isActive ? 'bg-emerald-500' : 'bg-slate-200'}`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                      isActive ? 'translate-x-4' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 text-[11px]">
                  <span className="text-slate-400 font-medium">{preset.thresholdLabel}</span>
                  {rule ? (
                    <CustomSelect
                      disabled={!canManageRules}
                      value={thresholdValue}
                      onChange={(val) => handleThresholdChange(rule, val)}
                      ariaLabel={`${preset.title} reminder timing`}
                      size="xs"
                      fullWidth={false}
                      minMenuWidth={120}
                      options={thresholdOptions}
                    />
                  ) : (
                    <span className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700 font-semibold">
                      {preset.defaultThreshold}
                    </span>
                  )}
                </div>

                {rule && isActive && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => handleRunCheck(preset, rule)}
                    className="h-7 inline-flex items-center gap-1 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                  >
                    <Play className="w-3 h-3 text-brand-600" />
                    <span>Check Now</span>
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Automatic Onboarding -> Billable Sync Info Strip */}
      <div className="bg-white border border-slate-200/90 card-shadow rounded-xl px-5 py-3 flex items-center justify-between gap-3 flex-wrap text-xs">
        <div className="flex items-center gap-2.5">
          <div className="w-7 h-7 rounded-lg bg-slate-50 border border-slate-200/80 text-brand-600 flex items-center justify-center flex-shrink-0">
            <UserCheck className="w-3.5 h-3.5" />
          </div>
          <div>
            <span className="font-semibold text-slate-900">Automatic Placement Setup (Always On):</span>{' '}
            <span className="text-slate-600">
              Moving a candidate to <strong>Onboarding</strong> automatically creates their entry under <strong>Billable Consultants</strong>.
            </span>
          </div>
        </div>
        <StatusBadge label="Always On" tone="emerald" size="xs" />
      </div>

      {/* Recent Activity Log */}
      <div className={STAFFING_GRID_FRAME_CLASS}>
        <div className="px-5 py-3 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
          <div className="flex items-center gap-2 flex-wrap">
            <Activity className="w-4 h-4 text-slate-500" />
            <h3 className="font-semibold text-xs text-slate-900">Recent Reminder Activity</h3>
            <span className="text-[11px] text-slate-400">({totalLogs})</span>
            <span className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-500 text-[11px] font-medium">
              Saved for 30 days
            </span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={logSearch}
              onChange={(e) => setLogSearch(e.target.value)}
              placeholder="Search activity..."
              className="h-8 pl-8 pr-3 text-xs border border-slate-200 rounded-lg bg-white w-60 text-slate-700 outline-none focus:border-brand-500"
            />
          </div>
        </div>

        <div className="max-h-[340px] overflow-auto">
          <table className={STAFFING_GRID_TABLE_CLASS}>
            <thead className={`sticky top-0 z-20 ${STAFFING_GRID_THEAD_CLASS}`}>
              <tr>
                <SortableTableHeader
                  label="Time"
                  icon={<Clock className="w-3 h-3" />}
                  column="createdAt"
                  sort={logsSort.sort}
                  onSort={logsSort.handleSort}
                  defaultDir="desc"
                  className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS} !z-30`}
                />
                <SortableTableHeader
                  label="Reminder"
                  icon={<Bell className="w-3 h-3" />}
                  column="ruleName"
                  sort={logsSort.sort}
                  onSort={logsSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Details"
                  icon={<FileText className="w-3 h-3" />}
                  column="target"
                  sort={logsSort.sort}
                  onSort={logsSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Status"
                  icon={<CheckCircle2 className="w-3 h-3" />}
                  column="status"
                  sort={logsSort.sort}
                  onSort={logsSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
              </tr>
            </thead>
            <tbody className="text-slate-700">
              {logRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-6 py-8 text-center text-xs text-slate-400">
                    No reminder activity yet. Click <strong>Check Now</strong> above to check for updates.
                  </td>
                </tr>
              ) : (
                logRows.map((log) => (
                  <tr key={log.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                    <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} text-[11px] text-slate-400 tabular-nums whitespace-nowrap`}>
                      {log.timestamp}
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} font-semibold text-slate-800 whitespace-nowrap`}>
                      {log.ruleName}
                    </td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-600`}>{log.actionDispatched}</td>
                    <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                      <StatusBadge label={log.status} tone="emerald" size="xs" />
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <TablePagination
          page={logsPage}
          limit={logsLimit}
          total={totalLogs}
          onPageChange={setLogsPage}
          onLimitChange={(nextLimit) => {
            setLogsLimit(nextLimit);
            setLogsPage(1);
          }}
          itemLabel="activity logs"
          isLoading={isLoadingLogs}
        />
      </div>
    </section>
  );
};
