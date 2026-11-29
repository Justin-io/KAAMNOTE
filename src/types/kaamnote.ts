export type OperatingMode = 'DEMO' | 'LIVE_AI';
export type VerificationState = 'CONFIRMED' | 'INFERRED' | 'UNCERTAIN';
export type ConfirmationStatus = 'DRAFT' | 'PENDING_CONFIRMATION' | 'CONFIRMED';
export type SourceLanguage = 'EN' | 'ML' | 'MANGLISH';
export type SyncState = 'SYNCED' | 'PENDING_SYNC' | 'CONFLICT';
export type JobStatus = 'DRAFT' | 'DIAGNOSIS' | 'WORK_IN_PROGRESS' | 'COMPLETED' | 'FOLLOW_UP';
export type FollowUpStatus =
  | 'PENDING'
  | 'DUE_TODAY'
  | 'OVERDUE'
  | 'COMPLETED'
  | 'SNOOZED'
  | 'DISMISSED';
export type RecommendationPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export type RecommendationState =
  | 'ACTIVE'
  | 'APPROVED'
  | 'RESOLVED'
  | 'DISMISSED'
  | 'SNOOZED'
  | 'EXPIRED';
export type MemoryCategory = 'EPISODIC' | 'SEMANTIC' | 'PROCEDURAL';

export type AutonomyLevel = 0 | 1 | 2 | 3;

export type LiveVoiceState =
  | 'IDLE'
  | 'WAKE_WORD_DETECTED'
  | 'CONNECTING'
  | 'LISTENING'
  | 'USER_SPEAKING'
  | 'PROCESSING'
  | 'ASSISTANT_SPEAKING'
  | 'INTERRUPTED'
  | 'TOOL_EXECUTING'
  | 'RECONNECTING'
  | 'ERROR';

export type MicrophonePermissionState =
  | 'prompt'
  | 'granted'
  | 'denied'
  | 'unavailable'
  | 'unknown';

export interface SystemStatusInfo {
  status: 'ok';
  defaultMode: OperatingMode;
  liveAiConfigured: boolean;
  diagnosticMessage: string;
  geminiLiveModel: string;
  geminiTextModel: string;
  supabaseConfigured: boolean;
  supabaseUrl?: string;
  supabaseAnonKey?: string;
  backendProvider: 'supabase' | 'local-memory';
  runtimeEnvironment?: 'vercel-serverless' | 'node-server';
  liveWebSocketSupported?: boolean;
  serverTime: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email?: string;
  region: string;
  primaryTrade: string;
  preferredLanguage: string;
  wakeWordEnabled: boolean;
  wakeWordSensitivity: number;
  quietMode: boolean;
  autonomyLevel: AutonomyLevel;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface EquipmentRecord {
  id: string;
  customerId: string;
  name: string;
  brand?: string;
  model?: string;
  notes?: string;
  lastServicedAt?: string;
}

export interface Customer {
  id: string;
  ownerId: string;
  name: string;
  normalizedName?: string;
  phone: string;
  area: string;
  address: string;
  equipmentSummary: string;
  equipmentRefs?: EquipmentRecord[];
  notes: string;
  totalJobs: number;
  lastVisitDate: string;
  verificationState: VerificationState;
  syncState: SyncState;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface PartLineItem {
  name: string;
  quantity: number;
  unitPrice: number;
}

export interface ServiceJob {
  id: string;
  ownerId: string;
  customerId: string;
  customerName: string;
  customerArea: string;
  equipmentId?: string;
  equipment: string;
  complaint: string;
  diagnosis: string;
  repairDetails: string;
  parts?: PartLineItem[];
  partsSummary: string;
  partsTotal: number;
  labourCharge: number;
  otherCharges: number;
  discount: number;
  grandTotal: number;
  warrantyDays: number;
  warrantyExpiresAt: string;
  status: JobStatus;
  verificationState: VerificationState;
  confirmationStatus?: ConfirmationStatus;
  sourceTranscript?: string;
  sourceLanguage?: SourceLanguage;
  extractionConfidence?: number | null;
  sourceReference: string;
  syncState: SyncState;
  createdAt?: unknown;
  updatedAt?: unknown;
  completedAt?: string;
}

export interface FollowUp {
  id: string;
  ownerId: string;
  customerId: string;
  customerName: string;
  jobId: string;
  equipment: string;
  title?: string;
  description?: string;
  reason: string;
  dueDate: string;
  status: FollowUpStatus;
  source?: string;
  snoozedUntil?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface Recommendation {
  id: string;
  ownerId: string;
  triggerEvent: string;
  customerId: string;
  customerName: string;
  jobId: string;
  title: string;
  explanation: string;
  priority: RecommendationPriority;
  suggestedAction: string;
  requiresApproval: boolean;
  autonomyLevel: AutonomyLevel;
  state: RecommendationState;
  dedupKey: string;
  expiresAt?: string;
  cooldownUntil?: string;
  resolvedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface MemoryItem {
  id: string;
  ownerId: string;
  category: MemoryCategory;
  customerId: string;
  jobId: string;
  title: string;
  content: string;
  source: string;
  verificationState: VerificationState;
  confidence: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityLog {
  id: string;
  ownerId: string;
  actionType: string;
  summary: string;
  autonomyLevel: AutonomyLevel;
  approvedByUser: boolean;
  referenceId: string;
  createdAt?: unknown;
}

export interface GroundedSourceReference {
  recordId: string;
  recordType: 'ServiceJob' | 'Customer' | 'FollowUp' | 'MemoryItem';
  label: string;
  verificationState: VerificationState;
}

export interface GroundedQueryResponse {
  answer: string;
  sourceReferences: GroundedSourceReference[];
  missingOrUncertainInfo?: string[];
  confidence: 'CONFIRMED' | 'INFERRED' | 'NO_MATCH';
  modeUsed?: OperatingMode;
}

export interface VoiceParseResponse {
  draft: Partial<ServiceJob>;
  customerMatch: {
    status: 'EXACT' | 'AMBIGUOUS' | 'NONE';
    matches: Customer[];
    disambiguationPrompt?: string;
  } | null;
  selectedCustomer: Customer | null;
  previousJobs: ServiceJob[];
  proactiveRecommendations: Recommendation[];
  userConfirmedSave: boolean;
  assistantReply: string;
  sourceTranscript: string;
  sourceLanguage: SourceLanguage;
  extractionConfidence: number;
  modeUsed: OperatingMode;
}

export interface ActiveContextState {
  technicianName: string;
  activeCustomer: Customer | null;
  candidateCustomers: Customer[];
  activeJobDraft: Partial<ServiceJob> | null;
  equipmentBeingServiced: string;
  currentRepairStage: JobStatus;
  previousRepairSummary: string;
  outstandingQuestions: string[];
  relevantFollowUps: FollowUp[];
  pendingRecommendations: Recommendation[];
}
