import {
  Customer,
  FollowUp,
  GroundedQueryResponse,
  GroundedSourceReference,
  MemoryItem,
  OperatingMode,
  ServiceJob,
} from '../../types/kaamnote';

export interface GroundedMemorySearchInput {
  question: string;
  customers: Customer[];
  jobs: ServiceJob[];
  followups: FollowUp[];
  memories?: MemoryItem[];
  modeUsed?: OperatingMode;
}

const STOP_WORDS = new Set([
  'what',
  'did',
  'i',
  'do',
  'repair',
  'at',
  'in',
  'on',
  'the',
  'a',
  'an',
  'for',
  'last',
  'time',
  'previous',
  'visit',
  'customer',
  'customers',
  'house',
  'home',
  'show',
  'me',
  'all',
  'is',
  'was',
  'were',
  'are',
  'have',
  'has',
  'had',
  'any',
  'which',
  'how',
  'many',
  'this',
  'that',
  's',
  'my',
  'about',
  'with',
  'from',
  'same',
  'use',
  'used',
  'their',
]);

function extractSearchTerms(question: string): string[] {
  return question
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/[^a-z0-9\u0D00-\u0D7F\s]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

/**
 * Grounded Memory Retrieval Engine
 * Retrieves answers strictly from stored application records (customers, jobs,
 * followups, memories), clearly distinguishing CONFIRMED history from INFERRED
 * drafts and missing/unrecorded data.
 */
export function queryGroundedMemory(input: GroundedMemorySearchInput): GroundedQueryResponse {
  const q = (input.question || '').trim();
  const lower = q.toLowerCase();
  const modeUsed = input.modeUsed || 'DEMO';

  if (!q) {
    return {
      answer: 'Enter a question about a customer, equipment, part, or pending follow-up.',
      sourceReferences: [],
      missingOrUncertainInfo: ['No query text provided.'],
      confidence: 'NO_MATCH',
      modeUsed,
    };
  }

  // 1. Unfinished / pending jobs or follow-ups query
  if (
    lower.includes('unfinished') ||
    lower.includes('incomplete') ||
    lower.includes('pending') ||
    lower.includes('overdue') ||
    lower.includes('follow-up') ||
    lower.includes('followup') ||
    lower.includes('follow up')
  ) {
    const unfinishedJobs = input.jobs.filter((j) => j.status !== 'COMPLETED');
    const openFollowUps = input.followups.filter(
      (f) => f.status !== 'COMPLETED' && f.status !== 'DISMISSED'
    );

    if (unfinishedJobs.length === 0 && openFollowUps.length === 0) {
      return {
        answer: 'All recorded jobs are completed and there are no pending follow-ups.',
        sourceReferences: [],
        confidence: 'CONFIRMED',
        modeUsed,
      };
    }

    const refs: GroundedSourceReference[] = [
      ...unfinishedJobs.map((j) => ({
        recordId: j.id,
        recordType: 'ServiceJob' as const,
        label: `${j.customerName} (${j.status})`,
        verificationState: j.verificationState,
      })),
      ...openFollowUps.map((f) => ({
        recordId: f.id,
        recordType: 'FollowUp' as const,
        label: `${f.customerName} (${f.dueDate} · ${f.status})`,
        verificationState: 'CONFIRMED' as const,
      })),
    ];

    const parts: string[] = [];
    if (unfinishedJobs.length > 0) {
      parts.push(
        `${unfinishedJobs.length} open job(s): ${unfinishedJobs
          .map(
            (j) =>
              `${j.customerName} (${j.equipment}, status: ${j.status}, verification: ${j.verificationState}, labour ₹${j.labourCharge})`
          )
          .join('; ')}`
      );
    }
    if (openFollowUps.length > 0) {
      parts.push(
        `${openFollowUps.length} pending follow-up(s): ${openFollowUps
          .map((f) => `${f.customerName} due ${f.dueDate} [${f.status}]`)
          .join('; ')}`
      );
    }

    const hasInferred = unfinishedJobs.some((j) => j.verificationState !== 'CONFIRMED');
    return {
      answer: `Verified local records show ${parts.join(' and ')}.`,
      sourceReferences: refs,
      missingOrUncertainInfo: hasInferred
        ? ['Some open jobs are unconfirmed drafts (verificationState: INFERRED).']
        : [],
      confidence: hasInferred ? 'INFERRED' : 'CONFIRMED',
      modeUsed,
    };
  }

  // 2. Summary count / completed AC / revenue questions
  if (
    (lower.includes('how many') || lower.includes('this week') || lower.includes('total revenue')) &&
    !input.customers.some((c) => lower.includes(c.name.toLowerCase().split(' ')[0]))
  ) {
    const wantsAc = lower.includes('ac');
    const matchingJobs = input.jobs.filter(
      (j) => j.status === 'COMPLETED' && (!wantsAc || j.equipment.toLowerCase().includes('ac'))
    );
    const totalRev = matchingJobs.reduce((sum, j) => sum + j.grandTotal, 0);
    return {
      answer:
        matchingJobs.length > 0
          ? `Found ${matchingJobs.length} verified completed ${
              wantsAc ? 'AC ' : ''
            }service job(s) totaling ₹${totalRev.toLocaleString('en-IN')}: ${matchingJobs
              .map((j) => `${j.customerName} (${j.equipment} — ₹${j.grandTotal})`)
              .join('; ')}.`
          : 'No matching completed service records were found.',
      sourceReferences: matchingJobs.map((j) => ({
        recordId: j.id,
        recordType: 'ServiceJob' as const,
        label: `${j.sourceReference || j.id} — ${j.customerName} (₹${j.grandTotal})`,
        verificationState: j.verificationState,
      })),
      confidence: matchingJobs.length > 0 ? 'CONFIRMED' : 'NO_MATCH',
      modeUsed,
    };
  }

  // 3. Match specific customers in the question
  const matchedCustomers = input.customers.filter((c) => {
    const full = c.name.toLowerCase();
    const first = full.split(' ')[0];
    const area = c.area.toLowerCase().split(',')[0].trim();
    return lower.includes(full) || (first.length >= 3 && lower.includes(first)) || (area.length >= 3 && lower.includes(area));
  });

  if (matchedCustomers.length > 0) {
    // Narrow by area if multiple customers share first name (e.g. Anil Edappally vs Anil Kakkanad)
    const areaNarrowed = matchedCustomers.filter((c) => {
      const areaToken = c.area.toLowerCase().split(',')[0].trim();
      return areaToken.length >= 3 && lower.includes(areaToken);
    });
    const targetCustomers = areaNarrowed.length > 0 ? areaNarrowed : matchedCustomers;
    const targetIds = new Set(targetCustomers.map((c) => c.id));

    const custJobs = input.jobs.filter((j) => targetIds.has(j.customerId));
    const custMemories = (input.memories || []).filter((m) => targetIds.has(m.customerId));

    if (custJobs.length === 0 && custMemories.length === 0) {
      return {
        answer: `Customer profile found for ${targetCustomers
          .map((c) => `${c.name} (${c.area})`)
          .join(', ')}, but there are no recorded past service jobs yet.`,
        sourceReferences: targetCustomers.map((c) => ({
          recordId: c.id,
          recordType: 'Customer' as const,
          label: `${c.name} (${c.area})`,
          verificationState: c.verificationState,
        })),
        missingOrUncertainInfo: ['No completed or draft service jobs exist for this customer yet.'],
        confidence: 'NO_MATCH',
        modeUsed,
      };
    }

    const confirmedJobs = custJobs.filter((j) => j.verificationState === 'CONFIRMED');
    const inferredJobs = custJobs.filter((j) => j.verificationState !== 'CONFIRMED');

    const summaries = custJobs.map((j) => {
      const statusBadge =
        j.verificationState === 'CONFIRMED' ? 'Verified' : `Unconfirmed (${j.verificationState})`;
      return `[${statusBadge}] ${j.customerName} (${j.customerArea}) — ${j.equipment}: Diagnosis "${
        j.diagnosis || j.complaint
      }". ${j.repairDetails ? `${j.repairDetails} ` : ''}Parts: ₹${j.partsTotal}, Labour: ₹${
        j.labourCharge
      }, Total: ₹${j.grandTotal}${
        j.warrantyDays > 0
          ? ` (${j.warrantyDays}-day warranty until ${j.warrantyExpiresAt || 'N/A'})`
          : ' (no warranty recorded)'
      }`;
    });

    const missingNotes: string[] = [];
    if (targetCustomers.length > 1) {
      missingNotes.push(
        `Multiple matching customers (${targetCustomers.map((c) => `${c.name} in ${c.area}`).join(' & ')}); specify area to narrow down.`
      );
    }
    if (inferredJobs.length > 0) {
      missingNotes.push(
        `${inferredJobs.length} record(s) are unconfirmed drafts awaiting technician authorization.`
      );
    }
    if (custJobs.some((j) => j.labourCharge === 0)) {
      missingNotes.push('One or more records have ₹0 labour charge recorded.');
    }

    return {
      answer: summaries.join(' | '),
      sourceReferences: [
        ...custJobs.map((j) => ({
          recordId: j.id,
          recordType: 'ServiceJob' as const,
          label: `${j.sourceReference || j.id} — ${j.customerName}`,
          verificationState: j.verificationState,
        })),
        ...custMemories.map((m) => ({
          recordId: m.id,
          recordType: 'MemoryItem' as const,
          label: m.title,
          verificationState: m.verificationState,
        })),
      ],
      missingOrUncertainInfo: missingNotes,
      confidence: confirmedJobs.length > 0 ? 'CONFIRMED' : 'INFERRED',
      modeUsed,
    };
  }

  // 4. General keyword search across jobs & memories (parts, equipment, diagnosis)
  const terms = extractSearchTerms(q);
  if (terms.length > 0) {
    const scoredJobs = input.jobs
      .map((job) => {
        const haystack = `${job.customerName} ${job.customerArea} ${job.equipment} ${job.complaint} ${job.diagnosis} ${job.repairDetails} ${job.partsSummary}`.toLowerCase();
        const hits = terms.filter((t) => haystack.includes(t)).length;
        return { job, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits);

    const scoredMemories = (input.memories || [])
      .map((mem) => {
        const haystack = `${mem.title} ${mem.content} ${mem.source}`.toLowerCase();
        const hits = terms.filter((t) => haystack.includes(t)).length;
        return { mem, hits };
      })
      .filter((x) => x.hits > 0)
      .sort((a, b) => b.hits - a.hits);

    if (scoredJobs.length > 0 || scoredMemories.length > 0) {
      const topJobs = scoredJobs.slice(0, 3).map((s) => s.job);
      const topMems = scoredMemories.slice(0, 2).map((s) => s.mem);
      const parts: string[] = [];
      if (topJobs.length > 0) {
        parts.push(
          topJobs
            .map(
              (j) =>
                `${j.customerName} (${j.equipment}): ${j.diagnosis || j.complaint} — Parts: ${
                  j.partsSummary || `₹${j.partsTotal}`
                }, Total ₹${j.grandTotal} [${j.verificationState}]`
            )
            .join('; ')
        );
      }
      if (topMems.length > 0) {
        parts.push(topMems.map((m) => `${m.title}: ${m.content}`).join('; '));
      }

      const anyConfirmed =
        topJobs.some((j) => j.verificationState === 'CONFIRMED') ||
        topMems.some((m) => m.verificationState === 'CONFIRMED');

      return {
        answer: `Matching stored records: ${parts.join(' | ')}`,
        sourceReferences: [
          ...topJobs.map((j) => ({
            recordId: j.id,
            recordType: 'ServiceJob' as const,
            label: `${j.sourceReference || j.id} — ${j.customerName}`,
            verificationState: j.verificationState,
          })),
          ...topMems.map((m) => ({
            recordId: m.id,
            recordType: 'MemoryItem' as const,
            label: m.title,
            verificationState: m.verificationState,
          })),
        ],
        missingOrUncertainInfo: [],
        confidence: anyConfirmed ? 'CONFIRMED' : 'INFERRED',
        modeUsed,
      };
    }
  }

  // 5. No match — never hallucinate or fabricate records!
  return {
    answer: `No verified service records or customer history matched "${q}". Check the customer name or search the Customer Directory directly.`,
    sourceReferences: [],
    missingOrUncertainInfo: [
      `Searched ${input.customers.length} customer(s), ${input.jobs.length} job(s), and ${(input.memories || []).length} memory item(s) with no verified match.`,
    ],
    confidence: 'NO_MATCH',
    modeUsed,
  };
}
