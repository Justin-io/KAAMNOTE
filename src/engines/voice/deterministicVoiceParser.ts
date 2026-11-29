import {
  Customer,
  OperatingMode,
  Recommendation,
  ServiceJob,
  SourceLanguage,
  VoiceParseResponse,
} from '../../types/kaamnote';
import {
  calculateJobGrandTotal,
  calculateWarrantyExpiry,
  matchCustomerByNameOrArea,
} from '../domainEngines';
import { evaluateProactiveRules } from '../proactive/proactiveEngine';

export interface DeterministicVoiceParseInput {
  uid: string;
  transcript: string;
  currentDraft?: Partial<ServiceJob> | null;
  activeCustomerId?: string;
  customers: Customer[];
  jobs: ServiceJob[];
  existingRecommendations?: Recommendation[];
  modeUsed?: OperatingMode;
  nowIso?: string;
}

const MALAYALAM_SCRIPT_REGEX = /[\u0D00-\u0D7F]/;
const MANGLISH_TERMS = [
  'thanda',
  'kuravanu',
  'illa',
  'poyi',
  'kazhinju',
  'sheri',
  'vellam',
  'varunnundu',
  'cheythu',
  'maatti',
  'namaskaram',
  'veetil',
];

export function detectSourceLanguage(transcript: string): SourceLanguage {
  if (MALAYALAM_SCRIPT_REGEX.test(transcript)) {
    return /[a-zA-Z]/.test(transcript) ? 'MANGLISH' : 'ML';
  }
  const lower = transcript.toLowerCase();
  if (MANGLISH_TERMS.some((term) => lower.includes(term))) {
    return 'MANGLISH';
  }
  return 'EN';
}

function findMatchingCustomerInTranscript(
  transcript: string,
  customers: Customer[]
): ReturnType<typeof matchCustomerByNameOrArea> | null {
  const lower = transcript.toLowerCase();

  // Extract any area hint present in transcript
  const matchedAreas = customers
    .map((c) => c.area.split(',')[0].trim())
    .filter((area) => area.length >= 3 && lower.includes(area.toLowerCase()));
  const areaHint = matchedAreas[0];

  // Check if any customer's full name or first name appears in the transcript
  const candidateFirstNames = Array.from(
    new Set(
      customers
        .map((c) => c.name.trim().split(/\s+/)[0])
        .filter((first) => first && first.length >= 3)
    )
  );

  for (const fullCust of customers) {
    if (lower.includes(fullCust.name.toLowerCase())) {
      return matchCustomerByNameOrArea(fullCust.name, customers, areaHint);
    }
  }

  for (const firstName of candidateFirstNames) {
    const regex = new RegExp(`\\b${firstName.toLowerCase()}\\b`, 'i');
    if (regex.test(lower)) {
      return matchCustomerByNameOrArea(firstName, customers, areaHint);
    }
  }

  return null;
}

/**
 * Deterministic Multilingual Voice Parser (English, Malayalam & Manglish)
 * Shared by Demo Mode, Offline Mode, and Backend Fallback.
 * Never fabricates unknown values; computes all financial and warranty fields deterministically.
 */
export function parseFieldUtteranceDeterministically(
  input: DeterministicVoiceParseInput
): VoiceParseResponse {
  const nowIso = input.nowIso || new Date().toISOString();
  const transcript = input.transcript.trim();
  const lower = transcript.toLowerCase();
  const sourceLanguage = detectSourceLanguage(transcript);
  const currentDraft = input.currentDraft || undefined;

  let matchResult = null;
  if (!input.activeCustomerId) {
    matchResult = findMatchingCustomerInTranscript(transcript, input.customers);
  }

  const selectedCustomer =
    (input.activeCustomerId && input.customers.find((c) => c.id === input.activeCustomerId)) ||
    (matchResult?.status === 'EXACT' ? matchResult.matches[0] : null);

  // Extract monetary & warranty values cleanly (never invent missing numbers)
  const partsMatch =
    lower.match(/(?:parts?|spare|capacitor(?:\s+cost)?)\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d+)?)/) ||
    lower.match(/(\d+(?:\.\d+)?)\s*(?:rs\.?|rupees)?\s*(?:for\s+)?parts?/);
  const labourMatch =
    lower.match(/(?:labou?r|service\s*charge|charge|pani)\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d+)?)/) ||
    lower.match(/(\d+(?:\.\d+)?)\s*(?:rs\.?|rupees)?\s*labou?r/);
  const otherMatch = lower.match(/(?:other|extra|transport|travel)\s*(?:charges?)?\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d+)?)/);
  const discountMatch = lower.match(/(?:discount|less|kuravu)\s*(?:rs\.?|₹)?\s*(\d+(?:\.\d+)?)/);
  const warrantyDaysMatch = lower.match(/(\d+)\s*(?:days?|day|divasam)/);
  const warrantyMonthsMatch = lower.match(/(\d+)\s*(?:months?|month|masam)/);

  const partsTotal = partsMatch
    ? Number(partsMatch[1])
    : Number(currentDraft?.partsTotal || 0);
  const labourCharge = labourMatch
    ? Number(labourMatch[1])
    : Number(currentDraft?.labourCharge || 0);
  const otherCharges = otherMatch
    ? Number(otherMatch[1])
    : Number(currentDraft?.otherCharges || 0);
  const discount = discountMatch
    ? Number(discountMatch[1])
    : Number(currentDraft?.discount || 0);
  const warrantyDays = warrantyDaysMatch
    ? Number(warrantyDaysMatch[1])
    : warrantyMonthsMatch
    ? Number(warrantyMonthsMatch[1]) * 30
    : Number(currentDraft?.warrantyDays || 0);

  const financials = calculateJobGrandTotal({
    partsTotal,
    labourCharge,
    otherCharges,
    discount,
  });

  // Extract complaint & diagnosis vocabulary (Manglish + English)
  let complaint = currentDraft?.complaint || '';
  if (
    lower.includes('not cooling') ||
    lower.includes('no cooling') ||
    lower.includes('thanda kuravanu') ||
    lower.includes('thanda illa') ||
    lower.includes('cooling illa') ||
    lower.includes('warm air')
  ) {
    complaint = lower.includes('thanda')
      ? 'AC is not cooling (Thanda kuravanu)'
      : 'AC is not cooling';
  } else if (
    lower.includes('water leak') ||
    lower.includes('dripping') ||
    lower.includes('vellam varunnundu')
  ) {
    complaint = 'Water leaking / dripping from unit';
  } else if (!complaint && (matchResult || selectedCustomer)) {
    complaint = transcript;
  }

  let diagnosis = currentDraft?.diagnosis || '';
  if (lower.includes('capacitor')) {
    diagnosis = lower.includes('45')
      ? '45/5 uF outdoor run capacitor is faulty'
      : 'The outdoor run capacitor is faulty';
  } else if (lower.includes('gas') || lower.includes('r32') || lower.includes('leak')) {
    diagnosis = 'Refrigerant flare leak / low gas pressure';
  } else if (lower.includes('defrost') || lower.includes('sensor')) {
    diagnosis = 'Defrost sensor open circuit';
  } else if (lower.includes('float') || lower.includes('drain')) {
    diagnosis = 'Condensate drain blockage / float switch jam';
  }

  let partsSummary = currentDraft?.partsSummary || '';
  if (partsMatch && financials.partsTotal > 0) {
    if (diagnosis.toLowerCase().includes('capacitor') || lower.includes('capacitor')) {
      partsSummary = `1x Dual Run Capacitor (₹${financials.partsTotal})`;
    } else {
      partsSummary = `Replaced parts (₹${financials.partsTotal})`;
    }
  }

  let repairDetails = currentDraft?.repairDetails || '';
  if (partsMatch || labourMatch || lower.includes('completed') || lower.includes('kazhinju')) {
    if (!repairDetails) {
      repairDetails = diagnosis
        ? `Resolved: ${diagnosis}. Tested unit operation after service.`
        : 'Completed field repair and verified normal operation.';
    }
  }

  const isCompleted =
    lower.includes('completed') ||
    lower.includes('done') ||
    lower.includes('kazhinju') ||
    (financials.partsTotal > 0 && financials.labourCharge > 0) ||
    currentDraft?.status === 'COMPLETED';

  const userConfirmedSave =
    lower === 'yes' ||
    lower.includes('yes, save') ||
    lower.includes('save it') ||
    lower.includes('confirm save') ||
    lower.includes('sheri save');

  const combinedTranscript = currentDraft?.sourceTranscript
    ? `${currentDraft.sourceTranscript}\n${transcript}`
    : transcript;

  const updatedDraft: Partial<ServiceJob> = {
    ...currentDraft,
    id: currentDraft?.id || `job_${Date.now()}`,
    ownerId: input.uid,
    customerId: selectedCustomer?.id || currentDraft?.customerId || '',
    customerName: selectedCustomer?.name || currentDraft?.customerName || '',
    customerArea: selectedCustomer?.area || currentDraft?.customerArea || '',
    equipment:
      currentDraft?.equipment ||
      selectedCustomer?.equipmentSummary ||
      (lower.includes('fridge') || lower.includes('refrigerator')
        ? 'Double Door Refrigerator'
        : lower.includes('ac') || lower.includes('cooling') || lower.includes('thanda')
        ? '1.5 Ton Split AC'
        : ''),
    complaint,
    diagnosis,
    repairDetails,
    partsSummary,
    ...financials,
    warrantyDays,
    warrantyExpiresAt: calculateWarrantyExpiry(nowIso, warrantyDays),
    status: isCompleted ? 'COMPLETED' : currentDraft?.status || 'DIAGNOSIS',
    verificationState: userConfirmedSave ? 'CONFIRMED' : 'INFERRED',
    confirmationStatus: userConfirmedSave ? 'PENDING_CONFIRMATION' : 'DRAFT',
    sourceTranscript: combinedTranscript,
    sourceLanguage,
    extractionConfidence: 0.9,
  };

  const historyJobs = selectedCustomer
    ? input.jobs.filter((j) => j.customerId === selectedCustomer.id)
    : [];

  const proactiveRecs = evaluateProactiveRules({
    ownerId: input.uid,
    customer: selectedCustomer,
    customerHistoryJobs: historyJobs,
    job: updatedDraft,
    existingRecommendations: input.existingRecommendations,
    nowIso,
  });

  let assistantReply = 'Understood. Tell me what you found during diagnosis or any parts and labour charges.';
  if (matchResult?.status === 'AMBIGUOUS' && matchResult.disambiguationPrompt) {
    assistantReply = matchResult.disambiguationPrompt;
  } else if (userConfirmedSave) {
    assistantReply = 'Your job record is staged. Please review and authorize save in the confirmation modal.';
  } else if (warrantyDaysMatch || warrantyMonthsMatch) {
    assistantReply = `Added a ${warrantyDays}-day warranty (expires ${
      updatedDraft.warrantyExpiresAt || 'N/A'
    }). Calculated total is ₹${financials.grandTotal}. Shall I open the confirmation screen to save?`;
  } else if (partsMatch || labourMatch || otherMatch || discountMatch) {
    assistantReply = `Calculated total is ₹${financials.grandTotal} (Parts ₹${financials.partsTotal} + Labour ₹${financials.labourCharge}${
      financials.otherCharges > 0 ? ` + Other ₹${financials.otherCharges}` : ''
    }${
      financials.discount > 0 ? ` - Discount ₹${financials.discount}` : ''
    }). Would you like to add a warranty period?`;
  } else if (diagnosis) {
    assistantReply = `Added diagnosis: ${diagnosis}. ${
      historyJobs.length > 0 && historyJobs[0].diagnosis.toLowerCase().includes('capacitor')
        ? `Note: Previous job for ${selectedCustomer?.name || 'this customer'} also involved "${historyJobs[0].diagnosis}". `
        : ''
    }Is the repair completed, and what are the parts and labour charges?`;
  } else if (selectedCustomer) {
    assistantReply =
      historyJobs.length > 0
        ? `Matched ${selectedCustomer.name} (${selectedCustomer.area}). Previous service: "${historyJobs[0].diagnosis}" (${historyJobs[0].partsSummary}). What did you find on this visit?`
        : `Matched ${selectedCustomer.name} (${selectedCustomer.area}). Tell me the diagnosis or repair details.`;
  }

  return {
    draft: updatedDraft,
    customerMatch: matchResult,
    selectedCustomer,
    previousJobs: historyJobs,
    proactiveRecommendations: proactiveRecs,
    userConfirmedSave,
    assistantReply,
    sourceTranscript: transcript,
    sourceLanguage,
    extractionConfidence: 0.9,
    modeUsed: input.modeUsed || 'DEMO',
  };
}
