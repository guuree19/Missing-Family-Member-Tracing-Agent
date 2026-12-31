/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Authoritative, storage-backed humanitarian workflow execution layer (FL-002H).
 *
 * Security & Integrity Guarantees:
 * - Always loads authoritative case, match, consent history, safeguarding history,
 *   and evidence records from storage. Caller-supplied case/match records, ownership
 *   flags, verification flags, or approval decisions are never trusted.
 * - Uses an injectable server-controlled clock for deterministic evaluation and audit timestamps.
 * - Requires explicit case assignment for all staff transitions, including closure and reopening.
 * - Resolves and validates evidence references against verified EvidenceRecord entries.
 * - Re-evaluates current consent and safeguarding requirements before sensitive actions while
 *   preserving historical milestones when future authorization is withdrawn.
 * - Executes state mutations and corresponding audit events atomically inside withTransaction().
 *
 * Limitation: Authenticated identity enforcement remains a future dependency. Caller-supplied
 * actorId/actorRole descriptors are structurally validated and checked against stored case
 * assignments, but are NOT cryptographically authenticated in FL-002H.
 */

import { randomUUID } from 'node:crypto';
import type {
  AuditEventRecord,
  CaseParticipantRecord,
  CaseRecord,
  CaseStatus,
  ConsentLifecycleStatus,
  ConsentPurpose,
  ConsentRecord,
  DisclosureField,
  DisclosurePurpose,
  EvidenceRecord,
  EvidenceType,
  EvidenceVerificationStatus,
  MatchRecord,
  ParticipantRole,
  ProtectionHoldStatus,
  RiskAssessmentStatus,
  RuleDecision,
  SafeguardingAssessmentRecord,
  SafeguardingAssessmentStatus,
  SafetyGovernanceState,
  TriStateBool,
  UserRole,
} from '../../src/shared/types.ts';
import {
  evaluateCaseTransition,
  evaluateContactFacilitated,
  evaluateContactFacilitationAuthorization,
  evaluateDisclosure,
  evaluateMatchVerification,
  evaluateMultiParticipantConsentAndSafeguarding,
  evaluatePreliminaryTracingReview,
  type PreliminaryTracingReviewDecision,
} from '../rules/caseRules.ts';
import {
  ALLOWED_AUDIT_ACTIONS,
  ALLOWED_AUDIT_REASON_CODES,
  ALLOWED_AUDIT_RULE_IDS,
  ALLOWED_AUDIT_STATES,
  CONSENT_LIFECYCLE_STATUSES,
  CONSENT_PURPOSES,
  DISCLOSURE_FIELDS,
  EVIDENCE_STATUS_TRANSITIONS,
  EVIDENCE_VERIFICATION_STATUSES,
  IDENTITY_VERIFICATION_PARTICIPANT_ROLES,
  PARTICIPANT_ROLES,
  RULES_VERSION,
  SAFEGUARDING_ASSESSMENT_STATUSES,
  SUPPORTED_USER_ROLES,
  VERIFIER_ROLES,
} from '../rules/constants.ts';
import { StorageIntegrityError } from '../storage/errors.ts';
import { executeWorkflowTransaction } from '../storage/inMemoryStorage.ts';
import type { ReadOnlyStorageAdapter, TransactionStorageContext } from '../storage/types.ts';
import { isValidIsoTimestamp, isValidOpaqueAuditId } from '../storage/validation.ts';

export interface CallerActor {
  actorId: string;
  actorRole: UserRole;
}

export interface WorkflowServiceOptions {
  storage: ReadOnlyStorageAdapter;
  clock: () => string;
}

export interface WorkflowResult<T = unknown> {
  allowed: boolean;
  decision: RuleDecision;
  data: T | null;
  auditEventId: string;
}

const ACTOR_ID_PATTERN = /^[A-Za-z0-9._:@/-]{1,128}$/;

const ALLOWED_CASE_STATUS_CODES: ReadonlySet<string> = new Set([
  'New',
  'Active',
  'Located',
  'Reunited',
  'Closed',
]);

function safeConsentAuditAction(purpose: unknown, status: unknown): string {
  const safePurpose =
    typeof purpose === 'string' && CONSENT_PURPOSES.has(purpose as ConsentPurpose)
      ? purpose
      : 'unknown';
  const safeStatus =
    typeof status === 'string' && CONSENT_LIFECYCLE_STATUSES.has(status as ConsentLifecycleStatus)
      ? status
      : 'unknown';
  return `record_consent:${safePurpose}:${safeStatus}`;
}

function safeSafeguardingAuditAction(status: unknown): string {
  const safeStatus =
    typeof status === 'string' &&
    SAFEGUARDING_ASSESSMENT_STATUSES.has(status as SafeguardingAssessmentStatus)
      ? status
      : 'unknown';
  return `record_safeguarding:${safeStatus}`;
}

function safeTransitionAuditAction(toStatus: unknown): string {
  const safeStatus =
    typeof toStatus === 'string' && ALLOWED_CASE_STATUS_CODES.has(toStatus) ? toStatus : 'unknown';
  return `transition_case:${safeStatus}`;
}

function safeDisclosureAuditAction(field: unknown): string {
  const safeField =
    typeof field === 'string' && DISCLOSURE_FIELDS.has(field as DisclosureField)
      ? field
      : 'unknown';
  return `disclosure:${safeField}`;
}

function safeAuditId(value: unknown, fallback = 'unknown'): string {
  return isValidOpaqueAuditId(value) ? value : fallback;
}

function isValidActor(actor: CallerActor | undefined): actor is CallerActor {
  return Boolean(
    actor &&
      typeof actor === 'object' &&
      typeof actor.actorId === 'string' &&
      ACTOR_ID_PATTERN.test(actor.actorId) &&
      typeof actor.actorRole === 'string' &&
      SUPPORTED_USER_ROLES.has(actor.actorRole)
  );
}

function isAssignedToCase(actorId: string, caseRecord: CaseRecord): boolean {
  return (
    Array.isArray(caseRecord.assignedReviewerIds) &&
    caseRecord.assignedReviewerIds.includes(actorId)
  );
}

function isOwnerOfCase(actorId: string, caseRecord: CaseRecord): boolean {
  return Array.isArray(caseRecord.ownerActorIds) && caseRecord.ownerActorIds.includes(actorId);
}

function makeDecision(
  ruleId: string,
  allowed: boolean,
  code: string,
  reasons: string[],
  reasonCodes: string[] = [code]
): RuleDecision {
  return {
    ruleId,
    allowed,
    code,
    reasonCodes: Array.from(new Set(reasonCodes)),
    reasons,
    rulesVersion: RULES_VERSION,
  };
}

/**
 * Computes active (non-superseded) safeguarding assessments from append-only history.
 * Only assessments explicitly superseded via validated review metadata are excluded
 * from the active evaluation tip; all historical assessments stay preserved in storage.
 */
function selectActiveSafeguardingAssessments(
  history: ReadonlyArray<SafeguardingAssessmentRecord>
): SafeguardingAssessmentRecord[] {
  const supersededIds = new Set<string>();
  const byId = new Map<string, SafeguardingAssessmentRecord>();
  for (const record of history) {
    byId.set(record.id, record);
  }
  for (const record of history) {
    if (
      record.supersedesAssessmentId &&
      record.isSupersededReviewApproved === true &&
      byId.has(record.supersedesAssessmentId)
    ) {
      supersededIds.add(record.supersedesAssessmentId);
    }
  }
  return history.filter((record) => !supersededIds.has(record.id));
}

function buildAuthoritativeGovernance(
  baseGovernance: SafetyGovernanceState,
  consentHistory: ReadonlyArray<ConsentRecord>,
  safeguardingHistory: ReadonlyArray<SafeguardingAssessmentRecord>
): SafetyGovernanceState {
  const activeSafeguarding = selectActiveSafeguardingAssessments(safeguardingHistory);
  return {
    ...baseGovernance,
    consentRecords: consentHistory.map((r) => ({ ...r })),
    safeguardingAssessments: activeSafeguarding.map((r) => ({ ...r })),
  };
}

interface EvidenceResolution {
  ok: boolean;
  record?: EvidenceRecord;
  code: string;
  reason: string;
}

async function resolveAndVerifyEvidenceRef(
  tx: TransactionStorageContext,
  evidenceId: string | undefined,
  expected: {
    caseId: string;
    subjectId: string;
    matchId?: string;
    allowedTypes?: ReadonlyArray<EvidenceType>;
  }
): Promise<EvidenceResolution> {
  if (!evidenceId || typeof evidenceId !== 'string' || !ACTOR_ID_PATTERN.test(evidenceId)) {
    return {
      ok: false,
      code: 'EVIDENCE_NOT_FOUND',
      reason: `Evidence reference "${String(evidenceId ?? '')}" is missing or malformed.`,
    };
  }
  const record = await tx.evidence.getById(evidenceId);
  if (!record) {
    return {
      ok: false,
      code: 'EVIDENCE_NOT_FOUND',
      reason: `Referenced evidence record "${evidenceId}" does not exist in authoritative storage.`,
    };
  }
  if (record.verificationStatus !== 'verified') {
    return {
      ok: false,
      code: 'EVIDENCE_UNVERIFIED',
      reason: `Evidence record "${evidenceId}" has verificationStatus "${record.verificationStatus}" (must be "verified").`,
    };
  }
  if (record.caseId !== expected.caseId) {
    return {
      ok: false,
      code: 'EVIDENCE_MISMATCH',
      reason: `Evidence record "${evidenceId}" belongs to case "${record.caseId}", expected "${expected.caseId}".`,
    };
  }
  if (record.subjectId !== expected.subjectId) {
    return {
      ok: false,
      code: 'EVIDENCE_MISMATCH',
      reason: `Evidence record "${evidenceId}" belongs to subject "${record.subjectId}", expected "${expected.subjectId}".`,
    };
  }
  if (expected.matchId !== undefined && record.matchId !== expected.matchId) {
    return {
      ok: false,
      code: 'EVIDENCE_MISMATCH',
      reason: `Evidence record "${evidenceId}" matchId "${String(record.matchId ?? 'none')}" does not match "${expected.matchId}".`,
    };
  }
  if (expected.allowedTypes && !expected.allowedTypes.includes(record.evidenceType)) {
    return {
      ok: false,
      code: 'EVIDENCE_MISMATCH',
      reason: `Evidence record "${evidenceId}" type "${record.evidenceType}" is not permitted for this reference.`,
    };
  }
  return { ok: true, record, code: 'EVIDENCE_VERIFIED', reason: '' };
}

function checkTimestampNotAfterNow(
  timestamp: string | undefined,
  nowMs: number,
  label: string
): { ok: boolean; code?: string; reason?: string } {
  if (timestamp === undefined) {
    return { ok: true };
  }
  if (!isValidIsoTimestamp(timestamp)) {
    return {
      ok: false,
      code: 'EVIDENCE_TIMELINE_INVALID',
      reason: `${label} timestamp is malformed.`,
    };
  }
  if (Date.parse(timestamp) > nowMs) {
    return {
      ok: false,
      code: 'FUTURE_TIMESTAMP_INVALID',
      reason: `${label} timestamp cannot be in the future relative to the server timestamp.`,
    };
  }
  return { ok: true };
}

function checkEvidenceChronology(
  evidence: EvidenceRecord,
  nowMs: number,
  label: string
): { codes: string[]; reasons: string[] } {
  const codes: string[] = [];
  const reasons: string[] = [];
  const recCheck = checkTimestampNotAfterNow(evidence.recordedAt, nowMs, `${label} recordedAt`);
  if (!recCheck.ok && recCheck.code && recCheck.reason) {
    codes.push(recCheck.code);
    reasons.push(recCheck.reason);
  }
  const verCheck = checkTimestampNotAfterNow(evidence.verifiedAt, nowMs, `${label} verifiedAt`);
  if (!verCheck.ok && verCheck.code && verCheck.reason) {
    codes.push(verCheck.code);
    reasons.push(verCheck.reason);
  }
  return { codes, reasons };
}

async function verifyGovernanceEvidenceReferences(
  tx: TransactionStorageContext,
  caseId: string,
  subjectId: string,
  consents: ReadonlyArray<ConsentRecord>,
  safeguarding: ReadonlyArray<SafeguardingAssessmentRecord>,
  requiredConsentPurpose?: ConsentRecord['purpose'],
  allowedSubjectIds?: ReadonlySet<string>
): Promise<{ ok: boolean; codes: string[]; reasons: string[]; evidenceIds: string[] }> {
  const codes: string[] = [];
  const reasons: string[] = [];
  const evidenceIds: string[] = [];

  const resolveExpectedSubject = (recordSubjectId: string): string =>
    allowedSubjectIds && allowedSubjectIds.has(recordSubjectId) ? recordSubjectId : subjectId;

  const relevantConsents = requiredConsentPurpose
    ? consents.filter((c) => c.purpose === requiredConsentPurpose && c.status === 'granted')
    : consents.filter((c) => c.status === 'granted');

  for (const consent of relevantConsents) {
    const expectedSubject = resolveExpectedSubject(consent.subjectId);
    const primaryCheck = await resolveAndVerifyEvidenceRef(tx, consent.evidenceRef, {
      caseId,
      subjectId: expectedSubject,
      allowedTypes: ['consent_evidence'],
    });
    if (!primaryCheck.ok || !primaryCheck.record) {
      codes.push(primaryCheck.code);
      reasons.push(primaryCheck.reason);
    } else {
      evidenceIds.push(primaryCheck.record.id);
    }
    if (consent.renewalEvidenceRef !== undefined) {
      const renewalCheck = await resolveAndVerifyEvidenceRef(tx, consent.renewalEvidenceRef, {
        caseId,
        subjectId: expectedSubject,
        allowedTypes: ['renewal_review', 'consent_evidence'],
      });
      if (!renewalCheck.ok || !renewalCheck.record) {
        codes.push(renewalCheck.code);
        reasons.push(renewalCheck.reason);
      } else {
        evidenceIds.push(renewalCheck.record.id);
      }
    }
  }

  for (const sfg of safeguarding) {
    const expectedSubject = resolveExpectedSubject(sfg.subjectId);
    const sfgCheck = await resolveAndVerifyEvidenceRef(tx, sfg.evidenceRef, {
      caseId,
      subjectId: expectedSubject,
      allowedTypes: ['safeguarding_evidence', 'specialist_safeguarding'],
    });
    if (!sfgCheck.ok || !sfgCheck.record) {
      codes.push(sfgCheck.code);
      reasons.push(sfgCheck.reason);
    } else {
      evidenceIds.push(sfgCheck.record.id);
    }
    if (sfg.isSpecialistAssessment === true) {
      const specCheck = await resolveAndVerifyEvidenceRef(tx, sfg.specialistEvidenceRef, {
        caseId,
        subjectId: expectedSubject,
        allowedTypes: ['specialist_safeguarding'],
      });
      if (!specCheck.ok || !specCheck.record) {
        codes.push(specCheck.code);
        reasons.push(specCheck.reason);
      } else {
        evidenceIds.push(specCheck.record.id);
      }
    }
    if (sfg.supersedesAssessmentId !== undefined && sfg.supersessionEvidenceRef !== undefined) {
      const supCheck = await resolveAndVerifyEvidenceRef(tx, sfg.supersessionEvidenceRef, {
        caseId,
        subjectId: expectedSubject,
        allowedTypes: ['renewal_review', 'safeguarding_evidence', 'specialist_safeguarding'],
      });
      if (!supCheck.ok || !supCheck.record) {
        codes.push(supCheck.code);
        reasons.push(supCheck.reason);
      } else {
        evidenceIds.push(supCheck.record.id);
      }
    }
  }

  return {
    ok: codes.length === 0,
    codes,
    reasons,
    evidenceIds: Array.from(new Set(evidenceIds)),
  };
}

export function createWorkflowService(options: WorkflowServiceOptions) {
  const { storage, clock } = options;

  // FL-002J.8 (L-NEW-1): Audit event IDs are always system-generated via node:crypto randomUUID().
  const nextAuditId = (): string => `AUD-FL-${randomUUID()}`;

  function getNow(): string {
    const now = clock();
    if (!isValidIsoTimestamp(now)) {
      throw new StorageIntegrityError(
        'INVALID_RECORD',
        'Server clock returned an invalid ISO-8601 timestamp.'
      );
    }
    return now;
  }

  async function appendAudit(
    tx: TransactionStorageContext,
    input: {
      timestamp: string;
      caseId?: string;
      actor: CallerActor | undefined;
      action: string;
      targetType: AuditEventRecord['targetType'];
      targetId: string;
      previousState?: string;
      resultingState?: string;
      decision: RuleDecision;
      recordIds?: string[];
      evidenceIds?: string[];
    }
  ): Promise<AuditEventRecord> {
    const safeActorId = isValidOpaqueAuditId(input.actor?.actorId)
      ? input.actor!.actorId
      : 'invalid-actor';
    const safeActorRole: AuditEventRecord['actorRole'] =
      input.actor && SUPPORTED_USER_ROLES.has(input.actor.actorRole)
        ? input.actor.actorRole
        : 'system';
    const safeCaseId = isValidOpaqueAuditId(input.caseId) ? input.caseId : undefined;
    const safeTargetId = safeAuditId(input.targetId);
    const safeAction = ALLOWED_AUDIT_ACTIONS.has(input.action) ? input.action : 'update_case';
    const safePrevState =
      input.previousState && ALLOWED_AUDIT_STATES.has(input.previousState)
        ? input.previousState
        : undefined;
    const safeNextState =
      input.resultingState && ALLOWED_AUDIT_STATES.has(input.resultingState)
        ? input.resultingState
        : undefined;
    const safeRuleId = ALLOWED_AUDIT_RULE_IDS.has(input.decision.ruleId)
      ? input.decision.ruleId
      : 'R-CORE';
    const safeDecisionCode = ALLOWED_AUDIT_REASON_CODES.has(input.decision.code)
      ? input.decision.code
      : 'INVALID_INPUT';
    const safeReasonCodes = input.decision.reasonCodes.filter((c) =>
      ALLOWED_AUDIT_REASON_CODES.has(c)
    );
    const safeRecordIds = (input.recordIds ?? []).filter((id) => isValidOpaqueAuditId(id));
    const safeEvidenceIds = (input.evidenceIds ?? []).filter((id) => isValidOpaqueAuditId(id));

    return tx.audit.append({
      id: nextAuditId(),
      timestamp: input.timestamp,
      ...(safeCaseId ? { caseId: safeCaseId } : {}),
      actorId: safeActorId,
      actorRole: safeActorRole,
      action: safeAction,
      targetType: input.targetType,
      targetId: safeTargetId,
      ...(safePrevState ? { previousState: safePrevState } : {}),
      ...(safeNextState ? { resultingState: safeNextState } : {}),
      ruleId: safeRuleId,
      outcome: input.decision.allowed ? 'allowed' : 'blocked',
      decisionCode: safeDecisionCode,
      reasonCodes: safeReasonCodes.length > 0 ? safeReasonCodes : [safeDecisionCode],
      rulesVersion: input.decision.rulesVersion,
      ...(safeRecordIds.length > 0 ? { recordIds: safeRecordIds } : {}),
      ...(safeEvidenceIds.length > 0 ? { evidenceIds: safeEvidenceIds } : {}),
    });
  }

  return {
    async registerParticipant(input: {
      actor: CallerActor;
      participant: {
        id: string;
        caseId: string;
        subjectId: string;
        role: ParticipantRole;
        labelPlaceholder: string;
        recordedAge?: number;
        isMinor?: TriStateBool;
      };
    }): Promise<WorkflowResult<CaseParticipantRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const raw = input.participant;
        const safeTargetId = safeAuditId(raw?.id);

        if (!isValidActor(input.actor) || !VERIFIER_ROLES.has(input.actor.actorRole)) {
          const decision = makeDecision('R-SVC-PRT', false, 'ROLE_NOT_AUTHORIZED', [
            'Only assigned caseworkers or administrators may register case participants.',
          ]);
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: isValidOpaqueAuditId(raw?.caseId) ? raw.caseId : undefined,
            actor: input.actor,
            action: 'register_participant',
            targetType: 'participant',
            targetId: safeTargetId,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseRecord = raw?.caseId ? await tx.cases.getById(raw.caseId) : null;
        if (!caseRecord || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision('R-SVC-PRT', false, 'CASE_SCOPE_DENIED', [
            'Caller must be explicitly assigned to the case to register participants.',
          ]);
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: 'register_participant',
            targetType: 'participant',
            targetId: safeTargetId,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        if (!PARTICIPANT_ROLES.has(raw.role)) {
          const decision = makeDecision('R-SVC-PRT', false, 'INVALID_PARTICIPANT_ROLE', [
            'Participant role is unrecognized.',
          ]);
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'register_participant',
            targetType: 'participant',
            targetId: safeTargetId,
            decision,
            recordIds: [caseRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const saved = await tx.participants.save({
          id: raw.id,
          caseId: caseRecord.id,
          subjectId: raw.subjectId,
          role: raw.role,
          labelPlaceholder: raw.labelPlaceholder,
          ...(raw.recordedAge !== undefined ? { recordedAge: raw.recordedAge } : {}),
          ...(raw.isMinor !== undefined ? { isMinor: raw.isMinor } : {}),
          registeredAt: now,
          registeredByActorId: input.actor.actorId,
          version: 1,
          isDemoData: true,
        });

        const decision = makeDecision('R-SVC-PRT', true, 'PARTICIPANT_REGISTERED', [
          `Case participant registered with role "${saved.role}".`,
        ]);
        // Audit records IDs and role only — never labelPlaceholder.
        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: saved.caseId,
          actor: input.actor,
          action: 'register_participant',
          targetType: 'participant',
          targetId: saved.id,
          resultingState: saved.role,
          decision,
          recordIds: [saved.caseId, saved.id],
        });
        return { allowed: true, decision, data: saved, auditEventId: audit.id };
      });
    },

    async evaluatePreliminaryTracing(input: {
      actor: CallerActor;
      caseId: string;
    }): Promise<WorkflowResult<PreliminaryTracingReviewDecision>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const caseRecord = await tx.cases.getById(input.caseId);
        const participants = caseRecord ? await tx.participants.listByCaseId(caseRecord.id) : [];
        const consents = caseRecord ? await tx.consents.listByCaseId(caseRecord.id) : [];
        const safeguarding = caseRecord ? await tx.safeguarding.listByCaseId(caseRecord.id) : [];
        const activeSafeguarding = selectActiveSafeguardingAssessments(safeguarding);

        const tracingResult = evaluatePreliminaryTracingReview({
          actorRole: input.actor?.actorRole,
          actorId: input.actor?.actorId ?? '',
          caseRecord: caseRecord ?? undefined,
          participants,
          consentRecords: consents,
          safeguardingAssessments: activeSafeguarding,
          evaluatedAt: now,
        });

        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: caseRecord?.id,
          actor: input.actor,
          action: 'preliminary_tracing_review',
          targetType: 'case',
          targetId: caseRecord?.id ?? safeAuditId(input.caseId),
          decision: tracingResult.decision,
          ...(caseRecord ? { recordIds: [caseRecord.id] } : {}),
        });

        return {
          allowed: tracingResult.allowed,
          decision: tracingResult.decision,
          data: tracingResult,
          auditEventId: audit.id,
        };
      });
    },

    async recordEvidence(input: {
      actor: CallerActor;
      record: EvidenceRecord;
    }): Promise<WorkflowResult<EvidenceRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        if (!isValidActor(input.actor) || !VERIFIER_ROLES.has(input.actor.actorRole)) {
          const decision = makeDecision(
            'R-SVC-EVD',
            false,
            'ROLE_NOT_AUTHORIZED',
            ['Only assigned caseworkers or administrators may record evidence.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: input.record?.caseId,
            actor: input.actor,
            action: 'record_evidence',
            targetType: 'evidence',
            targetId: safeAuditId(input.record?.id),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseRecord = await tx.cases.getById(input.record.caseId);
        if (!caseRecord || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-SVC-EVD',
            false,
            'CASE_SCOPE_DENIED',
            ['Caller must be explicitly assigned to the case to record evidence.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: 'record_evidence',
            targetType: 'evidence',
            targetId: input.record.id,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        // FL-002J.2 (M-1): Evidence created through the service always starts as pending
        // version 1 with server-controlled actor/timestamp and no pre-populated review metadata.
        const saved = await tx.evidence.append({
          id: input.record.id,
          caseId: input.record.caseId,
          subjectId: input.record.subjectId,
          ...(input.record.matchId !== undefined ? { matchId: input.record.matchId } : {}),
          evidenceType: input.record.evidenceType,
          recordedByActorId: input.actor.actorId,
          recordedAt: now,
          verificationStatus: 'pending',
          version: 1,
          isDemoData: true,
        });
        const decision = makeDecision('R-SVC-EVD', true, 'EVIDENCE_RECORDED', [
          'Fictional evidence reference recorded as pending independent review.',
        ]);
        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: saved.caseId,
          actor: input.actor,
          action: 'record_evidence',
          targetType: 'evidence',
          targetId: saved.id,
          resultingState: saved.verificationStatus,
          decision,
          recordIds: [saved.caseId, ...(saved.matchId ? [saved.matchId] : [])],
          evidenceIds: [saved.id],
        });
        return { allowed: true, decision, data: saved, auditEventId: audit.id };
      });
    },

    async verifyEvidence(input: {
      actor: CallerActor;
      evidenceId: string;
      status: EvidenceVerificationStatus;
      expectedVersion?: number;
      reasonCode?: string;
    }): Promise<WorkflowResult<EvidenceRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const existing = await tx.evidence.getById(input.evidenceId);
        if (!existing) {
          const decision = makeDecision('R-SVC-EVD', false, 'EVIDENCE_NOT_FOUND', [
            'Evidence record not found.',
          ]);
          const audit = await appendAudit(tx, {
            timestamp: now,
            actor: input.actor,
            action: 'verify_evidence',
            targetType: 'evidence',
            targetId: safeAuditId(input.evidenceId),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseRecord = await tx.cases.getById(existing.caseId);
        if (
          !isValidActor(input.actor) ||
          !VERIFIER_ROLES.has(input.actor.actorRole) ||
          !caseRecord ||
          !isAssignedToCase(input.actor.actorId, caseRecord)
        ) {
          const decision = makeDecision(
            'R-SVC-EVD',
            false,
            'ROLE_OR_SCOPE_DENIED',
            ['Only an assigned caseworker or administrator may verify, reject, or revoke evidence.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: existing.caseId,
            actor: input.actor,
            action: 'verify_evidence',
            targetType: 'evidence',
            targetId: existing.id,
            previousState: existing.verificationStatus,
            decision,
            evidenceIds: [existing.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        // FL-002J.2 (M-1): Enforce explicit transition policy and independent review.
        const allowedTargets = EVIDENCE_STATUS_TRANSITIONS[existing.verificationStatus];
        if (
          !EVIDENCE_VERIFICATION_STATUSES.has(input.status) ||
          !allowedTargets ||
          !allowedTargets.has(input.status)
        ) {
          const decision = makeDecision(
            'R-SVC-EVD',
            false,
            'INVALID_EVIDENCE_TRANSITION',
            [
              `Evidence status transition from "${existing.verificationStatus}" to "${String(input.status)}" is not permitted.`,
            ]
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: existing.caseId,
            actor: input.actor,
            action: 'verify_evidence',
            targetType: 'evidence',
            targetId: existing.id,
            previousState: existing.verificationStatus,
            decision,
            recordIds: [existing.caseId, ...(existing.matchId ? [existing.matchId] : [])],
            evidenceIds: [existing.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        if (input.actor.actorId.toLowerCase() === existing.recordedByActorId.toLowerCase()) {
          const decision = makeDecision(
            'R-SVC-EVD',
            false,
            'INDEPENDENT_REVIEW_REQUIRED',
            ['The actor who recorded evidence cannot independently verify, reject, or revoke it.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: existing.caseId,
            actor: input.actor,
            action: 'verify_evidence',
            targetType: 'evidence',
            targetId: existing.id,
            previousState: existing.verificationStatus,
            decision,
            recordIds: [existing.caseId, ...(existing.matchId ? [existing.matchId] : [])],
            evidenceIds: [existing.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        // FL-002J.3 (M-2): Enforce authoritative server timestamp chronology for evidence review/revocation.
        const nowMs = Date.parse(now);
        const recCheck = checkTimestampNotAfterNow(existing.recordedAt, nowMs, 'Evidence recordedAt');
        const verCheck =
          input.status === 'revoked'
            ? checkTimestampNotAfterNow(existing.verifiedAt, nowMs, 'Evidence verifiedAt')
            : { ok: true as const };
        if (!recCheck.ok || !verCheck.ok) {
          const timeCodes = [
            ...(!recCheck.ok && recCheck.code ? [recCheck.code] : []),
            ...(!verCheck.ok && verCheck.code ? [verCheck.code] : []),
          ];
          const timeReasons = [
            ...(!recCheck.ok && recCheck.reason ? [recCheck.reason] : []),
            ...(!verCheck.ok && verCheck.reason ? [verCheck.reason] : []),
          ];
          const decision = makeDecision(
            'R-SVC-EVD',
            false,
            timeCodes[0] ?? 'EVIDENCE_TIMELINE_INVALID',
            timeReasons,
            timeCodes
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: existing.caseId,
            actor: input.actor,
            action: 'verify_evidence',
            targetType: 'evidence',
            targetId: existing.id,
            previousState: existing.verificationStatus,
            decision,
            recordIds: [existing.caseId, ...(existing.matchId ? [existing.matchId] : [])],
            evidenceIds: [existing.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const expectedVersion =
          input.expectedVersion !== undefined ? input.expectedVersion : existing.version;
        const statusInput =
          input.status === 'verified'
            ? {
                verificationStatus: 'verified' as const,
                verifiedByActorId: input.actor.actorId,
                verifiedAt: now,
              }
            : {
                verificationStatus: input.status,
                reviewedByActorId: input.actor.actorId,
                reviewedAt: now,
                ...(input.reasonCode !== undefined ? { reviewReasonCode: input.reasonCode } : {}),
              };

        const updated = await tx.evidence.updateVerificationStatus(existing.id, statusInput, {
          expectedVersion,
        });
        const decision = makeDecision('R-SVC-EVD', true, 'EVIDENCE_STATUS_UPDATED', [
          `Evidence verificationStatus updated to "${input.status}".`,
        ]);
        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: existing.caseId,
          actor: input.actor,
          action: 'verify_evidence',
          targetType: 'evidence',
          targetId: existing.id,
          previousState: existing.verificationStatus,
          resultingState: input.status,
          decision,
          recordIds: [existing.caseId, ...(existing.matchId ? [existing.matchId] : [])],
          evidenceIds: [existing.id],
        });
        return { allowed: true, decision, data: updated, auditEventId: audit.id };
      });
    },

    async recordConsent(input: {
      actor: CallerActor;
      consent: {
        id: string;
        caseId: string;
        subjectId: string;
        purpose: ConsentPurpose;
        permittedAction: string;
        status: ConsentLifecycleStatus;
        expiresAt?: string;
        evidenceRef: string;
        version: number;
        supersedesRecordId?: string;
        isVoluntaryRenewal?: boolean;
        renewalReviewedByActorId?: string;
        renewalEvidenceRef?: string;
        consentingParticipantId?: string;
      };
    }): Promise<WorkflowResult<ConsentRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const raw = input.consent;
        const safeTargetId = safeAuditId(raw?.id);

        if (!isValidActor(input.actor) || !VERIFIER_ROLES.has(input.actor.actorRole)) {
          const decision = makeDecision(
            'R-SVC-CON',
            false,
            'ROLE_NOT_AUTHORIZED',
            ['Only assigned caseworkers or administrators may record consent decisions.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: isValidOpaqueAuditId(raw?.caseId) ? raw.caseId : undefined,
            actor: input.actor,
            action: safeConsentAuditAction(raw?.purpose, raw?.status),
            targetType: 'consent',
            targetId: safeTargetId,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseRecord = raw?.caseId ? await tx.cases.getById(raw.caseId) : null;
        if (!caseRecord || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-SVC-CON',
            false,
            'CASE_SCOPE_DENIED',
            ['Caller must be explicitly assigned to the case to record consent.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: safeConsentAuditAction(raw?.purpose, raw?.status),
            targetType: 'consent',
            targetId: safeTargetId,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
        if (caseParticipants.length === 0) {
          const decision = makeDecision(
            'R-SVC-CON',
            false,
            'PARTICIPANTS_NOT_REGISTERED',
            [
              'Explicit case participant records must be registered before recording consent; refusing to fabricate participant identities or consent.',
            ],
            ['PARTICIPANTS_NOT_REGISTERED', 'REASSESSMENT_REQUIRED']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeConsentAuditAction(raw.purpose, raw.status),
            targetType: 'consent',
            targetId: safeTargetId,
            decision,
            recordIds: [caseRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const boundParticipant = caseParticipants.find((p) => p.subjectId === raw.subjectId);
        if (!boundParticipant) {
          const decision = makeDecision(
            'R-SVC-CON',
            false,
            'CROSS_SUBJECT_REFERENCE',
            ['Consent subjectId must match a registered participant of this case.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeConsentAuditAction(raw.purpose, raw.status),
            targetType: 'consent',
            targetId: safeTargetId,
            decision,
            recordIds: [caseRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const crossParticipantActor =
          (raw.consentingParticipantId !== undefined &&
            raw.consentingParticipantId !== raw.subjectId) ||
          caseParticipants.some(
            (p) => p.subjectId !== raw.subjectId && p.subjectId === input.actor.actorId
          );
        if (crossParticipantActor) {
          const decision = makeDecision(
            'R-SVC-CON',
            false,
            'CROSS_PARTICIPANT_CONSENT_DENIED',
            ['One participant cannot grant or record consent on behalf of another participant.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeConsentAuditAction(raw.purpose, raw.status),
            targetType: 'consent',
            targetId: safeTargetId,
            decision,
            recordIds: [caseRecord.id, ...(boundParticipant ? [boundParticipant.id] : [])],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const extraCodes: string[] = [];
        const extraReasons: string[] = [];
        const evidenceIds: string[] = [];

        const primaryEv = await resolveAndVerifyEvidenceRef(tx, raw.evidenceRef, {
          caseId: caseRecord.id,
          subjectId: raw.subjectId,
          allowedTypes: ['consent_evidence'],
        });
        if (!primaryEv.ok || !primaryEv.record) {
          extraCodes.push(primaryEv.code);
          extraReasons.push(primaryEv.reason);
        } else {
          evidenceIds.push(primaryEv.record.id);
        }

        let priorRecord: ConsentRecord | null = null;
        if (raw.supersedesRecordId !== undefined) {
          priorRecord = await tx.consents.getById(raw.supersedesRecordId);
          if (!priorRecord) {
            extraCodes.push('INVALID_SUPERSESSION_CHAIN');
            extraReasons.push(`Consent predecessor "${raw.supersedesRecordId}" does not exist.`);
          } else if (
            priorRecord.caseId !== caseRecord.id ||
            priorRecord.subjectId !== raw.subjectId ||
            priorRecord.purpose !== raw.purpose
          ) {
            extraCodes.push('INVALID_SUPERSESSION_CHAIN');
            extraReasons.push('Consent predecessor must match caseId, subjectId, and purpose.');
          }
        }

        if (raw.status === 'granted') {
          if (!isValidIsoTimestamp(raw.expiresAt) || Date.parse(raw.expiresAt) <= Date.parse(now)) {
            extraCodes.push('INVALID_CONSENT_EXPIRY');
            extraReasons.push('Granted consent requires expiresAt strictly after the server timestamp.');
          }
          if (raw.supersedesRecordId !== undefined) {
            if (raw.isVoluntaryRenewal !== true) {
              extraCodes.push('INVALID_SUPERSESSION_CHAIN');
              extraReasons.push('Renewed granted consent requires isVoluntaryRenewal === true.');
            }
            if (
              !raw.renewalReviewedByActorId ||
              !ACTOR_ID_PATTERN.test(raw.renewalReviewedByActorId) ||
              raw.renewalReviewedByActorId.toLowerCase() === input.actor.actorId.toLowerCase() ||
              !isAssignedToCase(raw.renewalReviewedByActorId, caseRecord)
            ) {
              extraCodes.push('INDEPENDENT_REVIEW_REQUIRED');
              extraReasons.push(
                'Renewed granted consent requires a distinct, case-assigned renewalReviewedByActorId.'
              );
            }
            const renEv = await resolveAndVerifyEvidenceRef(tx, raw.renewalEvidenceRef, {
              caseId: caseRecord.id,
              subjectId: raw.subjectId,
              allowedTypes: ['renewal_review', 'consent_evidence'],
            });
            if (!renEv.ok || !renEv.record) {
              extraCodes.push(renEv.code);
              extraReasons.push(renEv.reason);
            } else {
              evidenceIds.push(renEv.record.id);
            }
          }
        } else if (raw.renewalEvidenceRef !== undefined) {
          const renEv = await resolveAndVerifyEvidenceRef(tx, raw.renewalEvidenceRef, {
            caseId: caseRecord.id,
            subjectId: raw.subjectId,
            allowedTypes: ['renewal_review', 'consent_evidence'],
          });
          if (!renEv.ok || !renEv.record) {
            extraCodes.push(renEv.code);
            extraReasons.push(renEv.reason);
          } else {
            evidenceIds.push(renEv.record.id);
          }
        }

        if (extraCodes.length > 0) {
          const decision = makeDecision('R-SVC-CON', false, extraCodes[0], extraReasons, extraCodes);
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeConsentAuditAction(raw.purpose, raw.status),
            targetType: 'consent',
            targetId: safeTargetId,
            previousState: priorRecord?.status,
            decision,
            recordIds: [caseRecord.id, ...(priorRecord ? [priorRecord.id] : [])],
            evidenceIds: Array.from(new Set(evidenceIds)),
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const normalized: ConsentRecord = {
          id: raw.id,
          caseId: caseRecord.id,
          subjectId: raw.subjectId,
          purpose: raw.purpose,
          permittedAction: raw.permittedAction,
          status: raw.status,
          ...(raw.status === 'granted' ? { grantedAt: now, expiresAt: raw.expiresAt } : {}),
          ...(raw.status === 'withdrawn' ? { withdrawnAt: now } : {}),
          ...(raw.status !== 'granted' && raw.expiresAt !== undefined
            ? { expiresAt: raw.expiresAt }
            : {}),
          recordedByActorId: input.actor.actorId,
          evidenceRef: raw.evidenceRef,
          version: raw.version,
          ...(raw.supersedesRecordId !== undefined
            ? { supersedesRecordId: raw.supersedesRecordId }
            : {}),
          ...(raw.isVoluntaryRenewal !== undefined
            ? { isVoluntaryRenewal: raw.isVoluntaryRenewal }
            : {}),
          ...(raw.renewalReviewedByActorId !== undefined
            ? { renewalReviewedByActorId: raw.renewalReviewedByActorId }
            : {}),
          ...(raw.renewalEvidenceRef !== undefined
            ? { renewalEvidenceRef: raw.renewalEvidenceRef }
            : {}),
          ...(raw.consentingParticipantId !== undefined
            ? { consentingParticipantId: raw.consentingParticipantId }
            : {}),
          isDemoData: true,
        };

        const saved = await tx.consents.append(normalized);
        const decision = makeDecision('R-SVC-CON', true, 'CONSENT_RECORDED', [
          `Consent record saved with purpose "${saved.purpose}" and status "${saved.status}".`,
        ]);
        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: saved.caseId,
          actor: input.actor,
          action: `record_consent:${saved.purpose}:${saved.status}`,
          targetType: 'consent',
          targetId: saved.id,
          previousState: priorRecord?.status,
          resultingState: saved.status,
          decision,
          recordIds: [saved.caseId, ...(priorRecord ? [priorRecord.id] : [])],
          evidenceIds: Array.from(new Set(evidenceIds)),
        });
        return { allowed: true, decision, data: saved, auditEventId: audit.id };
      });
    },

    async recordSafeguardingAssessment(input: {
      actor: CallerActor;
      assessment: {
        id: string;
        caseId: string;
        subjectId: string;
        status: SafeguardingAssessmentStatus;
        riskLevel: RiskAssessmentStatus;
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
        supersedesAssessmentId?: string;
        isSupersededReviewApproved?: boolean;
        supersessionReviewedByActorId?: string;
        supersessionEvidenceRef?: string;
      };
    }): Promise<WorkflowResult<SafeguardingAssessmentRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const raw = input.assessment;
        const safeTargetId = safeAuditId(raw?.id);

        if (!isValidActor(input.actor) || !VERIFIER_ROLES.has(input.actor.actorRole)) {
          const decision = makeDecision(
            'R-SVC-SFG',
            false,
            'ROLE_NOT_AUTHORIZED',
            ['Only assigned caseworkers or administrators may record safeguarding assessments.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: isValidOpaqueAuditId(raw?.caseId) ? raw.caseId : undefined,
            actor: input.actor,
            action: safeSafeguardingAuditAction(raw?.status),
            targetType: 'safeguarding',
            targetId: safeTargetId,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseRecord = raw?.caseId ? await tx.cases.getById(raw.caseId) : null;
        if (!caseRecord || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-SVC-SFG',
            false,
            'CASE_SCOPE_DENIED',
            ['Caller must be explicitly assigned to the case to record safeguarding assessments.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: safeSafeguardingAuditAction(raw?.status),
            targetType: 'safeguarding',
            targetId: safeTargetId,
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
        if (caseParticipants.length === 0) {
          const decision = makeDecision(
            'R-SVC-SFG',
            false,
            'PARTICIPANTS_NOT_REGISTERED',
            [
              'Explicit case participant records must be registered before recording safeguarding assessments; refusing to fabricate participant identities.',
            ],
            ['PARTICIPANTS_NOT_REGISTERED', 'REASSESSMENT_REQUIRED']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeSafeguardingAuditAction(raw.status),
            targetType: 'safeguarding',
            targetId: safeTargetId,
            decision,
            recordIds: [caseRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const boundParticipant = caseParticipants.find((p) => p.subjectId === raw.subjectId);
        if (!boundParticipant) {
          const decision = makeDecision(
            'R-SVC-SFG',
            false,
            'CROSS_SUBJECT_REFERENCE',
            ['Safeguarding assessment subjectId must match a registered participant of this case.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeSafeguardingAuditAction(raw.status),
            targetType: 'safeguarding',
            targetId: safeTargetId,
            decision,
            recordIds: [caseRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const extraCodes: string[] = [];
        const extraReasons: string[] = [];
        const evidenceIds: string[] = [];

        if (!isValidIsoTimestamp(raw.validUntil) || Date.parse(raw.validUntil) <= Date.parse(now)) {
          extraCodes.push('INVALID_SAFEGUARDING_VALIDITY');
          extraReasons.push('Safeguarding validUntil must be strictly after the server timestamp.');
        }

        const expectedAge =
          boundParticipant !== undefined
            ? boundParticipant.recordedAge
            : caseRecord.age;
        if (raw.recordedAge !== undefined && expectedAge !== undefined && raw.recordedAge !== expectedAge) {
          extraCodes.push('AGE_MISMATCH');
          extraReasons.push('Safeguarding recordedAge does not match authoritative subject age.');
        }

        const subjectIsMinor =
          boundParticipant !== undefined
            ? (boundParticipant.recordedAge !== undefined && boundParticipant.recordedAge < 18) ||
              boundParticipant.isMinor === true
            : caseRecord.age < 18 || caseRecord.governance.isMinor === true;
        if (subjectIsMinor && raw.isMinor === false) {
          extraCodes.push('MINOR_STATUS_MISMATCH');
          extraReasons.push('A minor subject cannot be downgraded to isMinor === false.');
        }

        const effectiveMinor = subjectIsMinor || raw.isMinor === true;
        if (effectiveMinor && raw.status === 'completed' && raw.isSpecialistAssessment !== true) {
          extraCodes.push('SPECIALIST_ASSESSMENT_REQUIRED');
          extraReasons.push('Completed safeguarding assessment for a minor requires isSpecialistAssessment === true.');
        }

        const primaryEv = await resolveAndVerifyEvidenceRef(tx, raw.evidenceRef, {
          caseId: caseRecord.id,
          subjectId: raw.subjectId,
          allowedTypes: ['safeguarding_evidence', 'specialist_safeguarding'],
        });
        if (!primaryEv.ok || !primaryEv.record) {
          extraCodes.push(primaryEv.code);
          extraReasons.push(primaryEv.reason);
        } else {
          evidenceIds.push(primaryEv.record.id);
        }

        if (raw.isSpecialistAssessment === true) {
          if (
            !raw.specialistAssessorId ||
            !ACTOR_ID_PATTERN.test(raw.specialistAssessorId)
          ) {
            extraCodes.push('INVALID_SPECIALIST_ASSESSOR');
            extraReasons.push('Specialist safeguarding assessment requires a valid specialistAssessorId.');
          }
          const specEv = await resolveAndVerifyEvidenceRef(tx, raw.specialistEvidenceRef, {
            caseId: caseRecord.id,
            subjectId: raw.subjectId,
            allowedTypes: ['specialist_safeguarding'],
          });
          if (!specEv.ok || !specEv.record) {
            extraCodes.push(specEv.code);
            extraReasons.push(specEv.reason);
          } else {
            evidenceIds.push(specEv.record.id);
          }
        }

        let priorRecord: SafeguardingAssessmentRecord | null = null;
        if (raw.supersedesAssessmentId !== undefined) {
          priorRecord = await tx.safeguarding.getById(raw.supersedesAssessmentId);
          if (!priorRecord) {
            extraCodes.push('INVALID_SUPERSESSION_CHAIN');
            extraReasons.push(
              `Safeguarding predecessor "${raw.supersedesAssessmentId}" does not exist.`
            );
          } else if (
            priorRecord.caseId !== caseRecord.id ||
            priorRecord.subjectId !== raw.subjectId
          ) {
            extraCodes.push('INVALID_SUPERSESSION_CHAIN');
            extraReasons.push('Safeguarding predecessor must match caseId and subjectId.');
          }
          if (raw.isSupersededReviewApproved !== true) {
            extraCodes.push('INVALID_SUPERSESSION_CHAIN');
            extraReasons.push(
              'Superseding a safeguarding assessment requires isSupersededReviewApproved === true.'
            );
          }
          if (
            !raw.supersessionReviewedByActorId ||
            !ACTOR_ID_PATTERN.test(raw.supersessionReviewedByActorId) ||
            raw.supersessionReviewedByActorId.toLowerCase() === input.actor.actorId.toLowerCase() ||
            !isAssignedToCase(raw.supersessionReviewedByActorId, caseRecord)
          ) {
            extraCodes.push('INDEPENDENT_REVIEW_REQUIRED');
            extraReasons.push(
              'Superseding a safeguarding assessment requires a distinct, case-assigned supersessionReviewedByActorId.'
            );
          }
          const supEv = await resolveAndVerifyEvidenceRef(tx, raw.supersessionEvidenceRef, {
            caseId: caseRecord.id,
            subjectId: raw.subjectId,
            allowedTypes: ['renewal_review', 'safeguarding_evidence', 'specialist_safeguarding'],
          });
          if (!supEv.ok || !supEv.record) {
            extraCodes.push(supEv.code);
            extraReasons.push(supEv.reason);
          } else {
            evidenceIds.push(supEv.record.id);
          }
        }

        if (extraCodes.length > 0) {
          const decision = makeDecision('R-SVC-SFG', false, extraCodes[0], extraReasons, extraCodes);
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeSafeguardingAuditAction(raw.status),
            targetType: 'safeguarding',
            targetId: safeTargetId,
            previousState: priorRecord?.status,
            decision,
            recordIds: [caseRecord.id, ...(priorRecord ? [priorRecord.id] : [])],
            evidenceIds: Array.from(new Set(evidenceIds)),
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const normalized: SafeguardingAssessmentRecord = {
          id: raw.id,
          caseId: caseRecord.id,
          subjectId: raw.subjectId,
          status: raw.status,
          riskLevel: raw.riskLevel,
          assessedAt: now,
          assessorId: input.actor.actorId,
          evidenceRef: raw.evidenceRef,
          protectionHold: raw.protectionHold,
          reviewRequired: raw.reviewRequired,
          ...(raw.reviewRequirements !== undefined
            ? { reviewRequirements: [...raw.reviewRequirements] }
            : {}),
          validUntil: raw.validUntil,
          ...(expectedAge !== undefined ? { recordedAge: expectedAge } : {}),
          isMinor: effectiveMinor,
          ...(raw.isSpecialistAssessment !== undefined
            ? { isSpecialistAssessment: raw.isSpecialistAssessment }
            : {}),
          ...(raw.specialistAssessorId !== undefined
            ? { specialistAssessorId: raw.specialistAssessorId }
            : {}),
          ...(raw.specialistEvidenceRef !== undefined
            ? { specialistEvidenceRef: raw.specialistEvidenceRef }
            : {}),
          ...(raw.supersedesAssessmentId !== undefined
            ? { supersedesAssessmentId: raw.supersedesAssessmentId }
            : {}),
          ...(raw.isSupersededReviewApproved !== undefined
            ? { isSupersededReviewApproved: raw.isSupersededReviewApproved }
            : {}),
          ...(raw.supersessionReviewedByActorId !== undefined
            ? { supersessionReviewedByActorId: raw.supersessionReviewedByActorId }
            : {}),
          ...(raw.supersessionEvidenceRef !== undefined
            ? { supersessionEvidenceRef: raw.supersessionEvidenceRef }
            : {}),
          isDemoData: true,
        };

        const saved = await tx.safeguarding.append(normalized);
        const decision = makeDecision('R-SVC-SFG', true, 'SAFEGUARDING_RECORDED', [
          `Safeguarding assessment recorded with status "${saved.status}".`,
        ]);
        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: saved.caseId,
          actor: input.actor,
          action: `record_safeguarding:${saved.status}`,
          targetType: 'safeguarding',
          targetId: saved.id,
          previousState: priorRecord?.status,
          resultingState: saved.status,
          decision,
          recordIds: [saved.caseId, ...(priorRecord ? [priorRecord.id] : [])],
          evidenceIds: Array.from(new Set(evidenceIds)),
        });
        return { allowed: true, decision, data: saved, auditEventId: audit.id };
      });
    },

    async verifyMatch(input: {
      actor: CallerActor;
      caseId: string;
      matchId: string;
      identityEvidenceId?: string;
      expectedMatchVersion?: number;
    }): Promise<WorkflowResult<MatchRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const caseRecord = await tx.cases.getById(input.caseId);
        const matchRecord = await tx.matches.getById(input.matchId);

        if (!isValidActor(input.actor) || !caseRecord || !matchRecord) {
          const decision = makeDecision(
            'R-VER-01',
            false,
            'MISSING_AUTHORITATIVE_RECORD',
            ['Valid actor and authoritative case/match records are required.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: 'verify_match',
            targetType: 'match',
            targetId: safeAuditId(input.matchId),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        if (matchRecord.caseId !== caseRecord.id || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-VER-01',
            false,
            matchRecord.caseId !== caseRecord.id ? 'CROSS_CASE_MATCH_MISMATCH' : 'CASE_SCOPE_DENIED',
            [
              matchRecord.caseId !== caseRecord.id
                ? 'Match does not belong to the requested case.'
                : 'Caller must be explicitly assigned to the case to verify matches.',
            ]
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'verify_match',
            targetType: 'match',
            targetId: matchRecord.id,
            previousState: matchRecord.status,
            decision,
            recordIds: [caseRecord.id, matchRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const consents = await tx.consents.listByCaseId(caseRecord.id);
        const safeguarding = await tx.safeguarding.listByCaseId(caseRecord.id);
        const activeSafeguarding = selectActiveSafeguardingAssessments(safeguarding);

        const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
        const allowedSubjectIds = new Set(caseParticipants.map((p) => p.subjectId));
        const subjectId = matchRecord.subjectId ?? caseRecord.subjectId ?? '';
        const evidenceCheck = await verifyGovernanceEvidenceReferences(
          tx,
          caseRecord.id,
          subjectId,
          consents,
          activeSafeguarding,
          'identity_verification',
          allowedSubjectIds
        );

        // FL-002J.2 (M-7): Require verified, match/case/subject-bound identity_reference evidence.
        const identityEv = await resolveAndVerifyEvidenceRef(tx, input.identityEvidenceId, {
          caseId: caseRecord.id,
          subjectId,
          matchId: matchRecord.id,
          allowedTypes: ['identity_reference'],
        });

        const nowMs = Date.parse(now);
        const extraCodes = [...evidenceCheck.codes];
        const extraReasons = [...evidenceCheck.reasons];
        const evidenceIds = [...evidenceCheck.evidenceIds];
        const mpDecision = evaluateMultiParticipantConsentAndSafeguarding({
          caseId: caseRecord.id,
          participants: caseParticipants,
          consentRecords: consents,
          safeguardingAssessments: activeSafeguarding,
          requiredPurpose: 'identity_verification',
          requiredRoles: IDENTITY_VERIFICATION_PARTICIPANT_ROLES,
          evaluatedAt: now,
        });
        if (!mpDecision.allowed) {
          extraCodes.push(...mpDecision.reasonCodes);
          extraReasons.push(...mpDecision.reasons);
        }
        if (!identityEv.ok || !identityEv.record) {
          extraCodes.push(identityEv.code);
          extraReasons.push(identityEv.reason);
        } else {
          evidenceIds.push(identityEv.record.id);
          const idChronology = checkEvidenceChronology(identityEv.record, nowMs, 'identity_reference');
          extraCodes.push(...idChronology.codes);
          extraReasons.push(...idChronology.reasons);
        }
        const caseRegCheck = checkTimestampNotAfterNow(caseRecord.registeredAt, nowMs, 'Case registeredAt');
        if (!caseRegCheck.ok && caseRegCheck.code && caseRegCheck.reason) {
          extraCodes.push(caseRegCheck.code);
          extraReasons.push(caseRegCheck.reason);
        }
        const propCheck = checkTimestampNotAfterNow(matchRecord.proposedAt, nowMs, 'Match proposedAt');
        if (!propCheck.ok && propCheck.code && propCheck.reason) {
          extraCodes.push(propCheck.code);
          extraReasons.push(propCheck.reason);
        }
        const uniqueEvidenceIds = Array.from(new Set(evidenceIds));

        const effectiveCase: CaseRecord = {
          ...caseRecord,
          governance: buildAuthoritativeGovernance(caseRecord.governance, consents, safeguarding),
        };
        const effectiveMatch: MatchRecord = {
          ...matchRecord,
          governance: buildAuthoritativeGovernance(matchRecord.governance, consents, safeguarding),
        };

        const ruleDecision = evaluateMatchVerification({
          actorRole: input.actor.actorRole,
          actorId: input.actor.actorId,
          matchStatus: effectiveMatch.status,
          checklist: effectiveMatch.checklist,
          governance: effectiveMatch.governance,
          proposedByUserId: effectiveMatch.proposedByUserId,
          expectedCaseId: caseRecord.id,
          expectedMatchId: matchRecord.id,
          caseRecord: effectiveCase,
          matchRecord: effectiveMatch,
          subjectId,
          recordedAge: caseRecord.age,
          evaluatedAt: now,
        });

        if (!ruleDecision.allowed || extraCodes.length > 0) {
          const combined = makeDecision(
            ruleDecision.ruleId,
            false,
            ruleDecision.allowed ? extraCodes[0] : ruleDecision.code,
            [...ruleDecision.reasons, ...extraReasons],
            [...ruleDecision.reasonCodes, ...extraCodes]
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'verify_match',
            targetType: 'match',
            targetId: matchRecord.id,
            previousState: matchRecord.status,
            decision: combined,
            recordIds: [caseRecord.id, matchRecord.id],
            evidenceIds: uniqueEvidenceIds,
          });
          return { allowed: false, decision: combined, data: null, auditEventId: audit.id };
        }

        const expectedMatchVersion =
          input.expectedMatchVersion !== undefined
            ? input.expectedMatchVersion
            : (matchRecord.version ?? 1);
        const updated = await tx.matches.update(
          matchRecord.id,
          (curr) => ({
            ...curr,
            status: 'Verified',
            verifiedByUserId: input.actor.actorId,
            verifiedAt: now,
            identityEvidenceRef: identityEv.record!.id,
          }),
          { expectedVersion: expectedMatchVersion }
        );

        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: caseRecord.id,
          actor: input.actor,
          action: 'verify_match',
          targetType: 'match',
          targetId: matchRecord.id,
          previousState: matchRecord.status,
          resultingState: 'Verified',
          decision: ruleDecision,
          recordIds: [caseRecord.id, matchRecord.id],
          evidenceIds: uniqueEvidenceIds,
        });

        return { allowed: true, decision: ruleDecision, data: updated, auditEventId: audit.id };
      });
    },

    async authorizeContactFacilitation(input: {
      actor: CallerActor;
      caseId: string;
      matchId: string;
      expectedMatchVersion?: number;
    }): Promise<WorkflowResult<MatchRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const caseRecord = await tx.cases.getById(input.caseId);
        const matchRecord = await tx.matches.getById(input.matchId);

        if (!isValidActor(input.actor) || !caseRecord || !matchRecord) {
          const decision = makeDecision(
            'R-CFA-01',
            false,
            'MISSING_AUTHORITATIVE_RECORD',
            ['Valid actor and authoritative case/match records are required.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: 'authorize_contact_facilitation',
            targetType: 'match',
            targetId: safeAuditId(input.matchId),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        if (matchRecord.caseId !== caseRecord.id || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-CFA-01',
            false,
            matchRecord.caseId !== caseRecord.id ? 'CROSS_CASE_MATCH_MISMATCH' : 'CASE_SCOPE_DENIED',
            ['Caller must be explicitly assigned to the case bound to this match.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'authorize_contact_facilitation',
            targetType: 'match',
            targetId: matchRecord.id,
            previousState: matchRecord.status,
            decision,
            recordIds: [caseRecord.id, matchRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
        const allowedSubjectIds = new Set(caseParticipants.map((p) => p.subjectId));
        const consents = await tx.consents.listByCaseId(caseRecord.id);
        const safeguarding = await tx.safeguarding.listByCaseId(caseRecord.id);
        const activeSafeguarding = selectActiveSafeguardingAssessments(safeguarding);
        const subjectId = matchRecord.subjectId ?? caseRecord.subjectId ?? '';

        const evidenceCheck = await verifyGovernanceEvidenceReferences(
          tx,
          caseRecord.id,
          subjectId,
          consents,
          activeSafeguarding,
          undefined,
          allowedSubjectIds
        );

        const effectiveCase: CaseRecord = {
          ...caseRecord,
          governance: buildAuthoritativeGovernance(caseRecord.governance, consents, safeguarding),
        };
        const effectiveMatch: MatchRecord = {
          ...matchRecord,
          governance: buildAuthoritativeGovernance(matchRecord.governance, consents, safeguarding),
        };

        const ruleDecision = evaluateContactFacilitationAuthorization({
          actorRole: input.actor.actorRole,
          actorId: input.actor.actorId,
          caseRecord: effectiveCase,
          matchRecord: effectiveMatch,
          expectedCaseId: caseRecord.id,
          expectedMatchId: matchRecord.id,
          subjectId,
          evaluatedAt: now,
        });

        const nowMs = Date.parse(now);
        const extraCodes = [...evidenceCheck.codes];
        const extraReasons = [...evidenceCheck.reasons];
        const evidenceIds = [...evidenceCheck.evidenceIds];
        const mpDecision = evaluateMultiParticipantConsentAndSafeguarding({
          caseId: caseRecord.id,
          participants: caseParticipants,
          consentRecords: consents,
          safeguardingAssessments: activeSafeguarding,
          requiredPurpose: 'contact_facilitation',
          evaluatedAt: now,
        });
        if (!mpDecision.allowed) {
          extraCodes.push(...mpDecision.reasonCodes);
          extraReasons.push(...mpDecision.reasons);
        }

        // FL-002J.3: Re-verify bound identity_reference evidence so revoked evidence blocks contact authorization.
        if (matchRecord.identityEvidenceRef !== undefined) {
          const identityEv = await resolveAndVerifyEvidenceRef(tx, matchRecord.identityEvidenceRef, {
            caseId: caseRecord.id,
            subjectId,
            matchId: matchRecord.id,
            allowedTypes: ['identity_reference'],
          });
          if (!identityEv.ok || !identityEv.record) {
            extraCodes.push(identityEv.code);
            extraReasons.push(identityEv.reason);
          } else {
            evidenceIds.push(identityEv.record.id);
            const idChron = checkEvidenceChronology(identityEv.record, nowMs, 'identity_reference');
            extraCodes.push(...idChron.codes);
            extraReasons.push(...idChron.reasons);
          }
        }

        const authTimeChecks = [
          checkTimestampNotAfterNow(caseRecord.registeredAt, nowMs, 'Case registeredAt'),
          checkTimestampNotAfterNow(matchRecord.proposedAt, nowMs, 'Match proposedAt'),
          checkTimestampNotAfterNow(matchRecord.verifiedAt, nowMs, 'Match verifiedAt'),
          checkTimestampNotAfterNow(
            matchRecord.contactFacilitationAuthorizedAt,
            nowMs,
            'contactFacilitationAuthorizedAt'
          ),
        ];
        for (const check of authTimeChecks) {
          if (!check.ok && check.code && check.reason) {
            extraCodes.push(check.code);
            extraReasons.push(check.reason);
          }
        }

        const uniqueEvidenceIds = Array.from(new Set(evidenceIds));

        if (!ruleDecision.allowed || extraCodes.length > 0) {
          const combined = makeDecision(
            ruleDecision.ruleId,
            false,
            ruleDecision.allowed ? extraCodes[0] : ruleDecision.code,
            [...ruleDecision.reasons, ...extraReasons],
            [...ruleDecision.reasonCodes, ...extraCodes]
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'authorize_contact_facilitation',
            targetType: 'match',
            targetId: matchRecord.id,
            previousState: matchRecord.status,
            decision: combined,
            recordIds: [caseRecord.id, matchRecord.id],
            evidenceIds: uniqueEvidenceIds,
          });
          return { allowed: false, decision: combined, data: null, auditEventId: audit.id };
        }

        const updated = await tx.matches.update(
          matchRecord.id,
          (curr) => ({
            ...curr,
            contactFacilitationAuthorizedAt: now,
          }),
          {
            expectedVersion:
              input.expectedMatchVersion !== undefined
                ? input.expectedMatchVersion
                : (matchRecord.version ?? 1),
          }
        );

        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: caseRecord.id,
          actor: input.actor,
          action: 'authorize_contact_facilitation',
          targetType: 'match',
          targetId: matchRecord.id,
          previousState: matchRecord.status,
          resultingState: 'contact_authorized',
          decision: ruleDecision,
          recordIds: [caseRecord.id, matchRecord.id],
          evidenceIds: uniqueEvidenceIds,
        });

        return { allowed: true, decision: ruleDecision, data: updated, auditEventId: audit.id };
      });
    },

    async recordContactFacilitated(input: {
      actor: CallerActor;
      caseId: string;
      matchId: string;
      contactOutcomeEvidenceId: string;
      expectedMatchVersion?: number;
    }): Promise<WorkflowResult<MatchRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const caseRecord = await tx.cases.getById(input.caseId);
        const matchRecord = await tx.matches.getById(input.matchId);

        if (!isValidActor(input.actor) || !caseRecord || !matchRecord) {
          const decision = makeDecision(
            'R-CFD-01',
            false,
            'MISSING_AUTHORITATIVE_RECORD',
            ['Valid actor and authoritative case/match records are required.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: 'record_contact_facilitated',
            targetType: 'match',
            targetId: safeAuditId(input.matchId),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        if (matchRecord.caseId !== caseRecord.id || !isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-CFD-01',
            false,
            'CASE_SCOPE_DENIED',
            ['Caller must be explicitly assigned to the case bound to this match.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'record_contact_facilitated',
            targetType: 'match',
            targetId: matchRecord.id,
            decision,
            recordIds: [caseRecord.id, matchRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
        const allowedSubjectIds = new Set(caseParticipants.map((p) => p.subjectId));
        const subjectId = matchRecord.subjectId ?? caseRecord.subjectId ?? '';
        const consents = await tx.consents.listByCaseId(caseRecord.id);
        const safeguarding = await tx.safeguarding.listByCaseId(caseRecord.id);
        const activeSafeguarding = selectActiveSafeguardingAssessments(safeguarding);

        const govEvidence = await verifyGovernanceEvidenceReferences(
          tx,
          caseRecord.id,
          subjectId,
          consents,
          activeSafeguarding,
          undefined,
          allowedSubjectIds
        );
        const outcomeEvidence = await resolveAndVerifyEvidenceRef(
          tx,
          input.contactOutcomeEvidenceId,
          {
            caseId: caseRecord.id,
            subjectId,
            matchId: matchRecord.id,
            allowedTypes: ['contact_outcome'],
          }
        );

        const hasPriorAuth = isValidIsoTimestamp(matchRecord.contactFacilitationAuthorizedAt);
        const candidateMatch: MatchRecord = {
          ...matchRecord,
          contactFacilitatedAt: now,
          contactFacilitatedBy: input.actor.actorId,
          contactOutcomeEvidenceRef: input.contactOutcomeEvidenceId,
          governance: buildAuthoritativeGovernance(matchRecord.governance, consents, safeguarding),
        };
        const effectiveCase: CaseRecord = {
          ...caseRecord,
          governance: buildAuthoritativeGovernance(caseRecord.governance, consents, safeguarding),
        };

        const ruleDecision = evaluateContactFacilitated({
          actorRole: input.actor.actorRole,
          actorId: input.actor.actorId,
          caseRecord: effectiveCase,
          matchRecord: candidateMatch,
          expectedCaseId: caseRecord.id,
          expectedMatchId: matchRecord.id,
          subjectId,
          evaluatedAt: now,
        });

        const nowMs = Date.parse(now);
        const extraCodes = [...govEvidence.codes];
        const extraReasons = [...govEvidence.reasons];
        const evidenceIds = [...govEvidence.evidenceIds];
        const mpDecision = evaluateMultiParticipantConsentAndSafeguarding({
          caseId: caseRecord.id,
          participants: caseParticipants,
          consentRecords: consents,
          safeguardingAssessments: activeSafeguarding,
          requiredPurpose: 'contact_facilitation',
          evaluatedAt: now,
        });
        if (!mpDecision.allowed) {
          extraCodes.push(...mpDecision.reasonCodes);
          extraReasons.push(...mpDecision.reasons);
        }

        // FL-002J.3: Re-verify bound identity_reference evidence so revoked evidence blocks contact facilitation.
        if (matchRecord.identityEvidenceRef !== undefined) {
          const identityEv = await resolveAndVerifyEvidenceRef(tx, matchRecord.identityEvidenceRef, {
            caseId: caseRecord.id,
            subjectId,
            matchId: matchRecord.id,
            allowedTypes: ['identity_reference'],
          });
          if (!identityEv.ok || !identityEv.record) {
            extraCodes.push(identityEv.code);
            extraReasons.push(identityEv.reason);
          } else {
            evidenceIds.push(identityEv.record.id);
            const idChron = checkEvidenceChronology(identityEv.record, nowMs, 'identity_reference');
            extraCodes.push(...idChron.codes);
            extraReasons.push(...idChron.reasons);
          }
        }

        if (!hasPriorAuth) {
          extraCodes.push('CONTACT_AUTHORIZATION_REQUIRED');
          extraReasons.push('Contact facilitation authorization timestamp must be recorded first.');
        }
        if (!outcomeEvidence.ok || !outcomeEvidence.record) {
          extraCodes.push(outcomeEvidence.code);
          extraReasons.push(outcomeEvidence.reason);
        } else {
          evidenceIds.push(outcomeEvidence.record.id);
          const outChron = checkEvidenceChronology(outcomeEvidence.record, nowMs, 'contact_outcome');
          extraCodes.push(...outChron.codes);
          extraReasons.push(...outChron.reasons);
        }

        const cfdTimeChecks = [
          checkTimestampNotAfterNow(matchRecord.verifiedAt, nowMs, 'Match verifiedAt'),
          checkTimestampNotAfterNow(
            matchRecord.contactFacilitationAuthorizedAt,
            nowMs,
            'contactFacilitationAuthorizedAt'
          ),
        ];
        for (const check of cfdTimeChecks) {
          if (!check.ok && check.code && check.reason) {
            extraCodes.push(check.code);
            extraReasons.push(check.reason);
          }
        }

        const uniqueEvidenceIds = Array.from(new Set(evidenceIds));

        if (!ruleDecision.allowed || extraCodes.length > 0) {
          const combined = makeDecision(
            ruleDecision.ruleId,
            false,
            ruleDecision.allowed ? extraCodes[0] : ruleDecision.code,
            [...ruleDecision.reasons, ...extraReasons],
            [...ruleDecision.reasonCodes, ...extraCodes]
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: 'record_contact_facilitated',
            targetType: 'match',
            targetId: matchRecord.id,
            previousState: matchRecord.status,
            decision: combined,
            recordIds: [caseRecord.id, matchRecord.id],
            evidenceIds: uniqueEvidenceIds,
          });
          return { allowed: false, decision: combined, data: null, auditEventId: audit.id };
        }

        const updated = await tx.matches.update(
          matchRecord.id,
          (curr) => ({
            ...curr,
            contactFacilitatedAt: now,
            contactFacilitatedBy: input.actor.actorId,
            contactOutcomeEvidenceRef: input.contactOutcomeEvidenceId,
          }),
          {
            expectedVersion:
              input.expectedMatchVersion !== undefined
                ? input.expectedMatchVersion
                : (matchRecord.version ?? 1),
          }
        );

        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: caseRecord.id,
          actor: input.actor,
          action: 'record_contact_facilitated',
          targetType: 'match',
          targetId: matchRecord.id,
          previousState: matchRecord.status,
          resultingState: 'contact_facilitated',
          decision: ruleDecision,
          recordIds: [caseRecord.id, matchRecord.id],
          evidenceIds: uniqueEvidenceIds,
        });

        return { allowed: true, decision: ruleDecision, data: updated, auditEventId: audit.id };
      });
    },

    async transitionCaseStatus(input: {
      actor: CallerActor;
      caseId: string;
      toStatus: CaseStatus;
      matchId?: string;
      reunificationOutcomeEvidenceId?: string;
      expectedCaseVersion?: number;
      expectedMatchVersion?: number;
    }): Promise<WorkflowResult<CaseRecord>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const caseRecord = await tx.cases.getById(input.caseId);
        if (!isValidActor(input.actor) || !caseRecord) {
          const decision = makeDecision(
            'R-TRN-01',
            false,
            'MISSING_AUTHORITATIVE_RECORD',
            ['Valid actor and authoritative case record are required.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: safeTransitionAuditAction(input.toStatus),
            targetType: 'case',
            targetId: safeAuditId(input.caseId),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        // FL-002H: Require explicit case assignment for ALL staff transitions, including closure & reopening.
        if (!isAssignedToCase(input.actor.actorId, caseRecord)) {
          const decision = makeDecision(
            'R-TRN-01',
            false,
            'CASE_SCOPE_DENIED',
            ['Caller must be explicitly assigned to the case for every staff transition, including closure and reopening.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeTransitionAuditAction(input.toStatus),
            targetType: 'case',
            targetId: caseRecord.id,
            previousState: caseRecord.status,
            decision,
            recordIds: [caseRecord.id],
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const consents = await tx.consents.listByCaseId(caseRecord.id);
        const safeguarding = await tx.safeguarding.listByCaseId(caseRecord.id);
        const activeSafeguarding = selectActiveSafeguardingAssessments(safeguarding);
        const effectiveCase: CaseRecord = {
          ...caseRecord,
          governance: buildAuthoritativeGovernance(caseRecord.governance, consents, safeguarding),
        };

        let effectiveMatch: MatchRecord | undefined;
        const extraCodes: string[] = [];
        const extraReasons: string[] = [];
        const evidenceIds: string[] = [];

        if (input.matchId !== undefined) {
          const loadedMatch = await tx.matches.getById(input.matchId);
          if (loadedMatch) {
            effectiveMatch = {
              ...loadedMatch,
              governance: buildAuthoritativeGovernance(loadedMatch.governance, consents, safeguarding),
            };
          }
        }

        const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
        const allowedSubjectIds = new Set(caseParticipants.map((p) => p.subjectId));
        const subjectId = effectiveMatch?.subjectId ?? caseRecord.subjectId ?? '';

        if (input.toStatus === 'Located' || input.toStatus === 'Reunited') {
          const nowMs = Date.parse(now);
          const govEv = await verifyGovernanceEvidenceReferences(
            tx,
            caseRecord.id,
            subjectId,
            consents,
            activeSafeguarding,
            undefined,
            allowedSubjectIds
          );
          extraCodes.push(...govEv.codes);
          extraReasons.push(...govEv.reasons);
          evidenceIds.push(...govEv.evidenceIds);

          const mpDecision = evaluateMultiParticipantConsentAndSafeguarding({
            caseId: caseRecord.id,
            participants: caseParticipants,
            consentRecords: consents,
            safeguardingAssessments: activeSafeguarding,
            requiredPurpose:
              input.toStatus === 'Located' ? 'identity_verification' : 'contact_facilitation',
            ...(input.toStatus === 'Located'
              ? { requiredRoles: IDENTITY_VERIFICATION_PARTICIPANT_ROLES }
              : {}),
            evaluatedAt: now,
          });
          if (!mpDecision.allowed) {
            extraCodes.push(...mpDecision.reasonCodes);
            extraReasons.push(...mpDecision.reasons);
          }

          // FL-002J.3: Re-verify bound identity_reference evidence so revoked evidence blocks Located/Reunited.
          if (effectiveMatch && effectiveMatch.identityEvidenceRef !== undefined) {
            const identityEv = await resolveAndVerifyEvidenceRef(
              tx,
              effectiveMatch.identityEvidenceRef,
              {
                caseId: caseRecord.id,
                subjectId,
                matchId: effectiveMatch.id,
                allowedTypes: ['identity_reference'],
              }
            );
            if (!identityEv.ok || !identityEv.record) {
              extraCodes.push(identityEv.code);
              extraReasons.push(identityEv.reason);
            } else {
              evidenceIds.push(identityEv.record.id);
              const idChron = checkEvidenceChronology(identityEv.record, nowMs, 'identity_reference');
              extraCodes.push(...idChron.codes);
              extraReasons.push(...idChron.reasons);
            }
          }

          if (effectiveMatch) {
            const milestoneChecks = [
              checkTimestampNotAfterNow(caseRecord.registeredAt, nowMs, 'Case registeredAt'),
              checkTimestampNotAfterNow(effectiveMatch.proposedAt, nowMs, 'Match proposedAt'),
              checkTimestampNotAfterNow(effectiveMatch.verifiedAt, nowMs, 'Match verifiedAt'),
              checkTimestampNotAfterNow(
                effectiveMatch.contactFacilitationAuthorizedAt,
                nowMs,
                'contactFacilitationAuthorizedAt'
              ),
              checkTimestampNotAfterNow(
                effectiveMatch.contactFacilitatedAt,
                nowMs,
                'contactFacilitatedAt'
              ),
              checkTimestampNotAfterNow(
                effectiveMatch.reunificationOutcomeConfirmedAt,
                nowMs,
                'reunificationOutcomeConfirmedAt'
              ),
            ];
            for (const check of milestoneChecks) {
              if (!check.ok && check.code && check.reason) {
                extraCodes.push(check.code);
                extraReasons.push(check.reason);
              }
            }
          }

          if (effectiveMatch && effectiveMatch.contactOutcomeEvidenceRef) {
            const contactEv = await resolveAndVerifyEvidenceRef(
              tx,
              effectiveMatch.contactOutcomeEvidenceRef,
              {
                caseId: caseRecord.id,
                subjectId,
                matchId: effectiveMatch.id,
                allowedTypes: ['contact_outcome'],
              }
            );
            if (!contactEv.ok || !contactEv.record) {
              extraCodes.push(contactEv.code);
              extraReasons.push(contactEv.reason);
            } else {
              evidenceIds.push(contactEv.record.id);
              const contactChron = checkEvidenceChronology(contactEv.record, nowMs, 'contact_outcome');
              extraCodes.push(...contactChron.codes);
              extraReasons.push(...contactChron.reasons);
            }
          }

          if (input.toStatus === 'Reunited' && effectiveMatch) {
            const reunEvId =
              input.reunificationOutcomeEvidenceId ?? effectiveMatch.reunificationOutcomeEvidenceRef;
            const reunEv = await resolveAndVerifyEvidenceRef(tx, reunEvId, {
              caseId: caseRecord.id,
              subjectId,
              matchId: effectiveMatch.id,
              allowedTypes: ['reunification_outcome'],
            });
            if (!reunEv.ok || !reunEv.record) {
              extraCodes.push(reunEv.code);
              extraReasons.push(reunEv.reason);
            } else {
              evidenceIds.push(reunEv.record.id);
              const reunChron = checkEvidenceChronology(reunEv.record, nowMs, 'reunification_outcome');
              extraCodes.push(...reunChron.codes);
              extraReasons.push(...reunChron.reasons);
              effectiveMatch = {
                ...effectiveMatch,
                reunificationOutcomeConfirmedAt: effectiveMatch.reunificationOutcomeConfirmedAt ?? now,
                reunificationOutcomeEvidenceRef: reunEv.record.id,
              };
            }
          }
        }

        const ruleDecision = evaluateCaseTransition({
          fromStatus: caseRecord.status,
          toStatus: input.toStatus,
          actorRole: input.actor.actorRole,
          actorId: input.actor.actorId,
          governance: effectiveCase.governance,
          caseRecord: effectiveCase,
          matchRecord: effectiveMatch,
          expectedCaseId: caseRecord.id,
          expectedMatchId: effectiveMatch?.id,
          subjectId,
          evaluatedAt: now,
        });

        if (!ruleDecision.allowed || extraCodes.length > 0) {
          const combined = makeDecision(
            ruleDecision.ruleId,
            false,
            ruleDecision.allowed ? extraCodes[0] : ruleDecision.code,
            [...ruleDecision.reasons, ...extraReasons],
            [...ruleDecision.reasonCodes, ...extraCodes]
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord.id,
            actor: input.actor,
            action: safeTransitionAuditAction(input.toStatus),
            targetType: 'case',
            targetId: caseRecord.id,
            previousState: caseRecord.status,
            decision: combined,
            recordIds: [caseRecord.id, ...(effectiveMatch ? [effectiveMatch.id] : [])],
            evidenceIds: Array.from(new Set(evidenceIds)),
          });
          return { allowed: false, decision: combined, data: null, auditEventId: audit.id };
        }

        if (input.toStatus === 'Reunited' && effectiveMatch && input.reunificationOutcomeEvidenceId) {
          await tx.matches.update(
            effectiveMatch.id,
            (curr) => ({
              ...curr,
              reunificationOutcomeConfirmedAt: curr.reunificationOutcomeConfirmedAt ?? now,
              reunificationOutcomeEvidenceRef: input.reunificationOutcomeEvidenceId,
            }),
            {
              expectedVersion:
                input.expectedMatchVersion !== undefined
                  ? input.expectedMatchVersion
                  : (effectiveMatch.version ?? 1),
            }
          );
        }

        const updated = await tx.cases.update(
          caseRecord.id,
          (curr) => ({
            ...curr,
            status: input.toStatus,
          }),
          {
            expectedVersion:
              input.expectedCaseVersion !== undefined
                ? input.expectedCaseVersion
                : (caseRecord.version ?? 1),
          }
        );

        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: caseRecord.id,
          actor: input.actor,
          action: safeTransitionAuditAction(input.toStatus),
          targetType: 'case',
          targetId: caseRecord.id,
          previousState: caseRecord.status,
          resultingState: input.toStatus,
          decision: ruleDecision,
          recordIds: [caseRecord.id, ...(effectiveMatch ? [effectiveMatch.id] : [])],
          evidenceIds: Array.from(new Set(evidenceIds)),
        });

        return { allowed: true, decision: ruleDecision, data: updated, auditEventId: audit.id };
      });
    },

    async evaluateAuthorizedDisclosure(input: {
      actor: CallerActor;
      caseId: string;
      field: DisclosureField;
      purpose: DisclosurePurpose;
    }): Promise<WorkflowResult<{ permitted: boolean; field: DisclosureField }>> {
      const now = getNow();
      return executeWorkflowTransaction(storage, async (tx) => {
        const caseRecord = await tx.cases.getById(input.caseId);
        if (!isValidActor(input.actor) || !caseRecord) {
          const decision = makeDecision(
            'R-DSC-01',
            false,
            'MISSING_AUTHORITATIVE_RECORD',
            ['Valid actor and authoritative case record are required.']
          );
          const audit = await appendAudit(tx, {
            timestamp: now,
            caseId: caseRecord?.id,
            actor: input.actor,
            action: safeDisclosureAuditAction(input.field),
            targetType: 'disclosure',
            targetId: safeAuditId(input.caseId),
            decision,
          });
          return { allowed: false, decision, data: null, auditEventId: audit.id };
        }

        const consents = await tx.consents.listByCaseId(caseRecord.id);
        const safeguarding = await tx.safeguarding.listByCaseId(caseRecord.id);
        const activeSafeguarding = selectActiveSafeguardingAssessments(safeguarding);
        const effectiveGov = buildAuthoritativeGovernance(
          caseRecord.governance,
          consents,
          safeguarding
        );
        const subjectId = caseRecord.subjectId ?? '';

        const ruleDecision = evaluateDisclosure({
          field: input.field,
          actorRole: input.actor.actorRole,
          governance: effectiveGov,
          isOwner: isOwnerOfCase(input.actor.actorId, caseRecord),
          isAssigned: isAssignedToCase(input.actor.actorId, caseRecord),
          purpose: input.purpose,
          caseId: caseRecord.id,
          subjectId,
          recordedAge: caseRecord.age,
          evaluatedAt: now,
        });

        let evidenceIds: string[] = [];
        const extraCodes: string[] = [];
        const extraReasons: string[] = [];
        if (
          ruleDecision.allowed &&
          (input.field === 'location' ||
            input.field === 'contact_details' ||
            input.field === 'match_candidate')
        ) {
          const caseParticipants = await tx.participants.listByCaseId(caseRecord.id);
          const allowedSubjectIds = new Set(caseParticipants.map((p) => p.subjectId));
          const mpDecision = evaluateMultiParticipantConsentAndSafeguarding({
            caseId: caseRecord.id,
            participants: caseParticipants,
            consentRecords: consents,
            safeguardingAssessments: activeSafeguarding,
            requiredPurpose: 'information_disclosure',
            evaluatedAt: now,
          });
          if (!mpDecision.allowed) {
            extraCodes.push(...mpDecision.reasonCodes);
            extraReasons.push(...mpDecision.reasons);
          }
          const evCheck = await verifyGovernanceEvidenceReferences(
            tx,
            caseRecord.id,
            subjectId,
            consents,
            activeSafeguarding,
            'information_disclosure',
            allowedSubjectIds
          );
          evidenceIds = evCheck.evidenceIds;
          if (!evCheck.ok) {
            extraCodes.push(...evCheck.codes);
            extraReasons.push(...evCheck.reasons);
          }
        }

        const finalDecision =
          !ruleDecision.allowed || extraCodes.length === 0
            ? ruleDecision
            : makeDecision(
                ruleDecision.ruleId,
                false,
                'DISCLOSURE_BLOCKED_SAFETY',
                extraReasons,
                ['DISCLOSURE_BLOCKED_SAFETY', ...extraCodes]
              );

        // Audit records decision metadata ONLY — never confidential field values.
        const audit = await appendAudit(tx, {
          timestamp: now,
          caseId: caseRecord.id,
          actor: input.actor,
          action: safeDisclosureAuditAction(input.field),
          targetType: 'disclosure',
          targetId: caseRecord.id,
          decision: finalDecision,
          recordIds: [caseRecord.id],
          evidenceIds,
        });

        return {
          allowed: finalDecision.allowed,
          decision: finalDecision,
          data: { permitted: finalDecision.allowed, field: input.field },
          auditEventId: audit.id,
        };
      });
    },
  };
}
