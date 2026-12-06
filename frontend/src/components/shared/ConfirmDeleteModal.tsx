import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, ShieldAlert, Trash2 } from 'lucide-react';
import { ActionButton } from './ActionButton';
import { AnimatedModal } from './MotionPrimitives';

interface ConfirmDeleteModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  description: React.ReactNode;
  warningText?: string;
  confirmLabel?: string;
  loadingText?: string;
  blockedMessage?: React.ReactNode;
  blockedActionLabel?: string;
  onBlockedAction?: () => void;
  onConfirm?: () => Promise<void> | void;
}

/**
 * Reusable confirmation popup dialog for destructive delete or detach actions.
 */
export const ConfirmDeleteModal: React.FC<ConfirmDeleteModalProps> = ({
  isOpen,
  onClose,
  title,
  description,
  warningText = 'This action cannot be undone.',
  confirmLabel = 'Confirm Delete',
  loadingText = 'Deleting...',
  blockedMessage,
  blockedActionLabel,
  onBlockedAction,
  onConfirm,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);
  const isBlocked = Boolean(blockedMessage);

  const handleConfirm = async () => {
    if (isDeleting || isBlocked || !onConfirm) return;
    setIsDeleting(true);
    try {
      await onConfirm();
      onClose();
    } catch {
      onClose();
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AnimatedModal
      isOpen={isOpen}
      onBackdropClick={() => !isDeleting && onClose()}
      zIndexClass="z-50"
      panelClassName="bg-white rounded-2xl popover-shadow max-w-md w-full border border-[#e8e7e2] overflow-hidden flex flex-col"
      ariaLabel={title}
    >
      <div className="p-6">
        <div className="flex items-start gap-3.5">
          <div
            className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 border ${
              isBlocked
                ? 'bg-amber-50 text-amber-600 border-amber-200'
                : 'bg-rose-50 text-rose-600 border-rose-200'
            }`}
          >
            {isBlocked ? (
              <ShieldAlert className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
          </div>
          <div className="space-y-1.5 min-w-0">
            <h3 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">{title}</h3>
            {isBlocked ? (
              <p className="text-xs text-[#555958] leading-relaxed">{blockedMessage}</p>
            ) : (
              <>
                <p className="text-xs text-[#7c817f] leading-relaxed">{description}</p>
                {warningText && (
                  <p className="text-[11px] text-rose-600 font-medium pt-0.5">{warningText}</p>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      <div className="px-6 py-3.5 border-t border-[#e8e7e2] bg-[#f5f4f0] flex items-center justify-end gap-2.5">
        <button
          type="button"
          disabled={isDeleting}
          onClick={onClose}
          className="h-9 px-4 text-xs font-semibold text-[#0e100f] bg-white border border-[#d5d4ce] hover:bg-[#fafaf8] disabled:opacity-60 rounded-full transition-colors cursor-pointer"
        >
          {isBlocked ? 'Close' : 'Cancel'}
        </button>

        {isBlocked ? (
          blockedActionLabel &&
          onBlockedAction && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onBlockedAction();
              }}
              className="h-9 px-4 text-xs font-semibold bg-[#0f5c56] hover:bg-[#0b4641] text-white rounded-full transition-colors cursor-pointer inline-flex items-center gap-1.5"
            >
              <span>{blockedActionLabel}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )
        ) : (
          <ActionButton
            type="button"
            variant="danger"
            loading={isDeleting}
            loadingText={loadingText}
            icon={<Trash2 className="w-3.5 h-3.5" />}
            onClick={handleConfirm}
          >
            {confirmLabel}
          </ActionButton>
        )}
      </div>
    </AnimatedModal>
  );
};
