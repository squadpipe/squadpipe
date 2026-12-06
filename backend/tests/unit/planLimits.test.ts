import assert from 'node:assert/strict';
import { prisma } from '../../src/config/prisma.config';
import {
  CREDIT_TOPUP_PACKS,
  DEFAULT_SAAS_PLANS,
  aiUsageService,
  evaluateCreditQuotaPure,
} from '../../src/services/ai/aiUsage.service';
import {
  PlanEnforcementService,
  PlanUpgradeError,
  computeTrialDates,
  evaluateResourceQuotaPure,
  evaluateSeatQuotaPure,
  evaluateTrialLifecyclePure,
  extractWorkEmailDomainPure,
  isFreeConsumerEmailDomain,
  sendControllerError,
  serializePlanUpgradeError,
  trialReadOnlyWriteGuard,
  validateTrialSignupEmailPure,
} from '../../src/services/billing/planLimits';
import { sanitizeThrownError } from '../../src/utils/errorSanitizer';
import { TrialLifecycleService } from '../../src/services/billing/trialLifecycle.service';
import { smtpService } from '../../src/services/smtp.service';

export const runPlanLimitsTests = async () => {
  console.log('--- Running SaaS Plan Limits, One-Time Trial Credits & Seat Policy Tests ---');

  // 1. Work email domain extraction & consumer email blocking
  assert.equal(extractWorkEmailDomainPure('Founder@ApexStaffing.com '), 'apexstaffing.com');
  assert.equal(extractWorkEmailDomainPure('invalid-email'), null);
  assert.equal(isFreeConsumerEmailDomain('gmail.com'), true);
  assert.equal(isFreeConsumerEmailDomain('outlook.com'), true);
  assert.equal(isFreeConsumerEmailDomain('apexstaffing.com'), false);

  assert.throws(
    () => validateTrialSignupEmailPure({ email: 'founder@gmail.com' }),
    (err: any) =>
      err instanceof PlanUpgradeError &&
      err.code === 'WORK_EMAIL_REQUIRED' &&
      err.limitType === 'work_email'
  );
  assert.throws(
    () =>
      validateTrialSignupEmailPure({
        email: 'second@apexstaffing.com',
        existingDomainTenantId: 'tenant_existing_1',
      }),
    (err: any) =>
      err instanceof PlanUpgradeError &&
      err.code === 'PLAN_LIMIT_REACHED' &&
      err.limitType === 'company_trial' &&
      err.statusCode === 409
  );
  assert.equal(
    validateTrialSignupEmailPure({ email: 'founder@gmail.com', allowFreeEmailSignup: true }).domain,
    'gmail.com'
  );
  assert.equal(
    validateTrialSignupEmailPure({ email: 'founder@apexstaffing.com' }).domain,
    'apexstaffing.com'
  );

  // 2. Top-up pack pricing check
  assert.deepEqual(
    CREDIT_TOPUP_PACKS.map((p) => ({ code: p.code, credits: p.credits, priceCents: p.priceCents })),
    [
      { code: 'credits_1000', credits: 1000, priceCents: 5800 },
      { code: 'credits_5000', credits: 5000, priceCents: 23800 },
    ]
  );

  // 3. 14-day active trial -> 15-day read-only -> deletion due lifecycle
  const trialStart = new Date('2026-12-01T00:00:00.000Z');
  const dates = computeTrialDates(trialStart);
  assert.equal(dates.trialEndsAt.toISOString(), '2026-12-15T00:00:00.000Z');
  assert.equal(dates.trialReadOnlyEndsAt.toISOString(), '2026-12-30T00:00:00.000Z');

  const activeTrial = evaluateTrialLifecyclePure(
    {
      planCode: 'free',
      trialStartedAt: dates.trialStartedAt,
      trialEndsAt: dates.trialEndsAt,
      trialReadOnlyEndsAt: dates.trialReadOnlyEndsAt,
      companyDomain: 'apexstaffing.com',
    },
    new Date('2026-12-10T00:00:00.000Z')
  );
  assert.equal(activeTrial.status, 'trial_active');
  assert.equal(activeTrial.daysRemaining, 5);

  const readOnlyTrial = evaluateTrialLifecyclePure(
    {
      planCode: 'free',
      trialStartedAt: dates.trialStartedAt,
      trialEndsAt: dates.trialEndsAt,
      trialReadOnlyEndsAt: dates.trialReadOnlyEndsAt,
    },
    new Date('2026-12-20T00:00:00.000Z')
  );
  assert.equal(readOnlyTrial.status, 'trial_read_only');
  assert.equal(readOnlyTrial.daysRemaining, 0);
  assert.equal(readOnlyTrial.readOnlyDaysRemaining, 10);

  const deletionDueTrial = evaluateTrialLifecyclePure(
    {
      planCode: 'free',
      trialStartedAt: dates.trialStartedAt,
      trialEndsAt: dates.trialEndsAt,
      trialReadOnlyEndsAt: dates.trialReadOnlyEndsAt,
    },
    new Date('2026-12-31T00:00:00.000Z')
  );
  assert.equal(deletionDueTrial.status, 'trial_deletion_due');

  const paidLifecycle = evaluateTrialLifecyclePure(
    {
      planCode: 'starter',
      billingStatus: 'active',
      trialStartedAt: dates.trialStartedAt,
      trialEndsAt: dates.trialEndsAt,
    },
    new Date('2026-12-31T00:00:00.000Z')
  );
  assert.equal(paidLifecycle.isTrial, false);
  assert.equal(paidLifecycle.status, 'paid');

  const lapsedCancelLifecycle = evaluateTrialLifecyclePure(
    {
      planCode: 'starter',
      billingStatus: 'active',
      billingSubscriptionId: 'sub_pdl_ended',
      billingCancelAtPeriodEnd: true,
      billingCurrentPeriodEnd: new Date('2026-12-20T00:00:00.000Z'),
      trialStartedAt: dates.trialStartedAt,
      trialEndsAt: dates.trialEndsAt,
      trialReadOnlyEndsAt: dates.trialReadOnlyEndsAt,
    },
    new Date('2026-12-21T00:00:00.000Z')
  );
  assert.equal(lapsedCancelLifecycle.isTrial, true);
  assert.equal(lapsedCancelLifecycle.status, 'trial_read_only');

  const canceledStatusLifecycle = evaluateTrialLifecyclePure(
    {
      planCode: 'starter',
      billingStatus: 'canceled',
      trialStartedAt: dates.trialStartedAt,
      trialEndsAt: dates.trialEndsAt,
      trialReadOnlyEndsAt: dates.trialReadOnlyEndsAt,
    },
    new Date('2026-12-31T00:00:00.000Z')
  );
  assert.equal(canceledStatusLifecycle.isTrial, true);
  assert.equal(canceledStatusLifecycle.status, 'trial_deletion_due');

  // 4. Seat quota math across Trial / Starter / Growth / Custom
  const trialSeatBlocked = evaluateSeatQuotaPure({
    planCode: 'free',
    currentUsers: 2,
    includedUsers: 2,
    maxUsers: 2,
    extraUserMonthlyCents: 0,
  });
  assert.equal(trialSeatBlocked.allowed, false);
  assert.equal(trialSeatBlocked.canAddExtraSeat, false);
  assert.equal(trialSeatBlocked.requiredPlan, 'starter');

  const starterNeedsUpgradeToTeam = evaluateSeatQuotaPure({
    planCode: 'starter',
    currentUsers: 3,
    includedUsers: 3,
    maxUsers: 3,
    purchasedExtraSeats: 0,
    extraUserMonthlyCents: 0,
  });
  assert.equal(starterNeedsUpgradeToTeam.allowed, false);
  assert.equal(starterNeedsUpgradeToTeam.canAddExtraSeat, false);
  assert.equal(starterNeedsUpgradeToTeam.extraSeatMonthlyCents, 0);
  assert.equal(starterNeedsUpgradeToTeam.requiredPlan, 'team');
  assert.ok(starterNeedsUpgradeToTeam.reason?.includes('Team ($288/mo)'));

  const teamAtCapacityNeedsGrowth = evaluateSeatQuotaPure({
    planCode: 'team',
    currentUsers: 6,
    includedUsers: 6,
    maxUsers: 6,
    purchasedExtraSeats: 0,
    extraUserMonthlyCents: 0,
  });
  assert.equal(teamAtCapacityNeedsGrowth.allowed, false);
  assert.equal(teamAtCapacityNeedsGrowth.canAddExtraSeat, false);
  assert.equal(teamAtCapacityNeedsGrowth.requiredPlan, 'growth');
  assert.ok(teamAtCapacityNeedsGrowth.reason?.includes('Growth ($372/mo)'));

  const growthAtCapacityNeedsEnterprise = evaluateSeatQuotaPure({
    planCode: 'growth',
    currentUsers: 12,
    includedUsers: 12,
    maxUsers: 12,
    purchasedExtraSeats: 0,
    extraUserMonthlyCents: 0,
  });
  assert.equal(growthAtCapacityNeedsEnterprise.allowed, false);
  assert.equal(growthAtCapacityNeedsEnterprise.canAddExtraSeat, false);
  assert.equal(growthAtCapacityNeedsEnterprise.requiredPlan, 'enterprise');
  assert.ok(growthAtCapacityNeedsEnterprise.reason?.includes('Enterprise ($582/mo)'));

  const enterpriseOkWithin24 = evaluateSeatQuotaPure({
    planCode: 'enterprise',
    currentUsers: 23,
    includedUsers: 24,
    maxUsers: 24,
    purchasedExtraSeats: 0,
    extraUserMonthlyCents: 0,
  });
  assert.equal(enterpriseOkWithin24.allowed, true);
  assert.equal(enterpriseOkWithin24.effectiveSeatsAllowed, 24);

  const enterpriseAt24NeedsCustom = evaluateSeatQuotaPure({
    planCode: 'enterprise',
    currentUsers: 24,
    includedUsers: 24,
    maxUsers: 24,
    purchasedExtraSeats: 0,
    extraUserMonthlyCents: 0,
  });
  assert.equal(enterpriseAt24NeedsCustom.allowed, false);
  assert.equal(enterpriseAt24NeedsCustom.requiredPlan, 'custom');
  assert.ok(enterpriseAt24NeedsCustom.reason?.includes('Custom Plan'));

  // Grandfathered workspaces with customMaxUsers=null keep honoring legacy purchasedExtraSeats
  const legacyGrandfatheredExtraOk = evaluateSeatQuotaPure({
    planCode: 'starter',
    currentUsers: 6,
    includedUsers: 3,
    maxUsers: null,
    purchasedExtraSeats: 4,
    extraUserMonthlyCents: 0,
  });
  assert.equal(legacyGrandfatheredExtraOk.allowed, true);
  assert.equal(legacyGrandfatheredExtraOk.effectiveSeatsAllowed, 7);

  // Explicit custom maxUsers override still enforces ceiling when specified
  const customCapped = evaluateSeatQuotaPure({
    planCode: 'custom',
    currentUsers: 50,
    includedUsers: 30,
    maxUsers: 50,
    purchasedExtraSeats: 20,
    extraUserMonthlyCents: 0,
  });
  assert.equal(customCapped.allowed, false);
  assert.equal(customCapped.canAddExtraSeat, false);
  assert.equal(customCapped.requiredPlan, 'custom');

  // 5. Resource quota math
  const candBlockedTrial = evaluateResourceQuotaPure({
    planCode: 'free',
    currentCount: 50,
    limit: 50,
    limitType: 'candidates',
    unitLabel: 'candidates',
  });
  assert.equal(candBlockedTrial.allowed, false);
  assert.equal(candBlockedTrial.requiredPlan, 'starter');

  const candAllowedGrowth = evaluateResourceQuotaPure({
    planCode: 'growth',
    currentCount: 29999,
    limit: 30000,
    limitType: 'candidates',
    unitLabel: 'candidates',
  });
  assert.equal(candAllowedGrowth.allowed, true);

  // 6. One-time AI credits never reset monthly & show trial upgrade CTA
  const oneTimeExhausted = evaluateCreditQuotaPure({
    planCreditsUsed: 100,
    totalCreditsUsedThisMonth: 0,
    planCreditsLimit: 100,
    purchasedCreditsBalance: 0,
    usingByoKey: false,
    aiEnabled: true,
    aiCreditsOneTime: true,
  });
  assert.equal(oneTimeExhausted.exceeded, true);
  assert.ok(oneTimeExhausted.reason?.includes('one-time'));
  assert.ok(oneTimeExhausted.reason?.includes('Starter ($178/mo)'));

  // 7. DB checkQuota omits `createdAt` month boundary when plan uses one-time AI credits
  const origSubFind = prisma.tenantSubscription.findUnique;
  const origSettingsFind = prisma.tenantSettings.findUnique;
  const origLogCount = prisma.aiUsageLog.count;
  const origUserCount = prisma.user.count;
  const origCandCount = prisma.candidate.count;

  const savedAiEnv = {
    AI_PROVIDER: process.env.AI_PROVIDER,
    OPENAI_API_KEY: process.env.OPENAI_API_KEY,
  };

  try {
    process.env.AI_PROVIDER = 'openai';
    process.env.OPENAI_API_KEY = 'sk-test-trial-onetime';
    const seenPlanCountFilters: Array<Record<string, any>> = [];

    (prisma.tenantSettings as any).findUnique = async () => null;
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'sub-trial',
      tenantId: 'tenant-trial',
      aiEnabled: true,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      trialStartedAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000),
      trialEndsAt: new Date(Date.now() + 12 * 24 * 60 * 60 * 1000),
      trialReadOnlyEndsAt: new Date(Date.now() + 27 * 24 * 60 * 60 * 1000),
      plan: DEFAULT_SAAS_PLANS[0],
    });
    (prisma.aiUsageLog as any).count = async ({ where }: any) => {
      if (where?.creditSource === 'plan') {
        seenPlanCountFilters.push(where);
        return 100;
      }
      return 0;
    };

    const quota = await aiUsageService.checkQuota('tenant-trial');
    assert.equal(quota.exceeded, true);
    assert.equal(seenPlanCountFilters.length, 1);
    assert.equal('createdAt' in seenPlanCountFilters[0], false);

    // Enforcement errors carry code, limitType, and upgrade target cleanly
    assert.equal(DEFAULT_SAAS_PLANS.find((p) => p.code === 'free')?.rateMaskingEnabled, true);
    const enforcement = new PlanEnforcementService();
    (prisma.user as any).count = async () => 2;
    (prisma.candidate as any).count = async () => 50;

    // Rate Access (mask/unmask toggle) is permitted on an active Free Trial
    await enforcement.assertFeatureEnabled('tenant-trial', 'rateMaskingEnabled');

    await assert.rejects(
      () => enforcement.assertFeatureEnabled('tenant-trial', 'bulkUploadEnabled'),
      (err: any) =>
        err instanceof PlanUpgradeError &&
        err.code === 'PLAN_FEATURE_LOCKED' &&
        err.limitType === 'bulk_upload' &&
        err.requiredPlan === 'starter' &&
        err.statusCode === 403
    );

    await assert.rejects(
      () => enforcement.assertSeatAvailable('tenant-trial', 1),
      (err: any) =>
        err instanceof PlanUpgradeError &&
        err.code === 'PLAN_LIMIT_REACHED' &&
        err.limitType === 'users' &&
        err.requiredPlan === 'starter'
    );

    await assert.rejects(
      () => enforcement.assertQuotaLimit('tenant-trial', 'candidates', 1),
      (err: any) =>
        err instanceof PlanUpgradeError &&
        err.code === 'PLAN_LIMIT_REACHED' &&
        err.limitType === 'candidates' &&
        err.current === 50 &&
        err.limit === 50
    );

    // Expired trial triggers TRIAL_EXPIRED read-only block
    (prisma.tenantSubscription as any).findUnique = async () => ({
      id: 'sub-expired',
      tenantId: 'tenant-expired',
      aiEnabled: true,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      trialStartedAt: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000),
      trialEndsAt: new Date(Date.now() - 6 * 24 * 60 * 60 * 1000),
      trialReadOnlyEndsAt: new Date(Date.now() + 9 * 24 * 60 * 60 * 1000),
      plan: DEFAULT_SAAS_PLANS[0],
    });
    await assert.rejects(
      () => enforcement.assertWorkspaceWriteAllowed('tenant-expired'),
      (err: any) =>
        err instanceof PlanUpgradeError &&
        err.code === 'TRIAL_EXPIRED' &&
        err.limitType === 'workspace_read_only'
    );

    // 8. Serialize error + trialReadOnlyWriteGuard allows GET & /billing/* while blocking POST mutations
    const serialized = serializePlanUpgradeError(
      new PlanUpgradeError({
        code: 'PLAN_LIMIT_REACHED',
        statusCode: 403,
        limitType: 'candidates',
        current: 50,
        limit: 50,
        requiredPlan: 'starter',
        message: 'Limit reached',
      })
    );
    assert.equal(serialized?.upgradeUrl, '/billing');
    assert.equal(serialized?.requiredPlan, 'starter');

    let nextCalledOnGet = false;
    await trialReadOnlyWriteGuard(
      { method: 'GET', path: '/candidates', user: { tenantId: 'tenant-expired' } } as any,
      {} as any,
      () => {
        nextCalledOnGet = true;
      }
    );
    assert.equal(nextCalledOnGet, true);

    let nextCalledOnBilling = false;
    await trialReadOnlyWriteGuard(
      { method: 'POST', path: '/billing/checkout', user: { tenantId: 'tenant-expired' } } as any,
      {} as any,
      () => {
        nextCalledOnBilling = true;
      }
    );
    assert.equal(nextCalledOnBilling, true);

    let blockedStatus = 0;
    let blockedBody: any = null;
    await trialReadOnlyWriteGuard(
      { method: 'POST', path: '/candidates', user: { tenantId: 'tenant-expired' } } as any,
      {
        status(code: number) {
          blockedStatus = code;
          return this;
        },
        json(payload: any) {
          blockedBody = payload;
          return this;
        },
      } as any,
      () => {
        throw new Error('Should not invoke next() on expired trial POST');
      }
    );
    assert.equal(blockedStatus, 403);
    assert.equal(blockedBody?.code, 'TRIAL_EXPIRED');

    // Paused / on-hold Dodo subscription blocks mutations with SUBSCRIPTION_SUSPENDED while keeping reads & /billing/* open
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) => ({
      tenantId: where?.tenantId || 'tenant-paused',
      billingStatus: where?.tenantId === 'tenant-onhold' ? 'on_hold' : 'paused',
      billingSubscriptionId: 'sub_dodo_suspended',
      plan: DEFAULT_SAAS_PLANS[1],
    });
    await assert.rejects(
      () => enforcement.assertWorkspaceWriteAllowed('tenant-paused'),
      (err: any) =>
        err instanceof PlanUpgradeError &&
        err.code === 'SUBSCRIPTION_SUSPENDED' &&
        err.limitType === 'subscription_paused'
    );
    await assert.rejects(
      () => enforcement.assertWorkspaceWriteAllowed('tenant-onhold'),
      (err: any) =>
        err instanceof PlanUpgradeError &&
        err.code === 'SUBSCRIPTION_SUSPENDED' &&
        err.limitType === 'subscription_on_hold'
    );
    // Restore expired-trial subscription mock for subsequent checks
    (prisma.tenantSubscription as any).findUnique = async ({ where }: any) => ({
      tenantId: where?.tenantId || 'tenant-expired',
      trialStartedAt: new Date(Date.now() - 18 * 24 * 60 * 60 * 1000),
      trialEndsAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
      trialReadOnlyEndsAt: new Date(Date.now() + 11 * 24 * 60 * 60 * 1000),
      purchasedExtraSeats: 0,
      billingStatus: 'trialing',
      plan: DEFAULT_SAAS_PLANS[0],
    });

    // 9. TrialLifecycleService transitions expired trials -> read_only & tracks warning stages cleanly
    const origSubFindMany = prisma.tenantSubscription.findMany;
    const origSubUpdate = prisma.tenantSubscription.update;
    const origUserFindFirst = prisma.user.findFirst;
    const updatedStages: Array<{ id: string; data: Record<string, any> }> = [];
    try {
      const nowMs = Date.now();
      (prisma.tenantSubscription as any).findMany = async () => [
        {
          id: 'sub-exp-1',
          tenantId: 'tenant-exp-stage2',
          billingStatus: 'trialing',
          billingSubscriptionId: null,
          trialStartedAt: new Date(nowMs - 16 * 24 * 60 * 60 * 1000),
          trialEndsAt: new Date(nowMs - 2 * 24 * 60 * 60 * 1000),
          trialReadOnlyEndsAt: new Date(nowMs + 13 * 24 * 60 * 60 * 1000),
          trialWarningStage: 1,
          companyDomain: 'expiredco.com',
          createdAt: new Date(nowMs - 16 * 24 * 60 * 60 * 1000),
          plan: DEFAULT_SAAS_PLANS[0],
        },
      ];
      (prisma.user as any).findFirst = async () => null;
      (prisma.tenantSubscription as any).update = async ({ where, data }: any) => {
        updatedStages.push({ id: where.id, data });
        return { id: where.id, ...data };
      };

      const lifecycleSvc = new TrialLifecycleService();
      const sweep = await lifecycleSvc.runSweep({ allowPurge: false });
      assert.equal(sweep.scanned, 1);
      assert.equal(sweep.movedToReadOnlyStage2, 1);
      assert.equal(updatedStages[0].data.billingStatus, 'read_only');
      assert.equal(updatedStages[0].data.trialWarningStage, 2);

      // 10. Automatic reminder email retries cleanly when SMTP fails instead of silently advancing stage
      const origSendMail = smtpService.sendMail;
      try {
        updatedStages.length = 0;
        (prisma.user as any).findFirst = async () => ({
          email: 'owner@trialco.com',
          fullName: 'Trial Owner',
        });
        (prisma.tenantSubscription as any).findMany = async () => [
          {
            id: 'sub-warn-1',
            tenantId: 'tenant-warn-stage1',
            billingStatus: 'trialing',
            billingSubscriptionId: null,
            trialStartedAt: new Date(nowMs - 12 * 24 * 60 * 60 * 1000),
            trialEndsAt: new Date(nowMs + 2 * 24 * 60 * 60 * 1000),
            trialReadOnlyEndsAt: new Date(nowMs + 17 * 24 * 60 * 60 * 1000),
            trialWarningStage: 0,
            companyDomain: 'trialco.com',
            createdAt: new Date(nowMs - 12 * 24 * 60 * 60 * 1000),
            plan: DEFAULT_SAAS_PLANS[0],
          },
        ];

        (smtpService as any).sendMail = async () => ({
          success: false,
          configured: false,
          code: 'SMTP_NOT_CONFIGURED',
          error: 'No SMTP',
        });
        const failedMailSweep = await lifecycleSvc.runSweep({ allowPurge: true });
        assert.equal(failedMailSweep.reminderStage1Sent, 0);
        assert.equal(updatedStages.length, 0);

        let sentTo = '';
        (smtpService as any).sendMail = async (opts: any) => {
          sentTo = opts.to;
          return { success: true, messageId: 'msg-1' };
        };
        const sentSweep = await lifecycleSvc.runSweep({ allowPurge: true });
        assert.equal(sentTo, 'owner@trialco.com');
        assert.equal(sentSweep.reminderStage1Sent, 1);
        assert.equal(updatedStages[0].data.trialWarningStage, 1);
      } finally {
        (smtpService as any).sendMail = origSendMail;
      }
    } finally {
      prisma.tenantSubscription.findMany = origSubFindMany;
      prisma.tenantSubscription.update = origSubUpdate;
      prisma.user.findFirst = origUserFindFirst;
    }
  } finally {
    prisma.tenantSubscription.findUnique = origSubFind;
    prisma.tenantSettings.findUnique = origSettingsFind;
    prisma.aiUsageLog.count = origLogCount;
    prisma.user.count = origUserCount;
    prisma.candidate.count = origCandCount;
    for (const [k, v] of Object.entries(savedAiEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }

  // Error sanitization & controller response guards against leaking JS/Prisma internals
  const rawTypeError = new TypeError("Cannot read properties of undefined (reading 'findUnique')");
  assert.equal(
    sanitizeThrownError(rawTypeError, 'Unable to update team member settings.', false),
    'Unable to update team member settings.'
  );

  let capturedStatus = 0;
  let capturedBody: any = null;
  const mockRes = {
    status(code: number) {
      capturedStatus = code;
      return this;
    },
    json(payload: any) {
      capturedBody = payload;
      return this;
    },
  };
  sendControllerError(mockRes as any, rawTypeError, 500, 'Unable to update team member settings.');
  assert.equal(capturedStatus, 500);
  assert.equal(capturedBody?.message, 'Unable to update team member settings.');

  const upgradeErr = new PlanUpgradeError({
    code: 'PLAN_FEATURE_LOCKED',
    limitType: 'bulk_upload',
    requiredPlan: 'starter',
    message: 'Bulk Resume Upload is not available on 14-Day Starter Trial. Upgrade to Starter ($178/mo) to unlock this feature.',
  });
  sendControllerError(mockRes as any, upgradeErr, 400, 'Fallback message');
  assert.equal(capturedStatus, 403);
  assert.equal(capturedBody?.code, 'PLAN_FEATURE_LOCKED');
  assert.equal(
    capturedBody?.message,
    'Bulk Resume Upload is not available on 14-Day Starter Trial. Upgrade to Starter ($178/mo) to unlock this feature.'
  );

  console.log('✅ SaaS Plan Limits, One-Time Trial Credits & Seat Policy Tests: PASSED');
};
