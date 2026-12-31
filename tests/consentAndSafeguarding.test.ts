/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateCaseTransition,
  evaluateConsentRecords,
  evaluateContactFacilitationAuthorization,
  evaluateDisclosure,
  evaluateMatchVerification,
  evaluateProtectionHold,
  evaluateReunificationAuthorization,
  evaluateSafeguardingAssessments,
  evaluateVerifiedIdentityEvidence,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import type {
  CaseRecord,
  ConsentRecord,
  MatchRecord,
  SafeguardingAssessmentRecord,
  SafetyGovernanceState,
  VerificationChecklist,
} from '../src/shared/types.ts';

const EVAL_TIME = '2026-03-01T12:00:00.000Z';
const CASE_ID = 'TR-DEMO-G-01';
const SUBJECT_ID = 'Subject-Alpha-01';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

function makeConsent(overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    id: 'CON-DEMO-01',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    purpose: 'tracing',
    permittedAction: 'case_tracing',
    status: 'granted',
    grantedAt: '2026-02-01T10:00:00.000Z',
    expiresAt: '2026-06-01T10:00:00.000Z',
    recordedByActorId: 'Recorder-One',
    evidenceRef: 'EVD-DEMO-CON-01',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeAssessment(
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return {
    id: 'SFG-DEMO-01',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-02-01T09:00:00.000Z',
    assessorId: 'Assessor-One',
    evidenceRef: 'EVD-DEMO-SFG-01',
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2026-06-01T09:00:00.000Z',
    recordedAge: 30,
    isMinor: false,
    isDemoData: true,
    ...overrides,
  };
}

function makeMinorSpecialistAssessment(
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return makeAssessment({
    id: 'SFG-DEMO-MINOR-01',
    recordedAge: 12,
    isMinor: true,
    isSpecialistAssessment: true,
    specialistAssessorId: 'Specialist-One',
    specialistEvidenceRef: 'EVD-DEMO-SPEC-01',
    ...overrides,
  });
}

function makeGovernance(overrides: Partial<SafetyGovernanceState> = {}): SafetyGovernanceState {
  return {
    consentStatus: 'granted',
    protectionHold: 'none',
    riskAssessment: 'low',
    isMinor: false,
    safeContactVerified: true,
    independentReviewerApproved: 'approved',
    independentReviewerId: 'Reviewer-Beta',
    contactFacilitationAuthorizedBy: 'Approver-Gamma',
    reunificationAuthorizedBy: 'Admin-Delta',
    disclosureAuthorizedBy: 'Admin-Delta',
    consentRecords: [
      makeConsent({ id: 'CON-IDV', purpose: 'identity_verification', permittedAction: 'verify_match' }),
      makeConsent({ id: 'CON-CFA', purpose: 'contact_facilitation', permittedAction: 'facilitate_contact' }),
      makeConsent({ id: 'CON-DSC', purpose: 'information_disclosure', permittedAction: 'internal_disclosure' }),
    ],
    safeguardingAssessments: [makeAssessment()],
    ...overrides,
  };
}

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: SUBJECT_ID,
    label: 'Person G (Demo)',
    age: 30,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Alpha (Fictional)',
    lastKnownLocationPlaceholder: 'Stop A (Fictional)',
    currentLocationPlaceholder: 'Shelter B (Fictional)',
    dateMissing: '2026-01-15',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Internal note placeholder',
    status: 'Located',
    registeredAt: '2026-01-16T00:00:00.000Z',
    inquirerLabel: 'Family G (Demo)',
    inquirerRelationPlaceholder: 'Sibling (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-G-PLACEHOLDER',
    accessCodeHash: 'synthetic-hash-never-exposed',
    governance: makeGovernance(),
    ownerActorIds: ['Family-One'],
    assignedReviewerIds: ['Verifier-Alpha', 'Reviewer-Beta', 'Admin-Delta'],
    isDemoData: true,
    ...overrides,
  };
}

function makeVerifiedMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'MAT-DEMO-G-01',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    candidateLabel: 'Candidate G (Demo)',
    candidateNotesPlaceholder: 'Fictional candidate notes',
    status: 'Verified',
    proposedByUserId: 'Proposer-Zero',
    proposedAt: '2026-02-02T10:00:00.000Z',
    verifiedByUserId: 'Verifier-Alpha',
    verifiedAt: '2026-02-03T10:00:00.000Z',
    contactFacilitatedAt: '2026-02-05T10:00:00.000Z',
    contactFacilitatedBy: 'Liaison-Epsilon',
    contactOutcomeEvidenceRef: 'EVD-DEMO-CONTACT-G-01',
    reunificationOutcomeConfirmedAt: '2026-02-06T10:00:00.000Z',
    reunificationOutcomeEvidenceRef: 'EVD-DEMO-REUN-G-01',
    checklist: { ...FULL_CHECKLIST },
    governance: makeGovernance(),
    isDemoData: true,
    ...overrides,
  };
}

describe('FL-002G — Purpose-specific consent lifecycle', () => {
  it('allows valid purpose-specific consent and produces reproducible provenance', () => {
    const input = {
      consentRecords: [makeConsent({ purpose: 'contact_facilitation', permittedAction: 'facilitate_contact' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'contact_facilitation' as const,
      requiredAction: 'facilitate_contact',
      evaluatedAt: EVAL_TIME,
    };
    const res1 = evaluateConsentRecords(input);
    const res2 = evaluateConsentRecords(input);
    assert.deepEqual(res1, res2);
    assert.equal(res1.allowed, true);
    assert.equal(res1.ruleId, 'R-CLF-01');
    assert.equal(res1.code, 'CONSENT_GRANTED');
    assert.equal(res1.rulesVersion, RULES_VERSION);
  });

  it('blocks consent purpose mismatch across tracing, verification, contact facilitation, and disclosure', () => {
    const tracingOnly = [makeConsent({ purpose: 'tracing', permittedAction: 'case_tracing' })];
    for (const requiredPurpose of [
      'identity_verification',
      'contact_facilitation',
      'information_disclosure',
    ] as const) {
      const res = evaluateConsentRecords({
        consentRecords: tracingOnly,
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        requiredPurpose,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(res.allowed, false);
      assert.ok(res.reasonCodes.includes('CONSENT_PURPOSE_MISMATCH'));
    }

    // Workflow check: identity_verification consent passes verification but blocks contact facilitation.
    const idvOnly = [
      makeConsent({ id: 'CON-IDV-ONLY', purpose: 'identity_verification', permittedAction: 'verify_match' }),
    ];
    const caseRecord = makeCase({ governance: makeGovernance({ consentRecords: idvOnly }) });
    const matchRecord = makeVerifiedMatch({ governance: makeGovernance({ consentRecords: idvOnly }) });

    const idvDecision = evaluateVerifiedIdentityEvidence(matchRecord, caseRecord, undefined, undefined, {
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(idvDecision.allowed, true);

    const cfaDecision = evaluateContactFacilitationAuthorization({
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(cfaDecision.allowed, false);
    assert.ok(cfaDecision.reasonCodes.includes('CONSENT_PURPOSE_MISMATCH'));
  });

  it('blocks wrong subject or case binding so one person cannot authorize another', () => {
    const otherSubject = evaluateConsentRecords({
      consentRecords: [makeConsent({ subjectId: 'Subject-Other-99', purpose: 'information_disclosure' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'information_disclosure',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(otherSubject.allowed, false);
    assert.ok(otherSubject.reasonCodes.includes('CONSENT_SUBJECT_MISMATCH'));

    const otherCase = evaluateConsentRecords({
      consentRecords: [makeConsent({ caseId: 'TR-DEMO-OTHER', purpose: 'information_disclosure' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'information_disclosure',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(otherCase.allowed, false);
    assert.ok(otherCase.reasonCodes.includes('CONSENT_CASE_MISMATCH'));
  });

  it('enforces exact expiration boundary (evaluatedAt >= expiresAt fails closed)', () => {
    const expiresAt = '2026-03-01T12:00:00.000Z';
    const record = makeConsent({ purpose: 'contact_facilitation', expiresAt });

    const oneMsBefore = evaluateConsentRecords({
      consentRecords: [record],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: '2026-03-01T11:59:59.999Z',
    });
    assert.equal(oneMsBefore.allowed, true);

    const exactBoundary = evaluateConsentRecords({
      consentRecords: [record],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: expiresAt,
    });
    assert.equal(exactBoundary.allowed, false);
    assert.equal(exactBoundary.code, 'CONSENT_EXPIRED');

    const afterExpiry = evaluateConsentRecords({
      consentRecords: [record],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: '2026-03-01T12:00:00.001Z',
    });
    assert.equal(afterExpiry.allowed, false);
    assert.equal(afterExpiry.code, 'CONSENT_EXPIRED');
  });

  it('ensures withdrawal and refusal override previous grants while keeping historical evidence', () => {
    const records: ConsentRecord[] = [
      makeConsent({ id: 'CON-V1', version: 1, purpose: 'contact_facilitation', status: 'granted' }),
      makeConsent({
        id: 'CON-V2',
        version: 2,
        purpose: 'contact_facilitation',
        status: 'withdrawn',
        withdrawnAt: '2026-02-20T08:00:00.000Z',
        evidenceRef: 'EVD-DEMO-WD-02',
      }),
    ];
    const withdrawnRes = evaluateConsentRecords({
      consentRecords: records,
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(withdrawnRes.allowed, false);
    assert.equal(withdrawnRes.code, 'CONSENT_WITHDRAWN');
    assert.equal(records.length, 2); // Historical grant retained.

    const refusedRes = evaluateConsentRecords({
      consentRecords: [
        makeConsent({ id: 'CON-REF-1', version: 1, purpose: 'contact_facilitation', status: 'refused' }),
        makeConsent({ id: 'CON-REF-2', version: 2, purpose: 'contact_facilitation', status: 'granted' }),
      ],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(refusedRes.allowed, false);
    assert.equal(refusedRes.code, 'CONSENT_REFUSED');
  });

  it('blocks conflicting consent records, duplicate tampered IDs, and invalid/future timestamps', () => {
    const sameVersionConflict = evaluateConsentRecords({
      consentRecords: [
        makeConsent({ id: 'CON-A', version: 1, status: 'granted' }),
        makeConsent({ id: 'CON-B', version: 1, status: 'pending' }),
      ],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'tracing',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(sameVersionConflict.allowed, false);
    assert.ok(sameVersionConflict.reasonCodes.includes('CONSENT_CONFLICT'));

    const differingExpiryConflict = evaluateConsentRecords({
      consentRecords: [
        makeConsent({ id: 'CON-E1', version: 1, expiresAt: '2026-05-01T00:00:00.000Z' }),
        makeConsent({ id: 'CON-E2', version: 2, expiresAt: '2026-06-01T00:00:00.000Z' }),
      ],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'tracing',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(differingExpiryConflict.allowed, false);
    assert.ok(differingExpiryConflict.reasonCodes.includes('CONSENT_CONFLICT'));

    const invalidTimestamp = evaluateConsentRecords({
      consentRecords: [makeConsent({ grantedAt: 'not-a-timestamp' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'tracing',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(invalidTimestamp.allowed, false);
    assert.ok(invalidTimestamp.reasonCodes.includes('CONSENT_TIMESTAMP_INVALID'));

    const futureGrant = evaluateConsentRecords({
      consentRecords: [makeConsent({ grantedAt: '2026-04-01T00:00:00.000Z' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'tracing',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(futureGrant.allowed, false);
    assert.ok(futureGrant.reasonCodes.includes('CONSENT_FUTURE_TIMESTAMP'));

    const badEvalTime = evaluateConsentRecords({
      consentRecords: [makeConsent()],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'tracing',
      evaluatedAt: 'invalid-date',
    });
    assert.equal(badEvalTime.allowed, false);
    assert.equal(badEvalTime.code, 'CONSENT_EVALUATION_TIME_INVALID');
  });
});

describe('FL-002G — Safeguarding assessments, age contradictions, and minor protections', () => {
  it('blocks age and minor-status contradictions for protection review', () => {
    const childMarkedAdult = evaluateSafeguardingAssessments({
      assessments: [makeAssessment({ recordedAge: 14, isMinor: false })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 14,
      declaredIsMinor: false,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(childMarkedAdult.allowed, false);
    assert.ok(childMarkedAdult.reasonCodes.includes('AGE_MINOR_CONTRADICTION'));
    assert.equal(childMarkedAdult.ruleId, 'R-SFG-01');

    const adultMarkedMinor = evaluateProtectionHold(
      makeGovernance({ isMinor: true, safeguardingAssessments: [makeMinorSpecialistAssessment()] }),
      {
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        recordedAge: 25,
        evaluatedAt: EVAL_TIME,
      }
    );
    assert.equal(adultMarkedMinor.allowed, false);
    assert.ok(adultMarkedMinor.reasonCodes.includes('AGE_MINOR_CONTRADICTION'));
  });

  it('requires documented specialist safeguarding assessment for minors (rejects boolean bestInterestCleared alone)', () => {
    const boolOnly = evaluateProtectionHold({
      protectionHold: 'none',
      isMinor: true,
      bestInterestCleared: true,
    });
    assert.equal(boolOnly.allowed, false);
    assert.ok(boolOnly.reasonCodes.includes('SPECIALIST_SAFEGUARDING_REQUIRED'));

    const nonSpecialist = evaluateSafeguardingAssessments({
      assessments: [makeAssessment({ recordedAge: 11, isMinor: true, isSpecialistAssessment: false })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 11,
      declaredIsMinor: true,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(nonSpecialist.allowed, false);
    assert.ok(nonSpecialist.reasonCodes.includes('SPECIALIST_SAFEGUARDING_REQUIRED'));

    const validSpecialist = evaluateSafeguardingAssessments({
      assessments: [makeMinorSpecialistAssessment()],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 12,
      declaredIsMinor: true,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(validSpecialist.allowed, true);
  });

  it('blocks expired, conflicting, uncertain, review-required, and future-dated assessments', () => {
    const exactExpiry = evaluateSafeguardingAssessments({
      assessments: [makeAssessment({ validUntil: EVAL_TIME })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      declaredIsMinor: false,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(exactExpiry.allowed, false);
    assert.ok(exactExpiry.reasonCodes.includes('SAFEGUARDING_ASSESSMENT_EXPIRED'));

    const conflicting = evaluateSafeguardingAssessments({
      assessments: [
        makeAssessment({ id: 'SFG-1', protectionHold: 'none', riskLevel: 'low' }),
        makeAssessment({ id: 'SFG-2', protectionHold: 'active', riskLevel: 'elevated' }),
      ],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      declaredIsMinor: false,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(conflicting.allowed, false);
    assert.ok(conflicting.reasonCodes.includes('SAFEGUARDING_CONFLICTING'));
    assert.ok(conflicting.reasonCodes.includes('PROTECTION_HOLD_ACTIVE'));

    const futureAssessed = evaluateSafeguardingAssessments({
      assessments: [makeAssessment({ assessedAt: '2026-04-01T00:00:00.000Z' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      declaredIsMinor: false,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(futureAssessed.allowed, false);
    assert.ok(futureAssessed.reasonCodes.includes('SAFEGUARDING_FUTURE_TIMESTAMP'));

    const uncertain = evaluateSafeguardingAssessments({
      assessments: [makeAssessment({ status: 'uncertain' })],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      declaredIsMinor: false,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(uncertain.allowed, false);
    assert.ok(uncertain.reasonCodes.includes('SAFEGUARDING_UNCERTAIN'));
  });
});

describe('FL-002G — Safety precedence, admin bypass prevention, and family confidentiality', () => {
  it('blocks progression and admin bypass when protection hold is active despite 4/4 verification and valid consent', () => {
    const heldAssessment = makeAssessment({ protectionHold: 'active', riskLevel: 'low' });
    const heldCase = makeCase({
      governance: makeGovernance({
        protectionHold: 'active',
        safeguardingAssessments: [heldAssessment],
      }),
    });
    const verifiedMatch = makeVerifiedMatch();

    const adminVerify = evaluateMatchVerification({
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: heldCase.governance,
      proposedByUserId: 'Proposer-Zero',
      caseRecord: heldCase,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(adminVerify.allowed, false);
    assert.ok(adminVerify.reasonCodes.includes('PROTECTION_HOLD_ACTIVE'));

    const adminReunite = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      caseRecord: heldCase,
      matchRecord: verifiedMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(adminReunite.allowed, false);
    assert.ok(adminReunite.reasonCodes.includes('PROTECTION_HOLD_ACTIVE'));

    const adminTransition = evaluateCaseTransition({
      fromStatus: 'Located',
      toStatus: 'Reunited',
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      governance: makeGovernance(), // spoofed clean hint ignored
      caseRecord: heldCase,
      matchRecord: verifiedMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(adminTransition.allowed, false);
    assert.ok(adminTransition.reasonCodes.includes('PROTECTION_HOLD_ACTIVE'));
  });

  it('denies self-declared safeguarding_review requests from bypassing protection holds or assignment', () => {
    const heldGov = makeGovernance({
      protectionHold: 'active',
      safeguardingAssessments: [makeAssessment({ protectionHold: 'active' })],
    });

    const assignedBypass = evaluateDisclosure({
      field: 'match_candidate',
      actorRole: 'admin',
      governance: heldGov,
      isAssigned: true,
      purpose: 'safeguarding_review',
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(assignedBypass.allowed, false);
    assert.equal(assignedBypass.code, 'DISCLOSURE_BLOCKED_SAFETY');

    const unassignedBypass = evaluateDisclosure({
      field: 'match_candidate',
      actorRole: 'admin',
      governance: makeGovernance(),
      isAssigned: false,
      purpose: 'safeguarding_review',
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(unassignedBypass.allowed, false);
    assert.equal(unassignedBypass.code, 'DISCLOSURE_DENIED_SCOPE');
  });

  it('preserves family confidentiality restrictions even when valid purpose-specific consent records exist', () => {
    const gov = makeGovernance();

    for (const field of ['location', 'match_candidate'] as const) {
      const res = evaluateDisclosure({
        field,
        actorRole: 'family',
        governance: gov,
        isOwner: true,
        purpose: field === 'location' ? 'reunification_coordination' : 'case_review',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        recordedAge: 30,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(res.allowed, false);
      assert.equal(res.code, 'DISCLOSURE_DENIED_PENDING_FL002G');
    }

    const contactRes = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'family',
      governance: gov,
      isOwner: true,
      purpose: 'safe_contact_facilitation',
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 30,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(contactRes.allowed, false);
    assert.equal(contactRes.code, 'DISCLOSURE_DENIED_ROLE');
  });

  it('produces identical deterministic outputs for identical inputs and evaluation timestamps', () => {
    const caseRecord = makeCase();
    const matchRecord = makeVerifiedMatch();
    const input = {
      fromStatus: 'Located' as const,
      toStatus: 'Reunited' as const,
      actorRole: 'caseworker' as const,
      actorId: 'Admin-Delta',
      governance: makeGovernance(),
      caseRecord,
      matchRecord,
      evaluatedAt: EVAL_TIME,
    };

    const runA = evaluateCaseTransition(input);
    const runB = evaluateCaseTransition(input);
    assert.deepEqual(runA, runB);
    assert.equal(runA.allowed, true);
    assert.equal(runA.rulesVersion, RULES_VERSION);
  });
});
