import React from 'react';
import { ArrowRight, CheckCircle2, Lock, ShieldAlert, Sparkles, X } from 'lucide-react';
import { ModalPortal } from './ModalPortal';
import type { PlanUpgradePromptDetail } from '../../config/api.config';

interface UpgradePromptModalProps {
  detail: PlanUpgradePromptDetail | null;
  isAdmin: boolean;
  onClose: () => void;
  onGoToBilling: () => void;
}

const PLAN_SUMMARY_META: Record<
  string,
  { name: string; price: string; bullets: string[] }
> = {
  starter: {
    name: 'Starter Plan',
    price: '$199 / month (or $165/mo billed annually)',
    bullets: [
      '5 team users included (unlimited extra seats at $35/mo each)',
      '5,000 candidate profiles & 10 GB resume storage',
      '2,000 monthly SquadAI credits + Action Center AI Agent',
      'Bulk resume upload, CSV import & unlimited open jobs',
    ],
  },
  growth: {
    name: 'Growth Plan (Recommended)',
    price: '$399 / month (or $330/mo billed annually)',
    bullets: [
      '15 team users included (unlimited extra seats at $35/mo each)',
      '25,000 candidate profiles & 50 GB resume storage',
      '6,000 monthly SquadAI credits + custom intake forms',
      'Unlimited automations, custom fields & compliance exports',
    ],
  },
  enterprise: {
    name: 'Enterprise Plan',
    price: '$699 / month (or $580/mo billed annually)',
    bullets: [
      '30 team users included (unlimited extra seats at $35/mo each)',
      '100,000 candidate profiles & 200 GB resume storage',
      '15,000 monthly SquadAI credits + priority support',
      'Unlimited automations, custom fields & full compliance exports',
    ],
  },
  custom: {
    name: 'Custom Plan (Manual Activation)',
    price: 'Tailored Quote',
    bullets: [
      'Custom user, candidate & storage quotas',
      'Custom or unlimited SquadAI credits & enterprise terms',
      'Custom retention policies, dedicated SLA & onboarding',
    ],
  },
};

export const UpgradePromptModal: React.FC<UpgradePromptModalProps> = ({
  detail,
  isAdmin,
  onClose,
  onGoToBilling,
}) => {
  if (!detail) return null;

  const isExpired = detail.code === 'TRIAL_EXPIRED' || detail.code === 'SUBSCRIPTION_SUSPENDED';
  const isSuspended = detail.code === 'SUBSCRIPTION_SUSPENDED';
  const isLocked = detail.code === 'PLAN_FEATURE_LOCKED';
  const targetKey =
    detail.requiredPlan === 'growth' ||
    detail.requiredPlan === 'enterprise' ||
    detail.requiredPlan === 'custom'
      ? detail.requiredPlan
      : 'starter';
  const recommended = PLAN_SUMMARY_META[targetKey] || PLAN_SUMMARY_META.starter;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/50 backdrop-blur-[1px] p-4 animate-fade-in"
        onClick={onClose}
      >
        <div
          className="w-full max-w-lg rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className={`px-6 py-4 border-b flex items-start justify-between gap-3 ${
              isExpired
                ? 'bg-rose-50/70 border-rose-100'
                : 'bg-brand-50/50 border-slate-100'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-xl border shrink-0 ${
                  isExpired
                    ? 'bg-rose-100/70 border-rose-200 text-rose-700'
                    : 'bg-brand-100/70 border-brand-200 text-brand-700'
                }`}
              >
                {isExpired ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : isLocked ? (
                  <Lock className="w-4 h-4" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
              </div>
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  {isSuspended
                    ? detail.limitType === 'subscription_paused'
                      ? 'Subscription Paused — Read-Only Mode'
                      : 'Subscription On Hold — Payment Update Required'
                    : isExpired
                      ? '14-Day Trial Ended — Read-Only Mode'
                      : isLocked
                        ? 'Upgrade Required to Unlock Feature'
                        : 'Workspace Plan Limit Reached'}
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                  {detail.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white/70 transition-colors cursor-pointer"
              aria-label="Close upgrade prompt"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 space-y-4">
            {detail.limit !== null &&
              detail.limit !== undefined &&
              detail.current !== null &&
              detail.current !== undefined && (
                <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-600">
                    Current Usage
                  </span>
                  <span className="font-mono font-bold text-slate-900 tabular-nums">
                    {detail.current.toLocaleString()} / {detail.limit.toLocaleString()}
                  </span>
                </div>
              )}

            {detail.canAddExtraSeat && (
              <div className="px-3.5 py-2.5 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900 font-medium">
                Need just one or two more seats? You can add extra seats on your current plan for{' '}
                <span className="font-bold">
                  ${Math.round((detail.extraSeatMonthlyCents || 3500) / 100)}/mo each
                </span>{' '}
                in Billing &amp; Plans.
              </div>
            )}

            <div className="rounded-xl border border-brand-200/90 bg-slate-50/50 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-bold text-slate-900 text-xs">
                  Recommended: {recommended.name}
                </span>
                <span className="text-[11px] font-semibold text-brand-700">
                  {recommended.price}
                </span>
              </div>
              <ul className="space-y-1.5">
                {recommended.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2 text-[11px] text-slate-600">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50 font-semibold text-[11px] transition-colors cursor-pointer"
              >
                Maybe Later
              </button>
              {isAdmin ? (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onGoToBilling();
                  }}
                  className="px-4 py-2 rounded-lg bg-brand-600 hover:bg-brand-700 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 shadow-sm transition-colors cursor-pointer"
                >
                  <span>
                    {targetKey === 'custom'
                      ? 'View Custom Plan & Contact Sales'
                      : `Upgrade to ${
                          targetKey === 'enterprise'
                            ? 'Enterprise'
                            : targetKey === 'growth'
                              ? 'Growth'
                              : 'Starter'
                        }`}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              ) : (
                <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium">
                  Contact your workspace Administrator to upgrade.
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
