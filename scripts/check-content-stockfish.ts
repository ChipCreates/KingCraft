#!/usr/bin/env npx tsx
/**
 * Dev-only external Stockfish verifier for KingCraft lessons and puzzles.
 * Spawns an external local Stockfish binary over UCI stdio (never links or
 * ships GPLv3 code; strictly dev/CI verification).
 *
 * Usage:
 *   STOCKFISH_BIN=/path/to/stockfish npx tsx scripts/check-content-stockfish.ts
 *   npx tsx scripts/check-content-stockfish.ts --stockfish /path/to/stockfish --depth 12
 *   npx tsx scripts/check-content-stockfish.ts --lessons-only
 *   npx tsx scripts/check-content-stockfish.ts --puzzles-only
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
  moveUci,
  parseFen,
  parseSan,
  Position,
  toFen,
} from '../src/engine/core';

interface PvInfo {
  multipv: number;
  scoreCp: number; // side-to-move POV; mate encoded as +/- (30000 - ply)
  isMate: boolean;
  mateIn?: number;
  bestUci: string;
}

class StockfishClient {
  private proc: ChildProcessWithoutNullStreams;
  private rl: readline.Interface;
  private queue: ((line: string) => void)[] = [];

  constructor(binaryPath: string, threads = 1, hashMb = 64) {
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

  async evalPosition(fen: string, depth: number, multiPv = 1): Promise<PvInfo[]> {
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
          const pvMatch = line.match(/\bpv ([a-h][1-8][a-h][1-8][qrbn]?)/);
          if (!pvMatch) return;
          let scoreCp = 0;
          let isMate = false;
          let mateIn: number | undefined;
          if (cpMatch) {
            scoreCp = parseInt(cpMatch[1], 10);
          } else if (mateMatch) {
            isMate = true;
            mateIn = parseInt(mateMatch[1], 10);
            scoreCp = mateIn > 0 ? 30000 - mateIn * 10 : -30000 - mateIn * 10;
          } else {
            return;
          }
          pvs.set(multipv, {
            multipv,
            scoreCp,
            isMate,
            mateIn,
            bestUci: pvMatch[1],
          });
        } else if (line.startsWith('bestmove ')) {
          this.queue.shift();
          const sorted = [...pvs.values()].sort((a, b) => a.multipv - b.multipv);
          resolve(sorted);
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

interface BranchNode {
  role: 'player' | 'opponent';
  move: string;
  correct?: boolean;
  feedback?: string;
  children?: BranchNode[];
}

interface Lesson {
  id: string;
  stage: string;
  title: string;
  fen: string;
  expectedResult?: 'win' | 'draw';
  root: BranchNode[];
}

interface Puzzle {
  id: string;
  fen: string;
  solutionSan: string[];
  rating: number;
  themes: string[];
  source: string;
}

function resolveStockfishBinary(cliArg?: string): string {
  const candidates = [
    cliArg,
    process.env.STOCKFISH_BIN,
    '/home/chip/tools/stockfish/stockfish/stockfish-linux-x86-64-universal',
    '/usr/games/stockfish',
    '/usr/bin/stockfish',
    'stockfish',
  ].filter((x): x is string => Boolean(x));

  for (const c of candidates) {
    if (c === 'stockfish' || fs.existsSync(c)) return c;
  }
  throw new Error(
    'Stockfish binary not found. Pass --stockfish <path> or set STOCKFISH_BIN.'
  );
}

function scoreAfterMoveFromMoverPov(posAfter: Position, sfAfter: PvInfo[]): number {
  const st = gameStatus(posAfter);
  if (st.kind === 'Checkmate') return 30000; // mover just delivered mate
  if (st.kind === 'Draw') return 0;
  if (sfAfter.length === 0) return 0;
  return -sfAfter[0].scoreCp;
}

function fmtPawns(cp: number): string {
  if (Math.abs(cp) >= 25000) return cp > 0 ? '+M' : '-M';
  const sign = cp >= 0 ? '+' : '';
  return `${sign}${(cp / 100).toFixed(2)}`;
}

async function auditLessons(sf: StockfishClient, depth: number): Promise<number> {
  const curPath = path.resolve(process.cwd(), 'lessons/curriculum-v2.json');
  const pack = JSON.parse(fs.readFileSync(curPath, 'utf8')) as { lessons: Lesson[] };

  let errors = 0;
  let checkedMoves = 0;
  const evalCache = new Map<string, PvInfo[]>();

  async function cachedEval(fen: string): Promise<PvInfo[]> {
    const key = fen.split(' ').slice(0, 4).join(' ');
    const hit = evalCache.get(key);
    if (hit) return hit;
    const res = await sf.evalPosition(fen, depth, 1);
    evalCache.set(key, res);
    return res;
  }

  async function walk(pos: Position, nodes: BranchNode[], lesson: Lesson, line: string[]): Promise<void> {
    const fenBefore = toFen(pos);
    let beforePv: PvInfo[] | null = null;
    const hasCorrectPlayer = nodes.some((n) => n.role === 'player' && n.correct);
    if (hasCorrectPlayer) {
      beforePv = await cachedEval(fenBefore);
    }

    for (const n of nodes) {
      const mv = parseSan(pos, n.move);
      if (!mv) {
        console.error(`[LESSON ILLEGAL] ${lesson.id} ${[...line, n.move].join(' ')}`);
        errors++;
        continue;
      }
      const nextPos = makeMove(pos, mv);
      const nextLine = [...line, n.move];
      const fb = n.feedback ?? '';
      const fbl = fb.toLowerCase();

      // Text truth checks
      if (fbl.includes('the reply is forced') && legalMoves(nextPos).length > 1) {
        console.error(
          `[TEXT FALSE-FORCED] ${lesson.id} ${nextLine.join(' ')} (${legalMoves(nextPos).length} legal replies)`
        );
        errors++;
      }
      if (
        n.role === 'player' &&
        n.correct === false &&
        /\bstalemate[s!]|\bthat stalemates\b/.test(fbl) &&
        !(gameStatus(nextPos).kind === 'Draw' && (gameStatus(nextPos) as { reason?: string }).reason === 'Stalemate')
      ) {
        console.error(
          `[TEXT FALSE-STALEMATE] ${lesson.id} ${nextLine.join(' ')} (status=${JSON.stringify(gameStatus(nextPos))})`
        );
        errors++;
      }
      if (
        n.role === 'opponent' &&
        (fbl.includes('forced recapture') || fbl.includes('only move')) &&
        legalMoves(pos).length > 1
      ) {
        // Check if another legal opponent move avoids getting mated or beats the scripted move by > 200cp
        const oppBest = await cachedEval(fenBefore);
        const oppAfter = await cachedEval(toFen(nextPos));
        const scriptedScore = scoreAfterMoveFromMoverPov(nextPos, oppAfter);
        if (oppBest.length > 0 && oppBest[0].scoreCp - scriptedScore > 200) {
          console.error(
            `[TEXT FALSE-FORCED-OPP] ${lesson.id} ${nextLine.join(' ')}: "${fb}" (best=${oppBest[0].bestUci} ${fmtPawns(oppBest[0].scoreCp)} vs scripted ${fmtPawns(scriptedScore)})`
          );
          errors++;
        }
      }

      // Stockfish quality check for every marked correct: true player move
      if (n.role === 'player' && n.correct) {
        checkedMoves++;
        const bestBefore = beforePv && beforePv.length > 0 ? beforePv[0].scoreCp : 0;
        const bestUci = beforePv && beforePv.length > 0 ? beforePv[0].bestUci : '';
        if (moveUci(mv) !== bestUci) {
          const afterPv = await cachedEval(toFen(nextPos));
          const afterCp = scoreAfterMoveFromMoverPov(nextPos, afterPv);
          const drop = bestBefore - afterCp;

          // Flag any accepted move that loses > 1.20 pawns AND doesn't stay trivially crushing (>= +4.00)
          const isStillCrushing = afterCp >= 400 && bestBefore >= 500;
          if (drop > 120 && !isStillCrushing) {
            console.error(
              `[LESSON BAD-CORRECT] ${lesson.id} | ${nextLine.join(' ')} | ${fmtPawns(bestBefore)} -> ${fmtPawns(afterCp)} (drop ${(drop / 100).toFixed(2)}, best ${bestUci})`
            );
            errors++;
          }
        }
      }

      await walk(nextPos, n.children ?? [], lesson, nextLine);
    }
  }

  for (const lesson of pack.lessons) {
    const parsed = parseFen(lesson.fen);
    if (!parsed.ok) {
      console.error(`[LESSON BAD-FEN] ${lesson.id}: ${parsed.error}`);
      errors++;
      continue;
    }
    await walk(parsed.position, lesson.root ?? [], lesson, []);
  }

  console.log(`Lessons checked: ${pack.lessons.length} lessons, ${checkedMoves} correct moves, ${errors} issue(s).`);
  return errors;
}

async function auditPuzzles(sf: StockfishClient, depth: number): Promise<number> {
  const puzPath = path.resolve(process.cwd(), 'data/puzzles-v1.json');
  const pack = JSON.parse(fs.readFileSync(puzPath, 'utf8')) as { puzzles: Puzzle[] };

  let errors = 0;
  let checked = 0;

  for (const p of pack.puzzles) {
    checked++;
    const parsed = parseFen(p.fen);
    if (!parsed.ok) {
      console.error(`[PUZZLE BAD-FEN] ${p.id}: ${parsed.error}`);
      errors++;
      continue;
    }
    let pos = parsed.position;
    const solverColor = pos.sideToMove;
    let legal = true;
    const ucis: string[] = [];
    for (const san of p.solutionSan) {
      const mv = parseSan(pos, san);
      if (!mv) {
        console.error(`[PUZZLE ILLEGAL] ${p.id} move=${san}`);
        errors++;
        legal = false;
        break;
      }
      ucis.push(moveUci(mv));
      pos = makeMove(pos, mv);
    }
    if (!legal) continue;

    // 1. Check uniqueness & soundness on move 1 using MultiPV=2
    const startPvs = await sf.evalPosition(p.fen, depth, 2);
    const firstUci = ucis[0];

    // 2. Check final position evaluation from solver's POV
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

    const isDefense = p.themes.includes('defense');
    const minFinalCp = isDefense ? -50 : 150;

    if (finalSolverCp < minFinalCp) {
      console.error(
        `[PUZZLE WEAK-END] ${p.id} (${p.solutionSan.join(' ')}) end=${fmtPawns(finalSolverCp)} < ${fmtPawns(minFinalCp)}`
      );
      errors++;
      continue;
    }

    // Check first move wasn't a major miss vs engine #1, and no near-equal alternate winning first move
    if (startPvs.length >= 1 && startPvs[0].bestUci !== firstUci) {
      // Evaluate position immediately after solver's first move
      const mv0 = parseSan(parsed.position, p.solutionSan[0])!;
      const after0 = makeMove(parsed.position, mv0);
      const after0Pvs = await sf.evalPosition(toFen(after0), depth, 1);
      const after0Cp = scoreAfterMoveFromMoverPov(after0, after0Pvs);
      if (startPvs[0].scoreCp - after0Cp > 120 && !(after0Cp >= 25000)) {
        console.error(
          `[PUZZLE SUBOPTIMAL-FIRST] ${p.id} played=${firstUci} (${fmtPawns(after0Cp)}) vs best=${startPvs[0].bestUci} (${fmtPawns(startPvs[0].scoreCp)})`
        );
        errors++;
        continue;
      }
    }

    if (startPvs.length >= 2) {
      const pv1 = startPvs[0];
      const pv2 = startPvs[1];
      const bothMate = pv1.scoreCp >= 25000 && pv2.scoreCp >= 25000;
      const secondAlsoWinning =
        bothMate || (pv2.scoreCp >= 200 && pv1.scoreCp - pv2.scoreCp <= 100);
      if (secondAlsoWinning) {
        console.error(
          `[PUZZLE DUAL-SOLUTION] ${p.id} #1=${pv1.bestUci} (${fmtPawns(pv1.scoreCp)}) #2=${pv2.bestUci} (${fmtPawns(pv2.scoreCp)})`
        );
        errors++;
      }
    }
  }

  console.log(`Puzzles checked: ${checked}, ${errors} issue(s).`);
  return errors;
}

async function main() {
  const args = process.argv.slice(2);
  let sfArg: string | undefined;
  let depth = 12;
  let lessonsOnly = false;
  let puzzlesOnly = false;

  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--stockfish') sfArg = args[++i];
    else if (args[i] === '--depth') depth = parseInt(args[++i], 10);
    else if (args[i] === '--lessons-only') lessonsOnly = true;
    else if (args[i] === '--puzzles-only') puzzlesOnly = true;
  }

  const bin = resolveStockfishBinary(sfArg);
  console.log(`Using Stockfish: ${bin} (depth=${depth})`);
  const sf = new StockfishClient(bin, 1, 64);

  let totalErrors = 0;
  try {
    if (!puzzlesOnly) totalErrors += await auditLessons(sf, depth);
    if (!lessonsOnly) totalErrors += await auditPuzzles(sf, depth);
  } finally {
    sf.close();
  }

  if (totalErrors > 0) {
    console.error(`\nFAILED: ${totalErrors} content issue(s) found.`);
    process.exit(1);
  }
  console.log('\nPASS: All lessons and puzzles passed Stockfish verification.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
