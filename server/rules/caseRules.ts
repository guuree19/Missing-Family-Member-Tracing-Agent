/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Pure, versioned deterministic safety rules for FL-Agent.
 *
 * Design principles:
 * - Zero side effects, zero mutation of inputs, zero external I/O.
 * - Fail closed: missing, undefined, 'unknown', or 'uncertain' safety data blocks sensitive actions.
 * - Completing the 4-point verification checklist alone NEVER authorizes verification,
 *   reunification, or disclosure.
 * - Every decision returns a RuleDecision stamped with RULES_VERSION.
 */

import type {
  AdminCaseDTO,
  AuthorizationContext,
  CaseParticipantRecord,
  CaseRecord,
  CaseStatus,
  CaseUpdateRecord,
  CaseworkerCaseDTO,
  ConsentPurpose,
  ConsentRecord,
  DTOProjectionResult,
  DisclosureField,
  DisclosurePurpose,
  FamilyCaseDTO,
  FamilySafeUpdateDTO,
  InternalCaseDTO,
  InternalUpdateDTO,
  MatchRecord,
  ParticipantRole,
  PublicCaseDTO,
  RedactedSafetySummaryDTO,
  RoleCaseDTO,
  RoleMatchDTO,
  RuleDecision,
  SafeguardingAssessmentRecord,
  SafetyGovernanceState,
  StaffMatchDTO,
  TriStateBool,
  UserRole,
  VerificationChecklist,
  VolunteerCaseDTO,
} from '../../src/shared/types.ts';
import {
  ALLOWED_CASE_TRANSITIONS,
  ALLOWED_DISCLOSURE_PURPOSES,
  ALLOWED_PURPOSES_BY_FIELD,
  CASE_TRANSITION_RULES,
  CONSENT_LIFECYCLE_STATUSES,
  CONSENT_PURPOSES,
  DISCLOSURE_FIELDS,
  PARTICIPANT_ROLES,
  PROTECTION_HOLD_STATUSES,
  RISK_ASSESSMENT_STATUSES,
  RULES_VERSION,
  SAFEGUARDING_ASSESSMENT_STATUSES,
  SUPPORTED_USER_ROLES,
  VERIFIER_ROLES,
} from './constants.ts';

/**
 * Canonical actor identifier format.
 * Preserves case so case-sensitive identifiers from future authentication providers
 * are never silently collapsed into the same identity.
 * Note: Authenticated identity binding remains a future dependency (FL-002H).
 */
const CANONICAL_ACTOR_ID_PATTERN = /^[A-Za-z0-9._:@/-]{1,128}$/;

const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;

function decision(
  allowed: boolean,
  code: string,
  reasons: string[],
  ruleId = 'R-CORE',
  reasonCodes: string[] = [code]
): RuleDecision {
  const uniqueReasonCodes = Array.from(new Set(reasonCodes.length > 0 ? reasonCodes : [code]));
  return {
    ruleId,
    allowed,
    code,
    reasonCodes: uniqueReasonCodes,
    reasons,
    rulesVersion: RULES_VERSION,
  };
}

function isNonEmptyId(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIsoTimestamp(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    ISO_TIMESTAMP_PATTERN.test(value) &&
    !Number.isNaN(Date.parse(value))
  );
}

/**
 * Validates optional explicit evaluation timestamp (FL-002J.3 / M-2).
 * Undefined is permitted here so callers requiring evaluatedAt (such as consent/safeguarding)
 * emit their own specific error, while malformed values always fail closed.
 */
function parseOptionalEvaluatedAt(
  evaluatedAt: string | undefined
): { valid: boolean; ms?: number; code?: string; reason?: string } {
  if (evaluatedAt === undefined) {
    return { valid: true };
  }
  if (!isValidIsoTimestamp(evaluatedAt)) {
    return {
      valid: false,
      code: 'EVALUATION_TIME_INVALID',
      reason: 'Evaluation timestamp (evaluatedAt) must be a valid ISO-8601 timestamp.',
    };
  }
  return { valid: true, ms: Date.parse(evaluatedAt) };
}

const SUPPORTING_DOC_ALLOWED_PURPOSES: ReadonlySet<DisclosurePurpose> = new Set([
  'case_review',
  'reunification_coordination',
  'safeguarding_review',
]);

function isNonEmptyEvidenceRef(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value === value.trim() &&
    value.length >= 3 &&
    value.length <= 200 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

/**
 * Strict, case-preserving actor identifier validator.
 * Rejects missing, empty, whitespace-padded, malformed, or overlong identifiers.
 */
interface ActorIdCheck {
  valid: boolean;
  id: string;
  code: 'INVALID_ACTOR_IDENTIFIER';
  reason: string;
}

function validateActorId(value: unknown, label: string): ActorIdCheck {
  if (typeof value !== 'string' || !CANONICAL_ACTOR_ID_PATTERN.test(value)) {
    return {
      valid: false,
      id: '',
      code: 'INVALID_ACTOR_IDENTIFIER',
      reason: `${label} identifier is missing, malformed, or contains disallowed characters.`,
    };
  }
  return {
    valid: true,
    id: value,
    code: 'INVALID_ACTOR_IDENTIFIER',
    reason: '',
  };
}

/**
 * Enforces pairwise distinctness across workflow actors.
 * Rejects both exact duplicates and case-folded collisions (without mutating identifiers).
 */
function checkDistinctActorIds(
  entries: ReadonlyArray<{ label: string; id: string }>
): { codes: string[]; reasons: string[] } {
  const codes: string[] = [];
  const reasons: string[] = [];

  for (let i = 0; i < entries.length; i += 1) {
    for (let j = i + 1; j < entries.length; j += 1) {
      const a = entries[i];
      const b = entries[j];
      if (a.id === b.id) {
        codes.push('DUPLICATE_ACTOR_IDENTIFIER');
        reasons.push(
          `Separation of duties violation: ${a.label} and ${b.label} must be distinct actors.`
        );
      } else if (a.id.toLowerCase() === b.id.toLowerCase()) {
        codes.push('AMBIGUOUS_ACTOR_IDENTIFIER');
        reasons.push(
          `Ambiguous actor identifiers: ${a.label} ("${a.id}") and ${b.label} ("${b.id}") collide when case-folded.`
        );
      }
    }
  }

  return { codes, reasons };
}

export interface ChecklistEvaluation {
  complete: boolean;
  checkedCount: number;
  totalCount: 4;
  missingItems: Array<keyof VerificationChecklist>;
}

const CHECKLIST_KEYS: ReadonlyArray<keyof VerificationChecklist> = [
  'identityDocumentChecked',
  'biologicalFeaturesMatched',
  'photoTokensCrossVerified',
  'verbalConfirmationSuccess',
];

export function evaluateVerificationChecklist(
  checklist: Partial<VerificationChecklist> | undefined
): ChecklistEvaluation {
  const missingItems: Array<keyof VerificationChecklist> = [];
  let checkedCount = 0;

  for (const key of CHECKLIST_KEYS) {
    if (checklist?.[key] === true) {
      checkedCount += 1;
    } else {
      missingItems.push(key);
    }
  }

  return {
    complete: missingItems.length === 0,
    checkedCount,
    totalCount: 4,
    missingItems,
  };
}

export interface ConsentEvaluationInput {
  consentRecords: ReadonlyArray<ConsentRecord> | undefined;
  caseId: string;
  subjectId: string;
  requiredPurpose: ConsentPurpose;
  requiredAction?: string;
  evaluatedAt: string;
}

/**
 * Pure, deterministic purpose-specific consent lifecycle evaluator (FL-002G).
 *
 * Precedence:
 * - Invalid evaluation timestamp / binding / malformed records fail closed.
 * - Withdrawal and refusal override any prior grant for the affected scope; historical
 *   records are preserved and never erased.
 * - Conflicting records (same version mismatch, ambiguous status, differing expirations)
 *   block progression for manual review.
 * - Exact expiration boundary (evaluatedAt >= expiresAt) is treated as expired.
 * - Consent for one purpose or subject never authorizes another purpose or subject.
 *
 * Note: Evaluates synthetic rule data only — NOT legally valid consent.
 */
export function evaluateConsentRecords(input: ConsentEvaluationInput): RuleDecision {
  const deny = (code: string, reasons: string[], reasonCodes: string[] = [code]): RuleDecision =>
    decision(false, code, reasons, 'R-CLF-01', reasonCodes);

  if (!input || typeof input !== 'object') {
    return deny('CONSENT_RECORD_INVALID', ['Consent evaluation input is missing or malformed.']);
  }

  if (!isValidIsoTimestamp(input.evaluatedAt)) {
    return deny('CONSENT_EVALUATION_TIME_INVALID', [
      'An explicit valid ISO-8601 evaluatedAt timestamp is required for deterministic consent evaluation.',
    ]);
  }
  const evalMs = Date.parse(input.evaluatedAt);

  if (
    !isNonEmptyId(input.caseId) ||
    !validateActorId(input.subjectId, 'Consent subject').valid ||
    typeof input.requiredPurpose !== 'string' ||
    !CONSENT_PURPOSES.has(input.requiredPurpose)
  ) {
    return deny('CONSENT_BINDING_INVALID', [
      'Consent evaluation requires valid caseId, subjectId, and supported requiredPurpose.',
    ]);
  }

  if (input.requiredAction !== undefined && !isNonEmptyId(input.requiredAction)) {
    return deny('CONSENT_BINDING_INVALID', [
      'When provided, requiredAction must be a non-empty string.',
    ]);
  }

  if (!Array.isArray(input.consentRecords) || input.consentRecords.length === 0) {
    return deny('CONSENT_MISSING', [
      `No consent records exist for purpose "${input.requiredPurpose}".`,
    ]);
  }

  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  // Track duplicate IDs across the whole list to prevent silent tampering.
  const seenById = new Map<string, ConsentRecord>();
  for (const record of input.consentRecords) {
    if (!record || typeof record !== 'object' || !isNonEmptyId(record.id)) {
      continue;
    }
    const existing = seenById.get(record.id);
    if (existing) {
      if (
        existing.status !== record.status ||
        existing.caseId !== record.caseId ||
        existing.subjectId !== record.subjectId ||
        existing.purpose !== record.purpose ||
        existing.permittedAction !== record.permittedAction ||
        existing.expiresAt !== record.expiresAt ||
        existing.grantedAt !== record.grantedAt ||
        existing.withdrawnAt !== record.withdrawnAt ||
        existing.version !== record.version
      ) {
        reasonCodes.push('CONSENT_CONFLICT');
        reasons.push(`Conflicting duplicate consent record identifier "${record.id}".`);
      }
    } else {
      seenById.set(record.id, record);
    }
  }

  const matching: ConsentRecord[] = [];
  let sawSameCaseDifferentSubject = false;
  let sawSameCaseAndSubjectDifferentPurpose = false;
  let sawDifferentCase = false;
  let sawSamePurposeDifferentAction = false;

  for (const record of input.consentRecords) {
    if (!record || typeof record !== 'object') {
      reasonCodes.push('CONSENT_RECORD_INVALID');
      reasons.push('Malformed consent record entry encountered.');
      continue;
    }

    const sameCase = record.caseId === input.caseId;
    const sameSubject = record.subjectId === input.subjectId;
    const samePurpose = record.purpose === input.requiredPurpose;
    const sameAction =
      input.requiredAction === undefined || record.permittedAction === input.requiredAction;

    if (!sameCase) {
      sawDifferentCase = true;
      continue;
    }
    if (!sameSubject) {
      if (samePurpose) {
        sawSameCaseDifferentSubject = true;
      }
      continue;
    }
    if (!samePurpose) {
      sawSameCaseAndSubjectDifferentPurpose = true;
      continue;
    }
    if (!sameAction) {
      sawSamePurposeDifferentAction = true;
      continue;
    }
    matching.push(record);
  }

  if (matching.length === 0) {
    const mismatchCodes: string[] = ['CONSENT_MISSING'];
    const mismatchReasons: string[] = [
      `No matching consent record found for case "${input.caseId}", subject "${input.subjectId}", purpose "${input.requiredPurpose}".`,
    ];
    if (sawSameCaseAndSubjectDifferentPurpose) {
      mismatchCodes.push('CONSENT_PURPOSE_MISMATCH');
      mismatchReasons.push(
        'Consent exists for a different purpose, which cannot authorize this action.'
      );
    }
    if (sawSameCaseDifferentSubject) {
      mismatchCodes.push('CONSENT_SUBJECT_MISMATCH');
      mismatchReasons.push(
        'Consent exists for a different subject, which cannot authorize this subject.'
      );
    }
    if (sawSamePurposeDifferentAction) {
      mismatchCodes.push('CONSENT_ACTION_MISMATCH');
      mismatchReasons.push(
        'Consent exists for a different permittedAction than requested.'
      );
    }
    if (sawDifferentCase && !sawSameCaseAndSubjectDifferentPurpose && !sawSameCaseDifferentSubject) {
      mismatchCodes.push('CONSENT_CASE_MISMATCH');
      mismatchReasons.push('Consent records belong to a different case.');
    }
    const primaryCode =
      mismatchCodes.find((c) => c !== 'CONSENT_MISSING') ?? 'CONSENT_MISSING';
    return deny(primaryCode, mismatchReasons, [...reasonCodes, ...mismatchCodes]);
  }

  let hasUncertain = false;
  let hasPending = false;
  const withdrawnRecords: ConsentRecord[] = [];
  const refusedRecords: ConsentRecord[] = [];
  const expiredGrants: ConsentRecord[] = [];
  const activeGrants: ConsentRecord[] = [];
  const versionMap = new Map<number, ConsentRecord>();

  for (const record of matching) {
    if (!isNonEmptyId(record.id)) {
      reasonCodes.push('CONSENT_RECORD_INVALID');
      reasons.push('Consent record is missing its identifier.');
    }
    if (!validateActorId(record.recordedByActorId, 'Consent recording actor').valid) {
      reasonCodes.push('INVALID_ACTOR_IDENTIFIER');
      reasons.push(`Consent record "${record.id}" has a missing or malformed recordedByActorId.`);
    }
    if (!isNonEmptyEvidenceRef(record.evidenceRef)) {
      reasonCodes.push('CONSENT_EVIDENCE_MISSING');
      reasons.push(`Consent record "${record.id}" is missing a valid evidenceRef.`);
    }
    if (
      typeof record.version !== 'number' ||
      !Number.isInteger(record.version) ||
      record.version < 1
    ) {
      reasonCodes.push('CONSENT_RECORD_INVALID');
      reasons.push(`Consent record "${record.id}" has an invalid version number.`);
    } else {
      const priorAtVersion = versionMap.get(record.version);
      if (priorAtVersion && priorAtVersion.id !== record.id) {
        reasonCodes.push('CONSENT_CONFLICT');
        reasons.push(
          `Conflicting consent records share version ${record.version} ("${priorAtVersion.id}" vs "${record.id}").`
        );
      } else {
        versionMap.set(record.version, record);
      }
    }

    if (typeof record.status !== 'string' || !CONSENT_LIFECYCLE_STATUSES.has(record.status)) {
      reasonCodes.push('CONSENT_RECORD_INVALID');
      reasons.push(`Consent record "${record.id}" has an unrecognized status.`);
      continue;
    }

    let grantedMs: number | undefined;
    let expiresMs: number | undefined;
    let withdrawnMs: number | undefined;

    if (record.grantedAt !== undefined) {
      if (!isValidIsoTimestamp(record.grantedAt)) {
        reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
        reasons.push(`Consent record "${record.id}" has an invalid grantedAt timestamp.`);
      } else {
        grantedMs = Date.parse(record.grantedAt);
        if (grantedMs > evalMs) {
          reasonCodes.push('CONSENT_FUTURE_TIMESTAMP');
          reasons.push(`Consent record "${record.id}" has a future-dated grantedAt timestamp.`);
        }
      }
    }

    if (record.expiresAt !== undefined) {
      if (!isValidIsoTimestamp(record.expiresAt)) {
        reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
        reasons.push(`Consent record "${record.id}" has an invalid expiresAt timestamp.`);
      } else {
        expiresMs = Date.parse(record.expiresAt);
        if (grantedMs !== undefined && expiresMs <= grantedMs) {
          reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
          reasons.push(`Consent record "${record.id}" expiresAt must be strictly after grantedAt.`);
        }
      }
    }

    if (record.withdrawnAt !== undefined) {
      if (!isValidIsoTimestamp(record.withdrawnAt)) {
        reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
        reasons.push(`Consent record "${record.id}" has an invalid withdrawnAt timestamp.`);
      } else {
        withdrawnMs = Date.parse(record.withdrawnAt);
        if (withdrawnMs > evalMs) {
          reasonCodes.push('CONSENT_FUTURE_TIMESTAMP');
          reasons.push(`Consent record "${record.id}" has a future-dated withdrawnAt timestamp.`);
        }
        if (grantedMs !== undefined && withdrawnMs < grantedMs) {
          reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
          reasons.push(`Consent record "${record.id}" withdrawnAt cannot precede grantedAt.`);
        }
      }
    }

    if (record.status === 'withdrawn' || record.withdrawnAt !== undefined) {
      withdrawnRecords.push(record);
      if (record.withdrawnAt === undefined) {
        reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
        reasons.push(`Withdrawn consent record "${record.id}" is missing withdrawnAt.`);
      }
      continue;
    }

    if (record.status === 'refused') {
      refusedRecords.push(record);
      continue;
    }

    if (record.status === 'uncertain') {
      hasUncertain = true;
      continue;
    }

    if (record.status === 'pending') {
      hasPending = true;
      continue;
    }

    if (record.status === 'granted') {
      if (grantedMs === undefined || expiresMs === undefined) {
        reasonCodes.push('CONSENT_TIMESTAMP_INVALID');
        reasons.push(
          `Granted consent record "${record.id}" requires both valid grantedAt and expiresAt timestamps.`
        );
        continue;
      }
      // Exact expiration boundary (evaluatedAt >= expiresAt) is treated as expired (fail closed).
      if (evalMs >= expiresMs) {
        expiredGrants.push(record);
        continue;
      }
      activeGrants.push(record);
    }
  }

  // Hard precedence: uncertainty always blocks for manual review.
  if (hasUncertain) {
    reasonCodes.push('CONSENT_UNCERTAIN');
    reasons.push(
      `Consent status for purpose "${input.requiredPurpose}" is uncertain; manual review required.`
    );
  }

  // Conflicting status or conflicting expiration across active grants.
  if (activeGrants.length > 0 && hasPending) {
    reasonCodes.push('CONSENT_CONFLICT');
    reasons.push(
      `Conflicting "granted" and "pending" consent records exist for purpose "${input.requiredPurpose}".`
    );
  }
  if (activeGrants.length > 1) {
    const expirations = new Set(activeGrants.map((g) => g.expiresAt));
    if (expirations.size > 1) {
      reasonCodes.push('CONSENT_CONFLICT');
      reasons.push(
        `Multiple active granted consent records have conflicting expiration timestamps for purpose "${input.requiredPurpose}".`
      );
    }
  }

  // Verify explicit versioned supersession for historical withdrawn/refused/expired records.
  // Historical records are preserved and never automatically reactivated.
  const isValidVoluntaryRenewal = (renewal: ConsentRecord, prior: ConsentRecord): boolean => {
    if (renewal.status !== 'granted') return false;
    if (renewal.isVoluntaryRenewal !== true) return false;
    if (renewal.supersedesRecordId !== prior.id) return false;
    if (typeof renewal.version !== 'number' || typeof prior.version !== 'number') return false;
    if (renewal.version <= prior.version) return false;

    const recorderCheck = validateActorId(renewal.recordedByActorId, 'Renewal recorder');
    const reviewerCheck = validateActorId(
      renewal.renewalReviewedByActorId,
      'Renewal reviewer'
    );
    if (!recorderCheck.valid || !reviewerCheck.valid) return false;
    const distinctCheck = checkDistinctActorIds([
      { label: 'Renewal recorder', id: recorderCheck.id },
      { label: 'Renewal reviewer', id: reviewerCheck.id },
    ]);
    if (distinctCheck.codes.length > 0) return false;

    if (!isNonEmptyEvidenceRef(renewal.renewalEvidenceRef)) return false;
    if (!isValidIsoTimestamp(renewal.grantedAt)) return false;
    const renewalGrantedMs = Date.parse(renewal.grantedAt);

    if (prior.status === 'withdrawn' || prior.withdrawnAt !== undefined) {
      if (!isValidIsoTimestamp(prior.withdrawnAt)) return false;
      if (renewalGrantedMs <= Date.parse(prior.withdrawnAt)) return false;
    } else if (prior.grantedAt !== undefined && isValidIsoTimestamp(prior.grantedAt)) {
      if (renewalGrantedMs <= Date.parse(prior.grantedAt)) return false;
    }

    return true;
  };

  // Validate active grant lineage when prior withdrawn, refused, or expired records exist.
  const hasPriorWithdrawn = withdrawnRecords.length > 0;
  const hasPriorRefused = refusedRecords.length > 0;
  const hasPriorExpired = expiredGrants.length > 0;

  let unSupersededWithdrawn = false;
  let unSupersededRefused = false;
  let unSupersededExpired = false;
  let usedVoluntaryRenewal = false;

  if (activeGrants.length === 0) {
    unSupersededWithdrawn = hasPriorWithdrawn;
    unSupersededRefused = hasPriorRefused;
    unSupersededExpired = hasPriorExpired;
  } else if (activeGrants.length === 1) {
    const candidate = activeGrants[0];
    const matchingById = new Map<string, ConsentRecord>();
    for (const rec of matching) {
      if (isNonEmptyId(rec.id)) {
        matchingById.set(rec.id, rec);
      }
    }

    // Walk explicit supersession ancestry from the single active grant so multiple
    // sequential legitimate renewals (e.g., v1 -> v2 -> v3 -> v4 -> v5) verify cleanly
    // while any un-superseded withdrawal, refusal, expiration, cycle, or invalid link fails closed.
    const verifiedAncestors = new Set<string>();
    const visited = new Set<string>([candidate.id]);
    let cursor: ConsentRecord = candidate;
    let chainBroken = false;

    while (cursor.supersedesRecordId !== undefined) {
      const prior = matchingById.get(cursor.supersedesRecordId);
      if (!prior) {
        chainBroken = true;
        reasonCodes.push('CONSENT_RENEWAL_UNVERIFIED');
        reasons.push(
          `Consent record "${cursor.id}" references missing or out-of-scope predecessor "${cursor.supersedesRecordId}".`
        );
        break;
      }
      if (visited.has(prior.id)) {
        chainBroken = true;
        reasonCodes.push('CONSENT_CONFLICT');
        reasons.push(`Circular consent supersession reference detected at "${prior.id}".`);
        break;
      }
      if (
        typeof cursor.version !== 'number' ||
        typeof prior.version !== 'number' ||
        cursor.version <= prior.version
      ) {
        chainBroken = true;
        reasonCodes.push('CONSENT_RENEWAL_UNVERIFIED');
        reasons.push(
          `Consent record "${cursor.id}" version must exceed predecessor "${prior.id}" version.`
        );
        break;
      }
      if (cursor.status === 'granted' && !isValidVoluntaryRenewal(cursor, prior)) {
        chainBroken = true;
        reasonCodes.push('CONSENT_RENEWAL_UNVERIFIED');
        reasons.push(
          `Renewed consent record "${cursor.id}" does not satisfy voluntary renewal review requirements over "${prior.id}".`
        );
        break;
      }
      verifiedAncestors.add(prior.id);
      visited.add(prior.id);
      usedVoluntaryRenewal = true;
      cursor = prior;
    }

    for (const prior of withdrawnRecords) {
      if (chainBroken || !verifiedAncestors.has(prior.id)) {
        unSupersededWithdrawn = true;
      }
    }
    for (const prior of refusedRecords) {
      if (chainBroken || !verifiedAncestors.has(prior.id)) {
        unSupersededRefused = true;
      }
    }
    for (const prior of expiredGrants) {
      if (chainBroken || !verifiedAncestors.has(prior.id)) {
        unSupersededExpired = true;
      }
    }
  } else {
    // Multiple active grants alongside withdrawn/refused/expired history are ambiguous.
    if (hasPriorWithdrawn) unSupersededWithdrawn = true;
    if (hasPriorRefused) unSupersededRefused = true;
    if (hasPriorExpired) unSupersededExpired = true;
    reasonCodes.push('CONSENT_CONFLICT');
    reasons.push(
      'Multiple active consent grants exist; cannot determine authoritative supersession safely.'
    );
  }

  if (unSupersededWithdrawn) {
    reasonCodes.push('CONSENT_WITHDRAWN');
    if (activeGrants.length > 0) {
      reasonCodes.push('CONSENT_RENEWAL_UNVERIFIED');
    }
    reasons.push(
      `Consent for purpose "${input.requiredPurpose}" has been withdrawn without valid, independently reviewed voluntary renewal supersession.`
    );
  }
  if (unSupersededRefused) {
    reasonCodes.push('CONSENT_REFUSED');
    if (activeGrants.length > 0) {
      reasonCodes.push('CONSENT_RENEWAL_UNVERIFIED');
    }
    reasons.push(
      `Consent for purpose "${input.requiredPurpose}" was refused without valid, independently reviewed voluntary renewal supersession.`
    );
  }
  if (unSupersededExpired && activeGrants.length > 0) {
    reasonCodes.push('CONSENT_EXPIRED');
    reasonCodes.push('CONSENT_RENEWAL_UNVERIFIED');
    reasons.push(
      `Expired consent for purpose "${input.requiredPurpose}" cannot be silently reactivated without valid versioned renewal supersession.`
    );
  }

  if (
    unSupersededWithdrawn ||
    unSupersededRefused ||
    (unSupersededExpired && activeGrants.length > 0) ||
    hasUncertain ||
    reasonCodes.length > 0
  ) {
    const primaryCode = unSupersededWithdrawn
      ? 'CONSENT_WITHDRAWN'
      : unSupersededRefused
        ? 'CONSENT_REFUSED'
        : hasUncertain
          ? 'CONSENT_UNCERTAIN'
          : reasonCodes.includes('CONSENT_CONFLICT')
            ? 'CONSENT_CONFLICT'
            : reasonCodes.includes('CONSENT_FUTURE_TIMESTAMP')
              ? 'CONSENT_FUTURE_TIMESTAMP'
              : reasonCodes.includes('CONSENT_RENEWAL_UNVERIFIED')
                ? 'CONSENT_RENEWAL_UNVERIFIED'
                : reasonCodes[0];
    return deny(primaryCode, reasons, reasonCodes);
  }

  if (activeGrants.length === 0) {
    if (hasPriorExpired) {
      return deny('CONSENT_EXPIRED', [
        `Consent for purpose "${input.requiredPurpose}" has expired as of "${input.evaluatedAt}".`,
      ]);
    }
    if (hasPending) {
      return deny('CONSENT_PENDING', [
        `Consent for purpose "${input.requiredPurpose}" is still pending.`,
      ]);
    }
    return deny('CONSENT_MISSING', [
      `No active, non-expired consent grant exists for purpose "${input.requiredPurpose}".`,
    ]);
  }

  return decision(
    true,
    'CONSENT_GRANTED',
    [
      usedVoluntaryRenewal
        ? `Valid renewed purpose-specific consent ("${input.requiredPurpose}") explicitly supersedes prior historical record(s) at "${input.evaluatedAt}".`
        : `Valid purpose-specific consent ("${input.requiredPurpose}") is active at "${input.evaluatedAt}".`,
    ],
    'R-CLF-01',
    usedVoluntaryRenewal ? ['CONSENT_GRANTED', 'CONSENT_RENEWAL_VERIFIED'] : ['CONSENT_GRANTED']
  );
}

export interface SafeguardingEvaluationInput {
  assessments: ReadonlyArray<SafeguardingAssessmentRecord> | undefined;
  caseId: string;
  subjectId: string;
  recordedAge?: number;
  declaredIsMinor?: TriStateBool;
  evaluatedAt: string;
}

/**
 * Pure, deterministic safeguarding and protection assessment evaluator (FL-002G).
 *
 * Enforces:
 * - Case and subject binding.
 * - Explicit valid evaluation timestamp and assessment validity period (evaluatedAt >= validUntil => expired).
 * - Missing, draft, expired, conflicting, uncertain, or review-required assessments block progression.
 * - Cross-checking recordedAge vs isMinor; contradictions trigger manual protection review.
 * - Minors require a documented specialist safeguarding assessment (specialistAssessorId + specialistEvidenceRef);
 *   a boolean bestInterestCleared flag alone never suffices.
 *
 * Note: Evaluates synthetic rule data only — NOT a professionally assessed safeguarding determination.
 */
export function evaluateSafeguardingAssessments(input: SafeguardingEvaluationInput): RuleDecision {
  const deny = (code: string, reasons: string[], reasonCodes: string[] = [code]): RuleDecision =>
    decision(false, code, reasons, 'R-SFG-01', reasonCodes);

  if (!input || typeof input !== 'object') {
    return deny('SAFEGUARDING_BLOCKED', ['Safeguarding evaluation input is missing or malformed.']);
  }

  if (!isValidIsoTimestamp(input.evaluatedAt)) {
    return deny('SAFEGUARDING_EVALUATION_TIME_INVALID', [
      'An explicit valid ISO-8601 evaluatedAt timestamp is required for deterministic safeguarding evaluation.',
    ]);
  }
  const evalMs = Date.parse(input.evaluatedAt);

  if (!isNonEmptyId(input.caseId) || !validateActorId(input.subjectId, 'Subject').valid) {
    return deny('SAFEGUARDING_BINDING_INVALID', [
      'Safeguarding evaluation requires valid caseId and subjectId bindings.',
    ]);
  }

  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  if (input.recordedAge !== undefined) {
    if (
      typeof input.recordedAge !== 'number' ||
      !Number.isFinite(input.recordedAge) ||
      input.recordedAge < 0 ||
      input.recordedAge > 130
    ) {
      reasonCodes.push('AGE_DATA_INVALID');
      reasons.push('Recorded age is invalid.');
    } else if (
      (input.recordedAge < 18 && input.declaredIsMinor === false) ||
      (input.recordedAge >= 18 && input.declaredIsMinor === true)
    ) {
      reasonCodes.push('AGE_MINOR_CONTRADICTION');
      reasons.push(
        `Contradiction between recorded age (${input.recordedAge}) and declared isMinor (${String(input.declaredIsMinor)}); protection review required.`
      );
    }
  }

  if (!Array.isArray(input.assessments) || input.assessments.length === 0) {
    reasonCodes.push('SAFEGUARDING_ASSESSMENT_MISSING');
    reasons.push('No safeguarding assessment records exist; failing closed.');
    const primaryCode = reasonCodes.includes('AGE_MINOR_CONTRADICTION')
      ? 'AGE_MINOR_CONTRADICTION'
      : 'SAFEGUARDING_ASSESSMENT_MISSING';
    return deny(primaryCode, reasons, reasonCodes);
  }

  const matching: SafeguardingAssessmentRecord[] = [];
  let sawDifferentCase = false;
  let sawDifferentSubject = false;

  for (const record of input.assessments) {
    if (!record || typeof record !== 'object') {
      reasonCodes.push('SAFEGUARDING_RECORD_INVALID');
      reasons.push('Malformed safeguarding assessment entry encountered.');
      continue;
    }
    if (record.caseId !== input.caseId) {
      sawDifferentCase = true;
      continue;
    }
    if (record.subjectId !== input.subjectId) {
      sawDifferentSubject = true;
      continue;
    }
    matching.push(record);
  }

  if (matching.length === 0) {
    reasonCodes.push('SAFEGUARDING_ASSESSMENT_MISSING');
    reasons.push(
      `No safeguarding assessment found for case "${input.caseId}" and subject "${input.subjectId}".`
    );
    if (sawDifferentSubject) {
      reasonCodes.push('SAFEGUARDING_SUBJECT_MISMATCH');
      reasons.push('Existing safeguarding assessments belong to a different subject.');
    }
    if (sawDifferentCase && !sawDifferentSubject) {
      reasonCodes.push('SAFEGUARDING_CASE_MISMATCH');
      reasons.push('Existing safeguarding assessments belong to a different case.');
    }
    const primaryCode = reasonCodes.includes('AGE_MINOR_CONTRADICTION')
      ? 'AGE_MINOR_CONTRADICTION'
      : 'SAFEGUARDING_ASSESSMENT_MISSING';
    return deny(primaryCode, reasons, reasonCodes);
  }

  const observedHolds = new Set<string>();
  const observedRisks = new Set<string>();
  const observedMinorFlags = new Set<string>();
  let subjectIsMinor =
    input.declaredIsMinor === true ||
    (typeof input.recordedAge === 'number' &&
      Number.isFinite(input.recordedAge) &&
      input.recordedAge >= 0 &&
      input.recordedAge < 18);
  let hasValidCompletedSpecialist = false;

  for (const record of matching) {
    if (!isNonEmptyId(record.id)) {
      reasonCodes.push('SAFEGUARDING_RECORD_INVALID');
      reasons.push('Safeguarding assessment is missing its identifier.');
    }
    if (!validateActorId(record.assessorId, 'Safeguarding assessor').valid) {
      reasonCodes.push('INVALID_ACTOR_IDENTIFIER');
      reasons.push(`Safeguarding assessment "${record.id}" has a missing or malformed assessorId.`);
    }
    if (!isNonEmptyEvidenceRef(record.evidenceRef)) {
      reasonCodes.push('SAFEGUARDING_EVIDENCE_MISSING');
      reasons.push(`Safeguarding assessment "${record.id}" is missing a valid evidenceRef.`);
    }

    let assessedMs: number | undefined;
    let validUntilMs: number | undefined;

    if (!isValidIsoTimestamp(record.assessedAt)) {
      reasonCodes.push('SAFEGUARDING_TIMESTAMP_INVALID');
      reasons.push(`Safeguarding assessment "${record.id}" has an invalid assessedAt timestamp.`);
    } else {
      assessedMs = Date.parse(record.assessedAt);
      if (assessedMs > evalMs) {
        reasonCodes.push('SAFEGUARDING_FUTURE_TIMESTAMP');
        reasons.push(
          `Safeguarding assessment "${record.id}" has a future-dated assessedAt timestamp.`
        );
      }
    }

    if (!isValidIsoTimestamp(record.validUntil)) {
      reasonCodes.push('SAFEGUARDING_TIMESTAMP_INVALID');
      reasons.push(`Safeguarding assessment "${record.id}" has an invalid validUntil timestamp.`);
    } else {
      validUntilMs = Date.parse(record.validUntil);
      if (assessedMs !== undefined && validUntilMs <= assessedMs) {
        reasonCodes.push('SAFEGUARDING_TIMESTAMP_INVALID');
        reasons.push(
          `Safeguarding assessment "${record.id}" validUntil must be strictly after assessedAt.`
        );
      }
    }

    if (
      typeof record.status !== 'string' ||
      !SAFEGUARDING_ASSESSMENT_STATUSES.has(record.status)
    ) {
      reasonCodes.push('SAFEGUARDING_RECORD_INVALID');
      reasons.push(`Safeguarding assessment "${record.id}" has an unrecognized status.`);
    } else if (record.status === 'conflicting') {
      reasonCodes.push('SAFEGUARDING_CONFLICTING');
      reasons.push(`Safeguarding assessment "${record.id}" is marked conflicting.`);
    } else if (record.status === 'uncertain') {
      reasonCodes.push('SAFEGUARDING_UNCERTAIN');
      reasons.push(`Safeguarding assessment "${record.id}" is marked uncertain.`);
    } else if (record.status === 'draft') {
      reasonCodes.push('SAFEGUARDING_INCOMPLETE');
      reasons.push(`Safeguarding assessment "${record.id}" is still in draft status.`);
    } else if (record.status === 'requires_review') {
      reasonCodes.push('SAFEGUARDING_REVIEW_REQUIRED');
      reasons.push(`Safeguarding assessment "${record.id}" requires manual safeguarding review.`);
    } else if (record.status === 'expired') {
      reasonCodes.push('SAFEGUARDING_ASSESSMENT_EXPIRED');
      reasons.push(`Safeguarding assessment "${record.id}" is marked expired.`);
    }

    if (validUntilMs !== undefined && evalMs >= validUntilMs) {
      reasonCodes.push('SAFEGUARDING_ASSESSMENT_EXPIRED');
      reasons.push(
        `Safeguarding assessment "${record.id}" expired at "${record.validUntil}" (evaluated at "${input.evaluatedAt}").`
      );
    }

    if (record.reviewRequired === true) {
      reasonCodes.push('SAFEGUARDING_REVIEW_REQUIRED');
      reasons.push(`Safeguarding assessment "${record.id}" flags reviewRequired.`);
    }

    if (
      typeof record.protectionHold !== 'string' ||
      !PROTECTION_HOLD_STATUSES.has(record.protectionHold)
    ) {
      reasonCodes.push('PROTECTION_HOLD_MISSING');
      reasons.push(`Safeguarding assessment "${record.id}" has a missing or invalid protectionHold.`);
    } else {
      observedHolds.add(record.protectionHold);
      if (record.protectionHold !== 'none') {
        reasonCodes.push('PROTECTION_HOLD_ACTIVE');
        reasons.push(
          `Safeguarding assessment "${record.id}" reports protectionHold "${record.protectionHold}".`
        );
      }
    }

    if (
      typeof record.riskLevel !== 'string' ||
      !RISK_ASSESSMENT_STATUSES.has(record.riskLevel)
    ) {
      reasonCodes.push('RISK_ASSESSMENT_BLOCK');
      reasons.push(`Safeguarding assessment "${record.id}" has a missing or invalid riskLevel.`);
    } else {
      observedRisks.add(record.riskLevel);
      if (record.riskLevel !== 'low') {
        reasonCodes.push('RISK_ASSESSMENT_BLOCK');
        reasons.push(
          `Safeguarding assessment "${record.id}" riskLevel is "${record.riskLevel}" (must be "low").`
        );
      }
    }

    if (record.recordedAge !== undefined) {
      if (
        typeof record.recordedAge !== 'number' ||
        !Number.isFinite(record.recordedAge) ||
        record.recordedAge < 0 ||
        record.recordedAge > 130
      ) {
        reasonCodes.push('AGE_DATA_INVALID');
        reasons.push(`Safeguarding assessment "${record.id}" has an invalid recordedAge.`);
      } else {
        if (record.recordedAge < 18) subjectIsMinor = true;
        if (
          (record.recordedAge < 18 && record.isMinor === false) ||
          (record.recordedAge >= 18 && record.isMinor === true)
        ) {
          reasonCodes.push('AGE_MINOR_CONTRADICTION');
          reasons.push(
            `Assessment "${record.id}" recordedAge (${record.recordedAge}) contradicts isMinor (${String(record.isMinor)}).`
          );
        }
        if (
          input.recordedAge !== undefined &&
          Number.isFinite(input.recordedAge) &&
          record.recordedAge !== input.recordedAge
        ) {
          reasonCodes.push('AGE_MINOR_CONTRADICTION');
          reasons.push(
            `Assessment "${record.id}" recordedAge (${record.recordedAge}) contradicts case recordedAge (${input.recordedAge}).`
          );
        }
        if (
          (record.recordedAge < 18 && input.declaredIsMinor === false) ||
          (record.recordedAge >= 18 && input.declaredIsMinor === true)
        ) {
          reasonCodes.push('AGE_MINOR_CONTRADICTION');
          reasons.push(
            `Assessment "${record.id}" recordedAge (${record.recordedAge}) contradicts declared isMinor (${String(input.declaredIsMinor)}).`
          );
        }
      }
    }

    if (record.isMinor !== undefined) {
      observedMinorFlags.add(String(record.isMinor));
      if (record.isMinor === true) subjectIsMinor = true;
      if (record.isMinor === 'unknown') {
        reasonCodes.push('MINOR_STATUS_UNKNOWN');
        reasons.push(`Safeguarding assessment "${record.id}" has unknown minor status.`);
      }
      if (
        input.declaredIsMinor !== undefined &&
        input.declaredIsMinor !== 'unknown' &&
        record.isMinor !== 'unknown' &&
        record.isMinor !== input.declaredIsMinor
      ) {
        reasonCodes.push('AGE_MINOR_CONTRADICTION');
        reasons.push(
          `Assessment "${record.id}" isMinor (${String(record.isMinor)}) contradicts declared isMinor (${String(input.declaredIsMinor)}).`
        );
      }
      if (
        typeof input.recordedAge === 'number' &&
        Number.isFinite(input.recordedAge) &&
        ((input.recordedAge < 18 && record.isMinor === false) ||
          (input.recordedAge >= 18 && record.isMinor === true))
      ) {
        reasonCodes.push('AGE_MINOR_CONTRADICTION');
        reasons.push(
          `Assessment "${record.id}" isMinor (${String(record.isMinor)}) contradicts case recordedAge (${input.recordedAge}).`
        );
      }
    }

    const recordIsFresh =
      record.status === 'completed' &&
      assessedMs !== undefined &&
      assessedMs <= evalMs &&
      validUntilMs !== undefined &&
      evalMs < validUntilMs;

    if (
      recordIsFresh &&
      record.isSpecialistAssessment === true &&
      validateActorId(record.specialistAssessorId, 'Specialist assessor').valid &&
      isNonEmptyEvidenceRef(record.specialistEvidenceRef)
    ) {
      hasValidCompletedSpecialist = true;
    }
  }

  if (observedHolds.size > 1) {
    reasonCodes.push('SAFEGUARDING_CONFLICTING');
    reasons.push('Conflicting protectionHold values across safeguarding assessments.');
  }
  if (observedRisks.size > 1) {
    reasonCodes.push('SAFEGUARDING_CONFLICTING');
    reasons.push('Conflicting riskLevel values across safeguarding assessments.');
  }
  if (observedMinorFlags.size > 1) {
    reasonCodes.push('AGE_MINOR_CONTRADICTION');
    reasons.push('Conflicting isMinor flags across safeguarding assessments.');
  }

  if (
    input.declaredIsMinor === undefined &&
    input.recordedAge === undefined &&
    observedMinorFlags.size === 0
  ) {
    reasonCodes.push('MINOR_STATUS_UNKNOWN');
    reasons.push('Minor status is missing from both input and safeguarding assessments.');
  }

  if (subjectIsMinor && !hasValidCompletedSpecialist) {
    reasonCodes.push('SPECIALIST_SAFEGUARDING_REQUIRED');
    reasons.push(
      'Minor subject requires a current, completed specialist safeguarding assessment with specialistAssessorId and specialistEvidenceRef.'
    );
  }

  if (reasonCodes.length > 0) {
    const primaryCode = reasonCodes.includes('PROTECTION_HOLD_ACTIVE')
      ? 'PROTECTION_HOLD_ACTIVE'
      : reasonCodes.includes('AGE_MINOR_CONTRADICTION')
        ? 'AGE_MINOR_CONTRADICTION'
        : reasonCodes.includes('SAFEGUARDING_CONFLICTING')
          ? 'SAFEGUARDING_CONFLICTING'
          : reasonCodes.includes('SPECIALIST_SAFEGUARDING_REQUIRED')
            ? 'SPECIALIST_SAFEGUARDING_REQUIRED'
            : reasonCodes.includes('SAFEGUARDING_ASSESSMENT_EXPIRED')
              ? 'SAFEGUARDING_ASSESSMENT_EXPIRED'
              : reasonCodes[0];
    return deny(primaryCode, reasons, reasonCodes);
  }

  return decision(
    true,
    'SAFEGUARDING_CLEAR',
    [`Safeguarding assessment checks passed as of "${input.evaluatedAt}".`],
    'R-SFG-01',
    ['SAFEGUARDING_CLEAR']
  );
}

export interface MultiParticipantSafetyInput {
  caseId: string;
  participants: ReadonlyArray<CaseParticipantRecord> | undefined;
  consentRecords: ReadonlyArray<ConsentRecord> | undefined;
  safeguardingAssessments: ReadonlyArray<SafeguardingAssessmentRecord> | undefined;
  requiredPurpose: ConsentPurpose;
  requiredRoles?: ReadonlyArray<ParticipantRole>;
  requiredAction?: string;
  evaluatedAt: string;
}

/**
 * Evaluates independent, current, purpose-specific consent and safeguarding assessments
 * across ALL relevant participants registered on a case (FL-002J.4 / M-6).
 *
 * Guarantees:
 * - Fails closed when participants are missing, empty, malformed, duplicated, or cross-case.
 * - Prevents one participant from granting consent on behalf of another.
 * - Blocks if ANY required participant has missing, pending, expired, withdrawn, refused,
 *   uncertain, or conflicting consent, or missing/incomplete/expired/conflicting safeguarding.
 * - Enforces specialist safeguarding assessments for ANY minor participant.
 * - Never leaks participant labelPlaceholder values in decision reasons.
 */
export function evaluateMultiParticipantConsentAndSafeguarding(
  input: MultiParticipantSafetyInput
): RuleDecision {
  const deny = (code: string, reasons: string[], reasonCodes: string[] = [code]): RuleDecision =>
    decision(false, code, reasons, 'R-MPC-01', reasonCodes);

  if (!input || typeof input !== 'object') {
    return deny('MULTI_PARTICIPANT_INPUT_INVALID', [
      'Multi-participant safety input is missing or malformed.',
    ]);
  }
  if (!isNonEmptyId(input.caseId)) {
    return deny('MULTI_PARTICIPANT_BINDING_INVALID', [
      'Multi-participant evaluation requires a valid caseId.',
    ]);
  }
  if (!isValidIsoTimestamp(input.evaluatedAt)) {
    return deny('EVALUATION_TIME_INVALID', [
      'An explicit valid ISO-8601 evaluatedAt timestamp is required.',
    ]);
  }
  if (!CONSENT_PURPOSES.has(input.requiredPurpose)) {
    return deny('CONSENT_PURPOSE_INVALID', [
      'Requested consent purpose is missing or unrecognized.',
    ]);
  }
  if (!Array.isArray(input.participants) || input.participants.length === 0) {
    return deny(
      'PARTICIPANTS_NOT_REGISTERED',
      [
        'No explicit case participant records are registered; multi-participant authorization fails closed without fabricating participant identities or consent.',
      ],
      ['PARTICIPANTS_NOT_REGISTERED', 'REASSESSMENT_REQUIRED']
    );
  }

  const reasonCodes: string[] = [];
  const reasons: string[] = [];
  const seenIds = new Set<string>();
  const seenSubjects = new Set<string>();
  const validParticipants: CaseParticipantRecord[] = [];

  for (const participant of input.participants) {
    if (!participant || typeof participant !== 'object') {
      reasonCodes.push('PARTICIPANT_RECORD_INVALID');
      reasons.push('Malformed participant record encountered.');
      continue;
    }
    if (
      !isNonEmptyId(participant.id) ||
      !validateActorId(participant.subjectId, 'Participant subject').valid ||
      !PARTICIPANT_ROLES.has(participant.role)
    ) {
      reasonCodes.push('PARTICIPANT_RECORD_INVALID');
      reasons.push('Participant record has missing or malformed id, subjectId, or role.');
      continue;
    }
    if (participant.caseId !== input.caseId) {
      reasonCodes.push('PARTICIPANT_CASE_MISMATCH');
      reasons.push(`Participant "${participant.id}" does not belong to case "${input.caseId}".`);
      continue;
    }
    if (seenIds.has(participant.id) || seenSubjects.has(participant.subjectId)) {
      reasonCodes.push('PARTICIPANT_DUPLICATE');
      reasons.push(
        `Duplicate participant registration detected for participant "${participant.id}".`
      );
      continue;
    }
    seenIds.add(participant.id);
    seenSubjects.add(participant.subjectId);
    validParticipants.push(participant);
  }

  const requiredParticipants =
    input.requiredRoles && input.requiredRoles.length > 0
      ? validParticipants.filter((p) => input.requiredRoles!.includes(p.role))
      : validParticipants;

  if (
    requiredParticipants.length === 0 ||
    !validParticipants.some((p) => p.role === 'missing_person')
  ) {
    return deny(
      'PARTICIPANTS_NOT_REGISTERED',
      [
        'Required registered case participants (including a missing_person participant) are missing; multi-participant authorization fails closed.',
        ...reasons,
      ],
      ['PARTICIPANTS_NOT_REGISTERED', 'REASSESSMENT_REQUIRED', ...reasonCodes]
    );
  }

  const allConsents = Array.isArray(input.consentRecords) ? input.consentRecords : [];
  const allSafeguarding = Array.isArray(input.safeguardingAssessments)
    ? input.safeguardingAssessments
    : [];

  // Detect cross-participant consent misuse or unregistered subject consent records on this case.
  for (const consent of allConsents) {
    if (!consent || typeof consent !== 'object' || consent.caseId !== input.caseId) {
      continue;
    }
    if (
      consent.consentingParticipantId !== undefined &&
      consent.consentingParticipantId !== consent.subjectId
    ) {
      reasonCodes.push('CROSS_PARTICIPANT_CONSENT_DENIED');
      reasons.push(
        `Consent record "${consent.id}" attempts cross-participant authorization on behalf of another participant.`
      );
    }
    if (!seenSubjects.has(consent.subjectId)) {
      reasonCodes.push('UNREGISTERED_PARTICIPANT_CONSENT');
      reasons.push(
        `Consent record "${consent.id}" references a subjectId not registered on case "${input.caseId}".`
      );
    }
    if (
      consent.purpose === input.requiredPurpose &&
      typeof consent.recordedByActorId === 'string' &&
      seenSubjects.has(consent.recordedByActorId) &&
      consent.recordedByActorId !== consent.subjectId
    ) {
      reasonCodes.push('CROSS_PARTICIPANT_CONSENT_DENIED');
      reasons.push(
        `Consent record "${consent.id}" cannot be recorded by a different participant on behalf of the subject.`
      );
    }
  }

  for (const participant of requiredParticipants) {
    const participantConsents = allConsents.filter(
      (c) => c && typeof c === 'object' && c.caseId === input.caseId && c.subjectId === participant.subjectId
    );
    const consentDecision = evaluateConsentRecords({
      consentRecords: participantConsents,
      caseId: input.caseId,
      subjectId: participant.subjectId,
      requiredPurpose: input.requiredPurpose,
      requiredAction: input.requiredAction,
      evaluatedAt: input.evaluatedAt,
    });
    if (!consentDecision.allowed) {
      reasonCodes.push('PARTICIPANT_CONSENT_REQUIRED', ...consentDecision.reasonCodes);
      reasons.push(
        ...consentDecision.reasons.map(
          (r) => `Participant role "${participant.role}" (${participant.id}): ${r}`
        )
      );
    }

    const participantSafeguarding = allSafeguarding.filter(
      (s) => s && typeof s === 'object' && s.caseId === input.caseId && s.subjectId === participant.subjectId
    );
    const safeguardingDecision = evaluateSafeguardingAssessments({
      assessments: participantSafeguarding,
      caseId: input.caseId,
      subjectId: participant.subjectId,
      recordedAge: participant.recordedAge,
      declaredIsMinor: participant.isMinor,
      evaluatedAt: input.evaluatedAt,
    });
    if (!safeguardingDecision.allowed) {
      reasonCodes.push('PARTICIPANT_SAFEGUARDING_REQUIRED', ...safeguardingDecision.reasonCodes);
      reasons.push(
        ...safeguardingDecision.reasons.map(
          (r) => `Participant role "${participant.role}" (${participant.id}): ${r}`
        )
      );
    }
  }

  if (reasonCodes.length > 0) {
    const primaryCode = reasonCodes.includes('CROSS_PARTICIPANT_CONSENT_DENIED')
      ? 'CROSS_PARTICIPANT_CONSENT_DENIED'
      : reasonCodes.includes('PROTECTION_HOLD_ACTIVE')
        ? 'PROTECTION_HOLD_ACTIVE'
        : reasonCodes.includes('SPECIALIST_SAFEGUARDING_REQUIRED')
          ? 'SPECIALIST_SAFEGUARDING_REQUIRED'
          : reasonCodes.includes('PARTICIPANT_CONSENT_REQUIRED')
            ? 'PARTICIPANT_CONSENT_REQUIRED'
            : reasonCodes.includes('PARTICIPANT_SAFEGUARDING_REQUIRED')
              ? 'PARTICIPANT_SAFEGUARDING_REQUIRED'
              : reasonCodes[0];
    return deny(primaryCode, reasons, reasonCodes);
  }

  return decision(
    true,
    'MULTI_PARTICIPANT_CLEAR',
    [
      `All ${requiredParticipants.length} required participant(s) independently satisfied consent ("${input.requiredPurpose}") and safeguarding checks.`,
    ],
    'R-MPC-01',
    ['MULTI_PARTICIPANT_CLEAR']
  );
}

export interface PreliminaryTracingReviewInput {
  actorRole: UserRole;
  actorId: string;
  caseRecord: CaseRecord | undefined;
  participants?: ReadonlyArray<CaseParticipantRecord>;
  consentRecords?: ReadonlyArray<ConsentRecord>;
  safeguardingAssessments?: ReadonlyArray<SafeguardingAssessmentRecord>;
  evaluatedAt: string;
}

export interface PreliminaryTracingReviewDecision {
  allowed: boolean;
  decision: RuleDecision;
  permitsIdentityVerification: false;
  permitsContactFacilitation: false;
  permitsSensitiveDisclosure: false;
}

/**
 * Evaluates safe preliminary tracing review (FL-002J.4 / M-6).
 * Requires an assigned caseworker/admin, valid 'tracing' consent, and no active protection
 * hold blocking preliminary work.
 *
 * IMPORTANT: Preliminary tracing review NEVER authorizes identity verification,
 * contact facilitation, or sensitive information disclosure.
 */
export function evaluatePreliminaryTracingReview(
  input: PreliminaryTracingReviewInput
): PreliminaryTracingReviewDecision {
  const deny = (code: string, reasons: string[], reasonCodes: string[] = [code]): PreliminaryTracingReviewDecision => ({
    allowed: false,
    decision: decision(false, code, reasons, 'R-TRC-01', reasonCodes),
    permitsIdentityVerification: false,
    permitsContactFacilitation: false,
    permitsSensitiveDisclosure: false,
  });

  if (!input || typeof input !== 'object' || !input.caseRecord) {
    return deny('MISSING_AUTHORITATIVE_RECORD', ['Authoritative caseRecord is required for tracing review.']);
  }
  if (!isValidIsoTimestamp(input.evaluatedAt)) {
    return deny('EVALUATION_TIME_INVALID', ['Valid ISO-8601 evaluatedAt timestamp is required.']);
  }
  if (typeof input.actorRole !== 'string' || !VERIFIER_ROLES.has(input.actorRole)) {
    return deny('ROLE_NOT_AUTHORIZED', ['Only assigned caseworkers or administrators may perform preliminary tracing review.']);
  }
  const actorCheck = validateActorId(input.actorId, 'Reviewing actor');
  if (!actorCheck.valid || !isActorInList(input.actorId, input.caseRecord.assignedReviewerIds)) {
    return deny('CASE_SCOPE_DENIED', ['Caller must be explicitly assigned to the case for preliminary tracing review.']);
  }

  const participants = Array.isArray(input.participants) ? input.participants : [];
  const primaryParticipant = participants.find(
    (p) => p && p.caseId === input.caseRecord!.id && p.role === 'missing_person'
  );
  const subjectId = primaryParticipant?.subjectId ?? input.caseRecord.subjectId ?? '';
  if (!validateActorId(subjectId, 'Tracing subject').valid) {
    return deny('TRACING_SUBJECT_MISSING', [
      'A registered missing_person participant or case subjectId is required for tracing consent verification.',
    ]);
  }

  const allConsents = Array.isArray(input.consentRecords)
    ? input.consentRecords
    : (input.caseRecord.governance?.consentRecords ?? []);
  const consentDecision = evaluateConsentRecords({
    consentRecords: allConsents.filter((c) => c && c.caseId === input.caseRecord!.id && c.subjectId === subjectId),
    caseId: input.caseRecord.id,
    subjectId,
    requiredPurpose: 'tracing',
    evaluatedAt: input.evaluatedAt,
  });
  if (!consentDecision.allowed) {
    return deny('TRACING_CONSENT_REQUIRED', consentDecision.reasons, [
      'TRACING_CONSENT_REQUIRED',
      ...consentDecision.reasonCodes,
    ]);
  }

  const allSafeguarding = Array.isArray(input.safeguardingAssessments)
    ? input.safeguardingAssessments
    : (input.caseRecord.governance?.safeguardingAssessments ?? []);
  const subjectHolds = allSafeguarding.filter(
    (s) => s && s.caseId === input.caseRecord!.id && s.subjectId === subjectId
  );
  if (
    input.caseRecord.governance?.protectionHold === 'active' ||
    subjectHolds.some((s) => s.protectionHold === 'active')
  ) {
    return deny('PROTECTION_HOLD_ACTIVE', [
      'Active protection hold blocks preliminary tracing review until cleared.',
    ]);
  }

  return {
    allowed: true,
    decision: decision(
      true,
      'PRELIMINARY_TRACING_ALLOWED',
      [
        'Preliminary tracing review permitted under valid tracing consent. This does NOT authorize identity verification, contact facilitation, or sensitive disclosure.',
      ],
      'R-TRC-01',
      ['PRELIMINARY_TRACING_ALLOWED']
    ),
    permitsIdentityVerification: false,
    permitsContactFacilitation: false,
    permitsSensitiveDisclosure: false,
  };
}

/**
 * Legacy coarse consentStatus evaluator (FL-002G.1).
 * NEVER independently authorizes sensitive actions; incomplete legacy records are
 * classified as requiring reassessment with purpose-specific ConsentRecord evidence.
 */
export function evaluateConsent(governance: SafetyGovernanceState | undefined): RuleDecision {
  if (!governance || governance.consentStatus === undefined) {
    return decision(
      false,
      'CONSENT_MISSING',
      [
        'Informed consent status is missing. Purpose-specific ConsentRecord evidence is required.',
      ],
      'R-CON-01',
      ['CONSENT_MISSING', 'REASSESSMENT_REQUIRED']
    );
  }

  if (governance.consentStatus !== 'granted') {
    return decision(
      false,
      'CONSENT_NOT_GRANTED',
      [
        `Legacy informed consent status is "${governance.consentStatus}". Sensitive actions are blocked and reassessment is required.`,
      ],
      'R-CON-01',
      ['CONSENT_NOT_GRANTED', 'REASSESSMENT_REQUIRED']
    );
  }

  return decision(
    false,
    'CONSENT_REASSESSMENT_REQUIRED',
    [
      'Legacy consentStatus="granted" cannot independently authorize sensitive actions. Purpose-specific ConsentRecord evaluation (evaluateConsentRecords) is mandatory.',
    ],
    'R-CON-01',
    ['CONSENT_REASSESSMENT_REQUIRED', 'REASSESSMENT_REQUIRED']
  );
}

export interface ProtectionHoldOptions {
  caseId?: string;
  subjectId?: string;
  recordedAge?: number;
  evaluatedAt?: string;
  assessments?: ReadonlyArray<SafeguardingAssessmentRecord>;
}

/**
 * Protection hold & safeguarding gate (FL-002G.1).
 * MANDATORY: Both adults and minors require valid SafeguardingAssessmentRecord evidence.
 * Legacy protectionHold, riskAssessment, and bestInterestCleared flags never independently
 * authorize sensitive actions.
 */
export function evaluateProtectionHold(
  governance: SafetyGovernanceState | undefined,
  options?: ProtectionHoldOptions
): RuleDecision {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  if (!governance || governance.protectionHold === undefined) {
    reasonCodes.push('PROTECTION_HOLD_MISSING');
    reasons.push('Protection hold status is missing; failing closed.');
  } else if (governance.protectionHold !== 'none') {
    reasonCodes.push('PROTECTION_HOLD_ACTIVE');
    reasons.push(
      `Protection hold status is "${governance.protectionHold}". Action is blocked until cleared.`
    );
  }

  if (options?.recordedAge !== undefined) {
    if (
      typeof options.recordedAge !== 'number' ||
      !Number.isFinite(options.recordedAge) ||
      options.recordedAge < 0 ||
      options.recordedAge > 130
    ) {
      reasonCodes.push('AGE_DATA_INVALID');
      reasons.push('Recorded age is invalid.');
    } else if (
      governance &&
      ((options.recordedAge < 18 && governance.isMinor === false) ||
        (options.recordedAge >= 18 && governance.isMinor === true))
    ) {
      reasonCodes.push('AGE_MINOR_CONTRADICTION');
      reasons.push(
        `Contradiction between recorded age (${options.recordedAge}) and isMinor (${String(governance.isMinor)}); protection review required.`
      );
    }
  }

  const effectiveAssessments = options?.assessments ?? governance?.safeguardingAssessments;
  const impliesMinor =
    governance?.isMinor === true ||
    (typeof options?.recordedAge === 'number' &&
      Number.isFinite(options.recordedAge) &&
      options.recordedAge >= 0 &&
      options.recordedAge < 18);

  if (!governance || governance.isMinor === undefined || governance.isMinor === 'unknown') {
    reasonCodes.push('MINOR_STATUS_UNKNOWN');
    reasons.push('Minor status is missing or unknown; failing closed.');
  }

  if (!Array.isArray(effectiveAssessments) || effectiveAssessments.length === 0) {
    reasonCodes.push('SAFEGUARDING_ASSESSMENT_MISSING', 'REASSESSMENT_REQUIRED');
    reasons.push(
      'SafeguardingAssessmentRecord evidence is mandatory for both adults and minors; missing, null, empty, or legacy-only records require reassessment.'
    );
    if (impliesMinor) {
      reasonCodes.push('SPECIALIST_SAFEGUARDING_REQUIRED');
      reasons.push(
        'Minor subject requires a documented specialist safeguarding assessment record; boolean bestInterestCleared alone is insufficient.'
      );
    }
  } else {
    const assessmentDecision = evaluateSafeguardingAssessments({
      assessments: effectiveAssessments,
      caseId: options?.caseId ?? '',
      subjectId: options?.subjectId ?? '',
      recordedAge: options?.recordedAge,
      declaredIsMinor: governance?.isMinor,
      evaluatedAt: options?.evaluatedAt ?? '',
    });
    if (!assessmentDecision.allowed) {
      reasonCodes.push(...assessmentDecision.reasonCodes);
      reasons.push(...assessmentDecision.reasons);
    }
  }

  if (reasons.length > 0) {
    return decision(false, 'PROTECTION_HOLD_BLOCK', reasons, 'R-HLD-01', reasonCodes);
  }

  return decision(
    true,
    'PROTECTION_CLEAR',
    ['SafeguardingAssessmentRecord checks passed with no active protection hold.'],
    'R-HLD-01',
    ['PROTECTION_CLEAR']
  );
}

interface SafetyPrecedenceOptions {
  requiredPurpose?: ConsentPurpose;
  requiredAction?: string;
  caseId?: string;
  subjectId?: string;
  recordedAge?: number;
  evaluatedAt?: string;
}

/**
 * Shared safety precedence gate (FL-002G.1).
 * MANDATORY: Requires valid purpose-specific ConsentRecord[] AND valid SafeguardingAssessmentRecord[]
 * for ALL subjects (adults and minors). Legacy consentStatus/protectionHold/riskAssessment flags
 * can only BLOCK (defense-in-depth), NEVER independently authorize sensitive actions.
 */
function evaluateSafetyPrecedence(
  governance: SafetyGovernanceState | undefined,
  label: string,
  options?: SafetyPrecedenceOptions
): { allowed: boolean; reasonCodes: string[]; reasons: string[] } {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  // Legacy consentStatus can only block; it never authorizes without ConsentRecord[].
  if (!governance || governance.consentStatus === undefined) {
    reasonCodes.push('CONSENT_MISSING');
    reasons.push(`${label}: Informed consent status is missing.`);
  } else if (governance.consentStatus !== 'granted') {
    reasonCodes.push('CONSENT_NOT_GRANTED');
    reasons.push(
      `${label}: Informed consent status is "${governance.consentStatus}". Explicit "granted" consent is required.`
    );
  }

  // Mandatory purpose-specific ConsentRecord[] evaluation (fails closed on undefined/null/empty/malformed).
  const lifecycleDecision = evaluateConsentRecords({
    consentRecords: governance?.consentRecords,
    caseId: options?.caseId ?? '',
    subjectId: options?.subjectId ?? '',
    requiredPurpose: options?.requiredPurpose ?? ('' as ConsentPurpose),
    requiredAction: options?.requiredAction,
    evaluatedAt: options?.evaluatedAt ?? '',
  });
  if (!lifecycleDecision.allowed) {
    if (!Array.isArray(governance?.consentRecords) || governance.consentRecords.length === 0) {
      reasonCodes.push('REASSESSMENT_REQUIRED');
    }
    reasonCodes.push(...lifecycleDecision.reasonCodes);
    reasons.push(...lifecycleDecision.reasons.map((reason) => `${label}: ${reason}`));
  }

  // Mandatory SafeguardingAssessmentRecord[] evaluation (adults & minors; specialist for minors).
  const holdDecision = evaluateProtectionHold(governance, {
    caseId: options?.caseId,
    subjectId: options?.subjectId,
    recordedAge: options?.recordedAge,
    evaluatedAt: options?.evaluatedAt,
    assessments: governance?.safeguardingAssessments,
  });
  if (!holdDecision.allowed) {
    reasonCodes.push(...holdDecision.reasonCodes);
    reasons.push(...holdDecision.reasons.map((reason) => `${label}: ${reason}`));
  }

  // Legacy riskAssessment can only block; low alone never replaces SafeguardingAssessmentRecord[].
  if (!governance || governance.riskAssessment !== 'low') {
    reasonCodes.push('RISK_ASSESSMENT_BLOCK');
    reasons.push(
      `${label}: Risk assessment must be "low" (current: "${governance?.riskAssessment ?? 'missing'}").`
    );
  }

  return {
    allowed: reasons.length === 0,
    reasonCodes,
    reasons,
  };
}

export interface MatchVerificationInput {
  actorRole: UserRole;
  actorId: string;
  matchStatus: MatchRecord['status'];
  checklist: Partial<VerificationChecklist> | undefined;
  governance: SafetyGovernanceState | undefined;
  proposedByUserId: string | undefined;
  expectedCaseId?: string;
  expectedMatchId?: string;
  caseRecord?: CaseRecord;
  matchRecord?: MatchRecord;
  subjectId?: string;
  recordedAge?: number;
  evaluatedAt?: string;
}

/**
 * Milestone 2 (Candidate -> Verified Identity):
 * Evaluates whether a "Pending Verification" match may advance to "Verified".
 * Enforces strict separation of duties across proposer, verifier, and independent reviewer.
 */
export function evaluateMatchVerification(input: MatchVerificationInput): RuleDecision {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  if (!input || typeof input !== 'object') {
    return decision(
      false,
      'MATCH_VERIFICATION_BLOCKED',
      ['Match verification input is missing or malformed.'],
      'R-VER-01',
      ['INVALID_INPUT']
    );
  }

  if (typeof input.actorRole !== 'string' || !SUPPORTED_USER_ROLES.has(input.actorRole)) {
    reasonCodes.push('ROLE_NOT_AUTHORIZED');
    reasons.push('Caller role is missing, malformed, or unrecognized.');
  } else if (!VERIFIER_ROLES.has(input.actorRole)) {
    reasonCodes.push('ROLE_NOT_AUTHORIZED');
    reasons.push(`Role "${input.actorRole}" is not authorized to verify matches.`);
  }

  if (input.caseRecord && input.matchRecord) {
    if (!isNonEmptyId(input.caseRecord.id) || input.matchRecord.caseId !== input.caseRecord.id) {
      reasonCodes.push('CROSS_CASE_MATCH_MISMATCH');
      reasons.push('Match record does not belong to the supplied case record.');
    }
  }

  if (input.expectedCaseId !== undefined) {
    if (
      !isNonEmptyId(input.expectedCaseId) ||
      (input.caseRecord && input.caseRecord.id !== input.expectedCaseId) ||
      (input.matchRecord && input.matchRecord.caseId !== input.expectedCaseId)
    ) {
      reasonCodes.push('CROSS_CASE_MATCH_MISMATCH');
      reasons.push('Evidence does not match expectedCaseId binding.');
    }
  }

  if (input.expectedMatchId !== undefined) {
    if (
      !isNonEmptyId(input.expectedMatchId) ||
      (input.matchRecord && input.matchRecord.id !== input.expectedMatchId)
    ) {
      reasonCodes.push('CROSS_MATCH_EVIDENCE_MISMATCH');
      reasons.push('Evidence does not match expectedMatchId binding.');
    }
  }

  const effectiveMatchStatus = input.matchRecord ? input.matchRecord.status : input.matchStatus;
  if (effectiveMatchStatus !== 'Pending Verification') {
    reasonCodes.push('INVALID_MATCH_STATUS');
    reasons.push(
      `Match status is "${effectiveMatchStatus}". Only "Pending Verification" records can be verified.`
    );
  }

  const effectiveChecklist = input.matchRecord ? input.matchRecord.checklist : input.checklist;
  const checklistEval = evaluateVerificationChecklist(effectiveChecklist);
  if (!checklistEval.complete) {
    reasonCodes.push('CHECKLIST_INCOMPLETE');
    reasons.push(
      `Four-point checklist is incomplete (missing: ${checklistEval.missingItems.join(', ')}).`
    );
  }

  const effectiveGovernance = input.matchRecord ? input.matchRecord.governance : input.governance;
  const effectiveCaseId = input.matchRecord?.caseId ?? input.caseRecord?.id ?? input.expectedCaseId;
  const effectiveMatchSubjectId =
    input.subjectId ?? input.matchRecord?.subjectId ?? input.caseRecord?.subjectId;
  const matchSafety = evaluateSafetyPrecedence(effectiveGovernance, 'Match safety', {
    requiredPurpose: 'identity_verification',
    caseId: effectiveCaseId,
    subjectId: effectiveMatchSubjectId,
    recordedAge: input.recordedAge ?? input.caseRecord?.age,
    evaluatedAt: input.evaluatedAt,
  });
  if (!matchSafety.allowed) {
    reasonCodes.push(...matchSafety.reasonCodes);
    reasons.push(...matchSafety.reasons);
  }

  if (input.caseRecord) {
    const caseSafety = evaluateSafetyPrecedence(input.caseRecord.governance, 'Case safety', {
      requiredPurpose: 'identity_verification',
      caseId: input.caseRecord.id,
      subjectId: input.caseRecord.subjectId ?? input.subjectId,
      recordedAge: input.caseRecord.age,
      evaluatedAt: input.evaluatedAt,
    });
    if (!caseSafety.allowed) {
      reasonCodes.push(...caseSafety.reasonCodes);
      reasons.push(...caseSafety.reasons);
    }
  }

  if (!effectiveGovernance || effectiveGovernance.independentReviewerApproved !== 'approved') {
    reasonCodes.push('INDEPENDENT_REVIEW_REQUIRED');
    reasons.push(
      `Independent second reviewer approval is required (current: "${effectiveGovernance?.independentReviewerApproved ?? 'missing'}").`
    );
  }

  const effectiveProposerId = input.matchRecord
    ? input.matchRecord.proposedByUserId
    : input.proposedByUserId;

  const proposerCheck = validateActorId(effectiveProposerId, 'Match proposer');
  const verifierCheck = validateActorId(input.actorId, 'Verifying actor');
  const reviewerCheck = validateActorId(
    effectiveGovernance?.independentReviewerId,
    'Independent reviewer'
  );

  const actorEntries: Array<{ label: string; id: string }> = [];
  if (!proposerCheck.valid) {
    reasonCodes.push(proposerCheck.code);
    reasons.push(proposerCheck.reason);
  } else {
    actorEntries.push({ label: 'Match proposer', id: proposerCheck.id });
  }

  if (!verifierCheck.valid) {
    reasonCodes.push(verifierCheck.code);
    reasons.push(verifierCheck.reason);
  } else {
    actorEntries.push({ label: 'Verifying actor', id: verifierCheck.id });
  }

  if (!reviewerCheck.valid) {
    reasonCodes.push(reviewerCheck.code);
    reasons.push(reviewerCheck.reason);
  } else {
    actorEntries.push({ label: 'Independent reviewer', id: reviewerCheck.id });
  }

  const distinctCheck = checkDistinctActorIds(actorEntries);
  reasonCodes.push(...distinctCheck.codes);
  reasons.push(...distinctCheck.reasons);

  if (reasons.length > 0) {
    return decision(false, 'MATCH_VERIFICATION_BLOCKED', reasons, 'R-VER-01', reasonCodes);
  }

  return decision(
    true,
    'MATCH_VERIFICATION_ALLOWED',
    [
      'All deterministic verification, consent, protection, risk, and distinct-actor review requirements are satisfied.',
    ],
    'R-VER-01',
    ['MATCH_VERIFICATION_ALLOWED']
  );
}

/**
 * Evaluates authoritative evidence for an ALREADY "Verified" match milestone.
 * Never requires reverting a verified match back to "Pending Verification".
 */
export function evaluateVerifiedIdentityEvidence(
  matchRecord: MatchRecord | undefined,
  caseRecord: CaseRecord | undefined,
  expectedCaseId?: string,
  expectedMatchId?: string,
  options?: { evaluatedAt?: string; subjectId?: string }
): RuleDecision {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  if (!matchRecord || typeof matchRecord !== 'object') {
    return decision(
      false,
      'VERIFIED_IDENTITY_MISSING',
      ['Authoritative match record is required to evaluate verified identity.'],
      'R-IDV-01',
      ['MISSING_AUTHORITATIVE_EVIDENCE']
    );
  }

  if (caseRecord && (!isNonEmptyId(caseRecord.id) || matchRecord.caseId !== caseRecord.id)) {
    reasonCodes.push('CROSS_CASE_MATCH_MISMATCH');
    reasons.push('Match record caseId does not match the authoritative case record.');
  }

  if (
    expectedCaseId !== undefined &&
    (!isNonEmptyId(expectedCaseId) ||
      matchRecord.caseId !== expectedCaseId ||
      (caseRecord && caseRecord.id !== expectedCaseId))
  ) {
    reasonCodes.push('CROSS_CASE_MATCH_MISMATCH');
    reasons.push('Evidence does not match expectedCaseId binding.');
  }

  if (
    expectedMatchId !== undefined &&
    (!isNonEmptyId(expectedMatchId) || matchRecord.id !== expectedMatchId)
  ) {
    reasonCodes.push('CROSS_MATCH_EVIDENCE_MISMATCH');
    reasons.push('Evidence does not match expectedMatchId binding.');
  }

  if (matchRecord.status !== 'Verified') {
    reasonCodes.push('MATCH_NOT_VERIFIED');
    reasons.push(
      `Match status is "${matchRecord.status}". Milestone requires an already "Verified" match.`
    );
  }

  const checklistEval = evaluateVerificationChecklist(matchRecord.checklist);
  if (!checklistEval.complete) {
    reasonCodes.push('CHECKLIST_INCOMPLETE');
    reasons.push(
      `Four-point checklist is incomplete (missing: ${checklistEval.missingItems.join(', ')}).`
    );
  }

  const evalTime = parseOptionalEvaluatedAt(options?.evaluatedAt);
  if (!evalTime.valid) {
    reasonCodes.push(evalTime.code!);
    reasons.push(evalTime.reason!);
  }

  if (matchRecord.proposedAt !== undefined && !isValidIsoTimestamp(matchRecord.proposedAt)) {
    reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
    reasons.push('Match proposedAt timestamp is malformed.');
  } else if (isValidIsoTimestamp(matchRecord.proposedAt)) {
    const proposedMs = Date.parse(matchRecord.proposedAt);
    if (evalTime.ms !== undefined && proposedMs > evalTime.ms) {
      reasonCodes.push('FUTURE_TIMESTAMP_INVALID');
      reasons.push('Match proposedAt timestamp cannot be in the future relative to evaluatedAt.');
    }
    if (
      caseRecord &&
      isValidIsoTimestamp(caseRecord.registeredAt) &&
      proposedMs < Date.parse(caseRecord.registeredAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('Match proposedAt cannot precede case registeredAt.');
    }
  }

  if (!isValidIsoTimestamp(matchRecord.verifiedAt)) {
    reasonCodes.push('VERIFICATION_TIMESTAMP_MISSING');
    reasons.push('Verified match is missing a valid ISO-8601 verifiedAt timestamp.');
  } else {
    const verifiedMs = Date.parse(matchRecord.verifiedAt);
    if (evalTime.ms !== undefined && verifiedMs > evalTime.ms) {
      reasonCodes.push('FUTURE_TIMESTAMP_INVALID');
      reasons.push('Match verifiedAt timestamp cannot be in the future relative to evaluatedAt.');
    }
    if (
      isValidIsoTimestamp(matchRecord.proposedAt) &&
      verifiedMs < Date.parse(matchRecord.proposedAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('Match verifiedAt cannot precede match proposedAt.');
    }
    if (
      caseRecord &&
      isValidIsoTimestamp(caseRecord.registeredAt) &&
      verifiedMs < Date.parse(caseRecord.registeredAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('Match verifiedAt cannot precede case registeredAt.');
    }
  }

  if (
    !matchRecord.governance ||
    matchRecord.governance.independentReviewerApproved !== 'approved'
  ) {
    reasonCodes.push('INDEPENDENT_REVIEW_REQUIRED');
    reasons.push(
      `Independent second reviewer approval is required (current: "${matchRecord.governance?.independentReviewerApproved ?? 'missing'}").`
    );
  }

  const proposerCheck = validateActorId(matchRecord.proposedByUserId, 'Match proposer');
  const verifierCheck = validateActorId(matchRecord.verifiedByUserId, 'Match verifier');
  const reviewerCheck = validateActorId(
    matchRecord.governance?.independentReviewerId,
    'Independent reviewer'
  );

  const actorEntries: Array<{ label: string; id: string }> = [];
  if (!proposerCheck.valid) {
    reasonCodes.push(proposerCheck.code);
    reasons.push(proposerCheck.reason);
  } else {
    actorEntries.push({ label: 'Match proposer', id: proposerCheck.id });
  }

  if (!verifierCheck.valid) {
    reasonCodes.push(verifierCheck.code);
    reasons.push(verifierCheck.reason);
  } else {
    actorEntries.push({ label: 'Match verifier', id: verifierCheck.id });
  }

  if (!reviewerCheck.valid) {
    reasonCodes.push(reviewerCheck.code);
    reasons.push(reviewerCheck.reason);
  } else {
    actorEntries.push({ label: 'Independent reviewer', id: reviewerCheck.id });
  }

  const distinctCheck = checkDistinctActorIds(actorEntries);
  reasonCodes.push(...distinctCheck.codes);
  reasons.push(...distinctCheck.reasons);

  const matchSafety = evaluateSafetyPrecedence(matchRecord.governance, 'Match safety', {
    requiredPurpose: 'identity_verification',
    caseId: matchRecord.caseId,
    subjectId: options?.subjectId ?? matchRecord.subjectId ?? caseRecord?.subjectId,
    recordedAge: caseRecord?.age,
    evaluatedAt: options?.evaluatedAt,
  });
  if (!matchSafety.allowed) {
    reasonCodes.push(...matchSafety.reasonCodes);
    reasons.push(...matchSafety.reasons);
  }

  if (caseRecord) {
    const caseSafety = evaluateSafetyPrecedence(caseRecord.governance, 'Case safety', {
      requiredPurpose: 'identity_verification',
      caseId: caseRecord.id,
      subjectId: caseRecord.subjectId ?? options?.subjectId,
      recordedAge: caseRecord.age,
      evaluatedAt: options?.evaluatedAt,
    });
    if (!caseSafety.allowed) {
      reasonCodes.push(...caseSafety.reasonCodes);
      reasons.push(...caseSafety.reasons);
    }
  }

  if (reasons.length > 0) {
    return decision(false, 'VERIFIED_IDENTITY_INVALID', reasons, 'R-IDV-01', reasonCodes);
  }

  return decision(
    true,
    'VERIFIED_IDENTITY_CONFIRMED',
    ['Verified identity milestone evidence is complete and safety-cleared.'],
    'R-IDV-01',
    ['VERIFIED_IDENTITY_CONFIRMED']
  );
}

export interface WorkflowMilestoneInput {
  actorRole: UserRole;
  actorId: string;
  caseRecord: CaseRecord | undefined;
  matchRecord: MatchRecord | undefined;
  expectedCaseId?: string;
  expectedMatchId?: string;
  subjectId?: string;
  evaluatedAt?: string;
}

/**
 * Milestone 3 (Contact Facilitation Authorization):
 * Accepts an already "Verified" match without reverting it to "Pending Verification".
 * Requires a separate contact-facilitation approver distinct from proposer, verifier,
 * and independent reviewer. Does NOT authorize reunification.
 */
export function evaluateContactFacilitationAuthorization(
  input: WorkflowMilestoneInput
): RuleDecision {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  if (!input || typeof input !== 'object') {
    return decision(
      false,
      'CONTACT_FACILITATION_AUTH_BLOCKED',
      ['Contact facilitation authorization input is missing or malformed.'],
      'R-CFA-01',
      ['INVALID_INPUT']
    );
  }

  if (typeof input.actorRole !== 'string' || !SUPPORTED_USER_ROLES.has(input.actorRole)) {
    reasonCodes.push('ROLE_NOT_AUTHORIZED');
    reasons.push('Caller role is missing, malformed, or unrecognized.');
  } else if (!VERIFIER_ROLES.has(input.actorRole)) {
    reasonCodes.push('ROLE_NOT_AUTHORIZED');
    reasons.push(`Role "${input.actorRole}" is not authorized for contact facilitation approval.`);
  }

  const actorCheck = validateActorId(input.actorId, 'Requesting actor');
  if (!actorCheck.valid) {
    reasonCodes.push(actorCheck.code);
    reasons.push(actorCheck.reason);
  }

  if (!input.caseRecord || !input.matchRecord) {
    reasonCodes.push('MISSING_AUTHORITATIVE_EVIDENCE');
    reasons.push('Authoritative caseRecord and matchRecord are required.');
    return decision(false, 'CONTACT_FACILITATION_AUTH_BLOCKED', reasons, 'R-CFA-01', reasonCodes);
  }

  const identityDecision = evaluateVerifiedIdentityEvidence(
    input.matchRecord,
    input.caseRecord,
    input.expectedCaseId,
    input.expectedMatchId,
    { evaluatedAt: input.evaluatedAt, subjectId: input.subjectId }
  );
  if (!identityDecision.allowed) {
    reasonCodes.push(...identityDecision.reasonCodes);
    reasons.push(...identityDecision.reasons);
  }

  const evalTime = parseOptionalEvaluatedAt(input.evaluatedAt);
  if (input.matchRecord.contactFacilitationAuthorizedAt !== undefined) {
    if (!isValidIsoTimestamp(input.matchRecord.contactFacilitationAuthorizedAt)) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('contactFacilitationAuthorizedAt must be a valid ISO-8601 timestamp.');
    } else {
      const authMs = Date.parse(input.matchRecord.contactFacilitationAuthorizedAt);
      if (evalTime.ms !== undefined && authMs > evalTime.ms) {
        reasonCodes.push('FUTURE_TIMESTAMP_INVALID');
        reasons.push(
          'contactFacilitationAuthorizedAt cannot be in the future relative to evaluatedAt.'
        );
      }
      if (
        isValidIsoTimestamp(input.matchRecord.verifiedAt) &&
        authMs < Date.parse(input.matchRecord.verifiedAt)
      ) {
        reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
        reasons.push('contactFacilitationAuthorizedAt cannot precede match verifiedAt.');
      }
      if (
        isValidIsoTimestamp(input.matchRecord.proposedAt) &&
        authMs < Date.parse(input.matchRecord.proposedAt)
      ) {
        reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
        reasons.push('contactFacilitationAuthorizedAt cannot precede match proposedAt.');
      }
    }
  }

  // FL-002G: Identity verification consent alone never authorizes contact facilitation.
  const matchContactSafety = evaluateSafetyPrecedence(
    input.matchRecord.governance,
    'Match contact facilitation safety',
    {
      requiredPurpose: 'contact_facilitation',
      caseId: input.matchRecord.caseId,
      subjectId: input.subjectId ?? input.matchRecord.subjectId ?? input.caseRecord.subjectId,
      recordedAge: input.caseRecord.age,
      evaluatedAt: input.evaluatedAt,
    }
  );
  if (!matchContactSafety.allowed) {
    reasonCodes.push(...matchContactSafety.reasonCodes);
    reasons.push(...matchContactSafety.reasons);
  }

  const caseContactSafety = evaluateSafetyPrecedence(
    input.caseRecord.governance,
    'Case contact facilitation safety',
    {
      requiredPurpose: 'contact_facilitation',
      caseId: input.caseRecord.id,
      subjectId: input.caseRecord.subjectId ?? input.subjectId,
      recordedAge: input.caseRecord.age,
      evaluatedAt: input.evaluatedAt,
    }
  );
  if (!caseContactSafety.allowed) {
    reasonCodes.push(...caseContactSafety.reasonCodes);
    reasons.push(...caseContactSafety.reasons);
  }

  if (
    !input.matchRecord.governance ||
    input.matchRecord.governance.safeContactVerified !== true ||
    input.caseRecord.governance?.safeContactVerified === false ||
    input.caseRecord.governance?.safeContactVerified === 'unknown'
  ) {
    reasonCodes.push('SAFE_CONTACT_NOT_VERIFIED');
    reasons.push('Safe contact verification is missing or not confirmed (safeContactVerified must be true).');
  }

  const approverCheck = validateActorId(
    input.matchRecord.governance?.contactFacilitationAuthorizedBy,
    'Contact facilitation approver'
  );
  if (!approverCheck.valid) {
    reasonCodes.push('CONTACT_APPROVER_MISSING');
    reasons.push(approverCheck.reason);
  } else {
    const priorActors: Array<{ label: string; id: string }> = [
      { label: 'Contact facilitation approver', id: approverCheck.id },
    ];
    const proposer = validateActorId(input.matchRecord.proposedByUserId, 'Match proposer');
    const verifier = validateActorId(input.matchRecord.verifiedByUserId, 'Match verifier');
    const reviewer = validateActorId(
      input.matchRecord.governance?.independentReviewerId,
      'Independent reviewer'
    );
    if (proposer.valid) priorActors.push({ label: 'Match proposer', id: proposer.id });
    if (verifier.valid) priorActors.push({ label: 'Match verifier', id: verifier.id });
    if (reviewer.valid) priorActors.push({ label: 'Independent reviewer', id: reviewer.id });

    const distinctCheck = checkDistinctActorIds(priorActors);
    reasonCodes.push(...distinctCheck.codes);
    reasons.push(...distinctCheck.reasons);
  }

  if (reasons.length > 0) {
    return decision(false, 'CONTACT_FACILITATION_AUTH_BLOCKED', reasons, 'R-CFA-01', reasonCodes);
  }

  return decision(
    true,
    'CONTACT_FACILITATION_AUTHORIZED',
    [
      'Contact facilitation is authorized on the verified match. This authorization does NOT confirm contact or authorize reunification.',
    ],
    'R-CFA-01',
    ['CONTACT_FACILITATION_AUTHORIZED']
  );
}

/**
 * Milestone 4 (Contact Facilitated):
 * Requires authorized contact facilitation plus documented evidence that contact actually occurred.
 */
export function evaluateContactFacilitated(input: WorkflowMilestoneInput): RuleDecision {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  const authDecision = evaluateContactFacilitationAuthorization(input);
  if (!authDecision.allowed) {
    reasonCodes.push(...authDecision.reasonCodes);
    reasons.push(...authDecision.reasons);
  }

  const matchRecord = input?.matchRecord;
  if (!matchRecord) {
    return decision(
      false,
      'CONTACT_FACILITATION_INCOMPLETE',
      reasons.length > 0 ? reasons : ['Authoritative matchRecord is required.'],
      'R-CFD-01',
      reasonCodes.length > 0 ? reasonCodes : ['MISSING_AUTHORITATIVE_EVIDENCE']
    );
  }

  const evalTime = parseOptionalEvaluatedAt(input?.evaluatedAt);

  if (!isValidIsoTimestamp(matchRecord.contactFacilitatedAt)) {
    reasonCodes.push('CONTACT_FACILITATION_TIMESTAMP_MISSING');
    reasons.push('Documented contactFacilitatedAt ISO-8601 timestamp is required.');
  } else {
    const facilitatedMs = Date.parse(matchRecord.contactFacilitatedAt);
    if (evalTime.ms !== undefined && facilitatedMs > evalTime.ms) {
      reasonCodes.push('FUTURE_TIMESTAMP_INVALID');
      reasons.push('contactFacilitatedAt cannot be in the future relative to evaluatedAt.');
    }
    if (
      isValidIsoTimestamp(matchRecord.verifiedAt) &&
      facilitatedMs < Date.parse(matchRecord.verifiedAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('contactFacilitatedAt cannot precede match verifiedAt.');
    }
    if (
      matchRecord.contactFacilitationAuthorizedAt !== undefined &&
      (!isValidIsoTimestamp(matchRecord.contactFacilitationAuthorizedAt) ||
        facilitatedMs < Date.parse(matchRecord.contactFacilitationAuthorizedAt))
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('contactFacilitatedAt cannot precede contactFacilitationAuthorizedAt.');
    }
  }

  const facilitatorCheck = validateActorId(
    matchRecord.contactFacilitatedBy,
    'Contact facilitator'
  );
  if (!facilitatorCheck.valid) {
    reasonCodes.push(facilitatorCheck.code);
    reasons.push(facilitatorCheck.reason);
  }

  if (!isNonEmptyEvidenceRef(matchRecord.contactOutcomeEvidenceRef)) {
    reasonCodes.push('CONTACT_OUTCOME_EVIDENCE_MISSING');
    reasons.push('Documented contactOutcomeEvidenceRef is required to confirm facilitated contact.');
  }

  if (reasons.length > 0) {
    return decision(false, 'CONTACT_FACILITATION_INCOMPLETE', reasons, 'R-CFD-01', reasonCodes);
  }

  return decision(
    true,
    'CONTACT_FACILITATED_CONFIRMED',
    ['Contact facilitation authorization and documented contact outcome evidence are complete.'],
    'R-CFD-01',
    ['CONTACT_FACILITATED_CONFIRMED']
  );
}

/**
 * Milestone 5 (Confirmed Reunification Authorization):
 * Evaluates authoritative caseRecord + matchRecord across all prior milestones:
 * already Verified identity, contact facilitation authorization, documented contact facilitated,
 * documented reunification outcome, safety precedence, and distinct reunification authorizer.
 */
export function evaluateReunificationAuthorization(
  input: WorkflowMilestoneInput
): RuleDecision {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  if (!input || typeof input !== 'object') {
    return decision(
      false,
      'REUNIFICATION_BLOCKED',
      ['Reunification authorization input is missing or malformed.'],
      'R-REU-01',
      ['INVALID_INPUT']
    );
  }

  const contactDecision = evaluateContactFacilitated(input);
  if (!contactDecision.allowed) {
    reasonCodes.push(...contactDecision.reasonCodes);
    reasons.push(...contactDecision.reasons);
  }

  const matchRecord = input.matchRecord;
  if (!matchRecord) {
    return decision(false, 'REUNIFICATION_BLOCKED', reasons, 'R-REU-01', reasonCodes);
  }

  const evalTime = parseOptionalEvaluatedAt(input.evaluatedAt);

  if (!isValidIsoTimestamp(matchRecord.reunificationOutcomeConfirmedAt)) {
    reasonCodes.push('REUNIFICATION_OUTCOME_TIMESTAMP_MISSING');
    reasons.push('Documented reunificationOutcomeConfirmedAt ISO-8601 timestamp is required.');
  } else {
    const reunMs = Date.parse(matchRecord.reunificationOutcomeConfirmedAt);
    if (evalTime.ms !== undefined && reunMs > evalTime.ms) {
      reasonCodes.push('FUTURE_TIMESTAMP_INVALID');
      reasons.push(
        'reunificationOutcomeConfirmedAt cannot be in the future relative to evaluatedAt.'
      );
    }
    if (
      isValidIsoTimestamp(matchRecord.contactFacilitatedAt) &&
      reunMs < Date.parse(matchRecord.contactFacilitatedAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('reunificationOutcomeConfirmedAt cannot precede contactFacilitatedAt.');
    }
    if (
      isValidIsoTimestamp(matchRecord.contactFacilitationAuthorizedAt) &&
      reunMs < Date.parse(matchRecord.contactFacilitationAuthorizedAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('reunificationOutcomeConfirmedAt cannot precede contactFacilitationAuthorizedAt.');
    }
    if (
      isValidIsoTimestamp(matchRecord.verifiedAt) &&
      reunMs < Date.parse(matchRecord.verifiedAt)
    ) {
      reasonCodes.push('EVIDENCE_TIMELINE_INVALID');
      reasons.push('reunificationOutcomeConfirmedAt cannot precede match verifiedAt.');
    }
  }

  if (!isNonEmptyEvidenceRef(matchRecord.reunificationOutcomeEvidenceRef)) {
    reasonCodes.push('REUNIFICATION_OUTCOME_EVIDENCE_MISSING');
    reasons.push(
      'Documented reunificationOutcomeEvidenceRef is required before authorizing "Reunited" status.'
    );
  }

  const authorizerCheck = validateActorId(
    matchRecord.governance?.reunificationAuthorizedBy,
    'Reunification authorizer'
  );
  if (!authorizerCheck.valid) {
    reasonCodes.push('REUNIFICATION_AUTHORIZER_MISSING');
    reasons.push(authorizerCheck.reason);
  } else {
    const priorActors: Array<{ label: string; id: string }> = [
      { label: 'Reunification authorizer', id: authorizerCheck.id },
    ];
    const proposer = validateActorId(matchRecord.proposedByUserId, 'Match proposer');
    const verifier = validateActorId(matchRecord.verifiedByUserId, 'Match verifier');
    const reviewer = validateActorId(
      matchRecord.governance?.independentReviewerId,
      'Independent reviewer'
    );
    if (proposer.valid) priorActors.push({ label: 'Match proposer', id: proposer.id });
    if (verifier.valid) priorActors.push({ label: 'Match verifier', id: verifier.id });
    if (reviewer.valid) priorActors.push({ label: 'Independent reviewer', id: reviewer.id });

    const distinctCheck = checkDistinctActorIds(priorActors);
    reasonCodes.push(...distinctCheck.codes);
    reasons.push(...distinctCheck.reasons);
  }

  if (reasons.length > 0) {
    return decision(false, 'REUNIFICATION_BLOCKED', reasons, 'R-REU-01', reasonCodes);
  }

  return decision(
    true,
    'REUNIFICATION_AUTHORIZED',
    [
      'Verified identity, separate contact-facilitation approval, documented contact outcome, documented reunification outcome, and safety precedence checks are satisfied.',
    ],
    'R-REU-01',
    ['REUNIFICATION_AUTHORIZED']
  );
}

export interface CaseTransitionInput {
  fromStatus: CaseStatus;
  toStatus: CaseStatus;
  actorRole: UserRole;
  actorId?: string;
  governance: SafetyGovernanceState | undefined;
  caseRecord?: CaseRecord;
  matchRecord?: MatchRecord;
  expectedCaseId?: string;
  expectedMatchId?: string;
  subjectId?: string;
  evaluatedAt?: string;
  /** @deprecated Untrusted hint ignored by FL-002F/FL-002G; authoritative caseRecord/matchRecord are evaluated. */
  hasVerifiedMatch?: boolean;
  /** @deprecated Untrusted hint ignored by FL-002F/FL-002G; reunification authorization is re-evaluated internally. */
  reunificationDecision?: RuleDecision;
}

/**
 * Pure deterministic case transition evaluator.
 * NOTE (FL-002J.2): Pure rule decisions are evaluation helpers only and NEVER substitute
 * for authoritative WorkflowService authorization, storage-backed evidence verification,
 * optimistic version checks, or atomic audit logging.
 */
export function evaluateCaseTransition(input: CaseTransitionInput): RuleDecision {
  if (!input || typeof input !== 'object') {
    return decision(
      false,
      'TRANSITION_SAFETY_BLOCK',
      ['Case transition input is missing or malformed.'],
      'R-TRN-01',
      ['INVALID_INPUT']
    );
  }

  if (input.fromStatus === input.toStatus) {
    return decision(
      false,
      'SAME_STATUS',
      [`Case is already in "${input.fromStatus}" status.`],
      'R-TRN-01',
      ['SAME_STATUS']
    );
  }

  if (typeof input.actorRole !== 'string' || !SUPPORTED_USER_ROLES.has(input.actorRole)) {
    return decision(
      false,
      'ROLE_NOT_AUTHORIZED',
      ['Caller role is missing, malformed, or unrecognized; transition denied.'],
      'R-TRN-01',
      ['ROLE_NOT_AUTHORIZED']
    );
  }

  const allowedTargets = ALLOWED_CASE_TRANSITIONS[input.fromStatus] ?? [];
  if (!allowedTargets.includes(input.toStatus)) {
    return decision(
      false,
      'TRANSITION_NOT_ALLOWED',
      [`Transition from "${input.fromStatus}" to "${input.toStatus}" is not permitted.`],
      'R-TRN-01',
      ['TRANSITION_NOT_ALLOWED']
    );
  }

  const permittedRoles = CASE_TRANSITION_RULES[input.fromStatus]?.[input.toStatus];
  if (!permittedRoles || !permittedRoles.has(input.actorRole)) {
    if (input.fromStatus === 'Closed' && input.toStatus === 'Active') {
      return decision(
        false,
        'REOPEN_REQUIRES_ADMIN',
        ['Reopening a "Closed" case to "Active" requires the "admin" role.'],
        'R-TRN-01',
        ['REOPEN_REQUIRES_ADMIN']
      );
    }
    return decision(
      false,
      'ROLE_NOT_AUTHORIZED',
      [
        `Role "${input.actorRole}" is not permitted to transition case status from "${input.fromStatus}" to "${input.toStatus}".`,
      ],
      'R-TRN-01',
      ['ROLE_NOT_AUTHORIZED']
    );
  }

  // FL-002J.2 (M-7): Enforce explicit case assignment whenever an authoritative caseRecord is provided.
  if (input.caseRecord) {
    const actorCheck = validateActorId(input.actorId, 'Transitioning actor');
    if (!actorCheck.valid) {
      return decision(false, 'CASE_SCOPE_DENIED', [actorCheck.reason], 'R-TRN-01', [
        'CASE_SCOPE_DENIED',
        actorCheck.code,
      ]);
    }
    const isAssigned =
      Array.isArray(input.caseRecord.assignedReviewerIds) &&
      input.caseRecord.assignedReviewerIds.includes(input.actorId as string);
    if (!isAssigned) {
      return decision(
        false,
        'CASE_SCOPE_DENIED',
        ['Transitioning actor must be explicitly assigned to the case.'],
        'R-TRN-01',
        ['CASE_SCOPE_DENIED']
      );
    }
  }

  if (input.toStatus === 'Located' || input.toStatus === 'Reunited') {
    const reasons: string[] = [];
    const reasonCodes: string[] = [];

    // Caller-supplied hasVerifiedMatch and reunificationDecision hints are intentionally ignored.
    const actorCheck = validateActorId(input.actorId, 'Transitioning actor');
    if (!actorCheck.valid) {
      reasonCodes.push(actorCheck.code);
      reasons.push(actorCheck.reason);
    }

    if (!input.caseRecord || !input.matchRecord) {
      reasonCodes.push('MISSING_AUTHORITATIVE_EVIDENCE');
      reasons.push(
        `Transition to "${input.toStatus}" requires authoritative caseRecord and matchRecord evidence (caller-supplied booleans and decisions are not trusted).`
      );
      return decision(false, 'TRANSITION_SAFETY_BLOCK', reasons, 'R-TRN-01', reasonCodes);
    }

    if (input.caseRecord.status !== input.fromStatus) {
      reasonCodes.push('STALE_CASE_STATUS');
      reasons.push(
        `Authoritative case status is "${input.caseRecord.status}", which does not match requested fromStatus "${input.fromStatus}".`
      );
    }

    if (input.toStatus === 'Located') {
      const identityDecision = evaluateVerifiedIdentityEvidence(
        input.matchRecord,
        input.caseRecord,
        input.expectedCaseId,
        input.expectedMatchId,
        { evaluatedAt: input.evaluatedAt, subjectId: input.subjectId }
      );
      if (!identityDecision.allowed) {
        reasonCodes.push(...identityDecision.reasonCodes);
        reasons.push(...identityDecision.reasons);
      }
    } else if (input.toStatus === 'Reunited') {
      const reunDecision = evaluateReunificationAuthorization({
        actorRole: input.actorRole,
        actorId: input.actorId ?? '',
        caseRecord: input.caseRecord,
        matchRecord: input.matchRecord,
        expectedCaseId: input.expectedCaseId,
        expectedMatchId: input.expectedMatchId,
        subjectId: input.subjectId,
        evaluatedAt: input.evaluatedAt,
      });
      if (!reunDecision.allowed) {
        reasonCodes.push(...reunDecision.reasonCodes);
        reasons.push(...reunDecision.reasons);
      }
    }

    if (reasons.length > 0) {
      return decision(false, 'TRANSITION_SAFETY_BLOCK', reasons, 'R-TRN-01', reasonCodes);
    }
  }

  return decision(
    true,
    'TRANSITION_ALLOWED',
    [
      `Transition from "${input.fromStatus}" to "${input.toStatus}" is permitted for role "${input.actorRole}".`,
    ],
    'R-TRN-01',
    ['TRANSITION_ALLOWED']
  );
}

export interface DisclosureInput {
  field: DisclosureField;
  actorRole: UserRole | 'public' | 'unauthenticated';
  governance: SafetyGovernanceState | undefined;
  isOwner?: boolean;
  isAssigned?: boolean;
  hasVerifiedMatch?: boolean;
  purpose?: DisclosurePurpose;
  caseId?: string;
  subjectId?: string;
  recordedAge?: number;
  evaluatedAt?: string;
}

function evaluateSensitiveDisclosureSafetyGate(
  governance: SafetyGovernanceState | undefined,
  options?: {
    caseId?: string;
    subjectId?: string;
    recordedAge?: number;
    evaluatedAt?: string;
  }
): { reasons: string[]; reasonCodes: string[] } {
  const reasons: string[] = [];
  const reasonCodes: string[] = [];

  const safety = evaluateSafetyPrecedence(governance, 'Disclosure safety', {
    requiredPurpose: 'information_disclosure',
    caseId: options?.caseId,
    subjectId: options?.subjectId,
    recordedAge: options?.recordedAge,
    evaluatedAt: options?.evaluatedAt,
  });
  if (!safety.allowed) {
    reasonCodes.push(...safety.reasonCodes);
    reasons.push(...safety.reasons);
  }

  if (!governance || governance.safeContactVerified !== true) {
    reasonCodes.push('SAFE_CONTACT_NOT_VERIFIED');
    reasons.push('Disclosure requires verified safe contact (safeContactVerified must be true).');
  }

  if (!isNonEmptyId(governance?.disclosureAuthorizedBy)) {
    reasonCodes.push('DISCLOSURE_AUTHORIZER_MISSING');
    reasons.push('Disclosure authorization identifier is missing.');
  }

  return { reasons, reasonCodes };
}

const VALID_CASE_STATUSES: ReadonlySet<CaseStatus> = new Set([
  'New',
  'Active',
  'Located',
  'Reunited',
  'Closed',
]);

function isActorInList(actorId: string, list: ReadonlyArray<string> | undefined): boolean {
  const actorCheck = validateActorId(actorId, 'Caller');
  if (!actorCheck.valid || !Array.isArray(list) || list.length === 0) {
    return false;
  }
  return list.some((entry) => {
    const entryCheck = validateActorId(entry, 'Assigned actor');
    return entryCheck.valid && entryCheck.id === actorCheck.id;
  });
}

/**
 * Staff access requires explicit case assignment for both caseworkers and administrators.
 * Declaring purpose='safeguarding_review' alone never grants access to an unassigned case.
 */
function isCaseStaffAuthorized(
  actorRole: 'caseworker' | 'admin',
  isAssigned: boolean | undefined
): boolean {
  if (actorRole !== 'caseworker' && actorRole !== 'admin') {
    return false;
  }
  return isAssigned === true;
}

/**
 * Pure, deny-by-default disclosure rule evaluator (FL-002E.1).
 *
 * Notes:
 * - Unknown, malformed, or missing runtime roles, fields, and purposes always fail closed.
 * - contact_details uses an explicit role allowlist (assigned caseworker / assigned admin only).
 * - Unassigned administrators cannot bypass scope restrictions by declaring safeguarding_review.
 * - Family-facing disclosure of location, match_candidate, and contact_details is temporarily
 *   prohibited until FL-002G implements purpose-specific consent and revocation controls.
 */
export function evaluateDisclosure(input: DisclosureInput): RuleDecision {
  const deny = (code: string, reasons: string[]): RuleDecision =>
    decision(false, code, reasons, 'R-DSC-01', [code]);
  const allow = (reasons: string[]): RuleDecision =>
    decision(true, 'DISCLOSURE_ALLOWED', reasons, 'R-DSC-01', ['DISCLOSURE_ALLOWED']);

  if (!input || typeof input !== 'object') {
    return deny('DISCLOSURE_DENIED_INVALID_INPUT', [
      'Disclosure input is missing or malformed; denied by default.',
    ]);
  }

  if (input.actorRole === 'public' || input.actorRole === 'unauthenticated') {
    return deny('DISCLOSURE_DENIED_UNAUTHENTICATED', [
      'Unauthenticated or public callers are denied access to case disclosure fields.',
    ]);
  }

  if (typeof input.actorRole !== 'string' || !SUPPORTED_USER_ROLES.has(input.actorRole)) {
    return deny('DISCLOSURE_DENIED_INVALID_ROLE', [
      'Caller role is missing, malformed, or unrecognized; denied by default.',
    ]);
  }

  if (typeof input.field !== 'string' || !DISCLOSURE_FIELDS.has(input.field)) {
    return deny('DISCLOSURE_DENIED_UNKNOWN_FIELD', [
      'Requested disclosure field is unrecognized; denied by default.',
    ]);
  }

  if (input.purpose !== undefined) {
    if (typeof input.purpose !== 'string' || !ALLOWED_DISCLOSURE_PURPOSES.has(input.purpose)) {
      return deny('DISCLOSURE_DENIED_INVALID_PURPOSE', [
        'Disclosure purpose is malformed or unrecognized; denied by default.',
      ]);
    }
    if (!ALLOWED_PURPOSES_BY_FIELD[input.field].has(input.purpose)) {
      return deny('DISCLOSURE_DENIED_PURPOSE_MISMATCH', [
        `Purpose "${input.purpose}" is not permitted for disclosure field "${input.field}".`,
      ]);
    }
  }

  switch (input.field) {
    case 'status_summary': {
      if (input.actorRole === 'family') {
        if (input.isOwner === true) {
          return allow(['Case-bound owning family may view redacted status summary.']);
        }
        return deny('DISCLOSURE_DENIED_SCOPE', [
          'Caller is not bound as owner of the requested case.',
        ]);
      }

      if (
        input.actorRole === 'volunteer' ||
        input.actorRole === 'caseworker' ||
        input.actorRole === 'admin'
      ) {
        if (input.isAssigned === true) {
          return allow([
            `Case-assigned "${input.actorRole}" caller may view redacted status summary.`,
          ]);
        }
        return deny('DISCLOSURE_DENIED_SCOPE', [
          `Role "${input.actorRole}" must be explicitly assigned to the requested case.`,
        ]);
      }

      return deny('DISCLOSURE_DENIED_ROLE', [
        'Caller role is not authorized for status summary disclosure.',
      ]);
    }

    case 'internal_notes': {
      if (input.actorRole !== 'admin' && input.actorRole !== 'caseworker') {
        return deny('DISCLOSURE_DENIED_ROLE', [
          `Role "${input.actorRole}" is not authorized to access internal notes.`,
        ]);
      }

      if (!isCaseStaffAuthorized(input.actorRole, input.isAssigned)) {
        return deny('DISCLOSURE_DENIED_SCOPE', [
          `Role "${input.actorRole}" requires explicit case assignment to access internal notes.`,
        ]);
      }

      return allow([`Case-assigned "${input.actorRole}" caller may view internal notes.`]);
    }

    case 'match_candidate': {
      if (input.actorRole === 'family') {
        return deny('DISCLOSURE_DENIED_PENDING_FL002G', [
          'Family-facing disclosure of candidate identities remains prohibited pending independent humanitarian safety review. Human-mediated contact remains preferred.',
        ]);
      }

      if (input.actorRole !== 'admin' && input.actorRole !== 'caseworker') {
        return deny('DISCLOSURE_DENIED_ROLE', [
          `Role "${input.actorRole}" is not authorized to view match candidate details.`,
        ]);
      }

      if (!isCaseStaffAuthorized(input.actorRole, input.isAssigned)) {
        return deny('DISCLOSURE_DENIED_SCOPE', [
          `Role "${input.actorRole}" requires explicit case assignment to review match candidates.`,
        ]);
      }

      // FL-002G.1: Mandatory SafeguardingAssessmentRecord + ConsentRecord('information_disclosure').
      // Self-declared purpose='safeguarding_review' never bypasses holds or missing records.
      const holdDecision = evaluateProtectionHold(input.governance, {
        caseId: input.caseId,
        subjectId: input.subjectId,
        recordedAge: input.recordedAge,
        evaluatedAt: input.evaluatedAt,
        assessments: input.governance?.safeguardingAssessments,
      });
      if (!holdDecision.allowed) {
        return decision(false, 'DISCLOSURE_BLOCKED_SAFETY', holdDecision.reasons, 'R-DSC-01', [
          'DISCLOSURE_BLOCKED_SAFETY',
          ...holdDecision.reasonCodes,
        ]);
      }

      const consentDecision = evaluateConsentRecords({
        consentRecords: input.governance?.consentRecords,
        caseId: input.caseId ?? '',
        subjectId: input.subjectId ?? '',
        requiredPurpose: 'information_disclosure',
        evaluatedAt: input.evaluatedAt ?? '',
      });
      if (!consentDecision.allowed) {
        return decision(false, 'DISCLOSURE_BLOCKED_SAFETY', consentDecision.reasons, 'R-DSC-01', [
          'DISCLOSURE_BLOCKED_SAFETY',
          ...consentDecision.reasonCodes,
        ]);
      }

      return allow([
        `Case-assigned "${input.actorRole}" caller may review match candidate internally.`,
      ]);
    }

    case 'location': {
      if (input.actorRole === 'family') {
        return deny('DISCLOSURE_DENIED_PENDING_FL002G', [
          'Family-facing disclosure of precise locations remains prohibited pending independent humanitarian safety review. Human-mediated contact remains preferred.',
        ]);
      }

      if (input.actorRole !== 'admin' && input.actorRole !== 'caseworker') {
        return deny('DISCLOSURE_DENIED_ROLE', [
          `Role "${input.actorRole}" is not authorized to access protected location details.`,
        ]);
      }

      if (!isCaseStaffAuthorized(input.actorRole, input.isAssigned)) {
        return deny('DISCLOSURE_DENIED_SCOPE', [
          `Role "${input.actorRole}" requires explicit case assignment for location disclosure.`,
        ]);
      }

      const gate = evaluateSensitiveDisclosureSafetyGate(input.governance, {
        caseId: input.caseId,
        subjectId: input.subjectId,
        recordedAge: input.recordedAge,
        evaluatedAt: input.evaluatedAt,
      });
      if (gate.reasons.length > 0) {
        return decision(false, 'DISCLOSURE_BLOCKED_SAFETY', gate.reasons, 'R-DSC-01', [
          'DISCLOSURE_BLOCKED_SAFETY',
          ...gate.reasonCodes,
        ]);
      }

      return allow([
        'Location disclosure cleared by consent, protection hold, risk, and explicit authorization checks.',
      ]);
    }

    case 'contact_details': {
      // Explicit allowlist: only case-assigned caseworkers or case-assigned administrators.
      if (input.actorRole !== 'admin' && input.actorRole !== 'caseworker') {
        return deny('DISCLOSURE_DENIED_ROLE', [
          `Role "${input.actorRole}" is not authorized to access confidential contact details.`,
        ]);
      }

      if (!isCaseStaffAuthorized(input.actorRole, input.isAssigned)) {
        return deny('DISCLOSURE_DENIED_SCOPE', [
          `Role "${input.actorRole}" must be explicitly assigned to the case to access confidential contact details.`,
        ]);
      }

      const gate = evaluateSensitiveDisclosureSafetyGate(input.governance, {
        caseId: input.caseId,
        subjectId: input.subjectId,
        recordedAge: input.recordedAge,
        evaluatedAt: input.evaluatedAt,
      });
      if (gate.reasons.length > 0) {
        return decision(false, 'DISCLOSURE_BLOCKED_SAFETY', gate.reasons, 'R-DSC-01', [
          'DISCLOSURE_BLOCKED_SAFETY',
          ...gate.reasonCodes,
        ]);
      }

      return allow([
        'Contact detail disclosure cleared under full consent, protection, risk, and authorization checks.',
      ]);
    }

    default: {
      return deny('DISCLOSURE_DENIED_UNKNOWN_FIELD', [
        'Requested disclosure field is unrecognized; denied by default.',
      ]);
    }
  }
}

function validateAuthorizationContext(
  authContext: AuthorizationContext | undefined,
  expectedCaseId: string
): RuleDecision | null {
  const deny = (code: string, reasons: string[]): RuleDecision =>
    decision(false, code, reasons, 'R-AUTH-01', [code]);

  if (!authContext || typeof authContext !== 'object') {
    return deny('AUTH_CONTEXT_MISSING', [
      'Authorization context is required for DTO projection; failing closed.',
    ]);
  }

  if (!validateActorId(authContext.actorId, 'Caller').valid) {
    return deny('AUTH_CONTEXT_INVALID_ACTOR', [
      'Caller actorId is missing, empty, or malformed; failing closed.',
    ]);
  }

  if (
    typeof authContext.actorRole !== 'string' ||
    !SUPPORTED_USER_ROLES.has(authContext.actorRole)
  ) {
    return deny('DISCLOSURE_DENIED_INVALID_ROLE', [
      'Caller role is missing, malformed, or unrecognized; failing closed.',
    ]);
  }

  if (!isNonEmptyId(expectedCaseId) || !isNonEmptyId(authContext.targetCaseId)) {
    return deny('AUTH_CASE_SCOPE_MISSING', [
      'Case identifier binding (targetCaseId) is required; failing closed.',
    ]);
  }

  if (authContext.targetCaseId.trim() !== expectedCaseId.trim()) {
    return deny('AUTH_CASE_SCOPE_MISMATCH', [
      'Authorization context targetCaseId does not match the requested record.',
    ]);
  }

  if (
    typeof authContext.purpose !== 'string' ||
    !ALLOWED_DISCLOSURE_PURPOSES.has(authContext.purpose)
  ) {
    return deny('DISCLOSURE_DENIED_MISSING_PURPOSE', [
      'A valid explicit disclosure purpose is required for DTO projection; failing closed.',
    ]);
  }

  return null;
}

/**
 * Derives authoritative case-bound ownership and assignment strictly from CaseRecord.
 * Never trusts caller-supplied authContext.isOwner or authContext.isAssigned flags.
 */
function resolveAuthoritativeCaseBinding(
  record: CaseRecord,
  authContext: AuthorizationContext
): { isOwner: boolean; isAssigned: boolean } {
  return {
    isOwner: isActorInList(authContext.actorId, record.ownerActorIds),
    isAssigned: isActorInList(authContext.actorId, record.assignedReviewerIds),
  };
}

/**
 * Projects strictly sanitized, milestone-only timeline updates for non-internal views.
 * Drops cross-case updates, internal updates, updates without a valid statusChangedTo,
 * staff identities (authorId/authorLabel), and free-form update messages that could
 * indirectly disclose candidate identities, internal notes, locations, or contact details.
 */
function projectSanitizedTimelineUpdates(
  caseId: string,
  updates: ReadonlyArray<CaseUpdateRecord>
): FamilySafeUpdateDTO[] {
  const result: FamilySafeUpdateDTO[] = [];
  for (const update of updates) {
    if (!update || typeof update !== 'object') {
      continue;
    }
    if (update.caseId !== caseId) {
      continue;
    }
    if (update.visibility !== 'family_safe') {
      continue;
    }
    if (
      typeof update.statusChangedTo !== 'string' ||
      !VALID_CASE_STATUSES.has(update.statusChangedTo)
    ) {
      continue;
    }
    result.push({
      id: update.id,
      createdAt: update.createdAt,
      statusChangedTo: update.statusChangedTo,
      message: `Status milestone recorded: ${update.statusChangedTo} (demo only).`,
    });
  }
  return result;
}

function toInternalUpdateDTO(update: CaseUpdateRecord): InternalUpdateDTO {
  return {
    id: update.id,
    caseId: update.caseId,
    createdAt: update.createdAt,
    authorId: update.authorId,
    authorLabel: update.authorLabel,
    visibility: update.visibility,
    message: update.message,
    ...(typeof update.statusChangedTo === 'string' && VALID_CASE_STATUSES.has(update.statusChangedTo)
      ? { statusChangedTo: update.statusChangedTo }
      : {}),
  };
}

function toRedactedSafetySummary(
  governance: SafetyGovernanceState | undefined
): RedactedSafetySummaryDTO {
  return {
    consentStatus: governance?.consentStatus ?? 'missing',
    protectionHold: governance?.protectionHold ?? 'missing',
    riskAssessment: governance?.riskAssessment ?? 'missing',
    isMinor: governance?.isMinor ?? 'missing',
  };
}

function canExposeSupportingDocumentLabel(
  governance: SafetyGovernanceState | undefined,
  options: {
    actorRole: UserRole;
    isAssigned: boolean;
    purpose: DisclosurePurpose;
    caseId?: string;
    subjectId?: string;
    recordedAge?: number;
    evaluatedAt?: string;
  }
): boolean {
  if (options.actorRole !== 'caseworker' && options.actorRole !== 'admin') {
    return false;
  }
  if (!isCaseStaffAuthorized(options.actorRole, options.isAssigned)) {
    return false;
  }
  if (!SUPPORTING_DOC_ALLOWED_PURPOSES.has(options.purpose)) {
    return false;
  }
  const gate = evaluateSensitiveDisclosureSafetyGate(governance, {
    caseId: options.caseId,
    subjectId: options.subjectId,
    recordedAge: options.recordedAge,
    evaluatedAt: options.evaluatedAt,
  });
  return gate.reasons.length === 0;
}

/**
 * Strict, fail-closed allowlist projection for redacted family/public-safe case summaries.
 * Requires a valid case-bound AuthorizationContext derived against record.ownerActorIds
 * or record.assignedReviewerIds. Returns null on missing, invalid, or unauthorized context.
 * Never exposes locations, contact details, candidate identities, reviewer IDs, or sensitive
 * evidence metadata (FL-002J.3 / M-6).
 */
export function toPublicCaseDTO(
  record: CaseRecord,
  updates: ReadonlyArray<CaseUpdateRecord>,
  authContext?: AuthorizationContext
): PublicCaseDTO | null {
  if (!record || typeof record !== 'object' || !Array.isArray(updates)) {
    return null;
  }

  const contextError = validateAuthorizationContext(authContext, record.id);
  if (contextError || !authContext) {
    return null;
  }

  const binding = resolveAuthoritativeCaseBinding(record, authContext);
  const summaryDecision = evaluateDisclosure({
    field: 'status_summary',
    actorRole: authContext.actorRole,
    governance: record.governance,
    isOwner: binding.isOwner,
    isAssigned: binding.isAssigned,
    purpose: authContext.purpose,
  });

  if (!summaryDecision.allowed) {
    return null;
  }

  return {
    id: record.id,
    label: record.label,
    regionPlaceholder: record.regionPlaceholder,
    status: record.status,
    registeredAt: record.registeredAt,
    familySafeUpdates: projectSanitizedTimelineUpdates(record.id, updates),
    demoOnly: true,
  };
}

/**
 * Fail-closed, role-specific explicit-allowlist case DTO projector.
 * Always derives ownership, assignment, and governance strictly from record
 * (ignoring any caller-supplied hints). Never copies accessCodeHash, credentials,
 * tokens, or unrecognized future fields.
 */
export function projectCaseDTO(
  record: CaseRecord,
  updates: ReadonlyArray<CaseUpdateRecord>,
  authContext: AuthorizationContext | undefined,
  participants?: ReadonlyArray<CaseParticipantRecord>
): DTOProjectionResult<RoleCaseDTO> {
  if (!record || typeof record !== 'object' || !Array.isArray(updates)) {
    return {
      allowed: false,
      decision: decision(false, 'DISCLOSURE_DENIED_INVALID_INPUT', [
        'Case record or updates array is missing or malformed; failing closed.',
      ]),
      dto: null,
    };
  }

  const contextError = validateAuthorizationContext(authContext, record.id);
  if (contextError || !authContext) {
    return {
      allowed: false,
      decision:
        contextError ?? decision(false, 'AUTH_CONTEXT_MISSING', ['Missing authorization context.']),
      dto: null,
    };
  }

  const binding = resolveAuthoritativeCaseBinding(record, authContext);
  const authoritativeGovernance = record.governance;
  const summaryDecision = evaluateDisclosure({
    field: 'status_summary',
    actorRole: authContext.actorRole,
    governance: authoritativeGovernance,
    isOwner: binding.isOwner,
    isAssigned: binding.isAssigned,
    purpose: authContext.purpose,
  });

  if (!summaryDecision.allowed) {
    return {
      allowed: false,
      decision: summaryDecision,
      dto: null,
    };
  }

  const sanitizedTimelineUpdates = projectSanitizedTimelineUpdates(record.id, updates);

  if (authContext.actorRole === 'family') {
    // Location, contact_details, match_candidate, and sensitive evidence metadata remain prohibited for families.
    const dto: FamilyCaseDTO = {
      id: record.id,
      label: record.label,
      regionPlaceholder: record.regionPlaceholder,
      status: record.status,
      registeredAt: record.registeredAt,
      familySafeUpdates: sanitizedTimelineUpdates,
      demoOnly: true,
    };

    return {
      allowed: true,
      decision: decision(true, 'DTO_PROJECTION_ALLOWED', [
        'Projected least-privilege FamilyCaseDTO via explicit allowlist (sensitive fields excluded).',
      ]),
      dto,
    };
  }

  if (authContext.actorRole === 'volunteer') {
    const dto: VolunteerCaseDTO = {
      id: record.id,
      label: record.label,
      regionPlaceholder: record.regionPlaceholder,
      status: record.status,
      registeredAt: record.registeredAt,
      dateMissing: record.dateMissing,
      reasonPlaceholder: record.reasonPlaceholder,
      familySafeUpdates: sanitizedTimelineUpdates,
      demoOnly: true,
    };

    return {
      allowed: true,
      decision: decision(true, 'DTO_PROJECTION_ALLOWED', [
        'Projected least-privilege VolunteerCaseDTO via explicit allowlist.',
      ]),
      dto,
    };
  }

  const internalNotesDecision = evaluateDisclosure({
    field: 'internal_notes',
    actorRole: authContext.actorRole,
    governance: authoritativeGovernance,
    isAssigned: binding.isAssigned,
    purpose: authContext.purpose,
  });

  const locationDecision = evaluateDisclosure({
    field: 'location',
    actorRole: authContext.actorRole,
    governance: authoritativeGovernance,
    isAssigned: binding.isAssigned,
    purpose: authContext.purpose,
    caseId: record.id,
    subjectId: record.subjectId,
    recordedAge: record.age,
    evaluatedAt: authContext.evaluatedAt,
  });

  const contactDecision = evaluateDisclosure({
    field: 'contact_details',
    actorRole: authContext.actorRole,
    governance: authoritativeGovernance,
    isAssigned: binding.isAssigned,
    purpose: authContext.purpose,
    caseId: record.id,
    subjectId: record.subjectId,
    recordedAge: record.age,
    evaluatedAt: authContext.evaluatedAt,
  });

  // FL-002J.8 (M-NEW-1): Always require registered participant records and independent
  // consent('information_disclosure') + safeguarding before exposing any sensitive DTO field.
  // Missing or empty participant lists fail closed (PARTICIPANTS_NOT_REGISTERED).
  // Participant lists/IDs/labels are never included in the DTO.
  const multiParticipantClear = evaluateMultiParticipantConsentAndSafeguarding({
    caseId: record.id,
    participants: Array.isArray(participants) ? participants : [],
    consentRecords: authoritativeGovernance?.consentRecords,
    safeguardingAssessments: authoritativeGovernance?.safeguardingAssessments,
    requiredPurpose: 'information_disclosure',
    evaluatedAt: authContext.evaluatedAt ?? '',
  }).allowed;

  const allowLocation = locationDecision.allowed && multiParticipantClear;
  const allowContact = contactDecision.allowed && multiParticipantClear;

  const allowDocLabel =
    canExposeSupportingDocumentLabel(authoritativeGovernance, {
      actorRole: authContext.actorRole,
      isAssigned: binding.isAssigned,
      purpose: authContext.purpose,
      caseId: record.id,
      subjectId: record.subjectId,
      recordedAge: record.age,
      evaluatedAt: authContext.evaluatedAt,
    }) &&
    multiParticipantClear &&
    record.supportingDocumentLabel !== undefined;

  const allowReviewerIds =
    internalNotesDecision.allowed &&
    multiParticipantClear &&
    evaluateSafetyPrecedence(authoritativeGovernance, 'Reviewer identifiers safety', {
      requiredPurpose: 'information_disclosure',
      caseId: record.id,
      subjectId: record.subjectId,
      recordedAge: record.age,
      evaluatedAt: authContext.evaluatedAt,
    }).allowed;

  const caseScopedUpdates = updates.filter(
    (update) => update && typeof update === 'object' && update.caseId === record.id
  );

  const baseStaffDto: CaseworkerCaseDTO = {
    id: record.id,
    label: record.label,
    age: record.age,
    gender: record.gender,
    regionPlaceholder: record.regionPlaceholder,
    ...(allowLocation
      ? { lastKnownLocationPlaceholder: record.lastKnownLocationPlaceholder }
      : {}),
    ...(allowLocation && record.currentLocationPlaceholder !== undefined
      ? { currentLocationPlaceholder: record.currentLocationPlaceholder }
      : {}),
    dateMissing: record.dateMissing,
    reasonPlaceholder: record.reasonPlaceholder,
    ...(internalNotesDecision.allowed ? { notesPlaceholder: record.notesPlaceholder } : {}),
    status: record.status,
    registeredAt: record.registeredAt,
    ...(allowContact
      ? {
          inquirerLabel: record.inquirerLabel,
          inquirerRelationPlaceholder: record.inquirerRelationPlaceholder,
          inquirerContactPlaceholder: record.inquirerContactPlaceholder,
        }
      : {}),
    // FL-002J.3 / FL-002J.4 (M-6): supportingDocumentLabel and assignedReviewerIds require explicit
    // role, assignment, purpose, consent, safeguarding, and multi-participant clearance.
    ...(allowDocLabel ? { supportingDocumentLabel: record.supportingDocumentLabel } : {}),
    ...(allowReviewerIds
      ? {
          assignedReviewerIds: Array.isArray(record.assignedReviewerIds)
            ? [...record.assignedReviewerIds]
            : [],
        }
      : {}),
    safetySummary: toRedactedSafetySummary(authoritativeGovernance),
    updates: internalNotesDecision.allowed
      ? caseScopedUpdates.map((update) => toInternalUpdateDTO(update))
      : sanitizedTimelineUpdates,
    isDemoData: true,
  };

  if (authContext.actorRole === 'caseworker') {
    return {
      allowed: true,
      decision: decision(true, 'DTO_PROJECTION_ALLOWED', [
        'Projected least-privilege CaseworkerCaseDTO via explicit allowlist.',
      ]),
      dto: baseStaffDto,
    };
  }

  const adminDto: AdminCaseDTO = {
    ...baseStaffDto,
    ...(internalNotesDecision.allowed
      ? {
          governanceSummary: {
            consentStatus: authoritativeGovernance?.consentStatus ?? 'missing',
            protectionHold: authoritativeGovernance?.protectionHold ?? 'missing',
            riskAssessment: authoritativeGovernance?.riskAssessment ?? 'missing',
            isMinor: authoritativeGovernance?.isMinor ?? 'missing',
            bestInterestCleared: authoritativeGovernance?.bestInterestCleared ?? 'missing',
            safeContactVerified: authoritativeGovernance?.safeContactVerified ?? 'missing',
            independentReviewerApproved:
              authoritativeGovernance?.independentReviewerApproved ?? 'missing',
          },
        }
      : {}),
  };

  return {
    allowed: true,
    decision: decision(true, 'DTO_PROJECTION_ALLOWED', [
      'Projected explicit-allowlist AdminCaseDTO without bypassing assignment or safety gates.',
    ]),
    dto: adminDto,
  };
}

/**
 * Fail-closed, role-specific explicit-allowlist match DTO projector.
 * Requires the authoritative parentCase record bound via parentCase.id === match.caseId.
 * Never trusts caller-supplied isOwner, isAssigned, hasVerifiedMatch, or governance hints.
 * Family-facing match disclosure is prohibited until FL-002G is implemented.
 */
export function projectMatchDTO(
  match: MatchRecord,
  authContext: AuthorizationContext | undefined,
  parentCase: CaseRecord | undefined,
  participants?: ReadonlyArray<CaseParticipantRecord>
): DTOProjectionResult<RoleMatchDTO> {
  if (!match || typeof match !== 'object' || !parentCase || typeof parentCase !== 'object') {
    return {
      allowed: false,
      decision: decision(false, 'DISCLOSURE_DENIED_INVALID_INPUT', [
        'Match record and authoritative parentCase record are required; failing closed.',
      ]),
      dto: null,
    };
  }

  if (!isNonEmptyId(parentCase.id) || parentCase.id !== match.caseId) {
    return {
      allowed: false,
      decision: decision(false, 'AUTH_CASE_SCOPE_MISMATCH', [
        'Match record caseId does not match the authoritative parentCase record.',
      ]),
      dto: null,
    };
  }

  const contextError = validateAuthorizationContext(authContext, match.caseId);
  if (contextError || !authContext) {
    return {
      allowed: false,
      decision:
        contextError ?? decision(false, 'AUTH_CONTEXT_MISSING', ['Missing authorization context.']),
      dto: null,
    };
  }

  const binding = resolveAuthoritativeCaseBinding(parentCase, authContext);
  const authoritativeGovernance = match.governance;
  const matchDecision = evaluateDisclosure({
    field: 'match_candidate',
    actorRole: authContext.actorRole,
    governance: authoritativeGovernance,
    isOwner: binding.isOwner,
    isAssigned: binding.isAssigned,
    hasVerifiedMatch: match.status === 'Verified',
    purpose: authContext.purpose,
    caseId: match.caseId,
    subjectId: match.subjectId ?? parentCase.subjectId,
    recordedAge: parentCase.age,
    evaluatedAt: authContext.evaluatedAt,
  });

  if (!matchDecision.allowed) {
    return {
      allowed: false,
      decision: matchDecision,
      dto: null,
    };
  }

  // Defense-in-depth: family match disclosure remains blocked until FL-002G.
  if (authContext.actorRole === 'family') {
    return {
      allowed: false,
      decision: decision(false, 'DISCLOSURE_DENIED_PENDING_FL002G', [
        'Family-facing disclosure of candidate identities is temporarily prohibited until FL-002G.',
      ]),
      dto: null,
    };
  }

  // FL-002J.8 (M-NEW-1): Match candidate disclosure to staff also requires registered
  // participant records and independent information_disclosure consent + safeguarding.
  const mpDecision = evaluateMultiParticipantConsentAndSafeguarding({
    caseId: match.caseId,
    participants: Array.isArray(participants) ? participants : [],
    consentRecords: authoritativeGovernance?.consentRecords,
    safeguardingAssessments: authoritativeGovernance?.safeguardingAssessments,
    requiredPurpose: 'information_disclosure',
    evaluatedAt: authContext.evaluatedAt ?? '',
  });
  if (!mpDecision.allowed) {
    return {
      allowed: false,
      decision: decision(
        false,
        mpDecision.code,
        mpDecision.reasons,
        mpDecision.ruleId,
        ['DISCLOSURE_BLOCKED_SAFETY', ...mpDecision.reasonCodes]
      ),
      dto: null,
    };
  }

  const internalNotesDecision = evaluateDisclosure({
    field: 'internal_notes',
    actorRole: authContext.actorRole,
    governance: authoritativeGovernance,
    isAssigned: binding.isAssigned,
    purpose: authContext.purpose,
  });

  const staffDto: StaffMatchDTO = {
    id: match.id,
    caseId: match.caseId,
    candidateLabel: match.candidateLabel,
    status: match.status,
    proposedAt: match.proposedAt,
    ...(match.verifiedAt !== undefined ? { verifiedAt: match.verifiedAt } : {}),
    ...(internalNotesDecision.allowed
      ? {
          candidateNotesPlaceholder: match.candidateNotesPlaceholder,
          proposedByUserId: match.proposedByUserId,
          ...(match.verifiedByUserId !== undefined
            ? { verifiedByUserId: match.verifiedByUserId }
            : {}),
          ...(match.verificationNotes !== undefined
            ? { verificationNotes: match.verificationNotes }
            : {}),
          checklist: {
            identityDocumentChecked: match.checklist.identityDocumentChecked,
            biologicalFeaturesMatched: match.checklist.biologicalFeaturesMatched,
            photoTokensCrossVerified: match.checklist.photoTokensCrossVerified,
            verbalConfirmationSuccess: match.checklist.verbalConfirmationSuccess,
          },
          safetySummary: toRedactedSafetySummary(authoritativeGovernance),
        }
      : {}),
    isDemoData: true,
  };

  return {
    allowed: true,
    decision: decision(true, 'DTO_PROJECTION_ALLOWED', [
      'Projected explicit-allowlist StaffMatchDTO.',
    ]),
    dto: staffDto,
  };
}

/**
 * Staff DTO projection enforcing explicit allowlists and mandatory case-bound authorization context.
 * Fails closed (throws) when authContext is missing, malformed, mismatched, or unassigned.
 */
export function toInternalCaseDTO(
  record: CaseRecord,
  updates: ReadonlyArray<CaseUpdateRecord>,
  authContext?: AuthorizationContext,
  participants?: ReadonlyArray<CaseParticipantRecord>
): InternalCaseDTO {
  if (!record || typeof record !== 'object') {
    throw new Error('Authorization denied (DISCLOSURE_DENIED_INVALID_INPUT).');
  }

  const contextError = validateAuthorizationContext(authContext, record.id);
  if (contextError || !authContext) {
    throw new Error(`Authorization denied (${contextError?.code ?? 'AUTH_CONTEXT_MISSING'}).`);
  }

  if (authContext.actorRole !== 'caseworker' && authContext.actorRole !== 'admin') {
    throw new Error(
      `Authorization denied (DISCLOSURE_DENIED_ROLE): role "${authContext.actorRole}" cannot request InternalCaseDTO.`
    );
  }

  const result = projectCaseDTO(record, updates, authContext, participants);
  if (!result.allowed || !result.dto) {
    throw new Error(`Authorization denied (${result.decision.code}).`);
  }

  return result.dto as InternalCaseDTO;
}
