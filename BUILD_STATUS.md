# KAAMNOTE — Build Status, Requirement Traceability & Verification Log

## Current Build State
- **Current Phase**: Phase 1 — Foundation & Reproducible Baseline
- **Last Git Checkpoint**: Initializing Phase 1 baseline
- **Operating Modes**:
  - **DEMO MODE (Default)**: Active locally with zero credentials required (deterministic voice simulation + Dexie IndexedDB persistence + deterministic business & proactive rules).
  - **LIVE AI MODE (Optional)**: Server-side Gemini Live (`GEMINI_LIVE_MODEL`, default `gemini-3.8-live`) & Gemini text extraction (`GEMINI_TEXT_MODEL`, default `gemini-4-hydrogen`), active only when `GEMINI_API_KEY` is configured on the server.

## Audit Findings from Initial Repository Inspection
1. **Mode Separation Gap**: Previous build conflated Firebase authentication with Demo Mode (`!firebaseUser`) and failed to explicitly display `"Live AI credentials not configured — running in Demo Mode"`.
2. **Gemini Live API Policy & Contract Risks**:
   - `server.ts` `/api/live/ws` did not gate outgoing `sendRealtimeInput` calls while a model `toolCall` awaited `sendToolResponse` (risk of Live API `1008` policy disconnect).
   - `queryServiceMemory` handler in `server.ts` contained an unconditional `|| true` filter bug.
   - AI-parsed responses from `POST /api/voice/parse` and `POST /api/assistant/query` lacked Zod schema validation.
   - Missing `PATCH /api/jobs/:jobId`, `POST /api/customers`, `POST /api/followups/:id/complete`, `POST /api/followups/:id/snooze`, `POST /api/recommendations/:id/snooze`, and `GET /api/system/status`.
3. **Form & Fallback Integrity Bugs**:
   - `JobConfirmationModal.tsx` silently prefilled `'Anil Kumar'`, `'capacitor'`, and `420` even on blank manual jobs or incomplete drafts, violating the rule to represent unknowns as null/empty rather than fabricated values.
   - Deterministic voice parser hardcoded 3 customer names (`Anil`, `Fathima`, `Thomas`) instead of dynamically matching across all customers in the technician's directory.
   - Grounded Memory Q&A fallback hardcoded Anil/AC responses instead of dynamically retrieving matching stored records and flagging missing/unverified records cleanly.
   - Proactive Engine lacked `WARRANTY_EXPIRING_SOON`, `JOB_INCOMPLETE`, and `snoozedUntil` cooldown checks; Follow-Ups lacked snooze actions.
4. **Reproducibility & Tooling Gaps**:
   - Missing `Dockerfile`, `docker-compose.yml`, `.dockerignore`, and Git checkpoint history.
   - `vite.config.ts` emitted a `__dirname` deprecation warning under Vite 8.4.0.
   - `.aistudio/` temp screenshots and duplicate `DRAFT_firestore.rules` polluted the repository root.

## Requirement-to-Implementation & Test Traceability Checklist
| Requirement | Implementation Location | Acceptance Test | Status |
|---|---|---|---|
| Default Demo Mode (zero credentials) | `src/context/KaamnoteContext.tsx`, `server.ts` | `tests/api.integration.test.ts`, `tests/ui.render.test.tsx` | Planned |
| Clear Demo vs Live AI mode banner & no silent switch | `src/App.tsx`, `src/components/LiveVoiceView.tsx`, `src/components/SettingsAndPrivacyView.tsx` | `tests/ui.render.test.tsx` | Planned |
| Deterministic financial, warranty & lifecycle logic | `src/engines/domainEngines.ts` | `src/engines/engines.test.ts` | Verified (Baseline) |
| Customer matching & disambiguation (all customers) | `src/engines/domainEngines.ts`, `src/engines/voice/deterministicVoiceParser.ts` | `src/engines/engines.test.ts` | In Progress |
| Voice workflow (Manglish -> draft -> confirmation -> save) | `src/components/LiveVoiceView.tsx`, `src/components/JobConfirmationModal.tsx` | `tests/ui.render.test.tsx` | In Progress |
| Zod schema validation & null unknowns | `src/lib/validation.ts`, `server.ts` | `tests/validation.test.ts` | Planned |
| Grounded Memory retrieval & correction | `src/engines/memory/memoryEngine.ts`, `src/components/ProactiveAndMemoryView.tsx` | `src/engines/engines.test.ts`, `tests/ui.render.test.tsx` | In Progress |
| Event-driven Proactive rules, dedup & cooldowns | `src/engines/proactive/proactiveEngine.ts` | `src/engines/engines.test.ts` | In Progress |
| Follow-up scheduling, overdue detection & snoozing | `src/components/ProactiveAndMemoryView.tsx`, `src/context/KaamnoteContext.tsx` | `tests/ui.render.test.tsx`, `tests/api.integration.test.ts` | Planned |
| Local persistence, draft recovery & Demo reset | `src/lib/offlineDb.ts`, `src/context/KaamnoteContext.tsx` | `tests/persistence.test.ts` | In Progress |
| Verified Gemini Live API WebSocket bridge & tool gating | `server.ts`, `src/lib/LiveSessionManager.ts` | `tests/api.integration.test.ts` (mocked/diagnostic), Manual live test requires `GEMINI_API_KEY` | Planned |
| Firestore security rules invariants | `firestore.rules`, `src/services/database.ts` | `firestore.rules.test.ts`, `eslint firestore.rules` | Verified (Baseline) |
| Docker reproducibility on port 3000 | `Dockerfile`, `docker-compose.yml`, `.dockerignore` | Build verified; Docker CLI unavailable in container | Planned |

## Executed Commands & Observed Outcomes (Phase 1)
- `npm run lint` (`tsc --noEmit`): pending Phase 1 run after config updates
- `npm run lint:rules` (`eslint firestore.rules`): pending Phase 1 run
- `npm run test:core` (`tsx --test src/engines/engines.test.ts firestore.rules.test.ts`): pending Phase 1 run
- `npm run build` (`vite build`): pending Phase 1 run

## Known Platform & Environment Limitations
- **No Docker daemon in local PRoot container**: `docker` CLI is not installed in the container environment (`docker: command not found`), so `Dockerfile` and `docker-compose.yml` must be validated by inspection and production Node build verification locally, and tested with `docker compose up --build` on a Docker-enabled host.
- **No headless Chromium in local container**: UI rendering and interactive workflow tests will be verified via `jsdom` + `@testing-library/react` DOM integration tests and live Express HTTP/WebSocket tests.
- **No `GEMINI_API_KEY` in container**: Live Gemini API (`gemini-3.8-live` / `gemini-4-hydrogen`) runtime calls cannot execute live against Google servers without a user-supplied key; Live AI paths will be verified via contract checks, Zod schema validation, and diagnostic error/fallback behavior.
