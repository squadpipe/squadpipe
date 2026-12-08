import { Candidate } from '../types';
import {
  cleanExtractedResumeText,
  parseResumeSections,
  resolveCandidateEducation,
  ResumeSection,
} from './resumeFormatter';
import {
  getWorkspaceBrand,
  isDefaultBrandName,
  sanitizeBrandContact,
  WorkspaceBrand,
} from './workspaceBrand';
import { getCachedPdfLogo, PdfLogoAsset, preparePdfLogo } from './logoProcessor';

type RgbColor = [number, number, number];

const PAGE_WIDTH = 612; // US Letter width (pt)
const PAGE_HEIGHT = 792; // US Letter height (pt)
const MARGIN_X = 42;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 528pt
const RIGHT_X = PAGE_WIDTH - MARGIN_X; // 570pt
const BOTTOM_LIMIT_Y = 64;

const PALETTE = {
  obsidian: [20, 22, 21] as RgbColor,
  ink: [15, 23, 42] as RgbColor,
  inkAlt: [30, 41, 59] as RgbColor,
  slateText: [51, 65, 85] as RgbColor,
  mutedText: [100, 116, 139] as RgbColor,
  softText: [148, 163, 184] as RgbColor,
  lightSlateText: [203, 213, 225] as RgbColor,
  // SquadPipe Deep Spruce Pine brand scale
  brandPrimary: [15, 92, 86] as RgbColor, // #0F5C56 (brand-600)
  brandDark: [11, 70, 65] as RgbColor, // #0B4641 (brand-700)
  brandSoftBg: [240, 247, 245] as RgbColor, // #F0F7F5 (brand-50)
  brandSoftBorder: [184, 217, 207] as RgbColor, // #B8D9CF (brand-200)
  // Neutral canvas, cards, and borders
  cardBg: [250, 250, 250] as RgbColor, // #FAFAFA warm neutral card
  surfaceSubtle: [248, 250, 252] as RgbColor, // #F8FAFC (slate-50)
  borderLight: [226, 232, 240] as RgbColor, // #E2E8F0 (slate-200)
  borderMedium: [203, 213, 225] as RgbColor, // #CBD5E1 (slate-300)
  white: [255, 255, 255] as RgbColor,
};

const SUMMARY_SECTION_TITLES = new Set([
  'summary',
  'professional summary',
  'executive summary',
  'objective',
]);

/**
 * Standard Adobe Type1 Helvetica character widths (in 1/1000 em units).
 */
const HELVETICA_WIDTHS: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, '#': 556, '$': 556, '%': 889, '&': 667, "'": 191,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
  'A': 667, 'B': 667, 'C': 722, 'D': 722, 'E': 667, 'F': 611, 'G': 778, 'H': 722, 'I': 278, 'J': 500,
  'K': 667, 'L': 556, 'M': 833, 'N': 722, 'O': 778, 'P': 667, 'Q': 778, 'R': 722, 'S': 667, 'T': 611,
  'U': 722, 'V': 667, 'W': 944, 'X': 667, 'Y': 667, 'Z': 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, '_': 556, '`': 333,
  'a': 556, 'b': 556, 'c': 500, 'd': 556, 'e': 556, 'f': 278, 'g': 556, 'h': 556, 'i': 222, 'j': 222,
  'k': 500, 'l': 222, 'm': 833, 'n': 556, 'o': 556, 'p': 556, 'q': 556, 'r': 333, 's': 500, 't': 278,
  'u': 556, 'v': 500, 'w': 722, 'x': 500, 'y': 500, 'z': 500,
  '{': 334, '|': 260, '}': 334, '~': 584,
};

const HELVETICA_BOLD_WIDTHS: Record<string, number> = {
  ' ': 278, '!': 333, '"': 474, '#': 556, '$': 556, '%': 889, '&': 722, "'": 238,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  ':': 333, ';': 333, '<': 584, '=': 584, '>': 584, '?': 611, '@': 975,
  'A': 722, 'B': 722, 'C': 722, 'D': 722, 'E': 667, 'F': 611, 'G': 778, 'H': 722, 'I': 278, 'J': 556,
  'K': 722, 'L': 611, 'M': 833, 'N': 722, 'O': 778, 'P': 667, 'Q': 778, 'R': 722, 'S': 667, 'T': 611,
  'U': 722, 'V': 667, 'W': 944, 'X': 667, 'Y': 667, 'Z': 611,
  '[': 333, '\\': 278, ']': 333, '^': 584, '_': 556, '`': 333,
  'a': 556, 'b': 611, 'c': 556, 'd': 611, 'e': 556, 'f': 333, 'g': 611, 'h': 611, 'i': 278, 'j': 278,
  'k': 556, 'l': 278, 'm': 889, 'n': 611, 'o': 611, 'p': 611, 'q': 611, 'r': 389, 's': 556, 't': 333,
  'u': 611, 'v': 556, 'w': 778, 'x': 556, 'y': 556, 'z': 500,
  '{': 389, '|': 280, '}': 389, '~': 584,
};

/**
 * Converts text into ASCII-safe WinAnsi characters and escapes PDF string literals.
 */
function sanitizePdfText(input: string): string {
  const ascii = toPrintableAscii(input);
  return ascii.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function toPrintableAscii(input: string): string {
  return String(input || '')
    .replace(/\u20B9/g, 'INR ')
    .replace(/\u20AC/g, 'EUR ')
    .replace(/\u00A3/g, 'GBP ')
    .replace(/\u00A5/g, 'JPY ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022|\u00B7/g, ' - ')
    .replace(/\u00A0/g, ' ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function asciiBytes(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) {
    bytes[i] = text.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function computePdfLogoPlacement(
  asset: PdfLogoAsset | null | undefined,
  maxW: number,
  maxH: number
): { width: number; height: number } | null {
  if (!asset || asset.width <= 0 || asset.height <= 0 || asset.jpegBytes.byteLength === 0) {
    return null;
  }
  const ratio = asset.width / asset.height;
  let width = maxW;
  let height = width / ratio;
  if (height > maxH) {
    height = maxH;
    width = height * ratio;
  }
  return { width, height };
}

function pushPdfImageDraw(
  cmds: string[],
  x: number,
  y: number,
  width: number,
  height: number,
  imageName = 'ImLogo'
) {
  cmds.push(
    'q',
    `${width.toFixed(2)} 0 0 ${height.toFixed(2)} ${x.toFixed(2)} ${y.toFixed(2)} cm`,
    `/${imageName} Do`,
    'Q'
  );
}

function rgbStr(color: RgbColor): string {
  return `${(color[0] / 255).toFixed(3)} ${(color[1] / 255).toFixed(3)} ${(color[2] / 255).toFixed(3)}`;
}

/**
 * Computes exact Helvetica / Helvetica-Bold string width in points.
 */
function measurePdfTextWidth(text: string, size: number, bold: boolean): number {
  const clean = toPrintableAscii(text);
  const table = bold ? HELVETICA_BOLD_WIDTHS : HELVETICA_WIDTHS;
  let units = 0;
  for (let i = 0; i < clean.length; i++) {
    units += table[clean[i]] ?? 556;
  }
  return (units / 1000) * size;
}

function truncateTextToWidth(text: string, maxWidth: number, size: number, bold: boolean): string {
  const clean = String(text || '').trim();
  if (measurePdfTextWidth(clean, size, bold) <= maxWidth) return clean;
  let out = '';
  for (let i = 0; i < clean.length; i++) {
    const candidate = `${out}${clean[i]}...`;
    if (measurePdfTextWidth(candidate, size, bold) > maxWidth) {
      return `${out.trimEnd()}...`;
    }
    out += clean[i];
  }
  return out;
}

function wrapText(text: string, maxWidth: number, size: number, bold: boolean): string[] {
  const cleaned = String(text || '').replace(/\r/g, '');
  const paragraphs = cleaned.split('\n');
  const result: string[] = [];

  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      result.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (measurePdfTextWidth(next, size, bold) <= maxWidth) {
        current = next;
      } else {
        if (current) result.push(current);
        if (measurePdfTextWidth(word, size, bold) > maxWidth) {
          let chunk = '';
          for (const ch of word) {
            if (measurePdfTextWidth(chunk + ch, size, bold) > maxWidth && chunk) {
              result.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          current = chunk;
        } else {
          current = word;
        }
      }
    }
    if (current) result.push(current);
  }

  return result;
}

function drawRect(
  cmds: string[],
  x: number,
  yBottom: number,
  w: number,
  h: number,
  fill?: RgbColor,
  stroke?: RgbColor,
  lineWidth = 0.75
) {
  cmds.push('q');
  if (fill) cmds.push(`${rgbStr(fill)} rg`);
  if (stroke) cmds.push(`${rgbStr(stroke)} RG ${lineWidth.toFixed(2)} w`);
  cmds.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
  if (fill && stroke) cmds.push('B');
  else if (fill) cmds.push('f');
  else if (stroke) cmds.push('S');
  cmds.push('Q');
}

function pushRoundedRectPath(
  cmds: string[],
  x: number,
  yBottom: number,
  w: number,
  h: number,
  radius: number
) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r <= 0.1) {
    cmds.push(`${x.toFixed(2)} ${yBottom.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re`);
    return;
  }
  const k = 0.5522847498 * r;
  const xR = x + w;
  const yT = yBottom + h;

  cmds.push(`${(x + r).toFixed(2)} ${yBottom.toFixed(2)} m`);
  cmds.push(`${(xR - r).toFixed(2)} ${yBottom.toFixed(2)} l`);
  cmds.push(
    `${(xR - r + k).toFixed(2)} ${yBottom.toFixed(2)} ${xR.toFixed(2)} ${(yBottom + r - k).toFixed(2)} ${xR.toFixed(2)} ${(yBottom + r).toFixed(2)} c`
  );
  cmds.push(`${xR.toFixed(2)} ${(yT - r).toFixed(2)} l`);
  cmds.push(
    `${xR.toFixed(2)} ${(yT - r + k).toFixed(2)} ${(xR - r + k).toFixed(2)} ${yT.toFixed(2)} ${(xR - r).toFixed(2)} ${yT.toFixed(2)} c`
  );
  cmds.push(`${(x + r).toFixed(2)} ${yT.toFixed(2)} l`);
  cmds.push(
    `${(x + r - k).toFixed(2)} ${yT.toFixed(2)} ${x.toFixed(2)} ${(yT - r + k).toFixed(2)} ${x.toFixed(2)} ${(yT - r).toFixed(2)} c`
  );
  cmds.push(`${x.toFixed(2)} ${(yBottom + r).toFixed(2)} l`);
  cmds.push(
    `${x.toFixed(2)} ${(yBottom + r - k).toFixed(2)} ${(x + r - k).toFixed(2)} ${yBottom.toFixed(2)} ${(x + r).toFixed(2)} ${yBottom.toFixed(2)} c`
  );
  cmds.push('h');
}

function drawRoundedRect(
  cmds: string[],
  x: number,
  yBottom: number,
  w: number,
  h: number,
  radius: number,
  fill?: RgbColor,
  stroke?: RgbColor,
  lineWidth = 0.75
) {
  const r = Math.max(0, Math.min(radius, w / 2, h / 2));
  if (r <= 0.1) {
    drawRect(cmds, x, yBottom, w, h, fill, stroke, lineWidth);
    return;
  }
  cmds.push('q');
  if (fill) cmds.push(`${rgbStr(fill)} rg`);
  if (stroke) cmds.push(`${rgbStr(stroke)} RG ${lineWidth.toFixed(2)} w`);
  pushRoundedRectPath(cmds, x, yBottom, w, h, r);
  if (fill && stroke) cmds.push('B');
  else if (fill) cmds.push('f');
  else if (stroke) cmds.push('S');
  cmds.push('Q');
}

function drawRoundedLogoIfPresent(
  cmds: string[],
  params: {
    x: number;
    yCenter: number;
    logoAsset: PdfLogoAsset | null;
    maxLogoW: number;
    maxLogoH: number;
    plateRadius?: number;
    clipRadius?: number;
  }
): { tileW: number; tileH: number } {
  const {
    x,
    yCenter,
    logoAsset,
    maxLogoW,
    maxLogoH,
    plateRadius = 6,
    clipRadius = 4,
  } = params;
  const placement = computePdfLogoPlacement(logoAsset, maxLogoW, maxLogoH);
  if (!placement) {
    return { tileW: 0, tileH: 0 };
  }

  const pad = maxLogoH >= 24 ? 4 : 2.5;
  const tileW = placement.width + pad * 2;
  const tileH = Math.max(maxLogoH >= 24 ? 36 : 20, placement.height + pad * 2);
  const tileBottom = yCenter - tileH / 2;
  const imgX = x + pad;
  const imgY = yCenter - placement.height / 2;

  drawRoundedRect(cmds, x, tileBottom, tileW, tileH, plateRadius, PALETTE.white);
  cmds.push('q');
  pushRoundedRectPath(cmds, imgX, imgY, placement.width, placement.height, clipRadius);
  cmds.push('W n');
  pushPdfImageDraw(cmds, imgX, imgY, placement.width, placement.height);
  cmds.push('Q');
  drawRoundedRect(cmds, x, tileBottom, tileW, tileH, plateRadius, undefined, PALETTE.borderLight, 0.65);

  return { tileW, tileH };
}

function resolveCandidateLocation(candidate: Candidate, parsedSections: ResumeSection[]): string {
  const cf = (candidate.customFields || {}) as Record<string, any>;
  const direct = String(
    (candidate as any).location ||
      cf.location ||
      cf.Location ||
      cf.city ||
      cf.City ||
      cf.currentLocation ||
      cf['Current Location'] ||
      ''
  ).trim();
  if (direct) return cleanExtractedResumeText(direct);

  const headerSection = parsedSections.find((s) => s.title === 'Header & Links');
  const snippetTopLines = cleanExtractedResumeText(candidate.rawSnippet)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 8);
  const candidateLines = [...(headerSection?.items || []), ...snippetTopLines];

  const titleLower = (candidate.currentTitle || '').trim().toLowerCase();
  const nameLower = (candidate.fullName || '').trim().toLowerCase();
  for (const rawItem of candidateLines) {
    const tokens = String(rawItem || '')
      .split(/[|•·]/)
      .map((t) => cleanExtractedResumeText(t))
      .filter(Boolean);
    for (const token of tokens) {
      const lower = token.toLowerCase();
      if (
        token.length < 3 ||
        token.length > 48 ||
        token.includes('@') ||
        /\d{6,}/.test(token) ||
        /(?:https?:\/\/|linkedin\.|github\.|www\.)/i.test(token) ||
        (titleLower && lower === titleLower) ||
        (nameLower && lower === nameLower)
      ) {
        continue;
      }
      if (/^[A-Za-z .'-]+,\s*[A-Za-z .'-]{2,20}$/.test(token)) {
        return token;
      }
    }
  }
  return '';
}

function drawLine(
  cmds: string[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: RgbColor,
  lineWidth = 0.75
) {
  cmds.push(
    `q ${rgbStr(stroke)} RG ${lineWidth.toFixed(2)} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`
  );
}

function drawText(
  cmds: string[],
  text: string,
  x: number,
  yBaseline: number,
  size: number,
  bold: boolean,
  color: RgbColor,
  align: 'left' | 'right' | 'center' = 'left'
) {
  const font = bold ? 'F2' : 'F1';
  const raw = toPrintableAscii(text);
  if (!raw) return;
  const textW = measurePdfTextWidth(raw, size, bold);
  let actualX = x;
  if (align === 'right') actualX = x - textW;
  else if (align === 'center') actualX = x - textW / 2;

  cmds.push(
    `BT /${font} ${size.toFixed(1)} Tf ${rgbStr(color)} rg ${actualX.toFixed(2)} ${yBaseline.toFixed(2)} Td (${sanitizePdfText(raw)}) Tj ET`
  );
}

function cleanDisplayUrl(url?: string): string {
  if (!url) return '';
  return String(url)
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
}

function maskCandidateContacts(text: string): string {
  return String(text || '')
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[Email hidden]')
    .replace(/(?:\+?\d{1,3}[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/g, '[Phone hidden]');
}

export interface ResumePdfOptions {
  masked?: boolean;
  blind?: boolean;
}

/**
 * Downloads the generated Candidate Profile PDF cleanly in the browser.
 */
export async function downloadCandidateResumePdf(
  candidate: Candidate,
  formattedRate: string,
  brandOverride?: Partial<WorkspaceBrand>,
  options?: ResumePdfOptions
): Promise<string> {
  const isMasked = Boolean(options?.masked ?? options?.blind);
  const resolvedBrand: WorkspaceBrand = {
    ...getWorkspaceBrand(),
    ...(brandOverride || {}),
  };
  if (resolvedBrand.organizationLogo && !getCachedPdfLogo(resolvedBrand.organizationLogo)) {
    await preparePdfLogo(resolvedBrand.organizationLogo);
  }
  const blob = generateCandidateResumePdf(candidate, formattedRate, resolvedBrand, options);
  const url = URL.createObjectURL(blob);
  const safeName = (candidate.fullName || 'Consultant').replace(/\s+/g, '_');
  const fileName = `${safeName}${isMasked ? '_Masked_Profile' : '_Profile_Brief'}.pdf`;
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}

/**
 * Generates an executive, clean, non-CV Consultant Profile Brief PDF using the active
 * organization brand configured in General Settings.
 */
export function generateCandidateResumePdf(
  candidate: Candidate,
  formattedRate: string,
  brandOverride?: Partial<WorkspaceBrand>,
  options?: ResumePdfOptions
): Blob {
  const isMasked = Boolean(options?.masked ?? options?.blind);
  const brand: WorkspaceBrand = {
    ...getWorkspaceBrand(),
    ...(brandOverride || {}),
  };
  const brandName = (brand.agencyName || brand.legalEntityName || 'Staffing Agency').trim();
  const isDefaultBrand = isDefaultBrandName(brandName);
  const rawLegal = (brand.legalEntityName || '').trim();
  const brandLegal =
    !isDefaultBrand &&
    (rawLegal.toLowerCase() === 'squadpipe staffing solutions llc' ||
      rawLegal.toLowerCase() === 'talentos staffing solutions llc')
      ? ''
      : rawLegal;
  const brandWebsite = cleanDisplayUrl(sanitizeBrandContact(brand.website, isDefaultBrand));
  const brandEmail = sanitizeBrandContact(brand.supportEmail, isDefaultBrand);
  const brandPhone = sanitizeBrandContact(brand.supportPhone, isDefaultBrand);
  const brandHq = sanitizeBrandContact(brand.headquarters, isDefaultBrand);
  const logoAsset = getCachedPdfLogo(brand.organizationLogo);
  const hasLogo = Boolean(
    logoAsset && logoAsset.width > 0 && logoAsset.height > 0 && logoAsset.jpegBytes.byteLength > 0
  );

  const skills = (candidate.skillset || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const initials = (candidate.fullName || 'C')
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .toUpperCase()
    .slice(0, 2);

  const parsedSections = parseResumeSections(candidate.rawSnippet, candidate.fullName);
  const summarySection = parsedSections.find((s) =>
    SUMMARY_SECTION_TITLES.has(s.title.toLowerCase())
  );
  const detailSections = parsedSections.filter(
    (s) =>
      !SUMMARY_SECTION_TITLES.has(s.title.toLowerCase()) &&
      !s.title.toLowerCase().includes('education')
  );
  const resolvedEducation = resolveCandidateEducation(candidate.education, candidate.rawSnippet);
  const resolvedLocation = resolveCandidateLocation(candidate, parsedSections);
  const relocRaw = String(candidate.relocation || 'Open').trim();
  const relocLabel = relocRaw.toLowerCase() === 'yes' ? 'Open' : relocRaw;
  const locationDisplay = resolvedLocation
    ? `${resolvedLocation} - Reloc: ${relocLabel}`
    : `Relocation: ${relocLabel}`;

  const pages: string[][] = [[]];
  let cmds = pages[0];
  let cursorY = PAGE_HEIGHT;

  const startContinuationPage = () => {
    const nextCmds: string[] = [];
    pages.push(nextCmds);
    cmds = nextCmds;

    drawRect(cmds, 0, PAGE_HEIGHT - 42, PAGE_WIDTH, 42, PALETTE.cardBg);
    drawLine(cmds, MARGIN_X, PAGE_HEIGHT - 42, RIGHT_X, PAGE_HEIGHT - 42, PALETTE.borderLight, 0.7);

    const contTile = drawRoundedLogoIfPresent(cmds, {
      x: MARGIN_X,
      yCenter: PAGE_HEIGHT - 21,
      logoAsset: hasLogo ? logoAsset : null,
      maxLogoW: 44,
      maxLogoH: 16,
      plateRadius: 4,
      clipRadius: 2.5,
    });
    const contBrandX = contTile.tileW > 0 ? MARGIN_X + contTile.tileW + 8 : MARGIN_X;
    const contMaxW = Math.max(150, 310 - contTile.tileW);
    const contPrefix = [brandName, brandHq].filter(Boolean).join(' - ');

    drawText(
      cmds,
      `${truncateTextToWidth(contPrefix, contMaxW, 8.6, true)}  |  Executive Consultant Profile`,
      contBrandX,
      PAGE_HEIGHT - 24,
      8.6,
      true,
      PALETTE.ink
    );
    drawText(
      cmds,
      truncateTextToWidth(`${candidate.fullName || 'Consultant'} (Continued)`, 200, 8.0, false),
      RIGHT_X,
      PAGE_HEIGHT - 24,
      8.0,
      false,
      PALETTE.mutedText,
      'right'
    );

    cursorY = PAGE_HEIGHT - 66;
  };

  const ensureSpace = (neededHeight: number) => {
    if (cursorY - neededHeight < BOTTOM_LIMIT_Y) {
      startContinuationPage();
    }
  };

  const preparedDate = new Date().toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });

  // =========================================================================
  // 1. BORDERLESS ROUNDED LETTERHEAD HEADER (Page 1 — Design B)
  // =========================================================================
  const headerYCenter = 740;
  const logoTile = drawRoundedLogoIfPresent(cmds, {
    x: MARGIN_X,
    yCenter: headerYCenter,
    logoAsset: hasLogo ? logoAsset : null,
    maxLogoW: 92,
    maxLogoH: 30,
    plateRadius: 6.5,
    clipRadius: 4.5,
  });

  const leftBrandX = logoTile.tileW > 0 ? MARGIN_X + logoTile.tileW + 12 : MARGIN_X;
  const leftBrandMaxW = Math.max(160, 295 - logoTile.tileW);
  const brandSize = measurePdfTextWidth(brandName, 12.5, true) > leftBrandMaxW ? 10.8 : 12.5;
  drawText(
    cmds,
    truncateTextToWidth(brandName, leftBrandMaxW, brandSize, true),
    leftBrandX,
    744,
    brandSize,
    true,
    PALETTE.obsidian
  );

  const normalizedBrandKey = brandName.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const normalizedLegalKey = brandLegal.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const distinctLegal =
    brandLegal && normalizedLegalKey !== normalizedBrandKey ? brandLegal : '';
  const leftIdentityMeta =
    [distinctLegal, brandHq].filter(Boolean).join('  |  ') || 'Official Candidate Brief';
  drawText(
    cmds,
    truncateTextToWidth(leftIdentityMeta, leftBrandMaxW, 8.0, false),
    leftBrandX,
    729.5,
    8.0,
    false,
    PALETTE.mutedText
  );

  // Right-aligned agency contacts & document classification
  const rightDocLabel = `${isMasked ? 'MASKED CANDIDATE PROFILE' : 'CANDIDATE PROFILE'}  |  ${preparedDate}`;
  drawText(cmds, rightDocLabel, RIGHT_X, 749, 7.6, true, PALETTE.brandPrimary, 'right');

  const agencyContactLine1 = [brandEmail, brandPhone].filter(Boolean).join('  |  ') || brandWebsite;
  const agencyContactLine2 = brandEmail || brandPhone ? brandWebsite : '';
  if (agencyContactLine1) {
    drawText(
      cmds,
      truncateTextToWidth(agencyContactLine1, 235, 8.0, false),
      RIGHT_X,
      736,
      8.0,
      false,
      PALETTE.slateText,
      'right'
    );
  }
  if (agencyContactLine2) {
    drawText(
      cmds,
      truncateTextToWidth(agencyContactLine2, 235, 8.0, false),
      RIGHT_X,
      723.5,
      8.0,
      false,
      PALETTE.mutedText,
      'right'
    );
  }

  // =========================================================================
  // 2. UNIFIED ARCHITECTURAL HERO & METADATA CARD (Design B)
  // =========================================================================
  const cardTop = 702;
  const heroTopH = 66;
  const metaRowH = 44;
  const metaGridH = metaRowH * 2;
  const totalCardH = heroTopH + metaGridH;
  const cardBottom = cardTop - totalCardH;
  const metaTopY = cardBottom + metaGridH;
  const cardRadius = 9;

  // Draw bottom Warm Alabaster fill + crisp clipped top White split & grid hairlines
  drawRoundedRect(cmds, MARGIN_X, cardBottom, CONTENT_WIDTH, totalCardH, cardRadius, PALETTE.cardBg);
  cmds.push('q');
  pushRoundedRectPath(cmds, MARGIN_X, cardBottom, CONTENT_WIDTH, totalCardH, cardRadius);
  cmds.push('W n');
  drawRect(cmds, MARGIN_X, metaTopY, CONTENT_WIDTH, heroTopH, PALETTE.white);
  drawLine(cmds, MARGIN_X, metaTopY, RIGHT_X, metaTopY, PALETTE.borderLight, 0.7);
  drawLine(cmds, MARGIN_X, cardBottom + metaRowH, RIGHT_X, cardBottom + metaRowH, PALETTE.borderLight, 0.55);
  const colW = CONTENT_WIDTH / 3;
  drawLine(cmds, MARGIN_X + colW, cardBottom, MARGIN_X + colW, metaTopY, PALETTE.borderLight, 0.55);
  drawLine(cmds, MARGIN_X + colW * 2, cardBottom, MARGIN_X + colW * 2, metaTopY, PALETTE.borderLight, 0.55);
  cmds.push('Q');
  drawRoundedRect(cmds, MARGIN_X, cardBottom, CONTENT_WIDTH, totalCardH, cardRadius, undefined, PALETTE.borderLight, 0.75);

  const heroPadX = 16;
  const heroLeftX = MARGIN_X + heroPadX;
  const heroRightX = RIGHT_X - heroPadX;

  drawText(cmds, 'PRESENTED CONSULTANT', heroLeftX, cardTop - 18, 7.0, true, PALETTE.mutedText);

  const heroNameMaxW = formattedRate ? 345 : CONTENT_WIDTH - heroPadX * 2;
  const fullNameText = truncateTextToWidth(candidate.fullName || 'Consultant Profile', heroNameMaxW, 20.5, true);
  drawText(cmds, fullNameText, heroLeftX, cardTop - 42, 20.5, true, PALETTE.ink);

  const roleTitleText = truncateTextToWidth(candidate.currentTitle || 'Technology Consultant', heroNameMaxW, 9.8, false);
  drawText(cmds, roleTitleText, heroLeftX, cardTop - 57, 9.8, false, PALETTE.slateText);

  // Right-aligned Bill / Target Rate inside unified card top zone
  if (formattedRate) {
    drawText(cmds, 'BILL / TARGET RATE', heroRightX, cardTop - 18, 7.0, true, PALETTE.mutedText, 'right');
    const rateRaw = String(formattedRate).trim();
    const slashIdx = rateRaw.indexOf('/');
    const mainRate = slashIdx > 0 ? rateRaw.slice(0, slashIdx) : rateRaw;
    const suffixRate = slashIdx > 0 ? rateRaw.slice(slashIdx) : '';
    const suffixW = suffixRate ? measurePdfTextWidth(suffixRate, 8.8, false) : 0;

    if (suffixRate) {
      drawText(cmds, suffixRate, heroRightX, cardTop - 41, 8.8, false, PALETTE.mutedText, 'right');
    }
    drawText(
      cmds,
      mainRate,
      heroRightX - suffixW - (suffixW ? 1.5 : 0),
      cardTop - 42,
      20.5,
      true,
      PALETTE.ink,
      'right'
    );

    const rateTypeLabel = String((candidate as any).rateType || '').trim();
    if (rateTypeLabel) {
      drawText(cmds, rateTypeLabel, heroRightX, cardTop - 57, 8.0, true, PALETTE.brandPrimary, 'right');
    }
  }

  // Attached 3 x 2 Metadata Grid (Contacts, Location, Recruiter, Work Auth, Education)
  const metaCells: Array<{ label: string; value: string }> = [
    {
      label: 'EMAIL ADDRESS',
      value: isMasked ? 'Hidden - Contact Staffing Team' : candidate.email || 'Available upon request',
    },
    {
      label: 'DIRECT PHONE',
      value: isMasked ? 'Hidden' : candidate.phone || 'Available upon request',
    },
    {
      label: 'LOCATION & RELOCATION',
      value: locationDisplay,
    },
    {
      label: 'REPRESENTING RECRUITER',
      value: candidate.assignedRecruiter || brandName,
    },
    {
      label: 'WORK AUTHORIZATION',
      value: candidate.workAuth || 'Authorized',
    },
    {
      label: 'EDUCATION',
      value: resolvedEducation,
    },
  ];

  metaCells.forEach((cell, idx) => {
    const colIdx = idx % 3;
    const rowIdx = Math.floor(idx / 3);
    const cellX = MARGIN_X + colIdx * colW;
    const cellTopY = metaTopY - rowIdx * metaRowH;

    drawText(cmds, cell.label, cellX + 14, cellTopY - 13.5, 6.4, true, PALETTE.mutedText);
    const valLines = wrapText(cell.value, colW - 26, 8.5, true).slice(0, 2);
    valLines.forEach((line, lIdx) => {
      drawText(cmds, line, cellX + 14, cellTopY - 26 - lIdx * 10.5, 8.5, true, PALETTE.ink);
    });
  });

  cursorY = cardBottom - 26;

  // =========================================================================
  // 3. CLEAN SECTION HEADER HELPER (Short rounded accent dash + Uppercase label)
  // =========================================================================
  const drawSectionHeader = (title: string) => {
    ensureSpace(44);
    drawRoundedRect(cmds, MARGIN_X, cursorY + 1.5, 13, 2.4, 1.2, PALETTE.brandPrimary);
    drawText(cmds, title.toUpperCase(), MARGIN_X + 19, cursorY, 7.8, true, PALETTE.ink);
    cursorY -= 16;
  };

  // =========================================================================
  // 5. PROFILE SUMMARY (Clean unboxed copy)
  // =========================================================================
  drawSectionHeader('Profile Summary');
  const overviewLines =
    summarySection && summarySection.items.length > 0
      ? summarySection.items.map((l) => {
        const cleaned = cleanExtractedResumeText(l.replace(/^[•\-\s]+/, ''));
        return isMasked ? maskCandidateContacts(cleaned) : cleaned;
      })
      : [
        `${candidate.currentTitle || 'Technology Consultant'}${skills.length > 0 ? ` specializing in ${skills.slice(0, 6).join(', ')}` : ''
        }. Prepared by ${brandName} as a structured client submittal summary.`,
      ];

  for (const para of overviewLines) {
    const wrapped = wrapText(para, CONTENT_WIDTH - 4, 9.4, false);
    if (wrapped.length === 0) continue;
    ensureSpace(wrapped.length * 14.5 + 8);
    for (const wrappedLine of wrapped) {
      if (wrappedLine) {
        drawText(cmds, wrappedLine, MARGIN_X, cursorY, 9.4, false, PALETTE.slateText);
      }
      cursorY -= 14.5;
    }
    cursorY -= 4;
  }
  cursorY -= 14;

  // =========================================================================
  // 6. CORE COMPETENCIES & TECHNICAL STACK (Rounded white pills)
  // =========================================================================
  if (skills.length > 0) {
    drawSectionHeader('Core Competencies & Technical Stack');
    let pillX = MARGIN_X;
    const pillHeight = 20;
    const gapX = 7;
    const rowStep = 26;

    ensureSpace(pillHeight + 8);
    for (const skill of skills) {
      const safeLabel = truncateTextToWidth(skill, CONTENT_WIDTH - 28, 8.2, true);
      const pillW = Math.min(CONTENT_WIDTH, measurePdfTextWidth(safeLabel, 8.2, true) + 22);

      if (pillX + pillW > RIGHT_X && pillX > MARGIN_X) {
        cursorY -= rowStep;
        ensureSpace(pillHeight + 8);
        pillX = MARGIN_X;
      }

      const pillBottom = cursorY - pillHeight + 11;
      drawRoundedRect(cmds, pillX, pillBottom, pillW, pillHeight, 9.5, PALETTE.white, PALETTE.borderLight, 0.65);
      drawText(cmds, safeLabel, pillX + pillW / 2, pillBottom + 6.8, 8.2, true, PALETTE.slateText, 'center');
      pillX += pillW + gapX;
    }
    cursorY -= 34;
  }

  // =========================================================================
  // 4. EXTRACTED RESUME HIGHLIGHTS & EXPERIENCE (when parsed CV text exists)
  // =========================================================================
  if (detailSections.length > 0) {
    drawSectionHeader('Experience & Profile Highlights');
    for (const section of detailSections) {
      ensureSpace(26);
      drawText(cmds, section.title.toUpperCase(), MARGIN_X, cursorY, 8.4, true, PALETTE.brandPrimary);
      cursorY -= 14;

      for (const rawLine of section.items) {
        const isBullet = rawLine.startsWith('•');
        const extractedLine = cleanExtractedResumeText(
          isBullet ? rawLine.slice(1).trim() : rawLine
        );
        const cleanedLine = isMasked ? maskCandidateContacts(extractedLine) : extractedLine;
        const textMaxW = isBullet ? CONTENT_WIDTH - 16 : CONTENT_WIDTH - 4;
        const wrapped = wrapText(cleanedLine, textMaxW, 9.0, false);

        wrapped.forEach((wLine, idx) => {
          ensureSpace(14);
          if (isBullet && idx === 0) {
            drawRoundedRect(cmds, MARGIN_X + 4, cursorY + 2.2, 3.2, 3.2, 1.6, PALETTE.brandPrimary);
          }
          if (wLine) {
            drawText(
              cmds,
              wLine,
              isBullet ? MARGIN_X + 13 : MARGIN_X + 2,
              cursorY,
              9.0,
              false,
              PALETTE.slateText
            );
          }
          cursorY -= 13.8;
        });
      }
      cursorY -= 8;
    }
  }

  // 04. ADDITIONAL CUSTOM ATTRIBUTES (if present)
  const customEntries = Object.entries(candidate.customFields || {}).filter(
    ([, val]) => val !== null && val !== undefined && String(val).trim() !== ''
  );
  if (customEntries.length > 0) {
    drawSectionHeader('Additional Profile Attributes');
    for (const [k, v] of customEntries) {
      const labelPrefix = `${k}: `;
      const prefixW = measurePdfTextWidth(labelPrefix, 8.8, true);
      const valLines = wrapText(String(v), Math.max(180, CONTENT_WIDTH - prefixW - 8), 8.8, false);
      valLines.forEach((vl, idx) => {
        ensureSpace(14);
        if (idx === 0) {
          drawText(cmds, labelPrefix, MARGIN_X + 4, cursorY, 8.8, true, PALETTE.ink);
        }
        drawText(cmds, vl, MARGIN_X + 4 + prefixW, cursorY, 8.8, false, PALETTE.slateText);
        cursorY -= 13.5;
      });
    }
  }

  // =========================================================================
  // 6. CONSISTENT BRANDED FOOTER ACROSS ALL PAGES
  // =========================================================================
  const totalPages = pages.length;
  const footerMeta = [brandName, brandHq, brandWebsite, brandEmail, brandPhone]
    .filter(Boolean)
    .join('  |  ');

  pages.forEach((pageCmds, idx) => {
    drawLine(pageCmds, MARGIN_X, 46, RIGHT_X, 46, PALETTE.borderLight, 0.75);
    drawText(
      pageCmds,
      truncateTextToWidth(footerMeta || brandName, 455, 7.6, true),
      MARGIN_X,
      32,
      7.6,
      true,
      PALETTE.inkAlt
    );
    drawText(
      pageCmds,
      truncateTextToWidth(`Candidate summary prepared by ${brandName}`, 455, 7.2, false),
      MARGIN_X,
      21,
      7.2,
      false,
      PALETTE.mutedText
    );
    drawText(
      pageCmds,
      `Page ${idx + 1} of ${totalPages}`,
      RIGHT_X,
      32,
      7.8,
      true,
      PALETTE.mutedText,
      'right'
    );
  });

  // =========================================================================
  // 7. ASSEMBLE STANDARDS-COMPLIANT PDF 1.4 STREAM
  // =========================================================================
  const objects: Array<Array<string | Uint8Array>> = [];
  const firstPageObjNum = hasLogo ? 6 : 5;
  objects.push(['<< /Type /Catalog /Pages 2 0 R >>']);

  const pageObjNums: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    pageObjNums.push(firstPageObjNum + i * 2);
  }
  objects.push([
    `<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`,
  ]);
  objects.push(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']);
  objects.push(['<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>']);

  if (hasLogo && logoAsset) {
    objects.push([
      `<< /Type /XObject /Subtype /Image /Width ${logoAsset.width} /Height ${logoAsset.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${logoAsset.jpegBytes.byteLength} >>\nstream\n`,
      logoAsset.jpegBytes,
      '\nendstream',
    ]);
  }

  const xObjectDict = hasLogo ? ' /XObject << /ImLogo 5 0 R >>' : '';
  pages.forEach((pageCmds) => {
    const pageIdx = objects.length + 1;
    const contentObjNum = pageIdx + 1;
    const streamBytes = asciiBytes(pageCmds.join('\n'));
    objects.push([
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >>${xObjectDict} >> /Contents ${contentObjNum} 0 R >>`,
    ]);
    objects.push([
      `<< /Length ${streamBytes.byteLength} >>\nstream\n`,
      streamBytes,
      '\nendstream',
    ]);
  });

  const chunks: BlobPart[] = [];
  let totalBytes = 0;
  const pushPart = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? asciiBytes(part) : part;
    chunks.push(bytes as BlobPart);
    totalBytes += bytes.byteLength;
  };

  // Standard PDF 1.4 binary header comment
  pushPart(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  const offsets: number[] = [0];
  objects.forEach((parts, idx) => {
    offsets.push(totalBytes);
    pushPart(`${idx + 1} 0 obj\n`);
    for (const part of parts) {
      pushPart(part);
    }
    pushPart('\nendobj\n');
  });

  const xrefStart = totalBytes;
  pushPart(`xref\n0 ${objects.length + 1}\n`);
  pushPart('0000000000 65535 f \n');
  for (let i = 1; i <= objects.length; i++) {
    pushPart(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  pushPart(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`);

  return new Blob(chunks, { type: 'application/pdf' });
}
