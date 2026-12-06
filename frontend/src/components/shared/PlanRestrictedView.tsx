import React from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, CreditCard, Lock, Sparkles } from 'lucide-react';
import { StatusBadge } from './StatusBadge';

export type RequiredPlanTier = 'starter' | 'team' | 'growth' | 'enterprise' | 'custom';

const REQUIRED_PLAN_META: Record<
  RequiredPlanTier,
  { badgeLabel: string; heading: string; priceLabel: string; highlights: string[] }
> = {
  starter: {
    badgeLabel: 'Starter ($178/mo)+',
    heading: 'Starter Plan',
    priceLabel: '$178/mo (or $148/mo billed annually)',
    highlights: [
      'Bulk CV / Resume Upload & CSV / Excel Import',
      'Workflow Automations (up to 3 rules) & 5 Custom Fields',
      'Rate Masking controls & 1,500 SquadAI credits/mo',
      '3 team users & 4,000 candidate profiles',
    ],
  },
  team: {
    badgeLabel: 'Team ($288/mo)+',
    heading: 'Team Plan',
    priceLabel: '$288/mo (or $238/mo billed annually)',
    highlights: [
      'Custom Candidate Intake Form Builder & branded forms',
      'Workflow Automations (up to 10 rules) & 10 Custom Fields',
      '6 team users, 12,000 candidates & 4,000 SquadAI credits/mo',
      '25 GB CV storage & 60-day security audit log retention',
    ],
  },
  growth: {
    badgeLabel: 'Growth ($372/mo)+',
    heading: 'Growth Plan (Recommended)',
    priceLabel: '$372/mo (or $312/mo billed annually)',
    highlights: [
      'Unlimited Workflow Automations & Custom Fields',
      'Role-based rate clearance & full compliance exports',
      '12 team users, 30,000 candidates & 8,000 SquadAI credits/mo',
      '60 GB CV storage & unlimited audit retention',
    ],
  },
  enterprise: {
    badgeLabel: 'Enterprise ($582/mo)+',
    heading: 'Enterprise Plan',
    priceLabel: '$582/mo (or $484/mo billed annually)',
    highlights: [
      '24 team users included',
      '100,000 candidate profiles & 200 GB CV storage',
      '20,000 monthly SquadAI credits',
    ],
  },
  custom: {
    badgeLabel: 'Custom Plan',
    heading: 'Custom Plan',
    priceLabel: 'Tailored Quote',
    highlights: [
      '25+ team users with custom user, candidate, and storage quotas',
      'Custom or unlimited SquadAI credits & dedicated SLA',
    ],
  },
};

export interface PlanRestrictedAction {
  label: string;
  onClick: () => void;
}

interface PlanRestrictedViewProps {
  moduleName: string;
  description: string;
  currentPlanName?: string;
  requiredPlan: RequiredPlanTier;
  isAdmin: boolean;
  onUpgradePlan?: () => void;
  onBackToDashboard: () => void;
  secondaryAction?: PlanRestrictedAction;
}

/**
 * Full-page plan upgrade gate displayed upfront when a workspace visits a page
 * locked behind a higher subscription tier (instead of failing later on save).
 */
export const PlanRestrictedView: React.FC<PlanRestrictedViewProps> = ({
  moduleName,
  description,
  currentPlanName = '14-Day Starter Trial',
  requiredPlan,
  isAdmin,
  onUpgradePlan,
  onBackToDashboard,
  secondaryAction,
}) => {
  const tierMeta = REQUIRED_PLAN_META[requiredPlan] || REQUIRED_PLAN_META.starter;

  return (
    <section className="max-w-2xl mx-auto px-1 sm:px-2 lg:px-4 py-10 animate-fade-in">
      <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-100 bg-white flex items-center gap-3.5">
          <div className="w-9 h-9 rounded-xl bg-brand-50 border border-brand-200/80 text-brand-600 flex items-center justify-center shrink-0">
            <Lock className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-slate-900 tracking-tight">
                {moduleName}
              </h2>
              <StatusBadge label={`Requires ${tierMeta.badgeLabel}`} tone="brand" size="xs" />
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">
              Plan upgrade required to use this page
            </p>
          </div>
        </div>

        <div className="p-6 space-y-5 text-xs">
          <p className="text-slate-600 leading-relaxed">{description}</p>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Your Current Plan
              </span>
              <StatusBadge label={currentPlanName} tone="amber" size="sm" />
            </div>
            <div className="h-px bg-slate-200/80" />
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider">
                Included With
              </span>
              <div className="text-right">
                <div className="font-bold text-slate-900">{tierMeta.heading}</div>
                <div className="text-[11px] text-slate-500">{tierMeta.priceLabel}</div>
              </div>
            </div>
          </div>

          <ul className="space-y-1.5 text-[11px] text-slate-700">
            {tierMeta.highlights.map((item) => (
              <li key={item} className="flex items-center gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>

          <div className="flex items-center justify-between gap-3 flex-wrap pt-2 border-t border-slate-100">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={onBackToDashboard}
                className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back to Dashboard</span>
              </button>
              {secondaryAction && (
                <button
                  type="button"
                  onClick={secondaryAction.onClick}
                  className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  {secondaryAction.label}
                </button>
              )}
            </div>

            {isAdmin && onUpgradePlan ? (
              <button
                type="button"
                onClick={onUpgradePlan}
                className="h-8 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>View Plans &amp; Upgrade</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            ) : (
              <span className="text-[11px] font-medium text-slate-500">
                Ask your workspace Administrator to upgrade in Billing &amp; Plans.
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

interface PlanLimitBannerProps {
  title: string;
  description: string;
  requiredPlan?: RequiredPlanTier;
  isAdmin?: boolean;
  onUpgradePlan?: () => void;
  tone?: 'brand' | 'amber';
}

/**
 * Compact page-level banner for partially gated / quota-capped workspace modules.
 */
export const PlanLimitBanner: React.FC<PlanLimitBannerProps> = ({
  title,
  description,
  requiredPlan,
  isAdmin,
  onUpgradePlan,
  tone = 'amber',
}) => {
  const tierMeta = requiredPlan ? REQUIRED_PLAN_META[requiredPlan] : null;
  const isAmber = tone === 'amber';

  return (
    <div
      className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
        isAmber
          ? 'border-amber-200 bg-amber-50/75 text-amber-950'
          : 'border-brand-200 bg-brand-50/60 text-slate-900'
      }`}
    >
      <div className="flex items-start gap-2.5">
        <div
          className={`p-1.5 rounded-lg shrink-0 mt-0.5 ${
            isAmber ? 'bg-amber-100 text-amber-700' : 'bg-brand-100 text-brand-700'
          }`}
        >
          {requiredPlan ? <Lock className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
        </div>
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold">{title}</span>
            {tierMeta && <StatusBadge label={tierMeta.badgeLabel} tone={isAmber ? 'amber' : 'brand'} size="xs" />}
          </div>
          <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">{description}</p>
        </div>
      </div>

      {isAdmin && onUpgradePlan && (
        <button
          type="button"
          onClick={onUpgradePlan}
          className="h-8 px-3 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer"
        >
          <CreditCard className="w-3.5 h-3.5" />
          <span>Upgrade Plan</span>
        </button>
      )}
    </div>
  );
};
