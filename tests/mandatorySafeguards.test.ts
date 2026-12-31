/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateCaseTransition,
  evaluateConsent,
  evaluateConsentRecords,
  evaluateContactFacilitated,
  evaluateContactFacilitationAuthorization,
  evaluateDisclosure,
  evaluateMatchVerification,
  evaluateProtectionHold,
  evaluateReunificationAuthorization,
  evaluateSafeguardingAssessments,
  evaluateVerifiedIdentityEvidence,
  projectCaseDTO,
  projectMatchDTO,
  toInternalCaseDTO,
  toPublicCaseDTO,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import type {
  CaseRecord,
  CaseUpdateRecord,
  ConsentRecord,
  MatchRecord,
  SafeguardingAssessmentRecord,
  SafetyGovernanceState,
  VerificationChecklist,
} from '../src/shared/types.ts';

const EVAL_TIME = '2026-04-01T12:00:00.000Z';
const CASE_ID = 'TR-DEMO-G1-01';
const SUBJECT_ID = 'Subject-G1-Adult';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

function makeConsent(overrides: Partial<ConsentRecord> = {}): ConsentRecord {
  return {
    id: 'CON-G1-01',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    purpose: 'information_disclosure',
    permittedAction: 'internal_disclosure',
    status: 'granted',
    grantedAt: '2026-02-01T10:00:00.000Z',
    expiresAt: '2026-08-01T10:00:00.000Z',
    recordedByActorId: 'Recorder-One',
    evidenceRef: 'EVD-G1-CON-01',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeAssessment(
  overrides: Partial<SafeguardingAssessmentRecord> = {}
): SafeguardingAssessmentRecord {
  return {
    id: 'SFG-G1-01',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-02-01T09:00:00.000Z',
    assessorId: 'Assessor-One',
    evidenceRef: 'EVD-G1-SFG-01',
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2026-08-01T09:00:00.000Z',
    recordedAge: 34,
    isMinor: false,
    isDemoData: true,
    ...overrides,
  };
}

function makeLegacyOnlyAdultGovernance(
  overrides: Partial<SafetyGovernanceState> = {}
): SafetyGovernanceState {
  return {
    consentStatus: 'granted',
    protectionHold: 'none',
    riskAssessment: 'low',
    isMinor: false,
    bestInterestCleared: true,
    safeContactVerified: true,
    independentReviewerApproved: 'approved',
    independentReviewerId: 'Reviewer-Beta',
    contactFacilitationAuthorizedBy: 'Approver-Gamma',
    reunificationAuthorizedBy: 'Admin-Delta',
    disclosureAuthorizedBy: 'Admin-Delta',
    ...overrides,
  };
}

function makeModernAdultGovernance(
  overrides: Partial<SafetyGovernanceState> = {}
): SafetyGovernanceState {
  return {
    ...makeLegacyOnlyAdultGovernance(),
    consentRecords: [
      makeConsent({ id: 'CON-G1-IDV', purpose: 'identity_verification', permittedAction: 'verify_match' }),
      makeConsent({ id: 'CON-G1-CFA', purpose: 'contact_facilitation', permittedAction: 'facilitate_contact' }),
      makeConsent({ id: 'CON-G1-DSC', purpose: 'information_disclosure', permittedAction: 'internal_disclosure' }),
    ],
    safeguardingAssessments: [makeAssessment()],
    ...overrides,
  };
}

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: SUBJECT_ID,
    label: 'Person G1 (Demo)',
    age: 34,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Delta (Fictional)',
    lastKnownLocationPlaceholder: 'Transit Point D (Fictional)',
    currentLocationPlaceholder: 'Shelter Zone D (Fictional)',
    dateMissing: '2026-01-10',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Internal sensitive note placeholder',
    status: 'Located',
    registeredAt: '2026-01-11T00:00:00.000Z',
    inquirerLabel: 'Family G1 (Demo)',
    inquirerRelationPlaceholder: 'Relative (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-G1-SECRET',
    accessCodeHash: 'synthetic-hash-never-exposed',
    supportingDocumentLabel: 'Sample Reference G1 (Fictional)',
    governance: makeModernAdultGovernance(),
    ownerActorIds: ['Family-G1'],
    assignedReviewerIds: ['Verifier-Alpha', 'Reviewer-Beta', 'Admin-Delta'],
    isDemoData: true,
    ...overrides,
  };
}

function makeVerifiedMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'MAT-G1-01',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    candidateLabel: 'Candidate G1 (Demo)',
    candidateNotesPlaceholder: 'Fictional candidate note',
    status: 'Verified',
    proposedByUserId: 'Proposer-Zero',
    proposedAt: '2026-02-02T10:00:00.000Z',
    verifiedByUserId: 'Verifier-Alpha',
    verifiedAt: '2026-02-03T10:00:00.000Z',
    contactFacilitatedAt: '2026-02-04T10:00:00.000Z',
    contactFacilitatedBy: 'Liaison-Epsilon',
    contactOutcomeEvidenceRef: 'EVD-G1-CONTACT-01',
    reunificationOutcomeConfirmedAt: '2026-02-05T10:00:00.000Z',
    reunificationOutcomeEvidenceRef: 'EVD-G1-REUN-01',
    checklist: { ...FULL_CHECKLIST },
    governance: makeModernAdultGovernance(),
    isDemoData: true,
    ...overrides,
  };
}

const SAMPLE_UPDATES: CaseUpdateRecord[] = [
  {
    id: 'upd-g1-1',
    caseId: CASE_ID,
    createdAt: '2026-02-01T12:00:00.000Z',
    authorId: 'Admin-Delta',
    authorLabel: 'Admin Demo',
    visibility: 'family_safe',
    message: 'Sensitive free-form text must stay hidden',
    statusChangedTo: 'Located',
  },
];

describe('FL-002G.1 — Removal of legacy safety bypass for adults and minors', () => {
  it('blocks adult legacy-only governance missing consentRecords or safeguardingAssessments', () => {
    const missingConsent = makeModernAdultGovernance({ consentRecords: undefined });
    const missingSafeguarding = makeModernAdultGovernance({ safeguardingAssessments: undefined });
    const legacyOnly = makeLegacyOnlyAdultGovernance();

    // Direct legacy evaluateConsent never authorizes sensitive actions.
    const legacyConsentRes = evaluateConsent(legacyOnly);
    assert.equal(legacyConsentRes.allowed, false);
    assert.equal(legacyConsentRes.code, 'CONSENT_REASSESSMENT_REQUIRED');
    assert.ok(legacyConsentRes.reasonCodes.includes('REASSESSMENT_REQUIRED'));
    assert.equal(legacyConsentRes.rulesVersion, RULES_VERSION);

    // Adult missing safeguardingAssessments fails closed in evaluateProtectionHold.
    const holdRes = evaluateProtectionHold(missingSafeguarding, {
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 34,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(holdRes.allowed, false);
    assert.ok(holdRes.reasonCodes.includes('SAFEGUARDING_ASSESSMENT_MISSING'));
    assert.ok(holdRes.reasonCodes.includes('REASSESSMENT_REQUIRED'));

    for (const [label, gov] of [
      ['missing consentRecords', missingConsent],
      ['missing safeguardingAssessments', missingSafeguarding],
      ['legacy only', legacyOnly],
    ] as const) {
      const c = makeCase({ governance: gov });
      const m = makeVerifiedMatch({ governance: gov });

      const verifyRes = evaluateMatchVerification({
        actorRole: 'caseworker',
        actorId: 'Verifier-Alpha',
        matchStatus: 'Pending Verification',
        checklist: FULL_CHECKLIST,
        governance: gov,
        proposedByUserId: 'Proposer-Zero',
        caseRecord: c,
        expectedCaseId: CASE_ID,
        subjectId: SUBJECT_ID,
        recordedAge: 34,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(verifyRes.allowed, false, `verify blocked (${label})`);

      const idvRes = evaluateVerifiedIdentityEvidence(m, c, undefined, undefined, {
        evaluatedAt: EVAL_TIME,
        subjectId: SUBJECT_ID,
      });
      assert.equal(idvRes.allowed, false, `idv blocked (${label})`);

      const cfaRes = evaluateContactFacilitationAuthorization({
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        caseRecord: c,
        matchRecord: m,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(cfaRes.allowed, false, `cfa blocked (${label})`);

      const cfdRes = evaluateContactFacilitated({
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        caseRecord: c,
        matchRecord: m,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(cfdRes.allowed, false, `cfd blocked (${label})`);

      const reunRes = evaluateReunificationAuthorization({
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        caseRecord: c,
        matchRecord: m,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(reunRes.allowed, false, `reun blocked (${label})`);

      const trnRes = evaluateCaseTransition({
        fromStatus: 'Located',
        toStatus: 'Reunited',
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        governance: makeModernAdultGovernance(), // spoofed clean hint ignored
        caseRecord: c,
        matchRecord: m,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(trnRes.allowed, false, `transition blocked (${label})`);

      for (const field of ['match_candidate', 'location', 'contact_details'] as const) {
        const dscRes = evaluateDisclosure({
          field,
          actorRole: 'admin',
          governance: gov,
          isAssigned: true,
          caseId: CASE_ID,
          subjectId: SUBJECT_ID,
          recordedAge: 34,
          evaluatedAt: EVAL_TIME,
        });
        assert.equal(dscRes.allowed, false, `disclosure ${field} blocked (${label})`);
        assert.equal(dscRes.code, 'DISCLOSURE_BLOCKED_SAFETY');
      }
    }
  });

  it('fails closed on undefined, null, empty, and malformed record collections', () => {
    const badCollections: ReadonlyArray<unknown> = [
      undefined,
      null,
      [],
      [null],
      [{}],
      'not-an-array',
      42,
    ];

    for (const bad of badCollections) {
      const conRes = evaluateConsentRecords({
        consentRecords: bad as ConsentRecord[],
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        requiredPurpose: 'information_disclosure',
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(conRes.allowed, false);

      const sfgRes = evaluateSafeguardingAssessments({
        assessments: bad as SafeguardingAssessmentRecord[],
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        recordedAge: 34,
        declaredIsMinor: false,
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(sfgRes.allowed, false);

      const badGov = makeModernAdultGovernance({
        consentRecords: bad as ConsentRecord[],
        safeguardingAssessments: bad as SafeguardingAssessmentRecord[],
      });
      assert.equal(
        evaluateProtectionHold(badGov, {
          caseId: CASE_ID,
          subjectId: SUBJECT_ID,
          recordedAge: 34,
          evaluatedAt: EVAL_TIME,
        }).allowed,
        false
      );
      assert.equal(
        evaluateDisclosure({
          field: 'contact_details',
          actorRole: 'caseworker',
          governance: badGov,
          isAssigned: true,
          caseId: CASE_ID,
          subjectId: SUBJECT_ID,
          recordedAge: 34,
          evaluatedAt: EVAL_TIME,
        }).allowed,
        false
      );
      assert.equal(
        evaluateCaseTransition({
          fromStatus: 'Located',
          toStatus: 'Reunited',
          actorRole: 'admin',
          actorId: 'Admin-Delta',
          governance: badGov,
          caseRecord: makeCase({ governance: badGov }),
          matchRecord: makeVerifiedMatch({ governance: badGov }),
          evaluatedAt: EVAL_TIME,
        }).allowed,
        false
      );
    }
  });

  it('blocks valid legacy flags when modern ConsentRecord or SafeguardingAssessmentRecord is expired or withdrawn', () => {
    const expiredConsentGov = makeModernAdultGovernance({
      consentRecords: [
        makeConsent({
          id: 'CON-G1-EXP',
          purpose: 'information_disclosure',
          expiresAt: '2026-03-31T23:59:59.000Z',
        }),
      ],
    });
    const expiredSfgGov = makeModernAdultGovernance({
      safeguardingAssessments: [
        makeAssessment({
          id: 'SFG-G1-EXP',
          validUntil: '2026-04-01T12:00:00.000Z',
        }),
      ],
    });
    const withdrawnConsentGov = makeModernAdultGovernance({
      consentRecords: [
        makeConsent({
          id: 'CON-G1-WD',
          purpose: 'information_disclosure',
          status: 'withdrawn',
          withdrawnAt: '2026-03-15T10:00:00.000Z',
        }),
      ],
    });

    const expCon = evaluateDisclosure({
      field: 'location',
      actorRole: 'admin',
      governance: expiredConsentGov,
      isAssigned: true,
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 34,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(expCon.allowed, false);
    assert.ok(expCon.reasonCodes.includes('CONSENT_EXPIRED'));

    const expSfg = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'admin',
      governance: expiredSfgGov,
      isAssigned: true,
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 34,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(expSfg.allowed, false);
    assert.ok(expSfg.reasonCodes.includes('SAFEGUARDING_ASSESSMENT_EXPIRED'));

    const wdCon = evaluateDisclosure({
      field: 'match_candidate',
      actorRole: 'admin',
      governance: withdrawnConsentGov,
      isAssigned: true,
      purpose: 'safeguarding_review',
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      recordedAge: 34,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(wdCon.allowed, false);
    assert.ok(wdCon.reasonCodes.includes('CONSENT_WITHDRAWN'));
  });

  it('blocks missing subjectId binding across verification, disclosure, and DTO projections', () => {
    const gov = makeModernAdultGovernance();

    const verifyNoSubject = evaluateMatchVerification({
      actorRole: 'caseworker',
      actorId: 'Verifier-Alpha',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: gov,
      proposedByUserId: 'Proposer-Zero',
      expectedCaseId: CASE_ID,
      recordedAge: 34,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(verifyNoSubject.allowed, false);
    assert.ok(verifyNoSubject.reasonCodes.includes('CONSENT_BINDING_INVALID'));

    const dscNoSubject = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'caseworker',
      governance: gov,
      isAssigned: true,
      caseId: CASE_ID,
      recordedAge: 34,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(dscNoSubject.allowed, false);
    assert.equal(dscNoSubject.code, 'DISCLOSURE_BLOCKED_SAFETY');

    const caseNoSubject = makeCase({ subjectId: undefined });
    const projCase = projectCaseDTO(caseNoSubject, SAMPLE_UPDATES, {
      actorId: 'Admin-Delta',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'safe_contact_facilitation',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(projCase.allowed, true);
    assert.equal('currentLocationPlaceholder' in projCase.dto!, false);
    assert.equal('inquirerContactPlaceholder' in projCase.dto!, false);
    assert.equal('supportingDocumentLabel' in projCase.dto!, false);

    const matchNoSubject = makeVerifiedMatch({ subjectId: undefined });
    const projMatch = projectMatchDTO(
      matchNoSubject,
      {
        actorId: 'Admin-Delta',
        actorRole: 'admin',
        targetCaseId: CASE_ID,
        purpose: 'case_review',
        evaluatedAt: EVAL_TIME,
      },
      caseNoSubject
    );
    assert.equal(projMatch.allowed, false);
    assert.equal(projMatch.decision.code, 'DISCLOSURE_BLOCKED_SAFETY');
  });
});

describe('FL-002G.1 — Consent renewal, supersession, and historical preservation', () => {
  it('blocks unauthorized or unverified renewal attempts after withdrawal, refusal, or expiration', () => {
    const withdrawnPrior = makeConsent({
      id: 'CON-WD-1',
      status: 'withdrawn',
      grantedAt: '2026-01-10T09:00:00.000Z',
      withdrawnAt: '2026-02-10T09:00:00.000Z',
      version: 1,
    });

    const validRenewalBase: ConsentRecord = makeConsent({
      id: 'CON-REN-2',
      status: 'granted',
      grantedAt: '2026-03-01T09:00:00.000Z',
      expiresAt: '2026-09-01T09:00:00.000Z',
      recordedByActorId: 'Recorder-One',
      evidenceRef: 'EVD-REN-02',
      version: 2,
      supersedesRecordId: 'CON-WD-1',
      isVoluntaryRenewal: true,
      renewalReviewedByActorId: 'Reviewer-Two',
      renewalEvidenceRef: 'EVD-REN-REVIEW-02',
    });

    const badRenewals: Array<[string, Partial<ConsentRecord>]> = [
      ['missing isVoluntaryRenewal', { isVoluntaryRenewal: false }],
      ['missing supersedesRecordId', { supersedesRecordId: undefined }],
      ['wrong supersedesRecordId', { supersedesRecordId: 'CON-OTHER' }],
      ['missing renewalEvidenceRef', { renewalEvidenceRef: undefined }],
      ['same recorder and reviewer', { renewalReviewedByActorId: 'Recorder-One' }],
      ['case-colliding reviewer', { renewalReviewedByActorId: 'recorder-one' }],
      ['non-increasing version', { version: 1 }],
      ['grantedAt before withdrawnAt', { grantedAt: '2026-02-09T09:00:00.000Z' }],
      ['grantedAt equal to withdrawnAt', { grantedAt: '2026-02-10T09:00:00.000Z' }],
    ];

    for (const [label, patch] of badRenewals) {
      const res = evaluateConsentRecords({
        consentRecords: [withdrawnPrior, { ...validRenewalBase, ...patch }],
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        requiredPurpose: 'information_disclosure',
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(res.allowed, false, `Expected deny for ${label}`);
      assert.ok(
        res.reasonCodes.includes('CONSENT_RENEWAL_UNVERIFIED') ||
          res.reasonCodes.includes('CONSENT_CONFLICT'),
        `Expected renewal failure code for ${label}, got ${res.reasonCodes.join(',')}`
      );
    }

    // Expired consent cannot be silently reactivated without explicit supersession.
    const expiredPrior = makeConsent({
      id: 'CON-EXP-1',
      status: 'granted',
      grantedAt: '2026-01-01T09:00:00.000Z',
      expiresAt: '2026-03-01T09:00:00.000Z',
      version: 1,
    });
    const silentReactivation = evaluateConsentRecords({
      consentRecords: [
        expiredPrior,
        makeConsent({
          id: 'CON-EXP-2',
          status: 'granted',
          grantedAt: '2026-03-10T09:00:00.000Z',
          expiresAt: '2026-09-10T09:00:00.000Z',
          version: 2,
        }),
      ],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'information_disclosure',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(silentReactivation.allowed, false);
    assert.ok(silentReactivation.reasonCodes.includes('CONSENT_RENEWAL_UNVERIFIED'));
    assert.ok(silentReactivation.reasonCodes.includes('CONSENT_EXPIRED'));
  });

  it('allows valid explicitly documented voluntary renewal after withdrawal, refusal, or expiration while preserving history', () => {
    const scenarios: Array<[string, ConsentRecord]> = [
      [
        'withdrawal',
        makeConsent({
          id: 'CON-PRIOR-WD',
          status: 'withdrawn',
          grantedAt: '2026-01-10T09:00:00.000Z',
          withdrawnAt: '2026-02-10T09:00:00.000Z',
          version: 1,
        }),
      ],
      [
        'refusal',
        makeConsent({
          id: 'CON-PRIOR-REF',
          status: 'refused',
          grantedAt: '2026-01-10T09:00:00.000Z',
          version: 1,
        }),
      ],
      [
        'expiration',
        makeConsent({
          id: 'CON-PRIOR-EXP',
          status: 'granted',
          grantedAt: '2026-01-01T09:00:00.000Z',
          expiresAt: '2026-03-01T09:00:00.000Z',
          version: 1,
        }),
      ],
    ];

    for (const [label, prior] of scenarios) {
      const renewal = makeConsent({
        id: `CON-REN-AFTER-${label.toUpperCase()}`,
        status: 'granted',
        grantedAt: '2026-03-15T09:00:00.000Z',
        expiresAt: '2026-09-15T09:00:00.000Z',
        recordedByActorId: 'Recorder-One',
        evidenceRef: 'EVD-REN-GRANT',
        version: 2,
        supersedesRecordId: prior.id,
        isVoluntaryRenewal: true,
        renewalReviewedByActorId: 'Reviewer-Two',
        renewalEvidenceRef: 'EVD-REN-REVIEW',
      });
      const history: ConsentRecord[] = [prior, renewal];
      const priorSnapshot = JSON.stringify(prior);

      const res = evaluateConsentRecords({
        consentRecords: history,
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        requiredPurpose: 'information_disclosure',
        evaluatedAt: EVAL_TIME,
      });
      assert.equal(res.allowed, true, `Valid renewal after ${label} should pass`);
      assert.ok(res.reasonCodes.includes('CONSENT_RENEWAL_VERIFIED'));
      assert.equal(history.length, 2, 'Historical record must be preserved');
      assert.equal(JSON.stringify(history[0]), priorSnapshot, 'Historical record must not be mutated');
    }

    // Multiple active grants alongside history remain ambiguous and fail closed.
    const ambiguous = evaluateConsentRecords({
      consentRecords: [
        makeConsent({
          id: 'CON-AMB-WD',
          status: 'withdrawn',
          grantedAt: '2026-01-10T09:00:00.000Z',
          withdrawnAt: '2026-02-01T09:00:00.000Z',
          version: 1,
        }),
        makeConsent({
          id: 'CON-AMB-A1',
          status: 'granted',
          grantedAt: '2026-02-15T09:00:00.000Z',
          expiresAt: '2026-09-15T09:00:00.000Z',
          version: 2,
          supersedesRecordId: 'CON-AMB-WD',
          isVoluntaryRenewal: true,
          renewalReviewedByActorId: 'Reviewer-Two',
          renewalEvidenceRef: 'EVD-AMB-1',
        }),
        makeConsent({
          id: 'CON-AMB-A2',
          status: 'granted',
          grantedAt: '2026-02-20T09:00:00.000Z',
          expiresAt: '2026-09-15T09:00:00.000Z',
          version: 3,
          supersedesRecordId: 'CON-AMB-WD',
          isVoluntaryRenewal: true,
          renewalReviewedByActorId: 'Reviewer-Three',
          renewalEvidenceRef: 'EVD-AMB-2',
        }),
      ],
      caseId: CASE_ID,
      subjectId: SUBJECT_ID,
      requiredPurpose: 'information_disclosure',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(ambiguous.allowed, false);
    assert.ok(ambiguous.reasonCodes.includes('CONSENT_CONFLICT'));
  });
});

describe('FL-002G.1 — DTO bypass prevention & continued family confidentiality', () => {
  it('withholds supportingDocumentLabel, location, contact_details, and match_candidate without modern records or evaluatedAt even for assigned admin declaring safeguarding_review', () => {
    const legacyCase = makeCase({ governance: makeLegacyOnlyAdultGovernance() });
    const legacyMatch = makeVerifiedMatch({ governance: makeLegacyOnlyAdultGovernance() });

    const adminLegacyProj = projectCaseDTO(legacyCase, SAMPLE_UPDATES, {
      actorId: 'Admin-Delta',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'safeguarding_review',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(adminLegacyProj.allowed, true);
    const adminLegacyJson = JSON.stringify(adminLegacyProj.dto);
    assert.ok(!adminLegacyJson.includes('Sample Reference G1'));
    assert.ok(!adminLegacyJson.includes('Shelter Zone D'));
    assert.ok(!adminLegacyJson.includes('CONTACT-G1-SECRET'));

    // Modern records without evaluatedAt MUST also withhold sensitive fields.
    const modernCase = makeCase();
    const adminNoTimeProj = projectCaseDTO(modernCase, SAMPLE_UPDATES, {
      actorId: 'Admin-Delta',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'safeguarding_review',
    });
    assert.equal(adminNoTimeProj.allowed, true);
    const adminNoTimeJson = JSON.stringify(adminNoTimeProj.dto);
    assert.ok(!adminNoTimeJson.includes('Sample Reference G1'));
    assert.ok(!adminNoTimeJson.includes('Shelter Zone D'));
    assert.ok(!adminNoTimeJson.includes('CONTACT-G1-SECRET'));

    // toPublicCaseDTO and toInternalCaseDTO also withhold supportingDocumentLabel without modern records/evaluatedAt.
    const pubLegacy = toPublicCaseDTO(legacyCase, SAMPLE_UPDATES, {
      actorId: 'Family-G1',
      actorRole: 'family',
      targetCaseId: CASE_ID,
      purpose: 'status_check',
      evaluatedAt: EVAL_TIME,
    });
    assert.ok(pubLegacy);
    assert.equal('supportingDocumentLabel' in pubLegacy, false);

    const internalLegacy = toInternalCaseDTO(legacyCase, SAMPLE_UPDATES, {
      actorId: 'Admin-Delta',
      actorRole: 'admin',
      targetCaseId: CASE_ID,
      purpose: 'safeguarding_review',
      evaluatedAt: EVAL_TIME,
    });
    assert.equal('supportingDocumentLabel' in internalLegacy, false);
    assert.equal('currentLocationPlaceholder' in internalLegacy, false);
    assert.equal('inquirerContactPlaceholder' in internalLegacy, false);

    // projectMatchDTO fails closed on legacy-only governance and missing evaluatedAt.
    assert.equal(
      projectMatchDTO(
        legacyMatch,
        {
          actorId: 'Admin-Delta',
          actorRole: 'admin',
          targetCaseId: CASE_ID,
          purpose: 'safeguarding_review',
          evaluatedAt: EVAL_TIME,
        },
        legacyCase
      ).allowed,
      false
    );
    assert.equal(
      projectMatchDTO(
        makeVerifiedMatch(),
        {
          actorId: 'Admin-Delta',
          actorRole: 'admin',
          targetCaseId: CASE_ID,
          purpose: 'case_review',
        },
        modernCase
      ).allowed,
      false
    );
  });

  it('preserves family confidentiality restrictions even with valid renewed consent and specialist safeguarding records', () => {
    const minorSpecialist: SafeguardingAssessmentRecord = makeAssessment({
      id: 'SFG-G1-MINOR-SPEC',
      recordedAge: 14,
      isMinor: true,
      isSpecialistAssessment: true,
      specialistAssessorId: 'Specialist-Gamma',
      specialistEvidenceRef: 'EVD-G1-SPEC',
    });
    const priorWithdrawal = makeConsent({
      id: 'CON-G1-FAM-WD',
      purpose: 'information_disclosure',
      status: 'withdrawn',
      grantedAt: '2026-01-10T09:00:00.000Z',
      withdrawnAt: '2026-02-10T09:00:00.000Z',
      version: 1,
    });
    const renewedConsent = makeConsent({
      id: 'CON-G1-FAM-REN',
      purpose: 'information_disclosure',
      status: 'granted',
      grantedAt: '2026-03-10T09:00:00.000Z',
      expiresAt: '2026-09-10T09:00:00.000Z',
      version: 2,
      supersedesRecordId: priorWithdrawal.id,
      isVoluntaryRenewal: true,
      renewalReviewedByActorId: 'Reviewer-Two',
      renewalEvidenceRef: 'EVD-G1-FAM-REN',
    });
    const gov = makeModernAdultGovernance({
      isMinor: true,
      consentRecords: [priorWithdrawal, renewedConsent],
      safeguardingAssessments: [minorSpecialist],
    });

    for (const field of ['location', 'match_candidate'] as const) {
      const res = evaluateDisclosure({
        field,
        actorRole: 'family',
        governance: gov,
        isOwner: true,
        purpose: field === 'location' ? 'reunification_coordination' : 'case_review',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        recordedAge: 14,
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
      recordedAge: 14,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(contactRes.allowed, false);
    assert.equal(contactRes.code, 'DISCLOSURE_DENIED_ROLE');
  });
});
