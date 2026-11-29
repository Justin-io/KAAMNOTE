import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  CheckCircle2,
  ShieldAlert,
  Calculator,
  X,
  CalendarCheck,
  Plus,
  Trash2,
  Lock,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import {
  calculateJobGrandTotal,
  calculatePartsTotal,
  calculateWarrantyExpiry,
} from '../engines/domainEngines';
import { JobStatus, PartLineItem } from '../types/kaamnote';

const NEW_CUSTOMER_OPTION = '__NEW_CUSTOMER__';

const jobConfirmationSchema = z.object({
  customerName: z.string().trim().min(1, 'Customer name is required').max(120),
  customerArea: z.string().trim().min(1, 'Locality / area is required').max(120),
  equipment: z.string().trim().min(1, 'Equipment is required').max(160),
  complaint: z.string().trim().min(1, 'Customer complaint is required').max(500),
  diagnosis: z.string().trim().min(1, 'Technical diagnosis is required').max(500),
  repairDetails: z.string().max(800),
  partsSummary: z.string().max(500),
  partsTotal: z.number().min(0, 'Must be 0 or greater'),
  labourCharge: z.number().min(0, 'Must be 0 or greater'),
  otherCharges: z.number().min(0, 'Must be 0 or greater'),
  discount: z.number().min(0, 'Must be 0 or greater'),
  warrantyDays: z.number().int().min(0).max(1825),
  status: z.enum(['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP']),
  scheduleWarrantyFollowUp: z.boolean(),
});

type JobConfirmationFormValues = z.infer<typeof jobConfirmationSchema>;

interface JobConfirmationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onJobSaved: (jobId: string) => void;
}

export const JobConfirmationModal: React.FC<JobConfirmationModalProps> = ({
  isOpen,
  onClose,
  onJobSaved,
}) => {
  const { activeCustomer, activeJobDraft, customers, jobs, saveConfirmedJob, speakProactiveMessage } =
    useKaamnote();
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(NEW_CUSTOMER_OPTION);
  const [partItems, setPartItems] = useState<PartLineItem[]>([]);
  const [unlockCompleted, setUnlockCompleted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const existingSavedJob = activeJobDraft?.id
    ? jobs.find((j) => j.id === activeJobDraft.id)
    : undefined;
  const requiresUnlock = existingSavedJob?.status === 'COMPLETED';

  const {
    register,
    handleSubmit,
    watch,
    reset,
    setValue,
    formState: { errors },
  } = useForm<JobConfirmationFormValues>({
    resolver: zodResolver(jobConfirmationSchema),
    defaultValues: {
      customerName: '',
      customerArea: '',
      equipment: '',
      complaint: '',
      diagnosis: '',
      repairDetails: '',
      partsSummary: '',
      partsTotal: 0,
      labourCharge: 0,
      otherCharges: 0,
      discount: 0,
      warrantyDays: 0,
      status: 'COMPLETED',
      scheduleWarrantyFollowUp: true,
    },
  });

  useEffect(() => {
    if (!isOpen) return;
    const matchedCustomer =
      customers.find((c) => c.id === activeJobDraft?.customerId) || activeCustomer || null;

    setSelectedCustomerId(matchedCustomer?.id || NEW_CUSTOMER_OPTION);
    setPartItems(activeJobDraft?.parts || []);
    setUnlockCompleted(false);

    reset({
      customerName: activeJobDraft?.customerName || matchedCustomer?.name || '',
      customerArea: activeJobDraft?.customerArea || matchedCustomer?.area || '',
      equipment: activeJobDraft?.equipment || matchedCustomer?.equipmentSummary || '',
      complaint: activeJobDraft?.complaint || '',
      diagnosis: activeJobDraft?.diagnosis || '',
      repairDetails: activeJobDraft?.repairDetails || '',
      partsSummary: activeJobDraft?.partsSummary || '',
      partsTotal: activeJobDraft?.partsTotal ?? 0,
      labourCharge: activeJobDraft?.labourCharge ?? 0,
      otherCharges: activeJobDraft?.otherCharges ?? 0,
      discount: activeJobDraft?.discount ?? 0,
      warrantyDays: activeJobDraft?.warrantyDays ?? 0,
      status: (activeJobDraft?.status as JobStatus) || 'COMPLETED',
      scheduleWarrantyFollowUp: (activeJobDraft?.warrantyDays ?? 0) > 0,
    });
  }, [isOpen, activeJobDraft, activeCustomer, customers, reset]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const lineItemsTotal = partItems.length > 0 ? calculatePartsTotal(partItems) : null;
  const watchedParts = lineItemsTotal !== null ? lineItemsTotal : Number(watch('partsTotal')) || 0;
  const watchedLabour = Number(watch('labourCharge')) || 0;
  const watchedOther = Number(watch('otherCharges')) || 0;
  const watchedDiscount = Number(watch('discount')) || 0;
  const watchedWarranty = Number(watch('warrantyDays')) || 0;

  const calculatedTotals = calculateJobGrandTotal({
    partsTotal: watchedParts,
    labourCharge: watchedLabour,
    otherCharges: watchedOther,
    discount: watchedDiscount,
  });

  const warrantyExpiry = calculateWarrantyExpiry(new Date().toISOString(), watchedWarranty);

  const handleAddPartLine = () => {
    setPartItems((prev) => [...prev, { name: '', quantity: 1, unitPrice: 0 }]);
  };

  const handleUpdatePartLine = (idx: number, patch: Partial<PartLineItem>) => {
    setPartItems((prev) => {
      const next = prev.map((item, i) => (i === idx ? { ...item, ...patch } : item));
      const newPartsTotal = calculatePartsTotal(next);
      setValue('partsTotal', newPartsTotal);
      const summary = next
        .filter((p) => p.name.trim())
        .map((p) => `${p.quantity}x ${p.name} (₹${p.unitPrice * p.quantity})`)
        .join(', ');
      if (summary) setValue('partsSummary', summary);
      return next;
    });
  };

  const handleRemovePartLine = (idx: number) => {
    setPartItems((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      if (next.length > 0) {
        setValue('partsTotal', calculatePartsTotal(next));
      }
      return next;
    });
  };

  const onSubmit = async (values: JobConfirmationFormValues) => {
    if (requiresUnlock && !unlockCompleted) return;
    setIsSaving(true);
    try {
      const validPartItems = partItems.filter((p) => p.name.trim().length > 0);
      const finalPartsTotal =
        validPartItems.length > 0 ? calculatePartsTotal(validPartItems) : values.partsTotal;

      const saved = await saveConfirmedJob(
        {
          id: activeJobDraft?.id,
          customerId: selectedCustomerId === NEW_CUSTOMER_OPTION ? '' : selectedCustomerId,
          customerName: values.customerName,
          customerArea: values.customerArea,
          equipment: values.equipment,
          complaint: values.complaint,
          diagnosis: values.diagnosis,
          repairDetails: values.repairDetails,
          parts: validPartItems.length > 0 ? validPartItems : undefined,
          partsSummary: values.partsSummary,
          partsTotal: finalPartsTotal,
          labourCharge: values.labourCharge,
          otherCharges: values.otherCharges,
          discount: values.discount,
          warrantyDays: values.warrantyDays,
          status: values.status,
          sourceTranscript: activeJobDraft?.sourceTranscript,
          sourceLanguage: activeJobDraft?.sourceLanguage,
          extractionConfidence: activeJobDraft?.extractionConfidence,
          sourceReference: activeJobDraft?.sourceReference || 'Technician Confirmed Record',
        },
        values.scheduleWarrantyFollowUp
      );
      if (values.scheduleWarrantyFollowUp && values.warrantyDays > 0) {
        speakProactiveMessage('Job record saved and warranty follow-up scheduled.');
      } else {
        speakProactiveMessage('Confirmed service job record saved.');
      }
      onJobSaved(saved.id);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="job-confirm-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/45 backdrop-blur-sm p-0 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white border border-stone-200 shadow-xl p-5 sm:p-6 sm:my-8 pb-safe">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-stone-100">
          <div>
            <span className="text-xs font-semibold text-emerald-900">
              Autonomy Level 3 · Human Authorization Required
            </span>
            <h2 id="job-confirm-title" className="text-xl font-bold text-stone-900 mt-0.5">
              Confirm & Authorize Service Job Record
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close job confirmation modal"
            className="min-h-[44px] min-w-[44px] rounded-xl border border-stone-200 flex items-center justify-center text-stone-600 hover:bg-stone-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit(onSubmit)} className="mt-4 space-y-4">
          {requiresUnlock && (
            <label className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-center gap-2.5 text-xs text-amber-950 cursor-pointer">
              <input
                type="checkbox"
                checked={unlockCompleted}
                onChange={(e) => setUnlockCompleted(e.target.checked)}
                className="w-4 h-4 rounded border-amber-400 text-emerald-900"
              />
              <Lock className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                This job is already <strong>COMPLETED</strong>. Check to explicitly unlock and
                authorize revision.
              </span>
            </label>
          )}

          {/* Customer Selector & Lifecycle Status */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="confirm-cust-select" className="block text-xs font-semibold text-stone-700 mb-1">
                Customer Record
              </label>
              <select
                id="confirm-cust-select"
                value={selectedCustomerId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedCustomerId(id);
                  const found = customers.find((c) => c.id === id);
                  if (found) {
                    setValue('customerName', found.name);
                    setValue('customerArea', found.area);
                    setValue('equipment', found.equipmentSummary);
                  }
                }}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-sm text-stone-900"
              >
                <option value={NEW_CUSTOMER_OPTION}>+ New / Walk-in Customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.area}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="confirm-status" className="block text-xs font-semibold text-stone-700 mb-1">
                Job Lifecycle Status
              </label>
              <select
                id="confirm-status"
                {...register('status')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 bg-stone-50 text-sm text-stone-900"
              >
                <option value="DRAFT">DRAFT</option>
                <option value="DIAGNOSIS">DIAGNOSIS</option>
                <option value="WORK_IN_PROGRESS">WORK_IN_PROGRESS</option>
                <option value="COMPLETED">COMPLETED</option>
                <option value="FOLLOW_UP">FOLLOW_UP</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="confirm-cust-name" className="block text-xs font-semibold text-stone-700 mb-1">
                Customer Name
              </label>
              <input
                id="confirm-cust-name"
                type="text"
                placeholder="e.g. Anil Kumar"
                {...register('customerName')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
              {errors.customerName && (
                <p className="text-xs text-red-600 mt-1">{errors.customerName.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="confirm-cust-area" className="block text-xs font-semibold text-stone-700 mb-1">
                Locality / Area
              </label>
              <input
                id="confirm-cust-area"
                type="text"
                placeholder="e.g. Edappally, Kochi"
                {...register('customerArea')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
              {errors.customerArea && (
                <p className="text-xs text-red-600 mt-1">{errors.customerArea.message}</p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="confirm-equipment" className="block text-xs font-semibold text-stone-700 mb-1">
              Equipment Serviced
            </label>
            <input
              id="confirm-equipment"
              type="text"
              placeholder="e.g. Voltas 1.5 Ton Inverter Split AC"
              {...register('equipment')}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
            />
            {errors.equipment && (
              <p className="text-xs text-red-600 mt-1">{errors.equipment.message}</p>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="confirm-complaint" className="block text-xs font-semibold text-stone-700 mb-1">
                Reported Complaint
              </label>
              <input
                id="confirm-complaint"
                type="text"
                placeholder="e.g. AC is not cooling"
                {...register('complaint')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
              {errors.complaint && (
                <p className="text-xs text-red-600 mt-1">{errors.complaint.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="confirm-diagnosis" className="block text-xs font-semibold text-stone-700 mb-1">
                Technician Diagnosis
              </label>
              <input
                id="confirm-diagnosis"
                type="text"
                placeholder="e.g. Outdoor run capacitor faulty"
                {...register('diagnosis')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
              {errors.diagnosis && (
                <p className="text-xs text-red-600 mt-1">{errors.diagnosis.message}</p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="confirm-parts-summary" className="block text-xs font-semibold text-stone-700 mb-1">
                Parts Used Summary
              </label>
              <input
                id="confirm-parts-summary"
                type="text"
                placeholder="e.g. 1x 45/5 uF Capacitor"
                {...register('partsSummary')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
            </div>
            <div>
              <label htmlFor="confirm-repair-details" className="block text-xs font-semibold text-stone-700 mb-1">
                Work Performed / Notes
              </label>
              <input
                id="confirm-repair-details"
                type="text"
                placeholder="e.g. Replaced capacitor and tested amp draw"
                {...register('repairDetails')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
            </div>
          </div>

          {/* Optional Itemized Parts Line Items */}
          <div className="p-3.5 rounded-2xl bg-stone-50 border border-stone-200/80 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-stone-700">
                Itemized Parts (Optional)
              </span>
              <button
                type="button"
                onClick={handleAddPartLine}
                className="text-xs font-semibold text-emerald-900 hover:underline flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" /> Add Part Item
              </button>
            </div>
            {partItems.map((item, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  placeholder="Part name"
                  value={item.name}
                  onChange={(e) => handleUpdatePartLine(idx, { name: e.target.value })}
                  className="col-span-6 min-h-[38px] px-2.5 py-1 rounded-lg border border-stone-200 bg-white text-xs"
                />
                <input
                  type="number"
                  min={1}
                  aria-label="Part quantity"
                  value={item.quantity}
                  onChange={(e) =>
                    handleUpdatePartLine(idx, { quantity: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="col-span-2 min-h-[38px] px-2 py-1 rounded-lg border border-stone-200 bg-white text-xs font-mono"
                />
                <input
                  type="number"
                  min={0}
                  aria-label="Part unit price"
                  value={item.unitPrice}
                  onChange={(e) =>
                    handleUpdatePartLine(idx, { unitPrice: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="col-span-3 min-h-[38px] px-2 py-1 rounded-lg border border-stone-200 bg-white text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => handleRemovePartLine(idx)}
                  aria-label="Remove part item"
                  className="col-span-1 flex items-center justify-center text-stone-500 hover:text-red-600"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>

          {/* Financial Inputs + Deterministic Total */}
          <div className="p-4 rounded-2xl bg-stone-50 border border-stone-200/80">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-stone-800">
                <Calculator className="w-4 h-4 text-emerald-800" />
                <span>Financial Breakdown (Calculated in TypeScript)</span>
              </div>
              {watchedLabour === 0 && (
                <span className="text-xs text-amber-800 font-medium flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" /> Labour charge is ₹0
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
              <div>
                <label htmlFor="confirm-parts-cost" className="block text-xs text-stone-600 mb-1">
                  Parts (₹)
                </label>
                <input
                  id="confirm-parts-cost"
                  type="number"
                  readOnly={lineItemsTotal !== null}
                  {...register('partsTotal', { valueAsNumber: true })}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white font-mono tabular-nums text-sm"
                />
              </div>
              <div>
                <label htmlFor="confirm-labour-cost" className="block text-xs text-stone-600 mb-1">
                  Labour (₹)
                </label>
                <input
                  id="confirm-labour-cost"
                  type="number"
                  {...register('labourCharge', { valueAsNumber: true })}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white font-mono tabular-nums text-sm"
                />
              </div>
              <div>
                <label htmlFor="confirm-other-cost" className="block text-xs text-stone-600 mb-1">
                  Other (₹)
                </label>
                <input
                  id="confirm-other-cost"
                  type="number"
                  {...register('otherCharges', { valueAsNumber: true })}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white font-mono tabular-nums text-sm"
                />
              </div>
              <div>
                <label htmlFor="confirm-discount" className="block text-xs text-stone-600 mb-1">
                  Discount (₹)
                </label>
                <input
                  id="confirm-discount"
                  type="number"
                  {...register('discount', { valueAsNumber: true })}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white font-mono tabular-nums text-sm"
                />
              </div>
              <div>
                <label htmlFor="confirm-warranty" className="block text-xs text-stone-600 mb-1">
                  Warranty (Days)
                </label>
                <input
                  id="confirm-warranty"
                  type="number"
                  {...register('warrantyDays', { valueAsNumber: true })}
                  className="w-full min-h-[42px] px-2.5 py-1.5 rounded-xl border border-stone-200 bg-white font-mono tabular-nums text-sm"
                />
              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-stone-200 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-stone-600">
                Warranty valid until:{' '}
                <span className="font-mono tabular-nums font-semibold text-stone-900">
                  {warrantyExpiry || 'No warranty'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-stone-600">Grand Total:</span>
                <span
                  data-testid="modal-grand-total"
                  className="font-mono tabular-nums text-xl font-bold text-emerald-950"
                >
                  ₹{calculatedTotals.grandTotal}
                </span>
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-stone-700 cursor-pointer">
            <input
              type="checkbox"
              {...register('scheduleWarrantyFollowUp')}
              className="w-4 h-4 rounded border-stone-300 text-emerald-900"
            />
            <CalendarCheck className="w-4 h-4 text-emerald-800" />
            <span>
              Automatically schedule proactive warranty follow-up reminder for this customer
            </span>
          </label>

          <div className="pt-3 border-t border-stone-100 flex items-center justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-stone-200 text-xs font-semibold text-stone-700 hover:bg-stone-50"
            >
              Keep as Draft
            </button>
            <button
              type="submit"
              disabled={isSaving || (requiresUnlock && !unlockCompleted)}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-50 flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>{isSaving ? 'Saving Record...' : 'Authorize & Save Job Record'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
