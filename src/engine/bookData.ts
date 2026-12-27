import openingBookJson from '../../data/opening-book-v1.json';
import { legalMoves, moveUci, Position, toFen } from './core';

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

const BOOK_DATA = openingBookJson as OpeningBookFile;

/** Returns the normalized transposition-safe book key (`board turn castling`). */
export function bookPositionKey(pos: Position): string {
  const parts = toFen(pos).split(' ');
  return `${parts[0]} ${parts[1]} ${parts[2]}`;
}


/** All book moves for a position, for the opening explorer (data lookup;
 * bot book selection itself executes in Rust). */
export function listBookMoves(pos: Position): BookMoveEntry[] {
  const entries = BOOK_DATA.entries[bookPositionKey(pos)] ?? [];
  const legal = legalMoves(pos);
  return entries.filter((e) => legal.some((mv) => moveUci(mv) === e.uci));
}

export function bookStats(): { positions: number; lines: number } {
  return { positions: BOOK_DATA.positionCount, lines: BOOK_DATA.lineCount };
}
