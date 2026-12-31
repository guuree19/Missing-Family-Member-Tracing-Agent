/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState, useEffect } from 'react';
import { TracingCase, CaseStatus, CaseUpdate, SuggestedMatch } from './types';
import { INITIAL_TRACING_CASES, INITIAL_SUGGESTED_MATCHES } from './data';
import { generateDemoCaseId, generateDemoEventId, generateDemoMatchId } from './utils/id';
import PublicPortal from './components/PublicPortal';
import AdminPortal from './components/AdminPortal';
import { AlertTriangle, Eye } from 'lucide-react';

export default function App() {
  // Global active portal selection: 'public' or 'admin'
  const [activePortal, setActivePortal] = useState<'public' | 'admin'>('public');

  // Initialize strictly from reviewed fictional seed records in memory only.
  // Legacy localStorage keys are cleared on mount and never loaded.
  const [tracingCases, setTracingCases] = useState<TracingCase[]>(() =>
    INITIAL_TRACING_CASES.map((c) => ({ ...c, updates: [...c.updates] }))
  );

  const [matches, setMatches] = useState<SuggestedMatch[]>(() =>
    INITIAL_SUGGESTED_MATCHES.map((m) => ({
      ...m,
      verificationChecklist: m.verificationChecklist ? { ...m.verificationChecklist } : undefined,
    }))
  );

  // In-memory demo preview toggle only (no authentication, credentials, or session persistence)
  const [isDemoStaffPreviewOpen, setIsDemoStaffPreviewOpen] = useState<boolean>(false);

  // Actively remove any legacy browser-stored case or simulated auth flags so they are never used
  useEffect(() => {
    try {
      localStorage.removeItem('family_tracing_cases');
      localStorage.removeItem('family_tracing_matches');
      sessionStorage.removeItem('admin_authenticated');
    } catch {
      // Ignore storage errors in restricted browser contexts
    }
  }, []);

  const handleOpenDemoStaffPreview = () => {
    setIsDemoStaffPreviewOpen(true);
  };

  const handleExitDemoStaffPreview = () => {
    setIsDemoStaffPreviewOpen(false);
    setActivePortal('public');
  };

  // Intake: add new fictional demo tracing case
  const handleAddCase = (
    newCase: Omit<TracingCase, 'id' | 'registeredAt' | 'updates' | 'demoLookupPin'> & {
      id?: string;
      demoLookupPin?: string;
    }
  ) => {
    const dateNow = new Date().toISOString().split('T')[0];
    const generated = newCase.id
      ? { id: newCase.id, demoLookupPin: newCase.demoLookupPin || newCase.id.replace('TR-', '') }
      : generateDemoCaseId(tracingCases.map((c) => c.id));
    const finalId = generated.id;
    const finalPin = newCase.demoLookupPin || generated.demoLookupPin;

    const firstUpdate: CaseUpdate = {
      id: generateDemoEventId('up-init'),
      createdAt: `${dateNow} 09:00`,
      author: 'Demo Intake Preview',
      message: 'New fictional demo inquiry recorded in browser memory only.',
    };

    const registered: TracingCase = {
      ...newCase,
      id: finalId,
      registeredAt: dateNow,
      demoLookupPin: finalPin,
      updates: [firstUpdate],
    };

    setTracingCases((prev) => [registered, ...prev]);
  };

  // Update Case status
  const handleUpdateCaseStatus = (caseId: string, status: CaseStatus) => {
    setTracingCases((prev) =>
      prev.map((c) => {
        if (c.id === caseId) {
          const updateRec: CaseUpdate = {
            id: generateDemoEventId('up-status'),
            createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
            author: 'Demo Reviewer Role',
            message: `Demo inquiry status updated to ${status} (in-memory only).`,
          };
          return {
            ...c,
            status,
            updates: [updateRec, ...c.updates],
          };
        }
        return c;
      })
    );
  };

  // Append customized updates timeline log
  const handleAddCaseUpdate = (caseId: string, update: Omit<CaseUpdate, 'id' | 'createdAt'>) => {
    setTracingCases((prev) =>
      prev.map((c) => {
        if (c.id === caseId) {
          const newUpdate: CaseUpdate = {
            id: generateDemoEventId('up-log'),
            createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
            ...update,
          };
          return {
            ...c,
            updates: [newUpdate, ...c.updates],
          };
        }
        return c;
      })
    );
  };

  // Attach predefined fictional document label without mutating state directly
  const handleAttachDemoDocument = (caseId: string, documentLabel: string) => {
    setTracingCases((prev) =>
      prev.map((c) => {
        if (c.id === caseId) {
          const newUpdate: CaseUpdate = {
            id: generateDemoEventId('up-doc'),
            createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
            author: 'Demo Family Selection (Simulated)',
            message: `Simulated document label attached (no file uploaded): ${documentLabel}`,
          };
          return {
            ...c,
            supportingDocumentName: documentLabel,
            updates: [newUpdate, ...c.updates],
          };
        }
        return c;
      })
    );
  };

  // Propose possible match suggest lead
  const handleSuggestMatch = (
    caseId: string,
    personName: string,
    desc: string,
    creator: string
  ) => {
    const newMatch: SuggestedMatch = {
      id: generateDemoMatchId(matches.map((m) => m.id)),
      caseId,
      matchedWithPersonName: personName,
      matchedWithDetails: desc,
      status: 'Pending Verification',
      createdBy: creator,
      createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
      verificationChecklist: {
        identityDocumentChecked: false,
        biologicalFeaturesMatched: false,
        photoTokensCrossVerified: false,
        verbalConfirmationSuccess: false,
      },
    };

    setMatches((prev) => [newMatch, ...prev]);

    handleAddCaseUpdate(caseId, {
      author: 'Liaison Desk',
      message: `A potential match (${personName}) was suggested by ${creator}. Human verification checklist initiated.`,
    });
  };

  // Update checkmarks in verification
  const handleUpdateMatchChecklist = (
    matchId: string,
    key:
      | 'identityDocumentChecked'
      | 'biologicalFeaturesMatched'
      | 'photoTokensCrossVerified'
      | 'verbalConfirmationSuccess',
    checked: boolean
  ) => {
    setMatches((prev) =>
      prev.map((m) => {
        if (m.id === matchId) {
          const list = m.verificationChecklist || {
            identityDocumentChecked: false,
            biologicalFeaturesMatched: false,
            photoTokensCrossVerified: false,
            verbalConfirmationSuccess: false,
          };
          return {
            ...m,
            verificationChecklist: {
              ...list,
              [key]: checked,
            },
          };
        }
        return m;
      })
    );
  };

  // Reject match
  const handleRejectMatch = (matchId: string, reason: string, author: string) => {
    const matchedRecord = matches.find((m) => m.id === matchId);
    if (!matchedRecord) return;

    setMatches((prev) =>
      prev.map((m) => {
        if (m.id === matchId) {
          return {
            ...m,
            status: 'Rejected',
            verificationNotes: reason,
            verifiedBy: author,
            verifiedAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
          };
        }
        return m;
      })
    );

    handleAddCaseUpdate(matchedRecord.caseId, {
      author,
      message: `Match suggestion [${matchedRecord.matchedWithPersonName}] was rejected/closed. Reason: ${reason}`,
    });
  };

  // Confirm match (Transitions status to Located or Reunited, closing checklist)
  const handleConfirmMatch = (
    matchId: string,
    author: string,
    targetStatus: 'Located' | 'Reunited'
  ) => {
    const matchedRecord = matches.find((m) => m.id === matchId);
    if (!matchedRecord) return;

    setMatches((prev) =>
      prev.map((m) => {
        if (m.id === matchId) {
          return {
            ...m,
            status: 'Verified',
            verifiedBy: author,
            verifiedAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
          };
        }
        return m;
      })
    );

    setTracingCases((prev) =>
      prev.map((c) => {
        if (c.id === matchedRecord.caseId) {
          const updateRec: CaseUpdate = {
            id: generateDemoEventId('up-verify'),
            createdAt: new Date().toISOString().replace('T', ' ').substring(0, 16),
            author: 'Demo Reviewer Preview',
            message: `Simulated demo match ${matchedRecord.id} (${matchedRecord.matchedWithPersonName}) marked verified by ${author} after manual checklist walkthrough. Demo status updated to ${targetStatus}.`,
            statusChangedTo: targetStatus,
          };
          return {
            ...c,
            status: targetStatus,
            currentLocation:
              targetStatus === 'Located'
                ? 'Transit Verification Desk (Fictional)'
                : c.currentLocation || 'Reunited Station (Fictional)',
            updates: [updateRec, ...c.updates],
          };
        }
        return c;
      })
    );
  };

  const handleLogoClick = () => {
    setActivePortal('public');
    setTimeout(() => {
      const heroElement = document.getElementById('public-hero-badge');
      if (heroElement) {
        heroElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else {
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
    }, 50);
  };

  const pendingMatchesCount = matches.filter((m) => m.status === 'Pending Verification').length;

  return (
    <div
      className="min-h-screen bg-[#F8FAFC] text-[#142B45] flex flex-col font-sans"
      id="family-tracing-tracker-root"
    >
      {/* Critical Educational Prototype Containment Notice */}
      <div
        className="bg-[#B91C1C] text-white text-xs py-2 px-4 flex items-center justify-center"
        id="neutral-ticker-bar"
        role="alert"
      >
        <div className="max-w-7xl mx-auto flex items-center justify-center gap-2 text-center leading-snug">
          <AlertTriangle size={15} className="shrink-0" aria-hidden={true} />
          <span>
            <strong className="font-semibold">Educational Demonstration Only:</strong> Use fictional
            demo records only. Do not enter real names, contact details, locations, or identity
            documents.
          </span>
        </div>
      </div>

      {/* Global Header */}
      <header className="bg-[#142B45] text-white border-b border-white/10 shrink-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 min-h-[68px] py-3 flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={handleLogoClick}
            className="flex items-center gap-3 text-left rounded-lg px-1.5 py-1 -ml-1.5 transition-opacity hover:opacity-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8F1FA] cursor-pointer shrink-0"
            aria-label="FL-Agent Home"
            id="navbar-logo-button"
          >
            {/* Independent geometric compass-link emblem (no protected humanitarian emblems) */}
            <span
              className="w-10 h-10 rounded-lg bg-white flex items-center justify-center shrink-0 shadow-xs"
              aria-hidden={true}
            >
              <svg
                width="24"
                height="24"
                viewBox="0 0 24 24"
                fill="none"
                xmlns="http://www.w3.org/2000/svg"
              >
                <circle cx="9.5" cy="12" r="5.5" stroke="#142B45" strokeWidth="2.1" />
                <circle cx="14.5" cy="12" r="5.5" stroke="#0F766E" strokeWidth="2.1" />
                <circle cx="12" cy="12" r="1.6" fill="#142B45" />
              </svg>
            </span>
            <span className="flex flex-col">
              <span className="font-display font-bold text-base sm:text-lg tracking-tight text-white leading-tight whitespace-nowrap">
                FL-Agent
              </span>
              <span className="text-xs font-medium text-[#E8F1FA] leading-tight whitespace-nowrap">
                Independent Educational Prototype
              </span>
            </span>
          </button>

          {/* Portal Switcher Navigation */}
          <nav
            aria-label="Portal sections"
            className="flex flex-wrap items-center gap-2 sm:gap-3"
          >
            <button
              type="button"
              onClick={() => setActivePortal('public')}
              aria-pressed={activePortal === 'public'}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8F1FA] ${
                activePortal === 'public'
                  ? 'bg-[#0F766E] text-white'
                  : 'text-[#E8F1FA] hover:bg-white/10 hover:text-white'
              }`}
            >
              Family & Public Portal
            </button>

            <button
              type="button"
              onClick={() => setActivePortal('admin')}
              aria-pressed={activePortal === 'admin'}
              className={`min-h-[40px] px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8F1FA] ${
                activePortal === 'admin'
                  ? 'bg-[#0F766E] text-white'
                  : 'text-[#E8F1FA] hover:bg-white/10 hover:text-white'
              }`}
            >
              <span>Staff View (Demo)</span>
              {pendingMatchesCount > 0 && (
                <span className="tabular-nums text-xs font-semibold px-2 py-0.5 rounded bg-white/15 text-white">
                  {pendingMatchesCount} pending
                </span>
              )}
            </button>

            {isDemoStaffPreviewOpen && (
              <button
                type="button"
                onClick={handleExitDemoStaffPreview}
                className="min-h-[40px] px-3.5 py-2 rounded-lg text-sm font-medium border border-white/25 text-[#E8F1FA] hover:bg-white/10 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8F1FA]"
                title="Return to Public Portal view"
              >
                Exit Preview
              </button>
            )}
          </nav>
        </div>
      </header>

      {/* Main Container Viewport */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-8">
        {activePortal === 'public' ? (
          <PublicPortal
            cases={tracingCases}
            onAddCase={handleAddCase}
            onAttachDemoDocument={handleAttachDemoDocument}
          />
        ) : !isDemoStaffPreviewOpen ? (
          <div
            className="max-w-lg mx-auto my-8 sm:my-12 bg-white rounded-xl border border-slate-200 p-6 sm:p-8 space-y-6"
            id="admin-login-shield"
          >
            <div className="text-center space-y-3">
              <div className="w-12 h-12 bg-[#E8F1FA] text-[#142B45] rounded-lg flex items-center justify-center mx-auto">
                <Eye size={22} aria-hidden={true} />
              </div>
              <h2 className="font-display text-lg font-bold text-[#142B45]">
                Fictional Staff Casework Preview
              </h2>
              <p className="text-sm text-[#475569] leading-relaxed">
                This educational demonstration does not include user login, authentication, or
                server-side access control. Opening this view displays predefined fictional records
                stored temporarily in browser memory.
              </p>
            </div>

            <button
              type="button"
              onClick={handleOpenDemoStaffPreview}
              className="w-full min-h-[44px] px-5 py-2.5 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold rounded-lg text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2"
            >
              Open Staff Preview (Demo Only)
            </button>

            <div className="bg-[#E8F1FA] p-4 rounded-lg text-xs text-[#142B45] leading-relaxed space-y-1.5">
              <p className="font-semibold">Demo Access Notice (No Authentication)</p>
              <p className="text-[#475569]">
                Switching to this preview does not verify identity, encrypt data, or connect to a
                live database. Never enter real personal information, credentials, or case details.
              </p>
            </div>
          </div>
        ) : (
          <AdminPortal
            cases={tracingCases}
            onUpdateStatus={handleUpdateCaseStatus}
            onAddCaseUpdate={handleAddCaseUpdate}
            matches={matches}
            onSuggestMatch={handleSuggestMatch}
            onUpdateMatchChecklist={handleUpdateMatchChecklist}
            onConfirmMatch={handleConfirmMatch}
            onRejectMatch={handleRejectMatch}
          />
        )}
      </main>

      {/* Persistent Independent Educational Prototype Footer */}
      <footer
        className="bg-[#142B45] border-t border-white/10 text-[#E8F1FA] py-6 px-4 sm:px-6 lg:px-8 shrink-0"
        id="humanitarian-footer-container"
      >
        <div className="max-w-5xl mx-auto text-center space-y-2.5">
          <p className="text-sm font-semibold text-white">
            FL-Agent (FamilyLinksAgent) · Independent Educational Prototype · Fictional Demo Data Only
          </p>
          <p className="text-xs text-[#E8F1FA]/85">
            Temporary browser-memory demonstration · No encryption, authentication, or AI integration · Experimental backend exposes health status only (no operational case-data API)
          </p>
          <div className="max-w-3xl mx-auto pt-3 border-t border-white/15 text-xs text-[#CBD5E1] leading-relaxed">
            This independent educational project is not affiliated with, endorsed by, or acting on
            behalf of any real humanitarian organization, government, or emergency agency. It
            demonstrates conceptual human-reviewed family tracing workflows using fictional
            placeholder records only.
          </div>
        </div>
      </footer>
    </div>
  );
}
