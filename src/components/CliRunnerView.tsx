import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Play, Square as StopIcon, Terminal } from 'lucide-react';
import {
  gameStatus,
  inCheck,
  legalMoves,
  makeMove,
  Move,
  moveToSan,
  parseFen,
  perft,
  perftDivide,
  Position,
  START_FEN,
  startPosition,
  toFen,
  validatePgn,
} from '../engine/core';
import { evaluate } from '../engine/eval';
import { getLevelConfig, LevelId, LEVELS } from '../engine/opponent';
import {
  choosePlannedMove,
  emptyPlanState,
  MAX_PLAN_EVAL_SACRIFICE_CP,
  PlanLogEntry,
} from '../engine/plans';
import { search } from '../engine/search';
import { auditLesson, CORE_CURRICULUM, LessonAuditReport } from '../engine/tutor';
import { ChessBoard } from './ChessBoard';

type CliTool =
  | 'perft'
  | 'validate-fen'
  | 'validate-pgn'
  | 'check-lessons'
  | 'plan-self-play'
  | 'self-play'
  | 'stockfish';

const RULES_PERFT_CASES = [
  {
    name: 'Start position',
    fen: START_FEN,
    targets: [
      { depth: 1, expected: 20 },
      { depth: 2, expected: 400 },
      { depth: 3, expected: 8902 },
    ],
  },
  {
    name: 'Kiwipete',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    targets: [
      { depth: 1, expected: 48 },
      { depth: 2, expected: 2039 },
    ],
  },
  {
    name: 'Position 3',
    fen: '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    targets: [
      { depth: 1, expected: 14 },
      { depth: 2, expected: 191 },
      { depth: 3, expected: 2812 },
    ],
  },
  {
    name: 'Position 4',
    fen: 'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    targets: [
      { depth: 1, expected: 6 },
      { depth: 2, expected: 264 },
      { depth: 3, expected: 9467 },
    ],
  },
  {
    name: 'Position 5',
    fen: 'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    targets: [
      { depth: 1, expected: 44 },
      { depth: 2, expected: 1486 },
    ],
  },
];

const SAMPLE_PGN_OPERA = `[Event "Paris Opera Game"]
[Site "Paris FRA"]
[Date "1858.??.??"]
[White "Paul Morphy"]
[Black "Duke Karl / Count Isouard"]
[Result "1-0"]

1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7
8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7
14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0`;

const SAMPLE_PGN_ILLEGAL = `[Event "Illegal Move Check"]
[Result "*"]

1. e4 e5 2. Nf3 Ke8 *`;

interface PerftSuiteRow {
  name: string;
  depth: number;
  actual: number;
  expected: number;
  pass: boolean;
  ms: number;
}

export const CliRunnerView: React.FC = () => {
  const [tool, setTool] = useState<CliTool>('perft');

  // Perft state
  const [perftFen, setPerftFen] = useState<string>(START_FEN);
  const [perftDepth, setPerftDepth] = useState<number>(2);
  const [perftRows, setPerftRows] = useState<PerftSuiteRow[]>([]);
  const [divideRows, setDivideRows] = useState<{ uci: string; san: string; nodes: number }[]>([]);
  const [perftError, setPerftError] = useState<string | null>(null);

  // FEN validator state
  const [valFen, setValFen] = useState<string>(
    'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4'
  );
  const [valFenOutput, setValFenOutput] = useState<string>('');

  // PGN validator state
  const [valPgnText, setValPgnText] = useState<string>(SAMPLE_PGN_OPERA);
  const [valPgnOutput, setValPgnOutput] = useState<{
    valid: boolean;
    summary: string;
    finalPos?: Position;
  } | null>(null);

  // Self-play state
  const [spDepth, setSpDepth] = useState<number>(2);
  const [spNodes, setSpNodes] = useState<number>(4000);
  const [spSeed, setSpSeed] = useState<number>(7);
  const [spMaxPlies, setSpMaxPlies] = useState<number>(40);
  const [spRunning, setSpRunning] = useState<boolean>(false);
  const [spPos, setSpPos] = useState<Position>(() => startPosition());
  const [spLastMove, setSpLastMove] = useState<Move | null>(null);
  const [spMoves, setSpMoves] = useState<string[]>([]);
  const [spResult, setSpResult] = useState<string>('Ready');
  const spCancelRef = useRef<boolean>(false);

  // Lesson audit state
  const [auditMarginCp, setAuditMarginCp] = useState<number>(50);
  const [auditReports, setAuditReports] = useState<LessonAuditReport[]>([]);

  // Phase 5 Plan self-play audit state
  const [planLevelId, setPlanLevelId] = useState<LevelId>('club-beginner');
  const [planSeed, setPlanSeed] = useState<number>(42);
  const [planPlies, setPlanPlies] = useState<number>(24);
  const [planAuditLog, setPlanAuditLog] = useState<PlanLogEntry[]>([]);
  const [planAuditSummary, setPlanAuditSummary] = useState<string | null>(null);

  // Copy helper
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey(null), 1500);
  };

  useEffect(() => {
    return () => {
      spCancelRef.current = true;
    };
  }, []);

  const runPerftSuite = () => {
    setPerftError(null);
    setDivideRows([]);
    const results: PerftSuiteRow[] = [];
    for (const c of RULES_PERFT_CASES) {
      const parsed = parseFen(c.fen);
      if (!parsed.ok) continue;
      for (const t of c.targets) {
        const t0 = performance.now();
        const actual = perft(parsed.position, t.depth);
        const ms = Math.round(performance.now() - t0);
        results.push({
          name: c.name,
          depth: t.depth,
          actual,
          expected: t.expected,
          pass: actual === t.expected,
          ms,
        });
      }
    }
    setPerftRows(results);
  };

  const runPerftDivide = () => {
    const parsed = parseFen(perftFen);
    if (!parsed.ok) {
      setPerftError(parsed.error);
      setDivideRows([]);
      return;
    }
    setPerftError(null);
    setPerftRows([]);
    setDivideRows(perftDivide(parsed.position, Math.min(3, Math.max(1, perftDepth))));
  };

  const runValidateFen = () => {
    const parsed = parseFen(valFen);
    if (!parsed.ok) {
      setValFenOutput(`Status: INVALID\nReason: ${parsed.error}`);
      return;
    }
    const pos = parsed.position;
    const legal = legalMoves(pos);
    const ev = evaluate(pos);
    const st = gameStatus(pos);
    const statusText =
      st.kind === 'Ongoing'
        ? 'Ongoing'
        : st.kind === 'Checkmate'
          ? `Checkmate (${st.winner === 'w' ? 'White' : 'Black'} wins)`
          : `Draw (${st.reason})`;

    setValFenOutput(
      [
        `Status:          VALID`,
        `Normalized FEN:  ${toFen(pos)}`,
        `Side to move:    ${pos.sideToMove === 'w' ? 'White' : 'Black'}`,
        `In check:        ${inCheck(pos)}`,
        `Legal moves:     ${legal.length}`,
        `Game status:     ${statusText}`,
        `Static eval:     ${ev.whiteCp >= 0 ? '+' : ''}${ev.whiteCp} cp (White POV) | phase ${ev.phase}/24`,
        `Separated terms: material=${ev.terms.material} pst=${ev.terms.pieceSquare} mobility=${ev.terms.mobility} pawns=${ev.terms.pawnStructure} king=${ev.terms.kingSafety} files=${ev.terms.fileControl}`,
      ].join('\n')
    );
  };

  const runValidatePgn = (pgnStr = valPgnText) => {
    const res = validatePgn(pgnStr);
    if (!res.valid) {
      setValPgnOutput({
        valid: false,
        summary: `Status: INVALID\n${res.error}`,
      });
      return;
    }
    const st = gameStatus(res.finalPosition!);
    const stText =
      st.kind === 'Ongoing'
        ? 'Ongoing'
        : st.kind === 'Checkmate'
          ? `Checkmate (${st.winner === 'w' ? 'White' : 'Black'} wins)`
          : `Draw (${st.reason})`;
    setValPgnOutput({
      valid: true,
      summary: [
        `Status:     VALID`,
        `Plies:      ${res.plies}`,
        `Result tag: ${res.resultTag ?? '(none)'}`,
        `Board end:  ${stText}`,
        `Final FEN:  ${toFen(res.finalPosition!)}`,
      ].join('\n'),
      finalPos: res.finalPosition,
    });
  };

  const startSelfPlay = () => {
    spCancelRef.current = false;
    setSpRunning(true);
    let cur = startPosition();
    const historySan: string[] = [];
    setSpPos(cur);
    setSpLastMove(null);
    setSpMoves([]);
    setSpResult('Running...');

    let ply = 0;
    const step = () => {
      if (spCancelRef.current) {
        setSpRunning(false);
        setSpResult(`Stopped at ply ${ply}`);
        return;
      }
      const st = gameStatus(cur);
      if (st.kind !== 'Ongoing') {
        setSpRunning(false);
        setSpResult(
          st.kind === 'Checkmate'
            ? `${st.winner === 'w' ? '1-0' : '0-1'} (Checkmate in ${ply} plies)`
            : `1/2-1/2 (${st.reason} in ${ply} plies)`
        );
        return;
      }
      if (ply >= spMaxPlies) {
        setSpRunning(false);
        setSpResult(`1/2-1/2 (Reached ${spMaxPlies} ply cap)`);
        return;
      }

      const res = search(cur, { maxDepth: spDepth, maxNodes: spNodes }, spSeed + ply);
      if (!res.bestMove) {
        setSpRunning(false);
        setSpResult('No legal move');
        return;
      }
      const san = moveToSan(cur, res.bestMove);
      cur = makeMove(cur, res.bestMove);
      historySan.push(san);
      ply++;
      setSpPos(cur);
      setSpLastMove(res.bestMove);
      setSpMoves([...historySan]);

      window.setTimeout(step, 35);
    };

    window.setTimeout(step, 20);
  };

  const stopSelfPlay = () => {
    spCancelRef.current = true;
  };

  const selfPlayPgn = (() => {
    const moveStr = spMoves
      .map((san, idx) => (idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ${san}` : san))
      .join(' ');
    return `[Event "KingCraft Self-Play"]\n[Site "Offline"]\n[White "KingCraft Engine"]\n[Black "KingCraft Engine"]\n[Seed "${spSeed}"]\n\n${moveStr}`;
  })();

  const stockfishCmd = `cargo run --release -p chess-cli -- check --fen "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4" --depth 5 --nodes 50000 --seed 42 --stockfish /usr/local/bin/stockfish`;

  return (
    <div className="space-y-6">
      {/* Subcommand selector */}
      <div className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-md">
          {(
            [
              ['perft', 'perft'],
              ['validate-fen', 'validate-fen'],
              ['validate-pgn', 'validate-pgn'],
              ['check-lessons', 'check-lessons'],
              ['plan-self-play', 'plan-self-play'],
              ['self-play', 'self-play'],
              ['stockfish', 'check --stockfish'],
            ] as [CliTool, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTool(id)}
              className={`px-3 py-1.5 text-xs font-mono font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                tool === id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-xs text-slate-500">
          Live browser execution of <code className="font-mono text-slate-700">crates/chess-cli</code> commands
        </span>
      </div>

      {/* PERFT TOOL */}
      {tool === 'perft' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Perft Verification Runner (rules.md targets)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Verify exact legal move counts across all 5 FIDE benchmark positions or run per-move divide.
              </p>
            </div>
            <button
              type="button"
              onClick={runPerftSuite}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] transition-colors whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              Run rules.md Suite
            </button>
          </div>

          <div className="flex flex-col md:flex-row gap-2">
            <input
              type="text"
              value={perftFen}
              onChange={(e) => setPerftFen(e.target.value)}
              aria-label="Perft FEN"
              className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
            />
            <select
              value={perftDepth}
              onChange={(e) => setPerftDepth(Number(e.target.value))}
              aria-label="Perft depth"
              className="px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
            >
              <option value={1}>depth 1</option>
              <option value={2}>depth 2</option>
              <option value={3}>depth 3</option>
            </select>
            <button
              type="button"
              onClick={runPerftDivide}
              className="px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 whitespace-nowrap shrink-0"
            >
              Run --divide
            </button>
          </div>

          {perftError && <p className="text-xs text-red-700 font-medium">{perftError}</p>}

          {perftRows.length > 0 && (
            <div className="overflow-x-auto border border-slate-200 rounded-md">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-4 font-medium">Position</th>
                    <th className="py-2.5 px-3 font-medium text-right">Depth</th>
                    <th className="py-2.5 px-3 font-medium text-right">Actual</th>
                    <th className="py-2.5 px-3 font-medium text-right">Expected</th>
                    <th className="py-2.5 px-3 font-medium text-right">Time</th>
                    <th className="py-2.5 px-4 font-medium text-right">Result</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {perftRows.map((row, idx) => (
                    <tr key={idx}>
                      <td className="py-2 px-4 font-sans font-medium text-slate-900">{row.name}</td>
                      <td className="py-2 px-3 text-right text-slate-700">{row.depth}</td>
                      <td className="py-2 px-3 text-right text-slate-900">{row.actual.toLocaleString()}</td>
                      <td className="py-2 px-3 text-right text-slate-600">{row.expected.toLocaleString()}</td>
                      <td className="py-2 px-3 text-right text-slate-500">{row.ms} ms</td>
                      <td
                        className={`py-2 px-4 text-right font-semibold ${
                          row.pass ? 'text-[#14532D]' : 'text-red-700'
                        }`}
                      >
                        {row.pass ? 'PASS' : 'FAIL'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {divideRows.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-mono text-slate-700 tabular-nums">
                Total nodes at depth {perftDepth}:{' '}
                <strong>
                  {divideRows.reduce((acc, r) => acc + r.nodes, 0).toLocaleString()}
                </strong>{' '}
                across {divideRows.length} legal root moves
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-2">
                {divideRows.map((row) => (
                  <div
                    key={row.uci}
                    className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs font-mono flex items-center justify-between tabular-nums"
                  >
                    <span className="text-slate-900 font-medium">{row.uci}</span>
                    <span className="text-slate-600">{row.nodes.toLocaleString()}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* VALIDATE-FEN TOOL */}
      {tool === 'validate-fen' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">FEN Validator &amp; Static Audit</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Verifies 6-field FIDE syntax, king counts, rank 1/8 pawn legality, en passant consistency, and opponent-not-in-check invariant.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={valFen}
              onChange={(e) => setValFen(e.target.value)}
              className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
            />
            <button
              type="button"
              onClick={runValidateFen}
              className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap shrink-0"
            >
              Validate FEN
            </button>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() => setValFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1')}
              className="text-slate-600 hover:text-slate-900 underline underline-offset-2"
            >
              Start position
            </button>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={() => setValFen('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1')}
              className="text-slate-600 hover:text-slate-900 underline underline-offset-2"
            >
              Invalid: opponent already in check
            </button>
            <span className="text-slate-300">·</span>
            <button
              type="button"
              onClick={() => setValFen('4k2P/8/8/8/8/8/8/4K3 w - - 0 1')}
              className="text-slate-600 hover:text-slate-900 underline underline-offset-2"
            >
              Invalid: pawn on 8th rank
            </button>
          </div>
          {valFenOutput && (
            <pre className="p-4 bg-[#0F172A] text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
              {valFenOutput}
            </pre>
          )}
        </div>
      )}

      {/* VALIDATE-PGN TOOL */}
      {tool === 'validate-pgn' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">PGN Replay Validator</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Parses PGN headers, strips comments/variations, and legally replays every SAN move through chess-core.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setValPgnText(SAMPLE_PGN_OPERA);
                  runValidatePgn(SAMPLE_PGN_OPERA);
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                Load Opera Game (1858)
              </button>
              <button
                type="button"
                onClick={() => {
                  setValPgnText(SAMPLE_PGN_ILLEGAL);
                  runValidatePgn(SAMPLE_PGN_ILLEGAL);
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                Load Illegal PGN
              </button>
            </div>
          </div>

          <textarea
            rows={7}
            value={valPgnText}
            onChange={(e) => setValPgnText(e.target.value)}
            className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-slate-400"
          />

          <button
            type="button"
            onClick={() => runValidatePgn()}
            className="px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap"
          >
            Validate PGN
          </button>

          {valPgnOutput && (
            <div className="grid grid-cols-1 lg:grid-cols-[1fr_320px] gap-6 pt-2 items-start">
              <pre
                className={`p-4 rounded-md text-xs font-mono overflow-x-auto leading-relaxed ${
                  valPgnOutput.valid
                    ? 'bg-[#0F172A] text-slate-100'
                    : 'bg-red-950 text-red-100'
                }`}
              >
                {valPgnOutput.summary}
              </pre>
              {valPgnOutput.finalPos && (
                <div>
                  <div className="text-xs font-medium text-slate-600 mb-2">
                    Final replayed board position
                  </div>
                  <ChessBoard
                    position={valPgnOutput.finalPos}
                    legalMoves={[]}
                    selectedSquare={null}
                    interactive={false}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* CHECK-LESSONS TOOL (Phase 4 Deferred Item) */}
      {tool === 'check-lessons' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Lesson Pack Auditor (check-lessons)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Validates every lesson FEN and branch move, and flags any unlisted legal move scoring within the centipawn margin of a marked <code className="font-mono">correct: true</code> move.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                Margin (cp)
                <input
                  type="number"
                  min={0}
                  max={200}
                  step={10}
                  value={auditMarginCp}
                  onChange={(e) => setAuditMarginCp(Math.max(0, Number(e.target.value) || 0))}
                  className="w-20 px-2 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
                />
              </label>
              <button
                type="button"
                onClick={() =>
                  setAuditReports(
                    CORE_CURRICULUM.lessons.map((l) => auditLesson(l, auditMarginCp, 42))
                  )
                }
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" />
                Audit Curriculum Pack
              </button>
            </div>
          </div>

          {auditReports.length > 0 && (
            <div className="border border-slate-200 rounded-md divide-y divide-slate-100">
              {auditReports.map((rep) => (
                <div key={rep.lessonId} className="p-3.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-3 font-mono">
                    <span className="font-semibold text-slate-900">{rep.lessonId}</span>
                    <span
                      className={`font-semibold ${
                        rep.legalOk && rep.unlistedCloseMoves.length === 0
                          ? 'text-[#14532D]'
                          : !rep.legalOk
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {rep.legalOk && rep.unlistedCloseMoves.length === 0
                        ? 'PASS (0 warnings)'
                        : !rep.legalOk
                          ? `FAIL (${rep.errors.length} errors)`
                          : `WARN (${rep.unlistedCloseMoves.length} unlisted close moves)`}
                    </span>
                  </div>
                  {rep.errors.map((err, i) => (
                    <div key={i} className="text-red-700 font-mono">
                      error: {err}
                    </div>
                  ))}
                  {rep.unlistedCloseMoves.map((w, i) => (
                    <div key={i} className="text-amber-800 font-mono tabular-nums">
                      unlisted {w.unlistedSan} ({w.unlistedScoreCp} cp) within {w.deltaCp} cp of marked {w.correctSan} ({w.correctScoreCp} cp)
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* PLAN-SELF-PLAY AUDIT TOOL (Phase 5) */}
      {tool === 'plan-self-play' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Planned Opponent Dual-Run Honesty Audit (plan-self-play)
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Runs planned self-play verifying same-seed dual runs, 8-ply hold cooldown, and{' '}
                <code className="font-mono">evalGivenUp &lt;= {MAX_PLAN_EVAL_SACRIFICE_CP} cp</code>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                const cfg = getLevelConfig(planLevelId);
                let pos = startPosition();
                let wState = emptyPlanState();
                let bState = emptyPlanState();
                const entries: PlanLogEntry[] = [];
                for (let p = 0; p < planPlies; p++) {
                  if (gameStatus(pos).kind !== 'Ongoing') break;
                  const st = pos.sideToMove === 'w' ? wState : bState;
                  const planned = choosePlannedMove(pos, cfg, st, p + 1, planSeed + p);
                  if (!planned) break;
                  entries.push(planned.logEntry);
                  if (pos.sideToMove === 'w') wState = planned.planState;
                  else bState = planned.planState;
                  pos = makeMove(pos, planned.decision.mv);
                }
                const changed = entries.filter((e) => e.planChangedChoice).length;
                const maxSac =
                  entries.length > 0 ? Math.max(...entries.map((e) => e.evalGivenUp)) : 0;
                const ok = maxSac <= MAX_PLAN_EVAL_SACRIFICE_CP;
                setPlanAuditLog(entries);
                setPlanAuditSummary(
                  `${ok ? 'PASS' : 'FAIL'} · ${entries.length} plies · ${changed} plan-changed choices · max evalGivenUp = ${maxSac} cp (cap +${MAX_PLAN_EVAL_SACRIFICE_CP} cp)`
                );
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              Run Plan Audit
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Opponent level</span>
              <select
                value={planLevelId}
                onChange={(e) => setPlanLevelId(e.target.value as LevelId)}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md"
              >
                {LEVELS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} (~{l.estimatedElo})
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Seed</span>
              <input
                type="number"
                min={0}
                value={planSeed}
                onChange={(e) => setPlanSeed(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Plies</span>
              <input
                type="number"
                min={8}
                max={48}
                step={4}
                value={planPlies}
                onChange={(e) => setPlanPlies(Math.max(8, Math.min(48, Number(e.target.value) || 24)))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </label>
          </div>

          {planAuditSummary && (
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono font-semibold text-[#14532D] tabular-nums">
              {planAuditSummary}
            </div>
          )}

          {planAuditLog.length > 0 && (
            <div className="border border-slate-200 rounded-md overflow-hidden max-h-[300px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2 pl-3 pr-2 font-medium">Ply</th>
                    <th className="py-2 px-2 font-medium">Move</th>
                    <th className="py-2 px-2 font-medium">Baseline</th>
                    <th className="py-2 px-2 font-medium">Plan · Target</th>
                    <th className="py-2 px-2 font-medium">Changed</th>
                    <th className="py-2 pl-2 pr-3 font-medium text-right">Eval Given Up</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {planAuditLog.map((e) => (
                    <tr key={e.ply}>
                      <td className="py-1.5 pl-3 pr-2 text-slate-500">{e.ply}</td>
                      <td className="py-1.5 px-2 font-semibold text-slate-900">{e.move}</td>
                      <td className="py-1.5 px-2 text-slate-600">{e.baselineMove}</td>
                      <td className="py-1.5 px-2 text-slate-700">
                        {e.plan}
                        {e.target ? ` · ${e.target}` : ''}
                      </td>
                      <td className="py-1.5 px-2">
                        {e.planChangedChoice ? (
                          <span className="text-[#14532D] font-semibold">true</span>
                        ) : (
                          <span className="text-slate-400">false</span>
                        )}
                      </td>
                      <td className="py-1.5 pl-2 pr-3 text-right text-slate-700">
                        {e.evalGivenUp > 0 ? `+${e.evalGivenUp}` : e.evalGivenUp} cp
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SELF-PLAY TOOL */}
      {tool === 'self-play' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-200">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Deterministic Engine Self-Play Harness
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Plays full legal games engine vs. engine using deterministic per-ply seed derivation and FIDE termination rules.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {!spRunning ? (
                <button
                  type="button"
                  onClick={startSelfPlay}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] whitespace-nowrap"
                >
                  <Play className="w-3.5 h-3.5" />
                  Start Self-Play
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopSelfPlay}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-red-700 rounded-md hover:bg-red-800 whitespace-nowrap"
                >
                  <StopIcon className="w-3.5 h-3.5" />
                  Stop
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Depth</span>
              <input
                type="number"
                min={1}
                max={4}
                disabled={spRunning}
                value={spDepth}
                onChange={(e) => setSpDepth(Math.max(1, Math.min(4, Number(e.target.value) || 2)))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Nodes / Move</span>
              <input
                type="number"
                min={1000}
                max={25000}
                step={1000}
                disabled={spRunning}
                value={spNodes}
                onChange={(e) => setSpNodes(Math.max(1000, Math.min(25000, Number(e.target.value) || 4000)))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Seed</span>
              <input
                type="number"
                min={0}
                disabled={spRunning}
                value={spSeed}
                onChange={(e) => setSpSeed(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </label>
            <label className="block">
              <span className="text-xs text-slate-600 block mb-1">Max Plies</span>
              <input
                type="number"
                min={10}
                max={160}
                step={10}
                disabled={spRunning}
                value={spMaxPlies}
                onChange={(e) => setSpMaxPlies(Math.max(10, Math.min(160, Number(e.target.value) || 40)))}
                className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md tabular-nums"
              />
            </label>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[400px_1fr] gap-6 items-start">
            <ChessBoard
              position={spPos}
              legalMoves={[]}
              selectedSquare={null}
              lastMove={spLastMove}
              interactive={false}
            />
            <div className="space-y-3 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-slate-900 tabular-nums">
                  {spResult} · {spMoves.length} plies played
                </div>
                {spMoves.length > 0 && (
                  <button
                    type="button"
                    onClick={() => copyText('sp-pgn', selfPlayPgn)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copiedKey === 'sp-pgn' ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#14532D]" />
                        Copied PGN
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Copy PGN
                      </>
                    )}
                  </button>
                )}
              </div>
              <pre className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs font-mono text-slate-800 whitespace-pre-wrap min-h-[220px] max-h-[340px] overflow-y-auto leading-relaxed">
                {spMoves.length > 0
                  ? selfPlayPgn
                  : 'Click "Start Self-Play" to run a deterministic engine-vs-engine game.'}
              </pre>
            </div>
          </div>
        </div>
      )}

      {/* DEV-TIME STOCKFISH CHECK INFO */}
      {tool === 'stockfish' && (
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-start gap-3">
            <Terminal className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Optional Dev-Time External Stockfish Check (GPLv3 Isolated)
              </h2>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed max-w-3xl">
                Per <code className="font-mono">PROVENANCE.md</code>, KingCraft is MIT-licensed and never bundles, links, or ships Stockfish. The <code className="font-mono">chess-cli check --stockfish &lt;PATH&gt;</code> command spawns a local user-installed binary as a separate OS child process strictly during development to cross-check move scores and lessons.
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-700">Local CLI invocation</span>
              <button
                type="button"
                onClick={() => copyText('sf-cmd', stockfishCmd)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50"
              >
                {copiedKey === 'sf-cmd' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-[#14532D]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    Copy Command
                  </>
                )}
              </button>
            </div>
            <pre className="p-4 bg-[#0F172A] text-slate-100 rounded-md text-xs font-mono overflow-x-auto leading-relaxed">
              {stockfishCmd}
            </pre>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-200 text-xs">
            <div>
              <div className="font-semibold text-slate-900 mb-1">Process Isolation</div>
              <p className="text-slate-600 leading-relaxed">
                Uses <code className="font-mono">std::process::Command</code> over stdin/stdout pipes only in <code className="font-mono">crates/chess-cli</code>. Zero FFI, zero static linking, zero binary assets.
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900 mb-1">No Speculative UCI Trait</div>
              <p className="text-slate-600 leading-relaxed">
                <code className="font-mono">chess-engine</code> exposes a pure stateless <code className="font-mono">search()</code> function with no UCI abstraction layer in v1.
              </p>
            </div>
            <div>
              <div className="font-semibold text-slate-900 mb-1">Phase 4 Lesson Gate</div>
              <p className="text-slate-600 leading-relaxed">
                Ready for Phase 4 lesson audits (flagging unlisted legal moves scoring close to <code className="font-mono">correct: true</code>).
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
