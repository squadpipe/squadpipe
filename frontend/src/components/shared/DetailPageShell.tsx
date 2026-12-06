import React, { useState } from 'react';
import { ArrowLeft, Pencil } from 'lucide-react';
import { SkillTag } from './SkillTag';

export interface DetailBreadcrumbProps {
  backLabel: string;
  onBack: () => void;
  title: string;
  codePill?: string;
  rightSlot?: React.ReactNode;
}

/**
 * Shared minimal editorial breadcrumb bar matching RequirementDetailPage top chrome.
 */
export const DetailBreadcrumb: React.FC<DetailBreadcrumbProps> = ({
  backLabel,
  onBack,
  title,
  codePill,
  rightSlot,
}) => {
  const shortBackLabel = backLabel.replace(/^Back to\s+/i, '').trim() || backLabel;
  const crumbTail = codePill || title;

  return (
    <nav
      aria-label="Breadcrumb"
      className="flex items-center justify-between gap-3 flex-wrap text-xs text-[#7c817f]"
    >
      <div className="flex items-center gap-2 min-w-0">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-[#7c817f] hover:text-[#0e100f] font-medium transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{shortBackLabel}</span>
        </button>
        {crumbTail && (
          <>
            <span className="text-[#d5d4ce]">/</span>
            <span
              className={`truncate ${
                codePill
                  ? 'font-mono font-semibold text-[#0e100f]'
                  : 'font-medium text-[#0e100f]'
              }`}
            >
              {crumbTail}
            </span>
          </>
        )}
      </div>
      {rightSlot && <div className="flex items-center gap-2 shrink-0">{rightSlot}</div>}
    </nav>
  );
};

export interface DetailTabItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string | number;
  badgeTone?: 'neutral' | 'emerald' | 'brand';
}

interface DetailUnderlineTabsProps<T extends string> {
  ariaLabel: string;
  tabs: Array<DetailTabItem<T>>;
  activeTab: T;
  onChange: (id: T) => void;
  variant?: 'standalone' | 'attached';
}

/**
 * Shared horizontal underline tab strip floating on canvas (standalone) or anchored inside a card.
 */
export function DetailUnderlineTabs<T extends string>({
  ariaLabel,
  tabs,
  activeTab,
  onChange,
  variant = 'standalone',
}: DetailUnderlineTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={
        variant === 'attached'
          ? 'px-6 border-t border-[#eeede7] bg-[#fafaf8]/60 flex items-center gap-7 overflow-x-auto no-scrollbar'
          : 'border-b border-[#e8e7e2] flex items-center gap-7 overflow-x-auto no-scrollbar'
      }
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = activeTab === tab.id;
        const tone = tab.badgeTone;

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.id)}
            className={`py-3 text-xs font-semibold inline-flex items-center gap-2 border-b-2 -mb-px transition-colors whitespace-nowrap cursor-pointer ${
              active
                ? 'border-[#0e100f] text-[#0e100f]'
                : 'border-transparent text-[#7c817f] hover:text-[#0e100f]'
            }`}
          >
            <Icon className={`w-3.5 h-3.5 ${active ? 'text-[#0f5c56]' : 'text-[#a8aba9]'}`} />
            <span>{tab.label}</span>
            {tab.badge !== undefined &&
              (tone === 'emerald' ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  <span>{tab.badge}</span>
                </span>
              ) : (
                <span
                  className={`text-[11px] font-semibold tabular-nums leading-none ${
                    active || tone === 'brand' ? 'text-[#0f5c56]' : 'text-[#a8aba9]'
                  }`}
                >
                  {tab.badge}
                </span>
              ))}
          </button>
        );
      })}
    </div>
  );
}

interface DetailExpandableSkillsBarProps {
  label?: string;
  skills: string[];
  initialVisibleCount?: number;
  editLabel?: string;
  onEdit?: () => void;
  embedded?: boolean;
}

/**
 * Expandable skill tags bar rendered inline inside summary/overview cards or standalone.
 */
export const DetailExpandableSkillsBar: React.FC<DetailExpandableSkillsBarProps> = ({
  label = 'Skills',
  skills,
  initialVisibleCount = 4,
  editLabel = 'Edit skills',
  onEdit,
  embedded = false,
}) => {
  const [expanded, setExpanded] = useState(false);

  if (skills.length === 0 && !onEdit) return null;

  const visible = expanded ? skills : skills.slice(0, initialVisibleCount);
  const hiddenCount = skills.length - initialVisibleCount;
  const formattedLabel = label.replace(/:+$/, '');

  return (
    <div
      className={
        embedded
          ? 'border-t border-[#eeede7] bg-[#fafaf8]/60 px-5 sm:px-6 py-3 flex items-start justify-between gap-4 text-xs'
          : 'bg-white rounded-2xl border border-[#e8e7e2] card-shadow px-5 sm:px-6 py-3.5 flex items-start justify-between gap-4 text-xs'
      }
    >
      <div className="flex items-start gap-2.5 flex-wrap sm:flex-nowrap flex-1 min-w-0">
        <span className="h-6 inline-flex items-center text-[11px] font-semibold uppercase tracking-wider text-[#7c817f] shrink-0 whitespace-nowrap">
          {formattedLabel}
        </span>
        {skills.length === 0 ? (
          <span className="h-6 inline-flex items-center text-[11px] text-[#a8aba9]">
            No skills listed yet
          </span>
        ) : (
          <div className="flex items-center flex-wrap gap-1.5 flex-1 min-w-0">
            {visible.map((skill, idx) => (
              <SkillTag key={`${skill}_${idx}`} skill={skill} />
            ))}
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setExpanded((prev) => !prev)}
                className="ml-1 inline-flex items-center text-[11px] font-semibold text-[#0f5c56] hover:text-[#0b4641] underline underline-offset-2 whitespace-nowrap cursor-pointer transition-colors"
              >
                {expanded ? 'Show less' : `+${hiddenCount} more`}
              </button>
            )}
          </div>
        )}
      </div>

      {onEdit && (
        <button
          type="button"
          onClick={onEdit}
          className="h-6 inline-flex items-center gap-1 text-[11px] font-semibold text-[#555958] hover:text-[#0e100f] cursor-pointer shrink-0 whitespace-nowrap transition-colors"
        >
          <Pencil className="w-3 h-3" />
          <span>{editLabel}</span>
        </button>
      )}
    </div>
  );
};

export interface DetailInlineSkillsRowProps {
  label?: string;
  skills: string[];
  initialVisibleCount?: number;
  emptyLabel?: string;
}

/**
 * Compact skills row used inside Unified Architectural Header cards (Option 2 left panel).
 */
export const DetailInlineSkillsRow: React.FC<DetailInlineSkillsRowProps> = ({
  label = 'Skills',
  skills,
  initialVisibleCount = 4,
  emptyLabel = 'No skills listed yet',
}) => {
  const [expanded, setExpanded] = useState(false);
  const visible = expanded ? skills : skills.slice(0, initialVisibleCount);
  const hiddenCount = skills.length - initialVisibleCount;
  const formattedLabel = label.replace(/:+$/, '');

  return (
    <div className="pt-4 border-t border-[#eeede7] flex items-center gap-2 flex-wrap">
      <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f] mr-1 shrink-0">
        {formattedLabel}
      </span>
      {skills.length === 0 ? (
        <span className="text-[11px] text-[#a8aba9]">{emptyLabel}</span>
      ) : (
        <>
          {visible.map((skill, idx) => (
            <SkillTag key={`${skill}_${idx}`} skill={skill} />
          ))}
          {hiddenCount > 0 && (
            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              className="text-xs font-semibold text-[#0f5c56] hover:text-[#0b4641] hover:underline px-1 cursor-pointer transition-colors whitespace-nowrap"
            >
              {expanded ? 'Show less' : `+${hiddenCount} more`}
            </button>
          )}
        </>
      )}
    </div>
  );
};
