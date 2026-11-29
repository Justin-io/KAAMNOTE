import React, { useState } from 'react';
import {
  Search,
  Plus,
  UserPlus,
  Phone,
  MapPin,
  AlertCircle,
  ChevronRight,
  ArrowLeft,
  CheckCircle2,
  Database,
} from 'lucide-react';
import { useKaamnote } from '../context/KaamnoteContext';
import { Customer, JobStatus, ServiceJob } from '../types/kaamnote';

interface JobsAndCustomersViewProps {
  mode: 'JOBS' | 'CUSTOMERS';
  selectedJobId?: string | null;
  selectedCustomerId?: string | null;
  onSelectJob: (jobId: string | null) => void;
  onSelectCustomer: (customerId: string | null) => void;
  onStartVoiceForCustomer: (customer: Customer) => void;
  onOpenJobConfirmationForDraft: (draft: Partial<ServiceJob>) => void;
}

export const JobsAndCustomersView: React.FC<JobsAndCustomersViewProps> = ({
  mode,
  selectedJobId,
  selectedCustomerId,
  onSelectJob,
  onSelectCustomer,
  onStartVoiceForCustomer,
  onOpenJobConfirmationForDraft,
}) => {
  const { customers, jobs, followups, createCustomer, updateJob, setActiveCustomer } =
    useKaamnote();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<JobStatus | 'ALL'>('ALL');
  const [showNewCustomerForm, setShowNewCustomerForm] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustArea, setNewCustArea] = useState('');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustEquipment, setNewCustEquipment] = useState('');

  // Screen 5: Job Details View
  if (mode === 'JOBS' && selectedJobId) {
    const job = jobs.find((j) => j.id === selectedJobId);
    if (job) {
      return (
        <div className="space-y-4 sm:space-y-5">
          <button
            type="button"
            onClick={() => onSelectJob(null)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-50 flex items-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to All Service Jobs</span>
          </button>

          <section className="rounded-2xl sm:rounded-3xl bg-white border border-stone-200/90 p-4 sm:p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-4 border-b border-stone-100">
              <div className="min-w-0">
                <div className="text-xs text-stone-500 flex flex-wrap items-center gap-1.5">
                  <span>{job.sourceReference}</span>
                  <span>·</span>
                  <span>{job.verificationState}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-emerald-900">
                    <Database className="w-3 h-3" />
                    {job.syncState === 'PENDING_SYNC'
                      ? 'Saved in IndexedDB (Pending Firestore Sync)'
                      : 'IndexedDB + Firestore Synced'}
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-stone-900 mt-1 break-words">
                  {job.customerName} — {job.equipment}
                </h2>
                <p className="text-xs sm:text-sm text-stone-600 mt-0.5">{job.customerArea}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                {job.status !== 'COMPLETED' && (
                  <button
                    type="button"
                    onClick={() =>
                      updateJob(job.id, {
                        status: 'COMPLETED',
                        labourCharge: job.labourCharge === 0 ? 500 : job.labourCharge,
                      })
                    }
                    className="flex-1 sm:flex-initial min-h-[44px] px-3.5 py-2 rounded-xl border border-emerald-900/20 bg-emerald-950/5 text-emerald-950 text-xs font-semibold hover:bg-emerald-950/10 flex items-center justify-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>Mark Completed</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onOpenJobConfirmationForDraft(job)}
                  className="flex-1 sm:flex-initial min-h-[44px] px-4 py-2 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800"
                >
                  Edit / Update Job Record
                </button>
              </div>
            </div>

            <div className="mt-4 sm:mt-5 grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Customer Complaint</div>
                <p className="text-sm font-medium text-stone-900 mt-1 break-words">
                  {job.complaint}
                </p>
              </div>
              <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Technician Diagnosis</div>
                <p className="text-sm font-medium text-stone-900 mt-1 break-words">
                  {job.diagnosis}
                </p>
              </div>
              <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Repair Action & Notes</div>
                <p className="text-sm text-stone-800 mt-1 break-words">{job.repairDetails}</p>
              </div>
              <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Parts Used</div>
                <p className="text-sm text-stone-800 mt-1 break-words">{job.partsSummary}</p>
              </div>
            </div>

            <div className="mt-4 sm:mt-5 p-4 sm:p-5 rounded-2xl bg-emerald-950/5 border border-emerald-900/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
              <div className="space-y-1 text-xs text-stone-600 font-mono tabular-nums">
                <div>
                  Parts: ₹{job.partsTotal} · Labour: ₹{job.labourCharge} · Other: ₹
                  {job.otherCharges} · Discount: ₹{job.discount}
                </div>
                <div>
                  Warranty: {job.warrantyDays} days (Expires: {job.warrantyExpiresAt || 'N/A'})
                </div>
              </div>
              <div className="sm:text-right pt-2 sm:pt-0 border-t sm:border-t-0 border-emerald-900/10 flex sm:block items-center justify-between">
                <div className="text-xs text-stone-500">Confirmed Total</div>
                <div className="font-mono tabular-nums text-xl sm:text-2xl font-bold text-emerald-950">
                  ₹{job.grandTotal}
                </div>
              </div>
            </div>
          </section>
        </div>
      );
    }
  }

  // Screen 7: Customer Profile & Service History View
  if (mode === 'CUSTOMERS' && selectedCustomerId) {
    const customer = customers.find((c) => c.id === selectedCustomerId);
    if (customer) {
      const customerJobs = jobs.filter((j) => j.customerId === customer.id);
      const customerFollowups = followups.filter((f) => f.customerId === customer.id);

      return (
        <div className="space-y-4 sm:space-y-5">
          <button
            type="button"
            onClick={() => onSelectCustomer(null)}
            className="min-h-[44px] px-3.5 py-2 rounded-xl border border-stone-200 bg-white text-xs font-semibold text-stone-700 hover:bg-stone-50 flex items-center gap-2"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Customer Directory</span>
          </button>

          <section className="rounded-2xl sm:rounded-3xl bg-white border border-stone-200/90 p-4 sm:p-6 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 pb-5 border-b border-stone-100">
              <div className="min-w-0">
                <div className="text-xs text-emerald-900 font-semibold">
                  Verified Customer Profile · {customer.area}
                </div>
                <h2 className="text-xl sm:text-2xl font-bold text-stone-900 mt-1 break-words">
                  {customer.name}
                </h2>
                <div className="text-xs sm:text-sm text-stone-600 mt-1.5 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-1.5 sm:gap-3">
                  <span className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 shrink-0" /> {customer.phone}
                  </span>
                  <span className="hidden sm:inline">·</span>
                  <span className="flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 shrink-0" /> {customer.address}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartVoiceForCustomer(customer)}
                className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 shrink-0"
              >
                Start Voice Job for {customer.name}
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
              <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Installed Equipment Summary</div>
                <div className="text-sm font-semibold text-stone-900 mt-1 break-words">
                  {customer.equipmentSummary}
                </div>
              </div>
              <div className="p-3.5 sm:p-4 rounded-2xl bg-stone-50 border border-stone-200/60">
                <div className="text-xs text-stone-500">Technician Field Notes</div>
                <div className="text-sm text-stone-800 mt-1 break-words">
                  {customer.notes || 'No notes'}
                </div>
              </div>
            </div>

            {/* Service History Timeline */}
            <div className="mt-6">
              <h3 className="text-base font-bold text-stone-900">
                Verified Service & Equipment History ({customerJobs.length})
              </h3>
              <div className="mt-3 space-y-3">
                {customerJobs.map((j) => (
                  <div
                    key={j.id}
                    className="p-4 rounded-2xl border border-stone-200/80 hover:border-emerald-800/40 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-xs text-stone-500">
                        {j.equipment} · {j.status} · Warranty: {j.warrantyDays}d (until{' '}
                        {j.warrantyExpiresAt || 'N/A'})
                      </div>
                      <div className="text-sm font-semibold text-stone-900 mt-0.5 break-words">
                        {j.diagnosis}
                      </div>
                      <div className="text-xs text-stone-600 mt-0.5 break-words">
                        {j.repairDetails}
                      </div>
                      <div className="text-xs text-stone-500 mt-1 font-mono tabular-nums">
                        Parts: {j.partsSummary} · Labour: ₹{j.labourCharge}
                      </div>
                    </div>
                    <div className="flex sm:flex-col items-center sm:items-end justify-between pt-2 sm:pt-0 border-t sm:border-t-0 border-stone-100">
                      <div className="font-mono tabular-nums text-lg font-bold text-stone-900">
                        ₹{j.grandTotal}
                      </div>
                      <button
                        type="button"
                        onClick={() => onSelectJob(j.id)}
                        className="mt-0 sm:mt-1 text-xs font-semibold text-emerald-900 hover:underline"
                      >
                        View Record
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {customerFollowups.length > 0 && (
              <div className="mt-6 pt-5 border-t border-stone-100">
                <h3 className="text-sm font-bold text-stone-900">
                  Scheduled Warranty & Maintenance Follow-Ups
                </h3>
                <div className="mt-2.5 space-y-2">
                  {customerFollowups.map((fu) => (
                    <div
                      key={fu.id}
                      className="p-3 rounded-xl bg-stone-50 border border-stone-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-xs"
                    >
                      <div>
                        <span className="font-semibold text-stone-900">{fu.reason}</span>
                        <span className="text-stone-500"> · {fu.equipment}</span>
                      </div>
                      <span className="font-mono tabular-nums font-semibold text-emerald-950">
                        Due: {fu.dueDate} ({fu.status})
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      );
    }
  }

  // Screen 4: Job List
  if (mode === 'JOBS') {
    const filteredJobs = jobs.filter((j) => {
      const matchesStatus = statusFilter === 'ALL' || j.status === statusFilter;
      const q = searchQuery.toLowerCase();
      const matchesQuery =
        !q ||
        j.customerName.toLowerCase().includes(q) ||
        j.customerArea.toLowerCase().includes(q) ||
        j.equipment.toLowerCase().includes(q) ||
        j.diagnosis.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });

    return (
      <div className="space-y-4 sm:space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
          <div>
            <h2 className="text-xl font-bold text-stone-900">Service Job Records</h2>
            <p className="text-xs text-stone-600 mt-0.5">
              Saved locally to Dexie IndexedDB first, then synced transactionally to Cloud Firestore.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              onOpenJobConfirmationForDraft({
                id: `job_${Date.now()}`,
                status: 'DIAGNOSIS',
                partsTotal: 0,
                labourCharge: 500,
                warrantyDays: 90,
              })
            }
            className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Manual / Voice Job</span>
          </button>
        </div>

        {/* Search & Interactive Status Filter Bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-3.5" />
            <input
              type="text"
              aria-label="Search service jobs"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search customer, locality, equipment, or diagnosis..."
              className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-stone-200 bg-white text-sm text-stone-900"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-stone-200/70 rounded-xl overflow-x-auto max-w-full">
            {(['ALL', 'WORK_IN_PROGRESS', 'DIAGNOSIS', 'COMPLETED'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`min-h-[36px] px-2.5 sm:px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === st
                    ? 'bg-white text-stone-900 shadow-sm'
                    : 'text-stone-600 hover:text-stone-900'
                }`}
              >
                {st === 'ALL' ? 'All Jobs' : st.replace(/_/g, ' ')}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-3">
          {filteredJobs.map((job) => (
            <button
              key={job.id}
              type="button"
              onClick={() => onSelectJob(job.id)}
              className="w-full text-left p-4 sm:p-5 rounded-2xl bg-white border border-stone-200/90 hover:border-emerald-800/50 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4"
            >
              <div className="space-y-1 min-w-0 flex-1">
                <div className="text-xs text-stone-500 flex flex-wrap items-center gap-1.5">
                  <span className="font-semibold text-emerald-900">{job.status}</span>
                  <span>·</span>
                  <span>{job.customerArea}</span>
                  <span>·</span>
                  <span>{job.syncState}</span>
                  {job.labourCharge === 0 && (
                    <>
                      <span>·</span>
                      <span className="text-amber-700 font-semibold inline-flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5" /> Missing Labour Charge
                      </span>
                    </>
                  )}
                </div>
                <div className="text-sm sm:text-base font-bold text-stone-900 break-words">
                  {job.customerName} — {job.equipment}
                </div>
                <div className="text-xs sm:text-sm text-stone-700 break-words">
                  {job.diagnosis || job.complaint}
                </div>
                <div className="text-xs text-stone-500 font-mono tabular-nums">
                  Parts: ₹{job.partsTotal} · Labour: ₹{job.labourCharge} · Warranty:{' '}
                  {job.warrantyDays} days
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-3 pt-2 sm:pt-0 border-t sm:border-t-0 border-stone-100 w-full sm:w-auto">
                <div className="sm:text-right flex sm:block items-baseline gap-2">
                  <div className="text-xs text-stone-500">Total</div>
                  <div className="font-mono tabular-nums text-lg sm:text-xl font-bold text-stone-900">
                    ₹{job.grandTotal}
                  </div>
                </div>
                <ChevronRight className="w-5 h-5 text-stone-400 shrink-0" />
              </div>
            </button>
          ))}
        </div>
      </div>
    );
  }

  // Screen 6: Customer List
  const filteredCustomers = customers.filter((c) => {
    const q = searchQuery.toLowerCase();
    return (
      !q ||
      c.name.toLowerCase().includes(q) ||
      c.area.toLowerCase().includes(q) ||
      c.equipmentSummary.toLowerCase().includes(q)
    );
  });

  const handleCreateCustomerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) return;
    const created = await createCustomer({
      name: newCustName,
      phone: newCustPhone || '+91 98470 00000',
      area: newCustArea || 'Kochi, Kerala',
      address: newCustAddress || newCustArea || 'Kochi',
      equipmentSummary: newCustEquipment || '1.5 Ton Split AC',
      notes: 'Added by technician',
    });
    setNewCustName('');
    setNewCustPhone('');
    setNewCustArea('');
    setNewCustAddress('');
    setNewCustEquipment('');
    setShowNewCustomerForm(false);
    setActiveCustomer(created);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <h2 className="text-xl font-bold text-stone-900">Customer Directory & Equipment History</h2>
          <p className="text-xs text-stone-600 mt-0.5">
            Includes disambiguated profiles for customers with identical names (e.g., Anil Kumar in
            Edappally vs Anil Menon in Kakkanad).
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowNewCustomerForm(!showNewCustomerForm)}
          className="w-full sm:w-auto min-h-[44px] px-4 py-2.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add Customer</span>
        </button>
      </div>

      {showNewCustomerForm && (
        <form
          onSubmit={handleCreateCustomerSubmit}
          className="p-4 sm:p-5 rounded-2xl bg-white border border-stone-200 space-y-3"
        >
          <h3 className="text-sm font-bold text-stone-900">New Customer Profile</h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="Customer Name (e.g. Suresh Babu)"
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm"
            />
            <input
              type="text"
              placeholder="Phone (+91 9847...)"
              value={newCustPhone}
              onChange={(e) => setNewCustPhone(e.target.value)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm"
            />
            <input
              type="text"
              placeholder="Locality (e.g. Tripunithura, Kochi)"
              value={newCustArea}
              onChange={(e) => setNewCustArea(e.target.value)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              type="text"
              placeholder="Address"
              value={newCustAddress}
              onChange={(e) => setNewCustAddress(e.target.value)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm"
            />
            <input
              type="text"
              placeholder="Installed Equipment (e.g. BlueStar 1.5T Inverter AC)"
              value={newCustEquipment}
              onChange={(e) => setNewCustEquipment(e.target.value)}
              className="min-h-[44px] px-3 py-2 rounded-xl border border-stone-200 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewCustomerForm(false)}
              className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-stone-200 text-xs font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[40px] px-4 py-1.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold"
            >
              Save Customer
            </button>
          </div>
        </form>
      )}

      <div className="relative">
        <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-3.5" />
        <input
          type="text"
          aria-label="Search customers"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search customer by name (Anil), locality (Edappally), or AC brand..."
          className="w-full min-h-[44px] pl-10 pr-4 py-2 rounded-xl border border-stone-200 bg-white text-sm text-stone-900"
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {filteredCustomers.map((c) => (
          <div
            key={c.id}
            className="p-4 sm:p-5 rounded-2xl bg-white border border-stone-200/90 hover:border-emerald-800/50 transition-colors flex flex-col justify-between gap-4"
          >
            <div>
              <div className="flex items-center justify-between gap-2 text-xs text-stone-500">
                <span className="truncate">{c.area}</span>
                <span className="font-mono tabular-nums shrink-0">
                  Last visit: {c.lastVisitDate}
                </span>
              </div>
              <h3 className="text-lg font-bold text-stone-900 mt-1 break-words">{c.name}</h3>
              <p className="text-xs text-stone-600 mt-0.5 break-words">{c.address}</p>
              <div className="mt-3 p-3 rounded-xl bg-stone-50 border border-stone-200/60 text-xs">
                <div className="text-stone-500">Equipment on Record</div>
                <div className="font-semibold text-stone-900 mt-0.5 break-words">
                  {c.equipmentSummary}
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-2.5 border-t border-stone-100">
              <span className="text-xs text-stone-500 font-mono tabular-nums">
                {c.totalJobs} completed service visit(s)
              </span>
              <div className="grid grid-cols-2 sm:flex items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => onSelectCustomer(c.id)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl border border-stone-200 text-xs font-semibold text-stone-800 hover:bg-stone-50 text-center"
                >
                  View History
                </button>
                <button
                  type="button"
                  onClick={() => onStartVoiceForCustomer(c)}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-xl bg-emerald-900 text-white text-xs font-semibold hover:bg-emerald-800 text-center"
                >
                  Start Job
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
