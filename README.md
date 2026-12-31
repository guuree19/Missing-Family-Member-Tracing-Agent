# FL-Agent (FamilyLinksAgent)

**Independent Educational Prototype for Humanitarian Family Tracing Workflows**

- **Live Demonstration:** https://fl-agent-demo.ai.studio/
- **Author:** Abdulaziz Ali
- **Current Milestones:** `FL-002J.8` (Deterministic Safety, Consent & Audit Foundation, `rulesVersion: 2026-12-30.fl002j8.v1`) and `FL-003A`–`FL-003C` (Humanitarian Interface Refinement & Pre-Deployment Hardening)
- **License:** Apache-2.0

> **Important Prototype & Data Safety Notice**
> FL-Agent is an **independent educational prototype** demonstrating conceptual family tracing and human-verification workflows using **predefined fictional demonstration records only**.
> - **Not an operational service:** FL-Agent is **not** affiliated with, endorsed by, or acting on behalf of any real humanitarian organization, government, or emergency agency.
> - **Do NOT submit real personal data:** Never enter, upload, or store real names, phone numbers, email addresses, coordinates, camp or shelter names, identity document numbers, or sensitive personal information.
> - **No production security or AI claims:** Frontend workflows run strictly in browser memory. The Express server currently exposes `GET /api/health` only—there is no operational case-data API, user authentication, persistent database, end-to-end encryption, or AI integration.

---

## Project Purpose & Humanitarian Background

Forced displacement, sudden conflict, and disasters frequently separate family members when people lose documents, devices, or contact routes. Operational family-tracing programs rely on strict **do-no-harm** principles: rushed or unverified disclosure of a person's whereabouts, identity, or match candidate can expose vulnerable individuals—especially minors and protection-sensitive cases—to harm.

FL-Agent was created as an open educational model illustrating how responsible family-tracing software should balance:

1. **Compassionate, low-friction public orientation** so families understand how tracing inquiries work without encountering technical jargon or unsafe data-collection forms.
2. **Mandatory human verification** where match suggestions remain unconfirmed until trained reviewers complete structured checks rather than relying on automated confirmation.
3. **Fail-closed safety gates** enforcing multi-participant consent, minor and specialist safeguarding protections, separation of duties, and strict redaction before any sensitive contact facilitation or disclosure occurs.

---

## Simulated Frontend Workflows vs. Implemented Backend Rules

To keep expectations clear during demonstration and review, FL-Agent separates its interactive frontend walkthrough from its server-side deterministic workflow foundation:

| Layer | Current Runtime Behavior | Scope & Limitations |
| :--- | :--- | :--- |
| **Frontend Portal (`src/`)** | Interactive React walkthrough running **strictly in browser memory** with predefined fictional records (`TR-4029`, `TR-7821`, `TR-1104`) and preset-only inputs. | Changes reset on page reload; not connected to backend case routes; staff view uses an explicit non-authenticated demo preview notice. |
| **HTTP Server Surface (`server.ts`, `server/app.ts`)** | Serves the built SPA/Vite dev middleware and exposes **`GET /api/health` only**. | All other `/api/*` paths return JSON `404`; server-internal files, dotfiles, configs, and tests are blocked by isolation middleware. |
| **Backend Rule, Service & Audit Engine (`server/rules/`, `server/services/`, `server/storage/`)** | Implemented in TypeScript and **verified across 138 automated tests (51 suites)** for transitions, evidence lifecycle, multi-participant consent, safeguarding, DTO projection, and hash-chained audit logging. | Executed by the backend test suite and isolated from public HTTP exposure until future authenticated persistence phases. |

---

## Current Capabilities

### Public Portal (`src/components/PublicPortal.tsx`)

Retains a calm, high-contrast humanitarian interface (`#142B45` navy, `#0F766E` teal, `#E8F1FA` soft blue, `#F8FAFC` off-white, `#475569` slate, `#B91C1C` critical warnings) centered on the hero heading **"Reconnecting Families. Protecting Dignity."** with explicit demo CTAs:

- **Start Tracing Inquiry (Demo):** Guides visitors through a preset-only fictional inquiry builder with free-text personal inputs disabled so no real personal details can be entered.
- **Check Case Status (Demo):** Lets visitors look up sample cases (such as `TR-4029` / `4029`, `TR-7821` / `7821`, `TR-1104` / `1104`) and view redacted status updates without exposing candidate identities, unauthorized locations, or contact details.
- **How Tracing Works:** Plain-language walkthrough of intake, human cross-checking, safeguarding review, and assisted contact.
- **Sample Documents:** Demonstrates attaching predefined sample document labels to fictional cases.
- **Support Channels:** Illustrates non-operational sample contact channels and previewed support requests.
- **Privacy & Limits / About FL-Agent:** Expandable accordion detailing technical boundaries, browser-only state, and independent educational principles.

### Fictional Staff Casework Preview (`src/components/AdminPortal.tsx`)

Opened behind an explicit **Demo Access Notice (No Authentication)** screen (making clear no real login, credentials, or access control exists):

- **Case Ledger:** Search and filter fictional cases by ID, label, location, or region, inspect placeholder intake notes, and append demonstration progress entries.
- **Match Verification:** Enforces an interactive **Mandatory Four-Point Verification Checklist** (identity indicators, separation narrative, safeguarding/protection context, and confirmation authorization) before a match can be marked verified or dismissed.
- **Liaison Directory:** Add or remove fictional coordinator/reviewer role entries in browser memory.
- **Casework Summary:** Summarizes fictional caseload counts by status and region.

---

## Deterministic Rules, Consent, Safeguarding, Human Verification & Audit Integrity

The server-side foundation (`RULES_VERSION = '2026-12-30.fl002j8.v1'`) implements defense-in-depth workflow governance across `server/rules/`, `server/services/`, and `server/storage/`:

### 1. Deterministic Workflow & Transition Rules (`server/rules/caseRules.ts`, `server/rules/constants.ts`)
- **Explicit Transition Matrix (`CASE_TRANSITION_RULES`):** Deny-by-default rules govern `New`, `Active`, `Located`, `Reunited`, and `Closed` transitions. For example, volunteers cannot transition cases to `Located`, `Reunited`, or `Closed`, and reopening a `Closed` case requires an `admin` role. Unknown or malformed roles fail closed.
- **Separation of Duties:** Distinct canonical actor identifiers are enforced across match verification, independent review, and contact-facilitation approval. Ambiguous case-colliding, empty, or malformed actor IDs are rejected.
- **Case Assignment & Concurrency:** Sensitive service operations verify actor assignment (`caseworker`/`admin` scope) and enforce optimistic concurrency (`expectedVersion`) inside atomic transactions (`executeWorkflowTransaction`).

### 2. Evidence Lifecycle & Temporal Integrity
- **Non-Reversible Evidence States (`EVIDENCE_STATUS_TRANSITIONS`):** Evidence moves from `pending` to `verified` or `rejected`, and from `verified` to `revoked`. Both `rejected` and `revoked` are terminal—revoked or rejected evidence can never return directly to `verified`; replacement evidence requires a new record and independent review.
- **Chronological Consistency:** Service methods stamp authoritative server timestamps and reject future-dated milestones or out-of-order sequences across `registeredAt -> proposedAt -> verifiedAt -> authorized -> facilitated -> reunited`.
- **Revocation Enforcement:** Revoking `identity_reference`, `contact_outcome`, or disclosure evidence immediately blocks downstream contact authorization, contact facilitation, `Located`, and `Reunited` transitions while preserving historical audit records.

### 3. Multi-Participant Consent & Safeguarding (`FL-002J.4`, `FL-002J.8`)
- **Authoritative Participant Binding:** Cases register immutable participant records (`missing_person`, `inquirer`, `matched_candidate`, `guardian`, `affected_relative`). Empty-participant and legacy single-subject bypasses are removed—sensitive verification, contact authorization, contact facilitation, disclosure, and `Located`/`Reunited` transitions fail closed when required participants are missing or incomplete.
- **Independent, Purpose-Specific Consent:** Consents (`tracing`, `identity_verification`, `contact_facilitation`, `information_disclosure`) are bound to both case and participant. One participant cannot grant consent on behalf of another; missing, withdrawn, refused, expired, conflicting, or uncertain consent blocks the sensitive action.
- **Preliminary Review & Minor/Safeguarding Precedence:** Safe preliminary tracing review is permitted when tracing conditions are met without granting contact or disclosure authorization. Elevated/high/uncertain risk, active protection holds, missing specialist safeguarding for minors, or incomplete safeguarding assessments override checklist completion and block sensitive actions.

### 4. Confidentiality & Role-Scoped DTO Projection
- `projectCaseDTO`, `projectMatchDTO`, and `toPublicCaseDTO` fail closed when `AuthorizationContext` is missing or malformed.
- Public, family, and volunteer DTOs exclude sensitive evidence metadata, locations, contact details, and reviewer identifiers even when consent exists. Staff fields (`supportingDocumentLabel`, `location`, `inquirerLabel`, `relationship`, `assignedReviewerIds`) are gated by role, assignment, disclosure purpose, multi-participant consent, and safeguarding clearance.

### 5. Allowlisted, Hash-Chained Audit Integrity (`server/services/workflowService.ts`, `server/storage/validation.ts`)
- **Strict Allowlisted Payloads:** Every audit event validates against `ALLOWED_AUDIT_EVENT_KEYS`, `ALLOWED_AUDIT_ACTIONS`, `ALLOWED_AUDIT_RULE_IDS`, `ALLOWED_AUDIT_STATES`, and controlled `ALLOWED_AUDIT_REASON_CODES`. Personal names, contact information, locations, dates of birth, free-text notes, participant labels, and evidence contents are rejected.
- **System-Generated Identifiers & Action Binding:** Audit event IDs use cryptographic UUIDs (`crypto.randomUUID()`), opaque IDs reject free-text/name patterns, and every sensitive mutation records an atomic audit event bound to the action and affected record IDs.
- **Tamper & Truncation Detection:** Audit events form a SHA-256 hash chain anchored at `GENESIS_AUDIT_HASH` (`'0'.repeat(64)`). `verifyAuditChain()` validates sequence order, linkage, and hashes against an explicitly supplied trusted `AuditCheckpoint` (`expectedSequence` + `headHash`) to detect modification, deletion, reordering, truncation, and genesis rewriting. *(Protection against full storage compromise requires persisting the trusted checkpoint independently outside the mutable log.)*

---

## Technology Stack

- **Frontend:** React 19, TypeScript (strict mode), Vite 6, Tailwind CSS v4 (`@tailwindcss/vite`), Lucide React
- **Backend Foundation:** Node.js, Express 4 (`server.ts`, `server/app.ts`)
- **Build & Tooling:** `tsc --noEmit`, `vite build`, `esbuild` (server bundle), Node.js native test runner via `tsx --test`

---

## Folder Architecture

```text
.
├── AGENTS.md                        # Project identity, fictional-data & safety guidelines
├── index.html                       # SPA entry HTML with prototype metadata
├── metadata.json                    # Application manifest and description
├── package.json                     # Scripts and runtime/dev dependencies
├── tsconfig.json                    # Strict TypeScript compiler configuration
├── vite.config.ts                   # Vite build config and dev fs.deny isolation rules
├── .env.example                     # Optional APP_URL configuration example (no secrets)
├── server.ts                        # Express + Vite (dev) / static dist (prod) entry point
├── server/
│   ├── app.ts                       # Express factory (GET /api/health + deny-by-default /api/*)
│   ├── config/
│   │   └── env.ts                   # Strict server env validation (PORT, HOST, memory driver)
│   ├── middleware/
│   │   └── isolation.ts             # Dev/prod path blocking & static asset serving
│   ├── rules/
│   │   ├── caseRules.ts             # Pure deterministic workflow, safeguarding, consent & DTO rules
│   │   └── constants.ts             # RULES_VERSION, transitions, role/purpose & audit allowlists
│   ├── services/
│   │   └── workflowService.ts       # Transactional service orchestrating auth, rules & audit logs
│   └── storage/
│       ├── errors.ts                # Storage, validation, concurrency & audit error types
│       ├── inMemoryStorage.ts       # Encapsulated in-memory repository, transactions & hash chain
│       ├── types.ts                 # Repository, transaction & audit chain interfaces
│       └── validation.ts            # Record, evidence transition, audit allowlist & chain validators
├── src/
│   ├── App.tsx                      # Global banner, geometric emblem header, portal switcher & footer
│   ├── data.ts                      # Predefined fictional demonstration cases, matches & staff entries
│   ├── index.css                    # Design tokens, typography & Tailwind CSS v4 setup
│   ├── main.tsx                     # React root mount
│   ├── react-ambient.d.ts           # Strict local React 19 / JSX ambient type declarations
│   ├── types.ts                     # Frontend prototype TypeScript interfaces
│   ├── components/
│   │   ├── AdminPortal.tsx          # Fictional Staff Casework Preview (4-point verification desk)
│   │   └── PublicPortal.tsx         # Family & Public Portal (status lookup & preset inquiry demo)
│   ├── shared/
│   │   └── types.ts                 # Shared domain, DTO, safeguarding, consent & audit types
│   └── utils/
│       └── id.ts                    # Web Crypto (crypto.getRandomValues) demo ID generators
└── tests/
    ├── auditConfidentialityAndIntegrity.test.ts
    ├── authorizationAndDto.test.ts
    ├── caseRules.test.ts
    ├── cleanupAndHardening.test.ts
    ├── config.test.ts
    ├── consentAndAuditRemediation.test.ts
    ├── consentAndSafeguarding.test.ts
    ├── evidenceAndWorkflowIntegrity.test.ts
    ├── isolation.test.ts
    ├── mandatorySafeguards.test.ts
    ├── multiParticipantConsent.test.ts
    ├── repositoryBoundaryAndIsolation.test.ts
    ├── storageAndHealth.test.ts
    ├── storageEvidenceAudit.test.ts
    ├── temporalAndDtoConfidentiality.test.ts
    └── workflowIntegrity.test.ts
```

---

## Verification Results

GitHub Actions independently verified the synchronized code in [CI run 52897821794](https://github.com/guuree19/Missing-Family-Member-Tracing-Agent/actions/runs/52897821794) for `rulesVersion: 2026-12-30.fl002j8.v1`: all 138 tests passed across 51 suites, lint passed, and the production build passed. The source project also reported 138 passing tests in Google AI Studio. These checks have not been rerun locally in the synchronized target. The separate HTTP observations below are source-reported.

| Check | Command | Result |
| :--- | :--- | :--- |
| **Automated Test Suite** | `npm test` | **138 passing tests across 51 suites** (0 failures, 0 skipped) |
| **Strict TypeScript Check** | `npm run lint` | Passed with 0 errors (`strict`, `noUnusedLocals`, `noUnusedParameters`, `noImplicitReturns`, `noFallthroughCasesInSwitch`) |
| **Production Build** | `npm run build` | Passed (`dist/` SPA bundle with no source maps or server code + `dist-server/server.js`) |
| **HTTP Isolation & Health (source-reported)** | `GET /api/health`, `/api/cases`, `/metadata.json`, `/server.ts`, `/.env` | `GET /api/health` returns `200` (`publicCaseEndpointsEnabled: false`, `aiIntegrationEnabled: false`, `storageDriver: "memory"`); restricted paths and unimplemented API routes return `404` |

---

## Local Setup & Testing Instructions

### Prerequisites
- **Node.js 22+** (for built-in `node:test` and Web Crypto support) and **npm**

### Setup & Run

1. **Install dependencies:**
   ```bash
   npm install
   ```

2. **(Optional) Configure environment variables:**
   Copy `.env.example` if you need a custom `APP_URL` or port:
   ```bash
   cp .env.example .env
   ```
   *(No API keys, database credentials, or external service secrets are required.)*

3. **Start the development server (port 3000):**
   ```bash
   npm run dev
   ```
   Open `http://127.0.0.1:3000/` in your browser. Health check is available at `http://127.0.0.1:3000/api/health`.

4. **Run the full test suite (138 tests / 51 suites):**
   ```bash
   npm test
   ```

5. **Run strict TypeScript checks:**
   ```bash
   npm run lint
   ```

6. **Build and run the production bundle locally:**
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

---

## Current Limitations & Future Development Roadmap

### Current Limitations
- **Educational & Fictional Scope Only:** All UI cases, match candidates, and coordinator names are predefined placeholders stored in browser memory.
- **No Operational Persistence or Public API:** The server foundation deliberately disables public case endpoints (`publicCaseEndpointsEnabled: false`) and stores no case data across server restarts (`storageDriver: "memory"`).
- **No Authentication, Encryption, or AI Integration:** The staff portal is a non-authenticated demonstration preview; no password/SSO authentication, database encryption, or automated matching/AI service is active.
- **In-Process Audit Chain:** Hash-chain verification detects tampering against a known checkpoint, but full storage-compromise resistance requires an externally persisted checkpoint store.

### Future Development Roadmap
1. **Authenticated Caseworker & Partner APIs:** Connect `WorkflowService` to explicit HTTP routes protected by production OIDC/RBAC authentication and session management.
2. **Persistent Encrypted Storage & External Audit Anchor:** Replace the in-memory adapter behind `ReadOnlyStorageAdapter` / `StorageTransaction` with an encrypted relational database and independently anchored audit checkpoints.
3. **Human-Reviewed Cross-Agency Interoperability:** Support controlled, consent-bound status and referral exchanges with strict field-level DTO minimization.
4. **Accessibility & Localization Hardening:** Expand multilingual UI copy and low-bandwidth offline caching while preserving the non-solicitation and human-verification safeguards.

---

## Independent Humanitarian Identity

FL-Agent is an independent educational engineering prototype created by **Abdulaziz Ali**. It carries no protected humanitarian emblems, marks, or institutional endorsements and must not be represented as an active emergency response or tracing hotline.

---

## Project Background

This project was developed as part of the **Kaggle AI Agents Capstone**, under the **Agents for Good** track. Its earlier exploration included Google AI Studio, Gemini, agent design, and deployment workflows; the current prototype does not integrate an AI service.

Historical screenshots were removed from the current release because they depicted outdated security and operational claims. They remain accessible in existing Git history.

The `majorCapabilities` entry in `metadata.json` retains a legacy Google AI Studio Gemini capability marker. The application does not call Gemini or implement an AI integration. Whether removing this marker affects AI Studio publishing has not been verified; the marker must not be treated as evidence of an active capability.
