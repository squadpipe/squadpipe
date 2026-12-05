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

      {/* Top Scrollable Configuration Fields + Sticky Bottom Message Composer */}
      <form onSubmit={handleSubmit} className="flex-1 flex flex-col min-h-0">
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {/* Request Topic Cards */}
          <section className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                Request Topic
              </div>
              <span className="text-[10px] text-slate-400">
                Select what fits best
              </span>
            </div>

            <div className={`grid gap-2 ${availableOptions.length > 1 ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              {availableOptions.map((option, idx) => {
                const active = requestType === option.value;
                const spanFull =
                  availableOptions.length > 1 &&
                  availableOptions.length % 2 === 1 &&
                  idx === availableOptions.length - 1;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => setRequestType(option.value)}
                    className={`text-left px-3 py-2.5 rounded-xl border transition-all cursor-pointer flex items-start justify-between gap-2.5 ${
                      spanFull ? 'sm:col-span-2' : ''
                    } ${
                      active
                        ? 'border-brand-500 bg-brand-50/70 ring-1 ring-brand-500/20 shadow-xs'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70'
                    }`}
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div
                        className={`text-xs font-semibold leading-snug ${
                          active ? 'text-brand-950' : 'text-slate-800'
                        }`}
                      >
                        {option.label}
                      </div>
                      <p
                        className={`text-[11px] leading-snug line-clamp-2 ${
                          active ? 'text-brand-800/80' : 'text-slate-500'
                        }`}
                      >
                        {option.description}
                      </p>
                    </div>
                    {active ? (
                      <CheckCircle2 className="w-4 h-4 text-brand-600 shrink-0 mt-0.5" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="w-4 h-4 rounded-full border border-slate-300 shrink-0 mt-0.5"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* Optional Quotas & Contact Info */}
          <section className="rounded-xl border border-slate-200/80 bg-slate-50/60 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-slate-700 uppercase tracking-wider">
                  {showCapacityInputs ? 'Quotas & Contact' : 'Contact Info'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-slate-200/80 text-slate-600 text-[10px] font-semibold">
                  Optional
                </span>
              </div>
              <span className="text-[10px] text-slate-400">
                {showCapacityInputs ? 'Leave blank if unchanged' : 'For urgent callbacks'}
              </span>
            </div>

            {showCapacityInputs && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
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
                  <div className="grid grid-cols-3 h-8 p-0.5 rounded-lg bg-slate-200/70 border border-slate-200">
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
                {!showCapacityInputs && (
                  <p className="mt-1.5 text-[11px] text-slate-500 leading-snug">
                    Include a phone number if you would like our support team to call you directly.
                  </p>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Sticky Bottom Message Composer + Actions */}
        <div className="shrink-0 border-t border-slate-200/80 bg-slate-50/80 px-5 pt-3.5 pb-4 space-y-2.5">
          {errorMsg && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 flex items-start gap-2 text-rose-800 text-[11px]">
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="account-request-message"
                className="text-[11px] font-bold text-slate-700 uppercase tracking-wider"
              >
                Message &amp; Details <span className="text-rose-500">*</span>
              </label>
              <span className="tabular-nums font-mono text-[10px] text-slate-400">
                {message.trim().length} / 4000
              </span>
            </div>
            <textarea
              id="account-request-message"
              rows={4}
              maxLength={4000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={selectedMeta.placeholder}
              className="w-full min-h-[96px] max-h-44 p-3 rounded-xl border border-slate-200 bg-white text-slate-900 text-xs leading-relaxed focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500 resize-y"
            />
          </div>

          <div className="flex items-center justify-between gap-2.5 pt-0.5">
            <span className="text-[11px] text-slate-500">
              Replies typically arrive within 1 business day.
            </span>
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
                className="h-8 px-4 rounded-lg bg-brand-600 hover:bg-brand-700 disabled:opacity-60 text-white font-semibold text-xs inline-flex items-center gap-1.5 shadow-xs cursor-pointer transition-colors"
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
        </div>
      </form>
    </AnimatedDrawer>
  );
};
