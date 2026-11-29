import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  auth,
  getAuthTokenHeader,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
} from '../lib/firebase';
import {
  enqueueOfflineSyncMutation,
  loadActiveJobDraftFromIndexedDB,
  localDb,
  persistJobBundleToIndexedDBFirst,
  resetLocalDatabaseForOwner,
  saveActiveJobDraftToIndexedDB,
  updateJobInIndexedDBFirst,
} from '../lib/offlineDb';
import { getKeralaSeedData } from '../lib/seedData';
import {
  ActivityLog,
  AtomicJobSavePayload,
  bootstrapUserWorkspaceTransaction,
  createCustomerTransaction,
  createJobTransaction,
  Customer,
  CustomerUpdatePatch,
  deleteCustomerTransaction,
  deleteJobTransaction,
  FollowUp,
  MemoryItem,
  MemoryItemUpdatePatch,
  Recommendation,
  resolveRecommendationAtomicTransaction,
  saveConfirmedJobAtomicTransaction,
  ServiceJob,
  ServiceJobUpdatePatch,
  subscribeToUserWorkspace,
  updateCustomerTransaction,
  updateFollowUpTransaction,
  updateJobTransaction,
  updateMemoryItemTransaction,
  updateRecommendationTransaction,
  updateUserProfileTransaction,
  UserProfile,
} from '../services/database';
import {
  DEFAULT_OFFLINE_SYSTEM_STATUS,
  fetchSystemStatus,
} from '../services/kaamnoteService';
import {
  calculateJobGrandTotal,
  calculateRecommendedFollowUpDate,
  calculateWarrantyExpiry,
  evaluateProactiveRules,
} from '../engines/domainEngines';
import { normalizeCustomerName } from '../lib/validation';
import { useOnlineStatus } from '../hooks/usePWA';
import { OperatingMode, SystemStatusInfo } from '../types/kaamnote';

interface KaamnoteContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  authError: string | null;
  operatingMode: OperatingMode;
  systemStatus: SystemStatusInfo;
  modeNotice: string;
  requestModeSwitch: (nextMode: OperatingMode) => { ok: boolean; message: string };
  refreshSystemStatus: () => Promise<SystemStatusInfo>;
  isDemoMode: boolean;
  isHydrating: boolean;
  effectiveUid: string;
  isOnline: boolean;
  pendingSyncCount: number;
  isSyncing: boolean;
  profile: UserProfile;
  customers: Customer[];
  jobs: ServiceJob[];
  followups: FollowUp[];
  recommendations: Recommendation[];
  memories: MemoryItem[];
  activity: ActivityLog[];
  activeCustomer: Customer | null;
  candidateCustomers: Customer[];
  activeJobDraft: Partial<ServiceJob> | null;
  setActiveCustomer: (cust: Customer | null) => void;
  setCandidateCustomers: (list: Customer[]) => void;
  setActiveJobDraft: React.Dispatch<React.SetStateAction<Partial<ServiceJob> | null>>;
  loginWithGoogle: () => Promise<void>;
  logout: () => Promise<void>;
  updateUserProfile: (patch: Partial<UserProfile>) => Promise<void>;
  saveConfirmedJob: (
    jobDraft: Partial<ServiceJob>,
    createWarrantyFollowUp?: boolean
  ) => Promise<ServiceJob>;
  updateJob: (
    jobId: string,
    patch: ServiceJobUpdatePatch & { explicitUnlockCompleted?: boolean }
  ) => Promise<void>;
  deleteJob: (jobId: string) => Promise<void>;
  createCustomer: (
    cust: Omit<
      Customer,
      'id' | 'ownerId' | 'totalJobs' | 'lastVisitDate' | 'verificationState' | 'syncState'
    >
  ) => Promise<Customer>;
  updateCustomer: (customerId: string, patch: CustomerUpdatePatch) => Promise<void>;
  deleteCustomer: (customerId: string) => Promise<void>;
  resolveRecommendation: (rec: Recommendation) => Promise<void>;
  dismissRecommendation: (recId: string) => Promise<void>;
  snoozeRecommendation: (recId: string, days?: number) => Promise<void>;
  completeFollowUp: (followupId: string) => Promise<void>;
  snoozeFollowUp: (followupId: string, days?: number) => Promise<void>;
  updateMemoryItem: (memoryId: string, patch: MemoryItemUpdatePatch) => Promise<void>;
  syncOfflineQueueNow: () => Promise<void>;
  resetDemoData: () => Promise<void>;
  speakProactiveMessage: (text: string) => void;
  lastSpokenAlert: string | null;
}

const KaamnoteContext = createContext<KaamnoteContextValue | null>(null);

export const KaamnoteProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isOnline = useOnlineStatus();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [operatingMode, setOperatingMode] = useState<OperatingMode>('DEMO');
  const [systemStatus, setSystemStatus] = useState<SystemStatusInfo>(DEFAULT_OFFLINE_SYSTEM_STATUS);
  const [modeNotice, setModeNotice] = useState<string>(
    DEFAULT_OFFLINE_SYSTEM_STATUS.diagnosticMessage
  );
  const [isHydrating, setIsHydrating] = useState(true);

  const effectiveUid = firebaseUser?.uid || 'demo_technician_kerala';
  const isDemoMode = operatingMode === 'DEMO';

  const seed = getKeralaSeedData(effectiveUid);
  const [profile, setProfile] = useState<UserProfile>(seed.profile);
  const [customers, setCustomers] = useState<Customer[]>(seed.customers);
  const [jobs, setJobs] = useState<ServiceJob[]>(seed.jobs);
  const [followups, setFollowups] = useState<FollowUp[]>(seed.followups);
  const [recommendations, setRecommendations] = useState<Recommendation[]>(seed.recommendations);
  const [memories, setMemories] = useState<MemoryItem[]>(seed.memories);
  const [activity, setActivity] = useState<ActivityLog[]>(seed.activity);

  const [activeCustomer, setActiveCustomerState] = useState<Customer | null>(null);
  const [candidateCustomers, setCandidateCustomers] = useState<Customer[]>([]);
  const [activeJobDraft, setActiveJobDraft] = useState<Partial<ServiceJob> | null>(null);
  const [pendingSyncCount, setPendingSyncCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSpokenAlert, setLastSpokenAlert] = useState<string | null>(null);

  const hydratedRef = useRef(false);
  const recommendationsRef = useRef(recommendations);
  recommendationsRef.current = recommendations;

  const refreshSystemStatus = useCallback(async (): Promise<SystemStatusInfo> => {
    const status = await fetchSystemStatus();
    setSystemStatus(status);
    setModeNotice(status.diagnosticMessage);
    if (!status.liveAiConfigured && operatingMode === 'LIVE_AI') {
      setOperatingMode('DEMO');
    }
    return status;
  }, [operatingMode]);

  const requestModeSwitch = useCallback(
    (nextMode: OperatingMode): { ok: boolean; message: string } => {
      if (nextMode === 'DEMO') {
        setOperatingMode('DEMO');
        const msg = systemStatus.liveAiConfigured
          ? 'Switched to Demo Mode (deterministic local simulation).'
          : systemStatus.diagnosticMessage;
        setModeNotice(msg);
        return { ok: true, message: msg };
      }

      if (!systemStatus.liveAiConfigured) {
        const msg = 'Live AI credentials not configured — running in Demo Mode';
        setOperatingMode('DEMO');
        setModeNotice(msg);
        return { ok: false, message: msg };
      }

      setOperatingMode('LIVE_AI');
      const msg = `Live AI Mode active (${systemStatus.geminiLiveModel}).`;
      setModeNotice(msg);
      return { ok: true, message: msg };
    },
    [systemStatus]
  );

  const speakProactiveMessage = useCallback(
    (text: string) => {
      setLastSpokenAlert(text);
      if (profile.quietMode) return;
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.cancel();
          const utterance = new SpeechSynthesisUtterance(text);
          utterance.lang = 'en-IN';
          utterance.rate = 1.02;
          window.speechSynthesis.speak(utterance);
        } catch {
          // Speech synthesis optional
        }
      }
    },
    [profile.quietMode]
  );

  // Check server operating mode status & Firebase Auth listener on boot
  useEffect(() => {
    refreshSystemStatus();
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, [refreshSystemStatus]);

  // Load or seed Dexie IndexedDB for offline resilience & draft persistence across reloads
  useEffect(() => {
    let active = true;
    async function hydrateLocalDb() {
      setIsHydrating(true);
      try {
        const localJobs = await localDb.jobs.where('ownerId').equals(effectiveUid).toArray();
        const localCustomers = await localDb.customers
          .where('ownerId')
          .equals(effectiveUid)
          .toArray();
        const queueCount = await localDb.syncQueue.count();
        if (!active) return;
        setPendingSyncCount(queueCount);

        if (localCustomers.length === 0 && localJobs.length === 0) {
          const initialSeed = getKeralaSeedData(effectiveUid);
          await localDb.customers.bulkPut(initialSeed.customers);
          await localDb.jobs.bulkPut(initialSeed.jobs);
          await localDb.followups.bulkPut(initialSeed.followups);
          await localDb.recommendations.bulkPut(initialSeed.recommendations);
          await localDb.memories.bulkPut(initialSeed.memories);
          await localDb.activity.bulkPut(initialSeed.activity);
          if (!active) return;
          setCustomers(initialSeed.customers);
          setJobs(initialSeed.jobs);
          setFollowups(initialSeed.followups);
          setRecommendations(initialSeed.recommendations);
          setMemories(initialSeed.memories);
          setActivity(initialSeed.activity);
        } else {
          setCustomers(localCustomers);
          setJobs(localJobs);
          const localFu = await localDb.followups.where('ownerId').equals(effectiveUid).toArray();
          if (localFu.length > 0) setFollowups(localFu);
          const localRecs = await localDb.recommendations
            .where('ownerId')
            .equals(effectiveUid)
            .toArray();
          if (localRecs.length > 0) setRecommendations(localRecs);
          const localMems = await localDb.memories.where('ownerId').equals(effectiveUid).toArray();
          if (localMems.length > 0) setMemories(localMems);
          const localAct = await localDb.activity.where('ownerId').equals(effectiveUid).toArray();
          if (localAct.length > 0) setActivity(localAct);
        }

        const dexieDraft = await loadActiveJobDraftFromIndexedDB(effectiveUid);
        if (!active) return;
        if (dexieDraft) {
          setActiveJobDraft(dexieDraft);
        } else {
          const savedDraftRaw = localStorage.getItem(`kaamnote_active_draft_${effectiveUid}`);
          if (savedDraftRaw) {
            try {
              const parsedDraft = JSON.parse(savedDraftRaw);
              if (parsedDraft && typeof parsedDraft === 'object') {
                setActiveJobDraft(parsedDraft);
              }
            } catch {
              // Ignore malformed draft
            }
          }
        }
      } catch (e) {
        console.error('IndexedDB hydration error:', e);
      } finally {
        if (active) {
          hydratedRef.current = true;
          setIsHydrating(false);
        }
      }
    }
    hydrateLocalDb();
    return () => {
      active = false;
    };
  }, [effectiveUid]);

  // Persist activeJobDraft automatically to Dexie IndexedDB & localStorage
  useEffect(() => {
    if (!hydratedRef.current) return;
    saveActiveJobDraftToIndexedDB(effectiveUid, activeJobDraft).catch(() => {});
    if (activeJobDraft) {
      localStorage.setItem(`kaamnote_active_draft_${effectiveUid}`, JSON.stringify(activeJobDraft));
    } else {
      localStorage.removeItem(`kaamnote_active_draft_${effectiveUid}`);
    }
  }, [activeJobDraft, effectiveUid]);

  // Event-driven deterministic proactive check whenever workspace jobs/followups/queue change
  useEffect(() => {
    if (!hydratedRef.current || isHydrating) return;
    const generated = evaluateProactiveRules({
      ownerId: effectiveUid,
      allJobs: jobs,
      followUps: followups,
      existingRecommendations: recommendationsRef.current,
      unsyncedDraftCount: pendingSyncCount,
    });
    if (generated.length > 0) {
      setRecommendations((prev) => [...generated, ...prev]);
      localDb.recommendations.bulkPut(generated).catch(() => {});
    }
  }, [jobs, followups, pendingSyncCount, effectiveUid, isHydrating]);

  // Attach real Firestore listeners only when authenticated with Firebase
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
    testFirestoreConnection();
    const uid = firebaseUser.uid;

    const unsub = subscribeToUserWorkspace(uid, {
      onProfile: async (remoteProfile) => {
        if (remoteProfile) {
          setProfile(remoteProfile);
        } else {
          const initial = getKeralaSeedData(uid);
          await bootstrapUserWorkspaceTransaction(uid, {
            ...initial,
            profile: {
              ...initial.profile,
              email: firebaseUser.email || initial.profile.email,
              displayName: firebaseUser.displayName || initial.profile.displayName,
            },
          });
        }
      },
      onCustomers: async (list) => {
        if (list.length > 0) {
          const pendingLocal = await localDb.customers
            .where('syncState')
            .equals('PENDING_SYNC')
            .toArray();
          const pendingMap = new Map(pendingLocal.map((c) => [c.id, c]));
          const merged = list.map((remote) => pendingMap.get(remote.id) || remote);
          for (const p of pendingLocal) {
            if (!merged.some((m) => m.id === p.id)) merged.unshift(p);
          }
          setCustomers(merged);
          await localDb.customers.bulkPut(merged).catch(() => {});
        }
      },
      onJobs: async (list) => {
        if (list.length > 0) {
          const pendingLocal = await localDb.jobs
            .where('syncState')
            .equals('PENDING_SYNC')
            .toArray();
          const pendingMap = new Map(pendingLocal.map((j) => [j.id, j]));
          const merged = list.map((remote) => pendingMap.get(remote.id) || remote);
          for (const p of pendingLocal) {
            if (!merged.some((m) => m.id === p.id)) merged.unshift(p);
          }
          setJobs(merged);
          await localDb.jobs.bulkPut(merged).catch(() => {});
        }
      },
      onFollowUps: (list) => {
        if (list.length > 0) {
          setFollowups(list);
          localDb.followups.bulkPut(list).catch(() => {});
        }
      },
      onRecommendations: (list) => {
        if (list.length > 0) {
          setRecommendations(list);
          localDb.recommendations.bulkPut(list).catch(() => {});
        }
      },
      onMemories: (list) => {
        if (list.length > 0) {
          setMemories(list);
          localDb.memories.bulkPut(list).catch(() => {});
        }
      },
      onActivity: (list) => {
        if (list.length > 0) {
          setActivity(list);
          localDb.activity.bulkPut(list).catch(() => {});
        }
      },
    });

    return () => unsub();
  }, [authReady, firebaseUser]);

  const setActiveCustomer = useCallback(
    (cust: Customer | null) => {
      setActiveCustomerState(cust);
      if (cust) {
        const custJobs = jobs.filter((j) => j.customerId === cust.id);
        const custFollowUps = followups.filter((f) => f.customerId === cust.id);
        const newRecs = evaluateProactiveRules({
          ownerId: effectiveUid,
          customer: cust,
          customerHistoryJobs: custJobs,
          followUps: custFollowUps,
          existingRecommendations: recommendations,
        });
        if (newRecs.length > 0) {
          setRecommendations((prev) => [...newRecs, ...prev]);
          localDb.recommendations.bulkPut(newRecs).catch(() => {});
        }
        if (custJobs.length > 0) {
          const latest = custJobs[0];
          speakProactiveMessage(
            `${cust.name} previously had ${latest.diagnosis}. Would you like to review that record?`
          );
        }
      }
    },
    [jobs, followups, effectiveUid, recommendations, speakProactiveMessage]
  );

  const loginWithGoogle = async () => {
    setAuthError(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Google Sign-In unavailable in this environment. Continuing safely in Demo Mode.';
      setAuthError(msg);
    }
  };

  const logout = async () => {
    setAuthError(null);
    await signOutUser();
  };

  const updateUserProfile = async (patch: Partial<UserProfile>) => {
    const updated: UserProfile = { ...profile, ...patch };
    setProfile(updated);
    if (firebaseUser && isOnline) {
      await updateUserProfileTransaction(firebaseUser.uid, patch);
    }
  };

  const createCustomer = async (
    custInput: Omit<
      Customer,
      'id' | 'ownerId' | 'totalJobs' | 'lastVisitDate' | 'verificationState' | 'syncState'
    >
  ): Promise<Customer> => {
    const nowIso = new Date().toISOString();
    const id = `cust_${Date.now()}`;
    const newCust: Customer = {
      id,
      ownerId: effectiveUid,
      name: custInput.name.trim().slice(0, 120),
      normalizedName: normalizeCustomerName(custInput.name),
      phone: custInput.phone.trim().slice(0, 40),
      area: custInput.area.trim().slice(0, 120),
      address: custInput.address.trim().slice(0, 300),
      equipmentSummary: custInput.equipmentSummary.trim().slice(0, 300),
      notes: custInput.notes.trim().slice(0, 600),
      totalJobs: 0,
      lastVisitDate: nowIso.split('T')[0],
      verificationState: 'CONFIRMED',
      syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    await localDb.customers.put(newCust);
    setCustomers((prev) => [newCust, ...prev]);

    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch('/api/customers', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(newCust),
        });
      } catch {
        // Optional server cache
      }

      if (firebaseUser) {
        try {
          await createCustomerTransaction(firebaseUser.uid, newCust);
        } catch {
          const pendingCust: Customer = { ...newCust, syncState: 'PENDING_SYNC' };
          await localDb.customers.put(pendingCust);
          setCustomers((prev) => prev.map((c) => (c.id === id ? pendingCust : c)));
          const count = await enqueueOfflineSyncMutation({
            ownerId: effectiveUid,
            collection: 'customers',
            recordId: id,
            operation: 'CREATE',
            payload: pendingCust,
          });
          setPendingSyncCount(count);
        }
      }
    } else {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'customers',
        recordId: id,
        operation: 'CREATE',
        payload: newCust,
      });
      setPendingSyncCount(count);
    }

    return newCust;
  };

  const updateCustomer = async (customerId: string, patch: CustomerUpdatePatch) => {
    const existing = await localDb.customers.get(customerId);
    const updatedAt = new Date().toISOString();
    const normalizedPatch: CustomerUpdatePatch & { normalizedName?: string; updatedAt: string } = {
      ...patch,
      ...(patch.name ? { normalizedName: normalizeCustomerName(patch.name) } : {}),
      updatedAt,
    };
    const updatedCust: Customer | null = existing
      ? {
          ...existing,
          ...normalizedPatch,
          syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
        }
      : null;

    if (updatedCust) {
      await localDb.customers.put(updatedCust);
    }
    setCustomers((prev) =>
      prev.map((c) =>
        c.id === customerId
          ? { ...c, ...normalizedPatch, syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC' }
          : c
      )
    );

    if (isOnline && firebaseUser) {
      try {
        await updateCustomerTransaction(firebaseUser.uid, customerId, patch);
      } catch {
        if (updatedCust) {
          const pending = { ...updatedCust, syncState: 'PENDING_SYNC' as const };
          await localDb.customers.put(pending);
          const count = await enqueueOfflineSyncMutation({
            ownerId: effectiveUid,
            collection: 'customers',
            recordId: customerId,
            operation: 'UPDATE',
            payload: pending,
          });
          setPendingSyncCount(count);
        }
      }
    } else if (!isOnline && updatedCust) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'customers',
        recordId: customerId,
        operation: 'UPDATE',
        payload: updatedCust,
      });
      setPendingSyncCount(count);
    }
  };

  const deleteCustomer = async (customerId: string) => {
    await localDb.customers.delete(customerId);
    setCustomers((prev) => prev.filter((c) => c.id !== customerId));
    if (firebaseUser && isOnline) {
      await deleteCustomerTransaction(firebaseUser.uid, customerId);
    }
  };

  const saveConfirmedJob = async (
    jobDraft: Partial<ServiceJob>,
    createWarrantyFollowUp = true
  ): Promise<ServiceJob> => {
    const nowIso = new Date().toISOString();
    const todayDate = nowIso.split('T')[0];
    const id = (jobDraft.id || `job_${Date.now()}`).replace(/[^a-zA-Z0-9_-]/g, '_');

    const computedPartsTotal =
      jobDraft.parts && jobDraft.parts.length > 0
        ? jobDraft.parts.reduce((acc, p) => acc + p.quantity * p.unitPrice, 0)
        : Number(jobDraft.partsTotal) || 0;

    const totals = calculateJobGrandTotal({
      partsTotal: computedPartsTotal,
      labourCharge: Number(jobDraft.labourCharge) || 0,
      otherCharges: Number(jobDraft.otherCharges) || 0,
      discount: Number(jobDraft.discount) || 0,
    });

    const warrantyDays = Math.max(0, Number(jobDraft.warrantyDays) || 0);
    const warrantyExpiresAt = calculateWarrantyExpiry(nowIso, warrantyDays);

    let resolvedCustomer = customers.find((c) => c.id === jobDraft.customerId) || null;
    let resolvedCustomerId = jobDraft.customerId || activeCustomer?.id || '';

    // Create a genuine Customer record if the user chose "+ Create New Customer"
    if (!resolvedCustomer && (jobDraft.customerName || '').trim().length > 0) {
      const matchedByName = customers.find(
        (c) =>
          normalizeCustomerName(c.name) === normalizeCustomerName(jobDraft.customerName || '') &&
          c.area.toLowerCase().includes((jobDraft.customerArea || '').toLowerCase())
      );
      if (matchedByName) {
        resolvedCustomer = matchedByName;
        resolvedCustomerId = matchedByName.id;
      } else {
        const createdCust = await createCustomer({
          name: jobDraft.customerName || 'Walk-in Customer',
          phone: '',
          area: jobDraft.customerArea || 'Kochi, Kerala',
          address: jobDraft.customerArea || 'Kochi, Kerala',
          equipmentSummary: jobDraft.equipment || 'Appliance',
          notes: 'Created during service job confirmation',
        });
        resolvedCustomer = createdCust;
        resolvedCustomerId = createdCust.id;
      }
    }

    const status = jobDraft.status || 'COMPLETED';
    const confirmedJob: ServiceJob = {
      id,
      ownerId: effectiveUid,
      customerId: resolvedCustomerId || `cust_${Date.now()}`,
      customerName: (
        jobDraft.customerName ||
        resolvedCustomer?.name ||
        activeCustomer?.name ||
        'Walk-in Customer'
      ).slice(0, 120),
      customerArea: (
        jobDraft.customerArea ||
        resolvedCustomer?.area ||
        activeCustomer?.area ||
        'Kochi, Kerala'
      ).slice(0, 120),
      equipment: (
        jobDraft.equipment ||
        resolvedCustomer?.equipmentSummary ||
        activeCustomer?.equipmentSummary ||
        'Service Equipment'
      ).slice(0, 160),
      complaint: (jobDraft.complaint || '').slice(0, 500),
      diagnosis: (jobDraft.diagnosis || '').slice(0, 500),
      repairDetails: (jobDraft.repairDetails || jobDraft.diagnosis || '').slice(0, 800),
      parts: jobDraft.parts,
      partsSummary: (
        jobDraft.partsSummary ||
        (totals.partsTotal > 0 ? `Parts (₹${totals.partsTotal})` : 'No parts replaced')
      ).slice(0, 500),
      ...totals,
      warrantyDays,
      warrantyExpiresAt,
      status,
      verificationState: 'CONFIRMED',
      confirmationStatus: 'CONFIRMED',
      sourceTranscript: jobDraft.sourceTranscript,
      sourceLanguage: jobDraft.sourceLanguage,
      extractionConfidence: jobDraft.extractionConfidence ?? null,
      sourceReference: (
        jobDraft.sourceReference ||
        (operatingMode === 'LIVE_AI'
          ? 'Live AI Assisted + Technician Confirmed'
          : 'Demo Voice / Manual + Technician Confirmed')
      ).slice(0, 200),
      syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
      createdAt: jobDraft.createdAt || nowIso,
      updatedAt: nowIso,
      completedAt: status === 'COMPLETED' ? nowIso : jobDraft.completedAt,
    };

    const newMemory: MemoryItem = {
      id: `mem_${confirmedJob.id}`,
      ownerId: effectiveUid,
      category: 'EPISODIC',
      customerId: confirmedJob.customerId,
      jobId: confirmedJob.id,
      title: `${confirmedJob.customerName} — ${(confirmedJob.diagnosis || confirmedJob.complaint).slice(0, 60)}`,
      content: `${confirmedJob.equipment}: ${confirmedJob.diagnosis || confirmedJob.complaint}. ${confirmedJob.repairDetails}. Parts ₹${confirmedJob.partsTotal}, Labour ₹${confirmedJob.labourCharge}, Total ₹${confirmedJob.grandTotal}. Warranty: ${confirmedJob.warrantyDays} days.`,
      source: `Confirmed Job ${confirmedJob.id}`,
      verificationState: 'CONFIRMED',
      confidence: 1.0,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const newActivity: ActivityLog = {
      id: `act_${Date.now()}`,
      ownerId: effectiveUid,
      actionType: 'JOB_CONFIRMED_AND_SAVED',
      summary: `Confirmed job for ${confirmedJob.customerName} (${confirmedJob.equipment}) — Total ₹${confirmedJob.grandTotal}, Warranty ${confirmedJob.warrantyDays} days.`,
      autonomyLevel: 3,
      approvedByUser: true,
      referenceId: confirmedJob.id,
      createdAt: nowIso,
    };

    let createdFollowUp: FollowUp | null = null;
    if (createWarrantyFollowUp && warrantyDays > 0) {
      const due = calculateRecommendedFollowUpDate(nowIso, warrantyDays);
      createdFollowUp = {
        id: `fu_${confirmedJob.id}`,
        ownerId: effectiveUid,
        customerId: confirmedJob.customerId,
        customerName: confirmedJob.customerName,
        jobId: confirmedJob.id,
        equipment: confirmedJob.equipment,
        title: `${warrantyDays}-Day Warranty Check`,
        description: `Proactive follow-up for ${confirmedJob.diagnosis || confirmedJob.complaint}.`,
        reason: `${warrantyDays}-day warranty check for: ${confirmedJob.diagnosis || confirmedJob.complaint}`.slice(0, 400),
        dueDate: due,
        status: 'PENDING',
        source: `Job ${confirmedJob.id}`,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
    }

    const cust = resolvedCustomer || customers.find((c) => c.id === confirmedJob.customerId) || null;
    const custHistory = jobs.filter(
      (j) => j.customerId === confirmedJob.customerId && j.id !== confirmedJob.id
    );
    const nextFollowUps = createdFollowUp ? [createdFollowUp, ...followups] : followups;
    const newRecs = evaluateProactiveRules({
      ownerId: effectiveUid,
      job: confirmedJob,
      customer: cust,
      customerHistoryJobs: custHistory,
      followUps: nextFollowUps,
      existingRecommendations: recommendations,
      nowIso,
    });

    const isExistingJobUpdate = jobs.some((j) => j.id === confirmedJob.id);
    let updatedCust: Customer | null = null;
    if (cust) {
      updatedCust = {
        ...cust,
        totalJobs: isExistingJobUpdate ? cust.totalJobs : cust.totalJobs + 1,
        lastVisitDate: todayDate,
        syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
        updatedAt: nowIso,
      };
    }

    // 1. Save to Dexie IndexedDB FIRST
    const queueCount = await persistJobBundleToIndexedDBFirst({
      job: confirmedJob,
      memory: newMemory,
      activity: newActivity,
      followUp: createdFollowUp,
      recommendations: newRecs,
      updatedCustomer: updatedCust,
      enqueueForSync: !isOnline,
    });
    setPendingSyncCount(queueCount);

    // 2. Update React UI state
    setJobs((prev) => {
      const idx = prev.findIndex((j) => j.id === confirmedJob.id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx] = confirmedJob;
        return copy;
      }
      return [confirmedJob, ...prev];
    });
    setMemories((prev) => [newMemory, ...prev.filter((m) => m.id !== newMemory.id)]);
    setActivity((prev) => [newActivity, ...prev]);
    if (createdFollowUp) {
      setFollowups((prev) => [
        createdFollowUp!,
        ...prev.filter((f) => f.id !== createdFollowUp!.id),
      ]);
    }
    if (newRecs.length > 0) {
      setRecommendations((prev) => [...newRecs, ...prev]);
    }
    if (updatedCust) {
      setCustomers((prev) => prev.map((c) => (c.id === updatedCust!.id ? updatedCust! : c)));
    }

    // 3. Sync to backend & Firestore when online
    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ ...confirmedJob, explicitConfirm: true }),
        });
      } catch {
        // Local persistence already succeeded
      }

      if (firebaseUser) {
        try {
          await saveConfirmedJobAtomicTransaction(firebaseUser.uid, {
            job: confirmedJob,
            memory: newMemory,
            activity: newActivity,
            followUp: createdFollowUp,
            recommendations: newRecs,
            updatedCustomer: updatedCust,
          });
        } catch {
          const pendingJob: ServiceJob = { ...confirmedJob, syncState: 'PENDING_SYNC' };
          await localDb.jobs.put(pendingJob);
          setJobs((prev) => prev.map((j) => (j.id === pendingJob.id ? pendingJob : j)));
          const fallbackCount = await enqueueOfflineSyncMutation({
            ownerId: effectiveUid,
            collection: 'jobs',
            recordId: pendingJob.id,
            operation: 'UPSERT',
            payload: {
              job: pendingJob,
              memory: newMemory,
              activity: newActivity,
              followUp: createdFollowUp,
              recommendations: newRecs,
              updatedCustomer: updatedCust,
            },
          });
          setPendingSyncCount(fallbackCount);
        }
      }
    }

    setActiveJobDraft(null);
    return confirmedJob;
  };

  const updateJob = async (
    jobId: string,
    patch: ServiceJobUpdatePatch & { explicitUnlockCompleted?: boolean }
  ) => {
    const currentJob = jobs.find((j) => j.id === jobId) || (await localDb.jobs.get(jobId));
    let computedPatch: Partial<ServiceJob> = { ...patch };

    if (
      currentJob &&
      (patch.partsTotal !== undefined ||
        patch.labourCharge !== undefined ||
        patch.otherCharges !== undefined ||
        patch.discount !== undefined)
    ) {
      const totals = calculateJobGrandTotal({
        partsTotal: patch.partsTotal ?? currentJob.partsTotal,
        labourCharge: patch.labourCharge ?? currentJob.labourCharge,
        otherCharges: patch.otherCharges ?? currentJob.otherCharges,
        discount: patch.discount ?? currentJob.discount,
      });
      computedPatch = { ...computedPatch, ...totals };
    }

    if (patch.status === 'COMPLETED' && !currentJob?.completedAt) {
      computedPatch.completedAt = new Date().toISOString();
    }

    const { updatedJob, pendingSyncCount: newQueueCount } = await updateJobInIndexedDBFirst(
      jobId,
      effectiveUid,
      computedPatch,
      isOnline
    );
    setPendingSyncCount(newQueueCount);

    if (updatedJob) {
      setJobs((prev) => prev.map((j) => (j.id === jobId ? updatedJob : j)));
    } else {
      setJobs((prev) => prev.map((j) => (j.id === jobId ? { ...j, ...computedPatch } : j)));
    }

    if (isOnline && updatedJob) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/jobs/${jobId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ ...computedPatch, explicitUnlockCompleted: patch.explicitUnlockCompleted }),
        });
      } catch {
        // Ignore API error
      }

      if (firebaseUser) {
        try {
          await updateJobTransaction(firebaseUser.uid, jobId, computedPatch);
        } catch {
          const pendingJob: ServiceJob = { ...updatedJob, syncState: 'PENDING_SYNC' };
          await localDb.jobs.put(pendingJob);
          setJobs((prev) => prev.map((j) => (j.id === jobId ? pendingJob : j)));
          const count = await enqueueOfflineSyncMutation({
            ownerId: effectiveUid,
            collection: 'jobs',
            recordId: jobId,
            operation: 'UPDATE',
            payload: pendingJob,
          });
          setPendingSyncCount(count);
        }
      }
    }
  };

  const deleteJob = async (jobId: string) => {
    await localDb.jobs.delete(jobId);
    setJobs((prev) => prev.filter((j) => j.id !== jobId));
    if (firebaseUser && isOnline) {
      await deleteJobTransaction(firebaseUser.uid, jobId);
    } else if (!isOnline) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'jobs',
        recordId: jobId,
        operation: 'DELETE',
        payload: { id: jobId },
      });
      setPendingSyncCount(count);
    }
  };

  const resolveRecommendation = async (rec: Recommendation) => {
    const nowIso = new Date().toISOString();
    const updated: Recommendation = {
      ...rec,
      state: 'RESOLVED',
      resolvedAt: nowIso,
      updatedAt: nowIso,
    };
    await localDb.recommendations.put(updated);
    setRecommendations((prev) => prev.map((r) => (r.id === rec.id ? updated : r)));

    let patchedJob: ServiceJob | null = null;

    if (rec.triggerEvent === 'MISSING_REQUIRED_FIELD' && rec.jobId) {
      const targetJob = jobs.find((j) => j.id === rec.jobId);
      if (targetJob && targetJob.labourCharge === 0) {
        const totals = calculateJobGrandTotal({
          partsTotal: targetJob.partsTotal,
          labourCharge: 500,
          otherCharges: targetJob.otherCharges,
          discount: targetJob.discount,
        });
        patchedJob = {
          ...targetJob,
          ...totals,
          verificationState: 'CONFIRMED',
          syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
          updatedAt: nowIso,
        };
        await localDb.jobs.put(patchedJob);
        setJobs((prev) => prev.map((j) => (j.id === patchedJob!.id ? patchedJob! : j)));

        if (!isOnline) {
          await enqueueOfflineSyncMutation({
            ownerId: effectiveUid,
            collection: 'jobs',
            recordId: patchedJob.id,
            operation: 'UPDATE',
            payload: patchedJob,
          });
        }
      }
    } else if (
      (rec.triggerEvent === 'JOB_COMPLETED_WARRANTY' || rec.triggerEvent === 'WARRANTY_EXPIRING_SOON') &&
      rec.jobId
    ) {
      const targetJob = jobs.find((j) => j.id === rec.jobId);
      const existsFu = followups.some((f) => f.jobId === rec.jobId && f.status !== 'DISMISSED');
      if (targetJob && !existsFu) {
        const due = calculateRecommendedFollowUpDate(nowIso, Math.max(7, targetJob.warrantyDays || 14));
        const newFu: FollowUp = {
          id: `fu_${targetJob.id}`,
          ownerId: effectiveUid,
          customerId: targetJob.customerId,
          customerName: targetJob.customerName,
          jobId: targetJob.id,
          equipment: targetJob.equipment,
          title: 'Proactive Warranty Inspection',
          reason: `Scheduled from recommendation: ${rec.title}`,
          dueDate: due,
          status: 'PENDING',
          source: rec.id,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await localDb.followups.put(newFu);
        setFollowups((prev) => [newFu, ...prev]);
      }
    } else if (
      (rec.triggerEvent === 'FOLLOWUP_OVERDUE' || rec.triggerEvent === 'WARRANTY_FOLLOWUP_DUE') &&
      rec.jobId
    ) {
      const matchingFu = followups.find(
        (f) => f.jobId === rec.jobId && f.status !== 'COMPLETED' && f.status !== 'DISMISSED'
      );
      if (matchingFu) {
        const completedFu: FollowUp = { ...matchingFu, status: 'COMPLETED', updatedAt: nowIso };
        await localDb.followups.put(completedFu);
        setFollowups((prev) => prev.map((f) => (f.id === completedFu.id ? completedFu : f)));
      }
    } else if (rec.triggerEvent === 'UNSYNCED_DRAFTS_PENDING' && isOnline) {
      await syncOfflineQueueNow();
    }

    const logItem: ActivityLog = {
      id: `act_rec_${Date.now()}`,
      ownerId: effectiveUid,
      actionType: 'RECOMMENDATION_RESOLVED',
      summary: `Resolved recommendation: "${rec.title}" (${rec.suggestedAction}).`,
      autonomyLevel: 3,
      approvedByUser: true,
      referenceId: rec.id,
      createdAt: nowIso,
    };
    await localDb.activity.put(logItem);
    setActivity((prev) => [logItem, ...prev]);

    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/recommendations/${rec.id}/resolve`, {
          method: 'POST',
          headers,
        });
      } catch {
        // Ignore network error
      }
      if (firebaseUser) {
        try {
          await resolveRecommendationAtomicTransaction(
            firebaseUser.uid,
            rec.id,
            logItem,
            patchedJob
          );
        } catch {
          const count = await enqueueOfflineSyncMutation({
            ownerId: effectiveUid,
            collection: 'recommendations',
            recordId: rec.id,
            operation: 'UPDATE',
            payload: updated,
          });
          setPendingSyncCount(count);
        }
      }
    } else {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'recommendations',
        recordId: rec.id,
        operation: 'UPDATE',
        payload: updated,
      });
      setPendingSyncCount(count);
    }
  };

  const dismissRecommendation = async (recId: string) => {
    const nowIso = new Date().toISOString();
    const existing = await localDb.recommendations.get(recId);
    const updated = existing
      ? { ...existing, state: 'DISMISSED' as const, updatedAt: nowIso }
      : null;
    if (updated) {
      await localDb.recommendations.put(updated);
    }
    setRecommendations((prev) =>
      prev.map((r) => (r.id === recId ? { ...r, state: 'DISMISSED', updatedAt: nowIso } : r))
    );

    const logItem: ActivityLog = {
      id: `act_dismiss_${Date.now()}`,
      ownerId: effectiveUid,
      actionType: 'RECOMMENDATION_DISMISSED',
      summary: `Dismissed recommendation "${existing?.title || recId}".`,
      autonomyLevel: 2,
      approvedByUser: true,
      referenceId: recId,
      createdAt: nowIso,
    };
    await localDb.activity.put(logItem);
    setActivity((prev) => [logItem, ...prev]);

    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/recommendations/${recId}/dismiss`, {
          method: 'POST',
          headers,
        });
      } catch {
        // Ignore
      }
      if (firebaseUser) {
        await updateRecommendationTransaction(firebaseUser.uid, recId, {
          state: 'DISMISSED',
        });
      }
    } else if (updated) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'recommendations',
        recordId: recId,
        operation: 'UPDATE',
        payload: updated,
      });
      setPendingSyncCount(count);
    }
  };

  const snoozeRecommendation = async (recId: string, days = 1) => {
    const nowIso = new Date().toISOString();
    const cooldownUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
    const existing = await localDb.recommendations.get(recId);
    const updated = existing
      ? { ...existing, state: 'SNOOZED' as const, cooldownUntil, updatedAt: nowIso }
      : null;
    if (updated) {
      await localDb.recommendations.put(updated);
    }
    setRecommendations((prev) =>
      prev.map((r) =>
        r.id === recId ? { ...r, state: 'SNOOZED', cooldownUntil, updatedAt: nowIso } : r
      )
    );
    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/recommendations/${recId}/snooze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ days }),
        });
      } catch {
        // Ignore
      }
      if (firebaseUser) {
        await updateRecommendationTransaction(firebaseUser.uid, recId, {
          state: 'SNOOZED',
        });
      }
    } else if (updated) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'recommendations',
        recordId: recId,
        operation: 'UPDATE',
        payload: updated,
      });
      setPendingSyncCount(count);
    }
  };

  const completeFollowUp = async (followupId: string) => {
    const nowIso = new Date().toISOString();
    const existing = await localDb.followups.get(followupId);
    const updated = existing
      ? { ...existing, status: 'COMPLETED' as const, updatedAt: nowIso }
      : null;
    if (updated) {
      await localDb.followups.put(updated);
    }
    setFollowups((prev) =>
      prev.map((f) => (f.id === followupId ? { ...f, status: 'COMPLETED', updatedAt: nowIso } : f))
    );

    const logItem: ActivityLog = {
      id: `act_fu_${Date.now()}`,
      ownerId: effectiveUid,
      actionType: 'FOLLOWUP_COMPLETED',
      summary: `Completed follow-up for ${existing?.customerName || followupId}.`,
      autonomyLevel: 3,
      approvedByUser: true,
      referenceId: followupId,
      createdAt: nowIso,
    };
    await localDb.activity.put(logItem);
    setActivity((prev) => [logItem, ...prev]);

    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/followups/${followupId}/complete`, {
          method: 'POST',
          headers,
        });
      } catch {
        // Ignore
      }
      if (firebaseUser) {
        await updateFollowUpTransaction(firebaseUser.uid, followupId, {
          status: 'COMPLETED',
        });
      }
    } else if (updated) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'followups',
        recordId: followupId,
        operation: 'UPDATE',
        payload: updated,
      });
      setPendingSyncCount(count);
    }
  };

  const snoozeFollowUp = async (followupId: string, days = 3) => {
    const nowIso = new Date().toISOString();
    const nextDue = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
    const existing = await localDb.followups.get(followupId);
    const updated = existing
      ? {
          ...existing,
          status: 'SNOOZED' as const,
          dueDate: nextDue,
          snoozedUntil: nextDue,
          updatedAt: nowIso,
        }
      : null;
    if (updated) {
      await localDb.followups.put(updated);
    }
    setFollowups((prev) =>
      prev.map((f) =>
        f.id === followupId
          ? { ...f, status: 'SNOOZED', dueDate: nextDue, snoozedUntil: nextDue, updatedAt: nowIso }
          : f
      )
    );

    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/followups/${followupId}/snooze`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify({ days }),
        });
      } catch {
        // Ignore
      }
      if (firebaseUser) {
        await updateFollowUpTransaction(firebaseUser.uid, followupId, {
          status: 'PENDING',
          dueDate: nextDue,
        });
      }
    } else if (updated) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'followups',
        recordId: followupId,
        operation: 'UPDATE',
        payload: updated,
      });
      setPendingSyncCount(count);
    }
  };

  const updateMemoryItem = async (memoryId: string, patch: MemoryItemUpdatePatch) => {
    const nowIso = new Date().toISOString();
    const existing = await localDb.memories.get(memoryId);
    const updated = existing ? { ...existing, ...patch, updatedAt: nowIso } : null;
    if (updated) {
      await localDb.memories.put(updated);
    }
    setMemories((prev) =>
      prev.map((m) => (m.id === memoryId ? { ...m, ...patch, updatedAt: nowIso } : m))
    );
    if (firebaseUser && isOnline) {
      await updateMemoryItemTransaction(firebaseUser.uid, memoryId, patch);
    } else if (!isOnline && updated) {
      const count = await enqueueOfflineSyncMutation({
        ownerId: effectiveUid,
        collection: 'memories',
        recordId: memoryId,
        operation: 'UPDATE',
        payload: updated,
      });
      setPendingSyncCount(count);
    }
  };

  const syncOfflineQueueNow = useCallback(async () => {
    if (!isOnline || isSyncing) return;
    const queued = await localDb.syncQueue.toArray();
    if (queued.length === 0) {
      setPendingSyncCount(0);
      return;
    }

    setIsSyncing(true);
    try {
      for (const item of queued) {
        try {
          if (item.collection === 'jobs') {
            if (item.operation === 'DELETE') {
              if (firebaseUser) {
                await deleteJobTransaction(firebaseUser.uid, item.recordId);
              }
            } else {
              const rawPayload = item.payload as AtomicJobSavePayload & ServiceJob;
              const jobRecord: ServiceJob = rawPayload.job ? rawPayload.job : rawPayload;
              const syncedJob: ServiceJob = { ...jobRecord, syncState: 'SYNCED' };

              await localDb.jobs.put(syncedJob);
              setJobs((prev) => prev.map((j) => (j.id === syncedJob.id ? syncedJob : j)));

              try {
                const headers = await getAuthTokenHeader();
                await fetch('/api/jobs', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', ...headers },
                  body: JSON.stringify(syncedJob),
                });
              } catch {
                // Continue
              }

              if (firebaseUser) {
                if (rawPayload.job && rawPayload.memory && rawPayload.activity) {
                  await saveConfirmedJobAtomicTransaction(firebaseUser.uid, {
                    ...rawPayload,
                    job: syncedJob,
                  });
                } else if (item.operation === 'UPDATE') {
                  await updateJobTransaction(firebaseUser.uid, syncedJob.id, syncedJob);
                } else {
                  await createJobTransaction(firebaseUser.uid, syncedJob);
                }
              }
            }
          } else if (item.collection === 'customers') {
            const cust = item.payload as Customer;
            const syncedCust: Customer = { ...cust, syncState: 'SYNCED' };
            await localDb.customers.put(syncedCust);
            setCustomers((prev) => prev.map((c) => (c.id === syncedCust.id ? syncedCust : c)));
            if (firebaseUser) {
              if (item.operation === 'UPDATE') {
                await updateCustomerTransaction(firebaseUser.uid, syncedCust.id, syncedCust);
              } else {
                await createCustomerTransaction(firebaseUser.uid, syncedCust);
              }
            }
          } else if (item.collection === 'followups') {
            const fu = item.payload as FollowUp;
            if (firebaseUser) {
              await updateFollowUpTransaction(firebaseUser.uid, fu.id, {
                reason: fu.reason,
                dueDate: fu.dueDate,
                status: fu.status === 'SNOOZED' ? 'PENDING' : fu.status,
              });
            }
          } else if (item.collection === 'recommendations') {
            const rec = item.payload as Recommendation;
            if (firebaseUser) {
              await updateRecommendationTransaction(firebaseUser.uid, rec.id, {
                state: rec.state === 'RESOLVED' ? 'APPROVED' : rec.state,
                priority: rec.priority,
                explanation: rec.explanation,
                suggestedAction: rec.suggestedAction,
              });
            }
          } else if (item.collection === 'memories') {
            const mem = item.payload as MemoryItem;
            if (firebaseUser) {
              await updateMemoryItemTransaction(firebaseUser.uid, mem.id, {
                title: mem.title,
                content: mem.content,
                verificationState: mem.verificationState,
                confidence: mem.confidence,
              });
            }
          }

          await localDb.syncQueue.delete(item.id);
        } catch (e) {
          await localDb.syncQueue.update(item.id, {
            retryCount: item.retryCount + 1,
            lastError: e instanceof Error ? e.message : String(e),
          });
        }
      }
      setPendingSyncCount(await localDb.syncQueue.count());
    } finally {
      setIsSyncing(false);
    }
  }, [isOnline, isSyncing, firebaseUser]);

  const resetDemoData = useCallback(async () => {
    const freshSeed = await resetLocalDatabaseForOwner(effectiveUid);
    localStorage.removeItem(`kaamnote_active_draft_${effectiveUid}`);
    setProfile(freshSeed.profile);
    setCustomers(freshSeed.customers);
    setJobs(freshSeed.jobs);
    setFollowups(freshSeed.followups);
    setRecommendations(freshSeed.recommendations);
    setMemories(freshSeed.memories);
    setActivity(freshSeed.activity);
    setActiveCustomerState(null);
    setCandidateCustomers([]);
    setActiveJobDraft(null);
    setPendingSyncCount(0);
    setLastSpokenAlert(null);

    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch('/api/demo/reset', { method: 'POST', headers });
      } catch {
        // Optional server store reset
      }
    }
  }, [effectiveUid, isOnline]);

  useEffect(() => {
    if (isOnline && pendingSyncCount > 0) {
      syncOfflineQueueNow();
    }
  }, [isOnline, pendingSyncCount, syncOfflineQueueNow]);

  useEffect(() => {
    const handleOnlineEvent = () => {
      syncOfflineQueueNow();
    };
    window.addEventListener('online', handleOnlineEvent);
    return () => window.removeEventListener('online', handleOnlineEvent);
  }, [syncOfflineQueueNow]);

  return (
    <KaamnoteContext.Provider
      value={{
        firebaseUser,
        authReady,
        authError,
        operatingMode,
        systemStatus,
        modeNotice,
        requestModeSwitch,
        refreshSystemStatus,
        isDemoMode,
        isHydrating,
        effectiveUid,
        isOnline,
        pendingSyncCount,
        isSyncing,
        profile,
        customers,
        jobs,
        followups,
        recommendations,
        memories,
        activity,
        activeCustomer,
        candidateCustomers,
        activeJobDraft,
        setActiveCustomer,
        setCandidateCustomers,
        setActiveJobDraft,
        loginWithGoogle,
        logout,
        updateUserProfile,
        saveConfirmedJob,
        updateJob,
        deleteJob,
        createCustomer,
        updateCustomer,
        deleteCustomer,
        resolveRecommendation,
        dismissRecommendation,
        snoozeRecommendation,
        completeFollowUp,
        snoozeFollowUp,
        updateMemoryItem,
        syncOfflineQueueNow,
        resetDemoData,
        speakProactiveMessage,
        lastSpokenAlert,
      }}
    >
      {children}
    </KaamnoteContext.Provider>
  );
};

export function useKaamnote() {
  const ctx = useContext(KaamnoteContext);
  if (!ctx) {
    throw new Error('useKaamnote must be used within KaamnoteProvider');
  }
  return ctx;
}
