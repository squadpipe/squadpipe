import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CalendarPlus, CalendarX, X } from 'lucide-react';
import { BillablePlacement, Vendor } from '../../types';
import { ActionButton } from '../../components/shared/ActionButton';
import { CustomSelect } from '../../components/shared/CustomSelect';
import { SearchableSelectInput } from '../../components/shared/SearchableSelectInput';
import { DynamicCustomFieldsSection } from '../../components/shared/DynamicCustomFieldsSection';
import { useCurrency } from '../../utils/currency';
import { initWorkspaceBrand, useWorkspacePolicies } from '../../utils/workspaceBrand';
import { AnimatedModal } from '../../components/shared/MotionPrimitives';
import { INVALID_FIELD_CLASSES } from '../../utils/formValidation';
import {
  addMonthsToDate,
  ExtensionData,
  getVendorComplianceWarning,
  parseRate,
} from './placementUtils';

interface PlacementModalsProps {
  vendors?: Vendor[];
  extendingPlacement: BillablePlacement | null;
  onCloseExtend: () => void;
  onExtendContract?: (placement: BillablePlacement, extensionData: ExtensionData) => Promise<void> | void;

  editingPlacement: BillablePlacement | null;
  onCloseEdit: () => void;
  onUpdatePlacement?: (placement: BillablePlacement) => Promise<void> | void;

  endingPlacement: BillablePlacement | null;
  onCloseEnd: () => void;

  deletingPlacement: BillablePlacement | null;
  onCloseDelete: () => void;
  onDeletePlacement?: (placement: BillablePlacement) => Promise<void> | void;
  onAfterDelete?: (placement: BillablePlacement) => void;
}

export const PlacementModals: React.FC<PlacementModalsProps> = ({
  vendors = [],
  extendingPlacement,
  onCloseExtend,
  onExtendContract,
  editingPlacement,
  onCloseEdit,
  onUpdatePlacement,
  endingPlacement,
  onCloseEnd,
  deletingPlacement,
  onCloseDelete,
  onDeletePlacement,
  onAfterDelete,
}) => {
  const { symbol: currencySymbol } = useCurrency();
  const { requirePoForPlacement } = useWorkspacePolicies();

  const [extendForm, setExtendForm] = useState<ExtensionData>({
    newEndDate: '',
    billing: '',
    payRate: '',
    purchaseOrderNumber: '',
  });
  const [editDraft, setEditDraft] = useState<BillablePlacement | null>(null);
  const [endForm, setEndForm] = useState<{ status: 'Completed' | 'Terminated'; endDate: string }>({
    status: 'Completed',
    endDate: new Date().toISOString().split('T')[0],
  });

  const [isExtending, setIsExtending] = useState(false);
  const [isSavingPlacement, setIsSavingPlacement] = useState(false);
  const [isEndingPlacement, setIsEndingPlacement] = useState(false);
  const [isDeletingPlacement, setIsDeletingPlacement] = useState(false);
  const [extendPoError, setExtendPoError] = useState('');
  const [editPoError, setEditPoError] = useState('');
  const [editValidationAttempted, setEditValidationAttempted] = useState(false);
  const extendPoInputRef = useRef<HTMLInputElement | null>(null);
  const editPoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setExtendPoError('');
    if (extendingPlacement) {
      void initWorkspaceBrand(true);
      setExtendForm({
        newEndDate: addMonthsToDate(extendingPlacement.endDate, 12),
        billing: extendingPlacement.billing || '',
        payRate: extendingPlacement.payRate || '',
        purchaseOrderNumber: extendingPlacement.purchaseOrderNumber || '',
      });
    }
  }, [extendingPlacement]);

  useEffect(() => {
    setEditPoError('');
    setEditValidationAttempted(false);
    if (editingPlacement) {
      void initWorkspaceBrand(true);
    }
    setEditDraft(editingPlacement ? { ...editingPlacement } : null);
  }, [editingPlacement]);

  useEffect(() => {
    if (endingPlacement) {
      const alreadyEnded =
        endingPlacement.status === 'Completed' || endingPlacement.status === 'Terminated';
      setEndForm({
        status: endingPlacement.status === 'Terminated' ? 'Terminated' : 'Completed',
        endDate:
          alreadyEnded && endingPlacement.endDate
            ? endingPlacement.endDate
            : new Date().toISOString().split('T')[0],
      });
    }
  }, [endingPlacement]);

  const extBill = parseRate(extendForm.billing, 0);
  const extPay = parseRate(extendForm.payRate, 0);
  const extSpread = extBill - extPay;
  const extMargin = extBill > 0 ? ((extSpread / extBill) * 100).toFixed(1) : '0.0';

  const editBill = editDraft ? parseRate(editDraft.billing, 0) : 0;
  const editPay = editDraft ? parseRate(editDraft.payRate, 0) : 0;
  const editSpread = editBill - editPay;
  const editMargin = editBill > 0 ? ((editSpread / editBill) * 100).toFixed(1) : '0.0';

  const handleConfirmEndPlacement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!endingPlacement || !onUpdatePlacement || isEndingPlacement) return;
    setIsEndingPlacement(true);
    try {
      await onUpdatePlacement({
        ...endingPlacement,
        status: endForm.status,
        endDate: endForm.endDate || endingPlacement.endDate,
      });
      onCloseEnd();
    } catch {
      // Error toast is already displayed by parent handler; keep modal open
    } finally {
      setIsEndingPlacement(false);
    }
  };

  return (
    <>
      {/* Interactive Extend SOW Modal */}
      <AnimatedModal
        isOpen={Boolean(extendingPlacement)}
        onBackdropClick={() => !isExtending && onCloseExtend()}
        zIndexClass="z-50"
        panelClassName="bg-white rounded-2xl max-w-md w-full border border-[#e8e7e2] popover-shadow overflow-hidden flex flex-col"
        ariaLabel="Extend Contract or SOW"
      >
        {extendingPlacement && (
          <>
            <div className="px-6 py-4 bg-white border-b border-[#eeede7] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CalendarPlus className="w-4 h-4 text-[#0f5c56] shrink-0" />
                <div>
                  <h3 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">Extend Contract / SOW</h3>
                  <p className="text-[11px] text-[#7c817f] mt-0.5">
                    {extendingPlacement.resourceName} @ {extendingPlacement.customer}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isExtending}
                onClick={onCloseExtend}
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (isExtending || !onExtendContract) return;
                if (requirePoForPlacement && !(extendForm.purchaseOrderNumber || '').trim()) {
                  setExtendPoError('PO / SOW Reference is required by workspace General Settings.');
                  extendPoInputRef.current?.focus();
                  return;
                }
                setIsExtending(true);
                try {
                  await onExtendContract(extendingPlacement, extendForm);
                  onCloseExtend();
                } catch {
                  // Error toast is already displayed by parent handler; keep modal open
                } finally {
                  setIsExtending(false);
                }
              }}
              className="flex flex-col text-xs"
            >
              <div className="p-6 space-y-4 bg-[#fafaf8] [&_input]:rounded-xl">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold text-[#0e100f] text-[11px]">Quick Extension Presets</label>
                  <span className="text-[11px] text-[#7c817f]">Current End: {extendingPlacement.endDate}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { label: '+3 Months', months: 3 },
                    { label: '+6 Months', months: 6 },
                    { label: '+1 Year', months: 12 },
                  ].map((preset) => {
                    const targetDate = addMonthsToDate(extendingPlacement.endDate, preset.months);
                    const active = extendForm.newEndDate === targetDate;
                    return (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => setExtendForm((prev) => ({ ...prev, newEndDate: targetDate }))}
                        className={`py-1.5 rounded-full border text-xs font-semibold transition-colors cursor-pointer ${
                          active
                            ? 'bg-[#0e100f] text-white border-[#0e100f]'
                            : 'bg-white text-[#555958] border-[#e8e7e2] hover:bg-[#f5f4f0] hover:text-[#0e100f]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">New End Date *</label>
                <input
                  type="date"
                  required
                  value={extendForm.newEndDate}
                  onChange={(e) => setExtendForm({ ...extendForm, newEndDate: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                />
              </div>

              <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-emerald-800">Revised Spread Preview</span>
                <span className="font-bold text-emerald-700">
                  {extSpread >= 0
                    ? `+${currencySymbol}${extSpread.toFixed(2)}/hr`
                    : `-${currencySymbol}${Math.abs(extSpread).toFixed(2)}/hr`}{' '}
                  ({extMargin}%)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Client Bill Rate</label>
                  <input
                    type="text"
                    value={extendForm.billing || ''}
                    onChange={(e) => setExtendForm({ ...extendForm, billing: e.target.value })}
                    placeholder={`${currencySymbol}115/hr`}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Consultant Pay Rate</label>
                  <input
                    type="text"
                    value={extendForm.payRate || ''}
                    onChange={(e) => setExtendForm({ ...extendForm, payRate: e.target.value })}
                    placeholder={`${currencySymbol}85/hr`}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  PO / SOW Reference{requirePoForPlacement ? ' *' : ''}
                </label>
                <input
                  ref={extendPoInputRef}
                  type="text"
                  value={extendForm.purchaseOrderNumber || ''}
                  onChange={(e) => {
                    setExtendForm({ ...extendForm, purchaseOrderNumber: e.target.value });
                    if (extendPoError && e.target.value.trim()) setExtendPoError('');
                  }}
                  placeholder={requirePoForPlacement ? 'e.g. PO-2026-9901 (Required)' : 'e.g. PO-2026-9901'}
                  className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                    extendPoError
                      ? 'border-rose-400 focus:border-rose-500 ring-1 ring-rose-200'
                      : 'border-slate-200 focus:border-brand-600'
                  }`}
                />
                {extendPoError ? (
                  <p className="mt-1 text-[11px] font-medium text-rose-600">{extendPoError}</p>
                ) : null}
              </div>

              </div>

              <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={isExtending}
                  onClick={onCloseExtend}
                  className="h-9 px-4 border border-[#d5d4ce] bg-white rounded-full text-xs font-semibold text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 cursor-pointer"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={isExtending}
                  loadingText="Extending..."
                >
                  Confirm SOW Extension
                </ActionButton>
              </div>
            </form>
          </>
        )}
      </AnimatedModal>

      {/* Edit Placement Modal */}
      <AnimatedModal
        isOpen={Boolean(editDraft)}
        onBackdropClick={() => !isSavingPlacement && onCloseEdit()}
        zIndexClass="z-50"
        panelClassName="bg-white rounded-2xl max-w-2xl w-full border border-[#e8e7e2] popover-shadow overflow-hidden max-h-[92vh] flex flex-col"
        ariaLabel="Edit Billable Placement"
      >
        {editDraft && (
          <>
            <div className="px-6 py-4 bg-white border-b border-[#eeede7] flex items-center justify-between shrink-0">
              <div>
                <h3 className="text-sm font-bold text-[#0e100f] tracking-[-0.018em]">Edit Billable Placement</h3>
                <p className="text-[11px] text-[#7c817f] mt-0.5">{editDraft.resourceName}</p>
              </div>
              <button
                type="button"
                disabled={isSavingPlacement}
                onClick={onCloseEdit}
                className="w-8 h-8 inline-flex items-center justify-center rounded-full text-[#7c817f] hover:text-[#0e100f] hover:bg-[#f5f4f0] cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (isSavingPlacement || !editDraft) return;
                if (
                  !editDraft.resourceName.trim() ||
                  !editDraft.skillRole.trim() ||
                  !editDraft.customer.trim()
                ) {
                  setEditValidationAttempted(true);
                  return;
                }
                const nextIsEnded =
                  editDraft.status === 'Completed' || editDraft.status === 'Terminated';
                if (
                  requirePoForPlacement &&
                  !nextIsEnded &&
                  !(editDraft.purchaseOrderNumber || '').trim()
                ) {
                  setEditPoError('PO / SOW # is required on active placements.');
                  editPoInputRef.current?.focus();
                  return;
                }
                setEditValidationAttempted(false);
                setIsSavingPlacement(true);
                try {
                  if (onUpdatePlacement) {
                    const isC2C = (editDraft.placementType || 'C2C Subcontractor') === 'C2C Subcontractor';
                    const cleanedVendorName = isC2C ? (editDraft.vendorName || '').trim() : '';
                    const matchedVen = cleanedVendorName
                      ? vendors.find(
                          (v) => v.name.trim().toLowerCase() === cleanedVendorName.toLowerCase()
                        )
                      : undefined;
                    await onUpdatePlacement({
                      ...editDraft,
                      vendorId: isC2C ? matchedVen?.id || '' : '',
                      vendorName: isC2C ? cleanedVendorName || undefined : undefined,
                    });
                  }
                  onCloseEdit();
                } catch {
                  // Error toast is already displayed by parent handler; keep modal open
                } finally {
                  setIsSavingPlacement(false);
                }
              }}
              className="flex flex-col flex-1 min-h-0 text-xs"
            >
              <div className="p-6 space-y-3.5 overflow-y-auto flex-1 bg-[#fafaf8] custom-scrollbar [&_input]:rounded-xl">
              <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg px-3.5 py-2.5 flex items-center justify-between">
                <span className="text-[11px] font-semibold text-emerald-800">Hourly Margin Spread</span>
                <span className="font-bold text-emerald-700">
                  {editSpread >= 0
                    ? `+${currencySymbol}${editSpread.toFixed(2)}/hr`
                    : `-${currencySymbol}${Math.abs(editSpread).toFixed(2)}/hr`}{' '}
                  ({editMargin}%)
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700">Consultant Name *</label>
                    {editValidationAttempted && !editDraft.resourceName.trim() && (
                      <span className="text-[11px] font-semibold text-rose-600">Required</span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={editDraft.resourceName}
                    onChange={(e) => setEditDraft({ ...editDraft, resourceName: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                      editValidationAttempted && !editDraft.resourceName.trim()
                        ? INVALID_FIELD_CLASSES
                        : 'border-slate-200 focus:border-brand-600'
                    }`}
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700">Skill / Role *</label>
                    {editValidationAttempted && !editDraft.skillRole.trim() && (
                      <span className="text-[11px] font-semibold text-rose-600">Required</span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={editDraft.skillRole}
                    onChange={(e) => setEditDraft({ ...editDraft, skillRole: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                      editValidationAttempted && !editDraft.skillRole.trim()
                        ? INVALID_FIELD_CLASSES
                        : 'border-slate-200 focus:border-brand-600'
                    }`}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-[11px] font-semibold text-slate-700">Client / Customer *</label>
                    {editValidationAttempted && !editDraft.customer.trim() && (
                      <span className="text-[11px] font-semibold text-rose-600">Required</span>
                    )}
                  </div>
                  <input
                    type="text"
                    value={editDraft.customer}
                    onChange={(e) => setEditDraft({ ...editDraft, customer: e.target.value })}
                    className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                      editValidationAttempted && !editDraft.customer.trim()
                        ? INVALID_FIELD_CLASSES
                        : 'border-slate-200 focus:border-brand-600'
                    }`}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Client Contact</label>
                  <input
                    type="text"
                    value={editDraft.customerContact || ''}
                    onChange={(e) => setEditDraft({ ...editDraft, customerContact: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Status</label>
                  <CustomSelect
                    value={editDraft.status || 'Active'}
                    onChange={(val) =>
                      setEditDraft({ ...editDraft, status: val as BillablePlacement['status'] })
                    }
                    ariaLabel="Placement Status"
                    options={['Active', 'Extended', 'Completed', 'Terminated']}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Deployment</label>
                  <CustomSelect
                    value={editDraft.deployment}
                    onChange={(val) => setEditDraft({ ...editDraft, deployment: val })}
                    ariaLabel="Deployment"
                    options={['Onshore', 'Nearshore', 'Offshore']}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Placement Model</label>
                  <CustomSelect
                    value={editDraft.placementType || 'C2C Subcontractor'}
                    onChange={(val) =>
                      setEditDraft({
                        ...editDraft,
                        placementType: val,
                        ...(val !== 'C2C Subcontractor' ? { vendorId: '', vendorName: '' } : {}),
                      })
                    }
                    ariaLabel="Placement Model"
                    options={['C2C Subcontractor', 'W2 Hourly', '1099', 'Full-Time']}
                  />
                </div>
              </div>

              {(editDraft.placementType || 'C2C Subcontractor') === 'C2C Subcontractor' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Sub-Vendor Partner
                  </label>
                  <SearchableSelectInput
                    value={editDraft.vendorName || ''}
                    onChange={(val) => {
                      const matched = vendors.find(
                        (v) => v.name.trim().toLowerCase() === val.trim().toLowerCase()
                      );
                      setEditDraft({
                        ...editDraft,
                        vendorName: val,
                        vendorId: matched?.id || '',
                      });
                    }}
                    options={vendors.map((v) => ({
                      id: v.id,
                      label: v.name,
                      sublabel: v.location,
                    }))}
                    placeholder="Select or type sub-vendor..."
                    wrapperClassName=""
                    inputClassName="w-full pl-3 pr-7 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                  {(() => {
                    const matched = vendors.find(
                      (v) =>
                        v.name.trim().toLowerCase() ===
                        (editDraft.vendorName || '').trim().toLowerCase()
                    );
                    const warning = getVendorComplianceWarning(matched);
                    return warning ? (
                      <div className="mt-1.5 flex items-start gap-1.5 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                        <span>{warning}</span>
                      </div>
                    ) : null;
                  })()}
                </div>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Pay Rate</label>
                  <input
                    type="text"
                    value={editDraft.payRate || ''}
                    onChange={(e) => setEditDraft({ ...editDraft, payRate: e.target.value })}
                    placeholder={`${currencySymbol}85/hr`}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Bill Rate</label>
                  <input
                    type="text"
                    value={editDraft.billing}
                    onChange={(e) => setEditDraft({ ...editDraft, billing: e.target.value })}
                    placeholder={`${currencySymbol}115/hr`}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    PO / SOW #{requirePoForPlacement && editDraft.status !== 'Completed' && editDraft.status !== 'Terminated' ? ' *' : ''}
                  </label>
                  <input
                    ref={editPoInputRef}
                    type="text"
                    value={editDraft.purchaseOrderNumber || ''}
                    onChange={(e) => {
                      setEditDraft({ ...editDraft, purchaseOrderNumber: e.target.value });
                      if (editPoError && e.target.value.trim()) setEditPoError('');
                    }}
                    placeholder="PO-2026-01"
                    className={`w-full px-3 py-2 border rounded-lg text-xs focus:outline-none ${
                      editPoError
                        ? 'border-rose-400 focus:border-rose-500 ring-1 ring-rose-200'
                        : 'border-slate-200 focus:border-brand-600'
                    }`}
                  />
                  {editPoError ? (
                    <p className="mt-1 text-[11px] font-medium text-rose-600">{editPoError}</p>
                  ) : null}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Start Date</label>
                  <input
                    type="date"
                    value={editDraft.startDate}
                    onChange={(e) => setEditDraft({ ...editDraft, startDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">End Date</label>
                  <input
                    type="date"
                    value={editDraft.endDate}
                    onChange={(e) => setEditDraft({ ...editDraft, endDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={editDraft.phone || ''}
                    onChange={(e) => setEditDraft({ ...editDraft, phone: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">Work Email</label>
                  <input
                    type="email"
                    value={editDraft.email || ''}
                    onChange={(e) => setEditDraft({ ...editDraft, email: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-200 rounded-lg text-xs focus:border-brand-600 focus:outline-none"
                  />
                </div>
              </div>

              <DynamicCustomFieldsSection
                entity="placement"
                values={(editDraft.customFields as Record<string, string>) || {}}
                onChange={(vals) => setEditDraft({ ...editDraft, customFields: vals })}
                isOpen={Boolean(editDraft)}
              />
              </div>

              <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isSavingPlacement}
                  onClick={onCloseEdit}
                  className="h-9 px-4 border border-[#d5d4ce] bg-white rounded-full text-xs font-semibold text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 cursor-pointer"
                >
                  Cancel
                </button>
                <ActionButton
                  type="submit"
                  variant="primary"
                  size="md"
                  loading={isSavingPlacement}
                  loadingText="Saving..."
                >
                  Save Changes
                </ActionButton>
              </div>
            </form>
          </>
        )}
      </AnimatedModal>

      {/* Delete Placement Confirmation Modal */}
      <AnimatedModal
        isOpen={Boolean(deletingPlacement)}
        onBackdropClick={() => !isDeletingPlacement && onCloseDelete()}
        zIndexClass="z-50"
        panelClassName="bg-white rounded-2xl max-w-sm w-full border border-[#e8e7e2] popover-shadow overflow-hidden flex flex-col"
        ariaLabel="Remove Billable Placement"
      >
        {deletingPlacement && (
          <>
            <div className="p-6">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-full bg-rose-50 border border-rose-200/80 text-rose-600 flex items-center justify-center flex-shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-bold text-[#0e100f]">Remove Billable Placement?</h3>
                  <p className="text-xs text-[#7c817f] mt-1">
                    This will remove <span className="font-semibold text-[#0e100f]">{deletingPlacement.resourceName}</span>&apos;s placement at{' '}
                    <span className="font-semibold text-[#0e100f]">{deletingPlacement.customer}</span> from the ledger.
                  </p>
                </div>
              </div>
            </div>
            <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isDeletingPlacement}
                onClick={onCloseDelete}
                className="h-9 px-4 border border-[#d5d4ce] bg-white rounded-full text-xs font-semibold text-[#0e100f] hover:bg-[#fafaf8] disabled:opacity-60 cursor-pointer"
              >
                Cancel
              </button>
              <ActionButton
                type="button"
                variant="danger"
                size="md"
                loading={isDeletingPlacement}
                loadingText="Removing..."
                onClick={async () => {
                  if (isDeletingPlacement) return;
                  setIsDeletingPlacement(true);
                  const target = deletingPlacement;
                  try {
                    if (onDeletePlacement) await onDeletePlacement(target);
                    onCloseDelete();
                    onAfterDelete?.(target);
                  } catch {
                    onCloseDelete();
                  } finally {
                    setIsDeletingPlacement(false);
                  }
                }}
              >
                Remove Placement
              </ActionButton>
            </div>
          </>
        )}
      </AnimatedModal>

      {/* End Consultant Placement Modal */}
      <AnimatedModal
        isOpen={Boolean(endingPlacement)}
        onBackdropClick={() => !isEndingPlacement && onCloseEnd()}
        zIndexClass="z-50"
        backdropClassName="bg-[#060707]/50 backdrop-blur-[2px] flex items-center justify-center p-4"
        panelClassName="bg-white rounded-2xl popover-shadow border border-[#e8e7e2] max-w-md w-full overflow-hidden flex flex-col"
        ariaLabel="End Consultant Placement"
      >
        {endingPlacement && (
          <form
            noValidate
            onSubmit={handleConfirmEndPlacement}
            className="flex flex-col"
          >
            <div className="px-6 py-4 bg-white border-b border-[#eeede7] flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CalendarX className="w-4 h-4 text-rose-600 shrink-0" />
                <div>
                  <h3 className="font-bold text-sm text-[#0e100f] tracking-[-0.018em]">End Consultant Placement</h3>
                  <p className="text-[11px] text-[#7c817f]">
                    {endingPlacement.resourceName} &bull; {endingPlacement.customer}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isEndingPlacement}
                onClick={onCloseEnd}
                className="w-8 h-8 inline-flex items-center justify-center text-[#7c817f] hover:text-[#0e100f] rounded-full hover:bg-[#f5f4f0] transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4 bg-[#fafaf8]">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#7c817f] mb-2">
                  Closure Outcome
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['Completed', 'Terminated'] as const).map((outcome) => {
                    const selected = endForm.status === outcome;
                    return (
                      <button
                        key={outcome}
                        type="button"
                        onClick={() => setEndForm((prev) => ({ ...prev, status: outcome }))}
                        className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? outcome === 'Terminated'
                              ? 'border-rose-500 bg-rose-50/40 ring-1 ring-rose-500'
                              : 'border-[#0f5c56] bg-[#eef7f5] ring-1 ring-[#0f5c56]'
                            : 'border-[#e8e7e2] bg-white hover:border-[#d5d4ce]'
                        }`}
                      >
                        <div className="text-xs font-bold text-[#0e100f]">{outcome}</div>
                        <div className="text-[11px] text-[#7c817f] mt-0.5">
                          {outcome === 'Completed' ? 'SOW term fulfilled naturally' : 'Early exit or client offboard'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-[#7c817f] mb-1.5">
                  Effective End Date
                </label>
                <input
                  type="date"
                  required
                  value={endForm.endDate}
                  onChange={(e) => setEndForm((prev) => ({ ...prev, endDate: e.target.value }))}
                  className="w-full h-9 px-3 text-xs font-medium text-[#0e100f] bg-white border border-[#e8e7e2] rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0f5c56]/14 focus:border-[#0f5c56]"
                />
              </div>

              <div className="bg-white border border-[#e8e7e2] rounded-xl p-3 text-[11px] text-[#555958] space-y-1.5">
                <div className="font-semibold text-[#0e100f]">What happens next</div>
                <ul className="space-y-1 list-disc list-inside text-[#7c817f]">
                  <li>
                    Moves placement to the <span className="font-semibold text-[#0e100f]">Ended</span> tab while preserving billing &amp; margin history.
                  </li>
                  <li>
                    Returns <span className="font-semibold text-[#0e100f]">{endingPlacement.resourceName}</span> to{' '}
                    <span className="font-semibold text-[#0e100f]">Available / Bench</span> if no other active SOW exists.
                  </li>
                  <li>Resolves open contract expiry reminders for this placement.</li>
                </ul>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-[#f5f4f0] border-t border-[#e8e7e2] flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={isEndingPlacement}
                onClick={onCloseEnd}
                className="h-9 px-4 text-xs font-semibold text-[#0e100f] border border-[#d5d4ce] rounded-full bg-white hover:bg-[#fafaf8] disabled:opacity-60 cursor-pointer"
              >
                Cancel
              </button>
              <ActionButton
                type="submit"
                variant="danger"
                size="md"
                loading={isEndingPlacement}
                loadingText="Updating..."
                disabled={!endForm.endDate}
                icon={<CalendarX className="w-3.5 h-3.5" />}
              >
                Confirm End Placement
              </ActionButton>
            </div>
          </form>
        )}
      </AnimatedModal>
    </>
  );
};
