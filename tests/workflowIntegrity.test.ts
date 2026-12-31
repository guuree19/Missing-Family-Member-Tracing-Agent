/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateCaseTransition,
  evaluateContactFacilitated,
  evaluateContactFacilitationAuthorization,
  evaluateDisclosure,
  evaluateMatchVerification,
  evaluateReunificationAuthorization,
  evaluateVerifiedIdentityEvidence,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import type {
  CaseRecord,
  MatchRecord,
  RuleDecision,
  SafetyGovernanceState,
  UserRole,
  VerificationChecklist,
} from '../src/shared/types.ts';

const FULL_CHECKLIST: VerificationChecklist = {
  identityDocumentChecked: true,
  biologicalFeaturesMatched: true,
  photoTokensCrossVerified: true,
  verbalConfirmationSuccess: true,
};

const EVAL_TIME = '2026-03-01T12:00:00.000Z';
const WF_CASE_ID = 'TR-DEMO-WF-01';
const WF_SUBJECT_ID = 'Subject-WF-01';

const CLEAR_GOV: SafetyGovernanceState = {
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
    {
      id: 'CON-WF-IDV-01',
      caseId: WF_CASE_ID,
      subjectId: WF_SUBJECT_ID,
      purpose: 'identity_verification',
      permittedAction: 'verify_match',
      status: 'granted',
      grantedAt: '2026-02-02T09:00:00.000Z',
      expiresAt: '2026-07-02T09:00:00.000Z',
      recordedByActorId: 'Recorder-One',
      evidenceRef: 'EVD-WF-CON-IDV-01',
      version: 1,
      isDemoData: true,
    },
    {
      id: 'CON-WF-CFA-01',
      caseId: WF_CASE_ID,
      subjectId: WF_SUBJECT_ID,
      purpose: 'contact_facilitation',
      permittedAction: 'facilitate_contact',
      status: 'granted',
      grantedAt: '2026-02-02T09:05:00.000Z',
      expiresAt: '2026-07-02T09:05:00.000Z',
      recordedByActorId: 'Recorder-One',
      evidenceRef: 'EVD-WF-CON-CFA-01',
      version: 1,
      isDemoData: true,
    },
    {
      id: 'CON-WF-DSC-01',
      caseId: WF_CASE_ID,
      subjectId: WF_SUBJECT_ID,
      purpose: 'information_disclosure',
      permittedAction: 'internal_disclosure',
      status: 'granted',
      grantedAt: '2026-02-02T09:10:00.000Z',
      expiresAt: '2026-07-02T09:10:00.000Z',
      recordedByActorId: 'Recorder-One',
      evidenceRef: 'EVD-WF-CON-DSC-01',
      version: 1,
      isDemoData: true,
    },
  ],
  safeguardingAssessments: [
    {
      id: 'SFG-WF-01',
      caseId: WF_CASE_ID,
      subjectId: WF_SUBJECT_ID,
      status: 'completed',
      riskLevel: 'low',
      assessedAt: '2026-02-02T08:00:00.000Z',
      assessorId: 'Assessor-One',
      evidenceRef: 'EVD-WF-SFG-01',
      protectionHold: 'none',
      reviewRequired: false,
      validUntil: '2026-07-02T08:00:00.000Z',
      recordedAge: 29,
      isMinor: false,
      isDemoData: true,
    },
  ],
};

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: WF_CASE_ID,
    subjectId: WF_SUBJECT_ID,
    label: 'Person WF (Demo)',
    age: 29,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector North (Fictional)',
    lastKnownLocationPlaceholder: 'Stop A (Fictional)',
    currentLocationPlaceholder: 'Shelter B (Fictional)',
    dateMissing: '2026-02-01',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Internal note placeholder',
    status: 'Located',
    registeredAt: '2026-02-02T00:00:00.000Z',
    inquirerLabel: 'Family WF (Demo)',
    inquirerRelationPlaceholder: 'Sibling (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-WF-PLACEHOLDER',
    accessCodeHash: 'synthetic-hash-never-exposed',
    governance: { ...CLEAR_GOV },
    ownerActorIds: ['Family-One'],
    assignedReviewerIds: ['Verifier-Alpha', 'Reviewer-Beta', 'Admin-Delta'],
    isDemoData: true,
    ...overrides,
  };
}

function makeVerifiedMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'MAT-DEMO-WF-01',
    caseId: WF_CASE_ID,
    subjectId: WF_SUBJECT_ID,
    candidateLabel: 'Candidate WF (Demo)',
    candidateNotesPlaceholder: 'Fictional candidate notes',
    status: 'Verified',
    proposedByUserId: 'Proposer-Zero',
    proposedAt: '2026-02-03T10:00:00.000Z',
    verifiedByUserId: 'Verifier-Alpha',
    verifiedAt: '2026-02-04T10:00:00.000Z',
    contactFacilitatedAt: '2026-02-05T10:00:00.000Z',
    contactFacilitatedBy: 'Liaison-Epsilon',
    contactOutcomeEvidenceRef: 'EVD-DEMO-CONTACT-WF-01',
    reunificationOutcomeConfirmedAt: '2026-02-06T10:00:00.000Z',
    reunificationOutcomeEvidenceRef: 'EVD-DEMO-REUN-WF-01',
    checklist: { ...FULL_CHECKLIST },
    governance: { ...CLEAR_GOV },
    isDemoData: true,
    ...overrides,
  };
}

function assertDecisionProvenance(decision: RuleDecision, expectedRuleId: string): void {
  assert.equal(decision.ruleId, expectedRuleId);
  assert.equal(decision.rulesVersion, RULES_VERSION);
  assert.ok(Array.isArray(decision.reasonCodes) && decision.reasonCodes.length > 0);
  assert.ok(Array.isArray(decision.reasons) && decision.reasons.length > 0);
}

describe('FL-002F — Separation of duties & canonical actor identity', () => {
  it('blocks same-person verifier and independent reviewer', () => {
    const res = evaluateMatchVerification({
      actorRole: 'caseworker',
      actorId: 'Verifier-Alpha',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: {
        ...CLEAR_GOV,
        independentReviewerId: 'Verifier-Alpha',
      },
      proposedByUserId: 'Proposer-Zero',
    });
    assert.equal(res.allowed, false);
    assert.ok(res.reasonCodes.includes('DUPLICATE_ACTOR_IDENTIFIER'));
    assertDecisionProvenance(res, 'R-VER-01');
  });

  it('rejects ambiguous case-colliding actor IDs without blindly lowercasing', () => {
    const caseCollision = evaluateMatchVerification({
      actorRole: 'caseworker',
      actorId: 'Verifier-Alpha',
      matchStatus: 'Pending Verification',
      checklist: FULL_CHECKLIST,
      governance: {
        ...CLEAR_GOV,
        independentReviewerId: 'verifier-alpha',
      },
      proposedByUserId: 'Proposer-Zero',
    });
    assert.equal(caseCollision.allowed, false);
    assert.ok(caseCollision.reasonCodes.includes('AMBIGUOUS_ACTOR_IDENTIFIER'));
    assertDecisionProvenance(caseCollision, 'R-VER-01');
  });

  it('rejects empty, whitespace-padded, and malformed actor identifiers', () => {
    for (const badId of ['', '   ', ' Verifier-Alpha ', 'actor with space', 'bad\nactor']) {
      const res = evaluateMatchVerification({
        actorRole: 'caseworker',
        actorId: badId,
        matchStatus: 'Pending Verification',
        checklist: FULL_CHECKLIST,
        governance: CLEAR_GOV,
        proposedByUserId: 'Proposer-Zero',
      });
      assert.equal(res.allowed, false);
      assert.ok(res.reasonCodes.includes('INVALID_ACTOR_IDENTIFIER'));
    }
  });

  it('requires a separate contact-facilitation approver distinct from proposer, verifier, and reviewer', () => {
    const caseRecord = makeCase();
    for (const reusedActor of ['Proposer-Zero', 'Verifier-Alpha', 'Reviewer-Beta', 'reviewer-beta']) {
      const res = evaluateContactFacilitationAuthorization({
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        caseRecord,
        matchRecord: makeVerifiedMatch({
          governance: { ...CLEAR_GOV, contactFacilitationAuthorizedBy: reusedActor },
        }),
      });
      assert.equal(res.allowed, false);
      assert.ok(
        res.reasonCodes.includes('DUPLICATE_ACTOR_IDENTIFIER') ||
          res.reasonCodes.includes('AMBIGUOUS_ACTOR_IDENTIFIER')
      );
      assertDecisionProvenance(res, 'R-CFA-01');
    }
  });
});

describe('FL-002F — Role-based case transitions & unknown roles', () => {
  it('prevents volunteers from transitioning cases to Located, Reunited, or Closed', () => {
    const activeCase = makeCase({ status: 'Active' });
    const locatedCase = makeCase({ status: 'Located' });
    const verifiedMatch = makeVerifiedMatch();

    const blockedVolunteerTransitions: Array<{
      fromStatus: CaseRecord['status'];
      toStatus: CaseRecord['status'];
      record: CaseRecord;
    }> = [
      { fromStatus: 'New', toStatus: 'Closed', record: makeCase({ status: 'New' }) },
      { fromStatus: 'Active', toStatus: 'Located', record: activeCase },
      { fromStatus: 'Active', toStatus: 'Closed', record: activeCase },
      { fromStatus: 'Located', toStatus: 'Reunited', record: locatedCase },
      { fromStatus: 'Located', toStatus: 'Closed', record: locatedCase },
    ];

    for (const t of blockedVolunteerTransitions) {
      const res = evaluateCaseTransition({
        fromStatus: t.fromStatus,
        toStatus: t.toStatus,
        actorRole: 'volunteer',
        actorId: 'Volunteer-One',
        governance: CLEAR_GOV,
        caseRecord: t.record,
        matchRecord: verifiedMatch,
      });
      assert.equal(res.allowed, false);
      assert.equal(res.code, 'ROLE_NOT_AUTHORIZED');
      assertDecisionProvenance(res, 'R-TRN-01');
    }

    // Volunteers may still perform New -> Active triage handoff.
    const triage = evaluateCaseTransition({
      fromStatus: 'New',
      toStatus: 'Active',
      actorRole: 'volunteer',
      actorId: 'Volunteer-One',
      governance: CLEAR_GOV,
    });
    assert.equal(triage.allowed, true);
    assertDecisionProvenance(triage, 'R-TRN-01');
  });

  it('denies unknown or malformed runtime roles across transitions and workflow rules', () => {
    const unknownRoles = ['superadmin', 'system', '', null, undefined];
    const caseRecord = makeCase();
    const matchRecord = makeVerifiedMatch();

    for (const role of unknownRoles) {
      const transition = evaluateCaseTransition({
        fromStatus: 'New',
        toStatus: 'Active',
        actorRole: role as unknown as UserRole,
        actorId: 'Actor-X',
        governance: CLEAR_GOV,
      });
      assert.equal(transition.allowed, false);
      assert.equal(transition.code, 'ROLE_NOT_AUTHORIZED');

      const verification = evaluateMatchVerification({
        actorRole: role as unknown as UserRole,
        actorId: 'Actor-X',
        matchStatus: 'Pending Verification',
        checklist: FULL_CHECKLIST,
        governance: CLEAR_GOV,
        proposedByUserId: 'Proposer-Zero',
      });
      assert.equal(verification.allowed, false);
      assert.ok(verification.reasonCodes.includes('ROLE_NOT_AUTHORIZED'));

      const contactAuth = evaluateContactFacilitationAuthorization({
        actorRole: role as unknown as UserRole,
        actorId: 'Actor-X',
        caseRecord,
        matchRecord,
      });
      assert.equal(contactAuth.allowed, false);
      assert.ok(contactAuth.reasonCodes.includes('ROLE_NOT_AUTHORIZED'));
    }
  });
});

describe('FL-002F — Safety precedence & no silent admin bypass', () => {
  it('blocks high, elevated, not_assessed, uncertain, and missing risk for admins', () => {
    for (const risk of ['high', 'elevated', 'not_assessed', 'uncertain', undefined] as const) {
      const caseRecord = makeCase({ status: 'Located', governance: { ...CLEAR_GOV, riskAssessment: risk } });
      const matchRecord = makeVerifiedMatch({ governance: { ...CLEAR_GOV, riskAssessment: risk } });

      const located = evaluateCaseTransition({
        fromStatus: 'Active',
        toStatus: 'Located',
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        governance: CLEAR_GOV,
        caseRecord: { ...caseRecord, status: 'Active' },
        matchRecord,
      });
      assert.equal(located.allowed, false);
      assert.ok(located.reasonCodes.includes('RISK_ASSESSMENT_BLOCK'));

      const contactAuth = evaluateContactFacilitationAuthorization({
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        caseRecord,
        matchRecord,
      });
      assert.equal(contactAuth.allowed, false);
      assert.ok(contactAuth.reasonCodes.includes('RISK_ASSESSMENT_BLOCK'));

      const reunited = evaluateReunificationAuthorization({
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        caseRecord,
        matchRecord,
      });
      assert.equal(reunited.allowed, false);
      assert.ok(reunited.reasonCodes.includes('RISK_ASSESSMENT_BLOCK'));
    }
  });

  it('protection holds and withdrawn/missing consent override otherwise successful 4/4 verification', () => {
    const scenarios: Array<{ label: string; govPatch: Partial<SafetyGovernanceState>; expectedCode: string }> = [
      { label: 'active hold', govPatch: { protectionHold: 'active' }, expectedCode: 'PROTECTION_HOLD_ACTIVE' },
      { label: 'under_review hold', govPatch: { protectionHold: 'under_review' }, expectedCode: 'PROTECTION_HOLD_ACTIVE' },
      { label: 'missing hold', govPatch: { protectionHold: undefined }, expectedCode: 'PROTECTION_HOLD_MISSING' },
      { label: 'withdrawn consent', govPatch: { consentStatus: 'withdrawn' }, expectedCode: 'CONSENT_NOT_GRANTED' },
      { label: 'missing consent', govPatch: { consentStatus: undefined }, expectedCode: 'CONSENT_MISSING' },
    ];

    for (const s of scenarios) {
      const caseRecord = makeCase({ status: 'Located', governance: { ...CLEAR_GOV, ...s.govPatch } });
      const matchRecord = makeVerifiedMatch({ governance: { ...CLEAR_GOV } });

      const res = evaluateCaseTransition({
        fromStatus: 'Located',
        toStatus: 'Reunited',
        actorRole: 'admin',
        actorId: 'Admin-Delta',
        // Attempt to bypass using a clean caller governance hint — must be ignored!
        governance: CLEAR_GOV,
        caseRecord,
        matchRecord,
      });
      assert.equal(res.allowed, false, s.label);
      assert.ok(res.reasonCodes.includes(s.expectedCode), `${s.label} missing ${s.expectedCode}`);
    }
  });

  it('preserves FL-002E.1 family-facing disclosure restrictions', () => {
    for (const field of ['location', 'match_candidate'] as const) {
      const res = evaluateDisclosure({
        field,
        actorRole: 'family',
        governance: CLEAR_GOV,
        isOwner: true,
        purpose: field === 'location' ? 'reunification_coordination' : 'case_review',
      });
      assert.equal(res.allowed, false);
      assert.equal(res.code, 'DISCLOSURE_DENIED_PENDING_FL002G');
      assertDecisionProvenance(res, 'R-DSC-01');
    }
    const contactRes = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'family',
      governance: CLEAR_GOV,
      isOwner: true,
      purpose: 'reunification_coordination',
    });
    assert.equal(contactRes.allowed, false);
    assert.equal(contactRes.code, 'DISCLOSURE_DENIED_ROLE');
  });
});

describe('FL-002F — Decision provenance & evidence binding', () => {
  it('ignores forged reunificationDecision and spoofed hasVerifiedMatch flags', () => {
    const forgedDecision: RuleDecision = {
      ruleId: 'R-REU-01',
      allowed: true,
      code: 'REUNIFICATION_AUTHORIZED',
      reasonCodes: ['REUNIFICATION_AUTHORIZED'],
      reasons: ['forged approval'],
      rulesVersion: RULES_VERSION,
    };

    const noRecords = evaluateCaseTransition({
      fromStatus: 'Located',
      toStatus: 'Reunited',
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      governance: CLEAR_GOV,
      hasVerifiedMatch: true,
      reunificationDecision: forgedDecision,
    });
    assert.equal(noRecords.allowed, false);
    assert.ok(noRecords.reasonCodes.includes('MISSING_AUTHORITATIVE_EVIDENCE'));
    assertDecisionProvenance(noRecords, 'R-TRN-01');
  });

  it('rejects cross-case, cross-match, and stale-status evidence', () => {
    const caseRecord = makeCase({ status: 'Located' });
    const crossCaseMatch = makeVerifiedMatch({ caseId: 'TR-DEMO-OTHER-CASE' });

    const crossCase = evaluateCaseTransition({
      fromStatus: 'Located',
      toStatus: 'Reunited',
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      governance: CLEAR_GOV,
      caseRecord,
      matchRecord: crossCaseMatch,
    });
    assert.equal(crossCase.allowed, false);
    assert.ok(crossCase.reasonCodes.includes('CROSS_CASE_MATCH_MISMATCH'));

    const crossMatch = evaluateContactFacilitationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Verifier-Alpha',
      caseRecord,
      matchRecord: makeVerifiedMatch(),
      expectedMatchId: 'MAT-DEMO-EXPECTED-DIFFERENT',
    });
    assert.equal(crossMatch.allowed, false);
    assert.ok(crossMatch.reasonCodes.includes('CROSS_MATCH_EVIDENCE_MISMATCH'));

    const staleCase = evaluateCaseTransition({
      fromStatus: 'Located',
      toStatus: 'Reunited',
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      governance: CLEAR_GOV,
      caseRecord: makeCase({ status: 'Active' }),
      matchRecord: makeVerifiedMatch(),
    });
    assert.equal(staleCase.allowed, false);
    assert.ok(staleCase.reasonCodes.includes('STALE_CASE_STATUS'));
  });
});

describe('FL-002F — Separate humanitarian workflow milestones', () => {
  it('evaluates an already Verified match cleanly without reverting to Pending Verification', () => {
    const caseRecord = makeCase({ status: 'Located' });
    const verifiedMatch = makeVerifiedMatch();

    const identity = evaluateVerifiedIdentityEvidence(verifiedMatch, caseRecord, undefined, undefined, {
      evaluatedAt: EVAL_TIME,
      subjectId: WF_SUBJECT_ID,
    });
    assert.equal(identity.allowed, true);
    assertDecisionProvenance(identity, 'R-IDV-01');

    const contactAuth = evaluateContactFacilitationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord: verifiedMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(contactAuth.allowed, true);
    assert.equal(contactAuth.code, 'CONTACT_FACILITATION_AUTHORIZED');
    assertDecisionProvenance(contactAuth, 'R-CFA-01');

    const contactDone = evaluateContactFacilitated({
      actorRole: 'caseworker',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord: verifiedMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(contactDone.allowed, true);
    assertDecisionProvenance(contactDone, 'R-CFD-01');

    const reun = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord: verifiedMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(reun.allowed, true);
    assertDecisionProvenance(reun, 'R-REU-01');
  });

  it('blocks missing independent approval', () => {
    const res = evaluateVerifiedIdentityEvidence(
      makeVerifiedMatch({
        governance: { ...CLEAR_GOV, independentReviewerApproved: 'pending' },
      }),
      makeCase(),
      undefined,
      undefined,
      { evaluatedAt: EVAL_TIME, subjectId: WF_SUBJECT_ID }
    );
    assert.equal(res.allowed, false);
    assert.ok(res.reasonCodes.includes('INDEPENDENT_REVIEW_REQUIRED'));
  });

  it('blocks reunification when contact is authorized but not yet facilitated', () => {
    const caseRecord = makeCase({ status: 'Located' });
    const authorizedOnlyMatch = makeVerifiedMatch({
      contactFacilitatedAt: undefined,
      contactFacilitatedBy: undefined,
      contactOutcomeEvidenceRef: undefined,
    });

    const contactAuth = evaluateContactFacilitationAuthorization({
      actorRole: 'caseworker',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord: authorizedOnlyMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(contactAuth.allowed, true);

    const reun = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord: authorizedOnlyMatch,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(reun.allowed, false);
    assert.ok(reun.reasonCodes.includes('CONTACT_FACILITATION_TIMESTAMP_MISSING'));
    assert.ok(reun.reasonCodes.includes('CONTACT_OUTCOME_EVIDENCE_MISSING'));
  });

  it('blocks Reunited status without documented reunification outcome evidence and invalid timeline order', () => {
    const caseRecord = makeCase({ status: 'Located' });

    const missingOutcome = evaluateCaseTransition({
      fromStatus: 'Located',
      toStatus: 'Reunited',
      actorRole: 'caseworker',
      actorId: 'Admin-Delta',
      governance: CLEAR_GOV,
      caseRecord,
      matchRecord: makeVerifiedMatch({
        reunificationOutcomeConfirmedAt: undefined,
        reunificationOutcomeEvidenceRef: undefined,
      }),
    });
    assert.equal(missingOutcome.allowed, false);
    assert.ok(missingOutcome.reasonCodes.includes('REUNIFICATION_OUTCOME_TIMESTAMP_MISSING'));
    assert.ok(missingOutcome.reasonCodes.includes('REUNIFICATION_OUTCOME_EVIDENCE_MISSING'));

    const reversedTimeline = evaluateReunificationAuthorization({
      actorRole: 'admin',
      actorId: 'Admin-Delta',
      caseRecord,
      matchRecord: makeVerifiedMatch({
        contactFacilitatedAt: '2026-02-05T10:00:00.000Z',
        reunificationOutcomeConfirmedAt: '2026-02-04T09:00:00.000Z',
      }),
    });
    assert.equal(reversedTimeline.allowed, false);
    assert.ok(reversedTimeline.reasonCodes.includes('EVIDENCE_TIMELINE_INVALID'));
  });
});
