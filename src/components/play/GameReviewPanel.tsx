import React, { useMemo } from 'react';
import { BarChart3, RefreshCw, Sparkles } from 'lucide-react';
import { Color } from '../../engine/core';
import {
  formatEvalWhiteCp,
  GameReviewReport,
  MoveClassification,
} from '../../engine/gameReview';

interface GameReviewPanelProps {
  gameOver: boolean;
  playerColor: Color;
  totalPlies: number;
  currentPly: number;
  report: GameReviewReport | null;
  loading: boolean;
  onSelectPly: (ply: number) => void;
  onRunReview: (force?: boolean) => void;
}

const CLASS_META: {
  key: MoveClassification;
  label: string;
  colorClass: string;
}[] = [
  { key: 'best', label: 'Best', colorClass: 'text-[#8BC38A]' },
  { key: 'good', label: 'Good', colorClass: 'text-[#64A6FA]' },
  { key: 'inaccuracy', label: 'Inaccuracy', colorClass: 'text-[#E5B84B]' },
  { key: 'mistake', label: 'Mistake', colorClass: 'text-[#F09B4B]' },
  { key: 'blunder', label: 'Blunder', colorClass: 'text-[#E06C75]' },
];

const CLASS_COLOR: Record<MoveClassification, string> = {
  best: 'text-[#8BC38A]',
  good: 'text-[#64A6FA]',
  inaccuracy: 'text-[#E5B84B]',
  mistake: 'text-[#F09B4B]',
  blunder: 'text-[#E06C75]',
};

const CLASS_LABEL: Record<MoveClassification, string> = {
  best: 'Best',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
};

const EvalCurveChart: React.FC<{
  curve: number[];
  currentPly: number;
  onSelectPly: (ply: number) => void;
}> = ({ curve, currentPly, onSelectPly }) => {
  const width = 260;
  const height = 76;
  const midY = height / 2;
  const maxCp = 600;

  const { linePath, whiteAreaPath, blackAreaPath, points } = useMemo(() => {
    const count = Math.max(1, curve.length - 1);
    const pts = curve.map((cp, idx) => {
      const clamped = Math.max(-maxCp, Math.min(maxCp, cp));
      const x = (idx / count) * width;
      const y = midY - (clamped / maxCp) * (midY - 5);
      return { x, y, idx, cp };
    });

    const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const whiteArea = `${line} L${width},${midY} L0,${midY} Z`;
    const blackArea = `${line} L${width},${height} L0,${height} Z`;

    return {
      linePath: line,
      whiteAreaPath: whiteArea,
      blackAreaPath: blackArea,
      points: pts,
    };
  }, [curve]);

  const activeIdx = Math.max(0, Math.min(points.length - 1, currentPly));
  const activePt = points[activeIdx];

  const handleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const targetPly = Math.round(relX * Math.max(0, curve.length - 1));
    onSelectPly(targetPly);
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-[11px] text-[#B4C0D4]">
        <span>Evaluation Curve</span>
        <span className="font-mono tabular-nums text-[#E5B84B]">
          Ply {activeIdx} · {formatEvalWhiteCp(activePt?.cp ?? 0)}
        </span>
      </div>
      <div className="rounded-lg bg-[#080D18] border border-[#2B3B59] overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label="Game evaluation curve — click any point to jump to that move"
          onClick={handleClick}
          className="w-full h-[76px] block cursor-pointer"
        >
          <defs>
            <clipPath id="kc-eval-white-clip">
              <rect x="0" y="0" width={width} height={midY} />
            </clipPath>
            <clipPath id="kc-eval-black-clip">
              <rect x="0" y={midY} width={width} height={midY} />
            </clipPath>
          </defs>

          {/* Subtle zero midline */}
          <line
            x1="0"
            y1={midY}
            x2={width}
            y2={midY}
            stroke="#2B3B59"
            strokeWidth="1"
            strokeDasharray="2 2"
          />

          {/* White advantage fill above midline */}
          <path
            d={whiteAreaPath}
            fill="rgba(242, 245, 250, 0.2)"
            clipPath="url(#kc-eval-white-clip)"
          />

          {/* Black advantage fill below midline */}
          <path
            d={blackAreaPath}
            fill="rgba(100, 166, 250, 0.14)"
            clipPath="url(#kc-eval-black-clip)"
          />

          {/* Eval line */}
          <path d={linePath} fill="none" stroke="#E5B84B" strokeWidth="1.6" />

          {/* Active ply cursor */}
          {activePt && (
            <>
              <line
                x1={activePt.x}
                y1="0"
                x2={activePt.x}
                y2={height}
                stroke="#E5B84B"
                strokeWidth="1"
                strokeOpacity="0.65"
              />
              <circle
                cx={activePt.x}
                cy={activePt.y}
                r="3.2"
                fill="#E5B84B"
                stroke="#080D18"
                strokeWidth="1.2"
              />
            </>
          )}
        </svg>
      </div>
    </div>
  );
};

export const GameReviewPanel: React.FC<GameReviewPanelProps> = ({
  gameOver,
  playerColor,
  totalPlies,
  currentPly,
  report,
  loading,
  onSelectPly,
  onRunReview,
}) => {
  if (totalPlies === 0) {
    return (
      <div className="space-y-2 text-xs text-[#B4C0D4]">
        <div className="flex items-center gap-2 text-[#F2F5FA] font-semibold">
          <BarChart3 className="w-4 h-4 text-[#E5B84B]" />
          Post-Game Review
        </div>
        <p className="leading-relaxed">
          Play a game or load a PGN to inspect accuracy percentages, centipawn losses, and the top
          turning points completely offline.
        </p>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="space-y-3 py-4">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#E5B84B]">
          <Sparkles className="w-4 h-4 shrink-0" />
          Analyzing {totalPlies} plies offline...
        </div>
        <div className="w-full h-1.5 rounded-full bg-[#080D18] border border-[#2B3B59] overflow-hidden">
          <div className="h-full w-2/3 bg-[#E5B84B] rounded-full animate-pulse" />
        </div>
        <p className="text-[11px] text-[#B4C0D4]">
          Computing move accuracy, evaluation swings, and missed best lines locally in the engine
          worker.
        </p>
      </div>
    );
  }

  if (!report || report.totalPlies !== totalPlies) {
    return (
      <div className="space-y-3 text-xs">
        <div className="flex items-center gap-2 text-[#F2F5FA] font-semibold">
          <BarChart3 className="w-4 h-4 text-[#E5B84B]" />
          Offline Game Review
        </div>
        <p className="text-[#B4C0D4] leading-relaxed">
          {gameOver
            ? 'Run an offline accuracy scan to grade every move and highlight the 3 biggest turning points.'
            : 'Analysis runs automatically when the game finishes, or you can scan the current game now.'}
        </p>
        <button
          type="button"
          onClick={() => onRunReview(true)}
          className="w-full py-2 px-3 rounded-lg bg-[#E5B84B] text-[#1E1404] border border-[#9C6D16] hover:bg-[#EFC663] text-xs font-semibold cursor-pointer transition-colors"
        >
          Analyze {totalPlies} Plies Offline
        </button>
      </div>
    );
  }

  const playedEntry = currentPly > 0 ? report.plies[currentPly - 1] ?? null : null;
  const upcomingEntry = report.plies[currentPly] ?? null;

  return (
    <div className="space-y-4 text-xs">
      {/* Accuracy Summary */}
      <div className="grid grid-cols-2 gap-2">
        <div
          className={`p-2.5 rounded-lg border ${
            playerColor === 'w'
              ? 'bg-[#17243D] border-[#E5B84B]/70'
              : 'bg-[#080D18] border-[#2B3B59]'
          }`}
        >
          <div className="text-[11px] text-[#B4C0D4]">
            White {playerColor === 'w' ? '(You)' : '(Bot)'}
          </div>
          <div className="font-mono text-xl font-semibold tabular-nums text-[#F2F5FA] mt-0.5">
            {report.whiteAccuracy.toFixed(1)}%
          </div>
        </div>

        <div
          className={`p-2.5 rounded-lg border ${
            playerColor === 'b'
              ? 'bg-[#17243D] border-[#E5B84B]/70'
              : 'bg-[#080D18] border-[#2B3B59]'
          }`}
        >
          <div className="text-[11px] text-[#B4C0D4]">
            Black {playerColor === 'b' ? '(You)' : '(Bot)'}
          </div>
          <div className="font-mono text-xl font-semibold tabular-nums text-[#F2F5FA] mt-0.5">
            {report.blackAccuracy.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Interactive Eval Curve */}
      <EvalCurveChart
        curve={report.evalCurveWhiteCp}
        currentPly={currentPly}
        onSelectPly={onSelectPly}
      />

      {/* Active Move / Decision-Point Context */}
      {(playedEntry || (upcomingEntry && upcomingEntry.classification !== 'best')) && (
        <div className="p-2.5 rounded-lg bg-[#080D18] border border-[#2B3B59] space-y-1.5">
          {playedEntry && (
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-[#F2F5FA]">
                Played{' '}
                <span className="font-mono font-semibold">{playedEntry.playedSan}</span>
                {playedEntry.classification !== 'best' && playedEntry.bestSan && (
                  <span className="text-[#B4C0D4]">
                    {' '}
                    · Best <span className="font-mono text-[#E5B84B]">{playedEntry.bestSan}</span>
                  </span>
                )}
              </span>
              <span
                className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${CLASS_COLOR[playedEntry.classification]}`}
              >
                {CLASS_LABEL[playedEntry.classification]}
              </span>
            </div>
          )}

          {upcomingEntry && upcomingEntry.classification !== 'best' && (
            <div className="text-[11px] text-[#B4C0D4] pt-1 border-t border-[#2B3B59]/70">
              Next in game:{' '}
              <span className="font-mono text-[#E06C75]">{upcomingEntry.playedSan}</span> (red) ·
              Engine best:{' '}
              <span className="font-mono text-[#E5B84B]">{upcomingEntry.bestSan}</span> (gold)
            </div>
          )}
        </div>
      )}

      {/* Move Classification Breakdown Table */}
      <div className="space-y-1">
        <div className="grid grid-cols-[1fr_44px_44px] text-[11px] text-[#8E9FB9] px-1 pb-1 border-b border-[#2B3B59]">
          <span>Move Quality</span>
          <span className="text-right">White</span>
          <span className="text-right">Black</span>
        </div>
        {CLASS_META.map((row) => (
          <div
            key={row.key}
            className="grid grid-cols-[1fr_44px_44px] items-center px-1 py-0.5 text-[11px]"
          >
            <span className={`font-medium ${row.colorClass}`}>{row.label}</span>
            <span className="text-right font-mono tabular-nums text-[#F2F5FA]">
              {report.whiteCounts[row.key]}
            </span>
            <span className="text-right font-mono tabular-nums text-[#F2F5FA]">
              {report.blackCounts[row.key]}
            </span>
          </div>
        ))}
      </div>

      {/* Top 3 Turning Points */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-[#F2F5FA]">Key Turning Points</h3>
          <button
            type="button"
            onClick={() => onRunReview(true)}
            title="Re-run offline review"
            className="inline-flex items-center gap-1 text-[11px] text-[#B4C0D4] hover:text-[#E5B84B] cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            Re-scan
          </button>
        </div>

        {report.turningPoints.length === 0 ? (
          <p className="text-[11px] text-[#8BC38A] bg-[#080D18] border border-[#2B3B59] rounded-lg p-2.5">
            Cleanly contested game — no major inaccuracies or blunders detected.
          </p>
        ) : (
          <div className="space-y-1.5">
            {report.turningPoints.map((tp) => {
              const isInspecting = currentPly === tp.ply - 1 || currentPly === tp.ply;
              return (
                <button
                  key={tp.ply}
                  type="button"
                  onClick={() => onSelectPly(Math.max(0, tp.ply - 1))}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                    isInspecting
                      ? 'bg-[#17243D] border-[#E5B84B]'
                      : 'bg-[#080D18] border-[#2B3B59] hover:bg-[#17243D]/75'
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-xs font-semibold text-[#F2F5FA]">
                      {tp.moveLabel}
                    </span>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums ${CLASS_COLOR[tp.classification]}`}
                    >
                      {CLASS_LABEL[tp.classification]} · -{(tp.cpLoss / 100).toFixed(1)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#B4C0D4] leading-snug">{tp.summary}</p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
