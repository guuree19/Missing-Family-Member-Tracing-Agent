/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { evaluateConsentRecords } from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService } from '../server/services/workflowService.ts';
import { StorageIntegrityError } from '../server/storage/errors.ts';
import {
  createInMemoryTestFixtureHarness,
  seedSyntheticDemoData,
} from '../server/storage/inMemoryStorage.ts';
import { verifyAuditChain } from '../server/storage/validation.ts';
import type {
  CaseRecord,
  ConsentRecord,
  EvidenceRecord,
  MatchRecord,
  SafeguardingAssessmentRecord,
} from '../src/shared/types.ts';

const CASE_ID = 'TR-DEMO-H-01';
const CASE_ID_2 = 'TR-DEMO-H-02';
const SUBJECT_ID = 'Subject-H-01';
const SUBJECT_ID_2 = 'Subject-H-02';
const MATCH_ID = 'MAT-DEMO-H-01';

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: SUBJECT_ID,
    label: 'Person H (Demo)',
    age: 31,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Echo (Fictional)',
    lastKnownLocationPlaceholder: 'Stop E (Fictional)',
    currentLocationPlaceholder: 'Shelter E (Fictional)',
    dateMissing: '2026-01-10',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Internal confidential note placeholder',
    status: 'Active',
    registeredAt: '2026-01-11T00:00:00.000Z',
    inquirerLabel: 'Family H (Demo)',
    inquirerRelationPlaceholder: 'Relative (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-H-9999',
    accessCodeHash: 'synthetic-hash-never-audit',
    supportingDocumentLabel: 'Sample Ref H (Fictional)',
    governance: {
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
    },
    ownerActorIds: ['Family-H'],
    assignedReviewerIds: ['Verifier-Alpha', 'Reviewer-Beta', 'Admin-Delta', 'Recorder-One'],
    isDemoData: true,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: MATCH_ID,
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    candidateLabel: 'Candidate H (Demo)',
    candidateNotesPlaceholder: 'Internal candidate note',
    status: 'Pending Verification',
    proposedByUserId: 'Proposer-Zero',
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
      independentReviewerId: 'Reviewer-Beta',
      contactFacilitationAuthorizedBy: 'Approver-Gamma',
      reunificationAuthorizedBy: 'Admin-Delta',
      disclosureAuthorizedBy: 'Admin-Delta',
    },
    isDemoData: true,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'EVD-H-CON-1',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    evidenceType: 'consent_evidence',
    recordedByActorId: 'Recorder-One',
    recordedAt: '2026-01-20T09:00:00.000Z',
    verificationStatus: 'verified',
    verifiedByActorId: 'Reviewer-Beta',
    verifiedAt: '2026-01-20T10:00:00.000Z',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeConsent(overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    id: 'CON-H-1',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    purpose: 'identity_verification',
    permittedAction: 'verify_match',
    status: 'granted',
    grantedAt: '2026-01-21T09:00:00.000Z',
    expiresAt: '2026-09-21T09:00:00.000Z',
    recordedByActorId: 'Recorder-One',
    evidenceRef: 'EVD-H-CON-1',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeAssessment(
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return {
    id: 'SFG-H-1',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-01-21T08:00:00.000Z',
    assessorId: 'Assessor-One',
    evidenceRef: 'EVD-H-SFG-1',
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2026-09-21T08:00:00.000Z',
    recordedAge: 31,
    isMinor: false,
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

async function setupFullVerifiedCase() {
  const harness = createInMemoryTestFixtureHarness();
  const storage = harness.storage;
  let currentTime = '2026-02-01T10:00:00.000Z';
  const service = createWorkflowService({
    storage,
    clock: () => currentTime,
  });

  await harness.seed(async (tx) => {
    await tx.cases.save(makeCase());
    await tx.participants.save({
      id: 'PRT-H-01',
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      role: 'missing_person',
      labelPlaceholder: 'PRIVATE-H-01',
      recordedAge: 31,
      isMinor: false,
      registeredAt: '2026-01-12T00:00:00.000Z',
      registeredByActorId: 'Admin-Delta',
      version: 1,
      isDemoData: true,
    });
    await tx.matches.save(makeMatch());

    await tx.evidence.append(makeEvidence({ id: 'EVD-H-CON-1', evidenceType: 'consent_evidence' }));
    await tx.evidence.append(makeEvidence({ id: 'EVD-H-SFG-1', evidenceType: 'safeguarding_evidence' }));
    await tx.evidence.append(
      makeEvidence({
        id: 'EVD-H-IDREF-1',
        matchId: MATCH_ID,
        evidenceType: 'identity_reference',
      })
    );
    await tx.evidence.append(
      makeEvidence({
        id: 'EVD-H-CONTACT-1',
        matchId: MATCH_ID,
        evidenceType: 'contact_outcome',
      })
    );
    await tx.evidence.append(
      makeEvidence({
        id: 'EVD-H-REUN-1',
        matchId: MATCH_ID,
        evidenceType: 'reunification_outcome',
      })
    );

    await tx.consents.append(
      makeConsent({ id: 'CON-H-IDV', purpose: 'identity_verification', permittedAction: 'verify_match' })
    );
    await tx.consents.append(
      makeConsent({ id: 'CON-H-CFA', purpose: 'contact_facilitation', permittedAction: 'facilitate_contact' })
    );
    await tx.consents.append(
      makeConsent({ id: 'CON-H-DSC', purpose: 'information_disclosure', permittedAction: 'internal_disclosure' })
    );
    await tx.safeguarding.append(makeAssessment());
  });

  return {
    harness,
    storage,
    service,
    setTime: (t: string) => {
      currentTime = t;
    },
  };
}

describe('FL-002H — Storage integrity, versioning, and immutability', () => {
  it('rejects duplicate IDs across cases, matches, updates, consents, safeguarding, evidence, and audit', async () => {
    const { harness } = await setupFullVerifiedCase();

    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.cases.save(makeCase())), 'DUPLICATE_ID');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.matches.save(makeMatch())), 'DUPLICATE_ID');
    await harness.withFixtureTransaction((tx) =>
      tx.cases.addUpdate({
        id: 'UPD-H-1',
        caseId: CASE_ID,
        createdAt: '2026-01-22T00:00:00.000Z',
        authorId: 'Admin-Delta',
        authorLabel: 'Admin',
        visibility: 'internal',
        message: 'Initial internal note',
      })
    );
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.cases.addUpdate({
            id: 'UPD-H-1',
            caseId: CASE_ID,
            createdAt: '2026-01-22T01:00:00.000Z',
            authorId: 'Admin-Delta',
            authorLabel: 'Admin',
            visibility: 'internal',
            message: 'Duplicate update',
          })
        ),
      'DUPLICATE_ID'
    );
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.consents.append(makeConsent({ id: 'CON-H-IDV' }))), 'DUPLICATE_ID');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.safeguarding.append(makeAssessment({ id: 'SFG-H-1' }))), 'DUPLICATE_ID');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.evidence.append(makeEvidence({ id: 'EVD-H-CON-1' }))), 'DUPLICATE_ID');

    await harness.withFixtureTransaction((tx) =>
      tx.audit.append({
        id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440801',
        timestamp: '2026-02-01T10:00:00.000Z',
        caseId: CASE_ID,
        actorId: 'Admin-Delta',
        actorRole: 'admin',
        action: 'update_case',
        targetType: 'case',
        targetId: CASE_ID,
        outcome: 'allowed',
        reasonCodes: ['TRANSITION_ALLOWED'],
        rulesVersion: RULES_VERSION,
      })
    );
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440801',
            timestamp: '2026-02-01T10:01:00.000Z',
            caseId: CASE_ID,
            actorId: 'Admin-Delta',
            actorRole: 'admin',
            action: 'update_case',
            targetType: 'case',
            targetId: CASE_ID,
            outcome: 'allowed',
            reasonCodes: ['TRANSITION_ALLOWED'],
            rulesVersion: RULES_VERSION,
          })
        ),
      'DUPLICATE_ID'
    );
  });

  it('rejects missing parent records and cross-case or cross-subject references', async () => {
    const harness = createInMemoryTestFixtureHarness();
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
      await tx.cases.save(makeCase({ id: CASE_ID_2, subjectId: SUBJECT_ID_2 }));
      await tx.matches.save(makeMatch());
    });

    // Missing parent case
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.matches.save(makeMatch({ id: 'MAT-ORPH', caseId: 'NO-CASE' }))), 'PARENT_NOT_FOUND');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.consents.append(makeConsent({ id: 'CON-ORPH', caseId: 'NO-CASE' }))), 'PARENT_NOT_FOUND');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.safeguarding.append(makeAssessment({ id: 'SFG-ORPH', caseId: 'NO-CASE' }))), 'PARENT_NOT_FOUND');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.evidence.append(makeEvidence({ id: 'EVD-ORPH', caseId: 'NO-CASE' }))), 'PARENT_NOT_FOUND');

    // Cross-subject references
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.matches.save(makeMatch({ id: 'MAT-XS', subjectId: SUBJECT_ID_2 }))), 'CROSS_SUBJECT_REFERENCE');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.consents.append(makeConsent({ id: 'CON-XS', subjectId: SUBJECT_ID_2 }))), 'CROSS_SUBJECT_REFERENCE');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.safeguarding.append(makeAssessment({ id: 'SFG-XS', subjectId: SUBJECT_ID_2 }))), 'CROSS_SUBJECT_REFERENCE');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.evidence.append(makeEvidence({ id: 'EVD-XS', subjectId: SUBJECT_ID_2 }))), 'CROSS_SUBJECT_REFERENCE');

    // Cross-case match reference on evidence
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.evidence.append(
            makeEvidence({
              id: 'EVD-XC',
              caseId: CASE_ID_2,
              subjectId: SUBJECT_ID_2,
              matchId: MATCH_ID,
            })
          )
        ),
      'CROSS_CASE_REFERENCE'
    );
  });

  it('prevents immutable field mutation, preserves defensive cloning, and rejects stale versions', async () => {
    const { harness, storage } = await setupFullVerifiedCase();

    // Immutable fields on CaseRecord
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.cases.update(CASE_ID, (c) => ({ ...c, id: 'OTHER' }))), 'IMMUTABLE_FIELD_MUTATION');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.cases.update(CASE_ID, (c) => ({ ...c, subjectId: 'OTHER' }))), 'IMMUTABLE_FIELD_MUTATION');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.cases.update(CASE_ID, (c) => ({ ...c, registeredAt: '2026-01-01T00:00:00.000Z' }))), 'IMMUTABLE_FIELD_MUTATION');
    await assertStorageError(
      () => harness.withFixtureTransaction((tx) => tx.cases.update(CASE_ID, (c) => ({ ...c, isDemoData: false as unknown as true }))),
      'IMMUTABLE_FIELD_MUTATION'
    );

    // Immutable fields on MatchRecord
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.matches.update(MATCH_ID, (m) => ({ ...m, caseId: CASE_ID_2 }))), 'IMMUTABLE_FIELD_MUTATION');
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.matches.update(MATCH_ID, (m) => ({ ...m, proposedByUserId: 'Evil' }))), 'IMMUTABLE_FIELD_MUTATION');

    // Stale version check
    const updated = await harness.withFixtureTransaction((tx) =>
      tx.cases.update(
        CASE_ID,
        (c) => ({ ...c, notesPlaceholder: 'V2 note' }),
        { expectedVersion: 1 }
      )
    );
    assert.equal(updated?.version, 2);
    await assertStorageError(
      () => harness.withFixtureTransaction((tx) => tx.cases.update(CASE_ID, (c) => ({ ...c, notesPlaceholder: 'Stale' }), { expectedVersion: 1 })),
      'STALE_VERSION'
    );

    // Defensive cloning on reads & writes
    const c = await storage.cases.getById(CASE_ID);
    assert.ok(c);
    c.assignedReviewerIds.push('Spoofed-Actor');
    const cReloaded = await storage.cases.getById(CASE_ID);
    assert.ok(!cReloaded?.assignedReviewerIds.includes('Spoofed-Actor'));
  });
});

describe('FL-002H — Consent supersession chains & sequential renewals', () => {
  it('rejects invalid consent and safeguarding supersession chains', async () => {
    const harness = createInMemoryTestFixtureHarness();
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
    });

    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.consents.append(
            makeConsent({
              id: 'CON-MISS-PRE',
              version: 2,
              supersedesRecordId: 'DOES-NOT-EXIST',
              isVoluntaryRenewal: true,
              renewalReviewedByActorId: 'Reviewer-Beta',
              renewalEvidenceRef: 'EVD-REN-1',
            })
          )
        ),
      'INVALID_SUPERSESSION_CHAIN'
    );

    const v1 = await harness.withFixtureTransaction((tx) =>
      tx.consents.append(
        makeConsent({ id: 'CON-V1', status: 'withdrawn', withdrawnAt: '2026-01-25T09:00:00.000Z', version: 1 })
      )
    );

    // Duplicate version rejected
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.consents.append(makeConsent({ id: 'CON-V1-DUP', version: 1 }))), 'INVALID_SUPERSESSION_CHAIN');

    // Stale version rejected
    await harness.withFixtureTransaction((tx) =>
      tx.consents.append(
        makeConsent({
          id: 'CON-V2',
          version: 2,
          grantedAt: '2026-01-26T09:00:00.000Z',
          expiresAt: '2026-09-26T09:00:00.000Z',
          supersedesRecordId: v1.id,
          isVoluntaryRenewal: true,
          renewalReviewedByActorId: 'Reviewer-Beta',
          renewalEvidenceRef: 'EVD-REN-2',
        })
      )
    );
    await assertStorageError(() => harness.withFixtureTransaction((tx) => tx.consents.append(makeConsent({ id: 'CON-OLD', version: 1 }))), 'INVALID_SUPERSESSION_CHAIN');

    // Branching fork rejected
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.consents.append(
            makeConsent({
              id: 'CON-FORK',
              version: 3,
              grantedAt: '2026-01-27T09:00:00.000Z',
              expiresAt: '2026-09-27T09:00:00.000Z',
              supersedesRecordId: v1.id,
              isVoluntaryRenewal: true,
              renewalReviewedByActorId: 'Reviewer-Beta',
              renewalEvidenceRef: 'EVD-REN-3',
            })
          )
        ),
      'INVALID_SUPERSESSION_CHAIN'
    );

    // Safeguarding supersession requires review approval & distinct reviewer
    const s1 = await harness.withFixtureTransaction((tx) => tx.safeguarding.append(makeAssessment({ id: 'SFG-S1' })));
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.safeguarding.append(
            makeAssessment({
              id: 'SFG-S2-NO-REV',
              assessedAt: '2026-02-01T09:00:00.000Z',
              validUntil: '2026-10-01T09:00:00.000Z',
              supersedesAssessmentId: s1.id,
              isSupersededReviewApproved: false,
              supersessionReviewedByActorId: 'Reviewer-Beta',
              supersessionEvidenceRef: 'EVD-SUP-1',
            })
          )
        ),
      'INVALID_SUPERSESSION_CHAIN'
    );
    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.safeguarding.append(
            makeAssessment({
              id: 'SFG-S2-SAME-REV',
              assessedAt: '2026-02-01T09:00:00.000Z',
              validUntil: '2026-10-01T09:00:00.000Z',
              supersedesAssessmentId: s1.id,
              isSupersededReviewApproved: true,
              supersessionReviewedByActorId: 'assessor-one',
              supersessionEvidenceRef: 'EVD-SUP-1',
            })
          )
        ),
      'INVALID_SUPERSESSION_CHAIN'
    );
  });

  it('supports multiple sequential legitimate consent renewals while keeping all prior history intact', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());

      const c1 = await tx.consents.append(
        makeConsent({
          id: 'CON-SEQ-1',
          purpose: 'information_disclosure',
          status: 'granted',
          grantedAt: '2026-01-05T09:00:00.000Z',
          expiresAt: '2026-01-20T09:00:00.000Z',
          version: 1,
        })
      );
      const c2 = await tx.consents.append(
        makeConsent({
          id: 'CON-SEQ-2',
          purpose: 'information_disclosure',
          status: 'withdrawn',
          grantedAt: '2026-01-05T09:00:00.000Z',
          withdrawnAt: '2026-01-25T09:00:00.000Z',
          supersedesRecordId: c1.id,
          version: 2,
        })
      );
      const c3 = await tx.consents.append(
        makeConsent({
          id: 'CON-SEQ-3',
          purpose: 'information_disclosure',
          status: 'granted',
          grantedAt: '2026-02-01T09:00:00.000Z',
          expiresAt: '2026-02-15T09:00:00.000Z',
          supersedesRecordId: c2.id,
          isVoluntaryRenewal: true,
          renewalReviewedByActorId: 'Reviewer-Beta',
          renewalEvidenceRef: 'EVD-REN-SEQ-3',
          version: 3,
        })
      );
      const c4 = await tx.consents.append(
        makeConsent({
          id: 'CON-SEQ-4',
          purpose: 'information_disclosure',
          status: 'withdrawn',
          grantedAt: '2026-02-01T09:00:00.000Z',
          withdrawnAt: '2026-02-20T09:00:00.000Z',
          supersedesRecordId: c3.id,
          version: 4,
        })
      );
      await tx.consents.append(
        makeConsent({
          id: 'CON-SEQ-5',
          purpose: 'information_disclosure',
          status: 'granted',
          grantedAt: '2026-03-01T09:00:00.000Z',
          expiresAt: '2026-09-01T09:00:00.000Z',
          supersedesRecordId: c4.id,
          isVoluntaryRenewal: true,
          renewalReviewedByActorId: 'Reviewer-Gamma',
          renewalEvidenceRef: 'EVD-REN-SEQ-5',
          version: 5,
        })
      );
    });

    const history = await storage.consents.listByCaseAndSubject(CASE_ID, SUBJECT_ID);
    assert.equal(history.length, 5);

    const evalRes = evaluateConsentRecords({
      consentRecords: history,
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'information_disclosure',
      evaluatedAt: '2026-04-01T12:00:00.000Z',
    });
    assert.equal(evalRes.allowed, true);
    assert.ok(evalRes.reasonCodes.includes('CONSENT_RENEWAL_VERIFIED'));
  });
});

describe('FL-002H — Authoritative workflow, evidence verification, chronology & withdrawal', () => {
  it('blocks missing/unverified evidence, invalid chronology, and unauthorized closure/reopening', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    let currentTime = '2026-02-01T10:00:00.000Z';
    const service = createWorkflowService({ storage, clock: () => currentTime });
    const setTime = (t: string) => {
      currentTime = t;
    };

    // FL-002J.2 (M-1 / M-7): Intentionally updated from verified -> pending -> verified
    // (now prohibited) to pending -> verified via independent reviewer, plus bound identity_reference.
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
      await tx.participants.save({
        id: 'PRT-H-02',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-H-02',
        recordedAge: 31,
        isMinor: false,
        registeredAt: '2026-01-12T00:00:00.000Z',
        registeredByActorId: 'Admin-Delta',
        version: 1,
        isDemoData: true,
      });
      await tx.matches.save(makeMatch());
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-H-CON-1',
          evidenceType: 'consent_evidence',
          verificationStatus: 'pending',
          verifiedByActorId: undefined,
          verifiedAt: undefined,
        })
      );
      await tx.evidence.append(makeEvidence({ id: 'EVD-H-SFG-1', evidenceType: 'safeguarding_evidence' }));
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-H-IDREF-1',
          matchId: MATCH_ID,
          evidenceType: 'identity_reference',
        })
      );
      await tx.evidence.append(
        makeEvidence({ id: 'EVD-H-CONTACT-1', matchId: MATCH_ID, evidenceType: 'contact_outcome' })
      );
      await tx.evidence.append(
        makeEvidence({ id: 'EVD-H-REUN-1', matchId: MATCH_ID, evidenceType: 'reunification_outcome' })
      );
      await tx.consents.append(
        makeConsent({ id: 'CON-H-IDV', purpose: 'identity_verification', permittedAction: 'verify_match' })
      );
      await tx.consents.append(
        makeConsent({ id: 'CON-H-CFA', purpose: 'contact_facilitation', permittedAction: 'facilitate_contact' })
      );
      await tx.consents.append(
        makeConsent({ id: 'CON-H-DSC', purpose: 'information_disclosure', permittedAction: 'internal_disclosure' })
      );
      await tx.safeguarding.append(makeAssessment());
    });

    // Unverified (pending) evidence blocks match verification.
    const blockedVerify = await service.verifyMatch({
      actor: { actorId: 'Verifier-Alpha', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-H-IDREF-1',
    });
    assert.equal(blockedVerify.allowed, false);
    assert.ok(blockedVerify.decision.reasonCodes.includes('EVIDENCE_UNVERIFIED'));

    // Independently verify pending evidence via service and advance properly.
    const verifiedEv = await service.verifyEvidence({
      actor: { actorId: 'Reviewer-Beta', actorRole: 'caseworker' },
      evidenceId: 'EVD-H-CON-1',
      status: 'verified',
      expectedVersion: 1,
    });
    assert.equal(verifiedEv.allowed, true);
    const verified = await service.verifyMatch({
      actor: { actorId: 'Verifier-Alpha', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-H-IDREF-1',
    });
    assert.equal(verified.allowed, true);

    // Contact facilitation attempted BEFORE contact authorization fails!
    setTime('2026-02-02T10:00:00.000Z');
    const prematurelyFacilitated = await service.recordContactFacilitated({
      actor: { actorId: 'Admin-Delta', actorRole: 'admin' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      contactOutcomeEvidenceId: 'EVD-H-CONTACT-1',
    });
    assert.equal(prematurelyFacilitated.allowed, false);
    assert.ok(prematurelyFacilitated.decision.reasonCodes.includes('CONTACT_AUTHORIZATION_REQUIRED'));

    // Unassigned admin cannot close or reopen cases.
    const unassignedClose = await service.transitionCaseStatus({
      actor: { actorId: 'Unassigned-Admin', actorRole: 'admin' },
      caseId: CASE_ID,
      toStatus: 'Closed',
    });
    assert.equal(unassignedClose.allowed, false);
    assert.equal(unassignedClose.decision.code, 'CASE_SCOPE_DENIED');

    // Legacy seed case stays without fabricated modern records and blocks verification.
    await seedSyntheticDemoData(storage);
    const legacyVerify = await service.verifyMatch({
      actor: { actorId: 'demo-caseworker-01', actorRole: 'caseworker' },
      caseId: 'TR-DEMO-4029',
      matchId: 'MAT-DEMO-001',
      identityEvidenceId: 'EVD-H-IDREF-1',
    });
    assert.equal(legacyVerify.allowed, false);
    assert.ok(legacyVerify.decision.reasonCodes.includes('REASSESSMENT_REQUIRED'));
  });

  it('preserves historical milestones when consent is withdrawn after approval while blocking future reunification and disclosure', async () => {
    const { harness, storage, service, setTime } = await setupFullVerifiedCase();

    const verified = await service.verifyMatch({
      actor: { actorId: 'Verifier-Alpha', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-H-IDREF-1',
    });
    assert.equal(verified.allowed, true);

    setTime('2026-02-02T10:00:00.000Z');
    const located = await service.transitionCaseStatus({
      actor: { actorId: 'Verifier-Alpha', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Located',
      matchId: MATCH_ID,
    });
    assert.equal(located.allowed, true);

    setTime('2026-02-03T10:00:00.000Z');
    const contactAuth = await service.authorizeContactFacilitation({
      actor: { actorId: 'Admin-Delta', actorRole: 'admin' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
    });
    assert.equal(contactAuth.allowed, true);
    assert.equal(contactAuth.data?.contactFacilitationAuthorizedAt, '2026-02-03T10:00:00.000Z');

    setTime('2026-02-04T10:00:00.000Z');
    const contactDone = await service.recordContactFacilitated({
      actor: { actorId: 'Admin-Delta', actorRole: 'admin' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      contactOutcomeEvidenceId: 'EVD-H-CONTACT-1',
    });
    assert.equal(contactDone.allowed, true);

    // Now consent is withdrawn BEFORE reunification.
    await harness.withFixtureTransaction(async (tx) => {
      await tx.consents.append(
        makeConsent({
          id: 'CON-H-CFA-WD',
          purpose: 'contact_facilitation',
          permittedAction: 'facilitate_contact',
          status: 'withdrawn',
          withdrawnAt: '2026-02-05T09:00:00.000Z',
          supersedesRecordId: 'CON-H-CFA',
          version: 2,
        })
      );
      await tx.consents.append(
        makeConsent({
          id: 'CON-H-DSC-WD',
          purpose: 'information_disclosure',
          permittedAction: 'internal_disclosure',
          status: 'withdrawn',
          withdrawnAt: '2026-02-05T09:00:00.000Z',
          supersedesRecordId: 'CON-H-DSC',
          version: 2,
        })
      );
    });

    setTime('2026-02-06T10:00:00.000Z');
    const blockedReunite = await service.transitionCaseStatus({
      actor: { actorId: 'Admin-Delta', actorRole: 'admin' },
      caseId: CASE_ID,
      toStatus: 'Reunited',
      matchId: MATCH_ID,
      reunificationOutcomeEvidenceId: 'EVD-H-REUN-1',
    });
    assert.equal(blockedReunite.allowed, false);
    assert.ok(blockedReunite.decision.reasonCodes.includes('CONSENT_WITHDRAWN'));

    // Historical milestones are preserved!
    const storedMatch = await storage.matches.getById(MATCH_ID);
    assert.equal(storedMatch?.status, 'Verified');
    assert.equal(storedMatch?.verifiedAt, '2026-02-01T10:00:00.000Z');
    assert.equal(storedMatch?.contactFacilitationAuthorizedAt, '2026-02-03T10:00:00.000Z');
    assert.equal(storedMatch?.contactFacilitatedAt, '2026-02-04T10:00:00.000Z');

    // Family confidentiality restrictions remain strictly enforced even before/after withdrawal.
    const famLoc = await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Family-H', actorRole: 'family' },
      caseId: CASE_ID,
      field: 'location',
      purpose: 'reunification_coordination',
    });
    assert.equal(famLoc.allowed, false);
    assert.equal(famLoc.decision.code, 'DISCLOSURE_DENIED_PENDING_FL002G');

    const famContact = await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Family-H', actorRole: 'family' },
      caseId: CASE_ID,
      field: 'contact_details',
      purpose: 'safe_contact_facilitation',
    });
    assert.equal(famContact.allowed, false);
    assert.equal(famContact.decision.code, 'DISCLOSURE_DENIED_ROLE');

    // Audit chain is intact and covers both allowed and blocked actions.
    const chainCheck = await storage.audit.verifyChain();
    assert.equal(chainCheck.valid, true);
    const events = await storage.audit.listByCaseId(CASE_ID);
    assert.ok(events.some((e) => e.outcome === 'allowed'));
    assert.ok(events.some((e) => e.outcome === 'blocked'));
  });
});

describe('FL-002H — Audit confidentiality, tamper detection & atomic rollback', () => {
  it('blocks confidential keys/patterns in audit events and detects tampered hash chains', async () => {
    const { harness, storage, service } = await setupFullVerifiedCase();

    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440802',
            timestamp: '2026-02-01T10:00:00.000Z',
            actorId: 'Admin-Delta',
            actorRole: 'admin',
            action: 'update_case',
            targetType: 'case',
            targetId: CASE_ID,
            outcome: 'blocked',
            reasonCodes: ['INVALID_INPUT'],
            rulesVersion: RULES_VERSION,
            accessCodeHash: 'secret-value',
          } as never)
        ),
      'AUDIT_CONFIDENTIALITY_VIOLATION'
    );

    await assertStorageError(
      () =>
        harness.withFixtureTransaction((tx) =>
          tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440803',
            timestamp: '2026-02-01T10:00:00.000Z',
            actorId: 'Admin-Delta',
            actorRole: 'admin',
            action: 'CONTACT-H-9999',
            targetType: 'case',
            targetId: CASE_ID,
            outcome: 'blocked',
            reasonCodes: ['INVALID_INPUT'],
            rulesVersion: RULES_VERSION,
          })
        ),
      'AUDIT_CONFIDENTIALITY_VIOLATION'
    );

    const dsc = await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Admin-Delta', actorRole: 'admin' },
      caseId: CASE_ID,
      field: 'contact_details',
      purpose: 'safe_contact_facilitation',
    });
    assert.equal(dsc.allowed, true);
    const allAuditJson = JSON.stringify(await storage.audit.listAll());
    assert.ok(!allAuditJson.includes('CONTACT-H-9999'));
    assert.ok(!allAuditJson.includes('Shelter E'));
    assert.ok(!allAuditJson.includes('synthetic-hash-never-audit'));

    // Mutating returned event cannot alter stored audit log.
    const events = await storage.audit.listAll();
    const originalOutcome = events[0].outcome;
    events[0].outcome = originalOutcome === 'allowed' ? 'blocked' : 'allowed';
    assert.equal((await storage.audit.listAll())[0].outcome, originalOutcome);
    assert.equal((await storage.audit.verifyChain()).valid, true);

    // Tampered copy is detected by verifyAuditChain().
    const tampered = await storage.audit.listAll();
    tampered[0].decisionCode = 'TAMPERED';
    const check = verifyAuditChain(tampered);
    assert.equal(check.valid, false);
    assert.equal(check.brokenAtSequence, 1);
  });

  it('rolls back state mutations and audit events atomically on simulated transaction failure', async () => {
    const { harness, storage } = await setupFullVerifiedCase();
    const preCase = await storage.cases.getById(CASE_ID);
    const preAuditCount = (await storage.audit.listAll()).length;

    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.cases.update(CASE_ID, (c) => ({ ...c, status: 'Closed' }));
          await tx.audit.append({
            id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440804',
            timestamp: '2026-02-01T10:00:00.000Z',
            caseId: CASE_ID,
            actorId: 'Admin-Delta',
            actorRole: 'admin',
            action: 'transition_case:Closed',
            targetType: 'case',
            targetId: CASE_ID,
            previousState: 'Active',
            resultingState: 'Closed',
            outcome: 'allowed',
            reasonCodes: ['TRANSITION_ALLOWED'],
            rulesVersion: RULES_VERSION,
          });
          throw new Error('Simulated persistence failure after audit append');
        }),
      /Simulated persistence failure/
    );

    const postCase = await storage.cases.getById(CASE_ID);
    const postAudit = await storage.audit.listAll();
    assert.equal(postCase?.status, preCase?.status);
    assert.equal(postCase?.version, preCase?.version);
    assert.equal(postAudit.length, preAuditCount);
    assert.equal((await storage.audit.verifyChain()).valid, true);
  });
});
