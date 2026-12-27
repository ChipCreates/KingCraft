import { useEffect, useMemo, useState } from 'react';
import { BoardArrow, ChessBoard } from './ChessBoard';
import {
  legalMoves,
  makeMove,
  moveToSan,
  parseFen,
  parseSan,
  Position,
  START_FEN,
  startPosition,
  toFen,
} from '../engine/core';
import { formatEvalWhiteCp } from '../engine/gameReview';
import { loadWasmEngine, TablebaseResult } from '../engine/wasmBridge';
import { probeTablebaseExtra } from '../engine/tablebaseExtra';
import { engineWorkerClient } from '../engine/workerClient';

interface CandidateLine {
  san: string;
  scoreCp: number;
  mateIn: number | null;
  pvSan: string[];
  from: number;
  to: number;
}

export function AnalysisView() {
  const [pos, setPos] = useState<Position>(() => startPosition());
  const [history, setHistory] = useState<string[]>([]);
  const [evals, setEvals] = useState<number[]>([0]);
  const [lines, setLines] = useState<CandidateLine[]>([]);
  const [depth, setDepth] = useState(0);
  const [selected, setSelected] = useState<number | null>(null);
  const [fenInput, setFenInput] = useState('');
  const [flipped, setFlipped] = useState(false);
  const [tablebase, setTablebase] = useState<TablebaseResult | null>(null);
  const [tablebaseMsg, setTablebaseMsg] = useState<string | null>(null);

  const fen = toFen(pos);
  const legal = useMemo(() => legalMoves(pos), [pos]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const result = await engineWorkerClient.requestEngineMove({
        fen,
        maxDepth: 6,
        maxNodes: 250_000,
        seed: 42,
      });
      if (cancelled || !result) return;
      const turnSign = pos.sideToMove === 'w' ? 1 : -1;
      setLines(
        result.candidates.slice(0, 5).map((c) => ({
          san: c.san,
          scoreCp: c.scoreCp * turnSign,
          mateIn: c.mateIn,
          pvSan: c.pvSan,
          from: c.mv.from,
          to: c.mv.to,
        }))
      );
      setDepth(result.depthReached);
      if (result.candidates[0]) {
        setEvals((prev) => {
          const next = [...prev];
          next[history.length] = result.candidates[0].scoreCp * turnSign;
          return next;
        });
      }
      setTablebase(null); // exact probe is on-demand (first solve is cached)
      setTablebaseMsg(null);
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fen]);

  const probeExact = async () => {
    setTablebase(null);
    setTablebaseMsg('Probing exact tablebase…');
    // Let the probing state paint before the first (blocking) solve.
    await new Promise((resolve) => setTimeout(resolve, 0));
    let wasmUnavailable = false;
    try {
      const wasm = await loadWasmEngine();
      if (wasm?.tablebase_json) {
        const result = JSON.parse(wasm.tablebase_json(fen)) as TablebaseResult | null;
        if (result) {
          setTablebase(result);
          setTablebaseMsg(null);
          return;
        }
      } else {
        wasmUnavailable = true;
      }
    } catch {
      wasmUnavailable = true;
    }
    // KBN/KBB vs K is still solved by the TypeScript extra solver.
    const extra = probeTablebaseExtra(pos);
    if (extra) {
      setTablebase(extra);
      setTablebaseMsg(null);
      return;
    }
    setTablebaseMsg(
      wasmUnavailable
        ? 'Tablebase unavailable: the Rust/WASM engine could not be loaded.'
        : 'No exact tablebase for this material (KQ/KR/KP/KBN/KBB vs K only).'
    );
  };

  const play = (san: string) => {
    const mv = parseSan(pos, san);
    if (!mv) return;
    setPos(makeMove(pos, mv));
    setHistory([...history, san]);
    setSelected(null);
  };

  const onSquareClick = (sq: number) => {
    if (selected === null) {
      setSelected(sq);
      return;
    }
    const mv = legal.find(
      (m) => m.from === selected && m.to === sq && (!m.promotion || m.promotion === 'q')
    );
    if (mv) play(moveToSan(pos, mv));
    else setSelected(sq);
  };

  const arrows: BoardArrow[] = lines[0]
    ? [{ from: lines[0].from, to: lines[0].to, kind: 'gold' } as BoardArrow]
    : [];

  const maxEval = Math.max(300, ...evals.map((e) => Math.abs(e)));

  return (
    <div className="flex flex-col lg:flex-row gap-6">
      <div className="flex-1 max-w-[560px]">
        <ChessBoard
          position={pos}
          legalMoves={legal}
          selectedSquare={selected}
          arrows={arrows}
          flipped={flipped}
          onSquareClick={onSquareClick}
          interactive
          maxWidthClass="max-w-[560px]"
        />
        <div className="flex flex-wrap gap-2 mt-3">
          <button
            onClick={() => {
              setPos(startPosition());
              setHistory([]);
              setEvals([0]);
            }}
            className="px-4 py-2 rounded-lg bg-[#16233C] border border-[#2B3B59] text-sm font-semibold"
          >
            Reset
          </button>
          <button
            onClick={() => setFlipped(!flipped)}
            className="px-4 py-2 rounded-lg bg-[#16233C] border border-[#2B3B59] text-sm font-semibold"
          >
            Flip board
          </button>
          <input
            value={fenInput}
            onChange={(e) => setFenInput(e.target.value)}
            placeholder="Paste FEN…"
            aria-label="Load position from FEN"
            className="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-[#0B1220] border border-[#2B3B59] text-sm"
          />
          <button
            onClick={() => {
              const parsed = parseFen(fenInput.trim() || START_FEN);
              if (parsed.ok) {
                setPos(parsed.position);
                setHistory([]);
                setEvals([0]);
              }
            }}
            className="px-4 py-2 rounded-lg bg-[#E5B84B] text-[#0B1220] text-sm font-bold"
          >
            Load FEN
          </button>
        </div>
        <p className="text-xs text-[#9BB4D8] mt-2 break-all">{fen}</p>
      </div>
      <div className="flex-1 space-y-4">
        <div>
          <h3 className="font-bold mb-2">
            Engine lines <span className="text-[#9BB4D8] text-sm">depth {depth}</span>
          </h3>
          {lines.map((line, i) => (
            <button
              key={i}
              onClick={() => play(line.san)}
              className="block w-full text-left px-3 py-2 rounded-lg bg-[#101B30] border border-[#2B3B59] mb-2 hover:border-[#E5B84B]/60"
            >
              <span className="font-mono font-bold text-[#E5B84B]">
                {line.mateIn !== null
                  ? `M${Math.abs(line.mateIn)}`
                  : formatEvalWhiteCp(line.scoreCp)}
              </span>{' '}
              <span className="font-mono text-sm">{line.pvSan.slice(0, 8).join(' ')}</span>
            </button>
          ))}
        </div>
        <button
          onClick={() => void probeExact()}
          className="px-4 py-2 rounded-lg bg-[#16233C] border border-[#E5B84B]/50 text-sm font-semibold"
        >
          Probe tablebase (KQ/KR/KP/KBN/KBB vs K, exact)
        </button>
        <p className="text-xs text-[#9BB4D8]">
          Exact retrograde solver, computed on-device on first probe of each
          signature and cached. KBN/KBB first solve can take a while on
          low-end hardware.
        </p>
        {tablebaseMsg && <p className="text-sm text-[#9BB4D8]">{tablebaseMsg}</p>}
        {tablebase && (
          <div className="rounded-xl bg-[#101B30] border border-[#E5B84B]/40 p-4">
            <h3 className="font-bold text-[#E5B84B]">Tablebase (exact) · {tablebase.signature}</h3>
            <p className="text-sm mt-1">
              {tablebase.wdl === 'draw'
                ? 'Draw with perfect play.'
                : `${tablebase.wdl === 'win' ? 'Win' : 'Loss'} for side to move${
                    tablebase.dtm !== null ? `, mate in ${Math.ceil(tablebase.dtm / 2)}` : ''
                  }.`}
              {tablebase.bestSan ? ` Best: ${tablebase.bestSan}.` : ''}
            </p>
          </div>
        )}
        <div>
          <h3 className="font-bold mb-2">Evaluation graph</h3>
          <svg viewBox="0 0 100 40" className="w-full h-20 bg-[#101B30] rounded-lg" role="img" aria-label="Evaluation graph">
            <line x1="0" y1="20" x2="100" y2="20" stroke="#2B3B59" strokeWidth="0.5" />
            <polyline
              fill="none"
              stroke="#E5B84B"
              strokeWidth="1.2"
              points={evals
                .map(
                  (e, i) =>
                    `${(i / Math.max(1, evals.length - 1)) * 100},${20 - (Math.max(-maxEval, Math.min(maxEval, e)) / maxEval) * 18}`
                )
                .join(' ')}
            />
          </svg>
          <p className="text-sm text-[#9BB4D8] mt-2">{history.join(' ')}</p>
        </div>
      </div>
    </div>
  );
}
