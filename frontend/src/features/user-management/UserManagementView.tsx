import React, { useState, useEffect } from 'react';
import {
  AlertTriangle,
  Briefcase,
  CheckCircle2,
  ChevronRight,
  Download,
  Eye,
  EyeOff,
  Loader2,
  MapPin,
  Pause,
  Pencil,
  Play,
  Search,
  Send,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { ActionButton } from '../../components/shared/ActionButton';
import { SortableTableHeader } from '../../components/shared/SortableTableHeader';
import { User } from '../../types';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_ROW_CLASS,
  STAFFING_GRID_ROW_STATIC_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_THEAD_CLASS,
  STAFFING_GRID_TH_CLASS,
} from '../../components/shared/StaffingGrid';
import { TablePagination } from '../../components/shared/TablePagination';
import { StatusBadge } from '../../components/shared/StatusBadge';
import {
  formatMissingFieldsMessage,
  getMissingFieldLabels,
  INVALID_FIELD_CLASSES,
} from '../../utils/formValidation';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { SegmentedControl } from '../../components/shared/SegmentedControl';
import { useDebounce } from '../../utils/useDebounce';
import { mapUserFromApi } from '../../utils/entityMappers';
import { getWorkspaceBrandSlug } from '../../utils/workspaceBrand';
import { sortArrayByColumn, useTableSort } from '../../utils/tableSort';
import { AnimatedModal } from '../../components/shared/MotionPrimitives';
import type { WorkspacePlanPolicy } from '../usage/billingTypes';
import type { PlanUpgradePromptDetail } from '../../config/api.config';
import {
  USER_DESK_OPTIONS,
  USER_ROLE_OPTIONS,
  getUserRoleBadgeClass,
  getUserStatusTone,
} from './userUtils';

interface UserManagementViewProps {
  users: User[];
  currentUserIsSuperAdmin?: boolean;
  planPolicy?: WorkspacePlanPolicy | null;
  onRequestUpgrade?: (detail: PlanUpgradePromptDetail) => void;
  onOpenInvitePage?: () => void;
  onSelectUser?: (user: User, startEditing?: boolean) => void;
  onEditUser?: (user: User) => void;
  onToggleRateMask: (user: User) => Promise<void> | void;
  onInviteUser: (user: Partial<User>) => Promise<void> | void;
  onResendInvite?: (user: User) => Promise<void> | void;
  onUpdateUser?: (user: User) => Promise<void> | void;
  onToggleUserStatus?: (user: User) => Promise<void> | void;
  onDeleteUser?: (user: User) => Promise<void> | void;
  showToast: (title: string, message: string, icon?: string) => void;
}

export const UserManagementView: React.FC<UserManagementViewProps> = ({
  users,
  currentUserIsSuperAdmin = false,
  planPolicy,
  onRequestUpgrade,
  onOpenInvitePage,
  onSelectUser,
  onEditUser,
  onToggleRateMask,
  onInviteUser,
  onResendInvite,
  onUpdateUser,
  onToggleUserStatus,
  onDeleteUser,
  showToast,
}) => {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState<'All' | 'Active' | 'Invited' | 'Suspended'>('All');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const tableSort = useTableSort<
    'fullName' | 'role' | 'desk' | 'workload' | 'rateMasked' | 'status'
  >();
  const [tableUsers, setTableUsers] = useState<User[]>(() => users.slice(0, 10));
  const [totalUsers, setTotalUsers] = useState(users.length);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const hasServerSyncRef = React.useRef(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [isInviting, setIsInviting] = useState(false);
  const [inviteValidationAttempted, setInviteValidationAttempted] = useState(false);
  const [editValidationAttempted, setEditValidationAttempted] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [resendingUserId, setResendingUserId] = useState<string | null>(null);

  const debouncedSearch = useDebounce(search, 150);
  const currentUserEmail = users.find((u) => u.isCurrentUser)?.email;

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, roleFilter, statusFilter, tableSort.sort.sortBy, tableSort.sort.sortDir]);

  useEffect(() => {
    let active = true;
    const q = debouncedSearch.toLowerCase();
    const localFiltered = users.filter((u) => {
      const matchesSearch =
        !q ||
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.desk.toLowerCase().includes(q);
      const matchesRole = roleFilter === 'All' || u.role === roleFilter;
      const matchesStatus = statusFilter === 'All' || u.status === statusFilter;
      return matchesSearch && matchesRole && matchesStatus;
    });

    if (!hasServerSyncRef.current && users.length > 0 && !tableSort.sort.sortBy) {
      setTotalUsers(localFiltered.length);
      setTableUsers(localFiltered.slice((page - 1) * limit, page * limit));
      setIsLoadingUsers(false);
    } else {
      setIsLoadingUsers(true);
    }

    apiClient
      .get('/users', {
        params: {
          search: debouncedSearch.trim() || undefined,
          role: roleFilter !== 'All' ? roleFilter : undefined,
          status: statusFilter !== 'All' ? statusFilter : undefined,
          page,
          limit,
          ...tableSort.sortParams,
        },
      })
      .then((res) => {
        if (!active) return;
        if (res.data?.success && Array.isArray(res.data.data)) {
          hasServerSyncRef.current = true;
          const mapped = res.data.data.map((u: any) => mapUserFromApi(u, currentUserEmail));
          setTableUsers(mapped);
          setTotalUsers(res.data.pagination?.total ?? mapped.length);
        }
      })
      .catch(() => {
        if (!active) return;
        const sortedFallback = sortArrayByColumn(localFiltered, tableSort.sort, {
          fullName: (u) => u.name,
          role: (u) => u.role,
          desk: (u) => u.desk,
          workload: (u) => u.workload,
          rateMasked: (u) => u.rateMasked,
          status: (u) => u.status,
        });
        setTotalUsers(sortedFallback.length);
        setTableUsers(sortedFallback.slice((page - 1) * limit, page * limit));
      })
      .finally(() => {
        if (active) setIsLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, [
    debouncedSearch,
    roleFilter,
    statusFilter,
    page,
    limit,
    users,
    currentUserEmail,
    tableSort.sort.sortBy,
    tableSort.sort.sortDir,
    tableSort.sortParams,
  ]);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  const [userToDelete, setUserToDelete] = useState<User | null>(null);
  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    role: 'Technical Recruiter',
    desk: 'US IT Contract (C2C & W2)',
    rateMasked: false,
    canManageBilling: false,
  });

  const filteredUsers = tableUsers;

  const isInviteNameInvalid = inviteValidationAttempted && !newUser.name.trim();
  const isInviteEmailInvalid = inviteValidationAttempted && !newUser.email.trim();
  const isEditNameInvalid = editValidationAttempted && !editingUser?.name.trim();
  const isEditEmailInvalid = editValidationAttempted && !editingUser?.email.trim();

  const handleInviteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isInviting) return;
    const missingFields = getMissingFieldLabels([
      { label: 'Full Name', valid: Boolean(newUser.name.trim()) },
      { label: 'Email', valid: Boolean(newUser.email.trim()) },
    ]);
    if (missingFields.length > 0) {
      setInviteValidationAttempted(true);
      showToast('Validation Error', formatMissingFieldsMessage(missingFields), 'error');
      return;
    }
    setInviteValidationAttempted(false);
    setIsInviting(true);
    try {
      await onInviteUser(newUser);
      setShowInviteModal(false);
      showToast(
        'Invitation Sent',
        `Invitation sent to ${newUser.email} as ${newUser.role}.`
      );
      setNewUser({
        name: '',
        email: '',
        role: 'Technical Recruiter',
        desk: 'US IT Contract (C2C & W2)',
        rateMasked: false,
        canManageBilling: false,
      });
    } catch {
      // Error toast is already displayed by the parent handler
    } finally {
      setIsInviting(false);
    }
  };

  const exportTeamCsv = () => {
    const headers = ['Full Name', 'Email', 'Role', 'Desk', 'Rate Masked', 'Status'];
    const rows = users.map((u) => [
      `"${u.name}"`,
      `"${u.email}"`,
      `"${u.role}"`,
      `"${u.desk}"`,
      u.rateMasked ? 'Yes' : 'No',
      `"${u.status}"`,
    ]);
    const csvContent = [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${getWorkspaceBrandSlug()}_Team_Roster_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    showToast('Export Generated', 'Team roster exported to CSV.');
  };

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in select-none">
      {/* Clean Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-[20px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-snug">Team Members</h1>
          <p className="text-xs text-[#555958] mt-0.5">
            Manage team roles, assigned desks, and rate visibility.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            onClick={exportTeamCsv}
            className="h-8 px-3.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#555958]" />
            <span>Export CSV</span>
          </button>
          <button
            onClick={() => (onOpenInvitePage ? onOpenInvitePage() : setShowInviteModal(true))}
            className="h-8 px-4 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-[11px] font-semibold flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Invite Members</span>
          </button>
        </div>
      </div>

      {/* Main Table Card with Consolidated Filter Subheader */}
      <div className="bg-white rounded-2xl border border-[#e8e7e2] card-shadow overflow-hidden">
        <div className="px-6 py-3.5 border-b border-[#eeede7] bg-[#f5f4f0] flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative w-64">
              <Search className="w-3.5 h-3.5 text-[#7c817f] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name, email, or desk..."
                className="w-full h-8 pl-8 pr-3 border border-[#d5d4ce] rounded-xl text-xs bg-white text-[#0e100f] focus:border-[#0f5c56] focus:outline-none transition-colors"
              />
            </div>

            <CustomSelect
              value={roleFilter}
              onChange={setRoleFilter}
              ariaLabel="Filter team members by role"
              size="sm"
              fullWidth={false}
              minMenuWidth={170}
              options={[
                { value: 'All', label: 'All Roles' },
                ...USER_ROLE_OPTIONS,
              ]}
            />

            <SegmentedControl<'All' | 'Active' | 'Invited' | 'Suspended'>
              value={statusFilter}
              onChange={setStatusFilter}
              ariaLabel="Filter team members by status"
              options={[
                { value: 'All', label: 'All' },
                { value: 'Active', label: 'Active' },
                { value: 'Invited', label: 'Invited' },
                { value: 'Suspended', label: 'Suspended' },
              ]}
            />
          </div>

          <div className="text-[11px] text-[#555958]">
            <span className="font-semibold text-[#0e100f]">{totalUsers}</span> of {users.length} members
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className={STAFFING_GRID_TABLE_CLASS}>
            <thead className={STAFFING_GRID_THEAD_CLASS}>
              <tr>
                <SortableTableHeader
                  label="Member"
                  icon={<UserIcon className="w-3 h-3" />}
                  column="fullName"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="asc"
                  className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                />
                <SortableTableHeader
                  label="Role"
                  icon={<ShieldCheck className="w-3 h-3" />}
                  column="role"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Desk"
                  icon={<MapPin className="w-3 h-3" />}
                  column="desk"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Live Workload"
                  icon={<Briefcase className="w-3 h-3" />}
                  column="workload"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="desc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Rate Access"
                  icon={<Eye className="w-3 h-3" />}
                  column="rateMasked"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Status"
                  icon={<CheckCircle2 className="w-3 h-3" />}
                  column="status"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="asc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <GridColumnHeader
                  icon={<SlidersHorizontal className="w-3 h-3" />}
                  label="Actions"
                  align="right"
                />
              </tr>
            </thead>
            <tbody className="text-[#555958]">
              {filteredUsers.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-[#7c817f]">
                    {search.trim() || roleFilter !== 'All' || statusFilter !== 'All' ? (
                      <>
                        No team members match the current filters.{' '}
                        <button
                          type="button"
                          onClick={() => {
                            setSearch('');
                            setRoleFilter('All');
                            setStatusFilter('All');
                          }}
                          className="font-semibold text-brand-600 hover:text-brand-700 hover:underline cursor-pointer"
                        >
                          Clear Filters
                        </button>
                      </>
                    ) : (
                      <>
                        No team members found. Click{' '}
                        <button
                          type="button"
                          onClick={() => (onOpenInvitePage ? onOpenInvitePage() : setShowInviteModal(true))}
                          className="font-semibold text-brand-600 hover:text-brand-700 hover:underline cursor-pointer"
                        >
                          Invite Team Members
                        </button>{' '}
                        to add one.
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                filteredUsers.map((u) => {
                  const initials = u.name
                    .split(' ')
                    .map((n) => n[0])
                    .join('')
                    .toUpperCase()
                    .slice(0, 2);

                  const isProtectedStatusOrDelete = Boolean(u.isSuperAdmin || u.isCurrentUser);

                  return (
                    <tr
                      key={u.id}
                      onClick={onSelectUser ? () => onSelectUser(u, false) : undefined}
                      className={onSelectUser ? STAFFING_GRID_ROW_CLASS : STAFFING_GRID_ROW_STATIC_CLASS}
                    >
                      {/* Member Name & Email */}
                      <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} whitespace-nowrap`}>
                        <div className="flex items-center gap-3">
                          <div className="w-8 h-8 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#0e100f] flex items-center justify-center font-semibold text-xs flex-shrink-0">
                            {initials}
                          </div>
                          <div>
                            <div className="font-semibold text-[#0e100f] group-hover:text-[#0f5c56] flex items-center gap-1.5 flex-wrap">
                              <span>{u.name}</span>
                              {u.isSuperAdmin && (
                                <StatusBadge
                                  tone="amber"
                                  size="xs"
                                  title="Protected Workspace Super Admin"
                                  label="Super Admin"
                                />
                              )}
                              {!u.isSuperAdmin && u.role === 'Administrator' && u.canManageBilling && (
                                <StatusBadge
                                  tone="brand"
                                  size="xs"
                                  title="Authorized by Super Admin to manage billing & subscriptions"
                                  label="Billing Access"
                                />
                              )}
                              {u.isCurrentUser && (
                                <StatusBadge tone="slate" size="xs" label="You" />
                              )}
                            </div>
                            <div className="text-[11px] text-[#555958]">{u.email}</div>
                          </div>
                        </div>
                      </td>

                      {/* Role Badge */}
                      <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-medium ${getUserRoleBadgeClass(
                            u.role
                          )}`}
                        >
                          {u.role}
                        </span>
                      </td>

                      {/* Desk */}
                      <td className={`${STAFFING_GRID_CELL_CLASS} text-[#555958] whitespace-nowrap`}>{u.desk}</td>

                      {/* Live Workload */}
                      <td className={STAFFING_GRID_CELL_CLASS}>
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#fafaf8] border border-[#e8e7e2] text-[11px] font-medium text-[#555958] whitespace-nowrap">
                          {u.workload || '0 Reqs • 0 Subs • 0 Placements'}
                        </span>
                      </td>

                      {/* Rate Access Toggle */}
                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {(() => {
                          const rateLockedByPlan = Boolean(planPolicy && !planPolicy.rateMaskingEnabled);
                          return (
                            <button
                              type="button"
                              onClick={() => {
                                if (rateLockedByPlan && onRequestUpgrade) {
                                  onRequestUpgrade({
                                    code: 'PLAN_FEATURE_LOCKED',
                                    limitType: 'rate_masking',
                                    requiredPlan: 'starter',
                                    message: `Rate Masking & C2C Margin Tracking is not available on ${planPolicy?.planName || '14-Day Starter Trial'}. Upgrade to Starter ($178/mo) to control rate visibility.`,
                                  });
                                  return;
                                }
                                onToggleRateMask(u);
                              }}
                              title={
                                rateLockedByPlan
                                  ? 'Rate Masking requires Starter ($178/mo)+ — Click to upgrade'
                                  : u.rateMasked
                                    ? 'Click to reveal rates'
                                    : 'Click to mask rates'
                              }
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[11px] font-medium transition-colors cursor-pointer ${rateLockedByPlan
                                ? 'bg-amber-50/70 text-amber-800 border-amber-200 hover:bg-amber-100/70'
                                : u.rateMasked
                                  ? 'bg-[#f5f4f0] text-[#555958] border-[#e8e7e2] hover:bg-[#eeede7]'
                                  : 'bg-white text-[#0e100f] border-[#d5d4ce] hover:bg-[#f5f4f0]'
                                }`}
                            >
                              {rateLockedByPlan ? (
                                <>
                                  <EyeOff className="w-3.5 h-3.5 text-amber-600" />
                                  <span>{u.rateMasked ? 'Masked' : 'Visible'}</span>
                                  <span className="text-[10px] font-semibold text-amber-700">· Starter+</span>
                                </>
                              ) : u.rateMasked ? (
                                <>
                                  <EyeOff className="w-3.5 h-3.5 text-[#7c817f]" />
                                  <span>Masked</span>
                                </>
                              ) : (
                                <>
                                  <Eye className="w-3.5 h-3.5 text-[#0f5c56]" />
                                  <span>Visible</span>
                                </>
                              )}
                            </button>
                          );
                        })()}
                      </td>

                      {/* Status */}
                      <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                        <StatusBadge
                          label={u.status}
                          tone={getUserStatusTone(u.status)}
                        />
                      </td>

                      {/* Actions */}
                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} text-right whitespace-nowrap`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="flex items-center justify-end gap-1">
                          {u.status === 'Invited' && onResendInvite && (
                            <button
                              type="button"
                              disabled={resendingUserId === u.id}
                              onClick={async () => {
                                if (resendingUserId) return;
                                setResendingUserId(u.id);
                                try {
                                  await onResendInvite(u);
                                } finally {
                                  setResendingUserId(null);
                                }
                              }}
                              title="Resend invitation link"
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#eef7f5] hover:border-[#cde6df] text-[#555958] hover:text-[#0f5c56] text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                            >
                              {resendingUserId === u.id ? (
                                <Loader2 className="w-3 h-3 animate-spin text-[#0f5c56]" />
                              ) : (
                                <Send className="w-3 h-3" />
                              )}
                              <span>{resendingUserId === u.id ? 'Sending...' : 'Resend'}</span>
                            </button>
                          )}
                          {onSelectUser && (
                            <button
                              type="button"
                              onClick={() => onSelectUser(u, false)}
                              title="View member details"
                              className="h-7 px-3 rounded-full border border-[#d5d4ce] bg-white text-[11px] font-semibold text-[#0e100f] hover:bg-[#f5f4f0] inline-flex items-center gap-1 transition-colors cursor-pointer"
                            >
                              <span>View</span>
                              <ChevronRight className="w-3 h-3" />
                            </button>
                          )}
                          {onUpdateUser && (!u.isSuperAdmin || u.isCurrentUser) && (
                            <button
                              type="button"
                              onClick={() =>
                                onEditUser
                                  ? onEditUser(u)
                                  : onSelectUser
                                    ? onSelectUser(u, true)
                                    : setEditingUser({ ...u })
                              }
                              title="Edit member"
                              className="p-1.5 rounded-full text-[#7c817f] hover:text-[#0f5c56] hover:bg-[#eef7f5] transition-colors cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={isProtectedStatusOrDelete}
                            onClick={() => {
                              if (u.isSuperAdmin) {
                                showToast(
                                  'Protected Account',
                                  'The Super Admin account cannot be suspended.',
                                  'warning'
                                );
                                return;
                              }
                              if (u.isCurrentUser) {
                                showToast(
                                  'Active Session',
                                  'Cannot suspend your own active administrator account.',
                                  'warning'
                                );
                                return;
                              }
                              if (onToggleUserStatus) {
                                onToggleUserStatus(u);
                              } else {
                                showToast('Status Updated', `${u.name} status toggled.`);
                              }
                            }}
                            title={
                              u.isSuperAdmin
                                ? 'Super Admin cannot be suspended'
                                : u.isCurrentUser
                                  ? 'Cannot suspend your own account'
                                  : u.status === 'Active'
                                    ? 'Suspend member'
                                    : 'Activate member'
                            }
                            className={`p-1.5 rounded-full transition-colors ${isProtectedStatusOrDelete
                              ? 'text-[#d5d4ce] cursor-not-allowed'
                              : 'text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] cursor-pointer'
                              }`}
                          >
                            {u.status === 'Active' ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5 text-emerald-600" />
                            )}
                          </button>
                          <button
                            type="button"
                            disabled={isProtectedStatusOrDelete}
                            onClick={() => {
                              if (u.isSuperAdmin) {
                                showToast(
                                  'Protected Account',
                                  'The Super Admin account cannot be deleted.',
                                  'warning'
                                );
                                return;
                              }
                              if (u.isCurrentUser) {
                                showToast(
                                  'Active Session',
                                  'Cannot delete your own administrator account.',
                                  'warning'
                                );
                                return;
                              }
                              setUserToDelete(u);
                            }}
                            title={
                              u.isSuperAdmin
                                ? 'Super Admin cannot be deleted'
                                : u.isCurrentUser
                                  ? 'Cannot delete your own account'
                                  : 'Remove member'
                            }
                            className={`p-1.5 rounded-full transition-colors ${isProtectedStatusOrDelete
                              ? 'text-[#d5d4ce] cursor-not-allowed'
                              : 'text-[#7c817f] hover:text-rose-600 hover:bg-rose-50 cursor-pointer'
                              }`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
        <TablePagination
          page={page}
          limit={limit}
          total={totalUsers}
          onPageChange={setPage}
          onLimitChange={(nextLimit) => {
            setLimit(nextLimit);
            setPage(1);
          }}
          itemLabel="members"
          isLoading={isLoadingUsers}
        />
      </div>

      {/* Delete Member Confirmation Modal */}
      <AnimatedModal
        isOpen={Boolean(userToDelete)}
        onBackdropClick={() => !isDeleting && setUserToDelete(null)}
        zIndexClass="z-50"
        backdropClassName="bg-[#0e100f]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        panelClassName="bg-[#fafaf8] rounded-2xl popover-shadow border border-[#e8e7e2] w-full max-w-sm overflow-hidden"
        ariaLabel="Remove Team Member"
      >
        {userToDelete && (
          <>
            <div className="p-6 bg-white flex items-start gap-3">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-[15px] font-semibold text-[#0e100f] tracking-[-0.015em]">Remove Team Member?</h3>
                <p className="text-xs text-[#555958] mt-1 leading-relaxed">
                  Are you sure you want to remove <span className="font-semibold text-[#0e100f]">{userToDelete.name}</span> ({userToDelete.email}) from your workspace?
                </p>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeleting}
                onClick={() => setUserToDelete(null)}
                className="h-8 px-4 bg-white border border-[#d5d4ce] rounded-full text-[11px] font-semibold text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <ActionButton
                type="button"
                variant="danger"
                loading={isDeleting}
                loadingText="Removing..."
                onClick={async () => {
                  if (isDeleting) return;
                  setIsDeleting(true);
                  try {
                    if (onDeleteUser) await onDeleteUser(userToDelete);
                    setUserToDelete(null);
                  } catch {
                    setUserToDelete(null);
                  } finally {
                    setIsDeleting(false);
                  }
                }}
                className="h-8 px-4 text-[11px] cursor-pointer"
              >
                Remove Member
              </ActionButton>
            </div>
          </>
        )}
      </AnimatedModal>

      {/* Invite Member Modal */}
      <AnimatedModal
        isOpen={showInviteModal}
        onBackdropClick={() => setShowInviteModal(false)}
        zIndexClass="z-50"
        backdropClassName="bg-[#0e100f]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        panelClassName="bg-[#fafaf8] rounded-2xl popover-shadow border border-[#e8e7e2] w-full max-w-md overflow-hidden"
        ariaLabel="Invite Team Member"
      >
        <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center justify-between">
          <div>
            <h3 className="text-[15px] font-semibold text-[#0e100f] tracking-[-0.015em]">Invite Team Member</h3>
            <p className="text-[11px] text-[#555958] mt-0.5">Grant workspace access and assign a desk</p>
          </div>
          <button
            type="button"
            onClick={() => setShowInviteModal(false)}
            aria-label="Close modal"
            className="w-7 h-7 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] flex items-center justify-center transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form noValidate onSubmit={handleInviteSubmit} className="text-xs">
          <div className="p-6 space-y-4">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-semibold text-[#555958]">
                  Full Name <span className="text-rose-500">*</span>
                </label>
                {isInviteNameInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
              </div>
              <input
                type="text"
                placeholder="e.g. Rachel Adams"
                value={newUser.name}
                onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
                className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none ${isInviteNameInvalid ? INVALID_FIELD_CLASSES : 'border-[#d5d4ce] bg-white text-[#0e100f] focus:border-[#0f5c56]'
                  }`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-semibold text-[#555958]">
                  Corporate Email <span className="text-rose-500">*</span>
                </label>
                {isInviteEmailInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
              </div>
              <input
                type="email"
                placeholder="e.g. r.adams@squadpipe.com"
                value={newUser.email}
                onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
                className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none ${isInviteEmailInvalid ? INVALID_FIELD_CLASSES : 'border-[#d5d4ce] bg-white text-[#0e100f] focus:border-[#0f5c56]'
                  }`}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-[#555958] mb-1">Role</label>
                <CustomSelect
                  value={newUser.role}
                  onChange={(val) =>
                    setNewUser({
                      ...newUser,
                      role: val,
                      canManageBilling: val === 'Administrator' ? newUser.canManageBilling : false,
                    })
                  }
                  ariaLabel="Role"
                  options={[...USER_ROLE_OPTIONS]}
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-[#555958] mb-1">Desk</label>
                <CustomSelect
                  value={newUser.desk}
                  onChange={(val) => setNewUser({ ...newUser, desk: val })}
                  ariaLabel="Desk"
                  options={[...USER_DESK_OPTIONS]}
                />
              </div>
            </div>

            <label className="p-3 bg-white border border-[#e8e7e2] rounded-xl flex items-center justify-between cursor-pointer">
              <div>
                <div className="font-semibold text-[#0e100f] text-xs">Mask Billing Rates</div>
                <div className="text-[11px] text-[#555958]">Hide hourly bill/pay margins from this member</div>
              </div>
              <input
                type="checkbox"
                checked={newUser.rateMasked}
                onChange={(e) => setNewUser({ ...newUser, rateMasked: e.target.checked })}
                className="w-4 h-4 accent-[#0f5c56] rounded border-[#d5d4ce] cursor-pointer"
              />
            </label>

            {newUser.role === 'Administrator' && (
              <label
                className={`p-3 border rounded-xl flex items-center justify-between gap-3 ${currentUserIsSuperAdmin
                  ? 'bg-white border-[#e8e7e2] cursor-pointer'
                  : 'bg-[#f5f4f0] border-[#e8e7e2] cursor-not-allowed opacity-85'
                  }`}
              >
                <div>
                  <div className="font-semibold text-[#0e100f] text-xs">
                    Billing &amp; Subscription Management
                  </div>
                  <div className="text-[11px] text-[#555958]">
                    {currentUserIsSuperAdmin
                      ? 'Grant permission to upgrade plans, add seats, buy credits & manage invoices (default: view-only).'
                      : 'View-only by default. Only the Super Admin can grant billing permissions.'}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(currentUserIsSuperAdmin && newUser.canManageBilling)}
                  disabled={!currentUserIsSuperAdmin}
                  onChange={(e) =>
                    setNewUser({ ...newUser, canManageBilling: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#0f5c56] rounded border-[#d5d4ce] cursor-pointer disabled:cursor-not-allowed shrink-0"
                />
              </label>
            )}
          </div>

          <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isInviting}
              onClick={() => setShowInviteModal(false)}
              className="h-8 px-4 bg-white border border-[#d5d4ce] text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 font-semibold rounded-full text-[11px] transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <ActionButton
              type="submit"
              loading={isInviting}
              loadingText="Sending Invitation..."
              className="h-8 px-4 text-[11px] cursor-pointer"
            >
              Send Invitation
            </ActionButton>
          </div>
        </form>
      </AnimatedModal>

      {/* Edit Team Member Modal */}
      <AnimatedModal
        isOpen={Boolean(editingUser)}
        onBackdropClick={() => !isUpdating && setEditingUser(null)}
        zIndexClass="z-50"
        backdropClassName="bg-[#0e100f]/45 backdrop-blur-[2px] flex items-center justify-center p-4"
        panelClassName="bg-[#fafaf8] rounded-2xl popover-shadow border border-[#e8e7e2] w-full max-w-md overflow-hidden"
        ariaLabel="Edit Team Member"
      >
        {editingUser && (
          <>
            <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold text-[#0e100f] tracking-[-0.015em]">Edit Team Member</h3>
                <p className="text-[11px] text-[#555958] mt-0.5">{editingUser.email}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingUser(null)}
                aria-label="Close modal"
                className="w-7 h-7 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (isUpdating) return;
                const missingFields = getMissingFieldLabels([
                  { label: 'Full Name', valid: Boolean(editingUser.name.trim()) },
                  { label: 'Email', valid: Boolean(editingUser.email.trim()) },
                ]);
                if (missingFields.length > 0) {
                  setEditValidationAttempted(true);
                  showToast('Validation Error', formatMissingFieldsMessage(missingFields), 'error');
                  return;
                }
                setEditValidationAttempted(false);
                setIsUpdating(true);
                try {
                  if (onUpdateUser) await onUpdateUser(editingUser);
                  setEditingUser(null);
                } catch {
                  // Error toast is already displayed by parent handler; keep modal open
                } finally {
                  setIsUpdating(false);
                }
              }}
              className="text-xs"
            >
              <div className="p-6 space-y-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-[#555958]">Full Name *</label>
                    {isEditNameInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
                  </div>
                  <input
                    type="text"
                    value={editingUser.name}
                    onChange={(e) => setEditingUser({ ...editingUser, name: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none ${isEditNameInvalid ? INVALID_FIELD_CLASSES : 'border-[#d5d4ce] bg-white text-[#0e100f] focus:border-[#0f5c56]'
                      }`}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-[#555958]">Email *</label>
                    {isEditEmailInvalid && <span className="text-[11px] font-semibold text-rose-600">Required</span>}
                  </div>
                  <input
                    type="email"
                    value={editingUser.email}
                    onChange={(e) => setEditingUser({ ...editingUser, email: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-xl text-xs focus:outline-none ${isEditEmailInvalid ? INVALID_FIELD_CLASSES : 'border-[#d5d4ce] bg-white text-[#0e100f] focus:border-[#0f5c56]'
                      }`}
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">
                      Role {editingUser.isSuperAdmin ? '(Protected)' : ''}
                    </label>
                    <CustomSelect
                      value={editingUser.role}
                      disabled={Boolean(editingUser.isSuperAdmin)}
                      onChange={(val) =>
                        setEditingUser({
                          ...editingUser,
                          role: val,
                          canManageBilling:
                            val === 'Administrator' ? Boolean(editingUser.canManageBilling) : false,
                        })
                      }
                      ariaLabel="Role"
                      options={[...USER_ROLE_OPTIONS]}
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">
                      Status {editingUser.isSuperAdmin ? '(Protected)' : ''}
                    </label>
                    <CustomSelect
                      value={editingUser.status}
                      disabled={Boolean(editingUser.isSuperAdmin)}
                      onChange={(val) =>
                        setEditingUser({
                          ...editingUser,
                          status: val as User['status'],
                        })
                      }
                      ariaLabel="Status"
                      options={['Active', 'Invited', 'Suspended']}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#555958] mb-1">Desk</label>
                  <CustomSelect
                    value={editingUser.desk}
                    onChange={(val) => setEditingUser({ ...editingUser, desk: val })}
                    ariaLabel="Desk"
                    options={[...USER_DESK_OPTIONS]}
                  />
                </div>

                <label className="p-3 bg-white border border-[#e8e7e2] rounded-xl flex items-center justify-between cursor-pointer">
                  <div>
                    <div className="font-semibold text-[#0e100f] text-xs">Mask Billing Rates</div>
                    <div className="text-[11px] text-[#555958]">Hide hourly bill/pay margins from this member</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={editingUser.rateMasked}
                    onChange={(e) => setEditingUser({ ...editingUser, rateMasked: e.target.checked })}
                    className="w-4 h-4 accent-[#0f5c56] rounded border-[#d5d4ce] cursor-pointer"
                  />
                </label>

                {(editingUser.role === 'Administrator' || editingUser.isSuperAdmin) && (
                  <label
                    className={`p-3 border rounded-xl flex items-center justify-between gap-3 ${editingUser.isSuperAdmin || !currentUserIsSuperAdmin
                      ? 'bg-[#f5f4f0] border-[#e8e7e2] cursor-not-allowed opacity-85'
                      : 'bg-white border-[#e8e7e2] cursor-pointer'
                      }`}
                  >
                    <div>
                      <div className="font-semibold text-[#0e100f] text-xs">
                        Billing &amp; Subscription Management
                      </div>
                      <div className="text-[11px] text-[#555958]">
                        {editingUser.isSuperAdmin
                          ? 'Super Admin always has full billing & subscription control.'
                          : currentUserIsSuperAdmin
                            ? 'Allow this Administrator to manage plans, seats, AI credits & invoices.'
                            : 'View-only by default. Only the Super Admin can change billing access.'}
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(editingUser.isSuperAdmin || editingUser.canManageBilling)}
                      disabled={Boolean(editingUser.isSuperAdmin || !currentUserIsSuperAdmin)}
                      onChange={(e) =>
                        setEditingUser({ ...editingUser, canManageBilling: e.target.checked })
                      }
                      className="w-4 h-4 accent-[#0f5c56] rounded border-[#d5d4ce] cursor-pointer disabled:cursor-not-allowed shrink-0"
                    />
                  </label>
                )}
              </div>

              <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isUpdating}
                  onClick={() => setEditingUser(null)}
                  className="h-8 px-4 bg-white border border-[#d5d4ce] text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 font-semibold rounded-full text-[11px] transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  loading={isUpdating}
                  loadingText="Saving..."
                  className="h-8 px-4 text-[11px] cursor-pointer"
                >
                  Save Changes
                </ActionButton>
              </div>
            </form>
          </>
        )}
      </AnimatedModal>
    </section>
  );
};
