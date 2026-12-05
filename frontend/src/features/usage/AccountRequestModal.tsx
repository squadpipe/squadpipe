import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { AnimatedDrawer } from '../../components/shared/MotionPrimitives';
import type { AccountRequestRecord, AccountRequestType } from './billingTypes';

interface AccountRequestModalProps {
  open: boolean;
  initialRequestType: AccountRequestType;
  currentPlanName: string;
  isCustomAgreement: boolean;
  allowBillingRequests?: boolean;
  onClose: () => void;
  onSubmitted: (created: AccountRequestRecord) => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

const REQUEST_TYPE_OPTIONS: Array<{
  value: AccountRequestType;
  label: string;
  description: string;
  placeholder: string;
}> = [
  {
    value: 'PLAN_ADJUSTMENT',
    label: 'Adjust Limits / Renewal',
    description: 'Modify team seats, candidate limits, monthly AI credits, or renewal terms.',
    placeholder:
      'Tell us how many seats, candidate capacity, or monthly AI credits you need and any renewal timeline...',
  },
  {
    value: 'CUSTOM_QUOTE',
    label: 'Custom Plan Quote',
    description: 'Request tailored enterprise pricing, custom quotas, or dedicated contract terms.',
    placeholder:
      'Share your agency size, target go-live date, compliance needs, or preferred billing structure...',
  },
  {
    value: 'BILLING_INVOICE',
    label: 'Invoice / Contract',
    description: 'Request an updated invoice, PO reference, payment confirmation, or receipt.',
    placeholder:
      'Include your PO/invoice reference number or billing details our finance team should update...',
  },
  {
    value: 'SWITCH_TO_AUTOMATIC',
    label: 'Switch Billing Mode',
    description: 'Coordinate moving between custom invoicing and automatic card billing.',
    placeholder:
      'Let us know which plan tier or effective date you prefer for switching billing mode...',
  },
  {
    value: 'GENERAL_SUPPORT',
    label: 'General Support',
    description: 'Report a workspace issue, bug, onboarding question, or team support request.',
    placeholder:
      'Describe what you were trying to do, any error message you saw, and how we can help...',
  },
];

const INTERVAL_OPTIONS: Array<{ value: 'monthly' | 'annual' | 'custom'; label: string }> = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'annual', label: 'Annual' },
  { value: 'custom', label: 'Custom' },
];

export const AccountRequestModal: React.FC<AccountRequestModalProps> = ({
  open,
  initialRequestType,
  currentPlanName,
  isCustomAgreement,
  allowBillingRequests = true,
  onClose,
  onSubmitted,
  showToast,
}) => {
  const [requestType, setRequestType] = useState<AccountRequestType>(initialRequestType);
  const [preferredInterval, setPreferredInterval] = useState<'monthly' | 'annual' | 'custom'>('monthly');
  const [requestedSeats, setRequestedSeats] = useState('');
  const [requestedCandidates, setRequestedCandidates] = useState('');
  const [requestedAiCredits, setRequestedAiCredits] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRequestType(allowBillingRequests ? initialRequestType : 'GENERAL_SUPPORT');
    setPreferredInterval('monthly');
    setRequestedSeats('');
    setRequestedCandidates('');
    setRequestedAiCredits('');
    setContactPhone('');
    setMessage('');
    setErrorMsg(null);
  }, [open, initialRequestType, allowBillingRequests]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, submitting, onClose]);

  const availableOptions = allowBillingRequests
    ? REQUEST_TYPE_OPTIONS
    : REQUEST_TYPE_OPTIONS.filter((opt) => opt.value === 'GENERAL_SUPPORT');

  const selectedMeta =
    availableOptions.find((item) => item.value === requestType) || availableOptions[0];

  const showCapacityInputs =
    allowBillingRequests &&
    (requestType === 'PLAN_ADJUSTMENT' || requestType === 'CUSTOM_QUOTE');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedMessage = message.trim();
    if (trimmedMessage.length < 10) {
      setErrorMsg('Please write at least 10 characters so our team knows how to help.');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await apiClient.post('/billing/account-requests', {
        requestType,
        preferredInterval: showCapacityInputs ? preferredInterval : null,
        requestedSeats:
          showCapacityInputs && requestedSeats.trim()
            ? Number(requestedSeats.trim())
            : null,
        requestedCandidates:
          showCapacityInputs && requestedCandidates.trim()
            ? Number(requestedCandidates.trim())
            : null,
        requestedAiCredits:
          showCapacityInputs && requestedAiCredits.trim()
            ? Number(requestedAiCredits.trim())
            : null,
        contactPhone: contactPhone.trim() || null,
        message: trimmedMessage,
      });

      const created: AccountRequestRecord | undefined = res.data?.data;
      showToast(
        'Ticket Submitted',
        res.data?.message || 'Our team has received your ticket and will respond shortly.',
        'success'
      );
      if (created) {
        onSubmitted(created);
      }
      onClose();
    } catch (err: any) {
      setErrorMsg(
        err?.response?.data?.message || err?.message || 'Unable to submit ticket. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AnimatedDrawer
      isOpen={open}
      onBackdropClick={() => !submitting && onClose()}
      zIndexClass="z-[120]"
      backdropClassName="bg-slate-900/40 backdrop-blur-[1px] flex justify-end pl-6"
      panelClassName="bg-white h-full w-full max-w-[520px] border-l border-slate-200 shadow-2xl flex flex-col overflow-hidden text-xs"
      ariaLabel={isCustomAgreement ? 'Contact Your Account Team' : 'Submit Support or Account Ticket'}
    >
      {/* Lean Right-Drawer Header */}
      <div className="px-5 py-3.5 border-b border-slate-100 flex items-center justify-between gap-3 bg-white shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-brand-50 border border-brand-100 flex items-center justify-center text-brand-700 shrink-0">
            <MessageSquare className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-sm font-bold text-slate-900">
                {isCustomAgreement ? 'Contact Your Account Team' : 'Open Support / Billing Ticket'}
              </h3>
              <span className="px-2 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 text-[10px] font-semibold whitespace-nowrap">
                {currentPlanName}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              Track responses anytime in Help &amp; Support and via email.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={submitting}
          onClick={onClose}
          aria-label="Close sidebar"
          className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer shrink-0 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Lean Scrollable Form: Topic Pills -> Visible Message Box -> Compact Optional Specs */}
      <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 flex items-start gap-2 text-rose-800 text-[11px]">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Section 1: Compact Topic Pills */}
          <section className="space-y-2">
            <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
              1. Request Topic
            </div>

            <div className="flex flex-wrap gap-1.5">
              {availableOptions.map((option) => {
                const active = requestType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setRequestType(option.value)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[11px] font-semibold transition-all cursor-pointer ${
                      active
                        ? 'border-brand-500 bg-brand-50 text-brand-900 shadow-xs'
                        : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    {active && <CheckCircle2 className="w-3 h-3 text-brand-600 shrink-0" />}
                    <span>{option.label}</span>
                  </button>
                );
              })}
            </div>

            <p className="text-[11px] text-slate-500 leading-snug">{selectedMeta.description}</p>
          </section>

          {/* Section 2: Message Box Immediately Visible */}
          <section className="pt-3 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                2. Message &amp; Details <span className="text-rose-500">*</span>
              </label>
              <span className="tabular-nums font-mono text-[10px] text-slate-400">
                {message.trim().length} / 4000
              </span>
            </div>
            <textarea
              rows={5}
              maxLength={4000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={selectedMeta.placeholder}
              className="w-full min-h-[116px] p-3 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs leading-relaxed focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500 resize-y"
            />
          </section>

          {/* Section 3: Compact Optional Quotas / Contact */}
          <section className="pt-3 border-t border-slate-100 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                {showCapacityInputs ? '3. Quotas & Contact (Optional)' : '3. Contact Info (Optional)'}
              </div>
              {showCapacityInputs && (
                <span className="text-[10px] text-slate-400">Leave blank if unchanged</span>
              )}
            </div>

            {showCapacityInputs && (
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Team Seats
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={requestedSeats}
                    onChange={(e) => setRequestedSeats(e.target.value)}
                    placeholder="e.g. 25"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Candidates
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10000000}
                    value={requestedCandidates}
                    onChange={(e) => setRequestedCandidates(e.target.value)}
                    placeholder="e.g. 50000"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    AI Credits / mo
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100000000}
                    value={requestedAiCredits}
                    onChange={(e) => setRequestedAiCredits(e.target.value)}
                    placeholder="e.g. 15000"
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-900 font-mono text-xs focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
                  />
                </div>
              </div>
            )}

            <div className={`grid gap-2.5 ${showCapacityInputs ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              {showCapacityInputs && (
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Preferred Cycle
                  </label>
                  <div className="grid grid-cols-3 h-8 p-0.5 rounded-lg bg-slate-100 border border-slate-200">
                    {INTERVAL_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPreferredInterval(opt.value)}
                        className={`h-full rounded-md text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                          preferredInterval === opt.value
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Phone Number
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={contactPhone}
                  onChange={(e) => setContactPhone(e.target.value)}
                  placeholder="+1 555-0199"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
                />
              </div>
            </div>
          </section>
        </div>

        {/* Sticky Lean Footer */}
        <div className="px-5 py-3 bg-slate-50 border-t border-slate-200/80 flex items-center justify-between gap-2.5 shrink-0">
          <span className="text-[10px] text-slate-500">Replies typically arrive within 1 business day.</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="h-8 px-3.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-semibold text-xs cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-8 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer transition-colors"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Sending...</span>
                </>
              ) : (
                <>
                  <Send className="w-3.5 h-3.5" />
                  <span>Send Request</span>
                </>
              )}
            </button>
          </div>
        </div>
      </form>
    </AnimatedDrawer>
  );
};
