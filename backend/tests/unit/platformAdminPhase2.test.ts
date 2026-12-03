import assert from 'node:assert/strict';
import { prisma } from '../../src/config/prisma.config';
import { aiUsageService, DEFAULT_SAAS_PLANS } from '../../src/services/ai/aiUsage.service';
import { complianceService } from '../../src/services/compliance.service';
import { paymentGatewayService } from '../../src/services/billing/paymentGateway.service';
import { planEnforcementService } from '../../src/services/billing/planLimits';
import {
  buildPlatformTenantDirectoryRowPure,
  computePlatformOverviewStatsPure,
  filterPlatformTenantsPure,
  platformAdminService,
} from '../../src/platform-admin/platformAdmin.service';
import {
  normalizePlatformTenantId,
  platformAdminController,
} from '../../src/platform-admin/platformAdmin.controller';
import { platformAdminAuthService } from '../../src/platform-admin/platformAdminAuth.service';

export const runPlatformAdminPhase2Tests = async () => {
  console.log('--- Running Platform Admin Phase 2 API, Service & Controller Tests ---');

  const now = new Date('2026-12-03T12:00:00.000Z');
  const twoDaysFromNow = new Date(now.getTime() + 2 * 24 * 60 * 60 * 1000);
  const twentyDaysFromNow = new Date(now.getTime() + 20 * 24 * 60 * 60 * 1000);

  // 1. Directory row builder, search/filtering & overview KPIs
  const dodoRow = buildPlatformTenantDirectoryRowPure({
    tenantId: 't_dodo_1',
    subscription: {
      aiEnabled: true,
      purchasedCreditsBalance: 1000,
      purchasedCreditsTotal: 1000,
      purchasedExtraSeats: 1,
      billingProvider: 'dodopayments',
      billingEnvironment: 'production',
      billingCustomerId: 'cus_dodo_1',
      billingSubscriptionId: 'sub_dodo_1',
      billingStatus: 'active',
      billingInterval: 'monthly',
      billingCurrentPeriodEnd: twentyDaysFromNow,
      plan: DEFAULT_SAAS_PLANS[1],
    },
    userAgg: {
      tenantId: 't_dodo_1',
      agencyName: 'Alpha Tech Recruiting',
      ownerEmail: 'ceo@alphatech.com',
      hasAdminOwner: true,
      userCount: 4,
      activeUserCount: 4,
      lastActiveAt: now,
      earliestCreatedAt: now,
    },
    now,
  });
  assert.equal(dodoRow.modeCategory, 'gateway_active');
  assert.equal(dodoRow.billingOwnership.mode, 'gateway_managed');
  assert.equal(dodoRow.effectiveSeatsAllowed, 6); // 5 included + 1 extra seat

  const customRow = buildPlatformTenantDirectoryRowPure({
    tenantId: 't_custom_1',
    subscription: {
      aiEnabled: true,
      customPlanName: 'India Enterprise NEFT',
      customMaxUsers: 40,
      customMonthlyCredits: 25000,
      customInvoiceReference: 'INV-2026-88',
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingProvider: 'manual',
      billingStatus: 'active',
      billingInterval: 'annual',
      billingCurrentPeriodEnd: twoDaysFromNow,
      plan: DEFAULT_SAAS_PLANS[4],
    },
    userAgg: {
      tenantId: 't_custom_1',
      agencyName: 'Bharat Staffing Solutions',
      ownerEmail: 'ops@bharatstaff.in',
      hasAdminOwner: true,
      userCount: 22,
      activeUserCount: 20,
      lastActiveAt: now,
      earliestCreatedAt: now,
    },
    now,
  });
  assert.equal(customRow.modeCategory, 'custom_active');
  assert.equal(customRow.billingOwnership.mode, 'custom_or_trial');
  assert.equal(customRow.effectiveSeatsAllowed, 40);

  const trialSoonRow = buildPlatformTenantDirectoryRowPure({
    tenantId: 't_trial_1',
    subscription: {
      aiEnabled: true,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingProvider: 'none',
      billingStatus: 'trialing',
      trialStartedAt: new Date(now.getTime() - 12 * 24 * 60 * 60 * 1000),
      trialEndsAt: twoDaysFromNow,
      trialReadOnlyEndsAt: twentyDaysFromNow,
      plan: DEFAULT_SAAS_PLANS[0],
    },
    userAgg: {
      tenantId: 't_trial_1',
      agencyName: 'Delta Talent Hub',
      ownerEmail: 'founder@deltahub.io',
      hasAdminOwner: true,
      userCount: 2,
      activeUserCount: 2,
      lastActiveAt: null,
      earliestCreatedAt: now,
    },
    now,
  });
  assert.equal(trialSoonRow.modeCategory, 'trial_active');

  const pausedRow = buildPlatformTenantDirectoryRowPure({
    tenantId: 't_paused_1',
    subscription: {
      aiEnabled: false,
      purchasedCreditsBalance: 0,
      purchasedCreditsTotal: 0,
      billingProvider: 'manual',
      billingStatus: 'paused',
      plan: DEFAULT_SAAS_PLANS[4],
    },
    userAgg: null,
    settingsAgencyName: 'Paused Agency',
    now,
  });
  assert.equal(pausedRow.modeCategory, 'paused');
  assert.equal(pausedRow.agencyName, 'Paused Agency');

  const allRows = [dodoRow, customRow, trialSoonRow, pausedRow];
  const overviewStats = computePlatformOverviewStatsPure(allRows, now);
  assert.equal(overviewStats.totalWorkspaces, 4);
  assert.equal(overviewStats.gatewayActive, 1);
  assert.equal(overviewStats.customActive, 1);
  assert.equal(overviewStats.trialsActive, 1);
  assert.equal(overviewStats.trialsExpiringSoon, 1);
  assert.equal(overviewStats.attentionNeeded, 1); // pausedRow

  assert.equal(filterPlatformTenantsPure(allRows, { search: 'INV-2026-88' }).length, 1);
  assert.equal(filterPlatformTenantsPure(allRows, { search: 'sub_dodo_1' }).length, 1);
  assert.equal(filterPlatformTenantsPure(allRows, { mode: 'gateway' }).length, 1);
  assert.equal(filterPlatformTenantsPure(allRows, { mode: 'custom' }).length, 2); // customRow + pausedRow (manual custom)
  assert.equal(filterPlatformTenantsPure(allRows, { mode: 'paused' }).length, 1);
  assert.equal(filterPlatformTenantsPure(allRows, { mode: 'expiring_soon', now }).length, 2);

  // 2. Service mutations, 404, 409 lock, trial extend, AI toggle & gateway sync
  const origSubFindUnique = prisma.tenantSubscription.findUnique;
  const origSubUpdate = prisma.tenantSubscription.update;
  const origPlanFindUnique = prisma.subscriptionPlan.findUnique;
  const origUserCount = prisma.user.count;
  const origSettingsFindUnique = prisma.tenantSettings.findUnique;
  const origSaveEntitlement = aiUsageService.savePlatformAiEntitlement;
  const origEnsureSeeded = aiUsageService.ensureDefaultPlansSeeded;
  const origAttachFree = aiUsageService.attachDefaultFreePlan;
  const origAudit = complianceService.recordSecurityAuditEvent;
  const origSyncSub = paymentGatewayService.syncSubscriptionStatusForTenant;
  const origSyncTxn = paymentGatewayService.syncTransactionForTenant;
  const origGetDetail = platformAdminService.getTenantDetail;

  const capturedAudit: any[] = [];
  const capturedEntitlementSaves: any[] = [];
  const capturedSyncCalls: string[] = [];

  try {
    (complianceService as any).recordSecurityAuditEvent = async (ev: any) => {
      capturedAudit.push(ev);
    };
    (aiUsageService as any).ensureDefaultPlansSeeded = async () => {};
    (aiUsageService as any).attachDefaultFreePlan = async () => {};
    (prisma.subscriptionPlan as any).findUnique = async ({ where }: any) =>
      DEFAULT_SAAS_PLANS.find((p) => p.code === where.code) || null;

    // Non-existent tenant -> 404
    (prisma.tenantSubscription as any).findUnique = async () => null;
    (prisma.user as any).count = async () => 0;
    (prisma.tenantSettings as any).findUnique = async () => null;

    await assert.rejects(
      () => platformAdminService.getTenantDetail('missing_tenant'),
      (err: any) => err.statusCode === 404
    );

    // Gateway-managed tenant -> 409 on custom-billing & trial-extend, allowed on ai-toggle & sync-gateway
    const gatewaySub = {
      id: 'sub_row_dodo',
      tenantId: 't_dodo_1',
      planId: 'plan_starter',
      plan: DEFAULT_SAAS_PLANS[1],
      billingProvider: 'dodopayments',
      billingSubscriptionId: 'sub_dodo_1',
      billingStatus: 'active',
      aiEnabled: true,
    };
    (prisma.tenantSubscription as any).findUnique = async () => gatewaySub;
    (prisma.user as any).count = async () => 2;
    (platformAdminService as any).getTenantDetail = async (id: string) => ({ tenantId: id });
    (aiUsageService as any).savePlatformAiEntitlement = async (tid: string, payload: any) => {
      capturedEntitlementSaves.push({ tid, payload });
      return {};
    };
    (paymentGatewayService as any).syncSubscriptionStatusForTenant = async (tid: string) => {
      capturedSyncCalls.push(`sub:${tid}`);
      return { synced: true, billingStatus: 'active', cancelAtPeriodEnd: false };
    };
    (paymentGatewayService as any).syncTransactionForTenant = async (tid: string, txn: string) => {
      capturedSyncCalls.push(`txn:${tid}:${txn}`);
      return { synced: true, status: 'succeeded' };
    };

    // Short/missing audit reason fails cleanly
    await assert.rejects(
      () =>
        platformAdminService.updateCustomBilling(
          't_dodo_1',
          { planCode: 'custom', reason: 'no' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 400
    );

    // Gateway-managed blocks custom-billing and trial-extend
    await assert.rejects(
      () =>
        platformAdminService.updateCustomBilling(
          't_dodo_1',
          { planCode: 'custom', reason: 'Try override' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 409 && err.code === 'GATEWAY_BILLING_LOCKED'
    );
    await assert.rejects(
      () =>
        platformAdminService.extendTrial(
          't_dodo_1',
          { extendDays: 14, reason: 'Extend gateway tenant' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 409 && err.code === 'GATEWAY_BILLING_LOCKED'
    );

    // AI kill-switch allowed on gateway tenant
    await platformAdminService.toggleAiKillSwitch(
      't_dodo_1',
      { aiEnabled: false, reason: 'Urgent spam containment' },
      { actorEmail: 'founder@squadpipe.com' }
    );
    assert.equal(capturedEntitlementSaves.length, 1);
    assert.equal(capturedEntitlementSaves[0].payload.aiEnabled, false);
    assert.equal(capturedEntitlementSaves[0].payload.auditContext.action, 'PLATFORM_ADMIN_AI_TOGGLED');

    // Sync gateway works for subscription and transaction
    await platformAdminService.syncTenantGateway(
      't_dodo_1',
      { reason: 'Customer reported delayed webhook' },
      { actorEmail: 'founder@squadpipe.com' }
    );
    await platformAdminService.syncTenantGateway(
      't_dodo_1',
      { transactionId: 'pay_123', reason: 'Sync topup payment' },
      { actorEmail: 'founder@squadpipe.com' }
    );
    assert.deepEqual(capturedSyncCalls, ['sub:t_dodo_1', 'txn:t_dodo_1:pay_123']);
    assert.equal(capturedAudit.filter((e) => e.action === 'PLATFORM_ADMIN_GATEWAY_SYNCED').length, 2);

    // Custom / Trial tenant supports pause, reactivate, end_custom & trial-extend
    const manualSub = {
      id: 'sub_row_custom',
      tenantId: 't_custom_1',
      planId: 'plan_custom',
      plan: DEFAULT_SAAS_PLANS[4],
      customPlanName: 'India Custom',
      billingProvider: 'manual',
      billingStatus: 'active',
    };
    (prisma.tenantSubscription as any).findUnique = async () => manualSub;
    (prisma.tenantSubscription as any).update = async (args: any) => ({
      ...manualSub,
      ...args.data,
    });

    await assert.rejects(
      () =>
        platformAdminService.updateCustomBilling(
          't_custom_1',
          { billingStatus: 'bogus_state', reason: 'Invalid state check' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 400
    );

    await platformAdminService.updateCustomBilling(
      't_custom_1',
      { lifecycleAction: 'pause', reason: 'Unpaid invoice' },
      { actorEmail: 'founder@squadpipe.com' }
    );
    await platformAdminService.updateCustomBilling(
      't_custom_1',
      { lifecycleAction: 'end_custom', endMode: 'free_expired', reason: 'Contract ended' },
      { actorEmail: 'founder@squadpipe.com' }
    );

    // Extending trial on active custom deal without resetToTrial rejects cleanly
    await assert.rejects(
      () =>
        platformAdminService.extendTrial(
          't_custom_1',
          { extendDays: 7, reason: 'Extend check' },
          { actorEmail: 'founder@squadpipe.com' }
        ),
      (err: any) => err.statusCode === 400
    );

    // With resetToTrial: true, moves custom deal back to free trial cleanly
    await platformAdminService.extendTrial(
      't_custom_1',
      { extendDays: 10, graceDays: 15, resetToTrial: true, reason: 'Restart trial period' },
      { actorEmail: 'founder@squadpipe.com' }
    );
    assert.equal(capturedAudit.some((e) => e.action === 'PLATFORM_ADMIN_TRIAL_EXTENDED'), true);
  } finally {
    (prisma.tenantSubscription as any).findUnique = origSubFindUnique;
    (prisma.tenantSubscription as any).update = origSubUpdate;
    (prisma.subscriptionPlan as any).findUnique = origPlanFindUnique;
    (prisma.user as any).count = origUserCount;
    (prisma.tenantSettings as any).findUnique = origSettingsFindUnique;
    (aiUsageService as any).savePlatformAiEntitlement = origSaveEntitlement;
    (aiUsageService as any).ensureDefaultPlansSeeded = origEnsureSeeded;
    (aiUsageService as any).attachDefaultFreePlan = origAttachFree;
    (complianceService as any).recordSecurityAuditEvent = origAudit;
    (paymentGatewayService as any).syncSubscriptionStatusForTenant = origSyncSub;
    (paymentGatewayService as any).syncTransactionForTenant = origSyncTxn;
    (platformAdminService as any).getTenantDetail = origGetDetail;
  }

  // 3. Controller input checks & cookie issuance
  assert.equal(normalizePlatformTenantId('../evil'), null);
  assert.equal(normalizePlatformTenantId('tenant_abc-1.2'), 'tenant_abc-1.2');

  const prevNodeEnv = process.env.NODE_ENV;
  const prevAdminEmails = process.env.PLATFORM_ADMIN_EMAILS;
  const prevJwtSecret = process.env.JWT_ACCESS_SECRET;
  const origAuditCtrl = complianceService.recordSecurityAuditEvent;

  try {
    process.env.NODE_ENV = 'development';
    process.env.PLATFORM_ADMIN_EMAILS = 'founder@squadpipe.com';
    process.env.JWT_ACCESS_SECRET = 'dev_ctrl_test_secret_1234567890_abcdef';
    (complianceService as any).recordSecurityAuditEvent = async () => {};

    let statusSet = 200;
    let bodySet: any = null;
    const cookiesSet: Array<{ name: string; options: any }> = [];

    const mockRes: any = {
      status(code: number) {
        statusSet = code;
        return this;
      },
      json(payload: any) {
        bodySet = payload;
        return this;
      },
      cookie(name: string, _val: string, options: any) {
        cookiesSet.push({ name, options });
        return this;
      },
      setHeader() {},
    };

    await platformAdminController.getTenant({ params: { tenantId: '../bad' } } as any, mockRes);
    assert.equal(statusSet, 400);

    await platformAdminController.devLogin(
      { body: { email: 'founder@squadpipe.com' }, headers: {}, ip: '127.0.0.1' } as any,
      mockRes
    );
    assert.equal(bodySet.success, true);
    assert.equal(bodySet.data.principal.email, 'founder@squadpipe.com');
    assert.equal(cookiesSet.some((c) => c.name === 'sp_platform_admin' && c.options.httpOnly), true);
  } finally {
    platformAdminAuthService.resetChallengesForTest();
    (complianceService as any).recordSecurityAuditEvent = origAuditCtrl;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevAdminEmails === undefined) delete process.env.PLATFORM_ADMIN_EMAILS;
    else process.env.PLATFORM_ADMIN_EMAILS = prevAdminEmails;
    if (prevJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
    else process.env.JWT_ACCESS_SECRET = prevJwtSecret;
  }

  // Silence unused import lint if planEnforcementService isn't mocked directly here
  assert.ok(planEnforcementService);
  console.log('✅ Platform Admin Phase 2 tests passed.');
};
