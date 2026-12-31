/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Typed integrity errors thrown by FL-002H storage adapters and validators.
 * Designed to map cleanly to PostgreSQL constraint/transaction errors in future phases.
 */

export type StorageErrorCode =
  | 'DUPLICATE_ID'
  | 'INVALID_RECORD'
  | 'PARENT_NOT_FOUND'
  | 'CROSS_CASE_REFERENCE'
  | 'CROSS_SUBJECT_REFERENCE'
  | 'CROSS_MATCH_REFERENCE'
  | 'IMMUTABLE_FIELD_MUTATION'
  | 'STALE_VERSION'
  | 'INVALID_SUPERSESSION_CHAIN'
  | 'EVIDENCE_NOT_FOUND'
  | 'EVIDENCE_UNVERIFIED'
  | 'EVIDENCE_MISMATCH'
  | 'INVALID_EVIDENCE_TRANSITION'
  | 'AUDIT_TAMPER_ATTEMPT'
  | 'AUDIT_CONFIDENTIALITY_VIOLATION'
  | 'REPOSITORY_ACCESS_DENIED'
  | 'TRANSACTION_EXPIRED'
  | 'TRANSACTION_FAILED';

export class StorageIntegrityError extends Error {
  readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string) {
    super(message);
    this.name = 'StorageIntegrityError';
    this.code = code;
  }
}
