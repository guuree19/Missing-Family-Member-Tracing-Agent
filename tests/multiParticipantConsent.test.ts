/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type {
  AuthorizationContext,
  CaseParticipantRecord,
  CaseRecord,
  CaseUpdateRecord,
  ConsentPurpose,
  ConsentRecord,
  EvidenceRecord,
  MatchRecord,
  ParticipantRole,
  SafeguardingAssessmentRecord,
  SafetyGovernanceState,
  VerificationChecklist,
} from '../src/shared/types.ts';
import {
  evaluateMultiParticipantConsentAndSafeguarding,
  evaluatePreliminaryTracingReview,
  projectCaseDTO,
  projectMatchDTO,
  toPublicCaseDTO,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService } from '../server/services/workflowService.ts';
import { StorageIntegrityError } from '../server/storage/errors.ts';
import {
  createInMemoryStorage,
  createInMemoryTestFixtureHarness,
  executeWorkflowTransaction,
  seedSyntheticDemoData,
} from '../server/storage/inMemoryStorage.ts';

const CASE_ID = 'TR-DEMO-8001';
const OTHER_CASE_ID = 'TR-DEMO-8002';
const MATCH_ID = 'M-DEMO-8001';

const MISSING_SUBJ = 'SUBJ-MP-MISSING';
const INQUIRER_SUBJ = 'SUBJ-MP-INQUIRER';
const CANDIDATE_SUBJ = 'SUBJ-MP-CANDIDATE';
const RELATIVE_SUBJ = 'SUBJ-MP-RELATIVE';

const EVAL_TIME = '2026-04-10T12:00:00.000Z';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

function makeParticipant(
  id: string,
  subjectId: string,
  role: ParticipantRole,
  overrides: Partial<CaseParticipantRecord> = {}
): CaseParticipantRecord {
  return {
    id,
    caseId: CASE_ID,
    subjectId,
    role,
    labelPlaceholder: `PRIVATE-LABEL-${role.toUpperCase()}`,
    recordedAge: 32,
    isMinor: false,
    registeredAt: '2026-04-01T08:00:00.000Z',
    registeredByActorId: 'Admin-J4',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeEvidence(
  id: string,
  subjectId: string,
  evidenceType: EvidenceRecord['evidenceType'],
  overrides: Partial<EvidenceRecord> = {}
): EvidenceRecord {
  return {
    id,
    caseId: CASE_ID,
    subjectId,
    evidenceType,
    recordedByActorId: 'Recorder-J4',
    recordedAt: '2026-04-01T09:00:00.000Z',
    verificationStatus: 'verified',
    verifiedByActorId: 'Reviewer-J4',
    verifiedAt: '2026-04-01T09:30:00.000Z',
    version: 2,
    isDemoData: true,
    ...overrides,
  };
}

function makeConsent(
  id: string,
  subjectId: string,
  purpose: ConsentPurpose,
  evidenceRef: string,
  overrides: Partial<ConsentRecord> = {}
): ConsentRecord {
  return {
    id,
    caseId: CASE_ID,
    subjectId,
    purpose,
    permittedAction: `${purpose}_action`,
    status: 'granted',
    grantedAt: '2026-04-02T09:00:00.000Z',
    expiresAt: '2026-10-01T00:00:00.000Z',
    recordedByActorId: 'Recorder-J4',
    evidenceRef,
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeSafeguarding(
  id: string,
  subjectId: string,
  evidenceRef: string,
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return {
    id,
    caseId: CASE_ID,
    subjectId,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-04-02T10:00:00.000Z',
    assessorId: 'Reviewer-J4',
    evidenceRef,
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2026-10-01T00:00:00.000Z',
    recordedAge: 32,
    isMinor: false,
    isDemoData: true,
    ...overrides,
  };
}

function makeBaseGovernance(overrides: Partial<SafetyGovernanceState> = {}): SafetyGovernanceState {
  return {
    consentStatus: 'granted',
    protectionHold: 'none',
    riskAssessment: 'low',
    isMinor: false,
    bestInterestCleared: true,
    safeContactVerified: true,
    independentReviewerApproved: 'approved',
    independentReviewerId: 'Reviewer-J4',
    contactFacilitationAuthorizedBy: 'Contact-Approver-J4',
    reunificationAuthorizedBy: 'Reunification-Approver-J4',
    disclosureAuthorizedBy: 'Disclosure-Approver-J4',
    ...overrides,
  };
}

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: MISSING_SUBJ,
    label: 'Multi-Participant Case (Fictional)',
    age: 32,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Delta (Fictional)',
    lastKnownLocationPlaceholder: 'SENSITIVE-LOC-LAST-J4',
    currentLocationPlaceholder: 'SENSITIVE-LOC-CURR-J4',
    dateMissing: '2026-03-15',
    reasonPlaceholder: 'Separation scenario (Fictional)',
    notesPlaceholder: 'INTERNAL-NOTES-J4',
    status: 'Active',
    registeredAt: '2026-04-01T07:00:00.000Z',
    inquirerLabel: 'SENSITIVE-INQ-LABEL-J4',
    inquirerRelationPlaceholder: 'SENSITIVE-INQ-REL-J4',
    inquirerContactPlaceholder: 'SENSITIVE-INQ-CONTACT-J4',
    supportingDocumentLabel: 'SENSITIVE-DOC-LABEL-J4',
    governance: makeBaseGovernance(),
    ownerActorIds: ['Owner-J4'],
    assignedReviewerIds: ['Verifier-J4', 'Reviewer-J4', 'Admin-J4', 'Recorder-J4', INQUIRER_SUBJ],
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: MATCH_ID,
    caseId: CASE_ID,
    subjectId: MISSING_SUBJ,
    candidateLabel: 'CANDIDATE-LABEL-J4',
    candidateNotesPlaceholder: 'CANDIDATE-NOTES-J4',
    status: 'Pending Verification',
    proposedByUserId: 'Proposer-J4',
    proposedAt: '2026-04-03T09:00:00.000Z',
    checklist: { ...FULL_CHECKLIST },
    governance: makeBaseGovernance(),
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

const SAMPLE_UPDATES: CaseUpdateRecord[] = [
  {
    id: 'UPD-8001-1',
    caseId: CASE_ID,
    createdAt: '2026-04-02T12:00:00.000Z',
    authorId: 'Verifier-J4',
    authorLabel: 'Verifier Label',
    visibility: 'family_safe',
    message: 'Case registered in demo workflow.',
    statusChangedTo: 'Active',
  },
];

async function seedThreeParticipantWorkflow(options?: {
  missingAge?: number;
  missingIsMinor?: boolean;
  inquirerIsMinor?: boolean;
  skipConsentFor?: { subjectId: string; purpose: ConsentPurpose };
  skipSafeguardingFor?: string;
  specialistFor?: string[];
  initialTime?: string;
}) {
  let currentNow = options?.initialTime ?? '2026-04-05T10:00:00.000Z';
  const harness = createInMemoryTestFixtureHarness();
  const storage = harness.storage;
  const participants: CaseParticipantRecord[] = [
    makeParticipant('PRT-MISS', MISSING_SUBJ, 'missing_person', {
      recordedAge: options?.missingAge ?? 32,
      isMinor: options?.missingIsMinor ?? false,
    }),
    makeParticipant('PRT-INQ', INQUIRER_SUBJ, 'inquirer', {
      recordedAge: options?.inquirerIsMinor ? 14 : 38,
      isMinor: options?.inquirerIsMinor ?? false,
    }),
    makeParticipant('PRT-CAND', CANDIDATE_SUBJ, 'matched_candidate', {
      recordedAge: 32,
      isMinor: false,
    }),
  ];

  const purposes: ConsentPurpose[] = [
    'tracing',
    'identity_verification',
    'contact_facilitation',
    'information_disclosure',
  ];

  await harness.seed(async (tx) => {
    await tx.cases.save(
      makeCase({
        age: options?.missingAge ?? 32,
        governance: makeBaseGovernance({ isMinor: options?.missingIsMinor ?? false }),
      })
    );
    await tx.cases.save(
      makeCase({
        id: OTHER_CASE_ID,
        subjectId: 'SUBJ-OTHER-CASE',
        label: 'Other Case (Fictional)',
      })
    );
    await tx.matches.save(
      makeMatch({
        governance: makeBaseGovernance({ isMinor: options?.missingIsMinor ?? false }),
      })
    );

    for (const p of participants) {
      await tx.participants.save(p);
    }

    await tx.evidence.append(
      makeEvidence('EVD-ID-8001', MISSING_SUBJ, 'identity_reference', { matchId: MATCH_ID })
    );
    await tx.evidence.append(
      makeEvidence('EVD-CNT-8001', MISSING_SUBJ, 'contact_outcome', { matchId: MATCH_ID })
    );
    await tx.evidence.append(
      makeEvidence('EVD-REU-8001', MISSING_SUBJ, 'reunification_outcome', { matchId: MATCH_ID })
    );

    for (const p of participants) {
      const isSpecialist = options?.specialistFor?.includes(p.subjectId) ?? false;
      const sfgEvId = `EVD-SFG-${p.id}`;
      await tx.evidence.append(
        makeEvidence(
          sfgEvId,
          p.subjectId,
          isSpecialist ? 'specialist_safeguarding' : 'safeguarding_evidence'
        )
      );
      if (options?.skipSafeguardingFor !== p.subjectId) {
        await tx.safeguarding.append(
          makeSafeguarding(`SFG-${p.id}`, p.subjectId, sfgEvId, {
            recordedAge: p.recordedAge,
            isMinor: p.isMinor,
            ...(isSpecialist
              ? {
                  isSpecialistAssessment: true,
                  specialistAssessorId: 'Specialist-J4',
                  specialistEvidenceRef: sfgEvId,
                }
              : {}),
          })
        );
      }

      for (const purpose of purposes) {
        const cnsEvId = `EVD-CNS-${p.id}-${purpose}`;
        await tx.evidence.append(makeEvidence(cnsEvId, p.subjectId, 'consent_evidence'));
        if (
          options?.skipConsentFor?.subjectId === p.subjectId &&
          options?.skipConsentFor?.purpose === purpose
        ) {
          continue;
        }
        await tx.consents.append(makeConsent(`CNS-${p.id}-${purpose}`, p.subjectId, purpose, cnsEvId));
      }
    }
  });

  const service = createWorkflowService({
    storage,
    clock: () => currentNow,
  });

  return {
    storage,
    harness,
    service,
    participants,
    setNow: (iso: string) => {
      currentNow = iso;
    },
  };
}

describe('FL-002J.4 — Rules version and legacy fictional records integrity', () => {
  it('sets RULES_VERSION to 2026-12-30.fl002j8.v1 and stamps multi-participant decisions', () => {
    assert.equal(RULES_VERSION, '2026-12-30.fl002j8.v1');
    const decision = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: [],
      consentRecords: [],
      safeguardingAssessments: [],
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(decision.allowed, false);
    assert.equal(decision.rulesVersion, '2026-12-30.fl002j8.v1');
    assert.ok(decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));
    assert.ok(decision.reasonCodes.includes('REASSESSMENT_REQUIRED'));
  });

  it('does not fabricate participant, consent, or safeguarding records when seeding legacy demo data', async () => {
    const store = createInMemoryStorage();
    await seedSyntheticDemoData(store);

    for (const demoCaseId of ['TR-DEMO-4029', 'TR-DEMO-4030']) {
      assert.deepEqual(await store.participants.listByCaseId(demoCaseId), []);
      assert.deepEqual(await store.consents.listByCaseId(demoCaseId), []);
      assert.deepEqual(await store.safeguarding.listByCaseId(demoCaseId), []);
    }

    const legacyEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: 'TR-DEMO-4029',
      participants: await store.participants.listByCaseId('TR-DEMO-4029'),
      consentRecords: await store.consents.listByCaseId('TR-DEMO-4029'),
      safeguardingAssessments: await store.safeguarding.listByCaseId('TR-DEMO-4029'),
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(legacyEval.allowed, false);
    assert.ok(legacyEval.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));
  });
});

describe('FL-002J.4 — Explicit case participant registration, immutability, and audit binding', () => {
  it('registers participants with server-controlled metadata, rejects unauthorized callers, duplicates, and immutable field mutation', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
    });
    const service = createWorkflowService({
      storage,
      clock: () => '2026-04-04T10:00:00.000Z',
    });

    // Volunteer cannot register participants.
    const volRes = await service.registerParticipant({
      actor: { actorId: 'Vol-1', actorRole: 'volunteer' },
      participant: {
        id: 'PRT-1',
        caseId: CASE_ID,
        subjectId: MISSING_SUBJ,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-LABEL-VOL',
      },
    });
    assert.equal(volRes.allowed, false);
    assert.equal(volRes.decision.code, 'ROLE_NOT_AUTHORIZED');

    // Unassigned caseworker cannot register participants.
    const unassignedRes = await service.registerParticipant({
      actor: { actorId: 'Other-Worker', actorRole: 'caseworker' },
      participant: {
        id: 'PRT-1',
        caseId: CASE_ID,
        subjectId: MISSING_SUBJ,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-LABEL-UNASSIGNED',
      },
    });
    assert.equal(unassignedRes.allowed, false);
    assert.equal(unassignedRes.decision.code, 'CASE_SCOPE_DENIED');

    // Assigned admin succeeds and server controls timestamps/actor/version/isDemoData.
    const okRes = await service.registerParticipant({
      actor: { actorId: 'Admin-J4', actorRole: 'admin' },
      participant: {
        id: 'PRT-1',
        caseId: CASE_ID,
        subjectId: MISSING_SUBJ,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-LABEL-SECRET-XYZ',
        recordedAge: 32,
        isMinor: false,
      },
    });
    assert.equal(okRes.allowed, true);
    assert.equal(okRes.data?.registeredAt, '2026-04-04T10:00:00.000Z');
    assert.equal(okRes.data?.registeredByActorId, 'Admin-J4');
    assert.equal(okRes.data?.version, 1);
    assert.equal(okRes.data?.isDemoData, true);

    // Audit event is bound to participant and never leaks labelPlaceholder.
    const auditEvents = await storage.audit.listByCaseId(CASE_ID);
    const regAudit = auditEvents.find((e) => e.id === okRes.auditEventId);
    assert.ok(regAudit);
    assert.equal(regAudit.targetType, 'participant');
    assert.equal(regAudit.targetId, 'PRT-1');
    assert.equal(JSON.stringify(regAudit).includes('PRIVATE-LABEL-SECRET-XYZ'), false);

    // Duplicate (caseId, subjectId) pair is rejected.
    await assert.rejects(
      () =>
        service.registerParticipant({
          actor: { actorId: 'Admin-J4', actorRole: 'admin' },
          participant: {
            id: 'PRT-DUP',
            caseId: CASE_ID,
            subjectId: MISSING_SUBJ,
            role: 'inquirer',
            labelPlaceholder: 'Duplicate Subject',
          },
        }),
      (err: unknown) => err instanceof StorageIntegrityError && err.code === 'DUPLICATE_ID'
    );

    // Direct un-audited participant mutation via executeWorkflowTransaction is rejected.
    await assert.rejects(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.participants.update(
            'PRT-1',
            (curr) => ({ ...curr, labelPlaceholder: 'Tampered' }),
            { expectedVersion: 1 }
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'REPOSITORY_ACCESS_DENIED'
    );

    // Immutable participant fields (subjectId, role) cannot be mutated even inside fixture transaction.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.participants.update(
            'PRT-1',
            (curr) => ({ ...curr, subjectId: 'SUBJ-TAMPERED' }),
            { expectedVersion: 1 }
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'IMMUTABLE_FIELD_MUTATION'
    );
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.participants.update('PRT-1', (curr) => ({ ...curr, role: 'guardian' }), {
            expectedVersion: 1,
          });
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'IMMUTABLE_FIELD_MUTATION'
    );
  });

  it('binds consent, safeguarding, and evidence strictly to registered case participants', async () => {
    const { harness, service } = await seedThreeParticipantWorkflow();

    // Unregistered subject rejected for consent via service.
    const badConsent = await service.recordConsent({
      actor: { actorId: 'Recorder-J4', actorRole: 'caseworker' },
      consent: {
        id: 'CNS-UNREG',
        caseId: CASE_ID,
        subjectId: 'SUBJ-STRANGER',
        purpose: 'tracing',
        permittedAction: 'tracing_action',
        status: 'granted',
        expiresAt: '2026-10-01T00:00:00.000Z',
        evidenceRef: 'EVD-CNS-PRT-MISS-tracing',
        version: 1,
      },
    });
    assert.equal(badConsent.allowed, false);
    assert.equal(badConsent.decision.code, 'CROSS_SUBJECT_REFERENCE');

    // Unregistered subject rejected for safeguarding via service.
    const badSfg = await service.recordSafeguardingAssessment({
      actor: { actorId: 'Reviewer-J4', actorRole: 'caseworker' },
      assessment: {
        id: 'SFG-UNREG',
        caseId: CASE_ID,
        subjectId: 'SUBJ-STRANGER',
        status: 'completed',
        riskLevel: 'low',
        evidenceRef: 'EVD-SFG-PRT-MISS',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-01T00:00:00.000Z',
      },
    });
    assert.equal(badSfg.allowed, false);
    assert.equal(badSfg.decision.code, 'CROSS_SUBJECT_REFERENCE');

    // Unregistered subject rejected for evidence via storage validation.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.evidence.append(
            makeEvidence('EVD-UNREG', 'SUBJ-STRANGER', 'consent_evidence')
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'CROSS_SUBJECT_REFERENCE'
    );

    // Cross-case participant reference in rule evaluation fails closed.
    const crossCaseEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: [makeParticipant('PRT-X', 'SUBJ-X', 'missing_person', { caseId: OTHER_CASE_ID })],
      consentRecords: [],
      safeguardingAssessments: [],
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(crossCaseEval.allowed, false);
    assert.ok(crossCaseEval.reasonCodes.includes('PARTICIPANT_CASE_MISMATCH'));
  });
});

describe('FL-002J.4 — Cross-participant consent misuse prevention', () => {
  it('blocks one participant from granting or recording consent on behalf of another across storage, rules, and service', async () => {
    const { harness, service, participants } = await seedThreeParticipantWorkflow();

    // 1. Service rejects consentingParticipantId !== subjectId.
    const viaField = await service.recordConsent({
      actor: { actorId: 'Recorder-J4', actorRole: 'caseworker' },
      consent: {
        id: 'CNS-CROSS-1',
        caseId: CASE_ID,
        subjectId: MISSING_SUBJ,
        consentingParticipantId: INQUIRER_SUBJ,
        purpose: 'contact_facilitation',
        permittedAction: 'contact_facilitation_action',
        status: 'granted',
        expiresAt: '2026-10-01T00:00:00.000Z',
        evidenceRef: 'EVD-CNS-PRT-MISS-contact_facilitation',
        version: 2,
      },
    });
    assert.equal(viaField.allowed, false);
    assert.equal(viaField.decision.code, 'CROSS_PARTICIPANT_CONSENT_DENIED');

    // 2. Service rejects when actorId matches another participant's subjectId (even if assigned).
    const viaActor = await service.recordConsent({
      actor: { actorId: INQUIRER_SUBJ, actorRole: 'caseworker' },
      consent: {
        id: 'CNS-CROSS-2',
        caseId: CASE_ID,
        subjectId: MISSING_SUBJ,
        purpose: 'contact_facilitation',
        permittedAction: 'contact_facilitation_action',
        status: 'granted',
        expiresAt: '2026-10-01T00:00:00.000Z',
        evidenceRef: 'EVD-CNS-PRT-MISS-contact_facilitation',
        version: 2,
      },
    });
    assert.equal(viaActor.allowed, false);
    assert.equal(viaActor.decision.code, 'CROSS_PARTICIPANT_CONSENT_DENIED');

    // 3. Storage rejects consentingParticipantId !== subjectId and cross-participant recordedByActorId.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.consents.append(
            makeConsent(
              'CNS-CROSS-STORE-1',
              MISSING_SUBJ,
              'tracing',
              'EVD-CNS-PRT-MISS-tracing',
              { version: 2, consentingParticipantId: INQUIRER_SUBJ }
            )
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'CROSS_SUBJECT_REFERENCE'
    );
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.consents.append(
            makeConsent(
              'CNS-CROSS-STORE-2',
              MISSING_SUBJ,
              'tracing',
              'EVD-CNS-PRT-MISS-tracing',
              { version: 2, recordedByActorId: CANDIDATE_SUBJ }
            )
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'CROSS_SUBJECT_REFERENCE'
    );

    // 4. Storage rejects cross-participant supersession.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.consents.append(
            makeConsent(
              'CNS-CROSS-SUP',
              MISSING_SUBJ,
              'tracing',
              'EVD-CNS-PRT-MISS-tracing',
              {
                version: 2,
                supersedesRecordId: 'CNS-PRT-INQ-tracing',
                isVoluntaryRenewal: true,
                renewalReviewedByActorId: 'Reviewer-J4',
                renewalEvidenceRef: 'EVD-CNS-PRT-MISS-tracing',
                grantedAt: '2026-04-03T10:00:00.000Z',
              }
            )
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'CROSS_SUBJECT_REFERENCE'
    );

    // 5. Pure rule evaluation rejects cross-participant consent records even if others are valid.
    const ruleEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants,
      consentRecords: [
        makeConsent('C-M', MISSING_SUBJ, 'contact_facilitation', 'EVD-1', {
          consentingParticipantId: INQUIRER_SUBJ,
        }),
        makeConsent('C-I', INQUIRER_SUBJ, 'contact_facilitation', 'EVD-2'),
        makeConsent('C-C', CANDIDATE_SUBJ, 'contact_facilitation', 'EVD-3'),
      ],
      safeguardingAssessments: participants.map((p) =>
        makeSafeguarding(`S-${p.id}`, p.subjectId, `EVD-S-${p.id}`)
      ),
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(ruleEval.allowed, false);
    assert.equal(ruleEval.code, 'CROSS_PARTICIPANT_CONSENT_DENIED');
  });
});

describe('FL-002J.4 — Multi-participant consent enforcement across milestones and disclosure', () => {
  it('blocks verifyMatch, contact authorization, contact facilitation, Located, Reunited, and sensitive disclosure when ANY required participant consent is missing, withdrawn, expired, or conflicting', async () => {
    // 1. Missing candidate identity_verification consent blocks verifyMatch.
    const missingCand = await seedThreeParticipantWorkflow({
      skipConsentFor: { subjectId: CANDIDATE_SUBJ, purpose: 'identity_verification' },
    });
    const vmBlocked = await missingCand.service.verifyMatch({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-ID-8001',
    });
    assert.equal(vmBlocked.allowed, false);
    assert.ok(vmBlocked.decision.reasonCodes.includes('PARTICIPANT_CONSENT_REQUIRED'));

    // 2. Full valid multi-participant workflow succeeds through contact auth, facilitation, Located, Reunited, and disclosure.
    const full = await seedThreeParticipantWorkflow();
    const vmOk = await full.service.verifyMatch({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-ID-8001',
    });
    assert.equal(vmOk.allowed, true);

    full.setNow('2026-04-06T10:00:00.000Z');
    const cfaOk = await full.service.authorizeContactFacilitation({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
    });
    assert.equal(cfaOk.allowed, true);

    full.setNow('2026-04-07T10:00:00.000Z');
    const cfdOk = await full.service.recordContactFacilitated({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      contactOutcomeEvidenceId: 'EVD-CNT-8001',
    });
    assert.equal(cfdOk.allowed, true);

    const locOk = await full.service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      field: 'location',
      purpose: 'reunification_coordination',
    });
    assert.equal(locOk.allowed, true);

    // 3. Inquirer withdraws contact_facilitation consent -> blocks Reunited transition.
    full.setNow('2026-04-07T11:00:00.000Z');
    const withdrawInq = await full.service.recordConsent({
      actor: { actorId: 'Recorder-J4', actorRole: 'caseworker' },
      consent: {
        id: 'CNS-INQ-CNT-WDR',
        caseId: CASE_ID,
        subjectId: INQUIRER_SUBJ,
        purpose: 'contact_facilitation',
        permittedAction: 'contact_facilitation_action',
        status: 'withdrawn',
        evidenceRef: 'EVD-CNS-PRT-INQ-contact_facilitation',
        version: 2,
      },
    });
    assert.equal(withdrawInq.allowed, true);

    full.setNow('2026-04-07T12:00:00.000Z');
    const reunBlocked = await full.service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Reunited',
      matchId: MATCH_ID,
      reunificationOutcomeEvidenceId: 'EVD-REU-8001',
    });
    assert.equal(reunBlocked.allowed, false);
    assert.ok(reunBlocked.decision.reasonCodes.includes('CONSENT_WITHDRAWN'));

    // 4. Candidate withdraws information_disclosure consent -> blocks location, contact_details, match_candidate disclosure.
    const withdrawCandDisc = await full.service.recordConsent({
      actor: { actorId: 'Recorder-J4', actorRole: 'caseworker' },
      consent: {
        id: 'CNS-CAND-DSC-WDR',
        caseId: CASE_ID,
        subjectId: CANDIDATE_SUBJ,
        purpose: 'information_disclosure',
        permittedAction: 'information_disclosure_action',
        status: 'withdrawn',
        evidenceRef: 'EVD-CNS-PRT-CAND-information_disclosure',
        version: 2,
      },
    });
    assert.equal(withdrawCandDisc.allowed, true);

    for (const field of ['location', 'contact_details', 'match_candidate'] as const) {
      const discBlocked = await full.service.evaluateAuthorizedDisclosure({
        actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
        caseId: CASE_ID,
        field,
        purpose: 'reunification_coordination',
      });
      assert.equal(discBlocked.allowed, false, `${field} disclosure must be blocked`);
      assert.ok(discBlocked.decision.reasonCodes.includes('CONSENT_WITHDRAWN'));
    }

    // 5. Missing inquirer contact_facilitation consent blocks authorizeContactFacilitation & recordContactFacilitated.
    const missingInqContact = await seedThreeParticipantWorkflow({
      skipConsentFor: { subjectId: INQUIRER_SUBJ, purpose: 'contact_facilitation' },
    });
    assert.equal(
      (
        await missingInqContact.service.verifyMatch({
          actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
          caseId: CASE_ID,
          matchId: MATCH_ID,
          identityEvidenceId: 'EVD-ID-8001',
        })
      ).allowed,
      true
    );
    const cfaBlocked = await missingInqContact.service.authorizeContactFacilitation({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
    });
    assert.equal(cfaBlocked.allowed, false);
    assert.ok(cfaBlocked.decision.reasonCodes.includes('PARTICIPANT_CONSENT_REQUIRED'));

    // 6. Expired or conflicting consent for a single participant blocks multi-participant evaluation.
    const expiredEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: full.participants,
      consentRecords: [
        makeConsent('C1', MISSING_SUBJ, 'contact_facilitation', 'EVD-1'),
        makeConsent('C2', INQUIRER_SUBJ, 'contact_facilitation', 'EVD-2', {
          expiresAt: '2026-04-09T00:00:00.000Z',
        }),
        makeConsent('C3', CANDIDATE_SUBJ, 'contact_facilitation', 'EVD-3'),
      ],
      safeguardingAssessments: full.participants.map((p) =>
        makeSafeguarding(`S-${p.id}`, p.subjectId, `EVD-S-${p.id}`)
      ),
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(expiredEval.allowed, false);
    assert.ok(expiredEval.reasonCodes.includes('CONSENT_EXPIRED'));

    const conflictEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: full.participants,
      consentRecords: [
        makeConsent('C1', MISSING_SUBJ, 'contact_facilitation', 'EVD-1'),
        makeConsent('C2a', INQUIRER_SUBJ, 'contact_facilitation', 'EVD-2a', { version: 1 }),
        makeConsent('C2b', INQUIRER_SUBJ, 'contact_facilitation', 'EVD-2b', {
          version: 2,
          status: 'pending',
          grantedAt: undefined,
          expiresAt: undefined,
        }),
        makeConsent('C3', CANDIDATE_SUBJ, 'contact_facilitation', 'EVD-3'),
      ],
      safeguardingAssessments: full.participants.map((p) =>
        makeSafeguarding(`S-${p.id}`, p.subjectId, `EVD-S-${p.id}`)
      ),
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(conflictEval.allowed, false);
    assert.ok(conflictEval.reasonCodes.includes('CONSENT_CONFLICT'));

    // 7. Missing candidate identity_verification consent blocks Located transition.
    const locatedMissingCand = await seedThreeParticipantWorkflow();
    assert.equal(
      (
        await locatedMissingCand.service.verifyMatch({
          actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
          caseId: CASE_ID,
          matchId: MATCH_ID,
          identityEvidenceId: 'EVD-ID-8001',
        })
      ).allowed,
      true
    );
    await locatedMissingCand.service.recordConsent({
      actor: { actorId: 'Recorder-J4', actorRole: 'caseworker' },
      consent: {
        id: 'CNS-CAND-IDV-WDR',
        caseId: CASE_ID,
        subjectId: CANDIDATE_SUBJ,
        purpose: 'identity_verification',
        permittedAction: 'identity_verification_action',
        status: 'withdrawn',
        evidenceRef: 'EVD-CNS-PRT-CAND-identity_verification',
        version: 2,
      },
    });
    const locBlocked = await locatedMissingCand.service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Located',
      matchId: MATCH_ID,
    });
    assert.equal(locBlocked.allowed, false);
    assert.ok(locBlocked.decision.reasonCodes.includes('CONSENT_WITHDRAWN'));
  });
});

describe('FL-002J.4 — Minor participant protection and safeguarding', () => {
  it('enforces specialist safeguarding for ANY minor participant and blocks downgrading minor status', async () => {
    // Minor inquirer without specialist assessment blocks contact facilitation and disclosure.
    const minorInqNoSpec = await seedThreeParticipantWorkflow({ inquirerIsMinor: true });
    const checkNoSpec = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: minorInqNoSpec.participants,
      consentRecords: await minorInqNoSpec.storage.consents.listByCaseId(CASE_ID),
      safeguardingAssessments: await minorInqNoSpec.storage.safeguarding.listByCaseId(CASE_ID),
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(checkNoSpec.allowed, false);
    assert.equal(checkNoSpec.code, 'SPECIALIST_SAFEGUARDING_REQUIRED');

    // Service refuses downgrading minor participant to isMinor === false.
    const downgrade = await minorInqNoSpec.service.recordSafeguardingAssessment({
      actor: { actorId: 'Reviewer-J4', actorRole: 'caseworker' },
      assessment: {
        id: 'SFG-DOWNGRADE',
        caseId: CASE_ID,
        subjectId: INQUIRER_SUBJ,
        status: 'completed',
        riskLevel: 'low',
        evidenceRef: 'EVD-SFG-PRT-INQ',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-01T00:00:00.000Z',
        isMinor: false,
      },
    });
    assert.equal(downgrade.allowed, false);
    assert.ok(downgrade.decision.reasonCodes.includes('MINOR_STATUS_MISMATCH'));

    // With valid specialist assessment for the minor participant, evaluation passes.
    const minorInqWithSpec = await seedThreeParticipantWorkflow({
      inquirerIsMinor: true,
      specialistFor: [INQUIRER_SUBJ],
    });
    const checkWithSpec = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: minorInqWithSpec.participants,
      consentRecords: await minorInqWithSpec.storage.consents.listByCaseId(CASE_ID),
      safeguardingAssessments: await minorInqWithSpec.storage.safeguarding.listByCaseId(CASE_ID),
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(checkWithSpec.allowed, true);

    // Active protection hold on ANY participant (e.g., affected_relative) blocks everything.
    const rel = makeParticipant('PRT-REL', RELATIVE_SUBJ, 'affected_relative', {
      recordedAge: 10,
      isMinor: true,
    });
    const holdEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_ID,
      participants: [...minorInqWithSpec.participants, rel],
      consentRecords: [
        ...(await minorInqWithSpec.storage.consents.listByCaseId(CASE_ID)),
        makeConsent('CNS-REL', RELATIVE_SUBJ, 'contact_facilitation', 'EVD-REL'),
      ],
      safeguardingAssessments: [
        ...(await minorInqWithSpec.storage.safeguarding.listByCaseId(CASE_ID)),
        makeSafeguarding('SFG-REL', RELATIVE_SUBJ, 'EVD-SFG-REL', {
          recordedAge: 10,
          isMinor: true,
          protectionHold: 'active',
          isSpecialistAssessment: true,
          specialistAssessorId: 'Specialist-J4',
          specialistEvidenceRef: 'EVD-SPEC-REL',
        }),
      ],
      requiredPurpose: 'contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(holdEval.allowed, false);
    assert.equal(holdEval.code, 'PROTECTION_HOLD_ACTIVE');
  });
});

describe('FL-002J.4 — Safe preliminary tracing review separation', () => {
  it('permits preliminary tracing with valid tracing consent and no hold while never authorizing identity verification, contact, or disclosure', async () => {
    const { service, storage, participants } = await seedThreeParticipantWorkflow({
      skipConsentFor: { subjectId: INQUIRER_SUBJ, purpose: 'contact_facilitation' },
    });

    const tracingRes = await service.evaluatePreliminaryTracing({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
    });
    assert.equal(tracingRes.allowed, true);
    assert.equal(tracingRes.data?.permitsIdentityVerification, false);
    assert.equal(tracingRes.data?.permitsContactFacilitation, false);
    assert.equal(tracingRes.data?.permitsSensitiveDisclosure, false);

    // Tracing audit event is recorded.
    const tracingAudit = (await storage.audit.listByCaseId(CASE_ID)).find(
      (e) => e.id === tracingRes.auditEventId
    );
    assert.ok(tracingAudit);
    assert.equal(tracingAudit.action, 'preliminary_tracing_review');
    assert.equal(tracingAudit.outcome, 'allowed');

    // Unassigned caller is denied.
    const unassigned = await service.evaluatePreliminaryTracing({
      actor: { actorId: 'Stranger-Worker', actorRole: 'caseworker' },
      caseId: CASE_ID,
    });
    assert.equal(unassigned.allowed, false);
    assert.equal(unassigned.decision.code, 'CASE_SCOPE_DENIED');

    // Missing or withdrawn tracing consent blocks preliminary tracing.
    const noTracing = await seedThreeParticipantWorkflow({
      skipConsentFor: { subjectId: MISSING_SUBJ, purpose: 'tracing' },
    });
    const deniedNoTracing = await noTracing.service.evaluatePreliminaryTracing({
      actor: { actorId: 'Verifier-J4', actorRole: 'caseworker' },
      caseId: CASE_ID,
    });
    assert.equal(deniedNoTracing.allowed, false);
    assert.equal(deniedNoTracing.decision.code, 'TRACING_CONSENT_REQUIRED');

    // Active protection hold blocks preliminary tracing.
    const holdTracing = evaluatePreliminaryTracingReview({
      actorRole: 'caseworker',
      actorId: 'Verifier-J4',
      caseRecord: makeCase(),
      participants,
      consentRecords: [makeConsent('C-TR', MISSING_SUBJ, 'tracing', 'EVD-TR')],
      safeguardingAssessments: [
        makeSafeguarding('S-TR', MISSING_SUBJ, 'EVD-S', { protectionHold: 'active' }),
      ],
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(holdTracing.allowed, false);
    assert.equal(holdTracing.decision.code, 'PROTECTION_HOLD_ACTIVE');
  });
});

describe('FL-002J.4 — Participant confidentiality in DTOs', () => {
  it('never exposes participant lists, participant subjectIds, or labelPlaceholder values and withholds sensitive staff fields if any participant lacks disclosure consent', () => {
    const participants: CaseParticipantRecord[] = [
      makeParticipant('PRT-M', MISSING_SUBJ, 'missing_person'),
      makeParticipant('PRT-I', INQUIRER_SUBJ, 'inquirer'),
    ];
    const validConsents: ConsentRecord[] = participants.map((p) =>
      makeConsent(`C-${p.id}`, p.subjectId, 'information_disclosure', `EVD-C-${p.id}`)
    );
    const validSafeguarding: SafeguardingAssessmentRecord[] = participants.map((p) =>
      makeSafeguarding(`S-${p.id}`, p.subjectId, `EVD-S-${p.id}`)
    );
    const caseRecord = makeCase({
      governance: makeBaseGovernance({
        consentRecords: validConsents,
        safeguardingAssessments: validSafeguarding,
      }),
    });

    const staffCtx: AuthorizationContext = {
      actorId: 'Admin-J4',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'reunification_coordination',
      evaluatedAt: EVAL_TIME,
    };

    const allowedProj = projectCaseDTO(caseRecord, SAMPLE_UPDATES, staffCtx, participants);
    assert.equal(allowedProj.allowed, true);
    assert.ok(allowedProj.dto);
    const allowedJson = JSON.stringify(allowedProj.dto);
    assert.equal('participants' in allowedProj.dto, false);
    assert.equal(allowedJson.includes('PRIVATE-LABEL-'), false);
    assert.equal(allowedJson.includes(INQUIRER_SUBJ), false);
    assert.equal('lastKnownLocationPlaceholder' in allowedProj.dto, true);
    assert.equal('supportingDocumentLabel' in allowedProj.dto, true);

    // Public, family, and match DTOs also never expose participant info.
    const familyCtx: AuthorizationContext = {
      actorId: 'Owner-J4',
      actorRole: 'family',
      targetCaseId: CASE_ID,
      purpose: 'status_check',
      evaluatedAt: EVAL_TIME,
    };
    const pubJson = JSON.stringify(toPublicCaseDTO(caseRecord, SAMPLE_UPDATES, familyCtx));
    assert.equal(pubJson.includes('PRIVATE-LABEL-'), false);
    assert.equal(pubJson.includes(INQUIRER_SUBJ), false);

    const matchProj = projectMatchDTO(
      makeMatch({
        governance: makeBaseGovernance({
          consentRecords: validConsents,
          safeguardingAssessments: validSafeguarding,
        }),
      }),
      staffCtx,
      caseRecord,
      participants
    );
    assert.equal(matchProj.allowed, true);
    const matchJson = JSON.stringify(matchProj.dto);
    assert.equal(matchJson.includes('PRIVATE-LABEL-'), false);
    assert.equal(matchJson.includes(INQUIRER_SUBJ), false);

    // Withdraw inquirer disclosure consent -> ALL sensitive staff DTO fields are withheld.
    const partialCase = makeCase({
      governance: makeBaseGovernance({
        consentRecords: [
          validConsents[0],
          makeConsent('C-I-WDR', INQUIRER_SUBJ, 'information_disclosure', 'EVD-C-I', {
            status: 'withdrawn',
            grantedAt: undefined,
            expiresAt: undefined,
            withdrawnAt: '2026-04-05T00:00:00.000Z',
            version: 2,
          }),
        ],
        safeguardingAssessments: validSafeguarding,
      }),
    });
    const withheldProj = projectCaseDTO(
      partialCase,
      SAMPLE_UPDATES,
      { ...staffCtx, purpose: 'reunification_coordination' },
      participants
    );
    assert.equal(withheldProj.allowed, true);
    assert.ok(withheldProj.dto);
    for (const key of [
      'lastKnownLocationPlaceholder',
      'currentLocationPlaceholder',
      'inquirerLabel',
      'inquirerRelationPlaceholder',
      'inquirerContactPlaceholder',
      'supportingDocumentLabel',
      'assignedReviewerIds',
    ]) {
      assert.equal(key in withheldProj.dto, false, `must withhold ${key} when any participant withdrew`);
    }

    const reviewWithheldProj = projectCaseDTO(
      partialCase,
      SAMPLE_UPDATES,
      { ...staffCtx, purpose: 'case_review' },
      participants
    );
    assert.equal(reviewWithheldProj.allowed, true);
    assert.ok(reviewWithheldProj.dto);
    assert.equal('supportingDocumentLabel' in reviewWithheldProj.dto, false);
    assert.equal('assignedReviewerIds' in reviewWithheldProj.dto, false);
  });
});
