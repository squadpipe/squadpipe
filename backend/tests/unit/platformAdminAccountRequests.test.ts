import assert from 'node:assert/strict';
import bcrypt from 'bcryptjs';
import { prisma } from '../../src/config/prisma.config';
import { complianceService } from '../../src/services/compliance.service';
import { smtpService } from '../../src/services/smtp.service';
import {
  assertCustomDealSwitchConfirmedPure,
  isCustomManualSubscriptionPure,
} from '../../src/services/billing/paymentGateway.service';
import {
  tenantAccountRequestService,
  validateSubmitAccountRequestPure,
} from '../../src/platform-admin/tenantAccountRequest.service';
import { platformAdminController } from '../../src/platform-admin/platformAdmin.controller';
import {
  FORCE_PASSWORD_CHANGE_PREFIX,
  completeFirstLoginPasswordChange,
  login,
} from '../../src/controllers/auth.controller';
import {
  buildPaginationMetaPure,
  computeCreditGrantAdjustmentPure,
  normalizePageParamsPure,
  platformAdminService,
} from '../../src/platform-admin/platformAdmin.service';

export const runPlatformAdminAccountRequestTests = async () => {
  console.log('--- Running Account Request & Custom Switch Guardrail Tests ---');

  // 1. Pure validation rules
  assert.throws(
    () => validateSubmitAccountRequestPure({ message: 'Too short' }),
    (err: any) => err.statusCode === 400 && err.code === 'MESSAGE_TOO_SHORT'
  );
  assert.throws(
    () =>
      validateSubmitAccountRequestPure({
        requestType: 'UNKNOWN_CATEGORY',
        message: 'Valid length request description here.',
      }),
    (err: any) => err.statusCode === 400 && err.code === 'INVALID_REQUEST_TYPE'
  );
  assert.throws(
    () =>
      validateSubmitAccountRequestPure({
        requestType: 'CUSTOM_QUOTE',
        requestedSeats: 0,
        message: 'Need zero seats please.',
      }),
    (err: any) => err.statusCode === 400 && err.code === 'INVALID_REQUEST_QUOTA'
  );

  const validParsed = validateSubmitAccountRequestPure({
    requestType: 'PLAN_ADJUSTMENT',
    requestedSeats: '45',
    requestedCandidates: 120000,
    requestedAiCredits: 30000,
    preferredInterval: 'annual',
    contactPhone: ' +1 555-0102 ',
    message: '  Increasing seats for our Q1 recruiting team expansion.  ',
  });
  assert.equal(validParsed.requestType, 'PLAN_ADJUSTMENT');
  assert.equal(validParsed.requestedSeats, 45);
  assert.equal(validParsed.requestedCandidates, 120000);
  assert.equal(validParsed.requestedAiCredits, 30000);
  assert.equal(validParsed.preferredInterval, 'annual');
  assert.equal(validParsed.contactPhone, '+1 555-0102');
  assert.equal(validParsed.message, 'Increasing seats for our Q1 recruiting team expansion.');

  // 2. Custom-to-Self-Serve switch confirmation guardrail
  const activeCustomSub = {
    plan: { code: 'custom', isCustom: true },
    customPlanName: 'Custom Enterprise Agreement',
    billingProvider: 'manual',
    billingStatus: 'active',
  };
  const activeCustomWithPreset = {
    plan: { code: 'growth', isCustom: false },
    customPlanName: 'Custom Monthly Plan',
    billingProvider: 'manual',
    billingStatus: 'active',
  };
  const gatewaySub = {
    plan: { code: 'starter', isCustom: false },
    customPlanName: null,
    billingProvider: 'dodopayments',
    billingStatus: 'active',
  };
  const freeSub = {
    plan: { code: 'free', isCustom: false },
    customPlanName: null,
    billingProvider: 'none',
    billingStatus: 'trialing',
  };

  assert.equal(isCustomManualSubscriptionPure(activeCustomSub), true);
  assert.equal(isCustomManualSubscriptionPure(activeCustomWithPreset), true);
  assert.equal(isCustomManualSubscriptionPure(gatewaySub), false);
  assert.equal(isCustomManualSubscriptionPure(freeSub), false);
  assert.equal(
    isCustomManualSubscriptionPure({ ...activeCustomSub, billingStatus: 'canceled' }),
    false
  );

  assert.throws(
    () => assertCustomDealSwitchConfirmedPure(activeCustomSub, false),
    (err: any) =>
      err.statusCode === 409 && err.code === 'CUSTOM_PLAN_SWITCH_CONFIRMATION_REQUIRED'
  );
  assert.doesNotThrow(() => assertCustomDealSwitchConfirmedPure(activeCustomSub, true));
  assert.doesNotThrow(() => assertCustomDealSwitchConfirmedPure(freeSub, false));

  // 3. Account Request service lifecycle tests (mocked Prisma & email/audit)
  const origReqModel = prisma.tenantAccountRequest;
  const origReplyModel = (prisma as any).tenantAccountRequestReply;
  const origSubFindUnique = prisma.tenantSubscription.findUnique;
  const origUserFindUnique = prisma.user.findUnique;
  const origAudit = complianceService.recordSecurityAuditEvent;
  const origSendMail = smtpService.sendMail;
  const prevAdminEmails = process.env.PLATFORM_ADMIN_EMAILS;

  const storedRows: any[] = [];
  const auditEvents: any[] = [];
  const sentEmails: any[] = [];

  try {
    process.env.PLATFORM_ADMIN_EMAILS = 'founder@squadpipe.com';
    (complianceService as any).recordSecurityAuditEvent = async (ev: any) => {
      auditEvents.push(ev);
    };
    (smtpService as any).sendMail = async (opts: any) => {
      sentEmails.push(opts);
      return { success: true };
    };
    (prisma.tenantSubscription as any).findUnique = async () => ({
      customPlanName: 'Custom Monthly Plan',
      plan: { code: 'custom' },
    });
    (prisma.user as any).findUnique = async () => ({
      fullName: 'Nakul Das',
      agencyName: 'Softiox Staffing',
    });

    const storedReplies: any[] = [];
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
      count: async ({ where }: any) => {
        if (where?.status === 'OPEN') return storedRows.filter((r) => r.status === 'OPEN').length;
        if (where?.status === 'IN_REVIEW')
          return storedRows.filter((r) => r.status === 'IN_REVIEW').length;
        return storedRows.length;
      },
      create: async ({ data }: any) => {
        const now = new Date();
        const row = {
          id: `req_${storedRows.length + 1}`,
          ...data,
          adminNotes: null,
          resolvedByEmail: null,
          resolvedAt: null,
          createdAt: now,
          updatedAt: now,
        };
        storedRows.push(row);
        return row;
      },
      findMany: async () => [...storedRows].reverse(),
      findUnique: async ({ where }: any) =>
        storedRows.find((r) => r.id === where.id) || null,
      update: async ({ where, data }: any) => {
        const row = storedRows.find((r) => r.id === where.id);
        Object.assign(row, data, { updatedAt: new Date() });
        return row;
      },
    };

    const created = await tenantAccountRequestService.submitCustomerRequest({
      tenantId: 'tenant_softiox',
      userId: 'user_1',
      userEmail: 'ndas@softiox.com',
      ipAddress: '127.0.0.1',
      input: {
        requestType: 'PLAN_ADJUSTMENT',
        requestedSeats: 35,
        requestedAiCredits: 20000,
        preferredInterval: 'annual',
        message: 'Please upgrade our custom contract to 35 seats.',
      },
    });

    assert.equal(created.status, 'OPEN');
    assert.equal(created.agencyName, 'Softiox Staffing');
    assert.equal(created.requestedSeats, 35);
    assert.equal(created.currentPlanCode, 'custom (Custom Monthly Plan)');
    assert.equal(auditEvents[0].action, 'CUSTOMER_ACCOUNT_REQUEST_SUBMITTED');

    // Allow microtask queue to flush async notification promise
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(sentEmails.length, 1);
    assert.equal(sentEmails[0].to, 'founder@squadpipe.com');

    // Update status via admin handler (now returns { request, emailNotification })
    const completed = await tenantAccountRequestService.updateRequestStatus(
      created.id,
      {
        status: 'COMPLETED',
        adminNotes: 'Upgraded workspace to 35 seats and sent updated invoice.',
      },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    assert.equal(completed.request.status, 'COMPLETED');
    assert.equal(completed.request.resolvedByEmail, 'founder@squadpipe.com');
    assert.ok(completed.request.resolvedAt);
    assert.equal(completed.emailNotification.attempted, true);
    assert.equal(completed.emailNotification.sent, true);
    assert.equal(completed.emailNotification.recipient, 'ndas@softiox.com');
    assert.equal(sentEmails.length, 2);
    assert.equal(sentEmails[1].to, 'ndas@softiox.com');
    assert.ok(String(sentEmails[1].html || '').includes('Upgraded workspace to 35 seats'));
    assert.equal(auditEvents[1].action, 'PLATFORM_ADMIN_REQUEST_UPDATED');

    // Explicit opt-out skips email delivery while updating status
    const silentUpdate = await tenantAccountRequestService.updateRequestStatus(
      created.id,
      {
        status: 'IN_REVIEW',
        notifyRequester: false,
      },
      { actorEmail: 'founder@squadpipe.com', ipAddress: '127.0.0.1' }
    );
    assert.equal(silentUpdate.request.status, 'IN_REVIEW');
    assert.equal(silentUpdate.emailNotification.attempted, false);
    assert.equal(silentUpdate.emailNotification.sent, false);
    assert.equal(sentEmails.length, 2);

    // Daily flood cap (10 requests)
    (prisma as any).tenantAccountRequest.count = async () => 10;
    await assert.rejects(
      () =>
        tenantAccountRequestService.submitCustomerRequest({
          tenantId: 'tenant_softiox',
          userEmail: 'ndas@softiox.com',
          input: { message: 'Exceeding daily limit check message.' },
        }),
      (err: any) => err.statusCode === 429 && err.code === 'ACCOUNT_REQUEST_RATE_LIMITED'
    );

    // Controller parameter validation
    let resStatus = 200;
    const mockRes: any = {
      status(code: number) {
        resStatus = code;
        return this;
      },
      json(body: any) {
        return body;
      },
    };
    await platformAdminController.updateRequest({ params: { requestId: ' ' } } as any, mockRes);
    assert.equal(resStatus, 400);

    // Tenant table pagination helper & invalid tenantId guard
    assert.deepEqual(normalizePageParamsPure({ page: 0, limit: 250 }, 10), {
      limit: 100,
      page: 1,
      skip: 0,
    });
    assert.deepEqual(buildPaginationMetaPure(279, 2, 10), {
      page: 2,
      limit: 10,
      total: 279,
      totalPages: 28,
    });
    await platformAdminController.listTenantAiLogs(
      { params: { tenantId: '../invalid' }, query: {} } as any,
      mockRes
    );
    assert.equal(resStatus, 400);

    // 4. Credit grant revert & partial unused adjustment rules
    assert.throws(
      () =>
        computeCreditGrantAdjustmentPure({
          source: 'PURCHASE',
          currentAdded: 1000,
          currentRemaining: 1000,
          currentUsed: 0,
          currentSubBalance: 1000,
          currentSubTotal: 1000,
          action: 'revert_unused',
        }),
      (err: any) => err.statusCode === 409 && err.code === 'GATEWAY_PURCHASE_NOT_EDITABLE'
    );

    assert.throws(
      () =>
        computeCreditGrantAdjustmentPure({
          source: 'PLATFORM_GRANT',
          currentAdded: 10000,
          currentRemaining: 7500,
          currentUsed: 2500,
          currentSubBalance: 7500,
          currentSubTotal: 10000,
          action: 'set_amount',
          targetTotalCredits: 2000,
        }),
      (err: any) => err.statusCode === 400 && err.code === 'INVALID_CREDIT_ADJUSTMENT'
    );

    const partialAdjust = computeCreditGrantAdjustmentPure({
      source: 'PLATFORM_GRANT',
      currentAdded: 10000,
      currentRemaining: 7500,
      currentUsed: 2500,
      currentSubBalance: 7500,
      currentSubTotal: 10000,
      action: 'set_amount',
      targetTotalCredits: 6000,
    });
    assert.equal(partialAdjust.targetTotalCredits, 6000);
    assert.equal(partialAdjust.nextRemaining, 3500);
    assert.equal(partialAdjust.balanceDelta, -4000);
    assert.equal(partialAdjust.nextSubBalance, 3500);
    assert.equal(partialAdjust.nextRefundStatus, null);
    assert.equal(partialAdjust.isRevert, false);

    const partialRevert = computeCreditGrantAdjustmentPure({
      source: 'PLATFORM_GRANT',
      currentAdded: 10000,
      currentRemaining: 7500,
      currentUsed: 2500,
      currentSubBalance: 7500,
      currentSubTotal: 10000,
      action: 'revert_unused',
    });
    assert.equal(partialRevert.targetTotalCredits, 2500);
    assert.equal(partialRevert.nextRemaining, 0);
    assert.equal(partialRevert.balanceDelta, -7500);
    assert.equal(partialRevert.nextSubBalance, 0);
    assert.equal(partialRevert.nextRefundStatus, 'partial_reverted');
    assert.equal(partialRevert.isRevert, true);

    const fullRevert = computeCreditGrantAdjustmentPure({
      source: 'PLAN_BONUS',
      currentAdded: 1000,
      currentRemaining: 1000,
      currentUsed: 0,
      currentSubBalance: 1500,
      currentSubTotal: 2000,
      action: 'revert_unused',
    });
    assert.equal(fullRevert.targetTotalCredits, 0);
    assert.equal(fullRevert.nextRemaining, 0);
    assert.equal(fullRevert.nextSubBalance, 500);
    assert.equal(fullRevert.nextSubTotal, 1000);
    assert.equal(fullRevert.nextRefundStatus, 'reverted');
    assert.equal(fullRevert.isRevert, true);

    const reincrease = computeCreditGrantAdjustmentPure({
      source: 'PLATFORM_GRANT',
      currentAdded: 2500,
      currentRemaining: 0,
      currentUsed: 2500,
      currentSubBalance: 0,
      currentSubTotal: 2500,
      action: 'set_amount',
      targetTotalCredits: 4000,
    });
    assert.equal(reincrease.nextRemaining, 1500);
    assert.equal(reincrease.balanceDelta, 1500);
    assert.equal(reincrease.nextRefundStatus, null);

    // 5. DB transaction test for adjustBonusAiCreditGrant & bypassSignupVerification
    const origTransaction = prisma.$transaction;
    const origGetTenantDetail = platformAdminService.getTenantDetail;
    const origAssertExists = (platformAdminService as any).assertTenantExists;
    const origUserFindFirst = prisma.user.findFirst;
    const origTokenFindFirst = prisma.refreshToken.findFirst;

    try {
      (platformAdminService as any).assertTenantExists = async () => ({
        tenantId: 't_admin_ops',
        subscription: null,
        userCount: 1,
      });
      (platformAdminService as any).getTenantDetail = async () => ({ tenantId: 't_admin_ops' });

      // Optimistic concurrency rejection
      (prisma as any).$transaction = async (fn: any) => {
        if (typeof fn === 'function') {
          return fn({
            aiCreditPurchase: {
              findUnique: async () => ({
                id: 'grant_1',
                tenantId: 't_admin_ops',
                creditsAdded: 10000,
                creditsUsed: 2500,
                creditsRemaining: 7500,
                source: 'PLATFORM_GRANT',
                notes: 'Initial grant',
              }),
              updateMany: async () => ({ count: 0 }),
            },
            tenantSubscription: {
              findUnique: async () => ({
                id: 'sub_1',
                purchasedCreditsBalance: 7500,
                purchasedCreditsTotal: 10000,
              }),
            },
          });
        }
        return fn;
      };

      await assert.rejects(
        () =>
          platformAdminService.adjustBonusAiCreditGrant(
            't_admin_ops',
            'grant_1',
            { action: 'revert_unused', reason: 'Concurrent test' },
            { actorEmail: 'founder@squadpipe.com' }
          ),
        (err: any) => err.statusCode === 409 && err.code === 'CONCURRENT_CREDIT_USAGE'
      );

      // Successful revert transaction
      let txSubUpdate: any = null;
      (prisma as any).$transaction = async (fn: any) => {
        if (typeof fn === 'function') {
          return fn({
            aiCreditPurchase: {
              findUnique: async () => ({
                id: 'grant_1',
                tenantId: 't_admin_ops',
                creditsAdded: 10000,
                creditsUsed: 2500,
                creditsRemaining: 7500,
                source: 'PLATFORM_GRANT',
                packCode: null,
                paymentId: null,
                referenceId: null,
                refundStatus: 'partial_reverted',
                refundedAt: new Date(),
                notes: 'Initial grant',
                createdAt: new Date(),
              }),
              updateMany: async () => ({ count: 1 }),
            },
            tenantSubscription: {
              findUnique: async () => ({
                id: 'sub_1',
                purchasedCreditsBalance: 8000,
                purchasedCreditsTotal: 10500,
              }),
              update: async ({ data }: any) => {
                txSubUpdate = data;
                return data;
              },
            },
          });
        }
        return fn;
      };

      const reverted = await platformAdminService.adjustBonusAiCreditGrant(
        't_admin_ops',
        'grant_1',
        { action: 'revert_unused', reason: 'Reverting unused goodwill portion' },
        { actorEmail: 'founder@squadpipe.com' }
      );
      assert.equal(reverted.adjustment.balanceDelta, -7500);
      assert.equal(txSubUpdate.purchasedCreditsBalance, 500);
      assert.equal(auditEvents[auditEvents.length - 1].action, 'PLATFORM_ADMIN_CREDITS_REVERTED');

      // Bypass signup verification tests
      (prisma.user as any).findFirst = async () => ({
        id: 'user_pending',
        tenantId: 't_admin_ops',
        email: 'newowner@agency.com',
        status: 'ACTIVE',
      });
      (prisma.refreshToken as any).findFirst = async () => null;
      await assert.rejects(
        () =>
          platformAdminService.bypassSignupVerification(
            't_admin_ops',
            'user_pending',
            { reason: 'Should fail already verified' },
            { actorEmail: 'founder@squadpipe.com' }
          ),
        (err: any) => err.statusCode === 409 && err.code === 'ALREADY_VERIFIED'
      );

      let tokenRevokeCalled = false;
      let createdForcePwdToken = '';
      (prisma.refreshToken as any).findFirst = async () => ({ id: 'tok_unverified_1' });
      (prisma as any).$transaction = async (ops: any[]) => ops;
      (prisma.user as any).update = async ({ data }: any) => data;
      (prisma.refreshToken as any).updateMany = async ({ where }: any) => {
        if (where?.OR?.some((c: any) => c.token === 'signup_unverified_newowner@agency.com')) {
          tokenRevokeCalled = true;
        }
        return { count: 2 };
      };
      (prisma.refreshToken as any).create = async ({ data }: any) => {
        createdForcePwdToken = data.token;
        return data;
      };

      const verifiedRes = await platformAdminService.bypassSignupVerification(
        't_admin_ops',
        'user_pending',
        { reason: 'Manual onboarding verification' },
        { actorEmail: 'founder@squadpipe.com' }
      );
      assert.equal(verifiedRes.verifiedByBypass, true);
      assert.equal(verifiedRes.requirePasswordChange, true);
      assert.equal(tokenRevokeCalled, true);
      assert.ok(createdForcePwdToken.startsWith(FORCE_PASSWORD_CHANGE_PREFIX));
      assert.equal(
        auditEvents[auditEvents.length - 1].action,
        'PLATFORM_ADMIN_SIGNUP_VERIFICATION_BYPASSED'
      );

      // Bypass with requirePasswordChange: false should not create a force-change token
      createdForcePwdToken = '';
      const verifiedNoForce = await platformAdminService.bypassSignupVerification(
        't_admin_ops',
        'user_pending',
        { reason: 'Customer OTP caught in corporate spam filter', requirePasswordChange: false },
        { actorEmail: 'founder@squadpipe.com' }
      );
      assert.equal(verifiedNoForce.requirePasswordChange, false);
      assert.equal(createdForcePwdToken, '');

      // Simulate first login after bypass -> returns requiresPasswordChange challenge, then completeFirstLoginPasswordChange activates session
      const initialHash = await bcrypt.hash('TempPass123', 10);
      const origUserFindUniqueAuth = prisma.user.findUnique;
      const origTokenCreateAuth = prisma.refreshToken.create;
      const origSettingsFindUniqueAuth = prisma.tenantSettings.findUnique;
      const origJwtSecret = process.env.JWT_ACCESS_SECRET;

      try {
        process.env.JWT_ACCESS_SECRET = 'test_first_login_secret_1234567890_abc';
        let issuedChallengeToken = '';
        let forceMarkerRevoked = false;
        let authResStatus = 200;
        let authResBody: any = null;
        const authMockRes: any = {
          status(code: number) {
            authResStatus = code;
            return this;
          },
          json(body: any) {
            authResBody = body;
            return this;
          },
          cookie() {},
        };

        (prisma.tenantSettings as any).findUnique = async () => null;
        (prisma.user as any).findUnique = async () => ({
          id: 'user_pending',
          tenantId: 't_admin_ops',
          email: 'newowner@agency.com',
          fullName: 'New Owner',
          agencyName: 'Agency Co',
          role: 'ADMINISTRATOR',
          desk: 'IT',
          rateMasked: false,
          status: 'ACTIVE',
          tokenVersion: 1,
          passwordHash: initialHash,
        });
        (prisma.refreshToken as any).findFirst = async ({ where }: any) => {
          if (where?.token === 'signup_unverified_newowner@agency.com') return null;
          if (where?.token?.startsWith === FORCE_PASSWORD_CHANGE_PREFIX) {
            return { id: 'tok_force_1' };
          }
          if (where?.token === issuedChallengeToken && issuedChallengeToken) {
            return { id: 'tok_chal_1', token: issuedChallengeToken };
          }
          return null;
        };
        (prisma.refreshToken as any).create = async ({ data }: any) => {
          if (String(data.token).startsWith('first_login_pwd_')) {
            issuedChallengeToken = data.token;
          }
          return data;
        };
        (prisma.refreshToken as any).updateMany = async ({ where }: any) => {
          if (
            where?.OR?.some((c: any) => c.token?.startsWith === FORCE_PASSWORD_CHANGE_PREFIX)
          ) {
            forceMarkerRevoked = true;
          }
          return { count: 1 };
        };
        (prisma.user as any).update = async ({ data }: any) => ({
          id: 'user_pending',
          tenantId: 't_admin_ops',
          email: 'newowner@agency.com',
          fullName: 'New Owner',
          agencyName: 'Agency Co',
          role: 'ADMINISTRATOR',
          desk: 'IT',
          rateMasked: false,
          status: 'ACTIVE',
          tokenVersion: 2,
          ...data,
        });

        await login(
          {
            body: { email: 'newowner@agency.com', password: 'TempPass123' },
            headers: {},
            ip: '127.0.0.1',
          } as any,
          authMockRes
        );
        assert.equal(authResStatus, 200);
        assert.equal(authResBody.requiresPasswordChange, true);
        assert.ok(issuedChallengeToken.startsWith('first_login_pwd_'));
        assert.equal(authResBody.token, undefined);

        // Reject reusing the exact same password
        authResStatus = 200;
        await completeFirstLoginPasswordChange(
          {
            body: {
              email: 'newowner@agency.com',
              passwordChangeToken: issuedChallengeToken,
              newPassword: 'TempPass123',
            },
            headers: {},
            ip: '127.0.0.1',
          } as any,
          authMockRes
        );
        assert.equal(authResStatus, 400);
        assert.equal(authResBody.code, 'SAME_PASSWORD_NOT_ALLOWED');

        // Succeed with new password and issue JWT session
        authResStatus = 200;
        await completeFirstLoginPasswordChange(
          {
            body: {
              email: 'newowner@agency.com',
              passwordChangeToken: issuedChallengeToken,
              newPassword: 'NewSecurePassword!99',
            },
            headers: {},
            ip: '127.0.0.1',
          } as any,
          authMockRes
        );
        assert.equal(authResStatus, 200);
        assert.equal(authResBody.success, true);
        assert.ok(authResBody.token);
        assert.equal(forceMarkerRevoked, true);
      } finally {
        (prisma.user as any).findUnique = origUserFindUniqueAuth;
        (prisma.refreshToken as any).create = origTokenCreateAuth;
        (prisma.tenantSettings as any).findUnique = origSettingsFindUniqueAuth;
        if (origJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
        else process.env.JWT_ACCESS_SECRET = origJwtSecret;
      }
    } finally {
      (prisma as any).$transaction = origTransaction;
      (platformAdminService as any).getTenantDetail = origGetTenantDetail;
      (platformAdminService as any).assertTenantExists = origAssertExists;
      (prisma.user as any).findFirst = origUserFindFirst;
      (prisma.refreshToken as any).findFirst = origTokenFindFirst;
    }
  } finally {
    (prisma as any).tenantAccountRequest = origReqModel;
    (prisma as any).tenantAccountRequestReply = origReplyModel;
    (prisma.tenantSubscription as any).findUnique = origSubFindUnique;
    (prisma.user as any).findUnique = origUserFindUnique;
    (complianceService as any).recordSecurityAuditEvent = origAudit;
    (smtpService as any).sendMail = origSendMail;
    if (prevAdminEmails === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = prevAdminEmails;
  }

  console.log('✅ Platform Admin Account Request & Custom Switch Guardrail tests passed.');
};
