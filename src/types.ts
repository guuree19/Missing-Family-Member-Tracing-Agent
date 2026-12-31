/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type CaseStatus = 'New' | 'Active' | 'Located' | 'Reunited' | 'Closed';

export interface CaseUpdate {
  id: string;
  createdAt: string; // YYYY-MM-DD HH:mm
  author: string; // Fictional demo role label
  message: string;
  statusChangedTo?: CaseStatus;
}

export interface SuggestedMatch {
  id: string;
  caseId: string;
  matchedWithPersonName: string;
  matchedWithDetails: string;
  status: 'Pending Verification' | 'Verified' | 'Rejected';
  createdBy: string;
  createdAt: string;
  verifiedBy?: string;
  verifiedAt?: string;
  verificationChecklist?: {
    identityDocumentChecked: boolean;
    biologicalFeaturesMatched: boolean;
    photoTokensCrossVerified: boolean;
    verbalConfirmationSuccess: boolean;
  };
  verificationNotes?: string;
}

export interface TracingCase {
  id: string; // Fictional demo record ID, e.g. TR-4029
  name: string; // Fictional placeholder label
  age: number; // Fictional age or approximate age
  gender: 'Male' | 'Female' | 'Other' | 'Prefer not to say';
  countryOfOrigin: string; // Fictional origin region label
  lastKnownLocation: string; // Fictional last known location placeholder
  currentLocation?: string; // Fictional current station placeholder (if located/reunited)
  dateMissing: string; // YYYY-MM-DD
  reasonForSeparation: string; // Fictional scenario description
  notes: string; // Fictional placeholder notes
  status: CaseStatus;
  registeredAt: string; // YYYY-MM-DD
  reporterName: string; // Fictional inquirer placeholder
  reporterRelation: string; // Fictional relationship label
  reporterContact: string; // Fictional contact placeholder (never real contact info)
  updates: CaseUpdate[]; // In-memory simulated timeline log
  demoLookupPin?: string; // Fictional in-memory demo lookup PIN (not authentication or encryption)
  supportingDocumentName?: string; // Simulated placeholder label only (no file upload)
  consentGiven?: boolean; // Demo acknowledgment checkbox state (not legally valid consent)
}
