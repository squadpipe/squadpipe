import assert from 'node:assert/strict';
import { prisma } from '../../src/config/prisma.config';
import { complianceService } from '../../src/services/compliance.service';
import { cvStorageService } from '../../src/services/cvStorage.service';
import { smtpService } from '../../src/services/smtp.service';
import { platformAdminController } from '../../src/platform-admin/platformAdmin.controller';
import {
  evaluateWorkspaceArchiveEligibilityPure,
  extractArchiveMetaFromConfigPure,
  platformAdminService,
} from '../../src/platform-admin/platformAdmin.service';
import { tenantAccountRequestService } from '../../src/platform-admin/tenantAccountRequest.service';

export const runPlatformAdminArchiveAndEmailTests = async () => {
  console.log('--- Running Platform Admin Archive, Permanent Delete & Help Desk Email Tests ---');

  assert.equal(typeof platformAdminController.archiveTenant, 'function');
  assert.equal(typeof platformAdminController.restoreTenant, 'function');
  assert.equal(typeof platformAdminController.permanentlyDeleteTenant, 'function');

  // 1. Pure archive eligibility guardrails
  assert.deepEqual(
    evaluateWorkspaceArchiveEligibilityPure({
      tenantId: 'squadpipe-agency',
      ownershipMode: 'free_trial',
      planCode: 'free',
      billingStatus: 'trialing',
      isArchived: false,
    }).canArchive,
    false
  );

  assert.equal(
    evaluateWorkspaceArchiveEligibilityPure({
      tenantId: 'tenant_gateway_paid',
      ownershipMode: 'gateway_managed',
      planCode: 'growth',
      billingStatus: 'active',
      isArchived: false,
    }).canArchive,
    false
  );

  assert.equal(
    evaluateWorkspaceArchiveEligibilityPure({
      tenantId: 'tenant_custom_paid',
      ownershipMode: 'platform_custom',
      planCode: 'enterprise',
      billingStatus: 'active',
      isArchived: false,
    }).canArchive,
    false
  );

  assert.equal(
    evaluateWorkspaceArchiveEligibilityPure({
      tenantId: 'tenant_already_archived',
      ownershipMode: 'free_trial',
      planCode: 'free',
      billingStatus: 'trialing',
      isArchived: true,
    }).canArchive,
    false
  );

  assert.equal(
    evaluateWorkspaceArchiveEligibilityPure({
      tenantId: 'tenant_inactive_signup',
      ownershipMode: 'free_trial',
      planCode: 'free',
      billingStatus: 'trialing',
      isArchived: false,
    }).canArchive,
    true
  );

  assert.equal(
    evaluateWorkspaceArchiveEligibilityPure({
      tenantId: 'tenant_canceled_custom',
      ownershipMode: 'platform_custom',
      planCode: 'custom',
      billingStatus: 'canceled',
      isArchived: false,
    }).canArchive,
    true
  );

  // 2. extractArchiveMetaFromConfigPure parses metadata safely
  const parsedMeta = extractArchiveMetaFromConfigPure({
    agencyName: 'Dormant Signup LLC',
    archived: true,
    archivedAt: '2026-12-03T18:00:00.000Z',
    archivedByEmail: 'founder@squadpipe.com',
    archiveReason: 'Unverified spam registration',
    previousBillingStatus: 'trialing',
    previousUserStatuses: { usr_1: 'ACTIVE', usr_2: 'INVITED' },
  });
  assert.equal(parsedMeta.isArchived, true);
  assert.equal(parsedMeta.archivedByEmail, 'founder@squadpipe.com');
  assert.equal(parsedMeta.previousBillingStatus, 'trialing');
  assert.deepEqual(parsedMeta.previousUserStatuses, { usr_1: 'ACTIVE', usr_2: 'INVITED' });

  // 3. Archive -> Restore -> Permanent Delete service flows
  const origAssertExists = (platformAdminService as any).assertTenantExists;
  const origGetTenantDetail = (platformAdminService as any).getTenantDetail;
  const origSettingsFindUnique = prisma.tenantSettings.findUnique;
  const origUserFindMany = prisma.user.findMany;
  const origCandidateFindMany = prisma.candidate.findMany;
  const origTransaction = (prisma as any).$transaction;
  const origDeleteCv = (cvStorageService as any).deleteCv;
  const origAudit = complianceService.recordSecurityAuditEvent;
  const origSendMail = smtpService.sendMail;
  const origReqModel = (prisma as any).tenantAccountRequest;
  const origReplyModel = (prisma as any).tenantAccountRequestReply;

  let generalCfg: Record<string, any> = { agencyName: 'Dormant Signup LLC' };
  let usersState = [
    { id: 'usr_owner', email: 'owner@dormant.io', agencyName: 'Dormant Signup LLC', status: 'ACTIVE' },
    { id: 'usr_invited', email: 'recruiter@dormant.io', agencyName: 'Dormant Signup LLC', status: 'INVITED' },
  ];
  let subState: any = {
    id: 'sub_dormant',
    tenantId: 'tenant_dormant_1',
    planCode: 'free',
    billingStatus: 'trialing',
    billingProvider: 'paddle',
    billingSubscriptionId: null,
    plan: { code: 'free', name: 'Free Trial', isCustom: false },
  };
  let refreshedRevoked = 0;
  const deletedModels: string[] = [];
  const deletedCvUris: string[] = [];
  const auditEvents: any[] = [];

  try {
    (platformAdminService as any).assertTenantExists = async () => ({
      subscription: subState,
    });
    (platformAdminService as any).getTenantDetail = async (id: string) => ({
      tenantId: id,
      agencyName: 'Dormant Signup LLC',
      isArchived: Boolean(generalCfg.archived),
    });
    (prisma.tenantSettings as any).findUnique = async () => ({
      generalConfig: generalCfg,
    });
    (prisma.user as any).findMany = async () => usersState;
    (prisma.candidate as any).findMany = async () => [
      { resumeFileUrl: 'r2://tenant_dormant_1/cv_1.pdf' },
    ];
    (cvStorageService as any).deleteCv = async (uri: string) => {
      deletedCvUris.push(uri);
      return { deleted: true };
    };
    (complianceService as any).recordSecurityAuditEvent = async (evt: any) => {
      auditEvents.push(evt);
    };

    const makeDeleteHandler = (modelName: string) => async () => {
      deletedModels.push(modelName);
      return { count: 1 };
    };

    (prisma as any).$transaction = async (fn: any) => {
      const tx: any = {
        tenantSettings: {
          upsert: async ({ update }: any) => {
            generalCfg = update.generalConfig;
            return { tenantId: 'tenant_dormant_1', generalConfig: generalCfg };
          },
          deleteMany: makeDeleteHandler('tenantSettings'),
        },
        user: {
          updateMany: async ({ data }: any) => {
            usersState = usersState.map((u) => ({ ...u, status: data.status }));
            return { count: usersState.length };
          },
          update: async ({ where, data }: any) => {
            usersState = usersState.map((u) =>
              u.id === where.id ? { ...u, status: data.status } : u
            );
            return usersState.find((u) => u.id === where.id);
          },
          deleteMany: makeDeleteHandler('user'),
        },
        refreshToken: {
          updateMany: async () => {
            refreshedRevoked += 1;
            return { count: 1 };
          },
          deleteMany: makeDeleteHandler('refreshToken'),
        },
        tenantSubscription: {
          update: async ({ data }: any) => {
            subState = { ...subState, ...data };
            return subState;
          },
          deleteMany: makeDeleteHandler('tenantSubscription'),
        },
        placement: { deleteMany: makeDeleteHandler('placement') },
        submission: { deleteMany: makeDeleteHandler('submission') },
        slaTask: { deleteMany: makeDeleteHandler('slaTask') },
        automationAuditLog: { deleteMany: makeDeleteHandler('automationAuditLog') },
        automationRule: { deleteMany: makeDeleteHandler('automationRule') },
        candidateChunk: { deleteMany: makeDeleteHandler('candidateChunk') },
        candidate: { deleteMany: makeDeleteHandler('candidate') },
        clientContact: { deleteMany: makeDeleteHandler('clientContact') },
        client: { deleteMany: makeDeleteHandler('client') },
        vendorContact: { deleteMany: makeDeleteHandler('vendorContact') },
        vendor: { deleteMany: makeDeleteHandler('vendor') },
        requirement: { deleteMany: makeDeleteHandler('requirement') },
        customFieldDefinition: { deleteMany: makeDeleteHandler('customFieldDefinition') },
        masterTaxonomy: { deleteMany: makeDeleteHandler('masterTaxonomy') },
        aiUsageLog: { deleteMany: makeDeleteHandler('aiUsageLog') },
        aiCreditPurchase: { deleteMany: makeDeleteHandler('aiCreditPurchase') },
        paymentWebhookEvent: { deleteMany: makeDeleteHandler('paymentWebhookEvent') },
        emailLog: { deleteMany: makeDeleteHandler('emailLog') },
        erasureOutbox: { deleteMany: makeDeleteHandler('erasureOutbox') },
        tenantAccountRequest: { deleteMany: makeDeleteHandler('tenantAccountRequest') },
        securityAuditLog: { deleteMany: makeDeleteHandler('securityAuditLog') },
      };
      return fn(tx);
    };

    // Cannot permanently delete before archiving
    await assert.rejects(
      () =>
        platformAdminService.permanentlyDeleteArchivedWorkspace(
          'tenant_dormant_1',
          { confirmText: 'DELETE', reason: 'Trying direct delete before archive' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 409 && err.code === 'WORKSPACE_NOT_ARCHIVED'
    );

    // Archive inactive signup
    const archivedDetail = await platformAdminService.archiveInactiveWorkspace(
      'tenant_dormant_1',
      { reason: 'Never activated trial account' },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    assert.equal(archivedDetail.isArchived, true);
    assert.equal(generalCfg.archived, true);
    assert.equal(subState.billingStatus, 'canceled');
    assert.equal(refreshedRevoked, 1);
    assert.ok(usersState.every((u) => u.status === 'SUSPENDED'));
    assert.equal(auditEvents[0].action, 'PLATFORM_ADMIN_WORKSPACE_ARCHIVED');

    // Wrong confirmation word rejected on permanent delete
    await assert.rejects(
      () =>
        platformAdminService.permanentlyDeleteArchivedWorkspace(
          'tenant_dormant_1',
          { confirmText: 'NOPE', reason: 'Purging archived signup' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 400 && err.code === 'DELETE_CONFIRMATION_MISMATCH'
    );

    // Restore brings previous statuses & billingStatus back cleanly
    const restoredDetail = await platformAdminService.restoreArchivedWorkspace(
      'tenant_dormant_1',
      { reason: 'Owner asked to resume evaluation' },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    assert.equal(restoredDetail.isArchived, false);
    assert.equal(usersState[0].status, 'ACTIVE');
    assert.equal(usersState[1].status, 'INVITED');
    assert.equal(subState.billingStatus, 'trialing');
    assert.equal(auditEvents[1].action, 'PLATFORM_ADMIN_WORKSPACE_RESTORED');

    // Re-archive then permanently delete with DELETE confirmText
    await platformAdminService.archiveInactiveWorkspace(
      'tenant_dormant_1',
      { reason: 'Confirmed abandoned signup' },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );

    const deleteResult = await platformAdminService.permanentlyDeleteArchivedWorkspace(
      'tenant_dormant_1',
      { confirmText: 'DELETE', reason: 'Permanent cleanup of archived signup' },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    assert.equal(deleteResult.deleted, true);
    assert.equal(deleteResult.deletedUsersCount, 2);
    assert.ok(deletedModels.includes('user'));
    assert.ok(deletedModels.includes('tenantSubscription'));
    assert.ok(deletedModels.includes('tenantSettings'));
    assert.deepEqual(deletedCvUris, ['r2://tenant_dormant_1/cv_1.pdf']);

    const permLog = auditEvents[auditEvents.length - 1];
    assert.equal(permLog.tenantId, 'platform');
    assert.equal(permLog.action, 'PLATFORM_ADMIN_TENANT_PERMANENTLY_DELETED');

    // 4. Help Desk request resolution email gracefully handles SMTP errors without blocking resolution
    const storedTicket = {
      id: 'req_smtp_resilient_1',
      tenantId: 'tenant_softiox',
      requesterUserId: 'usr_1',
      requesterEmail: 'admin@softiox.com',
      requesterName: 'Nakul Das',
      agencyName: 'Softiox',
      requestType: 'PLAN_ADJUSTMENT',
      currentPlanCode: 'custom',
      requestedSeats: 50,
      requestedCandidates: null,
      requestedAiCredits: 10000,
      preferredInterval: 'annual',
      contactPhone: null,
      message: 'Please upgrade to 50 seats.',
      status: 'OPEN',
      adminNotes: null,
      resolvedByEmail: null,
      resolvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const storedReplies: any[] = [];
    let capturedTenantFindManyArgs: any = null;
    (prisma as any).tenantAccountRequestReply = {
      create: async ({ data }: any) => {
        const replyRow = {
          id: `rep_${storedReplies.length + 1}`,
          ...data,
          createdAt: new Date(),
        };
        storedReplies.push(replyRow);
        return replyRow;
      },
    };
    (prisma as any).tenantAccountRequest = {
      findUnique: async () => ({ ...storedTicket, replies: [...storedReplies] }),
      findMany: async (args: any) => {
        capturedTenantFindManyArgs = args;
        return [{ ...storedTicket, replies: [...storedReplies] }];
      },
      update: async ({ data }: any) => {
        Object.assign(storedTicket, data, { updatedAt: new Date() });
        return { ...storedTicket, replies: [...storedReplies] };
      },
    };
    (smtpService as any).sendMail = async () => {
      const err: any = new Error('SMTP host not configured');
      err.code = 'SMTP_NOT_CONFIGURED';
      throw err;
    };

    // Member-scoped support ticket listing supports up to 100 items and filters by requesterUserId
    const scopedList = await tenantAccountRequestService.listRequestsForTenant('tenant_softiox', 100, {
      requesterUserId: 'usr_1',
    });
    assert.equal(scopedList.length, 1);
    assert.equal(capturedTenantFindManyArgs.take, 100);
    assert.deepEqual(capturedTenantFindManyArgs.where, {
      tenantId: 'tenant_softiox',
      requesterUserId: 'usr_1',
    });

    const resolvedRes = await tenantAccountRequestService.updateRequestStatus(
      storedTicket.id,
      {
        status: 'COMPLETED',
        adminNotes: 'Upgraded workspace to 50 seats.',
        notifyRequester: true,
      },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    assert.equal(resolvedRes.request.status, 'COMPLETED');
    assert.equal(resolvedRes.request.replies.length, 1);
    assert.equal(resolvedRes.request.replies[0].authorType, 'ADMIN');
    assert.equal(resolvedRes.request.replies[0].body, 'Upgraded workspace to 50 seats.');
    assert.equal(resolvedRes.emailNotification.attempted, true);
    assert.equal(resolvedRes.emailNotification.sent, false);
    assert.equal(resolvedRes.emailNotification.recipient, 'admin@softiox.com');
    assert.ok(
      typeof resolvedRes.emailNotification.error === 'string' &&
        resolvedRes.emailNotification.error.includes('SMTP host not configured')
    );

    // 5. Customer reply on resolved/closed ticket automatically reopens it to OPEN
    await assert.rejects(
      () =>
        tenantAccountRequestService.replyToTicketByCustomer({
          tenantId: 'tenant_softiox',
          requestId: storedTicket.id,
          userId: 'other_member',
          userEmail: 'other@softiox.com',
          isAdmin: false,
          message: 'Trying to access someone else ticket',
        }),
      (err: any) => err.statusCode === 403 && err.code === 'FORBIDDEN_TICKET_ACCESS'
    );

    const customerReplyRes = await tenantAccountRequestService.replyToTicketByCustomer({
      tenantId: 'tenant_softiox',
      requestId: storedTicket.id,
      userId: 'usr_1',
      userEmail: 'admin@softiox.com',
      userName: 'Nakul Das',
      isAdmin: true,
      message: 'Thanks, we also need 10,000 more AI credits.',
    });
    assert.equal(customerReplyRes.reopened, true);
    assert.equal(customerReplyRes.request.status, 'OPEN');
    assert.equal(customerReplyRes.request.resolvedAt, null);
    assert.equal(customerReplyRes.request.replies.length, 2);
    assert.equal(customerReplyRes.request.replies[1].authorType, 'CUSTOMER');

    // Mark dismissed, then explicitly reopen without typing a message
    await tenantAccountRequestService.updateRequestStatus(
      storedTicket.id,
      { status: 'DISMISSED', notifyRequester: false },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    const reopenedTicket = await tenantAccountRequestService.reopenTicketByCustomer({
      tenantId: 'tenant_softiox',
      requestId: storedTicket.id,
      userId: 'usr_1',
      userEmail: 'admin@softiox.com',
      userName: 'Nakul Das',
      isAdmin: false,
    });
    assert.equal(reopenedTicket.status, 'OPEN');
    assert.equal(reopenedTicket.replies.length, 3);
    assert.equal(reopenedTicket.replies[2].authorType, 'SYSTEM');
  } finally {
    (platformAdminService as any).assertTenantExists = origAssertExists;
    (platformAdminService as any).getTenantDetail = origGetTenantDetail;
    (prisma.tenantSettings as any).findUnique = origSettingsFindUnique;
    (prisma.user as any).findMany = origUserFindMany;
    (prisma.candidate as any).findMany = origCandidateFindMany;
    (prisma as any).$transaction = origTransaction;
    (cvStorageService as any).deleteCv = origDeleteCv;
    (complianceService as any).recordSecurityAuditEvent = origAudit;
    (smtpService as any).sendMail = origSendMail;
    (prisma as any).tenantAccountRequest = origReqModel;
    (prisma as any).tenantAccountRequestReply = origReplyModel;
  }

  console.log('✅ Platform Admin Archive, Permanent Delete & Help Desk Email tests passed.');
};
