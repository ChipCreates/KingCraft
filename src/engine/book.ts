import openingBookJson from '../../data/opening-book-v1.json';
import {
  legalMoves,
  Move,
  moveToSan,
  moveUci,
  Position,
  splitmix64,
  toFen,
} from './core';

export interface BookMoveEntry {
  uci: string;
  san: string;
  weight: number;
  opening: string;
}

interface OpeningBookFile {
  version: number;
  license: string;
  lineCount: number;
  positionCount: number;
  entries: Record<string, BookMoveEntry[]>;
}

export interface BookLookupHit {
  mv: Move;
  san: string;
  opening: string;
  candidatesInBook: number;
}

const BOOK_DATA = openingBookJson as OpeningBookFile;
const MASK64 = (1n << 64n) - 1n;

/** Returns the normalized transposition-safe book key (`board turn castling`). */
export function bookPositionKey(pos: Position): string {
  const parts = toFen(pos).split(' ');
  return `${parts[0]} ${parts[1]} ${parts[2]}`;
}

/**
 * Deterministically selects a legal opening-book move for `pos` using `seed`,
 * honoring `maxBookPly` so lower opponent levels leave theory early while
 * higher levels explore classical lines up to 6–7 full moves deep.
 */
export function probeOpeningBook(
  pos: Position,
  ply: number,
  maxBookPly: number,
  seed: number
): BookLookupHit | null {
  if (maxBookPly <= 0 || ply > maxBookPly) return null;

  const key = bookPositionKey(pos);
  const rawEntries = BOOK_DATA.entries[key];
  if (!rawEntries || rawEntries.length === 0) return null;

  // Validate every book candidate against strict legal move generation (zero illegal book moves).
  const legal = legalMoves(pos);
  const legalByUci = new Map<string, Move>();
  for (const mv of legal) {
    legalByUci.set(moveUci(mv), mv);
  }

  const valid: { entry: BookMoveEntry; mv: Move }[] = [];
  let totalWeight = 0n;
  for (const entry of rawEntries) {
    const mv = legalByUci.get(entry.uci);
    if (mv && entry.weight > 0) {
      valid.push({ entry, mv });
      totalWeight += BigInt(entry.weight);
    }
  }
  if (valid.length === 0 || totalWeight <= 0n) return null;

  const mix = (((BigInt(seed >>> 0) * 0x9e3779b97f4a7c15n) & MASK64) ^ pos.hash) & MASK64;
  const draw = splitmix64(mix) % totalWeight;

  let acc = 0n;
  for (const item of valid) {
    acc += BigInt(item.entry.weight);
    if (draw < acc) {
      return {
        mv: item.mv,
        san: moveToSan(pos, item.mv),
        opening: item.entry.opening,
        candidatesInBook: valid.length,
      };
    }
  }

  const fallback = valid[0];
  return {
    mv: fallback.mv,
    san: moveToSan(pos, fallback.mv),
    opening: fallback.entry.opening,
    candidatesInBook: valid.length,
  };
}

export function getOpeningBookStats(): {
  version: number;
  lineCount: number;
  positionCount: number;
} {
  return {
    version: BOOK_DATA.version,
    lineCount: BOOK_DATA.lineCount,
    positionCount: BOOK_DATA.positionCount,
  };
}

/** All book moves for a position, for the opening explorer. */
export function listBookMoves(pos: Position): BookMoveEntry[] {
  const entries = BOOK_DATA.entries[bookPositionKey(pos)] ?? [];
  const legal = legalMoves(pos);
  return entries.filter((e) =>
    legal.some((mv) => moveUci(mv) === e.uci)
  );
}

export function bookStats(): { positions: number; lines: number } {
  return { positions: BOOK_DATA.positionCount, lines: BOOK_DATA.lineCount };
}
