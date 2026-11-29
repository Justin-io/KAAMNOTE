import { z } from 'zod';

/**
 * Normalizes a customer name for reliable matching, deduplication, and search.
 */
export function normalizeCustomerName(name: string): string {
  return (name || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u0D00-\u0D7F\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Schema for AI-extracted structured fields from technician speech.
 * Unknown values MUST be null rather than invented numbers or placeholders.
 */
export const aiVoiceExtractionSchema = z.object({
  customerNameQuery: z.string().max(120).nullable().optional(),
  areaHint: z.string().max(120).nullable().optional(),
  equipment: z.string().max(160).nullable().optional(),
  complaint: z.string().max(500).nullable().optional(),
  diagnosis: z.string().max(500).nullable().optional(),
  repairDetails: z.string().max(800).nullable().optional(),
  partsSummary: z.string().max(500).nullable().optional(),
  partsTotal: z.number().min(0).max(1_000_000).nullable().optional(),
  labourCharge: z.number().min(0).max(1_000_000).nullable().optional(),
  otherCharges: z.number().min(0).max(1_000_000).nullable().optional(),
  discount: z.number().min(0).max(1_000_000).nullable().optional(),
  warrantyDays: z.number().int().min(0).max(3650).nullable().optional(),
  status: z
    .enum(['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP'])
    .nullable()
    .optional(),
  sourceLanguage: z.enum(['EN', 'ML', 'MANGLISH']).nullable().optional(),
  extractionConfidence: z.number().min(0).max(1).nullable().optional(),
  userConfirmedSave: z.boolean().default(false),
  assistantReply: z.string().min(1).max(1000),
});

export type AIVoiceExtraction = z.infer<typeof aiVoiceExtractionSchema>;

/**
 * Schema for Grounded Memory Assistant JSON output.
 */
export const groundedAssistantResponseSchema = z.object({
  answer: z.string().min(1).max(2000),
  sourceReferences: z
    .array(
      z.object({
        recordId: z.string().min(1).max(128),
        recordType: z.enum(['ServiceJob', 'Customer', 'FollowUp', 'MemoryItem']).default('ServiceJob'),
        label: z.string().min(1).max(200),
        verificationState: z.enum(['CONFIRMED', 'INFERRED', 'UNCERTAIN']).default('CONFIRMED'),
      })
    )
    .default([]),
  missingOrUncertainInfo: z.array(z.string().max(300)).optional().default([]),
  confidence: z.enum(['CONFIRMED', 'INFERRED', 'NO_MATCH']),
});

export type GroundedAssistantParsed = z.infer<typeof groundedAssistantResponseSchema>;

export const partLineItemSchema = z.object({
  name: z.string().trim().min(1, 'Part name is required').max(120),
  quantity: z.number().min(0).max(1000),
  unitPrice: z.number().min(0).max(1_000_000),
});

export const customerInputSchema = z.object({
  id: z.string().max(128).optional(),
  name: z.string().trim().min(1, 'Customer name is required').max(120),
  phone: z.string().trim().max(40).default(''),
  area: z.string().trim().min(1, 'Locality / area is required').max(120),
  address: z.string().trim().max(300).default(''),
  equipmentSummary: z.string().trim().max(300).default(''),
  notes: z.string().trim().max(600).default(''),
});

export const serviceJobCreateSchema = z.object({
  id: z.string().max(128).optional(),
  customerId: z.string().max(128).optional(),
  customerName: z.string().trim().min(1, 'Customer name is required').max(120),
  customerArea: z.string().trim().min(1, 'Customer area is required').max(120),
  equipmentId: z.string().max(128).optional(),
  equipment: z.string().trim().min(1, 'Equipment is required').max(160),
  complaint: z.string().trim().min(1, 'Complaint is required').max(500),
  diagnosis: z.string().trim().max(500).default(''),
  repairDetails: z.string().trim().max(800).default(''),
  parts: z.array(partLineItemSchema).optional(),
  partsSummary: z.string().trim().max(500).default(''),
  partsTotal: z.number().min(0).max(1_000_000).default(0),
  labourCharge: z.number().min(0).max(1_000_000).default(0),
  otherCharges: z.number().min(0).max(1_000_000).default(0),
  discount: z.number().min(0).max(1_000_000).default(0),
  warrantyDays: z.number().int().min(0).max(1825).default(0),
  status: z.enum(['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP']).default('COMPLETED'),
  sourceTranscript: z.string().max(2000).optional(),
  sourceLanguage: z.enum(['EN', 'ML', 'MANGLISH']).optional(),
  extractionConfidence: z.number().min(0).max(1).nullable().optional(),
  sourceReference: z.string().max(200).optional(),
  explicitConfirm: z.boolean().default(true),
});

export const serviceJobPatchSchema = z.object({
  customerId: z.string().max(128).optional(),
  customerName: z.string().trim().min(1).max(120).optional(),
  customerArea: z.string().trim().min(1).max(120).optional(),
  equipment: z.string().trim().min(1).max(160).optional(),
  complaint: z.string().trim().max(500).optional(),
  diagnosis: z.string().trim().max(500).optional(),
  repairDetails: z.string().trim().max(800).optional(),
  parts: z.array(partLineItemSchema).optional(),
  partsSummary: z.string().trim().max(500).optional(),
  partsTotal: z.number().min(0).max(1_000_000).optional(),
  labourCharge: z.number().min(0).max(1_000_000).optional(),
  otherCharges: z.number().min(0).max(1_000_000).optional(),
  discount: z.number().min(0).max(1_000_000).optional(),
  warrantyDays: z.number().int().min(0).max(1825).optional(),
  status: z.enum(['DRAFT', 'DIAGNOSIS', 'WORK_IN_PROGRESS', 'COMPLETED', 'FOLLOW_UP']).optional(),
  explicitUnlockCompleted: z.boolean().optional(),
});

export const snoozeDaysSchema = z.object({
  days: z.number().int().min(1).max(90).default(3),
});
