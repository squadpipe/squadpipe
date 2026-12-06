import React from 'react';
import { Loader2 } from 'lucide-react';

export type ActionButtonVariant = 'primary' | 'secondary' | 'spruce' | 'danger' | 'ghost';

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  /** Shows an inline spinner and disables clicks while an async action is in flight. */
  loading?: boolean;
  /** Optional label replacement displayed next to the spinner while loading. */
  loadingText?: React.ReactNode;
  /** Optional leading icon shown when not loading. */
  icon?: React.ReactNode;
  /** Optional pill button design variant matching SquadPipe's Obsidian/Warm Stone tokens. */
  variant?: ActionButtonVariant;
  /** Optional sizing preset when `variant` is set. */
  size?: 'xs' | 'sm' | 'md';
  /** Tailwind classes for the Loader2 spinner icon. */
  spinnerClassName?: string;
}

const VARIANT_CLASSES: Record<ActionButtonVariant, string> = {
  primary: 'rounded-full bg-[#0f5c56] hover:bg-[#0b4641] active:bg-[#083834] text-white font-semibold',
  secondary: 'rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] font-semibold',
  spruce: 'rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold',
  danger: 'rounded-full bg-rose-600 hover:bg-rose-700 text-white font-semibold',
  ghost: 'rounded-full text-[#555958] hover:text-[#0e100f] hover:bg-[#f5f4f0] font-semibold',
};

const SIZE_CLASSES: Record<'xs' | 'sm' | 'md', string> = {
  xs: 'h-7 px-3 text-[11px]',
  sm: 'h-8 px-3.5 text-xs',
  md: 'h-9 px-4 text-xs',
};

/**
 * Reusable action button with built-in loading spinner and double-click guard.
 */
export const ActionButton: React.FC<ActionButtonProps> = ({
  loading = false,
  loadingText,
  icon,
  variant,
  size = 'sm',
  spinnerClassName = 'w-3.5 h-3.5 animate-spin flex-shrink-0',
  disabled,
  type = 'button',
  className = '',
  children,
  ...rest
}) => {
  const resolvedVariant = variant ?? (/\bbg-/.test(className) ? undefined : 'primary');
  const variantClasses = resolvedVariant ? `${SIZE_CLASSES[size]} ${VARIANT_CLASSES[resolvedVariant]} transition-colors cursor-pointer whitespace-nowrap` : '';

  return (
    <button
      type={type}
      disabled={loading || disabled}
      aria-busy={loading || undefined}
      className={`inline-flex items-center justify-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${variantClasses} ${className}`}
      {...rest}
    >
      {loading ? <Loader2 className={spinnerClassName} /> : icon}
      <span>{loading && loadingText !== undefined ? loadingText : children}</span>
    </button>
  );
};
