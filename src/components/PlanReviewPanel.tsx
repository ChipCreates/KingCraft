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
    <div className="pt-4 border-t border-[#2B3B59] space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-xs font-semibold text-[#F2F5FA]">
          Plan recognition &amp; live-game calibration
        </h4>
        <span className="text-[11px] text-[#B4C0D4] tabular-nums">
          First attempts only
          {liveCalibration.ignoredRetryCount > 0
            ? ` · ${liveCalibration.ignoredRetryCount} retries excluded`
            : ''}
        </span>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <div className="p-2.5 bg-[#080D18] border border-[#2B3B59] rounded-md">
          <div className="text-[11px] text-[#B4C0D4]">Plan recognition</div>
          <div className="text-xs font-semibold font-mono text-[#E5B84B] tabular-nums mt-0.5">
            {recognitionStats.overallPct === null
              ? 'No guesses yet'
              : `${recognitionStats.overallPct}% (${recognitionStats.correctFirstGuesses}/${recognitionStats.totalFirstGuesses})`}
          </div>
        </div>
        <div className="p-2.5 bg-[#080D18] border border-[#2B3B59] rounded-md">
          <div className="text-[11px] text-[#B4C0D4]">Recent trend (last 5)</div>
          <div className="text-xs font-semibold font-mono text-[#F2F5FA] tabular-nums mt-0.5">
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
            ['Med', liveCalibration.medium],
            ['High', liveCalibration.high],
          ] as const
        ).map(([label, bucket]) => (
          <div
            key={label}
            className="p-2 border border-[#2B3B59] rounded-md bg-[#17243D] space-y-0.5"
          >
            <div className="text-[11px] text-[#B4C0D4]">{label} conf.</div>
            <div className="font-mono font-semibold text-[#F2F5FA] tabular-nums">
              {bucket.accuracyPct === null ? '—' : `${bucket.accuracyPct}%`}
            </div>
            <div className="text-[10px] text-[#B4C0D4] font-mono tabular-nums">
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
        <div className="p-3.5 bg-[#17243D] border border-[#2B3B59] rounded-md space-y-2">
          <h3 className="text-xs font-semibold text-[#E5B84B]">
            Opponent plan hidden during play
          </h3>
          <p className="text-xs text-[#B4C0D4] leading-relaxed">
            KingCraft commits to one of three concrete plans—claiming an open file, attacking your
            king, or pushing a passed pawn—holding it for at least 8 plies unless a major
            material loss or target change forces an abandon.
          </p>
          <p className="text-xs text-[#B4C0D4] leading-relaxed">
            Finish or resign the game to guess what KingCraft was aiming for, rate your
            confidence, and inspect the honest move-by-move confession log (
            <span className="font-mono text-[#F2F5FA] tabular-nums">{planLog.length}</span> bot
            moves recorded so far).
          </p>
        </div>

        {renderRecognitionSummary()}
      </div>
    );
  }

  // Finished game with zero bot moves
  if (planLog.length === 0) {
    return (
      <div className="p-4 space-y-4">
        <div className="p-3.5 bg-[#17243D] border border-[#2B3B59] rounded-md text-xs text-[#B4C0D4] leading-relaxed">
          No opponent moves were played in this game, so no plan confession log was recorded.
          Play at least one move against KingCraft to review its plan.
        </div>
        {renderRecognitionSummary()}
      </div>
    );
  }

  // Step 1: Ask the player to guess BEFORE revealing the opponent's plan
  if (!isRevealed) {
    return (
      <div className="p-4 space-y-4">
        <div className="space-y-1">
          <div className="text-[11px] font-mono text-[#E5B84B] tabular-nums">
            After-game check · {summary.totalBotMoves} bot moves logged
          </div>
          <h3 className="text-sm font-semibold text-[#F2F5FA]">
            What plan was KingCraft pursuing?
          </h3>
          <p className="text-xs text-[#B4C0D4] leading-relaxed">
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
                    ? 'border-[#E5B84B] bg-[#17243D]'
                    : 'border-[#2B3B59] bg-[#080D18] hover:bg-[#17243D]'
                }`}
              >
                <div className={`text-xs font-semibold ${active ? 'text-[#E5B84B]' : 'text-[#F2F5FA]'}`}>
                  {PLAN_META[planId].label}
                </div>
                <div className="text-xs text-[#B4C0D4] mt-0.5 leading-relaxed">
                  {PLAN_META[planId].shortHint}
                </div>
              </button>
            );
          })}
        </div>

        <div className="space-y-1.5">
          <div className="text-xs font-medium text-[#B4C0D4]">How sure are you?</div>
          <div className="grid grid-cols-3 gap-1.5">
            {CONFIDENCE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setSelectedConfidence(opt.id)}
                className={`py-2 text-xs font-semibold rounded border transition-colors whitespace-nowrap cursor-pointer ${
                  selectedConfidence === opt.id
                    ? 'bg-[#E5B84B] text-[#1E1404] border-[#9C6D16]'
                    : 'bg-[#17243D] text-[#B4C0D4] border-[#2B3B59] hover:text-[#F2F5FA]'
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
            className="flex-1 py-2.5 px-3 text-xs font-semibold text-[#1E1404] bg-[#E5B84B] border border-[#9C6D16] rounded hover:bg-[#EFC663] transition-colors whitespace-nowrap cursor-pointer"
          >
            Submit Guess &amp; Reveal
          </button>
          <button
            type="button"
            onClick={() => setRevealedWithoutGuess(true)}
            className="py-2.5 px-3 text-xs font-medium text-[#B4C0D4] hover:text-[#F2F5FA] border border-[#2B3B59] bg-[#17243D] rounded hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
          >
            Skip
          </button>
        </div>

        {renderRecognitionSummary()}
      </div>
    );
  }

  // Step 2: Honest Confession Screen
  return (
    <div className="p-4 space-y-4">
      {/* Guess Verdict & Dominant Plan */}
      <div className="p-3.5 bg-[#17243D] border border-[#2B3B59] rounded-md space-y-2">
        {existingGuess ? (
          <div
            className={`text-xs font-semibold ${
              existingGuess.correct ? 'text-[#8BC38A]' : 'text-[#E5B84B]'
            }`}
          >
            {existingGuess.correct
              ? `Correct read (${existingGuess.confidence} confidence)`
              : `Different plan (${existingGuess.confidence} confidence)`}
          </div>
        ) : (
          <div className="text-xs font-semibold text-[#E5B84B]">
            Honest plan confession
          </div>
        )}

        <div className="text-xs text-[#B4C0D4] leading-relaxed">
          {summary.dominantPlan ? (
            <>
              Dominant plan:{' '}
              <span className="font-semibold text-[#F2F5FA]">
                {PLAN_META[summary.dominantPlan].label}
              </span>{' '}
              ({formatTargetLabel(summary.dominantTarget)}).{' '}
              {existingGuess && !existingGuess.correct && (
                <span>You guessed {PLAN_META[existingGuess.guessedPlan].label.toLowerCase()}. </span>
              )}
              The plan bonus altered{' '}
              <span className="font-mono font-semibold text-[#F2F5FA] tabular-nums">
                {summary.changedChoiceMoves}
              </span>{' '}
              of{' '}
              <span className="font-mono font-semibold text-[#F2F5FA] tabular-nums">
                {summary.totalBotMoves}
              </span>{' '}
              bot moves (max eval sacrifice{' '}
              <span className="font-mono text-[#E5B84B] tabular-nums">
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
        <div className="text-xs font-semibold text-[#F2F5FA]">Commitment timeline</div>
        <div className="space-y-1.5">
          {summary.segments.map((seg, idx) => (
            <div
              key={`${seg.plan}-${seg.startPly}-${idx}`}
              className="px-3 py-2 border border-[#2B3B59] rounded-md bg-[#080D18] text-xs flex flex-wrap items-baseline justify-between gap-2"
            >
              <div>
                <span className="font-medium text-[#F2F5FA]">
                  {PLAN_META[seg.plan].label}
                </span>{' '}
                <span className="text-[#B4C0D4]">
                  ({formatTargetLabel(seg.target)})
                </span>
                {seg.abandonedReason && (
                  <span className="text-[#E5B84B] ml-2">
                    · Abandoned: {formatAbandonReason(seg.abandonedReason)}
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-[#B4C0D4] tabular-nums">
                Plies {seg.startPly}–{seg.endPly} · {seg.changedMoves}/{seg.botMoves} changed
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Move-by-Move Confession Table (Bot Moves Only) */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-[#F2F5FA]">
            Bot move honesty log
          </div>
          <div className="flex items-center gap-1 p-0.5 bg-[#080D18] border border-[#2B3B59] rounded">
            <button
              type="button"
              onClick={() => setOnlyChanged(false)}
              className={`px-2 py-1 text-[11px] font-semibold rounded-sm whitespace-nowrap cursor-pointer ${
                !onlyChanged ? 'bg-[#E5B84B] text-[#1E1404]' : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
              }`}
            >
              All ({planLog.length})
            </button>
            <button
              type="button"
              onClick={() => setOnlyChanged(true)}
              className={`px-2 py-1 text-[11px] font-semibold rounded-sm whitespace-nowrap cursor-pointer ${
                onlyChanged ? 'bg-[#E5B84B] text-[#1E1404]' : 'text-[#B4C0D4] hover:text-[#F2F5FA]'
              }`}
            >
              Changed ({summary.changedChoiceMoves})
            </button>
          </div>
        </div>

        <div className="border border-[#2B3B59] rounded-md overflow-hidden bg-[#080D18]">
          <div className="max-h-[240px] overflow-y-auto">
            {visibleEntries.length === 0 ? (
              <div className="p-4 text-xs text-[#B4C0D4] text-center">
                No bot moves had their choice changed by the plan bonus in this game—the raw
                engine choice already aligned with the plan.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-[#17243D] border-b border-[#2B3B59] text-[11px] text-[#B4C0D4] sticky top-0">
                  <tr>
                    <th className="py-2 pl-2.5 pr-1.5 font-medium">Ply</th>
                    <th className="py-2 px-1.5 font-medium">Move</th>
                    <th className="py-2 px-1.5 font-medium">Plan</th>
                    <th className="py-2 px-1.5 font-medium">Choice</th>
                    <th className="py-2 pl-1.5 pr-2.5 font-medium text-right">Δ Eval</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2B3B59]/50 font-mono tabular-nums">
                  {visibleEntries.map((entry) => {
                    const currentPly = activeViewPly ?? totalPlies;
                    const isSelected = currentPly === entry.ply;
                    return (
                      <tr
                        key={entry.ply}
                        onClick={() => onSelectPly(entry.ply)}
                        className={`cursor-pointer transition-colors ${
                          isSelected ? 'bg-[#1E2E4D]' : 'hover:bg-[#17243D]'
                        }`}
                      >
                        <td className="py-2 pl-2.5 pr-1.5 text-[#647696]">{entry.ply}</td>
                        <td className="py-2 px-1.5 font-semibold text-[#F2F5FA]">{entry.move}</td>
                        <td className="py-2 px-1.5 font-sans text-[#B4C0D4] text-[11px]">
                          {entry.plan}
                          {entry.target ? ` · ${entry.target}` : ''}
                        </td>
                        <td className="py-2 px-1.5 font-sans text-[11px]">
                          {entry.planChangedChoice ? (
                            <span className="text-[#E5B84B] font-medium">
                              vs {entry.baselineMove}
                            </span>
                          ) : (
                            <span className="text-[#647696]">Same</span>
                          )}
                        </td>
                        <td className="py-2 pl-1.5 pr-2.5 text-right text-[#F2F5FA]">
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
        <p className="text-[11px] text-[#B4C0D4] leading-relaxed">
          Click any row to inspect that exact position on the board. Positive centipawns show raw
          eval given up for the plan (capped at +75 cp).
        </p>
      </div>

      {/* Companion Plan JSON Export */}
      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-[#2B3B59]">
        <button
          type="button"
          onClick={handleCopyJson}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
        >
          {copiedJson ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#8BC38A]" />
              Copied Plan JSON
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5 text-[#B4C0D4]" />
              Copy Plan JSON
            </>
          )}
        </button>
        <button
          type="button"
          onClick={handleDownloadJson}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-[#F2F5FA] bg-[#17243D] border border-[#2B3B59] rounded hover:bg-[#1E2E4D] whitespace-nowrap cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#B4C0D4]" />
          Download .plan.json
        </button>
      </div>

      {renderRecognitionSummary()}
    </div>
  );
};
