import React, { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export const PDF_VIEWER_DEFAULT_ZOOM = 0.7;
export const PDF_VIEWER_MIN_ZOOM = 0.5;
export const PDF_VIEWER_MAX_ZOOM = 1.6;
export const PDF_VIEWER_ZOOM_STEP = 0.1;

interface PdfPageCanvasProps {
  doc: PDFDocumentProxy;
  pageNumber: number;
  totalPages: number;
  targetWidth: number;
}

/**
 * Renders a single PDF page onto a supersampled HiDPI canvas framed as a clean printed sheet.
 */
const PdfPageCanvas: React.FC<PdfPageCanvasProps> = ({
  doc,
  pageNumber,
  totalPages,
  targetWidth,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeRenderRef = useRef<RenderTask | null>(null);
  const [renderedSize, setRenderedSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    let active = true;
    let renderTask: RenderTask | null = null;

    const renderPage = async () => {
      try {
        if (activeRenderRef.current) {
          activeRenderRef.current.cancel();
          await activeRenderRef.current.promise.catch(() => {});
          activeRenderRef.current = null;
        }
        if (!active) return;

        const page = await doc.getPage(pageNumber);
        if (!active) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.max(0.45, targetWidth / Math.max(1, baseViewport.width));
        const cssViewport = page.getViewport({ scale: fitScale });
        // Always supersample >= 2x so body text remains crisp even at 70% zoom
        const outputScale = Math.min(Math.max(window.devicePixelRatio || 1, 2), 3);

        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(cssViewport.width * outputScale));
        canvas.height = Math.max(1, Math.floor(cssViewport.height * outputScale));
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        if (active) {
          setRenderedSize({
            width: Math.floor(cssViewport.width),
            height: Math.floor(cssViewport.height),
          });
        }

        renderTask = page.render({
          canvasContext: ctx,
          viewport: cssViewport,
          transform: outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined,
        });
        activeRenderRef.current = renderTask;
        await renderTask.promise;
        if (activeRenderRef.current === renderTask) {
          activeRenderRef.current = null;
        }
      } catch (err: any) {
        if (activeRenderRef.current === renderTask) {
          activeRenderRef.current = null;
        }
        if (err?.name === 'RenderingCancelledException') return;
      }
    };

    void renderPage();

    return () => {
      active = false;
      if (renderTask) {
        renderTask.cancel();
      }
    };
  }, [doc, pageNumber, targetWidth]);

  return (
    <div className="mx-auto w-fit max-w-full flex flex-col items-center gap-2">
      <div className="bg-white rounded-xl border border-[#e3e2dc] shadow-[0_2px_6px_rgba(14,16,15,0.04),0_16px_40px_-12px_rgba(14,16,15,0.10)] overflow-hidden max-w-full">
        <div
          style={
            renderedSize
              ? { width: `${renderedSize.width}px`, minHeight: `${renderedSize.height}px` }
              : { minHeight: '72vh', width: `${Math.floor(targetWidth)}px` }
          }
          className="max-w-full overflow-x-auto bg-white flex justify-center"
        >
          <canvas ref={canvasRef} className="block" />
        </div>
      </div>

      {totalPages > 1 && (
        <span className="text-[11px] font-medium text-[#7c817f] tabular-nums">
          Page {pageNumber} of {totalPages}
        </span>
      )}
    </div>
  );
};

interface SimplePdfViewerProps {
  pdfUrl: string;
  title: string;
  zoom?: number;
  onNumPagesChange?: (numPages: number) => void;
}

/**
 * Clean, sidebar-free document stage rendering crisp white PDF sheets
 * directly on the canvas with an automatic minimal iframe fallback.
 */
export const SimplePdfViewer: React.FC<SimplePdfViewerProps> = ({
  pdfUrl,
  title,
  zoom = PDF_VIEWER_DEFAULT_ZOOM,
  onNumPagesChange,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState<number>(1120);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [loadingDoc, setLoadingDoc] = useState<boolean>(true);
  const [useIframeFallback, setUseIframeFallback] = useState<boolean>(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const next = Math.max(320, Math.floor(el.clientWidth));
      setContainerWidth(next);
    };
    updateWidth();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let active = true;
    let loadedDoc: PDFDocumentProxy | null = null;
    const loadingTask = pdfjsLib.getDocument({ url: pdfUrl });

    setLoadingDoc(true);
    setUseIframeFallback(false);
    setPdfDoc(null);
    setNumPages(0);
    onNumPagesChange?.(0);

    loadingTask.promise
      .then((doc) => {
        loadedDoc = doc;
        if (!active) {
          void doc.destroy();
          return;
        }
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        onNumPagesChange?.(doc.numPages);
      })
      .catch(() => {
        if (active) {
          setUseIframeFallback(true);
        }
      })
      .finally(() => {
        if (active) setLoadingDoc(false);
      });

    return () => {
      active = false;
      void loadingTask.destroy().catch(() => {});
      if (loadedDoc) {
        void loadedDoc.destroy().catch(() => {});
      }
    };
  }, [pdfUrl]);

  if (useIframeFallback) {
    return (
      <iframe
        src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=1&view=FitH`}
        title={title}
        className="w-full flex-1 min-h-[82vh] rounded-xl border border-[#e3e2dc] bg-white shadow-[0_2px_6px_rgba(14,16,15,0.04),0_16px_40px_-12px_rgba(14,16,15,0.10)]"
      />
    );
  }

  const baseSheetWidth = Math.max(280, Math.min(containerWidth - 16, 1140));
  const targetPageWidth = Math.round(baseSheetWidth * zoom);

  return (
    <div ref={containerRef} className="w-full flex-1 flex flex-col">
      {loadingDoc ? (
        <div className="mx-auto w-full max-w-[820px] min-h-[76vh] rounded-xl border border-[#e3e2dc] bg-white shadow-[0_2px_6px_rgba(14,16,15,0.04),0_16px_40px_-12px_rgba(14,16,15,0.10)] flex items-center justify-center gap-2.5 text-xs font-medium text-[#555958]">
          <Loader2 className="w-4 h-4 animate-spin text-[#0f5c56]" />
          <span>Rendering document pages...</span>
        </div>
      ) : (
        pdfDoc && (
          <div className="space-y-6">
            {Array.from({ length: numPages }, (_, idx) => (
              <PdfPageCanvas
                key={`pdf-page-${idx + 1}`}
                doc={pdfDoc}
                pageNumber={idx + 1}
                totalPages={numPages}
                targetWidth={targetPageWidth}
              />
            ))}
          </div>
        )
      )}
    </div>
  );
};
