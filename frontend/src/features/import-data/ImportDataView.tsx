import React from 'react';
import { CloudUpload, FileSpreadsheet, Lock } from 'lucide-react';
import { useCurrency } from '../../utils/currency';
import { getWorkspaceBrandSlug, useAiCapabilities, useWorkspaceBrand } from '../../utils/workspaceBrand';
import { downloadSampleCandidatesCsv } from '../../utils/csvCandidates';
import { AiBadge, AiIcon, AiMark } from '../../components/shared/AiBrand';
import { StatusBadge } from '../../components/shared/StatusBadge';
import type { WorkspacePlanPolicy } from '../usage/billingTypes';
import type { PlanUpgradePromptDetail } from '../../config/api.config';

interface ImportDataViewProps {
  onOpenResumeParser?: () => void;
  onOpenCsvImport?: () => void;
  planPolicy?: WorkspacePlanPolicy | null;
  onRequestUpgrade?: (detail: PlanUpgradePromptDetail) => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

export const ImportDataView: React.FC<ImportDataViewProps> = ({
  onOpenResumeParser,
  onOpenCsvImport,
  planPolicy,
  onRequestUpgrade,
  showToast,
}) => {
  const { symbol: currencySymbol } = useCurrency();
  const brand = useWorkspaceBrand();
  const aiCapabilities = useAiCapabilities();
  const brandName = (brand.agencyName || brand.legalEntityName || 'Workspace').trim();
  const csvLocked = Boolean(planPolicy && !planPolicy.csvImportEnabled);
  const bulkLocked = Boolean(planPolicy && !planPolicy.bulkUploadEnabled);

  const downloadSampleCsv = () => {
    const sampleCsvFilename = downloadSampleCandidatesCsv(getWorkspaceBrandSlug(), currencySymbol);
    showToast(
      'Sample CSV Downloaded',
      `Downloaded ${sampleCsvFilename} template with 3 formatted sample candidates.`,
      'csv'
    );
  };

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in select-none">
      {/* Header */}
      <div>
        <h1 className="text-lg sm:text-[20px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-snug">Import Data</h1>
        <p className="text-xs text-[#555958] mt-0.5">
          Bring in candidate spreadsheets or upload resumes directly into {brandName}.
        </p>
      </div>

      {/* 2 Streamlined Cards: Spreadsheet Import & Resume Upload */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Card 1: Import from Spreadsheet */}
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-semibold text-[#0e100f] text-sm flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[#0f5c56]" />
              <span>Import from Spreadsheet</span>
            </h3>
            {csvLocked && <StatusBadge label="Starter ($178/mo)+" tone="amber" size="xs" />}
          </div>
          <p className="text-xs text-[#555958] leading-relaxed">
            Upload a CSV or Excel spreadsheet to add multiple candidates at once and match your columns.{' '}
            <button
              type="button"
              onClick={downloadSampleCsv}
              className="font-semibold text-[#0f5c56] hover:text-[#0c4c47] underline cursor-pointer"
            >
              Download sample file
            </button>
          </p>
          <div
            onClick={() => {
              if (csvLocked && onRequestUpgrade) {
                onRequestUpgrade({
                  code: 'PLAN_FEATURE_LOCKED',
                  limitType: 'csv_import',
                  requiredPlan: 'starter',
                  message: `CSV Candidate Import is not available on ${planPolicy?.planName || '14-Day Starter Trial'}. Upgrade to Starter ($178/mo) to import candidate spreadsheets.`,
                });
                return;
              }
              if (onOpenCsvImport) onOpenCsvImport();
            }}
            className={`border-2 border-dashed rounded-2xl p-8 text-center cursor-pointer transition-all group ${
              csvLocked
                ? 'border-amber-200 bg-amber-50/40 hover:border-amber-400'
                : 'border-[#d5d4ce] hover:border-[#0f5c56] bg-[#fafaf8] hover:bg-[#f5f4f0]'
            }`}
          >
            {csvLocked ? (
              <Lock className="w-8 h-8 text-amber-600 mx-auto mb-2" />
            ) : (
              <CloudUpload className="w-8 h-8 text-[#0f5c56] mx-auto mb-2 group-hover:scale-110 transition-transform" />
            )}
            <div className="text-xs font-semibold text-[#0e100f]">
              {csvLocked ? 'Upgrade to Unlock CSV Import' : 'Open Spreadsheet Import Page'}
            </div>
            <div className="text-[11px] text-[#7c817f] mt-1">
              {csvLocked
                ? 'Requires Starter ($178/mo) or higher'
                : 'Preview rows, match columns & import candidates'}
            </div>
          </div>
        </div>

        {/* Card 2: Add Candidate from Resume (PDF & Word) */}
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-6 space-y-4">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h3 className="font-semibold text-[#0e100f] text-sm flex items-center gap-2">
              <AiMark size="xs" />
              <span>Parse Candidate Resumes</span>
            </h3>
            <div className="flex items-center gap-1.5">
              {bulkLocked && <StatusBadge label="Single Upload on Trial" tone="slate" size="xs" />}
              {aiCapabilities.enabled && <AiBadge label="SquadAI" size="xs" />}
            </div>
          </div>
          <p className="text-xs text-[#555958] leading-relaxed">
            Upload a PDF or Word resume to automatically extract the candidate&apos;s name, contact details, skills, education, and job title.
          </p>
          <div
            onClick={() => {
              if (onOpenResumeParser) onOpenResumeParser();
            }}
            className="border-2 border-dashed border-[#d5d4ce] rounded-2xl p-8 text-center hover:border-[#0f5c56] cursor-pointer bg-[#fafaf8] hover:bg-[#f5f4f0] transition-all group"
          >
            <AiIcon className="w-8 h-8 text-[#0f5c56] mx-auto mb-2 group-hover:scale-110 transition-transform" />
            <div className="text-xs font-semibold text-[#0e100f]">Open Resume Parser Page</div>
            <div className="text-[11px] text-[#7c817f] mt-1">
              {bulkLocked
                ? 'Single PDF / Word (.docx) upload on Trial · Bulk upload on Starter+'
                : 'Supports single & bulk PDF / Word (.docx) resumes'}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};
