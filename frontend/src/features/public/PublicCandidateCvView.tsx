import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2, ShieldCheck } from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { Candidate } from '../../types';
import { extractCurrencySymbol, formatRateDisplay } from '../../utils/currency';
import { getInitials } from '../../utils/entityMappers';
import { preparePdfLogo } from '../../utils/logoProcessor';
import { generateCandidateResumePdf } from '../../utils/pdfGenerator';
import { WorkspaceBrand } from '../../utils/workspaceBrand';

export type SharedCvDocType = 'profile' | 'masked_profile' | 'original';

interface PublicSharedCvData {
  docType: SharedCvDocType;
  masked: boolean;
  includeRate: boolean;
  hasOriginalCv: boolean;
  expiresAt: string;
  requirementTitle: string;
  brand: WorkspaceBrand & { currency?: string };
  candidate: {
    id: string;
    fullName: string;
    currentTitle: string;
    email: string;
    phone: string;
    workAuth: string;
    education: string;
    skillset: string;
    hourlyRate: string;
    relocation: string;
    location: string;
    resumeName: string;
    resumeFormat: string;
    assignedRecruiter: string;
    pipelineStage: string;
    rawSnippet: string;
  };
}

interface PublicCandidateCvViewProps {
  token: string;
}

export const PublicCandidateCvView: React.FC<PublicCandidateCvViewProps> = ({ token }) => {
  const [data, setData] = useState<PublicSharedCvData | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState('');
  const [pdfPreviewUrl, setPdfPreviewUrl] = useState<string | null>(null);
  const [pdfFileName, setPdfFileName] = useState<string>('Candidate_Profile.pdf');
  const [originalPreviewUnavailable, setOriginalPreviewUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    let generatedBlobUrl: string | null = null;

    const loadSharedCv = async () => {
      setLoading(true);
      setErrorMessage('');
      setPdfPreviewUrl(null);
      setOriginalPreviewUnavailable(false);
      try {
        const res = await apiClient.get(`/public/cv/${encodeURIComponent(token)}`);
        const payload = res.data?.data as PublicSharedCvData | undefined;
        if (!active || !payload) {
          throw new Error('This candidate document link is invalid or has expired.');
        }

        document.title = `${payload.candidate.fullName} — ${payload.brand.agencyName}`;

        if (payload.docType === 'profile' || payload.docType === 'masked_profile') {
          if (payload.brand.organizationLogo) {
            await preparePdfLogo(payload.brand.organizationLogo);
          }
          const symbol = extractCurrencySymbol(payload.brand.currency);
          const formattedRate = payload.includeRate
            ? formatRateDisplay(payload.candidate.hourlyRate, symbol)
            : '';

          const candidateObj: Candidate & { location?: string } = {
            id: payload.candidate.id,
            fullName: payload.candidate.fullName,
            phone: payload.candidate.phone,
            email: payload.candidate.email,
            workAuth: payload.candidate.workAuth,
            education: payload.candidate.education,
            currentTitle: payload.candidate.currentTitle,
            skillset: payload.candidate.skillset,
            hourlyRate: payload.candidate.hourlyRate,
            relocation: payload.candidate.relocation,
            location: payload.candidate.location,
            resumeName: payload.candidate.resumeName,
            resumeFormat: payload.candidate.resumeFormat,
            assignedRecruiter: payload.candidate.assignedRecruiter,
            pipelineStage: '',
            rawSnippet: payload.candidate.rawSnippet,
          };

          const blob = generateCandidateResumePdf(candidateObj, formattedRate, payload.brand, {
            masked: payload.masked,
          });
          generatedBlobUrl = URL.createObjectURL(blob);
          const safeName = (payload.candidate.fullName || 'Consultant').replace(/\s+/g, '_');
          if (active) {
            setPdfPreviewUrl(generatedBlobUrl);
            setPdfFileName(`${safeName}${payload.masked ? '_Masked_Profile' : '_Profile_Brief'}.pdf`);
          }
        } else {
          const resolvedName = payload.candidate.resumeName || 'Candidate_Resume.pdf';
          if (active) {
            setPdfFileName(resolvedName);
          }

          const isPdfOriginal =
            String(payload.candidate.resumeFormat || '').toUpperCase() === 'PDF' ||
            /\.pdf$/i.test(resolvedName);

          if (isPdfOriginal) {
            try {
              const fileRes = await apiClient.get(
                `/public/cv/${encodeURIComponent(token)}/file`,
                { responseType: 'blob' }
              );
              if (!active) return;
              const responseContentType = String(
                fileRes.headers?.['content-type'] || fileRes.data?.type || ''
              ).toLowerCase();
              if (!responseContentType || responseContentType.includes('pdf')) {
                const pdfBlob = new Blob([fileRes.data], { type: 'application/pdf' });
                generatedBlobUrl = URL.createObjectURL(pdfBlob);
                setPdfPreviewUrl(generatedBlobUrl);
              } else {
                setOriginalPreviewUnavailable(true);
              }
            } catch {
              if (active) {
                setOriginalPreviewUnavailable(true);
              }
            }
          }
        }

        if (active) {
          setData(payload);
        }
      } catch (err: any) {
        if (!active) return;
        setErrorMessage(
          err?.response?.data?.message ||
            err?.message ||
            'This candidate document link is invalid or has expired.'
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadSharedCv();

    return () => {
      active = false;
      if (generatedBlobUrl) {
        URL.revokeObjectURL(generatedBlobUrl);
      }
    };
  }, [token]);

  const apiBaseUrl = (apiClient.defaults.baseURL || '/api/v1').replace(/\/+$/, '');
  const originalInlineUrl = `${apiBaseUrl}/public/cv/${encodeURIComponent(token)}/file`;
  const originalDownloadUrl = `${originalInlineUrl}?download=1`;

  const isOriginalPdf =
    data?.docType === 'original' &&
    (String(data.candidate.resumeFormat || '').toUpperCase() === 'PDF' ||
      /\.pdf$/i.test(data.candidate.resumeName || ''));

  const handleDownloadGeneratedPdf = () => {
    if (!pdfPreviewUrl) return;
    const link = document.createElement('a');
    link.href = pdfPreviewUrl;
    link.download = pdfFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#f5f4f0] flex items-center justify-center p-6">
        <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow px-8 py-7 flex items-center gap-3 text-xs font-medium text-[#555958]">
          <Loader2 className="w-4 h-4 animate-spin text-[#0f5c56]" />
          <span>Preparing candidate document...</span>
        </div>
      </div>
    );
  }

  if (errorMessage || !data) {
    return (
      <div className="min-h-screen bg-[#f5f4f0] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-7 text-center space-y-3">
          <div className="w-11 h-11 rounded-2xl bg-[#f5f4f0] border border-[#e8e7e2] mx-auto flex items-center justify-center text-[#7c817f]">
            <FileText className="w-5 h-5" />
          </div>
          <h1 className="text-base font-bold text-[#0e100f]">Document Link Unavailable</h1>
          <p className="text-xs text-[#555958] leading-relaxed">
            {errorMessage || 'This candidate document link is invalid or has expired.'}
          </p>
        </div>
      </div>
    );
  }

  const docBadgeLabel =
    data.docType === 'masked_profile'
      ? 'Masked Profile PDF'
      : data.docType === 'original'
        ? `Actual Resume (${data.candidate.resumeFormat || 'File'})`
        : 'Profile PDF';

  return (
    <div className="min-h-screen bg-[#f5f4f0] text-[#0e100f] flex flex-col">
      {/* Warm Stone Agency Branded Top Header */}
      <header className="bg-white border-b border-[#e8e7e2] sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {data.brand.organizationLogo ? (
              <div className="w-10 h-10 rounded-xl border border-[#e8e7e2] bg-white p-1 flex items-center justify-center shrink-0 overflow-hidden">
                <img
                  src={data.brand.organizationLogo}
                  alt={data.brand.agencyName}
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div className="w-10 h-10 rounded-xl bg-[#0e100f] text-white font-semibold text-xs flex items-center justify-center shrink-0">
                {getInitials(data.brand.agencyName || 'SquadPipe Staffing', 'SP')}
              </div>
            )}

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-[#0e100f] truncate">
                  {data.candidate.fullName}
                </span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-[#eef7f5] text-[#0f5c56] border border-[#cde6df]">
                  {data.masked && <ShieldCheck className="w-3 h-3" />}
                  <span>{docBadgeLabel}</span>
                </span>
              </div>
              <p className="text-[11px] text-[#555958] truncate mt-0.5">
                {data.candidate.currentTitle} &middot; Shared by {data.brand.agencyName}
                {data.requirementTitle ? ` for ${data.requirementTitle}` : ''}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {data.docType === 'original' ? (
              pdfPreviewUrl ? (
                <button
                  type="button"
                  onClick={handleDownloadGeneratedPdf}
                  className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] active:bg-[#083834] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Resume</span>
                </button>
              ) : (
                <a
                  href={originalDownloadUrl}
                  download={pdfFileName}
                  className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] active:bg-[#083834] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Resume</span>
                </a>
              )
            ) : (
              <button
                type="button"
                onClick={handleDownloadGeneratedPdf}
                disabled={!pdfPreviewUrl}
                className="h-9 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] active:bg-[#083834] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{data.masked ? 'Download Masked PDF' : 'Download Profile PDF'}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Preview Container */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 flex flex-col">
        {data.docType === 'original' ? (
          isOriginalPdf && pdfPreviewUrl ? (
            <iframe
              src={pdfPreviewUrl}
              title={`${data.candidate.fullName} Resume`}
              className="w-full flex-1 min-h-[78vh] rounded-2xl border border-[#e8e7e2] bg-white card-shadow"
            />
          ) : (
            <div className="flex-1 flex items-center justify-center">
              <div className="max-w-md w-full bg-white rounded-2xl border border-[#e8e7e2] card-shadow p-7 text-center space-y-4">
                <div className="w-12 h-12 rounded-2xl bg-[#eef7f5] border border-[#cde6df] text-[#0f5c56] mx-auto flex items-center justify-center">
                  <FileText className="w-6 h-6" />
                </div>
                <div className="space-y-1">
                  <h2 className="text-sm font-bold text-[#0e100f]">
                    {data.candidate.resumeName || 'Candidate Resume'}
                  </h2>
                  <p className="text-xs text-[#555958]">
                    {originalPreviewUnavailable
                      ? 'Inline preview could not be loaded. Download the original file directly below.'
                      : `Original ${data.candidate.resumeFormat || 'document'} file is ready to download.`}
                  </p>
                </div>
                <a
                  href={originalDownloadUrl}
                  download={pdfFileName}
                  className="h-9 px-5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download {data.candidate.resumeFormat || 'Resume'}</span>
                </a>
              </div>
            </div>
          )
        ) : pdfPreviewUrl ? (
          <iframe
            src={pdfPreviewUrl}
            title={`${data.candidate.fullName} Profile PDF`}
            className="w-full flex-1 min-h-[78vh] rounded-2xl border border-[#e8e7e2] bg-white card-shadow"
          />
        ) : null}
      </main>
    </div>
  );
};
