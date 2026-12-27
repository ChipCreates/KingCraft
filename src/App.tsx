/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { History, Settings } from 'lucide-react';
import { CliRunnerView } from './components/CliRunnerView';
import { EngineLabView } from './components/EngineLabView';
import { HistoricGamesView } from './components/HistoricGamesView';
import { PlayBoardView } from './components/PlayBoardView';
import { RustSourceView } from './components/RustSourceView';
import { SettingsDrawer } from './components/SettingsDrawer';
import { TutorView } from './components/TutorView';
import { WORKSPACE_FILES } from './engine/rustFiles';
import { SettingsProvider } from './engine/settings';

type Tab = 'play' | 'historic' | 'tutor' | 'lab' | 'source';
type LabSubTab = 'engine' | 'cli';

const NAV_ITEMS: [Tab, string][] = [
  ['play', 'Play'],
  ['historic', 'Historic Games'],
  ['tutor', 'Tutor'],
  ['lab', 'Lab & CLI'],
  ['source', 'Rust Source'],
];

function AppShell() {
  const [activeTab, setActiveTab] = useState<Tab>('play');
  const [labSubTab, setLabSubTab] = useState<LabSubTab>('engine');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [archiveVersion, setArchiveVersion] = useState(0);
  const [profileVersion, setProfileVersion] = useState(0);

  const hasMoveHistory = activeTab === 'play' || activeTab === 'historic';

  const handleSelectTab = (tab: Tab) => {
    setActiveTab(tab);
    setMobileHistoryOpen(false);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A]">
      {/* Strict 3-zone Top Bar Contract (5 single-line nav links + utility icons) */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-[1320px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4 sm:gap-8">
          <button
            type="button"
            onClick={() => handleSelectTab('play')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            KingCraft
          </button>

          <nav className="flex items-center gap-4 sm:gap-6 overflow-x-auto text-sm font-medium">
            {NAV_ITEMS.map(([id, label]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectTab(id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-colors cursor-pointer ${
                    active
                      ? 'border-[#14532D] text-slate-900'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 shrink-0">
            {hasMoveHistory && (
              <button
                type="button"
                onClick={() => setMobileHistoryOpen((prev) => !prev)}
                aria-label="Toggle move history"
                title="Move history"
                className={`lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-md border transition-colors cursor-pointer ${
                  mobileHistoryOpen
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <History className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Open settings"
              title="Settings"
              className="inline-flex items-center justify-center w-9 h-9 rounded-md border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 max-w-[1320px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-7 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500 mb-1">
              Offline-first Sovereign Chess &amp; Tutor · MIT / CC BY-SA 4.0
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              {activeTab === 'play' && 'Play Offline & Read Your Opponent’s Plan'}
              {activeTab === 'historic' && 'Famous Games from Chess History'}
              {activeTab === 'tutor' && 'Chess Tutor — Four-Stage Core Curriculum'}
              {activeTab === 'lab' &&
                (labSubTab === 'engine'
                  ? 'Stateless Search & Separated Evaluation Lab'
                  : 'Command-Line Verification, Plan Audit & Self-Play')}
              {activeTab === 'source' && 'Rust Workspace Source & Architecture'}
            </h1>
          </div>

          <div className="text-xs text-slate-500 tabular-nums">
            {WORKSPACE_FILES.length} workspace files · Zero network calls · Zero accounts
          </div>
        </div>

        {activeTab === 'play' && (
          <PlayBoardView
            mobileHistoryOpen={mobileHistoryOpen}
            onCloseMobileHistory={() => setMobileHistoryOpen(false)}
            onOpenSettings={() => setSettingsOpen(true)}
            archiveVersion={archiveVersion}
          />
        )}

        {activeTab === 'historic' && (
          <HistoricGamesView
            mobileHistoryOpen={mobileHistoryOpen}
            onCloseMobileHistory={() => setMobileHistoryOpen(false)}
          />
        )}

        {activeTab === 'tutor' && (
          <TutorView
            onOpenSettings={() => setSettingsOpen(true)}
            profileVersion={profileVersion}
          />
        )}

        {activeTab === 'lab' && (
          <div className="space-y-5">
            <div className="inline-flex items-center p-1 bg-white border border-slate-200 rounded-md">
              <button
                type="button"
                onClick={() => setLabSubTab('engine')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  labSubTab === 'engine'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Engine Lab
              </button>
              <button
                type="button"
                onClick={() => setLabSubTab('cli')}
                className={`px-3.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  labSubTab === 'cli'
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                CLI Runner
              </button>
            </div>
            {labSubTab === 'engine' ? <EngineLabView /> : <CliRunnerView />}
          </div>
        )}

        {activeTab === 'source' && <RustSourceView />}
      </main>

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onGamesArchiveCleared={() => setArchiveVersion((v) => v + 1)}
        onProfileImported={() => setProfileVersion((v) => v + 1)}
      />
    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <AppShell />
    </SettingsProvider>
  );
}
