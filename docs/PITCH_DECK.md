# KAAMNOTE — 8-Slide Pitch Deck Content

---

## Slide 1: KAAMNOTE — Voice-First Proactive Field Intelligence
- **Tagline:** Contextual Memory + Proactive Intelligence for Independent Technicians in India
- **Category:** Mobile-First Progressive Web App (Voice-First Field Companion)
- **Target Trades:** AC & Refrigeration Technicians, Electricians, Plumbers, Appliance Repair Specialists
- **Core Loop:** Perceive → Understand → Remember → Reason → Anticipate → Suggest → Execute with Authorisation

---

## Slide 2: The Problem — Fragmented Field Operations
- Independent technicians work with tools in hand in noisy homes, rooftops, and basements—making traditional desktop CRMs and multi-screen forms unusable.
- **Today's Reality:**
  - Customer histories live across scattered paper notebooks, phone call logs, and WhatsApp chats.
  - Returning to a site, technicians forget which capacitor rating, gas type, or warranty terms applied last time.
  - Small businesses routinely lose revenue from forgotten labour/parts entries and missed warranty follow-ups.

---

## Slide 3: The Solution — Bilingual Voice-First Workflow with Deterministic Integrity
- **Natural Field Input:** Supports English, Malayalam, and Malayalam-English code-switching (*Manglish*), e.g., *"Anil AC thanda kuravanu, capacitor poyi, parts 420, labour 500, 90 days warranty."*
- **Zero-Guessing Customer Disambiguation:** Detects duplicate names (e.g., *Anil Kumar in Edappally* vs *Anil Menon in Kakkanad*) and prompts before attributing history.
- **Deterministic Business Authority:** AI interprets language; TypeScript calculates all rupee totals (`₹420 + ₹500 = ₹920`), warranty dates, and lifecycle rules.
- **Human-in-the-Loop Confirmation:** Every financial or warranty entry requires explicit technician authorization via a mobile-friendly review sheet.

---

## Slide 4: Contextual Memory + Deterministic Proactive Intelligence
- **Three-Tier Grounded Memory:**
  - *Episodic:* Verified past job records with parts, totals, and timestamps.
  - *Semantic:* Customer equipment specs (e.g., 45/5 uF capacitor, R32 pressure).
  - *Procedural:* Technician-approved diagnostic steps and standard labour rates.
  - Honest epistemic boundary: distinguishes `CONFIRMED` records from `INFERRED` drafts and reports `NO_MATCH` when no history exists.
- **Event-Driven Proactive Rules (with Dedup & Cooldowns):**
  - Flags missing labour charges (`₹0`), repeat faults on returning customers, warranties expiring within 14 days, overdue follow-ups, incomplete jobs, and unsynced local drafts.

---

## Slide 5: Target Users & Addressable Potential User Base (Explicitly Labelled Assumptions)
- *Note: The figures below are bottom-up planning assumptions rather than verified market survey statistics.*
- **Initial Beachhead Persona:** Independent HVAC / AC, refrigerator, washing machine, and electrical repair technicians in urban & semi-urban Kerala (Kochi / Ernakulam, Thrissur, Kozhikode, Thiruvananthapuram).
- **Bottom-Up Estimation Assumptions:**
  - Assumption A: An average urban municipal ward or small town cluster supports roughly 15–30 independent appliance/HVAC/electrical technicians and micro-service shops.
  - Assumption B: Across Kerala's 941 grama panchayats and 93 municipalities/corporations, assuming an average of ~20–30 active independent field technicians per local body yields an illustrative regional pool of ~20,000–30,000 technicians (and substantially larger across major Indian metro service clusters).
  - Assumption C: High smartphone + Android Chrome adoption enables zero-app-store PWA distribution with offline IndexedDB reliability.

---

## Slide 6: Architecture, External Dependencies, Risks & Practical Fallbacks
- **Architecture:** React 19 + TypeScript + Dexie IndexedDB (local-first) + Express/WebSocket backend + optional Supabase Postgres (with RLS) & Auth sync.
- **Dependency & Risk Matrix:**
  - *Gemini Live API (`gemini-3.8-live`) & Text Model (`gemini-4-hydrogen`):* Risk of per-minute voice cost, API rate limits, or weak field connectivity. **Fallback:** Push-to-Talk, deterministic Manglish parser (`deterministicVoiceParser.ts`), local grounded lookup (`memoryEngine.ts`), and Demo Mode requiring zero API keys.
  - *Browser Microphone / AudioWorklet / Web Speech API:* Risk of permission denial or OS background suspension. **Fallback:** Explicit foreground-only wake-word boundary, clear permission notices, quick prompts, and manual form entry.
  - *Cloud Backend (Supabase Postgres + Auth + Realtime):* Risk of offline sites or credential constraints. **Fallback:** Local-first IndexedDB persistence + in-memory Demo store with zero credentials required.

---

## Slide 7: Launch Strategy & Planned 25-Technician Kerala Pilot
- *All pilot figures below represent our planned rollout design, not existing user adoption.*
- **Phase 1 — Initial Local Pilot (Target: 25 Technicians in Ernakulam / Kochi):**
  - Recruit 25 independent AC, refrigeration, and appliance technicians through local spare-parts dealers, electrical hardware suppliers, and technician WhatsApp associations.
  - Conduct hands-on 20-minute onboarding during morning spare-parts pickups and configure initial customer/equipment templates.
- **Phase 2 — Observation & Vocabulary Iteration:**
  - Shadow real field visits, observe voice vs manual fallback preference in noisy environments, and expand Manglish/Malayalam technical vocabulary from observed transcripts.
- **Phase 3 — Evidence-Gated Expansion:**
  - Expand to broader technician networks, repair communities, and multi-technician small service businesses only after pilot data validates repeat weekly usage and documentation accuracy.

---

## Slide 8: Planned Impact Metrics & Next Steps
- **Pilot Measurement Targets (To Be Measured During Pilot — Not Yet Proven Outcomes):**
  - *Job-Record Completion Rate:* % of daily field visits logged with complete customer, diagnosis, and billing details compared to baseline paper/memory tracking.
  - *Documentation Time Reduction:* Average seconds from repair finish to confirmed record (voice capture + 1-tap confirm vs manual entry).
  - *Confirmed Data Accuracy:* Rate of technician edits required in the confirmation modal on customer matching, costs (`₹`), and warranty days.
  - *Follow-Up Completion Rate:* % of warranty and repeat-check reminders completed or consciously rescheduled rather than forgotten.
- **Immediate Technical Next Steps:**
  1. Complete live Gemini API testing (`gemini-3.8-live`) with funded project quota and real Malayalam-English field audio clips.
  2. Package an optional native Android Foreground Service wrapper only if hands-free screen-off wake-word proves essential during pilot observation.
  3. Onboard the first cohort of 25 Kochi technicians and collect baseline vs pilot workflow metrics.
