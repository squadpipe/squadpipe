import {
  ApplicationFormCustomField,
  ApplicationFormFieldWidth,
  ApplicationFormTemplate,
  CustomQuestionFieldType,
} from '../types';

export type StandardOptionalFieldKey =
  | 'resume'
  | 'fullName'
  | 'email'
  | 'phone'
  | 'workAuth'
  | 'currentTitle'
  | 'expectedRate'
  | 'vendorName'
  | 'noticePeriod'
  | 'linkedinUrl';

export interface StandardOptionalFieldMeta {
  key: StandardOptionalFieldKey;
  includeKey:
    | 'includeResume'
    | 'includeFullName'
    | 'includeEmail'
    | 'includePhone'
    | 'includeWorkAuth'
    | 'includeCurrentTitle'
    | 'includeExpectedRate'
    | 'includeVendorName'
    | 'includeNoticePeriod'
    | 'includeLinkedinUrl';
  requireKey:
    | 'requireResume'
    | 'requireFullName'
    | 'requireEmail'
    | 'requirePhone'
    | 'requireWorkAuth'
    | 'requireCurrentTitle'
    | 'requireExpectedRate'
    | 'requireVendorName'
    | 'requireNoticePeriod'
    | 'requireLinkedinUrl';
  defaultIncluded: boolean;
  defaultRequired: boolean;
  defaultWidth: ApplicationFormFieldWidth;
  label: string;
  applicantLabel: string;
  inputType: 'file' | 'text' | 'email' | 'tel' | 'select' | 'url';
  placeholder: string;
}

export const STANDARD_OPTIONAL_FORM_FIELDS: StandardOptionalFieldMeta[] = [
  {
    key: 'resume',
    includeKey: 'includeResume',
    requireKey: 'requireResume',
    defaultIncluded: true,
    defaultRequired: true,
    defaultWidth: 'full',
    label: 'Resume / CV File',
    applicantLabel: 'Resume / CV',
    inputType: 'file',
    placeholder: 'PDF, DOCX, DOC, TXT or RTF. Up to 15 MB.',
  },
  {
    key: 'fullName',
    includeKey: 'includeFullName',
    requireKey: 'requireFullName',
    defaultIncluded: true,
    defaultRequired: true,
    defaultWidth: 'half',
    label: 'Full Name',
    applicantLabel: 'Full name',
    inputType: 'text',
    placeholder: 'e.g. Jordan Patel',
  },
  {
    key: 'email',
    includeKey: 'includeEmail',
    requireKey: 'requireEmail',
    defaultIncluded: true,
    defaultRequired: true,
    defaultWidth: 'half',
    label: 'Email Address',
    applicantLabel: 'Email',
    inputType: 'email',
    placeholder: 'candidate@email.com',
  },
  {
    key: 'phone',
    includeKey: 'includePhone',
    requireKey: 'requirePhone',
    defaultIncluded: true,
    defaultRequired: true,
    defaultWidth: 'half',
    label: 'Phone Number',
    applicantLabel: 'Phone',
    inputType: 'tel',
    placeholder: '+1 (555) 234-5678',
  },
  {
    key: 'workAuth',
    includeKey: 'includeWorkAuth',
    requireKey: 'requireWorkAuth',
    defaultIncluded: true,
    defaultRequired: true,
    defaultWidth: 'half',
    label: 'Work Authorization',
    applicantLabel: 'Work authorization',
    inputType: 'select',
    placeholder: 'US Citizen',
  },
  {
    key: 'currentTitle',
    includeKey: 'includeCurrentTitle',
    requireKey: 'requireCurrentTitle',
    defaultIncluded: true,
    defaultRequired: false,
    defaultWidth: 'half',
    label: 'Current Job Title',
    applicantLabel: 'Current Title / Role',
    inputType: 'text',
    placeholder: 'e.g. Senior Cloud Engineer',
  },
  {
    key: 'expectedRate',
    includeKey: 'includeExpectedRate',
    requireKey: 'requireExpectedRate',
    defaultIncluded: true,
    defaultRequired: false,
    defaultWidth: 'half',
    label: 'Expected Hourly Rate',
    applicantLabel: 'Expected Hourly Rate',
    inputType: 'text',
    placeholder: 'e.g. $90/hr (W2) or $105/hr (C2C)',
  },
  {
    key: 'noticePeriod',
    includeKey: 'includeNoticePeriod',
    requireKey: 'requireNoticePeriod',
    defaultIncluded: false,
    defaultRequired: false,
    defaultWidth: 'half',
    label: 'Availability / Notice Period',
    applicantLabel: 'Availability / Notice Period',
    inputType: 'text',
    placeholder: 'e.g. Immediate or 2 Weeks Notice',
  },
  {
    key: 'linkedinUrl',
    includeKey: 'includeLinkedinUrl',
    requireKey: 'requireLinkedinUrl',
    defaultIncluded: false,
    defaultRequired: false,
    defaultWidth: 'half',
    label: 'LinkedIn Profile URL',
    applicantLabel: 'LinkedIn Profile URL',
    inputType: 'url',
    placeholder: 'https://linkedin.com/in/username',
  },
  {
    key: 'vendorName',
    includeKey: 'includeVendorName',
    requireKey: 'requireVendorName',
    defaultIncluded: false,
    defaultRequired: false,
    defaultWidth: 'full',
    label: 'Partner / Vendor Agency Name',
    applicantLabel: 'Partner / Vendor Agency Name',
    inputType: 'text',
    placeholder: 'e.g. Partner Staffing Firm',
  },
];

export function isStandardFieldIncluded(
  template: Partial<ApplicationFormTemplate>,
  meta: StandardOptionalFieldMeta
): boolean {
  const raw = template[meta.includeKey];
  return raw !== undefined ? Boolean(raw) : meta.defaultIncluded;
}

export function isStandardFieldRequired(
  template: Partial<ApplicationFormTemplate>,
  meta: StandardOptionalFieldMeta
): boolean {
  if (!isStandardFieldIncluded(template, meta)) return false;
  const raw = template[meta.requireKey];
  return raw !== undefined ? Boolean(raw) : meta.defaultRequired;
}

export const CUSTOM_QUESTION_TYPE_OPTIONS: Array<{
  value: CustomQuestionFieldType;
  label: string;
}> = [
  { value: 'TEXT', label: 'Short Text' },
  { value: 'TEXTAREA', label: 'Long Text (Paragraph)' },
  { value: 'RICH_TEXT', label: 'Rich Text (Formatted)' },
  { value: 'DROPDOWN', label: 'Dropdown (Single Select)' },
  { value: 'MULTISELECT', label: 'Multi-Select (Choices)' },
  { value: 'NUMBER', label: 'Number' },
  { value: 'DATE', label: 'Date' },
  { value: 'BOOLEAN', label: 'Yes / No' },
  { value: 'EMAIL', label: 'Email Address' },
  { value: 'PHONE', label: 'Phone Number' },
  { value: 'URL', label: 'URL / Link' },
];

export function formatQuestionTypeLabel(type?: CustomQuestionFieldType | string): string {
  const matched = CUSTOM_QUESTION_TYPE_OPTIONS.find((opt) => opt.value === type);
  return matched?.label || 'Short Text';
}

export function resolveFormFieldWidth(
  template: Pick<ApplicationFormTemplate, 'fieldWidths'>,
  fieldKey: string,
  fallback: ApplicationFormFieldWidth = 'half'
): ApplicationFormFieldWidth {
  return template.fieldWidths?.[fieldKey] || fallback;
}

export function getFieldWidthColSpanClass(width?: ApplicationFormFieldWidth): string {
  return width === 'full' ? 'sm:col-span-2' : 'sm:col-span-1';
}

export type OrderedFormFieldItem =
  | {
      kind: 'standard';
      key: StandardOptionalFieldKey;
      meta: StandardOptionalFieldMeta;
      required: boolean;
      width: ApplicationFormFieldWidth;
    }
  | {
      kind: 'custom';
      key: string;
      field: ApplicationFormCustomField;
      required: boolean;
      width: ApplicationFormFieldWidth;
    };

/**
 * Returns active optional standard fields + custom screening questions sorted
 * deterministically according to `template.fieldOrder`, appending newly enabled items at the end.
 */
export function resolveOrderedFormEntries(
  template: Partial<ApplicationFormTemplate>
): OrderedFormFieldItem[] {
  const byKey = new Map<string, OrderedFormFieldItem>();
  const defaultKeys: string[] = [];

  for (const meta of STANDARD_OPTIONAL_FORM_FIELDS) {
    if (!isStandardFieldIncluded(template, meta)) continue;
    defaultKeys.push(meta.key);
    byKey.set(meta.key, {
      kind: 'standard',
      key: meta.key,
      meta,
      required: isStandardFieldRequired(template, meta),
      width: resolveFormFieldWidth(
        { fieldWidths: template.fieldWidths },
        meta.key,
        meta.defaultWidth
      ),
    });
  }

  for (const cf of template.customFields || []) {
    if (!cf?.key || byKey.has(cf.key)) continue;
    defaultKeys.push(cf.key);
    byKey.set(cf.key, {
      kind: 'custom',
      key: cf.key,
      field: cf,
      required: Boolean(cf.required),
      width: cf.width || (cf.type === 'RICH_TEXT' || cf.type === 'TEXTAREA' ? 'full' : 'half'),
    });
  }

  const ordered: OrderedFormFieldItem[] = [];
  const seen = new Set<string>();

  for (const rawKey of template.fieldOrder || []) {
    const item = byKey.get(rawKey);
    if (!item || seen.has(rawKey)) continue;
    seen.add(rawKey);
    ordered.push(item);
  }

  for (const key of defaultKeys) {
    if (seen.has(key)) continue;
    const item = byKey.get(key);
    if (item) {
      seen.add(key);
      ordered.push(item);
    }
  }

  return ordered;
}

export const DEFAULT_APPLICATION_FORMS: ApplicationFormTemplate[] = [
  {
    id: 'form-standard-default',
    name: 'Direct Candidate Standard Form',
    description: 'Default intake form for direct candidates with role title, expected rate, and availability.',
    heading: 'Apply for This Position',
    subheading:
      'Upload your resume and share your contact information, work authorization, and availability.',
    isDefault: true,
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
    fieldWidths: { resume: 'full' },
    fieldOrder: ['resume', 'fullName', 'email', 'phone', 'workAuth', 'currentTitle', 'expectedRate', 'noticePeriod'],
    customFieldKeys: [],
  },
  {
    id: 'form-direct-candidate',
    name: 'Direct Candidate Quick Apply',
    description: 'Streamlined candidate-only form with required title, availability, and optional LinkedIn URL.',
    heading: 'Apply Directly for This Position',
    subheading:
      'Upload your resume and share your contact information, work authorization, and availability.',
    isDefault: false,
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
    requireCurrentTitle: true,
    includeExpectedRate: true,
    requireExpectedRate: false,
    includeVendorName: false,
    requireVendorName: false,
    includeNoticePeriod: true,
    requireNoticePeriod: true,
    includeLinkedinUrl: true,
    requireLinkedinUrl: false,
    fieldWidths: { resume: 'full' },
    fieldOrder: ['resume', 'fullName', 'email', 'phone', 'workAuth', 'currentTitle', 'expectedRate', 'noticePeriod', 'linkedinUrl'],
    customFieldKeys: [],
  },
  {
    id: 'form-c2c-partner',
    name: 'Partner / C2C Vendor Submittal',
    description: 'Default submittal form for partner agencies with C2C hourly rate, availability, and multi-CV intake.',
    heading: 'Partner Vendor Consultant Submittal',
    subheading:
      'Submit your bench consultant(s) with C2C hourly rate, work authorization, availability, and resumes.',
    isDefault: true,
    isVendorForm: true,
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
    requireCurrentTitle: true,
    includeExpectedRate: true,
    requireExpectedRate: true,
    includeVendorName: true,
    requireVendorName: true,
    includeNoticePeriod: true,
    requireNoticePeriod: true,
    includeLinkedinUrl: false,
    requireLinkedinUrl: false,
    fieldWidths: { resume: 'full', vendorName: 'full' },
    fieldOrder: ['vendorName', 'resume', 'fullName', 'email', 'phone', 'workAuth', 'currentTitle', 'expectedRate', 'noticePeriod'],
    customFieldKeys: [],
  },
  {
    id: 'form-vendor-quick',
    name: 'Partner Vendor Quick Drop',
    description: 'Fast partner agency intake form requiring only core consultant details and CVs.',
    heading: 'Quick Vendor Consultant Submittal',
    subheading:
      'Attach one or more consultant resumes to submit them directly under your partner vendor account.',
    isDefault: false,
    isVendorForm: true,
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
    includeVendorName: true,
    requireVendorName: true,
    includeNoticePeriod: true,
    requireNoticePeriod: false,
    includeLinkedinUrl: false,
    requireLinkedinUrl: false,
    fieldWidths: { resume: 'full', vendorName: 'full' },
    fieldOrder: ['vendorName', 'resume', 'fullName', 'email', 'phone', 'workAuth', 'currentTitle', 'expectedRate', 'noticePeriod'],
    customFieldKeys: [],
  },
];

export function resolveCategoryDefaultForm(
  forms: ApplicationFormTemplate[],
  isVendorForm: boolean
): ApplicationFormTemplate {
  const categoryForms = forms.filter((f) => Boolean(f.isVendorForm) === isVendorForm);
  if (categoryForms.length > 0) {
    return categoryForms.find((f) => f.isDefault) || categoryForms[0];
  }
  const fallbackCategory = DEFAULT_APPLICATION_FORMS.filter(
    (f) => Boolean(f.isVendorForm) === isVendorForm
  );
  return fallbackCategory.find((f) => f.isDefault) || fallbackCategory[0] || DEFAULT_APPLICATION_FORMS[0];
}

/**
 * Builds deduplicated select options and effective selection state for a form channel picker,
 * folding the category's default template into a single "(Default)" entry.
 */
export function buildFormTemplateSelectConfig(
  forms: ApplicationFormTemplate[],
  defaultForm: ApplicationFormTemplate,
  explicitFormId?: string | null
): {
  selectedValue: string;
  isCustomOverride: boolean;
  options: Array<{ value: string; label: string }>;
} {
  const uniqueOtherForms: ApplicationFormTemplate[] = [];
  const seenIds = new Set<string>([defaultForm.id]);
  for (const form of forms) {
    if (!form?.id || seenIds.has(form.id)) continue;
    seenIds.add(form.id);
    uniqueOtherForms.push(form);
  }

  const normalizedExplicitId = String(explicitFormId || '').trim();
  const isCustomOverride = Boolean(
    normalizedExplicitId && uniqueOtherForms.some((f) => f.id === normalizedExplicitId)
  );

  return {
    selectedValue: isCustomOverride ? normalizedExplicitId : '',
    isCustomOverride,
    options: [
      {
        value: '',
        label: `${defaultForm.name} (Default)`,
      },
      ...uniqueOtherForms.map((f) => ({
        value: f.id,
        label: f.name,
      })),
    ],
  };
}

export interface FormFieldSummaryChip {
  label: string;
  required: boolean;
  isCustom?: boolean;
}

export function summarizeFormTemplateFields(
  template: ApplicationFormTemplate,
  customFieldsLookup?: Array<{ key?: string; name: string; required?: boolean }>
): FormFieldSummaryChip[] {
  const chips: FormFieldSummaryChip[] = [];

  const orderedEntries = resolveOrderedFormEntries(template);
  for (const entry of orderedEntries) {
    if (entry.kind === 'standard') {
      const shortLabels: Record<StandardOptionalFieldKey, string> = {
        resume: 'Resume / CV',
        fullName: 'Full Name',
        email: 'Email',
        phone: 'Phone',
        workAuth: 'Work Auth',
        currentTitle: 'Current Title',
        expectedRate: 'Expected Rate',
        vendorName: 'Vendor Agency',
        noticePeriod: 'Availability / Notice',
        linkedinUrl: 'LinkedIn URL',
      };
      chips.push({
        label: shortLabels[entry.key],
        required: entry.required,
      });
    } else {
      chips.push({
        label: entry.field.name,
        required: entry.required,
        isCustom: true,
      });
    }
  }

  for (const key of template.customFieldKeys || []) {
    if ((template.customFields || []).some((cf) => cf.key === key)) continue;
    const matched = customFieldsLookup?.find((f) => f.key === key || f.name === key);
    chips.push({
      label: matched?.name || key.replace(/_\d+$/, '').replace(/_/g, ' '),
      required: Boolean(matched?.required),
      isCustom: true,
    });
  }

  return chips;
}
