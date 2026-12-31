/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  CaseStatus,
  ConsentLifecycleStatus,
  ConsentPurpose,
  DisclosureField,
  DisclosurePurpose,
  EvidenceType,
  EvidenceVerificationStatus,
  ParticipantRole,
  ProtectionHoldStatus,
  RiskAssessmentStatus,
  SafeguardingAssessmentStatus,
  UserRole,
} from '../../src/shared/types.ts';

/**
 * Version identifier attached to every deterministic rule decision and audit event.
 * Increment whenever transition, verification, hold, consent, or disclosure rules change.
 */
export const RULES_VERSION = '2026-12-30.fl002j8.v1';

/**
 * Explicit role-based case status transition matrix (deny by default for any unlisted pair or role).
 * Volunteers cannot transition cases to Located, Reunited, or Closed.
 */
export const CASE_TRANSITION_RULES: Readonly<
  Record<CaseStatus, Readonly<Partial<Record<CaseStatus, ReadonlySet<UserRole>>>>>
> = Object.freeze({
  New: Object.freeze({
    Active: new Set<UserRole>(['volunteer', 'caseworker', 'admin']),
    Closed: new Set<UserRole>(['caseworker', 'admin']),
  }),
  Active: Object.freeze({
    Located: new Set<UserRole>(['caseworker', 'admin']),
    Closed: new Set<UserRole>(['caseworker', 'admin']),
  }),
  Located: Object.freeze({
    Reunited: new Set<UserRole>(['caseworker', 'admin']),
    Active: new Set<UserRole>(['caseworker', 'admin']),
    Closed: new Set<UserRole>(['caseworker', 'admin']),
  }),
  Reunited: Object.freeze({
    Closed: new Set<UserRole>(['admin']),
  }),
  Closed: Object.freeze({
    Active: new Set<UserRole>(['admin']),
  }),
});

/**
 * Allowed case status transitions derived from CASE_TRANSITION_RULES (deny by default for any unlisted pair).
 */
export const ALLOWED_CASE_TRANSITIONS: Readonly<Record<CaseStatus, ReadonlyArray<CaseStatus>>> =
  Object.freeze({
    New: Object.freeze(Object.keys(CASE_TRANSITION_RULES.New) as CaseStatus[]),
    Active: Object.freeze(Object.keys(CASE_TRANSITION_RULES.Active) as CaseStatus[]),
    Located: Object.freeze(Object.keys(CASE_TRANSITION_RULES.Located) as CaseStatus[]),
    Reunited: Object.freeze(Object.keys(CASE_TRANSITION_RULES.Reunited) as CaseStatus[]),
    Closed: Object.freeze(Object.keys(CASE_TRANSITION_RULES.Closed) as CaseStatus[]),
  });

/**
 * Explicit allowlists for runtime authorization validation (deny by default).
 */
export const SUPPORTED_USER_ROLES: ReadonlySet<UserRole> = new Set([
  'family',
  'volunteer',
  'caseworker',
  'admin',
]);

export const DISCLOSURE_FIELDS: ReadonlySet<DisclosureField> = new Set([
  'status_summary',
  'location',
  'contact_details',
  'match_candidate',
  'internal_notes',
]);

export const ALLOWED_DISCLOSURE_PURPOSES: ReadonlySet<DisclosurePurpose> = new Set([
  'status_check',
  'case_review',
  'safe_contact_facilitation',
  'reunification_coordination',
  'safeguarding_review',
]);

export const ALLOWED_PURPOSES_BY_FIELD: Readonly<
  Record<DisclosureField, ReadonlySet<DisclosurePurpose>>
> = Object.freeze({
  status_summary: new Set<DisclosurePurpose>([
    'status_check',
    'case_review',
    'safe_contact_facilitation',
    'reunification_coordination',
    'safeguarding_review',
  ]),
  internal_notes: new Set<DisclosurePurpose>(['case_review', 'safeguarding_review']),
  match_candidate: new Set<DisclosurePurpose>([
    'case_review',
    'reunification_coordination',
    'safeguarding_review',
  ]),
  location: new Set<DisclosurePurpose>([
    'safe_contact_facilitation',
    'reunification_coordination',
    'safeguarding_review',
  ]),
  contact_details: new Set<DisclosurePurpose>([
    'safe_contact_facilitation',
    'reunification_coordination',
  ]),
});

/**
 * Roles allowed to execute sensitive verification/reunification/disclosure decisions.
 */
export const VERIFIER_ROLES: ReadonlySet<UserRole> = new Set(['caseworker', 'admin']);
export const STAFF_ROLES: ReadonlySet<UserRole> = new Set(['volunteer', 'caseworker', 'admin']);

/**
 * Explicit allowlists for FL-002G consent lifecycle and safeguarding evaluations.
 */
export const CONSENT_PURPOSES: ReadonlySet<ConsentPurpose> = new Set([
  'tracing',
  'identity_verification',
  'contact_facilitation',
  'information_disclosure',
]);

export const CONSENT_LIFECYCLE_STATUSES: ReadonlySet<ConsentLifecycleStatus> = new Set([
  'pending',
  'granted',
  'withdrawn',
  'refused',
  'uncertain',
]);

export const SAFEGUARDING_ASSESSMENT_STATUSES: ReadonlySet<SafeguardingAssessmentStatus> = new Set([
  'draft',
  'completed',
  'expired',
  'conflicting',
  'uncertain',
  'requires_review',
]);

export const RISK_ASSESSMENT_STATUSES: ReadonlySet<RiskAssessmentStatus> = new Set([
  'not_assessed',
  'low',
  'elevated',
  'high',
  'uncertain',
]);

export const PROTECTION_HOLD_STATUSES: ReadonlySet<ProtectionHoldStatus> = new Set([
  'none',
  'under_review',
  'active',
  'unknown',
]);

/**
 * Explicit allowlists for FL-002H fictional evidence records.
 */
export const EVIDENCE_TYPES: ReadonlySet<EvidenceType> = new Set([
  'identity_reference',
  'consent_evidence',
  'safeguarding_evidence',
  'specialist_safeguarding',
  'renewal_review',
  'contact_outcome',
  'reunification_outcome',
]);

export const EVIDENCE_VERIFICATION_STATUSES: ReadonlySet<EvidenceVerificationStatus> = new Set([
  'pending',
  'verified',
  'rejected',
  'revoked',
]);

/**
 * Explicit evidence verification status transition policy (FL-002J.2 / M-1).
 * Rejected and revoked evidence are terminal and can never return directly to verified.
 * Replacement evidence must be recorded under a new identifier and independently reviewed.
 */
export const EVIDENCE_STATUS_TRANSITIONS: Readonly<
  Record<EvidenceVerificationStatus, ReadonlySet<EvidenceVerificationStatus>>
> = Object.freeze({
  pending: new Set<EvidenceVerificationStatus>(['verified', 'rejected']),
  verified: new Set<EvidenceVerificationStatus>(['revoked']),
  rejected: new Set<EvidenceVerificationStatus>([]),
  revoked: new Set<EvidenceVerificationStatus>([]),
});

/**
 * Explicit allowlist of distinct case participant roles (FL-002J.4 / M-6).
 */
export const PARTICIPANT_ROLES: ReadonlySet<ParticipantRole> = new Set([
  'missing_person',
  'inquirer',
  'matched_candidate',
  'guardian',
  'affected_relative',
]);

/**
 * Participant roles required to give independent identity-verification consent
 * when participant records exist on a case.
 */
export const IDENTITY_VERIFICATION_PARTICIPANT_ROLES: ReadonlyArray<ParticipantRole> = Object.freeze([
  'missing_person',
  'matched_candidate',
]);

/**
 * Strict allowlists for audit event schema validation (FL-002J.5 / M-5).
 * Replaces denylist filtering so unknown fields, free-text notes, personal names,
 * contact details, locations, dates of birth, participant labels, and evidence contents
 * fail closed.
 */
export const ALLOWED_AUDIT_EVENT_KEYS: ReadonlySet<string> = new Set([
  'id',
  'timestamp',
  'caseId',
  'actorId',
  'actorRole',
  'action',
  'targetType',
  'targetId',
  'previousState',
  'resultingState',
  'ruleId',
  'outcome',
  'decisionCode',
  'reasonCodes',
  'rulesVersion',
  'recordIds',
  'evidenceIds',
  'sequence',
  'previousHash',
  'eventHash',
]);

const CONSENT_AUDIT_PURPOSES = [...CONSENT_PURPOSES, 'unknown'] as const;
const CONSENT_AUDIT_STATUSES = [...CONSENT_LIFECYCLE_STATUSES, 'unknown'] as const;
const SAFEGUARDING_AUDIT_STATUSES = [...SAFEGUARDING_ASSESSMENT_STATUSES, 'unknown'] as const;

export const ALLOWED_AUDIT_ACTIONS: ReadonlySet<string> = new Set([
  'register_participant',
  'update_participant',
  'preliminary_tracing_review',
  'record_evidence',
  'verify_evidence',
  'verify_match',
  'authorize_contact_facilitation',
  'record_contact_facilitated',
  'create_case',
  'update_case',
  'add_case_update',
  'propose_match',
  'evaluate_match_verification',
  'transition_case:New',
  'transition_case:Active',
  'transition_case:Located',
  'transition_case:Reunited',
  'transition_case:Closed',
  'transition_case:unknown',
  'disclosure:status_summary',
  'disclosure:location',
  'disclosure:contact_details',
  'disclosure:match_candidate',
  'disclosure:internal_notes',
  'disclosure:unknown',
  ...CONSENT_AUDIT_PURPOSES.flatMap((purpose) =>
    CONSENT_AUDIT_STATUSES.map((status) => `record_consent:${purpose}:${status}`)
  ),
  ...SAFEGUARDING_AUDIT_STATUSES.map((status) => `record_safeguarding:${status}`),
]);

export const ALLOWED_AUDIT_RULE_IDS: ReadonlySet<string> = new Set([
  'R-AUTH-01',
  'R-CFA-01',
  'R-CFD-01',
  'R-CLF-01',
  'R-CON-01',
  'R-CORE',
  'R-DSC-01',
  'R-HLD-01',
  'R-IDV-01',
  'R-MPC-01',
  'R-REU-01',
  'R-SFG-01',
  'R-SVC-CON',
  'R-SVC-EVD',
  'R-SVC-PRT',
  'R-SVC-SFG',
  'R-TRC-01',
  'R-TRN-01',
  'R-VER-01',
]);

export const ALLOWED_AUDIT_STATES: ReadonlySet<string> = new Set([
  'New',
  'Active',
  'Located',
  'Reunited',
  'Closed',
  'Pending Verification',
  'Verified',
  'Rejected',
  'contact_authorized',
  'contact_facilitated',
  ...PARTICIPANT_ROLES,
  ...EVIDENCE_VERIFICATION_STATUSES,
  ...CONSENT_LIFECYCLE_STATUSES,
  ...SAFEGUARDING_ASSESSMENT_STATUSES,
]);

export const ALLOWED_AUDIT_REASON_CODES: ReadonlySet<string> = new Set([
  'AGE_DATA_INVALID',
  'AGE_MINOR_CONTRADICTION',
  'AGE_MISMATCH',
  'AMBIGUOUS_ACTOR_IDENTIFIER',
  'AUTH_CASE_SCOPE_MISMATCH',
  'AUTH_CASE_SCOPE_MISSING',
  'AUTH_CONTEXT_INVALID_ACTOR',
  'AUTH_CONTEXT_MISSING',
  'CASE_SCOPE_DENIED',
  'CHECKLIST_INCOMPLETE',
  'CONSENT_ACTION_MISMATCH',
  'CONSENT_BINDING_INVALID',
  'CONSENT_CASE_MISMATCH',
  'CONSENT_CONFLICT',
  'CONSENT_EVALUATION_TIME_INVALID',
  'CONSENT_EVIDENCE_MISSING',
  'CONSENT_EXPIRED',
  'CONSENT_FUTURE_TIMESTAMP',
  'CONSENT_GRANTED',
  'CONSENT_MISSING',
  'CONSENT_NOT_GRANTED',
  'CONSENT_PENDING',
  'CONSENT_PURPOSE_INVALID',
  'CONSENT_PURPOSE_MISMATCH',
  'CONSENT_REASSESSMENT_REQUIRED',
  'CONSENT_RECORDED',
  'CONSENT_RECORD_INVALID',
  'CONSENT_REFUSED',
  'CONSENT_RENEWAL_UNVERIFIED',
  'CONSENT_RENEWAL_VERIFIED',
  'CONSENT_SUBJECT_MISMATCH',
  'CONSENT_TIMESTAMP_INVALID',
  'CONSENT_UNCERTAIN',
  'CONSENT_WITHDRAWN',
  'CONTACT_APPROVER_MISSING',
  'CONTACT_AUTHORIZATION_REQUIRED',
  'CONTACT_FACILITATED_CONFIRMED',
  'CONTACT_FACILITATION_AUTHORIZED',
  'CONTACT_FACILITATION_AUTH_BLOCKED',
  'CONTACT_FACILITATION_INCOMPLETE',
  'CONTACT_FACILITATION_TIMESTAMP_MISSING',
  'CONTACT_OUTCOME_EVIDENCE_MISSING',
  'CROSS_CASE_MATCH_MISMATCH',
  'CROSS_MATCH_EVIDENCE_MISMATCH',
  'CROSS_PARTICIPANT_CONSENT_DENIED',
  'CROSS_SUBJECT_REFERENCE',
  'DISCLOSURE_ALLOWED',
  'DISCLOSURE_AUTHORIZER_MISSING',
  'DISCLOSURE_BLOCKED_SAFETY',
  'DISCLOSURE_DENIED_INVALID_INPUT',
  'DISCLOSURE_DENIED_INVALID_PURPOSE',
  'DISCLOSURE_DENIED_INVALID_ROLE',
  'DISCLOSURE_DENIED_MISSING_PURPOSE',
  'DISCLOSURE_DENIED_PENDING_FL002G',
  'DISCLOSURE_DENIED_PURPOSE_MISMATCH',
  'DISCLOSURE_DENIED_ROLE',
  'DISCLOSURE_DENIED_SCOPE',
  'DISCLOSURE_DENIED_UNAUTHENTICATED',
  'DISCLOSURE_DENIED_UNKNOWN_FIELD',
  'DTO_PROJECTION_ALLOWED',
  'DUPLICATE_ACTOR_IDENTIFIER',
  'EVALUATION_TIME_INVALID',
  'EVIDENCE_MISMATCH',
  'EVIDENCE_NOT_FOUND',
  'EVIDENCE_RECORDED',
  'EVIDENCE_STATUS_UPDATED',
  'EVIDENCE_TIMELINE_INVALID',
  'EVIDENCE_UNVERIFIED',
  'EVIDENCE_VERIFIED',
  'FUTURE_TIMESTAMP_INVALID',
  'INDEPENDENT_REVIEW_REQUIRED',
  'INVALID_ACTOR_IDENTIFIER',
  'INVALID_CONSENT_EXPIRY',
  'INVALID_EVIDENCE_TRANSITION',
  'INVALID_INPUT',
  'INVALID_MATCH_STATUS',
  'INVALID_PARTICIPANT_ROLE',
  'INVALID_RECORD',
  'INVALID_SAFEGUARDING_VALIDITY',
  'INVALID_SPECIALIST_ASSESSOR',
  'INVALID_SUPERSESSION_CHAIN',
  'MATCH_NOT_VERIFIED',
  'MATCH_VERIFICATION_ALLOWED',
  'MATCH_VERIFICATION_BLOCKED',
  'MINOR_STATUS_MISMATCH',
  'MINOR_STATUS_UNKNOWN',
  'MISSING_AUTHORITATIVE_EVIDENCE',
  'MISSING_AUTHORITATIVE_RECORD',
  'MULTI_PARTICIPANT_BINDING_INVALID',
  'MULTI_PARTICIPANT_CLEAR',
  'MULTI_PARTICIPANT_INPUT_INVALID',
  'PARTICIPANTS_NOT_REGISTERED',
  'PARTICIPANT_CASE_MISMATCH',
  'PARTICIPANT_CONSENT_REQUIRED',
  'PARTICIPANT_DUPLICATE',
  'PARTICIPANT_RECORD_INVALID',
  'PARTICIPANT_REGISTERED',
  'PARTICIPANT_SAFEGUARDING_REQUIRED',
  'PRELIMINARY_TRACING_ALLOWED',
  'PROTECTION_CLEAR',
  'PROTECTION_HOLD_ACTIVE',
  'PROTECTION_HOLD_BLOCK',
  'PROTECTION_HOLD_MISSING',
  'REASSESSMENT_REQUIRED',
  'REOPEN_REQUIRES_ADMIN',
  'REUNIFICATION_AUTHORIZED',
  'REUNIFICATION_AUTHORIZER_MISSING',
  'REUNIFICATION_BLOCKED',
  'REUNIFICATION_OUTCOME_EVIDENCE_MISSING',
  'REUNIFICATION_OUTCOME_TIMESTAMP_MISSING',
  'RISK_ASSESSMENT_BLOCK',
  'ROLE_NOT_AUTHORIZED',
  'ROLE_OR_SCOPE_DENIED',
  'SAFEGUARDING_ASSESSMENT_EXPIRED',
  'SAFEGUARDING_ASSESSMENT_MISSING',
  'SAFEGUARDING_BINDING_INVALID',
  'SAFEGUARDING_BLOCKED',
  'SAFEGUARDING_CASE_MISMATCH',
  'SAFEGUARDING_CLEAR',
  'SAFEGUARDING_CONFLICTING',
  'SAFEGUARDING_EVALUATION_TIME_INVALID',
  'SAFEGUARDING_EVIDENCE_MISSING',
  'SAFEGUARDING_FUTURE_TIMESTAMP',
  'SAFEGUARDING_INCOMPLETE',
  'SAFEGUARDING_RECORDED',
  'SAFEGUARDING_RECORD_INVALID',
  'SAFEGUARDING_REVIEW_REQUIRED',
  'SAFEGUARDING_SUBJECT_MISMATCH',
  'SAFEGUARDING_TIMESTAMP_INVALID',
  'SAFEGUARDING_UNCERTAIN',
  'SAFE_CONTACT_NOT_VERIFIED',
  'SAME_STATUS',
  'SPECIALIST_ASSESSMENT_REQUIRED',
  'SPECIALIST_SAFEGUARDING_REQUIRED',
  'STALE_CASE_STATUS',
  'TRACING_CONSENT_REQUIRED',
  'TRACING_SUBJECT_MISSING',
  'TRANSITION_ALLOWED',
  'TRANSITION_NOT_ALLOWED',
  'TRANSITION_SAFETY_BLOCK',
  'UNREGISTERED_PARTICIPANT_CONSENT',
  'VERIFICATION_TIMESTAMP_MISSING',
  'VERIFIED_IDENTITY_CONFIRMED',
  'VERIFIED_IDENTITY_INVALID',
  'VERIFIED_IDENTITY_MISSING',
]);
