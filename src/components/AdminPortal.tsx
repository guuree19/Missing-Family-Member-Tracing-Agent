/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FormEvent } from 'react';
import { useState } from 'react';
import { TracingCase, CaseStatus, CaseUpdate, SuggestedMatch } from '../types';
import { generateDemoBadgeId, generateDemoEventId } from '../utils/id';
import {
  COUNTRIES_OF_ORIGIN,
  DEMO_MATCH_PRESETS,
  DEMO_LOG_PRESETS,
  DEMO_VOLUNTEER_PRESETS,
  GENERAL_REGIONS,
} from '../data';
import {
  Search,
  CheckSquare,
  Users,
  TrendingUp,
  Briefcase,
  UserCheck,
  Globe,
  PlusSquare,
  Trash2,
  Activity,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  ClipboardCheck,
  ShieldAlert,
} from 'lucide-react';

interface AdminPortalProps {
  cases: TracingCase[];
  onUpdateStatus: (caseId: string, status: CaseStatus) => void;
  onAddCaseUpdate: (caseId: string, update: Omit<CaseUpdate, 'id' | 'createdAt'>) => void;
  matches: SuggestedMatch[];
  onSuggestMatch: (caseId: string, personName: string, desc: string, creator: string) => void;
  onUpdateMatchChecklist: (
    matchId: string,
    key:
      | 'identityDocumentChecked'
      | 'biologicalFeaturesMatched'
      | 'photoTokensCrossVerified'
      | 'verbalConfirmationSuccess',
    checked: boolean
  ) => void;
  onConfirmMatch: (matchId: string, author: string, targetStatus: 'Located' | 'Reunited') => void;
  onRejectMatch: (matchId: string, reason: string, author: string) => void;
}

interface VolunteerTeamMember {
  id: string;
  name: string;
  role: 'volunteer' | 'admin' | 'caseworker';
  badgeNumber: string;
  assignedSector: string;
  activeCasesCount: number;
}

type AdminSection = 'cases' | 'matches' | 'volunteers' | 'analytics';

export default function AdminPortal({
  cases,
  onUpdateStatus,
  onAddCaseUpdate,
  matches,
  onSuggestMatch,
  onUpdateMatchChecklist,
  onConfirmMatch,
  onRejectMatch,
}: AdminPortalProps) {
  const [adminSection, setAdminSection] = useState<AdminSection>('cases');

  // Search & Filter state
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedOrigin, setSelectedOrigin] = useState('');
  const [selectedStatus, setSelectedStatus] = useState('');

  // Selected active case record
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);

  // Suggested Match Form state (predefined fictional presets only)
  const [selectedMatchPresetIdx, setSelectedMatchPresetIdx] = useState(0);
  const [matchSuccessFlash, setMatchSuccessFlash] = useState<string | null>(null);

  // Casework progress log state (predefined fictional presets only)
  const [newLogAuthor, setNewLogAuthor] = useState('Demo Reviewer Role');
  const [selectedLogPresetIdx, setSelectedLogPresetIdx] = useState(0);

  // Liaison directory state (in-memory fictional demo entries only)
  const [volunteers, setVolunteers] = useState<VolunteerTeamMember[]>([
    {
      id: '1',
      name: 'Staff A (Demo)',
      role: 'admin',
      badgeNumber: 'BD-2041',
      assignedSector: 'Demo Station Alpha (Fictional)',
      activeCasesCount: 5,
    },
    {
      id: '2',
      name: 'Caseworker B (Demo)',
      role: 'caseworker',
      badgeNumber: 'BD-3029',
      assignedSector: 'Demo Station Beta (Fictional)',
      activeCasesCount: 4,
    },
    {
      id: '3',
      name: 'Volunteer C (Demo)',
      role: 'volunteer',
      badgeNumber: 'BD-5011',
      assignedSector: 'Demo Station Gamma (Fictional)',
      activeCasesCount: 9,
    },
    {
      id: '4',
      name: 'Volunteer D (Demo)',
      role: 'volunteer',
      badgeNumber: 'BD-4420',
      assignedSector: 'Demo Station Delta (Fictional)',
      activeCasesCount: 2,
    },
  ]);
  const [selectedVolPresetName, setSelectedVolPresetName] = useState<string>(
    DEMO_VOLUNTEER_PRESETS[0]
  );
  const [newVolRole, setNewVolRole] = useState<'volunteer' | 'caseworker'>('volunteer');
  const [newVolSector, setNewVolSector] = useState<string>(GENERAL_REGIONS[0]);
  const [volSuccessFlash, setVolSuccessFlash] = useState<string | null>(null);

  const handleAddVolunteer = (e: FormEvent) => {
    e.preventDefault();

    const newMember: VolunteerTeamMember = {
      id: generateDemoEventId('vol'),
      name: selectedVolPresetName,
      role: newVolRole,
      badgeNumber: generateDemoBadgeId(volunteers.map((v) => v.badgeNumber)),
      assignedSector: newVolSector,
      activeCasesCount: 0,
    };

    setVolunteers((prev) => [...prev, newMember]);
    setVolSuccessFlash(
      `Fictional directory entry added: ${newMember.name} (${newMember.badgeNumber}) in session memory.`
    );
    setTimeout(() => setVolSuccessFlash(null), 4000);
  };

  const handleRemoveVolunteer = (id: string) => {
    setVolunteers((prev) => prev.filter((v) => v.id !== id));
  };

  const activeCase = cases.find((c) => c.id === activeCaseId) || null;

  const filteredCases = cases.filter((c) => {
    const term = searchTerm.toLowerCase();
    const matchSearch =
      c.name.toLowerCase().includes(term) ||
      c.id.toLowerCase().includes(term) ||
      c.lastKnownLocation.toLowerCase().includes(term) ||
      c.countryOfOrigin.toLowerCase().includes(term);

    const matchOrigin = selectedOrigin === '' || c.countryOfOrigin === selectedOrigin;
    const matchStatus = selectedStatus === '' || c.status === selectedStatus;

    return matchSearch && matchOrigin && matchStatus;
  });

  const handlePostLogSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!activeCaseId) return;

    const presetMessage = DEMO_LOG_PRESETS[selectedLogPresetIdx] || DEMO_LOG_PRESETS[0];
    onAddCaseUpdate(activeCaseId, {
      author: newLogAuthor,
      message: presetMessage,
    });
  };

  const handleAdminSuggestMatch = (e: FormEvent) => {
    e.preventDefault();
    if (!activeCaseId) return;

    const preset = DEMO_MATCH_PRESETS[selectedMatchPresetIdx] || DEMO_MATCH_PRESETS[0];
    onSuggestMatch(activeCaseId, preset.name, preset.details, 'Demo Reviewer Role');

    setMatchSuccessFlash('Fictional candidate lead queued in Match Verification.');
    setTimeout(() => setMatchSuccessFlash(null), 4500);
  };

  const getStatusCount = (status: CaseStatus) => cases.filter((c) => c.status === status).length;
  const newCount = getStatusCount('New');
  const activeCount = getStatusCount('Active');
  const locatedCount = getStatusCount('Located');
  const reunitedCount = getStatusCount('Reunited');
  const totalCount = cases.length;
  const pendingMatchesCount = matches.filter((m) => m.status === 'Pending Verification').length;

  const originStats = COUNTRIES_OF_ORIGIN.map((country) => ({
    name: country,
    count: cases.filter((c) => c.countryOfOrigin === country).length,
  })).filter((stat) => stat.count > 0);

  const getLedgerStatusStyles = (status: CaseStatus) => {
    switch (status) {
      case 'New':
        return 'bg-[#E8F1FA] text-[#142B45] border border-[#142B45]/20';
      case 'Active':
        return 'bg-[#0F766E]/10 text-[#0F766E] border border-[#0F766E]/30';
      case 'Located':
        return 'bg-[#142B45]/10 text-[#142B45] border border-[#142B45]/25';
      case 'Reunited':
        return 'bg-[#0F766E] text-white border border-[#0F766E]';
      default:
        return 'bg-slate-100 text-[#475569] border border-slate-300';
    }
  };

  return (
    <div
      className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-fade-in"
      id="admin-portal-wrapper"
    >
      {/* Casework Sidebar Navigation */}
      <aside className="lg:col-span-3 bg-white p-5 border border-slate-200 rounded-xl space-y-5 h-fit">
        <div className="space-y-1.5 pb-4 border-b border-slate-200">
          <h2 className="font-display text-base font-bold text-[#142B45] flex items-center gap-2">
            <ClipboardCheck size={18} className="text-[#0F766E] shrink-0" aria-hidden={true} />
            <span>Casework Desk (Demo)</span>
          </h2>
          <p className="text-xs text-[#475569] leading-relaxed">
            Simulated caseworker workspace using predefined fictional records in browser memory
            only. No authentication or backend persistence is active.
          </p>
        </div>

        <nav
          aria-label="Casework sections"
          className="flex flex-row lg:flex-col gap-1.5 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0"
          id="admin-subtabs"
        >
          <button
            type="button"
            onClick={() => {
              setAdminSection('cases');
              setActiveCaseId(null);
            }}
            aria-current={adminSection === 'cases' ? 'page' : undefined}
            className={`min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              adminSection === 'cases'
                ? 'bg-[#142B45] text-white'
                : 'text-[#475569] hover:text-[#142B45] hover:bg-[#E8F1FA]/70'
            }`}
          >
            <span className="flex items-center gap-2">
              <Briefcase size={15} aria-hidden={true} />
              <span>Case Ledger</span>
            </span>
            <span className="tabular-nums text-xs opacity-85">{cases.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setAdminSection('matches')}
            aria-current={adminSection === 'matches' ? 'page' : undefined}
            className={`min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              adminSection === 'matches'
                ? 'bg-[#142B45] text-white'
                : 'text-[#475569] hover:text-[#142B45] hover:bg-[#E8F1FA]/70'
            }`}
          >
            <span className="flex items-center gap-2">
              <UserCheck size={15} aria-hidden={true} />
              <span>Match Verification</span>
            </span>
            {pendingMatchesCount > 0 && (
              <span
                className={`tabular-nums text-xs font-semibold px-1.5 py-0.5 rounded ${
                  adminSection === 'matches'
                    ? 'bg-white/20 text-white'
                    : 'bg-[#E8F1FA] text-[#142B45]'
                }`}
              >
                {pendingMatchesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setAdminSection('volunteers')}
            aria-current={adminSection === 'volunteers' ? 'page' : undefined}
            className={`min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              adminSection === 'volunteers'
                ? 'bg-[#142B45] text-white'
                : 'text-[#475569] hover:text-[#142B45] hover:bg-[#E8F1FA]/70'
            }`}
          >
            <span className="flex items-center gap-2">
              <Users size={15} aria-hidden={true} />
              <span>Liaison Directory</span>
            </span>
            <span className="tabular-nums text-xs opacity-85">{volunteers.length}</span>
          </button>

          <button
            type="button"
            onClick={() => setAdminSection('analytics')}
            aria-current={adminSection === 'analytics' ? 'page' : undefined}
            className={`min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg flex items-center justify-between gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              adminSection === 'analytics'
                ? 'bg-[#142B45] text-white'
                : 'text-[#475569] hover:text-[#142B45] hover:bg-[#E8F1FA]/70'
            }`}
          >
            <span className="flex items-center gap-2">
              <TrendingUp size={15} aria-hidden={true} />
              <span>Casework Summary</span>
            </span>
          </button>
        </nav>

        {/* Critical Boundary Warning */}
        <div className="bg-red-50 border border-[#B91C1C]/30 text-[#B91C1C] p-4 rounded-xl text-xs space-y-1.5 leading-relaxed">
          <p className="font-semibold flex items-center gap-1.5">
            <AlertTriangle size={14} className="shrink-0" aria-hidden={true} />
            <span>Prototype Data Boundary</span>
          </p>
          <p className="text-[#475569]">
            Demonstration only. Do not enter real names, contact details, coordinates, or identity
            documents. No authentication, database, encryption, or AI matching is active.
          </p>
        </div>
      </aside>

      {/* Main Casework Workspace */}
      <div className="lg:col-span-9 space-y-5">
        {/* TAB 1: CASE LEDGER & DOSSIER */}
        {adminSection === 'cases' && (
          <div className="space-y-4 animate-fade-in" id="all-cases-desk">
            <div className="bg-[#E8F1FA] text-[#142B45] px-4 py-3 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2.5">
              <ShieldAlert size={16} className="text-[#0F766E] shrink-0" aria-hidden={true} />
              <span>
                Fictional demonstration casebook only — select any record to inspect placeholder
                notes, progress logs, and human-verification match queues.
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5 items-start">
              {/* Left Ledger Column */}
              <div className="space-y-3">
                <div className="bg-white p-4 rounded-xl border border-slate-200 space-y-3">
                  <div className="relative">
                    <label htmlFor="admin-case-search" className="sr-only">
                      Filter cases by ID, label, location, or region
                    </label>
                    <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-[#475569] pointer-events-none">
                      <Search size={15} aria-hidden={true} />
                    </span>
                    <input
                      id="admin-case-search"
                      type="text"
                      placeholder="Filter case ID, label, location, or region..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      className="w-full min-h-[40px] text-sm pl-9 pr-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#0F766E] bg-white text-[#142B45]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label htmlFor="admin-origin-filter" className="sr-only">
                        Filter by origin region
                      </label>
                      <select
                        id="admin-origin-filter"
                        value={selectedOrigin}
                        onChange={(e) => setSelectedOrigin(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 border border-slate-300 rounded-lg text-[#142B45] bg-white text-xs font-medium"
                      >
                        <option value="">All Origin Regions</option>
                        {COUNTRIES_OF_ORIGIN.map((o) => (
                          <option key={o} value={o}>
                            {o}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label htmlFor="admin-status-filter" className="sr-only">
                        Filter by case status
                      </label>
                      <select
                        id="admin-status-filter"
                        value={selectedStatus}
                        onChange={(e) => setSelectedStatus(e.target.value)}
                        className="w-full min-h-[38px] px-2.5 py-1.5 border border-slate-300 rounded-lg text-[#142B45] bg-white text-xs font-medium"
                      >
                        <option value="">All Statuses</option>
                        <option value="New">New Intake</option>
                        <option value="Active">Active Search</option>
                        <option value="Located">Located</option>
                        <option value="Reunited">Reunited</option>
                        <option value="Closed">Closed</option>
                      </select>
                    </div>
                  </div>
                </div>

                {/* Case Ledger List */}
                <div
                  className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1"
                  id="admin-cases-ledger"
                >
                  {filteredCases.length === 0 ? (
                    <div className="bg-white rounded-xl border border-dashed border-slate-300 p-8 text-center text-[#475569] text-sm">
                      No fictional case records match the selected filters.
                    </div>
                  ) : (
                    filteredCases.map((c) => {
                      const isSelected = activeCaseId === c.id;
                      return (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => setActiveCaseId(c.id)}
                          aria-pressed={isSelected}
                          className={`w-full text-left bg-white p-4 rounded-xl border transition-colors cursor-pointer space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] ${
                            isSelected
                              ? 'border-[#0F766E] ring-1 ring-[#0F766E] bg-[#E8F1FA]/40'
                              : 'border-slate-200 hover:border-[#142B45]/40'
                          }`}
                          id={`admin-card-${c.id}`}
                        >
                          <div className="flex justify-between items-start gap-3">
                            <div className="space-y-0.5 min-w-0">
                              <p className="text-xs text-[#475569] font-mono tabular-nums">
                                {c.id} · Fictional Demo Record
                              </p>
                              <h3 className="font-display text-sm font-bold text-[#142B45] truncate">
                                {c.name}
                              </h3>
                            </div>

                            <span
                              className={`px-2.5 py-1 rounded-md text-xs font-semibold shrink-0 ${getLedgerStatusStyles(c.status)}`}
                            >
                              {c.status}
                            </span>
                          </div>

                          <div className="grid grid-cols-2 gap-2 text-xs text-[#475569] border-t border-slate-200 pt-2.5 leading-relaxed">
                            <p className="tabular-nums">
                              <strong className="text-[#142B45] font-medium">Age / Gender:</strong>{' '}
                              {c.age} · {c.gender}
                            </p>
                            <p className="truncate">
                              <strong className="text-[#142B45] font-medium">Origin:</strong>{' '}
                              {c.countryOfOrigin}
                            </p>
                            <p className="col-span-2 truncate">
                              <strong className="text-[#142B45] font-medium">Last Known:</strong>{' '}
                              {c.lastKnownLocation}
                            </p>
                          </div>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Right Selected Case Record Column */}
              <div>
                {activeCase ? (
                  <div
                    className="bg-white rounded-xl border border-slate-200 overflow-hidden"
                    id="active-admin-dossier"
                  >
                    <div className="bg-[#142B45] p-5 text-white space-y-1">
                      <p className="text-xs text-[#E8F1FA]/85 font-mono tabular-nums">
                        {activeCase.id} · Simulated Staff Case Record
                      </p>
                      <h3 className="font-display text-lg font-bold text-white truncate">
                        {activeCase.name}
                      </h3>
                      <p className="text-xs text-[#E8F1FA]">
                        {activeCase.countryOfOrigin} · Registered {activeCase.registeredAt}
                      </p>
                    </div>

                    <div className="p-5 space-y-5 text-sm text-[#142B45]">
                      <div className="bg-[#F8FAFC] p-4 rounded-lg space-y-1.5 border border-slate-200">
                        <p className="font-semibold text-[#142B45] text-xs">
                          Identifying Features & Intake Notes (Placeholder)
                        </p>
                        <p className="text-xs sm:text-sm text-[#475569] leading-relaxed">
                          {activeCase.notes || 'No identifying notes logged at intake.'}
                        </p>
                      </div>

                      <div className="bg-[#F8FAFC] p-4 rounded-lg space-y-2 border border-slate-200">
                        <p className="font-semibold text-[#142B45] text-xs">
                          Inquirer Profile (Fictional Placeholder)
                        </p>
                        <div className="space-y-1 text-xs text-[#475569]">
                          <p>
                            <strong className="text-[#142B45]">Inquirer Label:</strong>{' '}
                            {activeCase.reporterName}
                          </p>
                          <p>
                            <strong className="text-[#142B45]">Relationship:</strong>{' '}
                            {activeCase.reporterRelation}
                          </p>
                          <p className="font-mono text-[#142B45] break-all pt-1.5 mt-1.5 border-t border-slate-200">
                            <strong>Contact Placeholder:</strong> {activeCase.reporterContact}
                          </p>
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <label
                          htmlFor="admin-transition-status"
                          className="font-semibold text-[#142B45] block text-xs"
                        >
                          Case Workflow Status (In-Memory Demo)
                        </label>
                        <select
                          id="admin-transition-status"
                          value={activeCase.status}
                          onChange={(e) =>
                            onUpdateStatus(activeCase.id, e.target.value as CaseStatus)
                          }
                          className="w-full min-h-[42px] text-sm px-3 py-2 border border-slate-300 bg-white font-semibold rounded-lg text-[#142B45] focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
                        >
                          <option value="New">New Intake</option>
                          <option value="Active">Active Search</option>
                          <option value="Located">Located</option>
                          <option value="Reunited">Reunited</option>
                          <option value="Closed">Closed</option>
                        </select>
                      </div>

                      {/* Propose Candidate Match Lead */}
                      <form
                        onSubmit={handleAdminSuggestMatch}
                        className="bg-[#E8F1FA] p-4 rounded-xl space-y-3"
                      >
                        <p className="font-semibold text-[#142B45] text-xs">
                          Queue Fictional Candidate Lead for Verification
                        </p>

                        <div className="space-y-1.5">
                          <label htmlFor="admin-match-preset" className="sr-only">
                            Select fictional candidate preset
                          </label>
                          <select
                            id="admin-match-preset"
                            value={selectedMatchPresetIdx}
                            onChange={(e) => setSelectedMatchPresetIdx(Number(e.target.value))}
                            className="w-full min-h-[40px] text-xs px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45]"
                          >
                            {DEMO_MATCH_PRESETS.map((p, idx) => (
                              <option key={p.name} value={idx}>
                                {p.name}
                              </option>
                            ))}
                          </select>
                          <p className="text-xs text-[#475569] leading-relaxed">
                            {DEMO_MATCH_PRESETS[selectedMatchPresetIdx]?.details}
                          </p>
                        </div>

                        <button
                          type="submit"
                          className="w-full min-h-[40px] px-4 py-2 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold text-xs rounded-lg transition-colors cursor-pointer"
                        >
                          Add Fictional Match Pair
                        </button>

                        {matchSuccessFlash && (
                          <p
                            role="status"
                            className="text-xs font-medium text-[#142B45] bg-white px-3 py-2 rounded-lg border border-[#0F766E]/30"
                          >
                            {matchSuccessFlash}
                          </p>
                        )}
                      </form>

                      {/* Append Simulated Casework Note */}
                      <form onSubmit={handlePostLogSubmit} className="space-y-2.5">
                        <p className="font-semibold text-[#142B45] text-xs">
                          Append Simulated Casework Note
                        </p>
                        <div className="flex flex-col gap-2">
                          <div className="flex flex-wrap gap-2">
                            <label htmlFor="admin-log-author" className="sr-only">
                              Reviewer role label
                            </label>
                            <select
                              id="admin-log-author"
                              value={newLogAuthor}
                              onChange={(e) => setNewLogAuthor(e.target.value)}
                              className="flex-1 min-h-[38px] px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs bg-white text-[#142B45]"
                            >
                              <option value="Demo Reviewer Role">Demo Reviewer Role</option>
                              <option value="Demo Support Desk">Demo Support Desk</option>
                              <option value="Demo Supervisor Role">Demo Supervisor Role</option>
                            </select>
                            <button
                              type="submit"
                              className="min-h-[38px] px-4 py-1.5 bg-[#142B45] hover:bg-[#1C3B5E] text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                            >
                              Add Note
                            </button>
                          </div>
                          <label htmlFor="admin-log-preset" className="sr-only">
                            Select fictional progress note
                          </label>
                          <select
                            id="admin-log-preset"
                            value={selectedLogPresetIdx}
                            onChange={(e) => setSelectedLogPresetIdx(Number(e.target.value))}
                            className="w-full min-h-[38px] text-xs px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-[#142B45]"
                          >
                            {DEMO_LOG_PRESETS.map((msg, idx) => (
                              <option key={idx} value={idx}>
                                {msg}
                              </option>
                            ))}
                          </select>
                        </div>
                      </form>

                      {/* Casework Timeline Ledger */}
                      <div className="space-y-2.5 pt-4 border-t border-slate-200 max-h-56 overflow-y-auto pr-1">
                        <p className="font-semibold text-[#142B45] text-xs">
                          Casework Timeline Log
                        </p>
                        {activeCase.updates.map((u) => (
                          <div
                            key={u.id}
                            className="bg-[#F8FAFC] p-3 rounded-lg border border-slate-200 space-y-1 text-xs"
                          >
                            <div className="flex justify-between gap-2 text-[#475569]">
                              <span className="font-semibold text-[#142B45]">{u.author}</span>
                              <span className="font-mono tabular-nums">{u.createdAt}</span>
                            </div>
                            <p className="text-[#475569] leading-relaxed">{u.message}</p>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="bg-white rounded-xl border border-dashed border-slate-300 p-12 text-center text-[#475569] min-h-[320px] flex flex-col items-center justify-center gap-3">
                    <div className="w-12 h-12 rounded-lg bg-[#E8F1FA] text-[#142B45] flex items-center justify-center">
                      <Activity size={22} aria-hidden={true} />
                    </div>
                    <p className="font-display font-bold text-base text-[#142B45]">
                      Select a Case Record
                    </p>
                    <p className="text-xs sm:text-sm max-w-xs mx-auto leading-relaxed">
                      Choose a fictional record from the Case Ledger to inspect placeholder case
                      notes, status transitions, and candidate match queues.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: HUMAN MATCH VERIFICATION */}
        {adminSection === 'matches' && (
          <div className="space-y-5 animate-fade-in" id="review-matches-board">
            <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-2">
              <h3 className="font-display text-base font-bold text-[#142B45] flex items-center gap-2">
                <UserCheck className="text-[#0F766E] shrink-0" size={18} aria-hidden={true} />
                <span>Human Match Verification Panel</span>
              </h3>
              <p className="text-sm text-[#475569] leading-relaxed">
                Before transitioning any case to Located or Reunited, caseworkers must independently
                complete all four manual verification checks. Potential matches are never
                auto-confirmed, preventing premature or unsafe reunification disclosures.
              </p>
            </div>

            <div className="space-y-4">
              {matches.length === 0 ? (
                <div className="bg-white rounded-xl border border-slate-200 p-12 text-center text-sm text-[#475569]">
                  No candidate match suggestions exist in the current demonstration queue.
                </div>
              ) : (
                matches.map((m) => {
                  const correlatedCase = cases.find((c) => c.id === m.caseId);
                  if (!correlatedCase) return null;

                  const isPending = m.status === 'Pending Verification';
                  const isVerified = m.status === 'Verified';

                  const checklist = m.verificationChecklist || {
                    identityDocumentChecked: false,
                    biologicalFeaturesMatched: false,
                    photoTokensCrossVerified: false,
                    verbalConfirmationSuccess: false,
                  };

                  const checkedPoints = Object.values(checklist).filter(Boolean).length;
                  const passesAllChecks = checkedPoints === 4;

                  return (
                    <div
                      key={m.id}
                      className="bg-white rounded-xl border border-slate-200 overflow-hidden"
                      id={`match-${m.id}`}
                    >
                      {/* Header Strip */}
                      <div
                        className={`px-5 py-3.5 border-b flex flex-wrap justify-between items-center gap-2 text-xs sm:text-sm ${
                          isVerified
                            ? 'bg-[#E8F1FA] border-slate-200 text-[#142B45]'
                            : m.status === 'Rejected'
                              ? 'bg-slate-100 border-slate-200 text-[#475569]'
                              : 'bg-[#142B45] border-[#142B45] text-white'
                        }`}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono font-semibold tabular-nums">{m.id}</span>
                          <span aria-hidden={true}>·</span>
                          <span className="font-semibold">
                            Case: {correlatedCase.name} — Candidate: {m.matchedWithPersonName}
                          </span>
                        </div>
                        <span className="font-semibold text-xs">
                          Status: {m.status} (Demo)
                        </span>
                      </div>

                      <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                        {/* Side-by-side record summary */}
                        <div className="space-y-3">
                          <p className="font-semibold text-xs text-[#475569]">
                            Case & Candidate Comparison (Fictional)
                          </p>

                          <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-lg space-y-1.5 text-xs text-[#475569] leading-relaxed">
                            <p className="font-semibold text-[#142B45]">
                              Intake Record Summary ({correlatedCase.id})
                            </p>
                            <p className="tabular-nums">
                              <strong className="text-[#142B45]">Age / Gender:</strong>{' '}
                              {correlatedCase.age} · {correlatedCase.gender}
                            </p>
                            <p>
                              <strong className="text-[#142B45]">Origin Region:</strong>{' '}
                              {correlatedCase.countryOfOrigin}
                            </p>
                            <p>
                              <strong className="text-[#142B45]">Last Location:</strong>{' '}
                              {correlatedCase.lastKnownLocation}
                            </p>
                            <p>
                              <strong className="text-[#142B45]">Identifying Notes:</strong>{' '}
                              {correlatedCase.notes || 'None recorded.'}
                            </p>
                          </div>

                          <div className="p-4 bg-[#E8F1FA] border border-[#142B45]/10 rounded-lg space-y-1.5 text-xs text-[#475569] leading-relaxed">
                            <p className="font-semibold text-[#142B45]">
                              Candidate Record Summary
                            </p>
                            <p>
                              <strong className="text-[#142B45]">Candidate Label:</strong>{' '}
                              {m.matchedWithPersonName}
                            </p>
                            <p>
                              <strong className="text-[#142B45]">Assessment Notes:</strong>{' '}
                              {m.matchedWithDetails}
                            </p>
                            <p className="font-mono text-[11px] text-[#475569] pt-1 tabular-nums">
                              Logged by {m.createdBy} on {m.createdAt}
                            </p>
                          </div>
                        </div>

                        {/* Interactive 4-point Verification Checklist */}
                        <div className="space-y-4">
                          <p className="font-semibold text-xs text-[#475569] flex items-center gap-1.5">
                            <CheckSquare size={14} className="text-[#0F766E]" aria-hidden={true} />
                            <span>Mandatory Four-Point Verification Checklist</span>
                          </p>

                          <div className="space-y-2 text-xs">
                            <label className="flex items-start gap-2.5 p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg hover:bg-[#E8F1FA]/50 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!isPending}
                                checked={checklist.identityDocumentChecked}
                                onChange={(e) =>
                                  onUpdateMatchChecklist(
                                    m.id,
                                    'identityDocumentChecked',
                                    e.target.checked
                                  )
                                }
                                className="mt-0.5 w-4 h-4 accent-[#0F766E] shrink-0"
                              />
                              <div>
                                <p className="font-semibold text-[#142B45]">
                                  1. Identity Document Reference Check
                                </p>
                                <p className="text-[#475569] mt-0.5">
                                  Manual review of fictional identity reference records.
                                </p>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg hover:bg-[#E8F1FA]/50 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!isPending}
                                checked={checklist.biologicalFeaturesMatched}
                                onChange={(e) =>
                                  onUpdateMatchChecklist(
                                    m.id,
                                    'biologicalFeaturesMatched',
                                    e.target.checked
                                  )
                                }
                                className="mt-0.5 w-4 h-4 accent-[#0F766E] shrink-0"
                              />
                              <div>
                                <p className="font-semibold text-[#142B45]">
                                  2. Identifying Features Comparison
                                </p>
                                <p className="text-[#475569] mt-0.5">
                                  Distinctive marks and descriptive traits align with intake records.
                                </p>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg hover:bg-[#E8F1FA]/50 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!isPending}
                                checked={checklist.photoTokensCrossVerified}
                                onChange={(e) =>
                                  onUpdateMatchChecklist(
                                    m.id,
                                    'photoTokensCrossVerified',
                                    e.target.checked
                                  )
                                }
                                className="mt-0.5 w-4 h-4 accent-[#0F766E] shrink-0"
                              />
                              <div>
                                <p className="font-semibold text-[#142B45]">
                                  3. Visual & Personal Item Cross-Check
                                </p>
                                <p className="text-[#475569] mt-0.5">
                                  Independent corroboration of personal items or visual artifacts.
                                </p>
                              </div>
                            </label>

                            <label className="flex items-start gap-2.5 p-2.5 bg-[#F8FAFC] border border-slate-200 rounded-lg hover:bg-[#E8F1FA]/50 cursor-pointer">
                              <input
                                type="checkbox"
                                disabled={!isPending}
                                checked={checklist.verbalConfirmationSuccess}
                                onChange={(e) =>
                                  onUpdateMatchChecklist(
                                    m.id,
                                    'verbalConfirmationSuccess',
                                    e.target.checked
                                  )
                                }
                                className="mt-0.5 w-4 h-4 accent-[#0F766E] shrink-0"
                              />
                              <div>
                                <p className="font-semibold text-[#142B45]">
                                  4. Independent Verbal Interview Confirmation
                                </p>
                                <p className="text-[#475569] mt-0.5">
                                  Caseworker-conducted interviews confirm family relationship and
                                  informed consent.
                                </p>
                              </div>
                            </label>
                          </div>

                          <div className="space-y-1.5">
                            <div className="flex justify-between text-xs font-semibold text-[#475569]">
                              <span>Verification Progress</span>
                              <span className="font-mono tabular-nums text-[#142B45]">
                                {checkedPoints} / 4 confirmed
                              </span>
                            </div>
                            <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                              <div
                                className={`h-full transition-all ${
                                  passesAllChecks ? 'bg-[#0F766E]' : 'bg-[#142B45]/60'
                                }`}
                                style={{ width: `${(checkedPoints / 4) * 100}%` }}
                              />
                            </div>
                          </div>

                          {isPending ? (
                            <div className="flex flex-wrap gap-2.5 pt-2 border-t border-slate-200">
                              <button
                                type="button"
                                onClick={() =>
                                  onRejectMatch(
                                    m.id,
                                    'Demo review: suggestion dismissed during human verification walkthrough.',
                                    'Demo Reviewer Role'
                                  )
                                }
                                className="min-h-[40px] px-4 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-[#142B45] font-semibold rounded-lg text-xs transition-colors cursor-pointer"
                              >
                                Discard Suggestion
                              </button>

                              <button
                                type="button"
                                disabled={!passesAllChecks}
                                onClick={() =>
                                  onConfirmMatch(m.id, 'Demo Reviewer Role', 'Reunited')
                                }
                                className={`flex-1 min-h-[40px] px-4 py-2 font-semibold rounded-lg text-xs transition-colors ${
                                  passesAllChecks
                                    ? 'bg-[#0F766E] hover:bg-[#0D645D] text-white cursor-pointer'
                                    : 'bg-slate-200 text-slate-500 cursor-not-allowed'
                                }`}
                              >
                                Confirm Verification (Demo Reunited)
                              </button>
                            </div>
                          ) : (
                            <div className="p-3.5 bg-[#F8FAFC] border border-slate-200 rounded-lg text-xs text-[#475569] space-y-1">
                              <p className="font-semibold text-[#142B45] flex items-center gap-1.5">
                                {isVerified ? (
                                  <>
                                    <CheckCircle2
                                      size={15}
                                      className="text-[#0F766E] shrink-0"
                                      aria-hidden={true}
                                    />
                                    <span>Verified (Demo Checklist Complete)</span>
                                  </>
                                ) : (
                                  <>
                                    <XCircle
                                      size={15}
                                      className="text-[#B91C1C] shrink-0"
                                      aria-hidden={true}
                                    />
                                    <span>Dismissed During Review</span>
                                  </>
                                )}
                              </p>
                              <p className="tabular-nums">
                                Reviewed by {m.verifiedBy} on {m.verifiedAt}
                              </p>
                              {m.verificationNotes && (
                                <p className="bg-white px-2.5 py-1.5 rounded border border-slate-200 mt-1">
                                  Note: {m.verificationNotes}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* TAB 3: LIAISON DIRECTORY */}
        {adminSection === 'volunteers' && (
          <div
            className="grid grid-cols-1 md:grid-cols-3 gap-6 animate-fade-in"
            id="teams-volunteers-workspace"
          >
            <div className="md:col-span-2 bg-white rounded-xl border border-slate-200 p-6 space-y-4">
              <div className="space-y-1">
                <h3 className="font-display text-base font-bold text-[#142B45]">
                  Fictional Staff & Volunteer Directory
                </h3>
                <p className="text-xs sm:text-sm text-[#475569]">
                  Placeholder role assignments stored in temporary browser memory (no real
                  personnel or operational clearances).
                </p>
              </div>

              <div className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden text-sm">
                {volunteers.map((v) => (
                  <div
                    key={v.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-[#F8FAFC]"
                  >
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-[#142B45]">{v.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-xs font-medium ${
                            v.role === 'admin'
                              ? 'bg-[#142B45] text-white'
                              : v.role === 'caseworker'
                                ? 'bg-[#E8F1FA] text-[#142B45]'
                                : 'bg-slate-100 text-[#475569]'
                          }`}
                        >
                          {v.role}
                        </span>
                      </div>
                      <p className="text-xs text-[#475569] tabular-nums">
                        Badge: <span className="font-mono">{v.badgeNumber}</span> · Station:{' '}
                        {v.assignedSector}
                      </p>
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="text-xs font-mono tabular-nums text-[#475569]">
                        Logs: <strong className="text-[#142B45]">{v.activeCasesCount}</strong>
                      </span>
                      {v.role !== 'admin' && (
                        <button
                          type="button"
                          onClick={() => handleRemoveVolunteer(v.id)}
                          className="p-2 rounded-lg text-[#B91C1C] hover:bg-red-50 transition-colors cursor-pointer"
                          title="Remove fictional demo entry"
                          aria-label={`Remove ${v.name}`}
                        >
                          <Trash2 size={15} aria-hidden={true} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="md:col-span-1 bg-white rounded-xl border border-slate-200 p-6 space-y-4 h-fit">
              <h3 className="font-display text-base font-bold text-[#142B45] flex items-center gap-2">
                <PlusSquare size={17} className="text-[#0F766E] shrink-0" aria-hidden={true} />
                <span>Add Fictional Role Entry</span>
              </h3>

              <form
                onSubmit={handleAddVolunteer}
                className="space-y-4 text-sm text-[#142B45]"
                id="volunteer-creation-form"
              >
                <div className="space-y-1.5">
                  <label
                    htmlFor="vol-preset-name"
                    className="font-semibold text-xs text-[#142B45] block"
                  >
                    Demo Staff Label
                  </label>
                  <select
                    id="vol-preset-name"
                    value={selectedVolPresetName}
                    onChange={(e) => setSelectedVolPresetName(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45] text-sm"
                  >
                    {DEMO_VOLUNTEER_PRESETS.map((v) => (
                      <option key={v} value={v}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="vol-preset-role"
                    className="font-semibold text-xs text-[#142B45] block"
                  >
                    Role Classification
                  </label>
                  <select
                    id="vol-preset-role"
                    value={newVolRole}
                    onChange={(e) =>
                      setNewVolRole(e.target.value === 'caseworker' ? 'caseworker' : 'volunteer')
                    }
                    className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45] text-sm"
                  >
                    <option value="volunteer">Volunteer (Demo)</option>
                    <option value="caseworker">Caseworker (Demo)</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="vol-preset-sector"
                    className="font-semibold text-xs text-[#142B45] block"
                  >
                    Assigned Fictional Station
                  </label>
                  <select
                    id="vol-preset-sector"
                    value={newVolSector}
                    onChange={(e) => setNewVolSector(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45] text-sm"
                  >
                    {GENERAL_REGIONS.map((region) => (
                      <option key={region} value={region}>
                        {region}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="submit"
                  className="w-full min-h-[42px] px-4 py-2.5 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold rounded-lg text-sm transition-colors cursor-pointer"
                >
                  Add Demo Entry
                </button>
              </form>

              {volSuccessFlash && (
                <div
                  role="status"
                  className="p-3 bg-[#E8F1FA] text-[#142B45] rounded-lg font-medium text-xs leading-relaxed border border-[#0F766E]/30"
                >
                  {volSuccessFlash}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: CASEWORK SUMMARY METRICS */}
        {adminSection === 'analytics' && (
          <div className="space-y-6 animate-fade-in" id="analytics-reports-dashboard">
            <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-1.5">
              <h3 className="font-display text-base font-bold text-[#142B45]">
                Demo Casework Summary
              </h3>
              <p className="text-xs sm:text-sm text-[#475569]">
                Client-side summary counts derived strictly from the fictional demonstration
                records currently held in session memory.
              </p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4" id="metrics-flashboards">
              <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-col justify-between gap-2">
                <span className="text-xs font-semibold text-[#475569]">Total Demo Cases</span>
                <span className="font-display text-2xl font-bold text-[#142B45] font-mono tabular-nums">
                  {totalCount}
                </span>
              </div>

              <div className="bg-white p-5 rounded-xl border border-slate-200 flex flex-col justify-between gap-2">
                <span className="text-xs font-semibold text-[#475569]">New Intake</span>
                <span className="font-display text-2xl font-bold text-[#142B45] font-mono tabular-nums">
                  {newCount}
                </span>
              </div>

              <div className="bg-[#E8F1FA] p-5 rounded-xl border border-[#142B45]/10 flex flex-col justify-between gap-2">
                <span className="text-xs font-semibold text-[#142B45]">Active Tracing</span>
                <span className="font-display text-2xl font-bold text-[#142B45] font-mono tabular-nums">
                  {activeCount}
                </span>
              </div>

              <div className="bg-[#0F766E] p-5 rounded-xl text-white flex flex-col justify-between gap-2">
                <span className="text-xs font-semibold text-[#E8F1FA]">Reunited (Demo)</span>
                <span className="font-display text-2xl font-bold text-white font-mono tabular-nums">
                  {reunitedCount}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Status Breakdown */}
              <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
                <p className="font-display font-bold text-[#142B45] text-sm">
                  Case Status Distribution
                </p>

                <div className="space-y-3.5 text-xs text-[#475569]" id="svg-bar-breakdown">
                  <div className="space-y-1.5">
                    <div className="flex justify-between font-medium">
                      <span className="text-[#142B45]">New Intake</span>
                      <span className="font-mono font-semibold tabular-nums text-[#142B45]">
                        {newCount} ({totalCount ? Math.round((newCount / totalCount) * 100) : 0}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="bg-[#475569] h-full rounded-full"
                        style={{ width: `${(newCount / Math.max(totalCount, 1)) * 100}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between font-medium">
                      <span className="text-[#142B45]">Active Tracing</span>
                      <span className="font-mono font-semibold tabular-nums text-[#142B45]">
                        {activeCount} ({totalCount ? Math.round((activeCount / totalCount) * 100) : 0}
                        %)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="bg-[#142B45] h-full rounded-full"
                        style={{ width: `${(activeCount / Math.max(totalCount, 1)) * 100}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between font-medium">
                      <span className="text-[#142B45]">Located (Human Verified)</span>
                      <span className="font-mono font-semibold tabular-nums text-[#142B45]">
                        {locatedCount} (
                        {totalCount ? Math.round((locatedCount / totalCount) * 100) : 0}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="bg-[#0F766E]/75 h-full rounded-full"
                        style={{ width: `${(locatedCount / Math.max(totalCount, 1)) * 100}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex justify-between font-semibold text-[#0F766E]">
                      <span>Reunited Milestones</span>
                      <span className="font-mono tabular-nums">
                        {reunitedCount} (
                        {totalCount ? Math.round((reunitedCount / totalCount) * 100) : 0}%)
                      </span>
                    </div>
                    <div className="w-full h-2.5 bg-[#E8F1FA] rounded-full overflow-hidden">
                      <div
                        className="bg-[#0F766E] h-full rounded-full"
                        style={{ width: `${(reunitedCount / Math.max(totalCount, 1)) * 100}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Origin Region Distribution */}
              <div className="bg-white p-6 rounded-xl border border-slate-200 space-y-4">
                <p className="font-display font-bold text-[#142B45] text-sm">
                  Origin Region Distribution (Fictional)
                </p>

                {originStats.length === 0 ? (
                  <p className="text-[#475569] text-sm text-center py-10">
                    No origin region placeholders recorded.
                  </p>
                ) : (
                  <div className="space-y-3.5 text-xs text-[#475569]">
                    {originStats.map((stat) => (
                      <div key={stat.name} className="space-y-1.5">
                        <div className="flex justify-between items-center gap-2 font-medium">
                          <span className="flex items-center gap-1.5 text-[#142B45]">
                            <Globe size={13} className="text-[#0F766E]" aria-hidden={true} />
                            <span>{stat.name}</span>
                          </span>
                          <span className="font-mono font-semibold tabular-nums text-[#142B45]">
                            {stat.count} {stat.count === 1 ? 'case' : 'cases'}
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className="bg-[#142B45] h-full rounded-full"
                            style={{
                              width: `${(stat.count / Math.max(...originStats.map((s) => s.count))) * 100}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
