import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { prisma } from '../../src/config/prisma.config';
import { getAllowedCorsOrigins } from '../../src/middlewares/security.middleware';
import { resolvePlatformAdminRequestAuthPure } from '../../src/middlewares/auth.middleware';
import { aiUsageService, DEFAULT_SAAS_PLANS } from '../../src/services/ai/aiUsage.service';
import { complianceService } from '../../src/services/compliance.service';
import {
  assertPlatformCustomMutationAllowed,
  resolvePlatformBillingOwnership,
} from '../../src/platform-admin/platformOwnership';
import {
  getPlatformAdminAuthConfigPure,
  isPlatformAdminDevOtpBypassEnabledPure,
  issuePlatformAdminSessionToken,
  platformAdminAuthService,
  resolvePlatformAdminCookieOptions,
  verifyPlatformAdminSessionToken,
} from '../../src/platform-admin/platformAdminAuth.service';

async function withEnvAsync(
  overrides: Record<string, string | undefined>,
  fn: () => Promise<void> | void
) {
  const previous: Record<string, string | undefined> = {};
  for (const [key, val] of Object.entries(overrides)) {
    previous[key] = process.env[key];
    if (val === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = val;
    }
  }
  try {
    await fn();
  } finally {
    for (const [key, val] of Object.entries(previous)) {
      if (val === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = val;
      }
    }
  }
}

export const runPlatformAdminPhase1Tests = async () => {
  console.log('--- Running Platform Admin Phase 1 Guardrail, Auth OTP & Audit Tests ---');

  // 1. Billing ownership classification
  const freeTrialOwnership = resolvePlatformBillingOwnership({
    billingProvider: null,
    billingSubscriptionId: null,
    billingStatus: 'trialing',
  });
  assert.equal(freeTrialOwnership.mode, 'custom_or_trial');
  assert.equal(freeTrialOwnership.canEditPlanOrQuotas, true);
  assert.equal(freeTrialOwnership.canEditCustomDeal, true);
  assert.equal(freeTrialOwnership.canExtendTrial, true);
  assert.equal(freeTrialOwnership.canSyncGateway, false);

  const dodoActiveOwnership = resolvePlatformBillingOwnership({
    billingProvider: 'dodopayments',
    billingSubscriptionId: 'sub_dodo_live_1',
    billingStatus: 'active',
  });
  assert.equal(dodoActiveOwnership.mode, 'gateway_managed');
  assert.equal(dodoActiveOwnership.canEditPlanOrQuotas, false);
  assert.equal(dodoActiveOwnership.canEditCustomDeal, false);
  assert.equal(dodoActiveOwnership.canExtendTrial, false);
  assert.equal(dodoActiveOwnership.canGrantBonusCredits, true);
  assert.equal(dodoActiveOwnership.canToggleAi, true);
  assert.equal(dodoActiveOwnership.canSyncGateway, true);

  const dodoPausedOwnership = resolvePlatformBillingOwnership({
    billingProvider: 'paddle',
    billingSubscriptionId: 'sub_paddle_9',
    billingStatus: 'paused',
  });
  assert.equal(dodoPausedOwnership.mode, 'gateway_managed');
  assert.equal(dodoPausedOwnership.canSyncGateway, false);

  const dodoCanceledOwnership = resolvePlatformBillingOwnership({
    billingProvider: 'dodopayments',
    billingSubscriptionId: 'sub_dodo_old',
    billingStatus: 'canceled',
  });
  assert.equal(dodoCanceledOwnership.mode, 'custom_or_trial');
  assert.equal(dodoCanceledOwnership.canEditPlanOrQuotas, true);
  assert.equal(dodoCanceledOwnership.canSyncGateway, true);

  // 2. Custom mutation guard blocks gateway overrides (409) but allows AI kill-switch
  assert.throws(
    () =>
      assertPlatformCustomMutationAllowed(
        {
          billingProvider: 'dodopayments',
          billingSubscriptionId: 'sub_dodo_live_1',
          billingStatus: 'active',
        },
        { planCode: 'enterprise', customMaxUsers: 50 }
      ),
    (err: any) => err.statusCode === 409 && err.code === 'GATEWAY_BILLING_LOCKED'
  );

  const aiOnlyAllowed = assertPlatformCustomMutationAllowed(
    {
      billingProvider: 'dodopayments',
      billingSubscriptionId: 'sub_dodo_live_1',
      billingStatus: 'active',
    },
    { aiEnabled: false }
  );
  assert.equal(aiOnlyAllowed.mode, 'gateway_managed');

  // 3. savePlatformAiEntitlement & addPurchasedAiCredits guard + audit logging
  const origEnsureSeeded = aiUsageService.ensureDefaultPlansSeeded;
  const origAttachFree = aiUsageService.attachDefaultFreePlan;
  const origSubFindUnique = prisma.tenantSubscription.findUnique;
  const origSubUpdate = prisma.tenantSubscription.update;
  const origPlanFindUnique = prisma.subscriptionPlan.findUnique;
  const origAudit = complianceService.recordSecurityAuditEvent;
  const origTx = prisma.$transaction;

  const auditEvents: any[] = [];
  let updateCallCount = 0;

  try {
    (aiUsageService as any).ensureDefaultPlansSeeded = async () => {};
    (aiUsageService as any).attachDefaultFreePlan = async () => {};
    (complianceService as any).recordSecurityAuditEvent = async (event: any) => {
      auditEvents.push(event);
    };
    (prisma.subscriptionPlan as any).findUnique = async ({ where }: any) =>
      DEFAULT_SAAS_PLANS.find((p) => p.code === where.code) || null;

    // Gateway-managed tenant blocks plan/quota edits before touching DB update
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'ts_dodo_1',
      tenantId: 't_dodo',
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      aiEnabled: true,
      purchasedExtraSeats: 0,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingProvider: 'dodopayments',
      billingSubscriptionId: 'sub_123',
      billingStatus: 'active',
    });
    (prisma.tenantSubscription as any).update = async (args: any) => {
      updateCallCount += 1;
      return {
        id: 'ts_dodo_1',
        tenantId: 't_dodo',
        planId: 'plan_starter',
        plan: DEFAULT_SAAS_PLANS[1],
        aiEnabled: args.data.aiEnabled ?? true,
        purchasedExtraSeats: 0,
        purchasedCreditsBalance: 0,
        purchasedCreditsTotal: 0,
        billingProvider: 'dodopayments',
        billingSubscriptionId: 'sub_123',
        billingStatus: 'active',
        ...args.data,
      };
    };

    await assert.rejects(
      () =>
        aiUsageService.savePlatformAiEntitlement('t_dodo', {
          planCode: 'enterprise',
          customMaxUsers: 25,
        }),
      (err: any) => err.statusCode === 409 && err.code === 'GATEWAY_BILLING_LOCKED'
    );
    assert.equal(updateCallCount, 0);

    // Emergency AI kill-switch still succeeds on gateway tenant & writes SecurityAuditLog
    const killedEnt = await aiUsageService.savePlatformAiEntitlement('t_dodo', {
      aiEnabled: false,
      auditContext: {
        actorEmail: 'founder@squadpipe.com',
        reason: 'Abuse protection test',
      },
    });
    assert.equal(killedEnt.aiEnabled, false);
    assert.equal(updateCallCount, 1);
    assert.equal(auditEvents.length, 1);
    assert.equal(auditEvents[0].action, 'PLATFORM_ADMIN_ENTITLEMENT_UPDATED');
    assert.equal(auditEvents[0].actorEmail, 'founder@squadpipe.com');
    assert.equal(auditEvents[0].metadata.reason, 'Abuse protection test');

    // Manual / Custom tenant allows full custom deal edits + rejects spoofing dodopayments
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'ts_custom_1',
      tenantId: 't_custom',
      planId: 'plan_free',
      plan: DEFAULT_SAAS_PLANS[0],
      aiEnabled: true,
      purchasedExtraSeats: 0,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingProvider: 'none',
      billingSubscriptionId: null,
      billingStatus: 'trialing',
    });
    (prisma.tenantSubscription as any).update = async (args: any) => {
      updateCallCount += 1;
      const plan =
        DEFAULT_SAAS_PLANS.find((p) => p.id === args.data.planId) || DEFAULT_SAAS_PLANS[5];
      return {
        id: 'ts_custom_1',
        tenantId: 't_custom',
        planId: plan.id,
        plan,
        aiEnabled: true,
        purchasedExtraSeats: 0,
        purchasedCreditsBalance: 0,
        purchasedCreditsTotal: 0,
        ...args.data,
      };
    };

    await assert.rejects(
      () =>
        aiUsageService.savePlatformAiEntitlement('t_custom', {
          billingProvider: 'dodopayments',
        }),
      (err: any) => err.statusCode === 400
    );

    const customEnt = await aiUsageService.savePlatformAiEntitlement('t_custom', {
      planCode: 'custom',
      customPlanName: 'Custom India Annual',
      billingProvider: 'manual',
      billingStatus: 'active',
      billingInterval: 'annual',
      billingCurrentPeriodEnd: '2027-12-01T00:00:00.000Z',
      customMaxUsers: 40,
      customMaxCandidates: 100000,
      customMaxStorageMb: 102400,
      customMonthlyCredits: 20000,
      customInvoiceReference: 'INV-2026-099',
      customContractNotes: 'NEFT cleared',
      customDealAmountDisplay: 'INR 150,000/yr',
      auditContext: {
        actorEmail: 'founder@squadpipe.com',
        reason: 'Offline annual activation',
      },
    });
    assert.equal(customEnt.planCode, 'custom');
    assert.equal(customEnt.planName, 'Custom India Annual');
    assert.equal(customEnt.maxUsers, 40);
    assert.equal(customEnt.billingProvider, 'manual');
    assert.equal(customEnt.billingInterval, 'annual');

    // Granting bonus credits works & logs SecurityAuditLog
    (prisma as any).$transaction = async (cb: any) =>
      cb({
        tenantSubscription: {
          update: async () => ({
            id: 'ts_dodo_1',
            tenantId: 't_dodo',
            planId: 'plan_starter',
            plan: DEFAULT_SAAS_PLANS[1],
            aiEnabled: true,
            purchasedExtraSeats: 0,
            purchasedCreditsBalance: 500,
            purchasedCreditsTotal: 500,
          }),
        },
        aiCreditPurchase: {
          create: async (args: any) => ({
            id: 'pur_bonus_1',
            ...args.data,
            packCode: null,
            refundStatus: null,
            refundedAt: null,
            createdAt: new Date('2026-12-03T12:00:00Z'),
          }),
        },
      });

    const bonus = await aiUsageService.addPurchasedAiCredits('t_dodo', {
      credits: 500,
      source: 'PLATFORM_GRANT',
      notes: 'Goodwill promo pack',
      auditContext: { actorEmail: 'founder@squadpipe.com', reason: 'Onboarding support' },
    });
    assert.equal(bonus.purchase.creditsAdded, 500);
    assert.equal(auditEvents.some((e) => e.action === 'PLATFORM_ADMIN_CREDITS_GRANTED'), true);
  } finally {
    (aiUsageService as any).ensureDefaultPlansSeeded = origEnsureSeeded;
    (aiUsageService as any).attachDefaultFreePlan = origAttachFree;
    (prisma.tenantSubscription as any).findUnique = origSubFindUnique;
    (prisma.tenantSubscription as any).update = origSubUpdate;
    (prisma.subscriptionPlan as any).findUnique = origPlanFindUnique;
    (complianceService as any).recordSecurityAuditEvent = origAudit;
    (prisma as any).$transaction = origTx;
  }

  // 4. CORS origin parsing for standalone Admin Console
  await withEnvAsync(
    {
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://app.squadpipe.com',
      PLATFORM_ADMIN_CORS_ORIGIN: '*,https://admin.squadpipe.com',
    },
    () => {
      assert.deepEqual(getAllowedCorsOrigins(), [
        'https://app.squadpipe.com',
        'https://admin.squadpipe.com',
      ]);
    }
  );
  await withEnvAsync(
    {
      NODE_ENV: 'development',
      CORS_ORIGIN: undefined,
      FRONTEND_URL: undefined,
      PLATFORM_ADMIN_CORS_ORIGIN: undefined,
    },
    () => {
      const devOrigins = getAllowedCorsOrigins();
      assert.equal(devOrigins.includes('http://localhost:5174'), true);
    }
  );

  // 5. Dev bypass safety & Email OTP JWT session isolation
  assert.equal(
    isPlatformAdminDevOtpBypassEnabledPure({ NODE_ENV: 'production', PLATFORM_ADMIN_DEV_OTP_BYPASS: 'true' }),
    false
  );
  assert.equal(
    isPlatformAdminDevOtpBypassEnabledPure({ NODE_ENV: undefined, PLATFORM_ADMIN_DEV_OTP_BYPASS: 'true' }),
    false
  );
  assert.equal(isPlatformAdminDevOtpBypassEnabledPure({ NODE_ENV: 'development' }), true);
  assert.equal(
    isPlatformAdminDevOtpBypassEnabledPure({ NODE_ENV: 'development', PLATFORM_ADMIN_DEV_OTP_BYPASS: 'false' }),
    false
  );

  const testEnv = {
    NODE_ENV: 'production',
    JWT_ACCESS_SECRET: 'super_long_tenant_jwt_secret_value_for_testing_123456',
    PLATFORM_ADMIN_EMAILS: 'founder@squadpipe.com,ops@squadpipe.com',
  };
  const issued = issuePlatformAdminSessionToken(
    { email: 'founder@squadpipe.com', authMethod: 'otp_session' },
    testEnv
  );
  const verified = verifyPlatformAdminSessionToken(issued.token, testEnv);
  assert.equal(verified?.email, 'founder@squadpipe.com');
  assert.equal(verified?.authMethod, 'otp_session');

  // Removing email from allowlist invalidates existing token immediately
  assert.equal(
    verifyPlatformAdminSessionToken(issued.token, {
      ...testEnv,
      PLATFORM_ADMIN_EMAILS: 'ops@squadpipe.com',
    }),
    null
  );

  // Normal tenant JWT signed with JWT_ACCESS_SECRET cannot pass Platform Admin auth
  const tenantJwt = jwt.sign(
    { id: 'usr_1', email: 'founder@squadpipe.com', role: 'ADMINISTRATOR', tenantId: 't1' },
    testEnv.JWT_ACCESS_SECRET,
    { expiresIn: '1h' }
  );
  assert.equal(verifyPlatformAdminSessionToken(tenantJwt, testEnv), null);
  const crossScopeResult = resolvePlatformAdminRequestAuthPure({
    bearerToken: tenantJwt,
    env: testEnv,
  });
  assert.equal(crossScopeResult.authorized, false);
  if (!crossScopeResult.authorized) {
    assert.equal(crossScopeResult.statusCode, 403);
  }

  // Cookie auth + missing credentials + unconfigured fail-closed checks
  const cookieAuth = resolvePlatformAdminRequestAuthPure({
    cookieToken: issued.token,
    env: testEnv,
  });
  assert.equal(cookieAuth.authorized, true);
  assert.equal(
    resolvePlatformAdminRequestAuthPure({
      env: { NODE_ENV: 'production', JWT_ACCESS_SECRET: testEnv.JWT_ACCESS_SECRET },
    }).statusCode,
    503
  );
  assert.equal(resolvePlatformAdminRequestAuthPure({ env: testEnv }).statusCode, 401);
  assert.equal(getPlatformAdminAuthConfigPure(testEnv).defaultDevEmail, null);

  // 6. OTP flow in development bypasses SMTP cleanly, enforces 5-attempt lockout & single use
  await withEnvAsync(
    {
      NODE_ENV: 'development',
      PLATFORM_ADMIN_EMAILS: 'founder@squadpipe.com',
      JWT_ACCESS_SECRET: 'dev_test_secret_1234567890_1234567890',
    },
    async () => {
      platformAdminAuthService.resetChallengesForTest();
      const origAuditAuth = complianceService.recordSecurityAuditEvent;
      (complianceService as any).recordSecurityAuditEvent = async () => {};
      try {
        // Unauthorized email returns generic message & cannot log in
        const unknownReq = await platformAdminAuthService.requestOtp('attacker@evil.com');
        assert.equal(unknownReq.devOtp, undefined);
        await assert.rejects(
          () => platformAdminAuthService.verifyOtp('attacker@evil.com', '123456'),
          (err: any) => err.statusCode === 401
        );

        const reqRes = await platformAdminAuthService.requestOtp('founder@squadpipe.com');
        assert.equal(reqRes.devBypass, true);
        assert.match(String(reqRes.devOtp), /^\d{6}$/);

        const verifiedSession = await platformAdminAuthService.verifyOtp(
          'founder@squadpipe.com',
          String(reqRes.devOtp)
        );
        assert.equal(verifiedSession.principal.email, 'founder@squadpipe.com');

        // Replay of same OTP is rejected
        await assert.rejects(
          () => platformAdminAuthService.verifyOtp('founder@squadpipe.com', String(reqRes.devOtp)),
          (err: any) => err.statusCode === 401
        );

        // 5 invalid OTP guesses lock out challenge with 429
        platformAdminAuthService.resetChallengesForTest();
        const lockReq = await platformAdminAuthService.requestOtp('founder@squadpipe.com');
        for (let attempt = 1; attempt <= 4; attempt++) {
          await assert.rejects(
            () => platformAdminAuthService.verifyOtp('founder@squadpipe.com', '000000'),
            (err: any) => err.statusCode === 401
          );
        }
        await assert.rejects(
          () => platformAdminAuthService.verifyOtp('founder@squadpipe.com', '000000'),
          (err: any) => err.statusCode === 429
        );
        await assert.rejects(
          () => platformAdminAuthService.verifyOtp('founder@squadpipe.com', String(lockReq.devOtp)),
          (err: any) => err.statusCode === 401
        );

        // Dev login succeeds in development mode
        const devSession = await platformAdminAuthService.devLogin();
        assert.equal(devSession.principal.email, 'founder@squadpipe.com');
        assert.equal(devSession.principal.authMethod, 'dev_bypass');
      } finally {
        (complianceService as any).recordSecurityAuditEvent = origAuditAuth;
        platformAdminAuthService.resetChallengesForTest();
      }
    }
  );

  // Dev login strictly fails outside development mode
  await withEnvAsync({ NODE_ENV: 'production', PLATFORM_ADMIN_EMAILS: 'founder@squadpipe.com' }, async () => {
    await assert.rejects(
      () => platformAdminAuthService.devLogin('founder@squadpipe.com'),
      (err: any) => err.statusCode === 403
    );
  });

  // Session cookie path follows mount prefix (/api/platform-admin vs legacy /platform-admin)
  const apiMountedCookie = resolvePlatformAdminCookieOptions({
    baseUrl: '/api/platform-admin',
    originalUrl: '/api/platform-admin/auth/verify-otp',
    url: '/auth/verify-otp',
    secure: false,
    headers: { origin: 'https://admin.squadpipe.com' },
  } as any);
  assert.equal(apiMountedCookie.path, '/api/platform-admin');
  assert.equal(apiMountedCookie.secure, true);
  assert.equal(apiMountedCookie.sameSite, 'lax');

  const legacyMountedCookie = resolvePlatformAdminCookieOptions({
    baseUrl: '',
    originalUrl: '/platform-admin/auth/verify-otp',
    url: '/auth/verify-otp',
    secure: false,
    headers: {},
  } as any);
  assert.equal(legacyMountedCookie.path, '/platform-admin');
  assert.equal(legacyMountedCookie.secure, false);

  console.log('✅ Platform Admin Phase 1 tests passed.');
};
