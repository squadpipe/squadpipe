import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Link2,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AiBadge, AiIcon } from '../shared/AiBrand';
import { apiClient } from '../../config/api.config';
import { Candidate } from '../../types';
import { useCurrency } from '../../utils/currency';
import { downloadOriginalCandidateCv } from '../../utils/cvFiles';
import { downloadCandidateResumePdf } from '../../utils/pdfGenerator';
import { useAiCapabilities, useWorkspaceBrand } from '../../utils/workspaceBrand';
import { APPLE_EASE, AnimatedDrawer, AnimatedPopover } from '../shared/MotionPrimitives';
import { MaskedPdfToggle } from '../shared/MaskedPdfControl';

export type PitchPurposeOption = 'client_pitch' | 'interview_followup';
export type PitchToneOption = 'PROFESSIONAL' | 'HIGH_IMPACT' | 'TECHNICAL_FOCUS';
type PitchSharedDocType = 'profile' | 'masked_profile' | 'original';

const DOC_TYPE_LABELS: Record<PitchSharedDocType, string> = {
  profile: 'Profile PDF',
  masked_profile: 'Masked Profile PDF',
  original: 'Actual Resume',
};

const CV_LINK_LINE_RE =
  /^Candidate\s+(Profile PDF|Masked Profile PDF|Actual Resume):\s*(https?:\/\/\S+\/cv\/[A-Za-z0-9_.-]+)\s*$/im;

function detectAttachedCvLinkFromBody(
  body: string
): { docType: PitchSharedDocType; label: string; url: string } | null {
  const match = CV_LINK_LINE_RE.exec(String(body || ''));
  if (!match) return null;
  const label = match[1];
  const url = match[2];
  const docType: PitchSharedDocType =
    label === 'Masked Profile PDF'
      ? 'masked_profile'
      : label === 'Actual Resume'
        ? 'original'
        : 'profile';
  return { docType, label, url };
}

function stripCvLinkFromBody(body: string): string {
  return String(body || '')
    .split('\n')
    .filter((line) => !CV_LINK_LINE_RE.test(line.trim()))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

function upsertCvLinkInBody(body: string, label: string, url: string): string {
  const cleaned = stripCvLinkFromBody(body);
  const linkLine = `Candidate ${label}: ${url}`;
  if (!cleaned.trim()) return linkLine;

  const signOffRe =
    /\n\n((?:Best regards|Kind regards|Warm regards|Regards|Sincerely|Thank you|Thanks),?[\s\S]*)$/i;
  const match = signOffRe.exec(cleaned);
  if (match && match.index !== undefined) {
    const before = cleaned.slice(0, match.index).trimEnd();
    const after = cleaned.slice(match.index + 2);
    return `${before}\n\n${linkLine}\n\n${after}`;
  }
  return `${cleaned}\n\n${linkLine}`;
}

export interface PreparePitchModalProps {
  isOpen: boolean;
  onClose: () => void;
  submissionId: string;
  requirementCode: string;
  requirementTitle: string;
  companyName?: string;
  candidate?: Candidate | null;
  fallbackCandidateName?: string;
  rateMasked?: boolean;
  initialStage?: string;
  showToast?: (title: string, message: string, icon?: string) => void;
}

const PURPOSE_OPTIONS: Array<{
  id: PitchPurposeOption;
  label: string;
  hint: string;
}> = [
  { id: 'client_pitch', label: 'Client Pitch', hint: 'Introduce candidate & fit summary' },
  { id: 'interview_followup', label: 'Interview Follow-Up', hint: 'Request feedback or next steps' },
];

const TONE_OPTIONS: Array<{
  id: PitchToneOption;
  label: string;
  hint: string;
}> = [
  { id: 'PROFESSIONAL', label: 'Professional', hint: 'Balanced & executive' },
  { id: 'HIGH_IMPACT', label: 'High Impact', hint: 'Outcomes & urgency' },
  { id: 'TECHNICAL_FOCUS', label: 'Technical Focus', hint: 'Stack & architecture' },
];

const getDraftComboKey = (purpose: PitchPurposeOption, tone: PitchToneOption) =>
  `${purpose}:${tone}`;

const getPurposeLabel = (id: PitchPurposeOption) =>
  PURPOSE_OPTIONS.find((item) => item.id === id)?.label || id;

const getToneOption = (id: PitchToneOption) =>
  TONE_OPTIONS.find((item) => item.id === id) || TONE_OPTIONS[0];

const parseSavedComboKey = (
  key: string
): { purpose: PitchPurposeOption; tone: PitchToneOption } | null => {
  const [rawPurpose, rawTone] = String(key || '').split(':');
  if (
    PURPOSE_OPTIONS.some((item) => item.id === rawPurpose) &&
    TONE_OPTIONS.some((item) => item.id === rawTone)
  ) {
    return {
      purpose: rawPurpose as PitchPurposeOption,
      tone: rawTone as PitchToneOption,
    };
  }
  return null;
};

export const PreparePitchModal: React.FC<PreparePitchModalProps> = ({
  isOpen,
  onClose,
  submissionId,
  requirementCode,
  requirementTitle,
  companyName,
  candidate,
  fallbackCandidateName = 'Consultant',
  rateMasked = false,
  initialStage,
  showToast,
}) => {
  const { formatRate } = useCurrency();
  const brand = useWorkspaceBrand();
  const aiCapabilities = useAiCapabilities();

  const [purpose, setPurpose] = useState<PitchPurposeOption>('client_pitch');
  const [pitchTone, setPitchTone] = useState<PitchToneOption>('PROFESSIONAL');
  const [activeConfig, setActiveConfig] = useState<{
    purpose: PitchPurposeOption;
    tone: PitchToneOption;
  } | null>(null);
  const [savedDraftKeys, setSavedDraftKeys] = useState<string[]>([]);
  const [subject, setSubject] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [recipientEmail, setRecipientEmail] = useState('');
  const [aiUsed, setAiUsed] = useState(false);
  const [isCached, setIsCached] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingSaved, setIsLoadingSaved] = useState(false);
  const [isInitializing, setIsInitializing] = useState(false);
  const [isRegenerating, setIsRegenerating] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveStatusText, setSaveStatusText] = useState<'Saved' | ''>('');
  const [draftError, setDraftError] = useState('');
  const [copiedTarget, setCopiedTarget] = useState<'subject' | 'body' | 'link' | null>(null);
  const [isMaskedPdf, setIsMaskedPdf] = useState(false);
  const [isDownloadingCv, setIsDownloadingCv] = useState(false);
  const [showAttachLinkMenu, setShowAttachLinkMenu] = useState(false);
  const [attachingDocType, setAttachingDocType] = useState<PitchSharedDocType | null>(null);
  const [attachedCvLink, setAttachedCvLink] = useState<{
    docType: PitchSharedDocType;
    label: string;
    url: string;
  } | null>(null);
  const latestRequestIdRef = useRef(0);

  const loadDraft = async (
    nextPurpose: PitchPurposeOption,
    nextTone: PitchToneOption,
    options: { forceRegenerate?: boolean; cacheOnly?: boolean } = {}
  ): Promise<{ hasDraft: boolean; savedDraftKeys: string[] } | null> => {
    if (!submissionId) return null;
    const { forceRegenerate = false, cacheOnly = false } = options;
    const requestId = ++latestRequestIdRef.current;

    if (!cacheOnly) {
      setIsLoading(true);
      setIsRegenerating(forceRegenerate);
      setDraftError('');
      setSaveStatusText('');
    }

    try {
      const res = await apiClient.post(`/submissions/${submissionId}/pitch-draft`, {
        purpose: nextPurpose,
        pitchTone: nextTone,
        ...(forceRegenerate ? { regenerate: true } : {}),
        ...(cacheOnly ? { cacheOnly: true } : {}),
      });
      if (requestId !== latestRequestIdRef.current) return null;

      const data = res.data?.data;
      if (data) {
        const nextSavedKeys = Array.isArray(data.savedDraftKeys)
          ? data.savedDraftKeys.map((k: unknown) => String(k))
          : [];
        if (Array.isArray(data.savedDraftKeys)) {
          setSavedDraftKeys(nextSavedKeys);
        }
        if (cacheOnly && data.hasDraft === false) {
          if (data.recipientEmail) {
            setRecipientEmail((prev) => prev || String(data.recipientEmail));
          }
          return { hasDraft: false, savedDraftKeys: nextSavedKeys };
        }
        const loadedSubject = String(data.subject || '');
        const loadedBody = String(data.bodyText || '');
        const detectedLink = detectAttachedCvLinkFromBody(loadedBody);
        setSubject(loadedSubject);
        setBodyText(loadedBody);
        setAttachedCvLink(detectedLink);
        setIsMaskedPdf(detectedLink?.docType === 'masked_profile');
        setRecipientEmail(String(data.recipientEmail || ''));
        setAiUsed(Boolean(data.aiUsed));
        setIsCached(Boolean(data.cached));
        setActiveConfig({ purpose: nextPurpose, tone: nextTone });
        setIsDirty(false);
        setDraftError('');
        return { hasDraft: true, savedDraftKeys: nextSavedKeys };
      }
      return null;
    } catch (err: any) {
      if (requestId === latestRequestIdRef.current && !cacheOnly) {
        setDraftError(
          err?.response?.data?.message || err?.message || 'Could not generate pitch draft.'
        );
        setAiUsed(false);
        setIsCached(false);
      }
      return null;
    } finally {
      if (requestId === latestRequestIdRef.current && !cacheOnly) {
        setIsLoading(false);
        setIsRegenerating(false);
      }
    }
  };

  const persistEditsIfDirty = async (
    targetPurpose: PitchPurposeOption = activeConfig?.purpose ?? purpose,
    targetTone: PitchToneOption = activeConfig?.tone ?? pitchTone
  ) => {
    if (!submissionId || !isDirty || (!subject.trim() && !bodyText.trim())) return;
    setIsSaving(true);
    try {
      const res = await apiClient.put(`/submissions/${submissionId}/pitch-draft`, {
        purpose: targetPurpose,
        pitchTone: targetTone,
        subject,
        bodyText,
      });
      const saved = res.data?.data;
      if (saved) {
        setSubject(String(saved.subject || ''));
        setBodyText(String(saved.bodyText || ''));
      }
      const comboKey = getDraftComboKey(targetPurpose, targetTone);
      setSavedDraftKeys((prev) => (prev.includes(comboKey) ? prev : [...prev, comboKey]));
      setIsDirty(false);
      setIsCached(true);
      setSaveStatusText('Saved');
      setTimeout(() => setSaveStatusText(''), 2000);
    } catch (err: any) {
      setDraftError(
        err?.response?.data?.message || err?.message || 'Could not save draft edits.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  useEffect(() => {
    if (!isOpen || !submissionId) return;
    let cancelled = false;
    const defaultPurpose: PitchPurposeOption =
      String(initialStage || '').trim().toLowerCase() === 'interview'
        ? 'interview_followup'
        : 'client_pitch';
    setPurpose(defaultPurpose);
    setPitchTone('PROFESSIONAL');
    setActiveConfig(null);
    setSavedDraftKeys([]);
    setSubject('');
    setBodyText('');
    setRecipientEmail('');
    setCopiedTarget(null);
    setDraftError('');
    setIsMaskedPdf(false);
    setShowAttachLinkMenu(false);
    setAttachingDocType(null);
    setAttachedCvLink(null);
    setAiUsed(false);
    setIsCached(false);
    setIsDirty(false);
    setSaveStatusText('');

    const initialize = async () => {
      setIsInitializing(true);
      try {
        const probe = await loadDraft(defaultPurpose, 'PROFESSIONAL', { cacheOnly: true });
        if (cancelled || !probe || probe.hasDraft) return;
        if (probe.savedDraftKeys.length > 0) {
          const fallbackCombo = parseSavedComboKey(probe.savedDraftKeys[0]);
          if (fallbackCombo) {
            setPurpose(fallbackCombo.purpose);
            setPitchTone(fallbackCombo.tone);
            await loadDraft(fallbackCombo.purpose, fallbackCombo.tone, { cacheOnly: true });
          }
        }
      } finally {
        if (!cancelled) {
          setIsInitializing(false);
        }
      }
    };

    void initialize();
    return () => {
      cancelled = true;
    };
  }, [isOpen, submissionId]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void persistEditsIfDirty();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, purpose, pitchTone, activeConfig, isDirty, subject, bodyText, submissionId]);

  const rawCandidateName = candidate?.fullName || fallbackCandidateName;
  const candidateName =
    String(rawCandidateName || '')
      .replace(/_+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Consultant';

  const hasStoredOriginalCv = Boolean(candidate?.resumeFileUrl);
  const formattedRate = rateMasked || !candidate ? '' : formatRate(candidate.hourlyRate);
  const controlsDisabled = isLoading || isInitializing || isLoadingSaved;
  const hasActiveDraft = Boolean(
    activeConfig && activeConfig.purpose === purpose && activeConfig.tone === pitchTone
  );
  const activeToneMeta = getToneOption(pitchTone);

  const savedCombos = savedDraftKeys
    .map((key) => ({ key, parsed: parseSavedComboKey(key) }))
    .filter(
      (item): item is { key: string; parsed: { purpose: PitchPurposeOption; tone: PitchToneOption } } =>
        Boolean(item.parsed)
    );

  const handleClose = () => {
    void persistEditsIfDirty();
    onClose();
  };

  const switchSelection = async (nextPurpose: PitchPurposeOption, nextTone: PitchToneOption) => {
    if (controlsDisabled) return;
    if (nextPurpose === purpose && nextTone === pitchTone && hasActiveDraft) return;
    await persistEditsIfDirty(activeConfig?.purpose ?? purpose, activeConfig?.tone ?? pitchTone);
    setPurpose(nextPurpose);
    setPitchTone(nextTone);
    setDraftError('');

    const comboKey = getDraftComboKey(nextPurpose, nextTone);
    if (!savedDraftKeys.includes(comboKey)) {
      setActiveConfig(null);
      setSubject('');
      setBodyText('');
      setAttachedCvLink(null);
      setIsMaskedPdf(false);
      setShowAttachLinkMenu(false);
      setAiUsed(false);
      setIsCached(false);
      setIsDirty(false);
      setSaveStatusText('');
      return;
    }

    setIsLoadingSaved(true);
    try {
      const probe = await loadDraft(nextPurpose, nextTone, { cacheOnly: true });
      if (probe && !probe.hasDraft) {
        setActiveConfig(null);
        setSubject('');
        setBodyText('');
        setAttachedCvLink(null);
        setIsMaskedPdf(false);
      }
    } finally {
      setIsLoadingSaved(false);
    }
  };

  const handleTypeSelect = (nextPurpose: PitchPurposeOption) => {
    if (nextPurpose === purpose) return;
    void switchSelection(nextPurpose, pitchTone);
  };

  const handleToneSelect = (nextTone: PitchToneOption) => {
    if (nextTone === pitchTone) return;
    void switchSelection(purpose, nextTone);
  };

  const handleCopy = async (target: 'subject' | 'body') => {
    const textToCopy = target === 'subject' ? subject : bodyText;
    if (!textToCopy.trim()) return;
    void persistEditsIfDirty();
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      setDraftError('Clipboard access blocked. Select and copy text manually.');
    }
  };

  const handleDownloadProfilePdf = async () => {
    if (!candidate) return;
    const fileName = await downloadCandidateResumePdf(candidate, formattedRate, brand, {
      masked: isMaskedPdf,
    });
    showToast?.(
      isMaskedPdf ? 'Masked PDF Downloaded' : 'Profile PDF Downloaded',
      `Saved ${fileName} so you can attach it to your email.`,
      'download'
    );
  };

  const handleDownloadOriginalCv = async () => {
    if (!candidate?.id || !hasStoredOriginalCv || isDownloadingCv) return;
    setIsDownloadingCv(true);
    try {
      const fileName = await downloadOriginalCandidateCv(
        candidate.id,
        candidate.resumeName || `${candidateName.replace(/\s+/g, '_')}_CV.pdf`
      );
      showToast?.(
        'Original CV Downloaded',
        `Downloaded ${fileName} for email attachment.`,
        'download'
      );
    } catch (err: any) {
      setDraftError(err?.response?.data?.message || err?.message || 'Failed to download original CV.');
    } finally {
      setIsDownloadingCv(false);
    }
  };

  const handleAttachOrCopyCvLink = async (
    docType: PitchSharedDocType,
    mode: 'attach' | 'copy' = 'attach'
  ) => {
    if (!submissionId || attachingDocType) return;
    if (docType === 'original' && !hasStoredOriginalCv) return;
    setAttachingDocType(docType);
    setDraftError('');
    try {
      const res = await apiClient.post(`/submissions/${submissionId}/cv-share-link`, {
        docType,
      });
      const sharePath = String(res.data?.data?.sharePath || '');
      if (!sharePath) {
        throw new Error('Could not generate document share link.');
      }
      const shareUrl = `${window.location.origin}${sharePath}`;
      const label = DOC_TYPE_LABELS[docType];

      if (mode === 'copy') {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedTarget('link');
        setTimeout(() => setCopiedTarget(null), 2000);
        showToast?.(`${label} Link Copied`, `Copied shareable ${label} link to clipboard.`, 'copy');
      } else {
        const nextBody = upsertCvLinkInBody(bodyText, label, shareUrl);
        setBodyText(nextBody);
        setAttachedCvLink({ docType, label, url: shareUrl });
        setIsMaskedPdf(docType === 'masked_profile');
        setIsDirty(true);
        setShowAttachLinkMenu(false);

        const targetPurpose = activeConfig?.purpose ?? purpose;
        const targetTone = activeConfig?.tone ?? pitchTone;
        setIsSaving(true);
        try {
          await apiClient.put(`/submissions/${submissionId}/pitch-draft`, {
            purpose: targetPurpose,
            pitchTone: targetTone,
            subject,
            bodyText: nextBody,
          });
          setIsDirty(false);
          setIsCached(true);
          setSaveStatusText('Saved');
          setTimeout(() => setSaveStatusText(''), 2000);
        } finally {
          setIsSaving(false);
        }

        showToast?.(
          `${label} Link Attached`,
          `Inserted shareable ${label} link into your email draft.`,
          'success'
        );
      }
    } catch (err: any) {
      setDraftError(
        err?.response?.data?.message || err?.message || 'Could not generate document link.'
      );
    } finally {
      setAttachingDocType(null);
    }
  };

  const handleRemoveAttachedCvLink = async () => {
    if (!attachedCvLink) return;
    const nextBody = stripCvLinkFromBody(bodyText);
    setBodyText(nextBody);
    setAttachedCvLink(null);
    setIsMaskedPdf(false);
    setIsDirty(true);
    if (submissionId && (subject.trim() || nextBody.trim())) {
      setIsSaving(true);
      try {
        await apiClient.put(`/submissions/${submissionId}/pitch-draft`, {
          purpose: activeConfig?.purpose ?? purpose,
          pitchTone: activeConfig?.tone ?? pitchTone,
          subject,
          bodyText: nextBody,
        });
        setIsDirty(false);
        setSaveStatusText('Saved');
        setTimeout(() => setSaveStatusText(''), 2000);
      } catch {
        // Keep editable dirty state if auto-save fails
      } finally {
        setIsSaving(false);
      }
    }
  };

  const isProfileLinkSelected =
    attachedCvLink?.docType === 'profile' || attachedCvLink?.docType === 'masked_profile';

  const handleToggleMaskedProfilePdf = (checked: boolean) => {
    setIsMaskedPdf(checked);
    if (isProfileLinkSelected) {
      void handleAttachOrCopyCvLink(checked ? 'masked_profile' : 'profile', 'attach');
    }
  };

  const mailtoHref = `mailto:${encodeURIComponent(recipientEmail)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(bodyText)}`;

  const previewSubject =
    purpose === 'interview_followup'
      ? `Follow-Up: ${candidateName} — ${requirementTitle} (${requirementCode})`
      : `Candidate Profile: ${candidateName} for ${requirementTitle} (${requirementCode})`;

  return (
    <AnimatedDrawer
      isOpen={isOpen}
      onBackdropClick={handleClose}
      zIndexClass="z-50"
      backdropClassName="bg-[#0e100f]/45 backdrop-blur-[2px] flex justify-end"
      panelClassName="bg-[#fafaf8] h-full w-full max-w-xl border-l border-[#e8e7e2] popover-shadow overflow-hidden flex flex-col"
      ariaLabel={`Prepare Email Draft for ${candidateName}`}
    >
      {/* Header */}
      <div className="flex-shrink-0 px-6 py-4 border-b border-[#eeede7] bg-white flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="text-sm font-bold text-[#0e100f] truncate">
              Prepare Email Draft &mdash; {candidateName}
            </h3>
            {hasActiveDraft && !controlsDisabled && aiUsed && aiCapabilities.enabled && (
              <AiBadge label="SquadAI Draft" size="xs" />
            )}
            {hasActiveDraft && !controlsDisabled && isCached && (
              <span
                title="Loaded from saved draft (no extra AI tokens used)"
                className="inline-flex items-center gap-1.5 text-[11px] font-medium bg-[#eef7f5] text-[#0f5c56] border border-[#cde6df] px-2 py-0.5 rounded-full leading-none"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-[#0f5c56] shrink-0" />
                <span>Saved Draft</span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-[#7c817f] truncate mt-1 flex items-center gap-1.5 flex-wrap">
            <span className="px-2 py-0.5 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] font-mono font-semibold text-[#0e100f] text-[10px]">
              {requirementCode}
            </span>
            <span className="truncate">{requirementTitle}</span>
            {companyName && (
              <>
                <span className="text-[#d5d4ce]">&bull;</span>
                <span className="font-medium text-[#555958] truncate">{companyName}</span>
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Close email draft drawer"
          className="w-8 h-8 inline-flex items-center justify-center text-[#7c817f] hover:text-[#0e100f] rounded-full hover:bg-[#f5f4f0] transition-colors cursor-pointer shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Type & Tone Toolbar */}
      <div className="flex-shrink-0 px-6 py-3.5 border-b border-[#e8e7e2] bg-[#f5f4f0] flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-2 min-w-0 flex-1">
          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7c817f] w-9 shrink-0">
              Type
            </span>
            <div className="inline-flex items-center p-0.5 rounded-full bg-white border border-[#e8e7e2]">
              {PURPOSE_OPTIONS.map((item) => {
                const isSelected = purpose === item.id;
                const isSavedCombo = savedDraftKeys.includes(
                  getDraftComboKey(item.id, pitchTone)
                );
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={controlsDisabled}
                    onClick={() => handleTypeSelect(item.id)}
                    className={`px-3 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 ${
                      isSelected
                        ? 'bg-[#0e100f] text-white'
                        : 'text-[#7c817f] hover:text-[#0e100f]'
                    }`}
                  >
                    <span>{item.label}</span>
                    {!isSelected && isSavedCombo && (
                      <Check
                        aria-label="Saved draft ready"
                        className="w-2.5 h-2.5 text-[#0f5c56] shrink-0"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7c817f] w-9 shrink-0">
              Tone
            </span>
            <div className="flex items-center gap-2.5 flex-wrap">
              <div className="inline-flex items-center p-0.5 rounded-full bg-white border border-[#e8e7e2]">
                {TONE_OPTIONS.map((t) => {
                  const isSelected = pitchTone === t.id;
                  const isSavedCombo = savedDraftKeys.includes(getDraftComboKey(purpose, t.id));
                  return (
                    <button
                      key={t.id}
                      type="button"
                      disabled={controlsDisabled}
                      onClick={() => handleToneSelect(t.id)}
                      className={`px-3 py-1 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 transition-all cursor-pointer disabled:opacity-60 ${
                        isSelected
                          ? 'bg-[#eef7f5] text-[#0f5c56]'
                          : 'text-[#7c817f] hover:text-[#0e100f]'
                      }`}
                    >
                      <span>{t.label}</span>
                      {!isSelected && isSavedCombo && (
                        <Check
                          aria-label="Saved draft ready"
                          className="w-2.5 h-2.5 text-[#0f5c56] shrink-0"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
              <span className="hidden sm:inline text-[11px] text-[#7c817f]">
                {activeToneMeta.hint}
              </span>
            </div>
          </div>
        </div>

        {hasActiveDraft && (
          <div className="flex-shrink-0 flex items-center">
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={() => void loadDraft(purpose, pitchTone, { forceRegenerate: true })}
              title="Generate a fresh variation for this Type and Tone"
              className="h-8 px-3.5 rounded-full border border-[#e8e7e2] bg-white hover:bg-[#fafaf8] text-[#0e100f] text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRegenerating ? 'animate-spin' : ''}`} />
              <span>{isRegenerating ? 'Regenerating...' : 'Regenerate'}</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Content Workspace — Guided 2-Step Flow */}
      <div className="flex-1 min-h-0 overflow-y-auto custom-scrollbar bg-[#fafaf8] p-5 sm:p-6 space-y-4 text-xs">
        {draftError && (
          <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-medium">
            {draftError}
          </div>
        )}

        <AnimatePresence mode="wait">
          {isInitializing || isLoadingSaved ? (
            <motion.div
              key="pitch-loading"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.14 }}
              className="bg-white rounded-2xl border border-[#e8e7e2] py-14 flex flex-col items-center justify-center gap-2.5 text-xs font-medium text-[#7c817f]"
            >
              <Loader2 className="w-5 h-5 animate-spin text-[#0f5c56]" />
              <span>{isInitializing ? 'Checking saved drafts...' : 'Loading saved draft...'}</span>
            </motion.div>
          ) : !hasActiveDraft ? (
            <motion.div
              key="pitch-configure"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: APPLE_EASE }}
              className="space-y-4"
            >
              {/* Step 1: Clean Configure Card (Single Footer CTA — Zero Duplicate Buttons) */}
              <div className="bg-white rounded-2xl border border-[#e8e7e2] p-5 space-y-4 shadow-xs">
                <div className="space-y-1.5">
                  <label
                    htmlFor="pitch-preview-recipient"
                    className="block text-[11px] font-semibold text-[#0e100f]"
                  >
                    Recipient
                  </label>
                  <input
                    id="pitch-preview-recipient"
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder={
                      companyName
                        ? `${companyName} hiring manager email (optional)`
                        : 'Hiring manager email (optional)'
                    }
                    disabled={controlsDisabled}
                    className="w-full h-9 px-3 rounded-xl border border-[#e8e7e2] bg-white text-xs font-medium text-[#0e100f] placeholder:text-[#a8aba9] focus:outline-none focus:border-[#0f5c56] focus:ring-2 focus:ring-[#0f5c56]/10 transition-all disabled:opacity-60"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-[#0e100f]">
                    Preview Subject
                  </span>
                  <div className="h-9 px-3 rounded-xl border border-[#e8e7e2] bg-[#fafaf8] flex items-center text-xs text-[#7c817f] truncate">
                    <span className="truncate">{previewSubject}</span>
                  </div>
                </div>

                {savedCombos.length > 0 && (
                  <div className="pt-3 border-t border-[#eeede7] flex flex-wrap items-center gap-1.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7c817f] mr-1">
                      Saved Drafts
                    </span>
                    {savedCombos.map(({ key, parsed }) => (
                      <button
                        key={key}
                        type="button"
                        disabled={controlsDisabled}
                        onClick={() => void switchSelection(parsed.purpose, parsed.tone)}
                        className="px-2.5 py-1 rounded-full bg-[#fafaf8] hover:bg-[#eef7f5] border border-[#e8e7e2] hover:border-[#0f5c56]/30 text-[11px] font-medium text-[#555958] hover:text-[#0f5c56] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Check className="w-3 h-3 text-[#0f5c56]" />
                        <span>
                          {getPurposeLabel(parsed.purpose)} &middot; {getToneOption(parsed.tone).label}
                        </span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="pt-3 border-t border-[#eeede7] flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#7c817f] inline-flex items-center gap-1.5">
                    <span>
                      Step 1 of 2 &middot; Generate {getPurposeLabel(purpose).toLowerCase()} first
                    </span>
                    {rateMasked && (
                      <span className="inline-flex items-center gap-1 text-[#0f5c56] font-medium">
                        <ShieldCheck className="w-3 h-3" />
                        <span>Rate-safe</span>
                      </span>
                    )}
                  </span>
                  {candidate && (
                    <span className="text-[#0f5c56] font-medium">
                      CV &amp; PDF downloads ready in Step 2
                    </span>
                  )}
                </div>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key={`pitch-editor-${activeConfig?.purpose}-${activeConfig?.tone}`}
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: APPLE_EASE }}
              className="space-y-4"
            >
              {/* Step 2: Unified Email Composer Sheet */}
              <div className="bg-white rounded-2xl border border-[#e8e7e2] overflow-hidden shadow-xs focus-within:border-[#0f5c56] focus-within:ring-2 focus-within:ring-[#0f5c56]/10 transition-all">
                {/* Recipient Row */}
                <div className="px-4 py-2.5 border-b border-[#eeede7] bg-[#fafaf8] flex items-center gap-2.5">
                  <label
                    htmlFor="pitch-recipient-input"
                    className="text-[11px] font-semibold text-[#7c817f] w-12 shrink-0"
                  >
                    To
                  </label>
                  <input
                    id="pitch-recipient-input"
                    type="email"
                    value={recipientEmail}
                    onChange={(e) => setRecipientEmail(e.target.value)}
                    placeholder="Hiring manager email (optional — filled in mail app)"
                    disabled={isLoading}
                    className="flex-1 min-w-0 bg-transparent text-xs font-medium text-[#0e100f] placeholder:text-[#a8aba9] focus:outline-none disabled:opacity-60"
                  />
                </div>

                {/* Subject Row */}
                <div className="px-4 py-2.5 border-b border-[#eeede7] flex items-center gap-2.5">
                  <label
                    htmlFor="pitch-subject-input"
                    className="text-[11px] font-semibold text-[#7c817f] w-12 shrink-0"
                  >
                    Subject
                  </label>
                  <input
                    id="pitch-subject-input"
                    type="text"
                    value={subject}
                    onChange={(e) => {
                      setSubject(e.target.value);
                      setIsDirty(true);
                      setSaveStatusText('');
                    }}
                    onBlur={() => void persistEditsIfDirty()}
                    disabled={isLoading}
                    className="flex-1 min-w-0 bg-transparent text-xs font-semibold text-[#0e100f] focus:outline-none disabled:opacity-60"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy('subject')}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0f5c56] hover:text-[#0b4742] cursor-pointer shrink-0 px-2 py-0.5 rounded-full hover:bg-[#eef7f5] transition-colors whitespace-nowrap"
                  >
                    {copiedTarget === 'subject' ? (
                      <>
                        <Check className="w-3 h-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Subject</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Body Status Sub-header */}
                <div className="px-4 py-1.5 border-b border-[#eeede7] bg-[#fafaf8] flex items-center justify-between gap-2 min-h-[30px]">
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-[#7c817f]">
                      Message
                    </span>
                    {isSaving && (
                      <span className="text-[11px] font-medium text-[#7c817f] inline-flex items-center gap-1">
                        <Loader2 className="w-2.5 h-2.5 animate-spin" />
                        <span>Saving...</span>
                      </span>
                    )}
                    {!isSaving && saveStatusText === 'Saved' && (
                      <span className="text-[11px] font-medium text-[#0f5c56] inline-flex items-center gap-1">
                        <Check className="w-2.5 h-2.5" />
                        <span>Edits saved</span>
                      </span>
                    )}
                    {!isSaving && isDirty && (
                      <button
                        type="button"
                        onClick={() => void persistEditsIfDirty()}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#0f5c56] bg-[#eef7f5] hover:bg-[#dff1ec] border border-[#cde6df] px-2.5 py-0.5 rounded-full transition-colors cursor-pointer"
                      >
                        <Save className="w-2.5 h-2.5" />
                        <span>Save Edits</span>
                      </button>
                    )}
                  </div>
                  {rateMasked && (
                    <span className="text-[11px] font-medium text-[#7c817f] inline-flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3 text-[#0f5c56]" />
                      <span>Rate-safe copy</span>
                    </span>
                  )}
                </div>

                {/* Message Textarea */}
                <div className="relative">
                  <textarea
                    rows={12}
                    aria-label="Email Body"
                    value={bodyText}
                    onChange={(e) => {
                      const next = e.target.value;
                      const nextAttached = detectAttachedCvLinkFromBody(next);
                      setBodyText(next);
                      setAttachedCvLink(nextAttached);
                      setIsMaskedPdf(nextAttached?.docType === 'masked_profile');
                      setIsDirty(true);
                      setSaveStatusText('');
                    }}
                    onBlur={() => void persistEditsIfDirty()}
                    disabled={isLoading}
                    className="w-full min-h-[240px] p-4 bg-white text-sm text-[#555958] leading-relaxed focus:outline-none disabled:opacity-60 resize-y"
                  />
                  {isLoading && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-[1px] flex items-center justify-center gap-2 text-xs font-semibold text-[#0f5c56]">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {isRegenerating
                          ? 'Regenerating fresh email draft...'
                          : 'Generating tailored email draft...'}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              {/* Attachment Strip: Shareable CV Link Picker + Direct Downloads (Step 2 Only) */}
              {candidate && (
                <div className="space-y-2">
                  <div className="bg-white rounded-xl border border-[#e8e7e2] px-4 py-2.5 flex items-center justify-between gap-2.5 flex-wrap">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      {/* Attach CV Link Selector (Masked PDF | Profile PDF | Actual Resume) */}
                      <div className="relative">
                        <button
                          type="button"
                          disabled={controlsDisabled || Boolean(attachingDocType)}
                          onClick={() => setShowAttachLinkMenu((prev) => !prev)}
                          className="h-8 px-3.5 rounded-full bg-[#eef7f5] hover:bg-[#dff1ec] border border-[#cde6df] text-[#0f5c56] text-[11px] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-60"
                        >
                          {attachingDocType ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#0f5c56]" />
                          ) : (
                            <Link2 className="w-3.5 h-3.5 text-[#0f5c56]" />
                          )}
                          <span>Attach CV Link</span>
                          <ChevronDown
                            className={`w-3.5 h-3.5 opacity-80 transition-transform ${
                              showAttachLinkMenu ? 'rotate-180' : ''
                            }`}
                          />
                        </button>

                        <AnimatePresence>
                          {showAttachLinkMenu && (
                            <>
                              <div
                                className="fixed inset-0 z-40"
                                onClick={() => setShowAttachLinkMenu(false)}
                              />
                              <AnimatedPopover className="absolute left-0 bottom-full mb-2 w-80 max-w-[calc(100vw-3rem)] bg-white border border-[#e8e7e2] rounded-2xl popover-shadow p-1.5 z-50 space-y-1">
                                <div className="px-2.5 pt-1 pb-1 text-[10px] font-semibold uppercase tracking-wider text-[#7c817f]">
                                  Choose Document Link to Attach
                                </div>

                                {(
                                  [
                                    {
                                      id: 'masked_profile' as PitchSharedDocType,
                                      title: 'Masked Profile PDF',
                                      subtitle: 'Hides personal email, phone & vendor info',
                                      badge: 'Blind-safe',
                                      icon: ShieldCheck,
                                      disabled: false,
                                    },
                                    {
                                      id: 'profile' as PitchSharedDocType,
                                      title: 'Profile PDF',
                                      subtitle: 'Clean agency-branded summary PDF',
                                      icon: FileText,
                                      disabled: false,
                                    },
                                    {
                                      id: 'original' as PitchSharedDocType,
                                      title: 'Actual Resume',
                                      subtitle: hasStoredOriginalCv
                                        ? candidate.resumeName || `Original ${candidate.resumeFormat || 'CV'} file`
                                        : 'No uploaded resume file found',
                                      icon: Download,
                                      disabled: !hasStoredOriginalCv,
                                    },
                                  ] as const
                                ).map((opt) => {
                                  const Icon = opt.icon;
                                  const isSelected = attachedCvLink?.docType === opt.id;
                                  return (
                                    <div
                                      key={opt.id}
                                      className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                                        opt.disabled
                                          ? 'opacity-50 cursor-not-allowed bg-[#fafaf8]'
                                          : isSelected
                                            ? 'bg-[#eef7f5]/80 border border-[#cde6df]'
                                            : 'hover:bg-[#fafaf8] border border-transparent'
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        disabled={opt.disabled || Boolean(attachingDocType)}
                                        onClick={() => void handleAttachOrCopyCvLink(opt.id, 'attach')}
                                        className="flex-1 min-w-0 flex items-start gap-2.5 text-left cursor-pointer disabled:cursor-not-allowed"
                                      >
                                        <span className="w-7 h-7 rounded-lg bg-[#f5f4f0] border border-[#e8e7e2] flex items-center justify-center shrink-0 mt-0.5 text-[#0f5c56]">
                                          <Icon className="w-3.5 h-3.5" />
                                        </span>
                                        <span className="min-w-0">
                                          <span className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-xs font-semibold text-[#0e100f]">
                                              {opt.title}
                                            </span>
                                            {'badge' in opt && opt.badge && (
                                              <span className="px-1.5 py-0.5 rounded-full text-[9px] font-semibold bg-[#eef7f5] text-[#0f5c56] border border-[#cde6df] leading-none">
                                                {opt.badge}
                                              </span>
                                            )}
                                            {isSelected && (
                                              <Check className="w-3 h-3 text-[#0f5c56]" />
                                            )}
                                          </span>
                                          <span className="block text-[11px] text-[#7c817f] truncate mt-0.5">
                                            {opt.subtitle}
                                          </span>
                                        </span>
                                      </button>

                                      {!opt.disabled && (
                                        <button
                                          type="button"
                                          title={`Copy ${opt.title} link`}
                                          disabled={Boolean(attachingDocType)}
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            void handleAttachOrCopyCvLink(opt.id, 'copy');
                                          }}
                                          className="p-1.5 rounded-lg text-[#555958] hover:text-[#0f5c56] hover:bg-white border border-transparent hover:border-[#e8e7e2] cursor-pointer shrink-0 transition-colors"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  );
                                })}
                              </AnimatedPopover>
                            </>
                          )}
                        </AnimatePresence>
                      </div>

                      {isProfileLinkSelected && (
                        <MaskedPdfToggle
                          checked={attachedCvLink?.docType === 'masked_profile'}
                          onChange={handleToggleMaskedProfilePdf}
                          popoverPlacement="top"
                          popoverAlign="left"
                        />
                      )}
                    </div>

                    <div className="flex items-center gap-3 ml-auto shrink-0">
                      <button
                        type="button"
                        onClick={handleDownloadProfilePdf}
                        title={
                          isMaskedPdf
                            ? 'Download Masked Profile PDF'
                            : 'Download Profile PDF'
                        }
                        className="text-[11px] font-medium text-[#555958] hover:text-[#0f5c56] underline underline-offset-2 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors"
                      >
                        <FileText className="w-3 h-3 shrink-0" />
                        <span>Profile PDF</span>
                      </button>

                      {hasStoredOriginalCv && (
                        <button
                          type="button"
                          disabled={isDownloadingCv}
                          onClick={handleDownloadOriginalCv}
                          title="Download Original CV"
                          className="text-[11px] font-medium text-[#0f5c56] hover:text-[#0b4641] underline underline-offset-2 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-60"
                        >
                          {isDownloadingCv ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <Download className="w-3 h-3 shrink-0" />
                          )}
                          <span>Original CV</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {attachedCvLink ? (
                    <div className="px-3.5 py-2 rounded-xl bg-[#eef7f5]/70 border border-[#cde6df] flex items-center justify-between gap-2 text-[11px]">
                      <span className="inline-flex items-center gap-1.5 text-[#0f5c56] font-semibold min-w-0 truncate">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">
                          Attached link: {attachedCvLink.label}
                        </span>
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard.writeText(attachedCvLink.url).then(() => {
                              setCopiedTarget('link');
                              setTimeout(() => setCopiedTarget(null), 2000);
                            });
                          }}
                          className="inline-flex items-center gap-1 font-semibold text-[#0f5c56] hover:underline cursor-pointer"
                        >
                          {copiedTarget === 'link' ? (
                            <>
                              <Check className="w-3 h-3" />
                              <span>Copied Link</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3 h-3" />
                              <span>Copy Link</span>
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveAttachedCvLink()}
                          className="text-[#555958] hover:text-rose-600 font-semibold cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#7c817f] px-1">
                      Use <strong className="font-semibold text-[#555958]">Attach CV Link</strong> to insert a shareable link into your email — or download Profile PDF / Original CV on the right.
                    </p>
                  )}
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Sticky Footer Actions */}
      <div className="flex-shrink-0 px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-between gap-2 flex-wrap text-xs">
        <button
          type="button"
          onClick={handleClose}
          className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
        >
          Close
        </button>

        {hasActiveDraft ? (
          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={controlsDisabled || !bodyText.trim()}
              onClick={() => void handleCopy('body')}
              className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-50"
            >
              {copiedTarget === 'body' ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#0f5c56]" />
                  <span className="text-[#0f5c56]">Copied Text</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span>Copy Text</span>
                </>
              )}
            </button>

            <a
              href={mailtoHref}
              onClick={(e) => {
                if (controlsDisabled || !subject.trim()) {
                  e.preventDefault();
                  return;
                }
                void persistEditsIfDirty();
              }}
              className={`h-9 px-5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                controlsDisabled ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open in Email</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </a>
          </div>
        ) : (
          <button
            type="button"
            disabled={controlsDisabled}
            onClick={() => void loadDraft(purpose, pitchTone)}
            className="h-9 px-5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors disabled:opacity-60"
          >
            {isLoading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <AiIcon className="w-3.5 h-3.5" />
            )}
            <span>{isLoading ? 'Generating Draft...' : 'Generate Draft'}</span>
            {!isLoading && <ArrowRight className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>
    </AnimatedDrawer>
  );
};
