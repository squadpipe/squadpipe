import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Loader2,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { AiIcon } from '../../components/shared/AiBrand';
import {
  CapabilitySummary,
  Requirement,
  RequirementSubmission,
  SubmissionNote,
  Vendor,
} from '../../types';
import {
  buildRequirementStageOptions,
  getStageDotClass,
  getStageIndex,
} from '../../utils/stageStyles';
import { formatDateTimeBadge } from '../../utils/entityMappers';
import { useMasterTaxonomies } from '../../components/shared/DynamicCustomFieldsSection';
import { SkillTagInput } from '../../components/shared/SkillTagInput';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { ActionButton } from '../../components/shared/ActionButton';
import { DateTimePicker } from '../../components/shared/DateTimePicker';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { RoleSummaryField } from '../../components/shared/RichTextEditor';
import { buildClientSafeSummaryHtml } from '../../utils/richText';
import { AnimatedModal, ModalHeader } from '../../components/shared/MotionPrimitives';

const QUICK_REJECTION_REASONS = [
  'Rate Mismatch',
  'Skills Gap',
  'Role Filled',
  'Client Selected Other',
  'Candidate Withdrew',
];

export interface CapabilityBadgeStyle {
  label: string;
  badgeClass: string;
  barClass: string;
  scoreTextClass: string;
}

/**
 * Returns whether a submission already has an evaluated fit score (treating non-AI 0%
 * placeholders as unchecked when AI evaluation is enabled).
 */
export function hasEvaluatedFitScore(
  score?: number | null,
  summary?: CapabilitySummary | null,
  aiEnabled = false
): boolean {
  if (typeof score !== 'number') return false;
  if (score === 0 && !summary?.evaluatedWithAi && aiEnabled) return false;
  return true;
}

/**
 * Resolve color tokens and label for a submission's capability fit score.
 */
export function getCapabilityBadgeStyle(
  score: number,
  summary?: CapabilitySummary | null
): CapabilityBadgeStyle {
  const rec = String(summary?.recommendation || '').toUpperCase();
  const explicitLabel = summary?.recommendationLabel;
  if (rec === 'STRONG_FIT' || (!rec && score >= 80)) {
    return {
      label: explicitLabel || 'Strong Fit',
      badgeClass: 'bg-white text-slate-700 border-slate-200/90 hover:bg-slate-50',
      barClass: 'bg-emerald-500',
      scoreTextClass: 'text-emerald-700',
    };
  }
  if (rec === 'GOOD_FIT' || (!rec && score >= 65)) {
    return {
      label: explicitLabel || 'Good Fit',
      badgeClass: 'bg-white text-[#0e100f] border-[#e8e7e2] hover:bg-[#f5f4f0]',
      barClass: 'bg-[#0f5c56]',
      scoreTextClass: 'text-[#0f5c56]',
    };
  }
  if (rec === 'PARTIAL_FIT' || (!rec && score >= 45)) {
    return {
      label: explicitLabel || 'Partial Fit',
      badgeClass: 'bg-white text-slate-700 border-slate-200/90 hover:bg-slate-50',
      barClass: 'bg-amber-500',
      scoreTextClass: 'text-amber-700',
    };
  }
  return {
    label: explicitLabel || 'Low Fit',
    badgeClass: 'bg-white text-slate-700 border-slate-200/90 hover:bg-slate-50',
    barClass: 'bg-slate-400',
    scoreTextClass: 'text-slate-700',
  };
}

function formatSubmissionPersonName(rawName?: string | null): {
  displayName: string;
  initials: string;
} {
  const displayName =
    String(rawName || '')
      .replace(/_+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim() || 'Applicant';
  const initials =
    displayName
      .split(' ')
      .filter(Boolean)
      .map((part) => part[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || 'A';
  return { displayName, initials };
}

type MasterTaxonomies = ReturnType<typeof useMasterTaxonomies>;

interface RequirementNotesModalProps {
  isOpen?: boolean;
  requirement: Requirement;
  liveEditingSub: RequirementSubmission | null;
  mode: 'notes' | 'interview' | 'closed';
  taxonomies: MasterTaxonomies;
  editingNoteId: string | null;
  confirmDeleteNoteId: string | null;
  busyNoteId: string | null;
  draftInterviewDate: string;
  draftNotesText: string;
  isSavingNotes: boolean;
  notesTextareaRef: React.RefObject<HTMLTextAreaElement>;
  onChangeInterviewDate: (val: string) => void;
  onChangeNotesText: (val: string) => void;
  onSelectEditNote: (note: SubmissionNote) => void;
  onSwitchToNewNote: () => void;
  onConfirmDeleteChange: (noteId: string | null) => void;
  onDeleteNote: (sub: RequirementSubmission, noteId: string) => void;
  onSubmit: () => void;
  onClose: () => void;
}

/**
 * Modal for managing recruiter call notes, interview schedules, and rejection feedback
 * on an individual requirement submission.
 */
export const RequirementNotesModal: React.FC<RequirementNotesModalProps> = ({
  isOpen,
  requirement,
  liveEditingSub,
  mode,
  taxonomies,
  editingNoteId,
  confirmDeleteNoteId,
  busyNoteId,
  draftInterviewDate,
  draftNotesText,
  isSavingNotes,
  notesTextareaRef,
  onChangeInterviewDate,
  onChangeNotesText,
  onSelectEditNote,
  onSwitchToNewNote,
  onConfirmDeleteChange,
  onDeleteNote,
  onSubmit,
  onClose,
}) => {
  const modalOpen = isOpen ?? Boolean(liveEditingSub);
  const sub = liveEditingSub;
  const liveNotes = sub?.notes || [];
  const isInterviewMode = mode === 'interview';
  const isClosedMode = mode === 'closed';
  const isNotesMode = mode === 'notes';
  const isClosedModalStage = (sub?.stage || '').trim().toLowerCase() === 'closed';
  const modalStageIdx = sub ? getStageIndex(sub.stage, taxonomies.stages) : 0;
  const { displayName, initials: modalInitials } = formatSubmissionPersonName(sub?.fullName);
  const prevDate = sub?.interviewDateTime || sub?.interviewDate || '';
  const dateChanged = isInterviewMode && draftInterviewDate !== prevDate;
  const hasNoteText = Boolean(draftNotesText.trim());
  const submitDisabled =
    isSavingNotes || (isInterviewMode ? !hasNoteText && !dateChanged : !hasNoteText);
  const submitLabel = isClosedMode
    ? 'Save Feedback'
    : isInterviewMode
      ? hasNoteText && dateChanged
        ? 'Save Schedule & Note'
        : hasNoteText
          ? 'Save Note'
          : 'Save Schedule'
      : editingNoteId
        ? 'Update Note'
        : 'Add Note';

  return (
    <AnimatedModal
      isOpen={Boolean(modalOpen && sub)}
      onBackdropClick={() => !isSavingNotes && onClose()}
      zIndexClass="z-50"
      panelClassName={`w-full ${isNotesMode ? 'max-w-xl' : 'max-w-lg'
        } bg-white rounded-2xl border border-[#e8e7e2] popover-shadow overflow-visible flex flex-col`}
      ariaLabel={`Notes and schedule for ${displayName}`}
    >
      {sub && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSubmit();
          }}
          className="flex flex-col"
        >
          <div className="px-6 py-4 bg-white border-b border-[#eeede7] rounded-t-2xl flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] flex items-center justify-center font-semibold text-xs flex-shrink-0">
                {modalInitials}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-bold text-[#0e100f] truncate">{displayName}</h4>
                  <StatusBadge
                    stage={sub.stage}
                    dotClass={getStageDotClass(sub.stage, modalStageIdx)}
                    size="xs"
                  />
                </div>
                <p className="text-[11px] text-[#7c817f] truncate mt-0.5">
                  {requirement.code} &bull; {requirement.opportunityTitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isSavingNotes}
              onClick={onClose}
              className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] transition-colors cursor-pointer"
              aria-label="Close notes dialog"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-5 space-y-4 overflow-visible bg-[#fafaf8]">
            {isInterviewMode && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1.5">
                  Interview Date &amp; Time
                </label>
                <DateTimePicker
                  value={draftInterviewDate}
                  onChange={onChangeInterviewDate}
                  placeholder="Select interview date & time..."
                  ariaLabel={`Interview date for ${displayName}`}
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5 flex-wrap">
                <label className="text-[11px] font-semibold text-slate-700 flex items-center gap-1.5">
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${isClosedMode || isClosedModalStage ? 'bg-rose-500' : 'bg-[#0f5c56]'
                      }`}
                  />
                  <span>
                    {isClosedMode
                      ? 'Add Rejection Feedback'
                      : isInterviewMode
                        ? 'Interview Note (Optional)'
                        : editingNoteId
                          ? 'Edit Note'
                          : 'Add Note'}
                  </span>
                </label>
                {isNotesMode && editingNoteId && (
                  <button
                    type="button"
                    onClick={onSwitchToNewNote}
                    className="text-[11px] font-semibold text-brand-600 hover:text-brand-700 hover:underline cursor-pointer"
                  >
                    + New Note Instead
                  </button>
                )}
              </div>

              {isClosedMode && (
                <div className="flex items-center gap-1.5 flex-wrap mb-2">
                  {QUICK_REJECTION_REASONS.map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => {
                        const clean = draftNotesText.trim();
                        if (!clean) {
                          onChangeNotesText(reason);
                        } else if (!clean.toLowerCase().includes(reason.toLowerCase())) {
                          onChangeNotesText(`${clean}\n${reason}`);
                        }
                      }}
                      className="px-2 py-0.5 rounded-md bg-rose-50/70 hover:bg-rose-100/80 border border-rose-200/80 text-[11px] font-medium text-rose-700 transition-colors cursor-pointer"
                    >
                      + {reason}
                    </button>
                  ))}
                </div>
              )}

              <textarea
                ref={notesTextareaRef}
                rows={3}
                autoFocus={!isInterviewMode}
                aria-label={`Call notes and feedback for ${displayName}`}
                value={draftNotesText}
                onChange={(e) => onChangeNotesText(e.target.value)}
                placeholder={
                  isClosedMode
                    ? 'Why did the client reject or close out this applicant? (e.g. Budget ceiling, needed hands-on GCP)'
                    : isInterviewMode
                      ? 'Optional interview round notes, panel details, or prep instructions...'
                      : 'Log recruiter call summary, Round 1/2 debrief, or client feedback...'
                }
                className="w-full px-3 py-2.5 text-xs border border-slate-200 rounded-lg bg-slate-50/40 focus:bg-white text-slate-800 placeholder:text-slate-400 focus:outline-none focus:border-brand-600 focus:ring-2 focus:ring-brand-500/10 transition-colors"
              />
            </div>

            {isNotesMode && (
              <div className="space-y-2 pt-1 border-t border-slate-100">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <span>All Notes ({liveNotes.length})</span>
                </div>
                {liveNotes.length === 0 ? (
                  <div className="py-4 text-center text-[11px] text-slate-400 bg-slate-50/60 rounded-lg border border-dashed border-slate-200">
                    No notes added for {displayName} yet.
                  </div>
                ) : (
                  <div className="max-h-52 overflow-y-auto space-y-2 pr-0.5">
                    {liveNotes.map((note) => {
                      const noteTime = formatDateTimeBadge(note.updatedAt || note.createdAt);
                      const isBeingEdited = editingNoteId === note.id;
                      const isNoteClosed =
                        (note.stage || '').trim().toLowerCase() === 'closed' || isClosedModalStage;
                      return (
                        <div
                          key={note.id}
                          className={`rounded-xl border px-3.5 py-2.5 text-xs transition-colors ${isBeingEdited
                            ? 'border-brand-400 bg-brand-50/40'
                            : 'border-slate-200 bg-slate-50/70'
                            }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5 text-[11px] text-slate-400 flex-wrap min-w-0">
                              <span className="font-semibold text-slate-700 whitespace-nowrap">
                                {note.authorName}
                              </span>
                              {noteTime && <span className="whitespace-nowrap">&middot; {noteTime}</span>}
                              {note.updatedAt && <span className="whitespace-nowrap">(edited)</span>}
                              {isNoteClosed && (
                                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-white border border-slate-200/90 text-slate-700 font-medium whitespace-nowrap leading-none">
                                  <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                  Rejection Feedback
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              {confirmDeleteNoteId === note.id ? (
                                <div className="inline-flex items-center gap-1 bg-rose-50 border border-rose-200 rounded-md px-1.5 py-0.5 text-[11px]">
                                  {busyNoteId === note.id ? (
                                    <span className="inline-flex items-center gap-1 text-rose-700 font-semibold px-1 py-0.5">
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                      Deleting...
                                    </span>
                                  ) : (
                                    <>
                                      <span className="text-rose-700 font-semibold">Delete?</span>
                                      <button
                                        type="button"
                                        disabled={isSavingNotes}
                                        onClick={() => onDeleteNote(liveEditingSub, note.id)}
                                        className="px-1.5 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold transition-colors cursor-pointer disabled:opacity-50"
                                      >
                                        Yes
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isSavingNotes}
                                        onClick={() => onConfirmDeleteChange(null)}
                                        className="px-1.5 py-0.5 rounded bg-white hover:bg-slate-100 text-slate-600 font-semibold border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
                                      >
                                        No
                                      </button>
                                    </>
                                  )}
                                </div>
                              ) : (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyNoteId === note.id || isSavingNotes}
                                    onClick={() => onSelectEditNote(note)}
                                    title="Edit note"
                                    aria-label={`Edit note by ${note.authorName}`}
                                    className={`p-1 rounded transition-colors cursor-pointer ${isBeingEdited
                                      ? 'text-brand-600 bg-white'
                                      : 'text-slate-400 hover:text-brand-600 hover:bg-white'
                                      }`}
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={Boolean(busyNoteId) || isSavingNotes}
                                    onClick={() => onConfirmDeleteChange(note.id)}
                                    title="Delete note"
                                    aria-label={`Delete note by ${note.authorName}`}
                                    className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer disabled:opacity-40"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                          <p className="text-slate-700 whitespace-pre-line break-words leading-relaxed mt-1">
                            {note.text}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] rounded-b-2xl flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isSavingNotes}
              onClick={onClose}
              className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] text-xs font-semibold transition-colors cursor-pointer"
            >
              {isClosedMode || isInterviewMode ? 'Skip' : 'Close'}
            </button>
            <ActionButton
              type="submit"
              variant="primary"
              size="md"
              loading={isSavingNotes}
              loadingText="Saving..."
              disabled={submitDisabled}
              spinnerClassName="w-3.5 h-3.5 animate-spin flex-shrink-0"
            >
              {submitLabel}
            </ActionButton>
          </div>
        </form>
      )}
    </AnimatedModal>
  );
};

interface EditRequirementModalProps {
  isOpen?: boolean;
  requirement: Requirement;
  editForm: Requirement | null;
  editOpenPositions: string;
  editOpenPosError: string;
  isSavingEdit: boolean;
  taxonomies: MasterTaxonomies;
  onChangeForm: (next: Requirement) => void;
  onChangeOpenPositions: (val: string) => void;
  onSave: () => Promise<void>;
  onClose: () => void;
}

/**
 * Modal for editing core requisition fields, stage, open positions, and required skills.
 */
export const EditRequirementModal: React.FC<EditRequirementModalProps> = ({
  isOpen,
  requirement,
  editForm,
  editOpenPositions,
  editOpenPosError,
  isSavingEdit,
  taxonomies,
  onChangeForm,
  onChangeOpenPositions,
  onSave,
  onClose,
}) => (
  <AnimatedModal
    isOpen={Boolean((isOpen ?? true) && editForm)}
    onBackdropClick={() => !isSavingEdit && onClose()}
    zIndexClass="z-50"
    panelClassName="bg-white rounded-2xl popover-shadow max-w-2xl w-full border border-[#e8e7e2] overflow-hidden flex flex-col max-h-[92vh]"
    ariaLabel="Edit Requisition Details"
  >
    {editForm && (
      <>
        <ModalHeader
          icon={<Pencil className="w-4 h-4" />}
          title="Edit Requisition Details"
          subtitle={`${requirement.code} • ${requirement.opportunityTitle}`}
          onClose={onClose}
          closeDisabled={isSavingEdit}
        />

        <form
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            await onSave();
          }}
          className="flex flex-col flex-1 overflow-hidden"
        >
          <div className="p-6 overflow-y-auto space-y-4 text-xs flex-1 bg-[#fafaf8] custom-scrollbar [&_input]:rounded-xl">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Opportunity Title *
                </label>
                <input
                  type="text"
                  required
                  value={editForm.opportunityTitle}
                  onChange={(e) => onChangeForm({ ...editForm, opportunityTitle: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Client Company *
                </label>
                <input
                  type="text"
                  required
                  value={editForm.companyName}
                  onChange={(e) => onChangeForm({ ...editForm, companyName: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Location
                </label>
                <input
                  type="text"
                  value={editForm.location}
                  onChange={(e) => onChangeForm({ ...editForm, location: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white focus:border-brand-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  No. of Open Positions *
                </label>
                <input
                  type="number"
                  min={1}
                  max={1000}
                  step={1}
                  value={editOpenPositions}
                  onChange={(e) => onChangeOpenPositions(e.target.value)}
                  className={`w-full px-3 py-2 border rounded-lg text-xs bg-white focus:outline-none ${editOpenPosError
                    ? 'border-rose-400 focus:border-rose-500'
                    : 'border-slate-200 focus:border-brand-600'
                    }`}
                />
                {editOpenPosError && (
                  <p className="text-[11px] font-semibold text-rose-600 mt-1">{editOpenPosError}</p>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">Stage</label>
                <CustomSelect
                  value={editForm.status}
                  onChange={(val) =>
                    onChangeForm({ ...editForm, status: val as Requirement['status'] })
                  }
                  ariaLabel="Stage"
                  options={buildRequirementStageOptions(taxonomies.stages, editForm.status).map(
                    (s) => ({
                      value: s,
                      label: s,
                      dotClass: getStageDotClass(s, getStageIndex(s, taxonomies.stages)),
                    })
                  )}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Assigned Recruiter
                </label>
                <input
                  type="text"
                  value={editForm.assignedRecruiter || ''}
                  onChange={(e) =>
                    onChangeForm({ ...editForm, assignedRecruiter: e.target.value })
                  }
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs bg-white focus:border-brand-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Required Competencies
              </label>
              <SkillTagInput
                value={editForm.skillsRequired}
                onChange={(nextCsv) => onChangeForm({ ...editForm, skillsRequired: nextCsv })}
              />
            </div>

            <RoleSummaryField
              label="Role Scope & Public Summary"
              value={editForm.publicDescription || ''}
              onChange={(nextHtml) => onChangeForm({ ...editForm, publicDescription: nextHtml })}
              onAutoFill={() =>
                onChangeForm({
                  ...editForm,
                  publicDescription: buildClientSafeSummaryHtml({
                    opportunityTitle: editForm.opportunityTitle,
                    openPositions: Number(editOpenPositions) || editForm.openPositions || 1,
                    workModel: editForm.workModel,
                    location: editForm.location,
                    skillsRequired: editForm.skillsRequired,
                    companyName: editForm.companyName,
                    rawEmailText: editForm.rawEmailText,
                  }),
                })
              }
              minHeight={105}
              maxHeight={260}
            />
          </div>

          <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={isSavingEdit}
              onClick={onClose}
              className="h-9 px-4 border border-[#d5d4ce] bg-white rounded-full text-xs font-semibold text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 cursor-pointer"
            >
              Cancel
            </button>
            <ActionButton
              type="submit"
              variant="primary"
              size="md"
              loading={isSavingEdit}
              loadingText="Saving..."
            >
              Save Requirement
            </ActionButton>
          </div>
        </form>
      </>
    )}
  </AnimatedModal>
);

interface CapabilityFitModalProps {
  isOpen?: boolean;
  requirement: Requirement;
  submission: RequirementSubmission | null;
  aiEnabled: boolean;
  isEvaluating?: boolean;
  onRunAiCheck?: () => void;
  onClose: () => void;
}

/**
 * Popup dialog showing a candidate's capability fit score breakdown, verdict,
 * matched strengths, and identified skill gaps against the requirement.
 */
export const CapabilityFitModal: React.FC<CapabilityFitModalProps> = ({
  isOpen,
  requirement,
  submission,
  aiEnabled,
  isEvaluating = false,
  onRunAiCheck,
  onClose,
}) => {
  const modalOpen = isOpen ?? Boolean(submission);

  useEffect(() => {
    if (!modalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isEvaluating) onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [modalOpen, isEvaluating, onClose]);

  const { displayName, initials } = formatSubmissionPersonName(submission?.fullName);
  const hasScore = hasEvaluatedFitScore(
    submission?.capabilityScore,
    submission?.capabilitySummary,
    aiEnabled
  );
  const score = hasScore
    ? Math.max(0, Math.min(100, Math.round(submission!.capabilityScore!)))
    : null;
  const summary = submission?.capabilitySummary;
  const badgeMeta = hasScore
    ? getCapabilityBadgeStyle(score!, summary)
    : {
      label: 'Not Checked',
      badgeClass: 'bg-white text-slate-600 border-slate-300',
      barClass: 'bg-slate-300',
      scoreTextClass: 'text-slate-500',
    };
  const usedAi = Boolean(summary?.evaluatedWithAi && aiEnabled);
  const evaluatedAtLabel = summary?.evaluatedAt ? formatDateTimeBadge(summary.evaluatedAt) : '';
  const strengths = summary?.strengths ?? [];
  const gaps = summary?.gaps ?? [];

  return (
    <AnimatedModal
      isOpen={Boolean(modalOpen && submission)}
      onBackdropClick={() => !isEvaluating && onClose()}
      zIndexClass="z-50"
      panelClassName="w-full max-w-xl bg-white rounded-2xl border border-[#e8e7e2] popover-shadow overflow-hidden flex flex-col max-h-[90vh]"
      ariaLabel={`Fit breakdown for ${displayName}`}
    >
      {submission && (
        <>
          <div className="px-6 py-4 bg-white border-b border-[#eeede7] flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] flex items-center justify-center font-semibold text-xs flex-shrink-0">
                {initials}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-bold text-[#0e100f] truncate">{displayName}</h4>
                  {submission.workAuth && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#fafaf8] border border-[#e8e7e2] text-[#555958] font-medium whitespace-nowrap">
                      {submission.workAuth}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#7c817f] truncate mt-0.5">
                  {submission.currentTitle ? `${submission.currentTitle} • ` : ''}
                  {requirement.code} &bull; {requirement.opportunityTitle}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={isEvaluating}
              onClick={onClose}
              className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] transition-colors cursor-pointer disabled:opacity-50"
              aria-label="Close fit assessment"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="p-6 space-y-5 overflow-y-auto bg-[#fafaf8] custom-scrollbar">
            {/* Overall Fit Score & Method */}
            <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
              <div className="flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-baseline gap-2.5">
                  <span className={`text-2xl font-bold tabular-nums ${badgeMeta.scoreTextClass}`}>
                    {hasScore ? `${score}%` : '—'}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 text-[11px] px-2.5 py-0.5 rounded-full border font-semibold ${badgeMeta.badgeClass}`}
                  >
                    {usedAi && <AiIcon className="w-3 h-3 shrink-0" />}
                    <span>{badgeMeta.label}</span>
                  </span>
                </div>
                <div className="flex items-center gap-2 text-[11px] text-slate-500">
                  <span className="font-medium text-slate-600">
                    {!hasScore
                      ? 'Awaiting Evaluation'
                      : usedAi
                        ? 'SquadAI Evaluated'
                        : 'Skill Match Check'}
                  </span>
                  {evaluatedAtLabel && (
                    <>
                      <span className="text-slate-300">&bull;</span>
                      <span>{evaluatedAtLabel}</span>
                    </>
                  )}
                </div>
              </div>
              <div className="w-full h-2 rounded-full bg-slate-200/80 overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${badgeMeta.barClass}`}
                  style={{ width: `${score ?? 0}%` }}
                />
              </div>
            </div>

            {/* Verdict */}
            <div className="space-y-1.5">
              <h5 className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Assessment Verdict
              </h5>
              {summary?.verdict ? (
                <p className="p-3.5 rounded-xl bg-slate-50/70 border border-slate-200/80 text-xs text-slate-700 font-medium leading-relaxed">
                  {summary.verdict}
                </p>
              ) : (
                <p className="p-3.5 rounded-xl bg-slate-50/70 border border-dashed border-slate-200 text-xs text-slate-500 leading-relaxed">
                  {hasScore
                    ? 'No detailed verdict is available yet for this applicant.'
                    : 'No fit evaluation has been run yet. Click below to compare this applicant against required skills.'}
                </p>
              )}
            </div>

            {/* Strengths */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Matched Strengths</span>
                </h5>
                <span className="text-[11px] font-semibold text-slate-500">
                  {strengths.length}
                </span>
              </div>
              {strengths.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {strengths.map((item, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded-md bg-white border border-emerald-300 text-emerald-700 text-[11px] font-medium"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 italic">
                  No matching skills highlighted in this evaluation.
                </p>
              )}
            </div>

            {/* Gaps */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-[11px] font-bold uppercase tracking-wider text-amber-800 inline-flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Skill &amp; Experience Gaps</span>
                </h5>
                <span className="text-[11px] font-semibold text-slate-500">{gaps.length}</span>
              </div>
              {gaps.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {gaps.map((item, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded-md bg-white border border-amber-300 text-amber-700 text-[11px] font-medium"
                    >
                      {item}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-slate-400 italic">
                  No significant skill gaps identified.
                </p>
              )}
            </div>
          </div>

          <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-between gap-3 shrink-0">
            {onRunAiCheck ? (
              <button
                type="button"
                disabled={isEvaluating}
                onClick={onRunAiCheck}
                className="h-9 px-4 rounded-full border border-[#cde6df] bg-white hover:bg-[#eef7f5] text-[#0f5c56] text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-60"
              >
                {isEvaluating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <AiIcon className="w-3.5 h-3.5 text-[#0f5c56]" />
                )}
                <span>
                  {isEvaluating
                    ? 'Evaluating...'
                    : aiEnabled
                      ? usedAi
                        ? 'Re-run SquadAI Check'
                        : 'Run SquadAI Check'
                      : hasScore
                        ? 'Re-run Fit Check'
                        : 'Run Fit Check'}
                </span>
              </button>
            ) : (
              <span className="text-[11px] text-[#7c817f]">
                Compared against {requirement.code} required skills
              </span>
            )}
            <button
              type="button"
              disabled={isEvaluating}
              onClick={onClose}
              className="h-9 px-5 bg-[#0f5c56] hover:bg-[#0b4641] rounded-full text-xs font-semibold text-white disabled:opacity-60 cursor-pointer transition-colors"
            >
              Close
            </button>
          </div>
        </>
      )}
    </AnimatedModal>
  );
};

interface SelectPartnerVendorsModalProps {
  isOpen: boolean;
  onClose: () => void;
  formName: string;
  vendors: Vendor[];
  isLoadingVendors?: boolean;
  selectedVendorIds: string[];
  existingLinkVendorIds: string[];
  isSaving: boolean;
  onSave: (nextVendorIds: string[]) => Promise<void> | void;
}

/**
 * Multi-select popup letting recruiters attach as many partner vendors as needed
 * so every vendor receives its own unique application link.
 */
export const SelectPartnerVendorsModal: React.FC<SelectPartnerVendorsModalProps> = ({
  isOpen,
  onClose,
  formName,
  vendors,
  isLoadingVendors = false,
  selectedVendorIds,
  existingLinkVendorIds,
  isSaving,
  onSave,
}) => {
  const [search, setSearch] = useState('');
  const [draftIds, setDraftIds] = useState<string[]>(selectedVendorIds);

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      setDraftIds(selectedVendorIds);
    }
  }, [isOpen, selectedVendorIds]);

  const existingSet = useMemo(() => new Set(existingLinkVendorIds), [existingLinkVendorIds]);
  const draftSet = useMemo(() => new Set(draftIds), [draftIds]);

  const sortedVendors = useMemo(
    () => [...vendors].sort((a, b) => a.name.localeCompare(b.name)),
    [vendors]
  );

  const filteredVendors = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sortedVendors;
    return sortedVendors.filter((v) => {
      const contactStr = (v.contacts || [])
        .map((c) => `${c.fullName} ${c.email}`)
        .join(' ');
      return (
        v.name.toLowerCase().includes(q) ||
        String(v.location || '').toLowerCase().includes(q) ||
        String(v.contactName || '').toLowerCase().includes(q) ||
        String(v.email || '').toLowerCase().includes(q) ||
        String(v.skillSpecialization || '').toLowerCase().includes(q) ||
        contactStr.toLowerCase().includes(q)
      );
    });
  }, [sortedVendors, search]);

  const filteredSelectedCount = filteredVendors.filter((v) => draftSet.has(v.id)).length;
  const allFilteredSelected =
    filteredVendors.length > 0 && filteredSelectedCount === filteredVendors.length;

  const toggleVendor = (vendorId: string) => {
    setDraftIds((prev) =>
      prev.includes(vendorId) ? prev.filter((id) => id !== vendorId) : [...prev, vendorId]
    );
  };

  const handleToggleAllFiltered = () => {
    const filteredIds = filteredVendors.map((v) => v.id);
    if (allFilteredSelected) {
      const removeSet = new Set(filteredIds);
      setDraftIds((prev) => prev.filter((id) => !removeSet.has(id)));
    } else {
      setDraftIds((prev) => {
        const next = new Set(prev);
        filteredIds.forEach((id) => next.add(id));
        return Array.from(next);
      });
    }
  };

  const addedCount = draftIds.filter((id) => !existingSet.has(id)).length;
  const removedCount = existingLinkVendorIds.filter((id) => !draftSet.has(id)).length;

  return (
    <AnimatedModal
      isOpen={isOpen}
      onBackdropClick={() => {
        if (!isSaving) onClose();
      }}
      panelClassName="bg-white rounded-2xl popover-shadow max-w-2xl w-full border border-[#e8e7e2] overflow-hidden flex flex-col max-h-[86vh]"
    >
      <ModalHeader
        icon={<Building2 className="w-4 h-4 text-[#0f5c56]" />}
        title="Select Partner Vendors"
        subtitle={`Choose one or more vendors for "${formName}". Each vendor gets a unique link.`}
        onClose={() => {
          if (!isSaving) onClose();
        }}
        closeDisabled={isSaving}
      />

      <div className="px-6 py-3 bg-[#fafaf8] border-b border-[#eeede7] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 text-[#7c817f] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search vendors by company, city, contact, or specialty..."
            className="w-full h-9 pl-8 pr-8 rounded-xl border border-[#d5d4ce] bg-white text-xs text-[#0e100f] placeholder:text-[#7c817f] focus:border-[#0f5c56] focus:outline-none transition-colors"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              aria-label="Clear vendor search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7c817f] hover:text-[#0e100f] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {filteredVendors.length > 0 && (
            <button
              type="button"
              onClick={handleToggleAllFiltered}
              className="h-8 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold cursor-pointer transition-colors"
            >
              {allFilteredSelected
                ? 'Deselect All'
                : `Select All (${filteredVendors.length})`}
            </button>
          )}
          <StatusBadge
            tone={draftIds.length > 0 ? 'emerald' : 'slate'}
            shape="pill"
            size="xs"
            label={`${draftIds.length} selected`}
          />
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2 bg-white">
        {isLoadingVendors && sortedVendors.length === 0 ? (
          <div className="py-12 text-center space-y-2.5">
            <Loader2 className="w-6 h-6 text-[#0f5c56] animate-spin mx-auto" />
            <p className="text-xs font-medium text-[#555958]">Loading partner vendors...</p>
          </div>
        ) : sortedVendors.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <div className="w-10 h-10 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] flex items-center justify-center mx-auto text-[#7c817f]">
              <Building2 className="w-4 h-4" />
            </div>
            <p className="text-xs font-semibold text-[#0e100f]">No Partner Vendors Found</p>
            <p className="text-[11px] text-[#7c817f] max-w-sm mx-auto">
              Add partner staffing vendors under the Vendors section first, then return here to generate unique vendor links.
            </p>
          </div>
        ) : filteredVendors.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <p className="text-xs text-[#555958]">
              No vendors match &ldquo;{search.trim()}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => setSearch('')}
              className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-xs font-semibold text-[#0e100f] cursor-pointer"
            >
              Clear Search
            </button>
          </div>
        ) : (
          filteredVendors.map((vendor) => {
            const checked = draftSet.has(vendor.id);
            const hasExisting = existingSet.has(vendor.id);
            const initials = vendor.name
              .split(/\s+/)
              .filter(Boolean)
              .slice(0, 2)
              .map((p) => p[0])
              .join('')
              .toUpperCase() || 'V';
            const primaryContact =
              vendor.contacts?.find((c) => c.isPrimary) || vendor.contacts?.[0];
            const metaLine = [
              vendor.location,
              primaryContact?.fullName || vendor.contactName,
              primaryContact?.email || vendor.email,
              vendor.skillSpecialization,
            ]
              .filter(Boolean)
              .join(' · ');

            return (
              <button
                key={vendor.id}
                type="button"
                onClick={() => toggleVendor(vendor.id)}
                className={`w-full text-left px-3.5 py-3 rounded-xl border flex items-center gap-3 transition-colors cursor-pointer ${
                  checked
                    ? 'border-[#0f5c56] bg-[#eef7f5]/55'
                    : 'border-[#e8e7e2] bg-white hover:border-[#d5d4ce] hover:bg-[#fafaf8]'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                    checked
                      ? 'bg-[#0f5c56] border-[#0f5c56] text-white'
                      : 'bg-white border-[#c8c7c0]'
                  }`}
                >
                  {checked && <Check className="w-3 h-3 stroke-[2.5]" />}
                </span>

                <span className="w-8 h-8 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] text-[11px] font-bold flex items-center justify-center shrink-0">
                  {initials}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-semibold text-[#0e100f] truncate">
                      {vendor.name}
                    </span>
                    {hasExisting && checked && (
                      <StatusBadge tone="emerald" size="xs" label="Link Ready" />
                    )}
                    {!hasExisting && checked && (
                      <StatusBadge tone="brand" size="xs" label="New Unique Link" />
                    )}
                    {(vendor.msa === 'Yes' || vendor.msa === 'Active') && (
                      <StatusBadge tone="slate" size="xs" label="MSA" />
                    )}
                  </div>
                  {metaLine && (
                    <div className="text-[11px] text-[#7c817f] truncate mt-0.5">
                      {metaLine}
                    </div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>

      <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
        <div className="text-[11px] text-[#555958]">
          {draftIds.length === 0 ? (
            'Select one or more partner vendors to generate unique submittal links.'
          ) : (
            <span>
              <strong className="text-[#0e100f]">{draftIds.length}</strong>{' '}
              {draftIds.length === 1 ? 'vendor' : 'vendors'} selected
              {addedCount > 0 ? ` · +${addedCount} new link${addedCount === 1 ? '' : 's'}` : ''}
              {removedCount > 0
                ? ` · ${removedCount} removed link${removedCount === 1 ? '' : 's'} deactivated`
                : existingSet.size > 0 && addedCount === 0
                  ? ' · Existing links stay active'
                  : ''}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 justify-end shrink-0">
          <button
            type="button"
            disabled={isSaving}
            onClick={onClose}
            className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-xs font-semibold text-[#0e100f] cursor-pointer disabled:opacity-50"
          >
            Cancel
          </button>
          <ActionButton
            type="button"
            disabled={isSaving || (sortedVendors.length === 0 && draftIds.length === 0)}
            loading={isSaving}
            loadingText="Updating Links..."
            onClick={() => onSave(draftIds)}
            className="h-9 px-5 text-xs cursor-pointer"
          >
            {draftIds.length === 0
              ? 'Save Selection'
              : `Apply (${draftIds.length} Unique ${draftIds.length === 1 ? 'Link' : 'Links'})`}
          </ActionButton>
        </div>
      </div>
    </AnimatedModal>
  );
};
