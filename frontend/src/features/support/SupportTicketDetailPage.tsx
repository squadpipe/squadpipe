import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronUp,
  Clock,
  LifeBuoy,
  Phone,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { DetailBreadcrumb } from '../../components/shared/DetailPageShell';
import { StatusBadge } from '../../components/shared/StatusBadge';
import type {
  AccountRequestRecord,
  AccountRequestReplyRecord,
  AccountRequestStatus,
} from '../usage/billingTypes';

const MESSAGES_PER_PAGE = 15;

export const SUPPORT_STATUS_BADGE_MAP: Record<
  AccountRequestStatus,
  { label: string; tone: 'brand' | 'amber' | 'emerald' | 'slate' }
> = {
  OPEN: { label: 'Open', tone: 'brand' },
  IN_REVIEW: { label: 'In Review', tone: 'amber' },
  COMPLETED: { label: 'Resolved', tone: 'emerald' },
  DISMISSED: { label: 'Closed', tone: 'slate' },
};

export function formatSupportTicketCode(id: string): string {
  return `#REQ-${id.slice(-6).toUpperCase()}`;
}

export function getSupportQuotaChips(req: AccountRequestRecord): string[] {
  const chips: string[] = [];
  if (req.requestedSeats !== null && req.requestedSeats !== undefined) {
    chips.push(`${req.requestedSeats.toLocaleString()} seats`);
  }
  if (req.requestedCandidates !== null && req.requestedCandidates !== undefined) {
    chips.push(`${req.requestedCandidates.toLocaleString()} candidates`);
  }
  if (req.requestedAiCredits !== null && req.requestedAiCredits !== undefined) {
    chips.push(`${req.requestedAiCredits.toLocaleString()} AI/mo`);
  }
  if (req.preferredInterval) {
    chips.push(`${req.preferredInterval} cycle`);
  }
  return chips;
}

export function getSupportConversationEntries(
  req: AccountRequestRecord
): AccountRequestReplyRecord[] {
  if (Array.isArray(req.replies) && req.replies.length > 0) {
    return req.replies;
  }
  if (req.adminNotes && req.adminNotes.trim()) {
    return [
      {
        id: `legacy_${req.id}`,
        requestId: req.id,
        authorType: 'ADMIN',
        authorEmail: req.resolvedByEmail || 'SquadPipe Account Team',
        authorName: null,
        body: req.adminNotes,
        createdAt: req.resolvedAt || req.updatedAt,
      },
    ];
  }
  return [];
}

function formatDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatTimeOnly(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
}

function formatDayGroup(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const todayKey = now.toDateString();
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (d.toDateString() === todayKey) return 'Today';
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

interface UnifiedThreadMessage {
  id: string;
  senderKind: 'CUSTOMER' | 'TEAM' | 'SYSTEM';
  senderLabel: string;
  body: string;
  createdAt: string;
}

interface SupportTicketDetailPageProps {
  ticket: AccountRequestRecord;
  currentPlanLabel: string;
  refreshing: boolean;
  replyDraft: string;
  replyBusy: boolean;
  reopenBusy: boolean;
  actionError: string | null;
  onReplyDraftChange: (value: string) => void;
  onSendReply: (e?: React.FormEvent) => void;
  onReopenTicket: () => void;
  onRefresh: () => void;
  onBack: () => void;
}

/**
 * Full-page Messenger-style support ticket thread (/support/:id) displaying the
 * latest 15 messages by default with incremental "Load older messages" pagination.
 */
export const SupportTicketDetailPage: React.FC<SupportTicketDetailPageProps> = ({
  ticket,
  currentPlanLabel,
  refreshing,
  replyDraft,
  replyBusy,
  reopenBusy,
  actionError,
  onReplyDraftChange,
  onSendReply,
  onReopenTicket,
  onRefresh,
  onBack,
}) => {
  const [visibleCount, setVisibleCount] = useState<number>(MESSAGES_PER_PAGE);
  const threadScrollRef = useRef<HTMLDivElement | null>(null);
  const preserveScrollHeightRef = useRef<number | null>(null);
  const shouldScrollToBottomRef = useRef<boolean>(true);
  const prevTotalCountRef = useRef<number>(0);

  const allMessages = useMemo<UnifiedThreadMessage[]>(() => {
    const initial: UnifiedThreadMessage = {
      id: `initial_${ticket.id}`,
      senderKind: 'CUSTOMER',
      senderLabel: ticket.requesterName || ticket.requesterEmail || 'You',
      body: ticket.message,
      createdAt: ticket.createdAt,
    };

    const replies = getSupportConversationEntries(ticket).map<UnifiedThreadMessage>((entry) => {
      if (entry.authorType === 'SYSTEM') {
        return {
          id: entry.id,
          senderKind: 'SYSTEM',
          senderLabel: entry.authorEmail || 'System',
          body: entry.body,
          createdAt: entry.createdAt,
        };
      }
      if (entry.authorType === 'ADMIN') {
        return {
          id: entry.id,
          senderKind: 'TEAM',
          senderLabel: entry.authorName || `SquadPipe Team (${entry.authorEmail})`,
          body: entry.body,
          createdAt: entry.createdAt,
        };
      }
      return {
        id: entry.id,
        senderKind: 'CUSTOMER',
        senderLabel: entry.authorName || entry.authorEmail || 'You',
        body: entry.body,
        createdAt: entry.createdAt,
      };
    });

    return [initial, ...replies].sort(
      (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    );
  }, [ticket]);

  useEffect(() => {
    setVisibleCount(MESSAGES_PER_PAGE);
    preserveScrollHeightRef.current = null;
    shouldScrollToBottomRef.current = true;
    prevTotalCountRef.current = allMessages.length;
  }, [ticket.id]);

  useEffect(() => {
    if (allMessages.length > prevTotalCountRef.current) {
      shouldScrollToBottomRef.current = true;
    }
    prevTotalCountRef.current = allMessages.length;
  }, [allMessages.length]);

  const hiddenOlderCount = Math.max(0, allMessages.length - visibleCount);
  const visibleMessages = useMemo(
    () => allMessages.slice(Math.max(0, allMessages.length - visibleCount)),
    [allMessages, visibleCount]
  );

  useLayoutEffect(() => {
    const container = threadScrollRef.current;
    if (!container) return;

    if (preserveScrollHeightRef.current !== null) {
      const delta = container.scrollHeight - preserveScrollHeightRef.current;
      container.scrollTop = Math.max(0, delta);
      preserveScrollHeightRef.current = null;
      return;
    }

    if (shouldScrollToBottomRef.current) {
      container.scrollTop = container.scrollHeight;
      shouldScrollToBottomRef.current = false;
    }
  }, [visibleMessages.length, ticket.id]);

  const handleLoadOlderMessages = () => {
    const container = threadScrollRef.current;
    if (container) {
      preserveScrollHeightRef.current = container.scrollHeight;
    }
    setVisibleCount((prev) => prev + MESSAGES_PER_PAGE);
  };

  const handleComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!replyBusy && !reopenBusy && replyDraft.trim().length >= 2) {
        onSendReply();
      }
    }
  };

  const statusBadge = SUPPORT_STATUS_BADGE_MAP[ticket.status] || SUPPORT_STATUS_BADGE_MAP.OPEN;
  const quotaChips = getSupportQuotaChips(ticket);
  const isClosed = ticket.status === 'COMPLETED' || ticket.status === 'DISMISSED';

  return (
    <section className="max-w-6xl mx-auto px-1 sm:px-2 lg:px-4 space-y-4 pb-10 animate-fade-in text-xs">
      <DetailBreadcrumb
        backLabel="Help & Support"
        onBack={onBack}
        codePill={formatSupportTicketCode(ticket.id)}
        title={ticket.requestTypeLabel}
      />

      {/* Ticket Header */}
      <div className="bg-white rounded-xl border border-slate-200/90 card-shadow px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-base sm:text-lg font-bold text-slate-900 tracking-tight">
              {ticket.requestTypeLabel}
            </h1>
            <StatusBadge label={statusBadge.label} tone={statusBadge.tone} size="xs" />
          </div>
          <p className="text-[11px] text-slate-500">
            Submitted {formatDateTime(ticket.createdAt)} · Last updated {formatDateTime(ticket.updatedAt)}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap shrink-0">
          {isClosed && (
            <button
              type="button"
              disabled={replyBusy || reopenBusy}
              onClick={onReopenTicket}
              className="h-8 px-3 rounded-lg border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RotateCcw className={`w-3.5 h-3.5 ${reopenBusy ? 'animate-spin' : ''}`} />
              <span>{reopenBusy ? 'Reopening...' : 'Reopen Ticket'}</span>
            </button>
          )}
          <button
            type="button"
            disabled={refreshing || replyBusy || reopenBusy}
            onClick={onRefresh}
            className="h-8 px-3 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Main Dedicated Messenger Workspace + Right Ticket Sidebar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Messenger Conversation Stream + Composer */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-slate-200/90 card-shadow overflow-hidden flex flex-col h-[calc(100vh-15.5rem)] min-h-[520px] max-h-[760px]">
          {/* Messenger Header Bar */}
          <div className="px-5 py-3.5 border-b border-slate-100 bg-white flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-full bg-[#EEF6F4] border border-[#DCECE7] text-[#0F5C56] flex items-center justify-center shrink-0">
                <LifeBuoy className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="font-bold text-slate-900 text-xs truncate">SquadPipe Support</div>
                <div className="text-[11px] text-slate-500">
                  Showing {visibleMessages.length} of {allMessages.length} message
                  {allMessages.length === 1 ? '' : 's'}
                </div>
              </div>
            </div>
            <span className="text-[11px] text-slate-400 shrink-0">
              {formatSupportTicketCode(ticket.id)}
            </span>
          </div>

          {/* Scrollable Message History */}
          <div
            ref={threadScrollRef}
            className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 bg-slate-50/50 space-y-1.5"
          >
            {hiddenOlderCount > 0 && (
              <div className="flex justify-center pb-3">
                <button
                  type="button"
                  onClick={handleLoadOlderMessages}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full border border-slate-200 bg-white hover:bg-slate-50 text-[11px] font-semibold text-slate-700 shadow-xs cursor-pointer transition-colors"
                >
                  <ChevronUp className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    Show older messages (
                    {Math.min(MESSAGES_PER_PAGE, hiddenOlderCount)} more · {hiddenOlderCount}{' '}
                    remaining)
                  </span>
                </button>
              </div>
            )}

            {visibleMessages.map((msg, idx) => {
              const prevMsg = idx > 0 ? visibleMessages[idx - 1] : null;
              const currentDay = formatDayGroup(msg.createdAt);
              const prevDay = prevMsg ? formatDayGroup(prevMsg.createdAt) : '';
              const showDayDivider = currentDay && currentDay !== prevDay;
              const sameSenderAsPrev =
                Boolean(prevMsg) &&
                !showDayDivider &&
                prevMsg?.senderKind === msg.senderKind &&
                prevMsg?.senderLabel === msg.senderLabel;

              const nextMsg =
                idx < visibleMessages.length - 1 ? visibleMessages[idx + 1] : null;
              const nextDay = nextMsg ? formatDayGroup(nextMsg.createdAt) : '';
              const showTimestampAndSender =
                !nextMsg ||
                nextDay !== currentDay ||
                nextMsg.senderKind !== msg.senderKind ||
                nextMsg.senderLabel !== msg.senderLabel;

              if (msg.senderKind === 'SYSTEM') {
                return (
                  <React.Fragment key={msg.id}>
                    {showDayDivider && (
                      <div className="flex justify-center py-2">
                        <span className="px-2.5 py-0.5 rounded-full bg-slate-200/70 text-[10px] font-medium text-slate-600">
                          {currentDay}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-center py-2">
                      <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200/80 text-[11px] text-amber-800">
                        <RotateCcw className="w-3 h-3 text-amber-600 shrink-0" />
                        <span>
                          {msg.body} · {formatTimeOnly(msg.createdAt)}
                        </span>
                      </span>
                    </div>
                  </React.Fragment>
                );
              }

              const isCustomer = msg.senderKind === 'CUSTOMER';

              return (
                <React.Fragment key={msg.id}>
                  {showDayDivider && (
                    <div className="flex justify-center py-2">
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-200/70 text-[10px] font-medium text-slate-600">
                        {currentDay}
                      </span>
                    </div>
                  )}

                  <div
                    className={`flex items-end gap-2 ${
                      isCustomer ? 'justify-end' : 'justify-start'
                    } ${sameSenderAsPrev ? 'mt-0.5' : 'mt-3'}`}
                  >
                    {!isCustomer && (
                      <div className="w-7 shrink-0">
                        {showTimestampAndSender && (
                          <div
                            title={msg.senderLabel}
                            className="w-7 h-7 rounded-full bg-[#0F5C56] text-white flex items-center justify-center shadow-xs"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                    )}

                    <div
                      className={`max-w-[78%] flex flex-col ${
                        isCustomer ? 'items-end' : 'items-start'
                      }`}
                    >
                      {!sameSenderAsPrev && (
                        <span className="text-[10px] font-medium text-slate-500 mb-1 px-1">
                          {isCustomer ? msg.senderLabel : msg.senderLabel}
                        </span>
                      )}

                      <div
                        className={`px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap break-words ${
                          isCustomer
                            ? 'bg-[#0F5C56] text-white rounded-2xl rounded-br-sm shadow-xs'
                            : 'bg-white text-slate-800 border border-slate-200/90 rounded-2xl rounded-bl-sm shadow-xs'
                        }`}
                      >
                        {msg.body}
                      </div>

                      {showTimestampAndSender && (
                        <span className="text-[10px] text-slate-400 mt-1 px-1 tabular-nums">
                          {formatTimeOnly(msg.createdAt)}
                        </span>
                      )}
                    </div>

                    {isCustomer && (
                      <div className="w-7 shrink-0">
                        {showTimestampAndSender && (
                          <div
                            title={msg.senderLabel}
                            className="w-7 h-7 rounded-full bg-slate-200 text-slate-700 flex items-center justify-center"
                          >
                            <UserIcon className="w-3.5 h-3.5" />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </React.Fragment>
              );
            })}

            {getSupportConversationEntries(ticket).length === 0 && (
              <div className="flex justify-center pt-3">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white border border-slate-200 text-[11px] text-slate-500">
                  <Clock className="w-3 h-3 text-slate-400" />
                  Our team has received your request and will reply shortly.
                </span>
              </div>
            )}
          </div>

          {/* Messenger Bottom Composer */}
          <form
            onSubmit={onSendReply}
            className="p-3.5 sm:px-5 border-t border-slate-200/90 bg-white space-y-2 shrink-0"
          >
            {actionError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                {actionError}
              </div>
            )}

            <div className="flex items-end gap-2.5">
              <textarea
                rows={2}
                maxLength={4000}
                disabled={replyBusy || reopenBusy}
                value={replyDraft}
                onChange={(e) => onReplyDraftChange(e.target.value)}
                onKeyDown={handleComposerKeyDown}
                placeholder={
                  isClosed
                    ? 'Write a message to reply & reopen this ticket (Enter to send)...'
                    : 'Type a message... (Enter to send, Shift+Enter for new line)'
                }
                className="flex-1 min-h-[42px] max-h-32 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50/60 focus:bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500 resize-y"
              />
              <button
                type="submit"
                disabled={replyBusy || reopenBusy || replyDraft.trim().length < 2}
                className="h-[42px] px-4 rounded-xl bg-[#0F5C56] hover:bg-[#0c4a45] disabled:bg-slate-200 disabled:text-slate-400 text-white font-semibold text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:cursor-not-allowed transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{replyBusy ? 'Sending...' : isClosed ? 'Reply & Reopen' : 'Send'}</span>
              </button>
            </div>

            {isClosed && (
              <p className="text-[10px] text-slate-400">
                Sending a reply automatically reopens this ticket and notifies our team.
              </p>
            )}
          </form>
        </div>

        {/* Right: Ticket Summary Sidebar */}
        <aside className="lg:col-span-4 space-y-4 lg:sticky lg:top-6">
          <div className="bg-white rounded-2xl border border-slate-200/90 card-shadow p-5 space-y-4">
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Ticket Details
            </h2>

            <div className="space-y-3 text-xs">
              <div>
                <div className="text-[11px] text-slate-400">Submitted By</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {ticket.requesterName || 'Workspace Member'}
                </div>
                <div className="text-[11px] text-slate-500 break-all">{ticket.requesterEmail}</div>
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-[11px] text-slate-400">Workspace Plan</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  {ticket.currentPlanCode || currentPlanLabel}
                </div>
                {ticket.contactPhone && (
                  <div className="text-[11px] text-slate-500 inline-flex items-center gap-1 mt-1">
                    <Phone className="w-3 h-3" />
                    <span>{ticket.contactPhone}</span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100">
                <div className="text-[11px] text-slate-400">Total Messages</div>
                <div className="font-semibold text-slate-900 mt-0.5 tabular-nums">
                  {allMessages.length}
                </div>
              </div>

              {quotaChips.length > 0 && (
                <div className="pt-3 border-t border-slate-100 space-y-1.5">
                  <div className="text-[11px] text-slate-400">Requested Configuration</div>
                  <div className="flex flex-wrap gap-1.5">
                    {quotaChips.map((chip) => (
                      <span
                        key={chip}
                        className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 text-[11px] font-semibold"
                      >
                        {chip}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
};
