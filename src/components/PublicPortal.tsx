/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { FormEvent } from 'react';
import { useState } from 'react';
import { TracingCase } from '../types';
import { generateDemoCaseId } from '../utils/id';
import {
  DEMO_INTAKE_PRESETS,
  DEMO_DOCUMENT_PRESETS,
  DEMO_CONTACT_PRESETS,
} from '../data';
import {
  Search,
  MapPin,
  ShieldCheck,
  HelpCircle,
  PhoneCall,
  Globe,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Send,
  CheckCircle2,
  FileText,
  Clock,
  Check,
  ClipboardList,
} from 'lucide-react';

interface PublicPortalProps {
  cases: TracingCase[];
  onAddCase: (
    newCase: Omit<TracingCase, 'id' | 'registeredAt' | 'updates' | 'demoLookupPin'> & {
      id?: string;
      demoLookupPin?: string;
    }
  ) => void;
  onAttachDemoDocument: (caseId: string, documentLabel: string) => void;
}

type PublicSubTab = 'check' | 'report' | 'works' | 'upload' | 'contact' | 'privacy' | 'about';

export default function PublicPortal({
  cases,
  onAddCase,
  onAttachDemoDocument,
}: PublicPortalProps) {
  const [activeSubTab, setActiveSubTab] = useState<PublicSubTab>('check');

  // Case check status fields
  const [lookupCaseId, setLookupCaseId] = useState('');
  const [lookupPin, setLookupPin] = useState('');
  const [lookupResult, setLookupResult] = useState<TracingCase | null>(null);
  const [lookupError, setLookupError] = useState('');

  // Predefined fictional intake preset selection (no arbitrary personal data entry)
  const [selectedPresetId, setSelectedPresetId] = useState<string>(DEMO_INTAKE_PRESETS[0].presetId);
  const [consentGiven, setConsentGiven] = useState(false);
  const [formError, setFormError] = useState('');
  const [reportSuccess, setReportSuccess] = useState<{
    id: string;
    pin: string;
    name: string;
  } | null>(null);

  // Simulated document selection fields (predefined fictional labels only; no real file uploads)
  const [uploadCaseId, setUploadCaseId] = useState('TR-4029');
  const [uploadPin, setUploadPin] = useState('');
  const [selectedDocLabel, setSelectedDocLabel] = useState<string>(DEMO_DOCUMENT_PRESETS[0]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadSuccessMsg, setUploadSuccessMsg] = useState('');
  const [uploadError, setUploadError] = useState('');

  // Simulated contact support fields (predefined fictional scenarios only; no free-text personal info)
  const [selectedContactId, setSelectedContactId] = useState<string>(DEMO_CONTACT_PRESETS[0].id);
  const [contactSuccess, setContactSuccess] = useState<string | null>(null);

  // Accordion active index for Privacy & Limits
  const [activeAccIndex, setActiveAccIndex] = useState<number | null>(0);

  const activeIntakePreset =
    DEMO_INTAKE_PRESETS.find((p) => p.presetId === selectedPresetId) || DEMO_INTAKE_PRESETS[0];
  const activeContactPreset =
    DEMO_CONTACT_PRESETS.find((p) => p.id === selectedContactId) || DEMO_CONTACT_PRESETS[0];

  const handleLookup = (e: FormEvent) => {
    e.preventDefault();
    setLookupResult(null);
    setLookupError('');

    if (!lookupCaseId.trim() || !lookupPin.trim()) {
      setLookupError('Please enter both a Demo Case ID and Demo PIN to view a sample record.');
      return;
    }

    const matched = cases.find((c) => c.id.toLowerCase() === lookupCaseId.trim().toLowerCase());

    if (!matched || matched.demoLookupPin !== lookupPin.trim()) {
      setLookupError('No sample record matched that Demo Case ID and Demo PIN on this page.');
      return;
    }

    setLookupResult(matched);
  };

  const handleDocUploadSubmit = (e: FormEvent) => {
    e.preventDefault();
    setUploadError('');
    setUploadSuccessMsg('');

    if (!uploadCaseId.trim() || !uploadPin.trim() || !selectedDocLabel) {
      setUploadError('Please enter a Demo Case ID, Demo PIN, and choose a sample document label.');
      return;
    }

    const targeted = cases.find((c) => c.id.toLowerCase() === uploadCaseId.trim().toLowerCase());

    if (!targeted || targeted.demoLookupPin !== uploadPin.trim()) {
      setUploadError('No sample record matched that Demo Case ID and Demo PIN on this page.');
      return;
    }

    setIsUploading(true);
    setTimeout(() => {
      onAttachDemoDocument(targeted.id, selectedDocLabel);
      setIsUploading(false);
      setUploadSuccessMsg(
        `Sample label "${selectedDocLabel}" was linked to fictional record ${targeted.id} for this browser session. No real file was uploaded or encrypted.`
      );
      setUploadPin('');
    }, 350);
  };

  const handleReportCaseSubmit = (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    setReportSuccess(null);

    if (!consentGiven) {
      setFormError('Please confirm the demonstration notice before continuing.');
      return;
    }

    const { id: assignedId, demoLookupPin: assignedPin } = generateDemoCaseId(
      cases.map((c) => c.id)
    );

    onAddCase({
      id: assignedId,
      demoLookupPin: assignedPin,
      name: activeIntakePreset.name,
      age: activeIntakePreset.age,
      gender: activeIntakePreset.gender,
      countryOfOrigin: activeIntakePreset.countryOfOrigin,
      dateMissing: activeIntakePreset.dateMissing,
      lastKnownLocation: activeIntakePreset.lastKnownLocation,
      reasonForSeparation: activeIntakePreset.reasonForSeparation,
      notes: activeIntakePreset.notes,
      reporterName: activeIntakePreset.reporterName,
      reporterRelation: activeIntakePreset.reporterRelation,
      reporterContact: activeIntakePreset.reporterContact,
      supportingDocumentName: activeIntakePreset.supportingDocumentName,
      consentGiven: true,
      status: 'New',
    });

    setReportSuccess({ id: assignedId, pin: assignedPin, name: activeIntakePreset.name });
    setConsentGiven(false);
  };

  const handleContactSubmit = (e: FormEvent) => {
    e.preventDefault();
    setContactSuccess(
      `Demo inquiry "${activeContactPreset.label}" was previewed on this page only. Nothing was sent, emailed, or saved.`
    );
    setTimeout(() => setContactSuccess(null), 6000);
  };

  const privacyAccordions = [
    {
      title: 'Where is information kept in this demonstration?',
      text: 'All records shown here are fictional examples kept temporarily in your browser while this page stays open. Nothing is saved to a database, sent over a network, or encrypted. Refreshing the page returns everything to the starting sample set.',
    },
    {
      title: 'How does the "Possible Match" review step work?',
      text: 'This prototype does not use AI or automatic matching. Sample match leads come from predefined fictional examples so you can explore how human reviewers check details carefully using a four-step checklist before any status changes.',
    },
    {
      title: 'Why can I not type real details or upload files?',
      text: 'Because this is an educational prototype without user login, backend storage, or encryption, typing free-form personal information and uploading real files are turned off to protect visitors from entering real details.',
    },
    {
      title: 'Is FL-Agent a real humanitarian or emergency service?',
      text: 'No. FL-Agent is an independent educational project. It is not connected to any real humanitarian organization, government, or emergency service, and cannot help locate real missing people.',
    },
  ];

  const subTabs: { id: PublicSubTab; label: string; icon: typeof Search }[] = [
    { id: 'check', label: 'Check Case Status', icon: Search },
    { id: 'report', label: 'Start Tracing Inquiry', icon: ClipboardList },
    { id: 'works', label: 'How Tracing Works', icon: HelpCircle },
    { id: 'upload', label: 'Sample Documents', icon: FileText },
    { id: 'contact', label: 'Support Channels', icon: PhoneCall },
    { id: 'privacy', label: 'Privacy & Limits', icon: ShieldCheck },
    { id: 'about', label: 'About FL-Agent', icon: Globe },
  ];

  const getStatusBadgeClasses = (status: TracingCase['status']) => {
    switch (status) {
      case 'New':
        return 'bg-[#E8F1FA] text-[#142B45] border border-[#142B45]/25';
      case 'Active':
        return 'bg-[#0F766E]/15 text-[#E8F1FA] border border-[#0F766E]/40';
      case 'Located':
        return 'bg-[#E8F1FA] text-[#142B45] border border-[#142B45]/25';
      case 'Reunited':
        return 'bg-[#0F766E] text-white border border-[#0F766E]';
      default:
        return 'bg-white/10 text-[#E8F1FA] border border-white/25';
    }
  };

  return (
    <div className="space-y-6" id="public-portal-container">
      {/* Hero Banner */}
      <section
        className="bg-[#142B45] text-white rounded-xl p-6 sm:p-8 lg:p-10 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8"
        id="public-hero-badge"
        aria-labelledby="hero-heading"
      >
        <div className="space-y-4 max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-[#E8F1FA]">
            Independent Educational Prototype · Fictional Demonstration Data Only
          </p>
          <h2
            id="hero-heading"
            className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight [text-wrap:balance]"
          >
            Reconnecting Families. Protecting Dignity.
          </h2>
          <p className="text-sm sm:text-base text-[#E8F1FA]/90 leading-relaxed">
            Explore how family tracing inquiries, status updates, and careful human review steps work
            together using safe, fictional examples. Everything happens on this page only—no real
            reports are filed, and no outside agency, database, or AI service is connected.
          </p>
          <div className="bg-white/10 border border-white/15 rounded-lg px-4 py-3 text-xs sm:text-sm text-[#E8F1FA] flex items-start gap-2.5 leading-relaxed">
            <AlertCircle size={17} className="shrink-0 mt-0.5 text-white" aria-hidden={true} />
            <span>
              <strong className="font-semibold text-white">Fictional demonstration only:</strong> Do
              not enter real names, phone numbers, addresses, locations, or identity documents.
            </span>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row lg:flex-col gap-3 w-full lg:w-auto shrink-0">
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('report');
              setReportSuccess(null);
              setFormError('');
            }}
            className="w-full lg:w-64 min-h-[44px] bg-[#0F766E] hover:bg-[#0D645D] text-white px-5 py-3 rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8F1FA]"
          >
            <ClipboardList size={16} aria-hidden={true} />
            <span>Start Tracing Inquiry (Demo)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveSubTab('check');
              setLookupResult(null);
              setLookupError('');
            }}
            className="w-full lg:w-64 min-h-[44px] bg-white hover:bg-[#E8F1FA] text-[#142B45] px-5 py-3 rounded-lg text-sm font-semibold transition-colors flex items-center justify-center gap-2 whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8F1FA]"
          >
            <Search size={16} aria-hidden={true} />
            <span>Check Case Status (Demo)</span>
          </button>
        </div>
      </section>

      {/* Sub-Navigation */}
      <nav
        aria-label="Family portal sections"
        className="bg-white border border-slate-200 rounded-xl p-1.5 flex items-center gap-1.5 overflow-x-auto"
        id="portal-subnavigation"
      >
        {subTabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setActiveSubTab(tab.id);
                if (tab.id === 'check') {
                  setLookupResult(null);
                  setLookupError('');
                } else if (tab.id === 'report') {
                  setReportSuccess(null);
                  setFormError('');
                } else if (tab.id === 'contact') {
                  setContactSuccess(null);
                }
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[40px] px-3.5 py-2 text-xs sm:text-sm font-semibold rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] ${
                isActive
                  ? 'bg-[#142B45] text-white'
                  : 'text-[#475569] hover:text-[#142B45] hover:bg-[#E8F1FA]/70'
              }`}
            >
              <Icon size={15} aria-hidden={true} />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      {/* 1. CHECK CASE STATUS TAB */}
      {activeSubTab === 'check' && (
        <div
          className="grid grid-cols-1 lg:grid-cols-12 gap-6 animate-fade-in"
          id="check-status-interface"
        >
          <div className="lg:col-span-4 bg-white p-6 rounded-xl border border-slate-200 space-y-5 h-fit">
            <div className="space-y-1.5">
              <h3 className="font-display text-base font-bold text-[#142B45] flex items-center gap-2">
                <Search size={17} className="text-[#0F766E] shrink-0" aria-hidden={true} />
                <span>Check Case Status (Demo)</span>
              </h3>
              <p className="text-sm text-[#475569] leading-relaxed">
                Enter a sample Case ID and Demo PIN to view a fictional record on this page. No real
                registry is searched and data is not encrypted.
              </p>
            </div>

            <form onSubmit={handleLookup} className="space-y-4" id="secure-lookup-form">
              <div className="space-y-1.5">
                <label
                  htmlFor="lookup-case-id"
                  className="text-xs font-semibold text-[#142B45] block"
                >
                  Demo Case ID
                </label>
                <input
                  id="lookup-case-id"
                  required
                  type="text"
                  placeholder="e.g. TR-4029"
                  value={lookupCaseId}
                  onChange={(e) => setLookupCaseId(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg text-sm text-[#142B45] bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E] focus:border-[#0F766E]"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="lookup-pin" className="text-xs font-semibold text-[#142B45] block">
                  Demo PIN
                </label>
                <input
                  id="lookup-pin"
                  required
                  type="password"
                  maxLength={6}
                  placeholder="e.g. 4029"
                  value={lookupPin}
                  onChange={(e) => setLookupPin(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg text-sm font-mono tracking-widest text-center text-[#142B45] bg-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-[#0F766E] focus:border-[#0F766E]"
                />
              </div>

              <button
                type="submit"
                className="w-full min-h-[44px] px-5 py-2.5 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold rounded-lg text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2"
              >
                <Search size={16} aria-hidden={true} />
                <span>View Demo Status</span>
              </button>
            </form>

            {lookupError && (
              <div
                role="alert"
                className="p-3.5 bg-red-50 text-[#B91C1C] border border-[#B91C1C]/30 rounded-lg text-xs font-medium leading-relaxed flex items-start gap-2"
              >
                <AlertCircle size={15} className="shrink-0 mt-0.5" aria-hidden={true} />
                <span>{lookupError}</span>
              </div>
            )}

            <div className="bg-[#E8F1FA] p-4 rounded-lg text-xs text-[#142B45] space-y-2.5">
              <div>
                <p className="font-semibold">Try a Sample Fictional Case</p>
                <p className="text-[#475569] mt-0.5 leading-relaxed">
                  Case ID <strong className="font-mono text-[#142B45]">TR-4029</strong> with Demo
                  PIN <strong className="font-mono text-[#142B45]">4029</strong>.
                </p>
              </div>
              <div className="pt-2.5 border-t border-[#142B45]/10">
                <p className="font-semibold">Temporary Browser Preview</p>
                <p className="text-[#475569] mt-0.5 leading-relaxed">
                  Sample cases reset whenever you refresh this page. Nothing is stored in a
                  database.
                </p>
              </div>
            </div>
          </div>

          {/* Lookup Result Panel */}
          <div className="lg:col-span-8">
            {lookupResult ? (
              <div
                className="bg-white rounded-xl border border-slate-200 overflow-hidden animate-fade-in"
                id="lookup-dossier-results"
              >
                <div className="bg-[#142B45] text-white p-6 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div className="space-y-1">
                    <p className="text-xs font-medium text-[#E8F1FA]/85">
                      Fictional Sample Record · {lookupResult.id}
                    </p>
                    <h3 className="font-display text-xl font-bold text-white">
                      {lookupResult.name}
                    </h3>
                    <p className="text-xs text-[#E8F1FA] tabular-nums">
                      {lookupResult.countryOfOrigin} · Opened {lookupResult.registeredAt}
                    </p>
                  </div>

                  <span
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold shrink-0 ${getStatusBadgeClasses(lookupResult.status)}`}
                  >
                    Status: {lookupResult.status}
                  </span>
                </div>

                <div className="p-6 space-y-6 text-sm text-[#142B45]">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pb-5 border-b border-slate-200">
                    <div>
                      <span className="text-xs font-medium text-[#475569] block">Sample Age</span>
                      <span className="font-semibold text-[#142B45] tabular-nums mt-0.5 block">
                        {lookupResult.age} years
                      </span>
                    </div>
                    <div>
                      <span className="text-xs font-medium text-[#475569] block">
                        Sample Gender
                      </span>
                      <span className="font-semibold text-[#142B45] mt-0.5 block">
                        {lookupResult.gender}
                      </span>
                    </div>
                    <div>
                      <span className="text-xs font-medium text-[#475569] block">
                        Reported Date Missing
                      </span>
                      <span className="font-semibold text-[#142B45] tabular-nums mt-0.5 block">
                        {lookupResult.dateMissing}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-[#475569] block">
                      Fictional Last Known Location
                    </span>
                    <div className="bg-[#F8FAFC] px-3.5 py-3 rounded-lg border border-slate-200 flex items-center gap-2 text-sm font-medium text-[#142B45]">
                      <MapPin size={16} className="text-[#0F766E] shrink-0" aria-hidden={true} />
                      <span>{lookupResult.lastKnownLocation}</span>
                    </div>
                  </div>

                  {lookupResult.currentLocation && (
                    <div className="space-y-1.5">
                      <span className="text-xs font-semibold text-[#0F766E] block">
                        Fictional Current Station (Demo)
                      </span>
                      <div className="bg-[#E8F1FA] text-[#142B45] px-3.5 py-3 rounded-lg border border-[#142B45]/15 flex items-center gap-2 text-sm font-semibold">
                        <CheckCircle2
                          size={16}
                          className="text-[#0F766E] shrink-0"
                          aria-hidden={true}
                        />
                        <span>{lookupResult.currentLocation}</span>
                      </div>
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-[#475569] block">
                        Fictional Separation Context
                      </span>
                      <p className="p-3.5 bg-[#F8FAFC] border border-slate-200 rounded-lg text-sm text-[#475569] leading-relaxed">
                        {lookupResult.reasonForSeparation}
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <span className="text-xs font-medium text-[#475569] block">
                        Fictional Placeholder Notes
                      </span>
                      <p className="p-3.5 bg-[#F8FAFC] border border-slate-200 rounded-lg text-sm text-[#475569] leading-relaxed">
                        {lookupResult.notes || 'No placeholder notes provided.'}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 bg-[#E8F1FA] rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-start sm:items-center gap-2.5">
                      <FileText
                        size={17}
                        className="text-[#142B45] shrink-0 mt-0.5 sm:mt-0"
                        aria-hidden={true}
                      />
                      <div>
                        <p className="font-semibold text-sm text-[#142B45]">
                          Sample Document Label
                        </p>
                        <p className="text-xs text-[#475569]">
                          {lookupResult.supportingDocumentName
                            ? lookupResult.supportingDocumentName
                            : 'No sample document label attached.'}
                        </p>
                      </div>
                    </div>
                    <span className="text-xs font-medium text-[#475569] shrink-0">
                      Preview label only
                    </span>
                  </div>

                  <div className="space-y-3 pt-5 border-t border-slate-200">
                    <div className="flex items-center gap-2">
                      <Clock size={16} className="text-[#142B45]" aria-hidden={true} />
                      <h4 className="font-display font-bold text-sm text-[#142B45]">
                        Case Progress Updates (Demo)
                      </h4>
                    </div>

                    <div className="space-y-2.5">
                      {lookupResult.updates.map((u) => (
                        <div
                          key={u.id}
                          className="bg-[#F8FAFC] px-4 py-3 rounded-lg border border-slate-200 space-y-1"
                        >
                          <div className="flex flex-wrap justify-between items-center gap-2 text-xs text-[#475569]">
                            <span className="font-semibold text-[#142B45]">{u.author}</span>
                            <span className="font-mono tabular-nums">{u.createdAt}</span>
                          </div>
                          <p className="text-sm text-[#475569] leading-relaxed">{u.message}</p>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                className="bg-white rounded-xl border border-dashed border-slate-300 p-10 sm:p-14 text-center space-y-3"
                id="no-lookup-yet"
              >
                <div className="w-12 h-12 rounded-lg bg-[#E8F1FA] text-[#142B45] flex items-center justify-center mx-auto">
                  <Search size={22} aria-hidden={true} />
                </div>
                <h3 className="font-display font-bold text-base text-[#142B45]">
                  Ready to Look Up a Sample Case
                </h3>
                <p className="text-sm text-[#475569] max-w-md mx-auto leading-relaxed">
                  Enter a sample Case ID such as{' '}
                  <strong className="font-mono text-[#142B45]">TR-4029</strong> and Demo PIN{' '}
                  <strong className="font-mono text-[#142B45]">4029</strong> to preview how families
                  check case status updates.
                </p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 2. START TRACING INQUIRY TAB (PREDEFINED FICTIONAL PRESETS ONLY) */}
      {activeSubTab === 'report' && (
        <div
          className="bg-white rounded-xl border border-slate-200 p-6 sm:p-8 max-w-3xl mx-auto space-y-6 animate-fade-in"
          id="intake-registry-space"
        >
          <div className="space-y-1.5 border-b border-slate-200 pb-4">
            <h3 className="font-display text-lg font-bold text-[#142B45] flex items-center gap-2">
              <ClipboardList size={18} className="text-[#0F766E] shrink-0" aria-hidden={true} />
              <span>Start Tracing Inquiry (Fictional Demo)</span>
            </h3>
            <p className="text-sm text-[#475569] leading-relaxed">
              To keep visitors safe, free-text personal entry is disabled. Choose one of the fictional
              examples below to practice opening a sample tracing inquiry.
            </p>
          </div>

          {reportSuccess ? (
            <div
              className="bg-[#E8F1FA] border border-[#142B45]/15 p-6 sm:p-8 rounded-xl text-center space-y-5 animate-fade-in"
              id="report-success-banner"
            >
              <div className="w-12 h-12 bg-[#0F766E] text-white rounded-full flex items-center justify-center mx-auto">
                <Check size={24} aria-hidden={true} />
              </div>

              <div className="space-y-1.5">
                <h4 className="font-display font-bold text-[#142B45] text-lg">
                  Sample Tracing Inquiry Created
                </h4>
                <p className="text-sm text-[#475569] max-w-lg mx-auto leading-relaxed">
                  Fictional record <strong className="text-[#142B45]">{reportSuccess.name}</strong>{' '}
                  was added for this browser session only. Nothing was sent to an agency, saved to a
                  server, or encrypted.
                </p>
              </div>

              <div className="bg-white border border-slate-200 p-4 rounded-lg flex flex-col sm:flex-row items-center justify-center gap-6 max-w-md mx-auto">
                <div className="text-center sm:text-left">
                  <p className="text-xs text-[#475569] font-medium">Sample Case ID</p>
                  <p className="text-base font-mono font-semibold text-[#142B45] tabular-nums">
                    {reportSuccess.id}
                  </p>
                </div>
                <div className="w-px h-8 bg-slate-200 hidden sm:block" />
                <div className="text-center sm:text-left">
                  <p className="text-xs text-[#475569] font-medium">Demo PIN</p>
                  <p className="text-base font-mono font-semibold text-[#0F766E] tracking-widest tabular-nums">
                    {reportSuccess.pin}
                  </p>
                </div>
              </div>

              <p className="text-xs text-[#475569] max-w-md mx-auto leading-relaxed">
                You can view this sample inquiry immediately in Check Case Status. Refreshing the
                page clears all temporary session changes.
              </p>

              <div className="flex flex-wrap justify-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setLookupCaseId(reportSuccess.id);
                    setLookupPin(reportSuccess.pin);
                    setActiveSubTab('check');
                    setReportSuccess(null);
                  }}
                  className="min-h-[42px] px-5 py-2.5 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold rounded-lg text-sm transition-colors cursor-pointer"
                >
                  Open in Check Case Status
                </button>
                <button
                  type="button"
                  onClick={() => setReportSuccess(null)}
                  className="min-h-[42px] px-5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-[#142B45] font-semibold rounded-lg text-sm transition-colors cursor-pointer"
                >
                  Try Another Example
                </button>
              </div>
            </div>
          ) : (
            <form
              onSubmit={handleReportCaseSubmit}
              className="space-y-6 text-sm text-[#142B45]"
              id="public-intake-form"
            >
              <div className="p-4 bg-red-50 border border-[#B91C1C]/30 rounded-lg text-[#B91C1C] leading-relaxed text-xs sm:text-sm flex items-start gap-2.5">
                <AlertCircle size={17} className="shrink-0 mt-0.5" aria-hidden={true} />
                <p>
                  <strong className="font-semibold">Personal input is turned off:</strong> Do not
                  enter real names, phone numbers, locations, or identity documents. Choose one of
                  the fictional examples below to test the workflow.
                </p>
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="demo-intake-preset"
                  className="font-semibold text-[#142B45] block text-sm"
                >
                  Choose a Fictional Sample Profile
                </label>
                <select
                  id="demo-intake-preset"
                  value={selectedPresetId}
                  onChange={(e) => setSelectedPresetId(e.target.value)}
                  className="w-full min-h-[44px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45] font-medium text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E] focus:border-[#0F766E]"
                >
                  {DEMO_INTAKE_PRESETS.map((preset) => (
                    <option key={preset.presetId} value={preset.presetId}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-5 bg-[#F8FAFC] border border-slate-200 rounded-xl space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                  <h4 className="font-semibold text-[#142B45] text-sm">
                    Fictional Example Summary
                  </h4>
                  <span className="text-xs font-medium text-[#475569]">Read-only demo data</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
                  <div>
                    <span className="text-xs text-[#475569] block">Sample Label</span>
                    <span className="font-semibold text-[#142B45]">{activeIntakePreset.name}</span>
                  </div>
                  <div>
                    <span className="text-xs text-[#475569] block">Sample Age</span>
                    <span className="font-semibold text-[#142B45] tabular-nums">
                      {activeIntakePreset.age}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[#475569] block">Sample Gender</span>
                    <span className="font-semibold text-[#142B45]">
                      {activeIntakePreset.gender}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[#475569] block">Origin Region</span>
                    <span className="font-semibold text-[#142B45]">
                      {activeIntakePreset.countryOfOrigin}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[#475569] block">Sample Date</span>
                    <span className="font-semibold text-[#142B45] tabular-nums">
                      {activeIntakePreset.dateMissing}
                    </span>
                  </div>
                  <div>
                    <span className="text-xs text-[#475569] block">Inquirer Example</span>
                    <span className="font-semibold text-[#142B45]">
                      {activeIntakePreset.reporterName} ({activeIntakePreset.reporterRelation})
                    </span>
                  </div>
                  <div className="sm:col-span-3">
                    <span className="text-xs text-[#475569] block">Fictional Location</span>
                    <span className="font-medium text-[#142B45]">
                      {activeIntakePreset.lastKnownLocation}
                    </span>
                  </div>
                  <div className="sm:col-span-3">
                    <span className="text-xs text-[#475569] block">Fictional Context</span>
                    <span className="text-[#475569]">
                      {activeIntakePreset.reasonForSeparation}
                    </span>
                  </div>
                  <div className="sm:col-span-3">
                    <span className="text-xs text-[#475569] block">
                      Fictional Contact Placeholder
                    </span>
                    <span className="font-mono text-xs text-[#475569]">
                      {activeIntakePreset.reporterContact}
                    </span>
                  </div>
                  <div className="sm:col-span-3">
                    <span className="text-xs text-[#475569] block">Fictional Notes</span>
                    <span className="text-[#475569]">{activeIntakePreset.notes}</span>
                  </div>
                  <div className="sm:col-span-3">
                    <span className="text-xs text-[#475569] block">Sample Document Label</span>
                    <span className="font-mono text-xs text-[#475569]">
                      {activeIntakePreset.supportingDocumentName || 'None included in sample'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="bg-[#E8F1FA] p-4 rounded-lg space-y-2">
                <div className="flex items-start gap-3">
                  <input
                    required
                    type="checkbox"
                    id="explicit-public-consent"
                    checked={consentGiven}
                    onChange={(e) => setConsentGiven(e.target.checked)}
                    className="mt-1 w-4 h-4 accent-[#0F766E] rounded cursor-pointer shrink-0"
                  />
                  <label
                    htmlFor="explicit-public-consent"
                    className="text-xs sm:text-sm leading-relaxed cursor-pointer text-[#142B45]"
                  >
                    <strong className="font-semibold">Demonstration Acknowledgment:</strong> I
                    understand FL-Agent is an educational demonstration using fictional data on this
                    page only. No real case is filed, nothing is encrypted or sent to a server, and
                    no real agency receives this submission.
                  </label>
                </div>
                {formError && (
                  <p role="alert" className="text-[#B91C1C] text-xs font-semibold pl-7">
                    {formError}
                  </p>
                )}
              </div>

              <button
                type="submit"
                className="w-full min-h-[44px] px-5 py-3 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold rounded-lg text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F766E] focus-visible:ring-offset-2"
              >
                <Send size={16} aria-hidden={true} />
                <span>Create Demo Tracing Inquiry</span>
              </button>
            </form>
          )}
        </div>
      )}

      {/* 3. SAMPLE DOCUMENTS TAB (PREDEFINED LABELS ONLY) */}
      {activeSubTab === 'upload' && (
        <div
          className="bg-white rounded-xl border border-slate-200 p-6 sm:p-8 max-w-xl mx-auto space-y-6 animate-fade-in"
          id="standalone-uploader-section"
        >
          <div className="space-y-1.5 border-b border-slate-200 pb-4">
            <h3 className="font-display text-lg font-bold text-[#142B45] flex items-center gap-2">
              <FileText size={18} className="text-[#0F766E] shrink-0" aria-hidden={true} />
              <span>Sample Document Selection (Demo)</span>
            </h3>
            <p className="text-sm text-[#475569] leading-relaxed">
              Practice linking a sample document label to a fictional case. Real file uploads are
              disabled.
            </p>
          </div>

          <form
            onSubmit={handleDocUploadSubmit}
            className="space-y-4 text-sm"
            id="custom-document-upload-form"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="upload-case-id"
                  className="font-semibold text-[#142B45] text-xs block"
                >
                  Demo Case ID
                </label>
                <select
                  id="upload-case-id"
                  value={uploadCaseId}
                  onChange={(e) => setUploadCaseId(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg text-sm text-[#142B45] bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
                >
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.id} — {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="upload-pin" className="font-semibold text-[#142B45] text-xs block">
                  Demo PIN
                </label>
                <input
                  id="upload-pin"
                  required
                  type="password"
                  placeholder="e.g. 4029"
                  value={uploadPin}
                  onChange={(e) => setUploadPin(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg text-center font-mono tracking-widest text-sm text-[#142B45] bg-white focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
                />
              </div>
            </div>

            <div className="p-3.5 bg-[#E8F1FA] rounded-lg text-xs text-[#142B45] leading-relaxed">
              <strong className="font-semibold">Simulated Selection Only:</strong> No file upload or
              encryption happens here. Do not attempt to submit real passports, certificates, or
              photographs.
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="demo-doc-preset"
                className="font-semibold text-[#142B45] text-xs block"
              >
                Sample Document Label
              </label>
              <select
                id="demo-doc-preset"
                value={selectedDocLabel}
                onChange={(e) => setSelectedDocLabel(e.target.value)}
                className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45] font-mono text-xs focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
              >
                {DEMO_DOCUMENT_PRESETS.map((doc) => (
                  <option key={doc} value={doc}>
                    {doc}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="submit"
              disabled={isUploading}
              className="w-full min-h-[44px] px-5 py-2.5 bg-[#142B45] hover:bg-[#1D3C5E] disabled:opacity-60 text-white font-semibold rounded-lg text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              <Send size={15} aria-hidden={true} />
              <span>{isUploading ? 'Updating Sample Record...' : 'Attach Sample Label (Demo)'}</span>
            </button>
          </form>

          {uploadSuccessMsg && (
            <div
              role="status"
              className="p-3.5 bg-[#E8F1FA] border border-[#0F766E]/30 text-[#142B45] rounded-lg text-xs sm:text-sm flex items-start gap-2 leading-relaxed"
            >
              <CheckCircle2
                size={16}
                className="shrink-0 mt-0.5 text-[#0F766E]"
                aria-hidden={true}
              />
              <span>{uploadSuccessMsg}</span>
            </div>
          )}

          {uploadError && (
            <div
              role="alert"
              className="p-3.5 bg-red-50 border border-[#B91C1C]/30 text-[#B91C1C] rounded-lg font-medium text-xs sm:text-sm flex items-start gap-2 leading-relaxed"
            >
              <AlertCircle size={16} className="shrink-0 mt-0.5" aria-hidden={true} />
              <span>{uploadError}</span>
            </div>
          )}
        </div>
      )}

      {/* 4. DEMO SUPPORT CHANNELS TAB */}
      {activeSubTab === 'contact' && (
        <div
          className="grid grid-cols-1 md:grid-cols-2 gap-6 max-w-4xl mx-auto items-start animate-fade-in"
          id="support-liaison-channels"
        >
          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-[#142B45] flex items-center gap-2">
              <PhoneCall size={17} className="text-[#0F766E] shrink-0" aria-hidden={true} />
              <span>Sample Support Channels (Non-Operational)</span>
            </h3>
            <p className="text-sm text-[#475569] leading-relaxed">
              These fictional examples illustrate how contact slots look in a tracing portal.
              FL-Agent has no live phone line, radio desk, or emergency team.
            </p>

            <div className="space-y-3 pt-2 text-sm">
              <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-lg space-y-1">
                <p className="font-semibold text-[#142B45]">Demo Support Desk Alpha (Fictional)</p>
                <p className="text-xs text-[#475569]">
                  Placeholder entry only — does not represent a real shelter or office.
                </p>
                <p className="font-mono text-xs text-[#142B45] pt-1">
                  Station Label: DEMO-STATION-ALPHA
                </p>
              </div>

              <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-lg space-y-1">
                <p className="font-semibold text-[#142B45]">
                  Placeholder Telephone Slot (Not Dialable)
                </p>
                <p className="text-xs text-[#475569]">
                  No real phone number is provided in this educational prototype.
                </p>
                <p className="font-mono text-xs text-[#142B45] pt-1">
                  Label: DEMO-PHONE-PLACEHOLDER
                </p>
              </div>

              <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-lg space-y-1">
                <p className="font-semibold text-[#142B45]">
                  Placeholder Dispatch Channel (Non-Operational)
                </p>
                <p className="text-xs text-[#475569]">
                  No radio frequency, messaging bridge, or dispatch service is connected.
                </p>
                <p className="font-mono text-xs text-[#142B45] pt-1">
                  Label: DEMO-CHANNEL-SIM-001
                </p>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-6 space-y-4">
            <h3 className="font-display text-base font-bold text-[#142B45] flex items-center gap-2">
              <Send size={17} className="text-[#0F766E] shrink-0" aria-hidden={true} />
              <span>Preview a Support Request (Demo)</span>
            </h3>
            <p className="text-sm text-[#475569] leading-relaxed">
              Choose a fictional example below to preview submitting a support note. Free-text
              personal entry is disabled, and nothing is sent.
            </p>

            {contactSuccess && (
              <div
                role="status"
                className="p-4 bg-[#E8F1FA] border border-[#0F766E]/30 text-[#142B45] text-sm rounded-lg space-y-1"
              >
                <div className="flex items-center gap-2 font-semibold">
                  <CheckCircle2 size={16} className="text-[#0F766E] shrink-0" aria-hidden={true} />
                  <span>Demo Request Previewed</span>
                </div>
                <p className="text-xs text-[#475569] leading-relaxed">{contactSuccess}</p>
              </div>
            )}

            <form
              onSubmit={handleContactSubmit}
              className="space-y-4 text-sm"
              id="priority-ticket-form"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="demo-contact-preset"
                  className="font-semibold text-[#142B45] text-xs block"
                >
                  Choose Fictional Scenario
                </label>
                <select
                  id="demo-contact-preset"
                  value={selectedContactId}
                  onChange={(e) => setSelectedContactId(e.target.value)}
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg bg-white text-[#142B45] text-sm focus:outline-none focus:ring-2 focus:ring-[#0F766E]"
                >
                  {DEMO_CONTACT_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="p-4 bg-[#F8FAFC] border border-slate-200 rounded-lg space-y-2 text-xs text-[#475569]">
                <div className="flex justify-between items-center border-b border-slate-200 pb-2">
                  <span className="font-semibold text-[#142B45]">Sample Message Preview</span>
                  <span>Fictional demo only</span>
                </div>
                <p>
                  <strong className="text-[#142B45]">From:</strong> {activeContactPreset.sender}
                </p>
                <p>
                  <strong className="text-[#142B45]">Contact Label:</strong>{' '}
                  {activeContactPreset.contactLabel}
                </p>
                <p>
                  <strong className="text-[#142B45]">Subject:</strong> {activeContactPreset.subject}
                </p>
                <p className="leading-relaxed">
                  <strong className="text-[#142B45]">Message:</strong> "{activeContactPreset.message}"
                </p>
              </div>

              <button
                type="submit"
                className="w-full min-h-[44px] px-5 py-2.5 bg-[#0F766E] hover:bg-[#0D645D] text-white font-semibold text-sm rounded-lg transition-colors cursor-pointer"
              >
                Preview Support Request (Nothing Sent)
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 5. HOW FAMILY TRACING WORKS TAB */}
      {activeSubTab === 'works' && (
        <div
          className="bg-white rounded-xl border border-slate-200 p-6 sm:p-8 max-w-3xl mx-auto space-y-6 animate-fade-in"
          id="how-family-tracing-works"
        >
          <div className="space-y-1.5 pb-4 border-b border-slate-200">
            <h3 className="font-display text-lg font-bold text-[#142B45] flex items-center gap-2">
              <HelpCircle className="text-[#0F766E] shrink-0" size={18} aria-hidden={true} />
              <span>How Family Tracing Works (Educational Walkthrough)</span>
            </h3>
            <p className="text-sm text-[#475569]">
              A plain-language overview of how human-reviewed family tracing steps fit together using
              fictional examples.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
            <div className="space-y-5">
              <div className="flex gap-3.5">
                <span className="bg-[#E8F1FA] text-[#142B45] font-display font-bold rounded-lg w-8 h-8 flex items-center justify-center shrink-0 tabular-nums text-xs">
                  01
                </span>
                <div className="space-y-1">
                  <h4 className="font-semibold text-[#142B45]">Record Inquiry Details</h4>
                  <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                    Demonstrates organizing basic details and generating a reference ID and PIN.
                    Only fictional sample profiles are used here.
                  </p>
                </div>
              </div>

              <div className="flex gap-3.5">
                <span className="bg-[#E8F1FA] text-[#142B45] font-display font-bold rounded-lg w-8 h-8 flex items-center justify-center shrink-0 tabular-nums text-xs">
                  02
                </span>
                <div className="space-y-1">
                  <h4 className="font-semibold text-[#142B45]">Private Staff Review</h4>
                  <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                    Shows how trained reviewers examine case files separately from public pages so
                    personal details stay protected.
                  </p>
                </div>
              </div>
            </div>

            <div className="space-y-5">
              <div className="flex gap-3.5">
                <span className="bg-[#E8F1FA] text-[#142B45] font-display font-bold rounded-lg w-8 h-8 flex items-center justify-center shrink-0 tabular-nums text-xs">
                  03
                </span>
                <div className="space-y-1">
                  <h4 className="font-semibold text-[#142B45]">Four-Point Human Check</h4>
                  <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                    Potential matches are never confirmed automatically. Human reviewers complete all
                    four verification checks before any status update.
                  </p>
                </div>
              </div>

              <div className="flex gap-3.5">
                <span className="bg-[#E8F1FA] text-[#142B45] font-display font-bold rounded-lg w-8 h-8 flex items-center justify-center shrink-0 tabular-nums text-xs">
                  04
                </span>
                <div className="space-y-1">
                  <h4 className="font-semibold text-[#142B45]">Clear Status Updates</h4>
                  <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                    Families can check high-level progress notes using their case reference and PIN
                    during this temporary browser session.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-[#E8F1FA] p-4 rounded-lg flex items-start gap-3 text-xs sm:text-sm text-[#142B45]">
            <ShieldCheck size={18} className="text-[#0F766E] shrink-0 mt-0.5" aria-hidden={true} />
            <div className="space-y-1">
              <p className="font-semibold">Educational Scope Reminder</p>
              <p className="text-[#475569] leading-relaxed">
                FL-Agent is an independent educational prototype. It has no AI matching, no live
                database, and is not affiliated with any real humanitarian or emergency agency.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 6. PRIVACY & LIMITS TAB */}
      {activeSubTab === 'privacy' && (
        <div
          className="bg-white rounded-xl border border-slate-200 p-6 sm:p-8 max-w-3xl mx-auto space-y-6 animate-fade-in"
          id="privacy-accordions-hub"
        >
          <div className="space-y-1.5 pb-4 border-b border-slate-200">
            <p className="text-xs font-semibold text-[#0F766E]">
              Independent Prototype Disclosure
            </p>
            <h3 className="font-display text-lg font-bold text-[#142B45]">
              Privacy, Safety & Prototype Limitations
            </h3>
            <p className="text-sm text-[#475569]">
              Plain disclosure of what this educational demonstration does—and does not—provide.
            </p>
          </div>

          <div
            className="divide-y divide-slate-200 border border-slate-200 rounded-xl overflow-hidden bg-white"
            id="legal-accordions-group"
          >
            {privacyAccordions.map((pa, idx) => {
              const isSelected = activeAccIndex === idx;
              return (
                <div key={idx} className="bg-white">
                  <button
                    type="button"
                    aria-expanded={isSelected}
                    onClick={() => setActiveAccIndex(isSelected ? null : idx)}
                    className="w-full px-5 py-4 text-left font-semibold text-sm text-[#142B45] hover:bg-[#F8FAFC] flex justify-between items-center gap-3 cursor-pointer transition-colors"
                  >
                    <span>{pa.title}</span>
                    {isSelected ? (
                      <ChevronUp size={16} className="text-[#475569] shrink-0" aria-hidden={true} />
                    ) : (
                      <ChevronDown
                        size={16}
                        className="text-[#475569] shrink-0"
                        aria-hidden={true}
                      />
                    )}
                  </button>

                  {isSelected && (
                    <div className="px-5 pb-5 text-[#475569] leading-relaxed text-sm animate-fade-in">
                      {pa.text}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="bg-red-50 p-4 rounded-xl flex items-start gap-3 text-sm leading-relaxed border border-[#B91C1C]/30">
            <AlertCircle
              size={18}
              className="shrink-0 mt-0.5 text-[#B91C1C]"
              aria-hidden={true}
            />
            <div className="space-y-1">
              <p className="font-semibold text-[#B91C1C]">Important Technical Limitation</p>
              <p className="text-[#475569] text-xs sm:text-sm">
                This demonstration does <strong className="text-[#142B45]">not</strong> include
                server-side authentication, operational case storage, or encryption. Any old browser
                storage keys are cleared on startup. Never enter real personal details.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 7. ABOUT FL-AGENT TAB */}
      {activeSubTab === 'about' && (
        <div
          className="bg-white rounded-xl border border-slate-200 p-6 sm:p-8 max-w-3xl mx-auto space-y-6 animate-fade-in"
          id="about-humanitarian-commitment-section"
        >
          <div className="space-y-1.5 pb-4 border-b border-slate-200">
            <h3 className="font-display text-lg font-bold text-[#142B45] flex items-center gap-2">
              <Globe className="text-[#0F766E] shrink-0" size={18} aria-hidden={true} />
              <span>About FL-Agent & Humanitarian Principles</span>
            </h3>
            <p className="text-sm text-[#475569]">
              Educational purpose, independence, and human-first safeguards behind this prototype.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-sm">
            <div className="bg-[#F8FAFC] p-5 rounded-xl border border-slate-200 space-y-2">
              <h4 className="font-display font-bold text-[#142B45]">Educational Purpose</h4>
              <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                FL-Agent illustrates how digital tracing tools can prioritize clarity, consent,
                safeguarding, and human review using fictional placeholder records only.
              </p>
            </div>

            <div className="bg-[#F8FAFC] p-5 rounded-xl border border-slate-200 space-y-2">
              <h4 className="font-display font-bold text-[#142B45]">Current Implementation</h4>
              <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                Runs strictly in browser memory with predefined fictional cases and deterministic
                domain safety rules verified on the server test suite. No AI, database, or encryption
                is active.
              </p>
            </div>
          </div>

          <div className="bg-[#E8F1FA] p-5 rounded-xl space-y-2 text-sm">
            <h4 className="font-display font-bold text-[#142B45]">
              Independence & Non-Affiliation Statement
            </h4>
            <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
              FL-Agent is an independent educational project. It is not affiliated with, endorsed
              by, replacing, or acting on behalf of any real humanitarian organization, national
              society, emergency agency, or government.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm pt-2">
            <div className="space-y-1.5">
              <h4 className="font-semibold text-[#142B45]">Human Oversight Always Comes First</h4>
              <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                Identity verification, consent checks, and family reunification decisions require
                trained human personnel—never automated confirmation.
              </p>
            </div>

            <div className="space-y-1.5">
              <h4 className="font-semibold text-[#142B45]">Fictional Data Containment</h4>
              <p className="text-[#475569] leading-relaxed text-xs sm:text-sm">
                Free-text personal forms and real file uploads remain disabled in this prototype to
                keep visitors from submitting real sensitive information.
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
