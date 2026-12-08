import { CustomQuestionFieldType } from '../types';
import { getMissingFieldLabels } from './formValidation';
import { isRichTextEmpty } from './richText';

export const MAX_VENDOR_BATCH_CVS = 10;
export const PUBLIC_EMAIL_FORMAT_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export interface BatchFormCustomFieldMeta {
  key: string;
  name: string;
  type: CustomQuestionFieldType;
  required: boolean;
}

export interface BatchFormTemplateRules {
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
  customFields?: BatchFormCustomFieldMeta[];
}

export interface VendorBatchCandidateDraft {
  localId: string;
  file: File | null;
  fileKey: string;
  parsing: boolean;
  parseChecked?: boolean;
  autoFilled: boolean;
  parseError?: string;
  status: 'draft' | 'submitting' | 'submitted' | 'failed';
  submitError?: string;
  submittedId?: string;
  fullName: string;
  email: string;
  phone: string;
  workAuth: string;
  currentTitle: string;
  submittedRate: string;
  noticePeriod: string;
  linkedinUrl: string;
  customFieldValues: Record<string, string>;
}

export function buildBatchFileKey(file: Pick<File, 'name' | 'size' | 'lastModified'>): string {
  return `${String(file.name || '').trim().toLowerCase()}::${file.size}::${file.lastModified}`;
}

export function inferNameFromCvFilename(fileName: string): string {
  const stem = String(fileName || '')
    .replace(/\.[^.]+$/, '')
    .replace(/(?:_|-|\s)+(?:resume|cv|profile|updated|latest|final|\d{4})$/gi, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return stem;
}

export function mergePickedVendorFiles(params: {
  existingFileKeys: Array<string | null | undefined>;
  activeCount: number;
  pickedFiles: File[];
  validateFile: (file: File) => string | null;
  maxFiles?: number;
}): {
  accepted: File[];
  skippedErrors: string[];
  duplicateCount: number;
  truncatedCount: number;
} {
  const maxFiles = params.maxFiles ?? MAX_VENDOR_BATCH_CVS;
  const seenKeys = new Set(
    params.existingFileKeys.filter((k): k is string => Boolean(k))
  );
  const accepted: File[] = [];
  const skippedErrors: string[] = [];
  let duplicateCount = 0;
  let truncatedCount = 0;

  for (const file of params.pickedFiles) {
    const err = params.validateFile(file);
    if (err) {
      skippedErrors.push(`${file.name}: ${err}`);
      continue;
    }
    const key = buildBatchFileKey(file);
    if (seenKeys.has(key)) {
      duplicateCount += 1;
      continue;
    }
    if (params.activeCount + accepted.length >= maxFiles) {
      truncatedCount += 1;
      continue;
    }
    seenKeys.add(key);
    accepted.push(file);
  }

  return { accepted, skippedErrors, duplicateCount, truncatedCount };
}

export function findDuplicateBatchEmails(
  items: Array<{ email: string }>
): Set<string> {
  const counts = new Map<string, number>();
  for (const item of items) {
    const clean = String(item.email || '').trim().toLowerCase();
    if (!clean) continue;
    counts.set(clean, (counts.get(clean) || 0) + 1);
  }
  const dups = new Set<string>();
  for (const [email, count] of counts.entries()) {
    if (count > 1) dups.add(email);
  }
  return dups;
}

export function getVendorCandidateMissingFields(
  item: VendorBatchCandidateDraft,
  formTemplate: BatchFormTemplateRules,
  effectiveVendorName: string
): string[] {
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
  const trimmedEmail = item.email.trim();

  return getMissingFieldLabels([
    ...(requireResume
      ? [{ label: 'Resume / CV File', valid: Boolean(item.file) }]
      : []),
    ...(requireFullName
      ? [{ label: 'Full Name', valid: item.fullName.trim().length >= 2 }]
      : []),
    ...(requireEmail
      ? [{ label: 'Email', valid: PUBLIC_EMAIL_FORMAT_RE.test(trimmedEmail) }]
      : trimmedEmail
        ? [{ label: 'Email', valid: PUBLIC_EMAIL_FORMAT_RE.test(trimmedEmail) }]
        : []),
    ...(requirePhone
      ? [{ label: 'Phone', valid: item.phone.trim().length >= 6 }]
      : []),
    ...(requireWorkAuth
      ? [{ label: 'Work Authorization', valid: item.workAuth.trim().length >= 2 }]
      : []),
    ...(formTemplate.includeCurrentTitle && formTemplate.requireCurrentTitle
      ? [{ label: 'Current Title / Role', valid: Boolean(item.currentTitle.trim()) }]
      : []),
    ...(formTemplate.includeExpectedRate && formTemplate.requireExpectedRate
      ? [{ label: 'Expected Hourly Rate', valid: Boolean(item.submittedRate.trim()) }]
      : []),
    ...(formTemplate.includeVendorName && formTemplate.requireVendorName
      ? [{ label: 'Partner / Vendor Agency Name', valid: Boolean(effectiveVendorName.trim()) }]
      : []),
    ...(formTemplate.includeNoticePeriod && formTemplate.requireNoticePeriod
      ? [{ label: 'Availability / Notice Period', valid: Boolean(item.noticePeriod.trim()) }]
      : []),
    ...(formTemplate.includeLinkedinUrl && formTemplate.requireLinkedinUrl
      ? [{ label: 'LinkedIn Profile URL', valid: Boolean(item.linkedinUrl.trim()) }]
      : []),
    ...(formTemplate.customFields || [])
      .filter((cf) => cf.required)
      .map((cf) => {
        const val = item.customFieldValues[cf.key] || '';
        return {
          label: cf.name,
          valid: cf.type === 'RICH_TEXT' ? !isRichTextEmpty(val) : Boolean(val.trim()),
        };
      }),
  ]);
}
