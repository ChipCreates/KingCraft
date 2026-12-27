import React, { useId } from 'react';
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

export interface BoardArrow {
  from: number;
  to: number;
  kind?: 'gold' | 'threat';
}

interface ChessBoardProps {
  position: Position;
  legalMoves: Move[];
  selectedSquare: number | null;
  lastMove?: Move | null;
  highlightMove?: Move | null;
  arrows?: BoardArrow[];
  flipped?: boolean;
  onSquareClick?: (sq: number) => void;
  interactive?: boolean;
  maxWidthClass?: string;
  markedSquares?: Record<number, 'selected' | 'correct' | 'missed' | 'extra'>;
}

function StauntonPiece({ piece }: { piece: Piece }) {
  const isWhite = piece.color === 'w';
  const fill = isWhite ? '#FFFFFF' : '#191C19';
  const stroke = '#191C19';
  const detailStroke = isWhite ? '#191C19' : '#FFFFFF';
  const strokeWidth = isWhite ? 1.6 : 1.5;

  return (
    <svg
      viewBox="0 0 45 45"
      className="w-[82%] h-[82%] pointer-events-none select-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.22)]"
      aria-label={`${isWhite ? 'White' : 'Black'} ${piece.kind}`}
    >
      {piece.kind === 'k' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22.5 11.63V6M20 8h5" fill="none" />
          <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" />
          <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" />
          <path
            d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0M11.5 37c5.5-3 15.5-3 21 0"
            fill="none"
            stroke={detailStroke}
            strokeWidth={isWhite ? 1.3 : 1.1}
          />
        </g>
      )}
      {piece.kind === 'q' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="14" cy="9" r="2.5" />
          <circle cx="22.5" cy="8" r="2.5" />
          <circle cx="31" cy="9" r="2.5" />
          <circle cx="39" cy="12" r="2.5" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-13.5V25L7 14l2 12z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
          {!isWhite && (
            <path d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0" fill="none" stroke="#FFFFFF" strokeWidth="1" />
          )}
        </g>
      )}
      {piece.kind === 'r' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          {isWhite ? (
            <path d="M11 14h23" fill="none" />
          ) : (
            <path d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23" fill="none" stroke="#FFFFFF" strokeWidth="1" />
          )}
        </g>
      )}
      {piece.kind === 'b' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.5" />
          <path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" fill="none" stroke={detailStroke} strokeWidth="1.2" />
        </g>
      )}
      {piece.kind === 'n' && (
        <g fill={fill} stroke={stroke} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" />
          <path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" />
          <circle cx="15" cy="15.5" r="0.8" fill={detailStroke} stroke={detailStroke} />
        </g>
      )}
      {piece.kind === 'p' && (
        <path
          d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />
      )}
    </svg>
  );
}

export const ChessBoard: React.FC<ChessBoardProps> = ({
  position,
  legalMoves,
  selectedSquare,
  lastMove = null,
  highlightMove = null,
  arrows = [],
  flipped = false,
  onSquareClick,
  interactive = true,
  maxWidthClass = 'max-w-[540px]',
  markedSquares,
}) => {
  const { settings } = useAppSettings();
  const theme = BOARD_THEMES[settings.boardTheme];
  const uid = useId().replace(/:/g, '');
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

  const sqCenter = (sq: number) => {
    const fi = sqFile(sq);
    const ri = sqRank(sq);
    const col = flipped ? 7 - fi : fi;
    const row = flipped ? ri : 7 - ri;
    return { x: col * 100 + 50, y: row * 100 + 50 };
  };

  const hasCoords = settings.showCoordinates;

  return (
    <div
      className={`w-full ${maxWidthClass} ${theme.frameBg} border-2 ${theme.frameBorder} rounded-xl relative select-none ${
        hasCoords ? 'pt-2 pr-2 pb-5 pl-5 sm:pt-2.5 sm:pr-2.5 sm:pb-6 sm:pl-6' : 'p-2 sm:p-2.5'
      }`}
    >
      {/* External rim rank labels (1-8) */}
      {hasCoords && (
        <div
          className="absolute left-0.5 sm:left-1 top-2 sm:top-2.5 bottom-5 sm:bottom-6 w-4 flex flex-col justify-around items-center pointer-events-none"
          aria-hidden="true"
        >
          {ranks.map((r) => (
            <span
              key={r}
              className={`font-mono text-[10px] sm:text-[11px] font-medium leading-none ${theme.frameCoord}`}
            >
              {r + 1}
            </span>
          ))}
        </div>
      )}

      {/* External rim file labels (a-h) */}
      {hasCoords && (
        <div
          className="absolute left-5 sm:left-6 right-2 sm:right-2.5 bottom-0.5 sm:bottom-1 h-4 flex justify-around items-center pointer-events-none"
          aria-hidden="true"
        >
          {files.map((f) => (
            <span
              key={f}
              className={`font-mono text-[10px] sm:text-[11px] font-medium leading-none ${theme.frameCoord}`}
            >
              {String.fromCharCode(97 + f)}
            </span>
          ))}
        </div>
      )}

      {/* 8x8 Square Grid + Analysis Arrow SVG Overlay */}
      <div className={`relative w-full aspect-square rounded-[4px] overflow-hidden border ${theme.frameBorder}`}>
        <div className="grid grid-cols-8 grid-rows-8 w-full h-full" role="grid" aria-label="Chessboard">
          {ranks.map((rank) =>
            files.map((file) => {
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
              if (isPreview) bg = isLight ? 'bg-[#D4DF70]' : 'bg-[#A6B94E]';
              if (isSelected) bg = 'bg-[#E5B84B]';
              if (isCheckedKing) bg = 'bg-[#BA1A1A]';

              return (
                <button
                  key={sq}
                  type="button"
                  disabled={!interactive}
                  onClick={() => interactive && onSquareClick?.(sq)}
                  className={`relative flex items-center justify-center ${bg} focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E5B84B] ${
                    interactive ? 'cursor-pointer' : 'cursor-default'
                  }`}
                  aria-label={`${String.fromCharCode(97 + file)}${rank + 1}`}
                >
                  {piece && <StauntonPiece piece={piece} />}

                  {isTarget && !piece && (
                    <span className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full bg-[#191C19]/30 pointer-events-none" />
                  )}
                  {isTarget && piece && (
                    <span className="absolute inset-1 rounded-full border-[3px] border-[#191C19]/40 pointer-events-none" />
                  )}
                  {markedSquares?.[sq] && (
                    <span
                      className={`absolute inset-1 rounded-[3px] border-2 pointer-events-none ${
                        markedSquares[sq] === 'selected'
                          ? 'border-[#E5B84B] bg-[#E5B84B]/25'
                          : markedSquares[sq] === 'correct'
                            ? 'border-[#214728] bg-[#8BC38A]/35'
                            : markedSquares[sq] === 'missed'
                              ? 'border-[#E5B84B] bg-[#E5B84B]/35'
                              : 'border-[#BA1A1A] bg-[#BA1A1A]/30'
                      }`}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* SVG Arrow Overlay (gold plans/hints/key moves + crimson threats) */}
        {arrows.length > 0 && (
          <svg
            viewBox="0 0 800 800"
            className="absolute inset-0 w-full h-full pointer-events-none"
            aria-hidden="true"
          >
            <defs>
              <marker
                id={`arrow-gold-${uid}`}
                markerWidth="4"
                markerHeight="4"
                refX="2.5"
                refY="2"
                orient="auto"
              >
                <path d="M0,0 L4,2 L0,4 Z" fill="#E5B84B" fillOpacity="0.94" />
              </marker>
              <marker
                id={`arrow-threat-${uid}`}
                markerWidth="4"
                markerHeight="4"
                refX="2.5"
                refY="2"
                orient="auto"
              >
                <path d="M0,0 L4,2 L0,4 Z" fill="#BA1A1A" fillOpacity="0.88" />
              </marker>
            </defs>
            {arrows.map((a, idx) => {
              const p1 = sqCenter(a.from);
              const p2 = sqCenter(a.to);
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const len = Math.hypot(dx, dy) || 1;
              const x1 = p1.x + (dx / len) * 18;
              const y1 = p1.y + (dy / len) * 18;
              const x2 = p2.x - (dx / len) * 24;
              const y2 = p2.y - (dy / len) * 24;
              const isThreat = a.kind === 'threat';
              return (
                <line
                  key={`${a.from}-${a.to}-${idx}`}
                  x1={x1.toFixed(1)}
                  y1={y1.toFixed(1)}
                  x2={x2.toFixed(1)}
                  y2={y2.toFixed(1)}
                  stroke={isThreat ? '#BA1A1A' : '#E5B84B'}
                  strokeOpacity={isThreat ? 0.85 : 0.92}
                  strokeWidth="13"
                  strokeLinecap="round"
                  markerEnd={`url(#${isThreat ? `arrow-threat-${uid}` : `arrow-gold-${uid}`})`}
                />
              );
            })}
          </svg>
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
