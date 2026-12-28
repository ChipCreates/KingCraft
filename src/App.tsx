/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lazy, memo, Suspense, useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  GraduationCap,
  History,
  Info,
  Lightbulb,
  Maximize2,
  Minimize2,
  Settings,
  Swords,
  Target,
  Terminal,
} from 'lucide-react';
import { PlayBoardView } from './components/PlayBoardView';

// Non-play views are code-split so first paint only ships the board.
const HistoricGamesView = memo(lazy(() =>
  import('./components/HistoricGamesView').then((m) => ({ default: m.HistoricGamesView }))
));
// Memoized so tab switches don't re-render the kept-alive board tree.
const PlayBoardViewMemo = memo(PlayBoardView);
const TutorView = lazy(() =>
  import('./components/TutorView').then((m) => ({ default: m.TutorView }))
);
const TrainView = lazy(() =>
  import('./components/TrainView').then((m) => ({ default: m.TrainView }))
);
const EngineLabView = lazy(() =>
  import('./components/EngineLabView').then((m) => ({ default: m.EngineLabView }))
);
const AnalysisView = lazy(() =>
  import('./components/AnalysisView').then((m) => ({ default: m.AnalysisView }))
);
const CliRunnerView = lazy(() =>
  import('./components/CliRunnerView').then((m) => ({ default: m.CliRunnerView }))
);
const RustSourceView = lazy(() =>
  import('./components/RustSourceView').then((m) => ({ default: m.RustSourceView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsDrawer').then((m) => ({ default: m.SettingsView }))
);
const AboutView = lazy(() =>
  import('./components/AboutView').then((m) => ({ default: m.AboutView }))
);
import { SettingsProvider } from './engine/settings';
import { engineWorkerClient } from './engine/workerClient';

type Tab = 'play' | 'historic' | 'tutor' | 'train' | 'lab' | 'settings' | 'about';
type LabSubTab = 'engine' | 'analysis' | 'cli' | 'source';

const CONTEXT_TIPS: Record<Tab, string> = {
  play: 'Tip: Toggle Arrows below the board or step through moves with ← / →',
  historic: 'Tip: Switch to Guess Move to test your tactical calculation on classic games',
  tutor: 'Tip: Confidence calibration builds intuition for when to calculate deeper',
  train: 'Tip: Mistake cards repeat on a 1/3/7/21-day schedule until they stick',
  lab: 'Tip: Hover candidate moves in Engine Lab to inspect separated evaluation terms',
  settings: 'Sovereign offline mode · All preferences and games stay on this device',
  about: 'KingCraft · Sovereign offline chess — no ads, no accounts, no tracking',
};

function CoastalTwilightBackdrop() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1440 160"
      preserveAspectRatio="xMaxYMid slice"
      className="absolute inset-0 w-full h-full pointer-events-none select-none opacity-85"
    >
      <defs>
        <linearGradient id="kc-sky" x1="0" y1="0" x2="1" y2="0.4">
          <stop offset="0%" stopColor="#080D18" />
          <stop offset="45%" stopColor="#0E1A30" />
          <stop offset="78%" stopColor="#1B3054" />
          <stop offset="100%" stopColor="#263D62" />
        </linearGradient>
        <radialGradient id="kc-moon-glow" cx="84%" cy="34%" r="36%">
          <stop offset="0%" stopColor="#E5B84B" stopOpacity="0.34" />
          <stop offset="42%" stopColor="#9BB4D8" stopOpacity="0.16" />
          <stop offset="100%" stopColor="#080D18" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="kc-sea" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#080D18" />
          <stop offset="60%" stopColor="#10203B" />
          <stop offset="100%" stopColor="#193052" />
        </linearGradient>
      </defs>
      <rect width="1440" height="160" fill="url(#kc-sky)" />
      <rect width="1440" height="160" fill="url(#kc-moon-glow)" />
      {/* Subtle twilight stars on upper right */}
      <circle cx="960" cy="24" r="1.1" fill="#F2F5FA" fillOpacity="0.5" />
      <circle cx="1045" cy="18" r="1.4" fill="#FFF0C7" fillOpacity="0.65" />
      <circle cx="1125" cy="36" r="1" fill="#F2F5FA" fillOpacity="0.4" />
      <circle cx="1290" cy="22" r="1.2" fill="#FFF0C7" fillOpacity="0.55" />
      <circle cx="1370" cy="38" r="1" fill="#F2F5FA" fillOpacity="0.45" />
      {/* Soft twilight moon */}
      <circle cx="1212" cy="48" r="16" fill="#FFF0C7" fillOpacity="0.16" />
      <circle cx="1212" cy="48" r="9.5" fill="#F7DF9C" fillOpacity="0.6" />
      {/* Distant coastal headland silhouette */}
      <path
        d="M520 112 Q680 96 840 105 T1140 94 Q1290 88 1440 100 L1440 160 L520 160 Z"
        fill="#0D192D"
      />
      <path
        d="M780 118 Q960 104 1140 114 T1440 106 L1440 160 L780 160 Z"
        fill="url(#kc-sea)"
      />
      {/* Warm gold moonlight shimmer on coastal water */}
      <line x1="1172" y1="120" x2="1252" y2="120" stroke="#E5B84B" strokeOpacity="0.34" strokeWidth="1.5" strokeLinecap="round" />
      <line x1="1186" y1="128" x2="1238" y2="128" stroke="#E5B84B" strokeOpacity="0.24" strokeWidth="1.2" strokeLinecap="round" />
      <line x1="1196" y1="136" x2="1228" y2="136" stroke="#E5B84B" strokeOpacity="0.18" strokeWidth="1" strokeLinecap="round" />
      {/* Left readability scrim */}
      <rect width="1440" height="160" fill="url(#kc-sky)" fillOpacity="0.18" />
    </svg>
  );
}

function EngineUnavailableBanner() {
  const [, force] = useState(0);
  useEffect(() => engineWorkerClient.subscribe(() => force((n) => n + 1)), []);
  if (!engineWorkerClient.isUnavailable()) return null;
  return (
    <div role="alert" className="mx-auto max-w-6xl px-4 pt-3">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#9C6D16] bg-[#2A1E08] px-4 py-3 text-sm text-[#F7DF9C]">
        <span>
          The Rust/WASM chess engine could not start, so bot moves, hints, and analysis are
          unavailable. Your saved games are safe.
        </span>
        <button
          type="button"
          onClick={() => void engineWorkerClient.retryEngine()}
          className="rounded-lg bg-[#E5B84B] px-3 py-1.5 text-xs font-semibold text-[#1E1404] cursor-pointer"
        >
          Retry engine
        </button>
      </div>
    </div>
  );
}

function AppShell() {
  const [activeTab, setActiveTab] = useState<Tab>('play');
  // Keep-alive: Play/Historic stay mounted (hidden) after first visit so
  // returning doesn't pay board remount (~90-350ms on low-end Android).
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<Tab>>(() => new Set<Tab>(['play']));
  const [labSubTab, setLabSubTab] = useState<LabSubTab>('engine');
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);
  const [archiveVersion, setArchiveVersion] = useState(0);
  const [profileVersion, setProfileVersion] = useState(0);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const hasMoveHistory = activeTab === 'play' || activeTab === 'historic';

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked in embedded previews; fail silently.
    }
  };

  const handleSelectTab = useCallback((tab: Tab) => {
    setVisitedTabs((prev) => (prev.has(tab) ? prev : new Set(prev).add(tab)));
    setActiveTab(tab);
    setMobileHistoryOpen(false);
  }, []);
  const closeMobileHistory = useCallback(() => setMobileHistoryOpen(false), []);
  const openSettings = useCallback(() => handleSelectTab('settings'), [handleSelectTab]);

  return (
    <div className="min-h-screen flex flex-col bg-[#0B1220] text-[#F2F5FA]">
      {/* Atmospheric Royal Navy Coastal Twilight Header */}
      <header
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
        className="relative overflow-hidden bg-[#080D18] border-b border-[#2B3B59] shrink-0"
      >
        <CoastalTwilightBackdrop />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#080D18] via-[#080D18]/80 to-[#080D18]/25 pointer-events-none"
          aria-hidden="true"
        />

        {/* Brand & Utility Actions Row */}
        <div className="relative z-10 max-w-[1280px] mx-auto px-4 lg:px-6 pt-3 pb-2.5 lg:pt-4 lg:pb-3 flex items-center justify-between gap-4">
          <button
            type="button"
            onClick={() => handleSelectTab('play')}
            className="flex items-center gap-2.5 lg:gap-3 text-left group cursor-pointer"
          >
            <div className="w-10 h-10 lg:w-11 lg:h-11 rounded-lg bg-[#000B1D] border border-[#E5B84B]/55 overflow-hidden flex items-center justify-center shrink-0">
              <img
                src={`${import.meta.env.BASE_URL}pwa-192x192.png`}
                alt="KingCraft"
                className="w-full h-full object-cover"
              />
            </div>
            <div className="flex flex-col">
              <span className="font-display text-[26px] lg:text-[34px] leading-none text-[#F2F5FA] tracking-tight">
                KingCraft
              </span>
              <span className="text-xs font-semibold text-[#E5B84B] mt-0.5">
                Strategy in plain sight
              </span>
            </div>
          </button>

          <div className="flex items-center gap-2 shrink-0">
            {hasMoveHistory && (
              <button
                type="button"
                onClick={() => setMobileHistoryOpen((prev) => !prev)}
                aria-label="Toggle move history"
                title="Move history"
                className={`lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors cursor-pointer ${
                  mobileHistoryOpen
                    ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                    : 'bg-[#17243D]/90 border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D]'
                }`}
              >
                <History className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSelectTab(activeTab === 'about' ? 'play' : 'about')}
              aria-label="About KingCraft"
              title="About"
              className={`inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors cursor-pointer ${
                activeTab === 'about'
                  ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                  : 'bg-[#17243D]/90 border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D]'
              }`}
            >
              <Info className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => handleSelectTab(activeTab === 'settings' ? 'play' : 'settings')}
              aria-label="Settings"
              title="Settings"
              className={`inline-flex items-center justify-center w-10 h-10 rounded-lg border transition-colors cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                  : 'bg-[#17243D]/90 border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#1E2E4D]'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Desktop Folder-Style Primary Tabs (4 working workspaces) */}
        <nav
          aria-label="Primary navigation"
          className="hidden lg:grid relative z-10 max-w-[1280px] mx-auto px-6 grid-cols-5 gap-2"
        >
          {(
            [
              { id: 'play', label: 'Play', Icon: Swords },
              { id: 'historic', label: 'Historic Games', Icon: BookOpen },
              { id: 'tutor', label: 'Learn', Icon: GraduationCap },
              { id: 'train', label: 'Train', Icon: Target },
              { id: 'lab', label: 'Engine Lab', Icon: Terminal },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSelectTab(id)}
                className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-t-lg border-t border-x transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#111B2E]/95 border-[#E5B84B]/60 border-b-2 border-b-[#E5B84B] text-[#E5B84B]'
                    : 'bg-[#080D18]/75 border-[#2B3B59]/60 text-[#B4C0D4] hover:text-[#F2F5FA] hover:bg-[#111B2E]/60'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-sm font-semibold">{label}</span>
              </button>
            );
          })}
        </nav>

        {/* Mobile Segmented Folder Tabs (all 5 primary workspaces) */}
        <nav
          aria-label="Game modes"
          className="lg:hidden relative z-10 px-2 grid grid-cols-5 gap-1"
        >
          {(
            [
              { id: 'play', label: 'Play', title: 'Play', Icon: Swords },
              { id: 'historic', label: 'Historic', title: 'Historic Games', Icon: BookOpen },
              { id: 'tutor', label: 'Learn', title: 'Learn', Icon: GraduationCap },
              { id: 'train', label: 'Train', title: 'Train', Icon: Target },
              { id: 'lab', label: 'Lab', title: 'Engine Lab', Icon: Terminal },
            ] as const
          ).map(({ id, label, title, Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                title={title}
                aria-current={active ? 'page' : undefined}
                onClick={() => handleSelectTab(id)}
                className={`flex items-center justify-center gap-1 py-2 px-1 rounded-t-lg border-t border-x transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#111B2E]/95 border-[#E5B84B]/60 border-b-2 border-b-[#E5B84B] text-[#E5B84B]'
                    : 'bg-[#080D18]/75 border-[#2B3B59]/60 text-[#B4C0D4]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span className="text-[11px] font-semibold">{label}</span>
              </button>
            );
          })}
        </nav>
      </header>

      {/* Main Content Stage */}
      <EngineUnavailableBanner />
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-2.5 sm:px-4 lg:px-6 pt-3 pb-[calc(4.75rem+env(safe-area-inset-bottom))] lg:py-4">
        <Suspense fallback={<div className="py-16 text-center text-sm text-[#B4C0D4]">Loading…</div>}>
        {visitedTabs.has('play') && (
          <div className={activeTab === 'play' ? undefined : 'hidden'} aria-hidden={activeTab !== 'play'}>
            <PlayBoardViewMemo
              mobileHistoryOpen={mobileHistoryOpen}
              onCloseMobileHistory={closeMobileHistory}
              onOpenSettings={openSettings}
              archiveVersion={archiveVersion}
            />
          </div>
        )}

        {visitedTabs.has('historic') && (
          <div className={activeTab === 'historic' ? undefined : 'hidden'} aria-hidden={activeTab !== 'historic'}>
            <Suspense fallback={<div className="py-16 text-center text-sm text-[#B4C0D4]">Loading…</div>}>
              <HistoricGamesView
                mobileHistoryOpen={mobileHistoryOpen}
                onCloseMobileHistory={closeMobileHistory}
              />
            </Suspense>
          </div>
        )}

        {activeTab === 'tutor' && (
          <TutorView
            onOpenSettings={() => handleSelectTab('settings')}
            profileVersion={profileVersion}
          />
        )}

        {activeTab === 'train' && <TrainView />}

        {activeTab === 'lab' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-4 py-3">
              <div className="inline-flex items-center p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg gap-1">
                {(
                  [
                    ['engine', 'Engine Lab'],
                    ['analysis', 'Analysis Board'],
                    ['cli', 'CLI Runner'],
                    ['source', 'Rust Source'],
                  ] as [LabSubTab, string][]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setLabSubTab(id)}
                    className={`px-3.5 py-1.5 text-xs font-semibold rounded transition-colors whitespace-nowrap cursor-pointer ${
                      labSubTab === id
                        ? 'bg-[#E5B84B] text-[#1E1404]'
                        : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <span className="text-xs text-[#B4C0D4]">
                Clean-room Rust &amp; TypeScript verification workbench · MIT License
              </span>
            </div>

            {labSubTab === 'engine' && <EngineLabView />}
            {labSubTab === 'analysis' && <AnalysisView />}
            {labSubTab === 'cli' && <CliRunnerView />}
            {labSubTab === 'source' && <RustSourceView />}
          </div>
        )}

        {activeTab === 'about' && <AboutView />}

        {activeTab === 'settings' && (
          <SettingsView
            onNavigate={(target) => handleSelectTab(target)}
            onGamesArchiveCleared={() => setArchiveVersion((v) => v + 1)}
            onProfileImported={() => setProfileVersion((v) => v + 1)}
          />
        )}
        </Suspense>
      </main>

      {/* Desktop Footer Bar */}
      <footer className="hidden lg:block bg-[#080D18] border-t border-[#2B3B59] shrink-0">
        <div className="max-w-[1280px] mx-auto px-6 py-2.5 flex items-center justify-between gap-4">
          <div className="text-xs font-semibold text-[#B4C0D4]">
            KingCraft · Offline MIT Chess &amp; Tutor
          </div>

          <div className="flex items-center gap-1.5 text-xs text-[#B4C0D4]">
            <Lightbulb className="w-3.5 h-3.5 text-[#E5B84B] shrink-0" />
            <span>{CONTEXT_TIPS[activeTab]}</span>
          </div>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] transition-colors cursor-pointer"
          >
            {isFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                Exit Fullscreen
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                Fullscreen
              </>
            )}
          </button>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Navigation Bar (5 Tabs) */}
      <nav
        aria-label="Mobile navigation"
        style={{ paddingBottom: 'max(0.35rem, env(safe-area-inset-bottom))' }}
        className="lg:hidden fixed bottom-0 inset-x-0 min-h-14 pt-1.5 bg-[#080D18] border-t border-[#2B3B59] grid grid-cols-5 z-30"
      >
        {(
          [
            { id: 'play', label: 'Play', Icon: Swords },
            { id: 'historic', label: 'Historic', Icon: BookOpen },
            { id: 'tutor', label: 'Learn', Icon: GraduationCap },
            { id: 'train', label: 'Train', Icon: Target },
            { id: 'settings', label: 'Settings', Icon: Settings },
          ] as const
        ).map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => handleSelectTab(id)}
              className={`flex flex-col items-center justify-center gap-0.5 transition-colors cursor-pointer ${
                active ? 'text-[#E5B84B]' : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span className="text-[11px] font-semibold leading-none">{label}</span>
            </button>
          );
        })}
      </nav>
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
