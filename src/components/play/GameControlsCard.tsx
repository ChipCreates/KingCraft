import React, { useEffect, useState } from 'react';
import { ArrowUpDown, FileCode2, Flag, Handshake, Lightbulb, Play, Undo2 } from 'lucide-react';
import type { DrawReason, Move } from '../../engine/core';

export interface AnnouncedDrawMoveOption {
  move: Move;
  uci: string;
  san: string;
  reason: DrawReason;
}

interface GameControlsProps {
  canTakeBack: boolean;
  canRequestHint: boolean;
  hintLoading: boolean;
  canOfferDraw: boolean;
  canClaimDraw?: boolean;
  claimDrawReason?: string | null;
  announcedDrawMoves?: AnnouncedDrawMoveOption[];
  canResign: boolean;
  onNewGame: () => void;
  onTakeBack: () => void;
  onRequestHint: () => void;
  onOfferDraw: () => void;
  onClaimDraw?: () => void;
  onClaimDrawWithMove?: (mv: Move) => void;
  onResign: () => void;
  onFlipBoard: () => void;
  onOpenLoadModal: () => void;
}

export const GameControlsCard: React.FC<GameControlsProps> = ({
  canTakeBack,
  canRequestHint,
  hintLoading,
  canOfferDraw,
  canClaimDraw,
  claimDrawReason,
  announcedDrawMoves = [],
  canResign,
  onNewGame,
  onTakeBack,
  onRequestHint,
  onOfferDraw,
  onClaimDraw,
  onClaimDrawWithMove,
  onResign,
  onFlipBoard,
  onOpenLoadModal,
}) => {
  const [selectedAnnouncedUci, setSelectedAnnouncedUci] = useState<string>('');

  useEffect(() => {
    if (announcedDrawMoves.length === 0) {
      setSelectedAnnouncedUci('');
    } else if (!announcedDrawMoves.some((m) => m.uci === selectedAnnouncedUci)) {
      setSelectedAnnouncedUci(announcedDrawMoves[0].uci);
    }
  }, [announcedDrawMoves, selectedAnnouncedUci]);

  const activeAnnounced =
    announcedDrawMoves.find((m) => m.uci === selectedAnnouncedUci) ?? announcedDrawMoves[0];

  return (
  <>
    <div className="bg-[#111B2E] border border-[#2B3B59] rounded-xl p-3.5 flex flex-col gap-2">
      <h2 className="text-sm font-semibold text-[#F2F5FA] pb-1.5 border-b border-[#2B3B59]">
        Game Controls
      </h2>

      <button
        type="button"
        onClick={onNewGame}
        className="w-full px-3 py-2.5 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] flex items-center gap-2.5 text-sm font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <Play className="w-4 h-4 fill-current shrink-0" />
        New Game
      </button>

      <button
        type="button"
        onClick={onTakeBack}
        disabled={!canTakeBack}
        className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <Undo2 className="w-4 h-4 text-[#B4C0D4] shrink-0" />
        Take Back
      </button>

      <button
        type="button"
        onClick={onRequestHint}
        disabled={!canRequestHint}
        className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <Lightbulb className="w-4 h-4 text-[#E5B84B] shrink-0" />
        {hintLoading ? 'Checking...' : 'Hint'}
      </button>

      <button
        type="button"
        onClick={onOfferDraw}
        disabled={!canOfferDraw}
        className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <Handshake className="w-4 h-4 text-[#B4C0D4] shrink-0" />
        Offer Draw
      </button>

      {canClaimDraw && (
        <button
          type="button"
          onClick={onClaimDraw}
          className="w-full px-3 py-2 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
        >
          <Handshake className="w-4 h-4 shrink-0" />
          Claim Draw{claimDrawReason === 'ThreefoldRepetition' ? ' (threefold)' : ' (50-move)'}
        </button>
      )}

      {!canClaimDraw && activeAnnounced && onClaimDrawWithMove && (
        <div className="flex flex-col gap-1.5 p-2 rounded-lg bg-[#17243D] border border-[#E5B84B]/60">
          {announcedDrawMoves.length > 1 && (
            <select
              aria-label="Select move to claim draw"
              value={activeAnnounced.uci}
              onChange={(e) => setSelectedAnnouncedUci(e.target.value)}
              className="w-full px-2 py-1 rounded bg-[#0C1424] border border-[#2B3B59] text-[#F2F5FA] text-xs font-mono"
            >
              {announcedDrawMoves.map((m) => (
                <option key={m.uci} value={m.uci}>
                  {m.san} ({m.reason === 'ThreefoldRepetition' ? '3-fold' : '50-move'})
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => onClaimDrawWithMove(activeAnnounced.move)}
            className="w-full px-2.5 py-1.5 rounded-md bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] flex items-center justify-center gap-1.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
          >
            <Handshake className="w-3.5 h-3.5 shrink-0" />
            Claim Draw ({activeAnnounced.san})
          </button>
        </div>
      )}

      <button
        type="button"
        onClick={onResign}
        disabled={!canResign}
        className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] hover:text-[#FFB4AB] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <Flag className="w-4 h-4 text-[#B4C0D4] shrink-0" />
        Resign
      </button>

      <button
        type="button"
        onClick={onFlipBoard}
        className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <ArrowUpDown className="w-4 h-4 text-[#B4C0D4] shrink-0" />
        Flip Board
      </button>

      <button
        type="button"
        onClick={onOpenLoadModal}
        className="w-full px-3 py-2 rounded-lg bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] hover:bg-[#1E2E4D] flex items-center gap-2.5 text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors"
      >
        <FileCode2 className="w-4 h-4 text-[#9BB4D8] shrink-0" />
        Load FEN / PGN
      </button>
    </div>

    <div className="pt-2 px-2 flex flex-col items-center text-center gap-2">
      <span className="w-10 h-px bg-[#E5B84B]/50" aria-hidden="true" />
      <p className="text-xs text-[#B4C0D4] italic">Good moves build a greater game.</p>
    </div>
  </>
  );
};

interface MobileActionRailProps {
  canTakeBack: boolean;
  canRequestHint: boolean;
  canResign: boolean;
  onNewGame: () => void;
  onTakeBack: () => void;
  onRequestHint: () => void;
  onResign: () => void;
  onFlipBoard: () => void;
}

export const MobileActionRail: React.FC<MobileActionRailProps> = ({
  canTakeBack,
  canRequestHint,
  canResign,
  onNewGame,
  onTakeBack,
  onRequestHint,
  onResign,
  onFlipBoard,
}) => (
  <div className="lg:hidden grid grid-rows-5 gap-1.5">
    <button
      type="button"
      onClick={onNewGame}
      className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] cursor-pointer"
    >
      <Play className="w-4 h-4 fill-current" />
      <span className="text-[10px] font-semibold leading-tight text-center">New</span>
    </button>
    <button
      type="button"
      onClick={onTakeBack}
      disabled={!canTakeBack}
      className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] disabled:opacity-40 cursor-pointer"
    >
      <Undo2 className="w-4 h-4 text-[#B4C0D4]" />
      <span className="text-[10px] font-medium leading-tight text-center">Undo</span>
    </button>
    <button
      type="button"
      onClick={onRequestHint}
      disabled={!canRequestHint}
      className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] disabled:opacity-40 cursor-pointer"
    >
      <Lightbulb className="w-4 h-4 text-[#E5B84B]" />
      <span className="text-[10px] font-medium leading-tight text-center">Hint</span>
    </button>
    <button
      type="button"
      onClick={onResign}
      disabled={!canResign}
      className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] disabled:opacity-40 cursor-pointer"
    >
      <Flag className="w-4 h-4 text-[#B4C0D4]" />
      <span className="text-[10px] font-medium leading-tight text-center">Resign</span>
    </button>
    <button
      type="button"
      onClick={onFlipBoard}
      className="flex flex-col items-center justify-center gap-0.5 px-1 rounded-xl bg-[#17243D] border border-[#2B3B59] text-[#F2F5FA] cursor-pointer"
    >
      <ArrowUpDown className="w-4 h-4 text-[#B4C0D4]" />
      <span className="text-[10px] font-medium leading-tight text-center">Flip</span>
    </button>
  </div>
);
