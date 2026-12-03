import { Request, Response } from 'express';
import { aiUsageService } from '../services/ai/aiUsage.service';
import { extractRequestNetworkMeta } from '../services/compliance.service';
import {
  clearPlatformAdminSessionCookie,
  getPlatformAdminAuthConfigPure,
  platformAdminAuthService,
  setPlatformAdminSessionCookie,
} from './platformAdminAuth.service';
import { platformAdminService, type PlatformAdminAuditActor } from './platformAdmin.service';
import { tenantAccountRequestService } from './tenantAccountRequest.service';

export function normalizePlatformTenantId(raw: string): string | null {
  const clean = String(raw || '').trim();
  if (!clean || clean.length > 100 || !/^[a-zA-Z0-9._-]+$/.test(clean)) return null;
  return clean;
}

function getAuditActor(req: Request): PlatformAdminAuditActor {
  const networkMeta = extractRequestNetworkMeta(req);
  return {
    actorEmail: req.platformAdmin?.email || 'platform-admin',
    actorRole: 'PLATFORM_ADMIN',
    ipAddress: networkMeta.ipAddress,
    userAgent: networkMeta.userAgent,
  };
}

function parsePositiveIntQuery(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '') return undefined;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : undefined;
}

function sendErrorResponse(res: Response, error: any, fallbackMessage: string) {
  const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
  if (typeof error?.retryAfterSeconds === 'number' && error.retryAfterSeconds > 0) {
    res.setHeader('Retry-After', String(error.retryAfterSeconds));
  }
  return res.status(status).json({
    success: false,
    ...(error?.code ? { code: error.code } : {}),
    ...(error?.details ? { details: error.details } : {}),
    ...(typeof error?.retryAfterSeconds === 'number'
      ? { retryAfterSeconds: error.retryAfterSeconds }
      : {}),
    message: error?.message || fallbackMessage,
  });
}

export const platformAdminController = {
  authConfig(_req: Request, res: Response) {
    return res.json({
      success: true,
      data: getPlatformAdminAuthConfigPure(),
    });
  },

  async requestOtp(req: Request, res: Response) {
    try {
      const networkMeta = extractRequestNetworkMeta(req);
      const result = await platformAdminAuthService.requestOtp(String(req.body?.email || ''), {
        ipAddress: networkMeta.ipAddress,
        userAgent: networkMeta.userAgent,
      });
      return res.json({ success: true, data: result, message: result.message });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to request verification code.');
    }
  },

  async verifyOtp(req: Request, res: Response) {
    try {
      const networkMeta = extractRequestNetworkMeta(req);
      const email = String(req.body?.email || '');
      const otp = String(req.body?.otp ?? req.body?.code ?? '');
      const session = await platformAdminAuthService.verifyOtp(email, otp, {
        ipAddress: networkMeta.ipAddress,
        userAgent: networkMeta.userAgent,
      });
      setPlatformAdminSessionCookie(req, res, session.token);
      return res.json({
        success: true,
        data: {
          principal: session.principal,
          expiresAt: session.expiresAt,
          token: session.token,
        },
        message: 'Platform admin session verified.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Verification failed.');
    }
  },

  async devLogin(req: Request, res: Response) {
    try {
      const networkMeta = extractRequestNetworkMeta(req);
      const email = typeof req.body?.email === 'string' ? req.body.email : undefined;
      const session = await platformAdminAuthService.devLogin(email, {
        ipAddress: networkMeta.ipAddress,
        userAgent: networkMeta.userAgent,
      });
      setPlatformAdminSessionCookie(req, res, session.token);
      return res.json({
        success: true,
        data: {
          principal: session.principal,
          expiresAt: session.expiresAt,
          token: session.token,
        },
        message: 'Signed in using development OTP bypass.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Development bypass login failed.');
    }
  },

  logout(req: Request, res: Response) {
    clearPlatformAdminSessionCookie(req, res);
    return res.json({ success: true, message: 'Platform admin session closed.' });
  },

  me(req: Request, res: Response) {
    return res.json({
      success: true,
      data: {
        principal: req.platformAdmin,
        authConfig: getPlatformAdminAuthConfigPure(),
      },
    });
  },

  async overview(_req: Request, res: Response) {
    try {
      const data = await platformAdminService.getOverview();
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load platform overview.');
    }
  },

  async listRequests(req: Request, res: Response) {
    try {
      const data = await tenantAccountRequestService.listRequestsForAdmin({
        status: typeof req.query?.status === 'string' ? req.query.status : undefined,
        requestType: typeof req.query?.requestType === 'string' ? req.query.requestType : undefined,
        tenantId: typeof req.query?.tenantId === 'string' ? req.query.tenantId : undefined,
        search: typeof req.query?.search === 'string' ? req.query.search : undefined,
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load customer account requests.');
    }
  },

  async updateRequest(req: Request, res: Response) {
    const requestId = String(req.params.requestId || '').trim();
    if (!requestId || requestId.length > 100) {
      return res.status(400).json({ success: false, message: 'Invalid requestId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await tenantAccountRequestService.updateRequestStatus(
        requestId,
        {
          status: typeof body.status === 'string' ? body.status : undefined,
          adminNotes: body.adminNotes !== undefined ? body.adminNotes : undefined,
          notifyRequester:
            typeof body.notifyRequester === 'boolean' ? body.notifyRequester : undefined,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: result.request,
        emailNotification: result.emailNotification,
        message: result.emailNotification.attempted
          ? result.emailNotification.sent
            ? `Request updated and email notification sent to ${result.emailNotification.recipient}.`
            : `Request updated (email notification skipped/failed: ${result.emailNotification.error || 'SMTP not configured'}).`
          : 'Customer request updated.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to update customer request.');
    }
  },

  async listTenants(req: Request, res: Response) {
    try {
      const data = await platformAdminService.listTenants({
        search: typeof req.query?.search === 'string' ? req.query.search : undefined,
        mode: typeof req.query?.mode === 'string' ? req.query.mode : undefined,
        planCode: typeof req.query?.planCode === 'string' ? req.query.planCode : undefined,
        expiringWithinDays: parsePositiveIntQuery(req.query?.expiringWithinDays),
        sortBy: typeof req.query?.sortBy === 'string' ? req.query.sortBy : undefined,
        sortDir: typeof req.query?.sortDir === 'string' ? req.query.sortDir : undefined,
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load tenant directory.');
    }
  },

  async getTenant(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const data = await platformAdminService.getTenantDetail(tenantId);
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load tenant workspace detail.');
    }
  },

  async archiveTenant(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const data = await platformAdminService.archiveInactiveWorkspace(
        tenantId,
        { reason: body.reason },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data,
        message: 'Signup workspace archived. You can restore it or permanently delete it from Archived.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to archive workspace.');
    }
  },

  async restoreTenant(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const data = await platformAdminService.restoreArchivedWorkspace(
        tenantId,
        { reason: body.reason },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data,
        message: 'Workspace restored from archive.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to restore workspace.');
    }
  },

  async permanentlyDeleteTenant(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await platformAdminService.permanentlyDeleteArchivedWorkspace(
        tenantId,
        {
          confirmText: typeof body.confirmText === 'string' ? body.confirmText : undefined,
          reason: body.reason,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: result,
        message: `Workspace ${result.agencyName} (${result.tenantId}) was permanently deleted.`,
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to permanently delete archived workspace.');
    }
  },

  async listTenantAiLogs(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const data = await platformAdminService.listTenantAiLogs(tenantId, {
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load tenant AI usage logs.');
    }
  },

  async listTenantCreditPurchases(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const data = await platformAdminService.listTenantCreditPurchases(tenantId, {
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load tenant credit history.');
    }
  },

  async listTenantUsers(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const data = await platformAdminService.listTenantUsers(tenantId, {
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load tenant team members.');
    }
  },

  async updateCustomBilling(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const detail = await platformAdminService.updateCustomBilling(
        tenantId,
        {
          lifecycleAction: body.lifecycleAction,
          endMode: body.endMode,
          planCode: body.planCode,
          customPlanName: body.customPlanName,
          billingProvider: body.billingProvider,
          billingStatus: body.billingStatus,
          billingInterval: body.billingInterval,
          billingCurrentPeriodEnd: body.billingCurrentPeriodEnd,
          customMaxUsers: body.customMaxUsers,
          customMaxCandidates: body.customMaxCandidates,
          customMaxStorageMb: body.customMaxStorageMb,
          customMonthlyCredits: body.customMonthlyCredits,
          purchasedExtraSeats: body.purchasedExtraSeats,
          aiEnabled: body.aiEnabled,
          allowByoKey: body.allowByoKey,
          actionCenterAgentEnabled: body.actionCenterAgentEnabled,
          customComplianceExports: body.customComplianceExports,
          customInvoiceReference: body.customInvoiceReference,
          customContractNotes: body.customContractNotes,
          customDealAmountDisplay: body.customDealAmountDisplay,
          reason: body.reason,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: detail,
        message: 'Custom billing configuration updated.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to update custom billing.');
    }
  },

  async extendTrial(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const detail = await platformAdminService.extendTrial(
        tenantId,
        {
          extendDays: body.extendDays,
          trialEndsAt: body.trialEndsAt,
          graceDays: body.graceDays,
          resetToTrial: Boolean(body.resetToTrial),
          reason: body.reason,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: detail,
        message: 'Workspace trial dates updated.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to extend workspace trial.');
    }
  },

  async toggleAi(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const detail = await platformAdminService.toggleAiKillSwitch(
        tenantId,
        {
          aiEnabled: body.aiEnabled,
          reason: body.reason,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: detail,
        message: `AI features ${body.aiEnabled ? 'enabled' : 'disabled'} for workspace.`,
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to toggle workspace AI.');
    }
  },

  async grantAiCredits(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const actor = getAuditActor(req);
      const reasonRaw =
        typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim()
          : typeof body.notes === 'string' && body.notes.trim()
            ? body.notes.trim()
            : 'Platform admin AI credit grant';

      const { purchase, entitlement } = await aiUsageService.addPurchasedAiCredits(tenantId, {
        credits: Number(body.credits),
        source: body.source || 'PLATFORM_GRANT',
        referenceId: body.referenceId,
        notes: body.notes ? String(body.notes).trim() : reasonRaw,
        auditContext: {
          actorEmail: actor.actorEmail,
          actorRole: actor.actorRole,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          reason: reasonRaw,
        },
      });
      const [summary, capabilities] = await Promise.all([
        aiUsageService.getMonthlyUsageSummary(tenantId),
        aiUsageService.getEffectivePublicAiCapabilities(tenantId),
      ]);
      return res.status(201).json({
        success: true,
        data: { tenantId, purchase, entitlement, summary, ai: capabilities },
        message: `${purchase.creditsAdded} AI credits added to tenant workspace`,
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to add AI credits');
    }
  },

  async adjustAiCreditGrant(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    const purchaseId = String(req.params.purchaseId || '').trim();
    if (!tenantId || !purchaseId || purchaseId.length > 100) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId or purchaseId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await platformAdminService.adjustBonusAiCreditGrant(
        tenantId,
        purchaseId,
        {
          action: body.action === 'revert_unused' ? 'revert_unused' : 'set_amount',
          credits: body.credits !== undefined ? Number(body.credits) : undefined,
          notes: typeof body.notes === 'string' ? body.notes : undefined,
          reason: body.reason,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: result,
        message: result.adjustment.isRevert
          ? 'Unused AI credits from this grant were reverted.'
          : 'AI credit grant updated.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to update AI credit grant.');
    }
  },

  async bypassSignupVerification(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    const userId = String(req.params.userId || '').trim();
    if (!tenantId || !userId || userId.length > 100) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId or userId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const requirePasswordChange =
        body.requirePasswordChange === undefined ? true : Boolean(body.requirePasswordChange);
      const result = await platformAdminService.bypassSignupVerification(
        tenantId,
        userId,
        {
          reason: body.reason,
          requirePasswordChange,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: result,
        message: result.requirePasswordChange
          ? `Email verification bypassed for ${result.email}. User must set a new password on first sign-in.`
          : `Email verification bypassed for ${result.email}. User can now sign in immediately.`,
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to bypass signup verification.');
    }
  },

  async syncGateway(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const result = await platformAdminService.syncTenantGateway(
        tenantId,
        {
          transactionId: body.transactionId,
          reason: body.reason,
        },
        getAuditActor(req)
      );
      return res.json({
        success: true,
        data: result,
        message: result.syncResult?.synced
          ? 'Gateway subscription state synchronized.'
          : 'Gateway sync completed with no new state changes.',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to synchronize gateway state.');
    }
  },

  async listWebhooks(req: Request, res: Response) {
    try {
      const data = await platformAdminService.listWebhooks({
        provider: typeof req.query?.provider === 'string' ? req.query.provider : undefined,
        eventType: typeof req.query?.eventType === 'string' ? req.query.eventType : undefined,
        tenantId: typeof req.query?.tenantId === 'string' ? req.query.tenantId : undefined,
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load webhook events.');
    }
  },

  async listAuditLogs(req: Request, res: Response) {
    try {
      const includeTenant = String(req.query?.includeTenantEvents || '') === 'true';
      const data = await platformAdminService.listAuditLogs({
        tenantId: typeof req.query?.tenantId === 'string' ? req.query.tenantId : undefined,
        action: typeof req.query?.action === 'string' ? req.query.action : undefined,
        actorEmail: typeof req.query?.actorEmail === 'string' ? req.query.actorEmail : undefined,
        includeTenantSecurityEvents: includeTenant,
        page: parsePositiveIntQuery(req.query?.page),
        limit: parsePositiveIntQuery(req.query?.limit),
      });
      return res.json({ success: true, data });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load audit logs.');
    }
  },

  // Existing Catalog & Entitlement Endpoints preserved cleanly
  async listPlans(req: Request, res: Response) {
    try {
      const includeInactive = String(req.query?.includeInactive || '') === 'true';
      const plans = await aiUsageService.listSubscriptionPlans(includeInactive);
      return res.json({ success: true, data: plans });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to load plans');
    }
  },

  async upsertPlan(req: Request, res: Response) {
    try {
      const plan = await aiUsageService.upsertSubscriptionPlan(req.body || {});
      return res.status(201).json({ success: true, data: plan, message: 'Subscription plan saved' });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to create subscription plan');
    }
  },

  async upsertPlanByCode(req: Request, res: Response) {
    try {
      const plan = await aiUsageService.upsertSubscriptionPlan({
        ...(req.body || {}),
        code: req.params.code,
      });
      return res.json({ success: true, data: plan, message: 'Subscription plan updated' });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to update subscription plan');
    }
  },

  async getAiEntitlement(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const [entitlement, summary, capabilities] = await Promise.all([
        aiUsageService.getPlatformAiEntitlement(tenantId),
        aiUsageService.getMonthlyUsageSummary(tenantId),
        aiUsageService.getEffectivePublicAiCapabilities(tenantId),
      ]);
      return res.json({ success: true, data: { tenantId, entitlement, summary, ai: capabilities } });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to read tenant entitlement');
    }
  },

  async saveAiEntitlement(req: Request, res: Response) {
    const tenantId = normalizePlatformTenantId(req.params.tenantId);
    if (!tenantId) {
      return res.status(400).json({ success: false, message: 'Invalid tenantId parameter.' });
    }
    try {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      const actor = getAuditActor(req);
      const entitlement = await aiUsageService.savePlatformAiEntitlement(tenantId, {
        planCode: body.planCode,
        planTier: body.planTier,
        customPlanName: body.customPlanName,
        customMonthlyCredits: body.customMonthlyCredits,
        monthlyActionLimit: body.monthlyActionLimit,
        customMaxUsers: body.customMaxUsers,
        customMaxCandidates: body.customMaxCandidates,
        customMaxStorageMb: body.customMaxStorageMb,
        purchasedExtraSeats: body.purchasedExtraSeats,
        extendTrialDays: body.extendTrialDays,
        billingStatus: body.billingStatus,
        billingInterval: body.billingInterval,
        billingCurrentPeriodEnd: body.billingCurrentPeriodEnd,
        billingProvider: body.billingProvider,
        aiEnabled: body.aiEnabled,
        allowByoKey: body.allowByoKey,
        actionCenterAgentEnabled: body.actionCenterAgentEnabled,
        customComplianceExports: body.customComplianceExports,
        customInvoiceReference: body.customInvoiceReference,
        customContractNotes: body.customContractNotes,
        customDealAmountDisplay: body.customDealAmountDisplay,
        auditContext: {
          actorEmail: actor.actorEmail,
          actorRole: actor.actorRole,
          ipAddress: actor.ipAddress,
          userAgent: actor.userAgent,
          reason: typeof body.reason === 'string' ? body.reason.trim() : null,
        },
      });
      const [summary, capabilities] = await Promise.all([
        aiUsageService.getMonthlyUsageSummary(tenantId),
        aiUsageService.getEffectivePublicAiCapabilities(tenantId),
      ]);
      return res.json({
        success: true,
        data: { tenantId, entitlement, summary, ai: capabilities },
        message: 'Tenant plan & AI entitlement updated',
      });
    } catch (error: any) {
      return sendErrorResponse(res, error, 'Failed to update tenant entitlement');
    }
  },
};
