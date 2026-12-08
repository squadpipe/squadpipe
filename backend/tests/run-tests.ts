import { runRateMaskTests } from './unit/rateMask.test';
import { runPlacementCalculationTests } from './unit/placement.test';
import { runSecurityHardeningTests } from './unit/securityHardening.test';
import { runRequirementSubmissionTests } from './unit/requirementSubmission.test';
import { runEmailTemplateTests } from './unit/emailTemplate.test';
import { runRecruiterWorkflowTests } from './unit/recruiterWorkflows.test';
import { runAiConfigTests } from './unit/aiConfig.test';
import { runAiServiceTests } from './unit/ai.test';
import { runPublicIntakeTests } from './unit/publicIntake.test';
import { runCapabilityTests } from './unit/capability.test';
import { runPitchDraftTests } from './unit/pitchDraft.test';
import { runAiUsageTests } from './unit/aiUsage.test';
import { runSlaAgentTests } from './unit/slaAgent.test';
import { runTableSortTests } from './unit/tableSort.test';
import { runPgvectorRagTests } from './unit/pgvectorRag.test';
import { runSignupVerificationTests } from './unit/signupVerification.test';
import { runSkillMatchingTests } from './unit/skillMatching.test';
import { runComplianceTests } from './unit/compliance.test';
import { runDatabaseUrlTests } from './unit/databaseUrl.test';
import { runPlanLimitsTests } from './unit/planLimits.test';
import { runPaymentBillingTests } from './unit/paymentBilling.test';
import { runPlatformAdminPhase1Tests } from './unit/platformAdminPhase1.test';
import { runPlatformAdminPhase2Tests } from './unit/platformAdminPhase2.test';
import { runPlatformAdminAccountRequestTests } from './unit/platformAdminAccountRequests.test';
import { runPlatformAdminArchiveAndEmailTests } from './unit/platformAdminArchiveAndEmail.test';
import { runOrganizationLogoTests } from './unit/organizationLogo.test';
import { runCvShareLinkTests } from './unit/cvShareLink.test';

async function runAllBackendTests() {
  console.log('========================================================');
  console.log('SquadPipe Backend Security & Unit Test Suite');
  console.log('========================================================\n');

  try {
    runRateMaskTests();
    runPlacementCalculationTests();
    await runSecurityHardeningTests();
    runRequirementSubmissionTests();
    runEmailTemplateTests();
    runRecruiterWorkflowTests();
    runAiConfigTests();
    await runAiServiceTests();
    runPublicIntakeTests();
    await runCapabilityTests();
    await runPitchDraftTests();
    await runAiUsageTests();
    await runSlaAgentTests();
    runTableSortTests();
    await runPgvectorRagTests();
    await runSignupVerificationTests();
    runSkillMatchingTests();
    await runComplianceTests();
    runDatabaseUrlTests();
    await runPlanLimitsTests();
    await runPaymentBillingTests();
    await runPlatformAdminPhase1Tests();
    await runPlatformAdminPhase2Tests();
    await runPlatformAdminAccountRequestTests();
    await runPlatformAdminArchiveAndEmailTests();
    await runOrganizationLogoTests();
    await runCvShareLinkTests();

    console.log('\n========================================================');
    console.log('🎉 ALL BACKEND TESTS PASSED (100% Success)');
    console.log('========================================================');
  } catch (error: any) {
    console.error('\n❌ TEST FAILURE:', error.message);
    process.exit(1);
  }
}

runAllBackendTests();

