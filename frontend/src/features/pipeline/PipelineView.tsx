import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import {
  DndContext,
  DragEndEvent,
  DragOverEvent,
  DragOverlay,
  DragStartEvent,
  DropAnimation,
  KeyboardSensor,
  PointerSensor,
  CollisionDetection,
  closestCenter,
  defaultDropAnimationSideEffects,
  getFirstCollision,
  pointerWithin,
  rectIntersection,
  useDroppable,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Briefcase,
  Building2,
  Clock,
  Columns,
  Cpu,
  FileSpreadsheet,
  Layers,
  List,
  Lock,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  UsersRound,
  X,
} from 'lucide-react';
import { AiIcon, AiTag } from '../../components/shared/AiBrand';
import { apiClient } from '../../config/api.config';
import { Requirement, Candidate } from '../../types';
import { SortableTableHeader } from '../../components/shared/SortableTableHeader';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_FRAME_CLASS,
  STAFFING_GRID_ROW_STATIC_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_THEAD_CLASS,
  STAFFING_GRID_TH_CLASS,
} from '../../components/shared/StaffingGrid';
import { TablePagination } from '../../components/shared/TablePagination';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { ActionButton } from '../../components/shared/ActionButton';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { RoleSummaryField } from '../../components/shared/RichTextEditor';
import { buildClientSafeSummaryHtml } from '../../utils/richText';
import { ModalPortal } from '../../components/shared/ModalPortal';
import { AnimatedModal } from '../../components/shared/MotionPrimitives';
import { DeleteRequirementModal } from '../../components/shared/DeleteRequirementModal';
import { SkillTagInput } from '../../components/shared/SkillTagInput';
import { useDebounce } from '../../utils/useDebounce';
import { mapRequirementFromApi } from '../../utils/entityMappers';
import { useCurrency } from '../../utils/currency';
import { getStageStyle } from '../../utils/stageStyles';
import { sortArrayByColumn, useTableSort } from '../../utils/tableSort';
import { getWorkspaceBrandSlug, useAiCapabilities } from '../../utils/workspaceBrand';
import { useMasterTaxonomies } from '../../components/shared/DynamicCustomFieldsSection';

type KanbanColumnState = {
  items: Requirement[];
  total: number;
  page: number;
  hasMore: boolean;
  loadingMore: boolean;
};

const kanbanDropAnimation: DropAnimation = {
  duration: 200,
  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
  sideEffects: defaultDropAnimationSideEffects({
    styles: {
      active: {
        opacity: '0',
      },
    },
  }),
};

function loadSavedStageOrder(storageKey: string): Record<string, string[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const normalized: Record<string, string[]> = {};
    for (const [stage, ids] of Object.entries(parsed as Record<string, unknown>)) {
      if (Array.isArray(ids)) {
        normalized[stage] = ids.map((id) => String(id));
      }
    }
    return normalized;
  } catch {
    return {};
  }
}

function saveStageOrder(storageKey: string, orderMap: Record<string, string[]>) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(orderMap));
  } catch {
    // Ignore storage quota errors
  }
}

function applyStageOrderToItems(
  stage: string,
  items: Requirement[],
  orderMap: Record<string, string[]>
): Requirement[] {
  const savedIds = orderMap[stage];
  if (!savedIds || savedIds.length === 0 || items.length <= 1) return items;
  const orderIndex = new Map<string, number>();
  savedIds.forEach((id, idx) => orderIndex.set(id, idx));

  const newItems: Requirement[] = [];
  const orderedExisting: Array<{ req: Requirement; pos: number }> = [];
  for (const item of items) {
    const pos = orderIndex.get(item.id);
    if (pos === undefined) {
      newItems.push(item);
    } else {
      orderedExisting.push({ req: item, pos });
    }
  }
  orderedExisting.sort((a, b) => a.pos - b.pos);
  return [...newItems, ...orderedExisting.map((entry) => entry.req)];
}

interface DroppableKanbanColumnProps {
  stage: string;
  itemIds: string[];
  dotClass: string;
  totalCount: number;
  totalOpenings: number;
  isDropTarget: boolean;
  isMovingIntoStage: boolean;
  children: React.ReactNode;
}

const DroppableKanbanColumn: React.FC<DroppableKanbanColumnProps> = ({
  stage,
  itemIds,
  dotClass,
  totalCount,
  totalOpenings,
  isDropTarget,
  isMovingIntoStage,
  children,
}) => {
  const { setNodeRef } = useDroppable({ id: stage });

  return (
    <div
      ref={setNodeRef}
      data-kanban-stage={stage}
      className={`p-3 rounded-2xl border flex flex-col min-h-[560px] max-h-[calc(100vh-195px)] transition-colors duration-200 ${isMovingIntoStage
        ? 'bg-[#eef7f5]/60 border-[#0f5c56]/40 ring-2 ring-[#0f5c56]/15'
        : isDropTarget
          ? 'border-[#d5d4ce] bg-[#eeede7]'
          : 'bg-[#f5f4f0] border-[#e8e7e2]'
        }`}
    >
      {/* Column Header */}
      <div className="flex items-center justify-between gap-2 px-0.5 pb-2.5 mb-2.5 border-b border-[#e8e7e2] flex-shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotClass}`} />
          <span className="font-bold text-xs text-[#0e100f] tracking-tight truncate">
            {stage}
          </span>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-white border border-[#e8e7e2] text-[#0e100f] flex-shrink-0 tabular-nums">
            {totalCount}
          </span>
        </div>
        {totalOpenings > 0 && (
          <span className="text-[11px] font-medium text-[#7c817f] tabular-nums whitespace-nowrap flex-shrink-0">
            {totalOpenings} {totalOpenings === 1 ? 'opening' : 'openings'}
          </span>
        )}
      </div>

      <SortableContext id={stage} items={itemIds} strategy={verticalListSortingStrategy}>
        <div className="space-y-2.5 overflow-y-auto overflow-x-hidden min-h-0 flex-1 flex flex-col pr-0.5 custom-scrollbar">
          {children}
        </div>
      </SortableContext>
    </div>
  );
};

interface SortableKanbanCardProps {
  req: Requirement;
  children: React.ReactNode;
}

const SortableKanbanCard: React.FC<SortableKanbanCardProps> = ({ req, children }) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: req.id,
    data: { req, stage: req.status },
    transition: {
      duration: 200,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
    },
  });

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...attributes}
      {...listeners}
      className={`group/card flex-shrink-0 rounded-2xl border overflow-hidden select-none touch-none transition-[border-color,background-color,box-shadow,opacity] duration-150 ${isDragging
        ? 'opacity-35 border-dashed border-[#0f5c56] bg-[#eef7f5]/50 shadow-none ring-1 ring-[#0f5c56]/30'
        : 'bg-white border-[#e8e7e2] card-shadow hover:border-[#d5d4ce] hover:shadow-[0_4px_12px_-2px_rgba(14,16,15,0.06),0_2px_4px_-2px_rgba(14,16,15,0.02)] cursor-grab active:cursor-grabbing'
        }`}
    >
      {children}
    </div>
  );
};

interface PipelineViewProps {
  requirements: Requirement[];
  candidates: Candidate[];
  rateMasked?: boolean;
  onStatusChange: (req: Requirement, newStatus: any) => void | Promise<boolean | void>;
  onOpenEmailParser: () => void;
  onOpenMatcher: (req: Requirement) => void;
  onOpenPlacementWizard: (req: Requirement) => void;
  onSelectReq?: (req: Requirement, initialTab?: 'applicants' | 'placed' | 'details') => void;
  onOpenAddReq?: () => void;
  onEditReq?: (req: Requirement) => void;
  onUpdateReq?: (req: Requirement) => void;
  onDeleteReq?: (req: Requirement) => void;
}

export const PipelineView: React.FC<PipelineViewProps> = ({
  requirements,
  candidates,
  rateMasked = false,
  onStatusChange,
  onOpenEmailParser,
  onOpenMatcher,
  onOpenPlacementWizard,
  onSelectReq,
  onOpenAddReq,
  onEditReq,
  onUpdateReq,
  onDeleteReq,
}) => {
  const { symbol: currencySymbol } = useCurrency();
  const aiCapabilities = useAiCapabilities();
  const [displayMode, setDisplayMode] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const tableSort = useTableSort<'title' | 'companyName' | 'applicants' | 'status'>();
  const [serverReqs, setServerReqs] = useState<Requirement[]>(requirements);
  const [totalReqs, setTotalReqs] = useState(requirements.length);
  const [isLoadingReqs, setIsLoadingReqs] = useState(false);
  const KANBAN_PAGE_SIZE = 25;
  const [kanbanColumns, setKanbanColumns] = useState<Record<string, KanbanColumnState>>({});
  const [useServerKanban, setUseServerKanban] = useState(false);
  const [activeDragReq, setActiveDragReq] = useState<Requirement | null>(null);
  const [activeDragWidth, setActiveDragWidth] = useState<number | null>(null);
  const [dragOverStage, setDragOverStage] = useState<Requirement['status'] | null>(null);
  const [editingReq, setEditingReq] = useState<Requirement | null>(null);
  const [editOpenPositions, setEditOpenPositions] = useState<string>('1');
  const [editOpenPosError, setEditOpenPosError] = useState<string>('');
  const [reqToDelete, setReqToDelete] = useState<Requirement | null>(null);
  const [isUpdatingReq, setIsUpdatingReq] = useState(false);

  useEffect(() => {
    if (editingReq) {
      setEditOpenPositions(String(editingReq.openPositions || 1));
      setEditOpenPosError('');
    }
  }, [editingReq?.id]);

  const orderStorageKey = `squadpipe_kanban_order_${getWorkspaceBrandSlug()}`;
  const [stageOrderMap, setStageOrderMap] = useState<Record<string, string[]>>(() =>
    loadSavedStageOrder(orderStorageKey)
  );
  const stageOrderMapRef = useRef<Record<string, string[]>>(stageOrderMap);
  useEffect(() => {
    stageOrderMapRef.current = stageOrderMap;
  }, [stageOrderMap]);

  const suppressClickRef = useRef(false);
  const lastOverIdRef = useRef<string | null>(null);
  const recentlyMovedToNewContainerRef = useRef(false);
  const dragOriginRef = useRef<{
    req: Requirement;
    originStage: string;
    originIndex: number;
    snapshotColumns: Record<string, KanbanColumnState>;
    snapshotReqs: Requirement[];
    snapshotOrderMap: Record<string, string[]>;
  } | null>(null);
  const inFlightStageMovesRef = useRef<Set<string>>(new Set());
  const pendingStageMapRef = useRef<Map<string, { stage: Requirement['status']; until: number }>>(new Map());
  const prevRequirementsMapRef = useRef<Map<string, Requirement>>(
    new Map(requirements.map((r) => [r.id, r]))
  );

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 6,
      },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const debouncedSearch = useDebounce(search, 300);
  const debouncedSearchRef = useRef(debouncedSearch);
  debouncedSearchRef.current = debouncedSearch;

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      recentlyMovedToNewContainerRef.current = false;
    });
    return () => cancelAnimationFrame(raf);
  }, [kanbanColumns, serverReqs]);

  const applyPendingStages = useCallback((list: Requirement[]): Requirement[] => {
    const now = Date.now();
    if (pendingStageMapRef.current.size === 0) return list;
    for (const [id, entry] of pendingStageMapRef.current.entries()) {
      if (entry.until <= now) pendingStageMapRef.current.delete(id);
    }
    if (pendingStageMapRef.current.size === 0) return list;
    return list.map((r) => {
      const pending = pendingStageMapRef.current.get(r.id);
      return pending && r.status !== pending.stage ? { ...r, status: pending.stage } : r;
    });
  }, []);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, displayMode, tableSort.sort.sortBy, tableSort.sort.sortDir]);

  const taxonomies = useMasterTaxonomies(true);
  const requirementsRef = useRef(requirements);
  requirementsRef.current = requirements;

  // Fetch Kanban columns ONLY when query parameters, stages, or display mode change
  // (never refetch on parent `requirements` updates triggered by drag-and-drop).
  useEffect(() => {
    if (displayMode !== 'kanban') return;
    let active = true;

    const stagesParam = (
      Array.isArray(taxonomies.stages) && taxonomies.stages.length > 0
        ? taxonomies.stages
        : ['Requirement', 'Submitted', 'Interview', 'Selected', 'Onboarding']
    ).join(',');

    apiClient
      .get('/requirements/kanban', {
        params: {
          stages: stagesParam,
          search: debouncedSearch.trim() || undefined,
          limit: KANBAN_PAGE_SIZE,
        },
      })
      .then((res) => {
        if (!active || dragOriginRef.current) return;
        if (res.data?.success && res.data.data?.columns) {
          const now = Date.now();
          for (const [id, entry] of pendingStageMapRef.current.entries()) {
            if (entry.until <= now) pendingStageMapRef.current.delete(id);
          }

          const rawCols = res.data.data.columns as Array<{
            stage: string;
            items: any[];
            total?: number;
            hasMore?: boolean;
          }>;
          const nextCols: Record<string, KanbanColumnState> = {};
          const movedToPending = new Map<string, Requirement[]>();

          for (const col of rawCols) {
            const mapped = (col.items || []).map(mapRequirementFromApi);
            const kept: Requirement[] = [];
            let deducted = 0;

            for (const item of mapped) {
              const pending = pendingStageMapRef.current.get(item.id);
              if (pending && pending.stage !== col.stage) {
                deducted += 1;
                const bucket = movedToPending.get(pending.stage) || [];
                bucket.push({ ...item, status: pending.stage });
                movedToPending.set(pending.stage, bucket);
              } else {
                kept.push(item);
              }
            }

            nextCols[col.stage] = {
              items: kept,
              total: Math.max(0, Number(col.total || 0) - deducted),
              page: 1,
              hasMore: Boolean(col.hasMore),
              loadingMore: false,
            };
          }

          const flatItems: Requirement[] = [];
          for (const col of rawCols) {
            const targetCol = nextCols[col.stage];
            const additions = movedToPending.get(col.stage) || [];
            const seenIds = new Set(targetCol.items.map((r) => r.id));
            const uniqueAdditions = additions.filter((r) => !seenIds.has(r.id));
            const combined = [...uniqueAdditions, ...targetCol.items];
            const ordered = applyStageOrderToItems(
              col.stage,
              combined,
              stageOrderMapRef.current
            );
            nextCols[col.stage] = {
              ...targetCol,
              items: ordered,
              total: targetCol.total + uniqueAdditions.length,
            };
            flatItems.push(...ordered);
          }

          setKanbanColumns(nextCols);
          setUseServerKanban(true);
          setServerReqs(flatItems);
          setTotalReqs(Number(res.data.data.total ?? flatItems.length));
        }
      })
      .catch(() => {
        if (!active) return;
        setUseServerKanban(false);
        const q = debouncedSearch.toLowerCase();
        const fallback = applyPendingStages(requirementsRef.current).filter(
          (r) =>
            !q ||
            r.opportunityTitle.toLowerCase().includes(q) ||
            r.companyName.toLowerCase().includes(q) ||
            r.skillsRequired.toLowerCase().includes(q)
        );
        setServerReqs(fallback);
        setTotalReqs(fallback.length);
      })
      .finally(() => {
        if (active) setIsLoadingReqs(false);
      });

    return () => {
      active = false;
    };
  }, [debouncedSearch, displayMode, taxonomies.stages, applyPendingStages]);

  // Fetch paginated table rows ONLY when List mode query params change.
  useEffect(() => {
    if (displayMode !== 'list') return;
    let active = true;

    setIsLoadingReqs(true);
    const params: Record<string, any> = {
      search: debouncedSearch.trim() || undefined,
      page,
      limit,
      ...tableSort.sortParams,
    };

    apiClient
      .get('/requirements', { params })
      .then((res) => {
        if (!active) return;
        if (res.data?.success && Array.isArray(res.data.data)) {
          const mapped = applyPendingStages(res.data.data.map(mapRequirementFromApi));
          setServerReqs(mapped);
          setTotalReqs(res.data.pagination?.total ?? mapped.length);
        }
      })
      .catch(() => {
        if (!active) return;
        const q = debouncedSearch.toLowerCase();
        const fallbackFiltered = applyPendingStages(requirementsRef.current).filter(
          (r) =>
            !q ||
            r.opportunityTitle.toLowerCase().includes(q) ||
            r.companyName.toLowerCase().includes(q) ||
            r.skillsRequired.toLowerCase().includes(q)
        );
        const fallback = sortArrayByColumn(fallbackFiltered, tableSort.sort, {
          title: (r) => r.opportunityTitle,
          companyName: (r) => r.companyName,
          applicants: (r) => r.submissionCount ?? r.submissions?.length ?? 0,
          status: (r) => r.status,
        });
        setTotalReqs(fallback.length);
        setServerReqs(fallback.slice((page - 1) * limit, page * limit));
      })
      .finally(() => {
        if (active) setIsLoadingReqs(false);
      });

    return () => {
      active = false;
    };
  }, [
    debouncedSearch,
    displayMode,
    page,
    limit,
    applyPendingStages,
    tableSort.sort.sortBy,
    tableSort.sort.sortDir,
    tableSort.sortParams,
  ]);

  // Reconcile parent `requirements` updates (edits, creates, deletes, external stage moves)
  // smoothly in-place without triggering a board refetch or jumping dragged cards.
  useEffect(() => {
    const prevMap = prevRequirementsMapRef.current;
    const nextMap = new Map(requirements.map((r) => [r.id, r]));

    // Initial hydration after mount while server kanban already handles the board:
    if (prevMap.size === 0 && requirements.length > 0 && useServerKanban) {
      prevRequirementsMapRef.current = nextMap;
      return;
    }

    const removedIds = new Set<string>();
    for (const id of prevMap.keys()) {
      if (!nextMap.has(id)) removedIds.add(id);
    }

    const addedReqs: Requirement[] = [];
    const updatedReqs: Requirement[] = [];
    for (const req of requirements) {
      const prev = prevMap.get(req.id);
      if (!prev) {
        addedReqs.push(req);
      } else if (prev !== req) {
        updatedReqs.push(req);
      }
    }

    prevRequirementsMapRef.current = nextMap;
    if (removedIds.size === 0 && addedReqs.length === 0 && updatedReqs.length === 0) {
      return;
    }

    const q = debouncedSearchRef.current.trim().toLowerCase();
    const matchesSearch = (r: Requirement) =>
      !q ||
      (r.opportunityTitle || '').toLowerCase().includes(q) ||
      (r.companyName || '').toLowerCase().includes(q) ||
      (r.skillsRequired || '').toLowerCase().includes(q) ||
      (r.code || '').toLowerCase().includes(q);

    const updatedById = new Map(updatedReqs.map((r) => [r.id, r]));

    if (useServerKanban) {
      setKanbanColumns((prevCols) => {
        let changedAny = false;
        const nextCols: Record<string, KanbanColumnState> = { ...prevCols };
        const ensureColCopy = (stage: string) => {
          if (nextCols[stage] === prevCols[stage]) {
            nextCols[stage] = { ...prevCols[stage], items: [...prevCols[stage].items] };
          }
          return nextCols[stage];
        };

        // 1. Removed requirements
        if (removedIds.size > 0) {
          for (const stage of Object.keys(nextCols)) {
            const current = nextCols[stage];
            const filtered = current.items.filter((item) => !removedIds.has(item.id));
            if (filtered.length !== current.items.length) {
              const removedCount = current.items.length - filtered.length;
              nextCols[stage] = {
                ...current,
                items: filtered,
                total: Math.max(0, current.total - removedCount),
              };
              changedAny = true;
            }
          }
        }

        // 2. Updated requirements (patch in-place for local drags, move only external stage changes)
        for (const nextReq of updatedReqs) {
          let currentColStage: string | null = null;
          for (const stage of Object.keys(nextCols)) {
            if (nextCols[stage].items.some((item) => item.id === nextReq.id)) {
              currentColStage = stage;
              break;
            }
          }
          if (!currentColStage) continue;

          const pendingEntry = pendingStageMapRef.current.get(nextReq.id);
          const isLocalPendingMove =
            inFlightStageMovesRef.current.has(nextReq.id) ||
            dragOriginRef.current?.req.id === nextReq.id ||
            Boolean(
              pendingEntry &&
                pendingEntry.stage === nextReq.status &&
                pendingEntry.stage === currentColStage
            );

          if (isLocalPendingMove || currentColStage === nextReq.status) {
            const col = ensureColCopy(currentColStage);
            col.items = col.items.map((item) =>
              item.id === nextReq.id ? { ...nextReq, status: currentColStage as Requirement['status'] } : item
            );
            changedAny = true;
          } else {
            // External stage change (e.g., from detail drawer/dashboard)
            const sourceCol = ensureColCopy(currentColStage);
            sourceCol.items = sourceCol.items.filter((item) => item.id !== nextReq.id);
            sourceCol.total = Math.max(0, sourceCol.total - 1);

            if (nextCols[nextReq.status] && matchesSearch(nextReq)) {
              const targetCol = ensureColCopy(nextReq.status);
              if (!targetCol.items.some((item) => item.id === nextReq.id)) {
                targetCol.items = [nextReq, ...targetCol.items];
                targetCol.total = targetCol.total + 1;
              }
            }
            changedAny = true;
          }
        }

        // 3. Newly created requirements
        for (const newReq of addedReqs) {
          if (!matchesSearch(newReq) || !nextCols[newReq.status]) continue;
          const targetCol = ensureColCopy(newReq.status);
          if (!targetCol.items.some((item) => item.id === newReq.id)) {
            targetCol.items = [newReq, ...targetCol.items];
            targetCol.total = targetCol.total + 1;
            changedAny = true;
          }
        }

        return changedAny ? nextCols : prevCols;
      });
    }

    setServerReqs((prev) => {
      if (!useServerKanban && displayMode === 'kanban') {
        return applyPendingStages(requirements).filter(matchesSearch);
      }

      let next = prev.filter((r) => !removedIds.has(r.id));
      next = next.map((r) => {
        const updated = updatedById.get(r.id);
        if (!updated) return r;
        const pendingEntry = pendingStageMapRef.current.get(r.id);
        const keepCurrentStage =
          inFlightStageMovesRef.current.has(r.id) ||
          dragOriginRef.current?.req.id === r.id ||
          Boolean(pendingEntry && pendingEntry.stage === r.status);
        return keepCurrentStage ? { ...updated, status: r.status } : updated;
      });

      if (displayMode === 'kanban' && addedReqs.length > 0) {
        const existingIds = new Set(next.map((r) => r.id));
        const toPrepend = addedReqs.filter((r) => !existingIds.has(r.id) && matchesSearch(r));
        if (toPrepend.length > 0) next = [...toPrepend, ...next];
      }

      return next;
    });

    if (addedReqs.length > 0 || removedIds.size > 0) {
      setTotalReqs((prev) => Math.max(0, prev + addedReqs.length - removedIds.size));
    }
  }, [requirements, useServerKanban, displayMode, applyPendingStages]);

  const handleLoadMoreStage = useCallback(
    async (stage: string) => {
      const col = kanbanColumns[stage];
      if (!col || col.loadingMore || !col.hasMore) return;
      const nextPage = col.page + 1;
      setKanbanColumns((prev) => ({
        ...prev,
        [stage]: { ...prev[stage], loadingMore: true },
      }));
      try {
        const res = await apiClient.get('/requirements', {
          params: {
            status: stage,
            search: debouncedSearch.trim() || undefined,
            page: nextPage,
            limit: KANBAN_PAGE_SIZE,
            view: 'kanban',
          },
        });
        if (res.data?.success && Array.isArray(res.data.data)) {
          const nextItems = applyPendingStages(res.data.data.map(mapRequirementFromApi));
          setKanbanColumns((prev) => {
            const current = prev[stage];
            if (!current) return prev;
            const existingIds = new Set(current.items.map((i) => i.id));
            const mergedRaw = [...current.items, ...nextItems.filter((i) => !existingIds.has(i.id))];
            const merged = applyStageOrderToItems(stage, mergedRaw, stageOrderMapRef.current);
            const total = res.data.pagination?.total ?? current.total;
            return {
              ...prev,
              [stage]: {
                items: merged,
                total,
                page: nextPage,
                hasMore: merged.length < total,
                loadingMore: false,
              },
            };
          });
        }
      } catch {
        setKanbanColumns((prev) =>
          prev[stage] ? { ...prev, [stage]: { ...prev[stage], loadingMore: false } } : prev
        );
      }
    },
    [kanbanColumns, debouncedSearch, applyPendingStages]
  );

  const stageOrder: string[] = useMemo(() => {
    const base =
      Array.isArray(taxonomies.stages) && taxonomies.stages.length > 0
        ? taxonomies.stages
        : ['Requirement', 'Submitted', 'Interview', 'Selected', 'Onboarding'];
    const seen = new Set(base);
    const result = [...base];
    for (const r of serverReqs) {
      if (r.status && !seen.has(r.status)) {
        seen.add(r.status);
        result.push(r.status);
      }
    }
    return result;
  }, [taxonomies.stages, serverReqs]);

  const getStageMeta = (stage: string) => {
    const idx = Math.max(0, stageOrder.indexOf(stage));
    const style = getStageStyle(stage, idx);
    return {
      dotClass: style.dot,
      pillClass: style.badge,
      tableBadge: style.badge,
    };
  };

  const filteredReqs = serverReqs;

  const handleExportExcel = () => {
    const headers = [
      'Req Code',
      'Opportunity Title',
      'Client Company',
      'Client Contact',
      'Open Positions',
      'Filled',
      'Location',
      'Skills Required',
      'Assigned Resource',
      'Stage',
    ];
    const rows = filteredReqs.map((r) => [
      `"${(r.code || '').replace(/"/g, '""')}"`,
      `"${(r.opportunityTitle || '').replace(/"/g, '""')}"`,
      `"${(r.companyName || '').replace(/"/g, '""')}"`,
      `"${(r.clientContact || '').replace(/"/g, '""')}"`,
      `${r.openPositions || 1}`,
      `${r.filledPositions ?? r.activePlacements?.length ?? 0}`,
      `"${(r.location || '').replace(/"/g, '""')}"`,
      `"${(r.skillsRequired || '').replace(/"/g, '""')}"`,
      `"${(r.resourceName || '-').replace(/"/g, '""')}"`,
      `"${(r.status || '').replace(/"/g, '""')}"`,
    ]);
    const csv = [headers.join(','), ...rows.map((row) => row.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${getWorkspaceBrandSlug()}_Requirements_List_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const getItemsForStage = useCallback(
    (stage: string): Requirement[] => {
      if (useServerKanban && kanbanColumns[stage]) {
        return kanbanColumns[stage].items;
      }
      return applyStageOrderToItems(
        stage,
        serverReqs.filter((r) => r.status === stage),
        stageOrderMapRef.current
      );
    },
    [useServerKanban, kanbanColumns, serverReqs]
  );

  const findStageContainer = useCallback(
    (id: string): string | null => {
      if (stageOrder.includes(id)) return id;
      for (const st of stageOrder) {
        if (getItemsForStage(st).some((r) => r.id === id)) {
          return st;
        }
      }
      return null;
    },
    [stageOrder, getItemsForStage]
  );

  const collisionDetectionStrategy: CollisionDetection = useCallback(
    (args) => {
      if (recentlyMovedToNewContainerRef.current && lastOverIdRef.current) {
        return [{ id: lastOverIdRef.current }];
      }

      const pointerIntersections = pointerWithin(args);
      const intersections =
        pointerIntersections.length > 0 ? pointerIntersections : rectIntersection(args);
      let overId = getFirstCollision(intersections, 'id');

      if (overId != null) {
        const overKey = String(overId);
        if (stageOrder.includes(overKey)) {
          const colItems = getItemsForStage(overKey);
          if (colItems.length > 0) {
            const colItemIds = new Set(colItems.map((r) => r.id));
            const closest = closestCenter({
              ...args,
              droppableContainers: args.droppableContainers.filter((c) =>
                colItemIds.has(String(c.id))
              ),
            });
            overId = closest[0]?.id ?? overId;
          }
        }
        lastOverIdRef.current = String(overId);
        return [{ id: overId }];
      }

      return lastOverIdRef.current ? [{ id: lastOverIdRef.current }] : [];
    },
    [stageOrder, getItemsForStage]
  );

  const rollbackSingleCardStage = useCallback(
    (
      reqId: string,
      originStage: string,
      originIndex: number,
      snapshotOrderMap: Record<string, string[]>
    ) => {
      setKanbanColumns((prev) => {
        let movingCard: Requirement | null = null;
        let currentStage: string | null = null;

        for (const [st, col] of Object.entries(prev)) {
          const found = col.items.find((r) => r.id === reqId);
          if (found) {
            movingCard = found;
            currentStage = st;
            break;
          }
        }
        if (!movingCard || !currentStage || currentStage === originStage) return prev;

        const restoredCard: Requirement = {
          ...movingCard,
          status: originStage as Requirement['status'],
        };
        const next = { ...prev };

        if (next[currentStage]) {
          next[currentStage] = {
            ...next[currentStage],
            items: next[currentStage].items.filter((r) => r.id !== reqId),
            total: Math.max(0, next[currentStage].total - 1),
          };
        }
        if (next[originStage]) {
          const withoutDup = next[originStage].items.filter((r) => r.id !== reqId);
          const insertIdx = Math.max(0, Math.min(withoutDup.length, originIndex));
          next[originStage] = {
            ...next[originStage],
            items: [
              ...withoutDup.slice(0, insertIdx),
              restoredCard,
              ...withoutDup.slice(insertIdx),
            ],
            total: next[originStage].total + 1,
          };
        }
        return next;
      });

      setServerReqs((prev) =>
        prev.map((r) =>
          r.id === reqId ? { ...r, status: originStage as Requirement['status'] } : r
        )
      );

      const mergedOrderMap = {
        ...stageOrderMapRef.current,
        [originStage]: snapshotOrderMap[originStage] ?? stageOrderMapRef.current[originStage] ?? [],
      };
      stageOrderMapRef.current = mergedOrderMap;
      setStageOrderMap(mergedOrderMap);
      saveStageOrder(orderStorageKey, mergedOrderMap);
    },
    [orderStorageKey]
  );

  const handleDragStart = useCallback(
    (event: DragStartEvent) => {
      const activeId = String(event.active.id);
      const req =
        (event.active.data.current?.req as Requirement | undefined) ||
        serverReqs.find((r) => r.id === activeId);
      if (!req) return;

      const originItems = getItemsForStage(req.status);
      const originIndex = Math.max(
        0,
        originItems.findIndex((r) => r.id === activeId)
      );

      suppressClickRef.current = true;
      lastOverIdRef.current = activeId;
      recentlyMovedToNewContainerRef.current = false;
      dragOriginRef.current = {
        req,
        originStage: req.status,
        originIndex,
        snapshotColumns: kanbanColumns,
        snapshotReqs: serverReqs,
        snapshotOrderMap: stageOrderMapRef.current,
      };
      setActiveDragReq(req);
      setActiveDragWidth(event.active.rect.current.initial?.width ?? null);
      setDragOverStage(req.status);
    },
    [getItemsForStage, kanbanColumns, serverReqs]
  );

  const handleDragOver = useCallback(
    (event: DragOverEvent) => {
      const { active, over } = event;
      if (!over) return;
      const activeId = String(active.id);
      const overId = String(over.id);
      if (activeId === overId) return;

      const activeContainer = findStageContainer(activeId);
      const overContainer = findStageContainer(overId);
      if (!activeContainer || !overContainer) return;

      setDragOverStage(overContainer);
      if (activeContainer === overContainer) return;

      const fromItems = getItemsForStage(activeContainer);
      const overItems = getItemsForStage(overContainer);
      const movingCard = fromItems.find((r) => r.id === activeId);
      if (!movingCard) return;

      const updatedCard: Requirement = {
        ...movingCard,
        status: overContainer as Requirement['status'],
      };
      const overIndex = overItems.findIndex((r) => r.id === overId);

      let newIndex: number;
      if (stageOrder.includes(overId)) {
        newIndex = overItems.length;
      } else {
        const activeTranslated = active.rect.current.translated;
        const activeCenterY = activeTranslated
          ? activeTranslated.top + activeTranslated.height / 2
          : null;
        const isBelowOverItem = Boolean(
          activeCenterY !== null && activeCenterY > over.rect.top + over.rect.height / 2
        );
        const modifier = isBelowOverItem ? 1 : 0;
        newIndex = overIndex >= 0 ? overIndex + modifier : overItems.length;
      }
      newIndex = Math.max(0, Math.min(overItems.length, newIndex));

      const nextFromItems = fromItems.filter((r) => r.id !== activeId);
      const nextOverItems = [
        ...overItems.slice(0, newIndex),
        updatedCard,
        ...overItems.slice(newIndex),
      ];

      recentlyMovedToNewContainerRef.current = true;
      stageOrderMapRef.current = {
        ...stageOrderMapRef.current,
        [activeContainer]: nextFromItems.map((r) => r.id),
        [overContainer]: nextOverItems.map((r) => r.id),
      };

      setKanbanColumns((prev) => {
        if (!prev[activeContainer] && !prev[overContainer]) return prev;
        const next = { ...prev };
        if (next[activeContainer]) {
          next[activeContainer] = {
            ...next[activeContainer],
            items: nextFromItems,
            total: Math.max(0, next[activeContainer].total - 1),
          };
        }
        if (next[overContainer]) {
          next[overContainer] = {
            ...next[overContainer],
            items: nextOverItems,
            total: next[overContainer].total + 1,
          };
        }
        return next;
      });

      setServerReqs((prev) => {
        const without = prev.filter((r) => r.id !== activeId);
        const nextAnchorId = nextOverItems[newIndex + 1]?.id;
        if (nextAnchorId) {
          const anchorIdx = without.findIndex((r) => r.id === nextAnchorId);
          if (anchorIdx !== -1) {
            return [...without.slice(0, anchorIdx), updatedCard, ...without.slice(anchorIdx)];
          }
        }
        return [...without, updatedCard];
      });
    },
    [findStageContainer, getItemsForStage, stageOrder]
  );

  const handleDragCancel = useCallback(() => {
    const origin = dragOriginRef.current;
    if (origin) {
      setKanbanColumns(origin.snapshotColumns);
      setServerReqs(origin.snapshotReqs);
      stageOrderMapRef.current = origin.snapshotOrderMap;
      setStageOrderMap(origin.snapshotOrderMap);
    }
    dragOriginRef.current = null;
    lastOverIdRef.current = null;
    recentlyMovedToNewContainerRef.current = false;
    setActiveDragReq(null);
    setActiveDragWidth(null);
    setDragOverStage(null);
    setTimeout(() => {
      suppressClickRef.current = false;
    }, 0);
  }, []);

  const handleDragEnd = useCallback(
    (event: DragEndEvent) => {
      const origin = dragOriginRef.current;
      dragOriginRef.current = null;
      lastOverIdRef.current = null;
      recentlyMovedToNewContainerRef.current = false;
      setActiveDragReq(null);
      setActiveDragWidth(null);
      setDragOverStage(null);
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);

      if (!origin) return;

      const { active, over } = event;
      if (!over) {
        setKanbanColumns(origin.snapshotColumns);
        setServerReqs(origin.snapshotReqs);
        stageOrderMapRef.current = origin.snapshotOrderMap;
        setStageOrderMap(origin.snapshotOrderMap);
        return;
      }

      const activeId = String(active.id);
      const overId = String(over.id);
      const currentContainer = findStageContainer(activeId);
      const overContainer = findStageContainer(overId) ?? currentContainer;

      if (!currentContainer || !overContainer) {
        setKanbanColumns(origin.snapshotColumns);
        setServerReqs(origin.snapshotReqs);
        stageOrderMapRef.current = origin.snapshotOrderMap;
        setStageOrderMap(origin.snapshotOrderMap);
        return;
      }

      const itemsInTarget = getItemsForStage(overContainer);
      const activeIdx = itemsInTarget.findIndex((r) => r.id === activeId);
      const overIdx = itemsInTarget.findIndex((r) => r.id === overId);

      let finalTargetItems = itemsInTarget;
      if (activeIdx !== -1 && overIdx !== -1 && activeIdx !== overIdx) {
        finalTargetItems = arrayMove(itemsInTarget, activeIdx, overIdx);
        setKanbanColumns((prev) =>
          prev[overContainer]
            ? {
                ...prev,
                [overContainer]: {
                  ...prev[overContainer],
                  items: finalTargetItems,
                },
              }
            : prev
        );
        setServerReqs((prev) => {
          const withoutStage = prev.filter((r) => r.status !== overContainer);
          return [...withoutStage, ...finalTargetItems];
        });
      }

      const originStageItems =
        origin.originStage === overContainer
          ? finalTargetItems
          : getItemsForStage(origin.originStage).filter((r) => r.id !== activeId);

      const nextOrderMap: Record<string, string[]> = {
        ...stageOrderMapRef.current,
        [origin.originStage]: originStageItems.map((r) => r.id),
        [overContainer]: finalTargetItems.map((r) => r.id),
      };
      stageOrderMapRef.current = nextOrderMap;
      setStageOrderMap(nextOrderMap);
      saveStageOrder(orderStorageKey, nextOrderMap);

      if (overContainer !== origin.originStage) {
        inFlightStageMovesRef.current.add(origin.req.id);
        pendingStageMapRef.current.set(origin.req.id, {
          stage: overContainer as Requirement['status'],
          until: Date.now() + 5000,
        });

        Promise.resolve(onStatusChange(origin.req, overContainer as Requirement['status']))
          .then((result) => {
            if (result === false) {
              pendingStageMapRef.current.delete(origin.req.id);
              rollbackSingleCardStage(
                origin.req.id,
                origin.originStage,
                origin.originIndex,
                origin.snapshotOrderMap
              );
            }
          })
          .finally(() => {
            inFlightStageMovesRef.current.delete(origin.req.id);
          });
      }
    },
    [
      findStageContainer,
      getItemsForStage,
      onStatusChange,
      orderStorageKey,
      rollbackSingleCardStage,
    ]
  );

  const handleCardTitleClick = (req: Requirement) => {
    if (suppressClickRef.current) return;
    if (onSelectReq) onSelectReq(req);
  };

  const getSkillsList = (skillsStr?: string) =>
    String(skillsStr || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  const getTwoInitials = (name?: string): string => {
    const parts = String(name || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return 'C';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
  };

  const getSingleInitial = (name?: string): string => {
    const ch = String(name || '').trim()[0];
    return ch ? ch.toUpperCase() : 'C';
  };

  const formatRelativeTime = (dateInput?: string): string => {
    if (!dateInput) return 'Today';
    const parsed = new Date(dateInput);
    if (isNaN(parsed.getTime())) return 'Today';
    const diffMs = Math.max(0, Date.now() - parsed.getTime());
    const diffMins = Math.floor(diffMs / 60000);
    if (diffMins < 60 && String(dateInput).includes('T')) {
      return diffMins <= 1 ? 'Just now' : `${diffMins}m ago`;
    }
    const diffHours = Math.floor(diffMs / 3600000);
    if (diffHours < 24 && String(dateInput).includes('T')) {
      return `${diffHours}h ago`;
    }
    const diffDays = Math.floor(diffMs / 86400000);
    if (diffDays <= 0) return 'Today';
    if (diffDays === 1) return '1 day ago';
    if (diffDays < 30) return `${diffDays} days ago`;
    const diffMonths = Math.floor(diffDays / 30);
    return diffMonths === 1 ? '1 month ago' : `${diffMonths} months ago`;
  };

  const avatarPalette = [
    'bg-[#f5f4f0] text-[#0e100f] border border-[#e8e7e2]',
    'bg-[#eef7f5] text-[#0f5c56] border border-[#0f5c56]/25',
    'bg-[#fafaf8] text-[#555958] border border-[#e8e7e2]',
  ];

  const renderCardBody = (req: Requirement) => {
    const meta = getStageMeta(req.status);
    const skills = getSkillsList(req.skillsRequired);
    // Show 2 wider skill chips if the first two skills are long, otherwise up to 3
    const firstTwoLen = (skills[0]?.length || 0) + (skills[1]?.length || 0);
    const maxVisibleSkills = firstTwoLen > 18 ? 2 : 3;
    const visibleSkills = skills.slice(0, maxVisibleSkills);
    const extraSkillCount = Math.max(0, skills.length - visibleSkills.length);

    const activeSubs = (req.submissions || []).filter((s) => s.stage !== 'Closed');
    const totalApplicants =
      activeSubs.length > 0 ? activeSubs.length : (req.submissionCount ?? (req.resourceName ? 1 : 0));
    const singleApplicantName = activeSubs[0]?.fullName || req.resourceName || 'Applicant';
    const previewNames =
      activeSubs.length > 0
        ? activeSubs.slice(0, 3).map((s) => s.fullName)
        : req.resourceName
          ? [req.resourceName]
          : [];
    const timeLabel = formatRelativeTime(req.createdAt);
    const openPos = Math.max(1, Number(req.openPositions) || 1);
    const filledPos = req.filledPositions ?? req.activePlacements?.length ?? 0;
    const workModeTag = req.workModel || (req.location?.toLowerCase().includes('remote') ? 'Remote' : '');

    return (
      <div className="p-3.5 space-y-2.5">
        {/* Row 1: Stage Dot + Req Code + Openings Pill & Bill Rate */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <button
              type="button"
              data-allow-drag="true"
              onClick={() => handleCardTitleClick(req)}
              className="inline-flex items-center gap-1.5 text-[11px] font-mono font-semibold text-[#7c817f] hover:text-[#0f5c56] transition-colors cursor-pointer"
            >
              <span className={`w-2 h-2 rounded-full flex-shrink-0 ${meta.dotClass}`} />
              <span>{req.code}</span>
            </button>

            <StatusBadge
              tone={
                filledPos >= openPos
                  ? 'emerald'
                  : filledPos > 0
                    ? 'brand'
                    : 'slate'
              }
              size="xs"
              label={filledPos > 0 ? `${filledPos}/${openPos} Filled` : `${openPos} Open`}
            />
          </div>

          {!rateMasked && Boolean(req.targetBillRate) && (
            <span className="tabular-nums whitespace-nowrap bg-[#f5f4f0] border border-[#e8e7e2] px-2 py-0.5 rounded-full">
              <span className="text-[12px] font-bold font-mono text-[#0e100f]">
                {currencySymbol}
                {req.targetBillRate}
              </span>
              <span className="text-[11px] font-normal text-[#7c817f]">/hr</span>
            </span>
          )}
        </div>

        {/* Row 2: Role Title & Client Company + Work Model */}
        <div className="space-y-1">
          <h4
            onClick={() => handleCardTitleClick(req)}
            title={req.opportunityTitle}
            className="font-semibold text-sm text-[#0e100f] leading-[1.35] line-clamp-2 tracking-tight cursor-pointer hover:text-[#0f5c56] transition-colors"
          >
            {req.opportunityTitle}
          </h4>
          <div className="flex items-center gap-1.5 text-[12px] text-[#555958] min-w-0">
            <Building2 className="w-3.5 h-3.5 text-[#7c817f] flex-shrink-0" />
            <span className="truncate font-medium text-[#555958]" title={req.companyName}>
              {req.companyName}
            </span>
            {workModeTag && (
              <>
                <span className="text-[#d5d4ce] flex-shrink-0">&middot;</span>
                <span className="text-[11px] text-[#7c817f] flex-shrink-0">{workModeTag}</span>
              </>
            )}
          </div>
        </div>

        {/* Row 3: Readable Skill Tags */}
        {visibleSkills.length > 0 && (
          <div className="flex items-center gap-1 flex-wrap pt-0.5">
            {visibleSkills.map((sk) => (
              <span
                key={sk}
                title={sk}
                className="px-2.5 py-0.5 rounded-full bg-[#fafaf8] border border-[#e8e7e2] text-[#555958] text-[11px] font-medium whitespace-nowrap truncate max-w-[145px]"
              >
                {sk}
              </span>
            ))}
            {extraSkillCount > 0 && (
              <span
                title={skills.slice(visibleSkills.length).join(', ')}
                className="px-2 py-0.5 rounded-full bg-[#f5f4f0] border border-[#e8e7e2] text-[#555958] text-[11px] font-semibold whitespace-nowrap flex-shrink-0"
              >
                +{extraSkillCount}
              </span>
            )}
          </div>
        )}

        {/* Row 4: Unified Footer — Applicants + Hover Edit/Delete + Match Pill */}
        <div className="pt-2.5 border-t border-[#eeede7] flex items-center justify-between gap-1.5">
          <button
            type="button"
            onClick={() => handleCardTitleClick(req)}
            title={
              activeSubs.length > 0
                ? activeSubs.map((s) => `${s.fullName} (${s.stage})`).join(', ')
                : totalApplicants > 0
                  ? singleApplicantName
                  : `Posted ${timeLabel}`
            }
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer group/app"
          >
            {totalApplicants > 0 ? (
              <>
                {previewNames.length > 0 ? (
                  <div className="flex items-center -space-x-1.5 flex-shrink-0">
                    {previewNames.map((name, idx) => (
                      <span
                        key={`${name}_${idx}`}
                        className={`w-5 h-5 rounded-full text-[11px] font-semibold flex items-center justify-center ring-2 ring-white ${avatarPalette[idx % avatarPalette.length]
                          }`}
                      >
                        {previewNames.length === 1 ? getTwoInitials(name) : getSingleInitial(name)}
                      </span>
                    ))}
                  </div>
                ) : (
                  <UsersRound className="w-3.5 h-3.5 text-[#7c817f] flex-shrink-0" />
                )}
                <span className="text-[12px] font-medium text-[#555958] group-hover/app:text-[#0f5c56] truncate transition-colors">
                  {totalApplicants === 1 && previewNames.length === 1
                    ? singleApplicantName
                    : `${totalApplicants} applicants`}
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] text-[#7c817f]">
                <Clock className="w-3 h-3 text-[#a8aba9] flex-shrink-0" />
                <span>{timeLabel}</span>
              </span>
            )}
          </button>

          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="flex items-center gap-1 flex-shrink-0"
          >
            {(onEditReq || onUpdateReq) && (
              <button
                type="button"
                onClick={() => {
                  if (onEditReq) {
                    onEditReq(req);
                    return;
                  }
                  setEditingReq({ ...req });
                }}
                title="Edit requirement"
                aria-label="Edit requirement"
                className="p-1.5 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] opacity-0 group-hover/card:opacity-100 focus:opacity-100 transition-all cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            {onDeleteReq && (
              <button
                type="button"
                onClick={() => setReqToDelete(req)}
                title={
                  filledPos > 0
                    ? `Protected: ${filledPos} active billable consultant(s) attached`
                    : 'Delete requirement'
                }
                aria-label={
                  filledPos > 0
                    ? `Protected: ${filledPos} active billable consultant(s) attached`
                    : 'Delete requirement'
                }
                className={`p-1.5 rounded-full opacity-0 group-hover/card:opacity-100 focus:opacity-100 transition-all cursor-pointer ${filledPos > 0
                  ? 'text-amber-500 hover:text-amber-700 hover:bg-amber-50'
                  : 'text-[#7c817f] hover:text-rose-600 hover:bg-rose-50'
                  }`}
              >
                {filledPos > 0 ? <Lock className="w-3 h-3" /> : <Trash2 className="w-3 h-3" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => onOpenMatcher(req)}
              title="Match bench consultants"
              className="px-3 py-1 rounded-full border border-[#d5d4ce] bg-white hover:border-[#0f5c56]/40 hover:bg-[#eef7f5] text-[#0e100f] hover:text-[#0f5c56] text-[11px] font-semibold inline-flex items-center gap-1 transition-all cursor-pointer whitespace-nowrap"
            >
              <UsersRound className="w-3 h-3 flex-shrink-0" />
              <span>Match</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      {/* Header matching Prototype */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-[20px] font-semibold text-[#0e100f] tracking-[-0.024em] leading-snug">Pipeline</h1>
          <p className="text-xs text-[#7c817f] mt-0.5">
            Track open job requirements and candidate submissions across stages.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenEmailParser}
            className="h-9 px-4 rounded-full border border-[#d5d4ce] bg-white text-[#0e100f] text-xs font-semibold hover:bg-[#f5f4f0] flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <AiIcon className="w-3.5 h-3.5 text-[#0f5c56] shrink-0" />
            <span>Parse Email</span>
            {aiCapabilities.enabled && <AiTag />}
          </button>
          {onOpenAddReq && (
            <button
              onClick={onOpenAddReq}
              className="h-9 px-4 rounded-full bg-[#0e100f] text-white text-xs font-semibold hover:bg-[#1c1f1e] flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" strokeWidth={2} />
              <span>Add Requirement</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-[#f5f4f0] px-4 py-2.5 rounded-2xl border border-[#e8e7e2] card-shadow">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="flex bg-white p-0.5 rounded-full border border-[#d5d4ce]">
            <button
              onClick={() => setDisplayMode('kanban')}
              className={`h-7 px-3.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${displayMode === 'kanban'
                ? 'bg-[#0e100f] text-white'
                : 'text-[#555958] hover:text-[#0e100f]'
                }`}
            >
              <Columns className="w-3.5 h-3.5" />
              <span>Kanban</span>
            </button>
            <button
              onClick={() => setDisplayMode('list')}
              className={`h-7 px-3.5 rounded-full text-[11px] font-semibold flex items-center gap-1.5 transition-all cursor-pointer ${displayMode === 'list'
                ? 'bg-[#0e100f] text-white'
                : 'text-[#555958] hover:text-[#0e100f]'
                }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>Table</span>
            </button>
          </div>

          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#7c817f] pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter pipeline orders..."
              className="h-9 pl-8 pr-7 bg-white border border-[#d5d4ce] rounded-xl text-xs w-64 text-[#0e100f] placeholder:text-[#7c817f] outline-none focus:border-[#0f5c56] transition-all"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                title="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#7c817f] hover:text-[#0e100f] cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 text-[11px] text-[#555958]">
          {displayMode === 'list' && (
            <button
              type="button"
              onClick={handleExportExcel}
              className="h-9 px-4 rounded-full border border-[#d5d4ce] hover:bg-white text-[#0e100f] text-xs font-semibold flex items-center gap-1.5 bg-white transition-colors cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#0f5c56]" />
              <span>Export to Excel</span>
            </button>
          )}
          <span className="text-[11px] font-medium text-[#555958] bg-white border border-[#e8e7e2] px-2.5 py-0.5 rounded-full tabular-nums">
            {totalReqs} {totalReqs === 1 ? 'requisition' : 'requisitions'}
          </span>
          {displayMode === 'kanban' && (
            <span className="hidden md:inline text-[#7c817f]">Drag cards between columns to update stage</span>
          )}
        </div>
      </div>

      {/* Kanban Mode */}
      {displayMode === 'kanban' ? (
        <DndContext
          sensors={sensors}
          collisionDetection={collisionDetectionStrategy}
          autoScroll={{ threshold: { x: 0.12, y: 0.15 }, acceleration: 12 }}
          onDragStart={handleDragStart}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={handleDragCancel}
        >
          <div className="overflow-x-auto pb-2 -mx-1 px-1 custom-scrollbar">
            <div
              style={{
                gridTemplateColumns: `repeat(${Math.max(1, stageOrder.length)}, minmax(310px, 1fr))`,
              }}
              className="grid gap-4 items-stretch"
            >
              {stageOrder.map((stage) => {
                const serverCol = useServerKanban ? kanbanColumns[stage] : undefined;
                const reqsInStage = getItemsForStage(stage);
                const colTotal = serverCol ? serverCol.total : reqsInStage.length;
                const colHasMore = serverCol ? serverCol.hasMore : false;
                const colLoadingMore = serverCol ? serverCol.loadingMore : false;
                const isDropTarget = Boolean(activeDragReq && dragOverStage === stage);
                const isMovingIntoStage = Boolean(
                  isDropTarget && dragOriginRef.current?.originStage !== stage
                );
                const meta = getStageMeta(stage);
                const stageOpenings = reqsInStage.reduce(
                  (sum, r) => sum + Math.max(1, Number(r.openPositions) || 1),
                  0
                );

                return (
                  <DroppableKanbanColumn
                    key={stage}
                    stage={stage}
                    itemIds={reqsInStage.map((r) => r.id)}
                    dotClass={meta.dotClass}
                    totalCount={colTotal}
                    totalOpenings={stageOpenings}
                    isDropTarget={isDropTarget}
                    isMovingIntoStage={isMovingIntoStage}
                  >
                    {reqsInStage.length === 0 ? (
                      <div
                        className={`h-32 flex flex-col items-center justify-center p-4 text-center text-[11px] rounded-2xl transition-all ${isMovingIntoStage
                          ? 'bg-[#eef7f5]/80 text-[#0f5c56] font-semibold border-2 border-dashed border-[#0f5c56]/50 shadow-sm'
                          : 'border border-dashed border-[#d5d4ce] bg-white/70 text-[#7c817f]'
                          }`}
                      >
                        <Columns className="w-4 h-4 mb-1.5 text-[#a8aba9]" />
                        <p className="font-medium text-[#555958]">
                          {isMovingIntoStage
                            ? `Release to move to ${stage}`
                            : `No requisitions in ${stage}`}
                        </p>
                        {stage === 'Requirement' && onOpenAddReq && !isMovingIntoStage && (
                          <button
                            type="button"
                            onClick={onOpenAddReq}
                            className="mt-2 inline-flex items-center gap-1 px-3 py-1 rounded-full bg-white border border-[#d5d4ce] text-[#0e100f] hover:text-[#0f5c56] hover:border-[#0f5c56] text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                            <span>Add Requirement</span>
                          </button>
                        )}
                      </div>
                    ) : (
                      reqsInStage.map((req) => (
                        <SortableKanbanCard key={req.id} req={req}>
                          {renderCardBody(req)}
                        </SortableKanbanCard>
                      ))
                    )}
                    {colHasMore && (
                      <button
                        type="button"
                        disabled={colLoadingMore}
                        onClick={() => handleLoadMoreStage(stage)}
                        className="w-full py-2 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#fafaf8] text-[11px] font-semibold text-[#0e100f] hover:text-[#0f5c56] transition-colors cursor-pointer disabled:opacity-60 flex-shrink-0"
                      >
                        {colLoadingMore
                          ? 'Loading more...'
                          : `Load more (${Math.max(0, colTotal - reqsInStage.length)} remaining)`}
                      </button>
                    )}
                  </DroppableKanbanColumn>
                );
              })}
            </div>
          </div>

          <ModalPortal>
            <DragOverlay dropAnimation={kanbanDropAnimation} zIndex={9990}>
              {activeDragReq ? (
                <div
                  style={{ width: activeDragWidth ?? undefined }}
                  className="pointer-events-none select-none bg-white rounded-2xl border border-[#0f5c56]/50 ring-2 ring-[#0f5c56]/20 popover-shadow overflow-hidden"
                >
                  {renderCardBody(activeDragReq)}
                </div>
              ) : null}
            </DragOverlay>
          </ModalPortal>
        </DndContext>
      ) : (
        /* List Mode */
        <div className={STAFFING_GRID_FRAME_CLASS}>
          <div className="overflow-x-auto">
            <table className={STAFFING_GRID_TABLE_CLASS}>
              <thead className={STAFFING_GRID_THEAD_CLASS}>
                <tr>
                  <SortableTableHeader
                    label="Code & Role"
                    icon={<Briefcase className="w-3 h-3" />}
                    column="title"
                    sort={tableSort.sort}
                    onSort={tableSort.handleSort}
                    defaultDir="asc"
                    uppercase={false}
                    className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                  />
                  <SortableTableHeader
                    label="Client Company"
                    icon={<Building2 className="w-3 h-3" />}
                    column="companyName"
                    sort={tableSort.sort}
                    onSort={tableSort.handleSort}
                    defaultDir="asc"
                    uppercase={false}
                    className={STAFFING_GRID_TH_CLASS}
                  />
                  <GridColumnHeader
                    icon={<Cpu className="w-3 h-3" />}
                    label="Required Skills"
                  />
                  <SortableTableHeader
                    label="Openings & Applicants"
                    icon={<UsersRound className="w-3 h-3" />}
                    column="applicants"
                    sort={tableSort.sort}
                    onSort={tableSort.handleSort}
                    defaultDir="desc"
                    uppercase={false}
                    className={STAFFING_GRID_TH_CLASS}
                  />
                  <SortableTableHeader
                    label="Stage"
                    icon={<Layers className="w-3 h-3" />}
                    column="status"
                    sort={tableSort.sort}
                    onSort={tableSort.handleSort}
                    defaultDir="asc"
                    uppercase={false}
                    className={STAFFING_GRID_TH_CLASS}
                  />
                  <GridColumnHeader
                    icon={<SlidersHorizontal className="w-3 h-3" />}
                    label="Actions"
                    align="right"
                  />
                </tr>
              </thead>
              <tbody className="text-slate-700">
                {filteredReqs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 px-6 text-center text-xs text-slate-400">
                      {search.trim() ? (
                        <>
                          No requirements match your search.{' '}
                          <button
                            type="button"
                            onClick={() => setSearch('')}
                            className="font-semibold text-brand-600 hover:text-brand-700 hover:underline cursor-pointer"
                          >
                            Clear Search
                          </button>
                        </>
                      ) : (
                        <>
                          No requirements found.{' '}
                          {onOpenAddReq ? (
                            <>
                              Click{' '}
                              <button
                                type="button"
                                onClick={onOpenAddReq}
                                className="font-semibold text-brand-600 hover:text-brand-700 hover:underline cursor-pointer"
                              >
                                Add Requirement
                              </button>{' '}
                              to create one.
                            </>
                          ) : null}
                        </>
                      )}
                    </td>
                  </tr>
                ) : (
                  filteredReqs.map((req) => (
                    <tr key={req.id} className={STAFFING_GRID_ROW_STATIC_CLASS}>
                      <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} font-semibold text-slate-900 whitespace-nowrap`}>
                        <span
                          onClick={() => onSelectReq && onSelectReq(req)}
                          className="cursor-pointer hover:text-brand-600 transition-colors block"
                        >
                          {req.opportunityTitle}
                        </span>
                        <div className="text-[11px] text-slate-400 font-medium mt-0.5">
                          {req.code} &bull; {req.location}
                        </div>
                      </td>
                      <td className={`${STAFFING_GRID_CELL_CLASS} font-semibold text-slate-700 whitespace-nowrap`}>{req.companyName}</td>
                      <td className={`${STAFFING_GRID_CELL_CLASS} text-slate-600 text-[11px] max-w-xs truncate`}>
                        {req.skillsRequired}
                      </td>
                      <td className={STAFFING_GRID_CELL_CLASS}>
                        {(() => {
                          const openPos = req.openPositions || 1;
                          const filledPos = req.filledPositions ?? req.activePlacements?.length ?? 0;
                          const activeSubs = (req.submissions || []).filter((s) => s.stage !== 'Closed');
                          return (
                            <div className="space-y-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <StatusBadge
                                  tone={filledPos >= openPos ? 'emerald' : 'slate'}
                                  size="xs"
                                  label={filledPos > 0 ? `${filledPos}/${openPos} Filled` : `${openPos} Open`}
                                />
                                <span className="text-[11px] font-medium text-slate-500">
                                  {activeSubs.length} {activeSubs.length === 1 ? 'Applicant' : 'Applicants'}
                                </span>
                              </div>
                              {activeSubs.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectReq && onSelectReq(req)}
                                  className="text-left text-[11px] font-semibold text-slate-800 hover:text-brand-600 truncate max-w-[200px] block cursor-pointer"
                                  title={activeSubs.map((s) => `${s.fullName} (${s.stage})`).join(', ')}
                                >
                                  {activeSubs.length === 1
                                    ? activeSubs[0].fullName
                                    : `${activeSubs[0].fullName} +${activeSubs.length - 1} more`}
                                </button>
                              ) : req.resourceName ? (
                                <span className="text-[11px] font-medium text-slate-700">{req.resourceName}</span>
                              ) : (
                                <span className="text-[11px] text-slate-400 italic">Unassigned</span>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className={`${STAFFING_GRID_CELL_CLASS} whitespace-nowrap`}>
                        <StatusBadge stage={req.status} size="xs" />
                      </td>
                      <td className={`${STAFFING_GRID_CELL_CLASS} text-right whitespace-nowrap`}>
                        <button
                          onClick={() => onOpenMatcher(req)}
                          className="h-7 px-3 rounded-full bg-white hover:bg-[#f5f4f0] text-[#0e100f] border border-[#d5d4ce] text-[11px] font-semibold cursor-pointer transition-colors"
                        >
                          Match
                        </button>
                        {(onEditReq || onUpdateReq) && (
                          <button
                            onClick={() => {
                              if (onEditReq) {
                                onEditReq(req);
                                return;
                              }
                              setEditingReq({ ...req });
                            }}
                            title="Edit requirement"
                            className="ml-1.5 p-1.5 text-[#7c817f] hover:text-[#0f5c56] rounded-full hover:bg-[#eef7f5] transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {onDeleteReq && (() => {
                          const rowFilledPos = req.filledPositions ?? req.activePlacements?.length ?? 0;
                          return (
                            <button
                              onClick={() => setReqToDelete(req)}
                              title={
                                rowFilledPos > 0
                                  ? `Protected: ${rowFilledPos} active billable consultant(s) attached`
                                  : 'Delete requirement'
                              }
                              className={`ml-1 p-1.5 rounded-full transition-colors cursor-pointer ${rowFilledPos > 0
                                ? 'text-amber-500 hover:text-amber-700 hover:bg-amber-50'
                                : 'text-[#7c817f] hover:text-rose-600 hover:bg-rose-50'
                                }`}
                            >
                              {rowFilledPos > 0 ? (
                                <Lock className="w-3.5 h-3.5" />
                              ) : (
                                <Trash2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                          );
                        })()}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          <TablePagination
            page={page}
            limit={limit}
            total={totalReqs}
            onPageChange={setPage}
            onLimitChange={(nextLimit) => {
              setLimit(nextLimit);
              setPage(1);
            }}
            itemLabel="requirements"
            isLoading={isLoadingReqs}
          />
        </div>
      )}

      {/* Edit Requisition Modal */}
      <AnimatedModal
        isOpen={Boolean(editingReq)}
        onBackdropClick={() => setEditingReq(null)}
        zIndexClass="z-50"
        panelClassName="bg-white rounded-2xl max-w-2xl w-full border border-[#e8e7e2] popover-shadow overflow-hidden flex flex-col max-h-[92vh]"
      >
        {editingReq && (
          <>
            <div className="px-6 py-4 border-b border-[#eeede7] bg-white flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-mono font-semibold text-[#555958] bg-[#f5f4f0] border border-[#e8e7e2] px-2.5 py-0.5 rounded-full">
                  {editingReq.code}
                </span>
                <h3 className="text-sm font-semibold text-[#0e100f]">Edit Requirement</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingReq(null)}
                aria-label="Close modal"
                className="w-8 h-8 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (isUpdatingReq) return;
                const trimmed = editOpenPositions.trim();
                const parsed = Number(trimmed);
                if (!trimmed || !/^\d+$/.test(trimmed) || !Number.isInteger(parsed) || parsed < 1 || parsed > 1000) {
                  setEditOpenPosError('Please enter at least 1 open position.');
                  return;
                }
                setIsUpdatingReq(true);
                try {
                  if (onUpdateReq) await onUpdateReq({ ...editingReq, openPositions: parsed });
                  setEditOpenPosError('');
                  setEditingReq(null);
                } catch {
                  // Error toast is already displayed by parent handler; keep modal open
                } finally {
                  setIsUpdatingReq(false);
                }
              }}
              className="flex flex-col flex-1 min-h-0 text-xs"
            >
              <div className="p-6 space-y-3.5 bg-[#fafaf8] overflow-y-auto flex-1">
                <div>
                  <label className="block text-[11px] font-semibold text-[#555958] mb-1">Opportunity Title *</label>
                  <input
                    type="text"
                    required
                    value={editingReq.opportunityTitle}
                    onChange={(e) => setEditingReq({ ...editingReq, opportunityTitle: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-[#d5d4ce] rounded-xl text-xs text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">Client Company *</label>
                    <input
                      type="text"
                      required
                      value={editingReq.companyName}
                      onChange={(e) => setEditingReq({ ...editingReq, companyName: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-[#d5d4ce] rounded-xl text-xs text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">Client Contact</label>
                    <input
                      type="text"
                      value={editingReq.clientContact || ''}
                      onChange={(e) => setEditingReq({ ...editingReq, clientContact: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-[#d5d4ce] rounded-xl text-xs text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">No. of Open Positions *</label>
                    <input
                      type="number"
                      min={1}
                      max={1000}
                      step={1}
                      value={editOpenPositions}
                      onChange={(e) => {
                        setEditOpenPositions(e.target.value);
                        if (editOpenPosError) setEditOpenPosError('');
                      }}
                      className={`w-full px-3 py-2 bg-white border rounded-xl text-xs text-[#0e100f] focus:outline-none ${editOpenPosError ? 'border-rose-400 focus:border-rose-500' : 'border-[#d5d4ce] focus:border-[#0f5c56]'
                        }`}
                    />
                    {editOpenPosError && (
                      <p className="text-[11px] font-semibold text-rose-600 mt-1">{editOpenPosError}</p>
                    )}
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">Location</label>
                    <input
                      type="text"
                      value={editingReq.location}
                      onChange={(e) => setEditingReq({ ...editingReq, location: e.target.value })}
                      className="w-full px-3 py-2 bg-white border border-[#d5d4ce] rounded-xl text-xs text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-[#555958] mb-1">Stage</label>
                    <CustomSelect
                      value={editingReq.status}
                      onChange={(val) =>
                        setEditingReq({ ...editingReq, status: val as Requirement['status'] })
                      }
                      ariaLabel="Stage"
                      options={stageOrder}
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#555958] mb-1">Assigned Recruiter</label>
                  <input
                    type="text"
                    value={editingReq.assignedRecruiter || ''}
                    onChange={(e) => setEditingReq({ ...editingReq, assignedRecruiter: e.target.value })}
                    className="w-full px-3 py-2 bg-white border border-[#d5d4ce] rounded-xl text-xs text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-[#555958] mb-1">Required Skills</label>
                  <SkillTagInput
                    value={editingReq.skillsRequired}
                    onChange={(nextCsv) => setEditingReq({ ...editingReq, skillsRequired: nextCsv })}
                  />
                </div>

                <RoleSummaryField
                  label="Role Scope & Public Summary"
                  value={editingReq.publicDescription || ''}
                  onChange={(nextHtml) =>
                    setEditingReq({ ...editingReq, publicDescription: nextHtml })
                  }
                  onAutoFill={() =>
                    setEditingReq({
                      ...editingReq,
                      publicDescription: buildClientSafeSummaryHtml({
                        opportunityTitle: editingReq.opportunityTitle,
                        openPositions: Number(editOpenPositions) || editingReq.openPositions || 1,
                        workModel: editingReq.workModel,
                        location: editingReq.location,
                        skillsRequired: editingReq.skillsRequired,
                        companyName: editingReq.companyName,
                        rawEmailText: editingReq.rawEmailText,
                      }),
                    })
                  }
                  minHeight={105}
                  maxHeight={240}
                />
              </div>

              <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2.5 flex-shrink-0">
                <button
                  type="button"
                  disabled={isUpdatingReq}
                  onClick={() => setEditingReq(null)}
                  className="h-9 px-4 bg-white border border-[#d5d4ce] rounded-full text-xs font-semibold text-[#0e100f] hover:bg-[#eeede7] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={isUpdatingReq}
                  loadingText="Saving..."
                >
                  Save Changes
                </ActionButton>
              </div>
            </form>
          </>
        )}
      </AnimatedModal>

      {/* Delete Requisition Confirmation Modal */}
      <DeleteRequirementModal
        requirement={reqToDelete}
        onClose={() => setReqToDelete(null)}
        onDeleteReq={onDeleteReq}
        onViewPlacedConsultants={
          onSelectReq ? (target) => onSelectReq(target, 'placed') : undefined
        }
      />
    </div>
  );
};
