import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Calendar,
  Check,
  Clock,
  Coins,
  Eye,
  EyeOff,
  Globe,
  LocateFixed,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { User } from '../../types';
import { ActionButton } from '../../components/shared/ActionButton';
import { BrandLogo } from '../../components/shared/BrandMark';
import { CustomSelect, CustomSelectOption } from '../../components/shared/CustomSelect';
import { FormField } from '../../components/shared/FormField';
import { APPLE_EASE } from '../../components/shared/MotionPrimitives';
import { getCurrencyMeta, getCurrencySelectOptions, setWorkspaceCurrency } from '../../utils/currency';
import {
  detectBrowserTimezone,
  formatTimezonePreview,
  getTimezoneSelectOptions,
  normalizeTimezoneValue,
} from '../../utils/timezones';
import { setWorkspaceBrand, setWorkspacePolicies } from '../../utils/workspaceBrand';
import {
  getDefaultRateMaskForRole,
  USER_DESK_OPTIONS,
  USER_ROLE_SELECT_OPTIONS,
} from '../user-management/userUtils';

interface TenantOnboardingPageProps {
  currentUser: User;
  onCompleteOnboarding: (updates?: { agencyName?: string }) => void;
  onSignOut: () => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

interface OnboardingInviteRow {
  localId: string;
  name: string;
  email: string;
  role: string;
  desk: string;
  rateMasked: boolean;
  rateManuallySet: boolean;
}

const DATE_FORMAT_OPTIONS: CustomSelectOption[] = [
  {
    value: 'MM/DD/YYYY',
    label: 'MM/DD/YYYY',
    description: 'US & North America (11/21/2026)',
  },
  {
    value: 'DD/MM/YYYY',
    label: 'DD/MM/YYYY',
    description: 'UK, Europe & India (21/11/2026)',
  },
  {
    value: 'YYYY-MM-DD',
    label: 'YYYY-MM-DD',
    description: 'ISO 8601 standard (2026-11-21)',
  },
];

const PAYMENT_TERMS_OPTIONS: CustomSelectOption[] = [
  { value: 'Net 15 Days', label: 'Net 15 Days', description: 'Accelerated invoice turnaround' },
  { value: 'Net 30 Days', label: 'Net 30 Days', description: 'Standard staffing agency terms' },
  { value: 'Net 45 Days', label: 'Net 45 Days', description: 'Mid-market & MSP terms' },
  { value: 'Net 60 Days', label: 'Net 60 Days', description: 'Enterprise vendor terms' },
];

const MONTHLY_HOURS_OPTIONS: CustomSelectOption[] = [
  { value: '160', label: '160 hrs / month', description: 'Standard 40 hrs/wk × 4 weeks' },
  { value: '168', label: '168 hrs / month', description: '21 working days × 8 hrs' },
  { value: '173', label: '173 hrs / month', description: '52-week annual average' },
];

const STEPS = [
  {
    id: 1 as const,
    shortTitle: 'Agency',
    title: 'Create your agency workspace',
    description: 'Brand identity, desk email, and office contact details.',
    icon: Building2,
  },
  {
    id: 2 as const,
    shortTitle: 'Locale & Billing',
    title: 'Localization & billing setup',
    description: 'Timezone, date format, currency, and payment terms.',
    icon: Globe,
  },
  {
    id: 3 as const,
    shortTitle: 'Team',
    title: 'Invite your recruiting team',
    description: 'Add recruiters with assigned desks, roles, and rate access.',
    icon: Users,
  },
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function createInviteDraft(): OnboardingInviteRow {
  const role = 'Technical Recruiter';
  return {
    localId: `onb_inv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: '',
    email: '',
    role,
    desk: 'US IT Contract (C2C & W2)',
    rateMasked: getDefaultRateMaskForRole(role),
    rateManuallySet: false,
  };
}

/**
 * Clean centered Warm Stone & Obsidian SaaS tenant onboarding wizard displayed after OTP verification.
 */
export const TenantOnboardingPage: React.FC<TenantOnboardingPageProps> = ({
  currentUser,
  onCompleteOnboarding,
  onSignOut,
  showToast,
}) => {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [hydrating, setHydrating] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Step 1: Agency Profile
  const [agencyName, setAgencyName] = useState(currentUser.agencyName || '');
  const [legalEntityName, setLegalEntityName] = useState('');
  const [website, setWebsite] = useState('');
  const [headquarters, setHeadquarters] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [supportPhone, setSupportPhone] = useState('');

  // Step 2: Regional Localization & Operational Defaults
  const [timezone, setTimezone] = useState(() => detectBrowserTimezone());
  const [dateFormat, setDateFormat] = useState('MM/DD/YYYY');
  const [currency, setCurrency] = useState('USD ($)');
  const [defaultPaymentTerms, setDefaultPaymentTerms] = useState('Net 30 Days');
  const [standardMonthlyHours, setStandardMonthlyHours] = useState(160);

  // Step 3: Optional Team Invites
  const [inviteRows, setInviteRows] = useState<OnboardingInviteRow[]>(() => [createInviteDraft()]);
  const [inviteAttempted, setInviteAttempted] = useState(false);

  useEffect(() => {
    let active = true;
    apiClient
      .get('/settings')
      .then((res) => {
        if (!active) return;
        const g = res.data?.data?.general;
        if (!g) return;
        if (g.agencyName) setAgencyName(String(g.agencyName));
        if (g.legalEntityName) setLegalEntityName(String(g.legalEntityName));
        if (g.website) setWebsite(String(g.website));
        if (g.headquarters) setHeadquarters(String(g.headquarters));
        if (g.supportEmail) setSupportEmail(String(g.supportEmail));
        if (g.supportPhone) setSupportPhone(String(g.supportPhone));
        if (g.timezone) setTimezone(normalizeTimezoneValue(g.timezone));
        if (g.dateFormat) setDateFormat(String(g.dateFormat));
        if (g.currency) setCurrency(String(g.currency));
        if (g.defaultPaymentTerms) setDefaultPaymentTerms(String(g.defaultPaymentTerms));
        if (g.standardMonthlyHours) {
          setStandardMonthlyHours(Number(g.standardMonthlyHours) || 160);
        }
      })
      .catch(() => {
        // Proceed with signup defaults when settings fetch fails
      })
      .finally(() => {
        if (active) setHydrating(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const timezoneOptions = useMemo(() => getTimezoneSelectOptions(timezone), [timezone]);
  const currencyOptions = useMemo(() => getCurrencySelectOptions(currency), [currency]);
  const tzPreview = useMemo(
    () => formatTimezonePreview(timezone, dateFormat),
    [timezone, dateFormat]
  );
  const currencyMeta = useMemo(() => getCurrencyMeta(currency), [currency]);

  const buildGeneralPayload = (completed: boolean) => ({
    agencyName: agencyName.trim() || currentUser.agencyName || 'SquadPipe Staffing',
    legalEntityName: legalEntityName.trim(),
    website: website.trim(),
    headquarters: headquarters.trim(),
    supportEmail: supportEmail.trim(),
    supportPhone: supportPhone.trim(),
    timezone: normalizeTimezoneValue(timezone),
    dateFormat,
    currency,
    defaultPaymentTerms,
    standardMonthlyHours: Number(standardMonthlyHours) || 160,
    onboardingCompleted: completed,
  });

  const persistProgress = async (completed: boolean) => {
    const payload = buildGeneralPayload(completed);
    const res = await apiClient.put('/settings/general', payload);
    const saved = res.data?.data || payload;
    setWorkspaceBrand(saved);
    setWorkspacePolicies(saved);
    setWorkspaceCurrency(saved.currency || payload.currency);
    return saved;
  };

  const handleContinueFromStep1 = async () => {
    if (submitting) return;
    if (!agencyName.trim()) {
      showToast('Agency Name Required', 'Please enter your agency display name.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      await persistProgress(false);
      setStep(2);
    } catch (err: any) {
      showToast(
        'Save Failed',
        err?.response?.data?.message || 'Could not save agency details.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleContinueFromStep2 = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await persistProgress(false);
      setStep(3);
    } catch (err: any) {
      showToast(
        'Save Failed',
        err?.response?.data?.message || 'Could not save localization settings.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleFinishAndEnterWorkspace = async (options?: { skipInvites?: boolean }) => {
    if (submitting) return;

    const filledInvites = options?.skipInvites
      ? []
      : inviteRows.filter((r) => Boolean(r.name.trim() || r.email.trim()));

    if (filledInvites.length > 0) {
      const seen = new Set<string>([currentUser.email.trim().toLowerCase()]);
      for (let i = 0; i < filledInvites.length; i++) {
        const row = filledInvites[i];
        const em = row.email.trim().toLowerCase();
        if (!row.name.trim() || !EMAIL_PATTERN.test(em)) {
          setInviteAttempted(true);
          showToast(
            'Check Teammate Details',
            `Please enter both full name and a valid work email for invite #${i + 1}, or skip invites.`,
            'error'
          );
          return;
        }
        if (seen.has(em)) {
          setInviteAttempted(true);
          showToast(
            'Duplicate Email',
            `"${em}" appears more than once or matches your own email.`,
            'error'
          );
          return;
        }
        seen.add(em);
      }
    }

    setInviteAttempted(false);
    setSubmitting(true);
    try {
      let sentCount = 0;
      if (filledInvites.length > 0) {
        const inviteRes = await apiClient.post('/users/invite/batch', {
          members: filledInvites.map((r) => ({
            name: r.name.trim(),
            email: r.email.trim().toLowerCase(),
            role: r.role,
            desk: r.desk,
            rateMasked: r.rateMasked,
          })),
        });
        const results = Array.isArray(inviteRes.data?.data?.results)
          ? inviteRes.data.data.results
          : [];
        sentCount = results.filter((r: any) => r.ok).length;
      }

      const saved = await persistProgress(true);
      showToast(
        'Workspace Ready',
        sentCount > 0
          ? `${saved.agencyName || 'Workspace'} is configured and ${sentCount} team invite${sentCount === 1 ? '' : 's'} created.`
          : `${saved.agencyName || 'Your workspace'} is ready! You can adjust settings anytime.`,
        'success'
      );
      onCompleteOnboarding({ agencyName: saved.agencyName || agencyName.trim() });
    } catch (err: any) {
      showToast(
        'Setup Issue',
        err?.response?.data?.message || err?.message || 'Could not finish onboarding.',
        'error'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const updateInviteRow = (
    localId: string,
    updater: (prev: OnboardingInviteRow) => OnboardingInviteRow
  ) => {
    setInviteRows((prev) => prev.map((r) => (r.localId === localId ? updater(r) : r)));
  };

  const filledInviteCount = inviteRows.filter((r) => Boolean(r.name.trim() || r.email.trim())).length;

  const inputClass =
    'w-full h-9 px-3 bg-white border border-[#e8e7e2] rounded-xl text-xs text-[#0e100f] placeholder:text-[#7c817f] hover:border-[#d5d4ce] focus:border-[#0f5c56] focus:ring-2 focus:ring-[#0f5c56]/15 focus:outline-none transition-colors';

  return (
    <div className="min-h-screen w-full bg-[#fafaf8] text-[#0e100f] flex flex-col">
      {/* Minimal Full-Width Top Bar (Warm Stone Option 1) */}
      <header className="w-full border-b border-[#e8e7e2] bg-[#f5f4f0]/95 backdrop-blur-md sticky top-0 z-20 shrink-0">
        <div className="w-full px-6 sm:px-10 lg:px-12 h-12 flex items-center justify-between gap-4">
          <BrandLogo size="sm" surface="light" className="shrink-0" />

          <div className="flex items-center gap-4 sm:gap-6 text-xs shrink-0">
            <span className="hidden md:inline text-[11px] text-[#7c817f]">
              Logged in as{' '}
              <strong className="font-semibold text-[#0e100f]">{currentUser.email}</strong>
            </span>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleFinishAndEnterWorkspace({ skipInvites: true })}
              className="text-[#555958] hover:text-[#0f5c56] text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#7c817f]" />
              <span>Skip to workspace</span>
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={onSignOut}
              className="text-[#555958] hover:text-[#0e100f] text-[11px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer disabled:opacity-50"
            >
              <LogOut className="w-3.5 h-3.5 text-[#7c817f]" />
              <span>Log out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Clean Centered Single-Column Wizard on Warm Stone Canvas */}
      <main className="flex-1 w-full px-4 sm:px-6 py-4 sm:py-5 flex flex-col">
        <div className="max-w-[660px] w-full mx-auto space-y-3 my-auto">
          {/* Horizontal Pill Stepper Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-wrap" role="tablist" aria-label="Onboarding steps">
              {STEPS.map((s) => {
                const Icon = s.icon;
                const isCompleted = step > s.id;
                const isCurrent = step === s.id;

                return (
                  <button
                    key={s.id}
                    type="button"
                    role="tab"
                    aria-selected={isCurrent}
                    disabled={submitting || hydrating}
                    onClick={() => setStep(s.id)}
                    aria-label={`Go to step ${s.id}: ${s.title}`}
                    className={`h-8 px-3.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 ${isCurrent
                        ? 'bg-[#0e100f] text-white shadow-xs'
                        : isCompleted
                          ? 'bg-white border border-[#e8e7e2] text-[#0e100f] hover:border-[#d5d4ce]'
                          : 'bg-white/75 border border-[#e8e7e2] text-[#7c817f] hover:text-[#0e100f]'
                      }`}
                  >
                    {isCompleted ? (
                      <Check className="w-3.5 h-3.5 text-[#0f5c56] stroke-[2.5]" />
                    ) : (
                      <Icon className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {s.id}. {s.shortTitle}
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="text-[11px] font-medium text-[#7c817f]">Step {step} of 3</span>
          </div>

          {/* Framed Crisp Pure White Wizard Card */}
          <div className="bg-white rounded-2xl border border-[#e8e7e2] shadow-[0_8px_30px_-16px_rgba(8,19,17,0.1)] p-5 sm:p-6">
            {hydrating ? (
              <div className="py-10 text-xs text-[#7c817f] text-center">
                Loading your workspace configuration...
              </div>
            ) : (
              <AnimatePresence mode="wait">
                <motion.div
                  key={step}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16, ease: APPLE_EASE }}
                  className="space-y-4"
                >
                  {/* STEP 1: AGENCY PROFILE */}
                  {step === 1 && (
                    <>
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0f5c56]">
                          Step 1 of 3
                        </div>
                        <h1 className="text-xl sm:text-[22px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-tight">
                          Create your agency workspace.{' '}
                          <span className="text-[#7c817f] font-medium">Set identity once.</span>
                        </h1>
                        <p className="text-xs text-[#7c817f] leading-relaxed">
                          Set up your agency identity and operations desk email used across client submittals, job portals, and team invitations.
                        </p>
                      </div>

                      <div className="space-y-3 text-xs">
                        <FormField label="Agency Display Name" htmlFor="onb-agency-name" required>
                          <input
                            id="onb-agency-name"
                            type="text"
                            value={agencyName}
                            onChange={(e) => setAgencyName(e.target.value)}
                            placeholder="e.g. Apex Staffing Solutions"
                            className={inputClass}
                          />
                        </FormField>

                        <FormField
                          label="Operations Desk Email"
                          htmlFor="onb-support-email"
                          hint={`Outbound submittals & invites display as ${agencyName.trim() || 'your agency'} (e.g. ${currentUser.name || 'Team'} via SquadPipe).`}
                        >
                          <input
                            id="onb-support-email"
                            type="email"
                            value={supportEmail}
                            onChange={(e) => setSupportEmail(e.target.value)}
                            placeholder="e.g. desk@your-agency.com"
                            className={inputClass}
                          />
                        </FormField>

                        <div className="pt-2.5 border-t border-[#eeede7] space-y-2.5">
                          <div className="text-[11px] font-semibold text-[#555958]">
                            Company &amp; Office Details{' '}
                            <span className="font-normal text-[#7c817f]">(optional)</span>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <FormField label="Legal Entity Name" htmlFor="onb-legal-entity">
                              <input
                                id="onb-legal-entity"
                                type="text"
                                value={legalEntityName}
                                onChange={(e) => setLegalEntityName(e.target.value)}
                                placeholder="e.g. Apex Staffing LLC"
                                className={inputClass}
                              />
                            </FormField>

                            <FormField label="Headquarters" htmlFor="onb-hq">
                              <input
                                id="onb-hq"
                                type="text"
                                value={headquarters}
                                onChange={(e) => setHeadquarters(e.target.value)}
                                placeholder="Austin, TX"
                                className={inputClass}
                              />
                            </FormField>

                            <FormField label="Company Website" htmlFor="onb-website">
                              <input
                                id="onb-website"
                                type="text"
                                value={website}
                                onChange={(e) => setWebsite(e.target.value)}
                                placeholder="https://your-agency.com"
                                className={inputClass}
                              />
                            </FormField>

                            <FormField label="Operations Phone" htmlFor="onb-support-phone">
                              <input
                                id="onb-support-phone"
                                type="text"
                                value={supportPhone}
                                onChange={(e) => setSupportPhone(e.target.value)}
                                placeholder="+1 (555) 010-9900"
                                className={inputClass}
                              />
                            </FormField>
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  {/* STEP 2: LOCALIZATION & BILLING */}
                  {step === 2 && (
                    <>
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#0f5c56]">
                            Step 2 of 3
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const detected = detectBrowserTimezone();
                              setTimezone(detected);
                              showToast('Timezone Detected', `Selected ${detected}`, 'success');
                            }}
                            className="h-7 px-3 rounded-full border border-[#e8e7e2] bg-[#fafaf8] hover:bg-[#f5f4f0] text-[11px] font-semibold text-[#0e100f] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                          >
                            <LocateFixed className="w-3 h-3 text-[#0f5c56]" />
                            <span>Detect My Timezone</span>
                          </button>
                        </div>
                        <h1 className="text-[22px] sm:text-[24px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-tight">
                          Set up localization &amp; billing.{' '}
                          <span className="text-[#7c817f] font-medium">Match your desk.</span>
                        </h1>
                        <p className="text-xs text-[#7c817f] leading-relaxed">
                          Configure your workspace timezone, date display, billing currency, and standard payment terms.
                        </p>
                      </div>

                      <div className="space-y-4 text-xs">
                        <FormField
                          label="Default Workspace Timezone"
                          rightSlot={
                            <span className="text-[11px] font-medium text-[#0f5c56] bg-[#eef7f5] border border-[#cde6df] px-2.5 py-0.5 rounded-full font-mono">
                              {tzPreview.liveTime} &middot; {tzPreview.offsetLabel}
                            </span>
                          }
                          hint={`${tzPreview.longName} (${tzPreview.iana})`}
                        >
                          <CustomSelect
                            value={timezone}
                            onChange={setTimezone}
                            ariaLabel="Default Workspace Timezone"
                            options={timezoneOptions}
                            searchable
                            minMenuWidth={360}
                            searchPlaceholder="Search city, country, UTC offset, or code (e.g. IST, New York, London)..."
                            emptySearchText="No matching timezone found"
                            prefixNode={<Clock className="w-3.5 h-3.5 text-[#7c817f] shrink-0" />}
                          />
                        </FormField>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <FormField label="Date Format" hint={`Today: ${tzPreview.formattedDate}`}>
                            <CustomSelect
                              value={dateFormat}
                              onChange={setDateFormat}
                              ariaLabel="Date Format"
                              options={DATE_FORMAT_OPTIONS}
                              prefixNode={<Calendar className="w-3.5 h-3.5 text-[#7c817f] shrink-0" />}
                            />
                          </FormField>

                          <FormField
                            label="Billing Currency"
                            hint={`${currencyMeta.name} (${currencyMeta.symbol})`}
                          >
                            <CustomSelect
                              value={currency}
                              onChange={setCurrency}
                              ariaLabel="Billing Currency"
                              options={currencyOptions}
                              searchable
                              minMenuWidth={300}
                              searchPlaceholder="Search currency, symbol, or country (e.g. USD, INR, ₹, Euro)..."
                              emptySearchText="No matching currency found"
                              prefixNode={<Coins className="w-3.5 h-3.5 text-[#7c817f] shrink-0" />}
                            />
                          </FormField>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                          <FormField label="Default Payment Terms">
                            <CustomSelect
                              value={defaultPaymentTerms}
                              onChange={setDefaultPaymentTerms}
                              ariaLabel="Default Payment Terms"
                              options={PAYMENT_TERMS_OPTIONS}
                            />
                          </FormField>

                          <FormField label="Monthly Hours Basis">
                            <CustomSelect
                              value={String(standardMonthlyHours)}
                              onChange={(val) => setStandardMonthlyHours(Number(val))}
                              ariaLabel="Monthly Hours Basis"
                              options={MONTHLY_HOURS_OPTIONS}
                            />
                          </FormField>
                        </div>
                      </div>

                      {/* 3-Card Guidance Summary mirroring Step 2 bottom section */}
                      <div className="pt-2 space-y-2.5">
                        <div className="text-[11px] font-semibold text-[#555958]">
                          Guidance
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                          <div className="p-3.5 rounded-2xl border border-[#e8e7e2] bg-[#fafaf8] space-y-1">
                            <Clock className="w-3.5 h-3.5 text-[#0f5c56]" />
                            <div className="text-[11px] font-semibold text-[#0e100f] pt-0.5">
                              Regional Time
                            </div>
                            <p className="text-[11px] text-[#555958]">
                              {tzPreview.liveTime} ({tzPreview.offsetLabel})
                            </p>
                          </div>
                          <div className="p-3.5 rounded-2xl border border-[#e8e7e2] bg-[#fafaf8] space-y-1">
                            <Coins className="w-3.5 h-3.5 text-[#0f5c56]" />
                            <div className="text-[11px] font-semibold text-[#0e100f] pt-0.5">
                              Rate Currency
                            </div>
                            <p className="text-[11px] text-[#555958]">
                              {currencyMeta.code} ({currencyMeta.symbol})
                            </p>
                          </div>
                          <div className="p-3.5 rounded-2xl border border-[#e8e7e2] bg-[#fafaf8] space-y-1">
                            <Calendar className="w-3.5 h-3.5 text-[#0f5c56]" />
                            <div className="text-[11px] font-semibold text-[#0e100f] pt-0.5">
                              Billing Terms
                            </div>
                            <p className="text-[11px] text-[#555958]">
                              {defaultPaymentTerms} &middot; {standardMonthlyHours}h/mo
                            </p>
                          </div>
                        </div>
                      </div>
                    </>
                  )}

                  {/* STEP 3: OPTIONAL TEAM INVITES */}
                  {step === 3 && (
                    <>
                      <div className="space-y-1">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0f5c56]">
                          Step 3 of 3
                        </div>
                        <h1 className="text-[22px] sm:text-[24px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-tight">
                          Invite your recruiting team.{' '}
                          <span className="text-[#7c817f] font-medium">Control rate access.</span>
                        </h1>
                        <p className="text-xs text-[#7c817f] leading-relaxed">
                          Add teammates now with the right workspace role and client rate visibility, or skip and invite members later from Team Members.
                        </p>
                      </div>

                      <div className="rounded-2xl border border-[#e8e7e2] divide-y divide-[#eeede7] bg-white overflow-hidden text-xs">
                        {inviteRows.map((row, idx) => {
                          const rowTouched = Boolean(row.name.trim() || row.email.trim());
                          const nameErr =
                            inviteAttempted && rowTouched && !row.name.trim() ? 'Required' : undefined;
                          const emailErr =
                            inviteAttempted && rowTouched && !EMAIL_PATTERN.test(row.email.trim())
                              ? 'Valid email required'
                              : undefined;

                          return (
                            <div key={row.localId} className="p-4 sm:p-5 space-y-3.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-semibold text-[#0e100f]">
                                  Teammate #{idx + 1}
                                </span>
                                {inviteRows.length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInviteRows((prev) =>
                                        prev.filter((r) => r.localId !== row.localId)
                                      )
                                    }
                                    className="p-1.5 rounded-full text-[#7c817f] hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
                                    title="Remove row"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                                <FormField label="Full Name" error={nameErr}>
                                  <input
                                    type="text"
                                    value={row.name}
                                    onChange={(e) =>
                                      updateInviteRow(row.localId, (p) => ({
                                        ...p,
                                        name: e.target.value,
                                      }))
                                    }
                                    placeholder="e.g. Rachel Adams"
                                    className={inputClass}
                                  />
                                </FormField>

                                <FormField label="Work Email" error={emailErr}>
                                  <input
                                    type="email"
                                    value={row.email}
                                    onChange={(e) =>
                                      updateInviteRow(row.localId, (p) => ({
                                        ...p,
                                        email: e.target.value,
                                      }))
                                    }
                                    placeholder="rachel@your-agency.com"
                                    className={inputClass}
                                  />
                                </FormField>
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
                                <div className="sm:col-span-5">
                                  <FormField label="Role">
                                    <CustomSelect
                                      value={row.role}
                                      onChange={(val) =>
                                        updateInviteRow(row.localId, (p) => ({
                                          ...p,
                                          role: val,
                                          rateMasked: p.rateManuallySet
                                            ? p.rateMasked
                                            : getDefaultRateMaskForRole(val),
                                        }))
                                      }
                                      ariaLabel={`Role for teammate ${idx + 1}`}
                                      options={USER_ROLE_SELECT_OPTIONS}
                                      minMenuWidth={240}
                                    />
                                  </FormField>
                                </div>

                                <div className="sm:col-span-4">
                                  <FormField label="Team / Desk">
                                    <CustomSelect
                                      value={row.desk}
                                      onChange={(val) =>
                                        updateInviteRow(row.localId, (p) => ({ ...p, desk: val }))
                                      }
                                      ariaLabel={`Desk for teammate ${idx + 1}`}
                                      options={[...USER_DESK_OPTIONS]}
                                    />
                                  </FormField>
                                </div>

                                <div className="sm:col-span-3">
                                  <span className="block text-xs font-medium text-[#555958] mb-1">
                                    Client Bill Rates
                                  </span>
                                  <div className="h-9 p-0.5 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] grid grid-cols-2 gap-0.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateInviteRow(row.localId, (p) => ({
                                          ...p,
                                          rateMasked: false,
                                          rateManuallySet: true,
                                        }))
                                      }
                                      className={`rounded-full text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${!row.rateMasked
                                          ? 'bg-white text-[#0f5c56] shadow-xs border border-[#cde6df]'
                                          : 'text-[#555958] hover:text-[#0e100f]'
                                        }`}
                                    >
                                      <Eye className="w-3 h-3" />
                                      <span>Visible</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        updateInviteRow(row.localId, (p) => ({
                                          ...p,
                                          rateMasked: true,
                                          rateManuallySet: true,
                                        }))
                                      }
                                      className={`rounded-full text-[11px] font-semibold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${row.rateMasked
                                          ? 'bg-white text-[#0e100f] shadow-xs border border-[#d5d4ce]'
                                          : 'text-[#555958] hover:text-[#0e100f]'
                                        }`}
                                    >
                                      <EyeOff className="w-3 h-3" />
                                      <span>Hidden</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })}

                        <div className="px-4 sm:px-5 py-3 bg-[#fafaf8] flex flex-wrap items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => setInviteRows((prev) => [...prev, createInviteDraft()])}
                            className="h-8 px-3.5 rounded-full border border-dashed border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] hover:border-[#0f5c56] text-[#555958] hover:text-[#0f5c56] text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add another teammate</span>
                          </button>
                          <span className="text-[11px] text-[#7c817f]">
                            Invite links stay valid for 7 days
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </motion.div>
              </AnimatePresence>
            )}
          </div>
        </div>
      </main>

      {/* Sticky Bottom Action Bar (Always visible above viewport fold) */}
      {!hydrating && (
        <footer className="sticky bottom-0 z-20 shrink-0 border-t border-[#e8e7e2] bg-[#f5f4f0]/95 backdrop-blur-md px-4 sm:px-6 py-3">
          <div className="max-w-[660px] w-full mx-auto flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              {step > 1 && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setStep(step === 3 ? 2 : 1)}
                  className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
              )}

              {(() => {
                const primaryCta =
                  step === 1
                    ? {
                      label: 'Save and continue',
                      loadingText: 'Saving...',
                      onClick: () => void handleContinueFromStep1(),
                    }
                    : step === 2
                      ? {
                        label: 'Save and continue',
                        loadingText: 'Saving...',
                        onClick: () => void handleContinueFromStep2(),
                      }
                      : {
                        label:
                          filledInviteCount > 0
                            ? `Send ${filledInviteCount} invite${filledInviteCount === 1 ? '' : 's'} & enter workspace`
                            : 'Save and enter workspace',
                        loadingText: 'Finishing...',
                        onClick: () => void handleFinishAndEnterWorkspace(),
                      };

                return (
                  <ActionButton
                    type="button"
                    loading={submitting}
                    loadingText={primaryCta.loadingText}
                    onClick={primaryCta.onClick}
                    className="h-9 px-5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] active:bg-[#083834] text-white text-xs font-semibold shadow-xs whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <span>{primaryCta.label}</span>
                      <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </ActionButton>
                );
              })()}
            </div>

            {step < 3 ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => setStep(step === 1 ? 2 : 3)}
                className="text-xs font-medium text-[#7c817f] hover:text-[#0e100f] hover:underline cursor-pointer"
              >
                Skip this step
              </button>
            ) : filledInviteCount > 0 ? (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleFinishAndEnterWorkspace({ skipInvites: true })}
                className="text-xs font-medium text-[#7c817f] hover:text-[#0e100f] hover:underline cursor-pointer"
              >
                Skip invites
              </button>
            ) : null}
          </div>
        </footer>
      )}
    </div>
  );
};
