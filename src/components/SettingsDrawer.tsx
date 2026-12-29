import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Cpu,
  Download,
  GraduationCap,
  RotateCcw,
  Settings,
  Shuffle,
  Swords,
  Terminal,
  Trash2,
  Upload,
} from 'lucide-react';
import { LEVELS, LevelId, STYLES, StyleId } from '../engine/types';
import {
  BOARD_3D_MATERIALS,
  BOARD_THEMES,
  BoardThemeId,
  ColorPreference,
  DEFAULT_STUN_SERVER,
  PIECE_3D_MATERIALS,
  PIECE_3D_STYLES,
  TIME_CONTROLS,
  TimeControlId,
  useAppSettings,
} from '../engine/settings';
import {
  clearSavedGamesAsync,
  formatFullBackupJson,
  getSavedGamesCountAsync,
  importFullBackupJson,
  loadSavedGames,
  loadSavedGamesAsync,
} from '../engine/storage';
import { isValidIceServerUrl } from '../engine/remoteRtc';
import { loadTutorProfile } from '../engine/tutorStore';

export type SettingsNavTarget = 'play' | 'historic' | 'tutor' | 'lab' | 'settings';

interface SettingsViewProps {
  onNavigate?: (tab: SettingsNavTarget) => void;
  onGamesArchiveCleared?: () => void;
  onProfileImported?: () => void;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  onNavigate,
  onGamesArchiveCleared,
  onProfileImported,
}) => {
  const { settings, updateSettings, resetSettings } = useAppSettings();
  const [confirmClearGames, setConfirmClearGames] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState<number>(() => loadSavedGames().length);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let active = true;
    void getSavedGamesCountAsync().then((count) => {
      if (active) setSavedCount(count);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleExportProfile = async () => {
    const profile = loadTutorProfile();
    const games = await loadSavedGamesAsync();
    const json = formatFullBackupJson(profile, games);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kingcraft-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(
      `Exported offline backup JSON (profile + ${games.length} archived ${games.length === 1 ? 'game' : 'games'}).`
    );
  };

  const handleImportProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    const res = await importFullBackupJson(raw);
    if (res.ok) {
      const count = await getSavedGamesCountAsync();
      setSavedCount(count);
      onProfileImported?.();
      if (res.importedGames > 0) {
        onGamesArchiveCleared?.();
      }
      setStatusMessage(
        res.importedGames > 0
          ? `Imported profile + ${res.importedGames} archived ${res.importedGames === 1 ? 'game' : 'games'} successfully.`
          : 'Imported profile backup successfully.'
      );
    } else {
      setStatusMessage(res.error);
    }
    e.target.value = '';
  };

  const handleDownloadWorkspace = async () => {
    const { WORKSPACE_FILES } = await import('../engine/rustFiles');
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
    a.download = 'kingcraft-workspace.txt';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Exported ${WORKSPACE_FILES.length} Rust workspace files.`);
  };

  const handleClearGames = async () => {
    await clearSavedGamesAsync();
    setSavedCount(0);
    setConfirmClearGames(false);
    onGamesArchiveCleared?.();
    setStatusMessage('Cleared IndexedDB game archive on this device.');
  };

  const randomizeSeed = () => {
    const next = Math.floor(Math.random() * 900_000) + 100_000;
    updateSettings({ gameSeed: next });
  };

  const activeLevel = LEVELS.find((l) => l.id === settings.defaultLevelId) ?? LEVELS[1];

  const renderToggle = (
    label: string,
    description: string,
    checked: boolean,
    onChange: (next: boolean) => void
  ) => (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <div className="text-sm font-medium text-[#F2F5FA]">{label}</div>
        <div className="text-xs text-[#B4C0D4] leading-snug mt-0.5">{description}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`w-10 h-5 rounded-full p-0.5 flex items-center shrink-0 transition-colors cursor-pointer ${
          checked
            ? 'bg-[#E5B84B] justify-end'
            : 'bg-[#25385C] border border-[#2B3B59] justify-start'
        }`}
      >
        <span
          className={`w-4 h-4 rounded-full block ${
            checked ? 'bg-[#1E1404]' : 'bg-[#B4C0D4]'
          }`}
        />
      </button>
    </div>
  );

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[200px_minmax(0,1fr)] gap-5 items-start">
      {/* Desktop Left Workspace Navigation Column (Matches Stitch Settings Desktop) */}
      <aside aria-label="Workspace modes" className="hidden lg:flex flex-col gap-2.5">
        <button
          type="button"
          onClick={() => onNavigate?.('play')}
          className="w-full p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] text-[#F2F5FA] flex flex-col items-center text-center gap-1 hover:bg-[#17243D] transition-colors cursor-pointer"
        >
          <Swords className="w-5 h-5 text-[#9BB4D8]" />
          <span className="text-sm font-semibold">Play</span>
          <span className="text-xs text-[#B4C0D4] leading-tight">
            Play offline against KingCraft
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('historic')}
          className="w-full p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] text-[#F2F5FA] flex flex-col items-center text-center gap-1 hover:bg-[#17243D] transition-colors cursor-pointer"
        >
          <BookOpen className="w-5 h-5 text-[#9BB4D8]" />
          <span className="text-sm font-semibold">Historic</span>
          <span className="text-xs text-[#B4C0D4] leading-tight">
            Study classic master games
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate?.('tutor')}
          className="w-full p-4 rounded-xl bg-[#111B2E] border border-[#2B3B59] text-[#F2F5FA] flex flex-col items-center text-center gap-1 hover:bg-[#17243D] transition-colors cursor-pointer"
        >
          <GraduationCap className="w-5 h-5 text-[#9BB4D8]" />
          <span className="text-sm font-semibold">Learn</span>
          <span className="text-xs text-[#B4C0D4] leading-tight">
            Lessons &amp; calibration
          </span>
        </button>

        <div className="w-full p-4 rounded-xl bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] flex flex-col items-center text-center gap-1">
          <Settings className="w-5 h-5" />
          <span className="text-sm font-semibold">Settings</span>
          <span className="text-xs leading-tight opacity-85">
            Customize board &amp; engine
          </span>
        </div>
      </aside>

      {/* Main Settings Cards Grid */}
      <section aria-label="Settings panels" className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* 1. Board & Visuals */}
        <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 flex flex-col gap-4">
          <div className="flex items-center justify-between pb-2.5 border-b border-[#2B3B59]">
            <h1 className="text-base font-semibold text-[#F2F5FA]">Board &amp; Visuals</h1>
            <span className="text-xs font-semibold text-[#E5B84B]">
              {BOARD_THEMES[settings.boardTheme].shortLabel}
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-[#B4C0D4]">Board View</span>
            <div className="grid grid-cols-2 gap-2">
              {(['2d', '3d'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => updateSettings({ boardView: mode })}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    settings.boardView === mode
                      ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                      : 'bg-[#17243D] text-[#F2F5FA] border-[#2B3B59] hover:bg-[#1E2E4D]'
                  }`}
                >
                  {mode === '2d' ? 'Classic 2D' : 'Photoreal 3D (Blender)'}
                </button>
              ))}
            </div>
            <span className="text-xs font-semibold text-[#B4C0D4] pt-1">3D Board Material</span>
            <div className="grid grid-cols-5 gap-1.5">
              {BOARD_3D_MATERIALS.map((m) => {
                const active = settings.board3dMaterial === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateSettings({ board3dMaterial: m.id })}
                    className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#17243D] border-[#E5B84B]'
                        : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]'
                    }`}
                  >
                    <div
                      className="w-7 h-7 rounded-sm overflow-hidden grid grid-cols-2 grid-rows-2 border"
                      style={{ borderColor: m.frameSwatch }}
                    >
                      <span style={{ background: m.lightSwatch }} />
                      <span style={{ background: m.darkSwatch }} />
                      <span style={{ background: m.darkSwatch }} />
                      <span style={{ background: m.lightSwatch }} />
                    </div>
                    <span className={`text-[10px] font-semibold truncate w-full text-center ${active ? 'text-[#E5B84B]' : 'text-[#B4C0D4]'}`}>
                      {m.label}
                    </span>
                  </button>
                );
              })}
            </div>

            <span className="text-xs font-semibold text-[#B4C0D4] pt-1">3D Piece Style</span>
            <div className="grid grid-cols-3 gap-2">
              {PIECE_3D_STYLES.map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => updateSettings({ board3dPieceSet: st.id })}
                  className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    settings.board3dPieceSet === st.id
                      ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                      : 'bg-[#17243D] text-[#F2F5FA] border-[#2B3B59] hover:bg-[#1E2E4D]'
                  }`}
                >
                  {st.label}
                </button>
              ))}
            </div>

            <span className="text-xs font-semibold text-[#B4C0D4] pt-1">3D Piece Material</span>
            <div className="grid grid-cols-5 gap-1.5">
              {PIECE_3D_MATERIALS.map((pm) => {
                const active = settings.piece3dMaterial === pm.id;
                return (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => updateSettings({ piece3dMaterial: pm.id })}
                    className={`flex flex-col items-center gap-1 p-1.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#17243D] border-[#E5B84B]'
                        : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]'
                    }`}
                  >
                    <div className="flex items-center gap-0.5">
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/20"
                        style={{ background: pm.lightSwatch }}
                      />
                      <span
                        className="w-3.5 h-3.5 rounded-full border border-white/20"
                        style={{ background: pm.darkSwatch }}
                      />
                    </div>
                    <span className={`text-[10px] font-semibold truncate w-full text-center ${active ? 'text-[#E5B84B]' : 'text-[#B4C0D4]'}`}>
                      {pm.label}
                    </span>
                  </button>
                );
              })}
            </div>
            <span className="text-xs font-semibold text-[#B4C0D4] pt-1">2D Board Theme</span>
            <div className="grid grid-cols-3 gap-2">
              {(Object.keys(BOARD_THEMES) as BoardThemeId[]).map((themeId) => {
                const t = BOARD_THEMES[themeId];
                const active = settings.boardTheme === themeId;
                return (
                  <button
                    key={themeId}
                    type="button"
                    onClick={() => updateSettings({ boardTheme: themeId })}
                    className={`flex flex-col items-center gap-1.5 p-2.5 rounded-lg border transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#17243D] border-[#E5B84B]'
                        : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]'
                    }`}
                  >
                    <div className="w-9 h-9 rounded-sm overflow-hidden grid grid-cols-2 grid-rows-2 border border-[#3D2414]">
                      <span className={t.light} />
                      <span className={t.dark} />
                      <span className={t.dark} />
                      <span className={t.light} />
                    </div>
                    <span
                      className={`text-xs font-semibold ${
                        active ? 'text-[#E5B84B]' : 'text-[#B4C0D4]'
                      }`}
                    >
                      {t.shortLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="divide-y divide-[#2B3B59]">
            {renderToggle(
              'Show Coordinates (a–h, 1–8)',
              'Display file and rank labels along the walnut board frame.',
              settings.showCoordinates,
              (v) => updateSettings({ showCoordinates: v })
            )}
            {renderToggle(
              'Legal Move Indicators',
              'Highlight candidate target squares when selecting a piece.',
              settings.showLegalMoves,
              (v) => updateSettings({ showLegalMoves: v })
            )}
            {renderToggle(
              'Piece Glide Animations',
              'Smooth 125ms hardware-accelerated piece movement on replies and history steps.',
              settings.pieceAnimations,
              (v) => updateSettings({ pieceAnimations: v })
            )}
            {renderToggle(
              'Move Sound Effects',
              'Physical-modeled wooden placement, capture, castle, check, and game-end audio.',
              settings.soundEnabled,
              (v) => updateSettings({ soundEnabled: v })
            )}
          </div>
        </div>

        {/* 2. Opponent & Deterministic Engine */}
        <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 flex flex-col gap-4">
          <h2 className="text-base font-semibold text-[#F2F5FA] pb-2.5 border-b border-[#2B3B59]">
            Opponent &amp; Engine
          </h2>

          <div className="flex flex-col gap-2">
            <span className="text-xs font-semibold text-[#B4C0D4]">Default Side</span>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['w', 'White'],
                  ['b', 'Black'],
                  ['random', 'Random'],
                ] as [ColorPreference, string][]
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => updateSettings({ defaultColor: val })}
                  className={`py-2 px-3 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer ${
                    settings.defaultColor === val
                      ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                      : 'bg-[#17243D] text-[#F2F5FA] border-[#2B3B59] hover:bg-[#1E2E4D]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="kc-level-select" className="text-xs font-semibold text-[#B4C0D4]">
                Opponent Strength
              </label>
              <span className="font-mono text-xs tabular-nums text-[#E5B84B]">
                {activeLevel.name} (~{activeLevel.estimatedElo})
              </span>
            </div>
            <select
              id="kc-level-select"
              value={settings.defaultLevelId}
              onChange={(e) =>
                updateSettings({ defaultLevelId: e.target.value as LevelId })
              }
              className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
            >
              {LEVELS.map((lvl) => (
                <option key={lvl.id} value={lvl.id}>
                  {lvl.name} (~{lvl.estimatedElo} · {lvl.maxNodes.toLocaleString()} nodes)
                </option>
              ))}
            </select>
            <p className="text-xs text-[#B4C0D4] leading-relaxed">{activeLevel.description}</p>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="kc-style-select" className="text-xs font-semibold text-[#B4C0D4]">
                Opponent Personality
              </label>
            </div>
            <select
              id="kc-style-select"
              value={settings.botStyle}
              onChange={(e) => updateSettings({ botStyle: e.target.value as StyleId })}
              className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
            >
              {STYLES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} — {s.blurb}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-xs text-[#B4C0D4] pt-1">
              <input
                type="checkbox"
                checked={settings.premoveEnabled}
                onChange={(e) => updateSettings({ premoveEnabled: e.target.checked })}
              />
              Enable premoves (queue a move while KingCraft thinks)
            </label>
            <label className="flex items-center gap-2 text-xs text-[#B4C0D4]">
              <input
                type="checkbox"
                checked={settings.keyboardEntry}
                onChange={(e) => updateSettings({ keyboardEntry: e.target.checked })}
              />
              Keyboard move entry (SAN/UCI input under the board)
            </label>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="kc-timecontrol-select" className="text-xs font-semibold text-[#B4C0D4]">
                Time Control
              </label>
              <span className="font-mono text-xs tabular-nums text-[#E5B84B]">
                {TIME_CONTROLS[settings.timeControlId].shortLabel}
              </span>
            </div>
            <select
              id="kc-timecontrol-select"
              value={settings.timeControlId}
              onChange={(e) =>
                updateSettings({ timeControlId: e.target.value as TimeControlId })
              }
              className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
            >
              {(Object.keys(TIME_CONTROLS) as TimeControlId[]).map((id) => (
                <option key={id} value={id}>
                  {TIME_CONTROLS[id].label}
                </option>
              ))}
            </select>
            <p className="text-xs text-[#B4C0D4] leading-relaxed">
              Applies to new games. Timed modes enforce Fischer increment and FIDE flagging rules.
            </p>
          </div>

          <div className="flex items-end gap-2">
            <label className="flex-1 block">
              <span className="text-xs font-semibold text-[#B4C0D4] block mb-1.5">
                Deterministic Seed
              </span>
              <input
                type="number"
                min={0}
                value={settings.gameSeed}
                onChange={(e) =>
                  updateSettings({ gameSeed: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] tabular-nums focus:outline-none focus:border-[#E5B84B]"
              />
            </label>
            <button
              type="button"
              onClick={randomizeSeed}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded-lg hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5 text-[#E5B84B]" />
              Random
            </button>
          </div>

          <div className="pt-1 border-t border-[#2B3B59]">
            {renderToggle(
              'Live-Game Confidence Prompt',
              'Show the Low / Med / High confidence selector beneath the board during play.',
              settings.showLiveConfidencePrompt,
              (v) => updateSettings({ showLiveConfidencePrompt: v })
            )}
          </div>
        </div>

        {/* 3. Remote Play & Network Settings */}
        <div className="md:col-span-2 bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-[#2B3B59]">
            <div>
              <h2 className="text-base font-semibold text-[#F2F5FA]">
                Remote Play &amp; Network
              </h2>
              <p className="text-xs text-[#B4C0D4] mt-0.5 leading-relaxed">
                Play-by-link sends zero network requests. Live WebRTC play uses STUN only to
                discover your network address — the STUN server learns each player&apos;s IP
                address, never the moves.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                updateSettings({
                  remoteStunUrl: DEFAULT_STUN_SERVER,
                  remoteTurnUrl: '',
                  remoteTurnUsername: '',
                  remoteTurnCredential: '',
                })
              }
              className="text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
            >
              Reset network
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#B4C0D4]">
                STUN Server (default public)
              </span>
              <input
                type="text"
                value={settings.remoteStunUrl}
                onChange={(e) => updateSettings({ remoteStunUrl: e.target.value })}
                placeholder={DEFAULT_STUN_SERVER}
                className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
              />
              <span className="text-[11px] text-[#B4C0D4] block">
                {settings.remoteStunUrl.trim() && !isValidIceServerUrl(settings.remoteStunUrl) ? (
                  <span className="text-[#FFB4AB]">
                    Invalid scheme. Use <code>stun:</code> or <code>stuns:</code>.
                  </span>
                ) : (
                  'Replace or clear this if you want to avoid the default public STUN server.'
                )}
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#B4C0D4]">
                TURN Relay URL (optional, none by default)
              </span>
              <input
                type="text"
                value={settings.remoteTurnUrl}
                onChange={(e) => updateSettings({ remoteTurnUrl: e.target.value })}
                placeholder="turn:relay.example.com:3478"
                className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
              />
              <span className="text-[11px] text-[#B4C0D4] block">
                {settings.remoteTurnUrl.trim() && !isValidIceServerUrl(settings.remoteTurnUrl) ? (
                  <span className="text-[#FFB4AB]">
                    Invalid scheme. Use <code>turn:</code> or <code>turns:</code>.
                  </span>
                ) : (
                  'Only needed if a strict firewall blocks direct peer-to-peer connections.'
                )}
              </span>
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#B4C0D4]">
                TURN Username (optional)
              </span>
              <input
                type="text"
                value={settings.remoteTurnUsername}
                onChange={(e) => updateSettings({ remoteTurnUsername: e.target.value })}
                placeholder="Optional"
                className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-[#B4C0D4]">
                TURN Credential (optional)
              </span>
              <input
                type="password"
                value={settings.remoteTurnCredential}
                onChange={(e) => updateSettings({ remoteTurnCredential: e.target.value })}
                placeholder="Optional"
                className="w-full px-3 py-2 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] focus:outline-none focus:border-[#E5B84B]"
              />
              <span className="text-[11px] text-[#B4C0D4] block">
                Stored locally in browser storage on this device. Avoid entering on shared devices.
              </span>
            </label>
          </div>
        </div>

        {/* 4. Offline Data & Engine Workspace */}
        <div className="md:col-span-2 bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-lg bg-[#17243D] border border-[#2B3B59] flex items-center justify-center shrink-0">
                <Cpu className="w-5 h-5 text-[#E5B84B]" />
              </div>
              <div>
                <h2 className="text-base font-semibold text-[#F2F5FA]">
                  Offline Data &amp; Engine Workspace
                </h2>
                <p className="text-xs text-[#B4C0D4] mt-0.5 leading-relaxed">
                  KingCraft Clean-Room Alpha-Beta Engine (MIT) · All games, spaced reviews, and
                  evaluations stay on your device with zero network calls.
                </p>
              </div>
            </div>

            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('lab')}
                className="px-3.5 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Terminal className="w-4 h-4 text-[#E5B84B]" />
                Engine Lab &amp; Source
                <ChevronRight className="w-3.5 h-3.5 text-[#B4C0D4]" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <button
              type="button"
              onClick={() => void handleExportProfile()}
              className="py-2.5 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#E5B84B]/90 text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Export Backup (.json)
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="py-2.5 px-3 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-[#9BB4D8]" />
              Import Backup (.json)
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              onChange={handleImportProfile}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => {
                void handleDownloadWorkspace();
              }}
              className="py-2.5 px-3 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] text-xs font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-[#E5B84B]" />
              Export Rust Source
            </button>
          </div>

          <div className="pt-3 border-t border-[#2B3B59] flex flex-wrap items-center justify-between gap-3">
            {!confirmClearGames ? (
              <button
                type="button"
                disabled={savedCount === 0}
                onClick={() => setConfirmClearGames(true)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#FFB4AB] hover:underline disabled:opacity-40 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear Local Games ({savedCount})
              </button>
            ) : (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-[#FFB4AB] font-semibold">Erase {savedCount} saved games?</span>
                <button
                  type="button"
                  onClick={handleClearGames}
                  className="px-2.5 py-1 text-[#FFDAD6] bg-[#93000A] border border-[#FFB4AB]/40 rounded-lg font-semibold cursor-pointer"
                >
                  Confirm
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClearGames(false)}
                  className="px-2.5 py-1 text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                resetSettings();
                setStatusMessage('Settings restored to defaults.');
              }}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Defaults
            </button>
          </div>

          {statusMessage && (
            <div className="p-3 bg-[#080D18] border border-[#8BC38A]/50 rounded-lg text-xs text-[#F2F5FA] flex items-center gap-2">
              <Check className="w-4 h-4 text-[#8BC38A] shrink-0" />
              <span>{statusMessage}</span>
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
