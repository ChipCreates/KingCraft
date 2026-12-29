import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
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

export type ArrowKind = 'gold' | 'threat' | 'green' | 'blue';

export interface BoardArrow {
  from: number;
  to: number;
  kind?: ArrowKind;
}

type AnnotationColor = 'gold' | 'green' | 'crimson' | 'blue';

interface UserArrow {
  from: number;
  to: number;
  color: AnnotationColor;
}

interface ActiveDragState {
  from: number;
  piece: Piece;
  pointerId: number;
  startX: number;
  startY: number;
  curX: number;
  curY: number;
  isTouch: boolean;
  dragging: boolean;
  hoverSq: number | null;
}

interface RightDragState {
  from: number;
  color: AnnotationColor;
}

interface ChessBoardProps {
  position: Position;
  legalMoves: Move[];
  selectedSquare: number | null;
  lastMove?: Move | null;
  highlightMove?: Move | null;
  arrows?: BoardArrow[];
  flipped?: boolean;
  rotateOppositePieces?: boolean;
  compactFrame?: boolean;
  onSquareClick?: (sq: number) => void;
  onPieceDrop?: (from: number, to: number) => void;
  interactive?: boolean;
  maxWidthClass?: string;
  markedSquares?: Record<number, 'selected' | 'correct' | 'missed' | 'extra'>;
}

const ANNOTATION_STROKE: Record<AnnotationColor, string> = {
  gold: '#E5B84B',
  green: '#8BC38A',
  crimson: '#BA1A1A',
  blue: '#64A6FA',
};

const ANNOTATION_HIGHLIGHT_CLASS: Record<AnnotationColor, string> = {
  gold: 'border-[#E5B84B] bg-[#E5B84B]/28',
  green: 'border-[#8BC38A] bg-[#8BC38A]/30',
  crimson: 'border-[#BA1A1A] bg-[#BA1A1A]/32',
  blue: 'border-[#64A6FA] bg-[#64A6FA]/28',
};

function pickAnnotationColor(e: React.PointerEvent): AnnotationColor {
  if (e.shiftKey) return 'green';
  if (e.altKey) return 'crimson';
  if (e.ctrlKey || e.metaKey) return 'blue';
  return 'gold';
}

function StauntonPiece({
  piece,
  className = 'w-[82%] h-[82%]',
}: {
  piece: Piece;
  className?: string;
}) {
  const isWhite = piece.color === 'w';
  const fill = isWhite ? '#FFFFFF' : '#191C19';
  const stroke = '#191C19';
  const detailStroke = isWhite ? '#191C19' : '#FFFFFF';
  const strokeWidth = isWhite ? 1.6 : 1.5;

  return (
    <svg
      viewBox="0 0 45 45"
      className={`${className} pointer-events-none select-none drop-shadow-[0_1px_1px_rgba(0,0,0,0.22)]`}
      aria-label={`${isWhite ? 'White' : 'Black'} ${piece.kind}`}
    >
      {piece.kind === 'k' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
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
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="6" cy="12" r="2.5" />
          <circle cx="14" cy="9" r="2.5" />
          <circle cx="22.5" cy="8" r="2.5" />
          <circle cx="31" cy="9" r="2.5" />
          <circle cx="39" cy="12" r="2.5" />
          <path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-13.5V25L7 14l2 12z" />
          <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" />
          {!isWhite && (
            <path
              d="M11.5 30c3.5-1 18.5-1 22 0M12 33.5c6-1 15-1 21 0"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="1"
            />
          )}
        </g>
      )}
      {piece.kind === 'r' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM11 14V9h4v2h5V9h5v2h5V9h4v5" />
          <path d="M34 14l-3 3H14l-3-3" />
          <path d="M31 17v12.5H14V17" />
          <path d="M31 29.5l1.5 2.5h-20l1.5-2.5" />
          {isWhite ? (
            <path d="M11 14h23" fill="none" />
          ) : (
            <path
              d="M12 35.5h21M13 31.5h19M14 29.5h17M14 16.5h17M11 14h23"
              fill="none"
              stroke="#FFFFFF"
              strokeWidth="1"
            />
          )}
        </g>
      )}
      {piece.kind === 'b' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.354.49-2.323.47-3-.5 1.354-1.94 3-2 3-2z" />
          <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z" />
          <circle cx="22.5" cy="8" r="2.5" />
          <path
            d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5"
            fill="none"
            stroke={detailStroke}
            strokeWidth="1.2"
          />
        </g>
      )}
      {piece.kind === 'n' && (
        <g
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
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

const ChessBoardInner: React.FC<ChessBoardProps> = ({
  position,
  legalMoves,
  selectedSquare,
  lastMove = null,
  highlightMove = null,
  arrows = [],
  flipped = false,
  rotateOppositePieces = false,
  compactFrame = false,
  onSquareClick,
  onPieceDrop,
  interactive = true,
  maxWidthClass = 'max-w-[540px]',
  markedSquares,
}) => {
  const topSideColor = flipped ? 'w' : 'b';
  const { settings } = useAppSettings();
  const theme = BOARD_THEMES[settings.boardTheme];
  const uid = useId().replace(/:/g, '');
  const gridContainerRef = useRef<HTMLDivElement | null>(null);

  // Pointer drag state (left-click / touch) + right-click analysis annotations
  const [drag, setDrag] = useState<ActiveDragState | null>(null);
  const [userArrows, setUserArrows] = useState<UserArrow[]>([]);
  const [userHighlights, setUserHighlights] = useState<Record<number, AnnotationColor>>({});
  const rightDragRef = useRef<RightDragState | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const skipGlideMoveRef = useRef<string | null>(null);

  // Clear right-click annotations when board position changes (new move or history step)
  useEffect(() => {
    setUserArrows([]);
    setUserHighlights({});
    setDrag(null);
  }, [position.hash, position.fullmoveNumber, position.sideToMove]);

  const checked = inCheck(position);
  const checkedKingSq = checked ? kingSquare(position, position.sideToMove) : -1;

  const activeSourceSq = drag?.dragging ? drag.from : selectedSquare;
  const targetSquares = useMemo(() => {
    const set = new Set<number>();
    if (activeSourceSq !== null) {
      for (const mv of legalMoves) {
        if (mv.from === activeSourceSq) {
          set.add(mv.to);
        }
      }
    }
    return set;
  }, [activeSourceSq, legalMoves]);

  const ranks = flipped ? [0, 1, 2, 3, 4, 5, 6, 7] : [7, 6, 5, 4, 3, 2, 1, 0];
  const files = flipped ? [7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7];

  const sqToGridColRow = useCallback(
    (sq: number) => {
      const fi = sqFile(sq);
      const ri = sqRank(sq);
      return {
        col: flipped ? 7 - fi : fi,
        row: flipped ? ri : 7 - ri,
      };
    },
    [flipped]
  );

  const clientPointToSquare = useCallback(
    (clientX: number, clientY: number): number | null => {
      const rect = gridContainerRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return null;
      const relX = clientX - rect.left;
      const relY = clientY - rect.top;
      if (relX < 0 || relY < 0 || relX >= rect.width || relY >= rect.height) return null;
      const col = Math.min(7, Math.max(0, Math.floor((relX / rect.width) * 8)));
      const row = Math.min(7, Math.max(0, Math.floor((relY / rect.height) * 8)));
      const file = flipped ? 7 - col : col;
      const rank = flipped ? row : 7 - row;
      return rank * 8 + file;
    },
    [flipped]
  );

  const sqCenter = (sq: number) => {
    const { col, row } = sqToGridColRow(sq);
    return { x: col * 100 + 50, y: row * 100 + 50 };
  };

  // Compute 125ms glide delta for the newly landed piece (skipping when just dropped via drag)
  const lastMoveKey = lastMove
    ? `${lastMove.from}-${lastMove.to}-${position.fullmoveNumber}-${position.sideToMove}`
    : null;
  const shouldGlide =
    settings.pieceAnimations &&
    lastMove !== null &&
    skipGlideMoveRef.current !== `${lastMove.from}-${lastMove.to}`;

  const glideStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (!shouldGlide || !lastMove) return undefined;
    const fromPos = sqToGridColRow(lastMove.from);
    const toPos = sqToGridColRow(lastMove.to);
    const dxPct = (fromPos.col - toPos.col) * 100;
    const dyPct = (fromPos.row - toPos.row) * 100;
    if (dxPct === 0 && dyPct === 0) return undefined;
    return {
      ['--kc-glide-x' as string]: `${dxPct}%`,
      ['--kc-glide-y' as string]: `${dyPct}%`,
    };
  }, [shouldGlide, lastMove, sqToGridColRow]);

  useEffect(() => {
    if (skipGlideMoveRef.current) {
      const id = window.setTimeout(() => {
        skipGlideMoveRef.current = null;
      }, 60);
      return () => window.clearTimeout(id);
    }
  }, [lastMoveKey]);

  const handleGridPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const sq = clientPointToSquare(e.clientX, e.clientY);
    if (sq === null) return;

    // Right-button analysis annotation start (works even when not your turn / in replay!)
    if (e.button === 2) {
      e.preventDefault();
      rightDragRef.current = { from: sq, color: pickAnnotationColor(e) };
      try {
        gridContainerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on synthetic events
      }
      return;
    }

    // Left-button or touch clears user annotations
    if (e.button === 0 || e.pointerType === 'touch') {
      if (userArrows.length > 0 || Object.keys(userHighlights).length > 0) {
        setUserArrows([]);
        setUserHighlights({});
      }
    }

    if (!interactive || (e.pointerType === 'mouse' && e.button !== 0)) return;

    const piece = position.board[sq];
    if (!piece) return;
    const hasLegal = legalMoves.some((m) => m.from === sq);
    if (!hasLegal) return;

    const rect = gridContainerRef.current?.getBoundingClientRect();
    if (!rect) return;

    setDrag({
      from: sq,
      piece,
      pointerId: e.pointerId,
      startX: e.clientX - rect.left,
      startY: e.clientY - rect.top,
      curX: e.clientX - rect.left,
      curY: e.clientY - rect.top,
      isTouch: e.pointerType === 'touch',
      dragging: false,
      hoverSq: sq,
    });
  };

  const dragFrameRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{ curX: number; curY: number; dragging: boolean; hoverSq: number | null; pointerId: number } | null>(null);

  const handleGridPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = gridContainerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const curX = e.clientX - rect.left;
    const curY = e.clientY - rect.top;
    const dist = Math.hypot(curX - drag.startX, curY - drag.startY);
    const dragThreshold = drag.isTouch ? 12 : 8;
    const wasAlreadyDragging = drag.dragging || Boolean(pendingDragRef.current?.dragging);
    const isDragging = wasAlreadyDragging || dist > dragThreshold;
    if (isDragging && !wasAlreadyDragging) {
      // Only capture the pointer once a real drag begins; capturing on pointerdown
      // retargets pointerup to the grid div and suppresses square button click events.
      try {
        gridContainerRef.current?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture errors on synthetic events
      }
    }
    const hoverSq = clientPointToSquare(e.clientX, e.clientY);

    // Coalesce pointermove bursts (touch can fire >60/s) into one render per frame.
    pendingDragRef.current = { curX, curY, dragging: isDragging, hoverSq, pointerId: e.pointerId };
    if (dragFrameRef.current === null) {
      dragFrameRef.current = window.requestAnimationFrame(() => {
        dragFrameRef.current = null;
        const pending = pendingDragRef.current;
        pendingDragRef.current = null;
        if (!pending) return;
        setDrag((prev) =>
          prev && prev.pointerId === pending.pointerId
            ? { ...prev, curX: pending.curX, curY: pending.curY, dragging: pending.dragging, hoverSq: pending.hoverSq }
            : prev
        );
      });
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    // Finish right-click analysis arrow or square highlight
    if (rightDragRef.current && (e.button === 2 || cancelled)) {
      const rDrag = rightDragRef.current;
      rightDragRef.current = null;
      if (!cancelled) {
        const toSq = clientPointToSquare(e.clientX, e.clientY);
        if (toSq !== null) {
          if (toSq === rDrag.from) {
            setUserHighlights((prev) => {
              const next = { ...prev };
              if (next[toSq] === rDrag.color) {
                delete next[toSq];
              } else {
                next[toSq] = rDrag.color;
              }
              return next;
            });
          } else {
            setUserArrows((prev) => {
              const idx = prev.findIndex((a) => a.from === rDrag.from && a.to === toSq);
              if (idx >= 0) {
                const existing = prev[idx];
                const filtered = prev.filter((_, i) => i !== idx);
                return existing.color === rDrag.color
                  ? filtered
                  : [...filtered, { from: rDrag.from, to: toSq, color: rDrag.color }];
              }
              return [...prev, { from: rDrag.from, to: toSq, color: rDrag.color }];
            });
          }
        }
      }
      return;
    }

    if (!drag || drag.pointerId !== e.pointerId) return;
    if (dragFrameRef.current !== null) {
      window.cancelAnimationFrame(dragFrameRef.current);
      dragFrameRef.current = null;
    }
    const pending = pendingDragRef.current;
    pendingDragRef.current = null;
    const wasDragging =
      drag.dragging || Boolean(pending && pending.pointerId === e.pointerId && pending.dragging);
    const active = drag;
    setDrag(null);

    try {
      if (gridContainerRef.current?.hasPointerCapture(e.pointerId)) {
        gridContainerRef.current.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore
    }

    if (cancelled || !wasDragging) return;

    suppressNextClickRef.current = true;
    window.setTimeout(() => {
      suppressNextClickRef.current = false;
    }, 80);

    const targetSq = clientPointToSquare(e.clientX, e.clientY);
    if (targetSq === null) return;

    // If the user lifted on the same square they started pressing (e.g. a touch tap
    // with slight jitter past the drag threshold), treat it as a tap/click selection
    // instead of swallowing it.
    if (targetSq === active.from) {
      onSquareClick?.(active.from);
      return;
    }

    const isLegalTarget = legalMoves.some((m) => m.from === active.from && m.to === targetSq);
    if (!isLegalTarget) return;

    skipGlideMoveRef.current = `${active.from}-${targetSq}`;

    if (onPieceDrop) {
      onPieceDrop(active.from, targetSq);
    } else if (onSquareClick) {
      if (selectedSquare !== active.from) {
        onSquareClick(active.from);
      }
      onSquareClick(targetSq);
    }
  };

  const hasCoords = settings.showCoordinates && !compactFrame;
  const boardRectWidth = gridContainerRef.current?.clientWidth ?? 0;
  const squareSizePx = boardRectWidth > 0 ? boardRectWidth / 8 : 56;

  // Combine engine/game arrows with user right-click analysis arrows
  const allArrows: { from: number; to: number; stroke: string; markerId: string; opacity: number }[] =
    useMemo(() => {
      const list: { from: number; to: number; stroke: string; markerId: string; opacity: number }[] =
        [];
      for (const a of arrows) {
        const kind = a.kind ?? 'gold';
        const colorKey: AnnotationColor =
          kind === 'threat'
            ? 'crimson'
            : kind === 'green'
              ? 'green'
              : kind === 'blue'
                ? 'blue'
                : 'gold';
        list.push({
          from: a.from,
          to: a.to,
          stroke: ANNOTATION_STROKE[colorKey],
          markerId: `arrow-${colorKey}-${uid}`,
          opacity: kind === 'threat' ? 0.85 : 0.92,
        });
      }
      for (const ua of userArrows) {
        list.push({
          from: ua.from,
          to: ua.to,
          stroke: ANNOTATION_STROKE[ua.color],
          markerId: `arrow-${ua.color}-${uid}`,
          opacity: 0.88,
        });
      }
      return list;
    }, [arrows, userArrows, uid]);

  return (
    <div
      className={`w-full ${maxWidthClass} ${theme.frameBg} ${
        compactFrame ? 'border rounded-md p-0.5' : 'border-2 rounded-xl'
      } ${theme.frameBorder} relative select-none ${
        compactFrame
          ? ''
          : hasCoords
            ? 'pt-2 pr-2 pb-5 pl-5 sm:pt-2.5 sm:pr-2.5 sm:pb-6 sm:pl-6'
            : 'p-2 sm:p-2.5'
      }`}
    >
      {/* External rim rank labels (1-8) */}
      {hasCoords && (
        <div
          className={`absolute flex flex-col justify-around items-center pointer-events-none ${
            compactFrame
              ? 'left-0 top-0.5 bottom-3.5 w-3.5'
              : 'left-0.5 sm:left-1 top-2 sm:top-2.5 bottom-5 sm:bottom-6 w-4'
          }`}
          aria-hidden="true"
        >
          {ranks.map((r) => (
            <span
              key={r}
              className={`font-mono font-medium leading-none ${
                compactFrame ? 'text-[9px]' : 'text-[10px] sm:text-[11px]'
              } ${theme.frameCoord}`}
            >
              {r + 1}
            </span>
          ))}
        </div>
      )}

      {/* External rim file labels (a-h) */}
      {hasCoords && (
        <div
          className={`absolute flex justify-around items-center pointer-events-none ${
            compactFrame
              ? 'left-3.5 right-0.5 bottom-0 h-3.5'
              : 'left-5 sm:left-6 right-2 sm:right-2.5 bottom-0.5 sm:bottom-1 h-4'
          }`}
          aria-hidden="true"
        >
          {files.map((f) => (
            <span
              key={f}
              className={`font-mono font-medium leading-none ${
                compactFrame ? 'text-[9px]' : 'text-[10px] sm:text-[11px]'
              } ${theme.frameCoord}`}
            >
              {String.fromCharCode(97 + f)}
            </span>
          ))}
        </div>
      )}

      {/* 8x8 Square Grid + Floating Drag Piece + Analysis Arrow SVG Overlay */}
      <div
        ref={gridContainerRef}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={handleGridPointerDown}
        onPointerMove={handleGridPointerMove}
        onPointerUp={(e) => finishPointer(e, false)}
        onPointerCancel={(e) => finishPointer(e, true)}
        className={`relative w-full aspect-square rounded-[4px] overflow-hidden border ${theme.frameBorder} touch-none`}
      >
        <div
          className="grid grid-cols-8 grid-rows-8 w-full h-full"
          role="grid"
          aria-label="Chessboard"
        >
          {ranks.map((rank) =>
            files.map((file) => {
              const sq = rank * 8 + file;
              const isLight = (file + rank) % 2 === 1;
              const piece = position.board[sq];
              const isSelected = selectedSquare === sq || (drag?.dragging && drag.from === sq);
              const isTarget = settings.showLegalMoves && targetSquares.has(sq);
              const isLast = lastMove && (lastMove.from === sq || lastMove.to === sq);
              const isPreview =
                highlightMove && (highlightMove.from === sq || highlightMove.to === sq);
              const isCheckedKing = sq === checkedKingSq;
              const isDragOrigin = Boolean(drag?.dragging && drag.from === sq);
              const isDragHoverTarget = Boolean(
                drag?.dragging && drag.hoverSq === sq && targetSquares.has(sq)
              );
              const isLandedGlide = Boolean(
                shouldGlide && lastMove && lastMove.to === sq && glideStyle
              );
              const userHl = userHighlights[sq];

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
                  onClick={() => {
                    if (suppressNextClickRef.current) return;
                    if (interactive) onSquareClick?.(sq);
                  }}
                  className={`relative flex items-center justify-center ${bg} focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#E5B84B] ${
                    isDragHoverTarget ? 'ring-2 ring-inset ring-[#E5B84B]' : ''
                  } ${
                    interactive
                      ? drag?.dragging
                        ? 'cursor-grabbing'
                        : piece && legalMoves.some((m) => m.from === sq)
                          ? 'cursor-grab'
                          : 'cursor-pointer'
                      : 'cursor-default'
                  }`}
                  aria-label={`${String.fromCharCode(97 + file)}${rank + 1}${
                    piece
                      ? `, ${piece.color === 'w' ? 'White' : 'Black'} ${
                          { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }[piece.kind]
                        }`
                      : ', empty'
                  }${isSelected ? ', selected' : ''}`}
                >
                  {piece && (
                    <div
                      key={isLandedGlide ? `glide-${lastMoveKey}` : `p-${sq}`}
                      style={isLandedGlide ? glideStyle : undefined}
                      className={`w-full h-full flex items-center justify-center pointer-events-none ${
                        isDragOrigin ? 'opacity-25' : ''
                      } ${isLandedGlide ? 'kc-piece-glide' : ''} ${
                        rotateOppositePieces && piece.color === topSideColor ? 'rotate-180' : ''
                      }`}
                    >
                      <StauntonPiece piece={piece} />
                    </div>
                  )}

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
                  {userHl && (
                    <span
                      className={`absolute inset-0.5 rounded-[3px] border-2 pointer-events-none ${ANNOTATION_HIGHLIGHT_CLASS[userHl]}`}
                    />
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* SVG Arrow Overlay (engine/game arrows + user right-click analysis arrows) */}
        {allArrows.length > 0 && (
          <svg
            viewBox="0 0 800 800"
            className="absolute inset-0 w-full h-full pointer-events-none z-10"
            aria-hidden="true"
          >
            <defs>
              {(['gold', 'green', 'crimson', 'blue'] as AnnotationColor[]).map((c) => (
                <marker
                  key={c}
                  id={`arrow-${c}-${uid}`}
                  markerWidth="4"
                  markerHeight="4"
                  refX="2.5"
                  refY="2"
                  orient="auto"
                >
                  <path d="M0,0 L4,2 L0,4 Z" fill={ANNOTATION_STROKE[c]} fillOpacity="0.94" />
                </marker>
              ))}
            </defs>
            {allArrows.map((a, idx) => {
              const p1 = sqCenter(a.from);
              const p2 = sqCenter(a.to);
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const len = Math.hypot(dx, dy) || 1;
              const x1 = p1.x + (dx / len) * 18;
              const y1 = p1.y + (dy / len) * 18;
              const x2 = p2.x - (dx / len) * 24;
              const y2 = p2.y - (dy / len) * 24;
              return (
                <line
                  key={`${a.from}-${a.to}-${a.markerId}-${idx}`}
                  x1={x1.toFixed(1)}
                  y1={y1.toFixed(1)}
                  x2={x2.toFixed(1)}
                  y2={y2.toFixed(1)}
                  stroke={a.stroke}
                  strokeOpacity={a.opacity}
                  strokeWidth="13"
                  strokeLinecap="round"
                  markerEnd={`url(#${a.markerId})`}
                />
              );
            })}
          </svg>
        )}

        {/* Cursor-locked floating Staunton piece while dragging */}
        {drag?.dragging && (
          <div
            aria-hidden="true"
            className="absolute left-0 top-0 pointer-events-none z-20 flex items-center justify-center will-change-transform"
            style={{
              width: `${squareSizePx}px`,
              height: `${squareSizePx}px`,
              transform: `translate3d(${(drag.curX - squareSizePx / 2).toFixed(1)}px, ${(
                drag.curY -
                squareSizePx / 2 -
                (drag.isTouch ? squareSizePx * 0.55 : 0)
              ).toFixed(1)}px, 0) scale(${drag.isTouch ? 1.15 : 1.08})${
                rotateOppositePieces && drag.piece.color === topSideColor ? ' rotate(180deg)' : ''
              }`,
            }}
          >
            <StauntonPiece piece={drag.piece} className="w-[88%] h-[88%] drop-shadow-[0_6px_10px_rgba(0,0,0,0.45)]" />
          </div>
        )}
      </div>
    </div>
  );
};

/** Memoized: clock ticks (10/s) in the parent must not re-render 64 squares + piece SVGs. */
export const ChessBoard = React.memo(ChessBoardInner);

export function fileIndexToLetter(file: number): string {
  return String.fromCharCode(97 + file);
}

export function squareLabel(sq: number): string {
  return `${String.fromCharCode(97 + sqFile(sq))}${1 + sqRank(sq)}`;
}
