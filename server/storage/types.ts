/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Separated read-only and privileged internal repository interfaces for FL-002J.1.
 *
 * Security & Encapsulation Design:
 * - Application-facing surfaces (such as server/app.ts) receive ReadOnlyStorageAdapter only,
 *   which exposes zero mutation or transaction methods at both compile time and runtime.
 * - Privileged mutation repositories are exposed strictly inside controlled internal
 *   transaction contexts (TransactionStorageContext).
 * - Note: Module-level encapsulation protects against accidental direct writes by ordinary
 *   application callers, NOT against arbitrary untrusted code executing inside the same
 *   Node.js process. Real process/DB isolation and authentication remain future phases.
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

export interface VersionCheckOptions {
  expectedVersion?: number;
}

/* -------------------------------------------------------------------------- */
/*  Read-Only Repository Interfaces (Safe for Ordinary Application Callers)   */
/* -------------------------------------------------------------------------- */

export interface ReadOnlyCaseRepository {
  getById(id: string): Promise<CaseRecord | null>;
  listAll(): Promise<CaseRecord[]>;
  listUpdatesByCaseId(caseId: string): Promise<CaseUpdateRecord[]>;
}

export interface ReadOnlyMatchRepository {
  getById(id: string): Promise<MatchRecord | null>;
  listByCaseId(caseId: string): Promise<MatchRecord[]>;
}

export interface ReadOnlyConsentRepository {
  getById(id: string): Promise<ConsentRecord | null>;
  listByCaseId(caseId: string): Promise<ConsentRecord[]>;
  listByCaseAndSubject(caseId: string, subjectId: string): Promise<ConsentRecord[]>;
}

export interface ReadOnlySafeguardingRepository {
  getById(id: string): Promise<SafeguardingAssessmentRecord | null>;
  listByCaseId(caseId: string): Promise<SafeguardingAssessmentRecord[]>;
  listByCaseAndSubject(caseId: string, subjectId: string): Promise<SafeguardingAssessmentRecord[]>;
}

export interface ReadOnlyEvidenceRepository {
  getById(id: string): Promise<EvidenceRecord | null>;
  listByCaseId(caseId: string): Promise<EvidenceRecord[]>;
  listByMatchId(matchId: string): Promise<EvidenceRecord[]>;
}

export interface ReadOnlyAuditRepository {
  listByTarget(
    targetType: AuditEventRecord['targetType'],
    targetId: string
  ): Promise<AuditEventRecord[]>;
  listByCaseId(caseId: string): Promise<AuditEventRecord[]>;
  listAll(): Promise<AuditEventRecord[]>;
  getCheckpoint(): Promise<AuditCheckpoint>;
  verifyChain(checkpoint?: AuditCheckpoint): Promise<AuditChainVerificationResult>;
}

export interface ReadOnlyParticipantRepository {
  getById(id: string): Promise<CaseParticipantRecord | null>;
  listByCaseId(caseId: string): Promise<CaseParticipantRecord[]>;
  getByCaseAndSubject(caseId: string, subjectId: string): Promise<CaseParticipantRecord | null>;
}

/**
 * Public/application-facing read-only storage adapter.
 * Exposes zero write, delete, or transaction methods.
 */
export interface ReadOnlyStorageAdapter {
  readonly driver: 'memory' | 'postgres';
  readonly cases: ReadOnlyCaseRepository;
  readonly matches: ReadOnlyMatchRepository;
  readonly participants: ReadOnlyParticipantRepository;
  readonly consents: ReadOnlyConsentRepository;
  readonly safeguarding: ReadOnlySafeguardingRepository;
  readonly evidence: ReadOnlyEvidenceRepository;
  readonly audit: ReadOnlyAuditRepository;
}

/* -------------------------------------------------------------------------- */
/*  Privileged Mutation Repository Interfaces (Internal Transactions Only)    */
/* -------------------------------------------------------------------------- */

export interface PrivilegedCaseRepository extends ReadOnlyCaseRepository {
  save(record: CaseRecord): Promise<CaseRecord>;
  update(
    id: string,
    updater: (current: CaseRecord) => CaseRecord,
    options?: VersionCheckOptions
  ): Promise<CaseRecord | null>;
  addUpdate(update: CaseUpdateRecord): Promise<CaseUpdateRecord>;
}

export interface PrivilegedMatchRepository extends ReadOnlyMatchRepository {
  save(record: MatchRecord): Promise<MatchRecord>;
  update(
    id: string,
    updater: (current: MatchRecord) => MatchRecord,
    options?: VersionCheckOptions
  ): Promise<MatchRecord | null>;
}

/**
 * Append-only versioned consent history repository (no update/delete).
 */
export interface PrivilegedConsentRepository extends ReadOnlyConsentRepository {
  append(record: ConsentRecord): Promise<ConsentRecord>;
}

/**
 * Append-only versioned safeguarding assessment repository (no update/delete).
 */
export interface PrivilegedSafeguardingRepository extends ReadOnlySafeguardingRepository {
  append(record: SafeguardingAssessmentRecord): Promise<SafeguardingAssessmentRecord>;
}

/**
 * Fictional evidence record repository (append + verification status transition only; no delete).
 */
export interface PrivilegedEvidenceRepository extends ReadOnlyEvidenceRepository {
  append(record: EvidenceRecord): Promise<EvidenceRecord>;
  updateVerificationStatus(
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
  ): Promise<EvidenceRecord | null>;
}

/**
 * Append-only audit repository with optional SHA-256 hash-chain verification.
 * Note: Provides limited tamper detection in memory, NOT tamper-proof persistent storage.
 */
export interface PrivilegedAuditRepository extends ReadOnlyAuditRepository {
  append(event: AuditEventRecord): Promise<AuditEventRecord>;
}

export interface PrivilegedParticipantRepository extends ReadOnlyParticipantRepository {
  save(record: CaseParticipantRecord): Promise<CaseParticipantRecord>;
  update(
    id: string,
    updater: (current: CaseParticipantRecord) => CaseParticipantRecord,
    options?: VersionCheckOptions
  ): Promise<CaseParticipantRecord | null>;
}

/**
 * Scoped transaction handle passed exclusively to internal workflow/fixture callbacks.
 * Operates strictly on transaction-local staged state and expires immediately upon
 * commit or rollback.
 */
export interface TransactionStorageContext {
  readonly driver: 'memory' | 'postgres';
  readonly cases: PrivilegedCaseRepository;
  readonly matches: PrivilegedMatchRepository;
  readonly participants: PrivilegedParticipantRepository;
  readonly consents: PrivilegedConsentRepository;
  readonly safeguarding: PrivilegedSafeguardingRepository;
  readonly evidence: PrivilegedEvidenceRepository;
  readonly audit: PrivilegedAuditRepository;
  withTransaction<T>(fn: (tx: TransactionStorageContext) => Promise<T>): Promise<T>;
}

/**
 * Narrowly scoped test-only fixture harness (blocked when NODE_ENV === 'production').
 * Never returned by createInMemoryStorage() and never passed to server/app.ts.
 */
export interface InternalTestFixtureHarness {
  readonly storage: ReadOnlyStorageAdapter;
  seed(fn: (tx: TransactionStorageContext) => Promise<void>): Promise<void>;
  withFixtureTransaction<T>(fn: (tx: TransactionStorageContext) => Promise<T>): Promise<T>;
}
