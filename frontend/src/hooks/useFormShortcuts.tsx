import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Warning } from '@phosphor-icons/react';
import { AnimatedModal } from '../components/shared/MotionPrimitives';

interface UseFormShortcutsOptions {
  /** Tracks whether the current draft differs from its saved baseline. */
  isDirty: boolean;
  /** Disables submit shortcuts while a save request is already running. */
  isSubmitting?: boolean;
  /** Called on Cmd+S / Ctrl+S or Cmd+Enter / Ctrl+Enter. */
  onSubmit?: () => void;
}

/**
 * Adds Cmd+S / Cmd+Enter submit shortcuts plus browser & in-app dirty-leave protection
 * for dedicated full-page creation and edit workflows.
 */
export function useFormShortcuts({
  isDirty,
  isSubmitting = false,
  onSubmit,
}: UseFormShortcutsOptions) {
  const [showLeaveModal, setShowLeaveModal] = useState(false);
  const pendingActionRef = useRef<(() => void) | null>(null);
  const onSubmitRef = useRef(onSubmit);
  onSubmitRef.current = onSubmit;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's' || e.key === 'Enter') {
        if (!onSubmitRef.current || isSubmitting) return;
        e.preventDefault();
        onSubmitRef.current();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSubmitting]);

  useEffect(() => {
    if (!isDirty || isSubmitting) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, isSubmitting]);

  const guardNavigation = useCallback(
    (proceed: () => void) => {
      if (!isDirty || isSubmitting) {
        proceed();
        return;
      }
      pendingActionRef.current = proceed;
      setShowLeaveModal(true);
    },
    [isDirty, isSubmitting]
  );

  const confirmLeave = useCallback(() => {
    setShowLeaveModal(false);
    const next = pendingActionRef.current;
    pendingActionRef.current = null;
    next?.();
  }, []);

  const cancelLeave = useCallback(() => {
    setShowLeaveModal(false);
    pendingActionRef.current = null;
  }, []);

  return {
    showLeaveModal,
    guardNavigation,
    confirmLeave,
    cancelLeave,
  };
}

interface UnsavedChangesModalProps {
  isOpen: boolean;
  onConfirmLeave: () => void;
  onCancelLeave: () => void;
  title?: string;
  description?: string;
}

export const UnsavedChangesModal: React.FC<UnsavedChangesModalProps> = ({
  isOpen,
  onConfirmLeave,
  onCancelLeave,
  title = 'Discard unsaved changes?',
  description = 'You have unsaved edits on this form. Leaving now will discard changes you made since the last save.',
}) => (
  <AnimatedModal
    isOpen={isOpen}
    onBackdropClick={onCancelLeave}
    zIndexClass="z-[80]"
    panelClassName="bg-[#fafaf8] rounded-2xl popover-shadow max-w-md w-full border border-[#e8e7e2] overflow-hidden"
    ariaLabel={title}
  >
    <div className="px-6 py-5 bg-white border-b border-[#eeede7] flex items-start gap-3">
      <Warning className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" weight="duotone" />
      <div className="min-w-0 space-y-1">
        <h3 className="text-[15px] font-semibold text-[#0e100f] tracking-[-0.015em]">{title}</h3>
        <p className="text-xs text-[#555958] leading-relaxed">{description}</p>
      </div>
    </div>
    <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2 text-xs">
      <button
        type="button"
        onClick={onCancelLeave}
        className="h-8 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] text-[11px] font-semibold transition-colors cursor-pointer"
      >
        Keep Editing
      </button>
      <button
        type="button"
        onClick={onConfirmLeave}
        className="h-8 px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition-colors cursor-pointer"
      >
        Discard Changes
      </button>
    </div>
  </AnimatedModal>
);
