/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Hardened in-memory storage adapter with separated read-only/privileged boundaries
 * and transaction-local staged-state isolation (FL-002J.1).
 *
 * Guarantees:
 * - createInMemoryStorage() returns a frozen ReadOnlyStorageAdapter exposing ZERO mutation
 *   or transaction methods at both compile time and runtime.
 * - All privileged mutations occur exclusively inside serialized, transaction-local staged
 *   snapshots (committedState is never mutated until atomic commit publication).
 * - External readers always read strictly from committedState (no dirty reads).
 * - Failed transactions discard staged state only and never erase prior committed state.
 * - Concurrent transactions execute FIFO on txQueue so they never overwrite each other's commits.
 * - Nested transactions use savepoint cloning (caught inner failures preserve outer staged state;
 *   committed inner state stays invisible externally until outer commit).
 * - Transaction handles (and every sub-repository handle) expire immediately on settle and reject
 *   any subsequent call with TRANSACTION_EXPIRED.
 * - Workflow transactions enforce mandatory audit logging: any sensitive mutation without at least
 *   one audit event in the same transaction rejects with REPOSITORY_ACCESS_DENIED and rolls back.
 * - Preserves duplicate ID rejection, runtime validation, immutable fields, record binding,
 *   optimistic versioning, defensive cloning, deep-frozen append-only history, and SHA-256
 *   hash-linked audit chain verification.
 *
 * Honest Limitation: Module-level encapsulation prevents accidental or unauthorized mutation
 * through ordinary application interfaces, NOT against arbitrary code executing inside the
 * same Node.js process. Real process isolation, authentication, and persistent storage remain
 * future phases. Contains fictional demonstration data only.
 */

import type {
  AuditChainVerificationResult,
  AuditCheckpoint,
  AuditEventRecord,
  CaseParticipantRecord,
  CaseRecord,
  CaseUpdateRecord,
  ConsentRecord,
  EvidenceRecord,
  EvidenceVerificationStatus,
  MatchRecord,
  SafeguardingAssessmentRecord,
} from '../../src/shared/types.ts';
import { StorageIntegrityError } from './errors.ts';
import type {
  InternalTestFixtureHarness,
  PrivilegedAuditRepository,
  PrivilegedCaseRepository,
  PrivilegedConsentRepository,
  PrivilegedEvidenceRepository,
  PrivilegedMatchRepository,
  PrivilegedParticipantRepository,
  PrivilegedSafeguardingRepository,
  ReadOnlyAuditRepository,
  ReadOnlyCaseRepository,
  ReadOnlyConsentRepository,
  ReadOnlyEvidenceRepository,
  ReadOnlyMatchRepository,
  ReadOnlyParticipantRepository,
  ReadOnlySafeguardingRepository,
  ReadOnlyStorageAdapter,
  TransactionStorageContext,
  VersionCheckOptions,
} from './types.ts';
import {
  GENESIS_AUDIT_HASH,
  assertCaseImmutablesUnchanged,
  assertMatchImmutablesUnchanged,
  assertParticipantImmutablesUnchanged,
  computeAuditCheckpoint,
  computeAuditEventHash,
  deepFreeze,
  validateAuditEvent,
  validateCaseRecord,
  validateConsentRecord,
  validateEvidenceRecord,
  validateEvidenceStatusTransition,
  validateMatchRecord,
  validateParticipantRecord,
  validateSafeguardingRecord,
  validateUpdateRecord,
  verifyAuditChain,
} from './validation.ts';

function clone<T>(value: T): T {
  return structuredClone(value);
}

interface StorageState {
  casesMap: Map<string, CaseRecord>;
  updatesMap: Map<string, CaseUpdateRecord[]>;
  updateIds: Set<string>;
  matchesMap: Map<string, MatchRecord>;
  participantsMap: Map<string, CaseParticipantRecord>;
  consentsMap: Map<string, ConsentRecord>;
  safeguardingMap: Map<string, SafeguardingAssessmentRecord>;
  evidenceMap: Map<string, EvidenceRecord>;
  auditEvents: AuditEventRecord[];
  auditIds: Set<string>;
}

type SensitiveTargetType = 'case' | 'match' | 'participant' | 'consent' | 'safeguarding' | 'evidence';

interface StagedMutation {
  targetType: SensitiveTargetType;
  targetId: string;
  caseId: string;
  operation: 'create' | 'update' | 'status_update' | 'add_update';
}

interface InternalStoreController {
  runTransaction<T>(
    fn: (tx: TransactionStorageContext) => Promise<T>,
    options: { requireAuditForMutations: boolean; requireExpectedVersion: boolean }
  ): Promise<T>;
  readonly fixtureAllowed: boolean;
}

// Module-private registry mapping public ReadOnlyStorageAdapter instances to their
// internal transaction controller. Never exported and never attached to the adapter object.
const internalControllers = new WeakMap<ReadOnlyStorageAdapter, InternalStoreController>();

function createEmptyState(): StorageState {
  return {
    casesMap: new Map(),
    updatesMap: new Map(),
    updateIds: new Set(),
    matchesMap: new Map(),
    participantsMap: new Map(),
    consentsMap: new Map(),
    safeguardingMap: new Map(),
    evidenceMap: new Map(),
    auditEvents: [],
    auditIds: new Set(),
  };
}

function listParticipantsForCase(state: StorageState, caseId: string): CaseParticipantRecord[] {
  const results: CaseParticipantRecord[] = [];
  for (const record of state.participantsMap.values()) {
    if (record.caseId === caseId) {
      results.push(record);
    }
  }
  return results;
}

function cloneState(source: StorageState): StorageState {
  return {
    casesMap: new Map(Array.from(source.casesMap.entries(), ([k, v]) => [k, clone(v)])),
    updatesMap: new Map(Array.from(source.updatesMap.entries(), ([k, v]) => [k, clone(v)])),
    updateIds: new Set(source.updateIds),
    matchesMap: new Map(Array.from(source.matchesMap.entries(), ([k, v]) => [k, clone(v)])),
    participantsMap: new Map(
      Array.from(source.participantsMap.entries(), ([k, v]) => [k, clone(v)])
    ),
    consentsMap: new Map(
      Array.from(source.consentsMap.entries(), ([k, v]) => [k, deepFreeze(clone(v))])
    ),
    safeguardingMap: new Map(
      Array.from(source.safeguardingMap.entries(), ([k, v]) => [k, deepFreeze(clone(v))])
    ),
    evidenceMap: new Map(Array.from(source.evidenceMap.entries(), ([k, v]) => [k, clone(v)])),
    auditEvents: source.auditEvents.map((e) => deepFreeze(clone(e))),
    auditIds: new Set(source.auditIds),
  };
}

function createReadOnlyCases(getState: () => StorageState): ReadOnlyCaseRepository {
  return Object.freeze({
    async getById(id: string): Promise<CaseRecord | null> {
      const existing = getState().casesMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listAll(): Promise<CaseRecord[]> {
      return Array.from(getState().casesMap.values(), (record) => clone(record));
    },
    async listUpdatesByCaseId(caseId: string): Promise<CaseUpdateRecord[]> {
      const list = getState().updatesMap.get(caseId) ?? [];
      return list.map((item) => clone(item));
    },
  });
}

function createReadOnlyMatches(getState: () => StorageState): ReadOnlyMatchRepository {
  return Object.freeze({
    async getById(id: string): Promise<MatchRecord | null> {
      const existing = getState().matchesMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<MatchRecord[]> {
      const results: MatchRecord[] = [];
      for (const record of getState().matchesMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
  });
}

function createReadOnlyParticipants(getState: () => StorageState): ReadOnlyParticipantRepository {
  return Object.freeze({
    async getById(id: string): Promise<CaseParticipantRecord | null> {
      const existing = getState().participantsMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<CaseParticipantRecord[]> {
      return listParticipantsForCase(getState(), caseId).map((record) => clone(record));
    },
    async getByCaseAndSubject(
      caseId: string,
      subjectId: string
    ): Promise<CaseParticipantRecord | null> {
      for (const record of getState().participantsMap.values()) {
        if (record.caseId === caseId && record.subjectId === subjectId) {
          return clone(record);
        }
      }
      return null;
    },
  });
}

function createReadOnlyConsents(getState: () => StorageState): ReadOnlyConsentRepository {
  return Object.freeze({
    async getById(id: string): Promise<ConsentRecord | null> {
      const existing = getState().consentsMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<ConsentRecord[]> {
      const results: ConsentRecord[] = [];
      for (const record of getState().consentsMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async listByCaseAndSubject(caseId: string, subjectId: string): Promise<ConsentRecord[]> {
      const results: ConsentRecord[] = [];
      for (const record of getState().consentsMap.values()) {
        if (record.caseId === caseId && record.subjectId === subjectId) {
          results.push(clone(record));
        }
      }
      return results;
    },
  });
}

function createReadOnlySafeguarding(getState: () => StorageState): ReadOnlySafeguardingRepository {
  return Object.freeze({
    async getById(id: string): Promise<SafeguardingAssessmentRecord | null> {
      const existing = getState().safeguardingMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<SafeguardingAssessmentRecord[]> {
      const results: SafeguardingAssessmentRecord[] = [];
      for (const record of getState().safeguardingMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async listByCaseAndSubject(
      caseId: string,
      subjectId: string
    ): Promise<SafeguardingAssessmentRecord[]> {
      const results: SafeguardingAssessmentRecord[] = [];
      for (const record of getState().safeguardingMap.values()) {
        if (record.caseId === caseId && record.subjectId === subjectId) {
          results.push(clone(record));
        }
      }
      return results;
    },
  });
}

function createReadOnlyEvidence(getState: () => StorageState): ReadOnlyEvidenceRepository {
  return Object.freeze({
    async getById(id: string): Promise<EvidenceRecord | null> {
      const existing = getState().evidenceMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<EvidenceRecord[]> {
      const results: EvidenceRecord[] = [];
      for (const record of getState().evidenceMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async listByMatchId(matchId: string): Promise<EvidenceRecord[]> {
      const results: EvidenceRecord[] = [];
      for (const record of getState().evidenceMap.values()) {
        if (record.matchId === matchId) {
          results.push(clone(record));
        }
      }
      return results;
    },
  });
}

function createReadOnlyAudit(getState: () => StorageState): ReadOnlyAuditRepository {
  return Object.freeze({
    async listByTarget(
      targetType: AuditEventRecord['targetType'],
      targetId: string
    ): Promise<AuditEventRecord[]> {
      return getState()
        .auditEvents.filter((event) => event.targetType === targetType && event.targetId === targetId)
        .map((event) => clone(event));
    },
    async listByCaseId(caseId: string): Promise<AuditEventRecord[]> {
      return getState()
        .auditEvents.filter(
          (event) => event.caseId === caseId || (event.targetType === 'case' && event.targetId === caseId)
        )
        .map((event) => clone(event));
    },
    async listAll(): Promise<AuditEventRecord[]> {
      return getState().auditEvents.map((event) => clone(event));
    },
    async getCheckpoint(): Promise<AuditCheckpoint> {
      return computeAuditCheckpoint(getState().auditEvents);
    },
    async verifyChain(checkpoint?: AuditCheckpoint): Promise<AuditChainVerificationResult> {
      return verifyAuditChain(getState().auditEvents, checkpoint);
    },
  });
}

function assertExpectedVersion(
  entityLabel: string,
  id: string,
  currentVersion: number,
  options: VersionCheckOptions | undefined,
  required: boolean
): void {
  if (options?.expectedVersion === undefined) {
    if (required) {
      throw new StorageIntegrityError(
        'STALE_VERSION',
        `${entityLabel} "${id}" update requires an explicit expectedVersion.`
      );
    }
    return;
  }
  if (
    typeof options.expectedVersion !== 'number' ||
    !Number.isInteger(options.expectedVersion) ||
    options.expectedVersion < 1 ||
    options.expectedVersion !== currentVersion
  ) {
    throw new StorageIntegrityError(
      'STALE_VERSION',
      `${entityLabel} "${id}" version mismatch: expected ${String(options.expectedVersion)}, current ${currentVersion}.`
    );
  }
}

function isAuditEventBoundToMutation(event: AuditEventRecord, mutation: StagedMutation): boolean {
  if (event.outcome !== 'allowed') {
    return false;
  }
  if (event.caseId !== mutation.caseId) {
    return false;
  }

  const recordIds = Array.isArray(event.recordIds) ? event.recordIds : [];
  const exactTarget = event.targetType === mutation.targetType && event.targetId === mutation.targetId;
  const action = event.action;

  if (mutation.targetType === 'case') {
    const bound = exactTarget || recordIds.includes(mutation.targetId);
    if (!bound) return false;
    if (mutation.operation === 'create') return action === 'create_case';
    if (mutation.operation === 'update') {
      return action.startsWith('transition_case:') || action === 'update_case';
    }
    if (mutation.operation === 'add_update') {
      return action === 'add_case_update' || action.startsWith('transition_case:');
    }
    return false;
  }

  if (mutation.targetType === 'match') {
    const bound = exactTarget || recordIds.includes(mutation.targetId);
    if (!bound) return false;
    if (mutation.operation === 'create') return action === 'propose_match';
    if (mutation.operation === 'update') {
      if (exactTarget) {
        return (
          action === 'verify_match' ||
          action === 'authorize_contact_facilitation' ||
          action === 'record_contact_facilitated'
        );
      }
      // Atomic case transition to Reunited updates the bound match's reunification outcome metadata.
      return (
        event.targetType === 'case' &&
        action === 'transition_case:Reunited' &&
        recordIds.includes(mutation.targetId)
      );
    }
    return false;
  }

  if (mutation.targetType === 'participant') {
    if (!exactTarget) return false;
    if (mutation.operation === 'create') return action === 'register_participant';
    if (mutation.operation === 'update') return action === 'update_participant';
    return false;
  }

  if (mutation.targetType === 'consent') {
    return exactTarget && mutation.operation === 'create' && action.startsWith('record_consent:');
  }

  if (mutation.targetType === 'safeguarding') {
    return (
      exactTarget && mutation.operation === 'create' && action.startsWith('record_safeguarding:')
    );
  }

  if (mutation.targetType === 'evidence') {
    if (!exactTarget) return false;
    if (mutation.operation === 'create') return action === 'record_evidence';
    if (mutation.operation === 'status_update') return action === 'verify_evidence';
    return false;
  }

  return false;
}

function createScopedTransaction(
  initialState: StorageState,
  initialMutations: StagedMutation[],
  initialAuditEvents: AuditEventRecord[],
  isParentActive: () => boolean,
  requireExpectedVersion: boolean
): {
  handle: TransactionStorageContext;
  expire: () => void;
  getWorkingState: () => StorageState;
  getStagedMutations: () => StagedMutation[];
  getStagedAuditEvents: () => AuditEventRecord[];
} {
  let workingState = initialState;
  let stagedMutations: StagedMutation[] = initialMutations.map((m) => ({ ...m }));
  let stagedAuditEvents: AuditEventRecord[] = initialAuditEvents.map((e) => clone(e));
  let active = true;
  let activeChildCount = 0;

  function assertUsable(allowWhileChildActive = false): void {
    if (!active || !isParentActive()) {
      throw new StorageIntegrityError(
        'TRANSACTION_EXPIRED',
        'Transaction handle is no longer active and cannot be reused after completion.'
      );
    }
    if (!allowWhileChildActive && activeChildCount > 0) {
      throw new StorageIntegrityError(
        'TRANSACTION_FAILED',
        'Parent transaction handle cannot be used while a nested transaction is in progress.'
      );
    }
  }

  const getState = (): StorageState => {
    assertUsable();
    return workingState;
  };

  const cases: PrivilegedCaseRepository = Object.freeze({
    async getById(id: string): Promise<CaseRecord | null> {
      const existing = getState().casesMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listAll(): Promise<CaseRecord[]> {
      return Array.from(getState().casesMap.values(), (record) => clone(record));
    },
    async listUpdatesByCaseId(caseId: string): Promise<CaseUpdateRecord[]> {
      const list = getState().updatesMap.get(caseId) ?? [];
      return list.map((item) => clone(item));
    },
    async save(record: CaseRecord): Promise<CaseRecord> {
      const state = getState();
      validateCaseRecord(record);
      if (state.casesMap.has(record.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Case record with id "${record.id}" already exists.`
        );
      }
      const copy = clone(record);
      copy.version = copy.version ?? 1;
      state.casesMap.set(copy.id, copy);
      stagedMutations.push({
        targetType: 'case',
        targetId: copy.id,
        caseId: copy.id,
        operation: 'create',
      });
      return clone(copy);
    },
    async update(
      id: string,
      updater: (current: CaseRecord) => CaseRecord,
      options?: VersionCheckOptions
    ): Promise<CaseRecord | null> {
      const state = getState();
      const existing = state.casesMap.get(id);
      if (!existing) {
        return null;
      }
      const currentVersion = existing.version ?? 1;
      assertExpectedVersion('Case', id, currentVersion, options, requireExpectedVersion);
      const next = clone(updater(clone(existing)));
      assertCaseImmutablesUnchanged(existing, next);
      validateCaseRecord(next);
      next.version = currentVersion + 1;
      state.casesMap.set(existing.id, next);
      stagedMutations.push({
        targetType: 'case',
        targetId: existing.id,
        caseId: existing.id,
        operation: 'update',
      });
      return clone(next);
    },
    async addUpdate(update: CaseUpdateRecord): Promise<CaseUpdateRecord> {
      const state = getState();
      const parentCase =
        update && typeof update === 'object' ? state.casesMap.get(update.caseId) : undefined;
      validateUpdateRecord(update, parentCase);
      if (state.updateIds.has(update.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Case update with id "${update.id}" already exists.`
        );
      }
      const copy = clone(update);
      copy.version = copy.version ?? 1;
      const list = state.updatesMap.get(copy.caseId) ?? [];
      list.push(copy);
      state.updatesMap.set(copy.caseId, list);
      state.updateIds.add(copy.id);
      stagedMutations.push({
        targetType: 'case',
        targetId: copy.caseId,
        caseId: copy.caseId,
        operation: 'add_update',
      });
      return clone(copy);
    },
  });

  const matches: PrivilegedMatchRepository = Object.freeze({
    async getById(id: string): Promise<MatchRecord | null> {
      const existing = getState().matchesMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<MatchRecord[]> {
      const results: MatchRecord[] = [];
      for (const record of getState().matchesMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async save(record: MatchRecord): Promise<MatchRecord> {
      const state = getState();
      const parentCase =
        record && typeof record === 'object' ? state.casesMap.get(record.caseId) : undefined;
      validateMatchRecord(record, parentCase);
      if (state.matchesMap.has(record.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Match record with id "${record.id}" already exists.`
        );
      }
      const copy = clone(record);
      copy.version = copy.version ?? 1;
      state.matchesMap.set(copy.id, copy);
      stagedMutations.push({
        targetType: 'match',
        targetId: copy.id,
        caseId: copy.caseId,
        operation: 'create',
      });
      return clone(copy);
    },
    async update(
      id: string,
      updater: (current: MatchRecord) => MatchRecord,
      options?: VersionCheckOptions
    ): Promise<MatchRecord | null> {
      const state = getState();
      const existing = state.matchesMap.get(id);
      if (!existing) {
        return null;
      }
      const currentVersion = existing.version ?? 1;
      assertExpectedVersion('Match', id, currentVersion, options, requireExpectedVersion);
      const parentCase = state.casesMap.get(existing.caseId);
      const next = clone(updater(clone(existing)));
      assertMatchImmutablesUnchanged(existing, next);
      validateMatchRecord(next, parentCase);
      next.version = currentVersion + 1;
      state.matchesMap.set(existing.id, next);
      stagedMutations.push({
        targetType: 'match',
        targetId: existing.id,
        caseId: existing.caseId,
        operation: 'update',
      });
      return clone(next);
    },
  });

  const participants: PrivilegedParticipantRepository = Object.freeze({
    async getById(id: string): Promise<CaseParticipantRecord | null> {
      const existing = getState().participantsMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<CaseParticipantRecord[]> {
      return listParticipantsForCase(getState(), caseId).map((record) => clone(record));
    },
    async getByCaseAndSubject(
      caseId: string,
      subjectId: string
    ): Promise<CaseParticipantRecord | null> {
      for (const record of getState().participantsMap.values()) {
        if (record.caseId === caseId && record.subjectId === subjectId) {
          return clone(record);
        }
      }
      return null;
    },
    async save(record: CaseParticipantRecord): Promise<CaseParticipantRecord> {
      const state = getState();
      const parentCase =
        record && typeof record === 'object' ? state.casesMap.get(record.caseId) : undefined;
      if (record && typeof record === 'object' && state.participantsMap.has(record.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Participant record with id "${record.id}" already exists.`
        );
      }
      const existingForCase =
        record && typeof record === 'object' ? listParticipantsForCase(state, record.caseId) : [];
      validateParticipantRecord(record, parentCase, existingForCase);
      const copy = clone(record);
      copy.version = copy.version ?? 1;
      state.participantsMap.set(copy.id, copy);
      stagedMutations.push({
        targetType: 'participant',
        targetId: copy.id,
        caseId: copy.caseId,
        operation: 'create',
      });
      return clone(copy);
    },
    async update(
      id: string,
      updater: (current: CaseParticipantRecord) => CaseParticipantRecord,
      options?: VersionCheckOptions
    ): Promise<CaseParticipantRecord | null> {
      const state = getState();
      const existing = state.participantsMap.get(id);
      if (!existing) {
        return null;
      }
      const currentVersion = existing.version ?? 1;
      assertExpectedVersion('Participant', id, currentVersion, options, requireExpectedVersion);
      const parentCase = state.casesMap.get(existing.caseId);
      const next = clone(updater(clone(existing)));
      assertParticipantImmutablesUnchanged(existing, next);
      validateParticipantRecord(next, parentCase, listParticipantsForCase(state, existing.caseId));
      next.version = currentVersion + 1;
      state.participantsMap.set(existing.id, next);
      stagedMutations.push({
        targetType: 'participant',
        targetId: existing.id,
        caseId: existing.caseId,
        operation: 'update',
      });
      return clone(next);
    },
  });

  const consents: PrivilegedConsentRepository = Object.freeze({
    async getById(id: string): Promise<ConsentRecord | null> {
      const existing = getState().consentsMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<ConsentRecord[]> {
      const results: ConsentRecord[] = [];
      for (const record of getState().consentsMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async listByCaseAndSubject(caseId: string, subjectId: string): Promise<ConsentRecord[]> {
      const results: ConsentRecord[] = [];
      for (const record of getState().consentsMap.values()) {
        if (record.caseId === caseId && record.subjectId === subjectId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async append(record: ConsentRecord): Promise<ConsentRecord> {
      const state = getState();
      const parentCase =
        record && typeof record === 'object' ? state.casesMap.get(record.caseId) : undefined;
      if (record && typeof record === 'object' && state.consentsMap.has(record.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Consent record with id "${record.id}" already exists.`
        );
      }
      const caseParticipants =
        record && typeof record === 'object' ? listParticipantsForCase(state, record.caseId) : [];
      validateConsentRecord(
        record,
        parentCase,
        Array.from(state.consentsMap.values()),
        caseParticipants
      );
      const copy = deepFreeze(clone(record));
      state.consentsMap.set(copy.id, copy);
      stagedMutations.push({
        targetType: 'consent',
        targetId: copy.id,
        caseId: copy.caseId,
        operation: 'create',
      });
      return clone(copy);
    },
  });

  const safeguarding: PrivilegedSafeguardingRepository = Object.freeze({
    async getById(id: string): Promise<SafeguardingAssessmentRecord | null> {
      const existing = getState().safeguardingMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<SafeguardingAssessmentRecord[]> {
      const results: SafeguardingAssessmentRecord[] = [];
      for (const record of getState().safeguardingMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async listByCaseAndSubject(
      caseId: string,
      subjectId: string
    ): Promise<SafeguardingAssessmentRecord[]> {
      const results: SafeguardingAssessmentRecord[] = [];
      for (const record of getState().safeguardingMap.values()) {
        if (record.caseId === caseId && record.subjectId === subjectId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async append(record: SafeguardingAssessmentRecord): Promise<SafeguardingAssessmentRecord> {
      const state = getState();
      const parentCase =
        record && typeof record === 'object' ? state.casesMap.get(record.caseId) : undefined;
      if (record && typeof record === 'object' && state.safeguardingMap.has(record.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Safeguarding assessment with id "${record.id}" already exists.`
        );
      }
      const caseParticipants =
        record && typeof record === 'object' ? listParticipantsForCase(state, record.caseId) : [];
      validateSafeguardingRecord(
        record,
        parentCase,
        Array.from(state.safeguardingMap.values()),
        caseParticipants
      );
      const copy = deepFreeze(clone(record));
      state.safeguardingMap.set(copy.id, copy);
      stagedMutations.push({
        targetType: 'safeguarding',
        targetId: copy.id,
        caseId: copy.caseId,
        operation: 'create',
      });
      return clone(copy);
    },
  });

  const evidence: PrivilegedEvidenceRepository = Object.freeze({
    async getById(id: string): Promise<EvidenceRecord | null> {
      const existing = getState().evidenceMap.get(id);
      return existing ? clone(existing) : null;
    },
    async listByCaseId(caseId: string): Promise<EvidenceRecord[]> {
      const results: EvidenceRecord[] = [];
      for (const record of getState().evidenceMap.values()) {
        if (record.caseId === caseId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async listByMatchId(matchId: string): Promise<EvidenceRecord[]> {
      const results: EvidenceRecord[] = [];
      for (const record of getState().evidenceMap.values()) {
        if (record.matchId === matchId) {
          results.push(clone(record));
        }
      }
      return results;
    },
    async append(record: EvidenceRecord): Promise<EvidenceRecord> {
      const state = getState();
      const parentCase =
        record && typeof record === 'object' ? state.casesMap.get(record.caseId) : undefined;
      const matchRecord =
        record && typeof record === 'object' && record.matchId
          ? state.matchesMap.get(record.matchId)
          : undefined;
      if (record && typeof record === 'object' && state.evidenceMap.has(record.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Evidence record with id "${record.id}" already exists.`
        );
      }
      const caseParticipants =
        record && typeof record === 'object' ? listParticipantsForCase(state, record.caseId) : [];
      validateEvidenceRecord(record, parentCase, matchRecord, caseParticipants);
      const copy = clone(record);
      state.evidenceMap.set(copy.id, copy);
      stagedMutations.push({
        targetType: 'evidence',
        targetId: copy.id,
        caseId: copy.caseId,
        operation: 'create',
      });
      return clone(copy);
    },
    async updateVerificationStatus(
      id: string,
      input: {
        verificationStatus: EvidenceVerificationStatus;
        verifiedByActorId?: string;
        verifiedAt?: string;
        reviewedByActorId?: string;
        reviewedAt?: string;
        reviewReasonCode?: string;
      },
      options?: VersionCheckOptions
    ): Promise<EvidenceRecord | null> {
      const state = getState();
      const existing = state.evidenceMap.get(id);
      if (!existing) {
        return null;
      }
      assertExpectedVersion('Evidence', id, existing.version, options, requireExpectedVersion);
      validateEvidenceStatusTransition(existing, input);

      const base = clone(existing);
      let next: EvidenceRecord;
      if (input.verificationStatus === 'verified') {
        delete base.reviewedByActorId;
        delete base.reviewedAt;
        delete base.reviewReasonCode;
        next = {
          ...base,
          verificationStatus: 'verified',
          verifiedByActorId: input.verifiedByActorId,
          verifiedAt: input.verifiedAt,
          version: existing.version + 1,
        };
      } else if (input.verificationStatus === 'rejected') {
        delete base.verifiedByActorId;
        delete base.verifiedAt;
        next = {
          ...base,
          verificationStatus: 'rejected',
          reviewedByActorId: input.reviewedByActorId,
          reviewedAt: input.reviewedAt,
          ...(input.reviewReasonCode !== undefined ? { reviewReasonCode: input.reviewReasonCode } : {}),
          version: existing.version + 1,
        };
      } else {
        // Revoked: preserve historical verifiedByActorId/verifiedAt and record who revoked it.
        next = {
          ...base,
          verificationStatus: 'revoked',
          reviewedByActorId: input.reviewedByActorId,
          reviewedAt: input.reviewedAt,
          ...(input.reviewReasonCode !== undefined ? { reviewReasonCode: input.reviewReasonCode } : {}),
          version: existing.version + 1,
        };
      }

      const parentCase = state.casesMap.get(existing.caseId);
      const matchRecord = existing.matchId ? state.matchesMap.get(existing.matchId) : undefined;
      validateEvidenceRecord(next, parentCase, matchRecord, listParticipantsForCase(state, existing.caseId));
      state.evidenceMap.set(existing.id, next);
      stagedMutations.push({
        targetType: 'evidence',
        targetId: existing.id,
        caseId: existing.caseId,
        operation: 'status_update',
      });
      return clone(next);
    },
  });

  const audit: PrivilegedAuditRepository = Object.freeze({
    async listByTarget(
      targetType: AuditEventRecord['targetType'],
      targetId: string
    ): Promise<AuditEventRecord[]> {
      return getState()
        .auditEvents.filter((event) => event.targetType === targetType && event.targetId === targetId)
        .map((event) => clone(event));
    },
    async listByCaseId(caseId: string): Promise<AuditEventRecord[]> {
      return getState()
        .auditEvents.filter(
          (event) => event.caseId === caseId || (event.targetType === 'case' && event.targetId === caseId)
        )
        .map((event) => clone(event));
    },
    async listAll(): Promise<AuditEventRecord[]> {
      return getState().auditEvents.map((event) => clone(event));
    },
    async getCheckpoint(): Promise<AuditCheckpoint> {
      return computeAuditCheckpoint(getState().auditEvents);
    },
    async verifyChain(checkpoint?: AuditCheckpoint): Promise<AuditChainVerificationResult> {
      return verifyAuditChain(getState().auditEvents, checkpoint);
    },
    async append(event: AuditEventRecord): Promise<AuditEventRecord> {
      const state = getState();
      validateAuditEvent(event);
      if (state.auditIds.has(event.id)) {
        throw new StorageIntegrityError(
          'DUPLICATE_ID',
          `Audit event with id "${event.id}" already exists.`
        );
      }
      const previousHash =
        state.auditEvents.length > 0
          ? state.auditEvents[state.auditEvents.length - 1].eventHash ?? GENESIS_AUDIT_HASH
          : GENESIS_AUDIT_HASH;
      const sequence = state.auditEvents.length + 1;

      const copy: AuditEventRecord = clone(event);
      copy.sequence = sequence;
      copy.previousHash = previousHash;
      copy.eventHash = computeAuditEventHash(copy);

      const frozen = deepFreeze(copy);
      state.auditEvents.push(frozen);
      state.auditIds.add(frozen.id);
      stagedAuditEvents.push(clone(frozen));
      return clone(frozen);
    },
  });

  const handle: TransactionStorageContext = Object.freeze({
    driver: 'memory' as const,
    cases,
    matches,
    participants,
    consents,
    safeguarding,
    evidence,
    audit,
    async withTransaction<T>(fn: (tx: TransactionStorageContext) => Promise<T>): Promise<T> {
      assertUsable();
      const child = createScopedTransaction(
        cloneState(workingState),
        stagedMutations,
        stagedAuditEvents,
        () => active && isParentActive(),
        requireExpectedVersion
      );
      activeChildCount += 1;
      try {
        const result = await fn(child.handle);
        // Savepoint merge: becomes visible to parent staged state, NOT yet to external readers.
        workingState = child.getWorkingState();
        stagedMutations = child.getStagedMutations();
        stagedAuditEvents = child.getStagedAuditEvents();
        return result;
      } finally {
        child.expire();
        activeChildCount -= 1;
      }
    },
  });

  return {
    handle,
    expire: () => {
      active = false;
    },
    getWorkingState: () => workingState,
    getStagedMutations: () => stagedMutations,
    getStagedAuditEvents: () => stagedAuditEvents,
  };
}

function createInternalStorage(fixtureAllowed: boolean): {
  readOnly: ReadOnlyStorageAdapter;
  controller: InternalStoreController;
} {
  let committedState: StorageState = createEmptyState();
  let txQueue: Promise<unknown> = Promise.resolve();

  // External readers ALWAYS read strictly from committedState without blocking on txQueue.
  // Because transactions stage all mutations in a cloned workingState and publish atomically
  // via a single pointer swap, external readers can never observe uncommitted changes.
  const readOnly: ReadOnlyStorageAdapter = Object.freeze({
    driver: 'memory' as const,
    cases: createReadOnlyCases(() => committedState),
    matches: createReadOnlyMatches(() => committedState),
    participants: createReadOnlyParticipants(() => committedState),
    consents: createReadOnlyConsents(() => committedState),
    safeguarding: createReadOnlySafeguarding(() => committedState),
    evidence: createReadOnlyEvidence(() => committedState),
    audit: createReadOnlyAudit(() => committedState),
  });

  const controller: InternalStoreController = {
    fixtureAllowed,
    async runTransaction<T>(
      fn: (tx: TransactionStorageContext) => Promise<T>,
      options: { requireAuditForMutations: boolean; requireExpectedVersion: boolean }
    ): Promise<T> {
      const execute = async (): Promise<T> => {
        const scoped = createScopedTransaction(
          cloneState(committedState),
          [],
          [],
          () => true,
          options.requireExpectedVersion
        );
        try {
          const result = await fn(scoped.handle);
          if (options.requireAuditForMutations) {
            const mutations = scoped.getStagedMutations();
            const auditEvents = scoped.getStagedAuditEvents();
            for (const mutation of mutations) {
              const matched = auditEvents.some((event) =>
                isAuditEventBoundToMutation(event, mutation)
              );
              if (!matched) {
                throw new StorageIntegrityError(
                  'REPOSITORY_ACCESS_DENIED',
                  `Sensitive workflow mutation rejected (${mutation.targetType}:${mutation.targetId}, operation=${mutation.operation}): a matching allowed audit event bound to this action and affected record must be appended in the same transaction.`
                );
              }
            }
          }
          // Atomic publication: single reference swap visible to subsequent readers and writers.
          committedState = scoped.getWorkingState();
          return result;
        } finally {
          scoped.expire();
        }
      };

      const next = txQueue.then(execute, execute);
      txQueue = next.then(
        () => undefined,
        () => undefined
      );
      return next;
    },
  };

  internalControllers.set(readOnly, controller);
  return { readOnly, controller };
}

function getController(storage: ReadOnlyStorageAdapter): InternalStoreController {
  const controller = internalControllers.get(storage);
  if (!controller) {
    throw new StorageIntegrityError(
      'REPOSITORY_ACCESS_DENIED',
      'Storage adapter is not registered with an authorized internal transaction controller.'
    );
  }
  return controller;
}

/**
 * Creates a production-safe in-memory store returning ONLY a frozen ReadOnlyStorageAdapter.
 * Direct mutations and test-fixture overrides are disabled on instances created here.
 */
export function createInMemoryStorage(): ReadOnlyStorageAdapter {
  return createInternalStorage(false).readOnly;
}

/**
 * Executes a controlled internal workflow transaction.
 * Enforces mandatory audit logging: any sensitive mutation without at least one audit event
 * in the same transaction throws REPOSITORY_ACCESS_DENIED and rolls back atomically.
 *
 * Intended for internal service modules (server/services/workflowService.ts) only.
 */
export async function executeWorkflowTransaction<T>(
  storage: ReadOnlyStorageAdapter,
  fn: (tx: TransactionStorageContext) => Promise<T>
): Promise<T> {
  const controller = getController(storage);
  return controller.runTransaction(fn, {
    requireAuditForMutations: true,
    requireExpectedVersion: true,
  });
}

/**
 * Narrowly scoped test-only fixture harness.
 * Disabled when NODE_ENV === 'production' so it cannot act as a general-purpose production bypass.
 * Still exposes ONLY a frozen ReadOnlyStorageAdapter on `.storage`.
 */
export function createInMemoryTestFixtureHarness(): InternalTestFixtureHarness {
  if (process.env.NODE_ENV === 'production') {
    throw new StorageIntegrityError(
      'REPOSITORY_ACCESS_DENIED',
      'Internal test fixture harness is disabled in production mode.'
    );
  }
  const { readOnly, controller } = createInternalStorage(true);

  return Object.freeze({
    storage: readOnly,
    async seed(fn: (tx: TransactionStorageContext) => Promise<void>): Promise<void> {
      if (process.env.NODE_ENV === 'production' || !controller.fixtureAllowed) {
        throw new StorageIntegrityError(
          'REPOSITORY_ACCESS_DENIED',
          'Fixture seeding is not permitted on this storage instance or environment.'
        );
      }
      await controller.runTransaction(fn, {
        requireAuditForMutations: false,
        requireExpectedVersion: false,
      });
    },
    async withFixtureTransaction<T>(fn: (tx: TransactionStorageContext) => Promise<T>): Promise<T> {
      if (process.env.NODE_ENV === 'production' || !controller.fixtureAllowed) {
        throw new StorageIntegrityError(
          'REPOSITORY_ACCESS_DENIED',
          'Fixture transactions are not permitted on this storage instance or environment.'
        );
      }
      return controller.runTransaction(fn, {
        requireAuditForMutations: false,
        requireExpectedVersion: false,
      });
    },
  });
}

/**
 * Populates ONLY the fixed fictional demonstration records atomically in memory.
 * Accepts no caller-supplied records and rejects duplicate re-seeding.
 * Legacy seed records intentionally do NOT include fabricated modern ConsentRecord or
 * SafeguardingAssessmentRecord entries (FL-002G.1 / FL-002H).
 */
export async function seedSyntheticDemoData(storage: ReadOnlyStorageAdapter): Promise<void> {
  const controller = getController(storage);
  await controller.runTransaction(
    async (tx) => {
      await tx.cases.save({
        id: 'TR-DEMO-4029',
        label: 'Person A (Demo)',
        age: 34,
        gender: 'Prefer not to say',
        regionPlaceholder: 'Sector Alpha (Fictional)',
        lastKnownLocationPlaceholder: 'Transit Point A (Fictional)',
        currentLocationPlaceholder: 'Shelter Zone B (Fictional)',
        dateMissing: '2026-01-12',
        reasonPlaceholder: 'Displacement (Fictional Demo Scenario)',
        notesPlaceholder: 'Synthetic internal note for architecture validation only.',
        status: 'Active',
        registeredAt: '2026-01-15T10:00:00.000Z',
        inquirerLabel: 'Family A (Demo)',
        inquirerRelationPlaceholder: 'Relative (Placeholder)',
        inquirerContactPlaceholder: 'CONTACT-PLACEHOLDER-A',
        supportingDocumentLabel: 'Sample Document Reference A (Fictional)',
        governance: {
          consentStatus: 'granted',
          protectionHold: 'none',
          riskAssessment: 'low',
          isMinor: false,
          safeContactVerified: false,
          independentReviewerApproved: 'pending',
        },
        assignedReviewerIds: ['demo-caseworker-01'],
        isDemoData: true,
      });

      await tx.cases.addUpdate({
        id: 'upd-demo-001',
        caseId: 'TR-DEMO-4029',
        createdAt: '2026-01-15T10:05:00.000Z',
        authorId: 'demo-system',
        authorLabel: 'System (Demo)',
        visibility: 'family_safe',
        message: 'Demo inquiry logged with fictional placeholder record.',
        statusChangedTo: 'Active',
      });

      await tx.cases.addUpdate({
        id: 'upd-demo-002',
        caseId: 'TR-DEMO-4029',
        createdAt: '2026-01-15T11:00:00.000Z',
        authorId: 'demo-caseworker-01',
        authorLabel: 'Caseworker Demo 01',
        visibility: 'internal',
        message: 'Internal fictional note: awaiting independent second reviewer check.',
      });

      await tx.cases.save({
        id: 'TR-DEMO-4030',
        label: 'Person B (Demo)',
        age: 11,
        gender: 'Prefer not to say',
        regionPlaceholder: 'Sector Beta (Fictional)',
        lastKnownLocationPlaceholder: 'Station North (Fictional)',
        dateMissing: '2026-02-03',
        reasonPlaceholder: 'Separation during transit (Fictional Demo Scenario)',
        notesPlaceholder: 'Synthetic minor protection hold scenario.',
        status: 'New',
        registeredAt: '2026-02-04T09:00:00.000Z',
        inquirerLabel: 'Family B (Demo)',
        inquirerRelationPlaceholder: 'Guardian (Placeholder)',
        inquirerContactPlaceholder: 'CONTACT-PLACEHOLDER-B',
        governance: {
          consentStatus: 'pending',
          protectionHold: 'under_review',
          riskAssessment: 'not_assessed',
          isMinor: true,
          bestInterestCleared: 'unknown',
          safeContactVerified: 'unknown',
          independentReviewerApproved: 'pending',
        },
        assignedReviewerIds: ['demo-caseworker-02'],
        isDemoData: true,
      });

      await tx.matches.save({
        id: 'MAT-DEMO-001',
        caseId: 'TR-DEMO-4029',
        candidateLabel: 'Candidate Record X (Fictional)',
        candidateNotesPlaceholder: 'Pending human verification in fictional demo data.',
        status: 'Pending Verification',
        proposedByUserId: 'demo-volunteer-01',
        proposedAt: '2026-01-16T08:30:00.000Z',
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
          safeContactVerified: false,
          independentReviewerApproved: 'pending',
        },
        isDemoData: true,
      });
    },
    { requireAuditForMutations: false, requireExpectedVersion: false }
  );
}
