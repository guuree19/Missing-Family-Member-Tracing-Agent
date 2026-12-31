/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Shared public and internal DTO contracts for FL-Agent.
 * Used by server rules, storage, and workflow tests. Not exposed via operational API endpoints.
 * Contains fictional demonstration types only — no real personal data.
 */

export type CaseStatus = 'New' | 'Active' | 'Located' | 'Reunited' | 'Closed';

export type UserRole = 'family' | 'volunteer' | 'caseworker' | 'admin';

export type ConsentStatus = 'missing' | 'pending' | 'granted' | 'withdrawn' | 'uncertain';

export type ConsentPurpose =
  | 'tracing'
  | 'identity_verification'
  | 'contact_facilitation'
  | 'information_disclosure';

export type ConsentLifecycleStatus =
  | 'pending'
  | 'granted'
  | 'withdrawn'
  | 'refused'
  | 'uncertain';

export type ProtectionHoldStatus = 'none' | 'under_review' | 'active' | 'unknown';

export type RiskAssessmentStatus = 'not_assessed' | 'low' | 'elevated' | 'high' | 'uncertain';

export type SafeguardingAssessmentStatus =
  | 'draft'
  | 'completed'
  | 'expired'
  | 'conflicting'
  | 'uncertain'
  | 'requires_review';

export type ApprovalDecision = 'pending' | 'approved' | 'rejected' | 'unknown';

export type TriStateBool = boolean | 'unknown';

export type UpdateVisibility = 'internal' | 'family_safe';

export type EvidenceType =
  | 'identity_reference'
  | 'consent_evidence'
  | 'safeguarding_evidence'
  | 'specialist_safeguarding'
  | 'renewal_review'
  | 'contact_outcome'
  | 'reunification_outcome';

export type EvidenceVerificationStatus = 'pending' | 'verified' | 'rejected' | 'revoked';

export type ParticipantRole =
  | 'missing_person'
  | 'inquirer'
  | 'matched_candidate'
  | 'guardian'
  | 'affected_relative';

/**
 * Explicit fictional case participant record with immutable subjectId and role (FL-002J.4).
 * Never exposed directly in public, family, volunteer, or standard staff DTO projections.
 */
export interface CaseParticipantRecord {
  id: string;
  caseId: string;
  subjectId: string;
  role: ParticipantRole;
  labelPlaceholder: string;
  recordedAge?: number;
  isMinor?: TriStateBool;
  registeredAt: string;
  registeredByActorId: string;
  version: number;
  isDemoData: true;
}

export type DisclosureField =
  | 'status_summary'
  | 'location'
  | 'contact_details'
  | 'match_candidate'
  | 'internal_notes';

export type DisclosurePurpose =
  | 'status_check'
  | 'case_review'
  | 'safe_contact_facilitation'
  | 'reunification_coordination'
  | 'safeguarding_review';

/**
 * Caller authorization context required by role-specific DTO projections.
 * Missing or malformed contexts fail closed.
 * Note: Purpose-specific consent lifecycle and history validation are implemented in
 * server/rules/caseRules.ts and server/services/workflowService.ts.
 */
export interface AuthorizationContext {
  actorId: string;
  actorRole: UserRole;
  targetCaseId: string;
  /** @deprecated Untrusted hint ignored by DTO projectors; authoritative CaseRecord.ownerActorIds is used. */
  isOwner?: boolean;
  /** @deprecated Untrusted hint ignored by DTO projectors; authoritative CaseRecord.assignedReviewerIds is used. */
  isAssigned?: boolean;
  /** @deprecated Untrusted hint ignored by match DTO projector; authoritative MatchRecord.status is used. */
  hasVerifiedMatch?: boolean;
  purpose: DisclosurePurpose;
  /** Explicit ISO-8601 evaluation timestamp required for sensitive DTO field disclosures (FL-002G.1). */
  evaluatedAt?: string;
  /** @deprecated Untrusted hint ignored by DTO projectors; authoritative record.governance is used. */
  governance?: SafetyGovernanceState;
}

export interface FamilySafeUpdateDTO {
  id: string;
  createdAt: string;
  message: string;
  statusChangedTo: CaseStatus;
}

export interface InternalUpdateDTO {
  id: string;
  caseId: string;
  createdAt: string;
  authorId: string;
  authorLabel: string;
  visibility: UpdateVisibility;
  message: string;
  statusChangedTo?: CaseStatus;
}

export interface RedactedSafetySummaryDTO {
  consentStatus: ConsentStatus | 'missing';
  protectionHold: ProtectionHoldStatus | 'missing';
  riskAssessment: RiskAssessmentStatus | 'missing';
  isMinor: TriStateBool | 'missing';
}

export interface VerificationChecklist {
  identityDocumentChecked: boolean;
  biologicalFeaturesMatched: boolean;
  photoTokensCrossVerified: boolean;
  verbalConfirmationSuccess: boolean;
}

/**
 * Explicit, purpose-specific consent record (FL-002G).
 * Historical records are retained rather than erased when withdrawn or refused.
 * Note: Synthetic rule model only — NOT legally valid consent.
 */
export interface ConsentRecord {
  id: string;
  caseId: string;
  subjectId: string;
  purpose: ConsentPurpose;
  permittedAction: string;
  status: ConsentLifecycleStatus;
  grantedAt?: string;
  expiresAt?: string;
  withdrawnAt?: string;
  recordedByActorId: string;
  evidenceRef: string;
  version: number;
  /**
   * Optional explicit supersession metadata for voluntary renewed consent (FL-002G.1).
   * Historical withdrawals, refusals, and grants are always preserved.
   */
  supersedesRecordId?: string;
  isVoluntaryRenewal?: boolean;
  renewalReviewedByActorId?: string;
  renewalEvidenceRef?: string;
  /**
   * Optional explicit participant identity asserting who provided this consent (FL-002J.4).
   * When present, must match subjectId so one participant cannot grant consent on behalf of another.
   */
  consentingParticipantId?: string;
  isDemoData: true;
}

/**
 * Explicit safeguarding and protection assessment record (FL-002G).
 * For minors, a documented specialist safeguarding assessment is required; a boolean
 * bestInterestCleared flag alone never authorizes sensitive actions.
 * Note: Synthetic rule model only — NOT a professionally assessed safeguarding determination.
 */
export interface SafeguardingAssessmentRecord {
  id: string;
  caseId: string;
  subjectId: string;
  status: SafeguardingAssessmentStatus;
  riskLevel: RiskAssessmentStatus;
  assessedAt: string;
  assessorId: string;
  evidenceRef: string;
  protectionHold: ProtectionHoldStatus;
  reviewRequired: boolean;
  reviewRequirements?: string[];
  validUntil: string;
  recordedAge?: number;
  isMinor?: TriStateBool;
  isSpecialistAssessment?: boolean;
  specialistAssessorId?: string;
  specialistEvidenceRef?: string;
  /**
   * Optional explicit reviewed supersession metadata for outdated assessments (FL-002H).
   * Historical assessments are preserved in append-only storage.
   */
  supersedesAssessmentId?: string;
  isSupersededReviewApproved?: boolean;
  supersessionReviewedByActorId?: string;
  supersessionEvidenceRef?: string;
  isDemoData: true;
}

/**
 * Minimal fictional EvidenceRecord model (FL-002H).
 * No document uploads, real identity documents, or external verification services.
 */
export interface EvidenceRecord {
  id: string;
  caseId: string;
  subjectId: string;
  matchId?: string;
  evidenceType: EvidenceType;
  recordedByActorId: string;
  recordedAt: string;
  verificationStatus: EvidenceVerificationStatus;
  verifiedByActorId?: string;
  verifiedAt?: string;
  reviewedByActorId?: string;
  reviewedAt?: string;
  reviewReasonCode?: string;
  version: number;
  isDemoData: true;
}

/**
 * Explicit safety governance metadata evaluated by deterministic rules.
 * Missing, undefined, 'unknown', or 'uncertain' values fail closed (block sensitive actions).
 */
export interface SafetyGovernanceState {
  consentStatus?: ConsentStatus;
  protectionHold?: ProtectionHoldStatus;
  riskAssessment?: RiskAssessmentStatus;
  isMinor?: TriStateBool;
  /** @deprecated Boolean flag alone never authorizes sensitive actions for minors under FL-002G. */
  bestInterestCleared?: TriStateBool;
  safeContactVerified?: TriStateBool;
  independentReviewerApproved?: ApprovalDecision;
  independentReviewerId?: string;
  contactFacilitationAuthorizedBy?: string;
  reunificationAuthorizedBy?: string;
  disclosureAuthorizedBy?: string;
  consentRecords?: ConsentRecord[];
  safeguardingAssessments?: SafeguardingAssessmentRecord[];
}

export interface CaseUpdateRecord {
  id: string;
  caseId: string;
  createdAt: string;
  authorId: string;
  authorLabel: string;
  visibility: UpdateVisibility;
  message: string;
  statusChangedTo?: CaseStatus;
  version?: number;
}

/**
 * Internal server in-memory case record (educational prototype; no database is provisioned).
 * Must never be returned directly to unauthenticated or public clients.
 */
export interface CaseRecord {
  id: string;
  subjectId?: string;
  label: string;
  age: number;
  gender: 'Male' | 'Female' | 'Other' | 'Prefer not to say';
  regionPlaceholder: string;
  lastKnownLocationPlaceholder: string;
  currentLocationPlaceholder?: string;
  dateMissing: string;
  reasonPlaceholder: string;
  notesPlaceholder: string;
  status: CaseStatus;
  registeredAt: string;
  inquirerLabel: string;
  inquirerRelationPlaceholder: string;
  inquirerContactPlaceholder: string;
  accessCodeHash?: string;
  supportingDocumentLabel?: string;
  governance: SafetyGovernanceState;
  ownerActorIds?: string[];
  assignedReviewerIds: string[];
  version?: number;
  isDemoData: true;
}

/**
 * Internal match proposal record.
 * Never exposed to public or family views while pending verification.
 */
export interface MatchRecord {
  id: string;
  caseId: string;
  subjectId?: string;
  candidateLabel: string;
  candidateNotesPlaceholder: string;
  status: 'Pending Verification' | 'Verified' | 'Rejected';
  proposedByUserId: string;
  proposedAt: string;
  verifiedByUserId?: string;
  verifiedAt?: string;
  verificationNotes?: string;
  identityEvidenceRef?: string;
  contactFacilitationAuthorizedAt?: string;
  contactFacilitatedAt?: string;
  contactFacilitatedBy?: string;
  contactOutcomeEvidenceRef?: string;
  reunificationOutcomeConfirmedAt?: string;
  reunificationOutcomeEvidenceRef?: string;
  checklist: VerificationChecklist;
  governance: SafetyGovernanceState;
  version?: number;
  isDemoData: true;
}

/**
 * Append-only audit event record (FL-002H / FL-002J.5).
 * Validated strictly against allowlisted keys, action codes, rule IDs, states,
 * reason codes, opaque identifiers, and hash-chain integrity metadata.
 * Note: Hash-chain verification detects tampering in memory and detects truncation
 * or history rewriting ONLY when compared against an independently protected checkpoint.
 */
export interface AuditEventRecord {
  id: string;
  timestamp: string;
  caseId?: string;
  actorId: string;
  actorRole: UserRole | 'system';
  action: string;
  targetType:
    | 'case'
    | 'match'
    | 'participant'
    | 'consent'
    | 'safeguarding'
    | 'evidence'
    | 'disclosure'
    | 'system';
  targetId: string;
  previousState?: string;
  resultingState?: string;
  ruleId?: string;
  outcome: 'allowed' | 'blocked';
  decisionCode?: string;
  reasonCodes: string[];
  rulesVersion: string;
  recordIds?: string[];
  evidenceIds?: string[];
  sequence?: number;
  previousHash?: string;
  eventHash?: string;
}

/**
 * Trusted checkpoint snapshot for detecting audit truncation and history rewriting (FL-002J.5 / M-5).
 * Must be stored/protected independently from the audited store to detect full storage replacement.
 */
export interface AuditCheckpoint {
  expectedSequence: number;
  expectedHeadHash: string;
}

export type AuditChainVerificationCode =
  | 'CHAIN_OK'
  | 'EVENT_INVALID'
  | 'DUPLICATE_AUDIT_ID'
  | 'DUPLICATE_SEQUENCE'
  | 'SEQUENCE_MISMATCH'
  | 'PREVIOUS_HASH_MISMATCH'
  | 'HASH_FORMAT_INVALID'
  | 'EVENT_HASH_MISMATCH'
  | 'CHECKPOINT_INVALID'
  | 'CHECKPOINT_TRUNCATED'
  | 'CHECKPOINT_HEAD_MISMATCH'
  | 'CHECKPOINT_REWROTE_HISTORY';

export interface AuditChainVerificationResult {
  valid: boolean;
  sequence: number;
  headHash: string;
  brokenAtSequence?: number;
  reasonCode: AuditChainVerificationCode;
  reason?: string;
}

/**
 * Strict redacted DTO intended for public / family-scoped responses.
 * Excludes contact details, locations, raw notes, access hashes,
 * sensitive evidence metadata, governance details, and unverified match information.
 */
export interface PublicCaseDTO {
  id: string;
  label: string;
  regionPlaceholder: string;
  status: CaseStatus;
  registeredAt: string;
  familySafeUpdates: FamilySafeUpdateDTO[];
  demoOnly: true;
}

/**
 * Least-privilege family-role DTO projection.
 */
export type FamilyCaseDTO = PublicCaseDTO;

/**
 * Least-privilege volunteer-role DTO projection.
 * Excludes contact details, protected locations, internal notes, sensitive evidence metadata,
 * governance, and reviewer IDs.
 */
export interface VolunteerCaseDTO {
  id: string;
  label: string;
  regionPlaceholder: string;
  status: CaseStatus;
  registeredAt: string;
  dateMissing: string;
  reasonPlaceholder: string;
  familySafeUpdates: FamilySafeUpdateDTO[];
  demoOnly: true;
}

/**
 * Least-privilege caseworker-role DTO projection (explicit allowlist).
 * Confidential fields are populated only when explicit role, assignment, purpose,
 * consent, and safeguarding disclosure checks allow.
 */
export interface CaseworkerCaseDTO {
  id: string;
  label: string;
  age: number;
  gender: CaseRecord['gender'];
  regionPlaceholder: string;
  lastKnownLocationPlaceholder?: string;
  currentLocationPlaceholder?: string;
  dateMissing: string;
  reasonPlaceholder: string;
  notesPlaceholder?: string;
  status: CaseStatus;
  registeredAt: string;
  inquirerLabel?: string;
  inquirerRelationPlaceholder?: string;
  inquirerContactPlaceholder?: string;
  supportingDocumentLabel?: string;
  assignedReviewerIds?: string[];
  safetySummary: RedactedSafetySummaryDTO;
  updates: Array<FamilySafeUpdateDTO | InternalUpdateDTO>;
  isDemoData: true;
}

/**
 * Explicit allowlist administrator DTO projection.
 * Never exposes accessCodeHash/credentials/tokens and does not bypass
 * protection, consent, risk, or purpose gates for confidential fields.
 */
export interface AdminCaseDTO extends CaseworkerCaseDTO {
  governanceSummary?: {
    consentStatus: ConsentStatus | 'missing';
    protectionHold: ProtectionHoldStatus | 'missing';
    riskAssessment: RiskAssessmentStatus | 'missing';
    isMinor: TriStateBool | 'missing';
    bestInterestCleared: TriStateBool | 'missing';
    safeContactVerified: TriStateBool | 'missing';
    independentReviewerApproved: ApprovalDecision | 'missing';
  };
}

/**
 * Internal staff DTO projection (explicit allowlist; never a strip-list).
 */
export type InternalCaseDTO = CaseworkerCaseDTO | AdminCaseDTO;

export type RoleCaseDTO =
  | FamilyCaseDTO
  | VolunteerCaseDTO
  | CaseworkerCaseDTO
  | AdminCaseDTO;

export interface FamilyMatchDTO {
  id: string;
  caseId: string;
  status: 'Verified';
  verifiedAt?: string;
  demoOnly: true;
}

export interface StaffMatchDTO {
  id: string;
  caseId: string;
  candidateLabel: string;
  status: MatchRecord['status'];
  proposedAt: string;
  verifiedAt?: string;
  candidateNotesPlaceholder?: string;
  proposedByUserId?: string;
  verifiedByUserId?: string;
  verificationNotes?: string;
  checklist?: VerificationChecklist;
  safetySummary?: RedactedSafetySummaryDTO;
  isDemoData: true;
}

export type RoleMatchDTO = FamilyMatchDTO | StaffMatchDTO;

export interface DTOProjectionResult<T> {
  allowed: boolean;
  decision: RuleDecision;
  dto: T | null;
}

export interface RuleDecision {
  ruleId: string;
  allowed: boolean;
  code: string;
  reasonCodes: string[];
  reasons: string[];
  rulesVersion: string;
}

export interface HealthResponse {
  status: 'ok';
  service: 'fl-agent-backend-foundation';
  mode: 'educational-demo-foundation';
  rulesVersion: string;
  storageDriver: 'memory';
  publicCaseEndpointsEnabled: false;
  aiIntegrationEnabled: false;
  timestamp: string;
}
