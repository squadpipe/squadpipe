/**
 * Extracts the numeric hourly rate from strings such as "$115/hr (C2C)",
 * "$90/hr (W2)", or "$100/hr (1099)" without concatenating contract-type digits.
 */
export function parseRateNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : fallback;
  }
  const cleaned = String(val ?? '')
    .replace(/(?:W-?2|C-?2-?C|1099)/gi, ' ')
    .replace(/,/g, '')
    .trim();
  const match = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!match) return fallback;
  const parsed = parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * Returns true if a string is a redacted/masked rate placeholder (e.g. "••••••", "****")
 * that must never be persisted to the database.
 */
export function isMaskedRatePlaceholder(val: unknown): boolean {
  const s = String(val ?? '').trim();
  if (!s) return false;
  return /[•●]/.test(s) || /^\*+(?:\s*\([^)]*\))?$/.test(s);
}

/**
 * Extracts a concise hourly rate display string (e.g. "£100/hr", "$95/hr (C2C)")
 * from raw resume/document text when present.
 */
export function extractRateFromResumeText(text?: unknown): string {
  const raw = String(text ?? '');
  if (!raw.trim()) return '';
  const hourlyMatch = raw.match(
    /([$£€₹]\s*\d{1,5}(?:\.\d{1,2})?\s*(?:\/\s*(?:hr|hour)|per\s+hour)\b(?:\s*\((?:W2|W-2|C2C|1099)\))?)/i
  );
  if (hourlyMatch) {
    return hourlyMatch[1].replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/').trim();
  }
  const labeledMatch = raw.match(
    /\b(?:Rate|Expected Rate|Target Rate)\s*[:\-]\s*([$£€₹]\s*\d{1,5}(?:\.\d{1,2})?(?:\s*\/\s*(?:hr|hour|day))?(?:\s*\((?:W2|W-2|C2C|1099)\))?)/i
  );
  if (labeledMatch) {
    return labeledMatch[1].replace(/\s+/g, ' ').replace(/\s*\/\s*/g, '/').trim();
  }
  return '';
}
