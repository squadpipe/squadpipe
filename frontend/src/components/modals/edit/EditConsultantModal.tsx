import React, { useEffect, useState } from 'react';
import { FileText, Pencil, Upload } from 'lucide-react';
import { Candidate, Vendor } from '../../../types';
import { ALLOWED_CV_ACCEPT, validateCvFileSelection } from '../../../utils/cvFiles';
import { ActionButton } from '../../shared/ActionButton';
import { SkillTagInput } from '../../shared/SkillTagInput';
import { CustomSelect } from '../../shared/CustomSelect';
import {
  DynamicCustomFieldsSection,
  useMasterTaxonomies,
} from '../../shared/DynamicCustomFieldsSection';
import { AnimatedModal, ModalHeader } from '../../shared/MotionPrimitives';
import { INVALID_FIELD_CLASSES } from '../../../utils/formValidation';

const PIPELINE_STAGE_OPTIONS = [
  'Available / Bench',
  'Submitted',
  'Interview',
  'Selected',
  'Onboarding',
  'Billable',
  'Archived',
  'Placed',
];

interface EditConsultantModalProps {
  candidate: Candidate | null;
  isOpen: boolean;
  vendors?: Vendor[];
  rateMasked?: boolean;
  onClose: () => void;
  onUpdateCandidate: (candidate: Candidate, cvFile?: File | null) => Promise<Candidate | void> | void;
}

export const EditConsultantModal: React.FC<EditConsultantModalProps> = ({
  candidate,
  isOpen,
  vendors = [],
  rateMasked = false,
  onClose,
  onUpdateCandidate,
}) => {
  const taxonomies = useMasterTaxonomies(isOpen);
  const [editForm, setEditForm] = useState<Candidate | null>(null);
  const [editCvFile, setEditCvFile] = useState<File | null>(null);
  const [editCvError, setEditCvError] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [validationAttempted, setValidationAttempted] = useState(false);

  useEffect(() => {
    if (candidate && isOpen) {
      setEditForm({ ...candidate });
      setEditCvFile(null);
      setEditCvError('');
      setIsSaving(false);
      setValidationAttempted(false);
    }
  }, [candidate, isOpen]);

  const workAuthOptions = Array.from(
    new Set([
      ...(taxonomies.workAuth || ['US Citizen', 'Green Card', 'H-1B', 'TN Visa', 'OPT']),
      ...(editForm?.workAuth ? [editForm.workAuth] : []),
    ])
  ).filter(Boolean);

  const handleClose = () => {
    if (isSaving) return;
    setEditCvFile(null);
    setEditCvError('');
    onClose();
  };

  const isNameInvalid = validationAttempted && !editForm?.fullName.trim();
  const isTitleInvalid = validationAttempted && !editForm?.currentTitle.trim();
  const isEmailInvalid = validationAttempted && !editForm?.email.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || !editForm) return;
    if (!editForm.fullName.trim() || !editForm.currentTitle.trim() || !editForm.email.trim()) {
      setValidationAttempted(true);
      return;
    }
    setValidationAttempted(false);
    setIsSaving(true);
    setEditCvError('');
    try {
      await onUpdateCandidate(editForm, editCvFile);
      setEditCvFile(null);
      onClose();
    } catch (err: any) {
      setEditCvError(err?.response?.data?.message || err?.message || 'Failed to save changes.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <AnimatedModal
      isOpen={Boolean(isOpen && candidate && editForm)}
      onBackdropClick={handleClose}
      zIndexClass="z-50"
      panelClassName="bg-white rounded-2xl popover-shadow max-w-4xl w-full border border-[#e8e7e2] overflow-hidden flex flex-col max-h-[92vh]"
      ariaLabel="Edit Consultant"
    >
      {candidate && editForm && (
        <>
        <ModalHeader
          icon={<Pencil className="w-4 h-4" />}
          title="Edit Consultant Profile & CV"
          subtitle={candidate.fullName}
          onClose={handleClose}
          closeDisabled={isSaving}
        />

        <form noValidate onSubmit={handleSubmit} className="flex flex-col flex-1 overflow-hidden">
          <div className="p-6 overflow-y-auto space-y-4 text-xs flex-1 bg-[#fafaf8] custom-scrollbar [&_input]:rounded-xl">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Full Name *
                  </label>
                  {isNameInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
                </div>
                <input
                  type="text"
                  value={editForm.fullName}
                  onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
                  className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                    isNameInvalid ? INVALID_FIELD_CLASSES : 'border-slate-200 focus:border-brand-600'
                  }`}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Current Title *
                  </label>
                  {isTitleInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
                </div>
                <input
                  type="text"
                  value={editForm.currentTitle}
                  onChange={(e) => setEditForm({ ...editForm, currentTitle: e.target.value })}
                  className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                    isTitleInvalid ? INVALID_FIELD_CLASSES : 'border-slate-200 focus:border-brand-600'
                  }`}
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-[11px] font-semibold text-slate-700">
                    Email *
                  </label>
                  {isEmailInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
                </div>
                <input
                  type="email"
                  value={editForm.email}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                    isEmailInvalid ? INVALID_FIELD_CLASSES : 'border-slate-200 focus:border-brand-600'
                  }`}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Phone
                </label>
                <input
                  type="text"
                  value={editForm.phone}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                />
              </div>
            </div>

            <div
              className={`grid grid-cols-1 sm:grid-cols-2 ${
                !rateMasked ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
              } gap-3`}
            >
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Work Auth
                </label>
                <CustomSelect
                  value={editForm.workAuth}
                  onChange={(val) => setEditForm({ ...editForm, workAuth: val })}
                  ariaLabel="Work Auth"
                  options={workAuthOptions}
                />
              </div>
              {!rateMasked && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Hourly Rate
                  </label>
                  <input
                    type="text"
                    value={editForm.hourlyRate}
                    onChange={(e) => setEditForm({ ...editForm, hourlyRate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
              )}
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Relocation
                </label>
                <CustomSelect
                  value={editForm.relocation}
                  onChange={(val) => setEditForm({ ...editForm, relocation: val })}
                  ariaLabel="Relocation"
                  options={[
                    { value: 'Yes', label: 'Open (Yes)' },
                    { value: 'No', label: 'Local Only (No)' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Pipeline Stage
                </label>
                <CustomSelect
                  value={editForm.pipelineStage}
                  onChange={(val) => setEditForm({ ...editForm, pipelineStage: val })}
                  ariaLabel="Pipeline Stage"
                  options={PIPELINE_STAGE_OPTIONS}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Education
                </label>
                <input
                  type="text"
                  value={editForm.education || ''}
                  onChange={(e) => setEditForm({ ...editForm, education: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Partner Vendor <span className="text-slate-400 font-normal">(Optional)</span>
                </label>
                <CustomSelect
                  value={editForm.vendorId || ''}
                  onChange={(val) => {
                    const matched = vendors.find((v) => v.id === val);
                    setEditForm({
                      ...editForm,
                      vendorId: val || '',
                      vendorName: matched?.name || '',
                    });
                  }}
                  ariaLabel="Partner Vendor"
                  options={[
                    { value: '', label: 'Direct / Own Bench (No Vendor)' },
                    ...vendors.map((v) => ({ value: v.id, label: v.name })),
                  ]}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Key Skillset
              </label>
              <SkillTagInput
                value={editForm.skillset}
                onChange={(nextCsv) => setEditForm({ ...editForm, skillset: nextCsv })}
              />
            </div>

            {/* Original CV Upload / Replace Dropzone */}
            <div>
              <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                Original CV / Resume File
              </label>
              <div
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer.files?.[0];
                  if (!file) return;
                  const errMsg = validateCvFileSelection(file);
                  if (errMsg) {
                    setEditCvError(errMsg);
                    return;
                  }
                  setEditCvError('');
                  setEditCvFile(file);
                }}
                className="p-3 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className="w-4 h-4 text-slate-500 shrink-0" />
                    <div className="min-w-0">
                      <div className="text-[11px] font-semibold text-slate-800 truncate">
                        {editCvFile
                          ? editCvFile.name
                          : editForm.resumeFileUrl
                            ? editForm.resumeName || 'Stored Original CV'
                            : 'No original CV file uploaded yet'}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {editCvFile
                          ? `New upload ready (${(editCvFile.size / 1024).toFixed(1)} KB) — saves on update`
                          : editForm.resumeFileUrl
                            ? 'Upload a new file to replace the stored CV'
                            : 'PDF, DOC, DOCX, TXT, or RTF (max 15 MB)'}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {editCvFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditCvFile(null);
                          setEditCvError('');
                        }}
                        className="px-2 py-1 rounded border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 text-[11px] font-medium cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                    <label className="h-7 px-3 rounded-full bg-white border border-[#d5d4ce] hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors">
                      <Upload className="w-3 h-3 text-[#0f5c56]" />
                      <span>
                        {editCvFile
                          ? 'Change File'
                          : editForm.resumeFileUrl
                            ? 'Replace CV'
                            : 'Upload CV'}
                      </span>
                      <input
                        type="file"
                        accept={ALLOWED_CV_ACCEPT}
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          const errMsg = validateCvFileSelection(file);
                          if (errMsg) {
                            setEditCvError(errMsg);
                            e.target.value = '';
                            return;
                          }
                          setEditCvError('');
                          setEditCvFile(file);
                          e.target.value = '';
                        }}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
                {editCvError && (
                  <div className="text-[11px] text-rose-600 font-medium">{editCvError}</div>
                )}
              </div>
            </div>

            <DynamicCustomFieldsSection
              entity="consultant"
              values={(editForm.customFields as Record<string, string>) || {}}
              onChange={(vals) => setEditForm({ ...editForm, customFields: vals })}
              isOpen={isOpen}
            />
          </div>

          <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              disabled={isSaving}
              onClick={handleClose}
              className="h-9 px-4 border border-[#d5d4ce] bg-white rounded-full text-xs font-semibold text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 cursor-pointer transition-colors"
            >
              Cancel
            </button>
            <ActionButton
              type="submit"
              variant="primary"
              size="md"
              loading={isSaving}
              loadingText="Saving..."
            >
              Save Changes
            </ActionButton>
          </div>
        </form>
        </>
      )}
    </AnimatedModal>
  );
};
