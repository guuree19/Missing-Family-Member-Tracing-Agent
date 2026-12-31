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
  toInternalCaseDTO,
  toPublicCaseDTO,
} from '../server/rules/caseRules.ts';
import { ALLOWED_AUDIT_REASON_CODES, RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService, type WorkflowServiceOptions } from '../server/services/workflowService.ts';
import { StorageIntegrityError } from '../server/storage/errors.ts';
import {
  createInMemoryStorage,
  createInMemoryTestFixtureHarness,
  seedSyntheticDemoData,
} from '../server/storage/inMemoryStorage.ts';
import {
  computeAuditCheckpoint,
  isValidOpaqueAuditId,
  isValidSystemAuditEventId,
  validateAuditEvent,
  verifyAuditChain,
} from '../server/storage/validation.ts';

const EVAL_TIME = '2026-04-10T12:00:00.000Z';
const CASE_ZERO_ID = 'TR-DEMO-8801';
const MATCH_ZERO_ID = 'M-DEMO-8801';
const SUBJ_ZERO = 'SUBJ-J8-ZERO';

const CASE_INCOMPLETE_ID = 'TR-DEMO-8802';
const MATCH_INCOMPLETE_ID = 'M-DEMO-8802';
const SUBJ_INQ_ONLY = 'SUBJ-J8-INQ';
const SUBJ_CAND_ONLY = 'SUBJ-J8-CAND';

const CASE_LEGACY_ID = 'TR-LEGACY-SINGLE-8803';
const MATCH_LEGACY_ID = 'M-LEGACY-8803';
const SUBJ_LEGACY = 'SUBJ-J8-LEGACY';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

function makeGovernance(overrides: Partial<SafetyGovernanceState> = {}): SafetyGovernanceState {
  return {
    consentStatus: 'granted',
    protectionHold: 'none',
    riskAssessment: 'low',
    isMinor: false,
    bestInterestCleared: true,
    safeContactVerified: true,
    independentReviewerApproved: 'approved',
    independentReviewerId: 'Reviewer-J8',
    contactFacilitationAuthorizedBy: 'Approver-J8',
    reunificationAuthorizedBy: 'Reunifier-J8',
    disclosureAuthorizedBy: 'Discloser-J8',
    ...overrides,
  };
}

function makeEvidence(
  id: string,
  caseId: string,
  subjectId: string,
  evidenceType: EvidenceRecord['evidenceType'],
  overrides: Partial<EvidenceRecord> = {}
): EvidenceRecord {
  return {
    id,
    caseId,
    subjectId,
    evidenceType,
    recordedByActorId: 'Recorder-J8',
    recordedAt: '2026-04-01T08:00:00.000Z',
    verificationStatus: 'verified',
    verifiedByActorId: 'Reviewer-J8',
    verifiedAt: '2026-04-01T09:00:00.000Z',
    version: 2,
    isDemoData: true,
    ...overrides,
  };
}

function makeConsent(
  id: string,
  caseId: string,
  subjectId: string,
  purpose: ConsentPurpose,
  evidenceRef: string,
  overrides: Partial<ConsentRecord> = {}
): ConsentRecord {
  return {
    id,
    caseId,
    subjectId,
    purpose,
    permittedAction: `${purpose}_action`,
    status: 'granted',
    grantedAt: '2026-04-02T09:00:00.000Z',
    expiresAt: '2026-10-01T00:00:00.000Z',
    recordedByActorId: 'Recorder-J8',
    evidenceRef,
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeSafeguarding(
  id: string,
  caseId: string,
  subjectId: string,
  evidenceRef: string,
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return {
    id,
    caseId,
    subjectId,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-04-02T10:00:00.000Z',
    assessorId: 'Reviewer-J8',
    evidenceRef,
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2026-10-01T00:00:00.000Z',
    recordedAge: 34,
    isMinor: false,
    isDemoData: true,
    ...overrides,
  };
}

function makeParticipant(
  id: string,
  caseId: string,
  subjectId: string,
  role: ParticipantRole
): CaseParticipantRecord {
  return {
    id,
    caseId,
    subjectId,
    role,
    labelPlaceholder: `PRIVATE-LABEL-${role}`,
    recordedAge: 34,
    isMinor: false,
    registeredAt: '2026-04-01T07:30:00.000Z',
    registeredByActorId: 'Admin-J8',
    version: 1,
    isDemoData: true,
  };
}

function makeCase(caseId: string, subjectId: string, overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: caseId,
    subjectId,
    label: 'Fictional Subject J8 (Demo)',
    age: 34,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector J8 (Fictional)',
    lastKnownLocationPlaceholder: 'SENSITIVE-LAST-LOC-J8',
    currentLocationPlaceholder: 'SENSITIVE-CURR-LOC-J8',
    dateMissing: '2026-03-10',
    reasonPlaceholder: 'Scenario J8 (Fictional)',
    notesPlaceholder: 'INTERNAL-NOTES-J8',
    status: 'Active',
    registeredAt: '2026-04-01T07:00:00.000Z',
    inquirerLabel: 'SENSITIVE-INQ-LABEL-J8',
    inquirerRelationPlaceholder: 'SENSITIVE-INQ-REL-J8',
    inquirerContactPlaceholder: 'SENSITIVE-INQ-CONTACT-J8',
    supportingDocumentLabel: 'SENSITIVE-DOC-LABEL-J8',
    governance: makeGovernance(),
    ownerActorIds: ['Owner-J8'],
    assignedReviewerIds: ['Verifier-J8', 'Reviewer-J8', 'Admin-J8', 'Approver-J8', 'Recorder-J8'],
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeMatch(
  matchId: string,
  caseId: string,
  subjectId: string,
  overrides: Partial<MatchRecord> = {}
): MatchRecord {
  return {
    id: matchId,
    caseId,
    subjectId,
    candidateLabel: 'SENSITIVE-CANDIDATE-LABEL-J8',
    candidateNotesPlaceholder: 'SENSITIVE-CANDIDATE-NOTES-J8',
    status: 'Pending Verification',
    proposedByUserId: 'Proposer-J8',
    proposedAt: '2026-04-03T09:00:00.000Z',
    checklist: { ...FULL_CHECKLIST },
    governance: makeGovernance(),
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

const SAMPLE_UPDATES = (caseId: string): CaseUpdateRecord[] => [
  {
    id: `UPD-${caseId}`,
    caseId,
    createdAt: '2026-04-02T11:00:00.000Z',
    authorId: 'Verifier-J8',
    authorLabel: 'Staff Demo J8',
    visibility: 'family_safe',
    message: 'Routine status update (Demo).',
    statusChangedTo: 'Active',
  },
];

describe('FL-002J.8 — Zero participants and legacy single-subject consent fail closed (M-NEW-1)', () => {
  it('blocks consent/safeguarding registration, verification, contact, Located/Reunited, and sensitive disclosures when zero participants exist', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const consents: ConsentRecord[] = [
      makeConsent('CNS-Z-TRC', CASE_ZERO_ID, SUBJ_ZERO, 'tracing', 'EVD-Z-TRC'),
      makeConsent('CNS-Z-ID', CASE_ZERO_ID, SUBJ_ZERO, 'identity_verification', 'EVD-Z-IDCON'),
      makeConsent('CNS-Z-CNT', CASE_ZERO_ID, SUBJ_ZERO, 'contact_facilitation', 'EVD-Z-CNT'),
      makeConsent('CNS-Z-DSC', CASE_ZERO_ID, SUBJ_ZERO, 'information_disclosure', 'EVD-Z-DSC'),
    ];
    const safeguarding: SafeguardingAssessmentRecord[] = [
      makeSafeguarding('SFG-Z-1', CASE_ZERO_ID, SUBJ_ZERO, 'EVD-Z-SFG'),
    ];

    await harness.seed(async (tx) => {
      await tx.cases.save(
        makeCase(CASE_ZERO_ID, SUBJ_ZERO, {
          governance: makeGovernance({
            consentRecords: consents,
            safeguardingAssessments: safeguarding,
          }),
        })
      );
      await tx.matches.save(
        makeMatch(MATCH_ZERO_ID, CASE_ZERO_ID, SUBJ_ZERO, {
          status: 'Pending Verification',
          identityEvidenceRef: 'EVD-Z-IDREF',
          governance: makeGovernance({
            consentRecords: consents,
            safeguardingAssessments: safeguarding,
          }),
        })
      );
      for (const ev of [
        makeEvidence('EVD-Z-TRC', CASE_ZERO_ID, SUBJ_ZERO, 'consent_evidence'),
        makeEvidence('EVD-Z-IDCON', CASE_ZERO_ID, SUBJ_ZERO, 'consent_evidence'),
        makeEvidence('EVD-Z-CNT', CASE_ZERO_ID, SUBJ_ZERO, 'consent_evidence'),
        makeEvidence('EVD-Z-DSC', CASE_ZERO_ID, SUBJ_ZERO, 'consent_evidence'),
        makeEvidence('EVD-Z-SFG', CASE_ZERO_ID, SUBJ_ZERO, 'safeguarding_evidence'),
        makeEvidence('EVD-Z-IDREF', CASE_ZERO_ID, SUBJ_ZERO, 'identity_reference', {
          matchId: MATCH_ZERO_ID,
        }),
        makeEvidence('EVD-Z-OUT', CASE_ZERO_ID, SUBJ_ZERO, 'contact_outcome', {
          matchId: MATCH_ZERO_ID,
        }),
        makeEvidence('EVD-Z-REU', CASE_ZERO_ID, SUBJ_ZERO, 'reunification_outcome', {
          matchId: MATCH_ZERO_ID,
        }),
      ]) {
        await tx.evidence.append(ev);
      }
      for (const c of consents) {
        await tx.consents.append(c);
      }
      for (const s of safeguarding) {
        await tx.safeguarding.append(s);
      }
    });

    const service = createWorkflowService({
      storage: harness.storage,
      clock: () => EVAL_TIME,
    });

    // Zero participants blocks recordConsent & recordSafeguardingAssessment
    const conRes = await service.recordConsent({
      actor: { actorId: 'Admin-J8', actorRole: 'admin' },
      consent: {
        id: 'CNS-Z-NEW',
        caseId: CASE_ZERO_ID,
        subjectId: SUBJ_ZERO,
        purpose: 'tracing',
        permittedAction: 'tracing_action',
        status: 'granted',
        expiresAt: '2026-10-01T00:00:00.000Z',
        evidenceRef: 'EVD-Z-TRC',
        version: 1,
      },
    });
    assert.equal(conRes.allowed, false);
    assert.equal(conRes.decision.code, 'PARTICIPANTS_NOT_REGISTERED');

    const sfgRes = await service.recordSafeguardingAssessment({
      actor: { actorId: 'Admin-J8', actorRole: 'admin' },
      assessment: {
        id: 'SFG-Z-NEW',
        caseId: CASE_ZERO_ID,
        subjectId: SUBJ_ZERO,
        status: 'completed',
        riskLevel: 'low',
        evidenceRef: 'EVD-Z-SFG',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-01T00:00:00.000Z',
      },
    });
    assert.equal(sfgRes.allowed, false);
    assert.equal(sfgRes.decision.code, 'PARTICIPANTS_NOT_REGISTERED');

    // verifyMatch fails closed even with single-subject consents/safeguarding/evidence present
    const verifyRes = await service.verifyMatch({
      actor: { actorId: 'Verifier-J8', actorRole: 'caseworker' },
      caseId: CASE_ZERO_ID,
      matchId: MATCH_ZERO_ID,
      expectedMatchVersion: 1,
      identityEvidenceId: 'EVD-Z-IDREF',
    });
    assert.equal(verifyRes.allowed, false);
    assert.ok(verifyRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    // Prepare verified + authorized match fixture still having zero participants
    await harness.withFixtureTransaction(async (tx) => {
      await tx.matches.update(
        MATCH_ZERO_ID,
        (curr) => ({
          ...curr,
          status: 'Verified',
          verifiedByUserId: 'Verifier-J8',
          verifiedAt: '2026-04-04T09:00:00.000Z',
          contactAuthorizationApprovedAt: '2026-04-05T09:00:00.000Z',
          contactAuthorizationApprovedBy: 'Approver-J8',
        }),
        { expectedVersion: 1 }
      );
    });

    const authContactRes = await service.authorizeContactFacilitation({
      actor: { actorId: 'Approver-J8', actorRole: 'admin' },
      caseId: CASE_ZERO_ID,
      matchId: MATCH_ZERO_ID,
      expectedMatchVersion: 2,
    });
    assert.equal(authContactRes.allowed, false);
    assert.ok(authContactRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    const facRes = await service.recordContactFacilitated({
      actor: { actorId: 'Admin-J8', actorRole: 'admin' },
      caseId: CASE_ZERO_ID,
      matchId: MATCH_ZERO_ID,
      expectedMatchVersion: 2,
      contactOutcomeEvidenceId: 'EVD-Z-OUT',
    });
    assert.equal(facRes.allowed, false);
    assert.ok(facRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    // Prepare facilitated match & Located case still having zero participants -> Located & Reunited both fail closed
    const locTrans = await service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J8', actorRole: 'caseworker' },
      caseId: CASE_ZERO_ID,
      toStatus: 'Located',
      expectedCaseVersion: 1,
      matchId: MATCH_ZERO_ID,
    });
    assert.equal(locTrans.allowed, false);
    assert.ok(locTrans.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    await harness.withFixtureTransaction(async (tx) => {
      await tx.cases.update(
        CASE_ZERO_ID,
        (curr) => ({ ...curr, status: 'Located' }),
        { expectedVersion: 1 }
      );
      await tx.matches.update(
        MATCH_ZERO_ID,
        (curr) => ({
          ...curr,
          contactFacilitatedAt: '2026-04-06T09:00:00.000Z',
          contactFacilitatedBy: 'Admin-J8',
          contactOutcomeEvidenceRef: 'EVD-Z-OUT',
        }),
        { expectedVersion: 2 }
      );
    });

    const reunTrans = await service.transitionCaseStatus({
      actor: { actorId: 'Admin-J8', actorRole: 'admin' },
      caseId: CASE_ZERO_ID,
      toStatus: 'Reunited',
      expectedCaseVersion: 2,
      matchId: MATCH_ZERO_ID,
      reunificationOutcomeEvidenceId: 'EVD-Z-REU',
    });
    assert.equal(reunTrans.allowed, false);
    assert.ok(reunTrans.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    for (const field of ['location', 'contact_details', 'match_candidate'] as const) {
      const disc = await service.evaluateAuthorizedDisclosure({
        actor: { actorId: 'Admin-J8', actorRole: 'admin' },
        caseId: CASE_ZERO_ID,
        field,
        purpose: field === 'match_candidate' ? 'case_review' : 'reunification_coordination',
      });
      assert.equal(disc.allowed, false, `zero participants must block disclosure(${field})`);
      assert.ok(disc.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));
    }

    // DTO projections fail closed on sensitive fields when participants are empty/omitted
    const loadedCase = (await harness.storage.cases.getById(CASE_ZERO_ID))!;
    const loadedMatch = (await harness.storage.matches.getById(MATCH_ZERO_ID))!;
    const staffCtx: AuthorizationContext = {
      actorId: 'Admin-J8',
      actorRole: 'admin',
      targetCaseId: CASE_ZERO_ID,
      purpose: 'reunification_coordination',
      evaluatedAt: EVAL_TIME,
    };

    const caseDtoRes = projectCaseDTO(loadedCase, SAMPLE_UPDATES(CASE_ZERO_ID), staffCtx, []);
    assert.equal(caseDtoRes.allowed, true);
    assert.ok(caseDtoRes.dto);
    const caseDtoJson = JSON.stringify(caseDtoRes.dto);
    for (const secret of [
      'SENSITIVE-LAST-LOC-J8',
      'SENSITIVE-CURR-LOC-J8',
      'SENSITIVE-INQ-LABEL-J8',
      'SENSITIVE-INQ-REL-J8',
      'SENSITIVE-INQ-CONTACT-J8',
      'SENSITIVE-DOC-LABEL-J8',
    ]) {
      assert.equal(caseDtoJson.includes(secret), false, `projectCaseDTO must withhold ${secret}`);
    }
    assert.equal('assignedReviewerIds' in caseDtoRes.dto, false);

    const internalDto = toInternalCaseDTO(loadedCase, SAMPLE_UPDATES(CASE_ZERO_ID), {
      ...staffCtx,
      purpose: 'case_review',
    });
    assert.equal('supportingDocumentLabel' in internalDto, false);
    assert.equal('assignedReviewerIds' in internalDto, false);

    const matchDtoRes = projectMatchDTO(
      loadedMatch,
      { ...staffCtx, purpose: 'case_review' },
      loadedCase,
      []
    );
    assert.equal(matchDtoRes.allowed, false);
    assert.equal(matchDtoRes.dto, null);
    assert.ok(matchDtoRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    // Preliminary tracing & redacted status disclosures stay functional without participant fabrication
    const tracing = evaluatePreliminaryTracingReview({
      actorRole: 'caseworker',
      actorId: 'Verifier-J8',
      caseRecord: loadedCase,
      participants: [],
      consentRecords: consents,
      safeguardingAssessments: safeguarding,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(tracing.allowed, true);
    assert.equal(tracing.permitsIdentityVerification, false);
    assert.equal(tracing.permitsContactFacilitation, false);
    assert.equal(tracing.permitsSensitiveDisclosure, false);

    const statusDisc = await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Owner-J8', actorRole: 'family' },
      caseId: CASE_ZERO_ID,
      field: 'status_summary',
      purpose: 'status_check',
    });
    assert.equal(statusDisc.allowed, true);

    const famDto = toPublicCaseDTO(loadedCase, SAMPLE_UPDATES(CASE_ZERO_ID), {
      actorId: 'Owner-J8',
      actorRole: 'family',
      targetCaseId: CASE_ZERO_ID,
      purpose: 'status_check',
      evaluatedAt: EVAL_TIME,
    });
    assert.ok(famDto);
    assert.equal(famDto.status, 'Located');
    assert.equal(JSON.stringify(famDto).includes('SENSITIVE-'), false);
  });

  it('blocks legacy cases with modern single-subject consent without fabricating demo participants or consents', async () => {
    const legacyStore = createInMemoryStorage();
    await seedSyntheticDemoData(legacyStore);
    for (const demoCaseId of ['TR-DEMO-4029', 'TR-DEMO-4030']) {
      assert.deepEqual(await legacyStore.participants.listByCaseId(demoCaseId), []);
      assert.deepEqual(await legacyStore.consents.listByCaseId(demoCaseId), []);
      assert.deepEqual(await legacyStore.safeguarding.listByCaseId(demoCaseId), []);
    }

    // Legacy case migrated with modern single-subject consent records still has 0 participants -> fails closed.
    const harness = createInMemoryTestFixtureHarness();
    const legacyConsents = [
      makeConsent('CNS-L-ID', CASE_LEGACY_ID, SUBJ_LEGACY, 'identity_verification', 'EVD-L-CON'),
      makeConsent('CNS-L-CNT', CASE_LEGACY_ID, SUBJ_LEGACY, 'contact_facilitation', 'EVD-L-CON'),
      makeConsent('CNS-L-DSC', CASE_LEGACY_ID, SUBJ_LEGACY, 'information_disclosure', 'EVD-L-CON'),
    ];
    const legacySafeguarding = [
      makeSafeguarding('SFG-L-1', CASE_LEGACY_ID, SUBJ_LEGACY, 'EVD-L-SFG'),
    ];
    await harness.seed(async (tx) => {
      await tx.cases.save(
        makeCase(CASE_LEGACY_ID, SUBJ_LEGACY, {
          governance: makeGovernance({
            consentRecords: legacyConsents,
            safeguardingAssessments: legacySafeguarding,
          }),
        })
      );
      await tx.matches.save(
        makeMatch(MATCH_LEGACY_ID, CASE_LEGACY_ID, SUBJ_LEGACY, {
          status: 'Verified',
          verifiedByUserId: 'Verifier-J8',
          verifiedAt: '2026-04-04T09:00:00.000Z',
          identityEvidenceRef: 'EVD-L-IDREF',
          governance: makeGovernance({
            consentRecords: legacyConsents,
            safeguardingAssessments: legacySafeguarding,
          }),
        })
      );
      await tx.evidence.append(
        makeEvidence('EVD-L-CON', CASE_LEGACY_ID, SUBJ_LEGACY, 'consent_evidence')
      );
      await tx.evidence.append(
        makeEvidence('EVD-L-SFG', CASE_LEGACY_ID, SUBJ_LEGACY, 'safeguarding_evidence')
      );
      await tx.evidence.append(
        makeEvidence('EVD-L-IDREF', CASE_LEGACY_ID, SUBJ_LEGACY, 'identity_reference', {
          matchId: MATCH_LEGACY_ID,
        })
      );
      for (const c of legacyConsents) await tx.consents.append(c);
      for (const s of legacySafeguarding) await tx.safeguarding.append(s);
    });

    const service = createWorkflowService({ storage: harness.storage, clock: () => EVAL_TIME });
    const deniedAuth = await service.authorizeContactFacilitation({
      actor: { actorId: 'Approver-J8', actorRole: 'admin' },
      caseId: CASE_LEGACY_ID,
      matchId: MATCH_LEGACY_ID,
      expectedMatchVersion: 1,
    });
    assert.equal(deniedAuth.allowed, false);
    assert.ok(deniedAuth.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    const legacyCase = (await harness.storage.cases.getById(CASE_LEGACY_ID))!;
    const legacyMatch = (await harness.storage.matches.getById(MATCH_LEGACY_ID))!;
    const matchDtoDenied = projectMatchDTO(
      legacyMatch,
      {
        actorId: 'Admin-J8',
        actorRole: 'admin',
        targetCaseId: CASE_LEGACY_ID,
        purpose: 'case_review',
        evaluatedAt: EVAL_TIME,
      },
      legacyCase
    );
    assert.equal(matchDtoDenied.allowed, false);
    assert.equal(matchDtoDenied.decision.code, 'PARTICIPANTS_NOT_REGISTERED');

    // No participants were fabricated during failed evaluations
    assert.deepEqual(await harness.storage.participants.listByCaseId(CASE_LEGACY_ID), []);
  });
});

describe('FL-002J.8 — Incomplete participant roles fail closed (M-NEW-1)', () => {
  it('blocks verification, facilitation, transitions, and sensitive DTO/disclosures when only inquirer or only matched_candidate is registered', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const inqConsents = [
      makeConsent('CNS-I-ID', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'identity_verification', 'EVD-I-CON'),
      makeConsent('CNS-I-CNT', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'contact_facilitation', 'EVD-I-CON'),
      makeConsent('CNS-I-DSC', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'information_disclosure', 'EVD-I-CON'),
    ];
    const inqSafeguarding = [
      makeSafeguarding('SFG-I-1', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'EVD-I-SFG'),
    ];

    await harness.seed(async (tx) => {
      await tx.cases.save(
        makeCase(CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, {
          governance: makeGovernance({
            consentRecords: inqConsents,
            safeguardingAssessments: inqSafeguarding,
          }),
        })
      );
      await tx.participants.save(
        makeParticipant('PRT-INQ-ONLY', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'inquirer')
      );
      await tx.evidence.append(
        makeEvidence('EVD-I-CON', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'consent_evidence')
      );
      await tx.evidence.append(
        makeEvidence('EVD-I-SFG', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'safeguarding_evidence')
      );
      await tx.matches.save(
        makeMatch(MATCH_INCOMPLETE_ID, CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, {
          status: 'Pending Verification',
          identityEvidenceRef: 'EVD-I-IDREF',
          governance: makeGovernance({
            consentRecords: inqConsents,
            safeguardingAssessments: inqSafeguarding,
          }),
        })
      );
      await tx.evidence.append(
        makeEvidence('EVD-I-IDREF', CASE_INCOMPLETE_ID, SUBJ_INQ_ONLY, 'identity_reference', {
          matchId: MATCH_INCOMPLETE_ID,
        })
      );
      for (const c of inqConsents) await tx.consents.append(c);
      for (const s of inqSafeguarding) await tx.safeguarding.append(s);
    });

    const service = createWorkflowService({ storage: harness.storage, clock: () => EVAL_TIME });

    // Only inquirer registered (missing missing_person) -> verifyMatch & authorizeContact & disclosure & projectMatchDTO ALL fail closed
    const verifyRes = await service.verifyMatch({
      actor: { actorId: 'Verifier-J8', actorRole: 'caseworker' },
      caseId: CASE_INCOMPLETE_ID,
      matchId: MATCH_INCOMPLETE_ID,
      expectedMatchVersion: 1,
      identityEvidenceId: 'EVD-I-IDREF',
    });
    assert.equal(verifyRes.allowed, false);
    assert.ok(verifyRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    await harness.withFixtureTransaction(async (tx) => {
      await tx.matches.update(
        MATCH_INCOMPLETE_ID,
        (curr) => ({
          ...curr,
          status: 'Verified',
          verifiedByUserId: 'Verifier-J8',
          verifiedAt: '2026-04-04T09:00:00.000Z',
        }),
        { expectedVersion: 1 }
      );
    });

    const authContactRes = await service.authorizeContactFacilitation({
      actor: { actorId: 'Approver-J8', actorRole: 'admin' },
      caseId: CASE_INCOMPLETE_ID,
      matchId: MATCH_INCOMPLETE_ID,
      expectedMatchVersion: 2,
    });
    assert.equal(authContactRes.allowed, false);
    assert.ok(authContactRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    const discRes = await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Admin-J8', actorRole: 'admin' },
      caseId: CASE_INCOMPLETE_ID,
      field: 'location',
      purpose: 'reunification_coordination',
    });
    assert.equal(discRes.allowed, false);
    assert.ok(discRes.decision.reasonCodes.includes('PARTICIPANTS_NOT_REGISTERED'));

    const loadedCase = (await harness.storage.cases.getById(CASE_INCOMPLETE_ID))!;
    const loadedMatch = (await harness.storage.matches.getById(MATCH_INCOMPLETE_ID))!;
    const inqOnlyParticipants = await harness.storage.participants.listByCaseId(CASE_INCOMPLETE_ID);

    const caseDtoRes = projectCaseDTO(
      loadedCase,
      SAMPLE_UPDATES(CASE_INCOMPLETE_ID),
      {
        actorId: 'Admin-J8',
        actorRole: 'admin',
        targetCaseId: CASE_INCOMPLETE_ID,
        purpose: 'reunification_coordination',
        evaluatedAt: EVAL_TIME,
      },
      inqOnlyParticipants
    );
    assert.equal(caseDtoRes.allowed, true);
    assert.equal('lastKnownLocationPlaceholder' in caseDtoRes.dto!, false);
    assert.equal('inquirerContactPlaceholder' in caseDtoRes.dto!, false);
    assert.equal('supportingDocumentLabel' in caseDtoRes.dto!, false);

    const matchDtoRes = projectMatchDTO(
      loadedMatch,
      {
        actorId: 'Admin-J8',
        actorRole: 'admin',
        targetCaseId: CASE_INCOMPLETE_ID,
        purpose: 'case_review',
        evaluatedAt: EVAL_TIME,
      },
      loadedCase,
      inqOnlyParticipants
    );
    assert.equal(matchDtoRes.allowed, false);
    assert.equal(matchDtoRes.decision.code, 'PARTICIPANTS_NOT_REGISTERED');

    // Only matched_candidate registered (missing missing_person) also fails closed
    const candOnlyEval = evaluateMultiParticipantConsentAndSafeguarding({
      caseId: CASE_INCOMPLETE_ID,
      participants: [
        makeParticipant('PRT-CAND-ONLY', CASE_INCOMPLETE_ID, SUBJ_CAND_ONLY, 'matched_candidate'),
      ],
      consentRecords: [
        makeConsent('CNS-C-1', CASE_INCOMPLETE_ID, SUBJ_CAND_ONLY, 'identity_verification', 'EVD-C-1'),
      ],
      safeguardingAssessments: [
        makeSafeguarding('SFG-C-1', CASE_INCOMPLETE_ID, SUBJ_CAND_ONLY, 'EVD-C-2'),
      ],
      requiredPurpose: 'identity_verification',
      requiredRoles: ['missing_person', 'matched_candidate'],
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(candOnlyEval.allowed, false);
    assert.equal(candOnlyEval.code, 'PARTICIPANTS_NOT_REGISTERED');
  });
});

describe('FL-002J.8 — Audit identifiers, RULES_VERSION, and reason codes (L-NEW-1 & I-NEW-1)', () => {
  it('updates RULES_VERSION to 2026-12-30.fl002j8.v1 and retains only actively used audit reason codes', () => {
    assert.equal(RULES_VERSION, '2026-12-30.fl002j8.v1');
    assert.equal(ALLOWED_AUDIT_REASON_CODES.has('PARTICIPANTS_NOT_REGISTERED'), true);
    assert.equal(ALLOWED_AUDIT_REASON_CODES.has('DISCLOSURE_DENIED_PENDING_FL002G'), true);
  });

  it('rejects non-system audit IDs, bare names, and caller free-text identifiers across validation and WorkflowService', async () => {
    const validUuidId = 'AUD-FL-550e8400-e29b-41d4-a716-446655440000';
    assert.equal(isValidSystemAuditEventId(validUuidId), true);
    for (const badSystemId of [
      'AUD-1',
      'AUD-CUSTOM-1',
      'AUD-FL-550E8400-E29B-41D4-A716-446655440000',
      'AUD-FL-custom',
      'Alice',
      'free-text-note',
    ]) {
      assert.equal(isValidSystemAuditEventId(badSystemId), false, `should reject ${badSystemId}`);
    }

    for (const validOpaque of [
      validUuidId,
      'Admin-Delta',
      'Verifier-Alpha',
      'Reviewer-Beta',
      'Family-H',
      'demo-caseworker-01',
      'TR-DEMO-4029',
      'SUBJ-MISS',
      'PRT-INQ',
      'unknown',
      'invalid-actor',
      'system',
    ]) {
      assert.equal(isValidOpaqueAuditId(validOpaque), true, `should accept ${validOpaque}`);
    }

    for (const invalidOpaque of [
      'Alice',
      'JohnSmith',
      'jane.doe',
      'Alice-Smith',
      'JOHN-DOE',
      'free-text-note',
      'FREE-TEXT-NOTE',
      'Alice Smith',
      'alice@example.org',
      '+1-555-234-5678',
      '1998-05-14',
      'CONTACT-9988',
      'Bearer-secret',
    ]) {
      assert.equal(isValidOpaqueAuditId(invalidOpaque), false, `should reject ${invalidOpaque}`);
    }

    const baseAudit = {
      id: validUuidId,
      timestamp: EVAL_TIME,
      caseId: 'TR-DEMO-4029',
      actorId: 'Admin-J8',
      actorRole: 'admin' as const,
      action: 'verify_match',
      targetType: 'match' as const,
      targetId: 'MAT-4029',
      ruleId: 'R-VER-01',
      outcome: 'allowed' as const,
      decisionCode: 'VERIFIED_IDENTITY_CONFIRMED',
      reasonCodes: ['VERIFIED_IDENTITY_CONFIRMED'],
      rulesVersion: RULES_VERSION,
      recordIds: ['TR-DEMO-4029', 'MAT-4029'],
      evidenceIds: ['EVD-1001'],
    };

    assert.doesNotThrow(() => validateAuditEvent(baseAudit));

    for (const badEvent of [
      { ...baseAudit, id: 'AUD-CALLER-999' },
      { ...baseAudit, id: 'Alice' },
      { ...baseAudit, actorId: 'Alice' },
      { ...baseAudit, actorId: 'JohnSmith' },
      { ...baseAudit, actorId: 'jane.doe' },
      { ...baseAudit, actorId: 'Alice-Smith' },
      { ...baseAudit, actorId: 'free-text-note' },
      { ...baseAudit, targetId: 'FREE-TEXT-NOTE' },
      { ...baseAudit, caseId: 'JohnSmith' },
      { ...baseAudit, recordIds: ['TR-DEMO-4029', 'Alice'] },
      { ...baseAudit, evidenceIds: ['free-text-note'] },
    ]) {
      assert.throws(
        () => validateAuditEvent(badEvent),
        (err: unknown) =>
          err instanceof StorageIntegrityError && err.code === 'AUDIT_CONFIDENTIALITY_VIOLATION'
      );
    }

    // WorkflowService always emits node:crypto AUD-FL-<uuid> audit IDs, ignores spoofed options,
    // sanitizes name-like rejected caller IDs, preserves record binding, and passes checkpoint verification.
    const harness = createInMemoryTestFixtureHarness();
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase(CASE_ZERO_ID, SUBJ_ZERO));
      await tx.participants.save(
        makeParticipant('PRT-J8-MISS', CASE_ZERO_ID, SUBJ_ZERO, 'missing_person')
      );
      await tx.evidence.append(
        makeEvidence('EVD-J8-CON', CASE_ZERO_ID, SUBJ_ZERO, 'consent_evidence')
      );
    });

    const spoofedOptions = {
      storage: harness.storage,
      clock: () => EVAL_TIME,
      auditIdGenerator: () => 'AUD-SPOOFED-CALLER-ID',
    } as WorkflowServiceOptions;
    const service = createWorkflowService(spoofedOptions);

    // Caller with arbitrary personal name is denied & sanitized cleanly in audit log
    const nameDenied = await service.recordConsent({
      actor: { actorId: 'Alice', actorRole: 'admin' },
      consent: {
        id: 'free-text-note',
        caseId: CASE_ZERO_ID,
        subjectId: SUBJ_ZERO,
        purpose: 'tracing',
        permittedAction: 'tracing_action',
        status: 'granted',
        expiresAt: '2026-10-01T00:00:00.000Z',
        evidenceRef: 'EVD-J8-CON',
        version: 1,
      },
    });
    assert.equal(nameDenied.allowed, false);
    assert.equal(isValidSystemAuditEventId(nameDenied.auditEventId), true);
    assert.notEqual(nameDenied.auditEventId, 'AUD-SPOOFED-CALLER-ID');

    // Authorized request succeeds with action-record binding and valid AUD-FL-<uuid> ID
    const okConsent = await service.recordConsent({
      actor: { actorId: 'Admin-J8', actorRole: 'admin' },
      consent: {
        id: 'CNS-J8-VALID',
        caseId: CASE_ZERO_ID,
        subjectId: SUBJ_ZERO,
        purpose: 'tracing',
        permittedAction: 'tracing_action',
        status: 'granted',
        expiresAt: '2026-10-01T00:00:00.000Z',
        evidenceRef: 'EVD-J8-CON',
        version: 1,
      },
    });
    assert.equal(okConsent.allowed, true);
    assert.equal(isValidSystemAuditEventId(okConsent.auditEventId), true);

    const events = await harness.storage.audit.listAll();
    assert.equal(events.length, 2);
    assert.equal(events[0].actorId, 'invalid-actor');
    assert.equal(events[0].targetId, 'unknown');
    assert.equal(events[1].id, okConsent.auditEventId);
    assert.equal(events[1].targetId, 'CNS-J8-VALID');
    assert.deepEqual(events[1].recordIds, [CASE_ZERO_ID]);
    assert.deepEqual(events[1].evidenceIds, ['EVD-J8-CON']);
    assert.equal(JSON.stringify(events).includes('Alice'), false);
    assert.equal(JSON.stringify(events).includes('free-text-note'), false);

    const checkpoint = computeAuditCheckpoint(events);
    const chainCheck = verifyAuditChain(events, checkpoint);
    assert.equal(chainCheck.valid, true);
    assert.equal(chainCheck.reasonCode, 'CHAIN_OK');
  });
});
