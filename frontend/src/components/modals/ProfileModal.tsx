import React, { useState, useEffect } from 'react';
import { LogOut, ShieldCheck } from 'lucide-react';
import { User } from '../../types';
import { ActionButton } from '../shared/ActionButton';
import { AnimatedModal, ModalHeader } from '../shared/MotionPrimitives';
import { formatMissingFieldsMessage, getMissingFieldLabels } from '../../utils/formValidation';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentUser: User | null;
  onUpdateUser: (updated: User) => Promise<void> | void;
  onOpenSignOut: () => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

export const ProfileModal: React.FC<ProfileModalProps> = ({
  isOpen,
  onClose,
  currentUser,
  onUpdateUser,
  onOpenSignOut,
  showToast,
}) => {
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    role: '',
    desk: '',
  });
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    if (currentUser) {
      setFormData({
        name: currentUser.name || '',
        email: currentUser.email || '',
        role: currentUser.role || '',
        desk: currentUser.desk || '',
      });
    }
    setIsSaving(false);
  }, [currentUser, isOpen]);

  const handleSave = async () => {
    if (isSaving || !currentUser) return;
    const missingFields = getMissingFieldLabels([
      { label: 'Full Name', valid: Boolean(formData.name.trim()) },
      { label: 'Email Address', valid: Boolean(formData.email.trim()) },
    ]);
    if (missingFields.length > 0) {
      showToast('Validation Error', formatMissingFieldsMessage(missingFields), 'error');
      return;
    }
    setIsSaving(true);
    try {
      await onUpdateUser({
        ...currentUser,
        name: formData.name.trim(),
        email: formData.email.trim(),
        desk: formData.desk,
      });
      showToast('Profile Updated', 'Your profile details have been saved.', 'success');
      onClose();
    } catch {
      // Error toast is displayed by parent handler; keep modal open
    } finally {
      setIsSaving(false);
    }
  };

  const initials = (formData.name || 'User')
    .split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  return (
    <AnimatedModal
      isOpen={Boolean(isOpen && currentUser)}
      onBackdropClick={onClose}
      zIndexClass="z-50"
      backdropClassName="bg-[#060707]/50 backdrop-blur-[2px] flex items-center justify-center p-4 select-none"
      panelClassName="bg-white rounded-2xl popover-shadow max-w-md w-full border border-[#e8e7e2] overflow-hidden flex flex-col"
      ariaLabel="My Profile"
    >
      {currentUser && (
        <>
        <ModalHeader
          icon={<span className="text-[11px] font-bold text-[#0f5c56] bg-[#eef7f5] px-2 py-0.5 rounded-full">{initials}</span>}
          title="My Profile"
          subtitle="Account details & preferences"
          onClose={onClose}
          closeDisabled={isSaving}
        />

        {/* Form Body */}
        <div className="p-6 space-y-4 text-xs bg-[#fafaf8]">
          <div>
            <label className="block text-[#7c817f] font-medium mb-1">Full Legal Name</label>
            <input
              type="text"
              value={formData.name}
              onChange={(e) => setFormData({ ...formData, name: e.target.value })}
              className="w-full h-9 px-3 border border-[#e8e7e2] rounded-xl bg-white text-[#0e100f] font-semibold text-xs focus:border-[#0f5c56] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[#7c817f] font-medium mb-1">Email Address</label>
            <input
              type="email"
              value={formData.email}
              onChange={(e) => setFormData({ ...formData, email: e.target.value })}
              className="w-full h-9 px-3 border border-[#e8e7e2] rounded-xl bg-white text-[#0e100f] font-semibold text-xs focus:border-[#0f5c56] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[#7c817f] font-medium mb-1">System Role &amp; Clearance</label>
            <div className="px-3 py-2 bg-white border border-[#e8e7e2] rounded-xl text-[#0e100f] font-medium text-xs flex items-center justify-between">
              <span>{currentUser.role}</span>
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#0e100f] bg-[#fafaf8] px-2.5 py-0.5 rounded-full border border-[#e8e7e2]">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                <span>Active Session</span>
              </span>
            </div>
          </div>

          <div>
            <label className="block text-[#7c817f] font-medium mb-1">Assigned Recruitment Desk</label>
            <div className="px-3 py-2 bg-white border border-[#e8e7e2] rounded-xl text-[#555958] font-medium text-xs">
              {currentUser.desk || 'General Sourcing Desk'}
            </div>
          </div>

          <div className="p-3.5 bg-white border border-[#e8e7e2] rounded-xl space-y-1">
            <div className="flex items-center justify-between text-xs font-bold text-[#0e100f]">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-[#0f5c56]" />
                Rate Masking Status
              </span>
              <span
                className={`inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full font-medium border ${
                  currentUser.rateMasked
                    ? 'bg-[#f5f4f0] border-[#e8e7e2] text-[#555958]'
                    : 'bg-[#eef7f5] border-[#cde6df] text-[#0f5c56]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    currentUser.rateMasked ? 'bg-[#7c817f]' : 'bg-[#0f5c56]'
                  }`}
                />
                <span>{currentUser.rateMasked ? '•••• Masked' : 'Rates Visible'}</span>
              </span>
            </div>
            <p className="text-[11px] text-[#7c817f] leading-relaxed">
              {currentUser.rateMasked
                ? 'Sensitive client billing rates and gross margin numbers are hidden from view.'
                : 'Full commercial clearance is active on your profile.'}
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-between">
          <button
            onClick={() => {
              onClose();
              onOpenSignOut();
            }}
            className="text-rose-600 hover:text-rose-700 font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
          <ActionButton
            type="button"
            variant="primary"
            size="md"
            loading={isSaving}
            loadingText="Saving..."
            onClick={handleSave}
          >
            Save Changes
          </ActionButton>
        </div>
        </>
      )}
    </AnimatedModal>
  );
};

