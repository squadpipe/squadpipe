import React, { useEffect, useState } from 'react';
import { ArrowRight, FileSpreadsheet, Files, Lock } from 'lucide-react';
import { Candidate, Requirement, User } from '../../types';
import { useAiCapabilities } from '../../utils/workspaceBrand';
import { MAX_BULK_CV_FILES } from '../../utils/resumeDraftMapper';
import { BulkResumeQueueController } from '../../hooks/useBulkResumeQueue';
import { DetailBreadcrumb } from '../../components/shared/DetailPageShell';
import { PageHeader } from '../../components/shared/PageHeader';
import { SegmentedControl } from '../../components/shared/SegmentedControl';
import { AiBadge } from '../../components/shared/AiBrand';
import { PlanLimitBanner } from '../../components/shared/PlanRestrictedView';
import type { WorkspacePlanPolicy } from '../usage/billingTypes';
import type { PlanUpgradePromptDetail } from '../../config/api.config';
import {
  ResumeApproveOptions,
  ResumeImportWorkspace,
} from './ResumeImportWorkspace';

interface ResumeImportPageProps {
  lockedRequirement?: Requirement | null;
  users?: User[];
  bulkQueue: BulkResumeQueueController;
  backLabel?: string;
  onBack: () => void;
  onApprove: (candidate: Candidate, options?: ResumeApproveOptions) => Promise<void> | void;
  onBulkDone?: (addedCount: number, targetRequirement?: Requirement | null) => void;
  onSwitchToCsvImport?: () => void;
  planPolicy?: WorkspacePlanPolicy | null;
  isAdmin?: boolean;
  onUpgradePlan?: () => void;
  onRequestUpgrade?: (detail: PlanUpgradePromptDetail) => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

/**
 * Dedicated full-page Single & Bulk Resume Parser workspace (/import-data/resume).
 */
export const ResumeImportPage: React.FC<ResumeImportPageProps> = ({
  lockedRequirement = null,
  users = [],
  bulkQueue,
  backLabel = 'Back to Import Data',
  onBack,
  onApprove,
  onBulkDone,
  onSwitchToCsvImport,
  planPolicy,
  isAdmin = false,
  onUpgradePlan,
  onRequestUpgrade,
  showToast,
}) => {
  const aiCapabilities = useAiCapabilities();
  const bulkLocked = Boolean(planPolicy && !planPolicy.bulkUploadEnabled);
  const [mode, setMode] = useState<'single' | 'bulk'>(() =>
    !bulkLocked && (bulkQueue.isRunning || bulkQueue.items.length > 0) ? 'bulk' : 'single'
  );

  useEffect(() => {
    if (bulkLocked && mode === 'bulk') {
      setMode('single');
    } else if (!bulkLocked && bulkQueue.isRunning) {
      setMode('bulk');
    }
  }, [bulkQueue.isRunning, bulkLocked, mode]);

  const handleModeChange = (nextMode: 'single' | 'bulk') => {
    if (nextMode === 'bulk' && bulkLocked) {
      onRequestUpgrade?.({
        code: 'PLAN_FEATURE_LOCKED',
        limitType: 'bulk_upload',
        requiredPlan: 'starter',
        message: `Bulk Resume Upload is not available on ${planPolicy?.planName || '14-Day Starter Trial'}. Upgrade to Starter ($199/mo) to upload multiple resumes at once.`,
      });
      return;
    }
    setMode(nextMode);
  };

  return (
    <div className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <DetailBreadcrumb
        backLabel={backLabel}
        onBack={onBack}
        title={
          lockedRequirement
            ? `Parse Resumes for ${lockedRequirement.code}`
            : 'Resume Parser & Import'
        }
        codePill={lockedRequirement ? lockedRequirement.code : 'Resume Parser'}
        rightSlot={
          onSwitchToCsvImport ? (
            <button
              type="button"
              onClick={onSwitchToCsvImport}
              className="h-8 inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-700 hover:text-slate-900 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
              <span>Switch to CSV Import</span>
              <ArrowRight className="w-3 h-3" />
            </button>
          ) : undefined
        }
      />

      <PageHeader
        title={
          lockedRequirement
            ? `Upload & Parse Resumes for ${lockedRequirement.code}`
            : 'Upload & Parse Resumes'
        }
        subtitle={
          mode === 'bulk'
            ? `Drop or select up to ${MAX_BULK_CV_FILES} CVs to parse and import into your consultant roster.`
            : 'Upload a PDF or Word (.docx) resume to inspect source text and edit extracted details side-by-side.'
        }
        badges={aiCapabilities.enabled ? <AiBadge label="SquadAI Parser" size="xs" /> : undefined}
        actions={
          <SegmentedControl<'single' | 'bulk'>
            value={mode}
            onChange={handleModeChange}
            ariaLabel="Resume upload mode"
            options={[
              { value: 'single', label: 'Single Resume' },
              {
                value: 'bulk',
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    {bulkLocked ? (
                      <Lock className="w-3 h-3 text-amber-500" />
                    ) : (
                      <Files className="w-3.5 h-3.5" />
                    )}
                    <span>{bulkLocked ? 'Bulk Upload (Starter+)' : 'Bulk Upload'}</span>
                    {!bulkLocked && bulkQueue.isRunning && (
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    )}
                  </span>
                ),
              },
            ]}
          />
        }
      />

      {bulkLocked && (
        <PlanLimitBanner
          title="Single Resume Mode on Free Trial"
          description="You can parse and upload single PDF or Word resumes one at a time. Upgrade to Starter ($199/mo) to unlock bulk batch resume uploads and CSV import."
          requiredPlan="starter"
          isAdmin={isAdmin}
          onUpgradePlan={onUpgradePlan}
        />
      )}

      <ResumeImportWorkspace
        variant="page"
        mode={mode}
        onModeChange={handleModeChange}
        lockedRequirement={lockedRequirement}
        users={users}
        bulkQueue={bulkQueue}
        cancelLabel={backLabel}
        onCancel={onBack}
        onApprove={onApprove}
        onBulkDone={onBulkDone}
        showToast={showToast}
      />
    </div>
  );
};
