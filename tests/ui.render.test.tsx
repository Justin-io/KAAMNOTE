import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

// Setup DOM globals BEFORE importing React / @testing-library/react
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
  url: 'http://localhost:3000/',
});

Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true });
Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true });
Object.defineProperty(globalThis, 'navigator', {
  value: {
    userAgent: 'node-jsdom',
    onLine: true,
    language: 'en-IN',
  },
  configurable: true,
});
Object.defineProperty(globalThis, 'localStorage', {
  value: dom.window.localStorage,
  configurable: true,
});
Object.defineProperty(globalThis, 'HTMLElement', { value: dom.window.HTMLElement, configurable: true });
Object.defineProperty(globalThis, 'Event', { value: dom.window.Event, configurable: true });
Object.defineProperty(globalThis, 'KeyboardEvent', { value: dom.window.KeyboardEvent, configurable: true });
Object.defineProperty(dom.window, 'matchMedia', {
  value: () => ({
    matches: false,
    media: '',
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }),
  configurable: true,
});
Object.defineProperty(globalThis, 'matchMedia', {
  value: dom.window.matchMedia,
  configurable: true,
});

// Mock fetch for offline/demo UI integration without requiring external server
globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes('/api/system/status')) {
    return new Response(
      JSON.stringify({
        status: 'ok',
        defaultMode: 'DEMO',
        liveAiConfigured: false,
        diagnosticMessage: 'Live AI credentials not configured — running in Demo Mode',
        geminiLiveModel: 'gemini-3.8-live',
        geminiTextModel: 'gemini-4-hydrogen',
        supabaseConfigured: false,
        backendProvider: 'local-memory',
        serverTime: new Date().toISOString(),
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  });
}) as typeof fetch;

const React = await import('react');
const { render, screen, fireEvent, waitFor, cleanup } = await import('@testing-library/react');
const { default: App } = await import('../src/App');
const { resetLocalDatabaseForOwner } = await import('../src/lib/offlineDb');

test('UI Integration: renders Demo Mode, completes end-to-end Anil AC voice workflow, persists across reload, and resolves proactive/memory flows', async () => {
  await resetLocalDatabaseForOwner('demo_technician_kerala');

  render(React.createElement(App));

  // 1. Verify Demo Mode badge & diagnostic banner
  const modeBadge = await screen.findByTestId('operating-mode-badge');
  assert.ok(modeBadge.textContent?.includes('DEMO MODE'));

  const diagnosticBanner = await screen.findByTestId('mode-diagnostic-banner');
  assert.ok(
    diagnosticBanner.textContent?.includes(
      'Live AI credentials not configured — running in Demo Mode'
    )
  );

  // Attempting mode switch without credentials keeps DEMO MODE cleanly
  fireEvent.click(modeBadge);
  assert.ok(screen.getByTestId('operating-mode-badge').textContent?.includes('DEMO MODE'));

  // Verify Dashboard key sections loaded
  assert.ok(await screen.findByText(/Namaskaram, Rajesh Nair/i));
  assert.ok(screen.getByText(/Prioritized Proactive Intelligence/i));
  assert.ok(screen.getByText(/Warranty & Follow-Up Reminders/i));
  assert.ok(screen.getByText(/Recent Activity & Authorizations/i));

  // 2. Navigate to Voice tab and run full Anil AC Capacitor workflow
  const voiceNavButtons = screen.getAllByRole('button', { name: /^Voice$/i });
  fireEvent.click(voiceNavButtons[0]);

  const input = await screen.findByPlaceholderText(/Speak or type in Malayalam/i);

  // Utterance 1: "Anil's AC is not cooling" -> Triggers disambiguation
  fireEvent.click(screen.getByRole('button', { name: /Anil's AC is not cooling/i }));

  await waitFor(() => {
    assert.ok(screen.getByText(/Disambiguation Required/i));
  });

  // Select Anil Kumar (Edappally)
  fireEvent.click(screen.getByRole('button', { name: /Anil Kumar.*Edappally/i }));

  // Utterance 2: "The capacitor is faulty"
  fireEvent.click(screen.getByRole('button', { name: /The capacitor is faulty/i }));
  await waitFor(() => {
    assert.ok(screen.getAllByText(/outdoor run capacitor is faulty/i).length >= 1);
  });

  // Utterance 3: "Completed. Parts 420, labour 500" -> deterministic ₹920
  fireEvent.click(screen.getByRole('button', { name: /Completed\. Parts 420, labour 500/i }));

  await waitFor(() => {
    assert.equal(screen.getByTestId('voice-preview-grand-total').textContent, '₹920');
  });

  // Utterance 4: "90 days warranty"
  fireEvent.click(screen.getByRole('button', { name: /90 days warranty/i }));
  await waitFor(() => {
    assert.ok(screen.getAllByText(/Added a 90-day warranty/i).length >= 1);
  });

  // Utterance 5: Manual typed confirmation "Yes, save it" -> opens Confirmation Modal
  fireEvent.change(input, { target: { value: 'Yes, save it' } });
  fireEvent.submit(input.closest('form')!);

  const modalHeading = await screen.findByText(/Confirm & Authorize Service Job Record/i);
  assert.ok(modalHeading);
  await waitFor(() => {
    assert.equal(screen.getByTestId('modal-grand-total').textContent, '₹920');
  });

  // Authorize & Save Job Record
  fireEvent.click(screen.getByRole('button', { name: /Authorize & Save Job Record/i }));

  await waitFor(() => {
    assert.ok(screen.getByText(/Confirmed Total/i));
    assert.ok(screen.getAllByText('₹920').length >= 1);
  });

  // 3. Navigate to Intelligence -> Grounded Memory Q&A & Follow-up Snooze
  const intelNav = screen.getByRole('button', { name: /Intelligence/i });
  fireEvent.click(intelNav);

  // Ask about unknown customer Ramesh -> NO_MATCH (never fabricates)
  const memInput = await screen.findByPlaceholderText(/Ask about past visits/i);
  fireEvent.change(memInput, { target: { value: 'What did I repair at Ramesh house?' } });
  fireEvent.submit(memInput.closest('form')!);

  await waitFor(() => {
    const res = screen.getByTestId('grounded-query-result');
    assert.ok(res.textContent?.includes('NO_MATCH'));
  });

  // Ask about Anil -> CONFIRMED with source citations
  fireEvent.change(memInput, { target: { value: "What did I repair at Anil Kumar's house?" } });
  fireEvent.submit(memInput.closest('form')!);

  await waitFor(() => {
    const res = screen.getByTestId('grounded-query-result');
    assert.ok(res.textContent?.includes('CONFIRMED'));
    assert.ok(res.textContent?.includes('920'));
  });

  // Dismiss a proactive recommendation
  const dismissButtons = screen.getAllByRole('button', { name: /^Dismiss$/i });
  fireEvent.click(dismissButtons[0]);

  // Switch to Follow-Ups tab and snooze a follow-up
  fireEvent.click(screen.getByRole('button', { name: /^Follow-Ups \(/i }));
  const snoozeButtons = await screen.findAllByRole('button', { name: /Snooze \+3d/i });
  fireEvent.click(snoozeButtons[0]);

  // 4. Simulate full page reload by unmounting and re-mounting <App />
  cleanup();
  render(React.createElement(App));

  await waitFor(() => {
    // Verify saved ₹920 job survived reload in IndexedDB
    const matches = screen.getAllByText('₹920');
    assert.ok(matches.length >= 1);
  });

  cleanup();
});

test('UI Integration: manual job creation never fabricates defaults and Settings Reset Demo Data restores clean seed', async () => {
  await resetLocalDatabaseForOwner('demo_technician_kerala');
  render(React.createElement(App));

  // 1. Navigate to Jobs -> New Manual / Voice Job
  const jobsButtons = await screen.findAllByRole('button', { name: /^Jobs$/i });
  fireEvent.click(jobsButtons[0]);
  fireEvent.click(await screen.findByRole('button', { name: /New Manual \/ Voice Job/i }));

  const custNameInput = (await screen.findByLabelText(/Customer Name/i)) as HTMLInputElement;
  const partsInput = screen.getByLabelText(/Parts \(₹\)/i) as HTMLInputElement;
  const diagnosisInput = screen.getByLabelText(/Technician Diagnosis/i) as HTMLInputElement;

  // Must NOT prefill Anil Kumar, capacitor, or 420 on blank manual job!
  assert.equal(custNameInput.value, '');
  assert.equal(diagnosisInput.value, '');
  assert.equal(partsInput.value, '0');

  // Escape closes modal cleanly
  fireEvent.keyDown(window, { key: 'Escape' });
  await waitFor(() => {
    assert.equal(screen.queryByRole('dialog'), null);
  });

  // 2. Navigate to Customers -> Add Customer -> verify appears in directory
  fireEvent.click(screen.getAllByRole('button', { name: /^Customers$/i })[0]);
  fireEvent.click(await screen.findByRole('button', { name: /Add Customer/i }));
  fireEvent.change(screen.getByPlaceholderText(/Customer Name/i), {
    target: { value: 'Suresh Babu' },
  });
  fireEvent.change(screen.getByPlaceholderText(/Locality \(e\.g\./i), {
    target: { value: 'Tripunithura, Kochi' },
  });
  fireEvent.click(screen.getByRole('button', { name: /Save Customer/i }));
  assert.ok(await screen.findByText('Suresh Babu'));

  // 3. Navigate to Settings -> Reset Demo Data -> Suresh Babu removed, clean seed restored
  fireEvent.click(screen.getAllByRole('button', { name: /^Settings$/i })[0]);
  fireEvent.click(await screen.findByRole('button', { name: /Reset Demo Data/i }));
  assert.ok(await screen.findByText(/Demo workspace reset to clean Kerala sample dataset/i));

  fireEvent.click(screen.getAllByRole('button', { name: /^Customers$/i })[0]);
  await waitFor(() => {
    assert.equal(screen.queryByText('Suresh Babu'), null);
    assert.ok(screen.getByText('Anil Kumar'));
  });

  cleanup();
});
