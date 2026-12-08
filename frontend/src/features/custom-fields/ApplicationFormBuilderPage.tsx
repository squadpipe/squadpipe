import React, { useEffect, useRef, useState } from 'react';
import {
  closestCenter,
  DndContext,
  DragEndEvent,
  KeyboardSensor,
  Modifier,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  ArrowDown,
  ArrowUp,
  Building2,
  ChevronDown,
  Eye,
  GripVertical,
  LayoutList,
  Plus,
  RotateCcw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { StatusBadge } from '../../components/shared/StatusBadge';
import {
  ApplicationFormCustomField,
  ApplicationFormFieldWidth,
  ApplicationFormTemplate,
  CustomQuestionFieldType,
} from '../../types';
import {
  CUSTOM_QUESTION_TYPE_OPTIONS,
  DEFAULT_APPLICATION_FORMS,
  formatQuestionTypeLabel,
  isStandardFieldIncluded,
  OrderedFormFieldItem,
  resolveOrderedFormEntries,
  STANDARD_OPTIONAL_FORM_FIELDS,
  StandardOptionalFieldKey,
  summarizeFormTemplateFields,
} from '../../utils/applicationForms';
import { INVALID_FIELD_CLASSES } from '../../utils/formValidation';
import { isRichTextEmpty } from '../../utils/richText';
import { getWorkspaceBrand } from '../../utils/workspaceBrand';
import { ActionButton } from '../../components/shared/ActionButton';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { DetailBreadcrumb } from '../../components/shared/DetailPageShell';
import { PageHeader } from '../../components/shared/PageHeader';
import { RichTextEditor } from '../../components/shared/RichTextEditor';
import { FieldWidthToggle, SegmentedControl } from '../../components/shared/SegmentedControl';
import { UnsavedChangesModal, useFormShortcuts } from '../../hooks/useFormShortcuts';
import { ApplicationFormPreview } from './ApplicationFormPreview';

interface ApplicationFormBuilderPageProps {
  formId?: string | null;
  initialFormType?: 'direct' | 'vendor' | null;
  initialForms?: ApplicationFormTemplate[] | null;
  customFields?: Array<{ id?: string; key?: string; name: string; entity?: string; required?: boolean }>;
  onSaved: (forms: ApplicationFormTemplate[], savedForm?: { isVendorForm: boolean }) => void;
  onBack: () => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

function buildEmptyDraftForType(isVendorForm: boolean): Omit<ApplicationFormTemplate, 'id'> {
  return {
    name: '',
    description: '',
    heading: '',
    subheading: '',
    isDefault: false,
    isVendorForm,
    includeResume: true,
    requireResume: true,
    includeFullName: true,
    requireFullName: true,
    includeEmail: true,
    requireEmail: true,
    includePhone: true,
    requirePhone: true,
    includeWorkAuth: true,
    requireWorkAuth: true,
    includeCurrentTitle: true,
    requireCurrentTitle: false,
    includeExpectedRate: true,
    requireExpectedRate: isVendorForm,
    includeVendorName: isVendorForm,
    requireVendorName: isVendorForm,
    includeNoticePeriod: true,
    requireNoticePeriod: isVendorForm,
    includeLinkedinUrl: false,
    requireLinkedinUrl: false,
    fieldWidths: {
      resume: 'full',
      ...(isVendorForm ? { vendorName: 'full' } : {}),
    },
    fieldOrder: isVendorForm
      ? ['vendorName', 'resume', 'fullName', 'email', 'phone', 'workAuth', 'currentTitle', 'expectedRate', 'noticePeriod']
      : ['resume', 'fullName', 'email', 'phone', 'workAuth', 'currentTitle', 'expectedRate', 'noticePeriod'],
    customFieldKeys: [],
    customFields: [],
  };
}

const EMPTY_FORM_DRAFT: Omit<ApplicationFormTemplate, 'id'> = buildEmptyDraftForType(false);

const QUICK_QUESTION_PRESETS: Array<{
  label: string;
  name: string;
  type: CustomQuestionFieldType;
  width: ApplicationFormFieldWidth;
  required: boolean;
  options?: string[];
}> = [
    {
      label: 'Earliest start date',
      name: 'Earliest start date',
      type: 'DROPDOWN',
      width: 'half',
      required: false,
      options: ['Immediate', '2 Weeks Notice', '30 Days Notice', 'Negotiable'],
    },
    {
      label: 'Open to relocation?',
      name: 'Open to relocation?',
      type: 'BOOLEAN',
      width: 'half',
      required: false,
    },
    {
      label: 'Technical skills stack',
      name: 'Technical skills stack',
      type: 'MULTISELECT',
      width: 'full',
      required: false,
      options: ['React', 'TypeScript', 'Node.js', 'AWS', 'Kubernetes', 'Python'],
    },
    {
      label: 'Portfolio / GitHub URL',
      name: 'Portfolio / GitHub URL',
      type: 'URL',
      width: 'half',
      required: false,
    },
  ];

function supportsOptionsType(type: CustomQuestionFieldType): boolean {
  return type === 'DROPDOWN' || type === 'MULTISELECT';
}

function buildDraftFromForm(form: ApplicationFormTemplate): Omit<ApplicationFormTemplate, 'id'> {
  const initialCustomFields = [...(form.customFields || [])].map((cf) => ({
    ...cf,
    width: cf.width || (cf.type === 'RICH_TEXT' || cf.type === 'TEXTAREA' ? 'full' : 'half'),
  }));
  const baseDraft: Omit<ApplicationFormTemplate, 'id'> = {
    name: form.name,
    description: form.description || '',
    heading: form.heading ?? '',
    subheading: form.subheading ?? '',
    isDefault: form.isDefault,
    isVendorForm: Boolean(form.isVendorForm),
    includeResume: form.includeResume !== false,
    requireResume: form.includeResume !== false && form.requireResume !== false,
    includeFullName: form.includeFullName !== false,
    requireFullName: form.includeFullName !== false && form.requireFullName !== false,
    includeEmail: form.includeEmail !== false,
    requireEmail: form.includeEmail !== false && form.requireEmail !== false,
    includePhone: form.includePhone !== false,
    requirePhone: form.includePhone !== false && form.requirePhone !== false,
    includeWorkAuth: form.includeWorkAuth !== false,
    requireWorkAuth: form.includeWorkAuth !== false && form.requireWorkAuth !== false,
    includeCurrentTitle: form.includeCurrentTitle,
    requireCurrentTitle: form.requireCurrentTitle,
    includeExpectedRate: form.includeExpectedRate,
    requireExpectedRate: form.requireExpectedRate,
    includeVendorName: form.includeVendorName,
    requireVendorName: form.requireVendorName,
    includeNoticePeriod: form.includeNoticePeriod,
    requireNoticePeriod: form.requireNoticePeriod,
    includeLinkedinUrl: form.includeLinkedinUrl,
    requireLinkedinUrl: form.requireLinkedinUrl,
    fieldWidths: {
      resume: 'full',
      vendorName: 'full',
      ...(form.fieldWidths || {}),
    },
    fieldOrder: Array.isArray(form.fieldOrder) ? [...form.fieldOrder] : undefined,
    customFieldKeys: [...(form.customFieldKeys || [])],
    customFields: initialCustomFields,
  };
  const resolvedOrder = resolveOrderedFormEntries(baseDraft).map((item) => item.key);
  return {
    ...baseDraft,
    fieldOrder: resolvedOrder,
  };
}

interface SortableFieldRowProps {
  entry: OrderedFormFieldItem;
  index: number;
  totalCount: number;
  isExpanded: boolean;
  autoFocusLabel?: boolean;
  onAutoFocusHandled?: () => void;
  onToggleExpand?: () => void;
  onMoveStep: (index: number, delta: -1 | 1) => void;
  onSetWidth: (nextWidth: ApplicationFormFieldWidth) => void;
  onSetRequired: (nextRequired: boolean) => void;
  onRemove: () => void;
  onUpdateCustomField?: (patch: Partial<ApplicationFormCustomField>) => void;
}

const SortableFieldRow: React.FC<SortableFieldRowProps> = ({
  entry,
  index,
  totalCount,
  isExpanded,
  autoFocusLabel = false,
  onAutoFocusHandled,
  onToggleExpand,
  onMoveStep,
  onSetWidth,
  onSetRequired,
  onRemove,
  onUpdateCustomField,
}) => {
  const [optionDraft, setOptionDraft] = useState('');
  const rowRef = useRef<HTMLDivElement>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: entry.key });

  const setCombinedRef = (node: HTMLDivElement | null) => {
    setNodeRef(node);
    (rowRef as React.MutableRefObject<HTMLDivElement | null>).current = node;
  };

  useEffect(() => {
    if (autoFocusLabel) {
      rowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      const timer = setTimeout(() => {
        labelInputRef.current?.focus();
        labelInputRef.current?.select();
        onAutoFocusHandled?.();
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [autoFocusLabel, onAutoFocusHandled]);

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
  };

  const title = entry.kind === 'custom' ? entry.field.name || 'Untitled question' : entry.meta.label;
  const widthLabel = entry.width === 'full' ? 'Full width' : 'Half width';
  const reqLabel = entry.required ? 'Required' : 'Optional';
  const subtitle =
    entry.kind === 'custom'
      ? `Custom · ${formatQuestionTypeLabel(entry.field.type)} · ${widthLabel} · ${reqLabel}`
      : `Standard field · ${widthLabel} · ${reqLabel}`;

  const handleAddOption = () => {
    if (entry.kind !== 'custom') return;
    const incoming = optionDraft
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (incoming.length === 0) return;

    const current = entry.field.options || [];
    const seen = new Set(current.map((o) => o.toLowerCase()));
    const next = [...current];
    for (const item of incoming) {
      if (!seen.has(item.toLowerCase())) {
        seen.add(item.toLowerCase());
        next.push(item);
      }
    }
    onUpdateCustomField?.({ options: next });
    setOptionDraft('');
  };

  return (
    <div
      ref={setCombinedRef}
      style={style}
      className={`transition-colors ${isDragging
        ? 'relative z-20 bg-white popover-shadow ring-1 ring-[#0f5c56]/40'
        : isExpanded
          ? 'bg-[#fafaf8]'
          : 'bg-white hover:bg-[#fafaf8]'
        }`}
    >
      {/* Compact Table Row */}
      <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 sm:grid sm:grid-cols-[minmax(0,1fr)_96px_92px_96px] sm:items-center sm:gap-3">
        <div className="flex items-center gap-2.5 min-w-0 w-full sm:w-auto">
          <button
            type="button"
            {...attributes}
            {...listeners}
            title="Drag vertically to reorder"
            aria-label={`Drag ${title}`}
            className="p-1 text-[#7c817f] hover:text-[#0e100f] cursor-grab active:cursor-grabbing shrink-0 touch-none"
          >
            <GripVertical className="w-3.5 h-3.5" />
          </button>

          <span className="text-[11px] font-semibold text-[#7c817f] tabular-nums shrink-0 w-5">
            #{index + 1}
          </span>

          {entry.kind === 'custom' ? (
            <button
              type="button"
              onClick={onToggleExpand}
              className="min-w-0 flex-1 text-left group cursor-pointer"
              title="Click to configure custom question"
            >
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-[#0e100f] truncate group-hover:text-[#0f5c56] transition-colors">
                  {title}
                </span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-[#7c817f] shrink-0 transition-transform ${isExpanded ? 'rotate-180 text-[#0e100f]' : ''
                    }`}
                />
              </div>
              <div className="text-[11px] text-[#555958] truncate">{subtitle}</div>
            </button>
          ) : (
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[#0e100f] truncate">{title}</div>
              <div className="text-[11px] text-[#555958] truncate">{subtitle}</div>
            </div>
          )}
        </div>

        {/* Column 2: Width */}
        <div className="flex sm:justify-center shrink-0">
          <FieldWidthToggle
            value={entry.width}
            ariaLabel={`${title} width`}
            onChange={onSetWidth}
          />
        </div>

        {/* Column 3: Required */}
        <div className="flex sm:justify-center shrink-0">
          <button
            type="button"
            onClick={() => onSetRequired(!entry.required)}
            aria-pressed={entry.required}
            title={entry.required ? 'Click to make optional' : 'Click to make required'}
            className={`w-[84px] px-2.5 py-1 rounded-full border text-[11px] font-semibold text-center transition-colors cursor-pointer shrink-0 ${entry.required
              ? 'bg-white border-amber-300 text-amber-700 hover:bg-amber-50/40'
              : 'bg-white border-[#d5d4ce] text-[#555958] hover:bg-[#f5f4f0] hover:text-[#0e100f]'
              }`}
          >
            {entry.required ? 'Required' : 'Optional'}
          </button>
        </div>

        {/* Column 4: Actions */}
        <div className="flex items-center justify-end gap-1 ml-auto sm:ml-0 shrink-0">
          <button
            type="button"
            disabled={index === 0}
            onClick={() => onMoveStep(index, -1)}
            title="Move up"
            className="p-1.5 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] disabled:opacity-25 cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={index === totalCount - 1}
            onClick={() => onMoveStep(index, 1)}
            title="Move down"
            className="p-1.5 rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] disabled:opacity-25 cursor-pointer"
          >
            <ArrowDown className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRemove}
            title={entry.kind === 'custom' ? 'Delete question' : 'Remove field from form'}
            aria-label={entry.kind === 'custom' ? `Delete ${title}` : `Remove ${title}`}
            className="p-1.5 rounded-full text-[#7c817f] hover:text-rose-600 hover:bg-rose-50 cursor-pointer transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Expanded Inline Custom Question Editor */}
      {entry.kind === 'custom' && isExpanded && (
        <div className="px-4 pb-4 pt-3.5 border-t border-[#eeede7] space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#555958] mb-1">
                Question shown to applicant
              </label>
              <input
                ref={labelInputRef}
                type="text"
                value={entry.field.name}
                onChange={(e) => onUpdateCustomField?.({ name: e.target.value })}
                placeholder="e.g. How soon can you join?"
                className="w-full px-3 py-1.5 rounded-xl border border-[#d5d4ce] bg-white text-xs text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-[#555958] mb-1">
                Answer type
              </label>
              <CustomSelect
                value={entry.field.type}
                onChange={(val) => {
                  const nextType = val as CustomQuestionFieldType;
                  onUpdateCustomField?.({
                    type: nextType,
                    ...(nextType === 'RICH_TEXT' || nextType === 'TEXTAREA'
                      ? { width: 'full' }
                      : {}),
                    ...(supportsOptionsType(nextType) &&
                      (!entry.field.options || entry.field.options.length === 0)
                      ? { options: ['Immediate', '30 days', '60 days'] }
                      : {}),
                  });
                }}
                ariaLabel="Answer type"
                size="sm"
                options={CUSTOM_QUESTION_TYPE_OPTIONS}
              />
            </div>
          </div>

          {supportsOptionsType(entry.field.type) && (
            <div className="space-y-2">
              <label className="block text-[11px] font-medium text-[#555958]">
                Answer options
              </label>
              {(entry.field.options || []).length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {(entry.field.options || []).map((opt, optIdx) => (
                    <span
                      key={`${entry.field.key}_opt_${optIdx}`}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#eef7f5] border border-[#cde6df] text-[#0f5c56] text-[11px] font-medium"
                    >
                      <span>{opt}</span>
                      <button
                        type="button"
                        onClick={() => {
                          const next = (entry.field.options || []).filter((_, i) => i !== optIdx);
                          onUpdateCustomField?.({ options: next });
                        }}
                        className="text-[#0f5c56] hover:text-rose-600 cursor-pointer"
                        aria-label={`Remove option ${opt}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={optionDraft}
                  onChange={(e) => setOptionDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddOption();
                    }
                  }}
                  placeholder="Type an option, e.g. 15 days"
                  className="flex-1 min-w-0 px-3 py-1.5 rounded-xl border border-[#d5d4ce] bg-white text-xs text-[#0e100f] placeholder:text-[#7c817f] focus:border-[#0f5c56] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddOption}
                  disabled={!optionDraft.trim()}
                  className="px-3.5 py-1.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-xs font-medium text-[#0e100f] shrink-0 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  Add option
                </button>
              </div>
            </div>
          )}

          {entry.field.type === 'RICH_TEXT' && (
            <div className="text-[11px] text-[#0f5c56] bg-[#eef7f5] border border-[#cde6df] px-3 py-1.5 rounded-full font-medium inline-block">
              Formatted rich-text answer box enabled for applicants
            </div>
          )}
        </div>
      )}
    </div>
  );
};

/**
 * Dedicated Application Form Builder featuring a crisp Editor / Preview tab system,
 * strictly container-locked vertical drag reordering, and live public-form preview parity.
 */
export const ApplicationFormBuilderPage: React.FC<ApplicationFormBuilderPageProps> = ({
  formId,
  initialFormType,
  initialForms,
  customFields,
  onSaved,
  onBack,
  showToast,
}) => {
  const isEditMode = Boolean(formId);
  const initialMatched = formId
    ? initialForms?.find((f) => f.id === formId) || null
    : null;
  const fallbackNewDraft = buildEmptyDraftForType(initialFormType === 'vendor');

  const [isLoadingForm, setIsLoadingForm] = useState<boolean>(
    Boolean(isEditMode && !initialMatched)
  );
  const [notFound, setNotFound] = useState(false);
  const [editingOriginalIsDefault, setEditingOriginalIsDefault] = useState<boolean>(
    Boolean(initialMatched?.isDefault)
  );
  const [draft, setDraft] = useState<Omit<ApplicationFormTemplate, 'id'>>(() =>
    initialMatched ? buildDraftFromForm(initialMatched) : fallbackNewDraft
  );
  const [expandedCustomKey, setExpandedCustomKey] = useState<string | null>(
    () => initialMatched?.customFields?.[0]?.key || null
  );
  const [autoFocusCustomKey, setAutoFocusCustomKey] = useState<string | null>(null);
  const [validationAttempted, setValidationAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'editor' | 'preview'>('editor');
  const [baselineSnapshot, setBaselineSnapshot] = useState(() =>
    JSON.stringify(initialMatched ? buildDraftFromForm(initialMatched) : fallbackNewDraft)
  );

  const formNameInputRef = useRef<HTMLInputElement>(null);
  const fieldsListRef = useRef<HTMLDivElement>(null);
  const workspaceBrand = getWorkspaceBrand();
  const agencyName = workspaceBrand.agencyName || 'SquadPipe Staffing';

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const restrictToVerticalContainer: Modifier = ({
    transform,
    draggingNodeRect,
    containerNodeRect,
  }) => {
    const locked = { ...transform, x: 0 };
    const bounds = fieldsListRef.current?.getBoundingClientRect() || containerNodeRect;
    if (!draggingNodeRect || !bounds) return locked;

    const minY = bounds.top - draggingNodeRect.top;
    const maxY = bounds.bottom - draggingNodeRect.bottom;
    return {
      ...locked,
      y: Math.min(Math.max(locked.y, minY), maxY),
    };
  };

  useEffect(() => {
    if (!formId) {
      const nextNewDraft = buildEmptyDraftForType(initialFormType === 'vendor');
      setIsLoadingForm(false);
      setNotFound(false);
      setEditingOriginalIsDefault(false);
      setDraft(nextNewDraft);
      setBaselineSnapshot(JSON.stringify(nextNewDraft));
      setExpandedCustomKey(null);
      setAutoFocusCustomKey(null);
      setActiveTab('editor');
      setValidationAttempted(false);
      const timer = setTimeout(() => formNameInputRef.current?.focus(), 40);
      return () => clearTimeout(timer);
    }

    const existing = initialForms?.find((f) => f.id === formId);
    if (existing) {
      const prepared = buildDraftFromForm(existing);
      setDraft(prepared);
      setBaselineSnapshot(JSON.stringify(prepared));
      setEditingOriginalIsDefault(Boolean(existing.isDefault));
      setExpandedCustomKey(prepared.customFields?.[0]?.key || null);
      setActiveTab('editor');
      setNotFound(false);
      setIsLoadingForm(false);
      return;
    }

    let cancelled = false;
    setIsLoadingForm(true);
    setNotFound(false);
    apiClient
      .get('/application-forms')
      .then((res) => {
        if (cancelled) return;
        const list: ApplicationFormTemplate[] =
          res.data?.success && Array.isArray(res.data.data) && res.data.data.length > 0
            ? res.data.data
            : DEFAULT_APPLICATION_FORMS;
        const target = list.find((f) => f.id === formId);
        if (!target) {
          setNotFound(true);
          return;
        }
        const prepared = buildDraftFromForm(target);
        setDraft(prepared);
        setBaselineSnapshot(JSON.stringify(prepared));
        setEditingOriginalIsDefault(Boolean(target.isDefault));
        setExpandedCustomKey(prepared.customFields?.[0]?.key || null);
      })
      .catch(() => {
        if (cancelled) return;
        const fallback = DEFAULT_APPLICATION_FORMS.find((f) => f.id === formId);
        if (fallback) {
          const prepared = buildDraftFromForm(fallback);
          setDraft(prepared);
          setBaselineSnapshot(JSON.stringify(prepared));
          setEditingOriginalIsDefault(Boolean(fallback.isDefault));
          setExpandedCustomKey(prepared.customFields?.[0]?.key || null);
        } else {
          setNotFound(true);
        }
      })
      .finally(() => {
        if (!cancelled) setIsLoadingForm(false);
      });

    return () => {
      cancelled = true;
    };
  }, [formId, initialFormType]);

  const orderedEntries = resolveOrderedFormEntries(draft);

  const applyFieldOrder = (nextOrderKeys: string[]) => {
    setDraft((prev) => {
      const cfMap = new Map((prev.customFields || []).map((cf) => [cf.key, cf]));
      const orderedCustomFields: ApplicationFormCustomField[] = [];
      for (const k of nextOrderKeys) {
        const cf = cfMap.get(k);
        if (cf) {
          orderedCustomFields.push(cf);
          cfMap.delete(k);
        }
      }
      cfMap.forEach((remaining) => orderedCustomFields.push(remaining));
      return {
        ...prev,
        fieldOrder: nextOrderKeys,
        customFields: orderedCustomFields,
      };
    });
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const keys = orderedEntries.map((item) => item.key);
    const oldIdx = keys.indexOf(String(active.id));
    const newIdx = keys.indexOf(String(over.id));
    if (oldIdx < 0 || newIdx < 0) return;
    applyFieldOrder(arrayMove(keys, oldIdx, newIdx));
  };

  const handleMoveOrderedStep = (idx: number, direction: -1 | 1) => {
    const keys = orderedEntries.map((item) => item.key);
    const target = idx + direction;
    if (target < 0 || target >= keys.length) return;
    applyFieldOrder(arrayMove(keys, idx, target));
  };

  const toggleStandardField = (fieldKey: StandardOptionalFieldKey, enabled: boolean) => {
    const meta = STANDARD_OPTIONAL_FORM_FIELDS.find((f) => f.key === fieldKey);
    if (!meta) return;
    setDraft((prev) => {
      const currentOrder = resolveOrderedFormEntries(prev).map((e) => e.key);
      const nextOrder = enabled
        ? currentOrder.includes(fieldKey)
          ? currentOrder
          : [...currentOrder, fieldKey]
        : currentOrder.filter((k) => k !== fieldKey);
      return {
        ...prev,
        [meta.includeKey]: enabled,
        ...(enabled ? { [meta.requireKey]: prev[meta.requireKey] ?? meta.defaultRequired } : { [meta.requireKey]: false }),
        fieldOrder: nextOrder,
      };
    });
  };

  const appendCustomField = (item: ApplicationFormCustomField, focusLabel = false) => {
    setDraft((prev) => {
      const currentOrder = resolveOrderedFormEntries(prev).map((e) => e.key);
      return {
        ...prev,
        customFields: [...(prev.customFields || []), item],
        fieldOrder: [...currentOrder, item.key],
      };
    });
    setExpandedCustomKey(item.key);
    if (focusLabel) {
      setAutoFocusCustomKey(item.key);
    }
  };

  const handleAddPresetQuestion = (preset: (typeof QUICK_QUESTION_PRESETS)[number]) => {
    const existingNames = new Set(
      (draft.customFields || []).map((cf) => cf.name.trim().toLowerCase())
    );
    if (existingNames.has(preset.name.trim().toLowerCase())) return;
    appendCustomField(
      {
        key: `cf_${preset.name.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`,
        name: preset.name,
        type: preset.type,
        required: preset.required,
        width: preset.width,
        ...(supportsOptionsType(preset.type) && preset.options ? { options: preset.options } : {}),
      },
      true
    );
  };

  const handleAddBlankCustomField = (type: CustomQuestionFieldType) => {
    const count = (draft.customFields || []).length + 1;
    const isDropdown = type === 'DROPDOWN';
    appendCustomField(
      {
        key: `cf_question_${Date.now().toString(36)}_${count}`,
        name: isDropdown ? 'New dropdown question' : 'New screening question',
        type,
        required: false,
        width: type === 'RICH_TEXT' || type === 'TEXTAREA' ? 'full' : 'half',
        ...(supportsOptionsType(type) ? { options: ['Immediate', '30 days'] } : {}),
      },
      true
    );
  };

  const handleUpdateCustomField = (
    key: string,
    patch: Partial<ApplicationFormCustomField>
  ) => {
    setDraft((prev) => ({
      ...prev,
      customFields: (prev.customFields || []).map((cf) =>
        cf.key === key ? { ...cf, ...patch } : cf
      ),
    }));
  };

  const handleRemoveInlineCustomField = (key: string) => {
    setDraft((prev) => ({
      ...prev,
      customFields: (prev.customFields || []).filter((cf) => cf.key !== key),
      fieldOrder: (prev.fieldOrder || []).filter((k) => k !== key),
    }));
    if (expandedCustomKey === key) {
      setExpandedCustomKey(null);
    }
  };

  const handleSaveForm = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!draft.name.trim()) {
      setValidationAttempted(true);
      setActiveTab('editor');
      setTimeout(() => formNameInputRef.current?.focus(), 40);
      showToast('Missing Required Fields', 'Please enter a Form Name.', 'warning');
      return;
    }

    const emptyNameCustom = (draft.customFields || []).find((cf) => !cf.name.trim());
    if (emptyNameCustom) {
      setActiveTab('editor');
      setExpandedCustomKey(emptyNameCustom.key);
      setAutoFocusCustomKey(emptyNameCustom.key);
      showToast('Missing Question Label', 'Every custom question needs a label.', 'warning');
      return;
    }

    const finalCustomFields = [...(draft.customFields || [])].map((cf) => ({
      ...cf,
      name: cf.name.trim(),
      ...(supportsOptionsType(cf.type)
        ? {
          options: (cf.options || []).map((o) => o.trim()).filter(Boolean),
        }
        : { options: undefined }),
    }));

    const emptyChoicesField = finalCustomFields.find(
      (cf) => supportsOptionsType(cf.type) && (!cf.options || cf.options.length === 0)
    );
    if (emptyChoicesField) {
      setActiveTab('editor');
      setExpandedCustomKey(emptyChoicesField.key);
      showToast(
        'Missing Choices',
        `Please add at least one option for "${emptyChoicesField.name}".`,
        'warning'
      );
      return;
    }

    const nextOrder = resolveOrderedFormEntries(draft).map((item) => item.key);

    setValidationAttempted(false);
    setIsSaving(true);
    try {
      const payload = {
        ...draft,
        name: draft.name.trim(),
        heading: draft.heading.trim(),
        subheading: isRichTextEmpty(draft.subheading) ? '' : draft.subheading.trim(),
        fieldOrder: nextOrder,
        customFields: finalCustomFields,
      };
      const res = formId
        ? await apiClient.put(`/application-forms/${formId}`, payload)
        : await apiClient.post('/application-forms', payload);

      const savedList: ApplicationFormTemplate[] =
        res.data?.success && Array.isArray(res.data.data) ? res.data.data : [];

      showToast(
        formId ? 'Application Form Updated' : 'Application Form Created',
        `"${payload.name}" is ready to attach to job requirements.`,
        'success'
      );
      setBaselineSnapshot(JSON.stringify(draft));
      onSaved(savedList, { isVendorForm: Boolean(draft.isVendorForm) });
    } catch (err: any) {
      showToast(
        'Save Failed',
        err?.response?.data?.message || 'Could not save application form.',
        'error'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const isNameInvalid = validationAttempted && !draft.name.trim();
  const totalDraftFieldCount = summarizeFormTemplateFields(
    { ...draft, id: formId || 'draft' },
    customFields
  ).length;
  const availablePresets = QUICK_QUESTION_PRESETS.filter(
    (p) =>
      !(draft.customFields || []).some(
        (cf) => cf.name.trim().toLowerCase() === p.name.toLowerCase()
      )
  );
  const hiddenStandardFields = STANDARD_OPTIONAL_FORM_FIELDS.filter(
    (field) =>
      !isStandardFieldIncluded(draft, field) &&
      (draft.isVendorForm || field.key !== 'vendorName')
  );

  const handleSelectFormType = (nextIsVendor: boolean) => {
    setDraft((prev) => {
      if (Boolean(prev.isVendorForm) === nextIsVendor) return prev;
      const baseOrder = (prev.fieldOrder || []).filter((k) =>
        nextIsVendor ? true : k !== 'vendorName'
      );
      const nextOrder =
        nextIsVendor && !baseOrder.includes('vendorName')
          ? ['vendorName', ...baseOrder]
          : baseOrder;
      return {
        ...prev,
        isVendorForm: nextIsVendor,
        includeVendorName: nextIsVendor,
        requireVendorName: nextIsVendor,
        ...(nextIsVendor && !isEditMode
          ? {
              includeExpectedRate: true,
              requireExpectedRate: true,
              includeNoticePeriod: true,
              requireNoticePeriod: true,
            }
          : {}),
        fieldOrder: nextOrder,
      };
    });
  };

  const isDirty = JSON.stringify(draft) !== baselineSnapshot;
  const { showLeaveModal, guardNavigation, confirmLeave, cancelLeave } = useFormShortcuts({
    isDirty,
    isSubmitting: isSaving,
    onSubmit: () => handleSaveForm(),
  });

  if (isLoadingForm) {
    return (
      <div className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-4 pb-8">
        <DetailBreadcrumb
          backLabel="Back to Application Forms"
          onBack={onBack}
          title="Loading Application Form..."
          codePill="Edit Form"
        />
        <div className="bg-white rounded-2xl border border-[#e8e7e2] p-16 text-center text-xs text-[#555958] flex flex-col items-center gap-3 card-shadow">
          <div className="w-6 h-6 rounded-full border-2 border-[#0f5c56] border-t-transparent animate-spin" />
          <span>Loading application form template...</span>
        </div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-4 pb-8">
        <DetailBreadcrumb
          backLabel="Back to Application Forms"
          onBack={onBack}
          title="Form Not Found"
        />
        <div className="bg-white rounded-2xl border border-[#e8e7e2] p-12 text-center space-y-3 text-xs card-shadow">
          <div className="text-sm font-semibold text-[#0e100f]">
            Application form could not be found
          </div>
          <p className="text-[#555958]">
            This template may have been deleted or is unavailable in the workspace.
          </p>
          <button
            type="button"
            onClick={onBack}
            className="h-8 px-4 rounded-full bg-white border border-[#d5d4ce] hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold cursor-pointer"
          >
            Back to Application Forms
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="max-w-7xl mx-auto px-1 sm:px-2 lg:px-4 space-y-5 pb-8 animate-fade-in">
      <DetailBreadcrumb
        backLabel="Back to Application Forms"
        onBack={() => guardNavigation(onBack)}
        title={isEditMode ? draft.name.trim() || 'Edit Application Form' : 'New Application Form'}
        codePill={isEditMode ? 'Edit Template' : 'New Template'}
      />

      <PageHeader
        title={
          isEditMode
            ? draft.name.trim() || 'Edit Application Form'
            : 'Create Application Form'
        }
        subtitle="Arrange fields, set their width and whether they are required. Switch to Preview anytime to inspect the live applicant form."
        badges={
          <>
            <StatusBadge
              tone="emerald"
              size="xs"
              label={`${totalDraftFieldCount} active fields`}
            />
            {draft.isVendorForm && (
              <StatusBadge tone="amber" size="xs" label="Vendor Form" />
            )}
            {editingOriginalIsDefault && (
              <StatusBadge tone="slate" size="xs" label="Workspace default" />
            )}
          </>
        }
        actions={
          <>
            <button
              type="button"
              disabled={isSaving}
              onClick={() => guardNavigation(onBack)}
              className="h-8 px-4 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <ActionButton
              type="button"
              onClick={() => handleSaveForm()}
              loading={isSaving}
              loadingText="Saving..."
              className="h-8 px-4 text-[11px] cursor-pointer"
            >
              {isEditMode ? 'Save changes' : 'Create form'}
            </ActionButton>
          </>
        }
      />

      {/* Editor / Preview Tab Switcher */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <SegmentedControl<'editor' | 'preview'>
          value={activeTab}
          onChange={setActiveTab}
          ariaLabel="Switch between Editor and Preview tabs"
          options={[
            {
              value: 'editor',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <LayoutList className="w-3.5 h-3.5" />
                  <span>Editor</span>
                </span>
              ),
            },
            {
              value: 'preview',
              label: (
                <span className="inline-flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview</span>
                </span>
              ),
            },
          ]}
        />

        {activeTab === 'preview' && (
          <span className="text-[11px] text-[#555958]">
            Updates automatically as you edit fields and copy in the Editor tab
          </span>
        )}
      </div>

      {activeTab === 'editor' ? (
        <form noValidate onSubmit={handleSaveForm} className="space-y-5 text-xs">
          {/* 1. Form details */}
          <div className="bg-white rounded-2xl border border-[#e8e7e2] p-5 sm:p-6 card-shadow space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0e100f]">1. Form details</h2>
                <p className="text-xs text-[#555958] mt-0.5">
                  Choose whether this form is for Direct Apply or Partner Vendors, then set the title and instructions.
                </p>
              </div>
              {!editingOriginalIsDefault && (
                <label className="inline-flex items-center gap-2 cursor-pointer px-3 py-1 rounded-full bg-[#fafaf8] border border-[#e8e7e2] shrink-0">
                  <input
                    type="checkbox"
                    checked={draft.isDefault}
                    onChange={(e) => setDraft({ ...draft, isDefault: e.target.checked })}
                    className="w-3.5 h-3.5 rounded accent-[#0f5c56] cursor-pointer"
                  />
                  <span className="font-medium text-[#0e100f] text-[11px]">
                    {draft.isVendorForm ? 'Default vendor form' : 'Default direct form'}
                  </span>
                </label>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#555958]">
                Form channel *
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleSelectFormType(false)}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                    !draft.isVendorForm
                      ? 'border-[#0f5c56] bg-[#eef7f5]/50 ring-1 ring-[#0f5c56]/25'
                      : 'border-[#e8e7e2] bg-[#fafaf8] hover:border-[#b8b7af]'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
                      !draft.isVendorForm
                        ? 'bg-[#0f5c56] border-[#0f5c56] text-white'
                        : 'bg-white border-[#e8e7e2] text-[#555958]'
                    }`}
                  >
                    <UserCheck className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0e100f] text-xs">
                      Direct Apply Form
                    </div>
                    <p className="text-[11px] text-[#555958] mt-0.5 leading-snug">
                      Used on the requirement Direct Apply tab for individual candidate submissions.
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => handleSelectFormType(true)}
                  className={`text-left p-3.5 rounded-xl border transition-all cursor-pointer flex items-start gap-3 ${
                    draft.isVendorForm
                      ? 'border-[#0f5c56] bg-[#eef7f5]/50 ring-1 ring-[#0f5c56]/25'
                      : 'border-[#e8e7e2] bg-[#fafaf8] hover:border-[#b8b7af]'
                  }`}
                >
                  <span
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border ${
                      draft.isVendorForm
                        ? 'bg-[#0f5c56] border-[#0f5c56] text-white'
                        : 'bg-white border-[#e8e7e2] text-[#555958]'
                    }`}
                  >
                    <Building2 className="w-4 h-4" />
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0e100f] text-xs">
                      Vendor Form
                    </div>
                    <p className="text-[11px] text-[#555958] mt-0.5 leading-snug">
                      Used on the requirement Vendor Links tab with multi-CV upload and locked vendor tracking.
                    </p>
                  </div>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-medium text-[#555958]">Form name *</label>
                  {isNameInvalid && (
                    <span className="text-[11px] font-semibold text-rose-600">Required</span>
                  )}
                </div>
                <input
                  ref={formNameInputRef}
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder={
                    draft.isVendorForm
                      ? 'e.g. Partner / C2C Vendor Submittal'
                      : 'e.g. Direct Candidate Quick Apply'
                  }
                  className={`w-full px-3 py-2 rounded-xl border focus:outline-none ${isNameInvalid ? INVALID_FIELD_CLASSES : 'border-[#d5d4ce] bg-white text-[#0e100f] focus:border-[#0f5c56]'
                    }`}
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#555958] mb-1">
                  Public title
                </label>
                <input
                  type="text"
                  value={draft.heading}
                  onChange={(e) => setDraft({ ...draft, heading: e.target.value })}
                  placeholder={
                    draft.isVendorForm
                      ? 'Partner Vendor Consultant Submittal'
                      : 'Apply for this job'
                  }
                  className="w-full px-3 py-2 rounded-xl border border-[#d5d4ce] bg-white text-[#0e100f] focus:border-[#0f5c56] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#555958] mb-1">
                Instructions <span className="text-[#7c817f] font-normal">(optional)</span>
              </label>
              <RichTextEditor
                value={draft.subheading}
                onChange={(nextHtml) => setDraft((prev) => ({ ...prev, subheading: nextHtml }))}
                minHeight={148}
                maxHeight={300}
                ariaLabel="Applicant instructions"
                placeholder="Optional formatted instructions shown under the form heading..."
              />
            </div>
          </div>

          {/* 2. Form fields */}
          <div className="bg-white rounded-2xl border border-[#e8e7e2] p-5 sm:p-6 card-shadow space-y-4">
            <div className="flex items-start justify-between gap-3 flex-wrap">
              <div>
                <h2 className="text-sm font-semibold text-[#0e100f]">2. Form fields</h2>
                <p className="text-xs text-[#555958] mt-0.5">
                  All fields are configurable — drag to reorder, adjust width, toggle required or optional, or remove any field.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {orderedEntries.length > 1 && (
                  <button
                    type="button"
                    onClick={() => {
                      const defaultOrder = resolveOrderedFormEntries({
                        ...draft,
                        fieldOrder: undefined,
                      }).map((i) => i.key);
                      applyFieldOrder(defaultOrder);
                    }}
                    title="Reset field placement to default order"
                    className="h-7 px-3 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] text-[#0e100f] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset order</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleAddBlankCustomField('TEXT')}
                  className="h-7 px-3.5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add field</span>
                </button>
              </div>
            </div>

            {orderedEntries.length > 0 ? (
              <div className="rounded-2xl border border-[#e8e7e2] bg-white overflow-hidden">
                <div className="hidden sm:grid sm:grid-cols-[minmax(0,1fr)_96px_92px_96px] sm:items-center sm:gap-3 px-3.5 py-2.5 bg-[#f5f4f0] border-b border-[#eeede7] text-[11px] font-bold uppercase tracking-wider text-[#7c817f]">
                  <div className="flex items-center gap-2.5">
                    <span className="w-[22px] shrink-0" aria-hidden="true" />
                    <span className="w-5 shrink-0">#</span>
                    <span>Field name</span>
                  </div>
                  <div className="text-center">Width</div>
                  <div className="text-center">Required</div>
                  <div className="text-right">Actions</div>
                </div>
                <DndContext
                  sensors={sensors}
                  collisionDetection={closestCenter}
                  modifiers={[restrictToVerticalContainer]}
                  onDragEnd={handleDragEnd}
                >
                  <SortableContext
                    items={orderedEntries.map((item) => item.key)}
                    strategy={verticalListSortingStrategy}
                  >
                    <div
                      ref={fieldsListRef}
                      className="divide-y divide-[#eeede7] relative overflow-hidden"
                    >
                      {orderedEntries.map((entry, idx) => (
                        <SortableFieldRow
                          key={entry.key}
                          entry={entry}
                          index={idx}
                          totalCount={orderedEntries.length}
                          isExpanded={entry.kind === 'custom' && expandedCustomKey === entry.key}
                          autoFocusLabel={
                            entry.kind === 'custom' && autoFocusCustomKey === entry.key
                          }
                          onAutoFocusHandled={() => {
                            if (autoFocusCustomKey === entry.key) {
                              setAutoFocusCustomKey(null);
                            }
                          }}
                          onToggleExpand={() =>
                            setExpandedCustomKey((prev) =>
                              prev === entry.key ? null : entry.key
                            )
                          }
                          onMoveStep={handleMoveOrderedStep}
                          onSetWidth={(nextWidth) => {
                            if (entry.kind === 'standard') {
                              setDraft((prev) => ({
                                ...prev,
                                fieldWidths: {
                                  ...(prev.fieldWidths || {}),
                                  [entry.key]: nextWidth,
                                },
                              }));
                            } else {
                              handleUpdateCustomField(entry.key, { width: nextWidth });
                            }
                          }}
                          onSetRequired={(nextReq) => {
                            if (entry.kind === 'standard') {
                              setDraft((prev) => ({
                                ...prev,
                                [entry.meta.requireKey]: nextReq,
                              }));
                            } else {
                              handleUpdateCustomField(entry.key, { required: nextReq });
                            }
                          }}
                          onRemove={() => {
                            if (entry.kind === 'standard') {
                              toggleStandardField(entry.key, false);
                            } else {
                              handleRemoveInlineCustomField(entry.key);
                            }
                          }}
                          onUpdateCustomField={
                            entry.kind === 'custom'
                              ? (patch) => handleUpdateCustomField(entry.key, patch)
                              : undefined
                          }
                        />
                      ))}
                    </div>
                  </SortableContext>
                </DndContext>
              </div>
            ) : (
              <div className="px-4 py-6 rounded-2xl bg-[#fafaf8] border border-dashed border-[#d5d4ce] text-center text-xs text-[#555958]">
                No fields added to this form yet. Use Quick Add or Add field below to add fields.
              </div>
            )}

            {/* Quick Add Bar */}
            <div className="pt-2 space-y-2">
              <div className="text-[11px] font-medium text-[#555958]">
                Quick add screening question
              </div>
              <div className="flex flex-wrap gap-2">
                {hiddenStandardFields.map((field) => (
                  <button
                    key={field.key}
                    type="button"
                    onClick={() => toggleStandardField(field.key, true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] hover:border-[#b8b7af] text-[#0e100f] text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-[#555958]" />
                    <span>{field.label}</span>
                  </button>
                ))}

                {availablePresets.map((preset) => (
                  <button
                    key={preset.name}
                    type="button"
                    onClick={() => handleAddPresetQuestion(preset)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] hover:border-[#b8b7af] text-[#0e100f] text-[11px] font-medium transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3 text-[#555958]" />
                    <span>{preset.label}</span>
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => handleAddBlankCustomField('DROPDOWN')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-[#0f5c56] hover:bg-[#0b4641] text-white text-[11px] font-semibold transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Custom dropdown</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleAddBlankCustomField('TEXT')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-[#d5d4ce] bg-white hover:bg-[#f5f4f0] hover:border-[#b8b7af] text-[#0e100f] text-[11px] font-medium transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3 text-[#555958]" />
                  <span>Custom question</span>
                </button>
              </div>
            </div>
          </div>
        </form>
      ) : (
        /* Preview Tab — Displays Only the Form in the Clean Public Application Design System */
        <div className="bg-[#fafaf8] rounded-2xl border border-[#e8e7e2] overflow-hidden card-shadow">
          {/* Top Warm Stone Navbar */}
          <div className="border-b border-[#e8e7e2] px-6 sm:px-8 h-14 flex items-center justify-between gap-4 bg-[#f5f4f0]">
            <div className="flex items-center gap-2.5 min-w-0">
              {workspaceBrand.organizationLogo && (
                <img
                  src={workspaceBrand.organizationLogo}
                  alt={agencyName}
                  className="w-8 h-8 rounded-lg object-contain shrink-0"
                />
              )}
              <span className="text-[15px] font-bold tracking-tight text-[#0e100f] truncate">
                {agencyName}
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline text-xs text-[#555958]">
                Form preview &middot; Submissions aren&rsquo;t saved
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white border border-[#e8e7e2] text-[11px] font-medium text-[#0e100f] leading-none">
                <Eye className="w-3 h-3 text-[#0f5c56] shrink-0" />
                <span>Preview</span>
              </span>
            </div>
          </div>

          <div className="px-5 sm:px-8 py-8 bg-[#fafaf8]">
            <div className="max-w-2xl mx-auto">
              <ApplicationFormPreview
                template={draft}
                agencyName={agencyName}
                isPreviewNotice={true}
              />
            </div>
          </div>

          <div className="border-t border-[#e8e7e2] px-6 sm:px-8 py-4 flex items-center justify-between gap-4 text-[11px] text-[#7c817f] bg-[#f5f4f0]">
            <span>&copy; {agencyName}</span>
            <span>Powered by SquadPipe</span>
          </div>
        </div>
      )}

      <UnsavedChangesModal
        isOpen={showLeaveModal}
        onConfirmLeave={confirmLeave}
        onCancelLeave={cancelLeave}
      />
    </section>
  );
};
