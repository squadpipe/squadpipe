import React, { useState } from 'react';
import { AlertTriangle, Lock, Trash2 } from 'lucide-react';
import { Requirement } from '../../types';
import { AnimatedModal } from './MotionPrimitives';
import { ActionButton } from './ActionButton';
import { StatusBadge } from './StatusBadge';

interface DeleteRequirementModalProps {
  requirement: Requirement | null;
  onClose: () => void;
  onDeleteReq?: (req: Requirement) => Promise<void> | void;
  onViewPlacedConsultants?: (req: Requirement) => void;
}

/**
 * Shared delete-requirement guard modal: blocks deletion while billable consultants
 * are attached and routes directly to the Placed Candidates tab when clicked.
 */
export const DeleteRequirementModal: React.FC<DeleteRequirementModalProps> = ({
  requirement,
  onClose,
  onDeleteReq,
  onViewPlacedConsultants,
}) => {
  const [isDeleting, setIsDeleting] = useState(false);

  const activePlacedCount =
    requirement?.filledPositions ?? requirement?.activePlacements?.length ?? 0;
  const hasBillable = activePlacedCount > 0;
  const activePlacementList = requirement?.activePlacements || [];

  return (
    <AnimatedModal
      isOpen={Boolean(requirement)}
      onBackdropClick={() => {
        if (!isDeleting) onClose();
      }}
      zIndexClass="z-50"
      panelClassName="bg-white rounded-2xl max-w-md w-full border border-[#e8e7e2] popover-shadow overflow-hidden flex flex-col"
      ariaLabel={hasBillable ? 'Protected Active Billable Requirement' : 'Delete Requirement'}
    >
      {requirement && (
        <>
          <div className="p-6">
            <div className="flex items-start gap-3.5">
              <div
                className={`w-9 h-9 rounded-full border flex items-center justify-center flex-shrink-0 ${
                  hasBillable
                    ? 'bg-amber-50 border-amber-200 text-amber-600'
                    : 'bg-rose-50 border-rose-200 text-rose-600'
                }`}
              >
                {hasBillable ? (
                  <Lock className="w-4 h-4" />
                ) : (
                  <AlertTriangle className="w-4 h-4" />
                )}
              </div>
              <div className="space-y-1.5 min-w-0 flex-1">
                <h3 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">
                  {hasBillable ? 'Protected: Active Billable Requirement' : 'Delete Requirement?'}
                </h3>
                {hasBillable ? (
                  <>
                    <p className="text-xs text-[#555958] leading-relaxed">
                      <span className="font-bold text-[#0e100f]">{requirement.code}</span> (
                      {requirement.opportunityTitle}) currently has{' '}
                      <span className="font-bold text-amber-700">
                        {activePlacedCount} active billable consultant
                        {activePlacedCount === 1 ? '' : 's'}
                      </span>
                      . To protect billing records and submission audit history, release all placed
                      consultant(s) before deleting this requirement.
                    </p>
                    {activePlacementList.length > 0 && (
                      <div className="pt-1 flex flex-wrap gap-1.5">
                        {activePlacementList.map((pl) => (
                          <StatusBadge
                            key={pl.id}
                            tone="emerald"
                            size="xs"
                            label={pl.resourceName}
                          />
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <p className="text-xs text-[#7c817f] leading-relaxed">
                      Are you sure you want to permanently remove{' '}
                      <span className="font-bold text-[#0e100f]">{requirement.code}</span> —{' '}
                      <span className="font-semibold text-[#0e100f]">
                        {requirement.opportunityTitle}
                      </span>{' '}
                      at{' '}
                      <span className="font-semibold text-[#0e100f]">{requirement.companyName}</span>?
                    </p>
                    <p className="text-[11px] text-rose-600 font-medium pt-0.5">
                      This action cannot be undone and removes linked submission records.
                    </p>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="px-6 py-3.5 border-t border-[#e8e7e2] bg-[#f5f4f0] flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isDeleting}
              onClick={onClose}
              className="h-9 px-4 text-xs font-semibold text-[#0e100f] bg-white border border-[#d5d4ce] hover:bg-[#fafaf8] disabled:opacity-60 rounded-full transition-colors cursor-pointer"
            >
              {hasBillable ? 'Close' : 'Cancel'}
            </button>
            {hasBillable && onViewPlacedConsultants ? (
              <button
                type="button"
                onClick={() => {
                  const target = requirement;
                  onClose();
                  onViewPlacedConsultants(target);
                }}
                className="h-9 px-4 text-xs font-semibold bg-[#0f5c56] hover:bg-[#0b4641] text-white rounded-full transition-colors cursor-pointer"
              >
                View Placed Consultants &rarr;
              </button>
            ) : !hasBillable ? (
              <ActionButton
                type="button"
                variant="danger"
                loading={isDeleting}
                loadingText="Deleting..."
                icon={<Trash2 className="w-3.5 h-3.5" />}
                onClick={async () => {
                  if (isDeleting) return;
                  setIsDeleting(true);
                  try {
                    if (onDeleteReq) await onDeleteReq(requirement);
                    onClose();
                  } catch {
                    onClose();
                  } finally {
                    setIsDeleting(false);
                  }
                }}
              >
                Delete Requisition
              </ActionButton>
            ) : null}
          </div>
        </>
      )}
    </AnimatedModal>
  );
};
