import { Request, Response, NextFunction } from 'express';

export const maskFinancialRecord = (record: any, mode: 'mask' | 'clear' = 'mask'): any => {
  if (!record || typeof record !== 'object') return record;

  if (record instanceof Date) {
    return isNaN(record.getTime()) ? null : record.toISOString();
  }

  if (Array.isArray(record)) {
    return record.map((item) => maskFinancialRecord(item, mode));
  }

  // Preserve custom class instances (such as Prisma Decimal) via toJSON()
  if (record.constructor && record.constructor.name !== 'Object' && typeof record.toJSON === 'function') {
    return record.toJSON();
  }

  const masked: Record<string, any> = { ...record };
  const hiddenRateString = mode === 'clear' ? '' : '••••••';

  if ('hourlyRateW2' in masked) masked.hourlyRateW2 = null;
  if ('hourlyRateC2c' in masked) masked.hourlyRateC2c = null;
  if ('hourlyRateDisplay' in masked) masked.hourlyRateDisplay = hiddenRateString;
  if ('hourlyRate' in masked) masked.hourlyRate = hiddenRateString;
  if ('hourly_rate' in masked) masked.hourly_rate = hiddenRateString;
  if ('submittedRate' in masked && masked.submittedRate) masked.submittedRate = hiddenRateString;
  if ('billRate' in masked) masked.billRate = 0;
  if ('payRate' in masked) masked.payRate = 0;
  if ('targetBillRate' in masked) masked.targetBillRate = 0;
  if ('targetPayRate' in masked) masked.targetPayRate = 0;
  if ('target_bill_rate' in masked) masked.target_bill_rate = 0;
  if ('target_pay_rate' in masked) masked.target_pay_rate = 0;
  if ('maxBillRate' in masked) masked.maxBillRate = 0;
  if ('hourlySpread' in masked) masked.hourlySpread = 0;
  if ('marginPct' in masked) masked.marginPct = 0;
  if ('billing' in masked) masked.billing = hiddenRateString;
  if ('totalMonthlyGrossProfit' in masked) masked.totalMonthlyGrossProfit = 0;
  if ('avgHourlyMarginSpread' in masked) masked.avgHourlyMarginSpread = '0.00';
  if ('avgMarginPercent' in masked) masked.avgMarginPercent = '0.0';

  // Recursively process nested relations
  for (const key of Object.keys(masked)) {
    const val = masked[key];
    if (val instanceof Date) {
      masked[key] = isNaN(val.getTime()) ? null : val.toISOString();
    } else if (typeof val === 'object' && val !== null) {
      masked[key] = maskFinancialRecord(val, mode);
    }
  }

  return masked;
};

export const rateMaskMiddleware = (req: Request, res: Response, next: NextFunction) => {
  if (req.user) {
    res.setHeader('X-User-Role', req.user.role);
    res.setHeader('X-Rate-Masked', String(Boolean(req.user.rateMasked)));
  }

  const isIntakeParseRoute =
    req.path === '/parse-resume' ||
    req.path === '/parse-email' ||
    String(req.originalUrl || '').includes('/parse-resume') ||
    String(req.originalUrl || '').includes('/parse-email');

  const originalJson = res.json;

  res.json = function (body: any) {
    if (req.user && req.user.rateMasked && body) {
      const mode = isIntakeParseRoute ? 'clear' : 'mask';
      if (body.data) {
        body.data = maskFinancialRecord(body.data, mode);
      } else {
        body = maskFinancialRecord(body, mode);
      }
    }
    return originalJson.call(this, body);
  };

  next();
};

