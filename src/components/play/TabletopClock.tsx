import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, ArrowUpDown, Box } from 'lucide-react';
import { Color } from '../../engine/core';
import { playChessSound } from '../../engine/sound';
import { useAppSettings } from '../../engine/settings';
import { formatChessClock } from '../../hooks/useChessGame';

const ChessClock3D = lazy(() =>
  import('./ChessClock3D').then((m) => ({ default: m.ChessClock3D }))
);

interface ClockPreset {
  id: string;
  label: string;
  initialMs: number;
  incrementMs: number;
}

const CLOCK_PRESETS: ClockPreset[] = [
  { id: '1-0', label: '1+0', initialMs: 60_000, incrementMs: 0 },
  { id: '3-2', label: '3+2', initialMs: 180_000, incrementMs: 2_000 },
  { id: '5-3', label: '5+3', initialMs: 300_000, incrementMs: 3_000 },
  { id: '10-5', label: '10+5', initialMs: 600_000, incrementMs: 5_000 },
  { id: '15-10', label: '15+10', initialMs: 900_000, incrementMs: 10_000 },
  { id: '30-0', label: '30+0', initialMs: 1_800_000, incrementMs: 0 },
];

export const TabletopClock: React.FC = () => {
  const { settings } = useAppSettings();
  const [preset, setPreset] = useState<ClockPreset>(CLOCK_PRESETS[2]); // 5+3 default
  const [whiteMs, setWhiteMs] = useState<number>(CLOCK_PRESETS[2].initialMs);
  const [blackMs, setBlackMs] = useState<number>(CLOCK_PRESETS[2].initialMs);
  const [activeSide, setActiveSide] = useState<Color | null>(null);
  const [paused, setPaused] = useState<boolean>(false);
  const [flaggedSide, setFlaggedSide] = useState<Color | null>(null);
  const [whiteMoves, setWhiteMoves] = useState<number>(0);
  const [blackMoves, setBlackMoves] = useState<number>(0);
  const [topColor, setTopColor] = useState<Color>('b');
  const [clockView, setClockView] = useState<'2d' | '3d'>(() => settings.boardView);

  const soundRef = useRef(settings.soundEnabled);
  soundRef.current = settings.soundEnabled;

  useEffect(() => {
    if (!activeSide || paused || flaggedSide) return;
    let last = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = Math.max(0, now - last);
      last = now;
      if (activeSide === 'w') {
        setWhiteMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) {
            setFlaggedSide('w');
            playChessSound('game-end', soundRef.current);
          }
          return next;
        });
      } else {
        setBlackMs((prev) => {
          const next = Math.max(0, prev - delta);
          if (next === 0) {
            setFlaggedSide('b');
            playChessSound('game-end', soundRef.current);
          }
          return next;
        });
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [activeSide, paused, flaggedSide]);

  const applyPreset = useCallback((nextPreset: ClockPreset) => {
    setPreset(nextPreset);
    setWhiteMs(nextPreset.initialMs);
    setBlackMs(nextPreset.initialMs);
    setActiveSide(null);
    setPaused(false);
    setFlaggedSide(null);
    setWhiteMoves(0);
    setBlackMoves(0);
  }, []);

  const handlePressSide = (side: Color) => {
    if (flaggedSide) return;
    // Before game starts, tapping either side starts the OTHER player's clock
    // (just like a physical chess clock: Black presses their button to start White).
    if (activeSide === null) {
      const nextActive: Color = side === 'w' ? 'b' : 'w';
      setActiveSide(nextActive);
      setPaused(false);
      playChessSound('move', soundRef.current);
      return;
    }
    if (paused) {
      setPaused(false);
      return;
    }
    if (activeSide !== side) return;

    if (side === 'w') {
      if (preset.incrementMs > 0) setWhiteMs((m) => m + preset.incrementMs);
      setWhiteMoves((c) => c + 1);
      setActiveSide('b');
    } else {
      if (preset.incrementMs > 0) setBlackMs((m) => m + preset.incrementMs);
      setBlackMoves((c) => c + 1);
      setActiveSide('w');
    }
    playChessSound('move', soundRef.current);
  };

  const renderClockButton = (side: Color, rotated: boolean) => {
    const isWhite = side === 'w';
    const ms = isWhite ? whiteMs : blackMs;
    const moves = isWhite ? whiteMoves : blackMoves;
    const isActive = activeSide === side && !paused && !flaggedSide;
    const isFlagged = flaggedSide === side;
    const isLow = ms > 0 && ms < 20_000;
    const canPress = !flaggedSide && (activeSide === null || paused || activeSide === side);

    return (
      <button
        type="button"
        onClick={() => handlePressSide(side)}
        disabled={!canPress}
        aria-label={`${isWhite ? 'White' : 'Black'} clock button, ${formatChessClock(ms, true)}`}
        className={`w-full min-h-[160px] sm:min-h-[200px] rounded-2xl border-2 p-5 flex flex-col items-center justify-center gap-2 transition-all select-none ${
          rotated ? 'rotate-180' : ''
        } ${
          isFlagged
            ? 'bg-[#3D1215] border-[#BA1A1A] text-[#FFB4AB]'
            : isActive
              ? 'bg-[#1D2D4D] border-[#E5B84B] text-[#F2F5FA] shadow-[0_0_24px_rgba(229,184,75,0.18)] cursor-pointer active:scale-[0.99]'
              : canPress
                ? 'bg-[#111B2E] border-[#2B3B59] text-[#B4C0D4] hover:border-[#647696] cursor-pointer active:scale-[0.99]'
                : 'bg-[#0C1424] border-[#1E2B44] text-[#647696] cursor-default'
        }`}
      >
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
          <span
            className={`w-3 h-3 rounded-full border ${
              isWhite ? 'bg-[#F2F5FA] border-[#647696]' : 'bg-[#080D18] border-[#647696]'
            }`}
          />
          <span>{isWhite ? 'White' : 'Black'}</span>
          <span className="font-mono text-[11px] opacity-75">· {moves} moves</span>
        </div>
        <div
          className={`font-mono text-5xl sm:text-6xl font-bold tabular-nums leading-none ${
            isLow && !isFlagged ? 'text-[#FFB4AB]' : ''
          }`}
        >
          {formatChessClock(ms, true)}
        </div>
        <div className="text-xs opacity-80">
          {isFlagged
            ? 'Time expired'
            : activeSide === null
              ? 'Tap to start opponent clock'
              : isActive
                ? 'Tap when move is complete'
                : paused
                  ? 'Paused — tap to resume'
                  : 'Waiting'}
        </div>
      </button>
    );
  };

  const bottomColor: Color = topColor === 'w' ? 'b' : 'w';

  return (
    <div className="w-full max-w-[540px] mx-auto flex flex-col gap-3">
      {/* Time-control presets + 2D/3D Clock toggle */}
      <div className="flex flex-wrap items-center justify-center gap-1.5 bg-[#111B2E] border border-[#2B3B59] rounded-xl p-2">
        {CLOCK_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => applyPreset(p)}
            className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold cursor-pointer transition-colors ${
              preset.id === p.id
                ? 'bg-[#E5B84B] text-[#1E1404]'
                : 'bg-[#17243D] text-[#B4C0D4] hover:text-[#F2F5FA]'
            }`}
          >
            {p.label}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setClockView((v) => (v === '2d' ? '3d' : '2d'))}
          aria-pressed={clockView === '3d'}
          className={`inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors border ${
            clockView === '3d'
              ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
              : 'bg-[#17243D] text-[#F2F5FA] border-[#2B3B59] hover:border-[#E5B84B]'
          }`}
        >
          <Box className="w-3.5 h-3.5" />
          {clockView === '3d' ? '3D Clock' : '3D'}
        </button>
      </div>

      {clockView === '3d' ? (
        <Suspense
          fallback={
            <div className="w-full h-[300px] rounded-2xl bg-[#111B2E] border border-[#2B3B59] flex items-center justify-center text-xs font-semibold text-[#E5B84B]">
              Loading 3D chess clock...
            </div>
          }
        >
          <ChessClock3D
            whiteMs={whiteMs}
            blackMs={blackMs}
            activeSide={activeSide}
            paused={paused}
            flaggedSide={flaggedSide}
            whiteMoves={whiteMoves}
            blackMoves={blackMoves}
            onPressSide={handlePressSide}
          />
        </Suspense>
      ) : (
        <>
          {/* Top player's clock (rotated 180° for across-the-table view) */}
          {renderClockButton(topColor, true)}
        </>
      )}

      {/* Center physical-clock control strip */}
      <div className="flex items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => setPaused((p) => !p)}
          disabled={!activeSide || Boolean(flaggedSide)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 cursor-pointer"
        >
          {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          {paused ? 'Resume' : 'Pause'}
        </button>
        <button
          type="button"
          onClick={() => applyPreset(preset)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset
        </button>
        <button
          type="button"
          onClick={() => setTopColor((c) => (c === 'w' ? 'b' : 'w'))}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#F2F5FA] hover:bg-[#1E2E4D] cursor-pointer"
        >
          <ArrowUpDown className="w-3.5 h-3.5" />
          Swap Sides
        </button>
      </div>

      {/* Bottom player's clock (2D mode only; 3D mode shows both side-by-side) */}
      {clockView === '2d' && renderClockButton(bottomColor, false)}
    </div>
  );
};
