// Cross-engine Rust (chess-core via chess-cli) vs TypeScript (src/engine/core.ts)
// differential rules parity harness.
// Run: npx tsx scripts/check-parity.ts

import { spawnSync } from 'node:child_process';
import {
  assessPossibleCheckmate,
  claimableDraw,
  gameStatus,
  legalMoves,
  makeMove,
  moveUci,
  parseFen,
  parseUciMove,
  repetitionCount,
  START_FEN,
  toFen,
} from '../src/engine/core';

interface ParityCase {
  name: string;
  fen: string;
  moves?: string[];
}

const CASES: ParityCase[] = [
  { name: 'startpos', fen: START_FEN },
  {
    name: 'kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
  },
  {
    name: 'position 3',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
  },
  {
    name: 'position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
  },
  {
    name: 'EP double push without adjacent pawn + 2 cycles (threefold)',
    fen: START_FEN,
    moves: ['e2e4', 'g8f6', 'g1f3', 'f6g8', 'f3g1', 'g8f6', 'g1f3', 'f6g8', 'f3g1'],
  },
  {
    name: 'EP pinned adjacent pawn + 2 cycles (threefold)',
    fen: '4k3/4p3/8/K2P3r/8/8/8/7R b - - 0 1',
    moves: ['e7e5', 'h1g1', 'e8d8', 'g1h1', 'd8e8', 'h1g1', 'e8d8', 'g1h1', 'd8e8'],
  },
  {
    name: 'EP legal capture expires after 1 cycle (count 1, not 2)',
    fen: '4k3/4p3/8/3P4/8/8/8/4K2R b - - 0 1',
    moves: ['e7e5', 'h1g1', 'e8d8', 'g1h1', 'd8e8'],
  },
  {
    name: 'EP legal capture + 3 cycles (threefold)',
    fen: '4k3/4p3/8/3P4/8/8/8/4K2R b - - 0 1',
    moves: [
      'e7e5',
      'h1g1', 'e8d8', 'g1h1', 'd8e8',
      'h1g1', 'e8d8', 'g1h1', 'd8e8',
      'h1g1', 'e8d8', 'g1h1', 'd8e8',
    ],
  },
  {
    name: 'fivefold automatic draw',
    fen: START_FEN,
    moves: [
      'g1f3', 'g8f6', 'f3g1', 'f6g8',
      'g1f3', 'g8f6', 'f3g1', 'f6g8',
      'g1f3', 'g8f6', 'f3g1', 'f6g8',
      'g1f3', 'g8f6', 'f3g1', 'f6g8',
    ],
  },
  {
    name: '50-move claimable draw',
    fen: 'k7/8/8/8/8/3RK3/8/8 w - - 100 80',
  },
  {
    name: '75-move automatic draw',
    fen: 'k7/8/8/8/8/3RK3/8/8 w - - 150 105',
  },
  {
    name: 'checkmate prevails on 75th move',
    fen: 'k7/8/1K6/8/8/8/8/7R w - - 149 105',
    moves: ['h1h8'],
  },
  {
    name: 'dead position KB vs KB same colour',
    fen: 'k7/8/8/8/5b2/3KB3/8/8 w - - 0 1',
  },
  {
    name: 'KNN vs K not dead (timeout win for White, draw for Black)',
    fen: 'k7/8/8/8/8/3NK3/8/5N2 w - - 0 1',
  },
  {
    name: 'blocked pawn timeout possible mate',
    fen: '8/8/8/p7/P7/8/8/K1k5 w - - 0 1',
  },
  {
    name: 'castling + en passant + promotion sequence',
    fen: 'r3k2r/pppq1ppp/2npbn2/2b1p3/2B1P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 0 1',
    moves: ['e1g1', 'e8c8', 'd2d3', 'h7h5'],
  },
  {
    name: 'invalid FEN: castling without rook',
    fen: '7k/8/8/8/8/8/8/K7 w K - 0 1',
  },
  {
    name: 'invalid FEN: side not to move in check',
    fen: '4k3/4Q3/8/8/8/8/8/4K3 w - - 0 1',
  },
  {
    name: 'invalid FEN: EP target without pawn',
    fen: '8/8/8/4k3/8/8/8/4K3 w - e6 0 1',
  },
];

const input = CASES.map((c) => JSON.stringify({ fen: c.fen, moves: c.moves ?? [] })).join('\n') + '\n';
const proc = spawnSync('cargo', ['run', '-q', '-p', 'chess-cli', '--', 'rules-probe'], {
  input,
  encoding: 'utf8',
  maxBuffer: 16 * 1024 * 1024,
});

if (proc.status !== 0) {
  console.error('Failed to run chess-cli rules-probe:', proc.stderr);
  process.exit(1);
}

const rustLines = proc.stdout.trim().split('\n').filter(Boolean);
if (rustLines.length !== CASES.length) {
  console.error(`Expected ${CASES.length} probe lines from Rust, got ${rustLines.length}`);
  process.exit(1);
}

function canonicalJson(val: unknown): string {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    const obj = val as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const k of Object.keys(obj).sort()) {
      sorted[k] = obj[k];
    }
    return JSON.stringify(sorted);
  }
  return JSON.stringify(val);
}

let failures = 0;
for (let i = 0; i < CASES.length; i++) {
  const tc = CASES[i];
  const rust = JSON.parse(rustLines[i]);

  let ts: Record<string, unknown>;
  const parsed = parseFen(tc.fen);
  if (!parsed.ok) {
    ts = { ok: false };
  } else {
    let pos = parsed.position;
    let err = false;
    for (const uci of tc.moves ?? []) {
      const mv = parseUciMove(pos, uci);
      if (!mv) {
        err = true;
        break;
      }
      pos = makeMove(pos, mv);
    }
    if (err) {
      ts = { ok: false };
    } else {
      const legalUcis = legalMoves(pos).map(moveUci).sort();
      const status = gameStatus(pos);
      const claim = claimableDraw(pos);
      ts = {
        ok: true,
        fen: toFen(pos),
        hash: pos.hash.toString(16).padStart(16, '0'),
        legalUcis,
        status,
        claimableDraw: claim,
        repetitionCount: repetitionCount(pos),
        assessWhite: assessPossibleCheckmate(pos, 'w'),
        assessBlack: assessPossibleCheckmate(pos, 'b'),
      };
    }
  }

  let match = Boolean(rust.ok) === Boolean(ts.ok);
  const diffs: string[] = [];
  if (match && rust.ok) {
    for (const key of [
      'fen',
      'hash',
      'legalUcis',
      'status',
      'claimableDraw',
      'repetitionCount',
      'assessWhite',
      'assessBlack',
    ]) {
      const rVal = canonicalJson(rust[key]);
      const tVal = canonicalJson(ts[key]);
      if (rVal !== tVal) {
        match = false;
        diffs.push(`${key}: rust=${rVal} vs ts=${tVal}`);
      }
    }
  }

  console.log(`${match ? 'PASS' : 'FAIL'} ${tc.name}${diffs.length ? ` -> ${diffs.join('; ')}` : ''}`);
  if (!match) failures++;
}

if (failures > 0) {
  console.error(`${failures} Rust-vs-TS parity check(s) failed`);
  process.exit(1);
}
console.log(`All ${CASES.length} Rust-vs-TS rules parity checks passed`);
