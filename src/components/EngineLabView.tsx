import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Play, RotateCcw } from 'lucide-react';
import {
  gameStatus,
  legalMoves,
  makeMove,
  Move,
  parseFen,
  Position,
  START_FEN,
  toFen,
} from '../engine/core';
import { EvalTerms, sumEvalTerms } from '../engine/eval';
import { CandidateMove, search, SearchResult } from '../engine/search';
import { ChessBoard, fileIndexToLetter } from './ChessBoard';

interface PresetPosition {
  name: string;
  fen: string;
  note: string;
}

const PRESETS: PresetPosition[] = [
  {
    name: 'Start position',
    fen: START_FEN,
    note: 'Symmetric opening position (all separated terms equal 0 cp).',
  },
  {
    name: 'Back-rank mate',
    fen: '6k1/5ppp/8/8/8/8/5PPP/4R1K1 w - - 0 1',
    note: 'Tutor design doc test: engine must find Re8# (mate in 1).',
  },
  {
    name: 'Passed pawn & open file',
    fen: '6k1/5ppp/8/3P4/8/8/5PPP/4R1K1 w - - 0 1',
    note: 'Demonstrates passed d5 pawn and open e-file control features.',
  },
  {
    name: 'Italian Game',
    fen: 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4',
    note: 'Stage 2 curriculum opening with castled White king.',
  },
  {
    name: 'Kiwipete (tactical)',
    fen: 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1',
    note: 'Stress tests alpha-beta ordering, quiescence captures, and king safety.',
  },
  {
    name: 'Hanging queen',
    fen: '4k3/8/8/3q4/8/8/3R4/4K3 w - - 0 1',
    note: 'Quiescence test: White immediately spots Rxd5.',
  },
];

function formatCp(cp: number): string {
  if (cp > 0) return `+${cp}`;
  return String(cp);
}

function formatScore(cand: CandidateMove): string {
  if (cand.mateIn !== null) {
    return cand.mateIn > 0 ? `M+${cand.mateIn}` : `M${cand.mateIn}`;
  }
  const pawns = (cand.scoreCp / 100).toFixed(2);
  return cand.scoreCp > 0 ? `+${pawns}` : pawns;
}

const TERM_ROWS: { key: keyof EvalTerms; label: string; description: string }[] = [
  { key: 'material', label: 'Material', description: 'Piece values + bishop pair bonus' },
  { key: 'pieceSquare', label: 'Piece-Square', description: 'Tapered MG/EG positional tables' },
  { key: 'mobility', label: 'Mobility', description: 'Safe non-pawn-controlled piece reach' },
  { key: 'pawnStructure', label: 'Pawn Structure', description: 'Doubled, isolated, connected, passed' },
  { key: 'kingSafety', label: 'King Safety', description: 'Pawn shield, open king files, ring attack' },
  { key: 'fileControl', label: 'File Control', description: 'Rooks/queens on open files, 7th rank' },
];

export const EngineLabView: React.FC = () => {
  const [fenInput, setFenInput] = useState<string>(PRESETS[2].fen);
  const [position, setPosition] = useState<Position>(() => {
    const parsed = parseFen(PRESETS[2].fen);
    if (!parsed.ok) throw new Error(parsed.error);
    return parsed.position;
  });
  const [fenError, setFenError] = useState<string | null>(null);
  const [selectedSquare, setSelectedSquare] = useState<number | null>(null);
  const [lastMove, setLastMove] = useState<Move | null>(null);
  const [hoveredCandidate, setHoveredCandidate] = useState<CandidateMove | null>(null);
  const [flipped, setFlipped] = useState<boolean>(false);

  const [maxDepth, setMaxDepth] = useState<number>(3);
  const [maxNodes, setMaxNodes] = useState<number>(15_000);
  const [seed, setSeed] = useState<number>(42);

  const [searchResult, setSearchResult] = useState<SearchResult>(() =>
    search(
      (() => {
        const p = parseFen(PRESETS[2].fen);
        if (!p.ok) throw new Error(p.error);
        return p.position;
      })(),
      { maxDepth: 3, maxNodes: 15_000 },
      42
    )
  );

  const moves = useMemo(() => legalMoves(position), [position]);
  const status = useMemo(() => gameStatus(position), [position]);

  const runEngineSearch = (targetPos: Position, d = maxDepth, n = maxNodes, s = seed) => {
    const res = search(targetPos, { maxDepth: d, maxNodes: n }, s);
    setSearchResult(res);
    setHoveredCandidate(null);
  };

  const loadFen = (nextFen: string) => {
    setFenInput(nextFen);
    const parsed = parseFen(nextFen);
    if (!parsed.ok) {
      setFenError(parsed.error);
      return;
    }
    setFenError(null);
    setPosition(parsed.position);
    setSelectedSquare(null);
    setLastMove(null);
    runEngineSearch(parsed.position);
  };

  const applyMove = (mv: Move) => {
    const next = makeMove(position, mv);
    const nextFen = toFen(next);
    setPosition(next);
    setFenInput(nextFen);
    setFenError(null);
    setSelectedSquare(null);
    setLastMove(mv);
    runEngineSearch(next);
  };

  const handleSquareClick = (sq: number) => {
    if (selectedSquare !== null) {
      const candidates = moves.filter((m) => m.from === selectedSquare && m.to === sq);
      if (candidates.length > 0) {
        const chosen = candidates.find((m) => m.promotion === 'q') ?? candidates[0];
        applyMove(chosen);
        return;
      }
    }
    const piece = position.board[sq];
    if (piece && piece.color === position.sideToMove) {
      setSelectedSquare(sq === selectedSquare ? null : sq);
    } else {
      setSelectedSquare(null);
    }
  };

  const activeEval = hoveredCandidate ? hoveredCandidate.evalAfter : searchResult.staticEval;
  const activeEvalLabel = hoveredCandidate
    ? `Position after ${hoveredCandidate.san}`
    : 'Current root position';
  const sumCheck = sumEvalTerms(activeEval.terms);

  return (
    <div className="space-y-6">
      {/* Preset position selector */}
      <div className="bg-white border border-slate-200 rounded-lg p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <h2 className="text-sm font-semibold text-slate-900">Test Positions</h2>
          <span className="text-xs text-slate-500">
            Click any preset or paste a custom FEN to run stateless search and separated evaluation
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((preset) => {
            const active = fenInput.trim() === preset.fen;
            return (
              <button
                key={preset.name}
                type="button"
                onClick={() => loadFen(preset.fen)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-[#14532D] text-white border-[#14532D]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadFen(fenInput);
          }}
          className="mt-3 flex flex-col sm:flex-row gap-2"
        >
          <input
            type="text"
            value={fenInput}
            onChange={(e) => setFenInput(e.target.value)}
            aria-label="FEN string"
            className="flex-1 px-3 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 focus:outline-none focus:border-slate-400"
          />
          <button
            type="submit"
            className="px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
          >
            Load FEN
          </button>
        </form>
        {fenError && (
          <p className="mt-2 text-xs text-red-700 font-medium">Invalid FEN: {fenError}</p>
        )}
      </div>

      {/* Main 2-column workbench: Board + Search Controls on Left, Candidates + Separated Eval on Right */}
      <div className="grid grid-cols-1 xl:grid-cols-[460px_1fr] gap-6 items-start">
        <div className="bg-white border border-slate-200 rounded-lg p-5 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-sm font-semibold text-slate-900">
                {position.sideToMove === 'w' ? 'White to move' : 'Black to move'}
              </div>
              <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                Move {position.fullmoveNumber} · {moves.length} legal moves ·{' '}
                {status.kind === 'Ongoing'
                  ? 'Ongoing'
                  : status.kind === 'Checkmate'
                    ? `Checkmate (${status.winner === 'w' ? 'White' : 'Black'} wins)`
                    : `Draw (${status.reason})`}
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFlipped((f) => !f)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <ArrowUpDown className="w-3.5 h-3.5" />
                Flip
              </button>
              <button
                type="button"
                onClick={() => loadFen(START_FEN)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reset
              </button>
            </div>
          </div>

          <ChessBoard
            position={position}
            legalMoves={moves}
            selectedSquare={selectedSquare}
            lastMove={lastMove}
            highlightMove={hoveredCandidate?.mv ?? null}
            flipped={flipped}
            onSquareClick={handleSquareClick}
          />

          {/* Search parameters matching Rust SearchLimits + seed */}
          <div className="pt-3 border-t border-slate-200 space-y-3">
            <div className="grid grid-cols-3 gap-3">
              <label className="block">
                <span className="text-xs font-medium text-slate-600 block mb-1">Max Depth</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={maxDepth}
                  onChange={(e) => setMaxDepth(Math.max(1, Math.min(6, Number(e.target.value) || 1)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600 block mb-1">Node Limit</span>
                <input
                  type="number"
                  min={500}
                  max={100000}
                  step={1000}
                  value={maxNodes}
                  onChange={(e) => setMaxNodes(Math.max(500, Math.min(100000, Number(e.target.value) || 5000)))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 tabular-nums"
                />
              </label>
              <label className="block">
                <span className="text-xs font-medium text-slate-600 block mb-1">Seed (u64)</span>
                <input
                  type="number"
                  min={0}
                  value={seed}
                  onChange={(e) => setSeed(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-900 tabular-nums"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => runEngineSearch(position)}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Run Search
              </button>
              {searchResult.bestMove && (
                <button
                  type="button"
                  onClick={() => applyMove(searchResult.bestMove!)}
                  className="px-4 py-2 text-xs font-medium text-slate-900 bg-slate-100 border border-slate-200 rounded-md hover:bg-slate-200 transition-colors whitespace-nowrap"
                >
                  Play {searchResult.candidates[0]?.san}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right side: Separated Evaluation + Candidate Moves */}
        <div className="space-y-6 min-w-0">
          {/* Separated Evaluation Terms Card */}
          <section className="bg-white border border-slate-200 rounded-lg p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Separated Evaluation Terms
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeEvalLabel} · White perspective (centipawns) · Phase {activeEval.phase}/24
                </p>
              </div>
              <div className="text-right font-mono tabular-nums">
                <div className="text-lg font-semibold text-slate-900">
                  {formatCp(activeEval.whiteCp)} cp
                </div>
                <div className="text-[11px] text-slate-500">
                  Sum check: {formatCp(sumCheck)} cp ({sumCheck === activeEval.whiteCp ? 'exact match' : 'mismatch'})
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              {TERM_ROWS.map((row) => {
                const val = activeEval.terms[row.key];
                const capped = Math.min(100, Math.abs(val) / 4);
                return (
                  <div key={row.key} className="grid grid-cols-[150px_1fr_68px] items-center gap-3">
                    <div>
                      <div className="text-xs font-medium text-slate-900">{row.label}</div>
                      <div className="text-[11px] text-slate-500 truncate">{row.description}</div>
                    </div>
                    <div className="h-2 bg-slate-100 rounded-sm relative overflow-hidden">
                      <div className="absolute left-1/2 top-0 bottom-0 w-px bg-slate-300" />
                      {val !== 0 && (
                        <div
                          className={`absolute top-0 bottom-0 ${
                            val > 0 ? 'bg-[#14532D]' : 'bg-slate-700'
                          }`}
                          style={
                            val > 0
                              ? { left: '50%', width: `${capped / 2}%` }
                              : { right: '50%', width: `${capped / 2}%` }
                          }
                        />
                      )}
                    </div>
                    <div
                      className={`text-right font-mono text-xs tabular-nums font-medium ${
                        val > 0
                          ? 'text-[#14532D]'
                          : val < 0
                            ? 'text-slate-700'
                            : 'text-slate-400'
                      }`}
                    >
                      {formatCp(val)} cp
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Position Features extracted in the same eval pass (for Phase 4 tutor & Phase 5 plans) */}
            <div className="mt-5 pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs">
              <div>
                <div className="text-slate-500 font-medium mb-1">Open files</div>
                <div className="font-mono text-slate-900">
                  {activeEval.features.openFiles.length > 0
                    ? activeEval.features.openFiles.map((f) => `${fileIndexToLetter(f)}-file`).join(', ')
                    : 'None'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 font-medium mb-1">Passed pawns</div>
                <div className="font-mono text-slate-900">
                  W: {activeEval.features.passedPawnsWhite.join(', ') || 'none'} · B:{' '}
                  {activeEval.features.passedPawnsBlack.join(', ') || 'none'}
                </div>
              </div>
              <div>
                <div className="text-slate-500 font-medium mb-1">King ring pressure</div>
                <div className="font-mono text-slate-900 tabular-nums">
                  On White: {activeEval.features.whiteKingPressure} · On Black:{' '}
                  {activeEval.features.blackKingPressure}
                </div>
              </div>
            </div>
          </section>

          {/* Ranked Candidate Moves Table */}
          <section className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Scored Candidate Moves
                </h2>
                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  Depth {searchResult.depthReached} · {searchResult.nodes.toLocaleString()} nodes (
                  {searchResult.qnodes.toLocaleString()} quiescence) ·{' '}
                  {searchResult.ttHits.toLocaleString()} TT hits · seed {searchResult.seed} ·{' '}
                  {Math.round(searchResult.elapsedMs)} ms
                </p>
              </div>
              <span className="text-xs text-slate-500">
                Hover to inspect post-move terms · Click to play
              </span>
            </div>

            {searchResult.candidates.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                Terminal position — no legal candidate moves available.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="py-2.5 pl-5 pr-2 font-medium w-10">#</th>
                      <th className="py-2.5 px-2 font-medium">Move</th>
                      <th className="py-2.5 px-2 font-medium text-right">Score</th>
                      <th className="py-2.5 px-2 font-medium text-right">Δ Best</th>
                      <th className="py-2.5 px-2 font-medium">Principal Variation</th>
                      <th className="py-2.5 pl-2 pr-5 font-medium text-right">Post-Move Terms (M/P/Mob/Pawn/K/F)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                    {searchResult.candidates.slice(0, 12).map((cand, idx) => {
                      const topScore = searchResult.candidates[0].scoreCp;
                      const delta = topScore - cand.scoreCp;
                      const t = cand.evalAfter.terms;
                      return (
                        <tr
                          key={`${cand.mv.from}-${cand.mv.to}-${cand.mv.promotion ?? ''}`}
                          onMouseEnter={() => setHoveredCandidate(cand)}
                          onMouseLeave={() => setHoveredCandidate(null)}
                          onClick={() => applyMove(cand.mv)}
                          className={`cursor-pointer transition-colors ${
                            idx === 0
                              ? 'bg-emerald-50/50 hover:bg-emerald-50'
                              : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="py-2.5 pl-5 pr-2 text-slate-400">{idx + 1}</td>
                          <td className="py-2.5 px-2 font-semibold text-slate-900">{cand.san}</td>
                          <td className="py-2.5 px-2 text-right font-semibold text-slate-900">
                            {formatScore(cand)}
                          </td>
                          <td className="py-2.5 px-2 text-right text-slate-500">
                            {idx === 0 ? 'best' : `-${delta} cp`}
                          </td>
                          <td className="py-2.5 px-2 text-slate-600 max-w-[200px] truncate">
                            {cand.pvSan.join(' ')}
                          </td>
                          <td className="py-2.5 pl-2 pr-5 text-right text-slate-500 whitespace-nowrap">
                            {formatCp(t.material)}/{formatCp(t.pieceSquare)}/{formatCp(t.mobility)}/
                            {formatCp(t.pawnStructure)}/{formatCp(t.kingSafety)}/
                            {formatCp(t.fileControl)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
