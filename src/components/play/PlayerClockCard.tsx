import React from 'react';
import { Monitor } from 'lucide-react';
import { Color, PieceKind } from '../../engine/core';

const CAPTURE_GLYPHS: Record<PieceKind, string> = {
  q: '♛',
  r: '♜',
  b: '♝',
  n: '♞',
  p: '♟',
  k: '♚',
};

interface PlayerClockCardProps {
  title: string;
  subtitle?: string;
  sideColor: Color;
  isActiveTurn: boolean;
  clockText: string;
  clockPct: number;
  isLowTime?: boolean;
  isOpponent?: boolean;
  materialDiff: number;
  capturedPieces: PieceKind[];
}

export const PlayerClockCard: React.FC<PlayerClockCardProps> = ({
  title,
  subtitle,
  sideColor,
  isActiveTurn,
  clockText,
  clockPct,
  isLowTime = false,
  isOpponent = false,
  materialDiff,
  capturedPieces,
}) => (
  <div
    className={`bg-[#111B2E] border rounded-xl p-3.5 flex flex-col gap-2 transition-colors ${
      isActiveTurn ? 'border-[#E5B84B]' : 'border-[#2B3B59]'
    }`}
  >
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`w-3.5 h-3.5 rounded-full border shrink-0 ${
            sideColor === 'w'
              ? 'bg-[#F2F5FA] border-[#647696]'
              : 'bg-[#080D18] border-[#647696]'
          }`}
          aria-hidden="true"
        />
        {subtitle ? (
          <div className="min-w-0">
            <div className="text-sm font-semibold text-[#F2F5FA] leading-tight truncate">
              {title}
            </div>
            <div className="text-[11px] font-mono text-[#B4C0D4] tabular-nums truncate">
              {subtitle}
            </div>
          </div>
        ) : (
          <span className="text-sm font-semibold text-[#F2F5FA] truncate">{title}</span>
        )}
      </div>
      {materialDiff > 0 && (
        <span className="text-xs font-mono font-semibold text-[#E5B84B] tabular-nums">
          +{materialDiff}
        </span>
      )}
    </div>

    <div className="text-center py-0.5">
      <span
        className={`font-mono text-2xl font-medium tabular-nums ${
          isLowTime
            ? 'text-[#FFB4AB]'
            : isOpponent
              ? 'text-[#B4C0D4]'
              : 'text-[#F2F5FA]'
        }`}
      >
        {clockText}
      </span>
    </div>

    <div className="w-full h-1.5 rounded-full bg-[#25385C] overflow-hidden">
      <div
        className={`h-full rounded-full transition-all duration-150 ${
          isLowTime
            ? 'bg-[#BA1A1A]'
            : isOpponent
              ? 'bg-[#9BB4D8]'
              : 'bg-[#E5B84B]'
        }`}
        style={{ width: `${clockPct}%` }}
      />
    </div>

    {capturedPieces.length > 0 && (
      <div className="text-xs text-[#B4C0D4] tracking-tighter leading-none truncate">
        {capturedPieces.map((k, idx) => (
          <span key={idx}>{CAPTURE_GLYPHS[k]}</span>
        ))}
      </div>
    )}
  </div>
);

interface MobilePlayersClockStripProps {
  playerColor: Color;
  activeSeed: number;
  userMatDiff: number;
  userClockText: string;
  botClockText: string;
  userClockLow: boolean;
  isUserTurnActive: boolean;
  isBotTurnActive: boolean;
  botEstimatedElo: number;
}

export const MobilePlayersClockStrip: React.FC<MobilePlayersClockStripProps> = ({
  playerColor,
  activeSeed,
  userMatDiff,
  userClockText,
  botClockText,
  userClockLow,
  isUserTurnActive,
  isBotTurnActive,
  botEstimatedElo,
}) => (
  <section
    aria-label="Players and clocks"
    className="lg:hidden w-full grid grid-cols-[1fr_auto_auto_1fr] items-center gap-1.5 bg-[#111B2E] border border-[#2B3B59] rounded-xl px-2.5 py-2"
  >
    <div className="flex items-center gap-1.5 min-w-0">
      <span
        className={`w-5 h-5 rounded-full border shrink-0 flex items-center justify-center text-[10px] ${
          playerColor === 'w'
            ? 'bg-[#F2F5FA] text-[#191C19] border-[#647696]'
            : 'bg-[#080D18] text-[#F2F5FA] border-[#647696]'
        }`}
        aria-hidden="true"
      >
        ♟
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-[#F2F5FA] leading-tight truncate">
          You ({playerColor === 'w' ? 'White' : 'Black'})
        </p>
        <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4] truncate">
          {userMatDiff > 0 ? `+${userMatDiff}` : `Seed ${activeSeed}`}
        </p>
      </div>
    </div>

    <div
      className={`px-2 py-1 rounded text-center border ${
        isUserTurnActive
          ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
          : 'bg-[#080D18] border-[#2B3B59] text-[#B4C0D4]'
      }`}
    >
      <span
        className={`font-mono text-xs font-semibold tabular-nums leading-none ${
          userClockLow ? 'text-[#FFB4AB]' : ''
        }`}
      >
        {userClockText}
      </span>
    </div>

    <div
      className={`px-2 py-1 rounded text-center border ${
        isBotTurnActive
          ? 'bg-[#17243D] border-[#E5B84B] text-[#F2F5FA]'
          : 'bg-[#080D18] border-[#2B3B59] text-[#B4C0D4]'
      }`}
    >
      <span className="font-mono text-xs font-semibold tabular-nums leading-none">
        {botClockText}
      </span>
    </div>

    <div className="flex items-center justify-end gap-1.5 min-w-0">
      <div className="min-w-0 text-right">
        <p className="text-xs font-semibold text-[#F2F5FA] leading-tight truncate">Computer</p>
        <p className="font-mono text-[11px] tabular-nums text-[#B4C0D4] truncate">
          ~{botEstimatedElo}
        </p>
      </div>
      <div className="w-6 h-6 rounded bg-[#1E2E4D] border border-[#2B3B59] flex items-center justify-center shrink-0">
        <Monitor className="w-3.5 h-3.5 text-[#B4C0D4]" />
      </div>
    </div>
  </section>
);
