import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  RotateCcw,
  Shuffle,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { LEVELS, LevelId } from '../engine/opponent';
import { WORKSPACE_FILES } from '../engine/rustFiles';
import {
  BOARD_THEMES,
  BoardThemeId,
  ColorPreference,
  useAppSettings,
} from '../engine/settings';
import { clearSavedGames, loadSavedGames } from '../engine/storage';
import {
  exportTutorProfileJson,
  importTutorProfileJson,
  loadTutorProfile,
} from '../engine/tutorStore';

interface SettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  onGamesArchiveCleared?: () => void;
  onProfileImported?: () => void;
}

export const SettingsDrawer: React.FC<SettingsDrawerProps> = ({
  open,
  onClose,
  onGamesArchiveCleared,
  onProfileImported,
}) => {
  const { settings, updateSettings, resetSettings } = useAppSettings();
  const [confirmClearGames, setConfirmClearGames] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [savedCount, setSavedCount] = useState<number>(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSavedCount(loadSavedGames().length);
    setConfirmClearGames(false);
    setStatusMessage(null);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleExportProfile = () => {
    const profile = loadTutorProfile();
    const json = exportTutorProfileJson(profile);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `kingcraft-profile-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage('Exported offline profile backup JSON.');
  };

  const handleImportProfile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const raw = await file.text();
    const res = importTutorProfileJson(raw);
    if (res.ok) {
      onProfileImported?.();
      setStatusMessage('Imported profile backup successfully.');
    } else {
      setStatusMessage(res.error);
    }
    e.target.value = '';
  };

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
    a.download = 'kingcraft-workspace.txt';
    a.click();
    URL.revokeObjectURL(url);
    setStatusMessage(`Exported ${WORKSPACE_FILES.length} Rust workspace files.`);
  };

  const handleClearGames = () => {
    clearSavedGames();
    setSavedCount(0);
    setConfirmClearGames(false);
    onGamesArchiveCleared?.();
    setStatusMessage('Cleared local game archive on this device.');
  };

  const randomizeSeed = () => {
    const next = Math.floor(Math.random() * 900_000) + 100_000;
    updateSettings({ gameSeed: next });
  };

  const renderToggle = (
    label: string,
    description: string,
    checked: boolean,
    onChange: (next: boolean) => void
  ) => (
    <label className="flex items-start justify-between gap-4 py-2.5 cursor-pointer">
      <span className="space-y-0.5">
        <span className="block text-xs font-medium text-slate-900">{label}</span>
        <span className="block text-[11px] text-slate-500 leading-relaxed">{description}</span>
      </span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer mt-0.5 ${
          checked ? 'bg-[#14532D]' : 'bg-slate-300'
        }`}
      >
        <span
          className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-xs transform transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0'
          }`}
        />
      </button>
    </label>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-900/35"
      role="dialog"
      aria-modal="true"
      aria-label="KingCraft Settings"
      onClick={onClose}
    >
      <div
        className="w-full max-w-[420px] bg-white h-full border-l border-slate-200 flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4 shrink-0">
          <div>
            <h2 className="font-display text-base font-bold text-slate-900">Settings</h2>
            <p className="text-xs text-slate-500">
              Saved locally on your device · Zero network calls
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-2 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable settings body */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* 1. Board & Audio */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200">
              Board &amp; Audio
            </h3>

            <div className="space-y-2">
              <div className="text-xs font-medium text-slate-700">Board theme</div>
              <div className="grid grid-cols-3 gap-2">
                {(Object.keys(BOARD_THEMES) as BoardThemeId[]).map((themeId) => {
                  const t = BOARD_THEMES[themeId];
                  const active = settings.boardTheme === themeId;
                  return (
                    <button
                      key={themeId}
                      type="button"
                      onClick={() => updateSettings({ boardTheme: themeId })}
                      className={`p-2 rounded-md border text-left transition-colors cursor-pointer ${
                        active
                          ? 'border-[#14532D] bg-emerald-50/40'
                          : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="grid grid-cols-2 w-7 h-7 rounded-xs overflow-hidden border border-slate-300 mb-1.5">
                        <span className={t.light} />
                        <span className={t.dark} />
                        <span className={t.dark} />
                        <span className={t.light} />
                      </div>
                      <div className="text-[11px] font-medium text-slate-900 truncate">
                        {t.label.split(' ')[0]}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {renderToggle(
                'Sound effects',
                'Play subtle synthesized audio cues for moves, captures, checks, and game end.',
                settings.soundEnabled,
                (v) => updateSettings({ soundEnabled: v })
              )}
              {renderToggle(
                'Board coordinates',
                'Display rank numbers (1–8) and file letters (a–h) along the edges.',
                settings.showCoordinates,
                (v) => updateSettings({ showCoordinates: v })
              )}
              {renderToggle(
                'Legal move indicators',
                'Highlight legal target squares when a piece is selected.',
                settings.showLegalMoves,
                (v) => updateSettings({ showLegalMoves: v })
              )}
            </div>
          </section>

          {/* 2. Opponent & Game Defaults */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200">
              Opponent &amp; Game Defaults
            </h3>

            <div>
              <div className="text-xs font-medium text-slate-700 mb-1.5">Default side</div>
              <div className="grid grid-cols-3 gap-1.5">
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
                    className={`py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                      settings.defaultColor === val
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="block">
                <span className="text-xs font-medium text-slate-700 block mb-1.5">
                  Default opponent level
                </span>
                <select
                  value={settings.defaultLevelId}
                  onChange={(e) =>
                    updateSettings({ defaultLevelId: e.target.value as LevelId })
                  }
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900"
                >
                  {LEVELS.map((lvl) => (
                    <option key={lvl.id} value={lvl.id}>
                      {lvl.name} (~{lvl.estimatedElo} · {lvl.maxNodes.toLocaleString()} nodes)
                    </option>
                  ))}
                </select>
              </label>
              <p className="text-[11px] text-slate-500 mt-1 leading-relaxed">
                {LEVELS.find((l) => l.id === settings.defaultLevelId)?.description}
              </p>
            </div>

            <div className="flex items-end gap-2">
              <label className="flex-1 block">
                <span className="text-xs font-medium text-slate-700 block mb-1">
                  Game seed (exact deterministic replay)
                </span>
                <input
                  type="number"
                  min={0}
                  value={settings.gameSeed}
                  onChange={(e) =>
                    updateSettings({ gameSeed: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={randomizeSeed}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <Shuffle className="w-3.5 h-3.5" />
                Random
              </button>
            </div>

            {renderToggle(
              'Live-game confidence prompt',
              'Show the optional Low / Medium / High confidence bar beneath the board during play.',
              settings.showLiveConfidencePrompt,
              (v) => updateSettings({ showLiveConfidencePrompt: v })
            )}
          </section>

          {/* 3. Offline Data & Sovereign Backup */}
          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-900 pb-1.5 border-b border-slate-200">
              Offline Data &amp; Sovereign Export
            </h3>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              Your games, spaced reviews, plan confessions, and confidence calibration live strictly
              in local browser storage. Clearing browser data removes them—export backups anytime.
            </p>

            <div className="grid grid-cols-1 gap-2">
              <button
                type="button"
                onClick={handleExportProfile}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-800 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Tutor &amp; Calibration Profile (.json)
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-800 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                Import Profile Backup (.json)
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
                onClick={handleDownloadWorkspace}
                className="inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-800 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                Export Rust Workspace Source ({WORKSPACE_FILES.length} files)
              </button>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
              {!confirmClearGames ? (
                <button
                  type="button"
                  disabled={savedCount === 0}
                  onClick={() => setConfirmClearGames(true)}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-red-700 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Clear local games ({savedCount})
                </button>
              ) : (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-red-700 font-medium">Erase {savedCount} games?</span>
                  <button
                    type="button"
                    onClick={handleClearGames}
                    className="px-2.5 py-1 text-white bg-red-700 rounded hover:bg-red-800 cursor-pointer"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClearGames(false)}
                    className="px-2 py-1 text-slate-600 hover:text-slate-900 cursor-pointer"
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
                className="inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset defaults
              </button>
            </div>

            {statusMessage && (
              <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-700 flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-[#14532D] shrink-0" />
                <span>{statusMessage}</span>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
