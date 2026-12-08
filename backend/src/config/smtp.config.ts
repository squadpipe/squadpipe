import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import { prisma } from './prisma.config';
import { cvStorageService } from '../services/cvStorage.service';
import { sanitizePublicSummaryHtml } from '../utils/publicSummary';

export type FormFieldWidth = 'half' | 'full';

export type CustomQuestionFieldType =
  | 'TEXT'
  | 'TEXTAREA'
  | 'RICH_TEXT'
  | 'NUMBER'
  | 'DATE'
  | 'BOOLEAN'
  | 'DROPDOWN'
  | 'MULTISELECT'
  | 'EMAIL'
  | 'PHONE'
  | 'URL';

const VALID_CUSTOM_QUESTION_TYPES = new Set<CustomQuestionFieldType>([
  'TEXT',
  'TEXTAREA',
  'RICH_TEXT',
  'NUMBER',
  'DATE',
  'BOOLEAN',
  'DROPDOWN',
  'MULTISELECT',
  'EMAIL',
  'PHONE',
  'URL',
]);

export interface ApplicationFormCustomField {
  key: string;
  name: string;
  type: CustomQuestionFieldType;
  required: boolean;
  width?: FormFieldWidth;
  options?: string[];
}

export interface ApplicationFormTemplate {
  id: string;
  name: string;
  description: string;
  heading: string;
  subheading: string;
  isDefault: boolean;
  isVendorForm?: boolean;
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
  fieldWidths?: Record<string, FormFieldWidth>;
  fieldOrder?: string[];
  customFieldKeys: string[];
  customFields?: ApplicationFormCustomField[];
  updatedAt: string;
}

const STANDARD_FORM_FLAG_SPECS = [
  { includeKey: 'includeResume', requireKey: 'requireResume', defaultInclude: true, defaultRequire: true },
  { includeKey: 'includeFullName', requireKey: 'requireFullName', defaultInclude: true, defaultRequire: true },
  { includeKey: 'includeEmail', requireKey: 'requireEmail', defaultInclude: true, defaultRequire: true },
  { includeKey: 'includePhone', requireKey: 'requirePhone', defaultInclude: true, defaultRequire: true },
  { includeKey: 'includeWorkAuth', requireKey: 'requireWorkAuth', defaultInclude: true, defaultRequire: true },
  { includeKey: 'includeCurrentTitle', requireKey: 'requireCurrentTitle', defaultInclude: true, defaultRequire: false },
  { includeKey: 'includeExpectedRate', requireKey: 'requireExpectedRate', defaultInclude: true, defaultRequire: false },
  { includeKey: 'includeVendorName', requireKey: 'requireVendorName', defaultInclude: false, defaultRequire: false },
  { includeKey: 'includeNoticePeriod', requireKey: 'requireNoticePeriod', defaultInclude: false, defaultRequire: false },
  { includeKey: 'includeLinkedinUrl', requireKey: 'requireLinkedinUrl', defaultInclude: false, defaultRequire: false },
] as const;

export function resolveStandardFormFlags(
  source: Record<string, any> = {},
  fallback?: Partial<ApplicationFormTemplate>
) {
  const out: Record<string, boolean> = {};
  for (const spec of STANDARD_FORM_FLAG_SPECS) {
    const rawInclude = source[spec.includeKey];
    const fallbackInclude = fallback?.[spec.includeKey];
    const includeVal =
      rawInclude !== undefined
        ? Boolean(rawInclude)
        : fallbackInclude !== undefined
          ? Boolean(fallbackInclude)
          : spec.defaultInclude;

    const rawRequire = source[spec.requireKey];
    const fallbackRequire = fallback?.[spec.requireKey];
    const requireVal =
      rawRequire !== undefined
        ? Boolean(rawRequire)
        : fallbackRequire !== undefined
          ? Boolean(fallbackRequire)
          : spec.defaultRequire;

    out[spec.includeKey] = includeVal;
    out[spec.requireKey] = Boolean(includeVal && requireVal);
  }
  return out as Pick<
    ApplicationFormTemplate,
    | 'includeResume'
    | 'requireResume'
    | 'includeFullName'
    | 'requireFullName'
    | 'includeEmail'
    | 'requireEmail'
    | 'includePhone'
    | 'requirePhone'
    | 'includeWorkAuth'
    | 'requireWorkAuth'
    | 'includeCurrentTitle'
    | 'requireCurrentTitle'
    | 'includeExpectedRate'
    | 'requireExpectedRate'
    | 'includeVendorName'
    | 'requireVendorName'
    | 'includeNoticePeriod'
    | 'requireNoticePeriod'
    | 'includeLinkedinUrl'
    | 'requireLinkedinUrl'
  >;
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
    updatedAt: '2026-01-01T00:00:00.000Z',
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
    updatedAt: '2026-01-01T00:00:00.000Z',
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
    updatedAt: '2026-01-01T00:00:00.000Z',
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
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export type TenantDataRegion = 'US' | 'UK' | 'IN';

export interface GeneralSettings {
  agencyName: string;
  legalEntityName: string;
  website: string;
  supportEmail: string;
  supportPhone: string;
  headquarters: string;
  organizationLogo?: string;
  organizationLogoStorageUri?: string;
  organizationLogoHash?: string;
  timezone: string;
  dateFormat: string;
  currency: string;
  defaultPaymentTerms: string;
  standardMonthlyHours: number;
  maskRatesByDefault: boolean;
  requirePoForPlacement: boolean;
  dataRegion?: TenantDataRegion;
  candidateRetentionDays?: number;
  grievanceEmail?: string;
  onboardingCompleted?: boolean;
  applicationForms?: ApplicationFormTemplate[];
}

export interface SmtpSettings {
  enabled: boolean;
  host: string;
  port: number;
  encryption: 'STARTTLS' | 'SSL' | 'NONE';
  username: string;
  password: string;
  fromName: string;
  fromEmail: string;
  replyToEmail: string;
}

export function isSmtpConfigured(smtp?: Partial<SmtpSettings> | null): boolean {
  if (!smtp) return false;
  return Boolean(
    smtp.enabled &&
      smtp.host?.trim() &&
      smtp.username?.trim() &&
      smtp.password?.trim() &&
      smtp.fromEmail?.trim()
  );
}

export interface TenantSettingsBundle {
  general: GeneralSettings;
}

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  agencyName: '',
  legalEntityName: '',
  website: '',
  supportEmail: '',
  supportPhone: '',
  headquarters: '',
  organizationLogo: '',
  organizationLogoStorageUri: '',
  organizationLogoHash: '',
  timezone: '',
  dateFormat: 'MM/DD/YYYY',
  currency: 'USD ($)',
  defaultPaymentTerms: 'Net 30 Days',
  standardMonthlyHours: 160,
  maskRatesByDefault: true,
  requirePoForPlacement: false,
  dataRegion: 'US',
  candidateRetentionDays: 365,
  grievanceEmail: '',
};

const settingsMemoryCache = new Map<string, TenantSettingsBundle>();
const logoHydrationCache = new Map<string, string>();
const MAX_LOGO_HYDRATION_CACHE = 32;

function cacheHydratedLogo(storageUri: string, dataUrl: string): void {
  if (!storageUri || !dataUrl) return;
  if (logoHydrationCache.size >= MAX_LOGO_HYDRATION_CACHE && !logoHydrationCache.has(storageUri)) {
    const oldestKey = logoHydrationCache.keys().next().value;
    if (oldestKey) logoHydrationCache.delete(oldestKey);
  }
  logoHydrationCache.set(storageUri, dataUrl);
}

export function clearTenantSettingsCache(tenantId = 'squadpipe-agency'): void {
  const key = tenantId || 'squadpipe-agency';
  const existingUri = settingsMemoryCache.get(key)?.general?.organizationLogoStorageUri;
  if (existingUri) {
    logoHydrationCache.delete(existingUri);
  }
  settingsMemoryCache.delete(key);
}
let tableInitialized = false;

async function ensureTenantSettingsTable() {
  if (tableInitialized) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS tenant_settings (
      tenant_id TEXT PRIMARY KEY,
      general_config JSONB NOT NULL DEFAULT '{}'::jsonb,
      ai_config JSONB NOT NULL DEFAULT '{}'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE tenant_settings ADD COLUMN IF NOT EXISTS ai_config JSONB NOT NULL DEFAULT '{}'::jsonb
  `);
  await prisma.$executeRawUnsafe(`
    ALTER TABLE tenant_settings DROP COLUMN IF EXISTS smtp_config
  `);
  tableInitialized = true;
}

export function normalizeTenantDataRegion(raw?: unknown): TenantDataRegion {
  const clean = String(raw || '').trim().toUpperCase();
  if (clean === 'UK' || clean === 'GB' || clean === 'EU' || clean === 'LONDON' || clean.startsWith('EU-')) {
    return 'UK';
  }
  if (clean === 'IN' || clean === 'INDIA' || clean === 'MUMBAI' || clean.startsWith('AP-SOUTH')) {
    return 'IN';
  }
  return 'US';
}

export function resolveDeploymentDataRegion(env: NodeJS.ProcessEnv = process.env): TenantDataRegion {
  const explicit = (env.DEPLOYMENT_REGION || env.APP_REGION || env.DATA_REGION || '').trim();
  if (explicit) {
    return normalizeTenantDataRegion(explicit);
  }

  const awsRegion = (env.AWS_S3_REGION || env.AWS_REGION || '').trim().toLowerCase();
  if (awsRegion.startsWith('ap-south')) return 'IN';
  if (awsRegion.startsWith('eu-')) return 'UK';
  if (awsRegion.startsWith('us-')) return 'US';

  const r2Jurisdiction = (env.CLOUDFLARE_R2_JURISDICTION || env.R2_JURISDICTION || '').trim().toLowerCase();
  if (r2Jurisdiction === 'eu') return 'UK';
  if (r2Jurisdiction === 'us') return 'US';

  const r2Endpoint = (env.CLOUDFLARE_R2_ENDPOINT || env.R2_ENDPOINT || '').trim().toLowerCase();
  if (r2Endpoint.includes('.eu.r2.')) return 'UK';
  if (r2Endpoint.includes('.us.r2.')) return 'US';

  return 'US';
}

export function resolveEnvCandidateRetentionDays(env: NodeJS.ProcessEnv = process.env): number {
  return normalizeCandidateRetentionDays(env.CANDIDATE_RETENTION_DAYS);
}

export function resolveEnvGrievanceEmail(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PRIVACY_GRIEVANCE_EMAIL || '').trim().toLowerCase();
}

export function resolveEnvPrivacyPolicyUrl(env: NodeJS.ProcessEnv = process.env): string {
  return (env.PRIVACY_POLICY_URL || '').trim() || 'https://squadpipe.com/privacy-policy';
}

export function normalizeCandidateRetentionDays(raw?: unknown): number {
  const parsed = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(parsed)) return 365;
  return Math.max(30, Math.min(1825, parsed));
}

async function hydrateOrganizationLogo(general: GeneralSettings): Promise<GeneralSettings> {
  const storageUri = String(general.organizationLogoStorageUri || '').trim();
  if (!storageUri) {
    return {
      ...general,
      organizationLogo: String(general.organizationLogo || '').trim(),
    };
  }

  const cachedDataUrl = logoHydrationCache.get(storageUri);
  if (cachedDataUrl) {
    return {
      ...general,
      organizationLogo: cachedDataUrl,
    };
  }

  try {
    const downloaded = await cvStorageService.downloadTenantLogo(storageUri);
    cacheHydratedLogo(storageUri, downloaded.dataUrl);
    return {
      ...general,
      organizationLogo: downloaded.dataUrl,
    };
  } catch (err) {
    console.warn(`Unable to hydrate organization logo from ${storageUri}:`, err);
    return {
      ...general,
      organizationLogo: String(general.organizationLogo || '').trim(),
    };
  }
}

async function resolveTenantBrandDefaults(
  tenantId: string,
  general: GeneralSettings
): Promise<TenantSettingsBundle> {
  let resolvedAgencyName = (general.agencyName || '').trim();
  if (!resolvedAgencyName) {
    try {
      const owner = await prisma.user.findFirst({
        where: { tenantId },
        orderBy: { createdAt: 'asc' },
        select: { agencyName: true },
      });
      resolvedAgencyName = owner?.agencyName?.trim() || 'SquadPipe Staffing';
    } catch {
      resolvedAgencyName = 'SquadPipe Staffing';
    }
  }

  const hydrated = await hydrateOrganizationLogo({
    ...general,
    agencyName: resolvedAgencyName,
    // Region & baseline compliance defaults always come from the server's .env (not tenant input)
    dataRegion: resolveDeploymentDataRegion(),
    candidateRetentionDays: resolveEnvCandidateRetentionDays(),
    grievanceEmail: resolveEnvGrievanceEmail() || general.supportEmail || '',
    // Existing/legacy tenant settings without this flag treat onboarding as completed
    onboardingCompleted:
      general.onboardingCompleted !== undefined ? Boolean(general.onboardingCompleted) : true,
  });

  return {
    general: hydrated,
  };
}

export async function getTenantSettings(tenantId = 'squadpipe-agency'): Promise<TenantSettingsBundle> {
  const key = tenantId || 'squadpipe-agency';
  try {
    await ensureTenantSettingsTable();
    const rows = await prisma.$queryRawUnsafe<
      Array<{ general_config: Partial<GeneralSettings> }>
    >(
      `SELECT general_config FROM tenant_settings WHERE tenant_id = $1 LIMIT 1`,
      key
    );

    if (rows && rows.length > 0) {
      const bundle = await resolveTenantBrandDefaults(key, {
        ...DEFAULT_GENERAL_SETTINGS,
        ...(rows[0].general_config || {}),
      });
      settingsMemoryCache.set(key, bundle);
      return bundle;
    }

    const initialBundle = await resolveTenantBrandDefaults(key, { ...DEFAULT_GENERAL_SETTINGS });
    await prisma.$executeRawUnsafe(
      `INSERT INTO tenant_settings (tenant_id, general_config, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (tenant_id) DO NOTHING`,
      key,
      JSON.stringify(initialBundle.general)
    );
    settingsMemoryCache.set(key, initialBundle);
    return initialBundle;
  } catch (err) {
    console.warn('getTenantSettings fallback to cache:', err);
    const cachedGeneral = settingsMemoryCache.get(key)?.general;
    const baseGeneral = cachedGeneral ? { ...cachedGeneral } : { ...DEFAULT_GENERAL_SETTINGS };
    return {
      general: {
        ...baseGeneral,
        dataRegion: resolveDeploymentDataRegion(),
        candidateRetentionDays: resolveEnvCandidateRetentionDays(),
        grievanceEmail:
          resolveEnvGrievanceEmail() || baseGeneral.supportEmail || baseGeneral.grievanceEmail || '',
      },
    };
  }
}

const MAX_ORGANIZATION_LOGO_CHARS = 750_000;
const ORGANIZATION_LOGO_DATA_URL_RE =
  /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i;

function parseOrganizationLogoDataUrl(dataUrl: string): {
  buffer: Buffer;
  contentType: string;
  sha256: string;
} {
  const match = ORGANIZATION_LOGO_DATA_URL_RE.exec(dataUrl);
  if (!match) {
    throw Object.assign(
      new Error('Organization logo must be a valid PNG, JPEG, or WebP image.'),
      { statusCode: 400 }
    );
  }
  const rawMime = match[1].toLowerCase();
  const contentType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0) {
    throw Object.assign(
      new Error('Organization logo image payload cannot be empty.'),
      { statusCode: 400 }
    );
  }
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  return { buffer, contentType, sha256 };
}

/**
 * Validates and normalizes an uploaded raster organization logo Data URL.
 * Returns `undefined` when omitted (preserving the existing logo on partial updates),
 * `""` when explicitly cleared, or the validated base64 image string.
 */
export function sanitizeOrganizationLogo(raw: unknown): string | undefined {
  if (raw === undefined) return undefined;
  if (raw === null) return '';
  const trimmed = String(raw).trim();
  if (!trimmed) return '';
  if (trimmed.length > MAX_ORGANIZATION_LOGO_CHARS) {
    throw Object.assign(
      new Error('Organization logo is too large after optimization. Please upload an image under 500 KB.'),
      { statusCode: 400 }
    );
  }
  if (!ORGANIZATION_LOGO_DATA_URL_RE.test(trimmed)) {
    throw Object.assign(
      new Error('Organization logo must be a valid PNG, JPEG, or WebP image.'),
      { statusCode: 400 }
    );
  }
  return trimmed;
}

export async function saveGeneralSettings(
  tenantId: string,
  partial: Partial<GeneralSettings>
): Promise<GeneralSettings> {
  const key = tenantId || 'squadpipe-agency';
  const current = await getTenantSettings(key);
  const sanitizedLogo = sanitizeOrganizationLogo(partial.organizationLogo);
  const {
    dataRegion: _ignoredRegion,
    candidateRetentionDays: _ignoredRetention,
    grievanceEmail: _ignoredGrievance,
    organizationLogo: _ignoredLogo,
    organizationLogoStorageUri: _ignoredLogoUri,
    organizationLogoHash: _ignoredLogoHash,
    ...safeTenantPartial
  } = partial;

  let nextLogoUri = String(current.general.organizationLogoStorageUri || '').trim();
  let nextLogoHash = String(current.general.organizationLogoHash || '').trim();
  let nextHydratedLogo = String(current.general.organizationLogo || '').trim();

  if (sanitizedLogo === '') {
    if (nextLogoUri) {
      logoHydrationCache.delete(nextLogoUri);
    }
    nextLogoUri = '';
    nextLogoHash = '';
    nextHydratedLogo = '';
  } else if (sanitizedLogo !== undefined) {
    const parsedLogo = parseOrganizationLogoDataUrl(sanitizedLogo);
    if (nextLogoUri && nextLogoHash && parsedLogo.sha256 === nextLogoHash) {
      // Unchanged binary logo — keep existing file under tenants/<tenantId>/logo/
      nextHydratedLogo = sanitizedLogo;
      cacheHydratedLogo(nextLogoUri, sanitizedLogo);
    } else {
      const uploaded = await cvStorageService.uploadTenantLogo(
        { buffer: parsedLogo.buffer, contentType: parsedLogo.contentType },
        key
      );
      if (nextLogoUri && nextLogoUri !== uploaded.storageUri) {
        logoHydrationCache.delete(nextLogoUri);
      }
      nextLogoUri = uploaded.storageUri;
      nextLogoHash = parsedLogo.sha256;
      nextHydratedLogo = sanitizedLogo;
      cacheHydratedLogo(uploaded.storageUri, sanitizedLogo);
    }
  }

  const persistedGeneral: GeneralSettings = {
    ...current.general,
    ...safeTenantPartial,
    // Store only the tenant storage reference & digest in DB JSONB; keep raw image out of Postgres
    organizationLogo: '',
    organizationLogoStorageUri: nextLogoUri,
    organizationLogoHash: nextLogoHash,
    standardMonthlyHours: Number(partial.standardMonthlyHours ?? current.general.standardMonthlyHours) || 160,
    maskRatesByDefault:
      partial.maskRatesByDefault !== undefined
        ? Boolean(partial.maskRatesByDefault)
        : current.general.maskRatesByDefault,
    requirePoForPlacement:
      partial.requirePoForPlacement !== undefined
        ? Boolean(partial.requirePoForPlacement)
        : current.general.requirePoForPlacement,
    dataRegion: resolveDeploymentDataRegion(),
    candidateRetentionDays: resolveEnvCandidateRetentionDays(),
    grievanceEmail: resolveEnvGrievanceEmail() || String(partial.supportEmail ?? current.general.supportEmail ?? '').trim().toLowerCase(),
    onboardingCompleted:
      partial.onboardingCompleted !== undefined
        ? Boolean(partial.onboardingCompleted)
        : current.general.onboardingCompleted !== undefined
        ? Boolean(current.general.onboardingCompleted)
        : true,
  };
  await ensureTenantSettingsTable();
  await prisma.$executeRawUnsafe(
    `INSERT INTO tenant_settings (tenant_id, general_config, updated_at)
     VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (tenant_id) DO UPDATE SET general_config = $2::jsonb, updated_at = NOW()`,
    key,
    JSON.stringify(persistedGeneral)
  );
  if (persistedGeneral.agencyName?.trim()) {
    try {
      await prisma.user.updateMany({
        where: { tenantId: key },
        data: { agencyName: persistedGeneral.agencyName.trim() },
      });
    } catch {
      // Ignore if DB user sync is not available in unit/mock contexts
    }
  }
  const hydratedGeneral: GeneralSettings = {
    ...persistedGeneral,
    organizationLogo: nextHydratedLogo,
  };
  settingsMemoryCache.set(key, { general: hydratedGeneral });
  return hydratedGeneral;
}

export function normalizeApplicationForms(
  rawForms?: ApplicationFormTemplate[] | null
): ApplicationFormTemplate[] {
  const source =
    Array.isArray(rawForms) && rawForms.length > 0
      ? rawForms
      : DEFAULT_APPLICATION_FORMS;

  const normalized: ApplicationFormTemplate[] = source.map((item, idx) => ({
    id: String(item.id || `form-${idx + 1}`).trim(),
    name: String(item.name || 'Application Form').trim(),
    description: String(item.description || '').trim(),
    heading:
      typeof item.heading === 'string'
        ? item.heading.trim()
        : 'Submit Candidate Profile & Resume',
    subheading: sanitizePublicSummaryHtml(
      typeof item.subheading === 'string' ? item.subheading : ''
    ),
    isDefault: Boolean(item.isDefault),
    isVendorForm: Boolean(item.isVendorForm),
    ...resolveStandardFormFlags(item),
    fieldWidths: (() => {
      const widths: Record<string, FormFieldWidth> = {};
      if (item.fieldWidths && typeof item.fieldWidths === 'object') {
        for (const [k, v] of Object.entries(item.fieldWidths)) {
          const cleanKey = String(k || '').trim();
          if (!cleanKey) continue;
          widths[cleanKey] = String(v).toLowerCase() === 'full' ? 'full' : 'half';
        }
      }
      if (!widths.resume) widths.resume = 'full';
      if (!widths.vendorName) widths.vendorName = 'full';
      return widths;
    })(),
    fieldOrder: Array.isArray(item.fieldOrder)
      ? Array.from(
          new Set(
            item.fieldOrder
              .map((k: any) => String(k || '').trim())
              .filter(Boolean)
          )
        )
      : undefined,
    customFieldKeys: Array.isArray(item.customFieldKeys)
      ? item.customFieldKeys.map((k) => String(k).trim()).filter(Boolean)
      : [],
    customFields: Array.isArray(item.customFields)
      ? item.customFields
          .map((cf: any, cfIdx: number) => {
            const name = String(cf?.name || cf?.label || '').trim();
            if (!name) return null;
            const rawKey =
              String(cf?.key || '')
                .trim()
                .replace(/[^a-zA-Z0-9_]/g, '_') ||
              `cf_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${cfIdx + 1}`;
            const rawType = String(cf?.type || 'TEXT').toUpperCase() as CustomQuestionFieldType;
            const type: ApplicationFormCustomField['type'] = VALID_CUSTOM_QUESTION_TYPES.has(
              rawType
            )
              ? rawType
              : 'TEXT';
            const width: FormFieldWidth =
              String(cf?.width || '').toLowerCase() === 'full'
                ? 'full'
                : String(cf?.width || '').toLowerCase() === 'half'
                  ? 'half'
                  : type === 'RICH_TEXT' || type === 'TEXTAREA'
                    ? 'full'
                    : 'half';
            const normalizedField: ApplicationFormCustomField = {
              key: rawKey,
              name,
              type,
              required: Boolean(cf?.required),
              width,
              ...(Array.isArray(cf?.options) &&
              (type === 'DROPDOWN' || type === 'MULTISELECT')
                ? { options: cf.options.map((o: any) => String(o).trim()).filter(Boolean) }
                : {}),
            };
            return normalizedField;
          })
          .filter((cf): cf is ApplicationFormCustomField => Boolean(cf))
      : [],
    updatedAt: item.updatedAt || new Date().toISOString(),
  }));

  const firstDirectIdx = normalized.findIndex((f) => !f.isVendorForm);
  const directDefaultIdx = normalized.findIndex((f) => !f.isVendorForm && f.isDefault);
  const chosenDirectDefaultIdx = directDefaultIdx >= 0 ? directDefaultIdx : firstDirectIdx;

  const firstVendorIdx = normalized.findIndex((f) => Boolean(f.isVendorForm));
  const vendorDefaultIdx = normalized.findIndex((f) => Boolean(f.isVendorForm) && f.isDefault);
  const chosenVendorDefaultIdx = vendorDefaultIdx >= 0 ? vendorDefaultIdx : firstVendorIdx;

  return normalized.map((f, idx) => ({
    ...f,
    isDefault: f.isVendorForm ? idx === chosenVendorDefaultIdx : idx === chosenDirectDefaultIdx,
  }));
}

export function resolveCategoryDefaultFormTemplate(
  forms: ApplicationFormTemplate[],
  isVendorForm: boolean
): ApplicationFormTemplate {
  const inCategory = forms.filter((f) => Boolean(f.isVendorForm) === isVendorForm);
  if (inCategory.length > 0) {
    return inCategory.find((f) => f.isDefault) || inCategory[0];
  }
  const fallbackCategory = DEFAULT_APPLICATION_FORMS.filter(
    (f) => Boolean(f.isVendorForm) === isVendorForm
  );
  return fallbackCategory.find((f) => f.isDefault) || fallbackCategory[0] || DEFAULT_APPLICATION_FORMS[0];
}

export async function getApplicationForms(
  tenantId = 'squadpipe-agency'
): Promise<ApplicationFormTemplate[]> {
  const { general } = await getTenantSettings(tenantId);
  return normalizeApplicationForms(general.applicationForms);
}

export async function saveApplicationForms(
  tenantId: string,
  forms: ApplicationFormTemplate[]
): Promise<ApplicationFormTemplate[]> {
  const normalized = normalizeApplicationForms(forms);
  await saveGeneralSettings(tenantId, { applicationForms: normalized });
  return normalized;
}

export const createDynamicSmtpTransporter = (smtp: SmtpSettings) => {
  const secure = smtp.encryption === 'SSL' || Number(smtp.port) === 465;
  return nodemailer.createTransport({
    host: smtp.host.trim(),
    port: Number(smtp.port) || (secure ? 465 : 587),
    secure,
    ...(smtp.encryption === 'NONE' ? { ignoreTLS: true } : {}),
    auth: {
      user: smtp.username.trim(),
      pass: smtp.password,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
  });
};
