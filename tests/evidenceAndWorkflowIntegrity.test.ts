/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * FL-002J.2 regression tests covering findings M-1, M-3, M-4, M-7, and
 * action/record-bound audit enforcement. Uses purely fictional data only.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateCaseTransition } from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService } from '../server/services/workflowService.ts';
import { StorageIntegrityError } from '../server/storage/errors.ts';
import {
  createInMemoryTestFixtureHarness,
  executeWorkflowTransaction,
} from '../server/storage/inMemoryStorage.ts';
import type {
  CaseRecord,
  EvidenceRecord,
  MatchRecord,
  RuleDecision,
} from '../src/shared/types.ts';

const CASE_ID = 'TR-DEMO-J2-01';
const CASE_ID_2 = 'TR-DEMO-J2-02';
const MINOR_CASE_ID = 'TR-DEMO-J2-MINOR';
const SUBJECT_ID = 'Subject-J2-01';
const SUBJECT_ID_2 = 'Subject-J2-02';
const MINOR_SUBJECT_ID = 'Subject-J2-MINOR';
const MATCH_ID = 'MAT-DEMO-J2-01';
const MATCH_ID_2 = 'MAT-DEMO-J2-02';

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: SUBJECT_ID,
    label: 'Person J2 (Demo)',
    age: 30,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector J2 (Fictional)',
    lastKnownLocationPlaceholder: 'Transit J2 (Fictional)',
    currentLocationPlaceholder: 'Shelter J2 (Fictional)',
    dateMissing: '2026-01-10',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Internal placeholder note',
    status: 'Active',
    registeredAt: '2026-01-11T00:00:00.000Z',
    inquirerLabel: 'Family J2 (Demo)',
    inquirerRelationPlaceholder: 'Relative (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-J2-PLACEHOLDER',
    governance: {
      consentStatus: 'granted',
      protectionHold: 'none',
      riskAssessment: 'low',
      isMinor: false,
      safeContactVerified: true,
      independentReviewerApproved: 'approved',
      independentReviewerId: 'Reviewer-J2',
      contactFacilitationAuthorizedBy: 'Approver-J2',
      reunificationAuthorizedBy: 'Admin-J2',
      disclosureAuthorizedBy: 'Admin-J2',
    },
    ownerActorIds: ['Family-J2'],
    assignedReviewerIds: ['Recorder-J2', 'Reviewer-J2', 'Verifier-J2', 'Admin-J2'],
    isDemoData: true,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: MATCH_ID,
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    candidateLabel: 'Candidate J2 (Demo)',
    candidateNotesPlaceholder: 'Pending human review',
    status: 'Pending Verification',
    proposedByUserId: 'Proposer-J2',
    proposedAt: '2026-01-15T10:00:00.000Z',
    checklist: {
      identityDocumentChecked: true,
      biologicalFeaturesMatched: true,
      photoTokensCrossVerified: true,
      verbalConfirmationSuccess: true,
    },
    governance: {
      consentStatus: 'granted',
      protectionHold: 'none',
      riskAssessment: 'low',
      isMinor: false,
      safeContactVerified: true,
      independentReviewerApproved: 'approved',
      independentReviewerId: 'Reviewer-J2',
      contactFacilitationAuthorizedBy: 'Approver-J2',
      reunificationAuthorizedBy: 'Admin-J2',
      disclosureAuthorizedBy: 'Admin-J2',
    },
    isDemoData: true,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'EVD-J2-DEFAULT',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    evidenceType: 'consent_evidence',
    recordedByActorId: 'Recorder-J2',
    recordedAt: '2026-01-20T09:00:00.000Z',
    verificationStatus: 'pending',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

async function assertStorageError(
  fn: () => Promise<unknown>,
  expectedCode: StorageIntegrityError['code']
): Promise<void> {
  await assert.rejects(fn, (err: unknown) => {
    assert.ok(err instanceof StorageIntegrityError, `Expected StorageIntegrityError, got ${String(err)}`);
    assert.equal(err.code, expectedCode);
    return true;
  });
}

describe('FL-002J.2 (M-1) — Evidence status transition policy & independent review', () => {
  it('forces pending v1 at creation, requires independent review, and treats rejected/revoked as terminal', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    let now = '2026-03-01T10:00:00.000Z';
    const service = createWorkflowService({ storage, clock: () => now });

    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
    });

    // Caller tries to sneak in pre-verified evidence — service strips it and forces pending v1.
    const recorded = await service.recordEvidence({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      record: makeEvidence({
        id: 'EVD-J2-1',
        verificationStatus: 'verified',
        verifiedByActorId: 'Fake-Verifier',
        verifiedAt: '2026-01-20T10:00:00.000Z',
        version: 9,
      }),
    });
    assert.equal(recorded.allowed, true);
    assert.equal(recorded.data?.verificationStatus, 'pending');
    assert.equal(recorded.data?.version, 1);
    assert.equal(recorded.data?.verifiedByActorId, undefined);
    assert.equal(recorded.data?.recordedAt, now);

    // Self-verification by recorder is blocked.
    now = '2026-03-01T11:00:00.000Z';
    const selfVerify = await service.verifyEvidence({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      evidenceId: 'EVD-J2-1',
      status: 'verified',
      expectedVersion: 1,
    });
    assert.equal(selfVerify.allowed, false);
    assert.equal(selfVerify.decision.code, 'INDEPENDENT_REVIEW_REQUIRED');

    // Independent verifier approves pending -> verified.
    const verified = await service.verifyEvidence({
      actor: { actorId: 'Reviewer-J2', actorRole: 'caseworker' },
      evidenceId: 'EVD-J2-1',
      status: 'verified',
      expectedVersion: 1,
    });
    assert.equal(verified.allowed, true);
    assert.equal(verified.data?.version, 2);
    assert.equal(verified.data?.verifiedByActorId, 'Reviewer-J2');
    assert.equal(verified.data?.verifiedAt, now);
    assert.equal(verified.data?.reviewedByActorId, undefined);

    // verified -> pending and verified -> verified are prohibited.
    const backToPending = await service.verifyEvidence({
      actor: { actorId: 'Reviewer-J2', actorRole: 'caseworker' },
      evidenceId: 'EVD-J2-1',
      status: 'pending',
      expectedVersion: 2,
    });
    assert.equal(backToPending.allowed, false);
    assert.equal(backToPending.decision.code, 'INVALID_EVIDENCE_TRANSITION');

    // verified -> revoked preserves historical verifiedByActorId/verifiedAt and sets reviewedByActorId/reviewedAt.
    now = '2026-03-02T09:00:00.000Z';
    const revoked = await service.verifyEvidence({
      actor: { actorId: 'Admin-J2', actorRole: 'admin' },
      evidenceId: 'EVD-J2-1',
      status: 'revoked',
      expectedVersion: 2,
      reasonCode: 'SOURCE_WITHDRAWN',
    });
    assert.equal(revoked.allowed, true);
    assert.equal(revoked.data?.verificationStatus, 'revoked');
    assert.equal(revoked.data?.verifiedByActorId, 'Reviewer-J2');
    assert.equal(revoked.data?.verifiedAt, '2026-03-01T11:00:00.000Z');
    assert.equal(revoked.data?.reviewedByActorId, 'Admin-J2');
    assert.equal(revoked.data?.reviewedAt, now);
    assert.equal(revoked.data?.reviewReasonCode, 'SOURCE_WITHDRAWN');

    // revoked -> verified is permanently blocked in BOTH service and storage layers.
    const reVerifyRevoked = await service.verifyEvidence({
      actor: { actorId: 'Verifier-J2', actorRole: 'caseworker' },
      evidenceId: 'EVD-J2-1',
      status: 'verified',
      expectedVersion: 3,
    });
    assert.equal(reVerifyRevoked.allowed, false);
    assert.equal(reVerifyRevoked.decision.code, 'INVALID_EVIDENCE_TRANSITION');

    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.evidence.updateVerificationStatus('EVD-J2-1', {
            verificationStatus: 'verified',
            verifiedByActorId: 'Verifier-J2',
            verifiedAt: '2026-03-02T10:00:00.000Z',
          })
        ),
      'INVALID_EVIDENCE_TRANSITION'
    );

    // Rejected evidence sets review metadata only (never verifiedByActorId) and cannot return to verified.
    await service.recordEvidence({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      record: makeEvidence({ id: 'EVD-J2-REJ' }),
    });
    const rejected = await service.verifyEvidence({
      actor: { actorId: 'Reviewer-J2', actorRole: 'caseworker' },
      evidenceId: 'EVD-J2-REJ',
      status: 'rejected',
      expectedVersion: 1,
      reasonCode: 'INSUFFICIENT_REFERENCE',
    });
    assert.equal(rejected.allowed, true);
    assert.equal(rejected.data?.verifiedByActorId, undefined);
    assert.equal(rejected.data?.verifiedAt, undefined);
    assert.equal(rejected.data?.reviewedByActorId, 'Reviewer-J2');
    assert.equal(rejected.data?.reviewReasonCode, 'INSUFFICIENT_REFERENCE');

    const reVerifyRejected = await service.verifyEvidence({
      actor: { actorId: 'Admin-J2', actorRole: 'admin' },
      evidenceId: 'EVD-J2-REJ',
      status: 'verified',
      expectedVersion: 2,
    });
    assert.equal(reVerifyRejected.allowed, false);
    assert.equal(reVerifyRejected.decision.code, 'INVALID_EVIDENCE_TRANSITION');

    // Storage layer rejects mismatched actor metadata on transitions.
    await service.recordEvidence({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      record: makeEvidence({ id: 'EVD-J2-META' }),
    });
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.evidence.updateVerificationStatus('EVD-J2-META', {
            verificationStatus: 'rejected',
            verifiedByActorId: 'Reviewer-J2',
            verifiedAt: '2026-03-02T10:00:00.000Z',
          })
        ),
      'INVALID_RECORD'
    );
  });
});

describe('FL-002J.2 (M-3) — Controlled recordConsent & recordSafeguardingAssessment', () => {
  it('enforces assignment, subject binding, evidence verification, minor specialist checks, and server timestamps', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    let now = '2026-03-10T10:00:00.000Z';
    const service = createWorkflowService({ storage, clock: () => now });

    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
      await tx.participants.save({
        id: 'PRT-J2-01',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-J2-01',
        recordedAge: 30,
        isMinor: false,
        registeredAt: '2026-01-11T00:00:00.000Z',
        registeredByActorId: 'Admin-J2',
        version: 1,
        isDemoData: true,
      });
      await tx.cases.save(
        makeCase({
          id: MINOR_CASE_ID,
          subjectId: MINOR_SUBJECT_ID,
          age: 12,
          governance: { ...makeCase().governance, isMinor: true },
        })
      );
      await tx.participants.save({
        id: 'PRT-J2-MINOR',
        caseId: MINOR_CASE_ID,
        subjectId: MINOR_SUBJECT_ID,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-J2-MINOR',
        recordedAge: 12,
        isMinor: true,
        registeredAt: '2026-01-11T00:00:00.000Z',
        registeredByActorId: 'Admin-J2',
        version: 1,
        isDemoData: true,
      });
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-CON-OK',
          evidenceType: 'consent_evidence',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-09T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-CON-PEND',
          evidenceType: 'consent_evidence',
          verificationStatus: 'pending',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-REN-OK',
          evidenceType: 'renewal_review',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-09T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-SFG-OK',
          evidenceType: 'safeguarding_evidence',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-09T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-MINOR-SFG',
          caseId: MINOR_CASE_ID,
          subjectId: MINOR_SUBJECT_ID,
          evidenceType: 'safeguarding_evidence',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-09T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-MINOR-SPEC',
          caseId: MINOR_CASE_ID,
          subjectId: MINOR_SUBJECT_ID,
          evidenceType: 'specialist_safeguarding',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-09T10:00:00.000Z',
        })
      );
    });

    // Volunteer and unassigned admin rejected on recordConsent.
    const volConsent = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'volunteer' },
      consent: {
        id: 'CON-J2-VOL',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-09-10T10:00:00.000Z',
        evidenceRef: 'EVD-CON-OK',
        version: 1,
      },
    });
    assert.equal(volConsent.allowed, false);
    assert.equal(volConsent.decision.code, 'ROLE_NOT_AUTHORIZED');

    const unassConsent = await service.recordConsent({
      actor: { actorId: 'Unassigned-Admin', actorRole: 'admin' },
      consent: {
        id: 'CON-J2-UA',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-09-10T10:00:00.000Z',
        evidenceRef: 'EVD-CON-OK',
        version: 1,
      },
    });
    assert.equal(unassConsent.allowed, false);
    assert.equal(unassConsent.decision.code, 'CASE_SCOPE_DENIED');

    // Wrong subjectId & unverified evidence rejected.
    const wrongSubj = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      consent: {
        id: 'CON-J2-WS',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID_2,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-09-10T10:00:00.000Z',
        evidenceRef: 'EVD-CON-OK',
        version: 1,
      },
    });
    assert.equal(wrongSubj.allowed, false);
    assert.equal(wrongSubj.decision.code, 'CROSS_SUBJECT_REFERENCE');

    const pendingEv = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      consent: {
        id: 'CON-J2-PE',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-09-10T10:00:00.000Z',
        evidenceRef: 'EVD-CON-PEND',
        version: 1,
      },
    });
    assert.equal(pendingEv.allowed, false);
    assert.ok(pendingEv.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));

    // Legitimate grant -> withdrawal -> reviewed renewal with server-controlled timestamps.
    const grant1 = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      consent: {
        id: 'CON-J2-1',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-09-10T10:00:00.000Z',
        evidenceRef: 'EVD-CON-OK',
        version: 1,
      },
    });
    assert.equal(grant1.allowed, true);
    assert.equal(grant1.data?.grantedAt, now);
    assert.equal(grant1.data?.recordedByActorId, 'Recorder-J2');

    now = '2026-03-11T10:00:00.000Z';
    const withdraw = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      consent: {
        id: 'CON-J2-2',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'withdrawn',
        evidenceRef: 'EVD-CON-OK',
        version: 2,
        supersedesRecordId: 'CON-J2-1',
      },
    });
    assert.equal(withdraw.allowed, true);
    assert.equal(withdraw.data?.withdrawnAt, now);

    // Renewal with same actor as reviewer fails.
    now = '2026-03-12T10:00:00.000Z';
    const selfRenewal = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      consent: {
        id: 'CON-J2-3-BAD',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-10-12T10:00:00.000Z',
        evidenceRef: 'EVD-CON-OK',
        version: 3,
        supersedesRecordId: 'CON-J2-2',
        isVoluntaryRenewal: true,
        renewalReviewedByActorId: 'recorder-j2',
        renewalEvidenceRef: 'EVD-REN-OK',
      },
    });
    assert.equal(selfRenewal.allowed, false);
    assert.ok(selfRenewal.decision.reasonCodes.includes('INDEPENDENT_REVIEW_REQUIRED'));

    const renewed = await service.recordConsent({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      consent: {
        id: 'CON-J2-3',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        expiresAt: '2026-10-12T10:00:00.000Z',
        evidenceRef: 'EVD-CON-OK',
        version: 3,
        supersedesRecordId: 'CON-J2-2',
        isVoluntaryRenewal: true,
        renewalReviewedByActorId: 'Reviewer-J2',
        renewalEvidenceRef: 'EVD-REN-OK',
      },
    });
    assert.equal(renewed.allowed, true);
    assert.equal((await storage.consents.listByCaseId(CASE_ID)).length, 3);

    // Safeguarding assessment: minor downgrade & missing specialist blocked.
    const minorDowngrade = await service.recordSafeguardingAssessment({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      assessment: {
        id: 'SFG-MINOR-BAD',
        caseId: MINOR_CASE_ID,
        subjectId: MINOR_SUBJECT_ID,
        status: 'completed',
        riskLevel: 'low',
        evidenceRef: 'EVD-MINOR-SFG',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-12T10:00:00.000Z',
        isMinor: false,
      },
    });
    assert.equal(minorDowngrade.allowed, false);
    assert.ok(minorDowngrade.decision.reasonCodes.includes('MINOR_STATUS_MISMATCH'));

    const minorNoSpec = await service.recordSafeguardingAssessment({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      assessment: {
        id: 'SFG-MINOR-NOSPEC',
        caseId: MINOR_CASE_ID,
        subjectId: MINOR_SUBJECT_ID,
        status: 'completed',
        riskLevel: 'low',
        evidenceRef: 'EVD-MINOR-SFG',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-12T10:00:00.000Z',
        isMinor: true,
      },
    });
    assert.equal(minorNoSpec.allowed, false);
    assert.ok(minorNoSpec.decision.reasonCodes.includes('SPECIALIST_ASSESSMENT_REQUIRED'));

    const minorOk = await service.recordSafeguardingAssessment({
      actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
      assessment: {
        id: 'SFG-MINOR-OK',
        caseId: MINOR_CASE_ID,
        subjectId: MINOR_SUBJECT_ID,
        status: 'completed',
        riskLevel: 'low',
        evidenceRef: 'EVD-MINOR-SFG',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-12T10:00:00.000Z',
        isSpecialistAssessment: true,
        specialistAssessorId: 'Specialist-J2',
        specialistEvidenceRef: 'EVD-MINOR-SPEC',
      },
    });
    assert.equal(minorOk.allowed, true);
    assert.equal(minorOk.data?.assessedAt, now);
    assert.equal(minorOk.data?.assessorId, 'Recorder-J2');
    assert.equal(minorOk.data?.recordedAge, 12);
    assert.equal(minorOk.data?.isMinor, true);

    assert.equal((await storage.audit.verifyChain()).valid, true);
  });
});

describe('FL-002J.2 (M-4) — Collision-resistant UUID audit event IDs', () => {
  it('allows multiple workflow service instances sharing one storage without audit ID collisions', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    const now = '2026-04-01T10:00:00.000Z';

    const serviceA = createWorkflowService({ storage, clock: () => now });
    const serviceB = createWorkflowService({ storage, clock: () => now });

    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
    });

    const [resA, resB] = await Promise.all([
      serviceA.recordEvidence({
        actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
        record: makeEvidence({ id: 'EVD-UUID-A' }),
      }),
      serviceB.recordEvidence({
        actor: { actorId: 'Recorder-J2', actorRole: 'caseworker' },
        record: makeEvidence({ id: 'EVD-UUID-B' }),
      }),
    ]);

    assert.equal(resA.allowed, true);
    assert.equal(resB.allowed, true);
    assert.notEqual(resA.auditEventId, resB.auditEventId);
    assert.match(resA.auditEventId, /^AUD-FL-[0-9a-f-]{36}$/);
    assert.match(resB.auditEventId, /^AUD-FL-[0-9a-f-]{36}$/);
    assert.equal((await storage.audit.verifyChain()).valid, true);
  });
});

describe('FL-002J.2 (M-7 & Audit Binding) — identity_reference, expectedVersion, assignment, and bound audits', () => {
  it('requires verified, match/case/subject-bound identity_reference evidence and enforces expectedVersion', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    let now = '2026-04-01T12:00:00.000Z';
    const service = createWorkflowService({ storage, clock: () => now });

    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
      await tx.participants.save({
        id: 'PRT-J2-M7',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-J2-M7',
        recordedAge: 30,
        isMinor: false,
        registeredAt: '2026-01-11T00:00:00.000Z',
        registeredByActorId: 'Admin-J2',
        version: 1,
        isDemoData: true,
      });
      await tx.cases.save(makeCase({ id: CASE_ID_2, subjectId: SUBJECT_ID_2 }));
      await tx.matches.save(makeMatch());
      await tx.matches.save(makeMatch({ id: MATCH_ID_2 }));

      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-CON',
          evidenceType: 'consent_evidence',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-20T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-SFG',
          evidenceType: 'safeguarding_evidence',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-20T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-ID-PEND',
          matchId: MATCH_ID,
          evidenceType: 'identity_reference',
          verificationStatus: 'pending',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-ID-WRONG-MATCH',
          matchId: MATCH_ID_2,
          evidenceType: 'identity_reference',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-20T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-ID-OK',
          matchId: MATCH_ID,
          evidenceType: 'identity_reference',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-20T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-CONTACT-OK',
          matchId: MATCH_ID,
          evidenceType: 'contact_outcome',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-20T10:00:00.000Z',
        })
      );
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-REUN-OK',
          matchId: MATCH_ID,
          evidenceType: 'reunification_outcome',
          verificationStatus: 'verified',
          verifiedByActorId: 'Reviewer-J2',
          verifiedAt: '2026-03-20T10:00:00.000Z',
        })
      );

      await tx.consents.append({
        id: 'CON-IDV',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'identity_verification',
        permittedAction: 'verify_match',
        status: 'granted',
        grantedAt: '2026-03-25T10:00:00.000Z',
        expiresAt: '2026-09-25T10:00:00.000Z',
        recordedByActorId: 'Recorder-J2',
        evidenceRef: 'EVD-CON',
        version: 1,
        isDemoData: true,
      });
      await tx.consents.append({
        id: 'CON-CFA',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        purpose: 'contact_facilitation',
        permittedAction: 'facilitate_contact',
        status: 'granted',
        grantedAt: '2026-03-25T10:00:00.000Z',
        expiresAt: '2026-09-25T10:00:00.000Z',
        recordedByActorId: 'Recorder-J2',
        evidenceRef: 'EVD-CON',
        version: 1,
        isDemoData: true,
      });
      await tx.safeguarding.append({
        id: 'SFG-OK',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        status: 'completed',
        riskLevel: 'low',
        assessedAt: '2026-03-25T10:00:00.000Z',
        assessorId: 'Recorder-J2',
        evidenceRef: 'EVD-SFG',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-09-25T10:00:00.000Z',
        recordedAge: 30,
        isMinor: false,
        isDemoData: true,
      });
    });

    // Missing, pending, wrong type, and cross-match identity_reference evidence all fail.
    for (const [label, evId, expectedCode] of [
      ['missing', undefined, 'EVIDENCE_NOT_FOUND'],
      ['pending', 'EVD-ID-PEND', 'EVIDENCE_UNVERIFIED'],
      ['wrong type', 'EVD-CON', 'EVIDENCE_MISMATCH'],
      ['wrong match', 'EVD-ID-WRONG-MATCH', 'EVIDENCE_MISMATCH'],
    ] as const) {
      const res = await service.verifyMatch({
        actor: { actorId: 'Verifier-J2', actorRole: 'caseworker' },
        caseId: CASE_ID,
        matchId: MATCH_ID,
        identityEvidenceId: evId,
      });
      assert.equal(res.allowed, false, label);
      assert.ok(res.decision.reasonCodes.includes(expectedCode), `${label} expected ${expectedCode}`);
    }

    // Valid bound identity_reference succeeds and stores identityEvidenceRef.
    const verified = await service.verifyMatch({
      actor: { actorId: 'Verifier-J2', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-ID-OK',
      expectedMatchVersion: 1,
    });
    assert.equal(verified.allowed, true);
    assert.equal(verified.data?.identityEvidenceRef, 'EVD-ID-OK');
    assert.equal(verified.data?.version, 2);

    // Advance through Located -> contact authorized -> contact facilitated.
    now = '2026-04-02T10:00:00.000Z';
    const located = await service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J2', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Located',
      matchId: MATCH_ID,
      expectedCaseVersion: 1,
    });
    assert.equal(located.allowed, true);

    now = '2026-04-03T10:00:00.000Z';
    assert.equal(
      (
        await service.authorizeContactFacilitation({
          actor: { actorId: 'Admin-J2', actorRole: 'admin' },
          caseId: CASE_ID,
          matchId: MATCH_ID,
          expectedMatchVersion: 2,
        })
      ).allowed,
      true
    );

    now = '2026-04-04T10:00:00.000Z';
    assert.equal(
      (
        await service.recordContactFacilitated({
          actor: { actorId: 'Admin-J2', actorRole: 'admin' },
          caseId: CASE_ID,
          matchId: MATCH_ID,
          contactOutcomeEvidenceId: 'EVD-CONTACT-OK',
          expectedMatchVersion: 3,
        })
      ).allowed,
      true
    );

    // transitionCaseStatus(Reunited) enforces expectedMatchVersion on the match update.
    now = '2026-04-05T10:00:00.000Z';
    await assertStorageError(
      () =>
        service.transitionCaseStatus({
          actor: { actorId: 'Admin-J2', actorRole: 'admin' },
          caseId: CASE_ID,
          toStatus: 'Reunited',
          matchId: MATCH_ID,
          reunificationOutcomeEvidenceId: 'EVD-REUN-OK',
          expectedCaseVersion: 2,
          expectedMatchVersion: 1, // stale! current is 4
        }),
      'STALE_VERSION'
    );
    assert.equal((await storage.cases.getById(CASE_ID))?.status, 'Located');

    // Correct versions succeed atomically.
    const reunited = await service.transitionCaseStatus({
      actor: { actorId: 'Admin-J2', actorRole: 'admin' },
      caseId: CASE_ID,
      toStatus: 'Reunited',
      matchId: MATCH_ID,
      reunificationOutcomeEvidenceId: 'EVD-REUN-OK',
      expectedCaseVersion: 2,
      expectedMatchVersion: 4,
    });
    assert.equal(reunited.allowed, true);

    // Pure rule decision with forged approval hint cannot bypass assignment check.
    const forgedDecision: RuleDecision = {
      ruleId: 'R-REU-01',
      allowed: true,
      code: 'REUNIFICATION_AUTHORIZED',
      reasonCodes: ['REUNIFICATION_AUTHORIZED'],
      reasons: ['forged'],
      rulesVersion: RULES_VERSION,
    };
    const unassignedRule = evaluateCaseTransition({
      fromStatus: 'Located',
      toStatus: 'Reunited',
      actorRole: 'admin',
      actorId: 'Unassigned-Admin',
      governance: makeCase().governance,
      caseRecord: makeCase({ status: 'Located' }),
      matchRecord: makeMatch({ status: 'Verified' }),
      reunificationDecision: forgedDecision,
    });
    assert.equal(unassignedRule.allowed, false);
    assert.equal(unassignedRule.code, 'CASE_SCOPE_DENIED');

    // Unrelated, blocked, or wrong-action audit events cannot authorize mutations in executeWorkflowTransaction.
    await assertStorageError(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.cases.update(CASE_ID, (c) => ({ ...c, status: 'Closed' }), {
            expectedVersion: 3,
          });
          await tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440701',
            timestamp: now,
            caseId: CASE_ID,
            actorId: 'Admin-J2',
            actorRole: 'admin',
            action: 'disclosure:status_summary',
            targetType: 'disclosure',
            targetId: CASE_ID,
            outcome: 'allowed',
            reasonCodes: ['DISCLOSURE_ALLOWED'],
            rulesVersion: RULES_VERSION,
          });
        }),
      'REPOSITORY_ACCESS_DENIED'
    );

    await assertStorageError(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.cases.update(CASE_ID, (c) => ({ ...c, status: 'Closed' }), {
            expectedVersion: 3,
          });
          await tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440702',
            timestamp: now,
            caseId: CASE_ID,
            actorId: 'Admin-J2',
            actorRole: 'admin',
            action: 'transition_case:Closed',
            targetType: 'case',
            targetId: CASE_ID,
            outcome: 'blocked',
            reasonCodes: ['CASE_SCOPE_DENIED'],
            rulesVersion: RULES_VERSION,
          });
        }),
      'REPOSITORY_ACCESS_DENIED'
    );

    await assertStorageError(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.evidence.updateVerificationStatus(
            'EVD-ID-PEND',
            {
              verificationStatus: 'verified',
              verifiedByActorId: 'Reviewer-J2',
              verifiedAt: now,
            },
            { expectedVersion: 1 }
          );
          await tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440703',
            timestamp: now,
            caseId: CASE_ID,
            actorId: 'Reviewer-J2',
            actorRole: 'caseworker',
            action: 'record_evidence',
            targetType: 'evidence',
            targetId: 'EVD-ID-PEND',
            outcome: 'allowed',
            reasonCodes: ['EVIDENCE_RECORDED'],
            rulesVersion: RULES_VERSION,
          });
        }),
      'REPOSITORY_ACCESS_DENIED'
    );

    // Missing expectedVersion inside executeWorkflowTransaction fails closed.
    await assertStorageError(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.cases.update(CASE_ID, (c) => ({ ...c, status: 'Closed' }));
          await tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440704',
            timestamp: now,
            caseId: CASE_ID,
            actorId: 'Admin-J2',
            actorRole: 'admin',
            action: 'transition_case:Closed',
            targetType: 'case',
            targetId: CASE_ID,
            outcome: 'allowed',
            reasonCodes: ['TRANSITION_ALLOWED'],
            rulesVersion: RULES_VERSION,
          });
        }),
      'STALE_VERSION'
    );

    // All rejected transactions left committed state untouched and audit chain intact.
    assert.equal((await storage.cases.getById(CASE_ID))?.status, 'Reunited');
    assert.equal((await storage.evidence.getById('EVD-ID-PEND'))?.verificationStatus, 'pending');
    assert.equal((await storage.audit.verifyChain()).valid, true);
  });
});
