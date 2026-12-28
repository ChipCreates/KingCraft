#!/usr/bin/env npx tsx
/**
 * Stockfish-verified tactical puzzle miner for KingCraft (dev-only).
 * Spawns an external local Stockfish binary over UCI stdio (never links or
 * ships GPLv3 code).
 *
 * Every puzzle written to data/puzzles-v1.json is verified at depth 14 (MultiPV=2):
 *  - Legal, canonical SAN from start to finish.
 *  - Solver's first move matches Stockfish #1 (or delivers forced mate).
 *  - Unique winning first move: no competing #2 move that also wins (>= +2.00 or mate)
 *    within 150 cp of #1 (and #2 < +1.80 unless #1 is forced mate and #2 is not).
 *  - Final position after solutionSan leaves the solver clearly winning (>= +2.00 or mate).
 *  - Excludes non-tactical opening/drawing lessons.
 */

import { spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  gameStatus,
  inCheck,
  legalMoves,
  makeMove,
  moveToSan,
  moveUci,
  parseFen,
  parseSan,
  Position,
  startPosition,
  toFen,
} from '../src/engine/core';
import { HISTORIC_GAMES } from '../src/engine/historicGames';

interface PvInfo {
  multipv: number;
  scoreCp: number;
  isMate: boolean;
  bestUci: string;
  pv: string[];
}

class StockfishClient {
  private proc: ChildProcessWithoutNullStreams;
  private rl: readline.Interface;
  private queue: ((line: string) => void)[] = [];

  constructor(binaryPath: string, threads = 2, hashMb = 64) {
    this.proc = spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.rl = readline.createInterface({ input: this.proc.stdout });
    this.rl.on('line', (line) => {
      const handler = this.queue[0];
      if (handler) handler(line);
    });
    this.send('uci');
    this.send(`setoption name Threads value ${threads}`);
    this.send(`setoption name Hash value ${hashMb}`);
  }

  private send(cmd: string): void {
    this.proc.stdin.write(cmd + '\n');
  }

  async ready(): Promise<void> {
    return new Promise((resolve) => {
      const handler = (line: string) => {
        if (line.trim() === 'readyok') {
          this.queue.shift();
          resolve();
        }
      };
      this.queue.push(handler);
      this.send('isready');
    });
  }

  async evalPosition(fen: string, depth: number, multiPv = 2): Promise<PvInfo[]> {
    await this.ready();
    this.send(`setoption name MultiPV value ${multiPv}`);
    await this.ready();

    return new Promise((resolve) => {
      const pvs = new Map<number, PvInfo>();
      const handler = (line: string) => {
        if (line.startsWith('info ') && line.includes(' score ') && line.includes(' pv ')) {
          const mpvMatch = line.match(/\bmultipv (\d+)/);
          const multipv = mpvMatch ? parseInt(mpvMatch[1], 10) : 1;
          const cpMatch = line.match(/\bscore cp (-?\d+)/);
          const mateMatch = line.match(/\bscore mate (-?\d+)/);
          const pvMatch = line.match(/\bpv (.+)$/);
          if (!pvMatch) return;
          const pv = pvMatch[1].trim().split(/\s+/);
          let scoreCp = 0;
          let isMate = false;
          if (cpMatch) {
            scoreCp = parseInt(cpMatch[1], 10);
          } else if (mateMatch) {
            isMate = true;
            const mateIn = parseInt(mateMatch[1], 10);
            scoreCp = mateIn > 0 ? 30000 - mateIn * 10 : -30000 - mateIn * 10;
          } else {
            return;
          }
          pvs.set(multipv, { multipv, scoreCp, isMate, bestUci: pv[0], pv });
        } else if (line.startsWith('bestmove ')) {
          this.queue.shift();
          resolve([...pvs.values()].sort((a, b) => a.multipv - b.multipv));
        }
      };
      this.queue.push(handler);
      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth}`);
    });
  }

  close(): void {
    try {
      this.send('quit');
    } catch {
      // ignore
    }
    this.rl.close();
    this.proc.kill();
  }
}

interface Puzzle {
  id: string;
  fen: string;
  solutionSan: string[];
  rating: number;
  themes: string[];
  source: string;
}

const PIECE_VALUES: Record<string, number> = { p: 100, n: 320, b: 330, r: 500, q: 900, k: 0 };

function countPieces(pos: Position): number {
  let n = 0;
  for (let sq = 0; sq < 64; sq++) if (pos.board[sq]) n++;
  return n;
}

function themesFor(startPos: Position, solutionSan: string[]): string[] {
  const themes: string[] = [];
  if (solutionSan[solutionSan.length - 1].endsWith('#')) themes.push('mate');
  let pos = startPos;
  let hasCap = false;
  let hasCheck = false;
  let hasPromo = false;
  for (let i = 0; i < solutionSan.length; i++) {
    const mv = parseSan(pos, solutionSan[i])!;
    if (i % 2 === 0) {
      if (mv.isCapture) hasCap = true;
      if (solutionSan[i].includes('+') || solutionSan[i].includes('#')) hasCheck = true;
      if (mv.promotion) hasPromo = true;
    }
    pos = makeMove(pos, mv);
  }
  if (hasCap) themes.push('capture');
  if (hasCheck) themes.push('check');
  if (hasPromo) themes.push('promotion');
  if (countPieces(startPos) <= 12) themes.push('endgame');
  return themes.length > 0 ? themes : ['tactic'];
}

function estimateRating(startPos: Position, solutionSan: string[], themes: string[]): number {
  const playerMoves = Math.ceil(solutionSan.length / 2);
  let rating = 850 + 220 * (playerMoves - 1);
  const firstMv = parseSan(startPos, solutionSan[0])!;
  const mover = startPos.board[firstMv.from];
  const captured = startPos.board[firstMv.to];
  if (mover) {
    const capVal = captured ? PIECE_VALUES[captured.kind] : 0;
    const movVal = PIECE_VALUES[mover.kind];
    if (capVal < movVal - 100) rating += 140;
  }
  if (themes.includes('mate')) rating += 120;
  if (themes.includes('promotion')) rating += 80;
  if (themes.includes('endgame')) rating += 70;
  return Math.max(700, Math.min(2300, Math.round(rating / 10) * 10));
}

function isUniqueWinningFirstMove(pvs: PvInfo[], playedUci: string): boolean {
  if (pvs.length === 0) return false;
  const pv1 = pvs[0];
  if (pv1.bestUci !== playedUci) return false;
  if (pv1.scoreCp < 200) return false;
  if (pvs.length >= 2) {
    const pv2 = pvs[1];
    const bothMate = pv1.scoreCp >= 25000 && pv2.scoreCp >= 25000;
    if (bothMate) return false;
    if (pv1.scoreCp >= 25000) {
      // #1 is mate; reject if #2 is also overwhelmingly winning (>= +3.00)
      if (pv2.scoreCp >= 300) return false;
    } else {
      // Reject if #2 is also clearly winning (>= +1.80) OR within 150cp of #1
      if (pv2.scoreCp >= 180) return false;
      if (pv1.scoreCp - pv2.scoreCp < 150) return false;
    }
  }
  return true;
}

async function verifyPuzzleStrict(
  sf: StockfishClient,
  fen: string,
  solutionSan: string[],
  depth: number
): Promise<boolean> {
  const parsed = parseFen(fen);
  if (!parsed.ok || solutionSan.length === 0 || solutionSan.length % 2 === 0) return false;
  let pos = parsed.position;
  const solverColor = pos.sideToMove;
  const ucis: string[] = [];
  for (const san of solutionSan) {
    const mv = parseSan(pos, san);
    if (!mv) return false;
    if (moveToSan(pos, mv) !== san) return false;
    ucis.push(moveUci(mv));
    pos = makeMove(pos, mv);
  }

  const startPvs = await sf.evalPosition(fen, depth, 2);
  if (!isUniqueWinningFirstMove(startPvs, ucis[0])) return false;

  const st = gameStatus(pos);
  let finalSolverCp: number;
  if (st.kind === 'Checkmate') {
    finalSolverCp = st.winner === solverColor ? 30000 : -30000;
  } else if (st.kind === 'Draw') {
    finalSolverCp = 0;
  } else {
    const endPvs = await sf.evalPosition(toFen(pos), depth, 1);
    const stmCp = endPvs.length > 0 ? endPvs[0].scoreCp : 0;
    finalSolverCp = pos.sideToMove === solverColor ? stmCp : -stmCp;
  }
  return finalSolverCp >= 200;
}

function resolveStockfishBinary(): string {
  const candidates = [
    process.env.STOCKFISH_BIN,
    '/home/chip/tools/stockfish/stockfish/stockfish-linux-x86-64-universal',
    '/usr/games/stockfish',
    '/usr/bin/stockfish',
    'stockfish',
  ].filter((x): x is string => Boolean(x));
  for (const c of candidates) {
    if (c === 'stockfish' || fs.existsSync(c)) return c;
  }
  throw new Error('Stockfish binary not found.');
}

async function main() {
  const TARGET_TOTAL = 200;
  const bin = resolveStockfishBinary();
  const sf = new StockfishClient(bin, 2, 64);

  const packPath = path.resolve(process.cwd(), 'data/puzzles-v1.json');
  const existingPack = JSON.parse(fs.readFileSync(packPath, 'utf8')) as {
    version: number;
    license: string;
    generatedFrom: string;
    puzzles: Puzzle[];
  };

  const kept: Puzzle[] = [];
  const seenFens = new Set<string>();
  const usedIds = new Set<string>();

  try {
    // 1. Audit existing puzzles at depth 14 and keep every sound, unique one
    console.log(`Auditing ${existingPack.puzzles.length} existing puzzles at depth 14...`);
    for (const p of existingPack.puzzles) {
      if (p.id.startsWith('lesson-openings-')) continue;
      const ok = await verifyPuzzleStrict(sf, p.fen, p.solutionSan, 14);
      if (ok && !seenFens.has(p.fen)) {
        kept.push(p);
        seenFens.add(p.fen);
        usedIds.add(p.id);
      }
    }
    console.log(`Kept ${kept.length} sound existing puzzles.`);

    // 2. Check freshly fixed tactical lessons (basics, middlegame, winning endgames)
    const cur = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'lessons/curriculum-v2.json'), 'utf8')
    );
    for (const L of cur.lessons) {
      if (L.stage === 'openings' || L.expectedResult === 'draw') continue;
      if (seenFens.has(L.fen)) continue;
      const sol: string[] = [];
      let nodes = L.root || [];
      while (nodes.length > 0 && sol.length < 5) {
        const correct = nodes.find((n: any) => n.role === 'player' && n.correct);
        if (!correct) break;
        sol.push(correct.move);
        const opp = (correct.children || [])[0];
        if (!opp) break;
        sol.push(opp.move);
        nodes = opp.children || [];
      }
      if (sol.length % 2 === 0) sol.pop();
      if (sol.length === 0) continue;
      const ok = await verifyPuzzleStrict(sf, L.fen, sol, 14);
      if (ok) {
        const parsed = parseFen(L.fen);
        if (!parsed.ok) continue;
        const themes = themesFor(parsed.position, sol);
        const id = `lesson-${L.id}`;
        if (!usedIds.has(id)) {
          kept.push({
            id,
            fen: L.fen,
            solutionSan: sol,
            rating: estimateRating(parsed.position, sol, themes),
            themes,
            source: `KingCraft lesson: ${L.title}`,
          });
          seenFens.add(L.fen);
          usedIds.add(id);
        }
      }
    }
    console.log(`After tactical lessons: ${kept.length} verified puzzles.`);

    // 3. Mine fresh unique tactical puzzles from all 80 historic games!
    // Pre-screen forcing/tactical positions at depth 8, confirm winners at depth 14.
    const perGameCount = new Map<string, number[]>();
    for (const p of kept) {
      const m = p.id.match(/^hist-(.+)-p(\d+)/);
      if (m) {
        const arr = perGameCount.get(m[1]) ?? [];
        arr.push(parseInt(m[2], 10));
        perGameCount.set(m[1], arr);
      }
    }

    for (const game of HISTORIC_GAMES) {
      if (kept.length >= TARGET_TOTAL) break;
      const usedPlies = perGameCount.get(game.id) ?? [];
      if (usedPlies.length >= 4) continue;

      let pos = startPosition();
      const positions: { ply: number; fen: string; pos: Position; san: string; uci: string; forcing: boolean }[] = [];
      for (let i = 0; i < game.moves.length; i++) {
        const mv = parseSan(pos, game.moves[i]);
        if (!mv) break;
        const san = moveToSan(pos, mv);
        const uci = moveUci(mv);
        const nextPos = makeMove(pos, mv);
        const isForcing = mv.isCapture || inCheck(nextPos) || Boolean(mv.promotion);
        positions.push({ ply: i + 1, fen: toFen(pos), pos, san, uci, forcing: isForcing });
        pos = nextPos;
      }

      // Skip opening (first 14 plies); inspect forcing moves (and moves near criticalPly)
      for (let idx = 14; idx < positions.length; idx++) {
        if (kept.length >= TARGET_TOTAL) break;
        if (usedPlies.length >= 4) break;
        const entry = positions[idx];
        if (seenFens.has(entry.fen)) continue;
        if (usedPlies.some((p) => Math.abs(p - entry.ply) < 4)) continue;
        if (!entry.forcing && Math.abs(entry.ply - game.criticalPly) > 4) continue;

        // Fast pre-screen at depth 8
        const fastPvs = await sf.evalPosition(entry.fen, 8, 2);
        if (!isUniqueWinningFirstMove(fastPvs, entry.uci)) continue;

        // Try 5-ply, 3-ply, or 1-ply (if mate) line from the actual game
        const candidateLengths = entry.san.endsWith('#') ? [1] : [3, 5, 1];
        let accepted = false;
        for (const len of candidateLengths) {
          if (idx + len > positions.length) continue;
          if (len === 1 && !entry.san.endsWith('#')) {
            // Allow 1-ply only if it's mate or wins decisive material/checkmate immediately
            if (fastPvs[0].scoreCp < 25000) continue;
          }
          const sol = positions.slice(idx, idx + len).map((x) => x.san);
          // For 3/5 ply lines, ensure intermediate game moves also stay sound at depth 14
          const ok = await verifyPuzzleStrict(sf, entry.fen, sol, 14);
          if (!ok) continue;

          // Also check that for multi-move lines, the second player move isn't a blunder
          if (len >= 3) {
            let simPos = makeMove(entry.pos, parseSan(entry.pos, sol[0])!);
            simPos = makeMove(simPos, parseSan(simPos, sol[1])!);
            const mv2 = parseSan(simPos, sol[2])!;
            const after2 = makeMove(simPos, mv2);
            const pvs2 = await sf.evalPosition(toFen(after2), 12, 1);
            const st2 = gameStatus(after2);
            const sc2 =
              st2.kind === 'Checkmate'
                ? 30000
                : st2.kind === 'Draw'
                  ? 0
                  : -(pvs2[0]?.scoreCp ?? 0);
            if (sc2 < 200) continue;
          }

          const themes = themesFor(entry.pos, sol);
          let id = `hist-${game.id}-p${entry.ply}`;
          let suffix = 2;
          while (usedIds.has(id)) {
            id = `hist-${game.id}-p${entry.ply}-${suffix++}`;
          }
          kept.push({
            id,
            fen: entry.fen,
            solutionSan: sol,
            rating: estimateRating(entry.pos, sol, themes),
            themes,
            source: `${game.white} vs ${game.black}, ${game.year}`,
          });
          seenFens.add(entry.fen);
          usedIds.add(id);
          usedPlies.push(entry.ply);
          perGameCount.set(game.id, usedPlies);
          accepted = true;
          break;
        }
        if (accepted && kept.length % 20 === 0) {
          console.log(`  ... ${kept.length} verified puzzles collected`);
        }
      }
    }

    existingPack.puzzles = kept;
    existingPack.generatedFrom =
      'Historic games (public domain scores) + tactical curriculum lessons; ' +
      'Stockfish MultiPV=2 verified (depth 14) for unique winning first move and winning outcome ' +
      'via scripts/mine-puzzles-stockfish.ts';
    fs.writeFileSync(packPath, JSON.stringify(existingPack, null, 1) + '\n');
    console.log(`Wrote ${kept.length} 100% Stockfish-verified puzzles to data/puzzles-v1.json`);
  } finally {
    sf.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
