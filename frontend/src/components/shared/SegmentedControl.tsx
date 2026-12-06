import React from 'react';
import { ApplicationFormFieldWidth } from '../../types';

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
  title?: string;
}

interface SegmentedControlProps<T extends string> {
  value: T;
  options: Array<SegmentedOption<T>>;
  onChange: (next: T) => void;
  ariaLabel: string;
  fullWidth?: boolean;
  className?: string;
}

/**
 * Shared segmented toggle control using standardized `rounded-lg` track and `rounded-md` active thumb.
 */
export function SegmentedControl<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  fullWidth = false,
  className = '',
}: SegmentedControlProps<T>) {
  return (
    <div
      className={`inline-flex items-center rounded-xl border border-[#e8e7e2] bg-[#f5f4f0] p-0.5 shrink-0 ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
      role="group"
      aria-label={ariaLabel}
    >
      {options.map((opt) => {
        const active = value === opt.value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            title={opt.title}
            className={`${
              fullWidth ? 'flex-1 justify-center' : ''
            } inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
              active
                ? 'bg-white text-[#0e100f] border border-[#e8e7e2] shadow-xs'
                : 'text-[#7c817f] hover:text-[#0e100f] border border-transparent'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Form builder Half (50%) / Full (100%) width selector built on SegmentedControl.
 */
export const FieldWidthToggle: React.FC<{
  value: ApplicationFormFieldWidth;
  onChange: (next: ApplicationFormFieldWidth) => void;
  ariaLabel?: string;
  fullWidth?: boolean;
}> = ({ value, onChange, ariaLabel = 'Field width', fullWidth = false }) => (
  <SegmentedControl
    value={value}
    onChange={onChange}
    ariaLabel={ariaLabel}
    fullWidth={fullWidth}
    options={[
      { value: 'half', label: 'Half', title: 'Half width (50%)' },
      { value: 'full', label: 'Full', title: 'Full width (100%)' },
    ]}
  />
);

/**
 * Form builder Optional / Required field requirement toggle built on SegmentedControl.
 */
export const RequiredToggle: React.FC<{
  required: boolean;
  onChange: (next: boolean) => void;
  ariaLabel?: string;
  fullWidth?: boolean;
}> = ({ required, onChange, ariaLabel = 'Requirement setting', fullWidth = false }) => (
  <SegmentedControl<'optional' | 'required'>
    value={required ? 'required' : 'optional'}
    onChange={(next) => onChange(next === 'required')}
    ariaLabel={ariaLabel}
    fullWidth={fullWidth}
    options={[
      { value: 'optional', label: 'Optional', title: 'Applicant may skip this field' },
      {
        value: 'required',
        label: (
          <span className="inline-flex items-center gap-1">
            <span
              className={`w-1.5 h-1.5 rounded-full ${
                required ? 'bg-amber-500' : 'bg-amber-500/60'
              }`}
            />
            <span>Required</span>
          </span>
        ),
        title: 'Applicant must complete this field',
      },
    ]}
  />
);
