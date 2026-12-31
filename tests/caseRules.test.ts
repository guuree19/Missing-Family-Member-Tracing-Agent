/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateCaseTransition,
  evaluateConsent,
  evaluateDisclosure,
  evaluateMatchVerification,
  evaluateProtectionHold,
  evaluateReunificationAuthorization,
  evaluateVerificationChecklist,
  toInternalCaseDTO,
  toPublicCaseDTO,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import type {
  CaseRecord,
  CaseUpdateRecord,
  MatchRecord,
  SafetyGovernanceState,
  VerificationChecklist,
} from '../src/shared/types.ts';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

const EVAL_TIME = '2026-02-01T12:00:00.000Z';
const DEMO_CASE_ID = 'TR-DEMO-9001';
const DEMO_SUBJECT_ID = 'Subject-A-01';

const CLEAR_ADULT_GOVERNANCE: SafetyGovernanceState = {
  consentStatus: 'granted',
  protectionHold: 'none',
  riskAssessment: 'low',
  isMinor: false,
  safeContactVerified: true,
  independentReviewerApproved: 'approved',
  independentReviewerId: 'demo-reviewer-02',
  reunificationAuthorizedBy: 'demo-admin-01',
  disclosureAuthorizedBy: 'demo-admin-01',
  consentRecords: [
    {
      id: 'CON-DEMO-IDV-9001',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      purpose: 'identity_verification',
      permittedAction: 'verify_match',
      status: 'granted',
      grantedAt: '2026-01-11T09:00:00.000Z',
      expiresAt: '2026-06-11T09:00:00.000Z',
      recordedByActorId: 'demo-recorder-01',
      evidenceRef: 'EVD-DEMO-CON-IDV-9001',
      version: 1,
      isDemoData: true,
    },
    {
      id: 'CON-DEMO-CFA-9001',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      purpose: 'contact_facilitation',
      permittedAction: 'facilitate_contact',
      status: 'granted',
      grantedAt: '2026-01-11T09:05:00.000Z',
      expiresAt: '2026-06-11T09:05:00.000Z',
      recordedByActorId: 'demo-recorder-01',
      evidenceRef: 'EVD-DEMO-CON-CFA-9001',
      version: 1,
      isDemoData: true,
    },
    {
      id: 'CON-DEMO-DSC-9001',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      purpose: 'information_disclosure',
      permittedAction: 'internal_disclosure',
      status: 'granted',
      grantedAt: '2026-01-11T09:10:00.000Z',
      expiresAt: '2026-06-11T09:10:00.000Z',
      recordedByActorId: 'demo-recorder-01',
      evidenceRef: 'EVD-DEMO-CON-DSC-9001',
      version: 1,
      isDemoData: true,
    },
  ],
  safeguardingAssessments: [
    {
      id: 'SFG-DEMO-ADULT-9001',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      status: 'completed',
      riskLevel: 'low',
      assessedAt: '2026-01-11T08:00:00.000Z',
      assessorId: 'demo-assessor-01',
      evidenceRef: 'EVD-DEMO-SFG-9001',
      protectionHold: 'none',
      reviewRequired: false,
      validUntil: '2026-06-11T08:00:00.000Z',
      recordedAge: 32,
      isMinor: false,
      isDemoData: true,
    },
  ],
};

function makeSyntheticCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: DEMO_CASE_ID,
    subjectId: DEMO_SUBJECT_ID,
    label: 'Person A (Demo)',
    age: 32,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Alpha (Fictional)',
    lastKnownLocationPlaceholder: 'Transit Point A (Fictional)',
    currentLocationPlaceholder: 'Shelter Zone B (Fictional)',
    dateMissing: '2026-01-10',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Internal sensitive placeholder note',
    status: 'Active',
    registeredAt: '2026-01-11T00:00:00.000Z',
    inquirerLabel: 'Family A (Demo)',
    inquirerRelationPlaceholder: 'Relative (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-PLACEHOLDER-SECRET',
    accessCodeHash: 'synthetic-hash-do-not-expose',
    supportingDocumentLabel: 'Sample Reference A (Fictional)',
    governance: { ...CLEAR_ADULT_GOVERNANCE },
    assignedReviewerIds: ['demo-caseworker-01'],
    isDemoData: true,
    ...overrides,
  };
}

function makeSyntheticMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'MAT-DEMO-9001',
    caseId: DEMO_CASE_ID,
    subjectId: DEMO_SUBJECT_ID,
    candidateLabel: 'Candidate A (Demo)',
    candidateNotesPlaceholder: 'Fictional match candidate notes',
    status: 'Verified',
    proposedByUserId: 'demo-volunteer-01',
    proposedAt: '2026-01-12T00:00:00.000Z',
    verifiedByUserId: 'demo-caseworker-01',
    verifiedAt: '2026-01-13T00:00:00.000Z',
    contactFacilitatedAt: '2026-01-14T00:00:00.000Z',
    contactFacilitatedBy: 'demo-liaison-01',
    contactOutcomeEvidenceRef: 'EVD-DEMO-CONTACT-9001',
    reunificationOutcomeConfirmedAt: '2026-01-15T00:00:00.000Z',
    reunificationOutcomeEvidenceRef: 'EVD-DEMO-REUN-9001',
    checklist: { ...FULL_CHECKLIST },
    governance: {
      ...CLEAR_ADULT_GOVERNANCE,
      contactFacilitationAuthorizedBy: 'demo-contact-approver-01',
    },
    isDemoData: true,
    ...overrides,
  };
}

describe('evaluateVerificationChecklist', () => {
  it('marks 4/4 checklist complete', () => {
    const result = evaluateVerificationChecklist(FULL_CHECKLIST);
    assert.equal(result.complete, true);
    assert.equal(result.checkedCount, 4);
    assert.equal(result.totalCount, 4);
    assert.deepEqual(result.missingItems, []);
  });

  it('reports missing items when incomplete or undefined', () => {
    const result = evaluateVerificationChecklist({
      identityDocumentChecked: true,
      verbalConfirmationSuccess: false,
    });
    assert.equal(result.complete, false);
    assert.equal(result.checkedCount, 1);
    assert.deepEqual(result.missingItems, [
      'biologicalFeaturesMatched',
      'photoTokensCrossVerified',
      'verbalConfirmationSuccess',
    ]);
  });
});

describe('evaluateConsent and evaluateProtectionHold', () => {
  it('blocks missing, pending, withdrawn, and uncertain consent', () => {
    assert.equal(evaluateConsent(undefined).allowed, false);
    assert.equal(evaluateConsent({}).allowed, false);
    for (const status of ['missing', 'pending', 'withdrawn', 'uncertain'] as const) {
      const res = evaluateConsent({ consentStatus: status });
      assert.equal(res.allowed, false);
      assert.equal(res.rulesVersion, RULES_VERSION);
    }
    // FL-002G.1 intentionally changed expectation: legacy consentStatus='granted' alone
    // never authorizes sensitive actions; reassessment with ConsentRecord evidence is required.
    const legacyGranted = evaluateConsent({ consentStatus: 'granted' });
    assert.equal(legacyGranted.allowed, false);
    assert.equal(legacyGranted.code, 'CONSENT_REASSESSMENT_REQUIRED');
    assert.ok(legacyGranted.reasonCodes.includes('REASSESSMENT_REQUIRED'));
  });

  it('blocks active, under_review, unknown, or missing protection holds', () => {
    assert.equal(evaluateProtectionHold(undefined).allowed, false);
    for (const hold of ['under_review', 'active', 'unknown'] as const) {
      assert.equal(
        evaluateProtectionHold({ protectionHold: hold, isMinor: false }).allowed,
        false
      );
    }
  });

  it('blocks minors without best-interest clearance and unknown minor status', () => {
    assert.equal(
      evaluateProtectionHold({ protectionHold: 'none', isMinor: 'unknown' }).allowed,
      false
    );
    assert.equal(
      evaluateProtectionHold({ protectionHold: 'none' }).allowed,
      false
    );
    assert.equal(
      evaluateProtectionHold({
        protectionHold: 'none',
        isMinor: true,
        bestInterestCleared: false,
      }).allowed,
      false
    );
    assert.equal(
      evaluateProtectionHold({
        protectionHold: 'none',
        isMinor: true,
        bestInterestCleared: 'unknown',
      }).allowed,
      false
    );
    // FL-002G intentionally changed expectation: boolean bestInterestCleared alone never clears minors.
    const boolOnly = evaluateProtectionHold({
      protectionHold: 'none',
      isMinor: true,
      bestInterestCleared: true,
    });
    assert.equal(boolOnly.allowed, false);
    assert.ok(boolOnly.reasonCodes.includes('SPECIALIST_SAFEGUARDING_REQUIRED'));

    const withSpecialist = evaluateProtectionHold(
      {
        protectionHold: 'none',
        isMinor: true,
        safeguardingAssessments: [
          {
            id: 'SFG-DEMO-MINOR-01',
            caseId: 'TR-DEMO-9001',
            subjectId: 'Subject-Minor-01',
            status: 'completed',
            riskLevel: 'low',
            assessedAt: '2026-01-10T00:00:00.000Z',
            assessorId: 'Assessor-Alpha',
            evidenceRef: 'EVD-DEMO-SFG-01',
            protectionHold: 'none',
            reviewRequired: false,
            validUntil: '2026-07-10T00:00:00.000Z',
            recordedAge: 12,
            isMinor: true,
            isSpecialistAssessment: true,
            specialistAssessorId: 'Specialist-Beta',
            specialistEvidenceRef: 'EVD-DEMO-SPEC-01',
            isDemoData: true,
          },
        ],
      },
      {
        caseId: 'TR-DEMO-9001',
        subjectId: 'Subject-Minor-01',
        recordedAge: 12,
        evaluatedAt: '2026-02-01T00:00:00.000Z',
      }
    );
    assert.equal(withSpecialist.allowed, true);
  });
});

describe('evaluateMatchVerification and evaluateReunificationAuthorization', () => {
  it('NEVER allows 4/4 checklist alone to authorize match verification or reunification', () => {
    const checklistOnly = {
      actorRole: 'caseworker' as const,
      actorId: 'demo-caseworker-01',
      matchStatus: 'Pending Verification' as const,
      checklist: FULL_CHECKLIST,
      governance: {},
      proposedByUserId: 'demo-volunteer-01',
    };
    const ver = evaluateMatchVerification(checklistOnly);
    assert.equal(ver.allowed, false);
    assert.equal(ver.rulesVersion, RULES_VERSION);

    const reun = evaluateReunificationAuthorization({
      actorRole: 'caseworker',
      actorId: 'demo-caseworker-01',
      caseRecord: makeSyntheticCase({ governance: {} }),
      matchRecord: makeSyntheticMatch({
        status: 'Pending Verification',
        governance: {},
        verifiedAt: undefined,
        verifiedByUserId: undefined,
        contactFacilitatedAt: undefined,
        contactFacilitatedBy: undefined,
        contactOutcomeEvidenceRef: undefined,
        reunificationOutcomeConfirmedAt: undefined,
        reunificationOutcomeEvidenceRef: undefined,
      }),
    });
    assert.equal(reun.allowed, false);
    assert.equal(reun.rulesVersion, RULES_VERSION);
  });

  it('blocks self-verification and proposer acting as independent reviewer', () => {
    const selfVerify = evaluateMatchVerification({
      actorRole: 'caseworker',
      actorId: 'demo-proposer-01',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: CLEAR_ADULT_GOVERNANCE,
      proposedByUserId: 'demo-proposer-01',
    });
    assert.equal(selfVerify.allowed, false);

    const sameReviewer = evaluateMatchVerification({
      actorRole: 'admin',
      actorId: 'demo-admin-01',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: {
        ...CLEAR_ADULT_GOVERNANCE,
        independentReviewerId: 'demo-proposer-01',
      },
      proposedByUserId: 'demo-proposer-01',
    });
    assert.equal(sameReviewer.allowed, false);
  });

  it('blocks volunteers and non-low risk assessments', () => {
    const volunteer = evaluateMatchVerification({
      actorRole: 'volunteer',
      actorId: 'demo-volunteer-02',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: CLEAR_ADULT_GOVERNANCE,
      proposedByUserId: 'demo-volunteer-01',
    });
    assert.equal(volunteer.allowed, false);

    const uncertainRisk = evaluateMatchVerification({
      actorRole: 'caseworker',
      actorId: 'demo-caseworker-01',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: { ...CLEAR_ADULT_GOVERNANCE, riskAssessment: 'uncertain' },
      proposedByUserId: 'demo-volunteer-01',
    });
    assert.equal(uncertainRisk.allowed, false);
  });

  it('blocks reunification when safeContactVerified or authorizer is missing', () => {
    const caseRecord = makeSyntheticCase();
    const noSafeContact = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'demo-admin-01',
      caseRecord,
      matchRecord: makeSyntheticMatch({
        governance: {
          ...CLEAR_ADULT_GOVERNANCE,
          contactFacilitationAuthorizedBy: 'demo-contact-approver-01',
          safeContactVerified: 'unknown',
        },
      }),
    });
    assert.equal(noSafeContact.allowed, false);

    const noAuthorizer = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'demo-admin-01',
      caseRecord,
      matchRecord: makeSyntheticMatch({
        governance: {
          ...CLEAR_ADULT_GOVERNANCE,
          contactFacilitationAuthorizedBy: 'demo-contact-approver-01',
          reunificationAuthorizedBy: '',
        },
      }),
    });
    assert.equal(noAuthorizer.allowed, false);
  });

  // FL-002F / FL-002G.1: verification and reunification require valid modern ConsentRecord,
  // SafeguardingAssessmentRecord, explicit subject binding, and evaluatedAt in addition to milestones.
  it('allows verification (Pending) and reunification (Verified + milestones) when every safeguard passes', () => {
    const verifyRes = evaluateMatchVerification({
      actorRole: 'caseworker',
      actorId: 'demo-caseworker-01',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: CLEAR_ADULT_GOVERNANCE,
      proposedByUserId: 'demo-volunteer-01',
      expectedCaseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      recordedAge: 32,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(verifyRes.allowed, true);
    assert.equal(verifyRes.ruleId, 'R-VER-01');

    const reunRes = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'demo-admin-01',
      caseRecord: makeSyntheticCase({ status: 'Located' }),
      matchRecord: makeSyntheticMatch(),
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(reunRes.allowed, true);
    assert.equal(reunRes.ruleId, 'R-REU-01');
  });
});

describe('evaluateCaseTransition', () => {
  it('blocks same status, invalid jumps, and family role transitions', () => {
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Active',
        toStatus: 'Active',
        actorRole: 'admin',
        governance: CLEAR_ADULT_GOVERNANCE,
      }).code,
      'SAME_STATUS'
    );
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'New',
        toStatus: 'Reunited',
        actorRole: 'admin',
        governance: CLEAR_ADULT_GOVERNANCE,
        hasVerifiedMatch: true,
      }).code,
      'TRANSITION_NOT_ALLOWED'
    );
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Reunited',
        toStatus: 'New',
        actorRole: 'admin',
        governance: CLEAR_ADULT_GOVERNANCE,
      }).code,
      'TRANSITION_NOT_ALLOWED'
    );
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'New',
        toStatus: 'Active',
        actorRole: 'family',
        governance: CLEAR_ADULT_GOVERNANCE,
      }).code,
      'ROLE_NOT_AUTHORIZED'
    );
  });

  it('restricts Closed -> Active reopening strictly to admin', () => {
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Closed',
        toStatus: 'Active',
        actorRole: 'caseworker',
        governance: CLEAR_ADULT_GOVERNANCE,
      }).code,
      'REOPEN_REQUIRES_ADMIN'
    );
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Closed',
        toStatus: 'Active',
        actorRole: 'admin',
        governance: CLEAR_ADULT_GOVERNANCE,
      }).allowed,
      true
    );
  });

  // FL-002F intentionally changed expectation: Located and Reunited transitions require
  // authoritative caseRecord/matchRecord evidence and ignore caller booleans/decisions.
  it('blocks Located and Reunited without verified match, consent, hold clearance, and authorization', () => {
    const activeCase = makeSyntheticCase({ status: 'Active' });
    const locatedCase = makeSyntheticCase({ status: 'Located' });
    const verifiedMatch = makeSyntheticMatch();

    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Active',
        toStatus: 'Located',
        actorRole: 'caseworker',
        actorId: 'demo-caseworker-01',
        governance: CLEAR_ADULT_GOVERNANCE,
        caseRecord: activeCase,
        matchRecord: makeSyntheticMatch({ status: 'Pending Verification' }),
      }).allowed,
      false
    );
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Active',
        toStatus: 'Located',
        actorRole: 'caseworker',
        actorId: 'demo-caseworker-01',
        governance: CLEAR_ADULT_GOVERNANCE,
        caseRecord: makeSyntheticCase({
          status: 'Active',
          governance: { ...CLEAR_ADULT_GOVERNANCE, consentStatus: 'withdrawn' },
        }),
        matchRecord: verifiedMatch,
      }).allowed,
      false
    );
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Active',
        toStatus: 'Located',
        actorRole: 'caseworker',
        actorId: 'demo-caseworker-01',
        governance: CLEAR_ADULT_GOVERNANCE,
        caseRecord: activeCase,
        matchRecord: verifiedMatch,
        evaluatedAt: EVAL_TIME,
      }).allowed,
      true
    );

    // Caller-supplied reunificationDecision/hasVerifiedMatch cannot authorize without complete evidence.
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Located',
        toStatus: 'Reunited',
        actorRole: 'admin',
        actorId: 'demo-admin-01',
        governance: CLEAR_ADULT_GOVERNANCE,
        caseRecord: locatedCase,
        matchRecord: makeSyntheticMatch({ reunificationOutcomeEvidenceRef: undefined }),
        evaluatedAt: EVAL_TIME,
        hasVerifiedMatch: true,
        reunificationDecision: {
          ruleId: 'R-REU-01',
          allowed: true,
          code: 'REUNIFICATION_AUTHORIZED',
          reasonCodes: ['REUNIFICATION_AUTHORIZED'],
          reasons: ['forged'],
          rulesVersion: RULES_VERSION,
        },
      }).allowed,
      false
    );

    // FL-002J.2 (M-7): Unassigned admin is rejected even when all other evidence is valid.
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Located',
        toStatus: 'Reunited',
        actorRole: 'admin',
        actorId: 'demo-admin-01',
        governance: CLEAR_ADULT_GOVERNANCE,
        caseRecord: locatedCase,
        matchRecord: verifiedMatch,
        evaluatedAt: EVAL_TIME,
      }).code,
      'CASE_SCOPE_DENIED'
    );

    const assignedLocatedCase = makeSyntheticCase({
      status: 'Located',
      assignedReviewerIds: ['demo-caseworker-01', 'demo-admin-01'],
    });
    assert.equal(
      evaluateCaseTransition({
        fromStatus: 'Located',
        toStatus: 'Reunited',
        actorRole: 'admin',
        actorId: 'demo-admin-01',
        governance: CLEAR_ADULT_GOVERNANCE,
        caseRecord: assignedLocatedCase,
        matchRecord: verifiedMatch,
        evaluatedAt: EVAL_TIME,
      }).allowed,
      true
    );
  });
});

describe('evaluateDisclosure and DTO projections', () => {
  it('denies public/unauthenticated callers for every field', () => {
    for (const field of [
      'status_summary',
      'location',
      'contact_details',
      'match_candidate',
      'internal_notes',
    ] as const) {
      assert.equal(
        evaluateDisclosure({
          field,
          actorRole: 'public',
          governance: CLEAR_ADULT_GOVERNANCE,
          isOwner: true,
          isAssigned: true,
          hasVerifiedMatch: true,
        }).allowed,
        false
      );
      assert.equal(
        evaluateDisclosure({
          field,
          actorRole: 'unauthenticated',
          governance: CLEAR_ADULT_GOVERNANCE,
        }).allowed,
        false
      );
    }
  });

  it('never exposes contact_details, internal_notes, or unverified match_candidate to family', () => {
    assert.equal(
      evaluateDisclosure({
        field: 'contact_details',
        actorRole: 'family',
        governance: CLEAR_ADULT_GOVERNANCE,
        isOwner: true,
        hasVerifiedMatch: true,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'internal_notes',
        actorRole: 'family',
        governance: CLEAR_ADULT_GOVERNANCE,
        isOwner: true,
        hasVerifiedMatch: true,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'match_candidate',
        actorRole: 'family',
        governance: CLEAR_ADULT_GOVERNANCE,
        isOwner: true,
        hasVerifiedMatch: false,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'location',
        actorRole: 'family',
        governance: CLEAR_ADULT_GOVERNANCE,
        isOwner: true,
        hasVerifiedMatch: false,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'location',
        actorRole: 'family',
        governance: { ...CLEAR_ADULT_GOVERNANCE, disclosureAuthorizedBy: undefined },
        isOwner: true,
        hasVerifiedMatch: true,
      }).allowed,
      false
    );
    // FL-002E.1: Family-facing location disclosure is temporarily prohibited pending FL-002G
    const famLoc = evaluateDisclosure({
      field: 'location',
      actorRole: 'family',
      governance: CLEAR_ADULT_GOVERNANCE,
      isOwner: true,
      hasVerifiedMatch: true,
    });
    assert.equal(famLoc.allowed, false);
    assert.equal(famLoc.code, 'DISCLOSURE_DENIED_PENDING_FL002G');
  });

  it('enforces strict staff authorization for sensitive fields', () => {
    assert.equal(
      evaluateDisclosure({
        field: 'contact_details',
        actorRole: 'volunteer',
        governance: CLEAR_ADULT_GOVERNANCE,
        isAssigned: true,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'contact_details',
        actorRole: 'caseworker',
        governance: CLEAR_ADULT_GOVERNANCE,
        isAssigned: false,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'contact_details',
        actorRole: 'caseworker',
        governance: { ...CLEAR_ADULT_GOVERNANCE, protectionHold: 'active' },
        isAssigned: true,
      }).allowed,
      false
    );
    assert.equal(
      evaluateDisclosure({
        field: 'contact_details',
        actorRole: 'caseworker',
        governance: CLEAR_ADULT_GOVERNANCE,
        isAssigned: true,
        caseId: DEMO_CASE_ID,
        subjectId: DEMO_SUBJECT_ID,
        recordedAge: 32,
        evaluatedAt: EVAL_TIME,
      }).allowed,
      true
    );
  });

  it('strips sensitive fields and internal updates in toPublicCaseDTO and accessCodeHash in toInternalCaseDTO', () => {
    const record = makeSyntheticCase({ ownerActorIds: ['demo-family-01'] });
    const updates: CaseUpdateRecord[] = [
      {
        id: 'u1',
        caseId: record.id,
        createdAt: '2026-01-12T00:00:00.000Z',
        authorId: 'demo-system',
        authorLabel: 'System (Demo)',
        visibility: 'family_safe',
        message: 'Inquiry recorded.',
        statusChangedTo: 'Active',
      },
      {
        id: 'u2',
        caseId: record.id,
        createdAt: '2026-01-12T01:00:00.000Z',
        authorId: 'demo-caseworker-01',
        authorLabel: 'Caseworker Demo 01',
        visibility: 'internal',
        message: 'Confidential internal review note.',
      },
    ];

    // FL-002E.1: toPublicCaseDTO requires valid case-bound authContext (returns null without it)
    assert.equal(toPublicCaseDTO(record, updates), null);

    const publicDto = toPublicCaseDTO(record, updates, {
      actorId: 'demo-family-01',
      actorRole: 'family',
      targetCaseId: record.id,
      purpose: 'status_check',
    });
    assert.ok(publicDto);
    assert.equal(publicDto.demoOnly, true);
    assert.equal(publicDto.familySafeUpdates.length, 1);
    assert.equal(
      publicDto.familySafeUpdates[0].message,
      'Status milestone recorded: Active (demo only).'
    );
    assert.equal('authorLabel' in publicDto.familySafeUpdates[0], false);
    assert.equal('accessCodeHash' in publicDto, false);
    assert.equal('inquirerContactPlaceholder' in publicDto, false);
    assert.equal('currentLocationPlaceholder' in publicDto, false);
    assert.equal('notesPlaceholder' in publicDto, false);
    assert.equal('governance' in publicDto, false);
    assert.equal('assignedReviewerIds' in publicDto, false);

    const internalDto = toInternalCaseDTO(record, updates, {
      actorId: 'demo-caseworker-01',
      actorRole: 'caseworker',
      targetCaseId: record.id,
      purpose: 'case_review',
    });
    assert.equal('accessCodeHash' in internalDto, false);
    assert.equal(internalDto.updates.length, 2);
  });
});
