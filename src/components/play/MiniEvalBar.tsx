import React from 'react';

interface MiniEvalBarProps {
  /** Centipawn evaluation from White's perspective (+ favors White, - favors Black). */
  whiteCp: number;
}

export const MiniEvalBar: React.FC<MiniEvalBarProps> = ({ whiteCp }) => {
  // Smooth sigmoid-style clamping into [5%, 95%] for clean visual feedback
  const clamped = Math.max(-1000, Math.min(1000, whiteCp));
  const whitePct = Math.round(50 + 45 * Math.tanh(clamped / 400));
  const pawns = (whiteCp / 100).toFixed(1);
  const label = whiteCp > 0 ? `+${pawns}` : pawns;

  return (
    <div
      aria-label={`Static position evaluation ${label}`}
      className="w-full max-w-[560px] flex items-center gap-2.5 px-3 py-1.5 bg-[#111B2E] border border-[#2B3B59] rounded-lg"
    >
      <span className="font-mono text-[11px] font-semibold tabular-nums text-[#E5B84B] w-11 shrink-0">
        {label}
      </span>
      <div className="flex-1 h-2 rounded-full bg-[#080D18] border border-[#2B3B59] overflow-hidden flex">
        <div
          className="h-full bg-[#F2F5FA] transition-all duration-200"
          style={{ width: `${whitePct}%` }}
        />
      </div>
      <span className="text-[11px] text-[#B4C0D4] shrink-0">
        {Math.abs(whiteCp) < 35 ? 'Equal' : whiteCp > 0 ? 'White better' : 'Black better'}
      </span>
    </div>
  );
};
