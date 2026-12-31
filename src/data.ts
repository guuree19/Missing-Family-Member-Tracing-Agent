/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { TracingCase, SuggestedMatch } from './types';

export const COUNTRIES_OF_ORIGIN = [
  'Origin Region Alpha',
  'Origin Region Beta',
  'Origin Region Gamma',
  'Origin Region Delta',
  'Origin Region Epsilon',
  'Origin Region Zeta',
  'Origin Region Eta',
  'Origin Region Theta',
  'Origin Region Iota'
];

export const GENERAL_REGIONS = [
  'Demo Station Alpha (Fictional)',
  'Demo Station Beta (Fictional)',
  'Demo Station Gamma (Fictional)',
  'Demo Station Delta (Fictional)',
  'Demo Station Epsilon (Fictional)'
];

export const INITIAL_TRACING_CASES: TracingCase[] = [
  {
    id: 'TR-4029',
    name: 'Person A',
    age: 9,
    gender: 'Female',
    countryOfOrigin: 'Origin Region Alpha',
    lastKnownLocation: 'Displacement Sector Alpha border gate crossing zone',
    currentLocation: '',
    dateMissing: '2024-03-12',
    reasonForSeparation: 'Separated during sudden displacement movement during a regional crisis event.',
    notes: 'Speaks regional language. Has a distinct birthmark under her left eye. Identification aid: was holding a generic gray toy pouch.',
    status: 'Active',
    registeredAt: '2024-03-18',
    reporterName: 'Family A',
    reporterRelation: 'Parent',
    reporterContact: 'Demo Contact Placeholder A (Fictional — not a real address or phone)',
    demoLookupPin: '4029',
    updates: [
      {
        id: 'up-1',
        createdAt: '2024-03-18 10:15',
        author: 'Demo Reviewer Alpha',
        message: 'Initial fictional demo inquiry established for prototype workflow walkthrough.'
      },
      {
        id: 'up-2',
        createdAt: '2024-05-12 14:30',
        author: 'Liaison Coordinator',
        message: 'Cross-checked registered logs at adjacent coordination sectors. No verified matches.'
      },
      {
        id: 'up-3',
        createdAt: '2024-11-04 09:00',
        author: 'Family A (Inquirer)',
        message: 'Reconfirmed that emergency tracing profile details remain active and unchanged.'
      }
    ]
  },
  {
    id: 'TR-7821',
    name: 'Person B',
    age: 16,
    gender: 'Male',
    countryOfOrigin: 'Origin Region Gamma',
    lastKnownLocation: 'Transit station checkpoint gate B',
    currentLocation: 'Emergency Refugee Station Delta',
    dateMissing: '2025-01-20',
    reasonForSeparation: 'Separated from sibling during unexpected congestion at the main transit queue.',
    notes: 'Speaks multiple localized languages. Identification aid: wears standard prescription glasses.',
    status: 'Located',
    registeredAt: '2025-01-25',
    reporterName: 'Family B',
    reporterRelation: 'Relative',
    reporterContact: 'Demo Contact Placeholder B (Fictional — not a real address or phone)',
    demoLookupPin: '7821',
    updates: [
      {
        id: 'up-4',
        createdAt: '2025-01-25 09:00',
        author: 'Demo Reviewer Alpha',
        message: 'Fictional demo case opened and logged in the prototype demonstration queue.'
      },
      {
        id: 'up-5',
        createdAt: '2025-02-14 11:45',
        author: 'Demo Coordinator Delta',
        message: 'Simulated note: a fictional matching entry was recorded at Demo Station Delta.',
        statusChangedTo: 'Located'
      },
      {
        id: 'up-6',
        createdAt: '2025-02-16 16:20',
        author: 'Demo Reviewer Alpha',
        message: 'Simulated review step completed in demonstration dataset.'
      }
    ]
  },
  {
    id: 'TR-1029',
    name: 'Person C',
    age: 28,
    gender: 'Male',
    countryOfOrigin: 'Origin Region Beta',
    lastKnownLocation: 'Departures terminal, transit gate node C',
    currentLocation: 'Neutral Shelter Sector Alpha',
    dateMissing: '2023-11-04',
    reasonForSeparation: 'Armed escalations in localized sector forced immediate fleeing. Sibling moved southwest while Person C moved south.',
    notes: 'Speaks multiple regional languages. Identification aid: has a deep horizontal scar near right temple.',
    status: 'Reunited',
    registeredAt: '2023-11-12',
    reporterName: 'Family B',
    reporterRelation: 'Spouse',
    reporterContact: 'Demo Contact Placeholder C (Fictional — not a real address or phone)',
    demoLookupPin: '1029',
    updates: [
      {
        id: 'up-7',
        createdAt: '2023-11-12 11:00',
        author: 'Caseworker Operator',
        message: 'Case intake created by inquirer Family B in local liaison office.'
      },
      {
        id: 'up-8',
        createdAt: '2024-02-28 15:30',
        author: 'Liaison Field Operator',
        message: 'Identified prospective candidate matching details active under local integration support program.'
      },
      {
        id: 'up-9',
        createdAt: '2024-04-05 10:15',
        author: 'Liaison Coordinator',
        message: 'Coordinated phone call between local tracing liaison and the inquirer. Multi-party check confirmed identity.'
      },
      {
        id: 'up-10',
        createdAt: '2024-05-02 11:00',
        author: 'Supervising Officer',
        message: 'Family reunification successfully completed under full mutual consent and physical verification.',
        statusChangedTo: 'Reunited'
      }
    ]
  },
  {
    id: 'TR-2090',
    name: 'Demo Case 001',
    age: 5,
    gender: 'Female',
    countryOfOrigin: 'Origin Region Delta',
    lastKnownLocation: 'Regional crossing checkpoint area D stream bank',
    currentLocation: '',
    dateMissing: '2024-09-02',
    reasonForSeparation: 'Separated from grandparent during unexpected stream crossing event under extreme weather.',
    notes: 'Extremely shy. Identification aid: carried a small handcrafted yellow toy doll.',
    status: 'New',
    registeredAt: '2026-06-12',
    reporterName: 'Family A',
    reporterRelation: 'Grandparent',
    reporterContact: 'Demo Contact Placeholder D (Fictional — not a real address or phone)',
    demoLookupPin: '2090',
    updates: [
      {
        id: 'up-11',
        createdAt: '2026-06-12 14:00',
        author: 'Liaison Desk Operator',
        message: 'Case record established. Transferred coordinates to decentralized field check teams.'
      }
    ]
  },
  {
    id: 'TR-3392',
    name: 'Demo Case 002',
    age: 34,
    gender: 'Female',
    countryOfOrigin: 'Origin Region Epsilon',
    lastKnownLocation: 'Campsite vicinity staging point during evacuation',
    currentLocation: '',
    dateMissing: '2023-08-11',
    reasonForSeparation: 'Displaced during transport group transfer.',
    notes: 'Fluent in multiple native languages. Requires specialized medical attention for asthmatic condition.',
    status: 'Closed',
    registeredAt: '2023-09-01',
    reporterName: 'Family B',
    reporterRelation: 'Relative',
    reporterContact: 'Demo Contact Placeholder E (Fictional — not a real address or phone)',
    demoLookupPin: '3392',
    updates: [
      {
        id: 'up-12',
        createdAt: '2023-09-01 15:40',
        author: 'Caseworker Operator',
        message: 'Case registry initialized.'
      },
      {
        id: 'up-13',
        createdAt: '2024-08-30 17:00',
        author: 'Caseworker Operator',
        message: 'Case formally closed after lack of active leads and formal relocation of inquirer family.',
        statusChangedTo: 'Closed'
      }
    ]
  }
];

export const INITIAL_SUGGESTED_MATCHES: SuggestedMatch[] = [
  {
    id: 'MT-501',
    caseId: 'TR-4029',
    matchedWithPersonName: 'Candidate A (Fictional Demo Entry)',
    matchedWithDetails: 'Fictional demo record aged approx 8-9 logged at Demo Station Alpha. Matches placeholder regional language and gray pouch note.',
    status: 'Pending Verification',
    createdBy: 'Demo Volunteer Alpha',
    createdAt: '2026-06-14 10:20',
    verificationChecklist: {
      identityDocumentChecked: false,
      biologicalFeaturesMatched: true,
      photoTokensCrossVerified: false,
      verbalConfirmationSuccess: false
    }
  },
  {
    id: 'MT-502',
    caseId: 'TR-2090',
    matchedWithPersonName: 'Candidate D (Fictional Demo Entry)',
    matchedWithDetails: 'Fictional demo entry matching placeholder age of 5 and yellow handcrafted toy note.',
    status: 'Pending Verification',
    createdBy: 'Demo Reviewer Beta',
    createdAt: '2026-06-18 15:45',
    verificationChecklist: {
      identityDocumentChecked: false,
      biologicalFeaturesMatched: true,
      photoTokensCrossVerified: true,
      verbalConfirmationSuccess: false
    }
  }
];

export interface DemoIntakePreset {
  presetId: string;
  label: string;
  name: string;
  age: number;
  gender: 'Male' | 'Female' | 'Other' | 'Prefer not to say';
  countryOfOrigin: string;
  dateMissing: string;
  lastKnownLocation: string;
  reasonForSeparation: string;
  notes: string;
  reporterName: string;
  reporterRelation: string;
  reporterContact: string;
  supportingDocumentName?: string;
}

export const DEMO_INTAKE_PRESETS: DemoIntakePreset[] = [
  {
    presetId: 'preset-demo-003',
    label: 'Demo Case 003 — Person F (Origin Region Zeta)',
    name: 'Person F',
    age: 12,
    gender: 'Male',
    countryOfOrigin: 'Origin Region Zeta',
    dateMissing: '2025-10-14',
    lastKnownLocation: 'Fictional Transit Point Zeta (Demo Only)',
    reasonForSeparation: 'Fictional scenario: separated during a simulated transit delay.',
    notes: 'Fictional trait placeholder: blue backpack tag.',
    reporterName: 'Family C',
    reporterRelation: 'Parent (Demo)',
    reporterContact: 'Demo Contact Placeholder F (Fictional — not real)',
    supportingDocumentName: 'fictional_sample_record_A.pdf (simulated)'
  },
  {
    presetId: 'preset-demo-004',
    label: 'Demo Case 004 — Person G (Origin Region Eta)',
    name: 'Person G',
    age: 67,
    gender: 'Female',
    countryOfOrigin: 'Origin Region Eta',
    dateMissing: '2026-01-08',
    lastKnownLocation: 'Fictional Assembly Station Eta (Demo Only)',
    reasonForSeparation: 'Fictional scenario: lost contact after a simulated weather relocation.',
    notes: 'Fictional trait placeholder: green scarf identifier.',
    reporterName: 'Family D',
    reporterRelation: 'Sibling (Demo)',
    reporterContact: 'Demo Contact Placeholder G (Fictional — not real)',
    supportingDocumentName: 'demo_case_summary_sheet.pdf (simulated)'
  },
  {
    presetId: 'preset-demo-005',
    label: 'Demo Case 005 — Person H (Origin Region Theta)',
    name: 'Person H',
    age: 0,
    gender: 'Prefer not to say',
    countryOfOrigin: 'Origin Region Theta',
    dateMissing: '2026-03-22',
    lastKnownLocation: 'Fictional Station Theta (Demo Only)',
    reasonForSeparation: 'Fictional scenario: placeholder record demonstrating infant intake case format.',
    notes: 'Fictional trait placeholder: yellow cloth blanket note.',
    reporterName: 'Family E',
    reporterRelation: 'Guardian (Demo)',
    reporterContact: 'Demo Contact Placeholder H (Fictional — not real)'
  }
];

export const DEMO_DOCUMENT_PRESETS: string[] = [
  'fictional_sample_record_A.pdf (simulated)',
  'demo_case_summary_sheet.pdf (simulated)',
  'fictional_reference_note.txt (simulated)',
  'demo_placeholder_attachment.png (simulated)'
];

export interface DemoContactPreset {
  id: string;
  label: string;
  sender: string;
  contactLabel: string;
  subject: string;
  message: string;
}

export const DEMO_CONTACT_PRESETS: DemoContactPreset[] = [
  {
    id: 'contact-status',
    label: 'Scenario 1: Status check request (Family A)',
    sender: 'Family A (Demo)',
    contactLabel: 'Demo Contact Label Alpha (Fictional)',
    subject: 'Demo case status refresh request',
    message: 'Simulated message: requesting a demo status review update for fictional record TR-4029.'
  },
  {
    id: 'contact-doc',
    label: 'Scenario 2: Sample document follow-up (Family B)',
    sender: 'Family B (Demo)',
    contactLabel: 'Demo Contact Label Beta (Fictional)',
    subject: 'Demo supporting document follow-up',
    message: 'Simulated message: noting that a fictional placeholder document label is ready for review.'
  },
  {
    id: 'contact-relocation',
    label: 'Scenario 3: Placeholder station change (Family C)',
    sender: 'Family C (Demo)',
    contactLabel: 'Demo Contact Label Gamma (Fictional)',
    subject: 'Demo station placeholder update',
    message: 'Simulated message: updating fictional station label from Demo Station Alpha to Demo Station Beta.'
  }
];

export const DEMO_MATCH_PRESETS: { name: string; details: string }[] = [
  {
    name: 'Candidate E (Fictional Demo Entry)',
    details: 'Fictional match suggestion placeholder recorded at Demo Station Gamma for human checklist review.'
  },
  {
    name: 'Candidate F (Fictional Demo Entry)',
    details: 'Fictional match suggestion placeholder matching age-range and placeholder bag tag notes.'
  },
  {
    name: 'Candidate G (Fictional Demo Entry)',
    details: 'Fictional match suggestion placeholder requiring manual document and interview checklist steps.'
  }
];

export const DEMO_LOG_PRESETS: string[] = [
  'Simulated progress note: fictional station log checked, no verified lead yet.',
  'Simulated progress note: demo inquiry remains open pending manual review.',
  'Simulated progress note: placeholder follow-up scheduled for next review cycle.'
];

export const DEMO_VOLUNTEER_PRESETS: string[] = [
  'Volunteer E (Demo)',
  'Caseworker F (Demo)',
  'Reviewer G (Demo)',
  'Coordinator H (Demo)'
];

