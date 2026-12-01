import { prisma } from '../../config/prisma.config';
import { smtpService } from '../smtp.service';
import { escapeHtml } from '../../utils/cryptoSecret';
import { evaluateTrialLifecyclePure } from './planLimits';

export interface TrialLifecycleSweepSummary {
  scanned: number;
  reminderStage1Sent: number;
  movedToReadOnlyStage2: number;
  finalWarningStage3Sent: number;
  purgedWorkspaces: number;
  purgedTenantIds: string[];
}

function buildTrialEmailTemplate(params: {
  title: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
}): { html: string; text: string } {
  const safeTitle = escapeHtml(params.title);
  const safeBody = escapeHtml(params.body);
  const safeLabel = escapeHtml(params.ctaLabel);
  const safeUrl = escapeHtml(params.ctaUrl);

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 560px; margin: 0 auto; padding: 24px;">
      <h2 style="margin: 0 0 12px 0; font-size: 18px; color: #0f172a;">${safeTitle}</h2>
      <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; color: #334155;">${safeBody}</p>
      <a href="${safeUrl}" style="display: inline-block; padding: 10px 18px; background: #2563eb; color: #ffffff; text-decoration: none; border-radius: 8px; font-weight: 600; font-size: 13px;">${safeLabel}</a>
      <p style="margin: 24px 0 0 0; font-size: 12px; color: #64748b;">SquadPipe Billing &amp; Workspace Lifecycle</p>
    </div>
  `.trim();

  const text = `${params.title}\n\n${params.body}\n\n${params.ctaLabel}: ${params.ctaUrl}`;
  return { html, text };
}

/**
 * Permanently deletes an expired, unsubscribed trial workspace once both its 14-day trial
 * and 15-day read-only grace period (plus warning email notice) have elapsed.
 */
export async function purgeExpiredTrialTenantData(tenantId: string): Promise<void> {
  if (!tenantId || tenantId === 'squadpipe-agency') {
    throw new Error('Refusing to purge protected default workspace.');
  }

  await prisma.$transaction(async (tx) => {
    await tx.submission.deleteMany({ where: { tenantId } });
    await tx.placement.deleteMany({ where: { tenantId } });
    await tx.slaTask.deleteMany({ where: { tenantId } });
    await tx.automationAuditLog.deleteMany({ where: { rule: { tenantId } } });
    await tx.automationRule.deleteMany({ where: { tenantId } });
    await tx.candidateChunk.deleteMany({ where: { tenantId } });
    await tx.aiCreditPurchase.deleteMany({ where: { tenantId } });
    await tx.aiUsageLog.deleteMany({ where: { tenantId } });
    await tx.candidate.deleteMany({ where: { tenantId } });
    await tx.requirement.deleteMany({ where: { tenantId } });
    await tx.clientContact.deleteMany({ where: { client: { tenantId } } });
    await tx.client.deleteMany({ where: { tenantId } });
    await tx.vendorContact.deleteMany({ where: { vendor: { tenantId } } });
    await tx.vendor.deleteMany({ where: { tenantId } });
    await tx.customFieldDefinition.deleteMany({ where: { tenantId } });
    await tx.masterTaxonomy.deleteMany({ where: { tenantId } });
    await tx.emailLog.deleteMany({ where: { tenantId } });
    await tx.securityAuditLog.deleteMany({ where: { tenantId } });
    await tx.erasureOutbox.deleteMany({ where: { tenantId } });
    await tx.tenantSettings.deleteMany({ where: { tenantId } });
    await tx.tenantSubscription.deleteMany({ where: { tenantId } });
    await tx.user.deleteMany({ where: { tenantId } });
  });
}

async function sendTrialNoticeEmail(params: {
  tenantId: string;
  to: string;
  recipientName?: string | null;
  title: string;
  body: string;
  ctaLabel: string;
  ctaUrl: string;
}): Promise<boolean> {
  const tpl = buildTrialEmailTemplate({
    title: params.title,
    body: params.body,
    ctaLabel: params.ctaLabel,
    ctaUrl: params.ctaUrl,
  });

  try {
    const res = await smtpService.sendMail({
      to: params.to,
      recipientName: params.recipientName || undefined,
      subject: tpl.text.split('\n')[0],
      html: tpl.html,
      text: tpl.text,
      tenantId: params.tenantId,
      noReply: true,
    });
    return Boolean(res?.success);
  } catch {
    return false;
  }
}

/**
 * Evaluates all unsubscribed 14-day trials, sends lifecycle notices, transitions expired trials
 * into read-only status, and optionally purges past-grace workspaces after notice.
 */
export class TrialLifecycleService {
  async runSweep(options?: {
    now?: Date;
    allowPurge?: boolean;
    frontendUrl?: string;
  }): Promise<TrialLifecycleSweepSummary> {
    const now = options?.now || new Date();
    const allowPurge =
      options?.allowPurge !== undefined
        ? Boolean(options.allowPurge)
        : process.env.TRIAL_AUTO_PURGE !== 'false';
    const baseFrontend = (options?.frontendUrl || process.env.FRONTEND_URL || 'https://app.squadpipe.com').replace(/\/+$/, '');
    const upgradeUrl = `${baseFrontend}/billing`;

    const trialSubs = await prisma.tenantSubscription.findMany({
      where: {
        plan: { code: 'free' },
        billingSubscriptionId: null,
        trialStartedAt: { not: null },
      },
      include: { plan: true },
    });

    const summary: TrialLifecycleSweepSummary = {
      scanned: trialSubs.length,
      reminderStage1Sent: 0,
      movedToReadOnlyStage2: 0,
      finalWarningStage3Sent: 0,
      purgedWorkspaces: 0,
      purgedTenantIds: [],
    };

    for (const sub of trialSubs) {
      if (sub.tenantId === 'squadpipe-agency') continue;

      const lifecycle = evaluateTrialLifecyclePure(
        {
          planCode: sub.plan.code,
          billingStatus: sub.billingStatus,
          billingSubscriptionId: sub.billingSubscriptionId,
          trialStartedAt: sub.trialStartedAt,
          trialEndsAt: sub.trialEndsAt,
          trialReadOnlyEndsAt: sub.trialReadOnlyEndsAt,
          companyDomain: sub.companyDomain,
          createdAt: sub.createdAt,
        },
        now
      );

      const adminUser = await prisma.user.findFirst({
        where: { tenantId: sub.tenantId, role: 'ADMINISTRATOR' },
        orderBy: { createdAt: 'asc' },
        select: { email: true, fullName: true },
      });

      if (
        lifecycle.status === 'trial_active' &&
        lifecycle.daysRemaining !== null &&
        lifecycle.daysRemaining <= 3 &&
        sub.trialWarningStage < 1
      ) {
        const emailDelivered = adminUser?.email
          ? await sendTrialNoticeEmail({
              tenantId: sub.tenantId,
              to: adminUser.email,
              recipientName: adminUser.fullName,
              title: `Your SquadPipe trial ends in ${lifecycle.daysRemaining} day(s)`,
              body: 'Your 14-Day Starter Trial is ending soon. Upgrade to Starter ($199/mo) or Growth ($399/mo) to keep editing candidates, posting jobs, and running SquadAI.',
              ctaLabel: 'Upgrade Workspace',
              ctaUrl: upgradeUrl,
            })
          : true;

        if (emailDelivered) {
          await prisma.tenantSubscription.update({
            where: { id: sub.id },
            data: { trialWarningStage: 1 },
          });
          if (adminUser?.email) summary.reminderStage1Sent++;
        }
        continue;
      }

      if (lifecycle.status === 'trial_read_only' && sub.trialWarningStage < 2) {
        const emailDelivered = adminUser?.email
          ? await sendTrialNoticeEmail({
              tenantId: sub.tenantId,
              to: adminUser.email,
              recipientName: adminUser.fullName,
              title: 'Your SquadPipe trial ended — workspace is now read-only for 15 days',
              body: 'Your 14-day Starter Trial has expired. Your existing records remain viewable for 15 days in read-only mode before scheduled deletion. Upgrade to Starter ($199/mo) anytime to restore full access.',
              ctaLabel: 'Restore Full Access',
              ctaUrl: upgradeUrl,
            })
          : true;

        await prisma.tenantSubscription.update({
          where: { id: sub.id },
          data: {
            billingStatus: 'read_only',
            ...(emailDelivered ? { trialWarningStage: 2 } : {}),
          },
        });
        summary.movedToReadOnlyStage2++;
        continue;
      }

      if (
        lifecycle.status === 'trial_read_only' &&
        lifecycle.readOnlyDaysRemaining !== null &&
        lifecycle.readOnlyDaysRemaining <= 3 &&
        sub.trialWarningStage < 3
      ) {
        const emailDelivered = adminUser?.email
          ? await sendTrialNoticeEmail({
              tenantId: sub.tenantId,
              to: adminUser.email,
              recipientName: adminUser.fullName,
              title: `Final notice: ${lifecycle.readOnlyDaysRemaining} day(s) before trial data cleanup`,
              body: 'Your workspace grace period ends soon. Unsubscribed trial workspaces and uploaded resumes will be permanently removed after notice. Subscribe to Starter ($199/mo) now to retain all data.',
              ctaLabel: 'Subscribe to Keep Data',
              ctaUrl: upgradeUrl,
            })
          : false;

        if (emailDelivered) {
          await prisma.tenantSubscription.update({
            where: { id: sub.id },
            data: { billingStatus: 'read_only', trialWarningStage: 3 },
          });
          summary.finalWarningStage3Sent++;
        } else if (sub.billingStatus !== 'read_only') {
          await prisma.tenantSubscription.update({
            where: { id: sub.id },
            data: { billingStatus: 'read_only' },
          });
        }
        continue;
      }

      if (
        allowPurge &&
        lifecycle.status === 'trial_deletion_due' &&
        sub.trialWarningStage >= 3
      ) {
        await purgeExpiredTrialTenantData(sub.tenantId);
        summary.purgedWorkspaces++;
        summary.purgedTenantIds.push(sub.tenantId);
      }
    }

    return summary;
  }
}

export const trialLifecycleService = new TrialLifecycleService();
