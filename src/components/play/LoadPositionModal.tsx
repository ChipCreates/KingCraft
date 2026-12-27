import React, { useState } from 'react';
import { FileCode2, X } from 'lucide-react';
import { Color, START_FEN } from '../../engine/core';
import { ImportedPositionResult, importFenOrPgn } from '../../engine/pgnImport';

interface LoadPositionModalProps {
  currentFen: string;
  onLoad: (imported: Extract<ImportedPositionResult, { ok: true }>, playAs: Color | 'side-to-move') => void;
  onClose: () => void;
}

const SAMPLE_FENS: { label: string; fen: string }[] = [
  { label: 'Starting Position', fen: START_FEN },
  {
    label: 'Italian Middlegame',
    fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4',
  },
  {
    label: 'Lucena Endgame',
    fen: '1K1k4/1P6/8/8/8/8/r7/2R5 w - - 0 1',
  },
];

export const LoadPositionModal: React.FC<LoadPositionModalProps> = ({
  currentFen,
  onLoad,
  onClose,
}) => {
  const [tab, setTab] = useState<'fen' | 'pgn'>('fen');
  const [text, setText] = useState<string>(currentFen);
  const [playAs, setPlayAs] = useState<Color | 'side-to-move'>('side-to-move');
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const res = importFenOrPgn(text, tab);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setError(null);
    onLoad(res, playAs);
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Load FEN or PGN"
      className="fixed inset-0 z-50 bg-[#080D18]/80 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[480px] bg-[#111B2E] border border-[#2B3B59] rounded-xl p-5 space-y-4 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-[#2B3B59]">
          <div className="flex items-center gap-2">
            <FileCode2 className="w-4 h-4 text-[#E5B84B]" />
            <h2 className="text-sm font-semibold text-[#F2F5FA]">Load FEN / PGN</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-7 h-7 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] flex items-center justify-center cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#080D18] border border-[#2B3B59] rounded-lg">
          {(
            [
              ['fen', 'FEN Position'],
              ['pgn', 'PGN Game'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setTab(id);
                setError(null);
                setText(id === 'fen' ? currentFen : '');
              }}
              className={`flex-1 py-1.5 px-3 rounded text-xs font-semibold transition-colors cursor-pointer ${
                tab === id
                  ? 'bg-[#E5B84B] text-[#1E1404]'
                  : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'fen' && (
          <div className="flex flex-wrap gap-1.5">
            {SAMPLE_FENS.map((s) => (
              <button
                key={s.label}
                type="button"
                onClick={() => {
                  setText(s.fen);
                  setError(null);
                }}
                className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-[#17243D] border border-[#2B3B59] text-[#B4C0D4] hover:text-[#F2F5FA] hover:border-[#E5B84B] cursor-pointer"
              >
                {s.label}
              </button>
            ))}
          </div>
        )}

        <div className="space-y-1.5">
          <label htmlFor="kc-import-textarea" className="text-xs font-semibold text-[#B4C0D4]">
            {tab === 'fen' ? 'FEN String' : 'PGN Movetext (headers optional)'}
          </label>
          <textarea
            id="kc-import-textarea"
            rows={tab === 'fen' ? 2 : 5}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              if (error) setError(null);
            }}
            placeholder={
              tab === 'fen'
                ? 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
                : '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'
            }
            className="w-full p-2.5 text-xs font-mono bg-[#080D18] border border-[#2B3B59] rounded-lg text-[#F2F5FA] placeholder:text-[#647696] focus:outline-none focus:border-[#E5B84B]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[#B4C0D4] font-medium">Play as:</span>
          <div className="inline-flex p-0.5 bg-[#080D18] border border-[#2B3B59] rounded-lg gap-0.5">
            {(
              [
                ['side-to-move', 'Side to Move'],
                ['w', 'White'],
                ['b', 'Black'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setPlayAs(val)}
                className={`px-2.5 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                  playAs === val
                    ? 'bg-[#E5B84B] text-[#1E1404]'
                    : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="p-2.5 rounded-lg bg-[#93000A]/30 border border-[#FFB4AB]/50 text-xs text-[#FFB4AB]">
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-xs font-semibold text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-4 py-2 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] text-xs font-semibold cursor-pointer"
          >
            Load Position
          </button>
        </div>
      </form>
    </div>
  );
};
