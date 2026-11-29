# KAAMNOTE — Voice-First Proactive Field Intelligence Companion

KAAMNOTE is a mobile-first Progressive Web Application designed for independent field technicians and small service businesses in India (AC & refrigeration technicians, electricians, plumbers, and appliance repair specialists).

Instead of forcing technicians with tools in hand to manage fragmented paper notebooks, memory, phone calls, and WhatsApp threads, KAAMNOTE pairs **voice-first job capture** (English, Malayalam, and Malayalam-English code-switching / *Manglish*) with **contextual customer memory** and **deterministic proactive intelligence**.

---

## Problem Statement

Independent technicians handle multiple daily field calls across residential and small commercial sites. Without a fast, zero-friction, offline-resilient workflow:
- Repeat component faults (such as recurring AC capacitor failures) and prior visit context are forgotten.
- Labour charges, parts costs, or warranty commitments are missed or miscalculated.
- Customer follow-ups and warranty checks slip through the cracks.
- Heavy desktop SaaS CRMs fail on a mobile screen with greasy or occupied hands.

---

## Operating Modes (Clear Separation)

KAAMNOTE explicitly separates its two operating modes and never silently switches or misrepresents simulated output as live AI:

1. **DEMO MODE (Default — Zero Credentials Required)**
   - Works immediately after cloning or running `docker compose up --build` with **no `.env` file, no `GEMINI_API_KEY`, and no Supabase credentials**.
   - Provides realistic Kerala field data (customers, equipment, past repairs, follow-ups), deterministic Manglish/English voice parsing, simulated voice workflow & optional browser SpeechRecognition dictation, deterministic financial calculations, grounded record retrieval, event-driven proactive rules, and full Dexie IndexedDB persistence + Reset Demo Data.
   - Displays `"Live AI credentials not configured — running in Demo Mode"` whenever server-side credentials are absent.

2. **LIVE AI MODE (Optional — Server-Side Gemini Credentials)**
   - Activated only when `GEMINI_API_KEY` is configured on the backend server.
   - Uses the server-side WebSocket bridge (`/api/live/ws`) connecting to Google's Gemini Live API (`GEMINI_LIVE_MODEL`, default `gemini-3.8-live`) for bidirectional 16kHz/24kHz PCM audio + tool calls, and `GEMINI_TEXT_MODEL` (default `gemini-4-hydrogen`) for structured extraction and grounded Q&A.
   - API keys remain strictly server-side and are validated through Zod schemas; all financial math, warranty expiration, customer disambiguation, and record ownership stay deterministic in TypeScript.

---

## Six-Layer Logical Architecture

1. **Perception Layer** (`public/kaamnote-audio-worklet.js`, `src/lib/LiveSessionManager.ts`, `src/engines/voice/deterministicVoiceParser.ts`)
   - Local 16kHz `AudioWorkletProcessor` computing RMS energy and PCM frames, foreground-only `"Hey KAAMNOTE"` wake-phrase matching (`detectWakePhraseInTranscript`), Push-to-Talk, explicit microphone permission states, clean resource release, and bilingual Manglish/English parsing.
2. **Context Layer** (`src/context/KaamnoteContext.tsx`, `src/engines/domainEngines.ts`)
   - Tracks active customer, disambiguation candidates (e.g., *Anil Kumar in Edappally* vs *Anil Menon in Kakkanad*), active equipment, repair lifecycle stage, and IndexedDB-backed draft recovery.
3. **Memory Layer** (`src/engines/memory/memoryEngine.ts`, `src/components/ProactiveAndMemoryView.tsx`)
   - Stores and retrieves **Episodic**, **Semantic**, and **Procedural** memory items with source citations, verification state (`CONFIRMED` vs `INFERRED`), confidence scores, and technician correction. Refuses to fabricate missing records (`NO_MATCH`).
4. **Reasoning Layer** (`src/server/app.ts`, `src/lib/validation.ts`)
   - Uses Gemini or deterministic parsing to interpret speech into Zod-validated drafts (unknowns kept `null`), while deterministic TypeScript functions compute parts totals, grand totals, warranty dates, and status transitions.
5. **Proactive Intelligence Layer** (`src/engines/proactive/proactiveEngine.ts`)
   - Event-driven deterministic rules with `dedupKey`, `expiresAt`, and `cooldownUntil` snooze logic:
     - `REPEAT_FAULT_DETECTED` (repeat capacitor/cooling issues)
     - `RETURNING_CUSTOMER_HISTORY`
     - `MISSING_REQUIRED_FIELD` (₹0 labour charge)
     - `WARRANTY_EXPIRING_SOON` (within 14 days)
     - `FOLLOWUP_OVERDUE` & `WARRANTY_FOLLOWUP_DUE`
     - `JOB_INCOMPLETE`
     - `UNSYNCED_DRAFTS_PENDING`
     - `JOB_COMPLETED_WARRANTY`
6. **Execution & Policy Layer** (`evaluateActionPolicy` in `src/engines/domainEngines.ts`, `src/components/JobConfirmationModal.tsx`)
   - Enforces Autonomy Levels `0`–`3`, requires explicit technician confirmation before saving jobs or modifying completed records, and writes an append-only auditable Activity Log.

---

## Technology Stack

- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, Motion (`motion/react`), Lucide Icons, React Hook Form + Zod (`zod/v4`), Dexie (IndexedDB), `vite-plugin-pwa`.
- **Backend**: Express 4, Node.js, `ws` WebSocket server, `@google/genai` (server-side only), `@supabase/supabase-js` (Supabase Auth JWT verification + Postgres repository).
- **Optional Cloud Persistence & Sync**: Supabase (Postgres + Row-Level Security + Supabase Auth + Realtime) migrated via `supabase/migrations/001_kaamnote_schema.sql`.

---

## Quick Start (Local Development — Demo Mode)

No `.env` file or API keys are required:

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. KAAMNOTE starts in **Demo Mode** with local IndexedDB persistence and full seeded Kerala technician data.

### Production Build & Start Locally

```bash
npm run build
npm run start
```

---

## Docker Setup (Reproducible Submission Startup)

Running KAAMNOTE via Docker Compose starts both the built frontend and Express/WebSocket server on port `3000` with **zero required `.env` file**:

```bash
docker compose up --build
```

Then open `http://localhost:3000`.

To optionally run with Live AI enabled in Docker:

```bash
GEMINI_API_KEY="your-key-here" docker compose up --build
```

---

## Deploy to Vercel (Production)

KAAMNOTE ships with a dedicated Vercel Serverless configuration ([`vercel.json`](vercel.json)) and Express API entrypoint ([`api/index.ts`](api/index.ts)):

1. Push your local repository to GitHub (see below).
2. In **Vercel Dashboard → Add New Project**, import your GitHub repository.
3. Vercel automatically uses the settings from `vercel.json`:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - **API Routes (`/api/*`)**: Routed cleanly to `api/index.ts` (`Node 22.x`, `maxDuration: 30s`).
   - **PWA Headers**: Explicit `Service-Worker-Allowed: /` and `no-cache` headers on `/sw.js`, plus security headers on all routes.
4. **Zero-Config Demo Mode**: Even with **zero Vercel environment variables**, the deployed app starts immediately in Demo Mode with Dexie IndexedDB persistence in the browser and stateless `/api/*` parsing/assistant endpoints.
5. **Optional Vercel Environment Variables** *(Project Settings → Environment Variables)*:
   - `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` *(Production/Preview Server)*
   - `GEMINI_API_KEY`, `GEMINI_LIVE_MODEL`, `GEMINI_TEXT_MODEL` *(Server-side only)*
   - If using **Supabase Auth** in production, add `https://<your-project>.vercel.app/**` to **Supabase Dashboard → Authentication → URL Configuration → Redirect URLs**.

> **Vercel Serverless Note on Voice WebSockets**: Vercel Serverless Functions handle all REST endpoints, deterministic engines, Supabase Postgres/RLS sync, PWA caching, and **Gemini HTTPS voice/Q&A extraction** (`/api/voice/parse`, `/api/assistant/query`). Because serverless functions do not host long-lived bidirectional WebSocket servers, `/api/live/ws` returns a clear `501` diagnostic on Vercel and KAAMNOTE automatically uses local AudioWorklet/Web Speech dictation + Gemini HTTPS extraction. Full bidirectional audio streaming over `/api/live/ws` runs on the persistent Node/Docker host (`npm start` or `docker compose up --build`).

---

## Push to GitHub

1. Create a new empty repository on GitHub (or use GitHub CLI):

```bash
gh repo create kaamnote --public --source=. --remote=origin --push
```

Or connect an existing remote:

```bash
git remote add origin https://github.com/<your-username>/kaamnote.git
git push -u origin main
```

Every push to `main` and every pull request automatically runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) (`npm run check`, `vercel.json` validation, and `dist/` secret/source-map checks).

---

## Environment Variables (`.env.example`)

Copy `.env.example` to `.env` **only** if enabling optional Live AI Mode:

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP & WebSocket server port |
| `NODE_ENV` | `development` | Set `production` to serve built `dist/` assets |
| `APP_URL` | `http://localhost:3000` | Application URL metadata |
| `GEMINI_API_KEY` | *(unset)* | Server-only Gemini API key. Leave unset for Demo Mode |
| `GEMINI_LIVE_MODEL` | `gemini-3.8-live` | Configurable Gemini Live API model identifier |
| `GEMINI_TEXT_MODEL` | `gemini-4-hydrogen` | Configurable Gemini text extraction & Q&A model |
| `GEMINI_REQUEST_TIMEOUT_MS` | `12000` | Upstream Gemini request timeout in ms |
| `SUPABASE_URL` | *(unset)* | Optional Supabase project URL |
| `SUPABASE_ANON_KEY` | *(unset)* | Optional Supabase public anon key (protected by Postgres RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | *(unset)* | Optional server-side Supabase service role key (never exposed to client) |

---

## Test & Verification Commands

```bash
npm run lint         # TypeScript check (tsc --noEmit)
npm run lint:schema  # Supabase SQL & RLS invariant tests
npm test             # All unit, validation, API/WS, IndexedDB, and React UI tests
npm run build        # Production Vite + PWA bundle
npm run check        # Runs all four checks sequentially
```

---

## Three-Minute Feature Walkthrough

1. **Dashboard**: Inspect active jobs, completed revenue (`₹`), pending warranty reminders, prioritized proactive alerts, recent activity, and the `DEMO MODE` indicator.
2. **Voice Assistant**: Open **Voice** and tap `"Anil's AC is not cooling"` -> KAAMNOTE detects two matching Anils and asks you to disambiguate (*Anil Kumar, Edappally* vs *Anil Menon, Kakkanad*).
3. **Structured Capture & Deterministic Math**: Select **Anil Kumar**, then tap `"The capacitor is faulty"`, `"Completed. Parts 420, labour 500"`, and `"90 days warranty"` -> TypeScript computes `₹920` and warranty expiry.
4. **Human Confirmation**: Say/send `"Yes, save it"` -> review/edit in the confirmation modal and click **Authorize & Save Job Record**.
5. **Grounded Memory Q&A**: Open **Intelligence** and ask *"What did I repair at Anil Kumar's house?"* (returns cited verified records) and *"What did I repair at Ramesh house?"* (returns `NO_MATCH` without fabricating).
6. **Proactive Intelligence**: Approve/Resolve the missing `₹0` labour charge alert on Thomas Varghese's job (updates total to `₹1,040`), snooze or dismiss alerts, and snooze/complete follow-ups.
7. **Persistence & Reset**: Reload the page to confirm saved records survive in IndexedDB; use **Settings → Reset Demo Data** anytime to restore the clean dataset.

---

## External Dependencies, Risks & Fallbacks

| Dependency | Purpose | Operational / Pricing Risk | Practical Fallback |
|---|---|---|---|
| **Gemini Live API (`gemini-3.8-live`)** | Real-time bidirectional voice & audio | API quota, latency, cellular signal drops, per-minute audio billing | Demo Mode deterministic workflow, Push-to-Talk, text/Manglish parser, local Web Speech dictation |
| **Gemini Text Model (`gemini-4-hydrogen`)** | Unstructured Manglish parsing & Q&A | Network outage or rate limits (HTTP 429) | Deterministic TypeScript Manglish parser (`deterministicVoiceParser.ts`) & local grounded record search (`memoryEngine.ts`) |
| **Browser Mic / AudioWorklet / Speech API** | 16kHz capture & foreground wake phrase | Permission denial, browser differences (Safari/iOS Web Speech limits) | Clear permission diagnostics, manual quick utterances, typed input, manual job confirmation form |
| **Dexie / IndexedDB** | Local-first offline records & drafts | Browser private-mode eviction / storage quota | Optional cloud sync via Supabase Postgres + local export/recovery |
| **Supabase (Postgres + Auth + Realtime)** | Optional multi-device cloud backend | Requires Supabase project & auth config | Full offline/local Demo Mode works without Supabase credentials |

---

## Known Limitations & Security Notes

- **Foreground-Only PWA Wake-Word**: Mobile browsers suspend `AudioWorklet` and microphone access when backgrounded or screen-locked. Wake-phrase listening operates strictly in the foreground and never uploads idle audio.
- **Live AI Verification**: Without a user-supplied `GEMINI_API_KEY`, live calls against Google's Gemini Live endpoint cannot execute; Demo Mode and server fallback paths are verified via automated tests.
- **Security**: `GEMINI_API_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are never exposed to browser JS (`VITE_*`), `supabase/migrations/001_kaamnote_schema.sql` enforces Postgres Row-Level Security, owner isolation, non-negative constraints, completed-job delete protection, and append-only `activity_logs`, and all AI outputs are validated with Zod before use.
