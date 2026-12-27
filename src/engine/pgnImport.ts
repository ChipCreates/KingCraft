import {
  makeMove,
  Move,
  parseFen,
  parseSan,
  Position,
  START_FEN,
  startPosition,
  toFen,
  validatePgn,
} from './core';

export interface ImportedMovePly {
  move: Move;
  san: string;
  positionAfter: Position;
}

export type ImportedPositionResult =
  | {
      ok: true;
      kind: 'fen' | 'pgn';
      startFen: string;
      initialPosition: Position;
      moves: ImportedMovePly[];
      resultTag: string | null;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * Parses either a FEN position or a full PGN movetext (including optional `[FEN "..."]` header)
 * using KingCraft's strict clean-room rules engine.
 */
export function importFenOrPgn(rawInput: string, mode: 'fen' | 'pgn'): ImportedPositionResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: mode === 'fen' ? 'Paste a FEN string to load.' : 'Paste a PGN game to load.',
    };
  }

  if (mode === 'fen') {
    const parsed = parseFen(trimmed);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    return {
      ok: true,
      kind: 'fen',
      startFen: toFen(parsed.position),
      initialPosition: parsed.position,
      moves: [],
      resultTag: null,
    };
  }

  const check = validatePgn(trimmed);
  if (!check.valid) {
    return { ok: false, error: check.error ?? 'Invalid PGN.' };
  }

  // Extract optional [FEN "..."] header and movetext tokens cleanly
  let headerFen: string | null = null;
  const movetextLines: string[] = [];
  for (const line of trimmed.split(/\r?\n/)) {
    const t = line.trim();
    if (t.startsWith('[') && t.endsWith(']')) {
      const m = t.match(/^\[FEN\s+"([^"]+)"\]$/);
      if (m) headerFen = m[1];
    } else if (t.length > 0) {
      movetextLines.push(t);
    }
  }

  let basePos: Position;
  let startFen = START_FEN;
  if (headerFen) {
    const parsed = parseFen(headerFen);
    if (!parsed.ok) {
      return { ok: false, error: parsed.error };
    }
    basePos = parsed.position;
    startFen = toFen(basePos);
  } else {
    basePos = startPosition();
  }

  // Strip comments `{...}` and nested variations `(...)`
  const raw = movetextLines.join(' ');
  let cleaned = '';
  let braceDepth = 0;
  let parenDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth = Math.max(0, braceDepth - 1);
    else if (ch === '(' && braceDepth === 0) parenDepth++;
    else if (ch === ')' && braceDepth === 0) parenDepth = Math.max(0, parenDepth - 1);
    else if (braceDepth === 0 && parenDepth === 0) cleaned += ch;
  }

  const tokens = cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0 && !t.startsWith('$'))
    .map((t) => {
      const dot = t.lastIndexOf('.');
      if (dot !== -1 && /^[0-9.]+$/.test(t.slice(0, dot))) {
        return t.slice(dot + 1);
      }
      return t;
    })
    .filter((t) => t.length > 0);

  const moves: ImportedMovePly[] = [];
  let cur = basePos;
  for (const tok of tokens) {
    if (tok === '1-0' || tok === '0-1' || tok === '1/2-1/2' || tok === '*') break;
    const mv = parseSan(cur, tok);
    if (!mv) {
      return { ok: false, error: `Could not replay SAN move '${tok}'.` };
    }
    cur = makeMove(cur, mv);
    moves.push({ move: mv, san: tok, positionAfter: cur });
  }

  return {
    ok: true,
    kind: 'pgn',
    startFen,
    initialPosition: basePos,
    moves,
    resultTag: check.resultTag,
  };
}
