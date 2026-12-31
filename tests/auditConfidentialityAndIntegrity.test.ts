/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AuditEventRecord, CaseRecord } from '../src/shared/types.ts';
import { RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService } from '../server/services/workflowService.ts';
import { StorageIntegrityError } from '../server/storage/errors.ts';
import {
  createInMemoryTestFixtureHarness,
  executeWorkflowTransaction,
} from '../server/storage/inMemoryStorage.ts';
import {
  GENESIS_AUDIT_HASH,
  computeAuditEventHash,
  validateAuditEvent,
  verifyAuditChain,
} from '../server/storage/validation.ts';

const CASE_ID = 'TR-DEMO-9001';
const NOW = '2026-05-10T12:00:00.000Z';

function makeCase(): CaseRecord {
  return {
    id: CASE_ID,
    subjectId: 'SUBJ-DEMO-9001',
    label: 'Case J5 (Fictional)',
    age: 30,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector Echo (Fictional)',
    lastKnownLocationPlaceholder: 'SENSITIVE-LOC-J5',
    dateMissing: '2026-04-01',
    reasonPlaceholder: 'Separation scenario (Fictional)',
    notesPlaceholder: 'INTERNAL-NOTES-J5',
    status: 'Active',
    registeredAt: '2026-05-01T08:00:00.000Z',
    inquirerLabel: 'INQUIRER-NAME-J5',
    inquirerRelationPlaceholder: 'Relative',
    inquirerContactPlaceholder: 'CONTACT-J5-9999',
    governance: {
      consentStatus: 'pending',
      protectionHold: 'under_review',
      riskAssessment: 'not_assessed',
      isMinor: false,
      safeContactVerified: false,
      independentReviewerApproved: 'pending',
    },
    ownerActorIds: ['Owner-J5'],
    assignedReviewerIds: ['Admin-J5', 'Verifier-J5'],
    version: 1,
    isDemoData: true,
  };
}

function makeValidAudit(overrides: Partial<AuditEventRecord> = {}): AuditEventRecord {
  return {
    id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440001',
    timestamp: NOW,
    caseId: CASE_ID,
    actorId: 'Admin-J5',
    actorRole: 'admin',
    action: 'update_case',
    targetType: 'case',
    targetId: CASE_ID,
    previousState: 'New',
    resultingState: 'Active',
    ruleId: 'R-TRN-01',
    outcome: 'allowed',
    decisionCode: 'TRANSITION_ALLOWED',
    reasonCodes: ['TRANSITION_ALLOWED'],
    rulesVersion: RULES_VERSION,
    recordIds: [CASE_ID],
    evidenceIds: ['EVD-J5-001'],
    ...overrides,
  };
}

function rebuildValidChain(events: AuditEventRecord[]): AuditEventRecord[] {
  let prev = GENESIS_AUDIT_HASH;
  return events.map((event, idx) => {
    const next: AuditEventRecord = {
      ...event,
      sequence: idx + 1,
      previousHash: prev,
    };
    next.eventHash = computeAuditEventHash(next);
    prev = next.eventHash;
    return next;
  });
}

describe('FL-002J.5 — Rules version and strict allowlisted audit schema (M-5)', () => {
  it('uses updated FL-002J.8 RULES_VERSION', () => {
    assert.equal(RULES_VERSION, '2026-12-30.fl002j8.v1');
    assert.doesNotThrow(() => validateAuditEvent(makeValidAudit()));
  });

  it('rejects any non-allowlisted top-level key including PII, DOB, location, notes, evidence body, and participant labels', () => {
    const unauthorizedExtras: Array<Record<string, unknown>> = [
      { personalName: 'Alice Example' },
      { fullName: 'Bob Placeholder' },
      { contactPhone: '555-123-4567' },
      { email: 'person@example.com' },
      { location: 'Shelter Zone Z' },
      { dateOfBirth: '1991-04-12' },
      { dob: '12/04/1991' },
      { notes: 'Sensitive free-text note' },
      { freeText: 'Unstructured commentary' },
      { evidenceContent: 'Raw identity scan payload' },
      { labelPlaceholder: 'Participant Private Label' },
      { metadata: { nested: 'smuggled' } },
      { extraField: undefined },
    ];

    for (const extra of unauthorizedExtras) {
      assert.throws(
        () => validateAuditEvent({ ...makeValidAudit(), ...extra } as AuditEventRecord),
        (err: unknown) =>
          err instanceof StorageIntegrityError && err.code === 'AUDIT_CONFIDENTIALITY_VIOLATION',
        `Expected rejection for unauthorized key(s): ${Object.keys(extra).join(',')}`
      );
    }

    // Non-plain objects are rejected.
    class CustomAudit {
      id = 'AUD-CLASS';
    }
    assert.throws(
      () => validateAuditEvent(new CustomAudit() as unknown as AuditEventRecord),
      (err: unknown) => err instanceof StorageIntegrityError && err.code === 'INVALID_RECORD'
    );
  });

  it('rejects sensitive values, free text, DOBs, contact info, and non-allowlisted codes inside permitted fields', () => {
    const invalidEvents: Array<{ label: string; event: AuditEventRecord }> = [
      { label: 'free-text action', event: makeValidAudit({ action: 'Updated case for Alice Doe' }) },
      { label: 'unknown action code', event: makeValidAudit({ action: 'custom_unregistered_action' }) },
      { label: 'contact in action', event: makeValidAudit({ action: 'CONTACT-DEMO-1234' }) },
      { label: 'free-text previousState', event: makeValidAudit({ previousState: 'At Shelter East' }) },
      { label: 'free-text resultingState', event: makeValidAudit({ resultingState: 'With relative Bob' }) },
      { label: 'unknown ruleId', event: makeValidAudit({ ruleId: 'R-CUSTOM-99' }) },
      { label: 'free-text decisionCode', event: makeValidAudit({ decisionCode: 'Approved by Alice' }) },
      { label: 'empty reasonCodes', event: makeValidAudit({ reasonCodes: [] }) },
      { label: 'unknown reasonCode', event: makeValidAudit({ reasonCodes: ['FREE_TEXT_REASON'] }) },
      { label: 'email in actorId', event: makeValidAudit({ actorId: 'jane.doe@example.com' }) },
      { label: 'phone in targetId', event: makeValidAudit({ targetId: '555-234-5678' }) },
      { label: 'intl phone in recordIds', event: makeValidAudit({ recordIds: ['+1-555-234-5678'] }) },
      { label: 'ISO DOB in caseId', event: makeValidAudit({ caseId: '1992-07-19' }) },
      { label: 'slash DOB in evidenceIds', event: makeValidAudit({ evidenceIds: ['19/07/1992'] }) },
      { label: 'CONTACT token in targetId', event: makeValidAudit({ targetId: 'CONTACT-9988' }) },
      { label: 'name with space in actorId', event: makeValidAudit({ actorId: 'Alice Example' }) },
      { label: 'malformed rulesVersion', event: makeValidAudit({ rulesVersion: 'free text note' }) },
      { label: 'invalid previousHash', event: makeValidAudit({ previousHash: 'not-a-hash' }) },
      { label: 'invalid eventHash', event: makeValidAudit({ eventHash: 'XYZ' }) },
      { label: 'zero sequence', event: makeValidAudit({ sequence: 0 }) },
    ];

    for (const tc of invalidEvents) {
      assert.throws(
        () => validateAuditEvent(tc.event),
        (err: unknown) => err instanceof StorageIntegrityError,
        `Expected rejection for case: ${tc.label}`
      );
    }
  });

  it('sanitizes malformed caller inputs before WorkflowService emits audit events', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
    });
    const service = createWorkflowService({ storage, clock: () => NOW });

    await service.recordConsent({
      actor: { actorId: 'jane.doe@example.com', actorRole: 'caseworker' },
      consent: {
        id: '1990-05-14',
        caseId: '555-234-5678',
        subjectId: 'SUBJ-DEMO-9001',
        purpose: 'Alice Example Free Text' as never,
        permittedAction: 'CONTACT-SECRET-77',
        status: 'Shelter North' as never,
        evidenceRef: 'EVD-1',
        version: 1,
      },
    });

    await service.recordSafeguardingAssessment({
      actor: { actorId: 'Verifier-J5', actorRole: 'caseworker' },
      assessment: {
        id: 'SFG-BAD',
        caseId: CASE_ID,
        subjectId: 'SUBJ-DEMO-9001',
        status: 'Private Note Text' as never,
        riskLevel: 'low',
        evidenceRef: 'EVD-2',
        protectionHold: 'none',
        reviewRequired: false,
        validUntil: '2026-10-01T00:00:00.000Z',
      },
    });

    await service.transitionCaseStatus({
      actor: { actorId: 'Verifier-J5', actorRole: 'caseworker' },
      caseId: CASE_ID,
      toStatus: 'Located near river' as never,
    });

    await service.evaluateAuthorizedDisclosure({
      actor: { actorId: 'Verifier-J5', actorRole: 'caseworker' },
      caseId: CASE_ID,
      field: 'dob:1990-05-14' as never,
      purpose: 'case_review',
    });

    const events = await storage.audit.listAll();
    assert.equal(events.length, 4);
    const json = JSON.stringify(events);
    for (const forbidden of [
      'jane.doe@example.com',
      '1990-05-14',
      '555-234-5678',
      'Alice Example',
      'CONTACT-SECRET-77',
      'Shelter North',
      'Private Note Text',
      'Located near river',
      'dob:1990-05-14',
    ]) {
      assert.equal(json.includes(forbidden), false, `Audit log must not contain "${forbidden}"`);
    }
    assert.equal((await storage.audit.verifyChain()).valid, true);
  });
});

describe('FL-002J.5 — Hash-chain integrity, truncation, reordering, and genesis rewriting', () => {
  it('verifies empty and growing chains against trusted checkpoints and rejects invalid checkpoints', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;

    const emptyCheckpoint = await storage.audit.getCheckpoint();
    assert.deepEqual(emptyCheckpoint, {
      expectedSequence: 0,
      expectedHeadHash: GENESIS_AUDIT_HASH,
    });
    assert.equal((await storage.audit.verifyChain(emptyCheckpoint)).valid, true);

    // Invalid checkpoints fail closed.
    assert.equal(
      (await storage.audit.verifyChain({ expectedSequence: -1, expectedHeadHash: GENESIS_AUDIT_HASH }))
        .reasonCode,
      'CHECKPOINT_INVALID'
    );
    assert.equal(
      (await storage.audit.verifyChain({ expectedSequence: 0, expectedHeadHash: 'a'.repeat(64) }))
        .reasonCode,
      'CHECKPOINT_INVALID'
    );
    assert.equal(
      (await storage.audit.verifyChain({ expectedSequence: 1, expectedHeadHash: 'bad' }))
        .reasonCode,
      'CHECKPOINT_INVALID'
    );

    await harness.withFixtureTransaction(async (tx) => {
      await tx.audit.append(makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440101' }));
      await tx.audit.append(makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440102' }));
    });
    const cp2 = await storage.audit.getCheckpoint();
    assert.equal(cp2.expectedSequence, 2);
    assert.equal((await storage.audit.verifyChain(cp2)).valid, true);

    // Appending legitimately past cp2 continues to verify cleanly against cp2.
    await harness.withFixtureTransaction(async (tx) => {
      await tx.audit.append(makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440103' }));
    });
    const res3 = await storage.audit.verifyChain(cp2);
    assert.equal(res3.valid, true);
    assert.equal(res3.sequence, 3);
    assert.equal(res3.reasonCode, 'CHAIN_OK');
  });

  it('detects tampering, deletion, reordering, duplicate IDs, truncation, and genesis rewriting', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;

    await harness.withFixtureTransaction(async (tx) => {
      await tx.audit.append(makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440201' }));
      await tx.audit.append(makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440202' }));
      await tx.audit.append(makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440203' }));
    });
    const original = await storage.audit.listAll();
    const trustedCp = await storage.audit.getCheckpoint();

    // 1. Payload tampering.
    const tampered = structuredClone(original);
    tampered[1].outcome = 'blocked';
    const tamRes = verifyAuditChain(tampered, trustedCp);
    assert.equal(tamRes.valid, false);
    assert.equal(tamRes.reasonCode, 'EVENT_HASH_MISMATCH');
    assert.equal(tamRes.brokenAtSequence, 2);

    // 2. Middle deletion.
    const deleted = [structuredClone(original[0]), structuredClone(original[2])];
    const delRes = verifyAuditChain(deleted, trustedCp);
    assert.equal(delRes.valid, false);
    assert.equal(delRes.reasonCode, 'SEQUENCE_MISMATCH');
    assert.equal(delRes.brokenAtSequence, 2);

    // 3. Reordering.
    const reordered = [
      structuredClone(original[1]),
      structuredClone(original[0]),
      structuredClone(original[2]),
    ];
    const reorderRes = verifyAuditChain(reordered, trustedCp);
    assert.equal(reorderRes.valid, false);
    assert.equal(reorderRes.reasonCode, 'SEQUENCE_MISMATCH');
    assert.equal(reorderRes.brokenAtSequence, 1);

    // 4. Duplicate audit ID (even if hashes were recomputed).
    const dupId = rebuildValidChain([
      { ...makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440299' }) },
      { ...makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440299' }) },
    ]);
    assert.equal(verifyAuditChain(dupId).reasonCode, 'DUPLICATE_AUDIT_ID');

    // 5. Duplicate sequence.
    const dupSeq = structuredClone(original);
    dupSeq[1].sequence = 1;
    assert.equal(verifyAuditChain(dupSeq).reasonCode, 'DUPLICATE_SEQUENCE');

    // 6. Tail truncation (internally valid prefix, caught by trusted checkpoint).
    const truncated = original.slice(0, 2);
    assert.equal(verifyAuditChain(truncated).valid, true);
    const truncRes = verifyAuditChain(truncated, trustedCp);
    assert.equal(truncRes.valid, false);
    assert.equal(truncRes.reasonCode, 'CHECKPOINT_TRUNCATED');

    // 7. Complete truncation to empty log.
    const emptyTruncRes = verifyAuditChain([], trustedCp);
    assert.equal(emptyTruncRes.valid, false);
    assert.equal(emptyTruncRes.reasonCode, 'CHECKPOINT_TRUNCATED');

    // 8. Non-genesis previousHash on event #1.
    const badGenesis = structuredClone(original);
    badGenesis[0].previousHash = 'b'.repeat(64);
    badGenesis[0].eventHash = computeAuditEventHash(badGenesis[0]);
    const badGenRes = verifyAuditChain(badGenesis, trustedCp);
    assert.equal(badGenRes.valid, false);
    assert.equal(badGenRes.reasonCode, 'PREVIOUS_HASH_MISMATCH');

    // 9. Full genesis rewriting + recomputed hashes:
    //    - Un-anchored verifyChain() CANNOT detect full replacement.
    //    - Anchored verifyChain(trustedCp) catches both same-length and extended rewrites!
    const rewrittenSameLen = rebuildValidChain([
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440201', decisionCode: 'ROLE_NOT_AUTHORIZED', reasonCodes: ['ROLE_NOT_AUTHORIZED'], outcome: 'blocked' }),
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440202' }),
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440203' }),
    ]);
    assert.equal(verifyAuditChain(rewrittenSameLen).valid, true);
    const rwSameRes = verifyAuditChain(rewrittenSameLen, trustedCp);
    assert.equal(rwSameRes.valid, false);
    assert.equal(rwSameRes.reasonCode, 'CHECKPOINT_HEAD_MISMATCH');
    assert.equal(rwSameRes.brokenAtSequence, 3);

    const rewrittenLonger = rebuildValidChain([
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440201', decisionCode: 'ROLE_NOT_AUTHORIZED', reasonCodes: ['ROLE_NOT_AUTHORIZED'], outcome: 'blocked' }),
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440202' }),
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440203' }),
      makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440204' }),
    ]);
    assert.equal(verifyAuditChain(rewrittenLonger).valid, true);
    const rwLongRes = verifyAuditChain(rewrittenLonger, trustedCp);
    assert.equal(rwLongRes.valid, false);
    assert.equal(rwLongRes.reasonCode, 'CHECKPOINT_REWROTE_HISTORY');
    assert.equal(rwLongRes.brokenAtSequence, 3);
  });

  it('preserves action-record binding and atomic rollback on rejected audit payloads', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
    });
    const cpBefore = await storage.audit.getCheckpoint();

    // Unbound audit event cannot authorize a sensitive case mutation.
    await assert.rejects(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.cases.update(CASE_ID, (c) => ({ ...c, status: 'Closed' }), {
            expectedVersion: 1,
          });
          await tx.audit.append(
            makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440301', targetId: 'TR-OTHER', recordIds: ['TR-OTHER'] })
          );
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'REPOSITORY_ACCESS_DENIED'
    );

    // Non-allowlisted audit payload rolls back the case mutation atomically.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.cases.update(CASE_ID, (c) => ({ ...c, status: 'Closed' }), {
            expectedVersion: 1,
          });
          await tx.audit.append({
            ...makeValidAudit({ id: 'AUD-FL-550e8400-e29b-41d4-a716-446655440302' }),
            notes: 'Must not commit',
          } as AuditEventRecord);
        }),
      (err: unknown) =>
        err instanceof StorageIntegrityError && err.code === 'AUDIT_CONFIDENTIALITY_VIOLATION'
    );

    assert.equal((await storage.cases.getById(CASE_ID))?.status, 'Active');
    assert.deepEqual(await storage.audit.getCheckpoint(), cpBefore);
    assert.equal((await storage.audit.verifyChain(cpBefore)).valid, true);
  });
});
