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
    price: '$178 / month (or $148/mo billed annually)',
    bullets: [
      '3 team users included',
      '4,000 candidate profiles & 10 GB resume storage',
      '1,500 monthly SquadAI credits + Action Center AI Agent',
      'Bulk resume upload, CSV import & unlimited open jobs',
    ],
  },
  team: {
    name: 'Team Plan (Popular)',
    price: '$288 / month (or $238/mo billed annually)',
    bullets: [
      '6 team users included',
      '12,000 candidate profiles & 25 GB resume storage',
      '4,000 monthly SquadAI credits + custom intake forms',
      '10 automation rules, 10 custom fields & 60-day audit history',
    ],
  },
  growth: {
    name: 'Growth Plan',
    price: '$372 / month (or $312/mo billed annually)',
    bullets: [
      '12 team users included',
      '30,000 candidate profiles & 60 GB resume storage',
      '8,000 monthly SquadAI credits + role-based rate clearance',
      'Unlimited automations, custom fields & compliance exports',
    ],
  },
  enterprise: {
    name: 'Enterprise Plan',
    price: '$582 / month (or $484/mo billed annually)',
    bullets: [
      '24 team users included',
      '100,000 candidate profiles & 200 GB resume storage',
      '20,000 monthly SquadAI credits + priority support',
      'Unlimited automations, custom fields & full compliance exports',
    ],
  },
  custom: {
    name: 'Custom Plan (Sales-Activated)',
    price: 'Tailored Quote',
    bullets: [
      '25+ team users with custom user, candidate & storage quotas',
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
    detail.requiredPlan === 'team' ||
    detail.requiredPlan === 'growth' ||
    detail.requiredPlan === 'enterprise' ||
    detail.requiredPlan === 'custom'
      ? detail.requiredPlan
      : 'starter';
  const recommended = PLAN_SUMMARY_META[targetKey] || PLAN_SUMMARY_META.starter;

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[120] flex items-center justify-center bg-[#060707]/50 backdrop-blur-[2px] p-4 animate-fade-in"
        onClick={onClose}
      >
        <div
          className="w-full max-w-lg rounded-2xl bg-white border border-[#e8e7e2] popover-shadow overflow-hidden text-xs"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className={`px-6 py-4 border-b flex items-start justify-between gap-3 ${
              isExpired
                ? 'bg-rose-50/70 border-rose-100'
                : 'bg-white border-[#eeede7]'
            }`}
          >
            <div className="flex items-start gap-2.5">
              <span
                className={`mt-0.5 shrink-0 ${
                  isExpired ? 'text-rose-600' : 'text-[#0f5c56]'
                }`}
              >
                {isExpired ? (
                  <ShieldAlert className="w-4 h-4" />
                ) : isLocked ? (
                  <Lock className="w-4 h-4" />
                ) : (
                  <Sparkles className="w-4 h-4" />
                )}
              </span>
              <div>
                <h3 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">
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
                <p className="text-[11px] text-[#7c817f] mt-0.5 leading-relaxed">
                  {detail.message}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] inline-flex items-center justify-center transition-colors cursor-pointer shrink-0"
              aria-label="Close upgrade prompt"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 space-y-4 bg-[#fafaf8]">
            {detail.limit !== null &&
              detail.limit !== undefined &&
              detail.current !== null &&
              detail.current !== undefined && (
                <div className="px-4 py-2.5 rounded-xl bg-white border border-[#e8e7e2] flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#7c817f]">
                    Current Usage
                  </span>
                  <span className="font-mono font-bold text-[#0e100f] tabular-nums">
                    {detail.current.toLocaleString()} / {detail.limit.toLocaleString()}
                  </span>
                </div>
              )}

            <div className="rounded-xl border border-[#e8e7e2] bg-white p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-bold text-[#0e100f] text-xs">
                  Recommended: {recommended.name}
                </span>
                <span className="text-[11px] font-semibold text-[#0f5c56]">
                  {recommended.price}
                </span>
              </div>
              <ul className="space-y-1.5">
                {recommended.bullets.map((b) => (
                  <li key={b} className="flex items-start gap-2 text-[11px] text-[#555958]">
                    <CheckCircle2 className="w-3.5 h-3.5 text-[#0f5c56] shrink-0 mt-0.5" />
                    <span>{b}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>

          <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white text-[#0e100f] hover:bg-[#fafaf8] font-semibold text-xs transition-colors cursor-pointer"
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
                className="h-9 px-5 rounded-full bg-[#0e100f] hover:bg-[#1c1f1e] text-white font-semibold text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <span>
                  {targetKey === 'custom'
                    ? 'View Custom Plan & Contact Sales'
                    : `Upgrade to ${
                        targetKey === 'enterprise'
                          ? 'Enterprise'
                          : targetKey === 'growth'
                            ? 'Growth'
                            : targetKey === 'team'
                              ? 'Team'
                              : 'Starter'
                      }`}
                </span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            ) : (
              <span className="px-3.5 py-1.5 rounded-full bg-white border border-[#e8e7e2] text-[#555958] text-[11px] font-medium">
                Contact your workspace Administrator to upgrade.
              </span>
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
};
