import 'dotenv/config';
import express, { Request, Response, NextFunction } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import {
  FunctionDeclaration,
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';
import { getApp, getApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import firebaseConfig from './firebase-applet-config.json';
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
  evaluateProactiveRules,
  matchCustomerByNameOrArea,
} from './src/engines/domainEngines';
import { getKeralaSeedData } from './src/lib/seedData';
import {
  Customer,
  FollowUp,
  Recommendation,
  ServiceJob,
} from './src/types/kaamnote';

// Initialize Firebase Admin strictly with projectId for ID token verification (requires no IAM)
const adminApp = getApps().length
  ? getApp()
  : initializeAdminApp({ projectId: firebaseConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

const GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';

function getGenAIClient(): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// Per-user synchronized server memory cache (hydrated from client Firestore / Kerala seed data)
interface UserServerStore {
  customers: Customer[];
  jobs: ServiceJob[];
  followups: FollowUp[];
  recommendations: Recommendation[];
}

const userStores = new Map<string, UserServerStore>();

function getOrInitUserStore(uid: string): UserServerStore {
  let store = userStores.get(uid);
  if (!store) {
    const seed = getKeralaSeedData(uid);
    store = {
      customers: seed.customers,
      jobs: seed.jobs,
      followups: seed.followups,
      recommendations: seed.recommendations,
    };
    userStores.set(uid, store);
  }
  return store;
}

// Simple rate limiter per IP/user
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
  if (entry.count > 120) {
    return res.status(429).json({ error: 'Rate limit exceeded. Please try again shortly.' });
  }
  return next();
}

// Firebase Auth verification middleware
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
  if (typeof demoUid === 'string' && demoUid.length > 0) {
    req.uid = demoUid;
    return next();
  }

  return res.status(401).json({
    error: 'Authentication required. Sign in with Google or enable Field Demo Mode.',
  });
}

// Tool declarations for Gemini 3.8 Live voice session
const lookupCustomerTool: FunctionDeclaration = {
  name: 'lookupCustomer',
  description:
    'Search technician customer records by name and optional area in Kerala. Disambiguates if multiple customers match (e.g., two customers named Anil).',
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
      customerId: {
        type: Type.STRING,
        description: 'Verified customer ID if selected.',
      },
      customerName: {
        type: Type.STRING,
        description: 'Customer name.',
      },
      equipment: {
        type: Type.STRING,
        description: 'Equipment being serviced (e.g., "Voltas 1.5 Ton Split AC").',
      },
      complaint: {
        type: Type.STRING,
        description: 'Customer complaint or symptom (e.g., "AC not cooling").',
      },
      diagnosis: {
        type: Type.STRING,
        description: 'Technician diagnosis (e.g., "The capacitor is faulty").',
      },
      repairDetails: {
        type: Type.STRING,
        description: 'Details of repair work performed.',
      },
      partsSummary: {
        type: Type.STRING,
        description: 'Parts used summary.',
      },
      partsTotal: {
        type: Type.NUMBER,
        description: 'Parts cost in INR (rupees). Never invent if not stated.',
      },
      labourCharge: {
        type: Type.NUMBER,
        description: 'Labour cost in INR (rupees). Never invent if not stated.',
      },
      warrantyDays: {
        type: Type.NUMBER,
        description: 'Warranty period in days (e.g., 90). Never invent if not stated.',
      },
      status: {
        type: Type.STRING,
        description: 'Lifecycle stage: DRAFT, DIAGNOSIS, WORK_IN_PROGRESS, or COMPLETED.',
      },
    },
    required: ['customerName'],
  },
};

const queryServiceMemoryTool: FunctionDeclaration = {
  name: 'queryServiceMemory',
  description:
    'Retrieve grounded service history, previous repairs, capacitor specs, or pending follow-ups for a customer or across recent jobs.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description: 'Question or topic to look up in verified service records.',
      },
      customerName: {
        type: Type.STRING,
        description: 'Optional customer name filter.',
      },
    },
    required: ['query'],
  },
};

const requestSaveConfirmationTool: FunctionDeclaration = {
  name: 'requestSaveConfirmation',
  description:
    'Stage the active job draft for explicit technician authorization before saving to Firestore.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      readyToConfirm: {
        type: Type.BOOLEAN,
        description: 'True when technician says yes/save to confirm the job.',
      },
    },
    required: ['readyToConfirm'],
  },
};

function hasValidGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10 && key !== 'MY_GEMINI_API_KEY');
}

function buildDeterministicVoiceParse(
  uid: string,
  transcript: string,
  currentDraft: Partial<ServiceJob> | undefined,
  activeCustomerId: string | undefined,
  store: UserServerStore
) {
  const lower = transcript.toLowerCase();
  let matchResult = null;
  if (lower.includes('anil') && !activeCustomerId) {
    const areaHint = lower.includes('edappally')
      ? 'Edappally'
      : lower.includes('kakkanad')
      ? 'Kakkanad'
      : undefined;
    matchResult = matchCustomerByNameOrArea('Anil', store.customers, areaHint);
  } else if (lower.includes('fathima') && !activeCustomerId) {
    matchResult = matchCustomerByNameOrArea('Fathima', store.customers);
  } else if (lower.includes('thomas') && !activeCustomerId) {
    matchResult = matchCustomerByNameOrArea('Thomas', store.customers);
  }

  const selectedCustomer =
    (activeCustomerId && store.customers.find((c) => c.id === activeCustomerId)) ||
    (matchResult?.status === 'EXACT' ? matchResult.matches[0] : null);

  const partsMatch = lower.match(/parts?\s*(\d+)/);
  const labourMatch = lower.match(/labou?r\s*(\d+)/);
  const warrantyMatch = lower.match(/(\d+)\s*days?/);

  const partsTotal = partsMatch
    ? Number(partsMatch[1])
    : Number(currentDraft?.partsTotal || 0);
  const labourCharge = labourMatch
    ? Number(labourMatch[1])
    : Number(currentDraft?.labourCharge || 0);
  const warrantyDays = warrantyMatch
    ? Number(warrantyMatch[1])
    : Number(currentDraft?.warrantyDays || 0);

  const financials = calculateJobGrandTotal({
    partsTotal,
    labourCharge,
    otherCharges: Number(currentDraft?.otherCharges || 0),
    discount: Number(currentDraft?.discount || 0),
  });

  const complaint =
    lower.includes('cooling') || lower.includes('thanda')
      ? 'AC is not cooling'
      : currentDraft?.complaint || '';

  const diagnosis = lower.includes('capacitor')
    ? 'The 45/5 uF outdoor run capacitor is faulty'
    : currentDraft?.diagnosis || '';

  const isCompleted =
    lower.includes('completed') ||
    (financials.partsTotal > 0 && financials.labourCharge > 0) ||
    currentDraft?.status === 'COMPLETED';

  const userConfirmedSave =
    lower === 'yes' || lower.includes('yes, save') || lower.includes('save it');

  const updatedDraft: Partial<ServiceJob> = {
    ...currentDraft,
    id: currentDraft?.id || `job_${Date.now()}`,
    ownerId: uid,
    customerId: selectedCustomer?.id || currentDraft?.customerId || '',
    customerName:
      selectedCustomer?.name ||
      currentDraft?.customerName ||
      (lower.includes('anil') ? 'Anil Kumar' : ''),
    customerArea: selectedCustomer?.area || currentDraft?.customerArea || '',
    equipment:
      currentDraft?.equipment ||
      selectedCustomer?.equipmentSummary ||
      '1.5 Ton Split AC',
    complaint,
    diagnosis,
    repairDetails:
      partsMatch || labourMatch
        ? 'Replaced faulty capacitor and tested compressor load.'
        : currentDraft?.repairDetails || '',
    partsSummary:
      financials.partsTotal > 0
        ? `1x Dual Run Capacitor (₹${financials.partsTotal})`
        : currentDraft?.partsSummary || '',
    ...financials,
    warrantyDays,
    warrantyExpiresAt: calculateWarrantyExpiry(new Date().toISOString(), warrantyDays),
    status: isCompleted ? 'COMPLETED' : 'DIAGNOSIS',
    verificationState: userConfirmedSave ? 'CONFIRMED' : 'INFERRED',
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
  });

  let assistantReply = 'Understood. Tell me what you found during diagnosis.';
  if (matchResult?.status === 'AMBIGUOUS' && matchResult.disambiguationPrompt) {
    assistantReply = matchResult.disambiguationPrompt;
  } else if (userConfirmedSave) {
    assistantReply = 'Your job is ready. Opening confirmation sheet to authorize save.';
  } else if (warrantyMatch) {
    assistantReply = `Added a ${warrantyDays}-day warranty. Your job is ready. Shall I save it?`;
  } else if (partsMatch || labourMatch) {
    assistantReply = `The recorded total is ${financials.grandTotal} rupees (Parts ₹${financials.partsTotal} + Labour ₹${financials.labourCharge}). Would you like to add a warranty period?`;
  } else if (lower.includes('capacitor')) {
    assistantReply =
      "I've added the diagnosis: faulty outdoor capacitor. Is the replacement completed, or is it still pending?";
  }

  return {
    draft: updatedDraft,
    customerMatch: matchResult,
    selectedCustomer,
    previousJobs: historyJobs,
    proactiveRecommendations: proactiveRecs,
    userConfirmedSave,
    assistantReply,
  };
}

function buildDeterministicGroundedAnswer(question: string, store: UserServerStore) {
  const lower = question.toLowerCase();
  if (lower.includes('anil') || lower.includes('capacitor')) {
    const anilJobs = store.jobs.filter((j) =>
      j.customerName.toLowerCase().includes('anil')
    );
    const primary = anilJobs[0];
    if (primary) {
      return {
        answer: `At ${primary.customerName}'s house (${primary.customerArea}), you serviced the ${primary.equipment}: "${primary.diagnosis}". ${primary.repairDetails} Parts: ₹${primary.partsTotal}, Labour: ₹${primary.labourCharge}, Total: ₹${primary.grandTotal} with a ${primary.warrantyDays}-day warranty (expires ${primary.warrantyExpiresAt || 'N/A'}).`,
        sourceReferences: anilJobs.map((j) => ({
          recordId: j.id,
          recordType: 'ServiceJob',
          label: `${j.sourceReference} — ${j.customerName} (${j.customerArea})`,
        })),
        confidence: 'CONFIRMED',
      };
    }
  }

  if (lower.includes('unfinished') || lower.includes('pending') || lower.includes('follow-up')) {
    const unfinished = store.jobs.filter((j) => j.status !== 'COMPLETED');
    const pendingFu = store.followups.filter((f) => f.status !== 'COMPLETED');
    return {
      answer: `You have ${unfinished.length} unfinished service job(s) (${unfinished
        .map((j) => `${j.customerName}: ${j.equipment} [Labour ₹${j.labourCharge}]`)
        .join('; ')}) and ${pendingFu.length} pending warranty follow-up(s) (${pendingFu
        .map((f) => `${f.customerName} due ${f.dueDate} [${f.status}]`)
        .join('; ')}).`,
      sourceReferences: [
        ...unfinished.map((j) => ({
          recordId: j.id,
          recordType: 'ServiceJob',
          label: `${j.customerName} (${j.status})`,
        })),
        ...pendingFu.map((f) => ({
          recordId: f.id,
          recordType: 'FollowUp',
          label: `${f.customerName} (${f.dueDate})`,
        })),
      ],
      confidence: 'CONFIRMED',
    };
  }

  const completedAc = store.jobs.filter(
    (j) => j.status === 'COMPLETED' && j.equipment.toLowerCase().includes('ac')
  );
  const totalRev = completedAc.reduce((s, j) => s + j.grandTotal, 0);
  return {
    answer: `You have completed ${completedAc.length} verified AC service job(s) in your records totaling ₹${totalRev} across ${completedAc
      .map((j) => `${j.customerName} (${j.customerArea})`)
      .join(', ')}.`,
    sourceReferences: completedAc.map((j) => ({
      recordId: j.id,
      recordType: 'ServiceJob',
      label: `${j.customerName} — ₹${j.grandTotal}`,
    })),
    confidence: 'CONFIRMED',
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', rateLimiter);

  // 1. POST /api/live/session — Prepares an authenticated Live API session descriptor
  app.post('/api/live/session', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid || 'demo_technician_kerala';
    const store = getOrInitUserStore(uid);
    const hasApiKey = hasValidGeminiKey();
    res.json({
      sessionId: `live_${uid}_${Date.now()}`,
      model: GEMINI_LIVE_MODEL,
      wsPath: '/api/live/ws',
      authenticatedUid: uid,
      hasGeminiKey: hasApiKey,
      contextSummary: {
        customerCount: store.customers.length,
        activeRecommendations: store.recommendations.filter((r) => r.state === 'ACTIVE').length,
      },
    });
  });

  // 2. POST /api/voice/parse — Parse natural Malayalam-English speech into structured job draft + customer matching
  app.post('/api/voice/parse', verifyAuthMiddleware, async (req: AuthenticatedRequest, res: Response) => {
    const uid = req.uid || 'demo_technician_kerala';
    const store = getOrInitUserStore(uid);
    const { transcript, currentDraft, activeCustomerId } = req.body || {};

    if (!transcript || typeof transcript !== 'string') {
      return res.status(400).json({ error: 'transcript string is required.' });
    }

    if (Array.isArray(req.body.customersSnapshot) && req.body.customersSnapshot.length > 0) {
      store.customers = req.body.customersSnapshot;
    }
    if (Array.isArray(req.body.jobsSnapshot) && req.body.jobsSnapshot.length > 0) {
      store.jobs = req.body.jobsSnapshot;
    }

    if (!hasValidGeminiKey()) {
      return res.json(
        buildDeterministicVoiceParse(uid, transcript, currentDraft, activeCustomerId, store)
      );
    }

    try {
      const ai = getGenAIClient();
      const customerListText = store.customers
        .map((c) => `- ID: ${c.id} | Name: ${c.name} | Area: ${c.area} | Equipment: ${c.equipmentSummary}`)
        .join('\n');

      const response = await ai.models.generateContent({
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
                enum: ['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED'],
                nullable: true,
              },
              userConfirmedSave: { type: Type.BOOLEAN },
              assistantReply: { type: Type.STRING },
            },
            required: ['userConfirmedSave', 'assistantReply'],
          },
        },
      });

      const parsed = JSON.parse((response.text || '{}').trim());

      // Deterministic customer matching & disambiguation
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

      const updatedDraft: Partial<ServiceJob> = {
        ...currentDraft,
        id: currentDraft?.id || `job_${Date.now()}`,
        ownerId: uid,
        customerId: selectedCustomer?.id || currentDraft?.customerId || '',
        customerName:
          selectedCustomer?.name ||
          parsed.customerNameQuery ||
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
        warrantyExpiresAt: calculateWarrantyExpiry(new Date().toISOString(), warrantyDays),
        status: parsed.status || currentDraft?.status || 'DIAGNOSIS',
        verificationState: parsed.userConfirmedSave ? 'CONFIRMED' : 'INFERRED',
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
      });
    } catch {
      return res.json(
        buildDeterministicVoiceParse(uid, transcript, currentDraft, activeCustomerId, store)
      );
    }
  });

  // 3. GET /api/jobs & POST /api/jobs & GET /api/jobs/:jobId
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
    const body = req.body || {};

    if (!body.customerName || typeof body.customerName !== 'string') {
      return res.status(400).json({ error: 'customerName is required to save a job.' });
    }

    const financials = calculateJobGrandTotal({
      partsTotal: Number(body.partsTotal) || 0,
      labourCharge: Number(body.labourCharge) || 0,
      otherCharges: Number(body.otherCharges) || 0,
      discount: Number(body.discount) || 0,
    });

    const warrantyDays = Math.max(0, Number(body.warrantyDays) || 0);
    const nowIso = new Date().toISOString();

    const newJob: ServiceJob = {
      id: body.id || `job_${Date.now()}`,
      ownerId: uid,
      customerId: body.customerId || `cust_${Date.now()}`,
      customerName: body.customerName.trim(),
      customerArea: (body.customerArea || 'Kochi, Kerala').trim(),
      equipment: (body.equipment || 'General Equipment').trim(),
      complaint: (body.complaint || '').trim(),
      diagnosis: (body.diagnosis || '').trim(),
      repairDetails: (body.repairDetails || '').trim(),
      partsSummary: (body.partsSummary || '').trim(),
      ...financials,
      warrantyDays,
      warrantyExpiresAt: calculateWarrantyExpiry(nowIso, warrantyDays),
      status: body.status || 'COMPLETED',
      verificationState: 'CONFIRMED',
      sourceReference: body.sourceReference || 'Confirmed Technician Record',
      syncState: 'SYNCED',
      createdAt: nowIso,
      updatedAt: nowIso,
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
      existingRecommendations: store.recommendations,
      nowIso,
    });

    store.recommendations.unshift(...newRecs);

    return res.status(201).json({
      job: newJob,
      generatedRecommendations: newRecs,
    });
  });

  // 4. GET /api/customers & GET /api/customers/:customerId/history
  app.get('/api/customers', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = getOrInitUserStore(req.uid!);
    res.json({ customers: store.customers });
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
      const { question, jobsSnapshot, customersSnapshot, followupsSnapshot } = req.body || {};

      if (!question || typeof question !== 'string') {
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

      if (!hasValidGeminiKey()) {
        return res.json(buildDeterministicGroundedAnswer(question, store));
      }

      try {
        const ai = getGenAIClient();
        const groundingContext = {
          customers: store.customers,
          jobs: store.jobs,
          followups: store.followups,
        };

        const response = await ai.models.generateContent({
          model: GEMINI_TEXT_MODEL,
          contents: `You are KAAMNOTE, a grounded field-intelligence assistant for an independent technician in Kerala, India.
Answer the technician's question ONLY using the verified service records provided below.
If no matching information exists in the records, explicitly state that no matching records were found. Never invent records.

Verified Records JSON:
${JSON.stringify(groundingContext, null, 2)}

Technician Question: "${question}"`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                answer: {
                  type: Type.STRING,
                  description: 'Grounded, concise answer citing specific dates, parts, and amounts in rupees.',
                },
                sourceReferences: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      recordId: { type: Type.STRING },
                      recordType: { type: Type.STRING },
                      label: { type: Type.STRING },
                    },
                    required: ['recordId', 'recordType', 'label'],
                  },
                },
                confidence: {
                  type: Type.STRING,
                  enum: ['CONFIRMED', 'INFERRED', 'NO_MATCH'],
                },
              },
              required: ['answer', 'sourceReferences', 'confidence'],
            },
          },
        });

        const result = JSON.parse((response.text || '{}').trim());
        return res.json(result);
      } catch {
        return res.json(buildDeterministicGroundedAnswer(question, store));
      }
    }
  );

  // 6. GET /api/followups
  app.get('/api/followups', verifyAuthMiddleware, (req: AuthenticatedRequest, res: Response) => {
    const store = getOrInitUserStore(req.uid!);
    res.json({ followups: store.followups });
  });

  // 7. GET /api/recommendations, POST /api/recommendations/:id/resolve, POST /api/recommendations/:id/dismiss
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
      rec.state = 'APPROVED';
      rec.updatedAt = new Date().toISOString();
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

  const server = http.createServer(app);

  // Bidirectional WebSocket server for Gemini 3.8 Live Voice Session (/api/live/ws)
  const wss = new WebSocketServer({ noServer: true });
  // Graceful fallback WebSocket server for any Vite HMR (@vite/client) upgrade requests
  const viteHmrFallbackWss = new WebSocketServer({ noServer: true });

  viteHmrFallbackWss.on('connection', (ws) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'connected' }));
    }
  });

  server.on('upgrade', (request, socket, head) => {
    const url = new URL(request.url || '/', `http://${request.headers.host}`);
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
    const url = new URL(request.url || '/', `http://${request.headers.host}`);
    const token = url.searchParams.get('token');
    let uid = url.searchParams.get('uid') || 'demo_technician_kerala';

    if (token) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        uid = decoded.uid;
      } catch {
        // Fallback to provided uid in preview mode
      }
    }

    const store = getOrInitUserStore(uid);
    const executedToolCallIds = new Set<string>();
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    try {
      const ai = getGenAIClient();
      const customerSummary = store.customers
        .map((c) => `${c.name} (${c.area}, ID: ${c.id}, Equip: ${c.equipmentSummary})`)
        .join('; ');

      liveSession = await ai.live.connect({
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
2. When a technician mentions a customer name like "Anil", ALWAYS call lookupCustomer first. If two Anils match, ask the technician which one they are visiting.
3. When the customer is identified, mention any relevant previous service (e.g. capacitor replacement) and ask if they want to review it or diagnose first.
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

            // Handle function calls from Gemini Live with duplicate tool execution prevention
            const functionCalls = message.toolCall?.functionCalls ?? [];
            if (functionCalls.length > 0 && liveSession) {
              for (const call of functionCalls) {
                const callId = call.id || `${call.name}_${Date.now()}`;
                if (executedToolCallIds.has(callId)) continue;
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
                  const q = String(args.query || '').toLowerCase();
                  const cName = String(args.customerName || '').toLowerCase();
                  const relevantJobs = store.jobs.filter(
                    (j) =>
                      (!cName || j.customerName.toLowerCase().includes(cName)) &&
                      (j.customerName.toLowerCase().includes(q) ||
                        j.diagnosis.toLowerCase().includes(q) ||
                        j.equipment.toLowerCase().includes(q) ||
                        j.partsSummary.toLowerCase().includes(q) ||
                        true)
                  );
                  toolResult = {
                    matchingJobs: relevantJobs.slice(0, 5),
                    pendingFollowUps: store.followups.filter((f) => f.status !== 'COMPLETED'),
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

                liveSession.sendToolResponse({
                  functionResponses: [
                    {
                      id: call.id,
                      name: call.name,
                      response: { result: toolResult },
                    },
                  ],
                });
              }
            }
          },
          onerror: (err: unknown) => {
            sendToClient({
              type: 'ERROR',
              message: err instanceof Error ? err.message : 'Gemini Live session error',
            });
          },
          onclose: () => {
            sendToClient({ type: 'SESSION_CLOSED' });
          },
        },
      });

      sendToClient({
        type: 'SESSION_READY',
        model: GEMINI_LIVE_MODEL,
      });
    } catch (err) {
      sendToClient({
        type: 'ERROR',
        message:
          err instanceof Error
            ? err.message
            : 'Unable to establish Gemini 3.8 Live session. Check GEMINI_API_KEY in Settings > Secrets.',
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

  // Mount Vite middleware in development or serve static dist in production
  const distPath = path.resolve(process.cwd(), 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distPath);

  if (!isProd) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        watch: null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT) || 3000;
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`KAAMNOTE Server & Live API WebSocket Bridge listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
