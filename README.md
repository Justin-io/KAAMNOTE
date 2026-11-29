# KAAMNOTE — Voice-First Proactive Field Intelligence Platform

KAAMNOTE is a mobile-first Progressive Web Application built for independent field technicians in India (initially Kerala — AC & refrigeration technicians, electricians, plumbers, and appliance repair specialists).

Instead of forcing technicians with tools in hand to fill out rigid forms, KAAMNOTE operates as a voice-first intelligent companion supporting **Malayalam, English, and Malayalam-English code-switching (Manglish)** through the core operating cycle:

`PERCEIVE → UNDERSTAND → REMEMBER → REASON → ANTICIPATE → SUGGEST → EXECUTE WITH AUTHORISATION → LEARN FROM FEEDBACK`

---

## Architecture & Six Logical Engines

1. **Perception Engine (`public/kaamnote-audio-worklet.js`, `src/lib/LiveSessionManager.ts`)**
   - Uses a 16kHz `AudioWorkletProcessor` to compute frame RMS energy, zero-crossing rate, and 16-bit little-endian PCM chunks.
   - Performs local foreground keyword spotting for `"Hey KAAMNOTE"` with configurable sensitivity and a 4-second cooldown.
   - **Privacy Guarantee**: Never streams continuous idle microphone audio to the backend. Includes a manual Push-to-Talk fallback.
2. **Context Engine (`src/context/KaamnoteContext.tsx`, `src/engines/domainEngines.ts`)**
   - Maintains verified customer identity, disambiguation candidates (e.g., two customers named *Anil* in Edappally vs Kakkanad), active equipment, lifecycle stage, and editable job draft.
   - Distinguishes `CONFIRMED` Firestore facts from `INFERRED` conversational extractions.
3. **Memory Engine (`src/components/ProactiveAndMemoryView.tsx`)**
   - Stores and retrieves **Episodic** (past visits & repairs), **Semantic** (equipment specifications & capacitor ratings), and **Procedural** (technician-approved diagnostic workflows & pricing) memories.
   - Every memory item records its source, verification status, confidence score, and supports direct technician correction.
4. **Reasoning Engine (`server.ts`, `src/engines/domainEngines.ts`)**
   - Uses Gemini (`gemini-3.8-live` for real-time bidirectional voice and `gemini-4-hydrogen` for structured extraction and grounded Q&A) for natural speech understanding.
   - All financial totals (`calculateJobGrandTotal`), warranty expiry dates (`calculateWarrantyExpiry`), job status transitions (`canTransitionJobStatus`), and customer disambiguation (`matchCustomerByNameOrArea`) are executed deterministically in TypeScript.
5. **Proactive Intelligence Engine (`evaluateProactiveRules` in `src/engines/domainEngines.ts`)**
   - Event-driven deterministic rules detect missing labour charges (`₹0`), returning customer history, repeat component faults (e.g. repeat capacitor failure within warranty), due/overdue warranty follow-ups, and unsynchronized offline drafts.
   - Enforces deduplication keys (`dedupKey`), priority ranking, explanation of *why* the suggestion appeared, and optional spoken announcements with Quiet Mode suppression.
6. **Policy & Autonomy Engine (`evaluateActionPolicy` in `src/engines/domainEngines.ts`)**
   - Implements 4 autonomy levels (`LEVEL 0 OBSERVE` through `LEVEL 3 AUTHORISED EXECUTION`).
   - Consequential actions (saving job records, modifying financial totals, confirming warranty commitments) require explicit technician authorization and write to an append-only auditable Activity Log.

---

## Important Platform Limitation: Foreground-Only PWA Wake-Word Detection

A standard mobile-browser PWA cannot guarantee always-on wake-word detection while backgrounded, screen-locked, or suspended by Android OS power management. KAAMNOTE implements **foreground-only local wake-word detection** (`"Hey KAAMNOTE"`) plus an ergonomic **Push-to-Talk** fallback, and defines a clean `LiveSessionManager` boundary for future native Android Foreground Service integration.

---

## Three-Minute End-to-End Product Demonstration Flow

1. **0:00–0:20 — Dashboard & Problem Context**: Open the KAAMNOTE Dashboard showing Rajesh Nair's Kerala field workspace, proactive alerts, and revenue metrics.
2. **0:20–0:45 — Wake-Word & Live Voice Session**: Navigate to **Live Voice** (or tap **Say "Hey KAAMNOTE"**). KAAMNOTE activates foreground listening and responds: *"Yes, I'm listening. Are we starting a new service job?"*
3. **0:45–1:15 — Natural Malayalam-English Job Creation & Disambiguation**:
   - Speak or tap `"Anil's AC is not cooling"`.
   - KAAMNOTE detects two customers named Anil (*Anil Kumar in Edappally* vs *Anil Menon in Kakkanad*) and prompts you to disambiguate.
   - Select **Anil Kumar (Edappally)**. KAAMNOTE surfaces his previous October 14 capacitor replacement.
   - Speak or tap `"The capacitor is faulty"`, then `"Completed. Parts 420, labour 500"`, then `"90 days warranty"`.
4. **1:15–1:40 — Deterministic Extraction & Human-Approved Confirmation**:
   - Tap **Review, Edit & Confirm Job Record** (or say `"Yes, save it"`).
   - Verify the TypeScript-calculated total (`₹920`) and 90-day warranty expiry in the confirmation modal, then click **Authorize & Save Job Record**.
5. **1:40–2:00 — Grounded Contextual Memory Retrieval**:
   - Open **Intelligence** -> **Memory & Grounded Q&A** and ask: *"What did I repair at Anil's house last time?"*
   - KAAMNOTE returns a grounded answer citing specific job record IDs, capacitor specs, and warranty dates.
6. **2:00–2:45 — Proactive Intelligence Approval & Dismissal**:
   - Review the **Missing Labour Charge** alert on Thomas Varghese's Daikin Cassette AC job (`₹540` parts, `₹0` labour).
   - Click **Approve & Execute** to apply the standard `₹500` labour charge and update the job total to `₹1,040`, or dismiss/snooze low-priority alerts.
7. **2:45–3:00 — Offline Resilience & Audit Log**:
   - Open **Settings** to inspect the IndexedDB sync status, autonomy level configuration, and the append-only Consequential Activity Log.
