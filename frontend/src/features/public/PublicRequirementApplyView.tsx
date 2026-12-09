import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CloudUpload,
  Eye,
  FileText,
  Loader2,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { CustomQuestionFieldInput } from '../../components/shared/CustomQuestionFieldInput';
import { RichTextDisplay } from '../../components/shared/RichTextDisplay';
import { buildClientSafeSummaryHtml, isRichTextEmpty } from '../../utils/richText';
import { ALLOWED_CV_ACCEPT, validateCvFileSelection } from '../../utils/cvFiles';
import {
  CustomQuestionFieldType,
} from '../../types';
import {
  getFieldWidthColSpanClass,
  resolveOrderedFormEntries,
} from '../../utils/applicationForms';
import {
  formatMissingFieldsMessage,
  getMissingFieldLabels,
  INVALID_FIELD_CLASSES,
} from '../../utils/formValidation';
import {
  buildBatchFileKey,
  findDuplicateBatchEmails,
  getVendorCandidateMissingFields,
  MAX_VENDOR_BATCH_CVS,
  mergePickedVendorFiles,
  PUBLIC_EMAIL_FORMAT_RE,
  type VendorBatchCandidateDraft,
} from '../../utils/vendorBatchIntake';

interface PublicFormCustomField {
  key: string;
  name: string;
  type: CustomQuestionFieldType;
  required: boolean;
  width?: 'half' | 'full';
  options: string[];
}

interface PublicFormTemplateConfig {
  id: string;
  name: string;
  heading: string;
  subheading: string;
  isVendorForm?: boolean;
  selectedVendorName?: string | null;
  includeResume?: boolean;
  requireResume?: boolean;
  includeFullName?: boolean;
  requireFullName?: boolean;
  includeEmail?: boolean;
  requireEmail?: boolean;
  includePhone?: boolean;
  requirePhone?: boolean;
  includeWorkAuth?: boolean;
  requireWorkAuth?: boolean;
  includeCurrentTitle: boolean;
  requireCurrentTitle: boolean;
  includeExpectedRate: boolean;
  requireExpectedRate: boolean;
  includeVendorName: boolean;
  requireVendorName: boolean;
  includeNoticePeriod: boolean;
  requireNoticePeriod: boolean;
  includeLinkedinUrl: boolean;
  requireLinkedinUrl: boolean;
  fieldWidths?: Record<string, 'half' | 'full'>;
  fieldOrder?: string[];
  customFields: PublicFormCustomField[];
}

interface PublicRequirementDetails {
  agencyName: string;
  organizationLogo?: string;
  opportunityTitle: string;
  location: string;
  workModel: 'Remote' | 'Hybrid' | 'Onsite';
  skillsRequired: string;
  openPositions: number;
  publicDescription?: string | null;
  highlights?: string[];
  engagementSummary?: string | null;
  formTemplate?: PublicFormTemplateConfig;
  privacyNotice?: {
    version: string;
    retentionDays: number;
    dataRegion: 'US' | 'UK' | 'IN';
    privacyPolicyUrl: string;
    grievanceEmail: string;
  };
  isPreview?: boolean;
  publicLinkEnabled?: boolean;
}

interface PublicApplicationConfirmation {
  agencyName: string;
  submissionId: string;
  candidateName: string;
  opportunityTitle: string;
}

interface PublicRequirementApplyViewProps {
  token: string;
}

const WORK_AUTH_OPTIONS = [
  'US Citizen',
  { value: 'Green Card', label: 'Green Card (Permanent Resident)' },
  { value: 'H-1B', label: 'H-1B (Transfer Ready)' },
  { value: 'TN Visa', label: 'TN Visa' },
  { value: 'OPT EAD', label: 'OPT / CPT EAD' },
  'Authorized to Work',
];

function buildPublicSubmissionFormData(params: {
  fullName: string;
  email: string;
  phone: string;
  workAuth: string;
  currentTitle: string;
  submittedRate: string;
  vendorName: string;
  noticePeriod: string;
  linkedinUrl: string;
  customFieldValues: Record<string, string>;
  privacyConsent: boolean;
  privacyNoticeVersion: string;
  honeypotWebsite: string;
  file?: File | null;
}): FormData {
  const fd = new FormData();
  if (params.fullName.trim()) fd.append('fullName', params.fullName.trim());
  if (params.email.trim()) fd.append('email', params.email.trim());
  if (params.phone.trim()) fd.append('phone', params.phone.trim());
  if (params.workAuth.trim()) fd.append('workAuth', params.workAuth.trim());
  if (params.currentTitle.trim()) fd.append('currentTitle', params.currentTitle.trim());
  if (params.submittedRate.trim()) fd.append('submittedRate', params.submittedRate.trim());
  if (params.vendorName.trim()) fd.append('submittedVendorName', params.vendorName.trim());
  if (params.noticePeriod.trim()) fd.append('noticePeriod', params.noticePeriod.trim());
  if (params.linkedinUrl.trim()) fd.append('linkedinUrl', params.linkedinUrl.trim());
  if (Object.keys(params.customFieldValues).length > 0) {
    fd.append('customFields', JSON.stringify(params.customFieldValues));
  }
  fd.append('privacyConsent', params.privacyConsent ? 'true' : 'false');
  fd.append('privacyNoticeVersion', params.privacyNoticeVersion);
  if (params.honeypotWebsite.trim()) fd.append('_hpWebsite', params.honeypotWebsite.trim());
  if (params.file) {
    fd.append('file', params.file, params.file.name);
  }
  return fd;
}

interface CandidateFieldsValues {
  fullName: string;
  email: string;
  phone: string;
  workAuth: string;
  currentTitle: string;
  submittedRate: string;
  submittedVendorName: string;
  noticePeriod: string;
  linkedinUrl: string;
  customFieldValues: Record<string, string>;
}

interface CandidateFieldsGridProps {
  values: CandidateFieldsValues;
  onPatch: (patch: Partial<CandidateFieldsValues>) => void;
  formTemplate: PublicFormTemplateConfig;
  validationAttempted: boolean;
  lockedVendorName: string;
  hideVendorField?: boolean;
  duplicateEmail?: boolean;
  disabled?: boolean;
  inputBaseClass: string;
  renderResumeField?: (meta: { required: boolean; label: string }) => React.ReactNode;
}

const CandidateFieldsGrid: React.FC<CandidateFieldsGridProps> = ({
  values,
  onPatch,
  formTemplate,
  validationAttempted,
  lockedVendorName,
  hideVendorField = false,
  duplicateEmail = false,
  disabled = false,
  inputBaseClass,
  renderResumeField,
}) => {
  const includeFullName = formTemplate.includeFullName !== false;
  const requireFullName = includeFullName && formTemplate.requireFullName !== false;
  const includeEmail = formTemplate.includeEmail !== false;
  const requireEmail = includeEmail && formTemplate.requireEmail !== false;
  const includePhone = formTemplate.includePhone !== false;
  const requirePhone = includePhone && formTemplate.requirePhone !== false;

  const isFullNameInvalid =
    validationAttempted && requireFullName && values.fullName.trim().length < 2;
  const trimmedEmail = values.email.trim();
  const isEmailFormatInvalid = Boolean(trimmedEmail && !PUBLIC_EMAIL_FORMAT_RE.test(trimmedEmail));
  const isEmailInvalid =
    duplicateEmail ||
    (validationAttempted && ((requireEmail && !trimmedEmail) || isEmailFormatInvalid));
  const isPhoneInvalid =
    validationAttempted && requirePhone && values.phone.trim().length < 6;
  const isCurrentTitleInvalid =
    validationAttempted &&
    formTemplate.includeCurrentTitle &&
    formTemplate.requireCurrentTitle &&
    !values.currentTitle.trim();
  const isExpectedRateInvalid =
    validationAttempted &&
    formTemplate.includeExpectedRate &&
    formTemplate.requireExpectedRate &&
    !values.submittedRate.trim();
  const isVendorNameInvalid =
    validationAttempted &&
    !hideVendorField &&
    formTemplate.includeVendorName &&
    formTemplate.requireVendorName &&
    !(lockedVendorName || values.submittedVendorName.trim());
  const isNoticePeriodInvalid =
    validationAttempted &&
    formTemplate.includeNoticePeriod &&
    formTemplate.requireNoticePeriod &&
    !values.noticePeriod.trim();
  const isLinkedinUrlInvalid =
    validationAttempted &&
    formTemplate.includeLinkedinUrl &&
    formTemplate.requireLinkedinUrl &&
    !values.linkedinUrl.trim();

  const textBindings: Record<
    'fullName' | 'email' | 'phone' | 'currentTitle' | 'expectedRate' | 'noticePeriod' | 'linkedinUrl' | 'vendorName',
    {
      value: string;
      onChange: (next: string) => void;
      invalid: boolean;
      errorLabel?: string;
    }
  > = {
    fullName: {
      value: values.fullName,
      onChange: (next) => onPatch({ fullName: next }),
      invalid: isFullNameInvalid,
      errorLabel: isFullNameInvalid ? 'Required' : undefined,
    },
    email: {
      value: values.email,
      onChange: (next) => onPatch({ email: next }),
      invalid: isEmailInvalid,
      errorLabel: duplicateEmail
        ? 'Duplicate in batch'
        : validationAttempted && requireEmail && !trimmedEmail
          ? 'Required'
          : validationAttempted && isEmailFormatInvalid
            ? 'Invalid email'
            : undefined,
    },
    phone: {
      value: values.phone,
      onChange: (next) => onPatch({ phone: next }),
      invalid: isPhoneInvalid,
      errorLabel: isPhoneInvalid ? 'Required' : undefined,
    },
    currentTitle: {
      value: values.currentTitle,
      onChange: (next) => onPatch({ currentTitle: next }),
      invalid: isCurrentTitleInvalid,
      errorLabel: isCurrentTitleInvalid ? 'Required' : undefined,
    },
    expectedRate: {
      value: values.submittedRate,
      onChange: (next) => onPatch({ submittedRate: next }),
      invalid: isExpectedRateInvalid,
      errorLabel: isExpectedRateInvalid ? 'Required' : undefined,
    },
    noticePeriod: {
      value: values.noticePeriod,
      onChange: (next) => onPatch({ noticePeriod: next }),
      invalid: isNoticePeriodInvalid,
      errorLabel: isNoticePeriodInvalid ? 'Required' : undefined,
    },
    linkedinUrl: {
      value: values.linkedinUrl,
      onChange: (next) => onPatch({ linkedinUrl: next }),
      invalid: isLinkedinUrlInvalid,
      errorLabel: isLinkedinUrlInvalid ? 'Required' : undefined,
    },
    vendorName: {
      value: values.submittedVendorName,
      onChange: (next) => onPatch({ submittedVendorName: next }),
      invalid: isVendorNameInvalid,
      errorLabel: isVendorNameInvalid ? 'Required' : undefined,
    },
  };

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3.5 gap-y-3.5 text-xs">
      {resolveOrderedFormEntries(formTemplate).map((entry) => {
        if (entry.kind === 'standard') {
          if (entry.key === 'resume') {
            if (!renderResumeField) return null;
            return (
              <div key={entry.key} className={getFieldWidthColSpanClass(entry.width)}>
                {renderResumeField({
                  required: entry.required,
                  label: entry.meta.applicantLabel,
                })}
              </div>
            );
          }

          if (entry.key === 'workAuth') {
            return (
              <div key={entry.key} className={getFieldWidthColSpanClass(entry.width)}>
                <label className="block text-xs font-medium text-[#0e100f] mb-1">
                  {entry.meta.applicantLabel}{' '}
                  {entry.required ? (
                    '*'
                  ) : (
                    <span className="text-[#7c817f] font-normal">(optional)</span>
                  )}
                </label>
                <CustomSelect
                  value={values.workAuth}
                  onChange={(val) => onPatch({ workAuth: val })}
                  ariaLabel="Work Authorization"
                  size="sm"
                  disabled={disabled}
                  className="!rounded-xl !border-[#d5d4ce] hover:!border-[#b8b7af] !h-[34px] text-[#0e100f]"
                  options={WORK_AUTH_OPTIONS}
                />
              </div>
            );
          }

          if (hideVendorField && entry.key === 'vendorName') return null;
          const binding = textBindings[entry.key];
          const isLockedVendorField = entry.key === 'vendorName' && Boolean(lockedVendorName);
          return (
            <div key={entry.key} className={getFieldWidthColSpanClass(entry.width)}>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-medium text-[#0e100f]">
                  {entry.meta.applicantLabel}{' '}
                  {entry.required ? (
                    '*'
                  ) : (
                    <span className="text-[#7c817f] font-normal">(optional)</span>
                  )}
                </label>
                {isLockedVendorField ? (
                  <span className="text-[11px] font-medium text-[#0f5c56]">Selected Vendor</span>
                ) : binding.errorLabel ? (
                  <span className="text-[11px] font-medium text-rose-600">
                    {binding.errorLabel}
                  </span>
                ) : null}
              </div>
              <input
                type={
                  entry.meta.inputType === 'email' ||
                  entry.meta.inputType === 'tel' ||
                  entry.meta.inputType === 'url'
                    ? entry.meta.inputType
                    : 'text'
                }
                disabled={disabled && !isLockedVendorField}
                value={isLockedVendorField ? lockedVendorName : binding.value}
                readOnly={isLockedVendorField}
                onChange={(e) => {
                  if (!isLockedVendorField) binding.onChange(e.target.value);
                }}
                placeholder={entry.meta.placeholder}
                className={`${inputBaseClass} ${
                  isLockedVendorField
                    ? 'border-[#d5d4ce] bg-[#f5f4f0] text-[#0e100f] font-medium cursor-not-allowed'
                    : binding.invalid
                      ? INVALID_FIELD_CLASSES
                      : 'border-[#d5d4ce]'
                }`}
              />
            </div>
          );
        }

        const cf = entry.field;
        const val = values.customFieldValues[cf.key] || '';
        const isCfInvalid =
          validationAttempted &&
          cf.required &&
          (cf.type === 'RICH_TEXT' ? isRichTextEmpty(val) : !val.trim());

        return (
          <div key={cf.key} className={getFieldWidthColSpanClass(entry.width)}>
            <div className="flex items-center justify-between mb-1">
              <label className="block text-xs font-medium text-[#0e100f]">
                {cf.name}{' '}
                {cf.required ? (
                  '*'
                ) : (
                  <span className="text-[#7c817f] font-normal">(optional)</span>
                )}
              </label>
              {isCfInvalid && (
                <span className="text-[11px] font-medium text-rose-600">Required</span>
              )}
            </div>
            <div className={disabled ? 'pointer-events-none opacity-65' : ''}>
              <CustomQuestionFieldInput
                type={cf.type}
                label={cf.name}
                value={val}
                onChange={(nextVal) =>
                  onPatch({
                    customFieldValues: {
                      ...values.customFieldValues,
                      [cf.key]: nextVal,
                    },
                  })
                }
                options={cf.options}
                required={Boolean(cf.required)}
                isInvalid={isCfInvalid}
                cleanSurface={true}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
};

export const PublicRequirementApplyView: React.FC<PublicRequirementApplyViewProps> = ({
  token,
}) => {
  const [loading, setLoading] = useState(true);
  const [unavailableMessage, setUnavailableMessage] = useState<string>('');
  const [roleDetails, setRoleDetails] = useState<PublicRequirementDetails | null>(null);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [workAuth, setWorkAuth] = useState('US Citizen');
  const [currentTitle, setCurrentTitle] = useState('');
  const [submittedRate, setSubmittedRate] = useState('');
  const [submittedVendorName, setSubmittedVendorName] = useState('');
  const [noticePeriod, setNoticePeriod] = useState('');
  const [linkedinUrl, setLinkedinUrl] = useState('');
  const [customFieldValues, setCustomFieldValues] = useState<Record<string, string>>({});
  const [privacyConsent, setPrivacyConsent] = useState(true);
  const [honeypotWebsite, setHoneypotWebsite] = useState('');
  const [cvFile, setCvFile] = useState<File | null>(null);
  const [isParsingCv, setIsParsingCv] = useState(false);
  const [cvAutoFilled, setCvAutoFilled] = useState(false);
  const [cvParseChecked, setCvParseChecked] = useState(false);
  const [formError, setFormError] = useState('');
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showAllSkills, setShowAllSkills] = useState(false);
  const [confirmation, setConfirmation] = useState<PublicApplicationConfirmation | null>(null);
  const [vendorBatch, setVendorBatch] = useState<VendorBatchCandidateDraft[]>([]);
  const [collapsedBatchIds, setCollapsedBatchIds] = useState<Record<string, boolean>>({});
  const [batchNotice, setBatchNotice] = useState('');
  const [batchConfirmation, setBatchConfirmation] = useState<{
    agencyName: string;
    opportunityTitle: string;
    vendorName?: string | null;
    isPreview: boolean;
    submitted: Array<{ fullName: string; email: string; fileName: string }>;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const vendorBatchInputRef = useRef<HTMLInputElement>(null);
  const vendorScrollListRef = useRef<HTMLDivElement>(null);
  const parseRequestIdRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const previewSearchParams = React.useMemo(() => {
    if (typeof window === 'undefined') return { preview: '', templateId: '' };
    const sp = new URLSearchParams(window.location.search);
    return {
      preview: sp.get('preview')?.trim() || '',
      templateId: sp.get('templateId')?.trim() || '',
    };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setUnavailableMessage('');

    const params: Record<string, string> = {};
    if (previewSearchParams.preview) params.preview = previewSearchParams.preview;
    if (previewSearchParams.templateId) params.templateId = previewSearchParams.templateId;

    apiClient
      .get(`/public/apply/${encodeURIComponent(token)}`, { params })
      .then((res) => {
        if (!active) return;
        if (res.data?.success && res.data.data) {
          setRoleDetails(res.data.data);
          document.title = `${res.data.data.isPreview ? 'Preview: ' : ''}${res.data.data.opportunityTitle} — ${res.data.data.agencyName}`;
        } else {
          setUnavailableMessage('This position is no longer accepting applications.');
        }
      })
      .catch((err: any) => {
        if (!active) return;
        setUnavailableMessage(
          err?.response?.data?.message || 'This position is no longer accepting applications.'
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, previewSearchParams]);

  const isPreviewMode = Boolean(roleDetails?.isPreview);

  const handleCvPick = async (file: File | undefined | null) => {
    if (!file) return;
    const validationErr = validateCvFileSelection(file);
    if (validationErr) {
      setFormError(validationErr);
      return;
    }
    setFormError('');
    setCvFile(file);
    setCvAutoFilled(false);
    setCvParseChecked(false);

    const requestId = ++parseRequestIdRef.current;
    setIsParsingCv(true);
    try {
      const parseBody = new FormData();
      parseBody.append('file', file, file.name);
      const parseParams: Record<string, string> = {};
      if (previewSearchParams.preview) parseParams.preview = previewSearchParams.preview;
      if (previewSearchParams.templateId) parseParams.templateId = previewSearchParams.templateId;
      const res = await apiClient.post(
        `/public/apply/${encodeURIComponent(token)}/parse-cv`,
        parseBody,
        { params: parseParams }
      );
      if (requestId !== parseRequestIdRef.current) return;
      const extracted = res.data?.data;
      if (extracted && typeof extracted === 'object') {
        let filledAny = false;
        if (extracted.fullName && !fullName.trim()) {
          setFullName(String(extracted.fullName));
          filledAny = true;
        }
        if (extracted.email && !email.trim()) {
          setEmail(String(extracted.email));
          filledAny = true;
        }
        if (extracted.phone && !phone.trim()) {
          setPhone(String(extracted.phone));
          filledAny = true;
        }
        if (extracted.workAuth && workAuth === 'US Citizen') {
          setWorkAuth(String(extracted.workAuth));
          filledAny = true;
        }
        if (extracted.currentTitle && !currentTitle.trim()) {
          setCurrentTitle(String(extracted.currentTitle));
          filledAny = true;
        }
        if (filledAny) setCvAutoFilled(true);
      }
    } catch {
      // Non-blocking basic pre-fill fallback: applicant can still fill fields manually
    } finally {
      if (requestId === parseRequestIdRef.current) {
        setIsParsingCv(false);
        setCvParseChecked(true);
      }
    }
  };

  const formTemplate: PublicFormTemplateConfig = roleDetails?.formTemplate || {
    id: 'form-standard-default',
    name: 'Direct Candidate Standard Form',
    heading: 'Apply for This Position',
    subheading:
      'Upload your resume and share your contact information, work authorization, and availability.',
    isVendorForm: false,
    includeResume: true,
    requireResume: true,
    includeFullName: true,
    requireFullName: true,
    includeEmail: true,
    requireEmail: true,
    includePhone: true,
    requirePhone: true,
    includeWorkAuth: true,
    requireWorkAuth: true,
    includeCurrentTitle: true,
    requireCurrentTitle: false,
    includeExpectedRate: true,
    requireExpectedRate: false,
    includeVendorName: false,
    requireVendorName: false,
    includeNoticePeriod: true,
    requireNoticePeriod: false,
    includeLinkedinUrl: false,
    requireLinkedinUrl: false,
    customFields: [],
  };

  const lockedVendorName =
    formTemplate.isVendorForm && formTemplate.selectedVendorName
      ? formTemplate.selectedVendorName.trim()
      : '';
  const isVendorBatchForm = Boolean(formTemplate.isVendorForm);
  const includeResume = formTemplate.includeResume !== false;
  const requireResume = includeResume && formTemplate.requireResume !== false;
  const includeFullName = formTemplate.includeFullName !== false;
  const requireFullName = includeFullName && formTemplate.requireFullName !== false;
  const includeEmail = formTemplate.includeEmail !== false;
  const requireEmail = includeEmail && formTemplate.requireEmail !== false;
  const includePhone = formTemplate.includePhone !== false;
  const requirePhone = includePhone && formTemplate.requirePhone !== false;
  const includeWorkAuth = formTemplate.includeWorkAuth !== false;
  const requireWorkAuth = includeWorkAuth && formTemplate.requireWorkAuth !== false;
  const isCvInvalid = validationAttempted && requireResume && !cvFile;

  useEffect(() => {
    if (lockedVendorName) {
      setSubmittedVendorName(lockedVendorName);
    }
  }, [lockedVendorName]);

  const parseVendorBatchCardFile = async (targetLocalId: string, targetFile: File) => {
    const parseParams: Record<string, string> = {};
    if (previewSearchParams.preview) parseParams.preview = previewSearchParams.preview;
    if (previewSearchParams.templateId) parseParams.templateId = previewSearchParams.templateId;

    try {
      const parseBody = new FormData();
      parseBody.append('file', targetFile, targetFile.name);
      const res = await apiClient.post(
        `/public/apply/${encodeURIComponent(token)}/parse-cv`,
        parseBody,
        { params: parseParams }
      );
      if (!mountedRef.current) return;
      const extracted = res.data?.data;
      setVendorBatch((prev) =>
        prev.map((item) => {
          if (item.localId !== targetLocalId) return item;
          const nextName = item.fullName || String(extracted?.fullName || '');
          const nextEmail = item.email || String(extracted?.email || '');
          const nextPhone = item.phone || String(extracted?.phone || '');
          const nextWorkAuth =
            item.workAuth === 'US Citizen' && extracted?.workAuth
              ? String(extracted.workAuth)
              : item.workAuth;
          const nextTitle = item.currentTitle || String(extracted?.currentTitle || '');
          const filled = Boolean(
            extracted?.fullName ||
              extracted?.email ||
              extracted?.phone ||
              extracted?.workAuth ||
              extracted?.currentTitle
          );
          return {
            ...item,
            parsing: false,
            parseChecked: true,
            autoFilled: filled,
            fullName: nextName,
            email: nextEmail,
            phone: nextPhone,
            workAuth: nextWorkAuth,
            currentTitle: nextTitle,
          };
        })
      );
    } catch {
      if (!mountedRef.current) return;
      setVendorBatch((prev) =>
        prev.map((item) =>
          item.localId === targetLocalId
            ? { ...item, parsing: false, parseChecked: true }
            : item
        )
      );
    }
  };

  const handleAddManualVendorCandidate = () => {
    if (isSubmitting || vendorBatch.length >= MAX_VENDOR_BATCH_CVS) return;
    const newId = `vb_manual_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const blankDraft: VendorBatchCandidateDraft = {
      localId: newId,
      file: null,
      fileKey: '',
      parsing: false,
      parseChecked: false,
      autoFilled: false,
      status: 'draft',
      fullName: '',
      email: '',
      phone: '',
      workAuth: 'US Citizen',
      currentTitle: '',
      submittedRate: '',
      noticePeriod: '',
      linkedinUrl: '',
      customFieldValues: {},
    };
    setVendorBatch((prev) => [...prev, blankDraft]);
    setCollapsedBatchIds((prev) => ({ ...prev, [newId]: false }));
    setBatchNotice('');
    setFormError('');
    setTimeout(() => {
      if (vendorScrollListRef.current) {
        vendorScrollListRef.current.scrollTop = vendorScrollListRef.current.scrollHeight;
      }
    }, 40);
  };

  const handleAssignCardCvFile = async (localId: string, pickedFile: File | undefined | null) => {
    if (!pickedFile || isSubmitting) return;
    const validationErr = validateCvFileSelection(pickedFile);
    if (validationErr) {
      setBatchNotice(`${pickedFile.name}: ${validationErr}`);
      return;
    }
    const nextFileKey = buildBatchFileKey(pickedFile);
    const duplicateElsewhere = vendorBatch.some(
      (it) => it.localId !== localId && it.fileKey === nextFileKey
    );
    if (duplicateElsewhere) {
      setBatchNotice(`"${pickedFile.name}" is already attached to another consultant in this batch.`);
      return;
    }
    setBatchNotice('');
    updateVendorBatchItem(localId, {
      file: pickedFile,
      fileKey: nextFileKey,
      parsing: true,
      parseChecked: false,
      autoFilled: false,
    });
    await parseVendorBatchCardFile(localId, pickedFile);
  };

  const handleVendorBatchFilesPick = async (pickedFileList: FileList | File[] | null | undefined) => {
    const pickedFiles = pickedFileList ? Array.from(pickedFileList) : [];
    if (pickedFiles.length === 0) return;

    const mergeResult = mergePickedVendorFiles({
      existingFileKeys: vendorBatch.map((item) => item.fileKey).filter(Boolean),
      activeCount: vendorBatch.length,
      pickedFiles,
      validateFile: validateCvFileSelection,
      maxFiles: MAX_VENDOR_BATCH_CVS,
    });

    const noticeParts: string[] = [...mergeResult.skippedErrors];
    if (mergeResult.duplicateCount > 0) {
      noticeParts.push(
        `Ignored ${mergeResult.duplicateCount} duplicate file${mergeResult.duplicateCount === 1 ? '' : 's'}.`
      );
    }
    if (mergeResult.truncatedCount > 0) {
      noticeParts.push(
        `You can attach up to ${MAX_VENDOR_BATCH_CVS} CVs per batch (${mergeResult.truncatedCount} extra skipped).`
      );
    }
    setBatchNotice(noticeParts.join(' '));
    setFormError('');

    if (mergeResult.accepted.length === 0) return;

    const createdItems: VendorBatchCandidateDraft[] = mergeResult.accepted.map((file, idx) => ({
      localId: `vb_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 7)}`,
      file,
      fileKey: buildBatchFileKey(file),
      parsing: true,
      parseChecked: false,
      autoFilled: false,
      status: 'draft',
      fullName: '',
      email: '',
      phone: '',
      workAuth: 'US Citizen',
      currentTitle: '',
      submittedRate: '',
      noticePeriod: '',
      linkedinUrl: '',
      customFieldValues: {},
    }));

    const existingActiveCount = vendorBatch.length;
    setVendorBatch((prev) => [...prev, ...createdItems]);
    // Keep the first 3 cards expanded so small batches are immediately visible; collapse 4+ by default
    if (existingActiveCount + createdItems.length > 3) {
      setCollapsedBatchIds((prev) => {
        const next = { ...prev };
        createdItems.forEach((it, idx) => {
          if (existingActiveCount + idx >= 3) {
            next[it.localId] = true;
          }
        });
        return next;
      });
    }

    // Parse resumes deterministically with bounded concurrency (2) so vendor UI stays fast with zero AI spend
    const queue = [...createdItems];
    const workerCount = Math.min(2, queue.length);
    const runWorker = async () => {
      while (queue.length > 0 && mountedRef.current) {
        const target = queue.shift();
        if (!target || !target.file) break;
        await parseVendorBatchCardFile(target.localId, target.file);
      }
    };

    await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  };

  const updateVendorBatchItem = (localId: string, patch: Partial<VendorBatchCandidateDraft>) => {
    setVendorBatch((prev) =>
      prev.map((item) => {
        if (item.localId !== localId) return item;
        const nextStatus = item.status === 'failed' ? 'draft' : item.status;
        return {
          ...item,
          ...patch,
          status: nextStatus,
          ...(patch.submitError === undefined && item.status === 'failed'
            ? { submitError: undefined }
            : {}),
        };
      })
    );
  };

  const handleVendorBatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (vendorBatch.length === 0) {
      setValidationAttempted(true);
      setFormError('Please attach at least one candidate resume before submitting.');
      return;
    }
    if (vendorBatch.some((item) => item.parsing)) {
      setFormError('Please wait a moment while we finish reading the attached resumes.');
      return;
    }

    const effectiveVendorInput = lockedVendorName || submittedVendorName.trim();
    const pendingItems = vendorBatch.filter((item) => item.status !== 'submitted');
    const duplicateEmails = findDuplicateBatchEmails(vendorBatch);
    const invalidSummaries: string[] = [];
    const invalidIdsToExpand: string[] = [];

    for (let i = 0; i < vendorBatch.length; i += 1) {
      const item = vendorBatch[i];
      if (item.status === 'submitted') continue;
      const missing = getVendorCandidateMissingFields(item, formTemplate, effectiveVendorInput);
      const cleanEmail = item.email.trim().toLowerCase();
      if (cleanEmail && duplicateEmails.has(cleanEmail) && !missing.includes('Email')) {
        missing.push('Duplicate Email in batch');
      }
      if (missing.length > 0) {
        invalidIdsToExpand.push(item.localId);
        const label =
          item.fullName.trim() || item.file?.name || `Consultant #${i + 1}`;
        invalidSummaries.push(`${label} (${missing.slice(0, 2).join(', ')})`);
      }
    }

    if (invalidSummaries.length > 0 || !privacyConsent) {
      setValidationAttempted(true);
      if (invalidIdsToExpand.length > 0) {
        setCollapsedBatchIds((prev) => {
          const next = { ...prev };
          invalidIdsToExpand.forEach((id) => {
            next[id] = false;
          });
          return next;
        });
      }
      const consentHint = !privacyConsent ? ['Privacy & Data Processing Consent'] : [];
      const parts = [
        ...(invalidSummaries.length > 0
          ? [`Please complete required fields for: ${invalidSummaries.slice(0, 3).join('; ')}${invalidSummaries.length > 3 ? ` (+${invalidSummaries.length - 3} more)` : ''}`]
          : []),
        ...(consentHint.length > 0 ? ['Confirm privacy consent below before submitting'] : []),
      ];
      setFormError(`${parts.join('. ')}.`);
      return;
    }

    setValidationAttempted(false);

    if (isPreviewMode && roleDetails) {
      setBatchConfirmation({
        agencyName: roleDetails.agencyName,
        opportunityTitle: roleDetails.opportunityTitle,
        vendorName: effectiveVendorInput || null,
        isPreview: true,
        submitted: vendorBatch.map((it) => ({
          fullName: it.fullName.trim() || 'Consultant',
          email: it.email.trim(),
          fileName: it.file?.name || (requireResume ? 'Resume attached' : 'No CV attached'),
        })),
      });
      return;
    }

    if (pendingItems.length === 0) return;

    setIsSubmitting(true);
    const workQueue = [...pendingItems];
    const submittedInRun: Array<{ fullName: string; email: string; fileName: string }> = [];
    let failedCount = 0;

    const runSubmitWorker = async () => {
      while (workQueue.length > 0 && mountedRef.current) {
        const target = workQueue.shift();
        if (!target || (requireResume && !target.file)) break;
        const targetFile = target.file || null;
        setVendorBatch((prev) =>
          prev.map((it) =>
            it.localId === target.localId ? { ...it, status: 'submitting', submitError: undefined } : it
          )
        );
        try {
          const fd = buildPublicSubmissionFormData({
            fullName: target.fullName,
            email: target.email,
            phone: target.phone,
            workAuth: target.workAuth,
            currentTitle: target.currentTitle,
            submittedRate: target.submittedRate,
            vendorName: effectiveVendorInput,
            noticePeriod: target.noticePeriod,
            linkedinUrl: target.linkedinUrl,
            customFieldValues: target.customFieldValues,
            privacyConsent,
            privacyNoticeVersion: roleDetails?.privacyNotice?.version || '2026-11-22',
            honeypotWebsite,
            file: targetFile,
          });
          const res = await apiClient.post(`/public/apply/${encodeURIComponent(token)}`, fd);
          if (!mountedRef.current) return;
          if (res.data?.success) {
            submittedInRun.push({
              fullName: target.fullName.trim() || 'Consultant',
              email: target.email.trim(),
              fileName: targetFile?.name || 'Profile submitted',
            });
            setVendorBatch((prev) =>
              prev.map((it) =>
                it.localId === target.localId
                  ? {
                      ...it,
                      status: 'submitted',
                      submitError: undefined,
                      submittedId: res.data?.data?.submissionId,
                    }
                  : it
              )
            );
            setCollapsedBatchIds((prev) => ({ ...prev, [target.localId]: true }));
          } else {
            failedCount += 1;
            setVendorBatch((prev) =>
              prev.map((it) =>
                it.localId === target.localId
                  ? { ...it, status: 'failed', submitError: 'Unable to submit this candidate.' }
                  : it
              )
            );
            setCollapsedBatchIds((prev) => ({ ...prev, [target.localId]: false }));
          }
        } catch (err: any) {
          failedCount += 1;
          if (!mountedRef.current) return;
          const errMsg =
            err?.response?.data?.message || err?.message || 'Unable to submit this candidate.';
          setVendorBatch((prev) =>
            prev.map((it) =>
              it.localId === target.localId
                ? { ...it, status: 'failed', submitError: errMsg }
                : it
            )
          );
          setCollapsedBatchIds((prev) => ({ ...prev, [target.localId]: false }));
        }
      }
    };

    const workerCount = Math.min(2, workQueue.length);
    await Promise.all(Array.from({ length: workerCount }, () => runSubmitWorker()));

    if (!mountedRef.current) return;
    setIsSubmitting(false);

    if (failedCount === 0 && roleDetails) {
      const previouslySubmitted = vendorBatch
        .filter((it) => it.status === 'submitted')
        .map((it) => ({
          fullName: it.fullName.trim() || 'Consultant',
          email: it.email.trim(),
          fileName: it.file?.name || 'Profile submitted',
        }));
      const combined = [...previouslySubmitted, ...submittedInRun];
      setBatchConfirmation({
        agencyName: roleDetails.agencyName,
        opportunityTitle: roleDetails.opportunityTitle,
        vendorName: effectiveVendorInput || null,
        isPreview: false,
        submitted: combined,
      });
    } else if (submittedInRun.length > 0) {
      setFormError(
        `${submittedInRun.length} consultant${submittedInRun.length === 1 ? '' : 's'} submitted. ${failedCount} could not be submitted — review highlighted card${failedCount === 1 ? '' : 's'} below or remove to continue.`
      );
    } else {
      setFormError(
        `${failedCount} consultant${failedCount === 1 ? '' : 's'} failed validation or submission. Please review the highlighted error${failedCount === 1 ? '' : 's'} below.`
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    if (isVendorBatchForm) {
      await handleVendorBatchSubmit(e);
      return;
    }
    e.preventDefault();
    setFormError('');

    const missingFields = getMissingFieldLabels([
      ...(requireResume ? [{ label: 'Resume / CV File', valid: Boolean(cvFile) }] : []),
      ...(requireFullName ? [{ label: 'Full Name', valid: Boolean(fullName.trim()) }] : []),
      ...(requireEmail
        ? [{ label: 'Email', valid: PUBLIC_EMAIL_FORMAT_RE.test(email.trim()) }]
        : email.trim()
          ? [{ label: 'Email', valid: PUBLIC_EMAIL_FORMAT_RE.test(email.trim()) }]
          : []),
      ...(requirePhone ? [{ label: 'Phone', valid: phone.trim().length >= 6 }] : []),
      ...(requireWorkAuth ? [{ label: 'Work Authorization', valid: Boolean(workAuth.trim()) }] : []),
      ...(formTemplate.includeCurrentTitle && formTemplate.requireCurrentTitle
        ? [{ label: 'Current Title / Role', valid: Boolean(currentTitle.trim()) }]
        : []),
      ...(formTemplate.includeExpectedRate && formTemplate.requireExpectedRate
        ? [{ label: 'Expected Hourly Rate', valid: Boolean(submittedRate.trim()) }]
        : []),
      ...(formTemplate.includeVendorName && formTemplate.requireVendorName
        ? [
            {
              label: 'Partner / Vendor Agency Name',
              valid: Boolean(lockedVendorName || submittedVendorName.trim()),
            },
          ]
        : []),
      ...(formTemplate.includeNoticePeriod && formTemplate.requireNoticePeriod
        ? [{ label: 'Availability / Notice Period', valid: Boolean(noticePeriod.trim()) }]
        : []),
      ...(formTemplate.includeLinkedinUrl && formTemplate.requireLinkedinUrl
        ? [{ label: 'LinkedIn Profile URL', valid: Boolean(linkedinUrl.trim()) }]
        : []),
      ...(formTemplate.customFields || [])
        .filter((cf) => cf.required)
        .map((cf) => {
          const val = customFieldValues[cf.key] || '';
          return {
            label: cf.name,
            valid: cf.type === 'RICH_TEXT' ? !isRichTextEmpty(val) : Boolean(val.trim()),
          };
        }),
      { label: 'Privacy & Data Processing Consent', valid: privacyConsent },
    ]);
    if (missingFields.length > 0 || (requireResume && !cvFile)) {
      setValidationAttempted(true);
      setFormError(formatMissingFieldsMessage(missingFields));
      return;
    }
    setValidationAttempted(false);

    if (isPreviewMode && roleDetails) {
      setConfirmation({
        agencyName: roleDetails.agencyName,
        submissionId: 'preview-only',
        candidateName: fullName.trim() || 'Candidate',
        opportunityTitle: roleDetails.opportunityTitle,
      });
      return;
    }

    const effectiveVendorInput = lockedVendorName || submittedVendorName.trim();
    const formData = buildPublicSubmissionFormData({
      fullName: includeFullName ? fullName : '',
      email: includeEmail ? email : '',
      phone: includePhone ? phone : '',
      workAuth: includeWorkAuth ? workAuth : '',
      currentTitle,
      submittedRate,
      vendorName: effectiveVendorInput,
      noticePeriod,
      linkedinUrl,
      customFieldValues,
      privacyConsent,
      privacyNoticeVersion: roleDetails?.privacyNotice?.version || '2026-11-22',
      honeypotWebsite,
      file: includeResume ? cvFile : null,
    });

    setIsSubmitting(true);
    try {
      const res = await apiClient.post(`/public/apply/${encodeURIComponent(token)}`, formData);
      if (res.data?.success && res.data.data) {
        setConfirmation(res.data.data);
      } else {
        setFormError('Unable to submit application. Please try again.');
      }
    } catch (err: any) {
      setFormError(
        err?.response?.data?.message ||
        err?.message ||
        'Unable to submit application right now.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#fafaf8] flex items-center justify-center p-6">
        <div className="bg-white border border-[#e8e7e2] card-shadow rounded-2xl px-8 py-10 text-center space-y-3 max-w-md w-full">
          <Loader2 className="w-7 h-7 text-[#0f5c56] animate-spin mx-auto" />
          <p className="text-sm font-semibold text-[#0e100f]">Loading position details...</p>
        </div>
      </div>
    );
  }

  if (unavailableMessage || !roleDetails) {
    return (
      <div className="min-h-screen bg-[#fafaf8] flex items-center justify-center p-6">
        <div className="bg-white border border-[#e8e7e2] card-shadow rounded-2xl px-8 py-10 text-center space-y-4 max-w-md w-full">
          <div className="w-12 h-12 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#555958] flex items-center justify-center mx-auto">
            <Briefcase className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-bold text-[#0e100f]">Application Link Unavailable</h1>
            <p className="text-xs text-[#555958] leading-relaxed">
              {unavailableMessage || 'This position is no longer accepting applications.'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (batchConfirmation) {
    const isPreviewSubmission = batchConfirmation.isPreview || isPreviewMode;
    const count = batchConfirmation.submitted.length;
    return (
      <div className="min-h-screen bg-[#fafaf8] flex items-center justify-center p-6">
        <div className="bg-white border border-[#e8e7e2] card-shadow rounded-2xl p-8 max-w-lg w-full text-center space-y-5">
          <div className="w-14 h-14 rounded-full border bg-[#eef7f5] border-[#cde6df] text-[#0f5c56] flex items-center justify-center mx-auto">
            {isPreviewSubmission ? (
              <Eye className="w-7 h-7" />
            ) : (
              <CheckCircle2 className="w-7 h-7" />
            )}
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium border px-2.5 py-0.5 rounded-full text-[#0e100f] bg-white border-[#e8e7e2] leading-none">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              {isPreviewSubmission
                ? 'Preview Complete'
                : `${count} ${count === 1 ? 'Consultant' : 'Consultants'} Submitted`}
            </span>
            <h1 className="text-xl font-bold text-[#0e100f] pt-1">
              {isPreviewSubmission
                ? `Preview looks great (${count} ready)`
                : `${count} ${count === 1 ? 'Consultant' : 'Consultants'} Received`}
            </h1>
            <p className="text-xs text-[#555958] leading-relaxed">
              {isPreviewSubmission ? (
                <>
                  Your vendor batch entry on{' '}
                  <span className="font-semibold text-[#0e100f]">{formTemplate.name}</span> for{' '}
                  <span className="font-semibold text-[#0e100f]">
                    {batchConfirmation.opportunityTitle}
                  </span>{' '}
                  is ready. Since this is a preview, no applications were saved.
                </>
              ) : (
                <>
                  All attached consultant resumes were received by{' '}
                  <span className="font-semibold text-[#0e100f]">
                    {batchConfirmation.agencyName}
                  </span>{' '}
                  for{' '}
                  <span className="font-semibold text-[#0e100f]">
                    {batchConfirmation.opportunityTitle}
                  </span>
                  {batchConfirmation.vendorName
                    ? ` under ${batchConfirmation.vendorName}`
                    : ''}
                  .
                </>
              )}
            </p>
          </div>

          <div className="bg-[#f5f4f0] border border-[#e8e7e2] rounded-xl p-3.5 text-left text-xs space-y-2 max-h-56 overflow-y-auto">
            {batchConfirmation.submitted.map((sub, idx) => (
              <div
                key={`${sub.email}_${idx}`}
                className="flex items-center justify-between gap-2 pb-1.5 border-b border-[#e8e7e2] last:border-b-0 last:pb-0"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#0e100f] truncate">{sub.fullName}</div>
                  <div className="text-[11px] text-[#7c817f] truncate">{sub.fileName}</div>
                </div>
                <span className="text-[11px] font-semibold text-[#0f5c56] shrink-0">
                  {isPreviewSubmission ? 'Ready' : 'Submitted'}
                </span>
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setBatchConfirmation(null);
              setVendorBatch([]);
              setCollapsedBatchIds({});
              setBatchNotice('');
              setPrivacyConsent(false);
              setFormError('');
              setValidationAttempted(false);
            }}
            className="px-5 py-2.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-xs font-semibold text-[#0e100f] inline-flex items-center gap-1.5 cursor-pointer transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isPreviewSubmission ? 'Back to Form' : 'Submit More Consultants'}</span>
          </button>
        </div>
      </div>
    );
  }

  if (confirmation) {
    const isPreviewSubmission = confirmation.submissionId === 'preview-only' || isPreviewMode;
    return (
      <div className="min-h-screen bg-[#fafaf8] flex items-center justify-center p-6">
        <div className="bg-white border border-[#e8e7e2] card-shadow rounded-2xl p-8 max-w-lg w-full text-center space-y-5">
          <div className="w-14 h-14 rounded-full border bg-[#eef7f5] border-[#cde6df] text-[#0f5c56] flex items-center justify-center mx-auto">
            {isPreviewSubmission ? (
              <Eye className="w-7 h-7" />
            ) : (
              <CheckCircle2 className="w-7 h-7" />
            )}
          </div>
          <div className="space-y-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-medium border px-2.5 py-0.5 rounded-full text-[#0e100f] bg-white border-[#e8e7e2] leading-none">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              {isPreviewSubmission ? 'Preview Complete' : 'Application Submitted'}
            </span>
            <h1 className="text-xl font-bold text-[#0e100f] pt-1">
              {isPreviewSubmission
                ? `Everything looks good, ${confirmation.candidateName}`
                : `Thank you, ${confirmation.candidateName}`}
            </h1>
            <p className="text-xs text-[#555958] leading-relaxed">
              {isPreviewSubmission ? (
                <>
                  Your test entry on{' '}
                  <span className="font-semibold text-[#0e100f]">{formTemplate.name}</span> for{' '}
                  <span className="font-semibold text-[#0e100f]">
                    {confirmation.opportunityTitle}
                  </span>{' '}
                  is ready. Since this is a preview, no application was saved.
                </>
              ) : (
                <>
                  Your resume has been received by{' '}
                  <span className="font-semibold text-[#0e100f]">{confirmation.agencyName}</span>{' '}
                  for{' '}
                  <span className="font-semibold text-[#0e100f]">
                    {confirmation.opportunityTitle}
                  </span>
                  . Our recruiting team will review your profile and follow up shortly.
                </>
              )}
            </p>
          </div>
          <div className="bg-[#f5f4f0] border border-[#e8e7e2] rounded-xl p-3.5 text-left text-xs space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7c817f]">Position</span>
              <span className="font-semibold text-[#0e100f]">{confirmation.opportunityTitle}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7c817f]">Submitted To</span>
              <span className="font-semibold text-[#0e100f]">{confirmation.agencyName}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#7c817f]">Status</span>
              <span
                className={`font-semibold ${isPreviewSubmission ? 'text-[#555958]' : 'text-[#0f5c56]'
                  }`}
              >
                {isPreviewSubmission ? 'Preview Only' : 'Received & Under Review'}
              </span>
            </div>
          </div>
          {isPreviewSubmission && (
            <button
              type="button"
              onClick={() => setConfirmation(null)}
              className="px-4 py-2 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-xs font-semibold text-[#0e100f] inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Back to Form</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const skillList = Array.from(
    new Map(
      roleDetails.skillsRequired
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => [s.toLowerCase(), s])
    ).values()
  );
  const INITIAL_VISIBLE_SKILLS = 18;
  const visibleSkills = showAllSkills ? skillList : skillList.slice(0, INITIAL_VISIBLE_SKILLS);
  const hiddenSkillsCount = Math.max(0, skillList.length - INITIAL_VISIBLE_SKILLS);

  // Clean location label without redundant "(Onsite)" suffix
  const cleanLocationLabel =
    roleDetails.location
      .replace(/\s*\((?:Onsite|On-Site|Remote|Hybrid)\)\s*$/i, '')
      .trim() || roleDetails.location;

  const autoGeneratedSummary = buildClientSafeSummaryHtml({
    opportunityTitle: roleDetails.opportunityTitle,
    openPositions: roleDetails.openPositions,
    workModel: roleDetails.workModel,
    location: cleanLocationLabel,
    skillsRequired: skillList.join(', '),
  });

  const roleSummaryText =
    (roleDetails.publicDescription && roleDetails.publicDescription.trim()) ||
    autoGeneratedSummary;
  const highlights = Array.isArray(roleDetails.highlights) ? roleDetails.highlights : [];
  const summaryAlreadyHasBullets = /<(?:ul|ol)\b/i.test(roleSummaryText);

  const formHeading =
    formTemplate.heading && formTemplate.heading !== 'Submit Candidate Profile & Resume'
      ? formTemplate.heading
      : 'Apply for this job';
  const defaultFormSubheadingPlain =
    'Candidates applying directly or partner agencies submitting consultants can attach a resume below.';
  const plainSubheading = String(formTemplate.subheading || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const hasCustomSubheading =
    Boolean(plainSubheading) && plainSubheading !== defaultFormSubheadingPlain;

  const inputBaseClass =
    'w-full px-3 py-2 rounded-xl border text-xs text-[#0e100f] bg-white placeholder:text-[#7c817f] focus:outline-none focus:border-[#0f5c56] focus:ring-1 focus:ring-[#0f5c56]';

  return (
    <div className="min-h-screen bg-[#fafaf8] text-[#0e100f] flex flex-col">
      {/* Warm Stone Minimal Top Header */}
      <header className="border-b border-[#e8e7e2] bg-[#f5f4f0]">
        <div className="max-w-6xl w-full mx-auto px-6 sm:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            {roleDetails.organizationLogo && (
              <img
                src={roleDetails.organizationLogo}
                alt={roleDetails.agencyName}
                className="w-8 h-8 rounded-lg object-contain shrink-0"
              />
            )}
            <span className="text-[15px] font-bold tracking-tight text-[#0e100f] truncate">
              {roleDetails.agencyName}
            </span>
          </div>

          {isPreviewMode && (
            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline-flex items-center gap-1.5 text-xs text-[#555958]">
                <span
                  className={`w-1.5 h-1.5 rounded-full ${roleDetails.publicLinkEnabled ? 'bg-emerald-500' : 'bg-amber-500'
                    }`}
                />
                <span>
                  {roleDetails.publicLinkEnabled ? 'Live link active' : 'Draft mode'} &middot; Submissions aren&rsquo;t saved
                </span>
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-[#e8e7e2] text-[11px] font-medium text-[#0e100f] tracking-tight leading-none">
                <Eye className="w-3 h-3 text-[#0f5c56] shrink-0" />
                <span>Preview</span>
              </span>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-6xl w-full mx-auto px-6 sm:px-8 py-8 sm:py-10 flex-1">
        {/* Clean Editorial Job Title & Metadata */}
        <div className="max-w-3xl">
          <h1 className="text-2xl sm:text-[28px] font-bold text-[#0e100f] tracking-[-0.025em] leading-tight">
            {roleDetails.opportunityTitle}
          </h1>
          <div className="mt-2 text-xs sm:text-sm text-[#555958] flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{roleDetails.workModel}</span>
            {cleanLocationLabel &&
              !cleanLocationLabel.toLowerCase().includes(roleDetails.workModel.toLowerCase()) && (
                <>
                  <span className="text-[#c8c6be]">&middot;</span>
                  <span>{cleanLocationLabel}</span>
                </>
              )}
            {roleDetails.engagementSummary && (
              <>
                <span className="text-[#c8c6be]">&middot;</span>
                <span>{roleDetails.engagementSummary}</span>
              </>
            )}
            <span className="text-[#c8c6be]">&middot;</span>
            <span>
              {roleDetails.openPositions}{' '}
              {roleDetails.openPositions === 1 ? 'opening' : 'openings'}
            </span>
          </div>
        </div>

        {/* Two-Column Content Grid */}
        <div className="mt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-start">
          {/* LEFT COLUMN (5 cols): Open Editorial Role Overview & Skills */}
          <div className="lg:col-span-5 space-y-6">
            <section>
              <h2 className="text-sm font-semibold text-[#0e100f] mb-2">About the role</h2>
              <RichTextDisplay content={roleSummaryText} />
            </section>

            {highlights.length > 0 && !summaryAlreadyHasBullets && (
              <section>
                <h2 className="text-sm font-semibold text-[#0e100f] mb-2">What you will do</h2>
                <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#555958] leading-relaxed">
                  {highlights.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </section>
            )}

            {skillList.length > 0 && (
              <section>
                <h2 className="text-sm font-semibold text-[#0e100f] mb-1.5">
                  Skills we are looking for
                </h2>
                <p className="text-sm text-[#555958] leading-relaxed">
                  {visibleSkills.join(', ')}
                  {hiddenSkillsCount > 0 && (
                    <>
                      {' '}
                      <button
                        type="button"
                        onClick={() => setShowAllSkills((prev) => !prev)}
                        className="text-xs font-semibold text-[#0f5c56] hover:text-[#0c4c47] underline underline-offset-2 cursor-pointer"
                      >
                        {showAllSkills ? 'Show less' : `+${hiddenSkillsCount} more`}
                      </button>
                    </>
                  )}
                </p>
              </section>
            )}
          </div>

          {/* RIGHT COLUMN (7 cols): Wide Crisp Bordered Application Form */}
          <div className="lg:col-span-7">
            <form
              noValidate
              onSubmit={handleSubmit}
              className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-6 sm:p-7 space-y-4"
            >
              <div>
                <h2 className="text-base font-bold text-[#0e100f]">{formHeading}</h2>
                {hasCustomSubheading ? (
                  <RichTextDisplay
                    content={formTemplate.subheading}
                    className="mt-1 text-xs text-[#555958] [&_p]:!text-xs [&_p]:!leading-relaxed [&_p]:!mb-1 [&_li]:!text-xs [&_ul]:!my-1"
                  />
                ) : (
                  <p className="text-xs text-[#555958] mt-0.5">
                    Fields marked * are required.
                  </p>
                )}
                {!isVendorBatchForm && lockedVendorName && !formTemplate.includeVendorName && (
                  <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[11px] font-medium text-[#0f5c56]">
                    <span>Partner Vendor:</span>
                    <strong className="font-semibold">{lockedVendorName}</strong>
                  </div>
                )}
              </div>

              {/* Anti-spam honeypot (hidden from human visitors) */}
              <div className="sr-only" aria-hidden="true">
                <label htmlFor="hp_website">Website</label>
                <input
                  id="hp_website"
                  name="_hpWebsite"
                  type="text"
                  tabIndex={-1}
                  autoComplete="off"
                  value={honeypotWebsite}
                  onChange={(e) => setHoneypotWebsite(e.target.value)}
                />
              </div>

              {/* Compact File Browser Bar / Multi-CV Vendor Queue */}
              {isVendorBatchForm ? (
                (() => {
                  const isAnyParsing = vendorBatch.some((it) => it.parsing);
                  const pendingBatchCount = vendorBatch.filter(
                    (it) => it.status !== 'submitted'
                  ).length;
                  const duplicateEmails = findDuplicateBatchEmails(vendorBatch);
                  const effectiveSharedVendorName = lockedVendorName || submittedVendorName.trim();
                  const showSharedVendorField = Boolean(
                    lockedVendorName || formTemplate.includeVendorName
                  );
                  const isLockedSharedVendor = Boolean(lockedVendorName);
                  const allCollapsed =
                    vendorBatch.length > 0 &&
                    vendorBatch.every((it) => Boolean(collapsedBatchIds[it.localId]));
                  const parsedItems = vendorBatch.filter(
                    (it) => !it.parsing && (it.parseChecked || validationAttempted) && it.status !== 'submitted'
                  );
                  const missingItemsCount = parsedItems.filter((it) => {
                    const m = getVendorCandidateMissingFields(
                      it,
                      formTemplate,
                      effectiveSharedVendorName
                    );
                    const em = it.email.trim().toLowerCase();
                    return m.length > 0 || Boolean(em && duplicateEmails.has(em));
                  }).length;
                  const readyItemsCount = parsedItems.length - missingItemsCount;

                  return (
                    <div className="space-y-4">
                      {showSharedVendorField && (
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="block text-xs font-medium text-[#0e100f]">
                              Partner / Vendor Agency Name{' '}
                              {isLockedSharedVendor || formTemplate.requireVendorName ? (
                                '*'
                              ) : (
                                <span className="text-[#7c817f] font-normal">(optional)</span>
                              )}
                            </label>
                            {isLockedSharedVendor ? (
                              <span className="text-[11px] font-medium text-[#0f5c56]">
                                Selected Vendor
                              </span>
                            ) : validationAttempted &&
                              formTemplate.requireVendorName &&
                              !submittedVendorName.trim() ? (
                                <span className="text-[11px] font-medium text-rose-600">
                                  Required
                                </span>
                              ) : null}
                          </div>
                          <input
                            type="text"
                            disabled={isSubmitting && !isLockedSharedVendor}
                            readOnly={isLockedSharedVendor}
                            value={isLockedSharedVendor ? lockedVendorName : submittedVendorName}
                            onChange={(e) => {
                              if (!isLockedSharedVendor) setSubmittedVendorName(e.target.value);
                            }}
                            placeholder="e.g. Partner Staffing Firm LLC"
                            className={`${inputBaseClass} ${
                              isLockedSharedVendor
                                ? 'border-[#d5d4ce] bg-[#f5f4f0] text-[#0e100f] font-medium cursor-not-allowed'
                                : validationAttempted &&
                                    formTemplate.requireVendorName &&
                                    !submittedVendorName.trim()
                                  ? INVALID_FIELD_CLASSES
                                  : 'border-[#d5d4ce]'
                            }`}
                          />
                        </div>
                      )}

                      <div className="space-y-2">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <label className="block text-xs font-medium text-[#0e100f]">
                            {includeResume ? (
                              <>
                                Consultant Resumes / CVs{requireResume ? ' *' : ''}{' '}
                                <span className="text-[#7c817f] font-normal">
                                  (attach 1 or up to {MAX_VENDOR_BATCH_CVS} at once)
                                </span>
                              </>
                            ) : (
                              <>
                                Consultants{' '}
                                <span className="text-[#7c817f] font-normal">
                                  (add up to {MAX_VENDOR_BATCH_CVS} consultants)
                                </span>
                              </>
                            )}
                          </label>
                          <div className="flex items-center gap-2">
                            {vendorBatch.length > 0 && (
                              <span className="text-[11px] font-semibold text-[#0f5c56] tabular-nums">
                                {vendorBatch.length}/{MAX_VENDOR_BATCH_CVS} added
                              </span>
                            )}
                            {vendorBatch.length < MAX_VENDOR_BATCH_CVS && (
                              <button
                                type="button"
                                disabled={isSubmitting}
                                onClick={handleAddManualVendorCandidate}
                                className="h-7 px-2.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                              >
                                <Plus className="w-3 h-3 text-[#0f5c56]" />
                                <span>Add Manually</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {includeResume && (
                          <div
                            onClick={() => {
                              if (vendorBatch.length < MAX_VENDOR_BATCH_CVS && !isSubmitting) {
                                vendorBatchInputRef.current?.click();
                              }
                            }}
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              if (!isSubmitting) {
                                void handleVendorBatchFilesPick(e.dataTransfer.files);
                              }
                            }}
                            className={`rounded-xl border border-dashed transition-colors ${
                              vendorBatch.length >= MAX_VENDOR_BATCH_CVS
                                ? 'border-[#e8e7e2] bg-[#fafaf8] opacity-75 cursor-not-allowed'
                                : validationAttempted && vendorBatch.length === 0
                                  ? 'border-rose-400 bg-rose-50/30 cursor-pointer'
                                  : 'border-[#c8c7c0] hover:border-[#0f5c56] bg-[#fafaf8] hover:bg-[#eef7f5]/35 cursor-pointer'
                            } ${vendorBatch.length === 0 ? 'p-5 text-center' : 'px-3.5 py-2.5 flex items-center justify-between gap-3'}`}
                          >
                            <input
                              ref={vendorBatchInputRef}
                              type="file"
                              multiple
                              accept={ALLOWED_CV_ACCEPT}
                              onChange={(e) => {
                                void handleVendorBatchFilesPick(e.target.files);
                                e.target.value = '';
                              }}
                              className="hidden"
                            />
                            {vendorBatch.length === 0 ? (
                              <div className="space-y-1.5">
                                <div className="w-9 h-9 rounded-full bg-white border border-[#e8e7e2] text-[#0f5c56] flex items-center justify-center mx-auto">
                                  <CloudUpload className="w-4 h-4" />
                                </div>
                                <div className="text-xs font-semibold text-[#0e100f]">
                                  Select or drop 1 or multiple consultant CVs
                                </div>
                                <p className="text-[11px] text-[#7c817f]">
                                  PDF, DOCX, DOC, TXT or RTF &middot; Up to {MAX_VENDOR_BATCH_CVS} CVs (15 MB each). Names, emails &amp; titles auto-fill.
                                </p>
                              </div>
                            ) : (
                              <>
                                <div className="flex items-center gap-2 min-w-0 text-xs">
                                  <CloudUpload className="w-4 h-4 text-[#0f5c56] shrink-0" />
                                  <span className="font-medium text-[#0e100f] truncate">
                                    {vendorBatch.length >= MAX_VENDOR_BATCH_CVS
                                      ? `Maximum ${MAX_VENDOR_BATCH_CVS} consultants reached for this batch`
                                      : 'Drop additional CVs here or click Add CVs'}
                                  </span>
                                </div>
                                {vendorBatch.length < MAX_VENDOR_BATCH_CVS && (
                                  <span className="h-7 px-3 rounded-full bg-white border border-[#d5d4ce] text-[#0e100f] font-semibold text-[11px] inline-flex items-center gap-1 shrink-0">
                                    <Plus className="w-3 h-3" />
                                    <span>Add CVs</span>
                                  </span>
                                )}
                              </>
                            )}
                          </div>
                        )}

                        {batchNotice && (
                          <p className="text-[11px] font-medium text-amber-700">{batchNotice}</p>
                        )}
                      </div>

                      {vendorBatch.length > 0 && (
                        <div className="space-y-2">
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                                Review Consultants ({vendorBatch.length})
                              </span>
                              {!isAnyParsing && parsedItems.length > 0 && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                                    missingItemsCount > 0
                                      ? 'bg-rose-50 border border-rose-200 text-rose-700'
                                      : 'bg-emerald-50 border border-emerald-200 text-emerald-700'
                                  }`}
                                >
                                  {missingItemsCount > 0
                                    ? `${missingItemsCount} need required fields`
                                    : `${readyItemsCount}/${parsedItems.length} ready`}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-3">
                              {vendorBatch.length < MAX_VENDOR_BATCH_CVS && (
                                <button
                                  type="button"
                                  disabled={isSubmitting}
                                  onClick={handleAddManualVendorCandidate}
                                  className="text-[11px] font-semibold text-[#0e100f] hover:text-[#0f5c56] inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                                >
                                  <Plus className="w-3 h-3" />
                                  <span>Add row</span>
                                </button>
                              )}
                              {vendorBatch.length >= 2 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const nextState: Record<string, boolean> = {};
                                    if (!allCollapsed) {
                                      vendorBatch.forEach((it) => {
                                        nextState[it.localId] = true;
                                      });
                                    }
                                    setCollapsedBatchIds(nextState);
                                  }}
                                  className="text-[11px] font-semibold text-[#0f5c56] hover:text-[#0b4641] cursor-pointer"
                                >
                                  {allCollapsed ? 'Expand all' : 'Collapse all'}
                                </button>
                              )}
                            </div>
                          </div>

                          <div
                            ref={vendorScrollListRef}
                            className="rounded-xl border border-[#eeede7] bg-[#fafaf8]/60 p-2.5 max-h-[430px] sm:max-h-[470px] overflow-y-auto space-y-2.5"
                          >
                            {vendorBatch.map((item, idx) => {
                              const isCollapsed = Boolean(collapsedBatchIds[item.localId]);
                              const cleanEmail = item.email.trim().toLowerCase();
                              const isDupEmail = Boolean(cleanEmail && duplicateEmails.has(cleanEmail));
                              const shouldCheckCard =
                                !item.parsing &&
                                (Boolean(item.parseChecked) ||
                                  validationAttempted ||
                                  item.status === 'failed');
                              const missingFields = shouldCheckCard
                                ? getVendorCandidateMissingFields(
                                    item,
                                    formTemplate,
                                    effectiveSharedVendorName
                                  )
                                : [];
                              const hasRowError =
                                item.status === 'failed' ||
                                missingFields.length > 0 ||
                                isDupEmail;
                              const isSubmitted = item.status === 'submitted';
                              const cardTitle =
                                item.fullName.trim() ||
                                (item.file ? item.file.name.replace(/\.[^.]+$/, '') : '') ||
                                `Consultant #${idx + 1}`;
                              const isCardCvInvalid =
                                shouldCheckCard && requireResume && !item.file;

                              return (
                                <div
                                  key={item.localId}
                                  className={`rounded-xl border transition-colors ${
                                    isSubmitted
                                      ? 'border-emerald-200 bg-emerald-50/40'
                                      : hasRowError
                                        ? 'border-rose-300 bg-rose-50/20'
                                        : 'border-[#e8e7e2] bg-white'
                                  }`}
                                >
                                  <div
                                    onClick={() =>
                                      setCollapsedBatchIds((prev) => ({
                                        ...prev,
                                        [item.localId]: !prev[item.localId],
                                      }))
                                    }
                                    className="px-3.5 py-2.5 flex items-center justify-between gap-2 cursor-pointer"
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      <span className="w-5 h-5 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[10px] font-bold text-[#0e100f] flex items-center justify-center shrink-0">
                                        {idx + 1}
                                      </span>
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold text-[#0e100f] truncate">
                                          {cardTitle}
                                        </div>
                                        <div className="text-[11px] text-[#7c817f] truncate">
                                          {item.file
                                            ? `${item.file.name} · ${(item.file.size / 1024).toFixed(0)} KB`
                                            : 'Manual entry · Attach CV inside card'}
                                        </div>
                                      </div>
                                    </div>

                                    <div
                                      className="flex items-center gap-1.5 shrink-0"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      {item.parsing ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#eef7f5] text-[#0f5c56] text-[10px] font-semibold">
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          <span>Reading...</span>
                                        </span>
                                      ) : item.status === 'submitting' ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#eef7f5] text-[#0f5c56] text-[10px] font-semibold">
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                          <span>Submitting...</span>
                                        </span>
                                      ) : isSubmitted ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-semibold">
                                          <CheckCircle2 className="w-3 h-3" />
                                          <span>Submitted</span>
                                        </span>
                                      ) : item.status === 'failed' ? (
                                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-semibold">
                                          Failed
                                        </span>
                                      ) : isDupEmail ? (
                                        <span className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-semibold">
                                          Duplicate Email
                                        </span>
                                      ) : missingFields.length > 0 ? (
                                        <span
                                          title={`Missing required: ${missingFields.join(', ')}`}
                                          className="px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 text-[10px] font-semibold"
                                        >
                                          {missingFields.length} missing
                                        </span>
                                      ) : shouldCheckCard && (!requireResume || item.file) ? (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#eef7f5] text-[#0f5c56] text-[10px] font-semibold">
                                          <CheckCircle2 className="w-3 h-3" />
                                          <span>Ready</span>
                                        </span>
                                      ) : requireResume && !item.file ? (
                                        <span className="px-2 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-semibold">
                                          Needs CV
                                        </span>
                                      ) : null}

                                      {!isSubmitted && (
                                        <button
                                          type="button"
                                          disabled={isSubmitting}
                                          onClick={() => {
                                            setVendorBatch((prev) =>
                                              prev.filter((it) => it.localId !== item.localId)
                                            );
                                          }}
                                          aria-label={`Remove ${cardTitle}`}
                                          className="p-1 text-[#7c817f] hover:text-rose-600 rounded-full transition-colors cursor-pointer disabled:opacity-40"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}

                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCollapsedBatchIds((prev) => ({
                                            ...prev,
                                            [item.localId]: !prev[item.localId],
                                          }))
                                        }
                                        aria-label={isCollapsed ? 'Expand candidate details' : 'Collapse candidate details'}
                                        className="p-1 text-[#7c817f] hover:text-[#0e100f] rounded-full cursor-pointer"
                                      >
                                        {isCollapsed ? (
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        ) : (
                                          <ChevronUp className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    </div>
                                  </div>

                                  {!isCollapsed && (
                                    <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#eeede7] bg-white rounded-b-xl space-y-3">
                                      {item.submitError && (
                                        <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-medium">
                                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                          <span>{item.submitError}</span>
                                        </div>
                                      )}

                                      <CandidateFieldsGrid
                                        values={{
                                          fullName: item.fullName,
                                          email: item.email,
                                          phone: item.phone,
                                          workAuth: item.workAuth,
                                          currentTitle: item.currentTitle,
                                          submittedRate: item.submittedRate,
                                          submittedVendorName: effectiveSharedVendorName,
                                          noticePeriod: item.noticePeriod,
                                          linkedinUrl: item.linkedinUrl,
                                          customFieldValues: item.customFieldValues,
                                        }}
                                        onPatch={(patch) =>
                                          updateVendorBatchItem(item.localId, patch)
                                        }
                                        formTemplate={formTemplate}
                                        validationAttempted={shouldCheckCard}
                                        lockedVendorName={lockedVendorName}
                                        hideVendorField={true}
                                        duplicateEmail={isDupEmail}
                                        disabled={isSubmitting || isSubmitted}
                                        inputBaseClass={inputBaseClass}
                                        renderResumeField={({ required: cardCvReq, label }) => (
                                          <div className="space-y-1">
                                            <div className="flex items-center justify-between gap-2">
                                              <span className="text-[11px] font-medium text-[#0e100f]">
                                                {label}{' '}
                                                {cardCvReq ? (
                                                  '*'
                                                ) : (
                                                  <span className="text-[#7c817f] font-normal">
                                                    (optional)
                                                  </span>
                                                )}
                                              </span>
                                              {isCardCvInvalid && (
                                                <span className="text-[11px] font-medium text-rose-600">
                                                  Required
                                                </span>
                                              )}
                                            </div>
                                            <label
                                              className={`px-2.5 py-1.5 rounded-xl border flex items-center justify-between gap-2 text-xs transition-colors ${
                                                isSubmitting || isSubmitted
                                                  ? 'border-[#e8e7e2] bg-[#fafaf8] cursor-not-allowed opacity-75'
                                                  : isCardCvInvalid
                                                    ? 'border-rose-400 bg-rose-50/30 cursor-pointer'
                                                    : 'border-[#d5d4ce] bg-[#fafaf8] hover:border-[#0f5c56] cursor-pointer'
                                              }`}
                                            >
                                              <input
                                                type="file"
                                                disabled={isSubmitting || isSubmitted}
                                                accept={ALLOWED_CV_ACCEPT}
                                                onChange={(e) => {
                                                  void handleAssignCardCvFile(
                                                    item.localId,
                                                    e.target.files?.[0]
                                                  );
                                                  e.target.value = '';
                                                }}
                                                className="hidden"
                                              />
                                              <div className="flex items-center gap-2 min-w-0">
                                                <FileText className="w-3.5 h-3.5 text-[#555958] shrink-0" />
                                                <span className="text-[#0e100f] font-medium truncate">
                                                  {item.file
                                                    ? item.file.name
                                                    : 'Choose CV file (.pdf, .docx, .doc, .txt, .rtf)...'}
                                                </span>
                                              </div>
                                              {!isSubmitted && (
                                                <span className="px-2.5 py-0.5 rounded-full border border-[#d5d4ce] bg-white text-[11px] font-semibold text-[#0e100f] shrink-0">
                                                  {item.file ? 'Replace CV' : 'Browse...'}
                                                </span>
                                              )}
                                            </label>
                                          </div>
                                        )}
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {isAnyParsing && (
                        <div className="text-[11px] font-medium text-[#0f5c56] flex items-center gap-1.5">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span>Extracting details from attached resumes...</span>
                        </div>
                      )}

                      {pendingBatchCount === 0 && vendorBatch.length > 0 && !isSubmitting && (
                        <p className="text-[11px] text-emerald-700 font-medium">
                          All {vendorBatch.length} consultants above have been submitted.
                        </p>
                      )}
                    </div>
                  );
                })()
              ) : (
                <>
                <CandidateFieldsGrid
                  values={{
                    fullName,
                    email,
                    phone,
                    workAuth,
                    currentTitle,
                    submittedRate,
                    submittedVendorName,
                    noticePeriod,
                    linkedinUrl,
                    customFieldValues,
                  }}
                  onPatch={(patch) => {
                    if (patch.fullName !== undefined) setFullName(patch.fullName);
                    if (patch.email !== undefined) setEmail(patch.email);
                    if (patch.phone !== undefined) setPhone(patch.phone);
                    if (patch.workAuth !== undefined) setWorkAuth(patch.workAuth);
                    if (patch.currentTitle !== undefined) setCurrentTitle(patch.currentTitle);
                    if (patch.submittedRate !== undefined) setSubmittedRate(patch.submittedRate);
                    if (patch.submittedVendorName !== undefined)
                      setSubmittedVendorName(patch.submittedVendorName);
                    if (patch.noticePeriod !== undefined) setNoticePeriod(patch.noticePeriod);
                    if (patch.linkedinUrl !== undefined) setLinkedinUrl(patch.linkedinUrl);
                    if (patch.customFieldValues !== undefined)
                      setCustomFieldValues(patch.customFieldValues);
                  }}
                  formTemplate={formTemplate}
                  validationAttempted={validationAttempted || cvParseChecked}
                  lockedVendorName={lockedVendorName}
                  inputBaseClass={inputBaseClass}
                  renderResumeField={({ required: singleCvReq, label }) => (
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <label className="block text-xs font-medium text-[#0e100f]">
                          {label}{' '}
                          {singleCvReq ? (
                            '*'
                          ) : (
                            <span className="text-[#7c817f] font-normal">(optional)</span>
                          )}
                        </label>
                        {isParsingCv ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0f5c56]">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            <span>Reading resume...</span>
                          </span>
                        ) : cvAutoFilled ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0f5c56]">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Auto-filled</span>
                          </span>
                        ) : isCvInvalid ? (
                          <span className="text-[11px] font-medium text-rose-600">Required</span>
                        ) : null}
                      </div>

                      {cvFile ? (
                        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-[#d5d4ce] bg-[#fafaf8] text-xs">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="w-4 h-4 text-[#555958] shrink-0" />
                            <span className="font-medium text-[#0e100f] truncate">
                              {cvFile.name}
                            </span>
                            <span className="text-[11px] text-[#7c817f] shrink-0">
                              ({(cvFile.size / 1024).toFixed(0)} KB)
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              parseRequestIdRef.current += 1;
                              setCvFile(null);
                              setIsParsingCv(false);
                              setCvAutoFilled(false);
                              setCvParseChecked(false);
                              if (fileInputRef.current) fileInputRef.current.value = '';
                            }}
                            className="p-1 text-[#7c817f] hover:text-rose-600 rounded-full transition-colors cursor-pointer shrink-0"
                            aria-label="Remove resume file"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div
                          onClick={() => fileInputRef.current?.click()}
                          onDragOver={(e) => e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            handleCvPick(e.dataTransfer.files?.[0]);
                          }}
                          className={`px-2.5 py-1.5 rounded-xl border flex items-center gap-3 cursor-pointer bg-white transition-colors ${
                            isCvInvalid
                              ? 'border-rose-400 bg-rose-50/30'
                              : 'border-[#d5d4ce] hover:border-[#b8b7af]'
                          }`}
                        >
                          <span className="px-3 py-1 rounded-full border border-[#d5d4ce] bg-[#f5f4f0] text-xs font-medium text-[#0e100f] shrink-0">
                            Browse...
                          </span>
                          <span className="text-xs text-[#555958] truncate">No file selected.</span>
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept={ALLOWED_CV_ACCEPT}
                            onChange={(e) => handleCvPick(e.target.files?.[0])}
                            className="hidden"
                          />
                        </div>
                      )}

                      <p className="text-[11px] text-[#555958]">
                        PDF, DOCX, DOC, TXT or RTF. Up to 15 MB.
                      </p>
                    </div>
                  )}
                />
                </>
              )}

              {formError && (
                <div className="flex items-start gap-2 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
                  <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="pt-1 space-y-3">
                <label
                  className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
                    !privacyConsent
                      ? 'border-rose-400 bg-rose-50/40 text-rose-900'
                      : 'border-[#e8e7e2] bg-[#fafaf8] text-[#555958] hover:border-[#d5d4ce]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={privacyConsent}
                    onChange={(e) => setPrivacyConsent(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[#d5d4ce] accent-[#0f5c56] focus:ring-[#0f5c56] shrink-0 cursor-pointer"
                  />
                  <span className="leading-relaxed">
                    I consent to{' '}
                    <strong className="font-semibold text-[#0e100f]">
                      {roleDetails.agencyName}
                    </strong>{' '}
                    processing and storing my application, resume, and contact details for recruiting and bench consideration until I withdraw consent or request deletion in accordance with the{' '}
                    <a
                      href={roleDetails.privacyNotice?.privacyPolicyUrl || 'https://squadpipe.com/privacy-policy'}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#0f5c56] hover:text-[#0c4c47] underline underline-offset-2 font-medium"
                    >
                      Privacy Policy
                    </a>
                    . I may withdraw consent or request deletion anytime via{' '}
                    <span className="font-medium text-[#0e100f]">
                      {roleDetails.privacyNotice?.grievanceEmail || 'privacy@squadpipe.com'}
                    </span>
                    . *
                    {!privacyConsent && (
                      <span className="block text-[11px] font-medium text-rose-700 mt-1">
                        Privacy consent must stay checked to submit this application.
                      </span>
                    )}
                  </span>
                </label>

                {!isPreviewMode && (
                  <div className="flex items-center gap-1.5 text-[11px] text-[#555958]">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0f5c56] shrink-0" />
                    <span>
                      Your details will be shared directly with {roleDetails.agencyName}.
                    </span>
                  </div>
                )}
                <button
                  type="submit"
                  disabled={
                    !privacyConsent ||
                    isSubmitting ||
                    (isVendorBatchForm &&
                      (vendorBatch.some((it) => it.parsing) ||
                        (vendorBatch.length > 0 &&
                          vendorBatch.every((it) => it.status === 'submitted'))))
                  }
                  className="w-full py-2.5 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  {isSubmitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {(() => {
                      if (!isVendorBatchForm) {
                        return isSubmitting ? 'Submitting application...' : 'Submit application';
                      }
                      const pending = vendorBatch.filter((it) => it.status !== 'submitted').length;
                      if (isSubmitting) {
                        return `Submitting ${pending} ${pending === 1 ? 'consultant' : 'consultants'}...`;
                      }
                      if (vendorBatch.length === 0) return 'Attach CV(s) to Submit';
                      if (pending === 0) return 'All Consultants Submitted';
                      return `Submit ${pending} ${pending === 1 ? 'Consultant' : 'Consultants'}`;
                    })()}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      </main>

      {/* Warm Stone Minimal Footer */}
      <footer className="border-t border-[#e8e7e2] bg-[#f5f4f0] mt-auto">
        <div className="max-w-6xl w-full mx-auto px-6 sm:px-8 py-4 flex items-center justify-between gap-4 text-[11px] text-[#7c817f]">
          <span>&copy; {roleDetails.agencyName}</span>
          <span>Powered by SquadPipe</span>
        </div>
      </footer>
    </div>
  );
};
