import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  Inbox,
  LifeBuoy,
  MailCheck,
  MessageSquare,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Tag,
  User,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import {
  DetailTabItem,
  DetailUnderlineTabs,
} from '../../components/shared/DetailPageShell';
import { AnimatedDrawer } from '../../components/shared/MotionPrimitives';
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
import { TablePagination } from '../../components/shared/TablePagination';
import { useClientPagination } from '../../utils/usePagination';
import { AccountRequestModal } from '../usage/AccountRequestModal';
import type {
  AccountRequestRecord,
  AccountRequestReplyRecord,
  AccountRequestStatus,
  AccountRequestType,
  WorkspacePlanPolicy,
} from '../usage/billingTypes';

interface HelpSupportViewProps {
  isAdmin: boolean;
  planPolicy?: WorkspacePlanPolicy | null;
  activeTicketId?: string | null;
  onCloseTicket?: () => void;
  onOpenBilling?: () => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

const STATUS_BADGE_MAP: Record<
  AccountRequestStatus,
  { label: string; tone: 'brand' | 'amber' | 'emerald' | 'slate' }
> = {
  OPEN: { label: 'Open', tone: 'brand' },
  IN_REVIEW: { label: 'In Review', tone: 'amber' },
  COMPLETED: { label: 'Resolved', tone: 'emerald' },
  DISMISSED: { label: 'Closed', tone: 'slate' },
};

const REPLIES_PAGE_SIZE = 15;

function formatTicketCode(id: string): string {
  return `#REQ-${id.slice(-6).toUpperCase()}`;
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

function getQuotaChips(req: AccountRequestRecord): string[] {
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

function getConversationEntries(req: AccountRequestRecord): AccountRequestReplyRecord[] {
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

export const HelpSupportView: React.FC<HelpSupportViewProps> = ({
  isAdmin,
  planPolicy,
  activeTicketId = null,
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

  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(activeTicketId);
  const [visibleRepliesCount, setVisibleRepliesCount] = useState(REPLIES_PAGE_SIZE);
  const [newTicketDrawerOpen, setNewTicketDrawerOpen] = useState(false);
  const [initialTopic] = useState<AccountRequestType>('GENERAL_SUPPORT');
  const [replyDraft, setReplyDraft] = useState('');
  const [replyBusy, setReplyBusy] = useState(false);
  const [reopenBusy, setReopenBusy] = useState(false);
  const [drawerActionError, setDrawerActionError] = useState<string | null>(null);

  useEffect(() => {
    if (activeTicketId) {
      setSelectedTicketId(activeTicketId);
    }
  }, [activeTicketId]);

  const closeTicketDrawer = useCallback(() => {
    setSelectedTicketId(null);
    if (activeTicketId && onCloseTicket) {
      onCloseTicket();
    }
  }, [activeTicketId, onCloseTicket]);

  const showToastRef = useRef(showToast);
  showToastRef.current = showToast;
  const messageListScrollRef = useRef<HTMLDivElement | null>(null);
  const preserveMsgScrollHeightRef = useRef<number | null>(null);
  const shouldScrollMessagesBottomRef = useRef<boolean>(true);
  const prevThreadLengthRef = useRef<number>(0);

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
      const code = formatTicketCode(t.id).toLowerCase();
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

  const ticketPagination = useClientPagination(
    filteredTickets,
    10,
    `${statusFilter}:${search.trim()}`
  );
  const pagedTickets = ticketPagination.pagedItems;

  const supportTabs: Array<DetailTabItem<'ALL' | AccountRequestStatus>> = useMemo(
    () => [
      { id: 'ALL', label: 'All Tickets', icon: LifeBuoy, badge: counts.total },
      {
        id: 'OPEN',
        label: 'Open',
        icon: Inbox,
        badge: counts.open,
        badgeTone: counts.open > 0 ? 'brand' : 'neutral',
      },
      { id: 'IN_REVIEW', label: 'In Review', icon: Clock, badge: counts.inReview },
      {
        id: 'COMPLETED',
        label: 'Resolved',
        icon: CheckCircle2,
        badge: counts.completed,
        badgeTone: counts.completed > 0 ? 'emerald' : 'neutral',
      },
      { id: 'DISMISSED', label: 'Closed', icon: Archive, badge: counts.dismissed },
    ],
    [counts]
  );

  const selectedTicket = useMemo(
    () => tickets.find((t) => t.id === selectedTicketId) || null,
    [tickets, selectedTicketId]
  );

  const selectedThread = useMemo(
    () => (selectedTicket ? getConversationEntries(selectedTicket) : []),
    [selectedTicket]
  );

  useEffect(() => {
    setReplyDraft('');
    setDrawerActionError(null);
    setVisibleRepliesCount(REPLIES_PAGE_SIZE);
    preserveMsgScrollHeightRef.current = null;
    shouldScrollMessagesBottomRef.current = true;
    prevThreadLengthRef.current = selectedThread.length;
  }, [selectedTicketId]);

  useEffect(() => {
    if (selectedThread.length > prevThreadLengthRef.current) {
      shouldScrollMessagesBottomRef.current = true;
    }
    prevThreadLengthRef.current = selectedThread.length;
  }, [selectedThread.length]);

  useLayoutEffect(() => {
    const container = messageListScrollRef.current;
    if (!container || !selectedTicketId) return;

    if (preserveMsgScrollHeightRef.current !== null) {
      const delta = container.scrollHeight - preserveMsgScrollHeightRef.current;
      container.scrollTop = Math.max(0, delta);
      preserveMsgScrollHeightRef.current = null;
      return;
    }

    if (shouldScrollMessagesBottomRef.current) {
      container.scrollTop = container.scrollHeight;
      shouldScrollMessagesBottomRef.current = false;
    }
  }, [selectedTicketId, selectedThread.length, visibleRepliesCount]);

  useEffect(() => {
    if (!selectedTicketId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !replyBusy && !reopenBusy) {
        closeTicketDrawer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedTicketId, replyBusy, reopenBusy, closeTicketDrawer]);

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTicket) return;
    const clean = replyDraft.trim();
    if (clean.length < 2) {
      setDrawerActionError('Please enter a reply message before sending.');
      return;
    }
    setReplyBusy(true);
    setDrawerActionError(null);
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
      setDrawerActionError(
        err?.response?.data?.message || err?.message || 'Unable to send reply. Please try again.'
      );
    } finally {
      setReplyBusy(false);
    }
  };

  const handleReopenTicket = async () => {
    if (!selectedTicket) return;
    setReopenBusy(true);
    setDrawerActionError(null);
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
      setDrawerActionError(
        err?.response?.data?.message || err?.message || 'Unable to reopen ticket right now.'
      );
    } finally {
      setReopenBusy(false);
    }
  };

  const currentPlanLabel = planPolicy?.planName || 'Workspace Plan';
  const isCustomPlan = Boolean(planPolicy?.isCustom || planPolicy?.planCode === 'custom');

  return (
    <section className="max-w-6xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-10 animate-fade-in text-xs">
      <PageHeader
        title="Help & Support"
        subtitle="View all submitted support and account requests, read team replies, or open a new ticket."
        actions={
          <div className="flex items-center gap-2 flex-wrap">
            {isAdmin && onOpenBilling && (
              <button
                type="button"
                onClick={onOpenBilling}
                className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white text-[#0e100f] hover:bg-[#f5f4f0] inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                <CreditCard className="w-3.5 h-3.5 text-[#0f5c56]" />
                <span>Billing &amp; Plans</span>
              </button>
            )}
            <button
              type="button"
              disabled={refreshing}
              title="Refresh support tickets"
              aria-label="Refresh support tickets"
              onClick={() => void loadTickets({ manualRefresh: true })}
              className="h-8 w-8 rounded-full border border-[#d5d4ce] bg-white text-[#555958] hover:text-[#0f5c56] hover:bg-[#f5f4f0] disabled:opacity-60 inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setNewTicketDrawerOpen(true)}
              className="h-8 px-4 rounded-full bg-[#0e100f] hover:bg-[#1c1f1e] text-white inline-flex items-center gap-1.5 text-[11px] font-semibold transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
              <span>New Ticket</span>
            </button>
          </div>
        }
      />

      {/* Compact 4-Metric Filter Strip matching BillingView KPI language */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        {[
          {
            key: 'ALL' as const,
            label: 'All Tickets',
            value: counts.total,
            hint: 'Total submitted',
            icon: LifeBuoy,
            iconCls: 'text-[#7c817f]',
            activeCls: 'border-[#0f5c56] ring-1 ring-[#cde6df] bg-[#eef7f5]/50',
          },
          {
            key: 'OPEN' as const,
            label: 'Open',
            value: counts.open,
            hint: 'Awaiting triage',
            icon: Inbox,
            iconCls: 'text-[#0f5c56]',
            activeCls: 'border-[#0f5c56] ring-1 ring-[#cde6df] bg-[#eef7f5]/50',
          },
          {
            key: 'IN_REVIEW' as const,
            label: 'In Review',
            value: counts.inReview,
            hint: 'Being handled',
            icon: Clock,
            iconCls: 'text-amber-600',
            activeCls: 'border-amber-400 ring-1 ring-amber-200 bg-amber-50/40',
          },
          {
            key: 'COMPLETED' as const,
            label: 'Resolved',
            value: counts.completed,
            hint: 'Completed & replied',
            icon: CheckCircle2,
            iconCls: 'text-emerald-600',
            activeCls: 'border-emerald-500 ring-1 ring-emerald-200 bg-emerald-50/40',
          },
        ].map((card) => {
          const Icon = card.icon;
          const active = statusFilter === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setStatusFilter(card.key)}
              className={`text-left rounded-2xl border p-4 bg-white transition-all cursor-pointer card-shadow ${
                active ? card.activeCls : 'border-[#e8e7e2] hover:border-[#d5d4ce]'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#7c817f]">
                <span>{card.label}</span>
                <Icon className={`w-3.5 h-3.5 ${card.iconCls}`} />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-xl font-bold font-mono text-[#0e100f] tabular-nums">
                  {card.value}
                </span>
                <span className="text-[11px] text-[#555958] truncate">{card.hint}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* Design-system underline tabs matching Billing & Detail pages */}
      <DetailUnderlineTabs
        ariaLabel="Support ticket status tabs"
        tabs={supportTabs}
        activeTab={statusFilter}
        onChange={setStatusFilter}
      />

      {errorMsg && (
        <div className="rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800 flex items-center justify-between">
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
        <div className="px-5 py-3.5 border-b border-[#eeede7] flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#f5f4f0]">
          <div className="flex items-center gap-2.5 flex-wrap">
            <MessageSquare className="w-4 h-4 text-[#0f5c56] shrink-0" />
            <h2 className="text-xs font-bold text-[#0e100f]">Support Tickets</h2>
            <span className="px-2.5 py-0.5 rounded-full bg-white border border-[#e8e7e2] text-[#0e100f] text-[10px] font-semibold tabular-nums">
              {filteredTickets.length}
            </span>
            {lastRefreshedAt && (
              <span className="hidden md:inline text-[11px] text-[#7c817f]">
                · Synced{' '}
                {lastRefreshedAt.toLocaleTimeString('en-US', {
                  hour: 'numeric',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-[#7c817f] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search #REQ, topic, message, reply..."
              className="w-full h-8 pl-8 pr-8 rounded-xl border border-[#d5d4ce] bg-white text-xs text-[#0e100f] placeholder:text-[#7c817f] focus:outline-none focus:border-[#0f5c56]"
            />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear search"
                className="p-1 rounded-full text-[#7c817f] hover:text-[#0e100f] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-[#555958]">
            Loading support tickets...
          </div>
        ) : filteredTickets.length === 0 ? (
          <div className="p-12 text-center space-y-3 bg-white">
            <div className="w-10 h-10 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[#0f5c56] flex items-center justify-center mx-auto">
              <LifeBuoy className="w-5 h-5" />
            </div>
            <div className="text-sm font-bold text-[#0e100f]">
              {tickets.length === 0 ? 'No support tickets yet' : 'No matching tickets'}
            </div>
            <p className="text-xs text-[#555958] max-w-md mx-auto">
              {tickets.length === 0
                ? 'Need help with workspace settings, billing quotas, or a technical issue? Open a ticket anytime and view replies here.'
                : 'Try adjusting your search keywords or selecting All Tickets.'}
            </p>
            {tickets.length === 0 && (
              <button
                type="button"
                onClick={() => setNewTicketDrawerOpen(true)}
                className="h-8 px-4 rounded-full bg-[#0e100f] hover:bg-[#1c1f1e] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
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
              <tbody className="text-[#555958]">
                {pagedTickets.map((ticket) => {
                  const badge = STATUS_BADGE_MAP[ticket.status] || STATUS_BADGE_MAP.OPEN;
                  const quotaChips = getQuotaChips(ticket);
                  const thread = getConversationEntries(ticket);
                  const latestEntry = thread.length > 0 ? thread[thread.length - 1] : null;

                  return (
                    <tr
                      key={ticket.id}
                      onClick={() => setSelectedTicketId(ticket.id)}
                      className={`${STAFFING_GRID_ROW_CLASS} group`}
                    >
                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} align-top whitespace-nowrap`}
                      >
                        <div className="font-mono text-[11px] font-semibold text-[#0e100f]">
                          {formatTicketCode(ticket.id)}
                        </div>
                        <div className="text-[10px] text-[#7c817f] mt-0.5">
                          {formatShortDate(ticket.createdAt)}
                        </div>
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top max-w-md`}>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-[#0e100f]">
                            {ticket.requestTypeLabel}
                          </span>
                          {quotaChips.length > 0 && (
                            <span className="text-[10px] text-[#555958] font-medium">
                              · {quotaChips.join(' · ')}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#555958] line-clamp-2 mt-0.5">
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
                                    ? 'text-[#555958]'
                                    : 'text-[#0f5c56]'
                              }`}
                            >
                              <MailCheck
                                className={`w-3 h-3 shrink-0 ${
                                  latestEntry.authorType === 'ADMIN'
                                    ? 'text-emerald-600'
                                    : latestEntry.authorType === 'SYSTEM'
                                      ? 'text-[#7c817f]'
                                      : 'text-[#0f5c56]'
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
                            <p className="text-[11px] text-[#0e100f] font-medium line-clamp-2">
                              {latestEntry.body}
                            </p>
                          </div>
                        ) : (
                          <span className="text-[11px] text-[#7c817f]">
                            Awaiting reply
                          </span>
                        )}
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top whitespace-nowrap`}>
                        <StatusBadge label={badge.label} tone={badge.tone} size="xs" />
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top whitespace-nowrap`}>
                        <div className="font-medium text-[#0e100f] text-[11px]">
                          {ticket.requesterName || 'Workspace Member'}
                        </div>
                        <div className="text-[10px] text-[#7c817f]">{ticket.requesterEmail}</div>
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top text-right whitespace-nowrap`}>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedTicketId(ticket.id);
                          }}
                          className="inline-flex items-center gap-1 rounded-full border border-[#d5d4ce] bg-white px-3 py-1 text-[11px] font-semibold text-[#0e100f] group-hover:border-[#0f5c56]/35 group-hover:text-[#0f5c56] group-hover:bg-[#eef7f5] hover:bg-[#f5f4f0] transition-colors cursor-pointer"
                        >
                          <span>Details</span>
                          <ChevronRight className="w-3.5 h-3.5 text-[#7c817f] group-hover:text-[#0f5c56]" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <TablePagination
          page={ticketPagination.page}
          limit={ticketPagination.limit}
          total={ticketPagination.total}
          onPageChange={ticketPagination.setPage}
          onLimitChange={ticketPagination.setLimit}
          itemLabel="tickets"
        />
      </div>

      {/* Right Slide-Over Drawer for Single Ticket Inspection */}
      <AnimatedDrawer
        isOpen={Boolean(selectedTicket)}
        onBackdropClick={closeTicketDrawer}
        zIndexClass="z-[120]"
        backdropClassName="bg-[#0e100f]/40 backdrop-blur-[1px] flex justify-end pl-6"
        panelClassName="bg-[#fafaf8] h-full w-full max-w-[540px] border-l border-[#e8e7e2] popover-shadow flex flex-col overflow-hidden text-xs"
        ariaLabel={
          selectedTicket ? `Support Ticket ${formatTicketCode(selectedTicket.id)}` : 'Ticket Details'
        }
      >
        {selectedTicket && (
          <>
            <div className="px-6 py-4 border-b border-[#eeede7] flex items-start justify-between gap-3 bg-white shrink-0">
              <div className="space-y-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-mono text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#f5f4f0] text-[#0e100f] border border-[#e8e7e2]">
                    {formatTicketCode(selectedTicket.id)}
                  </span>
                  <StatusBadge
                    label={STATUS_BADGE_MAP[selectedTicket.status].label}
                    tone={STATUS_BADGE_MAP[selectedTicket.status].tone}
                    size="xs"
                  />
                </div>
                <h3 className="text-[15px] font-bold text-[#0e100f] tracking-[-0.015em] truncate">
                  {selectedTicket.requestTypeLabel}
                </h3>
                <p className="text-[11px] text-[#555958]">
                  Submitted {formatDateTime(selectedTicket.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={closeTicketDrawer}
                aria-label="Close ticket drawer"
                className="p-1.5 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] cursor-pointer shrink-0 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Fixed Ticket Meta Summary */}
            <div className="px-6 py-3.5 border-b border-[#eeede7] bg-[#fafaf8] space-y-2.5 shrink-0">
              <div className="rounded-xl border border-[#e8e7e2] bg-white p-3 grid grid-cols-2 gap-3 text-[11px]">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#7c817f]">
                    Submitted By
                  </div>
                  <div className="font-semibold text-[#0e100f] mt-0.5 truncate">
                    {selectedTicket.requesterName || 'Workspace Member'}
                  </div>
                  <div className="text-[#555958] truncate">{selectedTicket.requesterEmail}</div>
                </div>
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-[#7c817f]">
                    Workspace Plan
                  </div>
                  <div className="font-mono font-semibold text-[#0e100f] mt-0.5 truncate">
                    {selectedTicket.currentPlanCode || currentPlanLabel}
                  </div>
                  {selectedTicket.contactPhone && (
                    <div className="text-[#555958] inline-flex items-center gap-1 mt-0.5">
                      <Phone className="w-3 h-3" />
                      {selectedTicket.contactPhone}
                    </div>
                  )}
                </div>
              </div>

              {getQuotaChips(selectedTicket).length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#7c817f] mr-1">
                    Requested:
                  </span>
                  {getQuotaChips(selectedTicket).map((chip) => (
                    <span
                      key={chip}
                      className="px-2.5 py-0.5 rounded-full bg-white border border-[#e8e7e2] text-[#0e100f] text-[10px] font-semibold"
                    >
                      {chip}
                    </span>
                  ))}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-0.5">
                <div className="text-[11px] font-bold uppercase tracking-wider text-[#555958]">
                  Conversation History
                </div>
                <span className="text-[10px] text-[#7c817f] tabular-nums">
                  {selectedThread.length + 1} message{selectedThread.length + 1 === 1 ? '' : 's'}
                </span>
              </div>
            </div>

            {/* Scrollable Message Content Only */}
            <div
              ref={messageListScrollRef}
              className="flex-1 min-h-0 overflow-y-auto px-6 py-4 space-y-2.5 bg-[#fafaf8]"
            >
              {/* Initial Customer Request */}
              <div className="rounded-xl border border-[#e8e7e2] bg-white p-3.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[10px] text-[#555958]">
                  <span className="font-bold text-[#0e100f]">
                    {selectedTicket.requesterName || selectedTicket.requesterEmail} · Initial Request
                  </span>
                  <span>{formatDateTime(selectedTicket.createdAt)}</span>
                </div>
                <div className="text-xs text-[#0e100f] whitespace-pre-wrap leading-relaxed">
                  {selectedTicket.message}
                </div>
              </div>

              {(() => {
                const thread = selectedThread;
                if (thread.length === 0) {
                  return (
                    <div className="rounded-xl border border-dashed border-[#d5d4ce] bg-white/70 p-3.5 text-[11px] text-[#555958] leading-relaxed">
                      Our team has received this ticket and has not posted a reply yet. Click{' '}
                      <strong>Refresh Status</strong> below anytime to check for updates.
                    </div>
                  );
                }
                const hiddenReplies = Math.max(0, thread.length - visibleRepliesCount);
                const visibleThread = thread.slice(Math.max(0, thread.length - visibleRepliesCount));
                return (
                  <>
                    {hiddenReplies > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          if (messageListScrollRef.current) {
                            preserveMsgScrollHeightRef.current =
                              messageListScrollRef.current.scrollHeight;
                          }
                          setVisibleRepliesCount((prev) => prev + REPLIES_PAGE_SIZE);
                        }}
                        className="w-full py-1.5 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[11px] font-semibold text-[#0e100f] inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <ChevronUp className="w-3.5 h-3.5 text-[#555958]" />
                        <span>
                          Show {Math.min(REPLIES_PAGE_SIZE, hiddenReplies)} older messages (
                          {hiddenReplies} more)
                        </span>
                      </button>
                    )}
                    {visibleThread.map((entry) => {
                      if (entry.authorType === 'SYSTEM') {
                        return (
                          <div
                            key={entry.id}
                            className="rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 flex items-center justify-between gap-2 text-[11px] text-amber-900"
                          >
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <RotateCcw className="w-3 h-3 text-amber-600 shrink-0" />
                              {entry.body} ({entry.authorEmail})
                            </span>
                            <span className="text-[10px] text-amber-700 shrink-0">
                              {formatDateTime(entry.createdAt)}
                            </span>
                          </div>
                        );
                      }
                      const isTeam = entry.authorType === 'ADMIN';
                      return (
                        <div
                          key={entry.id}
                          className={`rounded-xl border p-3.5 space-y-1.5 ${
                            isTeam
                              ? 'border-emerald-200 bg-emerald-50/70'
                              : 'border-[#cde6df] bg-[#eef7f5]/70'
                          }`}
                        >
                          <div
                            className={`flex flex-wrap items-center justify-between gap-2 text-[10px] ${
                              isTeam ? 'text-emerald-800' : 'text-[#0f5c56]'
                            }`}
                          >
                            <span className="font-bold inline-flex items-center gap-1.5">
                              {isTeam ? (
                                <>
                                  <MailCheck className="w-3.5 h-3.5 text-emerald-600" />
                                  SquadPipe Team ({entry.authorEmail})
                                </>
                              ) : (
                                <>
                                  <User className="w-3.5 h-3.5 text-[#0f5c56]" />
                                  {entry.authorName || entry.authorEmail}
                                </>
                              )}
                            </span>
                            <span className="opacity-80">{formatDateTime(entry.createdAt)}</span>
                          </div>
                          <p
                            className={`text-xs whitespace-pre-wrap leading-relaxed ${
                              isTeam ? 'text-emerald-950' : 'text-[#0e100f]'
                            }`}
                          >
                            {entry.body}
                          </p>
                        </div>
                      );
                    })}
                  </>
                );
              })()}
            </div>

            {/* Sticky Bottom Reply & Reopen Composer */}
            <form
              onSubmit={handleSendReply}
              className="px-6 py-4 border-t border-[#e8e7e2] bg-[#f5f4f0] space-y-3 shrink-0"
            >
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-[#555958]">
                  {selectedTicket.status === 'COMPLETED' || selectedTicket.status === 'DISMISSED'
                    ? 'Reply or Reopen Ticket'
                    : 'Add Follow-up Reply'}
                </label>
                <span className="text-[10px] text-[#7c817f]">
                  {selectedTicket.status === 'COMPLETED' || selectedTicket.status === 'DISMISSED'
                    ? 'Replying automatically reopens this ticket'
                    : 'Notifies our team immediately'}
                </span>
              </div>

              {drawerActionError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800">
                  {drawerActionError}
                </div>
              )}

              <textarea
                rows={4}
                maxLength={4000}
                disabled={replyBusy || reopenBusy}
                value={replyDraft}
                onChange={(e) => setReplyDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    if (!replyBusy && !reopenBusy && replyDraft.trim().length >= 2) {
                      void handleSendReply(e);
                    }
                  }
                }}
                placeholder={
                  selectedTicket.status === 'COMPLETED' || selectedTicket.status === 'DISMISSED'
                    ? 'Write a follow-up note if you still need help (or click Reopen Ticket)...'
                    : 'Write a follow-up question or additional details...'
                }
                className="w-full min-h-[96px] max-h-48 p-3 rounded-xl border border-[#d5d4ce] bg-white text-xs text-[#0e100f] focus:outline-none focus:border-[#0f5c56] focus:ring-1 focus:ring-[#0f5c56] resize-y"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={refreshing || replyBusy || reopenBusy}
                  onClick={() => void loadTickets({ manualRefresh: true })}
                  className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[#0e100f] font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                  <span>Refresh Status</span>
                </button>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {(selectedTicket.status === 'COMPLETED' ||
                    selectedTicket.status === 'DISMISSED') && (
                    <button
                      type="button"
                      disabled={replyBusy || reopenBusy}
                      onClick={() => void handleReopenTicket()}
                      className="h-8 px-3.5 rounded-full border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold text-[11px] inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      <RotateCcw className={`w-3.5 h-3.5 ${reopenBusy ? 'animate-spin' : ''}`} />
                      <span>{reopenBusy ? 'Reopening...' : 'Reopen Ticket'}</span>
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={replyBusy || reopenBusy || replyDraft.trim().length < 2}
                    className="h-8 px-4 rounded-full bg-[#0e100f] hover:bg-[#1c1f1e] disabled:opacity-50 text-white font-semibold text-[11px] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>
                      {replyBusy
                        ? 'Sending...'
                        : selectedTicket.status === 'COMPLETED' ||
                            selectedTicket.status === 'DISMISSED'
                          ? 'Reply & Reopen'
                          : 'Send Reply'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </AnimatedDrawer>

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
          setSelectedTicketId(created.id);
        }}
        showToast={showToast}
      />
    </section>
  );
};
