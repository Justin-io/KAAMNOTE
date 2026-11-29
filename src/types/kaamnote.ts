export type VerificationState = 'CONFIRMED' | 'INFERRED' | 'UNCERTAIN';
export type SyncState = 'SYNCED' | 'PENDING_SYNC' | 'CONFLICT';
export type JobStatus = 'DRAFT' | 'DIAGNOSIS' | 'WORK_IN_PROGRESS' | 'COMPLETED' | 'FOLLOW_UP';
export type FollowUpStatus = 'PENDING' | 'DUE_TODAY' | 'OVERDUE' | 'COMPLETED' | 'DISMISSED';
export type RecommendationPriority = 'HIGH' | 'MEDIUM' | 'LOW';
export type RecommendationState = 'ACTIVE' | 'APPROVED' | 'DISMISSED' | 'SNOOZED' | 'EXPIRED';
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

export interface Customer {
  id: string;
  ownerId: string;
  name: string;
  phone: string;
  area: string;
  address: string;
  equipmentSummary: string;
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
  equipment: string;
  complaint: string;
  diagnosis: string;
  repairDetails: string;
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
  sourceReference: string;
  syncState: SyncState;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FollowUp {
  id: string;
  ownerId: string;
  customerId: string;
  customerName: string;
  jobId: string;
  equipment: string;
  reason: string;
  dueDate: string;
  status: FollowUpStatus;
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
