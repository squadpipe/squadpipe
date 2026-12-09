import React, { useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { ApplicationFormTemplate } from '../../types';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { CustomQuestionFieldInput } from '../../components/shared/CustomQuestionFieldInput';
import { RichTextDisplay } from '../../components/shared/RichTextDisplay';
import {
  getFieldWidthColSpanClass,
  resolveOrderedFormEntries,
} from '../../utils/applicationForms';
import { isRichTextEmpty } from '../../utils/richText';

interface ApplicationFormPreviewProps {
  template: Omit<ApplicationFormTemplate, 'id'> & {
    id?: string;
    selectedVendorName?: string | null;
  };
  agencyName?: string;
  headerBadgeText?: string;
  subtitleText?: string;
  isPreviewNotice?: boolean;
}

/**
 * Renders the application form card using the exact clean white surface, compact
 * resume picker, and editorial typography of the live public application page.
 */
export const ApplicationFormPreview: React.FC<ApplicationFormPreviewProps> = ({
  template,
  agencyName = 'Your Recruiting Team',
  isPreviewNotice = true,
}) => {
  const [previewWorkAuth, setPreviewWorkAuth] = useState('US Citizen');
  const [previewCustomValues, setPreviewCustomValues] = useState<Record<string, string>>({});
  const [previewPrivacyConsent, setPreviewPrivacyConsent] = useState(true);

  const orderedFields = resolveOrderedFormEntries(template);
  const heading = template.heading?.trim() || 'Apply for this job';

  const inputBaseClass =
    'w-full px-3 py-2 rounded-xl border border-[#d5d4ce] text-xs text-[#0e100f] bg-white placeholder:text-[#7c817f] pointer-events-none';

  return (
    <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-6 sm:p-7 space-y-4">
      <div>
        <h2 className="text-base font-bold text-[#0e100f]">{heading}</h2>
        {isRichTextEmpty(template.subheading) ? (
          <p className="text-xs text-[#555958] mt-0.5">Fields marked * are required.</p>
        ) : (
          <RichTextDisplay
            content={template.subheading}
            className="mt-1 text-xs text-[#555958] [&_p]:!text-xs [&_p]:!leading-relaxed [&_p]:!mb-1 [&_li]:!text-xs [&_ul]:!my-1"
          />
        )}
        {template.isVendorForm && template.selectedVendorName && !template.includeVendorName && (
          <div className="mt-2 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[11px] font-medium text-[#0f5c56]">
            <span>Partner Vendor:</span>
            <strong className="font-semibold">{template.selectedVendorName}</strong>
          </div>
        )}
      </div>

      {/* Responsive 2-Column Field Grid with Exact Placement Order & Width Controls */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-3.5 gap-y-3.5 text-xs">
        {orderedFields.map((entry) => {
          if (entry.kind === 'standard') {
            if (entry.key === 'resume') {
              return (
                <div key={entry.key} className={`${getFieldWidthColSpanClass(entry.width)} space-y-1`}>
                  <label className="block text-xs font-medium text-[#0e100f]">
                    {entry.meta.applicantLabel}{' '}
                    {entry.required ? (
                      '*'
                    ) : (
                      <span className="text-[#7c817f] font-normal">(optional)</span>
                    )}
                  </label>
                  <div className="px-2.5 py-1.5 rounded-xl border border-[#d5d4ce] flex items-center gap-3 bg-white">
                    <span className="px-3 py-1 rounded-full border border-[#d5d4ce] bg-[#f5f4f0] text-xs font-medium text-[#0e100f] shrink-0">
                      Browse...
                    </span>
                    <span className="text-xs text-[#555958] truncate">No file selected.</span>
                  </div>
                  <p className="text-[11px] text-[#555958]">
                    PDF, DOCX, DOC, TXT or RTF. Up to 15 MB.
                  </p>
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
                    value={previewWorkAuth}
                    onChange={setPreviewWorkAuth}
                    ariaLabel="Preview Work Authorization"
                    size="sm"
                    className="!rounded-xl !border-[#d5d4ce] hover:!border-[#b8b7af] !h-[34px] text-[#0e100f]"
                    options={[
                      'US Citizen',
                      { value: 'Green Card', label: 'Green Card (Permanent Resident)' },
                      { value: 'H-1B', label: 'H-1B (Transfer Ready)' },
                      { value: 'TN Visa', label: 'TN Visa' },
                      { value: 'OPT EAD', label: 'OPT / CPT EAD' },
                      'Authorized to Work',
                    ]}
                  />
                </div>
              );
            }

            const sampleValue =
              entry.key === 'vendorName' && template.isVendorForm && template.selectedVendorName
                ? template.selectedVendorName
                : '';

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
                <input
                  type={entry.meta.inputType}
                  readOnly
                  value={sampleValue}
                  placeholder={entry.meta.placeholder}
                  className={inputBaseClass}
                />
              </div>
            );
          }

          const cf = entry.field;
          const val = previewCustomValues[cf.key] || '';
          return (
            <div key={cf.key} className={getFieldWidthColSpanClass(entry.width)}>
              <label className="block text-xs font-medium text-[#0e100f] mb-1">
                {cf.name || 'Untitled question'}{' '}
                {cf.required ? (
                  '*'
                ) : (
                  <span className="text-[#7c817f] font-normal">(optional)</span>
                )}
              </label>
              <CustomQuestionFieldInput
                type={cf.type}
                label={cf.name || 'Question'}
                value={val}
                onChange={(next) =>
                  setPreviewCustomValues((prev) => ({ ...prev, [cf.key]: next }))
                }
                options={cf.options}
                required={Boolean(cf.required)}
                previewMode={true}
                cleanSurface={true}
              />
            </div>
          );
        })}
      </div>

      <div className="pt-1 space-y-3">
        <label
          className={`flex items-start gap-2.5 p-3 rounded-xl border text-xs cursor-pointer transition-colors ${
            !previewPrivacyConsent
              ? 'border-rose-400 bg-rose-50/40 text-rose-900'
              : 'border-[#e8e7e2] bg-[#fafaf8] text-[#555958] hover:border-[#d5d4ce]'
          }`}
        >
          <input
            type="checkbox"
            checked={previewPrivacyConsent}
            onChange={(e) => setPreviewPrivacyConsent(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-[#d5d4ce] accent-[#0f5c56] focus:ring-[#0f5c56] shrink-0 cursor-pointer"
          />
          <span className="leading-relaxed">
            I consent to <strong className="font-semibold text-[#0e100f]">{agencyName}</strong>{' '}
            processing and storing this application, resume, and contact details for recruiting and
            bench consideration in accordance with the Privacy Policy. *
          </span>
        </label>

        {!isPreviewNotice && (
          <div className="flex items-center gap-1.5 text-[11px] text-[#555958]">
            <ShieldCheck className="w-3.5 h-3.5 text-[#0f5c56] shrink-0" />
            <span>Your details will be shared directly with {agencyName}.</span>
          </div>
        )}

        <button
          type="button"
          disabled={!previewPrivacyConsent}
          className="w-full py-2.5 px-4 rounded-full bg-[#0f5c56] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold inline-flex items-center justify-center cursor-default"
        >
          Submit application
        </button>
      </div>
    </div>
  );
};
