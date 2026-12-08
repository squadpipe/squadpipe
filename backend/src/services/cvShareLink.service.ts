import crypto from 'node:crypto';
import { getJwtAccessSecret } from '../config/jwt.config';
import { prisma } from '../config/prisma.config';
import { getTenantSettings } from '../config/smtp.config';
import { cvStorageService, type DownloadedCvResult } from './cvStorage.service';

export type SharedCvDocType = 'profile' | 'masked_profile' | 'original';

export interface ShortShareLinkRecord {
  code: string;
  submissionId: string;
  tenantId: string;
  docType: SharedCvDocType;
  includeRate: boolean;
  expiresAt: Date | string | number;
}

export interface ShortShareLinkStore {
  findActiveByTuple?: (params: {
    submissionId: string;
    tenantId: string;
    docType: SharedCvDocType;
    includeRate: boolean;
    minExpiresAt: Date;
  }) => Promise<{ code: string; expiresAt: Date | string | number } | null>;
  insertShortLink?: (record: ShortShareLinkRecord) => Promise<void>;
  findByCode?: (code: string) => Promise<ShortShareLinkRecord | null>;
}

const VALID_DOC_TYPES = new Set<SharedCvDocType>(['profile', 'masked_profile', 'original']);
const DEFAULT_SHARE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MIN_REUSE_REMAINING_MS = 7 * 24 * 60 * 60 * 1000;
const SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const SHORT_CODE_LENGTH = 10;
const SHORT_CODE_RE = /^[A-Za-z0-9]{8,16}$/;

let cvShareLinksInitPromise: Promise<void> | null = null;

async function ensureCvShareLinksTable(): Promise<void> {
  if (!cvShareLinksInitPromise) {
    cvShareLinksInitPromise = (async () => {
      await prisma.$executeRawUnsafe(`
        CREATE TABLE IF NOT EXISTS cv_share_links (
          code VARCHAR(16) PRIMARY KEY,
          submission_id TEXT NOT NULL,
          tenant_id TEXT NOT NULL,
          doc_type VARCHAR(32) NOT NULL,
          include_rate BOOLEAN NOT NULL DEFAULT FALSE,
          expires_at TIMESTAMPTZ NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await prisma.$executeRawUnsafe(`
        CREATE INDEX IF NOT EXISTS idx_cv_share_links_lookup
        ON cv_share_links (submission_id, tenant_id, doc_type, include_rate, expires_at)
      `);
    })().catch((err) => {
      cvShareLinksInitPromise = null;
      throw err;
    });
  }
  await cvShareLinksInitPromise;
}

export const isShortShareCode = (token: string): boolean => {
  return SHORT_CODE_RE.test(String(token || '').trim());
};

export const generateShortCvCode = (length: number = SHORT_CODE_LENGTH): string => {
  const safeLength = Math.max(8, Math.min(16, Math.floor(length)));
  let code = '';
  for (let i = 0; i < safeLength; i += 1) {
    code += SHORT_CODE_ALPHABET[crypto.randomInt(0, SHORT_CODE_ALPHABET.length)];
  }
  return code;
};

const defaultShortLinkStore: Required<ShortShareLinkStore> = {
  async findActiveByTuple({ submissionId, tenantId, docType, includeRate, minExpiresAt }) {
    await ensureCvShareLinksTable();
    const rows = await prisma.$queryRawUnsafe<Array<{ code: string; expires_at: Date | string }>>(
      `SELECT code, expires_at
       FROM cv_share_links
       WHERE submission_id = $1
         AND tenant_id = $2
         AND doc_type = $3
         AND include_rate = $4
         AND expires_at > $5
       ORDER BY expires_at DESC
       LIMIT 1`,
      submissionId,
      tenantId,
      docType,
      includeRate,
      minExpiresAt
    );
    const row = rows[0];
    return row ? { code: row.code, expiresAt: row.expires_at } : null;
  },

  async insertShortLink(record) {
    await ensureCvShareLinksTable();
    await prisma.$executeRawUnsafe(
      `INSERT INTO cv_share_links (code, submission_id, tenant_id, doc_type, include_rate, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      record.code,
      record.submissionId,
      record.tenantId,
      record.docType,
      record.includeRate,
      new Date(record.expiresAt)
    );
  },

  async findByCode(code) {
    await ensureCvShareLinksTable();
    const rows = await prisma.$queryRawUnsafe<
      Array<{
        code: string;
        submission_id: string;
        tenant_id: string;
        doc_type: string;
        include_rate: boolean;
        expires_at: Date | string;
      }>
    >(
      `SELECT code, submission_id, tenant_id, doc_type, include_rate, expires_at
       FROM cv_share_links
       WHERE code = $1
       LIMIT 1`,
      code
    );
    const row = rows[0];
    if (!row || !VALID_DOC_TYPES.has(row.doc_type as SharedCvDocType)) {
      return null;
    }
    return {
      code: row.code,
      submissionId: row.submission_id,
      tenantId: row.tenant_id,
      docType: row.doc_type as SharedCvDocType,
      includeRate: Boolean(row.include_rate),
      expiresAt: row.expires_at,
    };
  },
};

export async function createOrReuseShortShareCode(
  params: {
    submissionId: string;
    tenantId: string;
    docType: SharedCvDocType;
    includeRate: boolean;
    nowMs?: number;
    expiresInMs?: number;
  },
  store: ShortShareLinkStore = defaultShortLinkStore
): Promise<{ token: string; expiresAtIso: string }> {
  const safeIncludeRate = params.docType === 'masked_profile' ? false : Boolean(params.includeRate);
  const nowMs = params.nowMs ?? Date.now();
  const ttlMs = params.expiresInMs ?? DEFAULT_SHARE_TTL_MS;
  const minExpiresAt = new Date(nowMs + Math.min(MIN_REUSE_REMAINING_MS, Math.floor(ttlMs / 2)));

  const findActive = store.findActiveByTuple ?? defaultShortLinkStore.findActiveByTuple;
  const existing = await findActive({
    submissionId: params.submissionId,
    tenantId: params.tenantId,
    docType: params.docType,
    includeRate: safeIncludeRate,
    minExpiresAt,
  });
  if (existing && isShortShareCode(existing.code)) {
    const existingExpMs = new Date(existing.expiresAt).getTime();
    if (Number.isFinite(existingExpMs) && existingExpMs > nowMs) {
      return {
        token: existing.code,
        expiresAtIso: new Date(existingExpMs).toISOString(),
      };
    }
  }

  const expiresAt = new Date(nowMs + ttlMs);
  const insert = store.insertShortLink ?? defaultShortLinkStore.insertShortLink;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateShortCvCode();
    try {
      await insert({
        code,
        submissionId: params.submissionId,
        tenantId: params.tenantId,
        docType: params.docType,
        includeRate: safeIncludeRate,
        expiresAt,
      });
      return {
        token: code,
        expiresAtIso: expiresAt.toISOString(),
      };
    } catch (err: any) {
      if (err?.code === '23505' && attempt < 4) {
        continue;
      }
      throw err;
    }
  }
  throw new Error('Failed to allocate unique short CV share code.');
}

export async function resolveShareCodeOrToken(
  rawToken: string,
  store: ShortShareLinkStore = defaultShortLinkStore,
  nowMs: number = Date.now()
) {
  const trimmed = String(rawToken || '').trim();
  if (!trimmed) return null;

  // Preserve verification of any previously issued signed tokens (`payload.sig`).
  if (trimmed.includes('.')) {
    return verifyCvShareToken(trimmed, nowMs);
  }
  if (!isShortShareCode(trimmed)) {
    return null;
  }

  const findByCode = store.findByCode ?? defaultShortLinkStore.findByCode;
  const record = await findByCode(trimmed);
  if (!record || !VALID_DOC_TYPES.has(record.docType)) {
    return null;
  }

  const expiresAtMs = new Date(record.expiresAt).getTime();
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    return null;
  }

  const safeIncludeRate = record.docType === 'masked_profile' ? false : Boolean(record.includeRate);
  return verifyCvShareToken(
    createCvShareToken({
      submissionId: record.submissionId,
      tenantId: record.tenantId,
      docType: record.docType,
      includeRate: safeIncludeRate,
      nowMs,
      expiresInMs: Math.max(1, expiresAtMs - nowMs),
    }),
    nowMs
  );
}

interface EncodedSharePayload {
  s: string; // submissionId
  t: string; // tenantId
  d: SharedCvDocType; // docType
  r: 0 | 1; // includeRate (strictly 0 for masked_profile or when creator is rate-masked)
  e: number; // expiry epoch ms
}

export interface VerifiedCvShareTokenPayload {
  submissionId: string;
  tenantId: string;
  docType: SharedCvDocType;
  includeRate: boolean;
  expiresAt: number;
}

export interface PublicSharedCvResponse {
  docType: SharedCvDocType;
  masked: boolean;
  includeRate: boolean;
  hasOriginalCv: boolean;
  expiresAt: string;
  requirementTitle: string;
  brand: {
    agencyName: string;
    legalEntityName: string;
    website: string;
    supportEmail: string;
    supportPhone: string;
    headquarters: string;
    organizationLogo: string;
    currency: string;
  };
  candidate: {
    id: string;
    fullName: string;
    currentTitle: string;
    email: string;
    phone: string;
    workAuth: string;
    education: string;
    skillset: string;
    hourlyRate: string;
    relocation: string;
    location: string;
    resumeName: string;
    resumeFormat: string;
    assignedRecruiter: string;
    pipelineStage: string;
    rawSnippet: string;
  };
}

function createHttpError(message: string, statusCode: number): Error & { statusCode: number } {
  const err = new Error(message) as Error & { statusCode: number };
  err.statusCode = statusCode;
  return err;
}

export function normalizeSharedCvDocType(raw?: unknown): SharedCvDocType {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'masked' || clean === 'masked_profile' || clean === 'masked_pdf') {
    return 'masked_profile';
  }
  if (clean === 'original' || clean === 'actual' || clean === 'resume' || clean === 'original_cv') {
    return 'original';
  }
  if (clean === 'profile' || clean === 'profile_pdf') {
    return 'profile';
  }
  if (!clean) return 'profile';
  if (!VALID_DOC_TYPES.has(clean as SharedCvDocType)) {
    throw createHttpError('Unsupported document share type. Expected profile, masked_profile, or original.', 400);
  }
  return clean as SharedCvDocType;
}

function signShareEncodedPayload(encodedBody: string): string {
  return crypto
    .createHmac('sha256', getJwtAccessSecret())
    .update(`cv-share:${encodedBody}`)
    .digest('base64url');
}

/**
 * Issues a tamper-proof HMAC-SHA256 signed token for sharing a candidate's
 * Profile PDF, Masked Profile PDF, or Original CV outside the CRM.
 */
export function createCvShareToken(params: {
  submissionId: string;
  tenantId: string;
  docType: SharedCvDocType;
  includeRate: boolean;
  expiresInMs?: number;
  nowMs?: number;
}): string {
  const docType = normalizeSharedCvDocType(params.docType);
  const nowMs = params.nowMs ?? Date.now();
  const ttl = Math.max(60_000, params.expiresInMs ?? DEFAULT_SHARE_TTL_MS);
  const effectiveIncludeRate: 0 | 1 =
    params.includeRate && docType !== 'masked_profile' ? 1 : 0;

  const payload: EncodedSharePayload = {
    s: String(params.submissionId || '').trim(),
    t: String(params.tenantId || '').trim(),
    d: docType,
    r: effectiveIncludeRate,
    e: nowMs + ttl,
  };
  if (!payload.s || !payload.t) {
    throw createHttpError('Submission and tenant IDs are required to issue a share link.', 400);
  }

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signShareEncodedPayload(encoded);
  return `${encoded}.${sig}`;
}

export function verifyCvShareToken(
  token: string,
  nowMs = Date.now()
): VerifiedCvShareTokenPayload | null {
  const clean = String(token || '').trim();
  const dotIdx = clean.indexOf('.');
  if (dotIdx <= 0) return null;

  const encoded = clean.slice(0, dotIdx);
  const providedSig = clean.slice(dotIdx + 1);
  if (!encoded || !providedSig) return null;

  const expectedSig = signShareEncodedPayload(encoded);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }

  try {
    const decoded = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<EncodedSharePayload>;
    if (
      !decoded ||
      typeof decoded.s !== 'string' ||
      typeof decoded.t !== 'string' ||
      !VALID_DOC_TYPES.has(decoded.d as SharedCvDocType) ||
      typeof decoded.e !== 'number' ||
      !Number.isFinite(decoded.e)
    ) {
      return null;
    }
    if (decoded.e <= nowMs) {
      return null;
    }
    const docType = decoded.d as SharedCvDocType;
    return {
      submissionId: decoded.s,
      tenantId: decoded.t,
      docType,
      includeRate: decoded.r === 1 && docType !== 'masked_profile',
      expiresAt: decoded.e,
    };
  } catch {
    return null;
  }
}

export function redactPiiFromText(text?: string | null): string {
  return String(text || '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[Email hidden]')
    .replace(/(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/g, '[Phone hidden]');
}

function extractPublicSafeLocation(customFields: unknown): string {
  if (!customFields || typeof customFields !== 'object' || Array.isArray(customFields)) {
    return '';
  }
  const cf = customFields as Record<string, unknown>;
  const raw = cf.location ?? cf.Location ?? cf.city ?? cf.City ?? cf.currentLocation ?? cf['Current Location'];
  return typeof raw === 'string' ? raw.trim() : '';
}

class CvShareLinkService {
  async createShareLinkForSubmission(params: {
    submissionId: string;
    tenantId: string;
    docType?: unknown;
    rateMasked?: boolean;
  }): Promise<{
    token: string;
    sharePath: string;
    docType: SharedCvDocType;
    candidateName: string;
    hasOriginalCv: boolean;
    expiresAt: string;
  }> {
    const docType = normalizeSharedCvDocType(params.docType);
    const submission = await prisma.submission.findFirst({
      where: { id: params.submissionId, tenantId: params.tenantId },
      include: {
        candidate: {
          select: {
            id: true,
            fullName: true,
            consentStatus: true,
            resumeFileUrl: true,
            resumeFileName: true,
          },
        },
      },
    });

    if (!submission || !submission.candidate) {
      throw createHttpError('Submission not found for workspace', 404);
    }
    if (submission.candidate.consentStatus === 'WITHDRAWN') {
      throw createHttpError(
        'Cannot create a share link because this consultant withdrew data processing consent.',
        403
      );
    }

    const hasOriginalCv = Boolean(submission.candidate.resumeFileUrl);
    if (docType === 'original' && !hasOriginalCv) {
      throw createHttpError('No original resume file is attached to this consultant.', 400);
    }

    const includeRate = !Boolean(params.rateMasked) && docType !== 'masked_profile';
    let token: string;
    let expiresAtIso: string;

    try {
      const short = await createOrReuseShortShareCode({
        submissionId: submission.id,
        tenantId: params.tenantId,
        docType,
        includeRate,
        expiresInMs: DEFAULT_SHARE_TTL_MS,
      });
      token = short.token;
      expiresAtIso = short.expiresAtIso;
    } catch (err: any) {
      console.warn('[cvShareLink] Falling back to signed token:', err?.message || err);
      const expiresAtMs = Date.now() + DEFAULT_SHARE_TTL_MS;
      token = createCvShareToken({
        submissionId: submission.id,
        tenantId: params.tenantId,
        docType,
        includeRate,
        expiresInMs: DEFAULT_SHARE_TTL_MS,
      });
      expiresAtIso = new Date(expiresAtMs).toISOString();
    }

    return {
      token,
      sharePath: `/cv/${token}`,
      docType,
      candidateName: submission.candidate.fullName || 'Consultant',
      hasOriginalCv,
      expiresAt: expiresAtIso,
    };
  }

  async getPublicSharedCvPayload(token: string): Promise<PublicSharedCvResponse> {
    const verified = await resolveShareCodeOrToken(token);
    if (!verified) {
      throw createHttpError('This candidate profile link is invalid or has expired.', 404);
    }

    const [submission, settings] = await Promise.all([
      prisma.submission.findFirst({
        where: { id: verified.submissionId, tenantId: verified.tenantId },
        include: {
          candidate: true,
          recruiter: { select: { fullName: true } },
          requirement: { select: { opportunityTitle: true } },
        },
      }),
      getTenantSettings(verified.tenantId),
    ]);

    if (!submission || !submission.candidate || !submission.requirement) {
      throw createHttpError('This candidate profile link is no longer available.', 404);
    }
    if (submission.candidate.consentStatus === 'WITHDRAWN') {
      throw createHttpError('This candidate profile link is no longer available.', 404);
    }

    const cand = submission.candidate;
    const isMasked = verified.docType === 'masked_profile';
    const includeRate = verified.includeRate && !isMasked;
    const general = settings.general;

    if (verified.docType === 'original' && !cand.resumeFileUrl) {
      throw createHttpError('The original resume file is no longer available.', 404);
    }

    const resolvedHourlyRate = includeRate
      ? String(
          submission.submittedRate ||
            cand.hourlyRateDisplay ||
            (cand.hourlyRateW2 !== null && cand.hourlyRateW2 !== undefined
              ? String(cand.hourlyRateW2)
              : cand.hourlyRateC2c !== null && cand.hourlyRateC2c !== undefined
                ? `${cand.hourlyRateC2c}/hr (C2C)`
                : '')
        ).trim()
      : '';

    return {
      docType: verified.docType,
      masked: isMasked,
      includeRate,
      hasOriginalCv: Boolean(cand.resumeFileUrl),
      expiresAt: new Date(verified.expiresAt).toISOString(),
      requirementTitle: submission.requirement.opportunityTitle || 'Opportunity',
      brand: {
        agencyName: general.agencyName || 'Staffing Agency',
        legalEntityName: general.legalEntityName || '',
        website: general.website || '',
        supportEmail: general.supportEmail || '',
        supportPhone: general.supportPhone || '',
        headquarters: general.headquarters || '',
        organizationLogo: general.organizationLogo || '',
        currency: general.currency || 'USD ($)',
      },
      candidate: {
        id: cand.id,
        fullName: cand.fullName || 'Consultant',
        currentTitle: cand.currentTitle || 'Technology Consultant',
        email: isMasked ? '' : cand.email || '',
        phone: isMasked ? '' : cand.phone || '',
        workAuth: cand.workAuth || 'Authorized',
        education: cand.education || '',
        skillset: cand.skillset || '',
        hourlyRate: resolvedHourlyRate,
        relocation: cand.relocation || 'Open',
        location: extractPublicSafeLocation(cand.customFields),
        resumeName: cand.resumeFileName || 'Candidate_Resume.pdf',
        resumeFormat: cand.resumeFormat || 'PDF',
        assignedRecruiter: submission.recruiter?.fullName || general.agencyName || '',
        pipelineStage: '',
        rawSnippet: isMasked ? redactPiiFromText(cand.rawSnippet) : String(cand.rawSnippet || ''),
      },
    };
  }

  async downloadPublicSharedOriginalCv(token: string): Promise<DownloadedCvResult> {
    const verified = await resolveShareCodeOrToken(token);
    if (!verified) {
      throw createHttpError('This resume link is invalid or has expired.', 404);
    }
    if (verified.docType !== 'original') {
      throw createHttpError('Original resume download is not permitted for this link.', 403);
    }

    const submission = await prisma.submission.findFirst({
      where: { id: verified.submissionId, tenantId: verified.tenantId },
      include: {
        candidate: {
          select: {
            fullName: true,
            consentStatus: true,
            resumeFileUrl: true,
            resumeFileName: true,
          },
        },
      },
    });

    if (
      !submission ||
      !submission.candidate?.resumeFileUrl ||
      submission.candidate.consentStatus === 'WITHDRAWN'
    ) {
      throw createHttpError('No original resume file is available for this link.', 404);
    }

    const fallbackName =
      submission.candidate.resumeFileName ||
      `${(submission.candidate.fullName || 'Consultant').replace(/\s+/g, '_')}_Resume.pdf`;

    return cvStorageService.downloadCv(submission.candidate.resumeFileUrl, fallbackName);
  }
}

export const cvShareLinkService = new CvShareLinkService();
