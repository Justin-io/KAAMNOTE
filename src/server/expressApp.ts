import express, { Express, NextFunction, Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
  canTransitionJobStatus,
  matchCustomerByNameOrArea,
} from '../engines/domainEngines';
import { evaluateProactiveRules } from '../engines/proactive/proactiveEngine';
import { parseFieldUtteranceDeterministically } from '../engines/voice/deterministicVoiceParser';
import { queryGroundedMemory } from '../engines/memory/memoryEngine';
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
  createCustomerBackend,
  getSupabaseServerEnv,
  loadUserBackendSnapshot,
  persistJobAndRecommendationsBackend,
  resetUserBackendStore,
  updateFollowUpBackend,
  updateJobBackend,
  updateRecommendationBackend,
  verifySupabaseAccessToken,
} from './supabaseStore';
import { Customer, ServiceJob, SystemStatusInfo } from '../types/kaamnote';

export const GEMINI_LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-3.8-live';
export const GEMINI_TEXT_MODEL = process.env.GEMINI_TEXT_MODEL || 'gemini-4-hydrogen';
export const GEMINI_REQUEST_TIMEOUT_MS = Number(process.env.GEMINI_REQUEST_TIMEOUT_MS) || 12000;

export function hasValidGeminiKey(): boolean {
  const key = process.env.GEMINI_API_KEY?.trim() || '';
  return (
    key.length > 10 &&
    key !== 'MY_GEMINI_API_KEY' &&
    key !== 'YOUR_GEMINI_API_KEY' &&
    !key.startsWith('REPLACE_')
  );
}

export function isServerlessRuntime(): boolean {
  return Boolean(process.env.VERCEL || process.env.VERCEL_ENV || process.env.AWS_LAMBDA_FUNCTION_NAME);
}

export function getSystemStatusInfo(): SystemStatusInfo {
  const liveAiConfigured = hasValidGeminiKey();
  const sbEnv = getSupabaseServerEnv();
  const serverless = isServerlessRuntime();
  return {
    status: 'ok',
    defaultMode: 'DEMO',
    liveAiConfigured,
    diagnosticMessage: liveAiConfigured
      ? 'Live AI credentials configured on server — Demo Mode and Live AI Mode available.'
      : 'Live AI credentials not configured — running in Demo Mode',
    geminiLiveModel: GEMINI_LIVE_MODEL,
    geminiTextModel: GEMINI_TEXT_MODEL,
    supabaseConfigured: sbEnv.isConfigured,
    ...(sbEnv.hasClientPublicConfig
      ? { supabaseUrl: sbEnv.url, supabaseAnonKey: sbEnv.anonKey }
      : {}),
    backendProvider: sbEnv.isConfigured ? 'supabase' : 'local-memory',
    runtimeEnvironment: serverless ? 'vercel-serverless' : 'node-server',
    liveWebSocketSupported: !serverless,
    serverTime: new Date().toISOString(),
  };
}

export function getGenAIClient(apiVersion?: 'v1beta' | 'v1alpha'): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: {
      ...(apiVersion ? { apiVersion } : {}),
      timeout: GEMINI_REQUEST_TIMEOUT_MS,
    },
  });
}

export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs
    );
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
  accessToken?: string;
}

type AsyncRouteHandler = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) => Promise<unknown>;

function asyncHandler(fn: AsyncRouteHandler) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

async function verifyAuthMiddleware(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const accessToken = authHeader.slice(7).trim();
    const verified = await verifySupabaseAccessToken(accessToken);
    if (verified) {
      req.uid = verified.uid;
      req.userEmail = verified.email;
      req.accessToken = accessToken;
      return next();
    }
    return res.status(401).json({
      error: 'Invalid or expired Supabase authentication token.',
    });
  }

  const demoUid = req.headers['x-kaamnote-demo-uid'];
  if (
    typeof demoUid === 'string' &&
    demoUid.trim().length > 0 &&
    /^[a-zA-Z0-9_-]{1,128}$/.test(demoUid)
  ) {
    req.uid = demoUid;
    return next();
  }

  return res.status(401).json({
    error: 'Authentication required. Sign in via Supabase or run in Demo Mode.',
  });
}

/**
 * Pure Express application factory safe for both Vercel Serverless Functions
 * (api/index.ts) and persistent Node/Docker HTTP+WebSocket hosts (src/server/app.ts).
 */
export function createKaamnoteApp(): Express {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use('/api', rateLimiter);

  // System & Mode Status Diagnostics (returns only safe public metadata)
  app.get('/api/system/status', (_req: Request, res: Response) => {
    res.json(getSystemStatusInfo());
  });
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json(getSystemStatusInfo());
  });

  // Explicit HTTP diagnostic when /api/live/ws is hit without WebSocket upgrade (e.g., Vercel Serverless)
  app.all('/api/live/ws', (_req: Request, res: Response) => {
    res.status(501).json({
      error:
        'Bidirectional WebSocket streaming (/api/live/ws) requires the persistent Node/Docker server and is unavailable on serverless HTTP endpoints. Use HTTPS REST voice parsing (/api/voice/parse) and grounded Q&A (/api/assistant/query).',
      code: 'WEBSOCKET_UNSUPPORTED_IN_SERVERLESS',
      liveWebSocketSupported: false,
    });
  });

  // 1. POST /api/live/session
  app.post(
    '/api/live/session',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid || 'demo_technician_kerala';
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
      const status = getSystemStatusInfo();
      res.json({
        sessionId: `live_${uid}_${Date.now()}`,
        mode: status.liveAiConfigured ? 'LIVE_AI' : 'DEMO',
        model: status.geminiLiveModel,
        wsPath: '/api/live/ws',
        liveWebSocketSupported: status.liveWebSocketSupported,
        runtimeEnvironment: status.runtimeEnvironment,
        authenticatedUid: uid,
        hasGeminiKey: status.liveAiConfigured,
        backendProvider: status.backendProvider,
        diagnosticMessage: status.diagnosticMessage,
        contextSummary: {
          customerCount: store.customers.length,
          activeRecommendations: store.recommendations.filter((r) => r.state === 'ACTIVE').length,
        },
      });
    })
  );

  // 2. POST /api/voice/parse
  app.post(
    '/api/voice/parse',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid || 'demo_technician_kerala';
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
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
          .map(
            (c) =>
              `- ID: ${c.id} | Name: ${c.name} | Area: ${c.area} | Equipment: ${c.equipmentSummary}`
          )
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
    })
  );

  // 3. Jobs CRUD
  app.get(
    '/api/jobs',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await loadUserBackendSnapshot(req.uid!, req.accessToken);
      res.json({ jobs: store.jobs });
    })
  );

  app.get(
    '/api/jobs/:jobId',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await loadUserBackendSnapshot(req.uid!, req.accessToken);
      const job = store.jobs.find((j) => j.id === req.params.jobId);
      if (!job) {
        return res.status(404).json({ error: 'Job record not found.' });
      }
      return res.json({ job });
    })
  );

  app.post(
    '/api/jobs',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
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

      const customer = store.customers.find((c) => c.id === newJob.customerId) || null;
      const customerHistory = store.jobs.filter(
        (j) => j.customerId === newJob.customerId && j.id !== newJob.id
      );
      const newRecs = evaluateProactiveRules({
        ownerId: uid,
        job: newJob,
        customer,
        customerHistoryJobs: customerHistory,
        allJobs: [newJob, ...store.jobs.filter((j) => j.id !== newJob.id)],
        followUps: store.followups,
        existingRecommendations: store.recommendations,
        nowIso,
      });

      await persistJobAndRecommendationsBackend(uid, newJob, newRecs, req.accessToken);

      return res.status(201).json({
        job: newJob,
        generatedRecommendations: newRecs,
      });
    })
  );

  app.patch(
    '/api/jobs/:jobId',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
      const current = store.jobs.find((j) => j.id === req.params.jobId);
      if (!current) {
        return res.status(404).json({ error: 'Job record not found.' });
      }

      const parsed = serviceJobPatchSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          error: 'Validation failed for job update.',
          issues: parsed.error.issues,
        });
      }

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

      await updateJobBackend(uid, updatedJob, req.accessToken);
      return res.json({ job: updatedJob });
    })
  );

  // 4. Customers endpoints
  app.get(
    '/api/customers',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await loadUserBackendSnapshot(req.uid!, req.accessToken);
      res.json({ customers: store.customers });
    })
  );

  app.post(
    '/api/customers',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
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
      await createCustomerBackend(uid, customer, req.accessToken);
      return res.status(201).json({ customer });
    })
  );

  app.get(
    '/api/customers/:customerId/history',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await loadUserBackendSnapshot(req.uid!, req.accessToken);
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
    })
  );

  // 5. POST /api/assistant/query
  app.post(
    '/api/assistant/query',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
      const {
        question,
        jobsSnapshot,
        customersSnapshot,
        followupsSnapshot,
        memoriesSnapshot,
        mode,
      } = req.body || {};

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
    })
  );

  // 6. Follow-Ups endpoints
  app.get(
    '/api/followups',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await loadUserBackendSnapshot(req.uid!, req.accessToken);
      res.json({ followups: store.followups });
    })
  );

  app.post(
    '/api/followups/:id/complete',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
      const fu = store.followups.find((f) => f.id === req.params.id);
      if (!fu) {
        return res.status(404).json({ error: 'Follow-up not found.' });
      }
      fu.status = 'COMPLETED';
      fu.updatedAt = new Date().toISOString();
      await updateFollowUpBackend(uid, fu, req.accessToken);
      return res.json({ followup: fu });
    })
  );

  app.post(
    '/api/followups/:id/snooze',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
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
      await updateFollowUpBackend(uid, fu, req.accessToken);
      return res.json({ followup: fu });
    })
  );

  // 7. Recommendations endpoints
  app.get(
    '/api/recommendations',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await loadUserBackendSnapshot(req.uid!, req.accessToken);
      res.json({ recommendations: store.recommendations });
    })
  );

  app.post(
    '/api/recommendations/:id/resolve',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
      const rec = store.recommendations.find((r) => r.id === req.params.id);
      if (!rec) {
        return res.status(404).json({ error: 'Recommendation not found.' });
      }
      const nowIso = new Date().toISOString();
      rec.state = 'RESOLVED';
      rec.resolvedAt = nowIso;
      rec.updatedAt = nowIso;
      await updateRecommendationBackend(uid, rec, req.accessToken);
      return res.json({ recommendation: rec });
    })
  );

  app.post(
    '/api/recommendations/:id/dismiss',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
      const rec = store.recommendations.find((r) => r.id === req.params.id);
      if (!rec) {
        return res.status(404).json({ error: 'Recommendation not found.' });
      }
      rec.state = 'DISMISSED';
      rec.updatedAt = new Date().toISOString();
      await updateRecommendationBackend(uid, rec, req.accessToken);
      return res.json({ recommendation: rec });
    })
  );

  app.post(
    '/api/recommendations/:id/snooze',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const uid = req.uid!;
      const store = await loadUserBackendSnapshot(uid, req.accessToken);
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
      await updateRecommendationBackend(uid, rec, req.accessToken);
      return res.json({ recommendation: rec });
    })
  );

  // 8. Demo reset endpoint
  app.post(
    '/api/demo/reset',
    asyncHandler(verifyAuthMiddleware),
    asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
      const store = await resetUserBackendStore(req.uid!, req.accessToken);
      res.json({
        reset: true,
        counts: {
          customers: store.customers.length,
          jobs: store.jobs.length,
          followups: store.followups.length,
          recommendations: store.recommendations.length,
        },
      });
    })
  );

  // JSON 404 & safe global error handler for API requests
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API route not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    if (res.headersSent) return;
    res.status(500).json({
      error: process.env.NODE_ENV === 'production' ? 'Internal server error.' : message,
    });
  });

  return app;
}
