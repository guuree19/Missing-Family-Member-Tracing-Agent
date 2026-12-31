/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  AuthorizationContext,
  CaseRecord,
  CaseUpdateRecord,
  ConsentPurpose,
  ConsentRecord,
  EvidenceRecord,
  MatchRecord,
  SafeguardingAssessmentRecord,
  SafetyGovernanceState,
  VerificationChecklist,
} from '../src/shared/types.ts';
import {
  evaluateContactFacilitated,
  evaluateContactFacilitationAuthorization,
  evaluateReunificationAuthorization,
  evaluateVerifiedIdentityEvidence,
  projectCaseDTO,
  projectMatchDTO,
  toInternalCaseDTO,
  toPublicCaseDTO,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService } from '../server/services/workflowService.ts';
import { createInMemoryTestFixtureHarness } from '../server/storage/inMemoryStorage.ts';

const CASE_ID = 'TR-DEMO-7001';
const MATCH_ID = 'M-DEMO-7001';
const SUBJECT_ID = 'SUBJ-DEMO-7001';
const EVAL_TIME = '2026-03-10T12:00:00.000Z';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

function makeConsent(purpose: ConsentPurpose, overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    id: `CNS-7001-${purpose}`,
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    purpose,
    permittedAction: `${purpose}_action`,
    status: 'granted',
    grantedAt: '2026-03-01T08:00:00.000Z',
    expiresAt: '2026-09-01T00:00:00.000Z',
    recordedByActorId: 'Recorder-J3',
    evidenceRef: `EVD-CNS-${purpose}`,
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeSafeguarding(
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return {
    id: 'SFG-7001-1',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-03-01T09:00:00.000Z',
    assessorId: 'Reviewer-J3',
    evidenceRef: 'EVD-SFG-7001',
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2026-09-01T00:00:00.000Z',
    recordedAge: 34,
    isMinor: false,
    isDemoData: true,
    ...overrides,
  };
}

function makeFullGovernance(overrides: Partial<SafetyGovernanceState> = {}): SafetyGovernanceState {
  return {
    consentStatus: 'granted',
    protectionHold: 'none',
    riskAssessment: 'low',
    isMinor: false,
    bestInterestCleared: true,
    safeContactVerified: true,
    independentReviewerApproved: 'approved',
    independentReviewerId: 'Reviewer-J3',
    contactFacilitationAuthorizedBy: 'Contact-Approver-J3',
    reunificationAuthorizedBy: 'Reunification-Approver-J3',
    disclosureAuthorizedBy: 'Disclosure-Approver-J3',
    consentRecords: [
      makeConsent('identity_verification'),
      makeConsent('contact_facilitation'),
      makeConsent('information_disclosure'),
    ],
    safeguardingAssessments: [makeSafeguarding()],
    ...overrides,
  };
}

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: SUBJECT_ID,
    label: 'Case J3 (Fictional)',
    age: 34,
    gender: 'Female',
    regionPlaceholder: 'Sector North (Fictional)',
    lastKnownLocationPlaceholder: 'SENSITIVE-LAST-KNOWN-LOC-J3',
    currentLocationPlaceholder: 'SENSITIVE-CURRENT-LOC-J3',
    dateMissing: '2026-02-20',
    reasonPlaceholder: 'Displacement scenario (Fictional)',
    notesPlaceholder: 'INTERNAL-NOTES-J3',
    status: 'Active',
    registeredAt: '2026-03-01T07:00:00.000Z',
    inquirerLabel: 'SENSITIVE-INQUIRER-NAME-J3',
    inquirerRelationPlaceholder: 'SENSITIVE-RELATION-J3',
    inquirerContactPlaceholder: 'SENSITIVE-CONTACT-J3',
    accessCodeHash: 'NEVER-EXPOSE-HASH-J3',
    supportingDocumentLabel: 'SENSITIVE-EVIDENCE-DOC-LABEL-J3',
    governance: makeFullGovernance(),
    ownerActorIds: ['Owner-J3'],
    assignedReviewerIds: ['Verifier-J3', 'Reviewer-J3', 'Admin-J3', 'Recorder-J3'],
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: MATCH_ID,
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    candidateLabel: 'CANDIDATE-LABEL-J3',
    candidateNotesPlaceholder: 'CANDIDATE-NOTES-J3',
    status: 'Verified',
    proposedByUserId: 'Proposer-J3',
    proposedAt: '2026-03-02T09:00:00.000Z',
    verifiedByUserId: 'Verifier-J3',
    verifiedAt: '2026-03-03T10:00:00.000Z',
    verificationNotes: 'VERIFICATION-NOTES-J3',
    identityEvidenceRef: 'EVD-ID-7001',
    contactFacilitationAuthorizedAt: '2026-03-04T10:00:00.000Z',
    contactFacilitatedAt: '2026-03-05T10:00:00.000Z',
    contactFacilitatedBy: 'Facilitator-J3',
    contactOutcomeEvidenceRef: 'EVD-CNT-7001',
    reunificationOutcomeConfirmedAt: '2026-03-06T10:00:00.000Z',
    reunificationOutcomeEvidenceRef: 'EVD-REU-7001',
    checklist: { ...FULL_CHECKLIST },
    governance: makeFullGovernance(),
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

const SAMPLE_UPDATES: CaseUpdateRecord[] = [
  {
    id: 'UPD-7001-PUB',
    caseId: CASE_ID,
    createdAt: '2026-03-02T10:00:00.000Z',
    authorId: 'Verifier-J3',
    authorLabel: 'Staff Label Hidden',
    visibility: 'family_safe',
    message: 'LEAKED-FREE-TEXT-CANDIDATE-INFO',
    statusChangedTo: 'Active',
  },
  {
    id: 'UPD-7001-INT',
    caseId: CASE_ID,
    createdAt: '2026-03-02T11:00:00.000Z',
    authorId: 'Verifier-J3',
    authorLabel: 'Staff Internal',
    visibility: 'internal',
    message: 'INTERNAL-ONLY-UPDATE-TEXT',
  },
];

function makeEvidence(
  id: string,
  evidenceType: EvidenceRecord['evidenceType'],
  overrides: Partial<EvidenceRecord> = {}
): EvidenceRecord {
  return {
    id,
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    evidenceType,
    recordedByActorId: 'Recorder-J3',
    recordedAt: '2026-03-01T08:00:00.000Z',
    verificationStatus: 'verified',
    verifiedByActorId: 'Reviewer-J3',
    verifiedAt: '2026-03-01T08:30:00.000Z',
    version: 2,
    isDemoData: true,
    ...overrides,
  };
}

async function seedServiceHarness(initialTime = '2026-03-05T10:00:00.000Z') {
  let currentNow = initialTime;
  const harness = createInMemoryTestFixtureHarness();
  const storage = harness.storage;

  await harness.seed(async (tx) => {
    await tx.cases.save(
      makeCase({
        governance: {
          consentStatus: 'granted',
          protectionHold: 'none',
          riskAssessment: 'low',
          isMinor: false,
          bestInterestCleared: true,
          safeContactVerified: true,
          independentReviewerApproved: 'approved',
          independentReviewerId: 'Reviewer-J3',
          contactFacilitationAuthorizedBy: 'Contact-Approver-J3',
          reunificationAuthorizedBy: 'Reunification-Approver-J3',
          disclosureAuthorizedBy: 'Disclosure-Approver-J3',
        },
      })
    );
    await tx.participants.save({
      id: 'PRT-J3-01',
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      role: 'missing_person',
      labelPlaceholder: 'PRIVATE-J3-01',
      recordedAge: 34,
      isMinor: false,
      registeredAt: '2026-03-01T07:00:00.000Z',
      registeredByActorId: 'Admin-J3',
      version: 1,
      isDemoData: true,
    });

    await tx.matches.save(
      makeMatch({
        status: 'Pending Verification',
        verifiedByUserId: undefined,
        verifiedAt: undefined,
        identityEvidenceRef: undefined,
        contactFacilitationAuthorizedAt: undefined,
        contactFacilitatedAt: undefined,
        contactFacilitatedBy: undefined,
        contactOutcomeEvidenceRef: undefined,
        reunificationOutcomeConfirmedAt: undefined,
        reunificationOutcomeEvidenceRef: undefined,
        governance: {
          consentStatus: 'granted',
          protectionHold: 'none',
          riskAssessment: 'low',
          isMinor: false,
          bestInterestCleared: true,
          safeContactVerified: true,
          independentReviewerApproved: 'approved',
          independentReviewerId: 'Reviewer-J3',
          contactFacilitationAuthorizedBy: 'Contact-Approver-J3',
          reunificationAuthorizedBy: 'Reunification-Approver-J3',
          disclosureAuthorizedBy: 'Disclosure-Approver-J3',
        },
      })
    );

    await tx.evidence.append(makeEvidence('EVD-CNS-IDV', 'consent_evidence'));
    await tx.evidence.append(makeEvidence('EVD-CNS-CNT', 'consent_evidence'));
    await tx.evidence.append(makeEvidence('EVD-CNS-DSC', 'consent_evidence'));
    await tx.evidence.append(makeEvidence('EVD-SFG-7001', 'safeguarding_evidence'));
    await tx.evidence.append(
      makeEvidence('EVD-ID-7001', 'identity_reference', { matchId: MATCH_ID })
    );
    await tx.evidence.append(
      makeEvidence('EVD-CNT-7001', 'contact_outcome', { matchId: MATCH_ID })
    );
    await tx.evidence.append(
      makeEvidence('EVD-REU-7001', 'reunification_outcome', { matchId: MATCH_ID })
    );

    await tx.consents.append(
      makeConsent('identity_verification', { evidenceRef: 'EVD-CNS-IDV' })
    );
    await tx.consents.append(
      makeConsent('contact_facilitation', { evidenceRef: 'EVD-CNS-CNT' })
    );
    await tx.consents.append(
      makeConsent('information_disclosure', { evidenceRef: 'EVD-CNS-DSC' })
    );
    await tx.safeguarding.append(makeSafeguarding({ evidenceRef: 'EVD-SFG-7001' }));
  });

  const service = createWorkflowService({
    storage,
    clock: () => currentNow,
  });

  return {
    storage,
    harness,
    service,
    setNow: (iso: string) => {
      currentNow = iso;
    },
  };
}

describe('FL-002J.3 — Rules version and temporal integrity (M-2)', () => {
  it('stamps decisions with the current RULES_VERSION (updated in FL-002J.8)', () => {
    assert.equal(RULES_VERSION, '2026-12-30.fl002j8.v1');
    const decision = evaluateVerifiedIdentityEvidence(makeMatch(), makeCase(), CASE_ID, MATCH_ID, {
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(decision.allowed, true);
    assert.equal(decision.rulesVersion, '2026-12-30.fl002j8.v1');
  });

  it('rejects malformed evaluatedAt and future-dated milestone timestamps', () => {
    const baseCase = makeCase();

    const malformedEval = evaluateVerifiedIdentityEvidence(makeMatch(), baseCase, CASE_ID, MATCH_ID, {
      evaluatedAt: 'not-a-timestamp',
    });
    assert.equal(malformedEval.allowed, false);
    assert.ok(malformedEval.reasonCodes.includes('EVALUATION_TIME_INVALID'));

    const futureProposed = evaluateVerifiedIdentityEvidence(
      makeMatch({ proposedAt: '2026-03-11T00:00:00.000Z' }),
      baseCase,
      CASE_ID,
      MATCH_ID,
      { evaluatedAt: EVAL_TIME }
    );
    assert.equal(futureProposed.allowed, false);
    assert.ok(futureProposed.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));

    const futureVerified = evaluateVerifiedIdentityEvidence(
      makeMatch({ verifiedAt: '2026-03-11T00:00:00.000Z' }),
      baseCase,
      CASE_ID,
      MATCH_ID,
      { evaluatedAt: EVAL_TIME }
    );
    assert.equal(futureVerified.allowed, false);
    assert.ok(futureVerified.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));

    const futureContactAuth = evaluateContactFacilitationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Verifier-J3',
      caseRecord: baseCase,
      matchRecord: makeMatch({ contactFacilitationAuthorizedAt: '2026-03-11T00:00:00.000Z' }),
      expectedCaseId: CASE_ID,
      expectedMatchId: MATCH_ID,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(futureContactAuth.allowed, false);
    assert.ok(futureContactAuth.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));

    const futureContactFacilitated = evaluateContactFacilitated({
      actorRole: 'caseworker',
      actorId: 'Verifier-J3',
      caseRecord: baseCase,
      matchRecord: makeMatch({ contactFacilitatedAt: '2026-03-11T00:00:00.000Z' }),
      expectedCaseId: CASE_ID,
      expectedMatchId: MATCH_ID,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(futureContactFacilitated.allowed, false);
    assert.ok(futureContactFacilitated.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));

    const futureReunification = evaluateReunificationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Verifier-J3',
      caseRecord: baseCase,
      matchRecord: makeMatch({ reunificationOutcomeConfirmedAt: '2026-03-11T00:00:00.000Z' }),
      expectedCaseId: CASE_ID,
      expectedMatchId: MATCH_ID,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(futureReunification.allowed, false);
    assert.ok(futureReunification.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));
  });

  it('enforces cross-milestone chronology across registeredAt -> proposedAt -> verifiedAt -> authorized -> facilitated -> reunited', () => {
    const baseCase = makeCase();

    const proposedBeforeCase = evaluateVerifiedIdentityEvidence(
      makeMatch({ proposedAt: '2026-02-28T00:00:00.000Z' }),
      baseCase,
      CASE_ID,
      MATCH_ID,
      { evaluatedAt: EVAL_TIME }
    );
    assert.equal(proposedBeforeCase.allowed, false);
    assert.ok(proposedBeforeCase.reasonCodes.includes('EVIDENCE_TIMELINE_INVALID'));

    const verifiedBeforeProposed = evaluateVerifiedIdentityEvidence(
      makeMatch({ verifiedAt: '2026-03-02T08:00:00.000Z' }),
      baseCase,
      CASE_ID,
      MATCH_ID,
      { evaluatedAt: EVAL_TIME }
    );
    assert.equal(verifiedBeforeProposed.allowed, false);
    assert.ok(verifiedBeforeProposed.reasonCodes.includes('EVIDENCE_TIMELINE_INVALID'));

    const authBeforeVerified = evaluateContactFacilitationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Verifier-J3',
      caseRecord: baseCase,
      matchRecord: makeMatch({ contactFacilitationAuthorizedAt: '2026-03-03T09:00:00.000Z' }),
      expectedCaseId: CASE_ID,
      expectedMatchId: MATCH_ID,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(authBeforeVerified.allowed, false);
    assert.ok(authBeforeVerified.reasonCodes.includes('EVIDENCE_TIMELINE_INVALID'));

    const facilitatedBeforeAuth = evaluateContactFacilitated({
      actorRole: 'caseworker',
      actorId: 'Verifier-J3',
      caseRecord: baseCase,
      matchRecord: makeMatch({
        contactFacilitationAuthorizedAt: '2026-03-05T12:00:00.000Z',
        contactFacilitatedAt: '2026-03-05T10:00:00.000Z',
      }),
      expectedCaseId: CASE_ID,
      expectedMatchId: MATCH_ID,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(facilitatedBeforeAuth.allowed, false);
    assert.ok(facilitatedBeforeAuth.reasonCodes.includes('EVIDENCE_TIMELINE_INVALID'));

    const reunBeforeFacilitated = evaluateReunificationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Verifier-J3',
      caseRecord: baseCase,
      matchRecord: makeMatch({
        reunificationOutcomeConfirmedAt: '2026-03-04T12:00:00.000Z',
      }),
      expectedCaseId: CASE_ID,
      expectedMatchId: MATCH_ID,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(reunBeforeFacilitated.allowed, false);
    assert.ok(reunBeforeFacilitated.reasonCodes.includes('EVIDENCE_TIMELINE_INVALID'));
  });

  it('rejects future-dated records and evidence relative to authoritative server clock in WorkflowService', async () => {
    const { harness, service, setNow } = await seedServiceHarness('2026-03-01T07:30:00.000Z');

    // verifyEvidence before recordedAt is rejected.
    await harness.seed(async (tx) => {
      await tx.evidence.append(
        makeEvidence('EVD-FUTURE-1', 'identity_reference', {
          matchId: MATCH_ID,
          recordedAt: '2026-03-02T00:00:00.000Z',
          verificationStatus: 'pending',
          verifiedByActorId: undefined,
          verifiedAt: undefined,
          version: 1,
        })
      );
    });
    const earlyVerify = await service.verifyEvidence({
      actor: { actorId: 'Reviewer-J3', actorRole: 'caseworker' },
      evidenceId: 'EVD-FUTURE-1',
      status: 'verified',
      expectedVersion: 1,
    });
    assert.equal(earlyVerify.allowed, false);
    assert.ok(earlyVerify.decision.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));

    // verifyMatch before match.proposedAt is rejected.
    setNow('2026-03-02T08:00:00.000Z');
    const earlyMatch = await service.verifyMatch({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-ID-7001',
    });
    assert.equal(earlyMatch.allowed, false);
    assert.ok(earlyMatch.decision.reasonCodes.includes('FUTURE_TIMESTAMP_INVALID'));
  });
});

describe('FL-002J.3 — Revoked evidence blocks downstream actions while preserving history', () => {
  it('blocks contact authorization, contact facilitation, Located, and Reunited after identity_reference revocation', async () => {
    const { storage, service, setNow } = await seedServiceHarness('2026-03-03T10:00:00.000Z');

    const verified = await service.verifyMatch({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-ID-7001',
      expectedMatchVersion: 1,
    });
    assert.equal(verified.allowed, true);
    assert.equal(verified.data?.identityEvidenceRef, 'EVD-ID-7001');

    // Revoke identity_reference evidence after match verification.
    setNow('2026-03-03T11:00:00.000Z');
    const revoked = await service.verifyEvidence({
      actor: { actorId: 'Admin-J3', actorRole: 'admin' },
      evidenceId: 'EVD-ID-7001',
      status: 'revoked',
      expectedVersion: 2,
      reasonCode: 'REVOKED_FOR_REVIEW',
    });
    assert.equal(revoked.allowed, true);
    assert.equal(revoked.data?.verificationStatus, 'revoked');
    // Historical verification metadata remains preserved.
    assert.equal(revoked.data?.verifiedByActorId, 'Reviewer-J3');
    assert.equal(revoked.data?.verifiedAt, '2026-03-01T08:30:00.000Z');

    // Historical match verification record remains intact.
    const storedMatch = await storage.matches.getById(MATCH_ID);
    assert.equal(storedMatch?.status, 'Verified');
    assert.equal(storedMatch?.verifiedByUserId, 'Verifier-J3');
    assert.equal(storedMatch?.identityEvidenceRef, 'EVD-ID-7001');

    // Subsequent downstream actions must all fail closed with EVIDENCE_UNVERIFIED.
    setNow('2026-03-04T10:00:00.000Z');
    const contactAuth = await service.authorizeContactFacilitation({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      expectedMatchVersion: storedMatch?.version,
    });
    assert.equal(contactAuth.allowed, false);
    assert.ok(contactAuth.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));

    const located = await service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Located',
      matchId: MATCH_ID,
      expectedCaseVersion: 1,
    });
    assert.equal(located.allowed, false);
    assert.ok(located.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));

    const reunited = await service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Reunited',
      matchId: MATCH_ID,
      reunificationOutcomeEvidenceId: 'EVD-REU-7001',
      expectedCaseVersion: 1,
    });
    assert.equal(reunited.allowed, false);
    assert.ok(reunited.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));
  });

  it('blocks contact facilitation and reunification when contact_outcome or disclosure evidence is revoked', async () => {
    const { service, setNow } = await seedServiceHarness('2026-03-03T10:00:00.000Z');

    assert.equal(
      (
        await service.verifyMatch({
          actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
          caseId: CASE_ID,
          matchId: MATCH_ID,
          identityEvidenceId: 'EVD-ID-7001',
        })
      ).allowed,
      true
    );

    setNow('2026-03-04T10:00:00.000Z');
    assert.equal(
      (
        await service.authorizeContactFacilitation({
          actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
          caseId: CASE_ID,
          matchId: MATCH_ID,
        })
      ).allowed,
      true
    );

    // Revoke contact_outcome and information_disclosure consent evidence.
    setNow('2026-03-04T12:00:00.000Z');
    assert.equal(
      (
        await service.verifyEvidence({
          actor: { actorId: 'Admin-J3', actorRole: 'admin' },
          evidenceId: 'EVD-CNT-7001',
          status: 'revoked',
          expectedVersion: 2,
          reasonCode: 'CONTACT_EVIDENCE_WITHDRAWN',
        })
      ).allowed,
      true
    );
    assert.equal(
      (
        await service.verifyEvidence({
          actor: { actorId: 'Admin-J3', actorRole: 'admin' },
          evidenceId: 'EVD-CNS-DSC',
          status: 'revoked',
          expectedVersion: 2,
          reasonCode: 'CONSENT_EVIDENCE_REVOKED',
        })
      ).allowed,
      true
    );

    setNow('2026-03-05T10:00:00.000Z');
    const cfd = await service.recordContactFacilitated({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      contactOutcomeEvidenceId: 'EVD-CNT-7001',
    });
    assert.equal(cfd.allowed, false);
    assert.ok(cfd.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));

    const locDisclosure = await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Verifier-J3', actorRole: 'caseworker' },
      caseId: CASE_ID,
      field: 'location',
      purpose: 'reunification_coordination',
    });
    assert.equal(locDisclosure.allowed, false);
    assert.ok(locDisclosure.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));
  });
});

describe('FL-002J.3 — DTO confidentiality and public DTO cleanup (M-6)', () => {
  it('excludes sensitive evidence metadata, locations, contact details, and reviewer IDs from public/family/volunteer DTOs even with full consent', () => {
    const record = makeCase();
    const familyCtx: AuthorizationContext = {
      actorId: 'Owner-J3',
      actorRole: 'family',
      targetCaseId: CASE_ID,
      purpose: 'status_check',
      evaluatedAt: EVAL_TIME,
    };
    const volunteerCtx: AuthorizationContext = {
      actorId: 'Recorder-J3',
      actorRole: 'volunteer',
      targetCaseId: CASE_ID,
      purpose: 'status_check',
      evaluatedAt: EVAL_TIME,
    };

    const pubDto = toPublicCaseDTO(record, SAMPLE_UPDATES, familyCtx);
    assert.ok(pubDto);
    const pubJson = JSON.stringify(pubDto);
    for (const key of [
      'supportingDocumentLabel',
      'currentLocationPlaceholder',
      'lastKnownLocationPlaceholder',
      'inquirerLabel',
      'inquirerRelationPlaceholder',
      'inquirerContactPlaceholder',
      'assignedReviewerIds',
    ]) {
      assert.equal(key in pubDto, false, `PublicCaseDTO must not include ${key}`);
    }
    assert.ok(!pubJson.includes('SENSITIVE-'));
    assert.ok(!pubJson.includes('LEAKED-FREE-TEXT-CANDIDATE-INFO'));

    const famProj = projectCaseDTO(record, SAMPLE_UPDATES, familyCtx);
    assert.equal(famProj.allowed, true);
    assert.ok(famProj.dto);
    assert.equal('supportingDocumentLabel' in famProj.dto, false);
    assert.equal('currentLocationPlaceholder' in famProj.dto, false);
    assert.equal('lastKnownLocationPlaceholder' in famProj.dto, false);
    assert.equal('inquirerLabel' in famProj.dto, false);
    assert.equal('inquirerRelationPlaceholder' in famProj.dto, false);
    assert.equal('assignedReviewerIds' in famProj.dto, false);

    const volProj = projectCaseDTO(record, SAMPLE_UPDATES, volunteerCtx);
    assert.equal(volProj.allowed, true);
    assert.ok(volProj.dto);
    assert.equal('supportingDocumentLabel' in volProj.dto, false);
    assert.equal('currentLocationPlaceholder' in volProj.dto, false);
    assert.equal('lastKnownLocationPlaceholder' in volProj.dto, false);
    assert.equal('inquirerLabel' in volProj.dto, false);
    assert.equal('inquirerRelationPlaceholder' in volProj.dto, false);
    assert.equal('assignedReviewerIds' in volProj.dto, false);
  });

  it('gates supportingDocumentLabel, location, inquirerLabel, relationship, and assignedReviewerIds on staff DTOs by role, assignment, purpose, consent, and safeguarding', () => {
    const record = makeCase();

    // status_check exposes NONE of the sensitive fields.
    const statusCheckProj = projectCaseDTO(record, SAMPLE_UPDATES, {
      actorId: 'Verifier-J3',
      actorRole: 'caseworker',
      targetCaseId: CASE_ID,
      purpose: 'status_check',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(statusCheckProj.allowed, true);
    assert.ok(statusCheckProj.dto);
    for (const key of [
      'lastKnownLocationPlaceholder',
      'currentLocationPlaceholder',
      'inquirerLabel',
      'inquirerRelationPlaceholder',
      'inquirerContactPlaceholder',
      'supportingDocumentLabel',
      'assignedReviewerIds',
      'notesPlaceholder',
    ]) {
      assert.equal(key in statusCheckProj.dto, false, `status_check must withhold ${key}`);
    }

    const registeredParticipants = [
      {
        id: 'PRT-J3-DTO',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        role: 'missing_person' as const,
        labelPlaceholder: 'PRIVATE-J3-DTO',
        recordedAge: 34,
        isMinor: false,
        registeredAt: '2026-03-01T07:00:00.000Z',
        registeredByActorId: 'Admin-J3',
        version: 1,
        isDemoData: true as const,
      },
    ];

    // reunification_coordination with registered participants and full consent/safeguarding exposes
    // location, inquirer/contact, and supportingDocumentLabel, while withholding internal notes
    // and assignedReviewerIds (case_review/safeguarding_review only).
    const reunProj = projectCaseDTO(
      record,
      SAMPLE_UPDATES,
      {
        actorId: 'Verifier-J3',
        actorRole: 'caseworker',
        targetCaseId: CASE_ID,
        purpose: 'reunification_coordination',
        evaluatedAt: EVAL_TIME,
      },
      registeredParticipants
    );
    assert.equal(reunProj.allowed, true);
    assert.ok(reunProj.dto);
    assert.equal('lastKnownLocationPlaceholder' in reunProj.dto, true);
    assert.equal('currentLocationPlaceholder' in reunProj.dto, true);
    assert.equal('inquirerLabel' in reunProj.dto, true);
    assert.equal('inquirerRelationPlaceholder' in reunProj.dto, true);
    assert.equal('inquirerContactPlaceholder' in reunProj.dto, true);
    assert.equal('supportingDocumentLabel' in reunProj.dto, true);
    assert.equal('assignedReviewerIds' in reunProj.dto, false);
    assert.equal('notesPlaceholder' in reunProj.dto, false);

    // case_review with registered participants and full consent/safeguarding exposes
    // supportingDocumentLabel and assignedReviewerIds, while withholding location and contact fields.
    const reviewProj = projectCaseDTO(
      record,
      SAMPLE_UPDATES,
      {
        actorId: 'Admin-J3',
        actorRole: 'admin',
        targetCaseId: CASE_ID,
        purpose: 'case_review',
        evaluatedAt: EVAL_TIME,
      },
      registeredParticipants
    );
    assert.equal(reviewProj.allowed, true);
    assert.ok(reviewProj.dto);
    assert.equal('supportingDocumentLabel' in reviewProj.dto, true);
    assert.equal('assignedReviewerIds' in reviewProj.dto, true);
    assert.equal('lastKnownLocationPlaceholder' in reviewProj.dto, false);
    assert.equal('inquirerLabel' in reviewProj.dto, false);
    assert.equal('inquirerRelationPlaceholder' in reviewProj.dto, false);

    // Missing disclosureAuthorizedBy blocks supportingDocumentLabel, location, and inquirer/contact.
    const noDisclosureAuthCase = makeCase({
      governance: makeFullGovernance({ disclosureAuthorizedBy: undefined }),
    });
    const noAuthProj = projectCaseDTO(noDisclosureAuthCase, SAMPLE_UPDATES, {
      actorId: 'Admin-J3',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'reunification_coordination',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(noAuthProj.allowed, true);
    assert.ok(noAuthProj.dto);
    assert.equal('supportingDocumentLabel' in noAuthProj.dto, false);
    assert.equal('lastKnownLocationPlaceholder' in noAuthProj.dto, false);
    assert.equal('inquirerLabel' in noAuthProj.dto, false);
    assert.equal('inquirerRelationPlaceholder' in noAuthProj.dto, false);

    // Active protection hold blocks ALL sensitive fields even for assigned admin declaring safeguarding_review.
    const heldCase = makeCase({
      governance: makeFullGovernance({
        protectionHold: 'active',
        safeguardingAssessments: [makeSafeguarding({ protectionHold: 'active' })],
      }),
    });
    const heldProj = projectCaseDTO(heldCase, SAMPLE_UPDATES, {
      actorId: 'Admin-J3',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'safeguarding_review',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(heldProj.allowed, true);
    assert.ok(heldProj.dto);
    for (const key of [
      'lastKnownLocationPlaceholder',
      'currentLocationPlaceholder',
      'inquirerLabel',
      'inquirerRelationPlaceholder',
      'inquirerContactPlaceholder',
      'supportingDocumentLabel',
      'assignedReviewerIds',
    ]) {
      assert.equal(key in heldProj.dto, false, `active hold must withhold ${key}`);
    }

    // Missing evaluatedAt blocks sensitive fields even for assigned admin.
    const noEvalProj = projectCaseDTO(record, SAMPLE_UPDATES, {
      actorId: 'Admin-J3',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'case_review',
    });
    assert.equal(noEvalProj.allowed, true);
    assert.ok(noEvalProj.dto);
    assert.equal('supportingDocumentLabel' in noEvalProj.dto, false);
    assert.equal('assignedReviewerIds' in noEvalProj.dto, false);
  });

  it('fails closed on missing, invalid, or spoofed AuthorizationContext', () => {
    const record = makeCase();
    const match = makeMatch();

    assert.equal(toPublicCaseDTO(record, SAMPLE_UPDATES, undefined), null);
    assert.equal(projectCaseDTO(record, SAMPLE_UPDATES, undefined).allowed, false);
    assert.equal(projectMatchDTO(match, undefined, record).allowed, false);
    assert.throws(() => toInternalCaseDTO(record, SAMPLE_UPDATES, undefined));

    const spoofedUnassigned: AuthorizationContext = {
      actorId: 'Unassigned-Admin',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      isAssigned: true,
      isOwner: true,
      purpose: 'safeguarding_review',
      evaluatedAt: EVAL_TIME,
    };
    assert.equal(toPublicCaseDTO(record, SAMPLE_UPDATES, spoofedUnassigned), null);
    assert.equal(projectCaseDTO(record, SAMPLE_UPDATES, spoofedUnassigned).allowed, false);
    assert.equal(projectMatchDTO(match, spoofedUnassigned, record).allowed, false);
    assert.throws(() => toInternalCaseDTO(record, SAMPLE_UPDATES, spoofedUnassigned));
  });
});
