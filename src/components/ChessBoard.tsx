import React from 'react';
import {
  inCheck,
  kingSquare,
  Move,
  Piece,
  Position,
  sqFile,
  sqRank,
} from '../engine/core';
import { BOARD_THEMES, useAppSettings } from '../engine/settings';

interface ChessBoardProps {
  position: Position;
  legalMoves: Move[];
  selectedSquare: number | null;
  lastMove?: Move | null;
  highlightMove?: Move | null;
  flipped?: boolean;
  onSquareClick?: (sq: number) => void;
  interactive?: boolean;
  maxWidthClass?: string;
  markedSquares?: Record<number, 'selected' | 'correct' | 'missed' | 'extra'>;
}

const PIECE_UNICODE: Record<string, string> = {
  wk: '♔',
  wq: '♕',
  wr: '♖',
  wb: '♗',
  wn: '♘',
  wp: '♙',
  bk: '♚',
  bq: '♛',
  br: '♜',
  bb: '♝',
  bn: '♞',
  bp: '♟',
};

function PieceGlyph({ piece }: { piece: Piece }) {
  const key = `${piece.color}${piece.kind}`;
  const glyph = PIECE_UNICODE[key];
  const isWhite = piece.color === 'w';
  return (
    <span
      aria-label={`${isWhite ? 'White' : 'Black'} ${piece.kind}`}
      className={`select-none leading-none text-[clamp(1.65rem,3vw,2.4rem)] transition-transform duration-150 ${
        isWhite
          ? 'text-[#FFFFFF] [text-shadow:0_1px_2px_rgba(15,23,42,0.85),0_0_1px_rgba(15,23,42,0.95)]'
          : 'text-[#111827] [text-shadow:0_1px_1px_rgba(255,255,255,0.35)]'
      }`}
    >
      {glyph}
    </span>
  );
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  position,
  legalMoves,
  selectedSquare,
  lastMove = null,
  highlightMove = null,
  flipped = false,
  onSquareClick,
  interactive = true,
  maxWidthClass = 'max-w-[440px]',
  markedSquares,
}) => {
  const { settings } = useAppSettings();
  const theme = BOARD_THEMES[settings.boardTheme];
  const checked = inCheck(position);
  const checkedKingSq = checked ? kingSquare(position, position.sideToMove) : -1;

  const targetSquares = new Set<number>();
  if (selectedSquare !== null) {
    for (const mv of legalMoves) {
      if (mv.from === selectedSquare) {
        targetSquares.add(mv.to);
      }
    }
  }

  const ranks = flipped ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const files = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  return (
    <div className={`w-full ${maxWidthClass} aspect-square border border-slate-300 rounded-md overflow-hidden bg-white select-none`}>
      <div className="grid grid-cols-8 grid-rows-8 w-full h-full">
        {ranks.map((rank, rVis) =>
          files.map((file, fVis) => {
            const sq = rank * 8 + file;
            const isLight = (file + rank) % 2 === 1;
            const piece = position.board[sq];
            const isSelected = selectedSquare === sq;
            const isTarget = settings.showLegalMoves && targetSquares.has(sq);
            const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
            const isPreview = highlightMove && (highlightMove.from === sq || highlightMove.to === sq);
            const isCheckedKing = sq === checkedKingSq;

            let bg = isLight ? theme.light : theme.dark;
            if (isLast) bg = isLight ? theme.lastLight : theme.lastDark;
            if (isPreview) bg = isLight ? 'bg-[#CFE3D4]' : 'bg-[#4E8560]';
            if (isSelected) bg = 'bg-[#D6C56A]';
            if (isCheckedKing) bg = 'bg-[#DC2626]/80';

            const coordColor = isLight ? theme.coordLight : theme.coordDark;

            return (
              <button
                key={sq}
                type="button"
                disabled={!interactive}
                onClick={() => interactive && onSquareClick?.(sq)}
                className={`relative flex items-center justify-center ${bg} focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-slate-900 ${
                  interactive ? 'cursor-pointer' : 'cursor-default'
                }`}
                aria-label={`${String.fromCharCode(97 + file)}${rank + 1}`}
              >
                {settings.showCoordinates && fVis === 0 && (
                  <span
                    className={`absolute top-0.5 left-1 text-[10px] font-mono font-semibold leading-none ${coordColor}`}
                  >
                    {rank + 1}
                  </span>
                )}
                {settings.showCoordinates && rVis === 7 && (
                  <span
                    className={`absolute bottom-0.5 right-1 text-[10px] font-mono font-semibold leading-none ${coordColor}`}
                  >
                    {String.fromCharCode(97 + file)}
                  </span>
                )}

                {piece && <PieceGlyph piece={piece} />}

                {isTarget && !piece && (
                  <span className="w-2.5 h-2.5 rounded-full bg-slate-900/30 pointer-events-none" />
                )}
                {isTarget && piece && (
                  <span className="absolute inset-1 rounded-full border-2 border-slate-900/45 pointer-events-none" />
                )}
                {markedSquares?.[sq] && (
                  <span
                    className={`absolute inset-1 rounded border-2 pointer-events-none ${
                      markedSquares[sq] === 'selected'
                        ? 'border-sky-600 bg-sky-500/20'
                        : markedSquares[sq] === 'correct'
                          ? 'border-[#14532D] bg-emerald-500/25'
                          : markedSquares[sq] === 'missed'
                            ? 'border-amber-600 bg-amber-500/25'
                            : 'border-red-600 bg-red-500/25'
                    }`}
                  />
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};

export function fileIndexToLetter(file: number): string {
  return String.fromCharCode(97 + file);
}

export function squareLabel(sq: number): string {
  return `${String.fromCharCode(97 + sqFile(sq))}${1 + sqRank(sq)}`;
}
