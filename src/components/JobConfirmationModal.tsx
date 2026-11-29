import React, { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@hookform/resolvers/zod';
import { CheckCircle2, ShieldAlert, Calculator, X, CalendarCheck } from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
} from '../engines/domainEngines';
import { JobStatus } from '../types/kaamnote';

const jobConfirmationSchema = z.object({
  customerName: z.string().min(1, 'Customer name is required').max(120),
  customerArea: z.string().min(1, 'Locality / area is required').max(120),
  equipment: z.string().min(1, 'Equipment is required').max(160),
  complaint: z.string().min(1, 'Customer complaint is required').max(500),
  diagnosis: z.string().min(1, 'Technical diagnosis is required').max(500),
  repairDetails: z.string().max(800),
  partsSummary: z.string().max(500),
  partsTotal: z.number().min(0),
  labourCharge: z.number().min(0),
  otherCharges: z.number().min(0),
  discount: z.number().min(0),
  warrantyDays: z.number().min(0).max(1825),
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
  const { activeCustomer, activeJobDraft, customers, saveConfirmedJob, speakProactiveMessage } =
    useKaamnote();
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    activeJobDraft?.customerId || activeCustomer?.id || 'cust_anil_edappally'
  );
  const [isSaving, setIsSaving] = useState(false);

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
      customerName: activeJobDraft?.customerName || activeCustomer?.name || 'Anil Kumar',
      customerArea: activeJobDraft?.customerArea || activeCustomer?.area || 'Edappally, Kochi',
      equipment:
        activeJobDraft?.equipment ||
        activeCustomer?.equipmentSummary ||
        'Voltas 1.5 Ton Inverter Split AC',
      complaint: activeJobDraft?.complaint || 'AC is not cooling',
      diagnosis: activeJobDraft?.diagnosis || 'The 45/5 uF outdoor capacitor is faulty',
      repairDetails:
        activeJobDraft?.repairDetails ||
        'Replaced 45/5 uF dual-run capacitor and verified compressor current draw.',
      partsSummary: activeJobDraft?.partsSummary || '1x 45/5 uF Dual Run Capacitor (₹420)',
      partsTotal: activeJobDraft?.partsTotal ?? 420,
      labourCharge: activeJobDraft?.labourCharge ?? 500,
      otherCharges: activeJobDraft?.otherCharges ?? 0,
      discount: activeJobDraft?.discount ?? 0,
      warrantyDays: activeJobDraft?.warrantyDays ?? 90,
      status: (activeJobDraft?.status as JobStatus) || 'COMPLETED',
      scheduleWarrantyFollowUp: true,
    },
  });

  useEffect(() => {
    if (isOpen) {
      const custId = activeJobDraft?.customerId || activeCustomer?.id || 'cust_anil_edappally';
      setSelectedCustomerId(custId);
      reset({
        customerName: activeJobDraft?.customerName || activeCustomer?.name || 'Anil Kumar',
        customerArea: activeJobDraft?.customerArea || activeCustomer?.area || 'Edappally, Kochi',
        equipment:
          activeJobDraft?.equipment ||
          activeCustomer?.equipmentSummary ||
          'Voltas 1.5 Ton Inverter Split AC',
        complaint: activeJobDraft?.complaint || 'AC is not cooling',
        diagnosis: activeJobDraft?.diagnosis || 'The 45/5 uF outdoor capacitor is faulty',
        repairDetails:
          activeJobDraft?.repairDetails ||
          'Replaced 45/5 uF dual-run capacitor and verified compressor current draw.',
        partsSummary:
          activeJobDraft?.partsSummary ||
          (activeJobDraft?.partsTotal
            ? `Capacitor / Parts (₹${activeJobDraft.partsTotal})`
            : '1x 45/5 uF Dual Run Capacitor (₹420)'),
        partsTotal: activeJobDraft?.partsTotal ?? 420,
        labourCharge: activeJobDraft?.labourCharge ?? 500,
        otherCharges: activeJobDraft?.otherCharges ?? 0,
        discount: activeJobDraft?.discount ?? 0,
        warrantyDays: activeJobDraft?.warrantyDays ?? 90,
        status: (activeJobDraft?.status as JobStatus) || 'COMPLETED',
        scheduleWarrantyFollowUp: true,
      });
    }
  }, [isOpen, activeJobDraft, activeCustomer, reset]);

  if (!isOpen) return null;

  const watchedParts = Number(watch('partsTotal')) || 0;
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

  const onSubmit = async (values: JobConfirmationFormValues) => {
    setIsSaving(true);
    try {
      const saved = await saveConfirmedJob(
        {
          id: activeJobDraft?.id,
          customerId: selectedCustomerId,
          customerName: values.customerName,
          customerArea: values.customerArea,
          equipment: values.equipment,
          complaint: values.complaint,
          diagnosis: values.diagnosis,
          repairDetails: values.repairDetails,
          partsSummary: values.partsSummary,
          partsTotal: values.partsTotal,
          labourCharge: values.labourCharge,
          otherCharges: values.otherCharges,
          discount: values.discount,
          warrantyDays: values.warrantyDays,
          status: values.status,
          sourceReference: 'Technician Confirmed Voice Record',
        },
        values.scheduleWarrantyFollowUp
      );
      speakProactiveMessage('Saved. I have also scheduled a suggested warranty follow-up.');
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
      <div className="w-full max-w-2xl max-h-[92vh] sm:max-h-none overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-white border border-stone-200 shadow-xl p-5 sm:p-6 sm:my-8 pb-safe">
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
          {/* Customer Selector & Locality */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="confirm-cust-select" className="block text-xs font-semibold text-stone-700 mb-1">
                Match Existing Customer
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
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} — {c.area}
                  </option>
                ))}
                <option value={`cust_new_${Date.now()}`}>+ Create New Customer Profile</option>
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
                {...register('customerArea')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
            </div>
          </div>

          <div>
            <label htmlFor="confirm-equipment" className="block text-xs font-semibold text-stone-700 mb-1">
              Equipment Serviced
            </label>
            <input
              id="confirm-equipment"
              type="text"
              {...register('equipment')}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="confirm-complaint" className="block text-xs font-semibold text-stone-700 mb-1">
                Reported Complaint
              </label>
              <input
                id="confirm-complaint"
                type="text"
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
                {...register('partsSummary')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
            </div>
            <div>
              <label htmlFor="confirm-repair-details" className="block text-xs font-semibold text-stone-700 mb-1">
                Repair Notes
              </label>
              <input
                id="confirm-repair-details"
                type="text"
                {...register('repairDetails')}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm text-stone-900"
              />
            </div>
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
                <span className="font-mono tabular-nums text-xl font-bold text-emerald-950">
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
              disabled={isSaving}
              className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-2"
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
