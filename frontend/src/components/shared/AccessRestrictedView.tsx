import React from 'react';
import { ArrowLeft, Lock, ShieldAlert } from 'lucide-react';
import { StatusBadge } from './StatusBadge';

export interface AccessRestrictedAction {
  label: string;
  onClick: () => void;
}

interface AccessRestrictedViewProps {
  moduleName: string;
  description: string;
  currentRole: string;
  requiredRoles: readonly string[];
  onBackToDashboard: () => void;
  secondaryAction?: AccessRestrictedAction;
}

/**
 * Displays a clear role-restriction notice when a user accesses a module
 * outside their assigned workspace role, instead of silently redirecting.
 */
export const AccessRestrictedView: React.FC<AccessRestrictedViewProps> = ({
  moduleName,
  description,
  currentRole,
  requiredRoles,
  onBackToDashboard,
  secondaryAction,
}) => {
  return (
    <section className="max-w-2xl mx-auto px-1 sm:px-2 lg:px-4 py-10 animate-fade-in">
      <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden">
        <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center gap-3">
          <Lock className="w-4 h-4 text-amber-600 flex-shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">
                Access Restricted
              </h2>
              <StatusBadge label="Role Permission Required" tone="amber" size="xs" />
            </div>
            <p className="text-xs text-[#7c817f] mt-0.5 truncate">
              {moduleName}
            </p>
          </div>
        </div>

        <div className="p-6 space-y-5">
          <p className="text-xs text-[#555958] leading-relaxed">{description}</p>

          <div className="rounded-xl border border-[#e8e7e2] bg-[#fafaf8] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-[11px] font-semibold text-[#7c817f] uppercase tracking-wider">
                Your Current Role
              </span>
              <StatusBadge
                label={currentRole || 'Technical Recruiter'}
                tone="amber"
                size="sm"
              />
            </div>

            <div className="h-px bg-[#eeede7]" />

            <div className="flex items-start justify-between gap-3 flex-wrap">
              <span className="text-[11px] font-semibold text-[#7c817f] uppercase tracking-wider pt-0.5">
                Required Role
              </span>
              <div className="flex items-center gap-1.5 flex-wrap justify-end">
                {requiredRoles.map((role) => (
                  <StatusBadge key={role} label={role} tone="slate" size="sm" />
                ))}
              </div>
            </div>
          </div>

          <div className="flex items-start gap-2 text-[11px] text-[#555958] bg-white border border-[#e8e7e2] rounded-xl px-3.5 py-2.5">
            <ShieldAlert className="w-3.5 h-3.5 text-[#a8aba9] flex-shrink-0 mt-0.5" />
            <span>
              Ask your workspace <strong>Administrator</strong> in User Management if your role needs access to this module.
            </span>
          </div>
        </div>

        <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-between gap-2 flex-wrap">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Dashboard</span>
          </button>
          {secondaryAction && (
            <button
              type="button"
              onClick={secondaryAction.onClick}
              className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] text-xs font-semibold transition-colors cursor-pointer"
            >
              {secondaryAction.label}
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
