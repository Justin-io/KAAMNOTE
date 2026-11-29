# KAAMNOTE — 3-Minute Demo Video Plan & Recording Script

**Target Duration:** 2 minutes 50 seconds (maximum 3:00)  
**Mode Demonstrated:** Demo Mode (honestly labeled on-screen with `DEMO MODE` badge and `"Live AI credentials not configured — running in Demo Mode"` banner — zero simulated claims of live external AI).

---

## Scene-by-Scene Script

### 0:00 – 0:20 | The Technician Documentation Problem & Active Mode Indicator
- **Visual:** Mobile-width browser (`390×844`) showing KAAMNOTE Dashboard. Highlight the `DEMO MODE` badge in the top bar and the clean white-first interface.
- **Narration:** *"Independent technicians in Kerala manage customers, AC repairs, parts costs, and warranties across paper notebooks, memory, and WhatsApp. KAAMNOTE replaces that chaos with a voice-first field intelligence companion. Right out of the box, it runs in Demo Mode with zero API keys required and stores all data locally in IndexedDB."*

### 0:20 – 0:55 | Voice Interaction & Customer Disambiguation
- **Visual:** Tap **Voice** in the mobile thumb-zone bottom bar. Tap or speak `"Anil's AC is not cooling"` (or Manglish `"Anil AC thanda kuravanu"`). Show the **Disambiguation Required** card listing *Anil Kumar (Edappally)* and *Anil Menon (Kakkanad)*. Tap **Anil Kumar**. Show KAAMNOTE surfacing his previous October 14 capacitor repair in Episodic Memory.
- **Narration:** *"When Rajesh says Anil's AC isn't cooling, KAAMNOTE doesn't guess—it finds two Anils in the directory and asks which one he's visiting. Selecting Anil Kumar in Edappally immediately pulls up his October 14 capacitor replacement."*

### 0:55 – 1:35 | Diagnosis, Deterministic Math (₹920) & Human Confirmation
- **Visual:** Tap/speak `"The capacitor is faulty"`, then `"Completed. Parts 420, labour 500"`, then `"90 days warranty"`. Highlight the **Extracted Service Job Preview** showing `₹420 + ₹500 = ₹920` and `90 days` expiry. Send `"Yes, save it"` to open the **Confirm & Authorize Service Job Record** modal, review fields, and tap **Authorize & Save Job Record**.
- **Narration:** *"As Rajesh reports a faulty capacitor, ₹420 parts, ₹500 labour, and a 90-day warranty, TypeScript deterministically calculates the ₹920 grand total and expiry date. Nothing is saved silently—Rajesh reviews the structured draft and explicitly authorizes the save."*

### 1:35 – 2:05 | Customer Service History & Grounded Memory Recall
- **Visual:** Show the newly saved job in **Jobs** and **Customers → Anil Kumar → View History**. Switch to **Intelligence → Ask KAAMNOTE Grounded Memory Assistant**, ask *"What did I repair at Anil Kumar's house?"* (shows `CONFIRMED` answer with record citations), then ask *"What did I repair at Ramesh house?"* (shows `NO_MATCH` without inventing data).
- **Narration:** *"Every confirmed job updates the customer's service timeline and episodic memory. Later, when Rajesh asks what he repaired at Anil's house, KAAMNOTE answers strictly from verified records with citations—and honestly reports `NO_MATCH` if a customer has no history."*

### 2:05 – 2:40 | Proactive Intelligence Without Manual Request
- **Visual:** Open the **Alerts** tab. Point to the *Labour charge has not been recorded* alert on Thomas Varghese's job (`₹540` parts, `₹0` labour), tap **Approve & Execute** (updates total to `₹1,040`). Snooze or dismiss another alert, then switch to **Follow-Ups** and snooze/complete a warranty reminder.
- **Narration:** *"Without Rajesh having to ask, deterministic event-driven rules surface missing labour charges, repeat capacitor faults, expiring warranties, and overdue follow-ups—with snooze cooldowns, deduplication, and explicit approval before modifying records."*

### 2:40 – 3:00 | Dashboard, Reload Persistence & Wrap-Up
- **Visual:** Refresh the browser tab to show the `₹920` job and updated revenue persist in IndexedDB. Return to **Dashboard** showing updated revenue, active alerts count, follow-up reminders, recent activity log, and the `DEMO MODE` indicator.
- **Narration:** *"Reloading the app proves everything persists locally offline. KAAMNOTE delivers contextual memory and proactive field intelligence in one mobile-first companion built for Indian technicians."*
