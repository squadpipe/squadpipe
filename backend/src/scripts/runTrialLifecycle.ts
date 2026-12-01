import 'dotenv/config';
import { prisma } from '../config/prisma.config';
import { trialLifecycleService } from '../services/billing/trialLifecycle.service';

async function main(): Promise<void> {
  const allowPurge = process.argv.includes('--purge');
  const summary = await trialLifecycleService.runSweep({ allowPurge });
  console.log(JSON.stringify({ allowPurge, ...summary }, null, 2));
}

main()
  .catch((err: any) => {
    console.error('Trial lifecycle sweep error:', err?.message || err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
