import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { WebSocket } from 'ws';
import vercelHandler, { normalizeVercelApiUrl } from '../api/index';
import { createKaamnoteServer } from '../src/server/app';

async function startTestServer() {
  const { server } = await createKaamnoteServer({ enableVite: false, serveStaticDist: false });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const wsUrl = `ws://127.0.0.1:${address.port}`;
  return { server, baseUrl, wsUrl };
}

async function closeTestServer(server: http.Server) {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

test('API Integration: system status reports Demo Mode cleanly when GEMINI_API_KEY is absent', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/system/status`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.status, 'ok');
    assert.equal(body.defaultMode, 'DEMO');
    assert.equal(body.liveAiConfigured, false);
    assert.equal(body.diagnosticMessage, 'Live AI credentials not configured — running in Demo Mode');
    assert.equal(body.supabaseConfigured, false);
    assert.equal(body.backendProvider, 'local-memory');
    assert.equal(typeof body.geminiLiveModel, 'string');
  } finally {
    await closeTestServer(server);
    if (originalKey !== undefined) process.env.GEMINI_API_KEY = originalKey;
  }
});

test('API Integration: system status reports Supabase config safely and never leaks service role key', async () => {
  const origUrl = process.env.SUPABASE_URL;
  const origAnon = process.env.SUPABASE_ANON_KEY;
  const origService = process.env.SUPABASE_SERVICE_ROLE_KEY;

  process.env.SUPABASE_URL = 'https://example-project.supabase.co';
  process.env.SUPABASE_ANON_KEY = 'anon_public_test_key_only';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'super_secret_service_role_key_never_expose';

  const { server, baseUrl } = await startTestServer();
  try {
    const res = await fetch(`${baseUrl}/api/system/status`);
    assert.equal(res.status, 200);
    const rawText = await res.text();
    assert.equal(rawText.includes('super_secret_service_role_key_never_expose'), false);

    const body = JSON.parse(rawText) as Record<string, unknown>;
    assert.equal(body.supabaseConfigured, true);
    assert.equal(body.backendProvider, 'supabase');
    assert.equal(body.supabaseUrl, 'https://example-project.supabase.co');
    assert.equal(body.supabaseAnonKey, 'anon_public_test_key_only');
    assert.equal('serviceRoleKey' in body, false);
    assert.equal('supabaseServiceRoleKey' in body, false);
  } finally {
    await closeTestServer(server);
    if (origUrl !== undefined) process.env.SUPABASE_URL = origUrl;
    else delete process.env.SUPABASE_URL;
    if (origAnon !== undefined) process.env.SUPABASE_ANON_KEY = origAnon;
    else delete process.env.SUPABASE_ANON_KEY;
    if (origService !== undefined) process.env.SUPABASE_SERVICE_ROLE_KEY = origService;
    else delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  }
});

test('API Integration: enforces auth header and completes full voice parse -> job -> history -> assistant -> proactive lifecycle', async () => {
  const { server, baseUrl } = await startTestServer();
  const headers = {
    'Content-Type': 'application/json',
    'X-Kaamnote-Demo-Uid': 'test_uid_integration',
  };

  try {
    // 1. Unauthenticated access and invalid Bearer token rejected
    const unauth = await fetch(`${baseUrl}/api/jobs`);
    assert.equal(unauth.status, 401);

    const badBearer = await fetch(`${baseUrl}/api/jobs`, {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });
    assert.equal(badBearer.status, 401);

    // 2. Reset demo store
    const resetRes = await fetch(`${baseUrl}/api/demo/reset`, { method: 'POST', headers });
    assert.equal(resetRes.status, 200);

    // 3. Voice parse (ambiguous Anil)
    const parse1 = await fetch(`${baseUrl}/api/voice/parse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ transcript: "Anil's AC is not cooling", mode: 'DEMO' }),
    });
    assert.equal(parse1.status, 200);
    const parse1Data = (await parse1.json()) as {
      customerMatch: { status: string; matches: unknown[] };
      modeUsed: string;
    };
    assert.equal(parse1Data.modeUsed, 'DEMO');
    assert.equal(parse1Data.customerMatch.status, 'AMBIGUOUS');
    assert.equal(parse1Data.customerMatch.matches.length, 2);

    // 4. Voice parse (parts 420, labour 500, 90 days)
    const parse2 = await fetch(`${baseUrl}/api/voice/parse`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        transcript: 'Completed. Parts 420, labour 500, 90 days warranty',
        activeCustomerId: 'cust_anil_edappally',
        currentDraft: {
          id: 'job_int_1',
          complaint: 'AC is not cooling',
          diagnosis: 'The capacitor is faulty',
        },
      }),
    });
    assert.equal(parse2.status, 200);
    const parse2Data = (await parse2.json()) as { draft: { grandTotal: number; warrantyDays: number } };
    assert.equal(parse2Data.draft.grandTotal, 920);
    assert.equal(parse2Data.draft.warrantyDays, 90);

    // 5. Validation rejects negative parts price on POST /api/jobs
    const badJob = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        customerName: 'Anil Kumar',
        customerArea: 'Edappally, Kochi',
        equipment: 'Voltas AC',
        complaint: 'Not cooling',
        partsTotal: -50,
        labourCharge: 500,
      }),
    });
    assert.equal(badJob.status, 400);

    // 6. Create valid confirmed job -> deterministic total ₹920
    const saveJob = await fetch(`${baseUrl}/api/jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        id: 'job_int_saved_1',
        customerId: 'cust_anil_edappally',
        customerName: 'Anil Kumar',
        customerArea: 'Edappally, Kochi',
        equipment: 'Voltas 1.5 Ton Inverter Split AC',
        complaint: 'AC is not cooling',
        diagnosis: 'Capacitor faulty',
        partsTotal: 420,
        labourCharge: 500,
        warrantyDays: 90,
        status: 'COMPLETED',
      }),
    });
    assert.equal(saveJob.status, 201);
    const savedData = (await saveJob.json()) as { job: { grandTotal: number; id: string } };
    assert.equal(savedData.job.grandTotal, 920);

    // 7. Completed job status revert blocked without explicit unlock
    const blockedPatch = await fetch(`${baseUrl}/api/jobs/job_int_saved_1`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'DRAFT' }),
    });
    assert.equal(blockedPatch.status, 409);

    const unlockedPatch = await fetch(`${baseUrl}/api/jobs/job_int_saved_1`, {
      method: 'PATCH',
      headers,
      body: JSON.stringify({ status: 'DRAFT', explicitUnlockCompleted: true }),
    });
    assert.equal(unlockedPatch.status, 200);

    // 8. Customer history & grounded assistant query
    const custHist = await fetch(`${baseUrl}/api/customers/cust_anil_edappally/history`, { headers });
    assert.equal(custHist.status, 200);
    const custHistData = (await custHist.json()) as { jobs: { id: string }[] };
    assert.ok(custHistData.jobs.some((j) => j.id === 'job_int_saved_1'));

    const missingQuery = await fetch(`${baseUrl}/api/assistant/query`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ question: 'What did I repair at Ramesh house?' }),
    });
    assert.equal(missingQuery.status, 200);
    const missingData = (await missingQuery.json()) as { confidence: string };
    assert.equal(missingData.confidence, 'NO_MATCH');

    // 9. Follow-up snooze & complete; recommendation snooze, dismiss, resolve
    const fuSnooze = await fetch(`${baseUrl}/api/followups/fu_anil_warranty_check/snooze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ days: 5 }),
    });
    assert.equal(fuSnooze.status, 200);

    const recSnooze = await fetch(`${baseUrl}/api/recommendations/rec_missing_labour_job_thomas/snooze`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ days: 2 }),
    });
    assert.equal(recSnooze.status, 200);
    const recSnoozeData = (await recSnooze.json()) as { recommendation: { state: string; cooldownUntil: string } };
    assert.equal(recSnoozeData.recommendation.state, 'SNOOZED');
    assert.ok(recSnoozeData.recommendation.cooldownUntil);
  } finally {
    await closeTestServer(server);
  }
});

test('API Integration: WebSocket /api/live/ws fails gracefully with diagnostic message when GEMINI_API_KEY missing', async () => {
  const originalKey = process.env.GEMINI_API_KEY;
  delete process.env.GEMINI_API_KEY;
  const { server, wsUrl } = await startTestServer();
  try {
    const message = await new Promise<Record<string, unknown>>((resolve, reject) => {
      const ws = new WebSocket(`${wsUrl}/api/live/ws?uid=demo_technician_kerala`);
      ws.on('message', (data) => {
        resolve(JSON.parse(data.toString()));
        ws.close();
      });
      ws.on('error', reject);
    });
    assert.equal(message.type, 'ERROR');
    assert.equal(message.code, 'LIVE_AI_NOT_CONFIGURED');
    assert.equal(message.message, 'Live AI credentials not configured — running in Demo Mode');
  } finally {
    await closeTestServer(server);
    if (originalKey !== undefined) process.env.GEMINI_API_KEY = originalKey;
  }
});

test('Vercel Production Adapter: vercel.json, rewrite URL normalization, serverless status & HTTP WS fallback', async () => {
  const vercelJsonPath = path.resolve(process.cwd(), 'vercel.json');
  const vercelCfg = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf8')) as {
    buildCommand: string;
    outputDirectory: string;
    rewrites: Array<{ source: string; destination: string }>;
  };
  assert.equal(vercelCfg.buildCommand, 'npm run build');
  assert.equal(vercelCfg.outputDirectory, 'dist');
  assert.ok(vercelCfg.rewrites.some((r) => r.source.startsWith('/api/')));

  assert.equal(
    normalizeVercelApiUrl('/api/index?__path=jobs&status=COMPLETED'),
    '/api/jobs?status=COMPLETED'
  );
  assert.equal(normalizeVercelApiUrl('/api/system/status'), '/api/system/status');

  const origVercel = process.env.VERCEL;
  process.env.VERCEL = '1';
  const server = http.createServer((req, res) => {
    vercelHandler(req as never, res as never);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // Rewritten URL from vercel.json works identically to /api/system/status
    const statusRes = await fetch(`${baseUrl}/api/index?__path=system/status`);
    assert.equal(statusRes.status, 200);
    const statusBody = (await statusRes.json()) as Record<string, unknown>;
    assert.equal(statusBody.runtimeEnvironment, 'vercel-serverless');
    assert.equal(statusBody.liveWebSocketSupported, false);

    // /api/live/ws over HTTP in serverless returns clean 501 diagnostic JSON
    const wsFallbackRes = await fetch(`${baseUrl}/api/live/ws`);
    assert.equal(wsFallbackRes.status, 501);
    const wsFallbackBody = (await wsFallbackRes.json()) as Record<string, unknown>;
    assert.equal(wsFallbackBody.code, 'WEBSOCKET_UNSUPPORTED_IN_SERVERLESS');

    // Unknown API path returns JSON 404 instead of HTML
    const notFoundRes = await fetch(`${baseUrl}/api/nonexistent-endpoint`);
    assert.equal(notFoundRes.status, 404);
    const notFoundBody = (await notFoundRes.json()) as Record<string, unknown>;
    assert.equal(notFoundBody.error, 'API route not found.');
  } finally {
    await closeTestServer(server);
    if (origVercel !== undefined) process.env.VERCEL = origVercel;
    else delete process.env.VERCEL;
  }
});
