export interface PdfLogoAsset {
  width: number;
  height: number;
  jpegBytes: Uint8Array;
}

export const ALLOWED_LOGO_ACCEPT =
  'image/png,image/jpeg,image/webp,image/svg+xml,.png,.jpg,.jpeg,.webp,.svg';

const ALLOWED_LOGO_EXT_RE = /\.(png|jpe?g|webp|svg)$/i;
const SAFE_RASTER_DATA_URL_RE =
  /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i;
const MAX_UPLOAD_FILE_BYTES = 5 * 1024 * 1024;
const MAX_STORED_DATA_URL_CHARS = 650_000;
const MAX_UI_LOGO_DIM = 440;
const MAX_PDF_LOGO_DIM = 480;
const MAX_CACHE_ENTRIES = 6;

const pdfLogoCache = new Map<string, PdfLogoAsset>();
const pdfLogoInFlight = new Map<string, Promise<PdfLogoAsset | null>>();

export function sanitizeOrganizationLogoDataUrl(value: unknown): string {
  const str = String(value ?? '').trim();
  if (!str || str.length > MAX_STORED_DATA_URL_CHARS) return '';
  return SAFE_RASTER_DATA_URL_RE.test(str) ? str : '';
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i) & 0xff;
    }
    return bytes;
  }
  const buf = (globalThis as any).Buffer?.from(base64, 'base64');
  if (buf) return new Uint8Array(buf);
  return new Uint8Array(0);
}

/**
 * Synchronously parses a baseline Sequential DCT JPEG Data URL into raw JPEG bytes
 * and pixel dimensions for PDF `/DCTDecode` Image XObjects.
 */
export function parseJpegDataUrl(dataUrl: string): PdfLogoAsset | null {
  const match = /^data:image\/jpe?g;base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || '').trim());
  if (!match) return null;

  const bytes = decodeBase64ToBytes(match[1]);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return null;
  }

  let offset = 2;
  while (offset + 3 < bytes.length) {
    while (offset < bytes.length && bytes[offset] !== 0xff) {
      offset += 1;
    }
    while (offset < bytes.length && bytes[offset] === 0xff) {
      offset += 1;
    }
    if (offset >= bytes.length) break;

    const marker = bytes[offset];
    offset += 1;

    // Standalone markers with no length field (SOI, EOI, RST0-RST7, TEM, stuffed 00)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
      continue;
    }

    if (offset + 2 > bytes.length) break;
    const segmentLength = (bytes[offset] << 8) | bytes[offset + 1];
    if (segmentLength < 2 || offset + segmentLength > bytes.length) break;

    // Baseline DCT (SOF0 = 0xC0, SOF1 = 0xC1)
    if (marker === 0xc0 || marker === 0xc1) {
      if (offset + 7 > bytes.length) return null;
      const height = (bytes[offset + 3] << 8) | bytes[offset + 4];
      const width = (bytes[offset + 5] << 8) | bytes[offset + 6];
      if (width > 0 && height > 0) {
        return { width, height, jpegBytes: bytes };
      }
      return null;
    }

    // Progressive / unsupported JPEG variants require canvas re-encode to baseline SOF0
    if (marker === 0xc2) {
      return null;
    }

    offset += segmentLength;
  }

  return null;
}

function loadImageFromSrc(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode the selected image file.'));
    img.src = src;
  });
}

function renderScaledCanvas(
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
  fillBackground?: string
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(targetW));
  canvas.height = Math.max(1, Math.round(targetH));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser canvas context is unavailable.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  if (fillBackground) {
    ctx.fillStyle = fillBackground;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/**
 * Validates, resizes, and normalizes an uploaded organization logo into a crisp,
 * XSS-free raster Data URL (preserving PNG alpha when size permits).
 */
export async function processUploadedOrganizationLogo(file: File): Promise<string> {
  if (!file) throw new Error('No file selected.');

  const mime = String(file.type || '').toLowerCase();
  const isSvg = mime === 'image/svg+xml' || /\.svg$/i.test(file.name);
  const isValidType =
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/webp' ||
    isSvg ||
    ALLOWED_LOGO_EXT_RE.test(file.name);

  if (!isValidType) {
    throw new Error('Please upload a PNG, JPG, WebP, or SVG logo image.');
  }

  if (file.size > MAX_UPLOAD_FILE_BYTES) {
    throw new Error('Logo file exceeds the 5 MB limit. Please upload a smaller image.');
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await loadImageFromSrc(objectUrl);
    const natW = Math.max(1, img.naturalWidth || (isSvg ? 360 : 0));
    const natH = Math.max(1, img.naturalHeight || (isSvg ? 180 : 0));
    if (!natW || !natH) {
      throw new Error('Selected image has invalid dimensions.');
    }

    const scale = isSvg
      ? Math.min(MAX_UI_LOGO_DIM / natW, MAX_UI_LOGO_DIM / natH, Math.max(1, 320 / Math.max(natW, natH)))
      : Math.min(1, MAX_UI_LOGO_DIM / natW, MAX_UI_LOGO_DIM / natH);
    const width = Math.max(1, Math.round(natW * scale));
    const height = Math.max(1, Math.round(natH * scale));

    const pngCanvas = renderScaledCanvas(img, width, height);
    const pngDataUrl = pngCanvas.toDataURL('image/png');
    if (pngDataUrl.length <= 420_000 && SAFE_RASTER_DATA_URL_RE.test(pngDataUrl)) {
      void preparePdfLogo(pngDataUrl);
      return pngDataUrl;
    }

    // Fallback to white-backed JPEG compression for large photographic assets
    let factor = 1;
    for (const quality of [0.92, 0.85, 0.78, 0.68]) {
      const jpegCanvas = renderScaledCanvas(
        img,
        Math.max(64, Math.round(width * factor)),
        Math.max(64, Math.round(height * factor)),
        '#FFFFFF'
      );
      const jpegUrl = jpegCanvas.toDataURL('image/jpeg', quality);
      if (jpegUrl.length <= MAX_STORED_DATA_URL_CHARS && SAFE_RASTER_DATA_URL_RE.test(jpegUrl)) {
        void preparePdfLogo(jpegUrl);
        return jpegUrl;
      }
      factor *= 0.8;
    }

    throw new Error('Unable to compress image cleanly under 500 KB. Try a simpler logo file.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function storePdfLogoCache(key: string, asset: PdfLogoAsset) {
  if (pdfLogoCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = pdfLogoCache.keys().next().value;
    if (oldestKey) pdfLogoCache.delete(oldestKey);
  }
  pdfLogoCache.set(key, asset);
}

/**
 * Synchronously retrieves an already-prepared JPEG PDF logo asset if cached or already baseline JPEG.
 */
export function getCachedPdfLogo(dataUrl?: string | null): PdfLogoAsset | null {
  const clean = sanitizeOrganizationLogoDataUrl(dataUrl);
  if (!clean) return null;

  const cached = pdfLogoCache.get(clean);
  if (cached) return cached;

  const parsedJpeg = parseJpegDataUrl(clean);
  if (parsedJpeg) {
    storePdfLogoCache(clean, parsedJpeg);
    return parsedJpeg;
  }

  return null;
}

/**
 * Ensures any supported workspace logo Data URL (PNG/WebP/JPEG) is composited onto pure white
 * as a baseline JPEG asset ready for instant embedding into PDF 1.4 documents.
 */
export async function preparePdfLogo(dataUrl?: string | null): Promise<PdfLogoAsset | null> {
  const clean = sanitizeOrganizationLogoDataUrl(dataUrl);
  if (!clean) return null;

  const immediate = getCachedPdfLogo(clean);
  if (immediate) return immediate;

  const existingPromise = pdfLogoInFlight.get(clean);
  if (existingPromise) return existingPromise;

  const promise = (async (): Promise<PdfLogoAsset | null> => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return null;
    }
    try {
      const img = await loadImageFromSrc(clean);
      const natW = img.naturalWidth || 0;
      const natH = img.naturalHeight || 0;
      if (!natW || !natH) return null;

      const scale = Math.min(2, MAX_PDF_LOGO_DIM / Math.max(natW, natH));
      const targetW = Math.max(1, Math.round(natW * scale));
      const targetH = Math.max(1, Math.round(natH * scale));
      const canvas = renderScaledCanvas(img, targetW, targetH, '#FFFFFF');
      const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.94);
      const parsed = parseJpegDataUrl(jpegDataUrl);
      if (parsed) {
        storePdfLogoCache(clean, parsed);
      }
      return parsed;
    } catch {
      return null;
    } finally {
      pdfLogoInFlight.delete(clean);
    }
  })();

  pdfLogoInFlight.set(clean, promise);
  return promise;
}
