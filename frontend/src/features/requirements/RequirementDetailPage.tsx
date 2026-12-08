import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  Briefcase,
  Building2,
  Calendar,
  CalendarClock,
  CalendarX,
  Check,
  CheckCircle2,
  Copy,
  DollarSign,
  Eye,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Globe,
  Layers,
  Link2,
  Loader2,
  Mail,
  MapPin,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  User,
  UserPlus,
  UsersRound,
  X,
} from 'lucide-react';
import { AiIcon } from '../../components/shared/AiBrand';
import { apiClient, emitAppToast } from '../../config/api.config';
import {
  ApplicationFormTemplate,
  BillablePlacement,
  Requirement,
  Candidate,
  RequirementSubmission,
  SubmissionNote,
  Vendor,
} from '../../types';
import {
  buildFormTemplateSelectConfig,
  DEFAULT_APPLICATION_FORMS,
  resolveCategoryDefaultForm,
  summarizeFormTemplateFields,
} from '../../utils/applicationForms';
import { useCurrency } from '../../utils/currency';
import { useAiCapabilities } from '../../utils/workspaceBrand';
import { useClientPagination } from '../../utils/usePagination';
import {
  extractRateSortValue,
  sortArrayByColumn,
  useTableSort,
} from '../../utils/tableSort';
import {
  formatDateTimeBadge,
  getInitials,
  mapRequirementFromApi,
  mapSubmissionFromApi,
  mapVendorFromApi,
} from '../../utils/entityMappers';
import {
  buildApplicantStageOptions,
  getStageDotClass,
  getStageIndex,
} from '../../utils/stageStyles';
import { useMasterTaxonomies } from '../../components/shared/DynamicCustomFieldsSection';
import {
  DetailBreadcrumb,
  DetailInlineSkillsRow,
  DetailTabItem,
  DetailUnderlineTabs,
} from '../../components/shared/DetailPageShell';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { PlacementModals } from '../billable/PlacementModals';
import { MaskedValue } from '../../components/shared/MaskedValue';
import { ConfirmDeleteModal } from '../../components/shared/ConfirmDeleteModal';
import { SortableTableHeader } from '../../components/shared/SortableTableHeader';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_ROW_CLASS,
  STAFFING_GRID_ROW_STATIC_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_THEAD_CLASS,
  STAFFING_GRID_TH_CLASS,
} from '../../components/shared/StaffingGrid';
import { TablePagination } from '../../components/shared/TablePagination';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { AnimatedModal } from '../../components/shared/MotionPrimitives';
import { RichTextEditor } from '../../components/shared/RichTextEditor';
import { RichTextDisplay } from '../../components/shared/RichTextDisplay';
import { buildClientSafeSummaryHtml, isHtmlContent } from '../../utils/richText';
import { AttachBenchDrawer } from '../../components/modals/AttachBenchDrawer';
import { PreparePitchModal } from '../../components/modals/PreparePitchModal';
import {
  CapabilityFitModal,
  EditRequirementModal,
  RequirementNotesModal,
  SelectPartnerVendorsModal,
  getCapabilityBadgeStyle,
  hasEvaluatedFitScore,
} from './RequirementDetailModals';

interface RequirementDetailPageProps {
  requirement: Requirement | null;
  backLabel?: string;
  onBack: () => void;
  candidates: Candidate[];
  vendors?: Vendor[];
  placements?: BillablePlacement[];
  rateMasked?: boolean;
  onAssignCandidate: (req: Requirement, candidate: Candidate) => void;
  onAttachCandidates?: (
    req: Requirement,
    candidateIds: string[],
    precomputedCapabilities?: Record<string, import('../../types').CapabilitySummary>
  ) => Promise<void> | void;
  onUpdateSubmissionStage?: (
    req: Requirement,
    submissionId: string,
    stage: RequirementSubmission['stage']
  ) => Promise<void> | void;
  onUpdateSubmissionNotes?: (
    req: Requirement,
    submissionId: string,
    payload: {
      interviewDate?: string | null;
      interviewNotes?: string | null;
      stage?: string;
      action?: 'add' | 'edit' | 'delete';
      noteId?: string;
      noteText?: string | null;
    }
  ) => Promise<void> | void;
  onDetachSubmission?: (req: Requirement, submissionId: string) => Promise<void> | void;
  onOpenResumePreview: (candidate: Candidate) => void;
  onSelectPlacement?: (placement: BillablePlacement) => void;
  onUpdatePlacement?: (placement: BillablePlacement) => Promise<void> | void;
  onOpenPlacementWizard: (req: Requirement, candidate?: Candidate | null) => void;
  onEditReq?: (req: Requirement) => void;
  onUpdateReq?: (req: Requirement) => Promise<Requirement | void> | void;
  onRequirementUpdated?: (req: Requirement) => void;
  onOpenCsvImport?: (req: Requirement) => void;
  onOpenResumeParser?: (req: Requirement) => void;
  onPreviewApplicationForm?: (req: Requirement, templateId?: string) => void;
  initialTab?: WorkspaceTab;
  onWorkspaceTabChange?: (tab: WorkspaceTab) => void;
  benchPickerCloseToken?: number;
  showToast?: (title: string, message: string, icon?: string) => void;
}

type ApplicantFilterTab = 'All' | 'Active' | 'Interview' | 'Selected' | 'Placed' | 'Closed';
type WorkspaceTab = 'applicants' | 'placed' | 'details' | 'vendors';

function isEndedPlacementStatus(status?: string | null): boolean {
  const lower = String(status || '').trim().toLowerCase();
  return lower === 'terminated' || lower === 'completed';
}

function formatDisplayName(rawName?: string | null, fallback = 'Applicant'): string {
  return (
    String(rawName || '')
      .replace(/_+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || fallback
  );
}

function formatWorkModelLabel(raw?: string | null): string {
  const upper = String(raw || '').trim().toUpperCase();
  if (upper === 'REMOTE') return 'Remote';
  if (upper === 'HYBRID') return 'Hybrid';
  if (upper === 'ONSITE') return 'Onsite';
  return upper ? upper.charAt(0) + upper.slice(1).toLowerCase() : '';
}

function formatLocationDisplay(rawLocation?: string | null, workModelLabel?: string): string {
  const loc = String(rawLocation || '').trim();
  if (!loc) return 'Location TBD';
  if (!workModelLabel) return loc;
  const escaped = workModelLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const cleaned = loc
    .replace(new RegExp(`\\s*\\(${escaped}\\)\\s*$`, 'i'), '')
    .replace(/\s*\((?:onsite|on-site|hybrid|remote)\)\s*$/i, '')
    .trim();
  return cleaned || loc;
}

function formatClientContactDisplay(
  rawContact: Requirement['clientContact'],
  rawTitle?: Requirement['clientContactTitle']
): { name: string; title: string } {
  const rawNameStr =
    typeof rawContact === 'object' && rawContact !== null
      ? (rawContact as any).fullName || (rawContact as any).name || ''
      : String(rawContact || '');
  const explicitTitle =
    typeof rawTitle === 'object' && rawTitle !== null
      ? String((rawTitle as any).designation || '').trim()
      : String(rawTitle || '').trim();

  const trimmedName = rawNameStr.trim();
  if (!trimmedName) {
    return { name: 'Primary Hiring Lead', title: explicitTitle };
  }

  // Strip duplicated trailing designation if it matches explicitTitle (e.g. "Name, Senior Director")
  if (explicitTitle) {
    const escaped = explicitTitle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const stripped = trimmedName
      .replace(new RegExp(`\\s*(?:,|\\||-)\\s*${escaped}\\s*$`, 'i'), '')
      .trim();
    return {
      name: stripped || trimmedName,
      title: explicitTitle,
    };
  }

  const sepMatch = trimmedName.match(/^([^,|]+?)\s*(?:,|\|)\s*(.{6,})$/);
  if (sepMatch && !/^(?:jr\.?|sr\.?|ii|iii|iv|phd|mba|pmp|cpa)$/i.test(sepMatch[2].trim())) {
    return {
      name: sepMatch[1].trim(),
      title: sepMatch[2].trim(),
    };
  }

  return {
    name: trimmedName,
    title: explicitTitle,
  };
}

function splitRateAndTerm(formatted: string): { amount: string; term: string } {
  const clean = formatted.trim();
  const parenMatch = clean.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  if (parenMatch) {
    return {
      amount: parenMatch[1].trim(),
      term: parenMatch[2].trim(),
    };
  }
  return { amount: clean, term: '' };
}

export const RequirementDetailPage: React.FC<RequirementDetailPageProps> = ({
  requirement,
  backLabel = 'Back to Pipeline',
  onBack,
  candidates,
  vendors = [],
  placements = [],
  rateMasked = false,
  onAssignCandidate,
  onAttachCandidates,
  onUpdateSubmissionStage,
  onUpdateSubmissionNotes,
  onDetachSubmission,
  onOpenResumePreview,
  onSelectPlacement,
  onUpdatePlacement,
  onOpenPlacementWizard,
  onEditReq,
  onUpdateReq,
  onRequirementUpdated,
  onOpenCsvImport,
  onOpenResumeParser,
  onPreviewApplicationForm,
  initialTab = 'applicants',
  onWorkspaceTabChange,
  benchPickerCloseToken,
  showToast,
}) => {
  const { formatRate, symbol: currencySymbol } = useCurrency();
  const aiCapabilities = useAiCapabilities();
  const taxonomies = useMasterTaxonomies(true);

  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>(initialTab || 'applicants');

  useEffect(() => {
    setWorkspaceTab(initialTab || 'applicants');
  }, [requirement?.id, initialTab]);

  const handleWorkspaceTabChange = (nextTab: WorkspaceTab) => {
    setWorkspaceTab(nextTab);
    onWorkspaceTabChange?.(nextTab);
  };
  const [applicantTab, setApplicantTab] = useState<ApplicantFilterTab>('All');
  const [applicantSearch, setApplicantSearch] = useState('');
  const applicantsSort = useTableSort<'applicant' | 'fitScore' | 'rate' | 'stage'>('fitScore', 'desc');
  const placedSort = useTableSort<'resourceName' | 'skillRole' | 'customer' | 'startDate' | 'billRate' | 'status'>();
  const [fitModalSubId, setFitModalSubId] = useState<string | null>(null);
  const [evaluatingSubId, setEvaluatingSubId] = useState<string | null>(null);
  const [pitchTargetSub, setPitchTargetSub] = useState<RequirementSubmission | null>(null);
  const [endingTarget, setEndingTarget] = useState<{
    placement: BillablePlacement;
    submission?: RequirementSubmission;
    nextStage?: RequirementSubmission['stage'];
  } | null>(null);
  const [showBenchPicker, setShowBenchPicker] = useState(false);

  useEffect(() => {
    if (benchPickerCloseToken) {
      setShowBenchPicker(false);
    }
  }, [benchPickerCloseToken]);
  const [busySubId, setBusySubId] = useState<string | null>(null);
  const [subToDetach, setSubToDetach] = useState<{
    sub: RequirementSubmission;
    displayName: string;
  } | null>(null);
  const [editingNotesSub, setEditingNotesSub] = useState<RequirementSubmission | null>(null);
  const [notesModalMode, setNotesModalMode] = useState<'notes' | 'interview' | 'closed'>('notes');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [confirmDeleteNoteId, setConfirmDeleteNoteId] = useState<string | null>(null);
  const [busyNoteId, setBusyNoteId] = useState<string | null>(null);
  const [draftInterviewDate, setDraftInterviewDate] = useState('');
  const [draftNotesText, setDraftNotesText] = useState('');
  const [isSavingNotes, setIsSavingNotes] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editForm, setEditForm] = useState<Requirement | null>(requirement);
  const [editOpenPositions, setEditOpenPositions] = useState<string>('1');
  const [editOpenPosError, setEditOpenPosError] = useState<string>('');
  const [hydratedReq, setHydratedReq] = useState<Requirement | null>(null);
  const [isUpdatingPublicForm, setIsUpdatingPublicForm] = useState(false);
  const [isEditingPublicDesc, setIsEditingPublicDesc] = useState(false);
  const [draftPublicDesc, setDraftPublicDesc] = useState('');
  const [copiedPublicLink, setCopiedPublicLink] = useState(false);
  const [copiedVendorId, setCopiedVendorId] = useState<string | null>(null);
  const [copiedAllVendorLinks, setCopiedAllVendorLinks] = useState(false);
  const [showVendorPickerModal, setShowVendorPickerModal] = useState(false);
  const [vendorLinkSearch, setVendorLinkSearch] = useState('');
  const [publicFormError, setPublicFormError] = useState('');
  const [isOpeningPreview, setIsOpeningPreview] = useState(false);
  const [applicationForms, setApplicationForms] =
    useState<ApplicationFormTemplate[]>(DEFAULT_APPLICATION_FORMS);
  const [fallbackVendors, setFallbackVendors] = useState<Vendor[]>([]);
  const [isLoadingVendors, setIsLoadingVendors] = useState(false);
  const knownCandidatesRef = useRef<Map<string, Candidate>>(new Map());
  const notesTextareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    for (const c of candidates) {
      if (c?.id) knownCandidatesRef.current.set(c.id, c);
    }
  }, [candidates]);

  useEffect(() => {
    setEditForm(requirement);
    setEditOpenPositions(requirement ? String(requirement.openPositions || 1) : '1');
    setEditOpenPosError('');
    setIsEditing(false);
    setWorkspaceTab('applicants');
    setApplicantTab('All');
    setApplicantSearch('');
    applicantsSort.resetSort();
    placedSort.resetSort();
    setFitModalSubId(null);
    setEvaluatingSubId(null);
    setPitchTargetSub(null);
    setEndingTarget(null);
    setShowBenchPicker(false);
    setSubToDetach(null);
    setConfirmDeleteNoteId(null);
    setEditingNotesSub(null);
    setEditingNoteId(null);
    setBusyNoteId(null);
    setDraftInterviewDate('');
    setDraftNotesText('');
    setIsEditingPublicDesc(false);
    setDraftPublicDesc(requirement?.publicDescription || '');
    setCopiedPublicLink(false);
    setCopiedVendorId(null);
    setCopiedAllVendorLinks(false);
    setShowVendorPickerModal(false);
    setVendorLinkSearch('');
    setPublicFormError('');
  }, [requirement?.id]);

  const requirementSubmissionsSig = useMemo(
    () =>
      (requirement?.submissions || [])
        .map(
          (s) =>
            `${s.id}:${s.stage}:${s.capabilityScore ?? ''}:${s.capabilitySummary?.evaluatedWithAi ? 1 : 0}`
        )
        .join('|'),
    [requirement?.submissions]
  );

  useEffect(() => {
    setHydratedReq(null);
  }, [requirement?.id, requirementSubmissionsSig]);

  useEffect(() => {
    if (!requirement?.id) return;
    const needsFullHydration =
      !Array.isArray(requirement.submissions) ||
      (requirement.submissions.length === 0 && (requirement.submissionCount ?? 0) > 0);
    const hasCustomSort = Boolean(applicantsSort.sort.sortBy);
    if (!needsFullHydration && !hasCustomSort) return;

    let active = true;
    apiClient
      .get(`/requirements/${requirement.id}`, {
        params: applicantsSort.sortParams,
      })
      .then((res) => {
        if (active && res.data?.success && res.data.data) {
          setHydratedReq(mapRequirementFromApi(res.data.data));
        }
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [
    requirement?.id,
    applicantsSort.sort.sortBy,
    applicantsSort.sort.sortDir,
    applicantsSort.sortParams,
    requirement?.submissions?.length,
    requirement?.submissionCount,
    requirementSubmissionsSig,
  ]);

  useEffect(() => {
    if (requirement) {
      setEditForm(requirement);
    }
  }, [requirement]);

  const effectiveRequirement =
    hydratedReq && requirement && hydratedReq.id === requirement.id ? hydratedReq : requirement;

  useEffect(() => {
    let active = true;
    apiClient
      .get('/application-forms')
      .then((res) => {
        if (!active) return;
        if (res.data?.success && Array.isArray(res.data.data) && res.data.data.length > 0) {
          setApplicationForms(res.data.data);
        }
      })
      .catch(() => {
        // Fallback to default templates
      });
    return () => {
      active = false;
    };
  }, [workspaceTab]);

  useEffect(() => {
    if (vendors.length > 0) return;
    if (workspaceTab !== 'details' && !showVendorPickerModal) return;

    let active = true;
    setIsLoadingVendors(true);
    apiClient
      .get('/vendors')
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.data?.data)) {
          setFallbackVendors(res.data.data.map(mapVendorFromApi));
        }
      })
      .catch(() => {
        // Keep empty list if request fails
      })
      .finally(() => {
        if (active) setIsLoadingVendors(false);
      });

    return () => {
      active = false;
    };
  }, [vendors.length, workspaceTab, showVendorPickerModal]);

  const availableVendors = vendors.length > 0 ? vendors : fallbackVendors;

  const updatePublicFormConfig = async (payload: {
    enabled?: boolean;
    regenerateToken?: boolean;
    publicDescription?: string | null;
    publicFormTemplateId?: string | null;
    publicVendorFormTemplateId?: string | null;
    publicFormVendorId?: string | null;
    publicVendorIds?: string[];
    vendorLinksEnabled?: boolean;
    regenerateVendorId?: string;
    removeVendorId?: string;
  }): Promise<boolean> => {
    if (!effectiveRequirement || isUpdatingPublicForm) return false;
    setIsUpdatingPublicForm(true);
    setPublicFormError('');
    try {
      const res = await apiClient.post(
        `/requirements/${effectiveRequirement.id}/public-form`,
        payload
      );
      if (res.data?.success && res.data.data) {
        const mapped = mapRequirementFromApi(res.data.data);
        setHydratedReq(mapped);
        onRequirementUpdated?.(mapped);
        setDraftPublicDesc(mapped.publicDescription || '');
        if (payload.publicDescription !== undefined) {
          setIsEditingPublicDesc(false);
        }
        return true;
      }
      return false;
    } catch (err: any) {
      setPublicFormError(
        err?.response?.data?.message || err?.message || 'Failed to update public form settings.'
      );
      return false;
    } finally {
      setIsUpdatingPublicForm(false);
    }
  };

  const publicFormEnabled = Boolean(effectiveRequirement?.publicFormEnabled);
  const publicVendorLinksEnabled =
    typeof effectiveRequirement?.publicVendorLinksEnabled === 'boolean'
      ? effectiveRequirement.publicVendorLinksEnabled
      : Boolean(
          effectiveRequirement?.publicFormEnabled &&
            Array.isArray(effectiveRequirement?.publicVendorLinks) &&
            effectiveRequirement.publicVendorLinks.length > 0
        );
  const publicFormToken = effectiveRequirement?.publicFormToken || '';
  const publicShareUrl =
    publicFormToken && typeof window !== 'undefined'
      ? `${window.location.origin}/apply/${publicFormToken}`
      : '';

  const buildApplyUrl = (tok: string) =>
    tok && typeof window !== 'undefined' ? `${window.location.origin}/apply/${tok}` : '';

  const handleCopyPublicLink = async () => {
    if (!publicShareUrl) return;
    try {
      await navigator.clipboard.writeText(publicShareUrl);
      setCopiedPublicLink(true);
      setTimeout(() => setCopiedPublicLink(false), 2000);
    } catch {
      setPublicFormError('Could not copy link automatically. Copy it directly from the field.');
    }
  };

  const handleCopyVendorLink = async (vendorId: string, url: string) => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedVendorId(vendorId);
      setTimeout(() => {
        setCopiedVendorId((prev) => (prev === vendorId ? null : prev));
      }, 2000);
    } catch {
      setPublicFormError('Could not copy vendor link automatically.');
    }
  };

  const handleOpenPublicFormPreview = async (options?: {
    templateId?: string;
    vendorToken?: string;
  }) => {
    if (!effectiveRequirement || isOpeningPreview) return;
    setIsOpeningPreview(true);
    setPublicFormError('');
    const previewWin = typeof window !== 'undefined' ? window.open('', '_blank') : null;
    if (previewWin) {
      previewWin.opener = null;
      previewWin.document.write(
        '<p style="font-family:system-ui,sans-serif;padding:24px;color:#475569;font-size:13px">Loading application form preview...</p>'
      );
    }

    try {
      const res = await apiClient.post(
        `/requirements/${effectiveRequirement.id}/public-form-preview`,
        {
          templateId: options?.templateId || activeDirectForm.id,
          ...(options?.vendorToken ? { vendorToken: options.vendorToken } : {}),
        }
      );
      const data = res.data?.data;
      if (data?.requirement) {
        const mapped = mapRequirementFromApi(data.requirement);
        setHydratedReq(mapped);
        onRequirementUpdated?.(mapped);
      }

      const previewUrl =
        data?.previewPath && typeof window !== 'undefined'
          ? `${window.location.origin}${data.previewPath}`
          : '';
      if (!previewUrl) {
        previewWin?.close();
        setPublicFormError('Could not generate application form preview link.');
        return;
      }

      if (previewWin && !previewWin.closed) {
        previewWin.location.replace(previewUrl);
      } else if (typeof window !== 'undefined') {
        window.open(previewUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err: any) {
      previewWin?.close();
      setPublicFormError(
        err?.response?.data?.message || err?.message || 'Failed to open application form preview.'
      );
    } finally {
      setIsOpeningPreview(false);
    }
  };

  const handleEvaluateSubmission = async (sub: RequirementSubmission) => {
    if (!effectiveRequirement || evaluatingSubId || sub.id.startsWith('legacy_')) return;
    setEvaluatingSubId(sub.id);
    try {
      const res = await apiClient.post(`/submissions/${sub.id}/evaluate`);
      if (res.data?.success && res.data.data) {
        const updatedSub = mapSubmissionFromApi(res.data.data);
        const currentSubs = Array.isArray(effectiveRequirement.submissions)
          ? effectiveRequirement.submissions
          : [];
        const nextSubs = currentSubs.map((item) =>
          item.id === updatedSub.id ? { ...item, ...updatedSub } : item
        );
        const updatedReq: Requirement = {
          ...effectiveRequirement,
          submissions: nextSubs,
        };
        setHydratedReq(updatedReq);
        onRequirementUpdated?.(updatedReq);
        setFitModalSubId(sub.id);
      }
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Could not evaluate candidate fit right now.';
      if (showToast) {
        showToast('Fit Score Check Failed', msg, 'error');
      } else {
        emitAppToast('Fit Score Check Failed', msg, 'error');
      }
    } finally {
      setEvaluatingSubId(null);
    }
  };

  const submissions = useMemo<RequirementSubmission[]>(() => {
    if (!effectiveRequirement) return [];
    if (Array.isArray(effectiveRequirement.submissions) && effectiveRequirement.submissions.length > 0) {
      return effectiveRequirement.submissions;
    }
    if (effectiveRequirement.resourceName) {
      const legacyCand = candidates.find(
        (c) => c.fullName.toLowerCase() === effectiveRequirement.resourceName!.toLowerCase()
      );
      return [
        {
          id: `legacy_${effectiveRequirement.id}`,
          candidateId: legacyCand?.id || '',
          fullName: effectiveRequirement.resourceName,
          currentTitle: legacyCand?.currentTitle,
          workAuth: legacyCand?.workAuth,
          hourlyRate: legacyCand?.hourlyRate,
          stage:
            effectiveRequirement.status === 'Requirement'
              ? 'Submitted'
              : effectiveRequirement.status,
          candidate: legacyCand,
        },
      ];
    }
    return [];
  }, [effectiveRequirement, candidates]);

  const openNotesEditor = (
    sub: RequirementSubmission,
    mode: 'notes' | 'interview' | 'closed' = 'notes',
    targetNote?: SubmissionNote | null
  ) => {
    setEditingNotesSub(sub);
    setConfirmDeleteNoteId(null);
    setNotesModalMode(mode);
    setDraftInterviewDate(sub.interviewDateTime || sub.interviewDate || '');
    if (targetNote) {
      setEditingNoteId(targetNote.id);
      setDraftNotesText(targetNote.text);
    } else {
      setEditingNoteId(null);
      setDraftNotesText('');
    }
  };

  const handleSaveSubmissionNotes = async () => {
    if (!requirement || !onUpdateSubmissionNotes || !editingNotesSub || isSavingNotes) return;
    const liveSub = submissions.find((s) => s.id === editingNotesSub.id) || editingNotesSub;
    const cleanText = draftNotesText.trim();
    const prevDate = liveSub.interviewDateTime || liveSub.interviewDate || '';
    const dateChanged = notesModalMode === 'interview' && draftInterviewDate !== prevDate;

    if ((notesModalMode === 'notes' || notesModalMode === 'closed' || editingNoteId) && !cleanText) {
      return;
    }
    if (!editingNoteId && !cleanText && !dateChanged) {
      setEditingNotesSub(null);
      return;
    }

    setIsSavingNotes(true);
    try {
      await onUpdateSubmissionNotes(requirement, liveSub.id, {
        ...(cleanText
          ? {
            action: editingNoteId ? 'edit' : 'add',
            ...(editingNoteId ? { noteId: editingNoteId } : {}),
            noteText: cleanText,
          }
          : {}),
        ...(dateChanged ? { interviewDate: draftInterviewDate || null } : {}),
      });
      setEditingNoteId(null);
      setDraftNotesText('');
      if (notesModalMode !== 'notes' || !cleanText) {
        setEditingNotesSub(null);
      }
    } catch {
      // Toast handled by parent caller
    } finally {
      setIsSavingNotes(false);
    }
  };

  const handleDeleteSubmissionNote = async (sub: RequirementSubmission, noteId: string) => {
    if (!requirement || !onUpdateSubmissionNotes || busyNoteId) return;
    setBusyNoteId(noteId);
    try {
      await onUpdateSubmissionNotes(requirement, sub.id, {
        action: 'delete',
        noteId,
      });
      setConfirmDeleteNoteId(null);
      if (editingNoteId === noteId) {
        setEditingNoteId(null);
        setDraftNotesText('');
      }
    } catch {
      // Toast handled by parent caller
    } finally {
      setBusyNoteId(null);
    }
  };

  const reqPlacementsSummary =
    effectiveRequirement?.activePlacements || requirement?.activePlacements || [];

  const linkedPlacements = useMemo<Array<BillablePlacement & { isSummaryOnly: boolean }>>(() => {
    const reqId = effectiveRequirement?.id || requirement?.id;
    const summaryIds = new Set(reqPlacementsSummary.map((p) => p.id));
    const matchedFull = placements.filter(
      (p) => (reqId && p.requirementId === reqId) || summaryIds.has(p.id)
    );
    const fullById = new Map(matchedFull.map((p) => [p.id, p]));
    const fallbackEntries = reqPlacementsSummary
      .filter((ap) => !fullById.has(ap.id))
      .map((ap) => ({
        id: ap.id,
        recruiter: '',
        deployment: 'Onshore',
        customer: effectiveRequirement?.companyName || requirement?.companyName || '',
        resourceName: ap.resourceName,
        phone: '',
        email: '',
        skillRole: effectiveRequirement?.opportunityTitle || requirement?.opportunityTitle || '',
        startDate: '',
        endDate: '',
        billing: '',
        status: (ap.status === 'ACTIVE' ? 'Active' : ap.status) as BillablePlacement['status'],
        candidateId: ap.candidateId || undefined,
        requirementId: reqId,
        isSummaryOnly: true,
      }));
    return [
      ...matchedFull.map((p) => ({ ...p, isSummaryOnly: false })),
      ...fallbackEntries,
    ];
  }, [
    placements,
    reqPlacementsSummary,
    effectiveRequirement?.id,
    requirement?.id,
    effectiveRequirement?.companyName,
    requirement?.companyName,
    effectiveRequirement?.opportunityTitle,
    requirement?.opportunityTitle,
  ]);

  const findActivePlacementForSubmission = (sub: RequirementSubmission) => {
    const nameLower = sub.fullName.trim().toLowerCase();
    const displayLower = formatDisplayName(sub.fullName).toLowerCase();
    const matchesCandidate = (p: (typeof linkedPlacements)[number]) => {
      if (isEndedPlacementStatus(p.status)) return false;
      if (sub.candidateId && p.candidateId === sub.candidateId) return true;
      const resourceLower = p.resourceName.trim().toLowerCase();
      return resourceLower === nameLower || resourceLower === displayLower;
    };
    return (
      linkedPlacements.find((p) => !p.isSummaryOnly && matchesCandidate(p)) ||
      linkedPlacements.find(matchesCandidate) ||
      null
    );
  };

  const isPlacedApplicant = (sub: RequirementSubmission): boolean =>
    Boolean(findActivePlacementForSubmission(sub));

  const renderEndAgreementButton = (placement: BillablePlacement) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        setEndingTarget({ placement });
      }}
      title="End active consultant agreement"
      className="h-7 px-3 inline-flex items-center gap-1 rounded-full border border-[#d5d4ce] bg-white hover:bg-rose-50 text-[#0e100f] hover:text-rose-700 hover:border-rose-200 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
    >
      <CalendarX className="w-3 h-3 text-rose-500 shrink-0" />
      <span>End Agreement</span>
    </button>
  );

  const activeApplicantsCount = submissions.filter(
    (s) => s.stage.trim().toLowerCase() !== 'closed'
  ).length;
  const interviewApplicantsCount = submissions.filter(
    (s) => s.stage.trim().toLowerCase() === 'interview'
  ).length;
  const selectedApplicantsCount = submissions.filter(
    (s) => s.stage.trim().toLowerCase() === 'selected'
  ).length;
  const placedApplicantsCount = submissions.filter(isPlacedApplicant).length;
  const closedApplicantsCount = submissions.length - activeApplicantsCount;
  const publicIntakeCount = submissions.filter((s) => s.intakeSource === 'PUBLIC_FORM').length;

  const filteredSubmissions = useMemo(() => {
    const filtered = submissions.filter((sub) => {
      const stageLower = sub.stage.trim().toLowerCase();
      if (applicantTab === 'Active' && stageLower === 'closed') return false;
      if (applicantTab === 'Interview' && stageLower !== 'interview') return false;
      if (applicantTab === 'Selected' && stageLower !== 'selected') return false;
      if (applicantTab === 'Placed' && !isPlacedApplicant(sub)) return false;
      if (applicantTab === 'Closed' && stageLower !== 'closed') return false;
      const q = applicantSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        formatDisplayName(sub.fullName).toLowerCase().includes(q) ||
        (sub.currentTitle || '').toLowerCase().includes(q) ||
        sub.stage.toLowerCase().includes(q) ||
        (sub.interviewNotes || '').toLowerCase().includes(q)
      );
    });

    if (!applicantsSort.sort.sortBy) {
      return filtered;
    }

    return sortArrayByColumn(filtered, applicantsSort.sort, {
      applicant: (s) => formatDisplayName(s.fullName),
      fitScore: (s) =>
        hasEvaluatedFitScore(s.capabilityScore, s.capabilitySummary, aiCapabilities.enabled)
          ? (s.capabilityScore ?? null)
          : null,
      rate: (s) => (rateMasked ? null : extractRateSortValue(s.submittedRate || s.hourlyRate)),
      stage: (s) => s.stage || '',
    });
  }, [
    submissions,
    applicantTab,
    applicantSearch,
    applicantsSort.sort,
    linkedPlacements,
    rateMasked,
    aiCapabilities.enabled,
  ]);

  const sortedPlacements = useMemo(() => {
    if (!placedSort.sort.sortBy) return linkedPlacements;
    return sortArrayByColumn(linkedPlacements, placedSort.sort, {
      resourceName: (p) => formatDisplayName(p.resourceName, 'Consultant'),
      skillRole: (p) => p.skillRole || effectiveRequirement?.opportunityTitle || '',
      customer: (p) => p.customer || effectiveRequirement?.companyName || '',
      startDate: (p) => (p.startDate ? new Date(p.startDate) : null),
      billRate: (p) => (rateMasked ? null : extractRateSortValue(p.billing || p.payRate)),
      status: (p) => p.status || 'Active',
    });
  }, [linkedPlacements, placedSort.sort, effectiveRequirement?.companyName, rateMasked]);

  const applicantsPg = useClientPagination(
    filteredSubmissions,
    10,
    `${requirement?.id || ''}|${applicantTab}|${applicantSearch}|${applicantsSort.sort.sortBy || ''}|${applicantsSort.sort.sortDir}`
  );

  const placedPg = useClientPagination(
    sortedPlacements,
    10,
    `${requirement?.id || ''}|placed|${placedSort.sort.sortBy || ''}|${placedSort.sort.sortDir}`
  );

  const directForms = useMemo(
    () => applicationForms.filter((f) => !f.isVendorForm),
    [applicationForms]
  );
  const vendorForms = useMemo(
    () => applicationForms.filter((f) => Boolean(f.isVendorForm)),
    [applicationForms]
  );
  const sortedVendors = useMemo(
    () => [...availableVendors].sort((a, b) => a.name.localeCompare(b.name)),
    [availableVendors]
  );
  const onlineSubmissions = useMemo(
    () => submissions.filter((s) => s.intakeSource === 'PUBLIC_FORM'),
    [submissions]
  );
  const onlineDirectSubmissions = useMemo(
    () => onlineSubmissions.filter((s) => !s.submittedVendorName),
    [onlineSubmissions]
  );
  const onlineVendorSubmissions = useMemo(
    () => onlineSubmissions.filter((s) => Boolean(s.submittedVendorName)),
    [onlineSubmissions]
  );
  const vendorSubmissionCounts = useMemo(() => {
    const counts = new Map<string, { name: string; count: number }>();
    for (const sub of onlineVendorSubmissions) {
      const rawName = String(sub.submittedVendorName || '').trim();
      if (!rawName) continue;
      const key = rawName.toLowerCase();
      const prev = counts.get(key);
      if (prev) prev.count += 1;
      else counts.set(key, { name: rawName, count: 1 });
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [onlineVendorSubmissions]);

  if (!requirement) {
    return (
      <section className="max-w-7xl mx-auto py-16 text-center space-y-3">
        <p className="text-sm font-semibold text-[#555958]">Requisition not found.</p>
        <button
          type="button"
          onClick={onBack}
          className="h-9 inline-flex items-center gap-1.5 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{backLabel}</span>
        </button>
      </section>
    );
  }

  const reqView = effectiveRequirement || requirement;
  const openPositions = reqView.openPositions || 1;
  const filledPositions =
    reqView.filledPositions ?? reqView.activePlacements?.length ?? 0;
  const fillPercent = Math.min(100, Math.round((filledPositions / openPositions) * 100));
  const isPositionsFull = filledPositions >= openPositions;
  const workModelLabel = formatWorkModelLabel(reqView.workModel);
  const locationLabel = formatLocationDisplay(reqView.location, workModelLabel);

  const resolveCandidateForSubmission = (sub: RequirementSubmission): Candidate | null => {
    if (sub.candidate) return sub.candidate;
    if (sub.candidateId) {
      const byId =
        candidates.find((c) => c.id === sub.candidateId) ||
        knownCandidatesRef.current.get(sub.candidateId);
      if (byId) return byId;
    }
    return (
      candidates.find((c) => c.fullName.trim().toLowerCase() === sub.fullName.trim().toLowerCase()) ||
      null
    );
  };

  const resolvePlacementCandidateForSubmission = (
    sub: RequirementSubmission,
    resolvedBase?: Candidate | null
  ): Candidate => {
    const base = resolvedBase ?? resolveCandidateForSubmission(sub);
    if (base) {
      return {
        ...base,
        hourlyRate: sub.submittedRate || base.hourlyRate || sub.hourlyRate || '',
        vendorName: sub.submittedVendorName || base.vendorName,
      };
    }
    return {
      id: sub.candidateId || sub.id,
      fullName: sub.fullName,
      email: sub.email || '',
      phone: sub.phone || '',
      currentTitle: sub.currentTitle || '',
      workAuth: sub.workAuth || '',
      education: '',
      skillset: sub.skillset || '',
      hourlyRate: sub.submittedRate || sub.hourlyRate || '',
      relocation: '',
      resumeName: sub.resumeName || '',
      resumeFormat: sub.resumeFormat || 'PDF',
      resumeFileUrl: sub.resumeFileUrl,
      assignedRecruiter: sub.recruiterName || '',
      pipelineStage: sub.stage,
      vendorName: sub.submittedVendorName || undefined,
    };
  };

  const skills = reqView.skillsRequired
    ? reqView.skillsRequired.split(',').map((s) => s.trim()).filter(Boolean)
    : [];

  const { name: clientContactLabel, title: clientContactTitle } = formatClientContactDisplay(
    reqView.clientContact,
    reqView.clientContactTitle
  );
  const hiringLeadInitials = getInitials(clientContactLabel);

  const assignedRecruiterLabel =
    typeof reqView.assignedRecruiter === 'object' && reqView.assignedRecruiter !== null
      ? (reqView.assignedRecruiter as any).fullName ||
      (reqView.assignedRecruiter as any).name ||
      'Desk Sourcing Specialist'
      : reqView.assignedRecruiter || 'Desk Sourcing Specialist';
  const ownerInitials = getInitials(assignedRecruiterLabel);
  const targetBillNum = Number(reqView.targetBillRate || 0);
  const targetPayNum = Number(reqView.targetPayRate || 0);
  const commercialSpread =
    targetBillNum > 0 && targetPayNum > 0 ? targetBillNum - targetPayNum : null;

  const customFieldEntries = Object.entries(reqView.customFields || {}).filter(
    ([k, v]) => !k.startsWith('_') && v !== null && v !== undefined && String(v).trim() !== ''
  );

  const defaultDirectForm = resolveCategoryDefaultForm(applicationForms, false);
  const defaultVendorForm = resolveCategoryDefaultForm(applicationForms, true);

  const rawDirectFormId =
    reqView.publicFormTemplateId ||
    (reqView.customFields && typeof reqView.customFields === 'object'
      ? reqView.customFields._publicFormTemplateId || ''
      : '');
  const matchedDirectForm = rawDirectFormId
    ? directForms.find((f) => f.id === rawDirectFormId)
    : undefined;
  const directFormSelect = buildFormTemplateSelectConfig(
    directForms,
    defaultDirectForm,
    matchedDirectForm?.id
  );
  const activeDirectForm = matchedDirectForm || defaultDirectForm;

  const rawVendorFormId =
    reqView.publicVendorFormTemplateId ||
    (reqView.customFields && typeof reqView.customFields === 'object'
      ? reqView.customFields._publicVendorFormTemplateId || ''
      : '') ||
    (rawDirectFormId && vendorForms.some((f) => f.id === rawDirectFormId)
      ? rawDirectFormId
      : '');
  const matchedVendorForm = rawVendorFormId
    ? vendorForms.find((f) => f.id === rawVendorFormId)
    : undefined;
  const vendorFormSelect = buildFormTemplateSelectConfig(
    vendorForms,
    defaultVendorForm,
    matchedVendorForm?.id
  );
  const activeVendorForm = matchedVendorForm || defaultVendorForm;

  const explicitVendorId =
    reqView.publicFormVendorId ||
    (reqView.customFields && typeof reqView.customFields === 'object'
      ? reqView.customFields._publicFormVendorId || ''
      : '');
  const selectedFormVendor = explicitVendorId
    ? availableVendors.find((v) => v.id === explicitVendorId) || null
    : null;
  const rawVendorLinks = Array.isArray(reqView.publicVendorLinks)
    ? reqView.publicVendorLinks
    : reqView.customFields &&
        typeof reqView.customFields === 'object' &&
        Array.isArray(reqView.customFields._publicVendorLinks)
      ? reqView.customFields._publicVendorLinks
      : [];
  const resolvedVendorLinks = rawVendorLinks
    .filter((item: any) => item && item.vendorId && item.token)
    .map((item: any) => {
      const matched = availableVendors.find((v) => v.id === item.vendorId);
      return {
        vendorId: String(item.vendorId),
        vendorName: matched?.name || String(item.vendorName || 'Partner Vendor'),
        location: matched?.location || '',
        token: String(item.token),
      };
    });
  const existingLinkVendorIds = resolvedVendorLinks.map((l) => l.vendorId);
  const modalInitialVendorIds =
    existingLinkVendorIds.length > 0
      ? existingLinkVendorIds
      : explicitVendorId
        ? [explicitVendorId]
        : [];
  const filteredVendorLinks = vendorLinkSearch.trim()
    ? resolvedVendorLinks.filter((l) =>
        `${l.vendorName} ${l.location}`
          .toLowerCase()
          .includes(vendorLinkSearch.trim().toLowerCase())
      )
    : resolvedVendorLinks;
  const directFormFieldChips = summarizeFormTemplateFields(activeDirectForm);
  const vendorFormFieldChips = summarizeFormTemplateFields(activeVendorForm);

  const generateDefaultPublicSummary = () =>
    buildClientSafeSummaryHtml({
      opportunityTitle: reqView.opportunityTitle,
      openPositions: reqView.openPositions,
      workModel: workModelLabel || 'Remote',
      location: locationLabel,
      skillsRequired: reqView.skillsRequired,
      companyName: reqView.companyName,
      rawEmailText: reqView.rawEmailText,
    });

  const effectivePublicSummary =
    (reqView.publicDescription && reqView.publicDescription.trim()) ||
    generateDefaultPublicSummary();

  const liveEditingSub = editingNotesSub
    ? submissions.find((s) => s.id === editingNotesSub.id) || editingNotesSub
    : null;
  const liveFitSub = fitModalSubId
    ? submissions.find((s) => s.id === fitModalSubId) || null
    : null;

  const prepareApplicantRow = (sub: RequirementSubmission) => {
    const candObj = resolveCandidateForSubmission(sub);
    const placed = isPlacedApplicant(sub);
    const isLegacy = sub.id.startsWith('legacy_');
    const displayName = formatDisplayName(sub.fullName);
    const initials = getInitials(displayName);
    const formattedInterview = formatDateTimeBadge(sub.interviewDateTime || sub.interviewDate);
    const subNotes = sub.notes || [];
    const latestNote = subNotes[0] || null;
    const metaLine = [
      sub.submissionDate ? `Attached ${sub.submissionDate}` : '',
      sub.recruiterName ? `by ${sub.recruiterName}` : '',
    ]
      .filter(Boolean)
      .join(' \u00B7 ');

    return {
      sub,
      candObj,
      placed,
      isLegacy,
      displayName,
      initials,
      formattedInterview,
      subNotes,
      latestNote,
      metaLine,
      stageIdx: getStageIndex(sub.stage, taxonomies.stages),
      applicantStageOptions: buildApplicantStageOptions(taxonomies.stages, sub.stage),
    };
  };

  type PreparedApplicantRow = ReturnType<typeof prepareApplicantRow>;

  const renderApplicantIdentity = ({
    sub,
    candObj,
    placed,
    isLegacy,
    displayName,
    initials,
    formattedInterview,
    latestNote,
    metaLine,
  }: PreparedApplicantRow) => (
    <div className="flex items-start gap-3.5 min-w-0">
      <div
        className={`w-9 h-9 rounded-full border flex items-center justify-center font-bold text-[11px] flex-shrink-0 ${placed
          ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
          : 'bg-[#f5f4f0] border-[#e8e7e2] text-[#0e100f]'
          }`}
      >
        {initials}
      </div>
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex items-center gap-2 flex-wrap">
          {candObj ? (
            <button
              type="button"
              onClick={() => onOpenResumePreview(candObj)}
              className="font-bold text-[#0e100f] hover:text-[#0f5c56] text-sm text-left cursor-pointer truncate"
            >
              {displayName}
            </button>
          ) : (
            <span className="font-bold text-[#0e100f] text-sm truncate">{displayName}</span>
          )}
          {placed && (
            <StatusBadge
              label="Active Placement"
              tone="emerald"
              size="xs"
            />
          )}
        </div>

        <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-[12px] leading-snug">
          <span className="font-medium text-slate-600 truncate max-w-md">
            {sub.currentTitle || 'Consultant'}
          </span>
          {sub.workAuth && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                &middot;
              </span>
              <span className="text-slate-500 font-medium whitespace-nowrap">{sub.workAuth}</span>
            </>
          )}
          {sub.intakeSource === 'PUBLIC_FORM' && (
            <>
              <span className="text-[#d5d4ce]" aria-hidden="true">
                &middot;
              </span>
              <span className="inline-flex items-center gap-1 text-[#0f5c56] font-medium whitespace-nowrap">
                <Globe className="w-3 h-3 shrink-0" />
                <span>Applied Online</span>
              </span>
            </>
          )}
          {sub.submittedVendorName && (
            <>
              <span className="text-slate-300" aria-hidden="true">
                &middot;
              </span>
              <span className="text-amber-700 font-medium whitespace-nowrap">
                via {sub.submittedVendorName}
              </span>
            </>
          )}
        </div>

        {metaLine && <p className="text-[11px] text-slate-400">{metaLine}</p>}

        {(formattedInterview || (latestNote && !isLegacy && onUpdateSubmissionNotes)) && (
          <div className="flex items-center gap-2 flex-wrap pt-1">
            {formattedInterview &&
              (!isLegacy && onUpdateSubmissionNotes ? (
                <button
                  type="button"
                  onClick={() => openNotesEditor(sub, 'interview')}
                  title="Click to update interview schedule"
                  className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-white hover:bg-[#f5f4f0] text-[#0e100f] border border-[#e8e7e2] font-medium whitespace-nowrap cursor-pointer transition-colors"
                >
                  <Calendar className="w-3 h-3 text-[#0f5c56] shrink-0" />
                  <span>Interview: {formattedInterview}</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[11px] px-2.5 py-0.5 rounded-full bg-white text-[#0e100f] border border-[#e8e7e2] font-medium whitespace-nowrap">
                  <Calendar className="w-3 h-3 text-[#0f5c56] shrink-0" />
                  <span>Interview: {formattedInterview}</span>
                </span>
              ))}

            {latestNote && !isLegacy && onUpdateSubmissionNotes && (
              <button
                type="button"
                onClick={() => openNotesEditor(sub, 'notes')}
                className="inline-flex items-center gap-1.5 max-w-md text-[11px] px-2.5 py-0.5 rounded-full bg-white hover:bg-[#f5f4f0] border border-[#d5d4ce] text-[#555958] transition-colors cursor-pointer min-w-0"
              >
                <MessageSquare className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">
                  <strong className="font-semibold text-slate-700">
                    {latestNote.authorName}:
                  </strong>{' '}
                  {latestNote.text}
                </span>
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );

  const renderFitScoreButton = (sub: RequirementSubmission) => {
    const isChecking = evaluatingSubId === sub.id;
    const isScoreEvaluated = hasEvaluatedFitScore(
      sub.capabilityScore,
      sub.capabilitySummary,
      aiCapabilities.enabled
    );
    if (!isScoreEvaluated) {
      if (sub.id.startsWith('legacy_')) {
        return <StatusBadge tone="slate" size="xs" label="Not Checked" />;
      }
      return (
        <button
          type="button"
          disabled={isChecking}
          onClick={() => handleEvaluateSubmission(sub)}
          title={aiCapabilities.enabled ? 'Run SquadAI Fit Score Check' : 'Run Skill Fit Score Check'}
          className="group inline-flex flex-col items-start gap-1 text-left px-1.5 py-1 -mx-1.5 rounded-md hover:bg-teal-50/80 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
        >
          <span className="inline-flex items-center gap-1.5 text-[12px] leading-none">
            <span className="font-semibold text-teal-700 group-hover:text-teal-800">
              {isChecking ? 'Checking Fit...' : 'Check Fit Score'}
            </span>
            {isChecking ? (
              <Loader2 className="w-3 h-3 animate-spin text-teal-600 shrink-0" />
            ) : (
              <AiIcon className="w-3.5 h-3.5 text-teal-600 shrink-0 group-hover:scale-110 transition-transform" />
            )}
          </span>
          <span className="w-24 h-1.5 rounded-full bg-teal-100/90 overflow-hidden block">
            <span
              className={`block h-full rounded-full bg-teal-600 transition-all duration-200 ${isChecking ? 'w-2/3 animate-pulse' : 'w-0 group-hover:w-1/2'
                }`}
            />
          </span>
        </button>
      );
    }
    const rawScore = sub.capabilityScore ?? 0;
    const badgeMeta = getCapabilityBadgeStyle(rawScore, sub.capabilitySummary);
    const usedAi = Boolean(sub.capabilitySummary?.evaluatedWithAi && aiCapabilities.enabled);
    const clampedScore = Math.max(0, Math.min(100, Math.round(rawScore)));
    return (
      <button
        type="button"
        onClick={() => setFitModalSubId(sub.id)}
        title="Click to inspect strengths, gaps, or re-run fit check"
        className="group inline-flex flex-col items-start gap-1.5 text-left px-1.5 py-1 -mx-1.5 rounded-md hover:bg-slate-100/80 transition-colors cursor-pointer whitespace-nowrap"
      >
        <span className="inline-flex items-center gap-1.5 text-[12px] leading-none">
          <span className={`font-bold tabular-nums ${badgeMeta.scoreTextClass}`}>
            {clampedScore}%
          </span>
          <span className="text-slate-600 font-medium group-hover:text-slate-900">
            {badgeMeta.label}
          </span>
          {isChecking ? (
            <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0 text-brand-600" />
          ) : (
            usedAi && <AiIcon className={`w-3 h-3 shrink-0 ${badgeMeta.scoreTextClass}`} />
          )}
        </span>
        <span className="w-24 h-1.5 rounded-full bg-slate-200/80 overflow-hidden block">
          <span
            className={`block h-full rounded-full ${badgeMeta.barClass}`}
            style={{ width: `${clampedScore}%` }}
          />
        </span>
      </button>
    );
  };

  const renderRateCell = (sub: RequirementSubmission) => {
    const rawRate = sub.submittedRate || sub.hourlyRate || '';
    if (!rawRate) {
      return <span className="text-slate-400 font-medium text-[11px]">Rate TBD</span>;
    }
    const formatted = formatRate(rawRate);
    if (rateMasked) {
      return (
        <MaskedValue
          value={formatted}
          isMasked={true}
          className="font-mono font-semibold text-slate-800 text-xs"
        />
      );
    }
    const { amount, term } = splitRateAndTerm(formatted);
    if (!/\d/.test(amount)) {
      return (
        <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="text-slate-400 text-[11px] font-medium">Rate TBD</span>
          <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded bg-white border border-slate-300 text-slate-600 uppercase">
            {formatted}
          </span>
        </div>
      );
    }
    return (
      <div className="inline-flex items-baseline gap-1.5 whitespace-nowrap">
        <span className="font-mono font-bold text-slate-900 text-xs tabular-nums">
          {amount}
        </span>
        {term && (
          <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wide">
            {term}
          </span>
        )}
      </div>
    );
  };

  const renderStageControl = ({
    sub,
    candObj,
    placed,
    isLegacy,
    displayName,
    stageIdx,
    applicantStageOptions,
  }: PreparedApplicantRow) =>
    !isLegacy && onUpdateSubmissionStage ? (
      <CustomSelect
        ariaLabel={`Stage for ${displayName}`}
        disabled={busySubId === sub.id}
        value={sub.stage}
        size="xs"
        fullWidth={false}
        minMenuWidth={136}
        prefixNode={
          busySubId === sub.id ? (
            <Loader2 className="w-2.5 h-2.5 text-brand-600 animate-spin shrink-0" />
          ) : undefined
        }
        options={applicantStageOptions.map((st) => ({
          value: st,
          label: st,
          dotClass: getStageDotClass(st, getStageIndex(st, taxonomies.stages)),
        }))}
        onChange={async (nextVal) => {
          const nextStage = nextVal as RequirementSubmission['stage'];
          const nextLower = nextStage.trim().toLowerCase();
          if (nextLower === 'onboarding' && !placed) {
            onOpenPlacementWizard(reqView, resolvePlacementCandidateForSubmission(sub, candObj));
            return;
          }
          const activePlacement =
            nextLower === 'closed' ? findActivePlacementForSubmission(sub) : null;
          if (activePlacement && onUpdatePlacement) {
            setEndingTarget({
              placement: activePlacement,
              submission: sub,
              nextStage,
            });
            return;
          }
          setBusySubId(sub.id);
          try {
            await onUpdateSubmissionStage(reqView, sub.id, nextStage);
            if (
              onUpdateSubmissionNotes &&
              (nextLower === 'interview' || nextLower === 'closed')
            ) {
              openNotesEditor(
                { ...sub, stage: nextStage },
                nextLower === 'interview' ? 'interview' : 'closed'
              );
            }
          } catch {
            // Parent handles toast
          } finally {
            setBusySubId(null);
          }
        }}
      />
    ) : (
      <StatusBadge stage={sub.stage} dotClass={getStageDotClass(sub.stage, stageIdx)} size="xs" />
    );

  const renderApplicantActions = ({
    sub,
    candObj,
    placed,
    isLegacy,
    displayName,
    subNotes,
  }: PreparedApplicantRow) => {
    const showNotesBtn = !isLegacy && Boolean(onUpdateSubmissionNotes);
    const showDetachBtn = !isLegacy && Boolean(onDetachSubmission);
    const showPitchBtn = !isLegacy;
    const activePlacement = placed ? findActivePlacementForSubmission(sub) : null;
    const showEndAgreementBtn =
      Boolean(activePlacement) &&
      sub.stage.trim().toLowerCase() === 'closed' &&
      Boolean(onUpdatePlacement);

    return (
      <div className="inline-flex items-center justify-start lg:justify-end gap-1.5 flex-wrap lg:flex-nowrap">
        {!placed && !isPositionsFull && (
          <button
            type="button"
            onClick={() => onOpenPlacementWizard(reqView, resolvePlacementCandidateForSubmission(sub, candObj))}
            title="Start placement onboarding for this candidate"
            className="h-7 px-3 rounded-full border border-emerald-300 bg-white hover:bg-emerald-50/60 text-emerald-700 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap"
          >
            <CheckCircle2 className="w-3 h-3 shrink-0" />
            <span>Place</span>
          </button>
        )}

        {showEndAgreementBtn && activePlacement && renderEndAgreementButton(activePlacement)}

        {showPitchBtn && (
          <button
            type="button"
            onClick={() => setPitchTargetSub(sub)}
            title="Prepare client pitch email draft"
            className="h-7 px-3 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Mail className="w-3 h-3 shrink-0" />
            <span>Prepare pitch</span>
          </button>
        )}

        {showNotesBtn && (
          <button
            type="button"
            onClick={() => openNotesEditor(sub, 'notes')}
            title={
              subNotes.length > 0
                ? `View or add notes (${subNotes.length})`
                : `Add note for ${displayName}`
            }
            aria-label={`Notes for ${displayName}`}
            className={`h-7 px-2.5 rounded-full border inline-flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap ${editingNotesSub?.id === sub.id || subNotes.length > 0
                ? 'bg-white border-[#0f5c56]/40 text-[#0f5c56] hover:bg-[#eef7f5]'
                : 'bg-white border-[#d5d4ce] text-[#555958] hover:text-[#0e100f] hover:bg-[#f5f4f0]'
              }`}
          >
            <MessageSquare className="w-3 h-3" />
            {subNotes.length > 0 && <span className="tabular-nums">{subNotes.length}</span>}
          </button>
        )}

        {showDetachBtn && (
          <button
            type="button"
            onClick={() => setSubToDetach({ sub, displayName })}
            title={`Remove ${displayName} from requirement`}
            aria-label={`Remove ${displayName}`}
            className="h-7 w-7 rounded-full border border-[#d5d4ce] bg-white inline-flex items-center justify-center text-[#7c817f] hover:text-rose-600 hover:border-rose-300 hover:bg-rose-50/60 transition-colors cursor-pointer shrink-0"
          >
            <Trash2 className="w-3 h-3" />
          </button>
        )}
      </div>
    );
  };

  const renderActivatePlacementButton = (variant: 'header' | 'card') => {
    if (submissions.length === 0 && !isPositionsFull) return null;

    const fullMessage = `All open positions are already filled (${filledPositions}/${openPositions}).`;
    const handleActivateClick = () => {
      if (isPositionsFull) return;
      const preferred =
        submissions.find((s) => s.stage === 'Selected' && !isPlacedApplicant(s)) ||
        submissions.find((s) => s.stage !== 'Closed' && !isPlacedApplicant(s)) ||
        submissions[0];
      onOpenPlacementWizard(
        reqView,
        preferred ? resolvePlacementCandidateForSubmission(preferred) : null
      );
    };

    const enabledClasses =
      variant === 'card'
        ? 'border-emerald-300 bg-white hover:bg-emerald-50/50 text-emerald-700 cursor-pointer'
        : 'border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] cursor-pointer';
    const disabledClasses =
      'border-[#e8e7e2] bg-[#f5f4f0] text-[#a8aba9] cursor-not-allowed';

    return (
      <div
        className={`relative group/full inline-flex ${variant === 'card' ? 'self-start sm:self-auto' : ''
          }`}
        title={isPositionsFull ? fullMessage : 'Start placement onboarding'}
      >
        <button
          type="button"
          disabled={isPositionsFull}
          aria-disabled={isPositionsFull}
          onClick={handleActivateClick}
          className={`h-9 px-4 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${isPositionsFull ? disabledClasses : enabledClasses
            }`}
        >
          <FileSpreadsheet
            className={`${variant === 'card' ? 'w-3.5 h-3.5' : 'w-3.5 h-3.5'
              } ${isPositionsFull ? 'text-[#a8aba9]' : 'text-emerald-600'}`}
          />
          <span>Activate placement</span>
        </button>

        {isPositionsFull && (
          <div
            role="tooltip"
            className="pointer-events-none opacity-0 invisible group-hover/full:opacity-100 group-hover/full:visible group-focus-within/full:opacity-100 group-focus-within/full:visible transition-all duration-150 absolute right-0 top-full mt-2 z-40 w-64 rounded-2xl bg-[#0e100f] text-white px-3 py-2 text-[11px] leading-snug shadow-lg"
          >
            <div className="font-semibold text-white">All positions are filled</div>
            <div className="text-slate-300 mt-0.5">
              {filledPositions}/{openPositions} filled. Edit Open Positions to add another placement.
            </div>
          </div>
        )}
      </div>
    );
  };

  const reqTabs: Array<DetailTabItem<WorkspaceTab>> = [
    {
      id: 'applicants',
      label: 'Applicants pipeline',
      icon: UsersRound,
      badge: submissions.length,
    },
    {
      id: 'placed',
      label: 'Placed candidates',
      icon: CheckCircle2,
      badge: linkedPlacements.length,
    },
    {
      id: 'details',
      label: 'Direct apply & scope',
      icon: Globe,
      badge: publicFormEnabled ? 'Live' : undefined,
      badgeTone: publicFormEnabled ? 'emerald' : undefined,
    },
    {
      id: 'vendors',
      label: 'Vendor links',
      icon: Building2,
      badge:
        publicVendorLinksEnabled && resolvedVendorLinks.length > 0
          ? `${resolvedVendorLinks.length} Live`
          : resolvedVendorLinks.length > 0
            ? resolvedVendorLinks.length
            : undefined,
      badgeTone:
        publicVendorLinksEnabled && resolvedVendorLinks.length > 0 ? 'emerald' : 'neutral',
    },
  ];

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <DetailBreadcrumb
        backLabel={backLabel}
        onBack={onBack}
        codePill={reqView.code}
        title={reqView.opportunityTitle}
      />

      {/* Unified Architectural Header Card (Option 2: 8/4 Split + Attached Tabs) */}
      <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden">
        {/* Top Header Row: Title, Stage & Actions */}
        <div className="px-6 py-5 border-b border-[#eeede7] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg sm:text-[20px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-snug">
                {reqView.opportunityTitle}
              </h1>
              <StatusBadge
                stage={reqView.status}
                dotClass={getStageDotClass(
                  reqView.status,
                  getStageIndex(reqView.status, taxonomies.stages)
                )}
                size="xs"
              />
            </div>

            <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1 text-xs text-[#555958]">
              <span className="inline-flex items-center gap-1.5 font-medium">
                <Building2 className="w-3.5 h-3.5 text-[#7c817f] shrink-0" />
                <span>{reqView.companyName}</span>
              </span>
              {locationLabel && (
                <>
                  <span className="text-[#d5d4ce]" aria-hidden="true">&middot;</span>
                  <span className="inline-flex items-center gap-1 text-[#7c817f]">
                    <MapPin className="w-3.5 h-3.5 text-[#7c817f] shrink-0" />
                    <span>{locationLabel}</span>
                  </span>
                </>
              )}
              {workModelLabel &&
                !locationLabel.toLowerCase().includes(workModelLabel.toLowerCase()) && (
                  <span className="inline-flex items-center gap-1.5 text-[#7c817f]">
                    <span className="text-[#d5d4ce]" aria-hidden="true">
                      &middot;
                    </span>
                    <span>{workModelLabel}</span>
                  </span>
                )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap flex-shrink-0">
            {(onEditReq || onUpdateReq) && (
              <button
                type="button"
                title="Edit Requirement Details"
                onClick={() => {
                  if (onEditReq) {
                    onEditReq(reqView);
                    return;
                  }
                  setEditForm(reqView);
                  setEditOpenPositions(String(reqView.openPositions || 1));
                  setEditOpenPosError('');
                  setIsEditing(true);
                }}
                className="h-9 px-3.5 rounded-full border border-[#d5d4ce] bg-white text-[#0e100f] hover:bg-[#fafaf8] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Pencil className="w-3 h-3 text-[#555958]" />
                <span>Edit</span>
              </button>
            )}

            {renderActivatePlacementButton('header')}

            <button
              type="button"
              onClick={() => setShowBenchPicker(true)}
              className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] active:bg-[#083834] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>
                {submissions.length > 0 ? 'Attach applicants' : 'Attach bench applicants'}
              </span>
            </button>
          </div>
        </div>

        {/* 8 / 4 Split Body: Stakeholders + Skills Left | Warm Alabaster Commercial & Capacity Right */}
        <div className="grid grid-cols-1 lg:grid-cols-12 text-xs">
          <div className="lg:col-span-8 p-6 flex flex-col justify-between gap-5 min-w-0">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Hiring Lead */}
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] font-semibold text-[11px] flex items-center justify-center shrink-0">
                  {hiringLeadInitials}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                    Hiring lead
                  </div>
                  <div className="font-semibold text-[#0e100f] leading-snug break-words mt-0.5">
                    {clientContactLabel}
                  </div>
                  {clientContactTitle && (
                    <div className="text-[11px] text-[#7c817f] leading-snug break-words mt-0.5">
                      {clientContactTitle}
                    </div>
                  )}
                </div>
              </div>

              {/* Owner & Funnel */}
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] font-semibold text-[11px] flex items-center justify-center shrink-0">
                  {ownerInitials}
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                    Owner &amp; funnel
                  </div>
                  <div className="font-semibold text-[#0e100f] leading-snug break-words mt-0.5">
                    {assignedRecruiterLabel}
                  </div>
                  <div className="text-[11px] text-[#7c817f] leading-snug mt-0.5 tabular-nums">
                    {submissions.length} {submissions.length === 1 ? 'applicant' : 'applicants'} &middot;{' '}
                    {interviewApplicantsCount} interview
                  </div>
                </div>
              </div>
            </div>

            {skills.length > 0 && (
              <DetailInlineSkillsRow
                label="REQUIRED SKILLS"
                skills={skills}
                initialVisibleCount={4}
              />
            )}
          </div>

          {/* Right 4 Columns: Warm Alabaster Commercial & Capacity Summary */}
          <div className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-[#eeede7] bg-[#fafaf8] p-6 flex flex-col justify-between gap-4 min-w-0">
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                Commercial rates
              </div>
              {rateMasked ? (
                <div className="mt-1.5 space-y-1">
                  <MaskedValue value="" isMasked={true} className="text-base font-bold block" />
                  <div className="text-[11px] text-[#7c817f]">Rate protected for your role</div>
                </div>
              ) : reqView.targetBillRate || reqView.maxBillRate || reqView.targetPayRate ? (
                <div className="mt-1 space-y-1">
                  <div className="flex items-baseline gap-1 flex-wrap">
                    <span className="text-2xl font-bold text-[#0e100f] tabular-nums tracking-[-0.025em] leading-none">
                      {reqView.targetBillRate
                        ? `${currencySymbol}${reqView.targetBillRate}`
                        : 'TBD'}
                    </span>
                    {reqView.targetBillRate ? (
                      <span className="text-xs text-[#7c817f] font-medium">/hr billed</span>
                    ) : null}
                    {reqView.maxBillRate && reqView.maxBillRate !== reqView.targetBillRate ? (
                      <span className="text-[11px] font-medium text-[#7c817f] ml-1">
                        (Max {currencySymbol}
                        {reqView.maxBillRate})
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap text-xs">
                    <span className="text-[#555958] tabular-nums">
                      Pay{' '}
                      {reqView.targetPayRate
                        ? `${currencySymbol}${reqView.targetPayRate}/hr`
                        : 'TBD'}
                    </span>
                    {commercialSpread !== null && (
                      <span className="text-[#0f5c56] font-semibold tabular-nums">
                        &middot; {commercialSpread >= 0 ? '+' : ''}
                        {currencySymbol}
                        {commercialSpread} spread
                        {targetBillNum > 0
                          ? ` · ${Math.round((commercialSpread / targetBillNum) * 100)}%`
                          : ''}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="text-[11px] text-[#7c817f] mt-1">Rates not specified</div>
              )}
            </div>

            <div className="pt-3 border-t border-[#e8e7e2] space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[#555958] font-medium">
                  Fulfillment:{' '}
                  <strong className="text-[#0e100f] tabular-nums">
                    {filledPositions}/{openPositions} filled
                  </strong>
                </span>
                {publicFormEnabled && publicShareUrl ? (
                  <button
                    type="button"
                    onClick={handleCopyPublicLink}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#0f5c56] hover:underline cursor-pointer transition-colors"
                  >
                    {copiedPublicLink ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-600" />
                        <span className="text-emerald-700">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3 text-[#0f5c56]" />
                        <span>Copy link</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isUpdatingPublicForm}
                    onClick={() => updatePublicFormConfig({ enabled: true })}
                    className="text-xs font-semibold text-[#0f5c56] hover:underline cursor-pointer disabled:opacity-50"
                  >
                    {isUpdatingPublicForm ? 'Enabling...' : 'Enable link'}
                  </button>
                )}
              </div>
              <div className="w-full h-1.5 rounded-full bg-[#e8e7e2] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    isPositionsFull ? 'bg-emerald-600' : 'bg-[#0f5c56]'
                  }`}
                  style={{ width: `${fillPercent}%` }}
                />
              </div>
            </div>
          </div>
        </div>

        {/* Attached Underline Tabs */}
        <DetailUnderlineTabs
          variant="attached"
          ariaLabel="Requisition workspace sections"
          tabs={reqTabs}
          activeTab={workspaceTab}
          onChange={handleWorkspaceTabChange}
        />
      </div>

      {/* TAB 1: Applicants Pipeline (Full Width) */}
      {workspaceTab === 'applicants' && (
        <div className="space-y-6">
          {/* Full-Width Submitted Applicants Card */}
          <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden">
            <div className="px-6 py-3.5 border-b border-[#e8e7e2] bg-[#f5f4f0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3 flex-wrap">
                <h2 className="font-bold text-[#0e100f] text-xs">
                  Submitted applicants
                </h2>
                <div className="flex items-center gap-1 bg-white p-0.5 rounded-full border border-[#d5d4ce] flex-wrap">
                  {(
                    [
                      { id: 'All' as const, count: submissions.length },
                      { id: 'Active' as const, count: activeApplicantsCount },
                      ...(interviewApplicantsCount > 0
                        ? [{ id: 'Interview' as const, count: interviewApplicantsCount }]
                        : []),
                      ...(selectedApplicantsCount > 0
                        ? [{ id: 'Selected' as const, count: selectedApplicantsCount }]
                        : []),
                      { id: 'Placed' as const, count: placedApplicantsCount },
                      { id: 'Closed' as const, count: closedApplicantsCount },
                    ]
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setApplicantTab(t.id)}
                      className={`px-3 py-1 rounded-full text-[11px] font-semibold transition-colors cursor-pointer ${applicantTab === t.id
                        ? 'bg-[#0e100f] text-white'
                        : 'text-[#555958] hover:text-[#0e100f]'
                        }`}
                    >
                      {t.id} {t.count}
                    </button>
                  ))}
                </div>
              </div>

              {submissions.length > 0 && (
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="relative flex-1 sm:flex-initial">
                    <Search className="w-3.5 h-3.5 text-[#7c817f] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={applicantSearch}
                      onChange={(e) => setApplicantSearch(e.target.value)}
                      placeholder="Filter applicants or notes..."
                      className="h-9 pl-8 pr-3 text-xs border border-[#d5d4ce] rounded-xl bg-white w-full sm:w-56 text-[#0e100f] placeholder:text-[#7c817f] focus:outline-none focus:border-[#0f5c56]"
                    />
                  </div>
                </div>
              )}
            </div>

            {submissions.length === 0 ? (
              <div className="p-5">
                <div className="py-12 px-4 text-center text-xs text-[#555958] bg-[#fafaf8] rounded-xl border border-dashed border-[#d5d4ce] space-y-3">
                  <p>No applicants attached yet. Open the candidate picker to attach bench consultants or enable the Public CV Link.</p>
                  <div className="flex items-center justify-center gap-2 flex-wrap">
                    <button
                      type="button"
                      onClick={() => setShowBenchPicker(true)}
                      className="h-9 inline-flex items-center gap-1.5 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Attach Bench Applicants</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWorkspaceTabChange('details')}
                      className="h-9 inline-flex items-center gap-1.5 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Configure Direct Apply</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleWorkspaceTabChange('vendors')}
                      className="h-9 inline-flex items-center gap-1.5 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Building2 className="w-3.5 h-3.5" />
                      <span>Configure Vendor Links</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : filteredSubmissions.length === 0 ? (
              <div className="p-5">
                <div className="py-10 text-center text-xs text-[#7c817f] bg-[#fafaf8] rounded-xl border border-dashed border-[#d5d4ce]">
                  No applicants match your current tab/search.{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setApplicantTab('All');
                      setApplicantSearch('');
                    }}
                    className="font-semibold text-[#0f5c56] hover:underline cursor-pointer"
                  >
                    Show all applicants
                  </button>
                </div>
              </div>
            ) : (
              <>
                {(() => {
                  const preparedRows = applicantsPg.pagedItems.map(prepareApplicantRow);
                  return (
                    <>
                      {/* Desktop Table Layout (auto-sized columns prevent badge collision) */}
                      <div className="hidden lg:block overflow-x-auto">
                        <table className={STAFFING_GRID_TABLE_CLASS}>
                          <thead className={STAFFING_GRID_THEAD_CLASS}>
                            <tr>
                              <SortableTableHeader
                                label="Applicant"
                                icon={<User className="w-3 h-3" />}
                                column="applicant"
                                sort={applicantsSort.sort}
                                onSort={applicantsSort.handleSort}
                                defaultDir="asc"
                                className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS} min-w-[260px]`}
                              />
                              <SortableTableHeader
                                label="Fit Score"
                                icon={<Award className="w-3 h-3" />}
                                column="fitScore"
                                sort={applicantsSort.sort}
                                onSort={applicantsSort.handleSort}
                                defaultDir="desc"
                                className={STAFFING_GRID_TH_CLASS}
                              />
                              <SortableTableHeader
                                label="Rate"
                                icon={<DollarSign className="w-3 h-3" />}
                                column="rate"
                                sort={applicantsSort.sort}
                                onSort={applicantsSort.handleSort}
                                defaultDir="desc"
                                disabled={rateMasked}
                                className={STAFFING_GRID_TH_CLASS}
                              />
                              <SortableTableHeader
                                label="Stage"
                                icon={<Layers className="w-3 h-3" />}
                                column="stage"
                                sort={applicantsSort.sort}
                                onSort={applicantsSort.handleSort}
                                defaultDir="asc"
                                className={STAFFING_GRID_TH_CLASS}
                              />
                              <GridColumnHeader
                                icon={<SlidersHorizontal className="w-3 h-3" />}
                                label="Actions"
                                align="right"
                              />
                            </tr>
                          </thead>
                          <tbody className="text-slate-700">
                            {preparedRows.map((row) => (
                              <tr
                                key={row.sub.id}
                                className={STAFFING_GRID_ROW_STATIC_CLASS}
                              >
                                <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} align-middle`}>
                                  {renderApplicantIdentity(row)}
                                </td>
                                <td className={`${STAFFING_GRID_CELL_CLASS} align-middle whitespace-nowrap`}>
                                  {renderFitScoreButton(row.sub)}
                                </td>
                                <td className={`${STAFFING_GRID_CELL_CLASS} align-middle whitespace-nowrap tabular-nums`}>
                                  {renderRateCell(row.sub)}
                                </td>
                                <td className={`${STAFFING_GRID_CELL_CLASS} align-middle whitespace-nowrap`}>
                                  {renderStageControl(row)}
                                </td>
                                <td className={`${STAFFING_GRID_CELL_CLASS} align-middle text-right whitespace-nowrap`}>
                                  {renderApplicantActions(row)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      {/* Compact / Mobile Stacked Cards */}
                      <div className="lg:hidden divide-y divide-[#eeede7]">
                        {preparedRows.map((row) => (
                          <div key={row.sub.id} className="px-5 py-4 space-y-3">
                            {renderApplicantIdentity(row)}
                            <div className="flex items-center gap-3 flex-wrap pl-12">
                              {renderFitScoreButton(row.sub)}
                              <span className="text-slate-300" aria-hidden="true">
                                &bull;
                              </span>
                              {renderRateCell(row.sub)}
                              {renderStageControl(row)}
                            </div>
                            <div className="pl-12">{renderApplicantActions(row)}</div>
                          </div>
                        ))}
                      </div>
                    </>
                  );
                })()}

                <TablePagination
                  page={applicantsPg.page}
                  limit={applicantsPg.limit}
                  total={applicantsPg.total}
                  onPageChange={applicantsPg.setPage}
                  onLimitChange={applicantsPg.setLimit}
                  itemLabel="applicants"
                  pageSizeOptions={[10, 20, 50]}
                />
              </>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Placed Candidates (Full Width) */}
      {workspaceTab === 'placed' && (
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs">
          <div className="px-5 py-3.5 border-b border-[#e8e7e2] bg-[#f5f4f0] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="font-bold text-[#0e100f] text-xs">
                Placed candidates
              </h2>
              <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#e8e7e2] text-[11px] font-mono font-semibold text-[#555958]">
                {filledPositions} / {openPositions} filled
              </span>
            </div>

            {renderActivatePlacementButton('card')}
          </div>

          {linkedPlacements.length === 0 ? (
            <div className="p-6">
              <div className="py-12 px-4 text-center text-xs text-[#555958] bg-[#fafaf8] rounded-xl border border-dashed border-[#d5d4ce] space-y-3">
                <p>
                  No candidates placed on this requisition yet. Click{' '}
                  <strong className="font-semibold text-[#0e100f]">Place</strong> on a shortlisted candidate or move them to Onboarding.
                </p>
                <div className="flex items-center justify-center gap-2.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => handleWorkspaceTabChange('applicants')}
                    className="h-9 inline-flex items-center gap-1.5 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-xs font-semibold transition-colors cursor-pointer"
                  >
                    <span>View Applicants Pipeline</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                  {submissions.length > 0 && !isPositionsFull && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenPlacementWizard(reqView, resolvePlacementCandidateForSubmission(submissions[0]))
                      }
                      className="h-9 inline-flex items-center gap-1.5 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Activate placement</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (() => {
            const preparedPlacements = placedPg.pagedItems.map((p) => {
              const displayName = formatDisplayName(p.resourceName, 'Consultant');
              const initials = displayName
                .split(' ')
                .map((n) => n[0])
                .join('')
                .slice(0, 2)
                .toUpperCase();
              const matchedCand = candidates.find(
                (c) =>
                  (p.candidateId && c.id === p.candidateId) ||
                  c.fullName.trim().toLowerCase() === p.resourceName.trim().toLowerCase()
              );
              const statusStr = p.status || 'Active';
              const statusTone: 'slate' | 'amber' | 'emerald' =
                statusStr === 'Completed' || statusStr === 'Terminated'
                  ? 'slate'
                  : statusStr === 'Expiring Soon'
                    ? 'amber'
                    : 'emerald';
              const roleTitle = p.skillRole || reqView.opportunityTitle;
              const metaItems = [p.placementType, p.deployment].filter(Boolean) as string[];
              return {
                p,
                displayName,
                initials,
                matchedCand,
                statusStr,
                statusTone,
                roleTitle,
                metaItems,
              };
            });

            const renderIdentity = (row: (typeof preparedPlacements)[number]) => (
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-7 h-7 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 flex items-center justify-center font-bold text-[11px] shrink-0">
                  {row.initials}
                </div>
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {row.matchedCand ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenResumePreview(row.matchedCand!);
                        }}
                        className="font-semibold text-slate-900 hover:text-brand-600 text-xs cursor-pointer text-left truncate max-w-full"
                      >
                        {row.displayName}
                      </button>
                    ) : (
                      <span className="font-semibold text-slate-900 text-xs truncate max-w-full">
                        {row.displayName}
                      </span>
                    )}
                    {row.p.purchaseOrderNumber && (
                      <span className="inline-flex items-center text-[11px] font-mono px-1.5 py-0.5 rounded-full bg-white border border-slate-300 text-slate-600 font-semibold whitespace-nowrap shrink-0">
                        PO {row.p.purchaseOrderNumber}
                      </span>
                    )}
                  </div>
                  {row.metaItems.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-500">
                      {row.metaItems.map((item, idx) => (
                        <span
                          key={`${item}-${idx}`}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          {idx > 0 && (
                            <span className="text-slate-300" aria-hidden="true">
                              &bull;
                            </span>
                          )}
                          <span>{item}</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );

            const renderCommercials = (p: (typeof preparedPlacements)[number]['p']) =>
              rateMasked ? (
                <MaskedValue value="" isMasked={true} className="font-semibold" />
              ) : p.billing || p.payRate ? (
                <div className="space-y-0.5">
                  <div className="font-bold text-slate-900">
                    {p.billing ? `Bill ${formatRate(p.billing)}` : 'Bill TBD'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {p.payRate ? `Pay ${formatRate(p.payRate)}` : ''}
                    {typeof p.hourlySpread === 'number' && p.hourlySpread !== 0 && (
                      <span className="ml-1.5 text-emerald-700 font-semibold">
                        (+{currencySymbol}
                        {p.hourlySpread.toFixed(2)}/hr)
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <span className="text-slate-400 font-sans">&mdash;</span>
              );

            const renderRecordButton = (p: (typeof preparedPlacements)[number]['p']) => {
              const isEnded = isEndedPlacementStatus(p.status);
              const canEnd = !isEnded && Boolean(onUpdatePlacement);
              const canView = !p.isSummaryOnly && Boolean(onSelectPlacement);
              if (!canEnd && !canView) {
                return (
                  <span className="text-[11px] text-slate-400">
                    {isEnded ? p.status : 'Placed'}
                  </span>
                );
              }
              return (
                <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                  {canEnd && renderEndAgreementButton(p)}
                  {canView && onSelectPlacement && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectPlacement(p);
                      }}
                      className="h-7 px-3 inline-flex items-center gap-1 rounded-full border border-[#d5d4ce] bg-white group-hover:border-[#0f5c56]/40 group-hover:text-[#0f5c56] text-[#0e100f] text-[11px] font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <span>View Details</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            };

            return (
              <>
                {/* Desktop Table */}
                <div className="hidden lg:block overflow-x-auto">
                  <table className={STAFFING_GRID_TABLE_CLASS}>
                    <thead className={STAFFING_GRID_THEAD_CLASS}>
                      <tr>
                        <SortableTableHeader
                          label="Consultant"
                          icon={<User className="w-3 h-3" />}
                          column="resourceName"
                          sort={placedSort.sort}
                          onSort={placedSort.handleSort}
                          defaultDir="asc"
                          className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS} min-w-[220px]`}
                        />
                        <SortableTableHeader
                          label="Role"
                          icon={<Briefcase className="w-3 h-3" />}
                          column="skillRole"
                          sort={placedSort.sort}
                          onSort={placedSort.handleSort}
                          defaultDir="asc"
                          className={STAFFING_GRID_TH_CLASS}
                        />
                        <SortableTableHeader
                          label="Client / Vendor"
                          icon={<Building2 className="w-3 h-3" />}
                          column="customer"
                          sort={placedSort.sort}
                          onSort={placedSort.handleSort}
                          defaultDir="asc"
                          className={STAFFING_GRID_TH_CLASS}
                        />
                        <SortableTableHeader
                          label="SOW Period"
                          icon={<CalendarClock className="w-3 h-3" />}
                          column="startDate"
                          sort={placedSort.sort}
                          onSort={placedSort.handleSort}
                          defaultDir="desc"
                          className={STAFFING_GRID_TH_CLASS}
                        />
                        <SortableTableHeader
                          label="Commercials"
                          icon={<DollarSign className="w-3 h-3" />}
                          column="billRate"
                          sort={placedSort.sort}
                          onSort={placedSort.handleSort}
                          defaultDir="desc"
                          disabled={rateMasked}
                          className={STAFFING_GRID_TH_CLASS}
                        />
                        <SortableTableHeader
                          label="Status"
                          icon={<CheckCircle2 className="w-3 h-3" />}
                          column="status"
                          sort={placedSort.sort}
                          onSort={placedSort.handleSort}
                          defaultDir="asc"
                          className={STAFFING_GRID_TH_CLASS}
                        />
                        <GridColumnHeader
                          icon={<FileText className="w-3 h-3" />}
                          label="Actions"
                          align="right"
                        />
                      </tr>
                    </thead>
                    <tbody className="text-slate-700">
                      {preparedPlacements.map((row) => {
                        const { p } = row;
                        const rowClickable = !p.isSummaryOnly && Boolean(onSelectPlacement);
                        return (
                          <tr
                            key={p.id}
                            onClick={
                              rowClickable && onSelectPlacement
                                ? () => onSelectPlacement(p)
                                : undefined
                            }
                            className={rowClickable ? STAFFING_GRID_ROW_CLASS : STAFFING_GRID_ROW_STATIC_CLASS}
                          >
                            <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} align-middle min-w-[220px] max-w-[290px]`}>
                              {renderIdentity(row)}
                            </td>

                            <td className={`${STAFFING_GRID_CELL_CLASS} align-middle max-w-[220px]`}>
                              <div
                                className="font-medium text-slate-600 truncate"
                                title={row.roleTitle || ''}
                              >
                                {row.roleTitle || '—'}
                              </div>
                            </td>

                            <td className={`${STAFFING_GRID_CELL_CLASS} align-middle min-w-[160px] max-w-[230px]`}>
                              <div className="font-semibold text-slate-800 leading-snug">
                                {p.customer || reqView.companyName}
                              </div>
                              {p.vendorName && (
                                <div className="text-[11px] text-amber-700 font-medium mt-0.5">
                                  via {p.vendorName}
                                </div>
                              )}
                            </td>

                            <td className={`${STAFFING_GRID_CELL_CLASS} align-middle whitespace-nowrap text-slate-600 font-mono text-[11px] tabular-nums`}>
                              {p.startDate || p.endDate ? (
                                <span>
                                  {p.startDate || 'TBD'} &rarr; {p.endDate || 'Ongoing'}
                                </span>
                              ) : (
                                <span className="text-slate-400 font-sans">Dates in billing record</span>
                              )}
                            </td>

                            <td className={`${STAFFING_GRID_CELL_CLASS} align-middle whitespace-nowrap font-mono tabular-nums`}>
                              {renderCommercials(p)}
                            </td>

                            <td className={`${STAFFING_GRID_CELL_CLASS} align-middle whitespace-nowrap`}>
                              <StatusBadge label={row.statusStr} tone={row.statusTone} size="xs" />
                            </td>

                            <td className={`${STAFFING_GRID_CELL_CLASS} align-middle text-right whitespace-nowrap`}>
                              {renderRecordButton(p)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Compact / Mobile Stacked Cards */}
                <div className="lg:hidden divide-y divide-[#eeede7]">
                  {preparedPlacements.map((row) => {
                    const { p } = row;
                    return (
                      <div key={p.id} className="px-5 py-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">{renderIdentity(row)}</div>
                          <StatusBadge label={row.statusStr} tone={row.statusTone} size="xs" />
                        </div>
                        <div className="pl-12 grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-600">
                          <div>
                            <div className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                              Client / Vendor
                            </div>
                            <div className="font-semibold text-slate-800">
                              {p.customer || reqView.companyName}
                            </div>
                            {p.vendorName && (
                              <div className="text-amber-700 font-medium">via {p.vendorName}</div>
                            )}
                          </div>
                          <div>
                            <div className="text-slate-400 font-semibold uppercase tracking-wider text-[10px]">
                              SOW Period
                            </div>
                            <div className="font-mono tabular-nums text-slate-700">
                              {p.startDate || p.endDate
                                ? `${p.startDate || 'TBD'} → ${p.endDate || 'Ongoing'}`
                                : 'Dates in billing record'}
                            </div>
                          </div>
                        </div>
                        <div className="pl-12 flex items-center justify-between gap-3 flex-wrap">
                          <div className="font-mono tabular-nums text-xs">{renderCommercials(p)}</div>
                          {renderRecordButton(p)}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <TablePagination
                  page={placedPg.page}
                  limit={placedPg.limit}
                  total={placedPg.total}
                  onPageChange={placedPg.setPage}
                  onLimitChange={placedPg.setLimit}
                  itemLabel="placements"
                  pageSizeOptions={[10, 20, 50]}
                />
              </>
            );
          })()}
        </div>
      )}

      {/* TAB 3 & 4 Shared Helpers + Separated Direct Apply & Vendor Links Workspaces */}
      {(workspaceTab === 'details' || workspaceTab === 'vendors') &&
        (() => {
          const isVendorTab = workspaceTab === 'vendors';
          const scopedSubs = isVendorTab ? onlineVendorSubmissions : onlineDirectSubmissions;
          const scopedActiveCount = scopedSubs.filter(
            (s) => s.stage.trim().toLowerCase() !== 'closed'
          ).length;

          const roleScopeCard = (
            <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs">
              <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <FileText className="w-4 h-4 text-[#0f5c56] shrink-0" />
                  <div>
                    <h3 className="font-bold text-[#0e100f]">Role Scope &amp; Public Summary</h3>
                    <p className="text-[11px] text-[#7c817f]">
                      Client-safe requirement summary shown on both direct apply and partner vendor application pages.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {!isEditingPublicDesc && (
                    <button
                      type="button"
                      disabled={isUpdatingPublicForm}
                      onClick={() => {
                        const generated = generateDefaultPublicSummary();
                        setDraftPublicDesc(generated);
                        updatePublicFormConfig({ publicDescription: generated });
                      }}
                      className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                    >
                      <AiIcon className="w-3 h-3 text-[#0f5c56]" />
                      <span>Auto-Fill Summary</span>
                    </button>
                  )}
                  {!isEditingPublicDesc && (
                    <button
                      type="button"
                      onClick={() => {
                        setDraftPublicDesc(effectivePublicSummary);
                        setIsEditingPublicDesc(true);
                      }}
                      className="h-8 px-3.5 rounded-full bg-[#eef7f5] hover:bg-[#eef7f5]/80 text-[#0f5c56] border border-[#0f5c56]/25 font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                    >
                      <Pencil className="w-3 h-3" />
                      <span>Edit Summary</span>
                    </button>
                  )}
                </div>
              </div>

              <div className="p-5">
                {isEditingPublicDesc ? (
                  <div className="space-y-3">
                    <RichTextEditor
                      value={draftPublicDesc}
                      onChange={setDraftPublicDesc}
                      minHeight={140}
                      maxHeight={360}
                      disabled={isUpdatingPublicForm}
                      ariaLabel="Role Scope & Public Summary Editor"
                      placeholder="Brief client-safe role scope shown on public application pages (never includes internal rates or client contact details)..."
                    />
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <button
                        type="button"
                        disabled={isUpdatingPublicForm}
                        onClick={() => setDraftPublicDesc(generateDefaultPublicSummary())}
                        className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                      >
                        <AiIcon className="w-3 h-3 text-[#0f5c56]" />
                        <span>Auto-Fill Summary</span>
                      </button>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isUpdatingPublicForm}
                          onClick={() => setIsEditingPublicDesc(false)}
                          className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white text-xs font-semibold text-[#0e100f] hover:bg-[#f5f4f0] cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={isUpdatingPublicForm}
                          onClick={() => updatePublicFormConfig({ publicDescription: draftPublicDesc })}
                          className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {isUpdatingPublicForm ? 'Saving...' : 'Save Summary'}
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-[#fafaf8] border border-[#eeede7] rounded-xl p-4">
                    <RichTextDisplay content={effectivePublicSummary} />
                  </div>
                )}
              </div>
            </div>
          );

          const submissionsSidebarCard = (
            <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs">
              <div className="px-5 py-3.5 border-b border-[#eeede7] bg-white flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {isVendorTab ? (
                    <Building2 className="w-3.5 h-3.5 text-[#0f5c56]" />
                  ) : (
                    <Globe className="w-3.5 h-3.5 text-[#0f5c56]" />
                  )}
                  <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#7c817f]">
                    {isVendorTab ? 'Vendor Submissions' : 'Direct Applications'}
                  </h3>
                </div>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-semibold font-mono bg-[#f5f4f0] text-[#0e100f] border border-[#e8e7e2]">
                  {scopedSubs.length} Total &middot; {scopedActiveCount} Active
                </span>
              </div>

              <div className="p-4 space-y-3.5">
                {scopedSubs.length > 0 ? (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#7c817f]">
                      <span>Latest 5 Submissions</span>
                      <span>
                        {Math.min(5, scopedSubs.length)} of {scopedSubs.length}
                      </span>
                    </div>
                    <div className="divide-y divide-[#eeede7] rounded-xl border border-[#eeede7] overflow-hidden">
                      {scopedSubs.slice(0, 5).map((sub) => {
                        const matchedCand = resolveCandidateForSubmission(sub);
                        return (
                          <div
                            key={sub.id}
                            onClick={() => {
                              if (matchedCand) {
                                onOpenResumePreview(matchedCand);
                              } else {
                                handleWorkspaceTabChange('applicants');
                              }
                            }}
                            className="px-3 py-2.5 bg-white hover:bg-[#fafaf8] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0e100f] leading-snug break-words">
                                {formatDisplayName(sub.fullName)}
                              </div>
                              <div className="text-[11px] text-[#7c817f] leading-snug">
                                {[
                                  sub.workAuth || matchedCand?.workAuth,
                                  sub.submittedVendorName ? `via ${sub.submittedVendorName}` : 'Direct',
                                ]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </div>
                            </div>
                            <StatusBadge
                              stage={sub.stage}
                              dotClass={getStageDotClass(
                                sub.stage,
                                getStageIndex(sub.stage, taxonomies.stages)
                              )}
                              size="xs"
                            />
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="py-4 px-3 rounded-xl bg-[#fafaf8] border border-dashed border-[#d5d4ce] text-center text-[11px] text-[#7c817f] leading-relaxed">
                    {isVendorTab
                      ? 'No partner vendor applications yet. CVs submitted through unique vendor links appear here.'
                      : 'No direct apply submissions yet. Resumes submitted through the direct apply link appear here.'}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => handleWorkspaceTabChange('applicants')}
                  className="w-full h-9 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] font-semibold text-xs cursor-pointer transition-colors"
                >
                  View All in Applicants Pipeline &rarr;
                </button>
              </div>
            </div>
          );

          return (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="lg:col-span-8 space-y-5">
                {!isVendorTab ? (
                  /* Direct Candidate Application Link Card */
                  <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs">
                    <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Link2 className="w-4 h-4 text-[#0f5c56] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="font-bold text-[#0e100f] text-sm">
                              Direct Candidate Apply Link
                            </h2>
                            <StatusBadge
                              label={publicFormEnabled ? 'Live & Accepting CVs' : 'Link Disabled'}
                              tone={publicFormEnabled ? 'emerald' : 'slate'}
                              size="xs"
                            />
                          </div>
                          <p className="text-[11px] text-[#7c817f] mt-0.5">
                            Share this client-safe link for direct candidates applying to {reqView.code}. Partner vendor links live in the separate Vendor Links tab.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={publicFormEnabled}
                        aria-label="Toggle direct apply link"
                        disabled={isUpdatingPublicForm}
                        onClick={() => updatePublicFormConfig({ enabled: !publicFormEnabled })}
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                          publicFormEnabled ? 'bg-emerald-600' : 'bg-[#d5d4ce]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            publicFormEnabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="p-5 space-y-4">
                      {/* Direct Apply Form Template Selector */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-[#0e100f]">Direct Apply Form</span>
                            <StatusBadge
                              tone={directFormSelect.isCustomOverride ? 'brand' : 'emerald'}
                              shape="rounded"
                              size="xs"
                              label={
                                directFormSelect.isCustomOverride
                                  ? 'Custom Template'
                                  : 'Default Direct Form'
                              }
                            />
                          </div>
                          <p className="text-[11px] text-[#7c817f] mt-0.5">
                            {activeDirectForm.name} &middot; {directFormFieldChips.length} fields ({directFormFieldChips.filter((c) => c.required).length} required)
                          </p>
                        </div>

                        <div className="flex items-center gap-2 w-full lg:w-auto shrink-0">
                          <div className="flex-1 sm:min-w-[20rem] lg:w-[22rem]">
                            <CustomSelect
                              value={directFormSelect.selectedValue}
                              onChange={(val) => {
                                void updatePublicFormConfig({
                                  publicFormTemplateId: val || null,
                                });
                              }}
                              ariaLabel="Select direct apply form template"
                              size="sm"
                              minMenuWidth={340}
                              options={directFormSelect.options}
                            />
                          </div>
                          <button
                            type="button"
                            disabled={isOpeningPreview}
                            onClick={() =>
                              void handleOpenPublicFormPreview({
                                templateId: activeDirectForm.id,
                              })
                            }
                            title="Open live direct apply form preview in a new tab"
                            className="h-9 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#eef7f5] hover:border-[#0f5c56]/40 text-[#0e100f] hover:text-[#0f5c56] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-60"
                          >
                            {isOpeningPreview ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                            <span>{isOpeningPreview ? 'Opening...' : 'Preview'}</span>
                          </button>
                        </div>
                      </div>

                      <div className="pt-4 border-t border-[#eeede7]">
                        {publicFormEnabled && publicShareUrl ? (
                          <div className="space-y-2.5">
                            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
                              <input
                                type="text"
                                readOnly
                                value={publicShareUrl}
                                aria-label="Shareable direct application link"
                                onClick={(e) => (e.target as HTMLInputElement).select()}
                                className="flex-1 min-w-0 h-9 px-3 rounded-xl border border-[#d5d4ce] bg-[#fafaf8] text-xs text-[#0e100f] font-mono focus:outline-none focus:border-[#0f5c56]"
                              />
                              <button
                                type="button"
                                onClick={handleCopyPublicLink}
                                title="Copy Direct Link"
                                className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer flex-shrink-0 transition-colors"
                              >
                                {copiedPublicLink ? (
                                  <>
                                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                                    <span className="text-emerald-700">Copied</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3.5 h-3.5" />
                                    <span>Copy Link</span>
                                  </>
                                )}
                              </button>
                              <a
                                href={`/apply/${publicFormToken}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold text-xs inline-flex items-center gap-1.5 flex-shrink-0 transition-colors"
                              >
                                <ExternalLink className="w-3.5 h-3.5" />
                                <span>Open Form</span>
                              </a>
                            </div>

                            <div className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="inline-flex items-center gap-1.5 text-[#7c817f]">
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>
                                  Client company name, contact emails, and internal rates are never exposed.
                                </span>
                              </span>
                              <button
                                type="button"
                                disabled={isUpdatingPublicForm}
                                onClick={() =>
                                  updatePublicFormConfig({ enabled: true, regenerateToken: true })
                                }
                                className="inline-flex items-center gap-1 text-[#7c817f] hover:text-[#0e100f] font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${isUpdatingPublicForm ? 'animate-spin' : ''}`}
                                />
                                <span>Regenerate Link</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="p-3.5 rounded-xl bg-[#fafaf8] border border-[#eeede7] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                            <div className="text-[#555958] leading-relaxed">
                              Turn on the link above to create a shareable application page for direct candidates.
                            </div>
                            <button
                              type="button"
                              disabled={isUpdatingPublicForm}
                              onClick={() => updatePublicFormConfig({ enabled: true })}
                              className="h-8 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold text-xs shrink-0 cursor-pointer disabled:opacity-50"
                            >
                              Enable Link Now
                            </button>
                          </div>
                        )}
                      </div>

                      {publicFormError && (
                        <div className="text-xs text-rose-600 font-medium">{publicFormError}</div>
                      )}
                    </div>
                  </div>
                ) : (
                  /* Partner Vendor Links Card */
                  <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden text-xs">
                    <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center justify-between gap-3">
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Building2 className="w-4 h-4 text-[#0f5c56] shrink-0 mt-0.5" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h2 className="font-bold text-[#0e100f] text-sm">
                              Partner Vendor Submittal Links
                            </h2>
                            <StatusBadge
                              label={
                                publicVendorLinksEnabled
                                  ? 'Live & Accepting Vendor CVs'
                                  : 'Vendor Links Disabled'
                              }
                              tone={publicVendorLinksEnabled ? 'emerald' : 'slate'}
                              size="xs"
                            />
                          </div>
                          <p className="text-[11px] text-[#7c817f] mt-0.5">
                            Pick partner staffing vendors and attach a Vendor Form. Each vendor receives a dedicated multi-CV upload link locked to their agency.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={publicVendorLinksEnabled}
                        aria-label="Toggle partner vendor links"
                        disabled={isUpdatingPublicForm}
                        onClick={() =>
                          updatePublicFormConfig({ vendorLinksEnabled: !publicVendorLinksEnabled })
                        }
                        className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                          publicVendorLinksEnabled ? 'bg-emerald-600' : 'bg-[#d5d4ce]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            publicVendorLinksEnabled ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>

                    <div className="p-5 space-y-4">
                      {/* Step 1: Attached Vendor Form Selector */}
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-[#0e100f]">Vendor Submittal Form</span>
                            <StatusBadge
                              tone={vendorFormSelect.isCustomOverride ? 'brand' : 'amber'}
                              shape="rounded"
                              size="xs"
                              label={
                                vendorFormSelect.isCustomOverride
                                  ? 'Custom Vendor Form'
                                  : 'Default Vendor Form'
                              }
                            />
                          </div>
                          <p className="text-[11px] text-[#7c817f] mt-0.5">
                            {activeVendorForm.name} &middot; {vendorFormFieldChips.length} fields ({vendorFormFieldChips.filter((c) => c.required).length} required)
                          </p>
                        </div>

                        <div className="flex items-center gap-2 w-full lg:w-auto shrink-0">
                          <div className="flex-1 sm:min-w-[20rem] lg:w-[22rem]">
                            <CustomSelect
                              value={vendorFormSelect.selectedValue}
                              onChange={(val) => {
                                void updatePublicFormConfig({
                                  publicVendorFormTemplateId: val || null,
                                });
                              }}
                              ariaLabel="Select vendor submittal form template"
                              size="sm"
                              minMenuWidth={340}
                              options={vendorFormSelect.options}
                            />
                          </div>
                          <button
                            type="button"
                            disabled={isOpeningPreview}
                            onClick={() =>
                              void handleOpenPublicFormPreview({
                                templateId: activeVendorForm.id,
                                vendorToken: resolvedVendorLinks[0]?.token,
                              })
                            }
                            title="Open live vendor form preview in a new tab"
                            className="h-9 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#eef7f5] hover:border-[#0f5c56]/40 text-[#0e100f] hover:text-[#0f5c56] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 disabled:opacity-60"
                          >
                            {isOpeningPreview ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                            <span>{isOpeningPreview ? 'Opening...' : 'Preview'}</span>
                          </button>
                        </div>
                      </div>

                      {/* Step 2: Multi-Vendor Unique Links Manager */}
                      <div className="pt-4 border-t border-[#eeede7] space-y-3">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                              <Link2 className="w-3.5 h-3.5 text-[#0f5c56] shrink-0" />
                              <span className="font-bold text-[#0e100f]">
                                Partner Vendor Unique Links
                              </span>
                              <StatusBadge
                                tone={resolvedVendorLinks.length > 0 ? 'emerald' : 'amber'}
                                shape="rounded"
                                size="xs"
                                label={
                                  resolvedVendorLinks.length > 0
                                    ? `${resolvedVendorLinks.length} Unique ${resolvedVendorLinks.length === 1 ? 'Link' : 'Links'}`
                                    : 'Select Vendors'
                                }
                              />
                            </div>
                            <p className="text-[11px] text-[#7c817f] mt-0.5">
                              Select as many vendors as you want — each vendor gets a unique multi-CV link that automatically attaches uploaded consultants to them.
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {publicVendorLinksEnabled && resolvedVendorLinks.length >= 2 && (
                              <button
                                type="button"
                                onClick={async () => {
                                  const formatted = resolvedVendorLinks
                                    .map((l) => `${l.vendorName}: ${buildApplyUrl(l.token)}`)
                                    .join('\n');
                                  try {
                                    await navigator.clipboard.writeText(formatted);
                                    setCopiedAllVendorLinks(true);
                                    setTimeout(() => setCopiedAllVendorLinks(false), 2000);
                                  } catch {
                                    setPublicFormError('Could not copy all vendor links automatically.');
                                  }
                                }}
                                className="h-8 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                              >
                                {copiedAllVendorLinks ? (
                                  <>
                                    <Check className="w-3 h-3 text-emerald-600" />
                                    <span className="text-emerald-700">Copied All</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="w-3 h-3" />
                                    <span>Copy All</span>
                                  </>
                                )}
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isUpdatingPublicForm}
                              onClick={() => setShowVendorPickerModal(true)}
                              className="h-8 px-3.5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-50"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>
                                {resolvedVendorLinks.length > 0
                                  ? `Select / Manage Vendors (${resolvedVendorLinks.length})`
                                  : 'Select Vendors'}
                              </span>
                            </button>
                          </div>
                        </div>

                        {resolvedVendorLinks.length === 0 ? (
                          <button
                            type="button"
                            onClick={() => setShowVendorPickerModal(true)}
                            className="w-full text-left p-4 rounded-xl border border-dashed border-[#d5d4ce] hover:border-[#0f5c56] bg-[#fafaf8] hover:bg-[#eef7f5]/35 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-colors cursor-pointer group"
                          >
                            <div className="space-y-0.5">
                              <div className="font-semibold text-[#0e100f] group-hover:text-[#0f5c56] transition-colors">
                                {selectedFormVendor
                                  ? `${selectedFormVendor.name} was previously attached — generate unique vendor links`
                                  : 'No partner vendors selected yet'}
                              </div>
                              <p className="text-[11px] text-[#7c817f]">
                                {sortedVendors.length === 0
                                  ? 'Add partner vendors under Vendors first, then select them here.'
                                  : 'Click to open the vendor selector popup and pick one or more vendors.'}
                              </p>
                            </div>
                            <span className="h-8 px-3.5 rounded-full border border-[#d5d4ce] group-hover:border-[#0f5c56] bg-white text-[#0e100f] group-hover:text-[#0f5c56] font-semibold text-[11px] inline-flex items-center gap-1.5 shrink-0 transition-colors">
                              <Building2 className="w-3.5 h-3.5" />
                              <span>Choose Vendors</span>
                            </span>
                          </button>
                        ) : (
                          <div className="space-y-2.5">
                            {resolvedVendorLinks.length >= 4 && (
                              <div className="relative">
                                <Search className="w-3.5 h-3.5 text-[#7c817f] absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                  type="text"
                                  value={vendorLinkSearch}
                                  onChange={(e) => setVendorLinkSearch(e.target.value)}
                                  placeholder={`Filter ${resolvedVendorLinks.length} selected vendors...`}
                                  className="w-full h-8 pl-8 pr-8 rounded-xl border border-[#d5d4ce] bg-[#fafaf8] focus:bg-white text-xs text-[#0e100f] placeholder:text-[#7c817f] focus:border-[#0f5c56] focus:outline-none transition-colors"
                                />
                                {vendorLinkSearch && (
                                  <button
                                    type="button"
                                    onClick={() => setVendorLinkSearch('')}
                                    aria-label="Clear vendor links filter"
                                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7c817f] hover:text-[#0e100f] cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            )}

                            <div className="rounded-xl border border-[#e8e7e2] bg-white overflow-hidden">
                              <div className="max-h-[320px] overflow-y-auto divide-y divide-[#eeede7]">
                                {filteredVendorLinks.length === 0 ? (
                                  <div className="py-6 text-center text-[11px] text-[#7c817f]">
                                    No selected vendors match &ldquo;{vendorLinkSearch.trim()}&rdquo;.
                                  </div>
                                ) : (
                                  filteredVendorLinks.map((vLink) => {
                                    const vendorUrl = buildApplyUrl(vLink.token);
                                    const initials =
                                      vLink.vendorName
                                        .split(/\s+/)
                                        .filter(Boolean)
                                        .slice(0, 2)
                                        .map((p) => p[0])
                                        .join('')
                                        .toUpperCase() || 'V';
                                    const isCopied = copiedVendorId === vLink.vendorId;

                                    return (
                                      <div
                                        key={vLink.vendorId}
                                        className="px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 hover:bg-[#fafaf8] transition-colors"
                                      >
                                        <div className="min-w-0 flex items-center gap-2.5 lg:w-[32%] shrink-0">
                                          <span className="w-7 h-7 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[#0f5c56] text-[10px] font-bold flex items-center justify-center shrink-0">
                                            {initials}
                                          </span>
                                          <div className="min-w-0">
                                            <div className="font-semibold text-[#0e100f] text-xs truncate">
                                              {vLink.vendorName}
                                            </div>
                                            {vLink.location && (
                                              <div className="text-[11px] text-[#7c817f] truncate">
                                                {vLink.location}
                                              </div>
                                            )}
                                          </div>
                                        </div>

                                        <div className="flex-1 min-w-0">
                                          {publicVendorLinksEnabled ? (
                                            <input
                                              type="text"
                                              readOnly
                                              value={vendorUrl}
                                              aria-label={`Unique application link for ${vLink.vendorName}`}
                                              onClick={(e) => (e.target as HTMLInputElement).select()}
                                              className="w-full h-8 px-2.5 rounded-lg border border-[#e8e7e2] bg-[#fafaf8] text-[11px] font-mono text-[#0e100f] focus:outline-none focus:border-[#0f5c56]"
                                            />
                                          ) : (
                                            <div className="h-8 px-2.5 rounded-lg border border-[#eeede7] bg-[#fafaf8] flex items-center text-[11px] text-[#7c817f]">
                                              Turn on Vendor Links above to activate this URL
                                            </div>
                                          )}
                                        </div>

                                        <div className="flex items-center gap-1.5 shrink-0">
                                          {publicVendorLinksEnabled ? (
                                            <>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  void handleCopyVendorLink(vLink.vendorId, vendorUrl)
                                                }
                                                className="h-8 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                                              >
                                                {isCopied ? (
                                                  <>
                                                    <Check className="w-3 h-3 text-emerald-600" />
                                                    <span className="text-emerald-700">Copied</span>
                                                  </>
                                                ) : (
                                                  <>
                                                    <Copy className="w-3 h-3" />
                                                    <span>Copy</span>
                                                  </>
                                                )}
                                              </button>
                                              <a
                                                href={`/apply/${vLink.token}`}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                title={`Open form for ${vLink.vendorName}`}
                                                className="h-8 px-3 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold text-[11px] inline-flex items-center gap-1 transition-colors"
                                              >
                                                <ExternalLink className="w-3 h-3" />
                                                <span>Open</span>
                                              </a>
                                            </>
                                          ) : (
                                            <button
                                              type="button"
                                              disabled={isOpeningPreview}
                                              onClick={() =>
                                                void handleOpenPublicFormPreview({
                                                  templateId: activeVendorForm.id,
                                                  vendorToken: vLink.token,
                                                })
                                              }
                                              className="h-8 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#eef7f5] text-[#0e100f] hover:text-[#0f5c56] font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors disabled:opacity-50"
                                            >
                                              <Eye className="w-3 h-3" />
                                              <span>Preview</span>
                                            </button>
                                          )}

                                          <button
                                            type="button"
                                            disabled={isUpdatingPublicForm}
                                            onClick={() =>
                                              void updatePublicFormConfig({
                                                regenerateVendorId: vLink.vendorId,
                                              })
                                            }
                                            title={`Regenerate unique link for ${vLink.vendorName}`}
                                            className="h-8 w-8 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#555958] hover:text-[#0e100f] inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                                          >
                                            <RefreshCw className="w-3 h-3" />
                                          </button>
                                          <button
                                            type="button"
                                            disabled={isUpdatingPublicForm}
                                            onClick={() =>
                                              void updatePublicFormConfig({
                                                removeVendorId: vLink.vendorId,
                                              })
                                            }
                                            title={`Remove ${vLink.vendorName} from this requirement`}
                                            className="h-8 w-8 rounded-full border border-[#d5d4ce] bg-white hover:bg-rose-50 hover:border-rose-200 text-[#7c817f] hover:text-rose-600 inline-flex items-center justify-center cursor-pointer transition-colors disabled:opacity-50"
                                          >
                                            <X className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })
                                )}
                              </div>
                            </div>

                            {publicVendorLinksEnabled ? (
                              <div className="flex items-center gap-1.5 text-[11px] text-[#7c817f]">
                                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>
                                  Every unique link locks submissions to that vendor. Client name, contacts, and internal rates are never exposed.
                                </span>
                              </div>
                            ) : (
                              <div className="p-3 rounded-xl bg-[#fafaf8] border border-[#eeede7] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <span className="text-[11px] text-[#555958]">
                                  Turn on the switch above to activate all {resolvedVendorLinks.length} vendor links for live CV intake.
                                </span>
                                <button
                                  type="button"
                                  disabled={isUpdatingPublicForm}
                                  onClick={() =>
                                    void updatePublicFormConfig({ vendorLinksEnabled: true })
                                  }
                                  className="h-8 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold text-xs shrink-0 cursor-pointer disabled:opacity-50"
                                >
                                  Enable Vendor Links Now
                                </button>
                              </div>
                            )}
                          </div>
                        )}
                      </div>

                      {publicFormError && (
                        <div className="text-xs text-rose-600 font-medium">{publicFormError}</div>
                      )}
                    </div>
                  </div>
                )}

                {roleScopeCard}
              </div>

              <aside className="lg:col-span-4 space-y-4">
                {submissionsSidebarCard}

                {isVendorTab && vendorSubmissionCounts.length > 0 && (
                  <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-5 space-y-3 text-xs">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#7c817f]">
                      Submittals by Vendor
                    </h3>
                    <div className="space-y-2">
                      {vendorSubmissionCounts.map((entry) => (
                        <div
                          key={entry.name}
                          className="flex items-center justify-between gap-2 text-xs"
                        >
                          <span className="font-medium text-[#0e100f] truncate">
                            {entry.name}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[#0f5c56] font-semibold font-mono text-[11px] shrink-0">
                            {entry.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {!isVendorTab && customFieldEntries.length > 0 && (
                  <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-5 space-y-3 text-xs">
                    <h3 className="text-[11px] font-bold uppercase tracking-wider text-[#7c817f]">
                      Custom Attributes
                    </h3>
                    <dl className="space-y-2.5">
                      {customFieldEntries.map(([k, v]) => {
                        const strVal = String(v);
                        if (isHtmlContent(strVal)) {
                          return (
                            <div key={k} className="space-y-1">
                              <dt className="text-[#7c817f] font-medium capitalize">
                                {k.replace(/_/g, ' ')}
                              </dt>
                              <dd>
                                <RichTextDisplay
                                  content={strVal}
                                  className="text-xs text-[#555958] bg-[#fafaf8] border border-[#eeede7] rounded-xl p-2.5"
                                />
                              </dd>
                            </div>
                          );
                        }
                        return (
                          <div key={k} className="flex items-start justify-between gap-2">
                            <dt className="text-[#7c817f] font-medium capitalize shrink-0">
                              {k.replace(/_/g, ' ')}
                            </dt>
                            <dd className="text-[#0e100f] font-medium text-right min-w-0 [overflow-wrap:anywhere]">
                              {/^https?:\/\/\S+$/i.test(strVal.trim()) ? (
                                <a
                                  href={strVal.trim()}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#0f5c56] hover:underline"
                                >
                                  {strVal.trim()}
                                </a>
                              ) : (
                                strVal
                              )}
                            </dd>
                          </div>
                        );
                      })}
                    </dl>
                  </div>
                )}
              </aside>
            </div>
          );
        })()}

      {/* Shared Ranked Bench Candidate Picker Drawer */}
      <AttachBenchDrawer
        isOpen={showBenchPicker}
        onClose={() => setShowBenchPicker(false)}
        requirement={reqView}
        candidates={candidates}
        rateMasked={rateMasked}
        onAttachCandidates={onAttachCandidates}
        onAssignCandidate={(req, cand) => onAssignCandidate(req, cand)}
        onOpenCsvImport={onOpenCsvImport}
        onOpenResumeParser={onOpenResumeParser}
        onCandidatesSeen={(loaded) => {
          for (const c of loaded) {
            if (c?.id) knownCandidatesRef.current.set(c.id, c);
          }
        }}
        showToast={showToast}
      />

      <CapabilityFitModal
        isOpen={Boolean(liveFitSub)}
        requirement={reqView}
        submission={liveFitSub}
        aiEnabled={aiCapabilities.enabled}
        isEvaluating={Boolean(liveFitSub && evaluatingSubId === liveFitSub.id)}
        onRunAiCheck={
          liveFitSub && !liveFitSub.id.startsWith('legacy_')
            ? () => handleEvaluateSubmission(liveFitSub)
            : undefined
        }
        onClose={() => setFitModalSubId(null)}
      />

      <RequirementNotesModal
        isOpen={Boolean(liveEditingSub)}
        requirement={reqView}
        liveEditingSub={liveEditingSub}
        mode={notesModalMode}
        taxonomies={taxonomies}
        editingNoteId={editingNoteId}
        confirmDeleteNoteId={confirmDeleteNoteId}
        busyNoteId={busyNoteId}
        draftInterviewDate={draftInterviewDate}
        draftNotesText={draftNotesText}
        isSavingNotes={isSavingNotes}
        notesTextareaRef={notesTextareaRef}
        onChangeInterviewDate={setDraftInterviewDate}
        onChangeNotesText={setDraftNotesText}
        onSelectEditNote={(note) => {
          setConfirmDeleteNoteId(null);
          setEditingNoteId(note.id);
          setDraftNotesText(note.text);
          notesTextareaRef.current?.focus();
        }}
        onSwitchToNewNote={() => {
          setEditingNoteId(null);
          setDraftNotesText('');
          notesTextareaRef.current?.focus();
        }}
        onConfirmDeleteChange={setConfirmDeleteNoteId}
        onDeleteNote={handleDeleteSubmissionNote}
        onSubmit={handleSaveSubmissionNotes}
        onClose={() => {
          setConfirmDeleteNoteId(null);
          setEditingNotesSub(null);
        }}
      />

      <EditRequirementModal
        isOpen={Boolean(isEditing && editForm)}
        requirement={reqView}
        editForm={editForm}
        editOpenPositions={editOpenPositions}
        editOpenPosError={editOpenPosError}
        isSavingEdit={isSavingEdit}
        taxonomies={taxonomies}
        onChangeForm={setEditForm}
        onChangeOpenPositions={(val) => {
          setEditOpenPositions(val);
          if (editOpenPosError) setEditOpenPosError('');
        }}
        onSave={async () => {
          if (isSavingEdit || !editForm) return;
          const trimmed = editOpenPositions.trim();
          const parsed = Number(trimmed);
          if (
            !trimmed ||
            !/^\d+$/.test(trimmed) ||
            !Number.isInteger(parsed) ||
            parsed < 1 ||
            parsed > 1000
          ) {
            setEditOpenPosError('Please enter at least 1 open position.');
            return;
          }
          setIsSavingEdit(true);
          try {
            if (onUpdateReq) await onUpdateReq({ ...editForm, openPositions: parsed });
            setEditOpenPosError('');
            setIsEditing(false);
          } catch {
            // Error toast handled by parent
          } finally {
            setIsSavingEdit(false);
          }
        }}
        onClose={() => setIsEditing(false)}
      />

      <SelectPartnerVendorsModal
        isOpen={showVendorPickerModal}
        onClose={() => setShowVendorPickerModal(false)}
        formName={activeVendorForm.name}
        vendors={availableVendors}
        isLoadingVendors={isLoadingVendors && availableVendors.length === 0}
        selectedVendorIds={modalInitialVendorIds}
        existingLinkVendorIds={existingLinkVendorIds}
        isSaving={isUpdatingPublicForm}
        onSave={async (nextVendorIds) => {
          const ok = await updatePublicFormConfig({
            publicVendorIds: nextVendorIds,
          });
          if (ok) {
            setShowVendorPickerModal(false);
          }
        }}
      />

      <PreparePitchModal
        isOpen={Boolean(pitchTargetSub)}
        onClose={() => setPitchTargetSub(null)}
        submissionId={pitchTargetSub?.id || ''}
        requirementCode={reqView.code}
        requirementTitle={reqView.opportunityTitle}
        companyName={reqView.companyName}
        candidate={pitchTargetSub ? resolveCandidateForSubmission(pitchTargetSub) : null}
        fallbackCandidateName={pitchTargetSub?.fullName}
        rateMasked={rateMasked}
        initialStage={pitchTargetSub?.stage}
        showToast={showToast}
      />

      {onDetachSubmission && (
        <ConfirmDeleteModal
          isOpen={Boolean(subToDetach)}
          onClose={() => setSubToDetach(null)}
          title="Remove Candidate from Requirement?"
          description={
            subToDetach ? (
              <>
                Remove <strong className="text-[#0e100f]">{subToDetach.displayName}</strong> from{' '}
                <strong className="text-[#0e100f]">{reqView.code}</strong> ({reqView.opportunityTitle})?
              </>
            ) : null
          }
          warningText="Their candidate profile stays saved in your roster."
          confirmLabel="Remove Candidate"
          loadingText="Removing..."
          onConfirm={async () => {
            if (!subToDetach) return;
            await onDetachSubmission(reqView, subToDetach.sub.id);
          }}
        />
      )}

      {onUpdatePlacement && (
        <PlacementModals
          endingPlacement={endingTarget?.placement || null}
          onCloseEnd={() => setEndingTarget(null)}
          onUpdatePlacement={async (endedPlacement) => {
            const targetSnapshot = endingTarget;
            await onUpdatePlacement(endedPlacement);
            if (isEndedPlacementStatus(endedPlacement.status)) {
              setHydratedReq((prev) =>
                prev
                  ? {
                      ...prev,
                      activePlacements: (prev.activePlacements || []).filter(
                        (ap) => ap.id !== endedPlacement.id
                      ),
                    }
                  : prev
              );
            }
            if (
              targetSnapshot?.submission &&
              targetSnapshot.nextStage &&
              onUpdateSubmissionStage &&
              !targetSnapshot.submission.id.startsWith('legacy_')
            ) {
              setBusySubId(targetSnapshot.submission.id);
              try {
                await onUpdateSubmissionStage(
                  reqView,
                  targetSnapshot.submission.id,
                  targetSnapshot.nextStage
                );
              } catch {
                // Placement already ended; stage update error toast handled by parent
              } finally {
                setBusySubId(null);
              }
            }
          }}
          extendingPlacement={null}
          onCloseExtend={() => {}}
          editingPlacement={null}
          onCloseEdit={() => {}}
          deletingPlacement={null}
          onCloseDelete={() => {}}
        />
      )}

    </section>
  );
};
