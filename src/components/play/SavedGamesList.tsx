import React, { useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import type { SavedGameRecord } from '../../engine/storage';

interface SavedGamesListProps {
  savedGames: SavedGameRecord[];
  onLoadForReview: (record: SavedGameRecord) => void;
}

export const SavedGamesList: React.FC<SavedGamesListProps> = ({
  savedGames,
  onLoadForReview,
}) => {
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyPgn = async (id: string, pgnText: string) => {
    await navigator.clipboard.writeText(pgnText);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 1500);
  };

  const downloadPgn = (pgnText: string, filename: string) => {
    const blob = new Blob([pgnText], { type: 'application/x-chess-pgn;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="p-4 space-y-3">
      <p className="text-xs text-[#B4C0D4] leading-relaxed">
        Finished games stay offline in IndexedDB on your device alongside their plan confession
        logs. Export full backups or clear storage in Settings.
      </p>

      {savedGames.length === 0 ? (
        <div className="p-5 border border-dashed border-[#2B3B59] rounded-md text-center text-xs text-[#B4C0D4]">
          No finished games saved yet. Complete or resign a game to archive it locally.
        </div>
      ) : (
        <div className="space-y-2">
          {savedGames.map((g) => (
            <div
              key={g.id}
              className="p-3 bg-[#080D18] border border-[#2B3B59] rounded-md flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#F2F5FA] truncate">
                  vs. {g.levelName} · {g.result}
                </div>
                <div className="text-[11px] text-[#B4C0D4] font-mono tabular-nums mt-0.5">
                  {g.termination} · {g.plies} plies · Seed {g.seed}
                </div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {g.sanMoves && g.sanMoves.length > 0 && (
                  <button
                    type="button"
                    onClick={() => onLoadForReview(g)}
                    className="px-2 py-1 text-[11px] font-semibold text-[#E5B84B] bg-[#17243D] border border-[#2B3B59] rounded hover:border-[#E5B84B] whitespace-nowrap cursor-pointer"
                  >
                    Review
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void copyPgn(g.id, g.pgn)}
                  className="p-1.5 text-[#B4C0D4] hover:text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded cursor-pointer"
                  aria-label="Copy PGN"
                >
                  {copiedId === g.id ? (
                    <Check className="w-3.5 h-3.5 text-[#8BC38A]" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => downloadPgn(g.pgn, `kingcraft-${g.levelId}-${g.seed}.pgn`)}
                  className="p-1.5 text-[#B4C0D4] hover:text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded cursor-pointer"
                  aria-label="Download PGN"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
