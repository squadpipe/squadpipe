import React, { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Eye,
  FileText,
  ListChecks,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { apiClient } from '../../config/api.config';
import { ApplicationFormTemplate } from '../../types';
import {
  DEFAULT_APPLICATION_FORMS,
  summarizeFormTemplateFields,
} from '../../utils/applicationForms';
import { sortArrayByColumn, useTableSort } from '../../utils/tableSort';
import { useDebounce } from '../../utils/useDebounce';
import { ConfirmDeleteModal } from '../../components/shared/ConfirmDeleteModal';
import { AnimatedModal } from '../../components/shared/MotionPrimitives';
import { SortableTableHeader } from '../../components/shared/SortableTableHeader';
import {
  GridColumnHeader,
  STAFFING_GRID_CELL_CLASS,
  STAFFING_GRID_FRAME_CLASS,
  STAFFING_GRID_ROW_CLASS,
  STAFFING_GRID_STICKY_TD_CLASS,
  STAFFING_GRID_STICKY_TH_CLASS,
  STAFFING_GRID_TABLE_CLASS,
  STAFFING_GRID_THEAD_CLASS,
  STAFFING_GRID_TH_CLASS,
} from '../../components/shared/StaffingGrid';
import { StatusBadge } from '../../components/shared/StatusBadge';
import { TablePagination } from '../../components/shared/TablePagination';
import { PageHeader } from '../../components/shared/PageHeader';
import { PlanLimitBanner } from '../../components/shared/PlanRestrictedView';
import type { PlanUpgradePromptDetail } from '../../config/api.config';
import { ApplicationFormPreview } from './ApplicationFormPreview';

interface ApplicationFormsSectionProps {
  customFields?: Array<{ id?: string; key?: string; name: string; entity?: string; required?: boolean }>;
  initialForms?: ApplicationFormTemplate[] | null;
  onFormsChanged?: (forms: ApplicationFormTemplate[]) => void;
  onCreateForm: () => void;
  onEditForm: (form: ApplicationFormTemplate) => void;
  customFormsLocked?: boolean;
  planName?: string;
  isAdmin?: boolean;
  onUpgradePlan?: () => void;
  onRequestUpgrade?: (detail: PlanUpgradePromptDetail) => void;
  showToast: (title: string, message: string, icon?: string) => void;
}

export const ApplicationFormsSection: React.FC<ApplicationFormsSectionProps> = ({
  customFields,
  initialForms,
  onFormsChanged,
  onCreateForm,
  onEditForm,
  customFormsLocked = false,
  planName = 'Starter',
  isAdmin = false,
  onUpgradePlan,
  onRequestUpgrade,
  showToast,
}) => {
  const [forms, setForms] = useState<ApplicationFormTemplate[]>(
    initialForms && initialForms.length > 0 ? initialForms : DEFAULT_APPLICATION_FORMS
  );
  const [isLoading, setIsLoading] = useState(false);

  // List view filter, sort & pagination state
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 200);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(10);
  const tableSort = useTableSort<'name' | 'fieldsCount' | 'isDefault'>();
  const [expandedRowIds, setExpandedRowIds] = useState<Record<string, boolean>>({});

  // Row quick actions & preview modal state
  const [previewForm, setPreviewForm] = useState<ApplicationFormTemplate | null>(null);
  const [settingDefaultId, setSettingDefaultId] = useState<string | null>(null);
  const [duplicatingId, setDuplicatingId] = useState<string | null>(null);
  const [formToDelete, setFormToDelete] = useState<ApplicationFormTemplate | null>(null);

  const syncForms = (next: ApplicationFormTemplate[]) => {
    setForms(next);
    onFormsChanged?.(next);
  };

  useEffect(() => {
    if (initialForms && initialForms.length > 0) {
      setForms(initialForms);
    }
  }, [initialForms]);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    apiClient
      .get('/application-forms')
      .then((res) => {
        if (!active) return;
        if (res.data?.success && Array.isArray(res.data.data) && res.data.data.length > 0) {
          syncForms(res.data.data);
        }
      })
      .catch(() => {
        // Fallback to default templates
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch, tableSort.sort.sortBy, tableSort.sort.sortDir]);

  const processedForms = useMemo(() => {
    const q = debouncedSearch.trim().toLowerCase();
    const filtered = forms.filter((form) => {
      if (!q) return true;
      const chipNames = summarizeFormTemplateFields(form, customFields)
        .map((c) => c.label.toLowerCase())
        .join(' ');
      return (
        form.name.toLowerCase().includes(q) ||
        String(form.heading || '').toLowerCase().includes(q) ||
        chipNames.includes(q)
      );
    });

    return sortArrayByColumn(filtered, tableSort.sort, {
      name: (f) => f.name,
      fieldsCount: (f) => summarizeFormTemplateFields(f, customFields).length,
      isDefault: (f) => Boolean(f.isDefault),
    });
  }, [forms, customFields, debouncedSearch, tableSort.sort]);

  const totalForms = processedForms.length;
  const totalPages = Math.max(1, Math.ceil(totalForms / Math.max(1, limit)));
  const safePage = Math.min(page, totalPages);
  const paginatedForms = useMemo(
    () => processedForms.slice((safePage - 1) * limit, safePage * limit),
    [processedForms, safePage, limit]
  );

  const handleSetDefault = async (form: ApplicationFormTemplate) => {
    if (form.isDefault || settingDefaultId) return;
    setSettingDefaultId(form.id);
    try {
      const res = await apiClient.patch(`/application-forms/${form.id}/default`);
      if (res.data?.success && Array.isArray(res.data.data)) {
        syncForms(res.data.data);
      } else {
        syncForms(forms.map((f) => ({ ...f, isDefault: f.id === form.id })));
      }
      showToast(
        'Default Form Updated',
        `"${form.name}" is now the default application form.`,
        'star'
      );
    } catch (err: any) {
      showToast(
        'Update Failed',
        err?.response?.data?.message || 'Could not set default application form.',
        'error'
      );
    } finally {
      setSettingDefaultId(null);
    }
  };

  const handleDuplicate = async (form: ApplicationFormTemplate) => {
    if (duplicatingId) return;
    setDuplicatingId(form.id);
    try {
      const res = await apiClient.post('/application-forms', {
        ...form,
        name: `${form.name} (Copy)`,
        isDefault: false,
      });
      if (res.data?.success && Array.isArray(res.data.data)) {
        syncForms(res.data.data);
        showToast(
          'Form Duplicated',
          `Created "${form.name} (Copy)".`,
          'copy'
        );
      }
    } catch (err: any) {
      showToast(
        'Duplicate Failed',
        err?.response?.data?.message || 'Could not duplicate application form.',
        'error'
      );
    } finally {
      setDuplicatingId(null);
    }
  };

  const triggerCustomFormsUpgrade = () => {
    onRequestUpgrade?.({
      code: 'PLAN_FEATURE_LOCKED',
      limitType: 'custom_forms',
      requiredPlan: 'team',
      message: `Custom Candidate Intake Form Builder is not available on ${planName}. Upgrade to Team ($288/mo) or Growth ($372/mo) to create and customize application forms.`,
    });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Application Forms"
        subtitle="Create application forms for your job links, add custom questions directly on any form, and set one as your default."
        badges={
          <span className="text-xs font-medium text-slate-500 tabular-nums">
            {forms.length} {forms.length === 1 ? 'form' : 'forms'}
          </span>
        }
        actions={
          <button
            type="button"
            onClick={() => (customFormsLocked ? triggerCustomFormsUpgrade() : onCreateForm())}
            className="h-8 px-3.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Application Form</span>
          </button>
        }
      />

      {customFormsLocked && (
        <PlanLimitBanner
          title="Custom Intake Form Builder Requires Team Plan"
          description={`Your ${planName} plan includes the 3 standard built-in application templates shown below. Upgrade to Team ($288/mo) or higher to create, customize, or set custom default forms.`}
          requiredPlan="team"
          isAdmin={isAdmin}
          onUpgradePlan={onUpgradePlan}
        />
      )}

      {/* List View with Search, Sort & Pagination */}
      <div className={STAFFING_GRID_FRAME_CLASS}>
        <div className="px-5 py-3 border-b border-slate-200/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white">
          <span className="font-semibold text-xs text-slate-900 tabular-nums">
            {totalForms} {totalForms === 1 ? 'Form Template' : 'Form Templates'}
          </span>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search forms or fields..."
              className="w-full h-8 pl-8 pr-3 border border-slate-200 rounded-lg text-xs bg-white focus:border-brand-600 focus:outline-none transition-colors"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className={STAFFING_GRID_TABLE_CLASS}>
            <thead className={STAFFING_GRID_THEAD_CLASS}>
              <tr>
                <SortableTableHeader
                  label="Form Name"
                  icon={<FileText className="w-3 h-3" />}
                  column="name"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="asc"
                  className={`${STAFFING_GRID_TH_CLASS} ${STAFFING_GRID_STICKY_TH_CLASS}`}
                />
                <SortableTableHeader
                  label="Included Fields"
                  icon={<ListChecks className="w-3 h-3" />}
                  column="fieldsCount"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="desc"
                  className={STAFFING_GRID_TH_CLASS}
                />
                <SortableTableHeader
                  label="Default"
                  icon={<Star className="w-3 h-3" />}
                  column="isDefault"
                  sort={tableSort.sort}
                  onSort={tableSort.handleSort}
                  defaultDir="desc"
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
              {paginatedForms.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-xs text-slate-400">
                    {search.trim() ? (
                      <>
                        No application forms match your search.{' '}
                        <button
                          type="button"
                          onClick={() => setSearch('')}
                          className="font-semibold text-brand-600 hover:underline cursor-pointer"
                        >
                          Clear Search
                        </button>
                      </>
                    ) : (
                      <>
                        No application forms created yet. Click{' '}
                        <button
                          type="button"
                          onClick={onCreateForm}
                          className="font-semibold text-brand-600 hover:underline cursor-pointer"
                        >
                          New Application Form
                        </button>{' '}
                        to create one.
                      </>
                    )}
                  </td>
                </tr>
              ) : (
                paginatedForms.map((form) => {
                  const fieldChips = summarizeFormTemplateFields(form, customFields);
                  const isExpanded = Boolean(expandedRowIds[form.id]);
                  const maxVisible = 6;
                  const visibleChips = isExpanded
                    ? fieldChips
                    : fieldChips.slice(0, maxVisible);
                  const hiddenCount = Math.max(0, fieldChips.length - maxVisible);

                  return (
                    <tr
                      key={form.id}
                      onClick={() =>
                        customFormsLocked ? triggerCustomFormsUpgrade() : onEditForm(form)
                      }
                      className={STAFFING_GRID_ROW_CLASS}
                    >
                      <td className={`${STAFFING_GRID_CELL_CLASS} ${STAFFING_GRID_STICKY_TD_CLASS} align-top max-w-[260px]`}>
                        <div className="font-semibold text-slate-900 leading-snug break-words group-hover:text-brand-700 transition-colors">
                          {form.name}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5 leading-snug break-words">
                          {form.heading || 'Apply for this job'}
                        </div>
                      </td>

                      <td className={`${STAFFING_GRID_CELL_CLASS} align-top`}>
                        <div
                          className="flex flex-wrap gap-1 items-center"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {visibleChips.map((chip, idx) => (
                            <span
                              key={`${chip.label}_${idx}`}
                              className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-medium border ${
                                chip.isCustom
                                  ? 'bg-white border-slate-200/90 text-slate-800'
                                  : chip.required
                                    ? 'bg-white border-slate-200/90 text-slate-800 font-semibold'
                                    : 'bg-white border-slate-200/80 text-slate-600'
                              }`}
                            >
                              {chip.isCustom && (
                                <span className="w-1.5 h-1.5 rounded-full bg-brand-600 shrink-0" />
                              )}
                              <span>
                                {chip.label}
                                {chip.required ? ' *' : ''}
                              </span>
                            </span>
                          ))}
                          {hiddenCount > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedRowIds((prev) => ({
                                  ...prev,
                                  [form.id]: !isExpanded,
                                }))
                              }
                              className="ml-1 inline-flex items-center text-[11px] font-semibold text-brand-600 hover:text-brand-700 underline underline-offset-2 whitespace-nowrap cursor-pointer transition-colors"
                            >
                              {isExpanded ? 'Show less' : `+${hiddenCount} more`}
                            </button>
                          )}
                        </div>
                      </td>

                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} align-top whitespace-nowrap`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {form.isDefault ? (
                          <StatusBadge
                            tone="emerald"
                            shape="rounded"
                            label="Default"
                            className="py-1 font-semibold"
                          />
                        ) : (
                          <button
                            type="button"
                            disabled={settingDefaultId === form.id || isLoading}
                            onClick={() =>
                              customFormsLocked
                                ? triggerCustomFormsUpgrade()
                                : handleSetDefault(form)
                            }
                            className="px-2.5 py-1 rounded-md border border-slate-200/90 bg-white hover:bg-slate-50 hover:border-slate-300 text-slate-600 hover:text-slate-900 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Star className="w-3 h-3 text-slate-400" />
                            <span>
                              {settingDefaultId === form.id ? 'Setting...' : 'Make Default'}
                            </span>
                          </button>
                        )}
                      </td>

                      <td
                        className={`${STAFFING_GRID_CELL_CLASS} align-top text-right whitespace-nowrap`}
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewForm(form)}
                            title="Preview application form"
                            className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-brand-50 hover:border-brand-200 text-slate-700 hover:text-brand-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <Eye className="w-3 h-3" />
                            <span>Preview</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              customFormsLocked ? triggerCustomFormsUpgrade() : onEditForm(form)
                            }
                            title={
                              customFormsLocked
                                ? 'Editing forms requires Team ($288/mo)+'
                                : 'Edit application form'
                            }
                            className="h-7 px-2.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer"
                          >
                            <Pencil className="w-3 h-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={duplicatingId === form.id}
                            onClick={() =>
                              customFormsLocked
                                ? triggerCustomFormsUpgrade()
                                : handleDuplicate(form)
                            }
                            title={
                              customFormsLocked
                                ? 'Duplicating forms requires Team ($288/mo)+'
                                : 'Duplicate application form'
                            }
                            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <Copy className="w-3.5 h-3.5" />
                          </button>
                          {forms.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                customFormsLocked
                                  ? triggerCustomFormsUpgrade()
                                  : setFormToDelete(form)
                              }
                              title={
                                customFormsLocked
                                  ? 'Deleting forms requires Team ($288/mo)+'
                                  : 'Delete application form'
                              }
                              className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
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
          page={safePage}
          limit={limit}
          total={totalForms}
          onPageChange={setPage}
          onLimitChange={(nextLimit) => {
            setLimit(nextLimit);
            setPage(1);
          }}
          itemLabel="forms"
          isLoading={isLoading}
          pageSizeOptions={[5, 10, 20]}
          alwaysShow={true}
        />
      </div>

      {/* Template Preview Modal */}
      <AnimatedModal
        isOpen={Boolean(previewForm)}
        onBackdropClick={() => setPreviewForm(null)}
        zIndexClass="z-50"
        panelClassName="bg-white rounded-xl shadow-2xl border border-slate-200 w-full max-w-2xl overflow-hidden flex flex-col max-h-[90vh]"
        ariaLabel={previewForm ? `Preview ${previewForm.name}` : 'Preview Application Form'}
      >
        {previewForm && (
          <>
            <div className="px-6 py-4 bg-white border-b border-slate-100 flex items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-600 flex items-center justify-center shrink-0">
                  <Eye className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">{previewForm.name}</h3>
                    {previewForm.isDefault && (
                      <StatusBadge tone="emerald" label="Default" size="xs" />
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Public applicant view preview (
                    {summarizeFormTemplateFields(previewForm, customFields).length} fields)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPreviewForm(null)}
                aria-label="Close preview"
                className="w-7 h-7 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 flex items-center justify-center transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 bg-slate-50/60 overflow-y-auto flex-1">
              <ApplicationFormPreview template={previewForm} />
            </div>

            <div className="px-6 py-3.5 bg-slate-50/60 border-t border-slate-100 flex items-center justify-end gap-2 shrink-0 text-xs">
              <button
                type="button"
                onClick={() => setPreviewForm(null)}
                className="h-8 px-3.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-[11px] font-semibold transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = previewForm;
                  setPreviewForm(null);
                  onEditForm(target);
                }}
                className="h-8 px-3.5 rounded-lg bg-brand-600 hover:bg-brand-700 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <Pencil className="w-3 h-3" />
                <span>Edit Form</span>
              </button>
            </div>
          </>
        )}
      </AnimatedModal>

      <ConfirmDeleteModal
        isOpen={Boolean(formToDelete)}
        onClose={() => setFormToDelete(null)}
        title="Delete Application Form?"
        description={
          formToDelete ? (
            <>
              Permanently remove <strong className="text-slate-800">{formToDelete.name}</strong>?
              Job requirements using this form will fall back to your default form.
            </>
          ) : null
        }
        confirmLabel="Delete Form"
        onConfirm={async () => {
          if (!formToDelete) return;
          const res = await apiClient.delete(`/application-forms/${formToDelete.id}`);
          if (res.data?.success && Array.isArray(res.data.data)) {
            syncForms(res.data.data);
          }
          showToast(
            'Application Form Deleted',
            `Removed "${formToDelete.name}".`,
            'delete'
          );
        }}
      />
    </div>
  );
};
