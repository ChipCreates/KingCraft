/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useState } from 'react';
import { Download } from 'lucide-react';
import { ArchitectureView } from './components/ArchitectureView';
import { CliRunnerView } from './components/CliRunnerView';
import { EngineLabView } from './components/EngineLabView';
import { PlayBoardView } from './components/PlayBoardView';
import { RustSourceView } from './components/RustSourceView';
import { WORKSPACE_FILES } from './engine/rustFiles';

type Tab = 'play' | 'engine' | 'cli' | 'source' | 'architecture';

export default function App() {
  const [activeTab, setActiveTab] = useState<Tab>('play');

  const handleDownloadWorkspace = () => {
    const bundle = WORKSPACE_FILES.map(
      (f) =>
        `================================================================================\n` +
        `FILE: ${f.path}\n` +
        `================================================================================\n` +
        `${f.content}\n`
    ).join('\n');

    const blob = new Blob([bundle], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'kingcraft-phase3-workspace.txt';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-[#0F172A]">
      {/* Strict 3-zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-[1320px] mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <button
            type="button"
            onClick={() => setActiveTab('play')}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            KingCraft
          </button>

          <nav className="flex items-center gap-6 overflow-x-auto text-sm font-medium">
            {(
              [
                ['play', 'Play'],
                ['engine', 'Engine Lab'],
                ['cli', 'CLI Runner'],
                ['source', 'Rust Source'],
                ['architecture', 'Architecture'],
              ] as [Tab, string][]
            ).map(([id, label]) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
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

          <div className="shrink-0">
            <button
              type="button"
              onClick={handleDownloadWorkspace}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Rust Bundle
            </button>
          </div>
        </div>
      </header>

      {/* Main content */}
      <main className="flex-1 max-w-[1320px] w-full mx-auto px-6 py-7 space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="text-xs text-slate-500 mb-1">
              Phase 3 · Web Board, Calibrated Levels &amp; Web Worker Engine · Offline-first · MIT License
            </div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
              {activeTab === 'play' && 'Play Offline Against Calibrated Levels'}
              {activeTab === 'engine' && 'Stateless Search & Separated Evaluation Lab'}
              {activeTab === 'cli' && 'Command-Line Verification & Self-Play'}
              {activeTab === 'source' && 'Rust Workspace Source (Phases 1–3)'}
              {activeTab === 'architecture' && 'Workspace Architecture & Licensing Boundaries'}
            </h1>
          </div>

          <div className="text-xs text-slate-500 tabular-nums">
            {WORKSPACE_FILES.length} workspace files · Zero network calls · Zero accounts
          </div>
        </div>

        {activeTab === 'play' && <PlayBoardView />}
        {activeTab === 'engine' && <EngineLabView />}
        {activeTab === 'cli' && <CliRunnerView />}
        {activeTab === 'source' && <RustSourceView />}
        {activeTab === 'architecture' && <ArchitectureView />}
      </main>
    </div>
  );
}
