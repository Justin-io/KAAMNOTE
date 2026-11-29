import express from 'express';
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
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
  matchCustomerByNameOrArea,
} from '../engines/domainEngines';
import { queryGroundedMemory } from '../engines/memory/memoryEngine';
import { loadUserBackendSnapshot, verifySupabaseAccessToken } from './supabaseStore';
import {
  createKaamnoteApp,
  GEMINI_LIVE_MODEL,
  GEMINI_REQUEST_TIMEOUT_MS,
  GEMINI_TEXT_MODEL,
  getGenAIClient,
  getSystemStatusInfo,
  hasValidGeminiKey,
  withTimeout,
} from './expressApp';

export {
  createKaamnoteApp,
  GEMINI_LIVE_MODEL,
  GEMINI_TEXT_MODEL,
  getSystemStatusInfo,
  hasValidGeminiKey,
};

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
      partsTotal: { type: Type.NUMBER, description: 'Parts cost in INR. Never invent if unstated.' },
      labourCharge: { type: Type.NUMBER, description: 'Labour cost in INR. Never invent if unstated.' },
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
  const app = createKaamnoteApp();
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
    let accessToken: string | undefined;

    if (token) {
      const verified = await verifySupabaseAccessToken(token);
      if (verified) {
        uid = verified.uid;
        accessToken = token;
      }
    }

    const sendToClient = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    if (!hasValidGeminiKey()) {
      sendToClient({
        type: 'ERROR',
        code: 'LIVE_AI_NOT_CONFIGURED',
        message: 'Live AI credentials not configured — running in Demo Mode',
      });
      clientWs.close(1000, 'Live AI credentials not configured');
      return;
    }

    const store = await loadUserBackendSnapshot(uid, accessToken);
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
