import { Router, Request, Response } from 'express';
import multer from 'multer';
import { placementService } from '../services/placement.service';
import { submissionService } from '../services/submission.service';
import { userService } from '../services/user.service';
import {
  PERFORMANCE_SORTABLE_FIELDS,
  analyticsService,
} from '../services/analytics.service';
import {
  buildPrismaOrderBy,
  parseSortParams,
} from '../utils/tableSort';
import { csvImporterService } from '../services/csvImporter.service';
import { candidateIndexingService } from '../services/vector/candidateIndexing.service';
import { embeddingService } from '../services/vector/embedding.service';
import { getVectorStore } from '../services/vector/vectorStore.router';
import { resumeParserClientService } from '../services/resumeParserClient.service';
import { smtpService } from '../services/smtp.service';
import {
  renderSubmissionEmail,
} from '../services/emailTemplate.service';
import {
  ApplicationFormTemplate,
  getApplicationForms,
  getTenantSettings,
  saveApplicationForms,
  saveGeneralSettings,
} from '../config/smtp.config';
import { aiUsageService, CREDIT_TOPUP_PACKS } from '../services/ai/aiUsage.service';
import { getPublicPaymentConfig } from '../config/payment.config';
import { paymentGatewayService } from '../services/billing/paymentGateway.service';
import { tenantAccountRequestService } from '../platform-admin/tenantAccountRequest.service';
import {
  buildEnhancedEmailParseResponse,
  buildEnhancedResumeParseResponse,
  buildNodeResumeFallback,
  extractReadableTextFromDocumentBuffer,
} from '../services/ai/parseBridge.service';
import { DEFAULT_TAXONOMIES } from '../config/taxonomies.config';
import { prisma } from '../config/prisma.config';
import {
  authenticateJwt,
  canUserManageBillingPure,
  requireBillingManager,
  requireRole,
  requireUnmaskedRates,
} from '../middlewares/auth.middleware';
import { rateMaskMiddleware } from '../middlewares/rateMask.middleware';
import {
  authRateLimiter,
  billingRateLimiter,
  emailRateLimiter,
  publicUploadRateLimiter,
  refreshRateLimiter,
  sensitiveAuthRateLimiter,
  uploadRateLimiter,
} from '../middlewares/security.middleware';
import { revokeAllUserSessions } from '../services/sessionToken.service';
import { escapeHtml, sanitizeEmailHtml } from '../utils/cryptoSecret';
import { sanitizePublicSummaryHtml } from '../utils/publicSummary';
import { capabilityService } from '../services/capability.service';
import {
  complianceService,
  extractRequestNetworkMeta,
} from '../services/compliance.service';
import { pitchDraftService } from '../services/pitchDraft.service';
import { cvShareLinkService } from '../services/cvShareLink.service';
import { publicIntakeService } from '../services/publicIntake.service';
import { searchService } from '../services/search.service';
import { slaEngineService } from '../services/slaEngine.service';
import { automationEngineService } from '../services/automationEngine.service';
import {
  createPlanUpgradeError,
  planEnforcementService,
  sendControllerError,
  trialReadOnlyWriteGuard,
} from '../services/billing/planLimits';
import { AutomationCategory, PlacementStatus, Prisma, SlaCategory, UserRole } from '@prisma/client';

import * as authController from '../controllers/auth.controller';
import * as candidateController from '../controllers/candidate.controller';
import * as requirementController from '../controllers/requirement.controller';
import * as placementController from '../controllers/placement.controller';
import * as clientController from '../controllers/client.controller';
import * as userController from '../controllers/user.controller';
import * as automationController from '../controllers/automation.controller';
import * as slaController from '../controllers/sla.controller';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });

const createSingleFileUpload =
  (limitLabel = 'File') =>
    (req: Request, res: Response, next: (err?: any) => void) => {
      upload.single('file')(req, res, (err: any) => {
        if (err instanceof multer.MulterError) {
          const msg =
            err.code === 'LIMIT_FILE_SIZE'
              ? `${limitLabel} exceeds the 15 MB upload limit`
              : err.message;
          return res.status(400).json({ success: false, message: msg });
        }
        if (err) {
          return res.status(400).json({ success: false, message: err.message || 'Invalid file upload' });
        }
        return next();
      });
    };

const optionalSingleCvUpload = createSingleFileUpload('CV file');
const singleRequirementFileUpload = createSingleFileUpload('Requirement file');

// Public routes (Readiness health check & Authentication)
router.get('/health', async (_req: Request, res: Response) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ success: true, service: 'squadpipe-backend', status: 'operational', database: 'connected' });
  } catch {
    res.status(503).json({
      success: false,
      service: 'squadpipe-backend',
      status: 'degraded',
      database: 'disconnected',
    });
  }
});

router.post('/auth/signup', authRateLimiter, authController.signup);
router.post('/auth/resend-signup-otp', sensitiveAuthRateLimiter, authController.resendSignupOtp);
router.post('/auth/verify-signup-otp', sensitiveAuthRateLimiter, authController.verifySignupOtp);
router.post('/auth/login', authRateLimiter, authController.login);
router.post('/auth/complete-first-login-password', sensitiveAuthRateLimiter, authController.completeFirstLoginPasswordChange);
router.post('/auth/refresh', refreshRateLimiter, authController.refreshSession);
router.post('/auth/logout', authController.logout);
router.post('/auth/forgot-password', sensitiveAuthRateLimiter, authController.forgotPassword);
router.post('/auth/verify-reset-otp', sensitiveAuthRateLimiter, authController.verifyResetOtp);
router.post('/auth/reset-password', sensitiveAuthRateLimiter, authController.resetPassword);
router.get('/auth/invite/:token', authRateLimiter, authController.getInviteDetails);
router.post('/auth/accept-invite', sensitiveAuthRateLimiter, authController.acceptInvite);

// Public Requirement CV Intake Form routes (unauthenticated, token-gated)
router.get('/public/apply/:token', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const publicReq = await publicIntakeService.getPublicRequirementByToken(req.params.token, {
      preview: typeof req.query.preview === 'string' ? req.query.preview : undefined,
      templateId: typeof req.query.templateId === 'string' ? req.query.templateId : undefined,
    });
    res.json({ success: true, data: publicReq });
  } catch (error: any) {
    const status = error?.statusCode || 404;
    res.status(status).json({
      success: false,
      message: error?.message || 'This position is no longer accepting applications.',
    });
  }
});

router.post(
  '/public/apply/:token/parse-cv',
  publicUploadRateLimiter,
  optionalSingleCvUpload,
  async (req: Request, res: Response) => {
    try {
      const parsed = await publicIntakeService.parsePublicResumeBasic({
        token: req.params.token,
        file: req.file,
        preview: typeof req.query.preview === 'string' ? req.query.preview : undefined,
        templateId: typeof req.query.templateId === 'string' ? req.query.templateId : undefined,
      });
      res.json({ success: true, data: parsed });
    } catch (error: any) {
      const msg = String(error?.message || '');
      const status = error?.statusCode || (msg.includes('Unsupported CV') ? 400 : 500);
      res.status(status).json({
        success: false,
        message: msg || 'Unable to inspect resume.',
      });
    }
  }
);

router.post(
  '/public/apply/:token',
  publicUploadRateLimiter,
  optionalSingleCvUpload,
  async (req: Request, res: Response) => {
    try {
      const result = await publicIntakeService.submitPublicApplication({
        token: req.params.token,
        body: req.body,
        file: req.file,
      });
      res.status(201).json({ success: true, data: result });
    } catch (error: any) {
      const msg = String(error?.message || '');
      const status =
        error?.statusCode ||
        (msg.includes('Unsupported CV') || msg.includes('CV file') ? 400 : 500);
      res.status(status).json({
        success: false,
        message: msg || 'Failed to submit application.',
      });
    }
  }
);

// Shared Candidate Profile / Original Resume public link routes (unauthenticated, HMAC token-gated)
router.get('/public/cv/:token', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const payload = await cvShareLinkService.getPublicSharedCvPayload(req.params.token);
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ success: true, data: payload });
  } catch (error: any) {
    const status = error?.statusCode || 404;
    res.status(status).json({
      success: false,
      message: error?.message || 'This candidate document link is invalid or expired.',
    });
  }
});

router.get('/public/cv/:token/file', authRateLimiter, async (req: Request, res: Response) => {
  try {
    const downloaded = await cvShareLinkService.downloadPublicSharedOriginalCv(req.params.token);
    const fallbackName = downloaded.fileName.replace(/["\\\r\n]/g, '_');
    const encodedName = encodeURIComponent(downloaded.fileName);
    const forceAttachment =
      String(req.query.download || '') === '1' ||
      String(req.query.download || '').toLowerCase() === 'true';

    res.setHeader('Content-Type', downloaded.contentType);
    res.setHeader(
      'Content-Disposition',
      `${forceAttachment ? 'attachment' : 'inline'}; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(downloaded.buffer);
  } catch (error: any) {
    const status = error?.statusCode || 404;
    res.status(status).json({
      success: false,
      message: error?.message || 'This resume file link is invalid or expired.',
    });
  }
});

// Protected routes (JWT authentication, Rate Masking & Read-Only Trial Guard)
router.use(authenticateJwt);
router.use(rateMaskMiddleware);
router.use(trialReadOnlyWriteGuard);

// Authenticated session routes
router.get('/auth/me', authController.me);
router.patch('/auth/profile', authController.updateProfile);

// Dashboard metrics
router.get('/dashboard/metrics', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const [
      activeReqsCount,
      submittedCount,
      interviewsCount,
      selectedCount,
      onboardingCount,
      financials
    ] = await Promise.all([
      prisma.requirement.count({ where: { tenantId } }),
      prisma.requirement.count({ where: { tenantId, status: 'SUBMITTED' } }),
      prisma.requirement.count({ where: { tenantId, status: 'INTERVIEW' } }),
      prisma.requirement.count({ where: { tenantId, status: 'SELECTED' } }),
      prisma.requirement.count({ where: { tenantId, status: 'ONBOARDING' } }),
      placementService.getFinancialMetrics(tenantId)
    ]);

    res.json({
      success: true,
      data: {
        activeReqsCount,
        submittedCount,
        interviewsCount,
        selectedCount,
        onboardingCount,
        ...financials
      }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to fetch dashboard metrics' });
  }
});

router.get('/dashboard/recruiter-performance', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const period = req.query.period ? String(req.query.period).trim().toLowerCase() : 'week';
    const { sortBy, sortDir } = parseSortParams(
      req.query as Record<string, any>,
      PERFORMANCE_SORTABLE_FIELDS
    );
    const report = await analyticsService.getRecruiterPerformance(tenantId, period, {
      sortBy,
      sortDir,
    });
    res.json({ success: true, data: report });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error.message || 'Failed to fetch recruiter performance metrics',
    });
  }
});

// Sidebar navigation counts (fast, lightweight aggregate query)
router.get('/sidebar/counts', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const [
      requirements,
      consultants,
      clients,
      vendors,
      billable,
      users,
      customFields,
      activeRules
    ] = await Promise.all([
      prisma.requirement.count({ where: { tenantId } }),
      prisma.candidate.count({ where: { tenantId } }),
      prisma.client.count({ where: { tenantId } }),
      prisma.vendor.count({ where: { tenantId } }),
      prisma.placement.count({
        where: {
          tenantId,
          status: {
            in: [
              PlacementStatus.ACTIVE,
              PlacementStatus.EXTENDED,
              PlacementStatus.EXPIRING_SOON,
            ],
          },
        },
      }),
      prisma.user.count({ where: { tenantId } }),
      prisma.customFieldDefinition.count({ where: { tenantId } }),
      prisma.automationRule.count({ where: { tenantId, active: true } })
    ]);

    res.json({
      success: true,
      data: {
        requirements,
        consultants,
        clients,
        vendors,
        billable,
        users,
        customFields,
        activeRules
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch sidebar counts' });
  }
});

// Unified workspace-wide record search across all entities
router.get('/search', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const limitPerGroup =
      typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : undefined;
    const data = await searchService.searchWorkspace({
      tenantId,
      query: q,
      limitPerGroup: Number.isFinite(limitPerGroup) ? limitPerGroup : undefined,
    });
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Workspace search failed' });
  }
});

// Candidates
const LEADERSHIP_ROLES: UserRole[] = [
  UserRole.ADMINISTRATOR,
  UserRole.SENIOR_RECRUITER,
  UserRole.ACCOUNT_EXECUTIVE,
  UserRole.BENCH_SALES_LEAD,
];

router.get('/candidates', candidateController.getCandidates);
router.post('/candidates/match-search', candidateController.matchSearchCandidates);
router.get('/candidates/vector-status', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const [stats, embeddingsConfigured] = await Promise.all([
      getVectorStore().getTenantIndexStats(tenantId),
      embeddingService.isConfiguredForTenant(tenantId),
    ]);
    res.json({
      success: true,
      data: {
        ...stats,
        embeddingsConfigured,
      },
    });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error?.message || 'Could not inspect vector index status',
    });
  }
});
router.post('/candidates/reindex-vectors', requireRole(LEADERSHIP_ROLES), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await candidateIndexingService.reindexTenant(tenantId, {
      forceReembed: Boolean(req.body?.forceReembed),
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error?.message || 'Vector reindex failed',
    });
  }
});
router.post('/candidates', uploadRateLimiter, optionalSingleCvUpload, candidateController.createCandidate);
router.get('/candidates/:id', candidateController.getCandidateById);
router.put('/candidates/:id', uploadRateLimiter, optionalSingleCvUpload, candidateController.updateCandidate);
router.post('/candidates/:id/cv', uploadRateLimiter, optionalSingleCvUpload, candidateController.uploadCandidateCv);
router.get('/candidates/:id/cv', candidateController.downloadCandidateCv);
router.patch('/candidates/:id/stage', candidateController.updateCandidate);
router.patch('/candidates/:id/consent', requireRole(LEADERSHIP_ROLES), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const netMeta = extractRequestNetworkMeta(req);
    const {
      consentStatus,
      lawfulBasis,
      privacyNoticeVersion,
      retentionDays,
      eraseOnWithdraw,
    } = req.body || {};

    const updated = await complianceService.updateCandidateConsent({
      candidateId: req.params.id,
      tenantId,
      consentStatus,
      lawfulBasis,
      privacyNoticeVersion,
      retentionDays,
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      ...netMeta,
    });

    if (
      Boolean(eraseOnWithdraw) &&
      String(consentStatus || '').trim().toUpperCase() === 'WITHDRAWN'
    ) {
      const erasure = await complianceService.executeVerifiedCandidateErasure({
        candidateId: req.params.id,
        tenantId,
        requestedById: req.user?.id,
        requestedByEmail: req.user?.email,
        requestedByRole: req.user?.role,
        ...netMeta,
        reason: 'CONSENT_WITHDRAWN',
      });
      return res.json({
        success: true,
        erased: true,
        data: erasure,
        message: 'Consent withdrawn and candidate data permanently erased.',
      });
    }

    res.json({ success: true, erased: false, data: updated });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to update candidate consent settings',
    });
  }
});
router.get('/candidates/:id/export', requireRole(LEADERSHIP_ROLES), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const policy = await planEnforcementService.getPolicySnapshot(tenantId);
    if (!policy.complianceExportsEnabled) {
      throw createPlanUpgradeError({
        code: 'PLAN_FEATURE_LOCKED',
        statusCode: 403,
        limitType: 'compliance_exports',
        requiredPlan: 'growth',
        message: 'Candidate DSAR & compliance exports require Growth ($372/mo) or higher.',
      });
    }
    const netMeta = extractRequestNetworkMeta(req);
    const exportBundle = await complianceService.exportCandidateDsar(req.params.id, tenantId, {
      rateMasked: Boolean(req.user?.rateMasked),
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      ...netMeta,
    });

    if (String(req.query.download || '') === '1' || String(req.query.download || '').toLowerCase() === 'true') {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="candidate-dsar-${req.params.id}.json"`
      );
      res.setHeader('Cache-Control', 'private, no-store');
      return res.send(JSON.stringify(exportBundle, null, 2));
    }

    res.json({ success: true, data: exportBundle });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to export candidate DSAR bundle');
  }
});
router.delete('/candidates/:id/erasure', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const netMeta = extractRequestNetworkMeta(req);
    const allowActivePlacements = Boolean(req.body?.forceDsarErasure);
    const erasure = await complianceService.executeVerifiedCandidateErasure({
      candidateId: req.params.id,
      tenantId,
      requestedById: req.user?.id,
      requestedByEmail: req.user?.email,
      requestedByRole: req.user?.role,
      ...netMeta,
      reason: String(req.body?.reason || 'DSAR_ERASURE').trim() || 'DSAR_ERASURE',
      allowActivePlacements,
    });
    res.json({
      success: true,
      message: 'Candidate permanently erased and associated PII scrubbed.',
      data: erasure,
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to execute candidate erasure',
    });
  }
});
router.delete('/candidates/:id', requireRole(LEADERSHIP_ROLES), candidateController.deleteCandidate);
router.post('/candidates/csv-import', requireRole(LEADERSHIP_ROLES), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const recruiterId = req.user?.id;
    const rows = Array.isArray(req.body) ? req.body : req.body.rows || [];
    const rawRequirementId = !Array.isArray(req.body) ? req.body?.requirementId : undefined;
    const requirementId = rawRequirementId ? String(rawRequirementId).trim() : '';

    if (requirementId) {
      const targetReq = await prisma.requirement.findFirst({
        where: { id: requirementId, tenantId },
        select: { id: true },
      });
      if (!targetReq) {
        return res.status(404).json({ success: false, message: 'Target requirement not found' });
      }
    }

    const results = await csvImporterService.importCandidates(rows, tenantId, recruiterId);

    if (requirementId && results.length > 0) {
      const attached = await submissionService.attachCandidates({
        tenantId,
        recruiterId,
        requirementId,
        candidateIds: results.map((c) => c.id),
      });
      return res.json({
        success: true,
        count: results.length,
        data: results,
        attachedCount: attached.addedCount,
        skippedDuplicatesCount: attached.skippedDuplicatesCount,
        requirement: attached.requirement,
      });
    }

    res.json({ success: true, count: results.length, data: results });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'CSV Import failed');
  }
});

// NLP & AI Endpoints (FastAPI Bridge + Optional LLM Enhancement)
router.post('/parse-resume', uploadRateLimiter, upload.single('file'), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    if (req.headers['x-upload-mode'] === 'bulk' || req.query?.bulk === 'true') {
      await planEnforcementService.assertFeatureEnabled(tenantId, 'bulkUploadEnabled');
    }
    const file = req.file;
    if (!file) {
      return res.status(400).json({ success: false, message: 'No resume file uploaded.' });
    }

    let upstreamPayload: Record<string, any>;
    try {
      const formData = new FormData();
      const blob = new Blob([new Uint8Array(file.buffer)], {
        type: file.mimetype || 'application/octet-stream',
      });
      formData.append('file', blob, file.originalname);
      upstreamPayload = await resumeParserClientService.parseResume(formData);
    } catch {
      upstreamPayload = buildNodeResumeFallback(file.buffer, file.originalname);
    }

    const rawTextForAi = String(
      upstreamPayload?.data?.rawSnippet ||
      upstreamPayload?.raw_text_snippet ||
      upstreamPayload?.rawSnippet ||
      ''
    );

    const responsePayload = await buildEnhancedResumeParseResponse({
      upstreamPayload,
      rawTextForAi,
      tenantId: req.user?.tenantId,
      userId: req.user?.id,
      rateMasked: Boolean(req.user?.rateMasked),
    });

    return res.json(responsePayload);
  } catch (error: any) {
    sendControllerError(
      res,
      error,
      500,
      'We could not read the uploaded resume automatically right now.'
    );
  }
});

const runEmailIntakeParsePipeline = async (
  rawEmailText: string,
  user?: Express.Request['user']
) => {
  let parsed: Record<string, any> = {};
  try {
    const result = await resumeParserClientService.parseEmail(rawEmailText.replace(/\*\*/g, ''));
    parsed = result?.data || result || {};
  } catch {
    parsed = {};
  }

  return buildEnhancedEmailParseResponse({
    rawEmailText,
    upstreamParsed: parsed,
    tenantId: user?.tenantId,
    userId: user?.id,
    rateMasked: Boolean(user?.rateMasked),
  });
};

router.post('/parse-email', async (req: Request, res: Response) => {
  const rawEmailText = String(req.body.rawEmailText || req.body.text || '');

  try {
    const enhanced = await runEmailIntakeParsePipeline(rawEmailText, req.user);
    res.json({ success: true, aiUsed: enhanced.aiUsed, data: enhanced });
  } catch (error: any) {
    const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
    res.status(status).json({
      success: false,
      message:
        error?.message ||
        'We could not extract requirement details automatically right now. Please try again or fill in the fields manually.',
    });
  }
});

router.post(
  '/parse-email-file',
  uploadRateLimiter,
  singleRequirementFileUpload,
  async (req: Request, res: Response) => {
    try {
      const file = req.file;
      if (!file) {
        return res.status(400).json({ success: false, message: 'No requirement file uploaded.' });
      }

      const originalName = file.originalname || 'requirement.pdf';
      const allowedExt = /\.(pdf|docx?|txt|rtf|eml)$/i;
      const mime = String(file.mimetype || '').toLowerCase();
      const isAllowedMime =
        mime === 'application/pdf' ||
        mime === 'text/plain' ||
        mime === 'message/rfc822' ||
        mime === 'application/rtf' ||
        mime === 'text/rtf' ||
        mime.includes('wordprocessingml') ||
        mime === 'application/msword';
      if (!allowedExt.test(originalName) && !isAllowedMime) {
        return res.status(400).json({
          success: false,
          message: 'Unsupported file type. Please upload a PDF, DOCX, DOC, TXT, RTF, or EML file.',
        });
      }

      let extractedText = '';
      try {
        const formData = new FormData();
        const blob = new Blob([new Uint8Array(file.buffer)], {
          type: file.mimetype || 'application/octet-stream',
        });
        formData.append('file', blob, originalName);
        const upstreamExtract = await resumeParserClientService.extractText(formData);
        extractedText = String(upstreamExtract?.text || '').trim();
      } catch {
        extractedText = extractReadableTextFromDocumentBuffer(file.buffer, originalName, {
          preserveLineBreaks: true,
        });
      }

      if (!extractedText) {
        return res.status(422).json({
          success: false,
          message:
            'Could not extract selectable text from this document. If it is a scanned PDF, please upload a text-based PDF/DOCX or paste the text directly.',
        });
      }

      const enhanced = await runEmailIntakeParsePipeline(extractedText, req.user);
      return res.json({
        success: true,
        aiUsed: enhanced.aiUsed,
        fileName: originalName,
        extractedText,
        data: enhanced,
      });
    } catch (error: any) {
      const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
      return res.status(status).json({
        success: false,
        message:
          error?.message ||
          'We could not read this requirement file. Please try another PDF/DOCX or paste the text directly.',
      });
    }
  }
);

router.post('/match-skills', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const {
      requirementId,
      skillsRequired,
      search,
      exactOnly,
      workAuth,
      availabilityScope,
      relocation,
      maxRate,
      matchMode,
      sortBy,
      candidateIds,
      excludeCandidateIds,
      excludeAttached,
      candidates,
      forceRefresh,
    } = req.body || {};

    if (!requirementId) {
      return res.status(400).json({ success: false, message: 'requirementId is required' });
    }

    const allowRateFilter = !req.user?.rateMasked;
    const parsedMaxRate =
      allowRateFilter && maxRate !== undefined && maxRate !== null && String(maxRate).trim() !== ''
        ? Number(maxRate)
        : undefined;

    const result = await capabilityService.rankMatchingCandidates({
      tenantId,
      userId: req.user?.id,
      requirementId: String(requirementId).trim(),
      skillsRequiredOverride: skillsRequired ? String(skillsRequired) : undefined,
      search: search ? String(search) : undefined,
      exactOnly: Boolean(exactOnly),
      workAuth: workAuth ? String(workAuth) : undefined,
      availabilityScope:
        availabilityScope === 'bench' ||
        availabilityScope === 'non_billable' ||
        availabilityScope === 'all'
          ? availabilityScope
          : undefined,
      relocation: relocation ? String(relocation) : undefined,
      maxRate: parsedMaxRate !== undefined && Number.isFinite(parsedMaxRate) ? parsedMaxRate : undefined,
      matchMode:
        matchMode === 'strict' || matchMode === 'overlap' || matchMode === 'semantic' || matchMode === 'all'
          ? matchMode
          : undefined,
      sortBy:
        sortBy === 'match' ||
        sortBy === 'bench' ||
        sortBy === 'rate_asc' ||
        sortBy === 'recent'
          ? sortBy
          : undefined,
      candidateIds: Array.isArray(candidateIds) ? candidateIds : undefined,
      excludeCandidateIds: Array.isArray(excludeCandidateIds) ? excludeCandidateIds : undefined,
      excludeAttached: typeof excludeAttached === 'boolean' ? excludeAttached : true,
      candidates: Array.isArray(candidates) ? candidates : undefined,
      rateMasked: Boolean(req.user?.rateMasked),
      forceRefresh: Boolean(forceRefresh),
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({ success: false, message: error.message || 'Skill match failed' });
  }
});

// Requirements
router.get('/requirements', requirementController.getRequirements);
router.get('/requirements/kanban', requirementController.getKanbanBoard);
router.get('/requirements/:id', requirementController.getRequirementById);
router.post('/requirements', requirementController.createRequirement);
router.put('/requirements/:id', requirementController.updateRequirement);
router.patch('/requirements/:id/stage', requirementController.updateRequirementStage);
router.post('/requirements/:id/public-form', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const { enabled, regenerateToken, publicDescription, publicFormTemplateId } = req.body || {};
    const updated = await publicIntakeService.toggleRequirementPublicForm({
      requirementId: req.params.id,
      tenantId,
      ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
      ...(regenerateToken !== undefined ? { regenerateToken: Boolean(regenerateToken) } : {}),
      ...(publicDescription !== undefined ? { publicDescription } : {}),
      ...(publicFormTemplateId !== undefined ? { publicFormTemplateId } : {}),
    });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to update public form settings');
  }
});
router.post('/requirements/:id/public-form-preview', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const templateId =
      typeof req.body?.templateId === 'string' ? req.body.templateId.trim() : undefined;
    const result = await publicIntakeService.issueRequirementPublicFormPreview({
      requirementId: req.params.id,
      tenantId,
      templateId,
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to prepare application form preview',
    });
  }
});
router.delete('/requirements/:id', requireRole(LEADERSHIP_ROLES), requirementController.deleteRequirement);

// Submissions (Candidates / Applicants to Requirement — One-to-Many)
router.get('/submissions/duplicate-check', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const requirementId = String(req.query.requirementId || '').trim();
    const rawCandidateIds = String(req.query.candidateIds || '').trim();
    const candidateIds = rawCandidateIds
      ? rawCandidateIds.split(',').map((id) => id.trim()).filter(Boolean)
      : [];

    if (!requirementId) {
      return res.status(400).json({ success: false, message: 'requirementId query param is required' });
    }

    const result = await submissionService.checkClientDuplicates({
      tenantId,
      requirementId,
      candidateIds,
    });

    res.json({ success: true, data: result });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error.message || 'Failed to check duplicate client submissions',
    });
  }
});

router.post('/submissions', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const recruiterId = req.user?.id;
    const {
      requirementId,
      candidateId,
      candidateIds,
      precomputedCapabilities,
      pitchEmailSubject,
      pitchEmailBody,
      pitchTone,
    } = req.body;

    const result = await submissionService.attachCandidates({
      tenantId,
      recruiterId,
      requirementId,
      candidateId,
      candidateIds,
      precomputedCapabilities:
        precomputedCapabilities && typeof precomputedCapabilities === 'object'
          ? precomputedCapabilities
          : undefined,
      rateMasked: Boolean(req.user?.rateMasked),
      pitchEmailSubject,
      pitchEmailBody,
      pitchTone,
    });

    res.status(result.statusCode).json({
      success: true,
      data: result.data,
      submissions: result.createdSubmissions,
      requirement: result.requirement,
      addedCount: result.addedCount,
      skippedDuplicatesCount: result.skippedDuplicatesCount,
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({ success: false, message: error.message || 'Submission failed' });
  }
});

router.patch('/submissions/:id/stage', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const { id } = req.params;
    const { stage, status, interviewDate, interviewNotes } = req.body;
    const stageInput = stage || status;

    const result = await submissionService.updateSubmissionStage({
      submissionId: id,
      tenantId,
      stageInput,
      interviewDate,
      interviewNotes,
    });

    res.json({
      success: true,
      data: result.submission,
      requirement: result.requirement,
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({ success: false, message: error.message || 'Failed to update applicant stage' });
  }
});

router.patch('/submissions/:id/notes', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const { id } = req.params;
    const { interviewDate, interviewNotes, stage, status, action, noteId, noteText } = req.body;
    const stageInput = stage || status;

    const result = await submissionService.updateSubmissionNotes({
      submissionId: id,
      tenantId,
      interviewDate,
      interviewNotes,
      stageInput,
      action,
      noteId,
      noteText,
      authorId: req.user?.id,
      authorName: req.user?.fullName,
    });

    res.json({
      success: true,
      data: result.submission,
      requirement: result.requirement,
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({ success: false, message: error.message || 'Failed to save applicant notes' });
  }
});

router.post('/submissions/:id/evaluate', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const updatedSubmission = await capabilityService.evaluateSubmission(
      req.params.id,
      tenantId,
      {
        rateMasked: Boolean(req.user?.rateMasked),
        userId: req.user?.id,
      }
    );
    res.json({ success: true, data: updatedSubmission });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to evaluate submission capability',
    });
  }
});

router.post('/requirements/:requirementId/candidates/:candidateId/evaluate', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const evaluation = await capabilityService.evaluateCandidateForRequirement(
      req.params.requirementId,
      req.params.candidateId,
      tenantId,
      {
        rateMasked: Boolean(req.user?.rateMasked),
        userId: req.user?.id,
        forceRefresh: Boolean(req.body?.forceRefresh),
      }
    );
    res.json({ success: true, data: evaluation });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to evaluate candidate fit score',
    });
  }
});

router.post('/submissions/:id/pitch-draft', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const { pitchTone, tone, purpose, regenerate, forceRegenerate, cacheOnly } = req.body || {};
    const draft = await pitchDraftService.draftForSubmission({
      submissionId: req.params.id,
      tenantId,
      userId: req.user?.id,
      senderName: req.user?.fullName,
      pitchTone: pitchTone || tone,
      purpose,
      rateMasked: Boolean(req.user?.rateMasked),
      forceRegenerate: Boolean(regenerate ?? forceRegenerate),
      cacheOnly: Boolean(cacheOnly),
    });
    res.json({ success: true, data: draft });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to generate client pitch draft',
    });
  }
});

router.put('/submissions/:id/pitch-draft', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const { pitchTone, tone, purpose, subject, bodyText } = req.body || {};
    const saved = await pitchDraftService.saveManualDraft({
      submissionId: req.params.id,
      tenantId,
      pitchTone: pitchTone || tone,
      purpose,
      rateMasked: Boolean(req.user?.rateMasked),
      subject: String(subject ?? ''),
      bodyText: String(bodyText ?? ''),
    });
    res.json({ success: true, data: saved });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to save client pitch draft',
    });
  }
});

router.post('/submissions/:id/cv-share-link', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await cvShareLinkService.createShareLinkForSubmission({
      submissionId: req.params.id,
      tenantId,
      docType: req.body?.docType,
      rateMasked: Boolean(req.user?.rateMasked),
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to generate candidate document share link',
    });
  }
});

router.delete('/submissions/:id', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await submissionService.detachSubmission({
      submissionId: req.params.id,
      tenantId,
    });

    res.json({
      success: true,
      message: 'Applicant detached from requirement',
      data: result,
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({ success: false, message: error.message || 'Failed to detach applicant' });
  }
});

// Clients & Vendors
router.get('/clients', clientController.getClients);
router.post('/clients', clientController.createClient);
router.put('/clients/:id', clientController.updateClient);
router.post('/clients/:id/contacts', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const client = await prisma.client.findUnique({ where: { id: req.params.id } });
    if (!client || client.tenantId !== tenantId) {
      return res.status(404).json({ success: false, message: 'Client account not found' });
    }
    const { fullName, name, designation, role, email, phone, isPrimary } = req.body;
    const trimmedEmail = (email || '').trim().toLowerCase();
    const contact = await prisma.$transaction(async (tx) => {
      const existingCount = await tx.clientContact.count({ where: { clientId: client.id } });
      const makePrimary = Boolean(isPrimary) || existingCount === 0;
      if (makePrimary) {
        await tx.clientContact.updateMany({
          where: { clientId: client.id, isPrimary: true },
          data: { isPrimary: false }
        });
      }
      return tx.clientContact.create({
        data: {
          clientId: client.id,
          fullName: (fullName || name || 'Hiring Manager').trim(),
          designation: (designation || role || 'Hiring Manager').trim(),
          email: trimmedEmail,
          phone: (phone || '').trim(),
          isPrimary: makePrimary
        }
      });
    });
    res.status(201).json({ success: true, data: contact });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to add client contact' });
  }
});
router.delete('/clients/:id', requireRole([UserRole.ADMINISTRATOR]), clientController.deleteClient);
router.get('/vendors', clientController.getVendors);
router.post('/vendors', clientController.createVendor);
router.put('/vendors/:id', clientController.updateVendor);
router.delete('/vendors/:id', requireRole([UserRole.ADMINISTRATOR]), clientController.deleteVendor);

// SMTP Email Dispatch
router.post('/smtp/send', emailRateLimiter, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const {
      to,
      recipientEmail,
      recipientName,
      subject,
      html,
      bodyHtml,
      candidateName,
      requirementTitle,
      clientName,
      rate,
      workAuth,
      location
    } = req.body;

    const targetEmail = (to || recipientEmail || '').trim();
    if (!targetEmail) {
      return res.status(400).json({ success: false, message: 'Recipient email address is required.' });
    }

    const { general } = await getTenantSettings(tenantId);
    const brandName = (general.agencyName || general.legalEntityName || req.user?.agencyName || 'Staffing Agency').trim();

    const customSubject =
      typeof subject === 'string' && subject.trim()
        ? subject.replace(/[\r\n]+/g, ' ').trim()
        : undefined;
    const renderedSubmission = renderSubmissionEmail({
      brandName,
      recipientName: recipientName || 'Hiring Team',
      requirementTitle: requirementTitle || 'Open Requisition',
      clientName: clientName || 'your organization',
      candidateName: candidateName || 'N/A',
      workAuth: workAuth || 'Authorized',
      rate: rate || 'Competitive',
      location: location || 'Remote / Hybrid',
      senderName: req.user?.fullName || 'Recruitment Team',
      subject: customSubject,
    });
    const resolvedSubject = renderedSubmission.subject;
    const rawCustomHtml = html || bodyHtml;
    const resolvedHtml = rawCustomHtml
      ? sanitizeEmailHtml(String(rawCustomHtml))
      : renderedSubmission.html;

    const result = await smtpService.sendMail({
      to: targetEmail,
      recipientName,
      subject: resolvedSubject,
      html: resolvedHtml,
      tenantId,
      replyTo: typeof req.body?.replyTo === 'string' ? req.body.replyTo : req.user?.email,
    });

    if (!result.success) {
      const isUnconfigured = (result as any).code === 'SMTP_NOT_CONFIGURED';
      return res.status(400).json({
        success: false,
        delivered: false,
        configured: !isUnconfigured,
        code: isUnconfigured ? 'SMTP_NOT_CONFIGURED' : 'SMTP_SEND_FAILED',
        message:
          result.error ||
          (isUnconfigured
            ? 'Email sending is not set up yet. Please configure your email settings in Settings -> Email Setup.'
            : 'We could not send that email right now. Please check your email settings and try again.'),
        data: result,
      });
    }

    res.json({
      success: true,
      delivered: true,
      configured: true,
      message: `Submission email sent to ${targetEmail}`,
      data: result
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to dispatch email' });
  }
});

// Placements (commercial financial rate clearance required for mutations)
router.get('/placements', placementController.getPlacements);
router.post('/placements', requireUnmaskedRates, placementController.createPlacement);
router.put('/placements/:id', requireUnmaskedRates, placementController.updatePlacement);
router.post('/placements/:id/extend', requireUnmaskedRates, placementController.extendPlacement);
router.delete('/placements/:id', requireRole([UserRole.ADMINISTRATOR]), requireUnmaskedRates, placementController.deletePlacement);

// Users & Roles
router.get('/users', userController.getUsers);
router.get('/users/:id', userController.getUserById);
router.post('/users/invite', requireRole([UserRole.ADMINISTRATOR]), userController.inviteUser);
router.post('/users/invite/batch', requireRole([UserRole.ADMINISTRATOR]), userController.inviteUsersBatch);
router.post('/users/:id/resend-invite', requireRole([UserRole.ADMINISTRATOR]), userController.resendUserInvite);
router.put('/users/:id', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user || user.tenantId !== tenantId) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const targetIsSuperAdmin = await userService.isSuperAdmin(tenantId, user.id);
    if (targetIsSuperAdmin && req.user?.id !== user.id) {
      return res.status(403).json({
        success: false,
        message: 'The Super Admin account is protected and cannot be modified by another administrator.',
      });
    }
    const { name, fullName, email, role, desk, rateMasked, canManageBilling, status } = req.body;
    const roleMap: Record<string, any> = {
      Administrator: 'ADMINISTRATOR',
      ADMINISTRATOR: 'ADMINISTRATOR',
      'Senior Recruiter': 'SENIOR_RECRUITER',
      SENIOR_RECRUITER: 'SENIOR_RECRUITER',
      'Technical Recruiter': 'TECHNICAL_RECRUITER',
      TECHNICAL_RECRUITER: 'TECHNICAL_RECRUITER',
      'Bench Sales Lead': 'BENCH_SALES_LEAD',
      BENCH_SALES_LEAD: 'BENCH_SALES_LEAD',
      'Account Executive': 'ACCOUNT_EXECUTIVE',
      ACCOUNT_EXECUTIVE: 'ACCOUNT_EXECUTIVE',
      'Associate Recruiter': 'ASSOCIATE_RECRUITER',
      ASSOCIATE_RECRUITER: 'ASSOCIATE_RECRUITER',
    };
    const statusMap: Record<string, any> = {
      Active: 'ACTIVE',
      ACTIVE: 'ACTIVE',
      Suspended: 'SUSPENDED',
      SUSPENDED: 'SUSPENDED',
      Invited: 'INVITED',
      INVITED: 'INVITED',
    };

    const resolvedNextRole = role && roleMap[role] ? roleMap[role] : undefined;
    const resolvedNextStatus = status && statusMap[status] ? statusMap[status] : undefined;

    if (targetIsSuperAdmin) {
      if (resolvedNextRole && resolvedNextRole !== 'ADMINISTRATOR') {
        return res.status(403).json({
          success: false,
          message: 'Super Admin administrator role cannot be downgraded or revoked.',
        });
      }
      if (resolvedNextStatus && resolvedNextStatus !== 'ACTIVE') {
        return res.status(403).json({
          success: false,
          message: 'Super Admin account cannot be suspended or deactivated.',
        });
      }
    }

    if (req.user?.id === user.id && resolvedNextStatus === 'SUSPENDED') {
      return res.status(400).json({
        success: false,
        message: 'Cannot suspend your own active administrator account.',
      });
    }

    const normalizedEmail = email ? String(email).trim().toLowerCase() : undefined;
    if (email !== undefined && (!normalizedEmail || !normalizedEmail.includes('@'))) {
      return res.status(400).json({ success: false, message: 'Please provide a valid corporate email address.' });
    }
    if (normalizedEmail && normalizedEmail !== user.email.toLowerCase()) {
      const emailTaken = await prisma.user.findUnique({
        where: { email: normalizedEmail },
        select: { id: true },
      });
      if (emailTaken && emailTaken.id !== user.id) {
        return res.status(409).json({ success: false, message: 'A user with this email address already exists.' });
      }
    }

    const isSuspending = resolvedNextStatus === 'SUSPENDED' && user.status !== 'SUSPENDED';
    const isReactivating =
      user.status === 'SUSPENDED' &&
      (resolvedNextStatus === 'ACTIVE' || resolvedNextStatus === 'INVITED');

    if (isReactivating) {
      await planEnforcementService.assertSeatAvailable(tenantId, 1);
    }

    if (rateMasked !== undefined && Boolean(rateMasked) !== user.rateMasked) {
      await planEnforcementService.assertFeatureEnabled(tenantId, 'rateMaskingEnabled');
    }

    const effectiveNextRole = resolvedNextRole || user.role;
    let resolvedNextCanManageBilling: boolean | undefined;
    if (canManageBilling !== undefined) {
      const requestedBilling =
        effectiveNextRole === 'ADMINISTRATOR' ? Boolean(canManageBilling) : false;
      if (requestedBilling !== Boolean(user.canManageBilling)) {
        const actorIsSuperAdmin = req.user?.id
          ? await userService.isSuperAdmin(tenantId, req.user.id).catch(() => false)
          : false;
        if (!actorIsSuperAdmin) {
          return res.status(403).json({
            success: false,
            message: 'Only the Workspace Super Admin can grant or revoke billing management permission.',
          });
        }
        if (targetIsSuperAdmin && !requestedBilling) {
          return res.status(403).json({
            success: false,
            message: 'Super Admin billing management permission cannot be revoked.',
          });
        }
      }
      resolvedNextCanManageBilling = requestedBilling;
    } else if (resolvedNextRole && resolvedNextRole !== 'ADMINISTRATOR' && user.canManageBilling) {
      resolvedNextCanManageBilling = false;
    }

    await prisma.user.update({
      where: { id: user.id },
      data: {
        ...(fullName || name ? { fullName: String(fullName || name).trim() } : {}),
        ...(normalizedEmail ? { email: normalizedEmail } : {}),
        ...(resolvedNextRole ? { role: resolvedNextRole } : {}),
        ...(desk !== undefined ? { desk: String(desk).trim() } : {}),
        ...(rateMasked !== undefined ? { rateMasked: Boolean(rateMasked) } : {}),
        ...(resolvedNextCanManageBilling !== undefined
          ? { canManageBilling: resolvedNextCanManageBilling }
          : {}),
        ...(resolvedNextStatus ? { status: resolvedNextStatus } : {}),
        ...(isSuspending ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: { id: true },
    });
    if (isSuspending) {
      await revokeAllUserSessions(user.id);
    }
    const netMeta = extractRequestNetworkMeta(req);
    if (resolvedNextRole && resolvedNextRole !== user.role) {
      await complianceService.recordSecurityAuditEvent({
        tenantId,
        actorUserId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'USER_ROLE_CHANGED',
        targetType: 'USER',
        targetId: user.id,
        ...netMeta,
        metadata: { previousRole: user.role, nextRole: resolvedNextRole },
      });
    }
    if (rateMasked !== undefined && Boolean(rateMasked) !== user.rateMasked) {
      await complianceService.recordSecurityAuditEvent({
        tenantId,
        actorUserId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'USER_RATE_MASK_CHANGED',
        targetType: 'USER',
        targetId: user.id,
        ...netMeta,
        metadata: { previousRateMasked: user.rateMasked, rateMasked: Boolean(rateMasked) },
      });
    }
    if (
      resolvedNextCanManageBilling !== undefined &&
      resolvedNextCanManageBilling !== Boolean(user.canManageBilling)
    ) {
      await complianceService.recordSecurityAuditEvent({
        tenantId,
        actorUserId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'USER_BILLING_PERMISSION_CHANGED',
        targetType: 'USER',
        targetId: user.id,
        ...netMeta,
        metadata: {
          previousCanManageBilling: Boolean(user.canManageBilling),
          canManageBilling: resolvedNextCanManageBilling,
        },
      });
    }
    if (resolvedNextStatus && resolvedNextStatus !== user.status) {
      await complianceService.recordSecurityAuditEvent({
        tenantId,
        actorUserId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        action: 'USER_STATUS_CHANGED',
        targetType: 'USER',
        targetId: user.id,
        ...netMeta,
        metadata: { previousStatus: user.status, nextStatus: resolvedNextStatus },
      });
    }
    const enrichedUpdated = await userService.getUserById(user.id, tenantId);
    res.json({ success: true, data: enrichedUpdated });
  } catch (error: any) {
    if (error?.code === 'P2002') {
      return res.status(409).json({ success: false, message: 'A user with this email address already exists.' });
    }
    sendControllerError(res, error, 500, 'Failed to update user');
  }
});
router.patch('/users/:id/rate-mask', requireRole([UserRole.ADMINISTRATOR]), userController.toggleUserRateMask);
router.patch('/users/:id/status', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user || user.tenantId !== tenantId) return res.status(404).json({ success: false, message: 'User not found' });
    if (await userService.isSuperAdmin(tenantId, user.id)) {
      return res.status(403).json({ success: false, message: 'The Super Admin account is protected and cannot be suspended.' });
    }
    if (req.user?.id === user.id) {
      return res.status(400).json({ success: false, message: 'Cannot suspend your own active administrator account.' });
    }
    const nextStatus = user.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    if (nextStatus === 'ACTIVE' && user.status === 'SUSPENDED') {
      await planEnforcementService.assertSeatAvailable(tenantId, 1);
    }
    const updated = await prisma.user.update({
      where: { id: req.params.id },
      data: {
        status: nextStatus,
        ...(nextStatus === 'SUSPENDED' ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: { id: true, fullName: true, status: true }
    });
    if (nextStatus === 'SUSPENDED') {
      await revokeAllUserSessions(user.id);
    }
    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: 'USER_STATUS_CHANGED',
      targetType: 'USER',
      targetId: user.id,
      ...extractRequestNetworkMeta(req),
      metadata: { previousStatus: user.status, nextStatus },
    });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to update user status');
  }
});
router.delete('/users/:id', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const user = await prisma.user.findUnique({ where: { id: req.params.id } });
    if (!user || user.tenantId !== tenantId) return res.status(404).json({ success: false, message: 'User not found' });
    if (await userService.isSuperAdmin(tenantId, user.id)) {
      return res.status(403).json({ success: false, message: 'The Super Admin account is protected and cannot be deleted.' });
    }
    if (req.user?.id === user.id) {
      return res.status(400).json({ success: false, message: 'Cannot delete your own administrator account.' });
    }
    await prisma.user.delete({ where: { id: req.params.id } });
    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: 'USER_DELETED',
      targetType: 'USER',
      targetId: user.id,
      ...extractRequestNetworkMeta(req),
      metadata: { deletedRole: user.role },
    });
    res.json({ success: true, message: 'User removed successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to delete user' });
  }
});

// Public Application Form Templates (Multiple Forms + Default Selection)
router.get('/application-forms', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const forms = await getApplicationForms(tenantId);
    res.json({ success: true, data: forms });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error?.message || 'Failed to load application forms',
    });
  }
});

router.post(
  '/application-forms',
  requireRole([UserRole.ADMINISTRATOR]),
  async (req: Request, res: Response) => {
    try {
      const tenantId = req.user?.tenantId || 'squadpipe-agency';
      await planEnforcementService.assertFeatureEnabled(tenantId, 'customFormsEnabled');
      const existing = await getApplicationForms(tenantId);
      const body = req.body || {};
      const name = String(body.name || '').trim();
      if (!name) {
        return res.status(400).json({ success: false, message: 'Form name is required.' });
      }
      const makeDefault = Boolean(body.isDefault);
      const created: ApplicationFormTemplate = {
        id: `form-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        name,
        description: String(body.description || '').trim(),
        heading: String(body.heading || '').trim(),
        subheading: sanitizePublicSummaryHtml(String(body.subheading || '')),
        isDefault: makeDefault,
        includeCurrentTitle: body.includeCurrentTitle !== false,
        requireCurrentTitle: Boolean(body.includeCurrentTitle !== false && body.requireCurrentTitle),
        includeExpectedRate: body.includeExpectedRate !== false,
        requireExpectedRate: Boolean(body.includeExpectedRate !== false && body.requireExpectedRate),
        includeVendorName: Boolean(body.includeVendorName),
        requireVendorName: Boolean(body.includeVendorName && body.requireVendorName),
        includeNoticePeriod: Boolean(body.includeNoticePeriod),
        requireNoticePeriod: Boolean(body.includeNoticePeriod && body.requireNoticePeriod),
        includeLinkedinUrl: Boolean(body.includeLinkedinUrl),
        requireLinkedinUrl: Boolean(body.includeLinkedinUrl && body.requireLinkedinUrl),
        fieldWidths:
          body.fieldWidths && typeof body.fieldWidths === 'object' ? body.fieldWidths : undefined,
        fieldOrder: Array.isArray(body.fieldOrder) ? body.fieldOrder : undefined,
        customFieldKeys: Array.isArray(body.customFieldKeys)
          ? body.customFieldKeys.map((k: any) => String(k).trim()).filter(Boolean)
          : [],
        customFields: Array.isArray(body.customFields) ? body.customFields : [],
        updatedAt: new Date().toISOString(),
      };
      const nextList = makeDefault
        ? [...existing.map((f) => ({ ...f, isDefault: false })), created]
        : [...existing, created];
      const saved = await saveApplicationForms(tenantId, nextList);
      res.status(201).json({ success: true, data: saved });
    } catch (error: any) {
      sendControllerError(res, error, 500, 'Failed to create application form');
    }
  }
);

router.put(
  '/application-forms/:id',
  requireRole([UserRole.ADMINISTRATOR]),
  async (req: Request, res: Response) => {
    try {
      const tenantId = req.user?.tenantId || 'squadpipe-agency';
      await planEnforcementService.assertFeatureEnabled(tenantId, 'customFormsEnabled');
      const existing = await getApplicationForms(tenantId);
      const targetIdx = existing.findIndex((f) => f.id === req.params.id);
      if (targetIdx === -1) {
        return res.status(404).json({ success: false, message: 'Application form not found.' });
      }
      const current = existing[targetIdx];
      const body = req.body || {};
      const name = body.name !== undefined ? String(body.name || '').trim() : current.name;
      if (!name) {
        return res.status(400).json({ success: false, message: 'Form name is required.' });
      }
      const makeDefault = body.isDefault !== undefined ? Boolean(body.isDefault) : current.isDefault;
      const includeCurrentTitle =
        body.includeCurrentTitle !== undefined
          ? Boolean(body.includeCurrentTitle)
          : current.includeCurrentTitle;
      const includeExpectedRate =
        body.includeExpectedRate !== undefined
          ? Boolean(body.includeExpectedRate)
          : current.includeExpectedRate;
      const includeVendorName =
        body.includeVendorName !== undefined
          ? Boolean(body.includeVendorName)
          : current.includeVendorName;
      const includeNoticePeriod =
        body.includeNoticePeriod !== undefined
          ? Boolean(body.includeNoticePeriod)
          : current.includeNoticePeriod;
      const includeLinkedinUrl =
        body.includeLinkedinUrl !== undefined
          ? Boolean(body.includeLinkedinUrl)
          : current.includeLinkedinUrl;

      const updatedItem: ApplicationFormTemplate = {
        ...current,
        name,
        description:
          body.description !== undefined ? String(body.description || '').trim() : current.description,
        heading:
          body.heading !== undefined
            ? String(body.heading || '').trim()
            : current.heading,
        subheading:
          body.subheading !== undefined
            ? sanitizePublicSummaryHtml(String(body.subheading || ''))
            : current.subheading,
        isDefault: makeDefault,
        includeCurrentTitle,
        requireCurrentTitle: Boolean(
          includeCurrentTitle &&
          (body.requireCurrentTitle !== undefined
            ? body.requireCurrentTitle
            : current.requireCurrentTitle)
        ),
        includeExpectedRate,
        requireExpectedRate: Boolean(
          includeExpectedRate &&
          (body.requireExpectedRate !== undefined
            ? body.requireExpectedRate
            : current.requireExpectedRate)
        ),
        includeVendorName,
        requireVendorName: Boolean(
          includeVendorName &&
          (body.requireVendorName !== undefined
            ? body.requireVendorName
            : current.requireVendorName)
        ),
        includeNoticePeriod,
        requireNoticePeriod: Boolean(
          includeNoticePeriod &&
          (body.requireNoticePeriod !== undefined
            ? body.requireNoticePeriod
            : current.requireNoticePeriod)
        ),
        includeLinkedinUrl,
        requireLinkedinUrl: Boolean(
          includeLinkedinUrl &&
          (body.requireLinkedinUrl !== undefined
            ? body.requireLinkedinUrl
            : current.requireLinkedinUrl)
        ),
        fieldWidths:
          body.fieldWidths && typeof body.fieldWidths === 'object'
            ? body.fieldWidths
            : current.fieldWidths,
        fieldOrder: Array.isArray(body.fieldOrder) ? body.fieldOrder : current.fieldOrder,
        customFieldKeys: Array.isArray(body.customFieldKeys)
          ? body.customFieldKeys.map((k: any) => String(k).trim()).filter(Boolean)
          : current.customFieldKeys,
        customFields: Array.isArray(body.customFields)
          ? body.customFields
          : current.customFields || [],
        updatedAt: new Date().toISOString(),
      };

      const nextList = existing.map((f, idx) => {
        if (idx === targetIdx) return updatedItem;
        return makeDefault ? { ...f, isDefault: false } : f;
      });
      const saved = await saveApplicationForms(tenantId, nextList);
      res.json({ success: true, data: saved });
    } catch (error: any) {
      sendControllerError(res, error, 500, 'Failed to update application form');
    }
  }
);

router.patch(
  '/application-forms/:id/default',
  requireRole([UserRole.ADMINISTRATOR]),
  async (req: Request, res: Response) => {
    try {
      const tenantId = req.user?.tenantId || 'squadpipe-agency';
      await planEnforcementService.assertFeatureEnabled(tenantId, 'customFormsEnabled');
      const existing = await getApplicationForms(tenantId);
      if (!existing.some((f) => f.id === req.params.id)) {
        return res.status(404).json({ success: false, message: 'Application form not found.' });
      }
      const nextList = existing.map((f) => ({
        ...f,
        isDefault: f.id === req.params.id,
        ...(f.id === req.params.id ? { updatedAt: new Date().toISOString() } : {}),
      }));
      const saved = await saveApplicationForms(tenantId, nextList);
      res.json({ success: true, data: saved });
    } catch (error: any) {
      sendControllerError(res, error, 500, 'Failed to set default application form');
    }
  }
);

router.delete(
  '/application-forms/:id',
  requireRole([UserRole.ADMINISTRATOR]),
  async (req: Request, res: Response) => {
    try {
      const tenantId = req.user?.tenantId || 'squadpipe-agency';
      await planEnforcementService.assertFeatureEnabled(tenantId, 'customFormsEnabled');
      const existing = await getApplicationForms(tenantId);
      if (existing.length <= 1) {
        return res.status(400).json({
          success: false,
          message: 'At least one application form template must remain.',
        });
      }
      const remaining = existing.filter((f) => f.id !== req.params.id);
      if (remaining.length === existing.length) {
        return res.status(404).json({ success: false, message: 'Application form not found.' });
      }
      const saved = await saveApplicationForms(tenantId, remaining);
      res.json({ success: true, data: saved });
    } catch (error: any) {
      sendControllerError(res, error, 500, 'Failed to delete application form');
    }
  }
);

// Custom Fields
router.get('/custom-fields', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const { search, scope, entity, page, limit } = req.query;
    const where: any = { tenantId };

    const rawScope = String(scope || entity || '').trim().toUpperCase();
    if (rawScope && rawScope !== 'ALL') {
      where.entity = rawScope;
    }

    const q = search ? String(search).trim() : '';
    if (q) {
      where.OR = [
        { name: { contains: q, mode: 'insensitive' } },
        { key: { contains: q, mode: 'insensitive' } },
      ];
    }

    const { sortBy, sortDir } = parseSortParams(req.query as Record<string, any>, [
      'name',
      'entity',
      'type',
      'required',
      'active',
      'createdAt',
    ]);
    const orderBy = buildPrismaOrderBy<Prisma.CustomFieldDefinitionOrderByWithRelationInput>(
      sortBy,
      sortDir,
      {
        name: (d) => [{ name: d }, { id: d }],
        entity: (d) => [{ entity: d }, { id: d }],
        type: (d) => [{ type: d }, { id: d }],
        required: (d) => [{ required: d }, { id: d }],
        active: (d) => [{ active: d }, { id: d }],
        createdAt: (d) => [{ createdAt: d }, { id: d }],
      },
      [{ createdAt: 'desc' }, { id: 'desc' }]
    ) as Prisma.CustomFieldDefinitionOrderByWithRelationInput[];

    const parsedPage = page ? Math.max(1, parseInt(String(page), 10) || 1) : undefined;
    const parsedLimit = limit ? Math.max(1, Math.min(100, parseInt(String(limit), 10) || 10)) : undefined;

    if (parsedPage === undefined && parsedLimit === undefined) {
      const fields = await prisma.customFieldDefinition.findMany({
        where,
        orderBy,
      });
      return res.json({
        success: true,
        data: fields,
        pagination: { page: 1, limit: fields.length || 10, total: fields.length, totalPages: 1 }
      });
    }

    const currentPage = parsedPage || 1;
    const currentLimit = parsedLimit || 10;
    const [total, fields] = await Promise.all([
      prisma.customFieldDefinition.count({ where }),
      prisma.customFieldDefinition.findMany({
        where,
        orderBy,
        skip: (currentPage - 1) * currentLimit,
        take: currentLimit
      })
    ]);

    res.json({
      success: true,
      data: fields,
      pagination: {
        page: currentPage,
        limit: currentLimit,
        total,
        totalPages: Math.max(1, Math.ceil(total / currentLimit))
      }
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to fetch custom fields' });
  }
});
const CUSTOM_FIELD_ENUM_MAP: Record<string, any> = {
  TEXT: 'TEXT',
  SHORT_TEXT: 'TEXT',
  TEXTAREA: 'TEXTAREA',
  LONG_TEXT: 'TEXTAREA',
  RICH_TEXT: 'RICH_TEXT',
  RICHTEXT: 'RICH_TEXT',
  DROPDOWN: 'DROPDOWN',
  MULTISELECT: 'MULTISELECT',
  MULTI_SELECT: 'MULTISELECT',
  DATE: 'DATE',
  NUMBER: 'NUMBER',
  CURRENCY: 'NUMBER',
  BOOLEAN: 'BOOLEAN',
  YES_NO: 'BOOLEAN',
  EMAIL: 'EMAIL',
  PHONE: 'PHONE',
  URL: 'URL',
};

function resolveCustomFieldEnumType(rawType?: unknown): any {
  const key = String(rawType || 'TEXT')
    .trim()
    .toUpperCase()
    .replace(/[\(\)\$]/g, '')
    .trim()
    .replace(/[\s\/-]+/g, '_');
  return CUSTOM_FIELD_ENUM_MAP[key] || 'TEXT';
}

router.post('/custom-fields', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    await planEnforcementService.assertQuotaLimit(tenantId, 'customFields', 1);
    const { name, entity, type, options, required } = req.body;
    const key = name.toLowerCase().replace(/[^a-z0-9]/g, '_') + '_' + Date.now();
    const entityUpper = (entity || 'CONSULTANT').toUpperCase();

    const created = await prisma.customFieldDefinition.create({
      data: {
        tenantId,
        name,
        key,
        entity: (entityUpper as any),
        type: resolveCustomFieldEnumType(type),
        options: options ? { values: options } : undefined,
        required: !!required,
        active: true
      }
    });
    res.status(201).json({ success: true, data: created });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to create custom field');
  }
});
router.put('/custom-fields/:id', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const existing = await prisma.customFieldDefinition.findFirst({
      where: { id: req.params.id, tenantId },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Custom field not found' });
    }
    const { name, entity, type, options, required, active } = req.body;
    const entityUpper = entity ? String(entity).toUpperCase() : undefined;

    const updated = await prisma.customFieldDefinition.update({
      where: { id: existing.id },
      data: {
        ...(name !== undefined ? { name: String(name).trim() } : {}),
        ...(entityUpper ? { entity: entityUpper as any } : {}),
        ...(type !== undefined ? { type: resolveCustomFieldEnumType(type) } : {}),
        ...(options !== undefined ? { options: options ? { values: options } : undefined } : {}),
        ...(required !== undefined ? { required: Boolean(required) } : {}),
        ...(active !== undefined ? { active: Boolean(active) } : {}),
      },
    });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to update custom field' });
  }
});
router.delete('/custom-fields/:id', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const existing = await prisma.customFieldDefinition.findFirst({
      where: { id: req.params.id, tenantId },
    });
    if (!existing) {
      return res.status(404).json({ success: false, message: 'Custom field not found' });
    }
    await prisma.customFieldDefinition.delete({ where: { id: existing.id } });
    res.json({ success: true, message: 'Custom field deleted successfully' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: 'Failed to delete custom field' });
  }
});

// Master Dropdown Taxonomies (Add, Edit, Remove)
const mapTaxonomyCategory = (category?: string): 'WORK_AUTH' | 'PAYMENT_TERMS' | 'EDUCATION' | 'STAGES' | null => {
  const map: Record<string, 'WORK_AUTH' | 'PAYMENT_TERMS' | 'EDUCATION' | 'STAGES'> = {
    workAuth: 'WORK_AUTH',
    WORK_AUTH: 'WORK_AUTH',
    paymentTerms: 'PAYMENT_TERMS',
    PAYMENT_TERMS: 'PAYMENT_TERMS',
    education: 'EDUCATION',
    EDUCATION: 'EDUCATION',
    stages: 'STAGES',
    STAGES: 'STAGES',
  };
  return (category && map[category]) || null;
};

router.get('/taxonomies', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const allRows = await prisma.masterTaxonomy.findMany({
      where: { tenantId },
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
    });

    const existingKeySet = new Set(allRows.map((r) => `${r.category}:${r.optionValue}`));
    const missingDefaults = DEFAULT_TAXONOMIES.filter(
      (d) => !existingKeySet.has(`${d.category}:${d.optionValue}`)
    ).map((d) => ({
      ...d,
      tenantId,
    }));

    let rows = allRows.filter((r) => r.active);
    if (missingDefaults.length > 0) {
      await prisma.masterTaxonomy.createMany({
        data: missingDefaults,
        skipDuplicates: true,
      });
      rows = await prisma.masterTaxonomy.findMany({
        where: { tenantId, active: true },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    }

    const grouped = {
      workAuth: rows.filter((r) => r.category === 'WORK_AUTH').map((r) => r.optionValue),
      paymentTerms: rows.filter((r) => r.category === 'PAYMENT_TERMS').map((r) => r.optionValue),
      education: rows.filter((r) => r.category === 'EDUCATION').map((r) => r.optionValue),
      stages: rows.filter((r) => r.category === 'STAGES').map((r) => r.optionValue),
    };

    res.json({ success: true, data: grouped, items: rows });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to fetch taxonomies' });
  }
});

router.post('/taxonomies', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const mappedCat = mapTaxonomyCategory(req.body.category);
    const rawInputs: unknown[] = Array.isArray(req.body.optionValues)
      ? req.body.optionValues
      : req.body.optionValue !== undefined
        ? [req.body.optionValue]
        : [];
    const seen = new Set<string>();
    const values: string[] = [];
    for (const entry of rawInputs) {
      const trimmed = String(entry ?? '').trim();
      if (!trimmed) continue;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      values.push(trimmed);
    }
    if (!mappedCat || values.length === 0) {
      return res.status(400).json({ success: false, message: 'Valid category and at least one optionValue are required' });
    }

    const items = await prisma.$transaction(async (tx) => {
      const maxOrder = await tx.masterTaxonomy.aggregate({
        where: { tenantId, category: mappedCat },
        _max: { sortOrder: true },
      });
      let nextOrder = (maxOrder._max.sortOrder ?? -1) + 1;
      const saved = [];
      for (const optionValue of values) {
        const existing = await tx.masterTaxonomy.findUnique({
          where: { tenantId_category_optionValue: { tenantId, category: mappedCat, optionValue } },
        });
        if (existing) {
          saved.push(
            await tx.masterTaxonomy.update({
              where: { id: existing.id },
              data: { active: true },
            })
          );
        } else {
          saved.push(
            await tx.masterTaxonomy.create({
              data: {
                tenantId,
                category: mappedCat,
                optionValue,
                active: true,
                sortOrder: nextOrder++,
              },
            })
          );
        }
      }
      return saved;
    });

    res.status(201).json({ success: true, data: items[0], items });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to add taxonomy option' });
  }
});

router.put('/taxonomies', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const mappedCat = mapTaxonomyCategory(req.body.category);
    const oldValue = String(req.body.oldValue || '').trim();
    const newValue = String(req.body.newValue || '').trim();
    if (!mappedCat || !oldValue || !newValue) {
      return res.status(400).json({ success: false, message: 'Valid category, oldValue, and newValue are required' });
    }
    await prisma.masterTaxonomy.updateMany({
      where: { tenantId, category: mappedCat, optionValue: oldValue },
      data: { optionValue: newValue },
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to update taxonomy option' });
  }
});

router.delete('/taxonomies', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const category = (req.body?.category ?? req.query?.category) as string | undefined;
    const optionValue = (req.body?.optionValue ?? req.query?.optionValue) as string | undefined;
    const mappedCat = mapTaxonomyCategory(category);
    const trimmed = String(optionValue || '').trim();
    if (!mappedCat || !trimmed) {
      return res.status(400).json({ success: false, message: 'Valid category and optionValue are required' });
    }
    await prisma.masterTaxonomy.updateMany({
      where: { tenantId, category: mappedCat, optionValue: trimmed },
      data: { active: false },
    });
    res.json({ success: true });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to delete taxonomy option' });
  }
});

// Automations & Audits (workspace rule configuration restricted to Administrators)
router.get('/automations/rules', automationController.getAutomationRules);
router.post('/automations/rules/seed-defaults', requireRole([UserRole.ADMINISTRATOR]), automationController.seedDefaultAutomationRules);
router.post('/automations/rules', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    await planEnforcementService.assertQuotaLimit(tenantId, 'automationRules', 1);
    const { name, category, triggerEvent, icon, color, whenText, threshold, thenSummary, actionPills } = req.body;
    const catUpper = String(category || 'CUSTOM').toUpperCase();
    const validCategories = ['FEEDBACK', 'INTERVIEW', 'STALE_REQ', 'CONTRACT', 'COMPLIANCE', 'CUSTOM'];
    const normalizedCategory = validCategories.includes(catUpper) ? catUpper : 'CUSTOM';

    const triggerMap: Record<string, string> = {
      FEEDBACK: 'FEEDBACK_DELAYED',
      INTERVIEW: 'INTERVIEW_TODAY',
      STALE_REQ: 'STALE_REQ',
      CONTRACT: 'CONTRACT_ENDING',
      COMPLIANCE: 'VISA_EXPIRING',
      CUSTOM: 'CUSTOM',
    };
    const defaultIconMap: Record<string, string> = {
      FEEDBACK: 'fa-solid fa-comments',
      INTERVIEW: 'fa-solid fa-calendar-check',
      STALE_REQ: 'fa-solid fa-briefcase',
      CONTRACT: 'fa-solid fa-file-contract',
      COMPLIANCE: 'fa-solid fa-shield-halved',
      CUSTOM: 'fa-solid fa-bolt',
    };
    const defaultColorMap: Record<string, string> = {
      FEEDBACK: 'amber',
      INTERVIEW: 'blue',
      STALE_REQ: 'rose',
      CONTRACT: 'purple',
      COMPLIANCE: 'emerald',
      CUSTOM: 'amber',
    };

    const rule = await prisma.automationRule.create({
      data: {
        tenantId,
        name,
        category: normalizedCategory as any,
        triggerEvent: (triggerEvent || triggerMap[normalizedCategory] || 'CUSTOM') as any,
        icon: icon || defaultIconMap[normalizedCategory] || 'fa-solid fa-bolt',
        color: color || defaultColorMap[normalizedCategory] || 'amber',
        whenText: whenText || '',
        threshold: threshold || 'Immediate',
        thenSummary: thenSummary || '',
        actions: actionPills || [],
        createdById: req.user?.id,
        active: true
      }
    });
    res.status(201).json({ success: true, data: rule });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to create rule');
  }
});
router.patch('/automations/rules/:id/toggle', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const rule = await prisma.automationRule.findFirst({ where: { id: req.params.id, tenantId } });
    if (!rule) return res.status(404).json({ success: false, message: 'Rule not found' });
    if (!rule.active) {
      const policy = await planEnforcementService.getPolicySnapshot(tenantId);
      if (policy.maxAutomationRules !== null) {
        const activeCount = await prisma.automationRule.count({ where: { tenantId, active: true } });
        if (activeCount >= policy.maxAutomationRules) {
          throw createPlanUpgradeError({
            code: 'PLAN_LIMIT_REACHED',
            statusCode: 403,
            limitType: 'automationRules',
            current: activeCount,
            limit: policy.maxAutomationRules,
            requiredPlan:
              policy.planCode === 'free'
                ? 'starter'
                : policy.planCode === 'starter'
                  ? 'team'
                  : 'growth',
            message:
              policy.maxAutomationRules === 0
                ? 'Automation & SLA alert rules are not available on 14-Day Starter Trial. Upgrade to Starter ($178/mo).'
                : `Active automation rule limit reached (${activeCount}/${policy.maxAutomationRules}). Upgrade to ${policy.planCode === 'starter' ? 'Team ($288/mo) for 10 rules or Growth ($372/mo)' : 'Growth ($372/mo)'} for unlimited rules.`,
          });
        }
      }
    }
    const updated = await prisma.automationRule.update({
      where: { id: rule.id },
      data: { active: !rule.active }
    });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to toggle rule');
  }
});
router.patch('/automations/rules/:id', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const rule = await prisma.automationRule.findFirst({ where: { id: req.params.id, tenantId } });
    if (!rule) return res.status(404).json({ success: false, message: 'Rule not found' });

    const { threshold, whenText, thenSummary, name, active, category, triggerEvent, actionPills } = req.body;
    const catUpper = category ? String(category).toUpperCase() : undefined;
    const validCategories = ['FEEDBACK', 'INTERVIEW', 'STALE_REQ', 'CONTRACT', 'COMPLIANCE', 'CUSTOM'];

    const updated = await prisma.automationRule.update({
      where: { id: rule.id },
      data: {
        ...(threshold !== undefined ? { threshold } : {}),
        ...(whenText !== undefined ? { whenText } : {}),
        ...(thenSummary !== undefined ? { thenSummary } : {}),
        ...(name !== undefined ? { name } : {}),
        ...(active !== undefined ? { active: Boolean(active) } : {}),
        ...(catUpper && validCategories.includes(catUpper) ? { category: catUpper as any } : {}),
        ...(triggerEvent !== undefined ? { triggerEvent: triggerEvent as any } : {}),
        ...(actionPills !== undefined ? { actions: actionPills } : {}),
      }
    });
    res.json({ success: true, data: updated });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to update rule' });
  }
});
router.delete('/automations/rules/:id', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const rule = await prisma.automationRule.findFirst({ where: { id: req.params.id, tenantId } });
    if (!rule) return res.status(404).json({ success: false, message: 'Rule not found' });
    await prisma.automationRule.delete({ where: { id: rule.id } });
    res.json({ success: true, message: 'Automation rule deleted' });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to delete rule' });
  }
});
router.post('/automations/rules/:id/test', automationController.testTriggerRule);
router.get('/automations/audit-logs', automationController.getAutomationAuditLogs);

// SLA Tasks
router.get('/sla-tasks', slaController.getSlaTasks);
router.post('/sla-tasks/evaluate', slaController.evaluateSlaRadar);
router.patch('/sla-tasks/:id/complete', slaController.completeSlaTask);

// Workspace General & AI Usage Settings
router.get('/settings', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const [settings, aiCapabilities] = await Promise.all([
      getTenantSettings(tenantId),
      aiUsageService.getEffectivePublicAiCapabilities(tenantId),
    ]);

    res.json({
      success: true,
      data: {
        general: settings.general,
        ai: aiCapabilities,
      },
    });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to load settings' });
  }
});

router.get('/settings/ai-usage', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const summary = await aiUsageService.getMonthlyUsageSummary(tenantId);
    res.json({ success: true, data: summary, payment: getPublicPaymentConfig() });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to load AI usage metrics' });
  }
});

// Non-financial workspace plan capabilities, quotas & trial status for UI gating (all workspace roles)
router.get('/billing/policy', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const [policy, usage] = await Promise.all([
      planEnforcementService.getPolicySnapshot(tenantId),
      planEnforcementService.getUsageCounters(tenantId),
    ]);
    res.json({
      success: true,
      data: {
        ...policy,
        usage,
      },
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to load workspace plan policy');
  }
});

// Self-Serve SaaS Billing, Checkout, Customer Portal & Extra Seat Management (Admin read-only; mutations restricted to Super Admin or delegated billing managers)
router.get('/billing/config', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const isSuperAdmin = req.user?.id
      ? await userService.isSuperAdmin(tenantId, req.user.id).catch(() => false)
      : false;
    const canManageBilling = canUserManageBillingPure({
      role: req.user?.role,
      isSuperAdmin,
      canManageBilling: req.user?.canManageBilling,
    });
    const plans = await aiUsageService.listSubscriptionPlans(false);
    res.json({
      success: true,
      data: {
        payment: {
          ...getPublicPaymentConfig(),
          canManageBilling,
        },
        permissions: {
          isSuperAdmin,
          canManageBilling,
        },
        plans,
        creditPacks: CREDIT_TOPUP_PACKS,
      },
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to load billing configuration');
  }
});

router.post('/billing/checkout', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const body = req.body || {};
    const kind = body.kind === 'credits' ? 'credits' : 'plan';
    const result = await paymentGatewayService.createCheckoutForTenant({
      tenantId,
      userEmail: req.user?.email || '',
      userName: req.user?.fullName || req.user?.agencyName || 'Workspace Admin',
      input: {
        kind,
        planCode: body.planCode,
        billingInterval: body.billingInterval,
        extraSeats: body.extraSeats,
        packCode: body.packCode,
        returnPath: body.returnPath,
        confirmSwitchFromCustom: Boolean(body.confirmSwitchFromCustom),
      },
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to create checkout session');
  }
});

router.get('/billing/account-requests', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const requestedLimit = Number(req.query.limit) || 100;
    const isAdmin = req.user?.role === UserRole.ADMINISTRATOR;
    const requests = await tenantAccountRequestService.listRequestsForTenant(
      tenantId,
      requestedLimit,
      isAdmin ? undefined : { requesterUserId: req.user?.id || '__none__' }
    );
    res.json({ success: true, data: requests });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to load account requests');
  }
});

router.post('/billing/account-requests', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const isAdmin = req.user?.role === UserRole.ADMINISTRATOR;
    const networkMeta = extractRequestNetworkMeta(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const requestedType = String(body.requestType || '').trim().toUpperCase();
    if (isAdmin && requestedType && requestedType !== 'GENERAL_SUPPORT') {
      const isSuperAdmin = req.user?.id
        ? await userService.isSuperAdmin(tenantId, req.user.id).catch(() => false)
        : false;
      if (
        !canUserManageBillingPure({
          role: req.user?.role,
          isSuperAdmin,
          canManageBilling: req.user?.canManageBilling,
        })
      ) {
        res.status(403).json({
          success: false,
          code: 'BILLING_PERMISSION_REQUIRED',
          message:
            'Only the Workspace Super Admin or an Administrator granted billing permission can submit plan or billing change requests.',
        });
        return;
      }
    }
    const created = await tenantAccountRequestService.submitCustomerRequest({
      tenantId,
      userId: req.user?.id || null,
      userEmail: req.user?.email || '',
      userName: req.user?.fullName || null,
      agencyName: req.user?.agencyName || null,
      ipAddress: networkMeta.ipAddress,
      userAgent: networkMeta.userAgent,
      input: isAdmin
        ? {
            requestType: body.requestType,
            requestedSeats: body.requestedSeats,
            requestedCandidates: body.requestedCandidates,
            requestedAiCredits: body.requestedAiCredits,
            preferredInterval: body.preferredInterval,
            contactPhone: body.contactPhone,
            message: body.message,
          }
        : {
            requestType: 'GENERAL_SUPPORT',
            contactPhone: body.contactPhone,
            message: body.message,
          },
    });
    res.status(201).json({
      success: true,
      data: created,
      message: 'Your support ticket has been sent to our team. We will respond shortly.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to submit support ticket');
  }
});

router.post('/billing/account-requests/:requestId/reply', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const requestId = String(req.params.requestId || '').trim();
    if (!requestId) {
      res.status(400).json({ success: false, message: 'Invalid ticket ID.' });
      return;
    }
    const networkMeta = extractRequestNetworkMeta(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const result = await tenantAccountRequestService.replyToTicketByCustomer({
      tenantId,
      requestId,
      userId: req.user?.id || null,
      userEmail: req.user?.email || '',
      userName: req.user?.fullName || null,
      isAdmin: req.user?.role === UserRole.ADMINISTRATOR,
      message: typeof body.message === 'string' ? body.message : '',
      reopenIfClosed: body.reopenIfClosed !== false,
      ipAddress: networkMeta.ipAddress,
      userAgent: networkMeta.userAgent,
    });
    res.status(201).json({
      success: true,
      data: result.request,
      reopened: result.reopened,
      message: result.reopened
        ? 'Reply sent and ticket reopened.'
        : 'Reply sent to the support team.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to post ticket reply');
  }
});

router.post('/billing/account-requests/:requestId/reopen', async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const requestId = String(req.params.requestId || '').trim();
    if (!requestId) {
      res.status(400).json({ success: false, message: 'Invalid ticket ID.' });
      return;
    }
    const networkMeta = extractRequestNetworkMeta(req);
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const updated = await tenantAccountRequestService.reopenTicketByCustomer({
      tenantId,
      requestId,
      userId: req.user?.id || null,
      userEmail: req.user?.email || '',
      userName: req.user?.fullName || null,
      isAdmin: req.user?.role === UserRole.ADMINISTRATOR,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      ipAddress: networkMeta.ipAddress,
      userAgent: networkMeta.userAgent,
    });
    res.json({
      success: true,
      data: updated,
      message: 'Support ticket reopened.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to reopen support ticket');
  }
});

router.post('/billing/portal', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.createPortalForTenant(tenantId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to open billing portal');
  }
});

router.get('/billing/invoices', billingRateLimiter, requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.listInvoicesForTenant(tenantId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to load billing invoices');
  }
});

router.get('/billing/invoices/:invoiceId/download', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.downloadInvoiceForTenant(
      tenantId,
      String(req.params.invoiceId || '')
    );
    if (result.kind === 'buffer' && result.data) {
      res.setHeader('Content-Type', result.contentType || 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.filename || 'squadpipe-invoice.pdf'}"`
      );
      res.send(result.data);
      return;
    }
    res.json({ success: true, data: { url: result.url } });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to download invoice PDF');
  }
});

router.get('/billing/checkout-context', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const transactionId = String(
      req.query?.txn || req.query?.transactionId || req.query?.sessionId || ''
    ).trim();
    const result = await paymentGatewayService.getCheckoutContextForTenant(tenantId, transactionId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to load checkout session context');
  }
});

router.post('/billing/sync-transaction', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const transactionId = String(
      req.body?.transactionId || req.body?.paymentId || req.body?.sessionId || ''
    ).trim();
    const result = await paymentGatewayService.syncTransactionForTenant(tenantId, transactionId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to verify payment transaction');
  }
});

router.post('/billing/preview-checkout', billingRateLimiter, requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const body = req.body || {};
    const result = await paymentGatewayService.previewCheckoutForTenant({
      tenantId,
      input: {
        planCode: body.planCode,
        billingInterval: body.billingInterval,
        extraSeats: body.extraSeats,
      },
    });
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to calculate upgrade balance adjustment');
  }
});

router.post('/billing/sync-subscription', billingRateLimiter, requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.syncSubscriptionStatusForTenant(tenantId);
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to sync subscription status');
  }
});

router.post('/billing/cancel-subscription', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const immediately = Boolean(req.body?.immediately);
    const result = await paymentGatewayService.cancelSubscriptionForTenant(tenantId, { immediately });
    res.json({
      success: true,
      data: result,
      message: immediately
        ? 'Subscription cancelled immediately.'
        : 'Subscription scheduled to cancel at the end of your current billing period.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to cancel subscription');
  }
});

router.post('/billing/revoke-cancellation', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.revokeCancellationForTenant(tenantId);
    res.json({
      success: true,
      data: result,
      message: 'Cancellation revoked. Your subscription remains active and will renew normally.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to revoke cancellation');
  }
});

router.post('/billing/preview-extra-seats', billingRateLimiter, requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.previewExtraSeatAddOnForTenant(
      tenantId,
      Number(req.body?.extraSeats)
    );
    res.json({ success: true, data: result });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to preview extra seat add-on');
  }
});

router.post('/billing/extra-seats', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const result = await paymentGatewayService.updateExtraSeatsForTenant(
      tenantId,
      Number(req.body?.extraSeats),
      { immediately: Boolean(req.body?.immediately) }
    );
    res.json({
      success: true,
      data: result,
      message: result.requiresCheckout
        ? 'Complete checkout to activate your extra team seats.'
        : result.scheduled
          ? `Seat reduction scheduled to take effect at the end of your current billing period (${result.effectiveAt ? new Date(result.effectiveAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : 'period end'}).`
          : result.immediately
            ? `Extra team seats updated immediately to ${result.purchasedExtraSeats}. Any unused prorated value is credited to your billing balance.`
            : 'Extra team seats added to your active plan.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to update extra seats');
  }
});

router.post('/billing/schedule-downgrade', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const body = req.body || {};
    const result = await paymentGatewayService.scheduleDowngradeForTenant(tenantId, {
      ...(body.planCode ? { planCode: body.planCode } : {}),
      ...(body.billingInterval ? { billingInterval: body.billingInterval } : {}),
      ...(body.extraSeats !== undefined ? { extraSeats: Number(body.extraSeats) } : {}),
    });
    res.json({
      success: true,
      data: result,
      message: `Plan switch scheduled for ${new Date(result.effectiveAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}. Your current plan stays active until then.`,
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to schedule downgrade');
  }
});

router.post('/billing/cancel-scheduled-downgrade', billingRateLimiter, requireBillingManager, async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const rawScope = req.body?.scope;
    const scope =
      rawScope === 'plan' || rawScope === 'seats' || rawScope === 'all'
        ? rawScope
        : undefined;
    const result = await paymentGatewayService.cancelScheduledDowngradeForTenant(tenantId, {
      scope,
    });
    res.json({
      success: true,
      data: result,
      message:
        result.scope === 'seats'
          ? 'Scheduled seat reduction cancelled. Your extra seats will renew as normal.'
          : 'Scheduled downgrade cancelled. Your current plan will renew as normal.',
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to cancel scheduled downgrade');
  }
});

router.get('/settings/storage-usage', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const storage = await analyticsService.getWorkspaceStorageUsage(tenantId);
    res.json({ success: true, data: storage });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message || 'Failed to load storage usage metrics' });
  }
});

router.put('/settings/ai-config', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const byo = await aiUsageService.saveTenantAiConfig(tenantId, req.body || {});
    const [summary, aiCapabilities] = await Promise.all([
      aiUsageService.getMonthlyUsageSummary(tenantId),
      aiUsageService.getEffectivePublicAiCapabilities(tenantId),
    ]);
    res.json({
      success: true,
      data: {
        byo,
        summary,
        ai: aiCapabilities,
      },
      message: 'AI usage & provider settings updated',
    });
  } catch (error: any) {
    const status = error?.statusCode || 500;
    res.status(status).json({
      success: false,
      message: error?.message || 'Failed to save AI configuration',
    });
  }
});

router.put('/settings/general', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const updated = await saveGeneralSettings(tenantId, req.body || {});
    await complianceService.recordSecurityAuditEvent({
      tenantId,
      actorUserId: req.user?.id,
      actorEmail: req.user?.email,
      actorRole: req.user?.role,
      action: 'TENANT_SETTINGS_UPDATED',
      targetType: 'WORKSPACE',
      targetId: tenantId,
      ...extractRequestNetworkMeta(req),
      metadata: {
        dataRegion: updated.dataRegion,
        candidateRetentionDays: updated.candidateRetentionDays,
      },
    });
    res.json({ success: true, data: updated, message: 'General settings updated' });
  } catch (error: any) {
    const status = Number(error?.statusCode) || 500;
    res.status(status).json({ success: false, message: error.message || 'Failed to save general settings' });
  }
});

// GDPR / DPDPA Privacy Governance, 365-Day Security Audit Logs & Workspace Export
router.get('/compliance/overview', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const overview = await complianceService.getComplianceOverview(tenantId);
    res.json({ success: true, data: overview });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error?.message || 'Failed to fetch compliance overview',
    });
  }
});

router.get('/compliance/audit-logs', requireRole([UserRole.ADMINISTRATOR]), async (req: Request, res: Response) => {
  try {
    const tenantId = req.user?.tenantId || 'squadpipe-agency';
    const policy = await planEnforcementService.getPolicySnapshot(tenantId);
    if (policy.auditLogRetentionDays === 0) {
      throw createPlanUpgradeError({
        code: 'PLAN_FEATURE_LOCKED',
        statusCode: 403,
        limitType: 'audit_logs',
        requiredPlan: 'starter',
        message: 'Security audit logs require Starter ($178/mo, 30-day history), Team ($288/mo, 60-day history), or Growth ($372/mo, full history).',
      });
    }
    const logs = await complianceService.getSecurityAuditLogs(tenantId, {
      action: typeof req.query.action === 'string' ? req.query.action : undefined,
      targetType: typeof req.query.targetType === 'string' ? req.query.targetType : undefined,
      actorUserId: typeof req.query.actorUserId === 'string' ? req.query.actorUserId : undefined,
      from: typeof req.query.from === 'string' ? req.query.from : undefined,
      to: typeof req.query.to === 'string' ? req.query.to : undefined,
      maxRetentionDays: policy.auditLogRetentionDays,
      page: typeof req.query.page === 'string' ? Number(req.query.page) : undefined,
      limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : undefined,
    });
    res.json({
      success: true,
      ...logs,
      retentionDaysLimit: policy.auditLogRetentionDays,
    });
  } catch (error: any) {
    sendControllerError(res, error, 500, 'Failed to fetch security audit logs');
  }
});

router.get(
  '/compliance/workspace-export',
  requireRole([UserRole.ADMINISTRATOR]),
  requireUnmaskedRates,
  async (req: Request, res: Response) => {
    try {
      const tenantId = req.user?.tenantId || 'squadpipe-agency';
      const policy = await planEnforcementService.getPolicySnapshot(tenantId);
      if (!policy.complianceExportsEnabled) {
        throw createPlanUpgradeError({
          code: 'PLAN_FEATURE_LOCKED',
          statusCode: 403,
          limitType: 'compliance_exports',
          requiredPlan: 'growth',
          message: 'Full database & GDPR compliance exports require Growth ($372/mo) or higher.',
        });
      }
      const netMeta = extractRequestNetworkMeta(req);
      const bundle = await complianceService.exportWorkspaceData(tenantId, {
        rateMasked: Boolean(req.user?.rateMasked),
        actorUserId: req.user?.id,
        actorEmail: req.user?.email,
        actorRole: req.user?.role,
        ...netMeta,
      });

      if (String(req.query.download || '') === '1' || String(req.query.download || '').toLowerCase() === 'true') {
        const stamp = new Date().toISOString().slice(0, 10);
        const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, '_');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="squadpipe-workspace-export-${safeTenant}-${stamp}.json"`
        );
        res.setHeader('Cache-Control', 'private, no-store');
        return res.send(JSON.stringify(bundle, null, 2));
      }

      res.json({ success: true, data: bundle });
    } catch (error: any) {
      sendControllerError(res, error, 500, 'Failed to export workspace data');
    }
  }
);

router.post('/compliance/erasure-outbox/process', requireRole([UserRole.ADMINISTRATOR]), async (_req: Request, res: Response) => {
  try {
    const result = await complianceService.processPendingErasureOutbox(50);
    res.json({ success: true, data: result });
  } catch (error: any) {
    res.status(500).json({
      success: false,
      message: error?.message || 'Failed to process erasure outbox',
    });
  }
});

export default router;
