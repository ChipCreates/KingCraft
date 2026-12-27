import React, { useMemo, useState } from 'react';
import { Check, Copy, Download } from 'lucide-react';
import {
  formatAbandonReason,
  formatTargetLabel,
  MAX_PLAN_EVAL_SACRIFICE_CP,
  PLAN_META,
  PlanKind,
  PlanLogEntry,
  summarizePlanLog,
} from '../engine/plans';
import {
  CalibrationSummary,
  ConfidenceLevel,
  PlanGuessRecord,
  PlanRecognitionSummary,
} from '../engine/tutorStore';

interface PlanReviewPanelProps {
  gameOver: boolean;
  planLog: PlanLogEntry[];
  activeViewPly: number | null;
  totalPlies: number;
  existingGuess: PlanGuessRecord | null;
  recognitionStats: PlanRecognitionSummary;
  liveCalibration: CalibrationSummary;
  companionPlanJson: string;
  downloadFilename: string;
  onSelectPly: (ply: number) => void;
  onSubmitPlanGuess: (guessedPlan: PlanKind, confidence: ConfidenceLevel) => void;
}

const PLAN_OPTIONS: PlanKind[] = ['open-file', 'attack-king', 'push-passed-pawn'];
const CONFIDENCE_OPTIONS: { id: ConfidenceLevel; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
];

export const PlanReviewPanel: React.FC<PlanReviewPanelProps> = ({
  gameOver,
  planLog,
  activeViewPly,
  totalPlies,
  existingGuess,
  recognitionStats,
  liveCalibration,
  companionPlanJson,
  downloadFilename,
  onSelectPly,
  onSubmitPlanGuess,
}) => {
  const [selectedGuess, setSelectedGuess] = useState<PlanKind>('open-file');
  const [selectedConfidence, setSelectedConfidence] = useState<ConfidenceLevel>('medium');
  const [revealedWithoutGuess, setRevealedWithoutGuess] = useState<boolean>(false);
  const [onlyChanged, setOnlyChanged] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);

  const summary = useMemo(() => summarizePlanLog(planLog), [planLog]);
  const isRevealed = Boolean(existingGuess) || revealedWithoutGuess;

  const visibleEntries = useMemo(
    () => (onlyChanged ? planLog.filter((e) => e.planChangedChoice) : planLog),
    [planLog, onlyChanged]
  );

  const handleCopyJson = async () => {
    await navigator.clipboard.writeText(companionPlanJson);
    setCopiedJson(true);
    window.setTimeout(() => setCopiedJson(false), 1500);
  };

  const handleDownloadJson = () => {
    const blob = new Blob([companionPlanJson], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadFilename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const formatSignedCp = (cp: number): string => {
    if (cp > 0) return `+${cp} cp`;
    if (cp < 0) return `${cp} cp`;
    return '0 cp';
  };

  const renderRecognitionSummary = () => (
    <div className="pt-4 border-t border-slate-200 space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-semibold text-slate-900">
          Plan recognition &amp; live-game calibration
        </h4>
        <span className="text-[11px] text-slate-500 tabular-nums">
          First attempts only
          {liveCalibration.ignoredRetryCount > 0
            ? ` · ${liveCalibration.ignoredRetryCount} retries excluded`
            : ''}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
          <div className="text-[11px] text-slate-500">Overall plan recognition</div>
          <div className="text-sm font-semibold font-mono text-slate-900 tabular-nums mt-0.5">
            {recognitionStats.overallPct === null
              ? 'No guesses yet'
              : `${recognitionStats.overallPct}% (${recognitionStats.correctFirstGuesses}/${recognitionStats.totalFirstGuesses})`}
          </div>
        </div>
        <div className="p-3 bg-slate-50 border border-slate-200 rounded-md">
          <div className="text-[11px] text-slate-500">Recent trend (last 5)</div>
          <div className="text-sm font-semibold font-mono text-slate-900 tabular-nums mt-0.5">
            {recognitionStats.recentFivePct === null
              ? '—'
              : `${recognitionStats.recentFivePct}% (${recognitionStats.recentFiveCorrect}/${recognitionStats.recentFiveTotal})`}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 text-xs">
        {(
          [
            ['Low', liveCalibration.low],
            ['Medium', liveCalibration.medium],
            ['High', liveCalibration.high],
          ] as const
        ).map(([label, bucket]) => (
          <div
            key={label}
            className="p-2.5 border border-slate-200 rounded-md bg-white space-y-1"
          >
            <div className="text-[11px] text-slate-500">{label} confidence</div>
            <div className="font-mono font-semibold text-slate-900 tabular-nums">
              {bucket.accuracyPct === null ? '—' : `${bucket.accuracyPct}%`}
            </div>
            <div className="text-[11px] text-slate-500 font-mono tabular-nums">
              {bucket.correctFirstAttempts}/{bucket.totalFirstAttempts} right
            </div>
          </div>
        ))}
      </div>
    </div>
  );

  // During an active game, never reveal the opponent's active plan
  if (!gameOver) {
    return (
      <div className="p-4 space-y-4">
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-md space-y-2">
          <h3 className="text-sm font-semibold text-slate-900">
            Opponent plan hidden during play
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            KingCraft commits to one of three concrete plans—claiming an open file, attacking your
            king, or pushing a passed pawn—holding it for at least 8 plies unless a major
            material loss or target change forces an abandon.
          </p>
          <p className="text-xs text-slate-600 leading-relaxed">
            Finish or resign the game to guess what KingCraft was aiming for, rate your
            confidence, and inspect the honest move-by-move confession log (
            <span className="font-mono tabular-nums">{planLog.length}</span> bot moves recorded
            so far).
          </p>
        </div>

        {renderRecognitionSummary()}
      </div>
    );
  }

  // Finished game with zero bot moves (e.g., player resigned before bot moved)
  if (planLog.length === 0) {
    return (
      <div className="p-4 space-y-4">
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-600 leading-relaxed">
          No opponent moves were played in this game, so no plan confession log was recorded.
          Play at least one move against KingCraft to review its plan.
        </div>
        {renderRecognitionSummary()}
      </div>
    );
  }

  // Step 1: Ask the player to guess BEFORE revealing the opponent's plan (Principle #2)
  if (!isRevealed) {
    return (
      <div className="p-4 space-y-4">
        <div className="space-y-1">
          <div className="text-xs text-slate-500">
            After-game check · {summary.totalBotMoves} bot moves logged
          </div>
          <h3 className="text-sm font-semibold text-slate-900">
            What plan was KingCraft pursuing?
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            Commit to your read before seeing the honest confession log. Only your first guess per
            game counts toward plan recognition and calibration.
          </p>
        </div>

        <div className="space-y-2">
          {PLAN_OPTIONS.map((planId) => {
            const active = selectedGuess === planId;
            return (
              <button
                key={planId}
                type="button"
                onClick={() => setSelectedGuess(planId)}
                className={`w-full text-left p-3 rounded-md border transition-colors cursor-pointer ${
                  active
                    ? 'border-[#14532D] bg-emerald-50/40'
                    : 'border-slate-200 hover:bg-slate-50'
                }`}
              >
                <div className="text-xs font-semibold text-slate-900">
                  {PLAN_META[planId].label}
                </div>
                <div className="text-xs text-slate-600 mt-0.5 leading-relaxed">
                  {PLAN_META[planId].shortHint}
                </div>
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-slate-700">How sure are you?</div>
          <div className="grid grid-cols-3 gap-1.5">
            {CONFIDENCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedConfidence(opt.id)}
                className={`py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap cursor-pointer ${
                  selectedConfidence === opt.id
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button
            type="button"
            onClick={() => onSubmitPlanGuess(selectedGuess, selectedConfidence)}
            className="flex-1 py-2.5 px-4 text-xs font-medium text-white bg-[#14532D] rounded-md hover:bg-[#166534] transition-colors whitespace-nowrap cursor-pointer"
          >
            Submit Guess &amp; Reveal Confession
          </button>
          <button
            type="button"
            onClick={() => setRevealedWithoutGuess(true)}
            className="py-2.5 px-3 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
          >
            Skip
          </button>
        </div>

        {renderRecognitionSummary()}
      </div>
    );
  }

  // Step 2: Honest Confession Screen — reads strictly from `planLog` (Principle #4)
  return (
    <div className="p-4 space-y-4">
      {/* Guess Verdict & Dominant Plan */}
      <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-md space-y-2">
        {existingGuess ? (
          <div className="text-xs font-semibold text-slate-900">
            {existingGuess.correct
              ? `Correct read (${existingGuess.confidence} confidence)`
              : `Different plan (${existingGuess.confidence} confidence)`}
          </div>
        ) : (
          <div className="text-xs font-semibold text-slate-900">
            Honest plan confession
          </div>
        )}

        <div className="text-xs text-slate-700 leading-relaxed">
          {summary.dominantPlan ? (
            <>
              Dominant plan:{' '}
              <span className="font-semibold text-slate-900">
                {PLAN_META[summary.dominantPlan].label}
              </span>{' '}
              ({formatTargetLabel(summary.dominantTarget)}).{' '}
              {existingGuess && !existingGuess.correct && (
                <span>You guessed {PLAN_META[existingGuess.guessedPlan].label.toLowerCase()}. </span>
              )}
              The plan bonus altered{' '}
              <span className="font-mono font-semibold tabular-nums">
                {summary.changedChoiceMoves}
              </span>{' '}
              of{' '}
              <span className="font-mono font-semibold tabular-nums">
                {summary.totalBotMoves}
              </span>{' '}
              bot moves (max eval sacrifice{' '}
              <span className="font-mono tabular-nums">
                {formatSignedCp(summary.maxEvalGivenUpCp)}
              </span>{' '}
              / cap +{MAX_PLAN_EVAL_SACRIFICE_CP} cp).
            </>
          ) : (
            'No plan entries recorded.'
          )}
        </div>
      </div>

      {/* Plan Commitment Timeline */}
      <div className="space-y-1.5">
        <div className="text-xs font-semibold text-slate-900">Commitment timeline</div>
        <div className="space-y-1.5">
          {summary.segments.map((seg, idx) => (
            <div
              key={`${seg.plan}-${seg.startPly}-${idx}`}
              className="px-3 py-2 border border-slate-200 rounded-md bg-white text-xs flex flex-wrap items-baseline justify-between gap-2"
            >
              <div>
                <span className="font-medium text-slate-900">
                  {PLAN_META[seg.plan].label}
                </span>{' '}
                <span className="text-slate-500">
                  ({formatTargetLabel(seg.target)})
                </span>
                {seg.abandonedReason && (
                  <span className="text-amber-700 ml-2">
                    · Abandoned: {formatAbandonReason(seg.abandonedReason)}
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                Plies {seg.startPly}–{seg.endPly} · {seg.changedMoves}/{seg.botMoves} changed
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Move-by-Move Confession Table (Bot Moves Only) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-900">
            Bot move honesty log
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-md">
            <button
              type="button"
              onClick={() => setOnlyChanged(false)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                !onlyChanged ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              All ({planLog.length})
            </button>
            <button
              type="button"
              onClick={() => setOnlyChanged(true)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded whitespace-nowrap cursor-pointer ${
                onlyChanged ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Changed ({summary.changedChoiceMoves})
            </button>
          </div>
        </div>

        <div className="border border-slate-200 rounded-md overflow-hidden">
          <div className="max-h-[250px] overflow-y-auto">
            {visibleEntries.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">
                No bot moves had their choice changed by the plan bonus in this game—the raw
                engine choice already aligned with the plan.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-[11px] text-slate-600 sticky top-0">
                  <tr>
                    <th className="py-2 pl-3 pr-2 font-medium">Ply</th>
                    <th className="py-2 px-2 font-medium">Move</th>
                    <th className="py-2 px-2 font-medium">Plan · Target</th>
                    <th className="py-2 px-2 font-medium">Choice</th>
                    <th className="py-2 pl-2 pr-3 font-medium text-right">Eval given up</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-mono tabular-nums">
                  {visibleEntries.map((entry) => {
                    const currentPly = activeViewPly ?? totalPlies;
                    const isSelected = currentPly === entry.ply;
                    return (
                      <tr
                        key={entry.ply}
                        onClick={() => onSelectPly(entry.ply)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                        }`}
                      >
                        <td className="py-2 pl-3 pr-2 text-slate-500">{entry.ply}</td>
                        <td className="py-2 px-2 font-semibold text-slate-900">{entry.move}</td>
                        <td className="py-2 px-2 font-sans text-slate-700">
                          {entry.plan}
                          {entry.target ? ` · ${entry.target}` : ''}
                        </td>
                        <td className="py-2 px-2 font-sans text-slate-700">
                          {entry.planChangedChoice ? (
                            <span className="text-[#14532D] font-medium">
                              Changed (vs {entry.baselineMove})
                            </span>
                          ) : (
                            <span className="text-slate-500">Same as baseline</span>
                          )}
                        </td>
                        <td className="py-2 pl-2 pr-3 text-right text-slate-700">
                          {formatSignedCp(entry.evalGivenUp)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
        <p className="text-[11px] text-slate-500 leading-relaxed">
          Click any row to inspect that exact position on the board. Positive centipawns show raw
          eval given up for the plan (capped at +75 cp); negative values mean the plan bonus
          nudged a lower level onto a stronger move.
        </p>
      </div>

      {/* Companion Plan JSON Export */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-200">
        <button
          type="button"
          onClick={handleCopyJson}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
        >
          {copiedJson ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#14532D]" />
              Copied Plan JSON
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              Copy Plan JSON
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleDownloadJson}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          Download .plan.json
        </button>
      </div>

      {renderRecognitionSummary()}
    </div>
  );
};
