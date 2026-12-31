/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * FL-002J.1 regression tests for H-1 (Repository Access Boundary) and
 * H-2 (Transaction Isolation). Uses purely fictional demonstration data.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RULES_VERSION } from '../server/rules/constants.ts';
import { createWorkflowService } from '../server/services/workflowService.ts';
import { StorageIntegrityError } from '../server/storage/errors.ts';
import {
  createInMemoryStorage,
  createInMemoryTestFixtureHarness,
  executeWorkflowTransaction,
  seedSyntheticDemoData,
} from '../server/storage/inMemoryStorage.ts';
import type {
  CaseRecord as SharedCaseRecord,
  ConsentRecord as SharedConsentRecord,
  EvidenceRecord as SharedEvidenceRecord,
  MatchRecord as SharedMatchRecord,
  SafeguardingAssessmentRecord as SharedSafeguardingRecord,
} from '../src/shared/types.ts';
import type {
  ReadOnlyStorageAdapter as ROAdapter,
  TransactionStorageContext as TxCtx,
} from '../server/storage/types.ts';

const NOW = '2026-06-01T12:00:00.000Z';
const CASE_ID = 'TR-DEMO-J1-01';
const CASE_ID_2 = 'TR-DEMO-J1-02';
const SUBJECT_ID = 'Subject-J1-01';
const MATCH_ID = 'MAT-DEMO-J1-01';

function makeCase(overrides: Partial<SharedCaseRecord> = {}): SharedCaseRecord {
  return {
    id: CASE_ID,
    subjectId: SUBJECT_ID,
    label: 'Person J1 (Demo)',
    age: 29,
    gender: 'Prefer not to say',
    regionPlaceholder: 'Sector J1 (Fictional)',
    lastKnownLocationPlaceholder: 'Transit J1 (Fictional)',
    currentLocationPlaceholder: 'Shelter J1 (Fictional)',
    dateMissing: '2026-01-10',
    reasonPlaceholder: 'Displacement (Fictional)',
    notesPlaceholder: 'Synthetic note placeholder',
    status: 'Active',
    registeredAt: '2026-01-11T00:00:00.000Z',
    inquirerLabel: 'Family J1 (Demo)',
    inquirerRelationPlaceholder: 'Relative (Placeholder)',
    inquirerContactPlaceholder: 'CONTACT-J1-PLACEHOLDER',
    governance: {
      consentStatus: 'granted',
      protectionHold: 'none',
      riskAssessment: 'low',
      isMinor: false,
      safeContactVerified: true,
      independentReviewerApproved: 'approved',
      independentReviewerId: 'Reviewer-J1',
      contactFacilitationAuthorizedBy: 'Approver-J1',
      reunificationAuthorizedBy: 'Admin-J1',
      disclosureAuthorizedBy: 'Admin-J1',
    },
    ownerActorIds: ['Family-J1'],
    assignedReviewerIds: ['Verifier-J1', 'Reviewer-J1', 'Admin-J1', 'Recorder-J1'],
    isDemoData: true,
    ...overrides,
  };
}

function makeMatch(overrides: Partial<SharedMatchRecord> = {}): SharedMatchRecord {
  return {
    id: MATCH_ID,
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    candidateLabel: 'Candidate J1 (Demo)',
    candidateNotesPlaceholder: 'Pending human review',
    status: 'Pending Verification',
    proposedByUserId: 'Proposer-J1',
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
      independentReviewerId: 'Reviewer-J1',
      contactFacilitationAuthorizedBy: 'Approver-J1',
      reunificationAuthorizedBy: 'Admin-J1',
      disclosureAuthorizedBy: 'Admin-J1',
    },
    isDemoData: true,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<SharedEvidenceRecord> = {}): SharedEvidenceRecord {
  return {
    id: 'EVD-J1-CON',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    evidenceType: 'consent_evidence',
    recordedByActorId: 'Recorder-J1',
    recordedAt: '2026-01-20T09:00:00.000Z',
    verificationStatus: 'verified',
    verifiedByActorId: 'Reviewer-J1',
    verifiedAt: '2026-01-20T10:00:00.000Z',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeConsent(overrides: Partial<SharedConsentRecord> = {}): SharedConsentRecord {
  return {
    id: 'CON-J1-IDV',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    purpose: 'identity_verification',
    permittedAction: 'verify_match',
    status: 'granted',
    grantedAt: '2026-01-21T09:00:00.000Z',
    expiresAt: '2027-01-21T09:00:00.000Z',
    recordedByActorId: 'Recorder-J1',
    evidenceRef: 'EVD-J1-CON',
    version: 1,
    isDemoData: true,
    ...overrides,
  };
}

function makeAssessment(overrides: Partial<SharedSafeguardingRecord> = {}): SharedSafeguardingRecord {
  return {
    id: 'SFG-J1-1',
    caseId: CASE_ID,
    subjectId: SUBJECT_ID,
    status: 'completed',
    riskLevel: 'low',
    assessedAt: '2026-01-21T08:00:00.000Z',
    assessorId: 'Assessor-J1',
    evidenceRef: 'EVD-J1-SFG',
    protectionHold: 'none',
    reviewRequired: false,
    validUntil: '2027-01-21T08:00:00.000Z',
    recordedAge: 29,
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

describe('FL-002J.1 (H-1) — Repository access boundary', () => {
  it('blocks direct unauthorized mutations on public ReadOnlyStorageAdapter across all repositories', async () => {
    const storage = createInMemoryStorage();
    await seedSyntheticDemoData(storage);

    const anyStorage = storage as unknown as Record<string, Record<string, unknown>>;

    // Frozen read-only surface exposes no mutators or transaction hook.
    assert.equal(Object.isFrozen(storage), true);
    assert.equal(typeof anyStorage.withTransaction, 'undefined');

    // Direct unauthorized case status mutation & staff assignment change.
    assert.equal(typeof anyStorage.cases.save, 'undefined');
    assert.equal(typeof anyStorage.cases.update, 'undefined');
    assert.equal(typeof anyStorage.cases.addUpdate, 'undefined');

    // Direct unauthorized match verification.
    assert.equal(typeof anyStorage.matches.save, 'undefined');
    assert.equal(typeof anyStorage.matches.update, 'undefined');

    // Direct unauthorized evidence verification.
    assert.equal(typeof anyStorage.evidence.append, 'undefined');
    assert.equal(typeof anyStorage.evidence.updateVerificationStatus, 'undefined');

    // Direct unauthorized consent and safeguarding writes.
    assert.equal(typeof anyStorage.consents.append, 'undefined');
    assert.equal(typeof anyStorage.safeguarding.append, 'undefined');

    // Direct unauthorized audit append.
    assert.equal(typeof anyStorage.audit.append, 'undefined');

    // Seeded state remains intact.
    const storedCase = await storage.cases.getById('TR-DEMO-4029');
    assert.equal(storedCase?.status, 'Active');
    assert.deepEqual(storedCase?.assignedReviewerIds, ['demo-caseworker-01']);
    const storedMatch = await storage.matches.getById('MAT-DEMO-001');
    assert.equal(storedMatch?.status, 'Pending Verification');

    // Calling executeWorkflowTransaction with sensitive mutations but NO audit event fails closed.
    await assertStorageError(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.cases.update(
            'TR-DEMO-4029',
            (c) => ({
              ...c,
              status: 'Reunited',
              assignedReviewerIds: ['attacker-01'],
            }),
            { expectedVersion: 1 }
          );
        }),
      'REPOSITORY_ACCESS_DENIED'
    );
    await assertStorageError(
      () =>
        executeWorkflowTransaction(storage, async (tx) => {
          await tx.matches.update(
            'MAT-DEMO-001',
            (m) => ({
              ...m,
              status: 'Verified',
              verifiedByUserId: 'forged-verifier',
            }),
            { expectedVersion: 1 }
          );
        }),
      'REPOSITORY_ACCESS_DENIED'
    );

    const afterRejected = await storage.cases.getById('TR-DEMO-4029');
    assert.equal(afterRejected?.status, 'Active');
    assert.deepEqual(afterRejected?.assignedReviewerIds, ['demo-caseworker-01']);
    assert.equal((await storage.matches.getById('MAT-DEMO-001'))?.status, 'Pending Verification');
    assert.equal((await storage.audit.listAll()).length, 0);
  });

  it('rejects test fixture harness in production mode, rejects unregistered adapters, and prevents re-seeding', async () => {
    const storage = createInMemoryStorage();
    await seedSyntheticDemoData(storage);
    await assertStorageError(() => seedSyntheticDemoData(storage), 'DUPLICATE_ID');

    const fakeAdapter = {
      driver: 'memory',
      cases: storage.cases,
      matches: storage.matches,
      consents: storage.consents,
      safeguarding: storage.safeguarding,
      evidence: storage.evidence,
      audit: storage.audit,
    } as ROAdapter;
    await assertStorageError(
      () => executeWorkflowTransaction(fakeAdapter, async () => undefined),
      'REPOSITORY_ACCESS_DENIED'
    );

    const prevEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      assert.throws(
        () => createInMemoryTestFixtureHarness(),
        (err: unknown) =>
          err instanceof StorageIntegrityError && err.code === 'REPOSITORY_ACCESS_DENIED'
      );
    } finally {
      if (prevEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevEnv;
      }
    }
  });

  it('preserves authorized workflowService operations with atomic audit events', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    const service = createWorkflowService({ storage, clock: () => NOW });

    await harness.seed(async (tx) => {
      await tx.cases.save(makeCase());
      await tx.participants.save({
        id: 'PRT-J1-01',
        caseId: CASE_ID,
        subjectId: SUBJECT_ID,
        role: 'missing_person',
        labelPlaceholder: 'PRIVATE-J1-01',
        recordedAge: 29,
        isMinor: false,
        registeredAt: '2026-01-12T00:00:00.000Z',
        registeredByActorId: 'Admin-J1',
        version: 1,
        isDemoData: true,
      });
      await tx.matches.save(makeMatch());
      await tx.evidence.append(makeEvidence({ id: 'EVD-J1-CON', evidenceType: 'consent_evidence' }));
      await tx.evidence.append(makeEvidence({ id: 'EVD-J1-SFG', evidenceType: 'safeguarding_evidence' }));
      await tx.evidence.append(
        makeEvidence({
          id: 'EVD-J1-IDREF',
          matchId: MATCH_ID,
          evidenceType: 'identity_reference',
        })
      );
      await tx.consents.append(makeConsent());
      await tx.safeguarding.append(makeAssessment());
    });

    const verified = await service.verifyMatch({
      actor: { actorId: 'Verifier-J1', actorRole: 'caseworker' },
      caseId: CASE_ID,
      matchId: MATCH_ID,
      identityEvidenceId: 'EVD-J1-IDREF',
    });
    assert.equal(verified.allowed, true);
    assert.equal((await storage.matches.getById(MATCH_ID))?.status, 'Verified');
    const events = await storage.audit.listByCaseId(CASE_ID);
    assert.equal(events.length, 1);
    assert.equal(events[0].outcome, 'allowed');
    assert.equal((await storage.audit.verifyChain()).valid, true);
  });
});

describe('FL-002J.1 (H-2) — Staged transaction isolation, concurrency & handle expiry', () => {
  it('prevents dirty reads during a suspended transaction that later rolls back', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    let releaseTx!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });

    let enteredTx = false;
    const txPromise = harness
      .withFixtureTransaction(async (tx) => {
        await tx.cases.update('TR-DEMO-4029', (c) => ({ ...c, status: 'Located' }));
        // Read-your-own-writes works INSIDE the transaction.
        assert.equal((await tx.cases.getById('TR-DEMO-4029'))?.status, 'Located');
        enteredTx = true;
        await gate;
        throw new Error('Abort after external read');
      })
      .catch(() => 'rolled_back');

    while (!enteredTx) {
      await new Promise((r) => setTimeout(r, 5));
    }

    // External reader MUST still see committed status ('Active'), never 'Located'.
    const externalRead = await storage.cases.getById('TR-DEMO-4029');
    assert.equal(externalRead?.status, 'Active');

    releaseTx();
    assert.equal(await txPromise, 'rolled_back');
    assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.status, 'Active');
  });

  it('serializes concurrent outside writes so a rollback never erases committed operations', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    let releaseTx1!: () => void;
    const gate1 = new Promise<void>((resolve) => {
      releaseTx1 = resolve;
    });

    let tx1Entered = false;
    const tx1 = harness
      .withFixtureTransaction(async (tx) => {
        await tx.cases.update('TR-DEMO-4029', (c) => ({ ...c, status: 'Closed' }));
        tx1Entered = true;
        await gate1;
        throw new Error('Simulated rollback in tx1');
      })
      .catch(() => 'tx1_rolled_back');

    while (!tx1Entered) {
      await new Promise((r) => setTimeout(r, 5));
    }

    // Queue a second write while tx1 is suspended.
    const tx2 = harness.withFixtureTransaction(async (tx) => {
      await tx.cases.save(makeCase({ id: CASE_ID_2, subjectId: 'Subj-J1-02' }));
    });

    releaseTx1();
    assert.equal(await tx1, 'tx1_rolled_back');
    await tx2;

    // tx1 rolled back cleanly, tx2 committed cleanly, and neither wiped out the other!
    assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.status, 'Active');
    assert.ok(await storage.cases.getById(CASE_ID_2));
  });

  it('commits simultaneous non-conflicting transactions without lost updates and rejects stale versions', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    // Simultaneous independent saves: BOTH must persist.
    const saves = await Promise.all([
      harness.withFixtureTransaction((tx) => tx.cases.save(makeCase({ id: 'TR-CONC-1', subjectId: 'S-1' }))),
      harness.withFixtureTransaction((tx) => tx.cases.save(makeCase({ id: 'TR-CONC-2', subjectId: 'S-2' }))),
    ]);
    assert.equal(saves.length, 2);
    assert.ok(await storage.cases.getById('TR-CONC-1'));
    assert.ok(await storage.cases.getById('TR-CONC-2'));

    // Concurrent stale-version updates: exactly one succeeds, one fails with STALE_VERSION.
    const initialVersion = (await storage.cases.getById('TR-DEMO-4029'))?.version;
    assert.equal(initialVersion, 1);
    const race = await Promise.allSettled([
      harness.withFixtureTransaction((tx) =>
        tx.cases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Winner' }), { expectedVersion: initialVersion })
      ),
      harness.withFixtureTransaction((tx) =>
        tx.cases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Stale' }), { expectedVersion: initialVersion })
      ),
    ]);
    const fulfilled = race.filter((r) => r.status === 'fulfilled');
    const rejected = race.filter((r) => r.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);
    assert.ok(rejected[0].reason instanceof StorageIntegrityError);
    assert.equal(rejected[0].reason.code, 'STALE_VERSION');
    assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.label, 'Winner');
  });

  it('prevents state commit when audit append fails and preserves prior committed state', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    await assertStorageError(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.cases.update('TR-DEMO-4029', (c) => ({ ...c, status: 'Closed' }));
          await tx.audit.append({
            id: 'AUD-FAIL-CONF',
            timestamp: NOW,
            actorId: 'Admin-J1',
            actorRole: 'admin',
            action: 'CONTACT-LEAK-9999',
            targetType: 'case',
            targetId: 'TR-DEMO-4029',
            outcome: 'allowed',
            reasonCodes: ['INVALID_INPUT'],
            rulesVersion: RULES_VERSION,
          });
        }),
      'AUDIT_CONFIDENTIALITY_VIOLATION'
    );

    const caseAfter = await storage.cases.getById('TR-DEMO-4029');
    assert.equal(caseAfter?.status, 'Active');
    assert.equal(caseAfter?.version, 1);
    assert.equal((await storage.audit.listAll()).length, 0);
    assert.equal((await storage.audit.verifyChain()).valid, true);
  });

  it('handles nested transaction success, caught inner failure, and outer failure atomically', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    // Caught inner failure keeps outer staged state; successful inner merges only on outer commit.
    await harness.withFixtureTransaction(async (tx) => {
      await tx.cases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Outer-Step' }));

      await assert.rejects(
        () =>
          tx.withTransaction(async (inner) => {
            await inner.cases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Inner-Fail' }));
            throw new Error('Inner savepoint failed');
          }),
        /Inner savepoint failed/
      );
      assert.equal((await tx.cases.getById('TR-DEMO-4029'))?.label, 'Outer-Step');

      await tx.withTransaction(async (inner) => {
        await inner.cases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Inner-OK' }));
        // Not yet externally visible until outer commits!
        assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.label, 'Person A (Demo)');
      });
      assert.equal((await tx.cases.getById('TR-DEMO-4029'))?.label, 'Inner-OK');
      assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.label, 'Person A (Demo)');
    });
    assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.label, 'Inner-OK');

    // Outer failure discards an already-merged nested transaction too.
    await assert.rejects(
      () =>
        harness.withFixtureTransaction(async (tx) => {
          await tx.withTransaction(async (inner) => {
            await inner.cases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Should-Discard' }));
          });
          throw new Error('Outer failure after inner commit');
        }),
      /Outer failure after inner commit/
    );
    assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.label, 'Inner-OK');
  });

  it('expires transaction and sub-repository handles immediately upon completion', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    let leakedTx!: TxCtx;
    let leakedCases!: TxCtx['cases'];
    let leakedInnerTx!: TxCtx;

    await harness.withFixtureTransaction(async (tx) => {
      leakedTx = tx;
      leakedCases = tx.cases;
      await tx.withTransaction(async (inner) => {
        leakedInnerTx = inner;
        await inner.cases.getById('TR-DEMO-4029');
      });
      // Inner handle is already expired while outer is still active.
      await assertStorageError(() => leakedInnerTx.cases.getById('TR-DEMO-4029'), 'TRANSACTION_EXPIRED');
    });

    await assertStorageError(() => leakedTx.cases.getById('TR-DEMO-4029'), 'TRANSACTION_EXPIRED');
    await assertStorageError(
      () => leakedCases.update('TR-DEMO-4029', (c) => ({ ...c, label: 'Expired' })),
      'TRANSACTION_EXPIRED'
    );
    await assertStorageError(
      () => leakedTx.withTransaction(async () => undefined),
      'TRANSACTION_EXPIRED'
    );
    assert.equal((await storage.cases.getById('TR-DEMO-4029'))?.label, 'Person A (Demo)');
  });

  it('preserves defensive cloning on both committed and transaction-staged reads', async () => {
    const harness = createInMemoryTestFixtureHarness();
    const storage = harness.storage;
    await seedSyntheticDemoData(storage);

    const extCase = await storage.cases.getById('TR-DEMO-4029');
    assert.ok(extCase);
    extCase.assignedReviewerIds.push('Tampered-External');
    assert.deepEqual((await storage.cases.getById('TR-DEMO-4029'))?.assignedReviewerIds, [
      'demo-caseworker-01',
    ]);

    await harness.withFixtureTransaction(async (tx) => {
      const staged = await tx.cases.getById('TR-DEMO-4029');
      assert.ok(staged);
      staged.assignedReviewerIds.push('Tampered-Staged');
      assert.deepEqual((await tx.cases.getById('TR-DEMO-4029'))?.assignedReviewerIds, [
        'demo-caseworker-01',
      ]);
    });
  });
});
