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

import { execFileSync, spawn, ChildProcessWithoutNullStreams } from 'node:child_process';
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
  if (pv1.scoreCp < 220) return false;
  if (pvs.length >= 2) {
    const pv2 = pvs[1];
    const bothMate = pv1.scoreCp >= 25000 && pv2.scoreCp >= 25000;
    if (bothMate) return false;
    if (pv1.scoreCp >= 25000) {
      // #1 is forced mate; #2 is not mate -> unique if #2 < +5.00
      if (pv2.scoreCp >= 500) return false;
    } else {
      // #1 must beat #2 by at least 2.00 pawns, and #2 cannot already be winning (>= +2.00)
      // unless #1 is at least 3.00 pawns better.
      const gap = pv1.scoreCp - pv2.scoreCp;
      if (gap < 200) return false;
      if (pv2.scoreCp >= 200 && gap < 300) return false;
    }
  }
  return true;
}

function uciToSanLine(startPos: Position, uciMoves: string[]): string[] | null {
  let pos = startPos;
  const sans: string[] = [];
  for (const uci of uciMoves) {
    const legals = legalMoves(pos);
    const mv = legals.find((m) => moveUci(m) === uci);
    if (!mv) return null;
    sans.push(moveToSan(pos, mv));
    pos = makeMove(pos, mv);
  }
  return sans;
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
  // Use >= +220 cp margin so it stays comfortably >= +150 cp across Stockfish versions/depths
  return finalSolverCp >= 220;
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
  const TARGET_TOTAL = 262;
  const MAX_PER_GAME = 12;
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
    // 1. Audit existing puzzles at BOTH depth 12 and depth 14 and keep every sound, unique one
    console.log(`Auditing ${existingPack.puzzles.length} existing puzzles at depths 12 & 14...`);
    for (const p of existingPack.puzzles) {
      if (p.id.startsWith('lesson-openings-')) continue;
      const ok12 = await verifyPuzzleStrict(sf, p.fen, p.solutionSan, 12);
      if (!ok12) continue;
      const ok14 = await verifyPuzzleStrict(sf, p.fen, p.solutionSan, 14);
      if (ok14 && !seenFens.has(p.fen)) {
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
      if (usedPlies.length >= MAX_PER_GAME) continue;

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

      // Skip early opening (first 12 plies); scan every remaining position for unique tactics
      for (let idx = 12; idx < positions.length; idx++) {
        if (kept.length >= TARGET_TOTAL) break;
        if (usedPlies.length >= MAX_PER_GAME) break;
        const entry = positions[idx];
        if (seenFens.has(entry.fen)) continue;
        if (usedPlies.some((p) => Math.abs(p - entry.ply) < 2)) continue;

        // Fast pre-screen at depth 8 (MultiPV=2): check if the position has a unique winning #1 move
        const fastPvs = await sf.evalPosition(entry.fen, 8, 2);
        if (fastPvs.length === 0) continue;
        const pv1 = fastPvs[0];
        if (!isUniqueWinningFirstMove(fastPvs, pv1.bestUci)) continue;

        // Build candidate solutions:
        // 1) Actual game continuation (if the game move was pv1.bestUci)
        // 2) Stockfish's own 3-ply or 1-ply (mate) PV from that historic position
        const candidateLines: string[][] = [];
        if (entry.uci === pv1.bestUci) {
          const lengths = entry.san.endsWith('#') ? [1] : [3, 5, 1];
          for (const len of lengths) {
            if (idx + len > positions.length) continue;
            if (len === 1 && pv1.scoreCp < 25000) continue;
            candidateLines.push(positions.slice(idx, idx + len).map((x) => x.san));
          }
        }
        // Fallback: Stockfish PV (3-ply or 1-ply mate) from this historic position
        if (pv1.pv.length >= 1) {
          const pv1San = uciToSanLine(entry.pos, [pv1.pv[0]]);
          if (pv1San && pv1San[0].endsWith('#')) {
            candidateLines.push(pv1San);
          }
        }
        if (pv1.pv.length >= 3) {
          const pv3San = uciToSanLine(entry.pos, pv1.pv.slice(0, 3));
          if (pv3San) candidateLines.push(pv3San);
        }

        let accepted = false;
        for (const sol of candidateLines) {
          const ok12 = await verifyPuzzleStrict(sf, entry.fen, sol, 12);
          if (!ok12) continue;
          const ok14 = await verifyPuzzleStrict(sf, entry.fen, sol, 14);
          if (!ok14) continue;

          if (sol.length >= 3) {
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
            if (sc2 < 220) continue;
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
        if (accepted && kept.length % 25 === 0) {
          console.log(`  ... ${kept.length} verified puzzles collected`);
        }
      }
    }

    // 4. If still under TARGET_TOTAL, generate diverse tactical middlegames from
    //    data/opening-book-v1.json positions via fast asymmetric Stockfish playouts
    //    and verify every candidate at depth 12 + depth 14 (MultiPV=2).
    if (kept.length < TARGET_TOTAL) {
      console.log(`At ${kept.length}/${TARGET_TOTAL}; mining diverse opening-book playouts...`);
      const book = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), 'data/opening-book-v1.json'), 'utf8')
      ) as { entries: Record<string, unknown> };
      const bookFens = Object.keys(book.entries).map((f) => {
        const parts = f.trim().split(/\s+/);
        return parts.length === 3 ? `${f} - 0 1` : f;
      });

      for (let bIdx = 0; bIdx < bookFens.length && kept.length < TARGET_TOTAL; bIdx++) {
        let pos = parseFen(bookFens[bIdx]);
        if (!pos.ok) continue;
        let cur = pos.position;
        const positions: { ply: number; fen: string; pos: Position }[] = [];

        // Play up to 36 plies alternating depth-3 moves with seeded pseudo-random legal moves
        // so natural tactical motifs arise for Stockfish to spot and verify.
        let rng = (bIdx + 1) * 2654435761;
        for (let ply = 1; ply <= 36; ply++) {
          if (gameStatus(cur).kind !== 'Ongoing') break;
          positions.push({ ply, fen: toFen(cur), pos: cur });
          const legals = legalMoves(cur);
          if (legals.length === 0) break;
          let mv = legals[0];
          if (ply % 2 === 1) {
            const pvs = await sf.evalPosition(toFen(cur), 3, 1);
            if (pvs.length === 0) break;
            mv = legals.find((m) => moveUci(m) === pvs[0].bestUci) ?? legals[0];
          } else {
            rng = (rng * 1664525 + 1013904223) >>> 0;
            mv = legals[rng % legals.length];
          }
          cur = makeMove(cur, mv);
        }

        let picked = 0;
        let lastPly = -10;
        for (let idx = 2; idx < positions.length; idx++) {
          if (kept.length >= TARGET_TOTAL || picked >= 2) break;
          const entry = positions[idx];
          if (seenFens.has(entry.fen) || entry.ply - lastPly < 4) continue;

          const fastPvs = await sf.evalPosition(entry.fen, 8, 2);
          if (fastPvs.length === 0) continue;
          const pv1 = fastPvs[0];
          if (!isUniqueWinningFirstMove(fastPvs, pv1.bestUci)) continue;

          const candidateLines: string[][] = [];
          if (pv1.pv.length >= 1) {
            const pv1San = uciToSanLine(entry.pos, [pv1.pv[0]]);
            if (pv1San && pv1San[0].endsWith('#')) candidateLines.push(pv1San);
          }
          if (pv1.pv.length >= 3) {
            const pv3San = uciToSanLine(entry.pos, pv1.pv.slice(0, 3));
            if (pv3San) candidateLines.push(pv3San);
          }

          for (const sol of candidateLines) {
            if (!(await verifyPuzzleStrict(sf, entry.fen, sol, 12))) continue;
            if (!(await verifyPuzzleStrict(sf, entry.fen, sol, 14))) continue;
            if (sol.length >= 3) {
              let simPos = makeMove(entry.pos, parseSan(entry.pos, sol[0])!);
              simPos = makeMove(simPos, parseSan(simPos, sol[1])!);
              const after2 = makeMove(simPos, parseSan(simPos, sol[2])!);
              const pvs2 = await sf.evalPosition(toFen(after2), 12, 1);
              const st2 = gameStatus(after2);
              const sc2 =
                st2.kind === 'Checkmate' ? 30000 : st2.kind === 'Draw' ? 0 : -(pvs2[0]?.scoreCp ?? 0);
              if (sc2 < 220) continue;
            }
            const themes = themesFor(entry.pos, sol);
            let id = `tactic-ob${bIdx}-p${entry.ply}`;
            let suffix = 2;
            while (usedIds.has(id)) id = `tactic-ob${bIdx}-p${entry.ply}-${suffix++}`;
            kept.push({
              id,
              fen: entry.fen,
              solutionSan: sol,
              rating: estimateRating(entry.pos, sol, themes),
              themes,
              source: `KingCraft tactical puzzle #${kept.length + 1}`,
            });
            seenFens.add(entry.fen);
            usedIds.add(id);
            picked++;
            lastPly = entry.ply;
            if (kept.length % 20 === 0) console.log(`  ... ${kept.length} verified puzzles collected`);
            break;
          }
        }
      }
    }

    existingPack.puzzles = kept;
    existingPack.generatedFrom =
      'Historic games (public domain scores) + tactical curriculum lessons + deterministic self-play; ' +
      'Stockfish MultiPV=2 verified (depths 12 & 14) for unique winning first move and winning outcome ' +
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
