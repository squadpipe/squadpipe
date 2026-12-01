import { prisma } from '../config/prisma.config';
import { runSlaRadarJob } from './slaRadar.job';
import { runComplianceWatchJob } from './complianceWatch.job';
import { candidateIndexingService } from '../services/vector/candidateIndexing.service';
import { complianceService } from '../services/compliance.service';
import { paymentGatewayService } from '../services/billing/paymentGateway.service';
import { trialLifecycleService } from '../services/billing/trialLifecycle.service';

const CRON_ADVISORY_LOCK_KEY = 948201;
const TRIAL_SWEEP_LOCK_KEY = 948202;
const TRIAL_SWEEP_INTERVAL_MS = 30 * 60 * 1000;
let schedulerInterval: NodeJS.Timeout | null = null;
let jobInProgress = false;
let lastTrialSweepAt = 0;

async function executeScheduledJobsWithLock() {
  if (jobInProgress) return;
  jobInProgress = true;
  try {
    await prisma.$transaction(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_xact_lock(${CRON_ADVISORY_LOCK_KEY}) AS locked
        `;
        if (!rows?.[0]?.locked) {
          return;
        }
        await runSlaRadarJob();
        await runComplianceWatchJob();

        // Enforce 30-day retention on automation audit logs
        const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        await tx.automationAuditLog.deleteMany({
          where: { createdAt: { lt: thirtyDaysAgo } },
        });
      },
      { maxWait: 5000, timeout: 120000 }
    );

    // Enforce 365-day retention on SecurityAuditLog (logs only) and retry user-initiated ErasureOutbox tasks.
    // Candidate profiles are never auto-deleted by background cron; erasure occurs only on explicit user/admin action.
    try {
      await complianceService.purgeExpiredSecurityAuditLogs();
      await complianceService.processPendingErasureOutbox(25);
    } catch (err: any) {
      console.warn('[Scheduler] Privacy & log retention maintenance warning:', err?.message || err);
    }

    // Apply any end-of-cycle scheduled plan or seat downgrades that are now due
    try {
      await paymentGatewayService.processDueScheduledDowngrades();
    } catch (err: any) {
      console.warn('[Scheduler] Scheduled downgrade processing warning:', err?.message || err);
    }

    // Non-blocking background chunk & vector backfill catch-up for large 10k+ resume pools
    void candidateIndexingService
      .runBackgroundBackfillTick({ maxChunkSync: 400, maxEmbedChunks: 96 })
      .catch((err) => {
        console.warn('[Scheduler] Background vector backfill paused:', err?.message || err);
      });

    // Automatic 14-day trial reminder emails, 15-day read-only transitions & post-grace cleanup
    const nowMs = Date.now();
    if (nowMs - lastTrialSweepAt >= TRIAL_SWEEP_INTERVAL_MS) {
      lastTrialSweepAt = nowMs;
      try {
        const lockRows = await prisma.$queryRaw<Array<{ locked: boolean }>>`
          SELECT pg_try_advisory_lock(${TRIAL_SWEEP_LOCK_KEY}) AS locked
        `;
        if (lockRows?.[0]?.locked) {
          try {
            const summary = await trialLifecycleService.runSweep({
              allowPurge: process.env.TRIAL_AUTO_PURGE !== 'false',
            });
            if (
              summary.reminderStage1Sent > 0 ||
              summary.movedToReadOnlyStage2 > 0 ||
              summary.finalWarningStage3Sent > 0 ||
              summary.purgedWorkspaces > 0
            ) {
              console.log('[Scheduler] Automatic trial lifecycle sweep:', summary);
            }
          } finally {
            await prisma.$queryRaw`SELECT pg_advisory_unlock(${TRIAL_SWEEP_LOCK_KEY})`.catch(() => {});
          }
        }
      } catch (err: any) {
        console.warn('[Scheduler] Automatic trial lifecycle sweep warning:', err?.message || err);
      }
    }
  } catch (error) {
    console.error('[Scheduler] Failed during locked cron execution:', error);
  } finally {
    jobInProgress = false;
  }
}

export const initBackgroundScheduler = () => {
  console.log('SquadPipe deterministic background jobs scheduler initialized.');

  // Run initial evaluation immediately on boot (advisory-locked across replicas)
  void executeScheduledJobsWithLock();

  // Run periodic evaluation every 10 minutes (600,000ms)
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
  }
  schedulerInterval = setInterval(() => {
    void executeScheduledJobsWithLock();
  }, 10 * 60 * 1000);
};

export const stopBackgroundScheduler = () => {
  if (schedulerInterval) {
    clearInterval(schedulerInterval);
    schedulerInterval = null;
  }
};
