import React from 'react';
import { LogOut } from 'lucide-react';
import { User } from '../../types';
import { AnimatedModal } from '../shared/MotionPrimitives';

interface SignOutModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  onConfirm: () => void;
}

export const SignOutModal: React.FC<SignOutModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onConfirm,
}) => {
  return (
    <AnimatedModal
      isOpen={Boolean(isOpen && currentUser)}
      onBackdropClick={onClose}
      zIndexClass="z-50"
      backdropClassName="bg-[#060707]/50 backdrop-blur-[2px] flex items-center justify-center p-4 select-none"
      panelClassName="bg-white rounded-2xl popover-shadow max-w-sm w-full border border-[#e8e7e2] overflow-hidden flex flex-col"
      ariaLabel="Sign Out Confirmation"
    >
      {currentUser && (
        <>
        <div className="p-6 text-center space-y-4">
          <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 border border-rose-200/80 flex items-center justify-center mx-auto">
            <LogOut className="w-4 h-4" />
          </div>

          <div>
            <h3 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">Sign Out of SquadPipe?</h3>
            <p className="text-xs text-[#7c817f] mt-1">
              You will be signed out of your current session as <strong className="text-[#0e100f]">{currentUser.name}</strong>.
            </p>
          </div>

          <div className="p-3 bg-[#fafaf8] rounded-xl border border-[#e8e7e2] text-left text-xs space-y-1">
            <div className="text-[11px] text-[#7c817f] uppercase font-semibold tracking-wider">
              Active Account
            </div>
            <div className="font-semibold text-[#0e100f]">{currentUser.name}</div>
            <div className="text-[11px] text-[#7c817f]">
              {currentUser.email} &bull; {currentUser.role}
            </div>
          </div>
        </div>

        <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
          <button
            onClick={onClose}
            className="h-9 px-4 border border-[#d5d4ce] rounded-full bg-white hover:bg-[#fafaf8] text-[#0e100f] text-xs font-semibold transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            onClick={onConfirm}
            className="h-9 px-4 rounded-full bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Yes, Sign Out</span>
          </button>
        </div>
        </>
      )}
    </AnimatedModal>
  );
};

