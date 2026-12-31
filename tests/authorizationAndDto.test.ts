/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  evaluateDisclosure,
  projectCaseDTO,
  projectMatchDTO,
  toInternalCaseDTO,
  toPublicCaseDTO,
} from '../server/rules/caseRules.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import type {
  AuthorizationContext,
  CaseRecord,
  CaseUpdateRecord,
  DisclosureField,
  MatchRecord,
  SafetyGovernanceState,
} from '../src/shared/types.ts';

const ALL_FIELDS: ReadonlyArray<DisclosureField> = [
  'status_summary',
  'internal_notes',
  'match_candidate',
  'location',
  'contact_details',
];

const EVAL_TIME = '2026-02-01T12:00:00.000Z';
const DEMO_CASE_ID = 'TR-DEMO-9100';
const DEMO_SUBJECT_ID = 'Subject-DTO-01';

const CLEAR_GOV: SafetyGovernanceState = {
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
      id: 'CON-DTO-DSC-01',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      purpose: 'information_disclosure',
      permittedAction: 'internal_disclosure',
      status: 'granted',
      grantedAt: '2026-01-11T09:00:00.000Z',
      expiresAt: '2026-06-11T09:00:00.000Z',
      recordedByActorId: 'demo-recorder-01',
      evidenceRef: 'EVD-DTO-CON-DSC-01',
      version: 1,
      isDemoData: true,
    },
  ],
  safeguardingAssessments: [
    {
      id: 'SFG-DTO-01',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      status: 'completed',
      riskLevel: 'low',
      assessedAt: '2026-01-11T08:00:00.000Z',
      assessorId: 'demo-assessor-01',
      evidenceRef: 'EVD-DTO-SFG-01',
      protectionHold: 'none',
      reviewRequired: false,
      validUntil: '2026-06-11T08:00:00.000Z',
      recordedAge: 29,
      isMinor: false,
      isDemoData: true,
    },
  ],
};

const HELD_GOV: SafetyGovernanceState = {
  ...CLEAR_GOV,
  protectionHold: 'active',
  safeguardingAssessments: [
    {
      ...CLEAR_GOV.safeguardingAssessments![0],
      id: 'SFG-DTO-HELD-01',
      protectionHold: 'active',
    },
  ],
};

function makeCase(overrides: Partial<CaseRecord> = {}): CaseRecord {
  return {
    id: DEMO_CASE_ID,
    subjectId: DEMO_SUBJECT_ID,
    label: 'Person A (Demo)',
    age: 29,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Alpha (Fictional)',
    lastKnownLocationPlaceholder: 'Transit Point A (Fictional)',
    currentLocationPlaceholder: 'Shelter Zone B (Fictional)',
    dateMissing: '2026-01-10',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Confidential internal note placeholder',
    status: 'Active',
    registeredAt: '2026-01-11T00:00:00.000Z',
    inquirerLabel: 'Family A (Demo)',
    inquirerRelationPlaceholder: 'Relative (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-PLACEHOLDER-SECRET',
    accessCodeHash: 'synthetic-access-hash-never-expose',
    supportingDocumentLabel: 'Sample Document Reference A (Fictional)',
    governance: { ...CLEAR_GOV },
    ownerActorIds: ['fam-1'],
    assignedReviewerIds: ['vol-1', 'cw-1', 'adm-1'],
    isDemoData: true,
    ...overrides,
  };
}

function makeUpdates(caseId: string): CaseUpdateRecord[] {
  return [
    {
      id: 'upd-1',
      caseId,
      createdAt: '2026-01-12T00:00:00.000Z',
      authorId: 'demo-staff-secret-id',
      authorLabel: 'Caseworker Demo RealLabel',
      visibility: 'family_safe',
      message: 'Leaked Candidate Z at Shelter Zone B via CONTACT-PLACEHOLDER-SECRET',
      statusChangedTo: 'Active',
    },
    {
      id: 'upd-2',
      caseId,
      createdAt: '2026-01-12T01:00:00.000Z',
      authorId: 'cw-1',
      authorLabel: 'Caseworker Demo 01',
      visibility: 'internal',
      message: 'Internal verification note.',
    },
    {
      id: 'upd-3',
      caseId,
      createdAt: '2026-01-12T02:00:00.000Z',
      authorId: 'cw-1',
      authorLabel: 'Caseworker Demo 01',
      visibility: 'family_safe',
      message: 'Free-form family_safe note without milestone should be dropped.',
    },
    {
      id: 'upd-cross-case',
      caseId: 'TR-DEMO-OTHER',
      createdAt: '2026-01-12T03:00:00.000Z',
      authorId: 'cw-other',
      authorLabel: 'Other Caseworker',
      visibility: 'family_safe',
      message: 'Cross-case leak attempt',
      statusChangedTo: 'Located',
    },
  ];
}

function makeMatch(overrides: Partial<MatchRecord> = {}): MatchRecord {
  return {
    id: 'MAT-DEMO-900',
    caseId: DEMO_CASE_ID,
    subjectId: DEMO_SUBJECT_ID,
    candidateLabel: 'Candidate Record Z (Fictional)',
    candidateNotesPlaceholder: 'Internal candidate comparison note.',
    status: 'Pending Verification',
    proposedByUserId: 'demo-volunteer-01',
    proposedAt: '2026-01-13T00:00:00.000Z',
    verifiedByUserId: 'demo-caseworker-02',
    verifiedAt: '2026-01-14T00:00:00.000Z',
    verificationNotes: 'Internal verification evidence note.',
    checklist: {
      identityDocumentChecked: true,
      biologicalFeaturesMatched: true,
      photoTokensCrossVerified: true,
      verbalConfirmationSuccess: true,
    },
    governance: { ...CLEAR_GOV },
    isDemoData: true,
    ...overrides,
  };
}

describe('FL-002E.1 evaluateDisclosure allowlist, runtime validation, and boundaries', () => {
  it('rejects unknown, malformed, missing, and prototype-key runtime roles across every field', () => {
    const invalidRoles = [
      'guest',
      'auditor',
      'ADMIN',
      'admin ',
      '',
      '__proto__',
      'constructor',
      'toString',
      null,
      undefined,
      123,
      {},
    ];
    for (const field of ALL_FIELDS) {
      for (const actorRole of invalidRoles) {
        const res = evaluateDisclosure({
          field,
          actorRole: actorRole as never,
          governance: CLEAR_GOV,
          isOwner: true,
          isAssigned: true,
          hasVerifiedMatch: true,
          purpose: 'safe_contact_facilitation',
        });
        assert.equal(res.allowed, false, `Expected deny for role=${String(actorRole)} field=${field}`);
        assert.equal(res.code, 'DISCLOSURE_DENIED_INVALID_ROLE');
        assert.equal(res.rulesVersion, RULES_VERSION);
      }
    }
  });

  it('rejects unknown, malformed, and missing disclosure fields and purposes', () => {
    for (const badField of ['accessCodeHash', 'password', '', '__proto__', null, undefined, 42]) {
      const res = evaluateDisclosure({
        field: badField as never,
        actorRole: 'admin',
        governance: CLEAR_GOV,
        isAssigned: true,
      });
      assert.equal(res.allowed, false);
      assert.equal(res.code, 'DISCLOSURE_DENIED_UNKNOWN_FIELD');
    }

    const badPurpose = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'admin',
      governance: CLEAR_GOV,
      isAssigned: true,
      purpose: 'export_all' as never,
    });
    assert.equal(badPurpose.allowed, false);
    assert.equal(badPurpose.code, 'DISCLOSURE_DENIED_INVALID_PURPOSE');

    const wrongPurpose = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'admin',
      governance: CLEAR_GOV,
      isAssigned: true,
      purpose: 'status_check',
    });
    assert.equal(wrongPurpose.allowed, false);
    assert.equal(wrongPurpose.code, 'DISCLOSURE_DENIED_PURPOSE_MISMATCH');
  });

  it('rejects malformed or null input objects', () => {
    const res = evaluateDisclosure(null as never);
    assert.equal(res.allowed, false);
    assert.equal(res.code, 'DISCLOSURE_DENIED_INVALID_INPUT');
  });

  it('prohibits unassigned administrators even when declaring safeguarding_review', () => {
    for (const field of ALL_FIELDS) {
      const res = evaluateDisclosure({
        field,
        actorRole: 'admin',
        governance: HELD_GOV,
        isAssigned: false,
        purpose: field === 'contact_details' ? 'safe_contact_facilitation' : 'safeguarding_review',
      });
      assert.equal(res.allowed, false, `Unassigned admin must be denied on ${field}`);
      assert.equal(res.code, 'DISCLOSURE_DENIED_SCOPE');
    }
  });

  it('temporarily prohibits family disclosure of location, match_candidate, and contact_details pending FL-002G', () => {
    assert.equal(
      evaluateDisclosure({
        field: 'status_summary',
        actorRole: 'family',
        governance: CLEAR_GOV,
        isOwner: true,
      }).allowed,
      true
    );

    const loc = evaluateDisclosure({
      field: 'location',
      actorRole: 'family',
      governance: CLEAR_GOV,
      isOwner: true,
      hasVerifiedMatch: true,
      purpose: 'reunification_coordination',
    });
    assert.equal(loc.allowed, false);
    assert.equal(loc.code, 'DISCLOSURE_DENIED_PENDING_FL002G');

    const match = evaluateDisclosure({
      field: 'match_candidate',
      actorRole: 'family',
      governance: CLEAR_GOV,
      isOwner: true,
      hasVerifiedMatch: true,
      purpose: 'reunification_coordination',
    });
    assert.equal(match.allowed, false);
    assert.equal(match.code, 'DISCLOSURE_DENIED_PENDING_FL002G');

    const contact = evaluateDisclosure({
      field: 'contact_details',
      actorRole: 'family',
      governance: CLEAR_GOV,
      isOwner: true,
      hasVerifiedMatch: true,
      purpose: 'safe_contact_facilitation',
    });
    assert.equal(contact.allowed, false);
    assert.equal(contact.code, 'DISCLOSURE_DENIED_ROLE');
  });

  it('enforces explicit role-by-field matrix for assigned staff and blocks holds/uncertain safety data', () => {
    // Non-owning family denied on every field
    for (const field of ALL_FIELDS) {
      assert.equal(
        evaluateDisclosure({
          field,
          actorRole: 'family',
          governance: CLEAR_GOV,
          isOwner: false,
          hasVerifiedMatch: true,
        }).allowed,
        false
      );
    }

    // Unassigned volunteer denied on every field; assigned volunteer allowed ONLY status_summary
    for (const field of ALL_FIELDS) {
      assert.equal(
        evaluateDisclosure({
          field,
          actorRole: 'volunteer',
          governance: CLEAR_GOV,
          isAssigned: false,
        }).allowed,
        false
      );
      const assignedRes = evaluateDisclosure({
        field,
        actorRole: 'volunteer',
        governance: CLEAR_GOV,
        isAssigned: true,
      });
      assert.equal(assignedRes.allowed, field === 'status_summary', `volunteer assigned field=${field}`);
    }

    // Unassigned caseworker denied on every field
    for (const field of ALL_FIELDS) {
      assert.equal(
        evaluateDisclosure({
          field,
          actorRole: 'caseworker',
          governance: CLEAR_GOV,
          isAssigned: false,
        }).allowed,
        false
      );
    }

    // Assigned admin CANNOT bypass protection hold, withdrawn consent, or uncertain safety data
    for (const unsafeGov of [
      HELD_GOV,
      { ...CLEAR_GOV, consentStatus: 'withdrawn' as const },
      { ...CLEAR_GOV, consentStatus: undefined },
      { ...CLEAR_GOV, riskAssessment: 'uncertain' as const },
      { ...CLEAR_GOV, isMinor: 'unknown' as const },
      { ...CLEAR_GOV, safeContactVerified: 'unknown' as const },
      { ...CLEAR_GOV, disclosureAuthorizedBy: undefined },
    ]) {
      assert.equal(
        evaluateDisclosure({
          field: 'contact_details',
          actorRole: 'admin',
          governance: unsafeGov,
          isAssigned: true,
          purpose: 'safe_contact_facilitation',
        }).allowed,
        false
      );
      assert.equal(
        evaluateDisclosure({
          field: 'location',
          actorRole: 'admin',
          governance: unsafeGov,
          isAssigned: true,
          purpose: 'safe_contact_facilitation',
        }).allowed,
        false
      );
    }

    // Assigned admin/caseworker allowed on contact_details & location when all safety gates pass
    assert.equal(
      evaluateDisclosure({
        field: 'contact_details',
        actorRole: 'admin',
        governance: CLEAR_GOV,
        isAssigned: true,
        purpose: 'safe_contact_facilitation',
        caseId: DEMO_CASE_ID,
        subjectId: DEMO_SUBJECT_ID,
        recordedAge: 29,
        evaluatedAt: EVAL_TIME,
      }).allowed,
      true
    );
    assert.equal(
      evaluateDisclosure({
        field: 'location',
        actorRole: 'admin',
        governance: CLEAR_GOV,
        isAssigned: true,
        purpose: 'reunification_coordination',
        caseId: DEMO_CASE_ID,
        subjectId: DEMO_SUBJECT_ID,
        recordedAge: 29,
        evaluatedAt: EVAL_TIME,
      }).allowed,
      true
    );

    // FL-002G / FL-002G.1: self-declared safeguarding_review MUST NOT bypass active protection hold
    assert.equal(
      evaluateDisclosure({
        field: 'match_candidate',
        actorRole: 'caseworker',
        governance: HELD_GOV,
        isAssigned: true,
        purpose: 'case_review',
        caseId: DEMO_CASE_ID,
        subjectId: DEMO_SUBJECT_ID,
        recordedAge: 29,
        evaluatedAt: EVAL_TIME,
      }).allowed,
      false
    );
    const selfDeclared = evaluateDisclosure({
      field: 'match_candidate',
      actorRole: 'caseworker',
      governance: HELD_GOV,
      isAssigned: true,
      purpose: 'safeguarding_review',
      caseId: DEMO_CASE_ID,
      subjectId: DEMO_SUBJECT_ID,
      recordedAge: 29,
      evaluatedAt: EVAL_TIME,
    });
    assert.equal(selfDeclared.allowed, false);
    assert.equal(selfDeclared.code, 'DISCLOSURE_BLOCKED_SAFETY');
  });
});

describe('FL-002E.1 case-bound DTO projections and nested timeline sanitization', () => {
  it('requires valid case-bound AuthorizationContext on every projector including toPublicCaseDTO', () => {
    const record = makeCase();
    const updates = makeUpdates(record.id);
    const match = makeMatch();

    // toPublicCaseDTO returns null without valid case-bound context
    assert.equal(toPublicCaseDTO(record, updates), null);
    assert.equal(
      toPublicCaseDTO(record, updates, {
        actorId: 'fam-1',
        actorRole: 'family',
        targetCaseId: 'TR-DEMO-WRONG',
        purpose: 'status_check',
      }),
      null
    );
    // Caller spoofing isOwner: true for non-owner MUST return null
    assert.equal(
      toPublicCaseDTO(record, updates, {
        actorId: 'fam-attacker',
        actorRole: 'family',
        targetCaseId: record.id,
        isOwner: true,
        purpose: 'status_check',
      }),
      null
    );
    // Caller spoofing isAssigned: true for unassigned admin with safeguarding_review MUST return null
    assert.equal(
      toPublicCaseDTO(record, updates, {
        actorId: 'adm-unassigned',
        actorRole: 'admin',
        targetCaseId: record.id,
        isAssigned: true,
        purpose: 'safeguarding_review',
      }),
      null
    );

    // projectCaseDTO fails closed on missing/mismatched/spoofed contexts
    assert.equal(projectCaseDTO(record, updates, undefined).allowed, false);
    assert.equal(
      projectCaseDTO(record, updates, {
        actorId: 'fam-attacker',
        actorRole: 'family',
        targetCaseId: record.id,
        isOwner: true,
        purpose: 'status_check',
      }).decision.code,
      'DISCLOSURE_DENIED_SCOPE'
    );
    assert.equal(
      projectCaseDTO(record, updates, {
        actorId: 'cw-unassigned',
        actorRole: 'caseworker',
        targetCaseId: record.id,
        isAssigned: true,
        purpose: 'case_review',
      }).decision.code,
      'DISCLOSURE_DENIED_SCOPE'
    );
    assert.equal(
      projectCaseDTO(record, updates, {
        actorId: 'cw-1',
        actorRole: 'caseworker',
        targetCaseId: 'TR-DEMO-OTHER',
        purpose: 'case_review',
      }).decision.code,
      'AUTH_CASE_SCOPE_MISMATCH'
    );

    // projectMatchDTO requires authoritative parentCase bound to match.caseId
    assert.equal(projectMatchDTO(match, undefined, record).allowed, false);
    assert.equal(
      projectMatchDTO(
        match,
        { actorId: 'cw-1', actorRole: 'caseworker', targetCaseId: match.caseId, purpose: 'case_review' },
        undefined
      ).allowed,
      false
    );
    assert.equal(
      projectMatchDTO(
        match,
        { actorId: 'cw-1', actorRole: 'caseworker', targetCaseId: match.caseId, purpose: 'case_review' },
        makeCase({ id: 'TR-DEMO-MISMATCH' })
      ).decision.code,
      'AUTH_CASE_SCOPE_MISMATCH'
    );

    // Direct unauthorized invocations of toInternalCaseDTO throw
    assert.throws(() => toInternalCaseDTO(record, updates), /Authorization denied/);
    assert.throws(
      () =>
        toInternalCaseDTO(record, updates, {
          actorId: 'adm-unassigned',
          actorRole: 'admin',
          targetCaseId: record.id,
          isAssigned: true,
          purpose: 'safeguarding_review',
        }),
      /Authorization denied/
    );
    assert.throws(
      () =>
        toInternalCaseDTO(record, updates, {
          actorId: 'fam-1',
          actorRole: 'family',
          targetCaseId: record.id,
          purpose: 'status_check',
        }),
      /Authorization denied/
    );
  });

  it('sanitizes nested timeline updates so internal notes, candidate labels, staff identities, and cross-case updates never leak', () => {
    const record = makeCase();
    const updates = makeUpdates(record.id);

    const famRes = projectCaseDTO(record, updates, {
      actorId: 'fam-1',
      actorRole: 'family',
      targetCaseId: record.id,
      purpose: 'status_check',
    });
    assert.equal(famRes.allowed, true);
    const famJson = JSON.stringify(famRes.dto);
    assert.ok(!famJson.includes('Candidate Z'));
    assert.ok(!famJson.includes('Shelter Zone B'));
    assert.ok(!famJson.includes('CONTACT-PLACEHOLDER-SECRET'));
    assert.ok(!famJson.includes('Caseworker Demo RealLabel'));
    assert.ok(!famJson.includes('demo-staff-secret-id'));
    assert.ok(!famJson.includes('Internal verification note'));
    assert.ok(!famJson.includes('Free-form family_safe note'));
    assert.ok(!famJson.includes('Cross-case leak attempt'));
    assert.ok(famJson.includes('Status milestone recorded: Active (demo only).'));

    const volRes = projectCaseDTO(record, updates, {
      actorId: 'vol-1',
      actorRole: 'volunteer',
      targetCaseId: record.id,
      purpose: 'case_review',
    });
    assert.equal(volRes.allowed, true);
    const volJson = JSON.stringify(volRes.dto);
    assert.ok(!volJson.includes('Candidate Z'));
    assert.ok(!volJson.includes('Caseworker Demo RealLabel'));
    assert.ok(!volJson.includes('Cross-case leak attempt'));

    // Staff internal view filters out cross-case updates while preserving same-case records
    const cwRes = projectCaseDTO(record, updates, {
      actorId: 'cw-1',
      actorRole: 'caseworker',
      targetCaseId: record.id,
      purpose: 'case_review',
    });
    assert.equal(cwRes.allowed, true);
    assert.ok(!JSON.stringify(cwRes.dto).includes('Cross-case leak attempt'));

    // Also verifies malformed statusChangedTo cannot inject arbitrary text into sanitized message
    const poisonedStatusUpdate = {
      id: 'upd-poison',
      caseId: record.id,
      createdAt: '2026-01-12T04:00:00.000Z',
      authorId: 'cw-1',
      authorLabel: 'Staff',
      visibility: 'family_safe' as const,
      message: 'ignored',
      statusChangedTo: 'Active — Secret Candidate X' as never,
    };
    const pubPoison = toPublicCaseDTO(record, [poisonedStatusUpdate], {
      actorId: 'fam-1',
      actorRole: 'family',
      targetCaseId: record.id,
      purpose: 'status_check',
    });
    assert.ok(pubPoison);
    assert.equal(pubPoison.familySafeUpdates.length, 0);
  });

  it('drops newly introduced confidential fields and blocks caller governance spoofing across all DTOs', () => {
    const poisonedRecord = {
      ...makeCase({ governance: HELD_GOV }),
      futureSecretToken: 'TOK-SHOULD-NEVER-APPEAR',
      apiKey: 'KEY-SHOULD-NEVER-APPEAR',
    } as CaseRecord;
    const poisonedUpdates = [
      { ...makeUpdates(poisonedRecord.id)[0], extraToken: 'UPD-TOKEN-SECRET' },
      { ...makeUpdates(poisonedRecord.id)[1], extraSecret: 'UPD-INTERNAL-SECRET' },
    ] as unknown as CaseUpdateRecord[];

    const roles: AuthorizationContext[] = [
      { actorId: 'fam-1', actorRole: 'family', targetCaseId: poisonedRecord.id, purpose: 'status_check' },
      { actorId: 'vol-1', actorRole: 'volunteer', targetCaseId: poisonedRecord.id, purpose: 'case_review' },
      { actorId: 'cw-1', actorRole: 'caseworker', targetCaseId: poisonedRecord.id, purpose: 'safe_contact_facilitation', governance: CLEAR_GOV },
      { actorId: 'adm-1', actorRole: 'admin', targetCaseId: poisonedRecord.id, purpose: 'safe_contact_facilitation', governance: CLEAR_GOV },
    ];

    for (const ctx of roles) {
      const res = projectCaseDTO(poisonedRecord, poisonedUpdates, ctx);
      assert.equal(res.allowed, true, `role=${ctx.actorRole}`);
      const serialized = JSON.stringify(res.dto);
      assert.ok(!serialized.includes('SHOULD-NEVER-APPEAR'));
      assert.ok(!serialized.includes('synthetic-access-hash-never-expose'));
      assert.ok(!serialized.includes('UPD-TOKEN-SECRET'));
      assert.ok(!serialized.includes('UPD-INTERNAL-SECRET'));
      assert.ok(!serialized.includes('CONTACT-PLACEHOLDER-SECRET'));
      assert.ok(!serialized.includes('Shelter Zone B'));
    }
  });

  it('blocks family and volunteer match DTOs pending FL-002G and filters staff match DTO allowlists', () => {
    const parentCase = makeCase();
    const verifiedMatch = {
      ...makeMatch({ status: 'Verified', caseId: parentCase.id }),
      secretMatchToken: 'MATCH-TOKEN-SECRET',
    } as MatchRecord;

    // Volunteer always denied
    assert.equal(
      projectMatchDTO(
        verifiedMatch,
        { actorId: 'vol-1', actorRole: 'volunteer', targetCaseId: parentCase.id, purpose: 'case_review' },
        parentCase
      ).allowed,
      false
    );

    // Family denied even on Verified match with clear governance pending FL-002G
    const famDenied = projectMatchDTO(
      verifiedMatch,
      {
        actorId: 'fam-1',
        actorRole: 'family',
        targetCaseId: parentCase.id,
        purpose: 'reunification_coordination',
      },
      parentCase
    );
    assert.equal(famDenied.allowed, false);
    assert.equal(famDenied.decision.code, 'DISCLOSURE_DENIED_PENDING_FL002G');
    assert.equal(famDenied.dto, null);

    // Unassigned admin denied even with safeguarding_review
    assert.equal(
      projectMatchDTO(
        verifiedMatch,
        {
          actorId: 'adm-unassigned',
          actorRole: 'admin',
          targetCaseId: parentCase.id,
          isAssigned: true,
          purpose: 'safeguarding_review',
        },
        parentCase
      ).decision.code,
      'DISCLOSURE_DENIED_SCOPE'
    );

    // Assigned caseworker allowed with explicit allowlist and registered participant clearance (no extra secret tokens)
    const cwAllowed = projectMatchDTO(
      verifiedMatch,
      {
        actorId: 'cw-1',
        actorRole: 'caseworker',
        targetCaseId: parentCase.id,
        purpose: 'case_review',
        evaluatedAt: EVAL_TIME,
      },
      parentCase,
      [
        {
          id: 'PRT-DTO-01',
          caseId: parentCase.id,
          subjectId: DEMO_SUBJECT_ID,
          role: 'missing_person',
          labelPlaceholder: 'Person A (Demo)',
          registeredAt: '2026-01-11T00:00:00.000Z',
          registeredByActorId: 'adm-1',
          version: 1,
          isDemoData: true,
        },
      ]
    );
    assert.equal(cwAllowed.allowed, true);
    assert.equal('checklist' in cwAllowed.dto!, true);
    assert.equal('secretMatchToken' in cwAllowed.dto!, false);
  });
});
