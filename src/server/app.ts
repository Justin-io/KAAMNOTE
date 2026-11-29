import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import {
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';
import { getApp, getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import firebaseConfig from '../../firebase-applet-config.json' with { type: 'json' };
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
  canTransitionJobStatus,
  matchCustomerByNameOrArea,
} from '../engines/domainEngines';
import { evaluateProactiveRules } from '../engines/proactive/proactiveEngine';
import { parseFieldUtteranceDeterministically } from '../engines/voice/deterministicVoiceParser';
import { queryGroundedMemory } from '../engines/memory/memoryEngine';
import { getKeralaSeedData } from '../lib/seedData';
import {
  aiVoiceExtractionSchema,
  customerInputSchema,
  groundedAssistantResponseSchema,
  normalizeCustomerName,
  serviceJobCreateSchema,
  serviceJobPatchSchema,
  snoozeDaysSchema,
} from '../lib/validation';
import {
  ActivityLog,
  Customer,
  FollowUp,
  MemoryItem,
  Recommendation,
  ServiceJob,
  SystemStatusInfo,
} from '../types/kaamnote';

// Initialize Firebase Admin strictly with projectId for ID token verification (requires no IAM)
const adminApp = getApps().length
  ? getApp()
  : initializeAdminApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

export const GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
export const GEMINI_TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-4-hydrogen';
const GEMINI_REQUEST_TIMEOUT_MS = Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 12000;

export function hasValidGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim() || '';
  return (
    key.length > 10 &&
    key !== 'MY_GEMINI_API_KEY' &&
    key !== 'YOUR_GEMINI_API_KEY' &&
    !key.startsWith('REPLACE_')
  );
}

export function getSystemStatusInfo(): SystemStatusInfo {
  const liveAiConfigured = hasValidGeminiKey();
  return {
    status: 'ok',
    defaultMode: 'DEMO',
    liveAiConfigured,
    diagnosticMessage: liveAiConfigured
      ? 'Live AI credentials configured on server — Demo Mode and Live AI Mode available.'
      : 'Live AI credentials not configured — running in Demo Mode',
    geminiLiveModel: GEMINI_LIVE_MODEL,
    geminiTextModel: GEMINI_TEXT_MODEL,
    firebaseConfigured: Boolean(firebaseConfig?.projectId),
    serverTime: new Date().toISOString(),
  };
}

function getGenAIClient(apiVersion?: 'v1beta' | 'v1alpha'): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      timeout: GEMINI_REQUEST_TIMEOUT_MS,
    },
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise
      .then((val) => {
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

export interface UserServerStore {
  customers: Customer[];
  jobs: ServiceJob[];
  followups: FollowUp[];
  recommendations: Recommendation[];
  memories: MemoryItem[];
  activity: ActivityLog[];
}

const userStores = new Map<string, UserServerStore>();

export function getOrInitUserStore(uid: string): UserServerStore {
  let store = userStores.get(uid);
  if (!store) {
    const seed = getKeralaSeedData(uid);
    store = {
      customers: seed.customers,
      jobs: seed.jobs,
      followups: seed.followups,
      recommendations: seed.recommendations,
      memories: seed.memories,
      activity: seed.activity,
    };
    userStores.set(uid, store);
  }
  return store;
}

export function resetUserStore(uid: string): UserServerStore {
  const seed = getKeralaSeedData(uid);
  const fresh: UserServerStore = {
    customers: seed.customers,
    jobs: seed.jobs,
    followups: seed.followups,
    recommendations: seed.recommendations,
    memories: seed.memories,
    activity: seed.activity,
  };
  userStores.set(uid, fresh);
  return fresh;
}

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
function rateLimiter(req: Request, res: Response, next: NextFunction) {
  const key = req.ip || 'local';
  const now = Date.now();
  const entry = rateLimitMap.get(key);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(key, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  entry.count++;
  if (entry.count > 180) {
    return res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
  }
  return next();
}

interface AuthenticatedRequest extends Request {
  uid?: string;
  userEmail?: string;
}

async function verifyAuthMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const idToken = authHeader.slice(7).trim();
    try {
      const decoded = await adminAuth.verifyIdToken(idToken);
      req.uid = decoded.uid;
      req.userEmail = decoded.email;
      return next();
    } catch (err) {
      return res.status(401).json({
        error: 'Invalid or expired Firebase authentication token.',
        details: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const demoUid = req.headers['x-kaamnote-demo-uid'];
  if (typeof demoUid === 'string' && demoUid.trim().length > 0 && /^[a-zA-Z0-9_-]{1,128}$/.test(demoUid)) {
    req.uid = demoUid;
    return next();
  }

  return res.status(401).json({
    error: 'Authentication required. Sign in with Google or run in Demo Mode.',
  });
}

// Tool declarations for Gemini 3.8 Live voice session
const lookupCustomerTool: FunctionDeclaration = {
  name: 'lookupCustomer',
  description:
    'Search technician customer records by name and optional area in Kerala. Disambiguates if multiple customers match.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      customerName: {
        type: Type.STRING,
        description: 'Name of the customer spoken by the technician (e.g., "Anil", "Fathima").',
      },
      areaHint: {
        type: Type.STRING,
        description: 'Optional locality or area hint (e.g., "Edappally", "Kakkanad", "Kaloor").',
      },
    },
    required: ['customerName'],
  },
};

const updateJobDraftTool: FunctionDeclaration = {
  name: 'updateJobDraft',
  description:
    'Create or update the active service job draft with complaint, diagnosis, repair details, parts cost, labour cost, warranty days, or status. Financial totals are calculated deterministically by TypeScript.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      customerId: { type: Type.STRING, description: 'Verified customer ID if selected.' },
      customerName: { type: Type.STRING, description: 'Customer name.' },
      equipment: { type: Type.STRING, description: 'Equipment being serviced.' },
      complaint: { type: Type.STRING, description: 'Customer complaint or symptom.' },
      diagnosis: { type: Type.STRING, description: 'Technician diagnosis.' },
      repairDetails: { type: Type.STRING, description: 'Details of repair work performed.' },
      partsSummary: { type: Type.STRING, description: 'Parts used summary.' },
      partsTotal: { type: Type.NUMBER, description: 'Parts cost in INR (rupees). Never invent if unstated.' },
      labourCharge: { type: Type.NUMBER, description: 'Labour cost in INR (rupees). Never invent if unstated.' },
      warrantyDays: { type: Type.NUMBER, description: 'Warranty period in days. Never invent if unstated.' },
      status: { type: Type.STRING, description: 'DRAFT, DIAGNOSIS, WORK_IN_PROGRESS, or COMPLETED.' },
    },
    required: ['customerName'],
  },
};

const queryServiceMemoryTool: FunctionDeclaration = {
  name: 'queryServiceMemory',
  description:
    'Retrieve grounded service history, previous repairs, capacitor specs, or pending follow-ups for a customer or topic.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: { type: Type.STRING, description: 'Question or topic to look up in verified service records.' },
      customerName: { type: Type.STRING, description: 'Optional customer name filter.' },
    },
    required: ['query'],
  },
};

const requestSaveConfirmationTool: FunctionDeclaration = {
  name: 'requestSaveConfirmation',
  description: 'Stage the active job draft for explicit technician authorization before saving.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      readyToConfirm: { type: Type.BOOLEAN, description: 'True when technician says yes/save.' },
    },
    required: ['readyToConfirm'],
  },
};

export interface CreateServerOptions {
  enableVite?: boolean;
  serveStaticDist?: boolean;
}

export async function createKaamnoteServer(options: CreateServerOptions = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', rateLimiter);

  // System & Mode Status Diagnostics (no credentials exposed)
  app.get('/api/system/status', (_req: Request, res: Response) => {
    res.json(getSystemStatusInfo());
  });
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(getSystemStatusInfo());
  });

  // 1. POST /api/live/session — Prepares Live API session descriptor & mode diagnostics
  app.post('/api/live/session', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid || 'demo_technician_kerala';
    const store = getOrInitUserStore(uid);
    const status = getSystemStatusInfo();
    res.json({
      sessionId: `live_${uid}_${Date.now()}`,
      mode: status.liveAiConfigured ? 'LIVE_AI' : 'DEMO',
      model: status.geminiLiveModel,
      wsPath: '/api/live/ws',
      authenticatedUid: uid,
      hasGeminiKey: status.liveAiConfigured,
      diagnosticMessage: status.diagnosticMessage,
      contextSummary: {
        customerCount: store.customers.length,
        activeRecommendations: store.recommendations.filter((r) => r.state === 'ACTIVE').length,
      },
    });
  });

  // 2. POST /api/voice/parse — Parses Manglish/English speech (Demo deterministic OR validated Gemini AI)
  app.post('/api/voice/parse', verifyAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid || 'demo_technician_kerala';
    const store = getOrInitUserStore(uid);
    const { transcript, currentDraft, activeCustomerId, mode } = req.body || {};

    if (!transcript || typeof transcript !== 'string' || !transcript.trim()) {
      return res.status(400).json({ error: 'transcript string is required.' });
    }

    if (Array.isArray(req.body.customersSnapshot) && req.body.customersSnapshot.length > 0) {
      store.customers = req.body.customersSnapshot;
    }
    if (Array.isArray(req.body.jobsSnapshot) && req.body.jobsSnapshot.length > 0) {
      store.jobs = req.body.jobsSnapshot;
    }

    // Never call Gemini when Demo Mode is explicitly active or credentials are missing
    if (mode === 'DEMO' || !hasValidGeminiKey()) {
      return res.json(
        parseFieldUtteranceDeterministically({
          uid,
          transcript,
          currentDraft,
          activeCustomerId,
          customers: store.customers,
          jobs: store.jobs,
          existingRecommendations: store.recommendations,
          modeUsed: 'DEMO',
        })
      );
    }

    try {
      const ai = getGenAIClient();
      const customerListText = store.customers
        .map((c) => `- ID: ${c.id} | Name: ${c.name} | Area: ${c.area} | Equipment: ${c.equipmentSummary}`)
        .join('\n');

      const response = await withTimeout(
        ai.models.generateContent({
          model: GEMINI_TEXT_MODEL,
          contents: `Technician spoken utterance (Malayalam / English / Manglish): "${transcript}"
Current active customer ID: "${activeCustomerId || ''}"
Current job draft JSON: ${JSON.stringify(currentDraft || {})}
Known customers:
${customerListText}

Extract only explicitly stated facts from the technician's utterance.
Rules:
1. NEVER invent prices, parts, or warranty days if the technician did not state them. Use null if not mentioned.
2. If the technician mentions a customer name (e.g. "Anil"), extract customerNameQuery and optional areaHint.
3. Translate Malayalam or Manglish phrases (e.g. "thanda kuravanu" -> "Low cooling / not cooling", "capacitor poyi" -> "Faulty capacitor") into clear service documentation while preserving technical precision.
4. Provide a natural, concise spoken assistant response guiding the next step in the KAAMNOTE cycle.`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                customerNameQuery: { type: Type.STRING, nullable: true },
                areaHint: { type: Type.STRING, nullable: true },
                equipment: { type: Type.STRING, nullable: true },
                complaint: { type: Type.STRING, nullable: true },
                diagnosis: { type: Type.STRING, nullable: true },
                repairDetails: { type: Type.STRING, nullable: true },
                partsSummary: { type: Type.STRING, nullable: true },
                partsTotal: { type: Type.NUMBER, nullable: true },
                labourCharge: { type: Type.NUMBER, nullable: true },
                otherCharges: { type: Type.NUMBER, nullable: true },
                discount: { type: Type.NUMBER, nullable: true },
                warrantyDays: { type: Type.NUMBER, nullable: true },
                status: {
                  type: Type.STRING,
                  enum: ['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP'],
                  nullable: true,
                },
                sourceLanguage: {
                  type: Type.STRING,
                  enum: ['EN', 'ML', 'MANGLISH'],
                  nullable: true,
                },
                extractionConfidence: { type: Type.NUMBER, nullable: true },
                userConfirmedSave: { type: Type.BOOLEAN },
                assistantReply: { type: Type.STRING },
              },
              required: ['userConfirmedSave', 'assistantReply'],
            },
          },
        }),
        GEMINI_REQUEST_TIMEOUT_MS,
        'Gemini voice parse'
      );

      const rawJson = JSON.parse((response.text || '{}').trim());
      const validated = aiVoiceExtractionSchema.safeParse(rawJson);
      if (!validated.success) {
        return res.json(
          parseFieldUtteranceDeterministically({
            uid,
            transcript,
            currentDraft,
            activeCustomerId,
            customers: store.customers,
            jobs: store.jobs,
            existingRecommendations: store.recommendations,
            modeUsed: 'DEMO',
          })
        );
      }
      const parsed = validated.data;

      let matchResult = null;
      if (parsed.customerNameQuery && !activeCustomerId) {
        matchResult = matchCustomerByNameOrArea(
          parsed.customerNameQuery,
          store.customers,
          parsed.areaHint || undefined
        );
      }

      const selectedCustomer =
        (activeCustomerId && store.customers.find((c) => c.id === activeCustomerId)) ||
        (matchResult?.status === 'EXACT' ? matchResult.matches[0] : null);

      const mergedPartsTotal =
        parsed.partsTotal !== null && parsed.partsTotal !== undefined
          ? Number(parsed.partsTotal)
          : Number(currentDraft?.partsTotal || 0);
      const mergedLabour =
        parsed.labourCharge !== null && parsed.labourCharge !== undefined
          ? Number(parsed.labourCharge)
          : Number(currentDraft?.labourCharge || 0);
      const mergedOther =
        parsed.otherCharges !== null && parsed.otherCharges !== undefined
          ? Number(parsed.otherCharges)
          : Number(currentDraft?.otherCharges || 0);
      const mergedDiscount =
        parsed.discount !== null && parsed.discount !== undefined
          ? Number(parsed.discount)
          : Number(currentDraft?.discount || 0);

      const financials = calculateJobGrandTotal({
        partsTotal: mergedPartsTotal,
        labourCharge: mergedLabour,
        otherCharges: mergedOther,
        discount: mergedDiscount,
      });

      const warrantyDays =
        parsed.warrantyDays !== null && parsed.warrantyDays !== undefined
          ? Number(parsed.warrantyDays)
          : Number(currentDraft?.warrantyDays || 0);

      const nowIso = new Date().toISOString();
      const updatedDraft: Partial<ServiceJob> = {
        ...currentDraft,
        id: currentDraft?.id || `job_${Date.now()}`,
        ownerId: uid,
        customerId: selectedCustomer?.id || currentDraft?.customerId || '',
        customerName:
          selectedCustomer?.name ||
          (matchResult?.status === 'AMBIGUOUS' ? '' : parsed.customerNameQuery) ||
          currentDraft?.customerName ||
          '',
        customerArea: selectedCustomer?.area || currentDraft?.customerArea || '',
        equipment:
          parsed.equipment ||
          currentDraft?.equipment ||
          selectedCustomer?.equipmentSummary ||
          '',
        complaint: parsed.complaint || currentDraft?.complaint || '',
        diagnosis: parsed.diagnosis || currentDraft?.diagnosis || '',
        repairDetails: parsed.repairDetails || currentDraft?.repairDetails || '',
        partsSummary: parsed.partsSummary || currentDraft?.partsSummary || '',
        ...financials,
        warrantyDays,
        warrantyExpiresAt: calculateWarrantyExpiry(nowIso, warrantyDays),
        status: parsed.status || currentDraft?.status || 'DIAGNOSIS',
        verificationState: parsed.userConfirmedSave ? 'CONFIRMED' : 'INFERRED',
        confirmationStatus: parsed.userConfirmedSave ? 'PENDING_CONFIRMATION' : 'DRAFT',
        sourceTranscript: currentDraft?.sourceTranscript
          ? `${currentDraft.sourceTranscript}\n${transcript.trim()}`
          : transcript.trim(),
        sourceLanguage: parsed.sourceLanguage || 'EN',
        extractionConfidence: parsed.extractionConfidence ?? 0.9,
      };

      const historyJobs = selectedCustomer
        ? store.jobs.filter((j) => j.customerId === selectedCustomer.id)
        : [];

      const proactiveRecs = evaluateProactiveRules({
        ownerId: uid,
        customer: selectedCustomer,
        customerHistoryJobs: historyJobs,
        job: updatedDraft,
        existingRecommendations: store.recommendations,
        nowIso,
      });

      let replyText = parsed.assistantReply;
      if (matchResult?.status === 'AMBIGUOUS' && matchResult.disambiguationPrompt) {
        replyText = matchResult.disambiguationPrompt;
      }

      return res.json({
        draft: updatedDraft,
        customerMatch: matchResult,
        selectedCustomer,
        previousJobs: historyJobs,
        proactiveRecommendations: proactiveRecs,
        userConfirmedSave: Boolean(parsed.userConfirmedSave),
        assistantReply: replyText,
        sourceTranscript: transcript.trim(),
        sourceLanguage: parsed.sourceLanguage || 'EN',
        extractionConfidence: parsed.extractionConfidence ?? 0.9,
        modeUsed: 'LIVE_AI',
      });
    } catch {
      return res.json(
        parseFieldUtteranceDeterministically({
          uid,
          transcript,
          currentDraft,
          activeCustomerId,
          customers: store.customers,
          jobs: store.jobs,
          existingRecommendations: store.recommendations,
          modeUsed: 'DEMO',
        })
      );
    }
  });

  // 3. Jobs CRUD (GET /api/jobs, GET /api/jobs/:jobId, POST /api/jobs, PATCH /api/jobs/:jobId)
  app.get('/api/jobs', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = getOrInitUserStore(req.uid!);
    res.json({ jobs: store.jobs });
  });

  app.get('/api/jobs/:jobId', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = getOrInitUserStore(req.uid!);
    const job = store.jobs.find((j) => j.id === req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Job record not found.' });
    }
    return res.json({ job });
  });

  app.post('/api/jobs', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid!;
    const store = getOrInitUserStore(uid);
    const parsed = serviceJobCreateSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation failed for service job payload.',
        issues: parsed.error.issues,
      });
    }

    const body = parsed.data;
    const financials = calculateJobGrandTotal({
      partsTotal: body.parts?.length
        ? body.parts.reduce((acc, p) => acc + p.quantity * p.unitPrice, 0)
        : body.partsTotal,
      labourCharge: body.labourCharge,
      otherCharges: body.otherCharges,
      discount: body.discount,
    });

    const nowIso = new Date().toISOString();
    const newJob: ServiceJob = {
      id: body.id || `job_${Date.now()}`,
      ownerId: uid,
      customerId: body.customerId || `cust_${Date.now()}`,
      customerName: body.customerName,
      customerArea: body.customerArea,
      equipmentId: body.equipmentId,
      equipment: body.equipment,
      complaint: body.complaint,
      diagnosis: body.diagnosis,
      repairDetails: body.repairDetails,
      parts: body.parts,
      partsSummary: body.partsSummary,
      ...financials,
      warrantyDays: body.warrantyDays,
      warrantyExpiresAt: calculateWarrantyExpiry(nowIso, body.warrantyDays),
      status: body.status,
      verificationState: body.explicitConfirm ? 'CONFIRMED' : 'INFERRED',
      confirmationStatus: body.explicitConfirm ? 'CONFIRMED' : 'PENDING_CONFIRMATION',
      sourceTranscript: body.sourceTranscript,
      sourceLanguage: body.sourceLanguage,
      extractionConfidence: body.extractionConfidence ?? null,
      sourceReference: body.sourceReference || 'Technician Confirmed Record',
      syncState: 'SYNCED',
      createdAt: nowIso,
      updatedAt: nowIso,
      completedAt: body.status === 'COMPLETED' ? nowIso : undefined,
    };

    const existingIdx = store.jobs.findIndex((j) => j.id === newJob.id);
    if (existingIdx >= 0) {
      store.jobs[existingIdx] = newJob;
    } else {
      store.jobs.unshift(newJob);
    }

    const customer = store.customers.find((c) => c.id === newJob.customerId) || null;
    const customerHistory = store.jobs.filter(
      (j) => j.customerId === newJob.customerId && j.id !== newJob.id
    );
    const newRecs = evaluateProactiveRules({
      ownerId: uid,
      job: newJob,
      customer,
      customerHistoryJobs: customerHistory,
      allJobs: store.jobs,
      followUps: store.followups,
      existingRecommendations: store.recommendations,
      nowIso,
    });
    store.recommendations.unshift(...newRecs);

    return res.status(201).json({
      job: newJob,
      generatedRecommendations: newRecs,
    });
  });

  app.patch('/api/jobs/:jobId', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid!;
    const store = getOrInitUserStore(uid);
    const idx = store.jobs.findIndex((j) => j.id === req.params.jobId);
    if (idx < 0) {
      return res.status(404).json({ error: 'Job record not found.' });
    }

    const parsed = serviceJobPatchSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation failed for job update.',
        issues: parsed.error.issues,
      });
    }

    const current = store.jobs[idx];
    const patch = parsed.data;
    if (
      patch.status &&
      !canTransitionJobStatus(current.status, patch.status, Boolean(patch.explicitUnlockCompleted))
    ) {
      return res.status(409).json({
        error: 'Completed job status cannot be reverted without explicit technician unlock.',
      });
    }

    const financials = calculateJobGrandTotal({
      partsTotal: patch.partsTotal ?? current.partsTotal,
      labourCharge: patch.labourCharge ?? current.labourCharge,
      otherCharges: patch.otherCharges ?? current.otherCharges,
      discount: patch.discount ?? current.discount,
    });

    const warrantyDays = patch.warrantyDays ?? current.warrantyDays;
    const nowIso = new Date().toISOString();
    const updatedJob: ServiceJob = {
      ...current,
      ...patch,
      ...financials,
      warrantyDays,
      warrantyExpiresAt:
        patch.warrantyDays !== undefined
          ? calculateWarrantyExpiry(nowIso, warrantyDays)
          : current.warrantyExpiresAt,
      updatedAt: nowIso,
      completedAt:
        patch.status === 'COMPLETED' && !current.completedAt ? nowIso : current.completedAt,
    };

    store.jobs[idx] = updatedJob;
    return res.json({ job: updatedJob });
  });

  // 4. Customers endpoints (GET, POST, PATCH, history)
  app.get('/api/customers', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = getOrInitUserStore(req.uid!);
    res.json({ customers: store.customers });
  });

  app.post('/api/customers', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid!;
    const store = getOrInitUserStore(uid);
    const parsed = customerInputSchema.safeParse(req.body || {});
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation failed for customer payload.',
        issues: parsed.error.issues,
      });
    }
    const nowIso = new Date().toISOString();
    const c = parsed.data;
    const customer: Customer = {
      id: c.id || `cust_${Date.now()}`,
      ownerId: uid,
      name: c.name,
      normalizedName: normalizeCustomerName(c.name),
      phone: c.phone,
      area: c.area,
      address: c.address,
      equipmentSummary: c.equipmentSummary,
      notes: c.notes,
      totalJobs: 0,
      lastVisitDate: nowIso.split('T')[0],
      verificationState: 'CONFIRMED',
      syncState: 'SYNCED',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    store.customers.unshift(customer);
    return res.status(201).json({ customer });
  });

  app.get(
    '/api/customers/:customerId/history',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      const customer = store.customers.find((c) => c.id === req.params.customerId);
      if (!customer) {
        return res.status(404).json({ error: 'Customer not found.' });
      }
      const jobs = store.jobs.filter((j) => j.customerId === customer.id);
      const followups = store.followups.filter((f) => f.customerId === customer.id);
      const memories = store.memories.filter((m) => m.customerId === customer.id);
      const proactive = evaluateProactiveRules({
        ownerId: req.uid!,
        customer,
        customerHistoryJobs: jobs,
        followUps: followups,
        existingRecommendations: store.recommendations,
      });
      return res.json({
        customer,
        jobs,
        followups,
        memories,
        proactiveRecommendations: proactive,
      });
    }
  );

  // 5. POST /api/assistant/query — Grounded Contextual Memory Assistant
  app.post(
    '/api/assistant/query',
    verifyAuthMiddleware,
    async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = getOrInitUserStore(uid);
      const { question, jobsSnapshot, customersSnapshot, followupsSnapshot, memoriesSnapshot, mode } =
        req.body || {};

      if (!question || typeof question !== 'string' || !question.trim()) {
        return res.status(400).json({ error: 'question string is required.' });
      }

      if (Array.isArray(customersSnapshot) && customersSnapshot.length > 0) {
        store.customers = customersSnapshot;
      }
      if (Array.isArray(jobsSnapshot) && jobsSnapshot.length > 0) {
        store.jobs = jobsSnapshot;
      }
      if (Array.isArray(followupsSnapshot) && followupsSnapshot.length > 0) {
        store.followups = followupsSnapshot;
      }
      if (Array.isArray(memoriesSnapshot) && memoriesSnapshot.length > 0) {
        store.memories = memoriesSnapshot;
      }

      if (mode === 'DEMO' || !hasValidGeminiKey()) {
        return res.json(
          queryGroundedMemory({
            question,
            customers: store.customers,
            jobs: store.jobs,
            followups: store.followups,
            memories: store.memories,
            modeUsed: 'DEMO',
          })
        );
      }

      try {
        const ai = getGenAIClient();
        const groundingContext = {
          customers: store.customers,
          jobs: store.jobs,
          followups: store.followups,
          memories: store.memories,
        };

        const response = await withTimeout(
          ai.models.generateContent({
            model: GEMINI_TEXT_MODEL,
            contents: `You are KAAMNOTE, a grounded field-intelligence assistant for an independent technician in Kerala, India.
Answer the technician's question ONLY using the verified service records provided below.
Distinguish verified CONFIRMED records from INFERRED drafts.
If no matching information exists in the records, set confidence to "NO_MATCH" and list what is missing in missingOrUncertainInfo. Never invent records.

Verified Records JSON:
${JSON.stringify(groundingContext, null, 2)}

Technician Question: "${question}"`,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  answer: { type: Type.STRING },
                  sourceReferences: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        recordId: { type: Type.STRING },
                        recordType: {
                          type: Type.STRING,
                          enum: ['ServiceJob', 'Customer', 'FollowUp', 'MemoryItem'],
                        },
                        label: { type: Type.STRING },
                        verificationState: {
                          type: Type.STRING,
                          enum: ['CONFIRMED', 'INFERRED', 'UNCERTAIN'],
                        },
                      },
                      required: ['recordId', 'recordType', 'label'],
                    },
                  },
                  missingOrUncertainInfo: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  confidence: {
                    type: Type.STRING,
                    enum: ['CONFIRMED', 'INFERRED', 'NO_MATCH'],
                  },
                },
                required: ['answer', 'sourceReferences', 'confidence'],
              },
            },
          }),
          GEMINI_REQUEST_TIMEOUT_MS,
          'Gemini grounded memory query'
        );

        const rawJson = JSON.parse((response.text || '{}').trim());
        const validated = groundedAssistantResponseSchema.safeParse(rawJson);
        if (!validated.success) {
          return res.json(
            queryGroundedMemory({
              question,
              customers: store.customers,
              jobs: store.jobs,
              followups: store.followups,
              memories: store.memories,
              modeUsed: 'DEMO',
            })
          );
        }
        return res.json({ ...validated.data, modeUsed: 'LIVE_AI' });
      } catch {
        return res.json(
          queryGroundedMemory({
            question,
            customers: store.customers,
            jobs: store.jobs,
            followups: store.followups,
            memories: store.memories,
            modeUsed: 'DEMO',
          })
        );
      }
    }
  );

  // 6. Follow-Ups endpoints
  app.get('/api/followups', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = getOrInitUserStore(req.uid!);
    res.json({ followups: store.followups });
  });

  app.post(
    '/api/followups/:id/complete',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      const fu = store.followups.find((f) => f.id === req.params.id);
      if (!fu) {
        return res.status(404).json({ error: 'Follow-up not found.' });
      }
      fu.status = 'COMPLETED';
      fu.updatedAt = new Date().toISOString();
      return res.json({ followup: fu });
    }
  );

  app.post(
    '/api/followups/:id/snooze',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      const fu = store.followups.find((f) => f.id === req.params.id);
      if (!fu) {
        return res.status(404).json({ error: 'Follow-up not found.' });
      }
      const parsed = snoozeDaysSchema.safeParse(req.body || {});
      const days = parsed.success ? parsed.data.days : 3;
      const nextDue = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
      fu.status = 'SNOOZED';
      fu.snoozedUntil = nextDue;
      fu.dueDate = nextDue;
      fu.updatedAt = new Date().toISOString();
      return res.json({ followup: fu });
    }
  );

  // 7. Recommendations endpoints (list, resolve, dismiss, snooze)
  app.get(
    '/api/recommendations',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      res.json({ recommendations: store.recommendations });
    }
  );

  app.post(
    '/api/recommendations/:id/resolve',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      const rec = store.recommendations.find((r) => r.id === req.params.id);
      if (!rec) {
        return res.status(404).json({ error: 'Recommendation not found.' });
      }
      const nowIso = new Date().toISOString();
      rec.state = 'RESOLVED';
      rec.resolvedAt = nowIso;
      rec.updatedAt = nowIso;
      return res.json({ recommendation: rec });
    }
  );

  app.post(
    '/api/recommendations/:id/dismiss',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      const rec = store.recommendations.find((r) => r.id === req.params.id);
      if (!rec) {
        return res.status(404).json({ error: 'Recommendation not found.' });
      }
      rec.state = 'DISMISSED';
      rec.updatedAt = new Date().toISOString();
      return res.json({ recommendation: rec });
    }
  );

  app.post(
    '/api/recommendations/:id/snooze',
    verifyAuthMiddleware,
    (req: AuthenticatedRequest, res: Response) => {
      const store = getOrInitUserStore(req.uid!);
      const rec = store.recommendations.find((r) => r.id === req.params.id);
      if (!rec) {
        return res.status(404).json({ error: 'Recommendation not found.' });
      }
      const parsed = snoozeDaysSchema.safeParse(req.body || {});
      const days = parsed.success ? parsed.data.days : 1;
      const nowIso = new Date().toISOString();
      rec.state = 'SNOOZED';
      rec.cooldownUntil = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      rec.updatedAt = nowIso;
      return res.json({ recommendation: rec });
    }
  );

  // 8. Demo reset endpoint
  app.post('/api/demo/reset', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = resetUserStore(req.uid!);
    res.json({
      reset: true,
      counts: {
        customers: store.customers.length,
        jobs: store.jobs.length,
        followups: store.followups.length,
        recommendations: store.recommendations.length,
      },
    });
  });

  const server = http.createServer(app);

  // Bidirectional WebSocket server for Gemini Live Voice Session (/api/live/ws)
  const wss = new WebSocketServer({ noServer: true });
  const viteHmrFallbackWss = new WebSocketServer({ noServer: true });

  viteHmrFallbackWss.on('connection', (ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'connected' }));
    }
  });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    if (url.pathname === '/api/live/ws') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      viteHmrFallbackWss.handleUpgrade(request, socket, head, (ws) => {
        viteHmrFallbackWss.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', async (clientWs: WebSocket, request: http.IncomingMessage) => {
    const url = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    const token = url.searchParams.get('token');
    let uid = url.searchParams.get('uid') || 'demo_technician_kerala';

    if (token) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        uid = decoded.uid;
      } catch {
        // Keep fallback uid only if demo mode / invalid preview token
      }
    }

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    // Never pretend Live AI works when GEMINI_API_KEY is unconfigured
    if (!hasValidGeminiKey()) {
      sendToClient({
        type: 'ERROR',
        code: 'LIVE_AI_NOT_CONFIGURED',
        message: 'Live AI credentials not configured — running in Demo Mode',
      });
      clientWs.close(1000, 'Live AI credentials not configured');
      return;
    }

    const store = getOrInitUserStore(uid);
    const executedToolCallIds = new Set<string>();
    const pendingToolCallIds = new Set<string>();
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

    try {
      const ai = getGenAIClient('v1beta');
      const customerSummary = store.customers
        .map((c) => `${c.name} (${c.area}, ID: ${c.id}, Equip: ${c.equipmentSummary})`)
        .join('; ');

      liveSession = await withTimeout(
        ai.live.connect({
          model: GEMINI_LIVE_MODEL,
          config: {
            responseModalities: [Modality.AUDIO],
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: 'Zephyr',
                },
              },
            },
            tools: [
              {
                functionDeclarations: [
                  lookupCustomerTool,
                  updateJobDraftTool,
                  queryServiceMemoryTool,
                  requestSaveConfirmationTool,
                ],
              },
            ],
            systemInstruction: `You are KAAMNOTE, a Voice-First Proactive Field Intelligence Companion for independent technicians in Kerala, India.
You understand English, Malayalam, and Malayalam-English code-switching (Manglish).
Known Customers for this technician: ${customerSummary}.
Core operating rules:
1. Be concise, warm, practical, and respectful of a technician working with tools in hand.
2. When a technician mentions a customer name like "Anil", ALWAYS call lookupCustomer first. If multiple match, ask which one they are visiting.
3. When the customer is identified, mention relevant previous service and ask if they want to review it or diagnose first.
4. Call updateJobDraft whenever the technician reports a complaint, diagnosis, parts cost, labour charge, or warranty period.
5. Never invent missing prices, parts, or warranty periods. Financial totals are calculated deterministically by TypeScript.
6. Before saving a completed job, state the calculated total in rupees and ask for confirmation ("Your job is ready. Shall I save it?"). When the technician says yes, call requestSaveConfirmation.`,
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              const content = message.serverContent;

              if (content?.inputTranscription?.text) {
                sendToClient({
                  type: 'INPUT_TRANSCRIPTION',
                  text: content.inputTranscription.text,
                });
              }

              if (content?.outputTranscription?.text) {
                sendToClient({
                  type: 'OUTPUT_TRANSCRIPTION',
                  text: content.outputTranscription.text,
                });
              }

              for (const part of content?.modelTurn?.parts ?? []) {
                if (part.inlineData?.data) {
                  sendToClient({
                    type: 'AUDIO_OUT',
                    audio: part.inlineData.data,
                  });
                }
              }

              if (content?.interrupted) {
                sendToClient({ type: 'INTERRUPTED' });
              }

              if (content?.turnComplete) {
                sendToClient({ type: 'TURN_COMPLETE' });
              }

              if (message.goAway) {
                sendToClient({
                  type: 'GO_AWAY',
                  timeLeft: message.goAway.timeLeft,
                });
              }

              if (message.toolCallCancellation?.ids?.length) {
                for (const cancelledId of message.toolCallCancellation.ids) {
                  pendingToolCallIds.delete(cancelledId);
                }
                sendToClient({
                  type: 'TOOL_CALL_CANCELLED',
                  ids: message.toolCallCancellation.ids,
                });
              }

              const functionCalls = message.toolCall?.functionCalls ?? [];
              if (functionCalls.length > 0 && liveSession) {
                // Gate realtime audio input while tool calls are pending (prevents Live API 1008 policy drop)
                for (const call of functionCalls) {
                  const cid = call.id || `${call.name}_${Date.now()}`;
                  pendingToolCallIds.add(cid);
                }

                for (const call of functionCalls) {
                  const callId = call.id || `${call.name}_${Date.now()}`;
                  if (executedToolCallIds.has(callId)) {
                    pendingToolCallIds.delete(callId);
                    continue;
                  }
                  executedToolCallIds.add(callId);

                  sendToClient({
                    type: 'TOOL_CALL_START',
                    id: callId,
                    name: call.name,
                    args: call.args,
                  });

                  let toolResult: Record<string, unknown> = { status: 'ok' };
                  const args = (call.args || {}) as Record<string, unknown>;

                  if (call.name === 'lookupCustomer') {
                    const queryName = String(args.customerName || '');
                    const areaHint = args.areaHint ? String(args.areaHint) : undefined;
                    const match = matchCustomerByNameOrArea(queryName, store.customers, areaHint);
                    if (match.status === 'EXACT') {
                      const cust = match.matches[0];
                      const prevJobs = store.jobs.filter((j) => j.customerId === cust.id);
                      toolResult = {
                        matchStatus: 'EXACT',
                        customer: cust,
                        previousJobs: prevJobs,
                      };
                    } else if (match.status === 'AMBIGUOUS') {
                      toolResult = {
                        matchStatus: 'AMBIGUOUS',
                        candidates: match.matches,
                        disambiguationPrompt: match.disambiguationPrompt,
                      };
                    } else {
                      toolResult = {
                        matchStatus: 'NONE',
                        message: `No existing customer named ${queryName}. A new customer profile can be created.`,
                      };
                    }
                  } else if (call.name === 'updateJobDraft') {
                    const totals = calculateJobGrandTotal({
                      partsTotal: Number(args.partsTotal) || 0,
                      labourCharge: Number(args.labourCharge) || 0,
                      otherCharges: 0,
                      discount: 0,
                    });
                    const warrantyDays = Number(args.warrantyDays) || 0;
                    toolResult = {
                      calculatedFinancials: totals,
                      warrantyDays,
                      warrantyExpiresAt: calculateWarrantyExpiry(
                        new Date().toISOString(),
                        warrantyDays
                      ),
                      draftUpdated: true,
                    };
                  } else if (call.name === 'queryServiceMemory') {
                    const q = String(args.query || '').trim();
                    const cName = String(args.customerName || '').trim();
                    const grounded = queryGroundedMemory({
                      question: cName ? `${cName} ${q}` : q,
                      customers: store.customers,
                      jobs: store.jobs,
                      followups: store.followups,
                      memories: store.memories,
                      modeUsed: 'LIVE_AI',
                    });
                    toolResult = {
                      answer: grounded.answer,
                      confidence: grounded.confidence,
                      sourceReferences: grounded.sourceReferences,
                      missingOrUncertainInfo: grounded.missingOrUncertainInfo || [],
                    };
                  } else if (call.name === 'requestSaveConfirmation') {
                    toolResult = {
                      stagedForTechnicianApproval: true,
                      message: 'Job confirmation card opened for technician approval.',
                    };
                  }

                  sendToClient({
                    type: 'TOOL_CALL_RESULT',
                    id: callId,
                    name: call.name,
                    args: call.args,
                    result: toolResult,
                  });

                  try {
                    liveSession.sendToolResponse({
                      functionResponses: [
                        {
                          id: call.id,
                          name: call.name,
                          response: { result: toolResult },
                        },
                      ],
                    });
                  } finally {
                    pendingToolCallIds.delete(callId);
                  }
                }
              }
            },
            onerror: (err: unknown) => {
              sendToClient({
                type: 'ERROR',
                code: 'LIVE_SESSION_UPSTREAM_ERROR',
                message: err instanceof Error ? err.message : 'Gemini Live session error',
              });
            },
            onclose: () => {
              sendToClient({ type: 'SESSION_CLOSED' });
            },
          },
        }),
        GEMINI_REQUEST_TIMEOUT_MS,
        'Gemini Live connect'
      );

      sendToClient({
        type: 'SESSION_READY',
        model: GEMINI_LIVE_MODEL,
        mode: 'LIVE_AI',
      });
    } catch (err) {
      sendToClient({
        type: 'ERROR',
        code: 'LIVE_CONNECT_FAILED',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to establish Gemini Live session. Falling back to Demo Mode.',
      });
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'SYNC_CONTEXT') {
          if (Array.isArray(msg.customers)) store.customers = msg.customers;
          if (Array.isArray(msg.jobs)) store.jobs = msg.jobs;
          if (Array.isArray(msg.followups)) store.followups = msg.followups;
          return;
        }

        if (!liveSession) return;
        // Gate realtime inputs while tool call responses are in-flight
        if (pendingToolCallIds.size > 0) return;

        if (msg.type === 'AUDIO_IN' && msg.audio) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
        } else if (msg.type === 'TEXT_IN' && msg.text) {
          liveSession.sendRealtimeInput({
            text: String(msg.text),
          });
        }
      } catch (e) {
        console.error('Error processing client WS message:', e);
      }
    });

    clientWs.on('close', () => {
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Ignore close error
        }
        liveSession = null;
      }
    });
  });

  // Frontend middleware / static serving
  const distPath = path.resolve(process.cwd(), 'dist');
  const shouldServeStatic =
    options.serveStaticDist ?? (process.env.NODE_ENV === 'production' && fs.existsSync(distPath));

  if (options.enableVite && !shouldServeStatic) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (shouldServeStatic && fs.existsSync(distPath)) {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  return { app, server, wss };
}
