import React from 'react';
import { Color } from '../../engine/core';

export type PromotionChoice = 'q' | 'r' | 'b' | 'n';

interface PromotionModalProps {
  color: Color;
  onSelect: (piece: PromotionChoice) => void;
  onCancel: () => void;
}

const PROMO_OPTIONS: { kind: PromotionChoice; label: string; whiteGlyph: string; blackGlyph: string }[] = [
  { kind: 'q', label: 'Queen', whiteGlyph: '♕', blackGlyph: '♛' },
  { kind: 'r', label: 'Rook', whiteGlyph: '♖', blackGlyph: '♜' },
  { kind: 'b', label: 'Bishop', whiteGlyph: '♗', blackGlyph: '♝' },
  { kind: 'n', label: 'Knight', whiteGlyph: '♘', blackGlyph: '♞' },
];

export const PromotionModal: React.FC<PromotionModalProps> = ({ color, onSelect, onCancel }) => (
  <div
    role="dialog"
    aria-modal="true"
    aria-label="Choose promotion piece"
    className="absolute inset-0 bg-[#080D18]/80 flex items-center justify-center p-4 rounded-xl z-20"
  >
    <div className="bg-[#111B2E] border border-[#E5B84B] rounded-xl p-4 w-full max-w-[280px] space-y-3">
      <div className="text-sm font-semibold text-[#F2F5FA] text-center">
        Choose promotion piece
      </div>
      <div className="grid grid-cols-4 gap-2">
        {PROMO_OPTIONS.map((opt) => (
          <button
            key={opt.kind}
            type="button"
            onClick={() => onSelect(opt.kind)}
            className="flex flex-col items-center justify-center py-2.5 bg-[#17243D] border border-[#2B3B59] rounded-lg hover:border-[#E5B84B] transition-colors cursor-pointer"
          >
            <span className="text-2xl leading-none text-[#F2F5FA]">
              {color === 'w' ? opt.whiteGlyph : opt.blackGlyph}
            </span>
            <span className="text-[11px] text-[#B4C0D4] mt-1">{opt.label}</span>
          </button>
        ))}
      </div>
      <button
        type="button"
        onClick={onCancel}
        className="w-full py-1.5 text-xs text-[#B4C0D4] hover:text-[#F2F5FA] cursor-pointer"
      >
        Cancel
      </button>
    </div>
  </div>
);
