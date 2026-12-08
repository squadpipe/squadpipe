import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Pencil,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { ApplicationFormTemplate, Requirement, Vendor } from '../../types';
import {
  DEFAULT_APPLICATION_FORMS,
  summarizeFormTemplateFields,
} from '../../utils/applicationForms';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { DetailBreadcrumb } from '../../components/shared/DetailPageShell';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { ApplicationFormPreview } from '../custom-fields/ApplicationFormPreview';

interface RequirementFormPreviewPageProps {
  requirement: Requirement | null;
  vendors?: Vendor[];
  initialTemplateId?: string | null;
  isLoading?: boolean;
  isAdmin?: boolean;
  agencyName?: string;
  onBack: () => void;
  onEditTemplate?: (formId: string) => void;
  showToast?: (title: string, message: string, icon?: string) => void;
}

/**
 * Dedicated full-page applicant form preview launched from Requirement Details,
 * featuring an explicit Preview Header bar instead of a modal overlay.
 */
export const RequirementFormPreviewPage: React.FC<RequirementFormPreviewPageProps> = ({
  requirement,
  vendors = [],
  initialTemplateId,
  isLoading = false,
  isAdmin = false,
  agencyName,
  onBack,
  onEditTemplate,
  showToast,
}) => {
  const [forms, setForms] = useState<ApplicationFormTemplate[]>(DEFAULT_APPLICATION_FORMS);
  const [selectedFormId, setSelectedFormId] = useState<string>(initialTemplateId || '');
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    let active = true;
    apiClient
      .get('/application-forms')
      .then((res) => {
        if (!active) return;
        if (res.data?.success && Array.isArray(res.data.data) && res.data.data.length > 0) {
          setForms(res.data.data);
        }
      })
      .catch(() => {
        // Fallback to default application forms
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const reqTemplateId =
      initialTemplateId ||
      requirement?.publicFormTemplateId ||
      requirement?.customFields?._publicFormTemplateId ||
      '';
    if (reqTemplateId) {
      setSelectedFormId(reqTemplateId);
    }
  }, [initialTemplateId, requirement?.id, requirement?.publicFormTemplateId, requirement?.customFields]);

  const defaultDirectForm =
    forms.find((f) => !f.isVendorForm && f.isDefault) ||
    forms.find((f) => !f.isVendorForm) ||
    forms[0] ||
    DEFAULT_APPLICATION_FORMS[0];
  const activeTemplate =
    (selectedFormId ? forms.find((f) => f.id === selectedFormId) : undefined) || defaultDirectForm;
  const fieldChips = summarizeFormTemplateFields(activeTemplate);
  const requiredCount = fieldChips.filter((c) => c.required).length;

  const attachedReqFormId = activeTemplate.isVendorForm
    ? requirement?.publicVendorFormTemplateId ||
      requirement?.customFields?._publicVendorFormTemplateId ||
      requirement?.publicFormTemplateId ||
      ''
    : requirement?.publicFormTemplateId || requirement?.customFields?._publicFormTemplateId || '';
  const attachedVendorId =
    requirement?.publicFormVendorId ||
    requirement?.customFields?._publicFormVendorId ||
    requirement?.publicVendorLinks?.[0]?.vendorId ||
    '';
  const selectedVendorName =
    activeTemplate.isVendorForm && attachedVendorId
      ? vendors.find((v) => v.id === attachedVendorId)?.name ||
        requirement?.publicVendorLinks?.[0]?.vendorName ||
        null
      : null;
  const isAttachedToReq =
    Boolean(requirement) &&
    ((!attachedReqFormId && activeTemplate.isDefault) ||
      attachedReqFormId === activeTemplate.id);

  const publicUrl =
    requirement?.publicFormEnabled && requirement?.publicFormToken && typeof window !== 'undefined'
      ? `${window.location.origin}/apply/${requirement.publicFormToken}`
      : '';

  const handleCopyPublicUrl = async () => {
    if (!publicUrl) return;
    try {
      await navigator.clipboard.writeText(publicUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
      showToast?.('Link Copied', 'Public application link copied to clipboard.', 'success');
    } catch {
      showToast?.('Copy Failed', 'Could not copy public link automatically.', 'warning');
    }
  };

  if (isLoading && !requirement) {
    return (
      <div className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-4 pb-8">
        <DetailBreadcrumb
          backLabel="Back to Requirement"
          onBack={onBack}
          title="Loading Application Form Preview..."
          codePill="Form Preview"
        />
        <div className="bg-white rounded-2xl border border-[#e8e7e2] p-16 text-center text-xs text-[#7c817f] flex flex-col items-center gap-3 card-shadow">
          <div className="w-6 h-6 rounded-full border-2 border-[#0f5c56] border-t-transparent animate-spin" />
          <span>Loading requirement form preview...</span>
        </div>
      </div>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <DetailBreadcrumb
        backLabel={requirement?.code ? `Back to ${requirement.code}` : 'Back to Requirement'}
        onBack={onBack}
        title="Application Form Preview"
        codePill={requirement?.code || 'Form Preview'}
      />

      {/* Crisp Light Editorial Preview Header Bar */}
      <div className="rounded-2xl bg-white border border-[#e8e7e2] card-shadow px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          <Eye className="w-4 h-4 text-[#0f5c56] shrink-0 mt-0.5 sm:mt-0" strokeWidth={1.75} />
          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <StatusBadge tone="emerald" size="xs" label="Preview Mode" />
              <h1 className="text-sm font-semibold text-[#0e100f] truncate">{activeTemplate.name}</h1>
              <StatusBadge
                tone={activeTemplate.isDefault ? 'emerald' : 'brand'}
                size="xs"
                label={isAttachedToReq ? 'Attached to Requirement' : activeTemplate.isDefault ? 'Workspace Default' : 'Template'}
              />
            </div>
            <p className="text-[11px] text-[#7c817f] truncate">
              {requirement
                ? `${requirement.code} · ${requirement.opportunityTitle} · `
                : ''}
              {fieldChips.length} total fields ({requiredCount} required) · Internal bill rates &amp; client names stay hidden
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div className="w-52">
            <CustomSelect
              value={activeTemplate.id}
              onChange={setSelectedFormId}
              ariaLabel="Switch form template to preview"
              size="xs"
              options={forms.map((f) => ({
                value: f.id,
                label: `${f.name}${f.isDefault ? ' (Default)' : ''}`,
              }))}
            />
          </div>

          {publicUrl && (
            <>
              <button
                type="button"
                onClick={handleCopyPublicUrl}
                className="h-9 px-4 rounded-full bg-white hover:bg-[#f5f4f0] border border-[#d5d4ce] text-[#0e100f] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-[#0f5c56]" /> : <Copy className="w-3.5 h-3.5 text-[#7c817f]" />}
                <span>{copiedLink ? 'Copied' : 'Copy Link'}</span>
              </button>
              <a
                href={publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Open Live Link</span>
              </a>
            </>
          )}

          {isAdmin && onEditTemplate && (
            <button
              type="button"
              onClick={() => onEditTemplate(activeTemplate.id)}
              className="h-9 px-4 rounded-full bg-white hover:bg-[#f5f4f0] border border-[#d5d4ce] text-[#0e100f] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Pencil className="w-3.5 h-3.5 text-[#7c817f]" />
              <span>Edit Form</span>
            </button>
          )}

          <button
            type="button"
            onClick={onBack}
            className="h-9 px-4 rounded-full bg-white hover:bg-[#f5f4f0] border border-[#d5d4ce] text-[#0e100f] text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#7c817f]" />
            <span>Back</span>
          </button>
        </div>
      </div>

      {/* Centered Live Applicant Form Preview */}
      <div className="max-w-3xl mx-auto pb-8">
        <ApplicationFormPreview
          template={
            selectedVendorName
              ? { ...activeTemplate, selectedVendorName }
              : activeTemplate
          }
          agencyName={agencyName}
        />
      </div>
    </section>
  );
};
