import { prisma } from '../config/prisma.config';
import { complianceService } from '../services/compliance.service';
import { smtpService } from '../services/smtp.service';
import { escapeHtml } from '../utils/cryptoSecret';
import { getConfiguredPlatformAdminEmails } from './platformAdminAuth.service';
import type { PlatformAdminAuditActor } from './platformAdmin.service';

export const ACCOUNT_REQUEST_TYPES = [
  'CUSTOM_QUOTE',
  'PLAN_ADJUSTMENT',
  'SWITCH_TO_AUTOMATIC',
  'BILLING_INVOICE',
  'GENERAL_SUPPORT',
] as const;

export type AccountRequestType = (typeof ACCOUNT_REQUEST_TYPES)[number];

export const ACCOUNT_REQUEST_STATUSES = [
  'OPEN',
  'IN_REVIEW',
  'COMPLETED',
  'DISMISSED',
] as const;

export type AccountRequestStatus = (typeof ACCOUNT_REQUEST_STATUSES)[number];

export const REQUEST_TYPE_LABELS: Record<AccountRequestType, string> = {
  CUSTOM_QUOTE: 'Custom Plan Quote',
  PLAN_ADJUSTMENT: 'Adjust Limits / Renewal',
  SWITCH_TO_AUTOMATIC: 'Switch to Self-Serve Billing',
  BILLING_INVOICE: 'Invoice / Contract Question',
  GENERAL_SUPPORT: 'Account Team Inquiry',
};

const MAX_REQUESTS_PER_24H = 10;

export interface RequestEmailNotificationResult {
  attempted: boolean;
  sent: boolean;
  recipient: string;
  messageId?: string;
  code?: string;
  error?: string;
}

const REQUEST_STATUS_EMAIL_LABELS: Record<AccountRequestStatus, { badge: string; headline: string; accentColor: string; bgColor: string }> = {
  OPEN: {
    badge: 'Open',
    headline: 'Request Reopened for Review',
    accentColor: '#1d4ed8',
    bgColor: '#eff6ff',
  },
  IN_REVIEW: {
    badge: 'In Review',
    headline: 'Your Request is Being Reviewed',
    accentColor: '#b45309',
    bgColor: '#fffbeb',
  },
  COMPLETED: {
    badge: 'Resolved',
    headline: 'Your Account Request Has Been Resolved',
    accentColor: '#047857',
    bgColor: '#ecfdf5',
  },
  DISMISSED: {
    badge: 'Closed',
    headline: 'Update on Your Account Request',
    accentColor: '#475569',
    bgColor: '#f8fafc',
  },
};

export interface AccountRequestReplyDto {
  id: string;
  requestId: string;
  authorType: 'CUSTOMER' | 'ADMIN' | 'SYSTEM';
  authorEmail: string;
  authorName: string | null;
  body: string;
  createdAt: string;
}

export interface AccountRequestDto {
  id: string;
  tenantId: string;
  requesterUserId: string | null;
  requesterEmail: string;
  requesterName: string | null;
  agencyName: string | null;
  requestType: AccountRequestType;
  requestTypeLabel: string;
  currentPlanCode: string | null;
  requestedSeats: number | null;
  requestedCandidates: number | null;
  requestedAiCredits: number | null;
  preferredInterval: string | null;
  contactPhone: string | null;
  message: string;
  status: AccountRequestStatus;
  adminNotes: string | null;
  resolvedByEmail: string | null;
  resolvedAt: string | null;
  replies: AccountRequestReplyDto[];
  createdAt: string;
  updatedAt: string;
}

export interface SubmitAccountRequestInput {
  requestType?: string;
  requestedSeats?: number | string | null;
  requestedCandidates?: number | string | null;
  requestedAiCredits?: number | string | null;
  preferredInterval?: string | null;
  contactPhone?: string | null;
  message?: string;
}

function createServiceError(statusCode: number, code: string, message: string) {
  const err: any = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function normalizeRequestType(raw: unknown): AccountRequestType {
  const normalized = String(raw || 'CUSTOM_QUOTE').trim().toUpperCase();
  if ((ACCOUNT_REQUEST_TYPES as readonly string[]).includes(normalized)) {
    return normalized as AccountRequestType;
  }
  throw createServiceError(
    400,
    'INVALID_REQUEST_TYPE',
    `Invalid requestType. Allowed values: ${ACCOUNT_REQUEST_TYPES.join(', ')}.`
  );
}

export function normalizeAccountRequestStatusPure(raw: unknown): AccountRequestStatus {
  const normalized = String(raw || '').trim().toUpperCase();
  if ((ACCOUNT_REQUEST_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as AccountRequestStatus;
  }
  throw createServiceError(
    400,
    'INVALID_REQUEST_STATUS',
    `Invalid status. Allowed values: ${ACCOUNT_REQUEST_STATUSES.join(', ')}.`
  );
}

function parseOptionalBoundedInt(
  raw: unknown,
  fieldLabel: string,
  maxValue: number
): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const numeric = typeof raw === 'string' ? Number(raw.trim()) : Number(raw);
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric) || numeric < 1 || numeric > maxValue) {
    throw createServiceError(
      400,
      'INVALID_REQUEST_QUOTA',
      `${fieldLabel} must be a whole number between 1 and ${maxValue.toLocaleString('en-US')}.`
    );
  }
  return numeric;
}

function normalizePreferredInterval(raw: unknown): string | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const clean = String(raw).trim().toLowerCase();
  if (clean === 'monthly' || clean === 'annual' || clean === 'custom') {
    return clean;
  }
  throw createServiceError(
    400,
    'INVALID_INTERVAL',
    'preferredInterval must be monthly, annual, or custom.'
  );
}

export function validateSubmitAccountRequestPure(input: SubmitAccountRequestInput): {
  requestType: AccountRequestType;
  requestedSeats: number | null;
  requestedCandidates: number | null;
  requestedAiCredits: number | null;
  preferredInterval: string | null;
  contactPhone: string | null;
  message: string;
} {
  const message = String(input.message || '').trim();
  if (message.length < 10) {
    throw createServiceError(
      400,
      'MESSAGE_TOO_SHORT',
      'Please include at least 10 characters describing what you need.'
    );
  }
  if (message.length > 4000) {
    throw createServiceError(
      400,
      'MESSAGE_TOO_LONG',
      'Message must be 4,000 characters or fewer.'
    );
  }

  const rawPhone = typeof input.contactPhone === 'string' ? input.contactPhone.trim() : '';
  if (rawPhone.length > 60) {
    throw createServiceError(
      400,
      'INVALID_CONTACT_PHONE',
      'Contact phone or Handle must be 60 characters or fewer.'
    );
  }

  return {
    requestType: normalizeRequestType(input.requestType),
    requestedSeats: parseOptionalBoundedInt(input.requestedSeats, 'Requested seats', 100_000),
    requestedCandidates: parseOptionalBoundedInt(
      input.requestedCandidates,
      'Requested candidates',
      10_000_000
    ),
    requestedAiCredits: parseOptionalBoundedInt(
      input.requestedAiCredits,
      'Requested monthly AI credits',
      100_000_000
    ),
    preferredInterval: normalizePreferredInterval(input.preferredInterval),
    contactPhone: rawPhone || null,
    message,
  };
}

export function serializeAccountRequest(row: {
  id: string;
  tenantId: string;
  requesterUserId: string | null;
  requesterEmail: string;
  requesterName: string | null;
  agencyName: string | null;
  requestType: string;
  currentPlanCode: string | null;
  requestedSeats: number | null;
  requestedCandidates: number | null;
  requestedAiCredits: number | null;
  preferredInterval: string | null;
  contactPhone: string | null;
  message: string;
  status: string;
  adminNotes: string | null;
  resolvedByEmail: string | null;
  resolvedAt: Date | null;
  replies?: Array<{
    id: string;
    requestId: string;
    authorType: string;
    authorEmail: string;
    authorName: string | null;
    body: string;
    createdAt: Date;
  }>;
  createdAt: Date;
  updatedAt: Date;
}): AccountRequestDto {
  const typeKey = (ACCOUNT_REQUEST_TYPES as readonly string[]).includes(row.requestType)
    ? (row.requestType as AccountRequestType)
    : 'CUSTOM_QUOTE';
  const statusKey = (ACCOUNT_REQUEST_STATUSES as readonly string[]).includes(row.status)
    ? (row.status as AccountRequestStatus)
    : 'OPEN';

  const replies: AccountRequestReplyDto[] = Array.isArray(row.replies)
    ? [...row.replies]
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
        .map((r) => ({
          id: r.id,
          requestId: r.requestId,
          authorType:
            r.authorType === 'ADMIN' || r.authorType === 'SYSTEM' ? r.authorType : 'CUSTOMER',
          authorEmail: r.authorEmail,
          authorName: r.authorName ?? null,
          body: r.body,
          createdAt:
            r.createdAt instanceof Date
              ? r.createdAt.toISOString()
              : new Date(r.createdAt).toISOString(),
        }))
    : [];

  return {
    id: row.id,
    tenantId: row.tenantId,
    requesterUserId: row.requesterUserId,
    requesterEmail: row.requesterEmail,
    requesterName: row.requesterName,
    agencyName: row.agencyName,
    requestType: typeKey,
    requestTypeLabel: REQUEST_TYPE_LABELS[typeKey],
    currentPlanCode: row.currentPlanCode,
    requestedSeats: row.requestedSeats,
    requestedCandidates: row.requestedCandidates,
    requestedAiCredits: row.requestedAiCredits,
    preferredInterval: row.preferredInterval,
    contactPhone: row.contactPhone,
    message: row.message,
    status: statusKey,
    adminNotes: row.adminNotes,
    resolvedByEmail: row.resolvedByEmail,
    resolvedAt: row.resolvedAt ? row.resolvedAt.toISOString() : null,
    replies,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

async function notifyPlatformAdminsOfCustomerReply(
  dto: AccountRequestDto,
  replyBody: string,
  eventKind: 'REPLY' | 'REOPEN'
): Promise<void> {
  const recipients = getConfiguredPlatformAdminEmails();
  if (recipients.length === 0) return;

  const agencyLabel = dto.agencyName || dto.tenantId;
  const ticketRef = `#REQ-${dto.id.slice(-6).toUpperCase()}`;
  const subject =
    eventKind === 'REOPEN'
      ? `[SquadPipe Help Desk] Ticket Reopened (${ticketRef}) — ${agencyLabel}`
      : `[SquadPipe Help Desk] Customer Reply (${ticketRef}) — ${agencyLabel}`;

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; line-height: 1.5;">
      <h2 style="margin: 0 0 12px 0; font-size: 16px;">${
        eventKind === 'REOPEN' ? 'Customer Reopened Ticket' : 'New Customer Reply on Support Ticket'
      } ${escapeHtml(ticketRef)}</h2>
      <p style="margin: 0 0 8px 0;">
        <strong>Workspace:</strong> ${escapeHtml(agencyLabel)} (<code>${escapeHtml(dto.tenantId)}</code>)<br/>
        <strong>From:</strong> ${escapeHtml(dto.requesterName || dto.requesterEmail)} &lt;${escapeHtml(dto.requesterEmail)}&gt;<br/>
        <strong>Topic:</strong> ${escapeHtml(dto.requestTypeLabel)}<br/>
        <strong>Current Status:</strong> ${escapeHtml(dto.status)}
      </p>
      <div style="padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; white-space: pre-wrap;">${escapeHtml(replyBody)}</div>
      <p style="margin-top: 12px; font-size: 12px; color: #64748b;">Open the SquadPipe Platform Admin Console (&rarr; Customer Requests) to respond.</p>
    </div>
  `;

  await Promise.allSettled(
    recipients.map((to) =>
      smtpService.sendMail({
        to,
        subject,
        html,
        tenantId: 'platform',
        replyTo: dto.requesterEmail,
      })
    )
  );
}

async function notifyPlatformAdminsOfRequest(dto: AccountRequestDto): Promise<void> {
  const recipients = getConfiguredPlatformAdminEmails();
  if (recipients.length === 0) return;

  const agencyLabel = dto.agencyName || dto.tenantId;
  const subject = `[SquadPipe Account Request] ${dto.requestTypeLabel} — ${agencyLabel}`;
  const quotaLines = [
    dto.requestedSeats != null ? `<li><strong>Seats:</strong> ${dto.requestedSeats}</li>` : '',
    dto.requestedCandidates != null
      ? `<li><strong>Candidates:</strong> ${dto.requestedCandidates.toLocaleString('en-US')}</li>`
      : '',
    dto.requestedAiCredits != null
      ? `<li><strong>Monthly AI Credits:</strong> ${dto.requestedAiCredits.toLocaleString('en-US')}</li>`
      : '',
    dto.preferredInterval
      ? `<li><strong>Preferred Cycle:</strong> ${escapeHtml(dto.preferredInterval)}</li>`
      : '',
    dto.contactPhone ? `<li><strong>Phone / Contact:</strong> ${escapeHtml(dto.contactPhone)}</li>` : '',
  ]
    .filter(Boolean)
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; line-height: 1.5;">
      <h2 style="margin: 0 0 12px 0; font-size: 16px;">New Customer Account Request</h2>
      <p style="margin: 0 0 8px 0;">
        <strong>Workspace:</strong> ${escapeHtml(agencyLabel)} (<code>${escapeHtml(dto.tenantId)}</code>)<br/>
        <strong>Requester:</strong> ${escapeHtml(dto.requesterName || dto.requesterEmail)} &lt;${escapeHtml(dto.requesterEmail)}&gt;<br/>
        <strong>Category:</strong> ${escapeHtml(dto.requestTypeLabel)}<br/>
        <strong>Current Plan:</strong> ${escapeHtml(dto.currentPlanCode || 'unknown')}
      </p>
      ${quotaLines ? `<ul style="margin: 8px 0 12px 18px; padding: 0;">${quotaLines}</ul>` : ''}
      <div style="padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; white-space: pre-wrap;">${escapeHtml(dto.message)}</div>
      <p style="margin-top: 12px; font-size: 12px; color: #64748b;">Open the SquadPipe Platform Admin Console (&rarr; Customer Requests) to review and configure this workspace.</p>
    </div>
  `;

  await Promise.allSettled(
    recipients.map((to) =>
      smtpService.sendMail({
        to,
        recipientName: 'SquadPipe Platform Admin',
        subject,
        html,
        tenantId: dto.tenantId,
        replyTo: dto.requesterEmail,
      })
    )
  );
}

async function notifyRequesterOfStatusUpdate(
  dto: AccountRequestDto,
  actorEmail: string
): Promise<RequestEmailNotificationResult> {
  const statusMeta = REQUEST_STATUS_EMAIL_LABELS[dto.status] || REQUEST_STATUS_EMAIL_LABELS.COMPLETED;
  const ticketRef = `#REQ-${dto.id.slice(0, 8).toUpperCase()}`;
  const agencyLabel = dto.agencyName || dto.tenantId;
  const replyToEmail = getConfiguredPlatformAdminEmails()[0] || actorEmail;

  const subject =
    dto.status === 'COMPLETED'
      ? `[SquadPipe Support] Resolved (${ticketRef}): ${dto.requestTypeLabel} — ${agencyLabel}`
      : dto.status === 'IN_REVIEW'
        ? `[SquadPipe Support] In Progress (${ticketRef}): ${dto.requestTypeLabel} — ${agencyLabel}`
        : `[SquadPipe Support] Ticket Update (${ticketRef}): ${dto.requestTypeLabel} — ${agencyLabel}`;

  const quotaLines = [
    dto.requestedSeats != null ? `<li><strong>Seats:</strong> ${dto.requestedSeats}</li>` : '',
    dto.requestedCandidates != null
      ? `<li><strong>Candidates:</strong> ${dto.requestedCandidates.toLocaleString('en-US')}</li>`
      : '',
    dto.requestedAiCredits != null
      ? `<li><strong>Monthly AI Credits:</strong> ${dto.requestedAiCredits.toLocaleString('en-US')}</li>`
      : '',
    dto.preferredInterval
      ? `<li><strong>Billing Cycle:</strong> ${escapeHtml(dto.preferredInterval)}</li>`
      : '',
  ]
    .filter(Boolean)
    .join('');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; line-height: 1.55; max-width: 600px; margin: 0 auto;">
      <div style="border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #ffffff;">
        <div style="padding: 20px 24px; background: #0f172a; color: #ffffff;">
          <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #94a3b8;">
            SquadPipe Account Team · ${escapeHtml(ticketRef)}
          </div>
          <h2 style="margin: 6px 0 0 0; font-size: 18px; font-weight: 700; color: #ffffff;">
            ${escapeHtml(statusMeta.headline)}
          </h2>
        </div>
        <div style="padding: 22px 24px;">
          <p style="margin: 0 0 14px 0; font-size: 13px; color: #334155;">
            Hello ${escapeHtml(dto.requesterName || 'there')},
          </p>
          <p style="margin: 0 0 16px 0; font-size: 13px; color: #334155;">
            There is an update on your <strong>${escapeHtml(dto.requestTypeLabel)}</strong> ticket for <strong>${escapeHtml(agencyLabel)}</strong>:
          </p>
          <div style="margin-bottom: 16px;">
            <span style="display: inline-block; padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700; color: ${statusMeta.accentColor}; background: ${statusMeta.bgColor}; border: 1px solid ${statusMeta.accentColor}33;">
              Status: ${escapeHtml(statusMeta.badge)}
            </span>
          </div>
          ${
            dto.adminNotes
              ? `<div style="margin: 0 0 16px 0; padding: 14px 16px; border-radius: 10px; background: ${statusMeta.bgColor}; border: 1px solid ${statusMeta.accentColor}44;">
                  <div style="font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; color: ${statusMeta.accentColor}; margin-bottom: 6px;">
                    Message from SquadPipe Account Team
                  </div>
                  <div style="font-size: 13px; color: #0f172a; white-space: pre-wrap;">${escapeHtml(dto.adminNotes)}</div>
                </div>`
              : ''
          }
          <div style="padding: 12px 14px; border-radius: 8px; background: #f8fafc; border: 1px solid #e2e8f0; margin-bottom: 16px;">
            <div style="font-size: 11px; font-weight: 600; color: #64748b; margin-bottom: 6px;">Original Request (${escapeHtml(ticketRef)})</div>
            ${quotaLines ? `<ul style="margin: 0 0 8px 18px; padding: 0; font-size: 12px; color: #334155;">${quotaLines}</ul>` : ''}
            <div style="font-size: 12px; color: #475569; white-space: pre-wrap;">${escapeHtml(dto.message)}</div>
          </div>
          <p style="margin: 0; font-size: 12px; color: #64748b;">
            You can view updated limits and ticket notes anytime under <strong>Settings &rarr; Billing &amp; Plans</strong> in SquadPipe. Simply reply to this email if you need anything else.
          </p>
        </div>
      </div>
    </div>
  `;

  try {
    const res = await smtpService.sendMail({
      to: dto.requesterEmail,
      recipientName: dto.requesterName || undefined,
      subject,
      html,
      tenantId: dto.tenantId,
      replyTo: replyToEmail,
    });
    return {
      attempted: true,
      sent: Boolean(res?.success),
      recipient: dto.requesterEmail,
      ...(res?.messageId ? { messageId: res.messageId } : {}),
      ...(res?.code ? { code: res.code } : {}),
      ...(res?.error ? { error: res.error } : {}),
    };
  } catch (err: any) {
    return {
      attempted: true,
      sent: false,
      recipient: dto.requesterEmail,
      error: err?.message || 'SMTP transmission failed',
    };
  }
}

export class TenantAccountRequestService {
  async submitCustomerRequest(params: {
    tenantId: string;
    userId?: string | null;
    userEmail: string;
    userName?: string | null;
    agencyName?: string | null;
    ipAddress?: string | null;
    userAgent?: string | null;
    input: SubmitAccountRequestInput;
  }): Promise<AccountRequestDto> {
    const cleanEmail = String(params.userEmail || '').trim().toLowerCase();
    if (!cleanEmail) {
      throw createServiceError(400, 'MISSING_USER_EMAIL', 'Requester email is required.');
    }

    const validated = validateSubmitAccountRequestPure(params.input);

    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const recentCount = await prisma.tenantAccountRequest.count({
      where: {
        tenantId: params.tenantId,
        createdAt: { gte: dayAgo },
      },
    });

    if (recentCount >= MAX_REQUESTS_PER_24H) {
      throw createServiceError(
        429,
        'ACCOUNT_REQUEST_RATE_LIMITED',
        'Daily request limit reached for this workspace. Please wait before submitting another request.'
      );
    }

    const [sub, user] = await Promise.all([
      prisma.tenantSubscription.findUnique({
        where: { tenantId: params.tenantId },
        include: { plan: { select: { code: true } } },
      }),
      params.userId
        ? prisma.user.findUnique({
            where: { id: params.userId },
            select: { fullName: true, agencyName: true },
          })
        : Promise.resolve(null),
    ]);

    const currentPlanCode = sub?.customPlanName
      ? `${sub.plan?.code || 'custom'} (${sub.customPlanName})`
      : sub?.plan?.code || 'free';
    const requesterName = (params.userName || user?.fullName || '').trim() || null;
    const agencyName = (params.agencyName || user?.agencyName || '').trim() || null;

    const created = await prisma.tenantAccountRequest.create({
      data: {
        tenantId: params.tenantId,
        requesterUserId: params.userId || null,
        requesterEmail: cleanEmail,
        requesterName,
        agencyName,
        requestType: validated.requestType,
        currentPlanCode,
        requestedSeats: validated.requestedSeats,
        requestedCandidates: validated.requestedCandidates,
        requestedAiCredits: validated.requestedAiCredits,
        preferredInterval: validated.preferredInterval,
        contactPhone: validated.contactPhone,
        message: validated.message,
        status: 'OPEN',
      },
    });

    const dto = serializeAccountRequest(created);

    await complianceService.recordSecurityAuditEvent({
      tenantId: params.tenantId,
      actorUserId: params.userId || null,
      actorEmail: cleanEmail,
      actorRole: 'ADMINISTRATOR',
      action: 'CUSTOMER_ACCOUNT_REQUEST_SUBMITTED',
      targetType: 'TENANT_ACCOUNT_REQUEST',
      targetId: dto.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: {
        requestType: dto.requestType,
        preferredInterval: dto.preferredInterval,
        requestedSeats: dto.requestedSeats,
        requestedCandidates: dto.requestedCandidates,
        requestedAiCredits: dto.requestedAiCredits,
      },
    });

    notifyPlatformAdminsOfRequest(dto).catch((err) => {
      console.warn('[TenantAccountRequest] Failed to email platform admins:', err?.message || err);
    });

    return dto;
  }

  async listRequestsForTenant(
    tenantId: string,
    limit: number = 50,
    options?: { requesterUserId?: string | null }
  ): Promise<AccountRequestDto[]> {
    const safeLimit = Math.max(1, Math.min(100, Math.floor(limit || 50)));
    const where: Record<string, any> = { tenantId };
    if (options?.requesterUserId) {
      where.requesterUserId = options.requesterUserId;
    }
    const rows = await prisma.tenantAccountRequest.findMany({
      where,
      include: { replies: { orderBy: { createdAt: 'asc' } } },
      orderBy: { createdAt: 'desc' },
      take: safeLimit,
    });
    return rows.map(serializeAccountRequest);
  }

  async listRequestsForAdmin(params: {
    status?: string;
    requestType?: string;
    tenantId?: string;
    search?: string;
    page?: number;
    limit?: number;
  } = {}) {
    const limit = Math.max(1, Math.min(100, Math.floor(params.limit || 25)));
    const page = Math.max(1, Math.floor(params.page || 1));
    const offset = (page - 1) * limit;

    const where: Record<string, any> = {};
    const statusRaw = String(params.status || '').trim().toUpperCase();
    if (statusRaw && statusRaw !== 'ALL') {
      where.status = normalizeAccountRequestStatusPure(statusRaw);
    }
    const typeRaw = String(params.requestType || '').trim().toUpperCase();
    if (typeRaw && typeRaw !== 'ALL') {
      where.requestType = normalizeRequestType(typeRaw);
    }
    if (params.tenantId?.trim()) {
      where.tenantId = params.tenantId.trim();
    }
    const search = String(params.search || '').trim();
    if (search) {
      where.OR = [
        { id: { contains: search, mode: 'insensitive' } },
        { tenantId: { contains: search, mode: 'insensitive' } },
        { requesterEmail: { contains: search, mode: 'insensitive' } },
        { requesterName: { contains: search, mode: 'insensitive' } },
        { agencyName: { contains: search, mode: 'insensitive' } },
        { message: { contains: search, mode: 'insensitive' } },
      ];
    }

    const [total, items, openCount, inReviewCount, completedCount, dismissedCount] = await Promise.all([
      prisma.tenantAccountRequest.count({ where }),
      prisma.tenantAccountRequest.findMany({
        where,
        include: { replies: { orderBy: { createdAt: 'asc' } } },
        orderBy: [{ createdAt: 'desc' }],
        skip: offset,
        take: limit,
      }),
      prisma.tenantAccountRequest.count({ where: { status: 'OPEN' } }),
      prisma.tenantAccountRequest.count({ where: { status: 'IN_REVIEW' } }),
      prisma.tenantAccountRequest.count({ where: { status: 'COMPLETED' } }),
      prisma.tenantAccountRequest.count({ where: { status: 'DISMISSED' } }),
    ]);

    const totalAll = openCount + inReviewCount + completedCount + dismissedCount;

    return {
      items: items.map(serializeAccountRequest),
      counts: {
        open: openCount,
        inReview: inReviewCount,
        completed: completedCount,
        dismissed: dismissedCount,
        total: totalAll,
        actionable: openCount + inReviewCount,
      },
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  async updateRequestStatus(
    requestId: string,
    input: {
      status?: string;
      adminNotes?: string | null;
      notifyRequester?: boolean;
    },
    actor: PlatformAdminAuditActor
  ): Promise<{
    request: AccountRequestDto;
    emailNotification: RequestEmailNotificationResult;
  }> {
    const existing = await prisma.tenantAccountRequest.findUnique({
      where: { id: requestId },
      include: { replies: { orderBy: { createdAt: 'asc' } } },
    });
    if (!existing) {
      throw createServiceError(404, 'REQUEST_NOT_FOUND', 'Account request not found.');
    }

    const nextStatus =
      input.status !== undefined
        ? normalizeAccountRequestStatusPure(input.status)
        : normalizeAccountRequestStatusPure(existing.status);

    const hasNotesUpdate = input.adminNotes !== undefined;
    const cleanNotes =
      hasNotesUpdate
        ? typeof input.adminNotes === 'string' && input.adminNotes.trim().length > 0
          ? input.adminNotes.trim().slice(0, 2000)
          : null
        : existing.adminNotes;

    const isResolved = nextStatus === 'COMPLETED' || nextStatus === 'DISMISSED';

    const existingReplies = Array.isArray((existing as any).replies) ? (existing as any).replies : [];
    const lastReply = existingReplies.length > 0 ? existingReplies[existingReplies.length - 1] : null;
    const shouldAppendAdminReply =
      hasNotesUpdate &&
      Boolean(cleanNotes) &&
      (cleanNotes !== existing.adminNotes ||
        !lastReply ||
        lastReply.authorType !== 'ADMIN' ||
        lastReply.body !== cleanNotes);

    let createdReply: any = null;
    if (
      shouldAppendAdminReply &&
      typeof (prisma as any).tenantAccountRequestReply?.create === 'function'
    ) {
      createdReply = await (prisma as any).tenantAccountRequestReply.create({
        data: {
          requestId,
          authorType: 'ADMIN',
          authorEmail: actor.actorEmail,
          authorName: null,
          body: cleanNotes,
        },
      });
    }

    const updated = await prisma.tenantAccountRequest.update({
      where: { id: requestId },
      data: {
        status: nextStatus,
        adminNotes: cleanNotes,
        resolvedByEmail: isResolved ? actor.actorEmail : null,
        resolvedAt: isResolved ? new Date() : null,
      },
      include: { replies: { orderBy: { createdAt: 'asc' } } },
    });

    const combinedRow = createdReply && !Array.isArray((updated as any).replies)
      ? { ...updated, replies: [...existingReplies, createdReply] }
      : updated;

    const dto = serializeAccountRequest(combinedRow);

    const shouldNotify =
      typeof input.notifyRequester === 'boolean'
        ? input.notifyRequester
        : nextStatus === 'COMPLETED';

    const emailNotification: RequestEmailNotificationResult = shouldNotify
      ? await notifyRequesterOfStatusUpdate(dto, actor.actorEmail)
      : {
          attempted: false,
          sent: false,
          recipient: dto.requesterEmail,
        };

    await complianceService.recordSecurityAuditEvent({
      tenantId: updated.tenantId,
      actorEmail: actor.actorEmail,
      actorRole: actor.actorRole || 'PLATFORM_ADMIN',
      action: 'PLATFORM_ADMIN_REQUEST_UPDATED',
      targetType: 'TENANT_ACCOUNT_REQUEST',
      targetId: updated.id,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      metadata: {
        previousStatus: existing.status,
        nextStatus,
        requestType: updated.requestType,
        hasAdminNotes: Boolean(cleanNotes),
        emailAttempted: emailNotification.attempted,
        emailSent: emailNotification.sent,
      },
    });

    return {
      request: dto,
      emailNotification,
    };
  }

  async replyToTicketByCustomer(params: {
    tenantId: string;
    requestId: string;
    userId?: string | null;
    userEmail: string;
    userName?: string | null;
    isAdmin?: boolean;
    message: string;
    reopenIfClosed?: boolean;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<{ request: AccountRequestDto; reopened: boolean }> {
    const cleanEmail = String(params.userEmail || '').trim().toLowerCase();
    if (!cleanEmail) {
      throw createServiceError(400, 'MISSING_USER_EMAIL', 'User email is required.');
    }

    const body = String(params.message || '').trim();
    if (body.length < 2) {
      throw createServiceError(
        400,
        'INVALID_REPLY_MESSAGE',
        'Please write a reply message (at least 2 characters).'
      );
    }
    if (body.length > 4000) {
      throw createServiceError(
        400,
        'REPLY_TOO_LONG',
        'Reply must be 4,000 characters or fewer.'
      );
    }

    const existing = await prisma.tenantAccountRequest.findUnique({
      where: { id: params.requestId },
      include: { replies: { orderBy: { createdAt: 'asc' } } },
    });
    if (!existing || existing.tenantId !== params.tenantId) {
      throw createServiceError(404, 'REQUEST_NOT_FOUND', 'Support ticket not found.');
    }

    const isOwner =
      Boolean(params.userId && existing.requesterUserId === params.userId) ||
      existing.requesterEmail.toLowerCase() === cleanEmail;
    if (!params.isAdmin && !isOwner) {
      throw createServiceError(
        403,
        'FORBIDDEN_TICKET_ACCESS',
        'You do not have permission to reply to this support ticket.'
      );
    }

    const wasClosed = existing.status === 'COMPLETED' || existing.status === 'DISMISSED';
    const shouldReopen = wasClosed && params.reopenIfClosed !== false;
    const nextStatus = shouldReopen ? 'OPEN' : existing.status;

    const existingReplies = Array.isArray((existing as any).replies) ? (existing as any).replies : [];
    let createdReply: any = null;
    if (typeof (prisma as any).tenantAccountRequestReply?.create === 'function') {
      createdReply = await (prisma as any).tenantAccountRequestReply.create({
        data: {
          requestId: existing.id,
          authorType: 'CUSTOMER',
          authorEmail: cleanEmail,
          authorName: params.userName?.trim() || null,
          body,
        },
      });
    }

    const updated = await prisma.tenantAccountRequest.update({
      where: { id: existing.id },
      data: {
        status: nextStatus,
        ...(shouldReopen ? { resolvedByEmail: null, resolvedAt: null } : {}),
      },
      include: { replies: { orderBy: { createdAt: 'asc' } } },
    });

    const combinedRow =
      createdReply && !Array.isArray((updated as any).replies)
        ? { ...updated, replies: [...existingReplies, createdReply] }
        : updated;

    const dto = serializeAccountRequest(combinedRow);

    await complianceService.recordSecurityAuditEvent({
      tenantId: params.tenantId,
      actorUserId: params.userId || null,
      actorEmail: cleanEmail,
      actorRole: params.isAdmin ? 'ADMINISTRATOR' : 'MEMBER',
      action: shouldReopen
        ? 'CUSTOMER_ACCOUNT_REQUEST_REOPENED'
        : 'CUSTOMER_ACCOUNT_REQUEST_REPLIED',
      targetType: 'TENANT_ACCOUNT_REQUEST',
      targetId: dto.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: {
        previousStatus: existing.status,
        nextStatus,
        reopened: shouldReopen,
      },
    });

    notifyPlatformAdminsOfCustomerReply(dto, body, shouldReopen ? 'REOPEN' : 'REPLY').catch(
      (err) => {
        console.warn('[TenantAccountRequest] Failed to email admins of reply:', err?.message || err);
      }
    );

    return { request: dto, reopened: shouldReopen };
  }

  async reopenTicketByCustomer(params: {
    tenantId: string;
    requestId: string;
    userId?: string | null;
    userEmail: string;
    userName?: string | null;
    isAdmin?: boolean;
    reason?: string;
    ipAddress?: string | null;
    userAgent?: string | null;
  }): Promise<AccountRequestDto> {
    const cleanEmail = String(params.userEmail || '').trim().toLowerCase();
    if (!cleanEmail) {
      throw createServiceError(400, 'MISSING_USER_EMAIL', 'User email is required.');
    }

    const existing = await prisma.tenantAccountRequest.findUnique({
      where: { id: params.requestId },
      include: { replies: { orderBy: { createdAt: 'asc' } } },
    });
    if (!existing || existing.tenantId !== params.tenantId) {
      throw createServiceError(404, 'REQUEST_NOT_FOUND', 'Support ticket not found.');
    }

    const isOwner =
      Boolean(params.userId && existing.requesterUserId === params.userId) ||
      existing.requesterEmail.toLowerCase() === cleanEmail;
    if (!params.isAdmin && !isOwner) {
      throw createServiceError(
        403,
        'FORBIDDEN_TICKET_ACCESS',
        'You do not have permission to reopen this support ticket.'
      );
    }

    const cleanReason = typeof params.reason === 'string' ? params.reason.trim().slice(0, 4000) : '';
    const wasClosed = existing.status === 'COMPLETED' || existing.status === 'DISMISSED';
    if (!wasClosed && !cleanReason) {
      return serializeAccountRequest(existing);
    }

    const noteBody = cleanReason || 'Reopened ticket for follow-up.';
    const existingReplies = Array.isArray((existing as any).replies) ? (existing as any).replies : [];
    let createdReply: any = null;
    if (typeof (prisma as any).tenantAccountRequestReply?.create === 'function') {
      createdReply = await (prisma as any).tenantAccountRequestReply.create({
        data: {
          requestId: existing.id,
          authorType: cleanReason ? 'CUSTOMER' : 'SYSTEM',
          authorEmail: cleanEmail,
          authorName: params.userName?.trim() || null,
          body: noteBody,
        },
      });
    }

    const updated = await prisma.tenantAccountRequest.update({
      where: { id: existing.id },
      data: {
        status: 'OPEN',
        resolvedByEmail: null,
        resolvedAt: null,
      },
      include: { replies: { orderBy: { createdAt: 'asc' } } },
    });

    const combinedRow =
      createdReply && !Array.isArray((updated as any).replies)
        ? { ...updated, replies: [...existingReplies, createdReply] }
        : updated;

    const dto = serializeAccountRequest(combinedRow);

    await complianceService.recordSecurityAuditEvent({
      tenantId: params.tenantId,
      actorUserId: params.userId || null,
      actorEmail: cleanEmail,
      actorRole: params.isAdmin ? 'ADMINISTRATOR' : 'MEMBER',
      action: 'CUSTOMER_ACCOUNT_REQUEST_REOPENED',
      targetType: 'TENANT_ACCOUNT_REQUEST',
      targetId: dto.id,
      ipAddress: params.ipAddress,
      userAgent: params.userAgent,
      metadata: {
        previousStatus: existing.status,
        nextStatus: 'OPEN',
        hasReason: Boolean(cleanReason),
      },
    });

    notifyPlatformAdminsOfCustomerReply(dto, noteBody, 'REOPEN').catch((err) => {
      console.warn('[TenantAccountRequest] Failed to email admins of reopen:', err?.message || err);
    });

    return dto;
  }
}

export const tenantAccountRequestService = new TenantAccountRequestService();
