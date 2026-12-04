import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Inbox,
  LifeBuoy,
  MailCheck,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Tag,
  User,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { PageHeader } from '../../components/shared/PageHeader';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_FRAME_CLASS,
  STAFFING_GRID_ROW_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_TH_CLASS,
  STAFFING_GRID_THEAD_CLASS,
} from '../../components/shared/StaffingGrid';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { AccountRequestModal } from '../usage/AccountRequestModal';
import type {
  AccountRequestRecord,
  AccountRequestStatus,
  AccountRequestType,
  WorkspacePlanPolicy,
} from '../usage/billingTypes';
import {
  formatSupportTicketCode,
  getSupportConversationEntries,
  getSupportQuotaChips,
  SUPPORT_STATUS_BADGE_MAP,
  SupportTicketDetailPage,
} from './SupportTicketDetailPage';

interface HelpSupportViewProps {
  isAdmin: boolean;
  planPolicy?: WorkspacePlanPolicy | null;
  activeTicketId?: string | null;
  onOpenTicket?: (ticketId: string) => void;
  onCloseTicket?: () => void;
  onOpenBilling?: () => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

const STATUS_FILTERS: Array<{ value: 'ALL' | AccountRequestStatus; label: string }> = [
  { value: 'ALL', label: 'All Tickets' },
  { value: 'OPEN', label: 'Open' },
  { value: 'IN_REVIEW', label: 'In Review' },
  { value: 'COMPLETED', label: 'Resolved' },
  { value: 'DISMISSED', label: 'Closed' },
];

const PAGE_SIZE = 10;

function formatShortDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export const HelpSupportView: React.FC<HelpSupportViewProps> = ({
  isAdmin,
  planPolicy,
  activeTicketId = null,
  onOpenTicket,
  onCloseTicket,
  onOpenBilling,
  showToast,
}) => {
  const [tickets, setTickets] = useState<AccountRequestRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastRefreshedAt, setLastRefreshedAt] = useState<Date | null>(null);

  const [statusFilter, setStatusFilter] = useState<'ALL' | AccountRequestStatus>('ALL');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const [localSelectedTicketId, setLocalSelectedTicketId] = useState<string | null>(null);
  const selectedTicketId = onOpenTicket ? activeTicketId : localSelectedTicketId;

  const openTicketPage = useCallback(
    (ticketId: string) => {
      if (onOpenTicket) {
        onOpenTicket(ticketId);
      } else {
        setLocalSelectedTicketId(ticketId);
      }
    },
    [onOpenTicket]
  );

  const closeTicketPage = useCallback(() => {
    if (onCloseTicket) {
      onCloseTicket();
    } else {
      setLocalSelectedTicketId(null);
    }
  }, [onCloseTicket]);

  const [newTicketDrawerOpen, setNewTicketDrawerOpen] = useState(false);
  const [initialTopic] = useState<AccountRequestType>('GENERAL_SUPPORT');
  const [replyDraft, setReplyDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [ticketActionError, setTicketActionError] = useState<string | null>(null);

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;

  const loadTickets = useCallback(async (options?: { manualRefresh?: boolean }) => {
    const manual = Boolean(options?.manualRefresh);
    if (manual) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setErrorMsg(null);
    try {
      const res = await apiClient.get('/billing/account-requests', {
        params: { limit: 100 },
      });
      const rows: AccountRequestRecord[] = Array.isArray(res.data?.data) ? res.data.data : [];
      setTickets(rows);
      setLastRefreshedAt(new Date());
      if (manual) {
        showToastRef.current(
          'Tickets Refreshed',
          'Fetched the latest ticket statuses and team replies.',
          'refresh'
        );
      }
    } catch (err: any) {
      setErrorMsg(
        err?.response?.data?.message || err?.message || 'Unable to load support tickets right now.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadTickets();
  }, [loadTickets]);

  const counts = useMemo(() => {
    let open = 0;
    let inReview = 0;
    let completed = 0;
    let dismissed = 0;
    for (const t of tickets) {
      if (t.status === 'OPEN') open += 1;
      else if (t.status === 'IN_REVIEW') inReview += 1;
      else if (t.status === 'COMPLETED') completed += 1;
      else if (t.status === 'DISMISSED') dismissed += 1;
    }
    return {
      total: tickets.length,
      open,
      inReview,
      completed,
      dismissed,
    };
  }, [tickets]);

  const filteredTickets = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tickets.filter((t) => {
      if (statusFilter !== 'ALL' && t.status !== statusFilter) return false;
      if (!q) return true;
      const code = formatSupportTicketCode(t.id).toLowerCase();
      return (
        code.includes(q) ||
        t.requestTypeLabel.toLowerCase().includes(q) ||
        t.message.toLowerCase().includes(q) ||
        (t.adminNotes || '').toLowerCase().includes(q) ||
        t.requesterEmail.toLowerCase().includes(q) ||
        (t.requesterName || '').toLowerCase().includes(q)
      );
    });
  }, [tickets, statusFilter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredTickets.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedTickets = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredTickets.slice(start, start + PAGE_SIZE);
  }, [filteredTickets, safePage]);

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  useEffect(() => {
    setReplyDraft('');
    setTicketActionError(null);
  }, [selectedTicketId]);

  const handleSendReply = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!selectedTicket) return;
    const clean = replyDraft.trim();
    if (clean.length < 2) {
      setTicketActionError('Please enter a reply message before sending.');
      return;
    }
    setReplyBusy(true);
    setTicketActionError(null);
    try {
      const res = await apiClient.post(
        `/billing/account-requests/${encodeURIComponent(selectedTicket.id)}/reply`,
        { message: clean, reopenIfClosed: true }
      );
      const updated: AccountRequestRecord | undefined = res.data?.data;
      if (updated) {
        setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      }
      setReplyDraft('');
      showToastRef.current(
        res.data?.reopened ? 'Reply Sent & Ticket Reopened' : 'Reply Sent',
        res.data?.message || 'Your message was added to the ticket thread.',
        'success'
      );
    } catch (err: any) {
      setTicketActionError(
        err?.response?.data?.message || err?.message || 'Unable to send reply. Please try again.'
      );
    } finally {
      setReplyBusy(false);
    }
  };

  const handleReopenTicket = async () => {
    if (!selectedTicket) return;
    setReopenBusy(true);
    setTicketActionError(null);
    try {
      const cleanReason = replyDraft.trim() || undefined;
      const res = await apiClient.post(
        `/billing/account-requests/${encodeURIComponent(selectedTicket.id)}/reopen`,
        cleanReason ? { reason: cleanReason } : {}
      );
      const updated: AccountRequestRecord | undefined = res.data?.data;
      if (updated) {
        setTickets((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      }
      if (cleanReason) setReplyDraft('');
      showToastRef.current(
        'Ticket Reopened',
        'This ticket is now Open again and back in our Account Team queue.',
        'success'
      );
    } catch (err: any) {
      setTicketActionError(
        err?.response?.data?.message || err?.message || 'Unable to reopen ticket right now.'
      );
    } finally {
      setReopenBusy(false);
    }
  };

  const currentPlanLabel = planPolicy?.planName || 'Workspace Plan';
  const isCustomPlan = Boolean(planPolicy?.isCustom || planPolicy?.planCode === 'custom');

  if (selectedTicketId) {
    if (loading && !selectedTicket) {
      return (
        <section className="max-w-6xl mx-auto px-1 sm:px-2 lg:px-4 py-16 text-center text-xs text-slate-500">
          Loading support ticket...
        </section>
      );
    }
    if (!selectedTicket) {
      return (
        <section className="max-w-6xl mx-auto px-1 sm:px-2 lg:px-4 py-14 text-center space-y-3 text-xs">
          <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
            <LifeBuoy className="w-5 h-5" />
          </div>
          <div className="text-sm font-bold text-slate-900">Support ticket not found</div>
          <p className="text-slate-500 max-w-md mx-auto">
            This ticket may have been removed or belongs to another workspace account.
          </p>
          <button
            type="button"
            onClick={closeTicketPage}
            className="h-8 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs cursor-pointer"
          >
            Back to Help &amp; Support
          </button>
        </section>
      );
    }
    return (
      <SupportTicketDetailPage
        ticket={selectedTicket}
        currentPlanLabel={currentPlanLabel}
        refreshing={refreshing}
        replyDraft={replyDraft}
        replyBusy={replyBusy}
        reopenBusy={reopenBusy}
        actionError={ticketActionError}
        onReplyDraftChange={setReplyDraft}
        onSendReply={handleSendReply}
        onReopenTicket={() => void handleReopenTicket()}
        onRefresh={() => void loadTickets({ manualRefresh: true })}
        onBack={closeTicketPage}
      />
    );
  }

  return (
    <section className="max-w-6xl mx-auto px-1 sm:px-2 lg:px-4 space-y-4 pb-10 animate-fade-in text-xs">
      <PageHeader
        title="Help & Support"
        subtitle="View all submitted support and account requests, read team replies, or open a new ticket."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && onOpenBilling && (
              <button
                type="button"
                onClick={onOpenBilling}
                className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-brand-600 hover:bg-slate-50 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Billing &amp; Plans</span>
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadTickets({ manualRefresh: true })}
              className="h-8 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 hover:text-brand-600 hover:bg-slate-50 disabled:opacity-60 inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={() => setNewTicketDrawerOpen(true)}
              className="h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Ticket</span>
            </button>
          </div>
        }
      />

      {/* Compact 4-Metric Filter Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          {
            key: 'ALL' as const,
            label: 'All Tickets',
            value: counts.total,
            hint: 'Total submitted',
            icon: LifeBuoy,
            iconCls: 'text-slate-500',
            activeCls: 'border-slate-400 ring-1 ring-slate-300',
          },
          {
            key: 'OPEN' as const,
            label: 'Open',
            value: counts.open,
            hint: 'Awaiting triage',
            icon: Inbox,
            iconCls: 'text-brand-600',
            activeCls: 'border-brand-400 ring-1 ring-brand-200',
          },
          {
            key: 'IN_REVIEW' as const,
            label: 'In Review',
            value: counts.inReview,
            hint: 'Being handled',
            icon: Clock,
            iconCls: 'text-amber-600',
            activeCls: 'border-amber-400 ring-1 ring-amber-200',
          },
          {
            key: 'COMPLETED' as const,
            label: 'Resolved',
            value: counts.completed,
            hint: 'Completed & replied',
            icon: CheckCircle2,
            iconCls: 'text-emerald-600',
            activeCls: 'border-emerald-400 ring-1 ring-emerald-200',
          },
        ].map((card) => {
          const Icon = card.icon;
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => {
                setStatusFilter(card.key);
                setPage(1);
              }}
              className={`text-left rounded-xl border px-4 py-3 bg-white transition-all cursor-pointer card-shadow ${
                active ? card.activeCls : 'border-slate-200/90 hover:border-slate-300'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                <span>{card.label}</span>
                <Icon className={`w-3.5 h-3.5 ${card.iconCls}`} />
              </div>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-xl font-bold text-slate-900 tabular-nums">{card.value}</span>
                <span className="text-[11px] text-slate-400 truncate">{card.hint}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Filter & Search Bar */}
      <div className="bg-white rounded-xl border border-slate-200/90 card-shadow px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          {STATUS_FILTERS.map((f) => {
            const active = statusFilter === f.value;
            return (
              <button
                key={f.value}
                type="button"
                onClick={() => {
                  setStatusFilter(f.value);
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                {f.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3 w-full sm:w-auto">
          {lastRefreshedAt && (
            <span className="text-[11px] text-slate-400 whitespace-nowrap">
              Synced{' '}
              {lastRefreshedAt.toLocaleTimeString('en-US', {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </span>
          )}
          <div className="relative flex-1 sm:w-72">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search #REQ, topic, message, reply..."
              className="w-full h-8 pl-8 pr-3 rounded-lg border border-slate-200 bg-white text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-brand-500 focus:ring-1 focus:ring-brand-500"
            />
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => void loadTickets({ manualRefresh: true })}
            className="font-semibold underline cursor-pointer"
          >
            Try Again
          </button>
        </div>
      )}

      {/* Clean Tabular Ticket List */}
      <div className={STAFFING_GRID_FRAME_CLASS}>
        <div className="px-4 py-3 border-b border-slate-200/80 flex flex-wrap items-center justify-between gap-2 bg-white">
          <div className="flex items-center gap-2">
            <MessageSquare className="w-4 h-4 text-brand-600" />
            <h2 className="text-xs font-bold text-slate-900">Support Tickets</h2>
            <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 text-[10px] font-semibold tabular-nums">
              {filteredTickets.length}
            </span>
          </div>
          <span className="text-[11px] text-slate-400">
            Select any row to inspect the full conversation and team reply
          </span>
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">
            Loading support tickets...
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="p-12 text-center space-y-3 bg-white">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
              <LifeBuoy className="w-5 h-5" />
            </div>
            <div className="text-sm font-bold text-slate-900">
              {tickets.length === 0 ? 'No support tickets yet' : 'No matching tickets'}
            </div>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {tickets.length === 0
                ? 'Need help with workspace settings, billing quotas, or a technical issue? Open a ticket anytime and view replies here.'
                : 'Try adjusting your search keywords or selecting All Tickets.'}
            </p>
            {tickets.length === 0 && (
              <button
                type="button"
                onClick={() => setNewTicketDrawerOpen(true)}
                className="h-8 px-4 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Ticket</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto bg-white">
            <table className={STAFFING_GRID_TABLE_CLASS}>
              <thead className={STAFFING_GRID_THEAD_CLASS}>
                <tr>
                  <GridColumnHeader
                    icon={<Tag className="w-3 h-3" />}
                    label="Ticket"
                    className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                  />
                  <GridColumnHeader
                    icon={<MessageSquare className="w-3 h-3" />}
                    label="Topic & Request"
                  />
                  <GridColumnHeader
                    icon={<MailCheck className="w-3 h-3" />}
                    label="Latest Team Reply"
                  />
                  <GridColumnHeader
                    icon={<Clock className="w-3 h-3" />}
                    label="Status"
                  />
                  <GridColumnHeader
                    icon={<User className="w-3 h-3" />}
                    label="Submitted By"
                  />
                  <GridColumnHeader label="View" align="right" />
                </tr>
              </thead>
              <tbody className="text-slate-700">
                {pagedTickets.map((ticket) => {
                  const badge = SUPPORT_STATUS_BADGE_MAP[ticket.status] || SUPPORT_STATUS_BADGE_MAP.OPEN;
                  const quotaChips = getSupportQuotaChips(ticket);
                  const thread = getSupportConversationEntries(ticket);
                  const latestEntry = thread.length > 0 ? thread[thread.length - 1] : null;

                  return (
                    <tr
                      key={ticket.id}
                      onClick={() => openTicketPage(ticket.id)}
                      className={STAFFING_GRID_ROW_CLASS}
                    >
                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} align-top whitespace-nowrap`}
                      >
                        <div className="font-mono text-[11px] font-semibold text-slate-800">
                          {formatSupportTicketCode(ticket.id)}
                        </div>
                        <div className="text-[10px] text-slate-400 mt-0.5">
                          {formatShortDate(ticket.createdAt)}
                        </div>
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top max-w-md`}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-slate-900">
                            {ticket.requestTypeLabel}
                          </span>
                          {quotaChips.length > 0 && (
                            <span className="text-[10px] text-slate-500 font-medium">
                              · {quotaChips.join(' · ')}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 line-clamp-2 mt-0.5">
                          {ticket.message}
                        </p>
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top max-w-sm`}>
                        {latestEntry ? (
                          <div className="space-y-0.5">
                            <div
                              className={`inline-flex items-center gap-1 text-[10px] font-semibold ${
                                latestEntry.authorType === 'ADMIN'
                                  ? 'text-emerald-700'
                                  : latestEntry.authorType === 'SYSTEM'
                                    ? 'text-slate-600'
                                    : 'text-brand-700'
                              }`}
                            >
                              <MailCheck
                                className={`w-3 h-3 shrink-0 ${
                                  latestEntry.authorType === 'ADMIN'
                                    ? 'text-emerald-600'
                                    : latestEntry.authorType === 'SYSTEM'
                                      ? 'text-slate-500'
                                      : 'text-brand-600'
                                }`}
                              />
                              <span>
                                {latestEntry.authorType === 'ADMIN'
                                  ? latestEntry.authorEmail
                                  : latestEntry.authorType === 'SYSTEM'
                                    ? 'Reopened'
                                    : 'Your reply'}
                              </span>
                              <span className="opacity-70 font-normal">
                                · {formatShortDate(latestEntry.createdAt)}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-800 font-medium line-clamp-2">
                              {latestEntry.body}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400">
                            Awaiting reply
                          </span>
                        )}
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top whitespace-nowrap`}>
                        <StatusBadge label={badge.label} tone={badge.tone} size="xs" />
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top whitespace-nowrap`}>
                        <div className="font-medium text-slate-800 text-[11px]">
                          {ticket.requesterName || 'Workspace Member'}
                        </div>
                        <div className="text-[10px] text-slate-400">{ticket.requesterEmail}</div>
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top text-right whitespace-nowrap`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            openTicketPage(ticket.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 hover:border-slate-300 cursor-pointer"
                        >
                          <span>Open</span>
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination Bar */}
        {filteredTickets.length > PAGE_SIZE && (
          <div className="px-4 py-2.5 border-t border-slate-200/80 bg-slate-50/70 flex items-center justify-between text-[11px] text-slate-600">
            <span>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filteredTickets.length)} of {filteredTickets.length}{' '}
              tickets
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                Prev
              </button>
              <span className="px-2 font-mono font-semibold text-slate-800">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
              >
                Next
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right Slide-Over Drawer for Creating a New Ticket */}
      <AccountRequestModal
        open={newTicketDrawerOpen}
        initialRequestType={initialTopic}
        currentPlanName={currentPlanLabel}
        isCustomAgreement={isCustomPlan}
        allowBillingRequests={isAdmin}
        onClose={() => setNewTicketDrawerOpen(false)}
        onSubmitted={(created) => {
          setTickets((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
          openTicketPage(created.id);
        }}
        showToast={showToast}
      />
    </section>
  );
};
