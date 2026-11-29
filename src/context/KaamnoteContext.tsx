import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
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
  calculateJobGrandTotal,
  calculateRecommendedFollowUpDate,
  calculateWarrantyExpiry,
  evaluateProactiveRules,
} from '../engines/domainEngines';
import { useOnlineStatus } from '../hooks/usePWA';

interface KaamnoteContextValue {
  firebaseUser: User | null;
  authReady: boolean;
  isDemoMode: boolean;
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
  updateJob: (jobId: string, patch: ServiceJobUpdatePatch) => Promise<void>;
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
  snoozeRecommendation: (recId: string) => Promise<void>;
  completeFollowUp: (followupId: string) => Promise<void>;
  updateMemoryItem: (memoryId: string, patch: MemoryItemUpdatePatch) => Promise<void>;
  syncOfflineQueueNow: () => Promise<void>;
  speakProactiveMessage: (text: string) => void;
  lastSpokenAlert: string | null;
}

const KaamnoteContext = createContext<KaamnoteContextValue | null>(null);

export const KaamnoteProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isOnline = useOnlineStatus();
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const effectiveUid = firebaseUser?.uid || 'demo_technician_kerala';
  const isDemoMode = !firebaseUser;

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

  // Test connection on boot & initialize Auth listener
  useEffect(() => {
    testFirestoreConnection();
    const unsub = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Load or seed Dexie IndexedDB for offline resilience & draft persistence across refreshes
  useEffect(() => {
    async function hydrateLocalDb() {
      try {
        const localJobs = await localDb.jobs.where('ownerId').equals(effectiveUid).toArray();
        const localCustomers = await localDb.customers
          .where('ownerId')
          .equals(effectiveUid)
          .toArray();
        const queueCount = await localDb.syncQueue.count();
        setPendingSyncCount(queueCount);

        if (localCustomers.length === 0 && localJobs.length === 0) {
          const initialSeed = getKeralaSeedData(effectiveUid);
          await localDb.customers.bulkPut(initialSeed.customers);
          await localDb.jobs.bulkPut(initialSeed.jobs);
          await localDb.followups.bulkPut(initialSeed.followups);
          await localDb.recommendations.bulkPut(initialSeed.recommendations);
          await localDb.memories.bulkPut(initialSeed.memories);
          await localDb.activity.bulkPut(initialSeed.activity);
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

        // Recover active draft from Dexie IndexedDB first, falling back to localStorage
        const dexieDraft = await loadActiveJobDraftFromIndexedDB(effectiveUid);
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
      }
    }
    hydrateLocalDb();
  }, [effectiveUid]);

  // Persist activeJobDraft automatically to Dexie IndexedDB & localStorage so refresh never loses unsaved speech extraction
  useEffect(() => {
    saveActiveJobDraftToIndexedDB(effectiveUid, activeJobDraft).catch(() => {});
    if (activeJobDraft) {
      localStorage.setItem(`kaamnote_active_draft_${effectiveUid}`, JSON.stringify(activeJobDraft));
    } else {
      localStorage.removeItem(`kaamnote_active_draft_${effectiveUid}`);
    }
  }, [activeJobDraft, effectiveUid]);

  // Attach real Firestore listeners via src/services/database.ts when authenticated with Firebase
  useEffect(() => {
    if (!authReady || !firebaseUser) return;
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
          // Preserve any local PENDING_SYNC records that haven't flushed yet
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

  // Proactive customer selection trigger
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
    await signInWithGoogle();
  };

  const logout = async () => {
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
    const id = `cust_${Date.now()}`;
    const newCust: Customer = {
      id,
      ownerId: effectiveUid,
      name: custInput.name.trim().slice(0, 120),
      phone: custInput.phone.trim().slice(0, 40),
      area: custInput.area.trim().slice(0, 120),
      address: custInput.address.trim().slice(0, 300),
      equipmentSummary: custInput.equipmentSummary.trim().slice(0, 300),
      notes: custInput.notes.trim().slice(0, 600),
      totalJobs: 0,
      lastVisitDate: new Date().toISOString().split('T')[0],
      verificationState: 'CONFIRMED',
      syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
    };

    // 1. Write to Dexie IndexedDB FIRST
    await localDb.customers.put(newCust);
    setCustomers((prev) => [newCust, ...prev]);

    // 2. Sync to Firestore if online, otherwise enqueue in Dexie syncQueue
    if (isOnline) {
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
    const updatedCust: Customer | null = existing
      ? {
          ...existing,
          ...patch,
          syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
        }
      : null;

    // 1. Save to Dexie IndexedDB FIRST
    if (updatedCust) {
      await localDb.customers.put(updatedCust);
    }
    setCustomers((prev) =>
      prev.map((c) =>
        c.id === customerId
          ? { ...c, ...patch, syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC' }
          : c
      )
    );

    // 2. Sync to Firestore if online, else enqueue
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

    const totals = calculateJobGrandTotal({
      partsTotal: Number(jobDraft.partsTotal) || 0,
      labourCharge: Number(jobDraft.labourCharge) || 0,
      otherCharges: Number(jobDraft.otherCharges) || 0,
      discount: Number(jobDraft.discount) || 0,
    });

    const warrantyDays = Math.max(0, Number(jobDraft.warrantyDays) || 0);
    const warrantyExpiresAt = calculateWarrantyExpiry(nowIso, warrantyDays);

    const confirmedJob: ServiceJob = {
      id,
      ownerId: effectiveUid,
      customerId: (jobDraft.customerId || activeCustomer?.id || `cust_${Date.now()}`).slice(0, 128),
      customerName: (
        jobDraft.customerName ||
        activeCustomer?.name ||
        'Walk-in Customer'
      ).slice(0, 120),
      customerArea: (
        jobDraft.customerArea ||
        activeCustomer?.area ||
        'Kochi, Kerala'
      ).slice(0, 120),
      equipment: (
        jobDraft.equipment ||
        activeCustomer?.equipmentSummary ||
        'Split AC Unit'
      ).slice(0, 160),
      complaint: (jobDraft.complaint || 'Not cooling').slice(0, 500),
      diagnosis: (jobDraft.diagnosis || 'General inspection').slice(0, 500),
      repairDetails: (
        jobDraft.repairDetails ||
        jobDraft.diagnosis ||
        'Service completed'
      ).slice(0, 800),
      partsSummary: (
        jobDraft.partsSummary ||
        (totals.partsTotal > 0 ? `Parts (₹${totals.partsTotal})` : 'No parts replaced')
      ).slice(0, 500),
      ...totals,
      warrantyDays,
      warrantyExpiresAt,
      status: jobDraft.status || 'COMPLETED',
      verificationState: 'CONFIRMED',
      sourceReference: (
        jobDraft.sourceReference || 'Technician Confirmed Voice Record'
      ).slice(0, 200),
      syncState: isOnline ? 'SYNCED' : 'PENDING_SYNC',
    };

    const newMemory: MemoryItem = {
      id: `mem_${confirmedJob.id}`,
      ownerId: effectiveUid,
      category: 'EPISODIC',
      customerId: confirmedJob.customerId,
      jobId: confirmedJob.id,
      title: `${confirmedJob.customerName} — ${confirmedJob.diagnosis.slice(0, 60)}`,
      content: `${confirmedJob.equipment}: ${confirmedJob.diagnosis}. ${confirmedJob.repairDetails}. Parts ₹${confirmedJob.partsTotal}, Labour ₹${confirmedJob.labourCharge}, Total ₹${confirmedJob.grandTotal}. Warranty: ${confirmedJob.warrantyDays} days.`,
      source: `Confirmed Job ${confirmedJob.id}`,
      verificationState: 'CONFIRMED',
      confidence: 1.0,
    };

    const newActivity: ActivityLog = {
      id: `act_${Date.now()}`,
      ownerId: effectiveUid,
      actionType: 'JOB_CONFIRMED_AND_SAVED',
      summary: `Confirmed job for ${confirmedJob.customerName} (${confirmedJob.equipment}) — Total ₹${confirmedJob.grandTotal}, Warranty ${confirmedJob.warrantyDays} days.`,
      autonomyLevel: 3,
      approvedByUser: true,
      referenceId: confirmedJob.id,
    };

    let createdFollowUp: FollowUp | null = null;
    if (createWarrantyFollowUp && warrantyDays > 0) {
      createdFollowUp = {
        id: `fu_${confirmedJob.id}`,
        ownerId: effectiveUid,
        customerId: confirmedJob.customerId,
        customerName: confirmedJob.customerName,
        jobId: confirmedJob.id,
        equipment: confirmedJob.equipment,
        reason: `${warrantyDays}-day warranty check for: ${confirmedJob.diagnosis}`.slice(0, 400),
        dueDate: calculateRecommendedFollowUpDate(nowIso, warrantyDays),
        status: 'PENDING',
      };
    }

    const cust = customers.find((c) => c.id === confirmedJob.customerId) || null;
    const custHistory = jobs.filter(
      (j) => j.customerId === confirmedJob.customerId && j.id !== confirmedJob.id
    );
    const newRecs = evaluateProactiveRules({
      ownerId: effectiveUid,
      job: confirmedJob,
      customer: cust,
      customerHistoryJobs: custHistory,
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
      };
    }

    // 1. ALWAYS save job bundle to Dexie IndexedDB FIRST (local-first transaction)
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

    // 2. Update React UI state immediately from local-first write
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

    // 3. If online, sync to backend API and Firestore transactionally; on failure, fall back to Dexie syncQueue
    if (isOnline) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch('/api/jobs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(confirmedJob),
        });
      } catch {
        // Non-fatal if Express API is unreachable; Firestore / Dexie queue handles persistence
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
          // Mark as PENDING_SYNC in Dexie IndexedDB and enqueue for automatic retry when online stabilizes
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

  const updateJob = async (jobId: string, patch: ServiceJobUpdatePatch) => {
    // Recalculate grandTotal deterministically if any financial field changed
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

    // 1. Save job update to Dexie IndexedDB FIRST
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

    // 2. Sync to backend & Firestore when online; on network failure, enqueue in Dexie syncQueue
    if (isOnline && updatedJob) {
      try {
        const headers = await getAuthTokenHeader();
        await fetch(`/api/jobs/${jobId}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', ...headers },
          body: JSON.stringify(computedPatch),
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
    const updated: Recommendation = { ...rec, state: 'APPROVED' };
    // 1. Update recommendation in Dexie IndexedDB FIRST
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
        };
        // Save updated job to Dexie IndexedDB FIRST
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
    }

    const logItem: ActivityLog = {
      id: `act_rec_${Date.now()}`,
      ownerId: effectiveUid,
      actionType: 'RECOMMENDATION_APPROVED',
      summary: `Approved recommendation: "${rec.title}" (${rec.suggestedAction}).`,
      autonomyLevel: 3,
      approvedByUser: true,
      referenceId: rec.id,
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
    const existing = await localDb.recommendations.get(recId);
    const updated = existing ? { ...existing, state: 'DISMISSED' as const } : null;
    if (updated) {
      await localDb.recommendations.put(updated);
    }
    setRecommendations((prev) =>
      prev.map((r) => (r.id === recId ? { ...r, state: 'DISMISSED' } : r))
    );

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

  const snoozeRecommendation = async (recId: string) => {
    const existing = await localDb.recommendations.get(recId);
    const updated = existing ? { ...existing, state: 'SNOOZED' as const } : null;
    if (updated) {
      await localDb.recommendations.put(updated);
    }
    setRecommendations((prev) =>
      prev.map((r) => (r.id === recId ? { ...r, state: 'SNOOZED' } : r))
    );
    if (firebaseUser && isOnline) {
      await updateRecommendationTransaction(firebaseUser.uid, recId, {
        state: 'SNOOZED',
      });
    } else if (!isOnline && updated) {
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
    const existing = await localDb.followups.get(followupId);
    const updated = existing ? { ...existing, status: 'COMPLETED' as const } : null;
    if (updated) {
      await localDb.followups.put(updated);
    }
    setFollowups((prev) =>
      prev.map((f) => (f.id === followupId ? { ...f, status: 'COMPLETED' } : f))
    );
    if (firebaseUser && isOnline) {
      await updateFollowUpTransaction(firebaseUser.uid, followupId, {
        status: 'COMPLETED',
      });
    } else if (!isOnline && updated) {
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
    const existing = await localDb.memories.get(memoryId);
    const updated = existing ? { ...existing, ...patch } : null;
    if (updated) {
      await localDb.memories.put(updated);
    }
    setMemories((prev) => prev.map((m) => (m.id === memoryId ? { ...m, ...patch } : m)));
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
              // Payload can be either a full AtomicJobSavePayload bundle or a single ServiceJob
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
                // Continue with Firestore sync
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
                status: fu.status,
              });
            }
          } else if (item.collection === 'recommendations') {
            const rec = item.payload as Recommendation;
            if (firebaseUser) {
              await updateRecommendationTransaction(firebaseUser.uid, rec.id, {
                state: rec.state,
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

  // Auto-sync immediately when coming back online or when pendingSyncCount > 0 while online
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
        isDemoMode,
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
        updateMemoryItem,
        syncOfflineQueueNow,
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
