// Training loop: rated puzzles, mistake trainer with spaced repetition,
// repertoire drills, and progress aggregation. All local/offline.

import puzzlePackJson from '../../data/puzzles-v1.json';
import { GameReviewReport } from './gameReview';
import { SavedGameRecord } from './storage';
import { TutorProfile } from './tutorStore';

export type PuzzleTheme =
  | 'mate' | 'capture' | 'check' | 'promotion' | 'defense' | 'endgame' | 'opening' | 'tactic';

export interface Puzzle {
  id: string;
  fen: string;
  solutionSan: string[];
  rating: number;
  themes: PuzzleTheme[];
  source: string;
}

interface PuzzlePackFile {
  version: number;
  license: string;
  puzzles: Puzzle[];
}

const PUZZLE_PACK = puzzlePackJson as PuzzlePackFile;
export const PUZZLES: Puzzle[] = PUZZLE_PACK.puzzles;

export interface SrsEntry {
  id: string;
  kind: 'puzzle' | 'mistake' | 'repertoire';
  stageIndex: number; // 0..3 -> 1, 3, 7, 21 days
  nextDueIso: string;
  streak: number;
  passes: number;
  misses: number;
}

export interface MistakeCard {
  id: string;
  gameId: string;
  fen: string;
  playedSan: string;
  bestSan: string;
  solutionSan: string[];
  cpLoss: number;
  classification: string;
  createdIso: string;
}

export interface TrainingProfile {
  schemaVersion: 1;
  puzzleRating: number;
  puzzlesSolved: number;
  puzzlesFailed: number;
  themeStats: Record<string, { solved: number; failed: number }>;
  srs: SrsEntry[];
  mistakes: MistakeCard[];
  repertoire: Record<string, { fen: string; san: string; opening: string }>;
  activity: { dateIso: string; kind: string; correct: boolean }[];
}

const STORAGE_KEY = 'kingcraft_training_v1';
const INTERVALS_DAYS = [1, 3, 7, 21] as const;
const MS_PER_DAY = 86_400_000;

export function defaultTrainingProfile(): TrainingProfile {
  return {
    schemaVersion: 1,
    puzzleRating: 1000,
    puzzlesSolved: 0,
    puzzlesFailed: 0,
    themeStats: {},
    srs: [],
    mistakes: [],
    repertoire: {},
    activity: [],
  };
}

export function loadTrainingProfile(): TrainingProfile {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultTrainingProfile();
    const parsed = JSON.parse(raw);
    if (parsed && parsed.schemaVersion === 1) {
      return { ...defaultTrainingProfile(), ...parsed };
    }
  } catch {
    // corrupt storage -> fresh profile
  }
  return defaultTrainingProfile();
}

export function persistTrainingProfile(profile: TrainingProfile): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // quota: ignore
  }
}

export function eloUpdate(rating: number, opponentRating: number, score: 0 | 1, k = 32): number {
  const expected = 1 / (1 + Math.pow(10, (opponentRating - rating) / 400));
  return Math.round(rating + k * (score - expected));
}

export function recordPuzzleResult(
  profile: TrainingProfile,
  puzzle: Puzzle,
  solved: boolean
): TrainingProfile {
  const next: TrainingProfile = {
    ...profile,
    puzzleRating: eloUpdate(profile.puzzleRating, puzzle.rating, solved ? 1 : 0),
    puzzlesSolved: profile.puzzlesSolved + (solved ? 1 : 0),
    puzzlesFailed: profile.puzzlesFailed + (solved ? 0 : 1),
    themeStats: { ...profile.themeStats },
    activity: [
      ...profile.activity.slice(-499),
      { dateIso: new Date().toISOString(), kind: 'puzzle', correct: solved },
    ],
  };
  for (const theme of puzzle.themes) {
    const stat = next.themeStats[theme] ?? { solved: 0, failed: 0 };
    next.themeStats[theme] = {
      solved: stat.solved + (solved ? 1 : 0),
      failed: stat.failed + (solved ? 0 : 1),
    };
  }
  return scheduleSrs(next, puzzle.id, 'puzzle', solved);
}

export function scheduleSrs(
  profile: TrainingProfile,
  id: string,
  kind: SrsEntry['kind'],
  passed: boolean
): TrainingProfile {
  const existing = profile.srs.find((e) => e.id === id && e.kind === kind);
  const stageIndex = passed
    ? Math.min(3, (existing?.stageIndex ?? -1) + 1)
    : 0;
  const entry: SrsEntry = {
    id,
    kind,
    stageIndex,
    nextDueIso: new Date(Date.now() + INTERVALS_DAYS[stageIndex] * MS_PER_DAY).toISOString(),
    streak: passed ? (existing?.streak ?? 0) + 1 : 0,
    passes: (existing?.passes ?? 0) + (passed ? 1 : 0),
    misses: (existing?.misses ?? 0) + (passed ? 0 : 1),
  };
  return {
    ...profile,
    srs: [...profile.srs.filter((e) => !(e.id === id && e.kind === kind)), entry],
  };
}

export function dueSrs(profile: TrainingProfile, kind?: SrsEntry['kind']): SrsEntry[] {
  const now = Date.now();
  return profile.srs
    .filter((e) => (!kind || e.kind === kind) && Date.parse(e.nextDueIso) <= now)
    .sort((a, b) => Date.parse(a.nextDueIso) - Date.parse(b.nextDueIso));
}

/** Pick the next puzzle near the player's rating, preferring due reviews and weak themes. */
export function nextPuzzle(
  profile: TrainingProfile,
  theme?: PuzzleTheme,
  seed = Date.now()
): Puzzle | null {
  const due = dueSrs(profile, 'puzzle');
  if (due.length > 0 && !theme) {
    const found = PUZZLES.find((p) => p.id === due[0].id);
    if (found) return found;
  }
  const pool = theme ? PUZZLES.filter((p) => p.themes.includes(theme)) : PUZZLES;
  if (pool.length === 0) return null;
  const seen = new Set(profile.srs.filter((e) => e.kind === 'puzzle').map((e) => e.id));
  const fresh = pool.filter((p) => !seen.has(p.id));
  const candidates = (fresh.length > 0 ? fresh : pool)
    .slice()
    .sort(
      (a, b) =>
        Math.abs(a.rating - profile.puzzleRating) - Math.abs(b.rating - profile.puzzleRating)
    )
    .slice(0, 12);
  return candidates[Math.abs(seed) % candidates.length] ?? null;
}

/** Extract mistake cards from a game review: player blunders/mistakes become drills. */
export function extractMistakes(
  gameId: string,
  playerColor: 'w' | 'b',
  report: GameReviewReport,
  fenAtPly: (ply: number) => string | null
): MistakeCard[] {
  const cards: MistakeCard[] = [];
  for (const tp of report.turningPoints) {
    if (tp.side !== playerColor) continue;
    if (tp.classification !== 'blunder' && tp.classification !== 'mistake') continue;
    const fen = fenAtPly(tp.ply);
    if (!fen) continue;
    cards.push({
      id: `${gameId}-ply${tp.ply}`,
      gameId,
      fen,
      playedSan: tp.playedSan,
      bestSan: tp.bestSan,
      solutionSan: [tp.bestSan],
      cpLoss: tp.cpLoss,
      classification: tp.classification,
      createdIso: new Date().toISOString(),
    });
  }
  return cards;
}

export function addMistakes(profile: TrainingProfile, cards: MistakeCard[]): TrainingProfile {
  const known = new Set(profile.mistakes.map((m) => m.id));
  const fresh = cards.filter((c) => !known.has(c.id));
  if (fresh.length === 0) return profile;
  let next: TrainingProfile = { ...profile, mistakes: [...fresh, ...profile.mistakes].slice(0, 300) };
  for (const card of fresh) {
    // New mistakes are due immediately.
    next = {
      ...next,
      srs: [
        ...next.srs,
        {
          id: card.id,
          kind: 'mistake' as const,
          stageIndex: 0,
          nextDueIso: new Date().toISOString(),
          streak: 0,
          passes: 0,
          misses: 0,
        },
      ],
    };
  }
  return next;
}

export interface RepertoireEntry {
  fen: string;
  san: string;
  opening: string;
}

/** Save a repertoire move and make it due for drilling immediately. */
export function addRepertoireMove(
  profile: TrainingProfile,
  fen: string,
  san: string,
  opening: string
): TrainingProfile {
  const already = profile.repertoire[fen]?.san === san;
  const next: TrainingProfile = {
    ...profile,
    repertoire: { ...profile.repertoire, [fen]: { fen, san, opening } },
  };
  if (already && profile.srs.some((e) => e.kind === 'repertoire' && e.id === fen)) {
    return next;
  }
  return {
    ...next,
    srs: [
      ...next.srs.filter((e) => !(e.kind === 'repertoire' && e.id === fen)),
      {
        id: fen,
        kind: 'repertoire' as const,
        stageIndex: 0,
        nextDueIso: new Date().toISOString(),
        streak: 0,
        passes: 0,
        misses: 0,
      },
    ],
  };
}

export function removeRepertoireMove(profile: TrainingProfile, fen: string): TrainingProfile {
  const repertoire = { ...profile.repertoire };
  delete repertoire[fen];
  return {
    ...profile,
    repertoire,
    srs: profile.srs.filter((e) => !(e.kind === 'repertoire' && e.id === fen)),
  };
}

/**
 * Drill queue: repertoire positions that are due now (never drilled counts as
 * due), most overdue first. Positions saved before drills existed have no SRS
 * entry and surface here automatically.
 */
export function repertoireDrillQueue(profile: TrainingProfile): RepertoireEntry[] {
  const now = Date.now();
  return Object.values(profile.repertoire)
    .map((entry) => {
      const srs = profile.srs.find((e) => e.kind === 'repertoire' && e.id === entry.fen);
      return { entry, dueMs: srs ? Date.parse(srs.nextDueIso) : 0 };
    })
    .filter(({ dueMs }) => dueMs <= now)
    .sort((a, b) => a.dueMs - b.dueMs)
    .map(({ entry }) => entry);
}

export function repertoireNextDueIso(profile: TrainingProfile, fen: string): string | null {
  return (
    profile.srs.find((e) => e.kind === 'repertoire' && e.id === fen)?.nextDueIso ?? null
  );
}

/** Record a drill result: 1/3/7/21-day SRS cycle, miss resets to tomorrow. */
export function recordRepertoireResult(
  profile: TrainingProfile,
  fen: string,
  correct: boolean
): TrainingProfile {
  const withActivity: TrainingProfile = {
    ...profile,
    activity: [
      ...profile.activity.slice(-499),
      { dateIso: new Date().toISOString(), kind: 'repertoire', correct },
    ],
  };
  return scheduleSrs(withActivity, fen, 'repertoire', correct);
}

export interface ProgressSummary {
  gamesPlayed: number;
  wins: number;
  draws: number;
  losses: number;
  avgAccuracy: number | null;
  accuracyTrend: { dateIso: string; accuracy: number }[];
  puzzleRating: number;
  puzzlesSolved: number;
  puzzlesFailed: number;
  weakestThemes: { theme: string; solveRate: number; attempts: number }[];
  lessonsMastered: number;
  lessonsDue: number;
  mistakesDue: number;
  calibration: { level: string; accuracy: number; count: number }[];
  estimatedRating: number | null;
}

export function summarizeProgress(
  games: SavedGameRecord[],
  tutor: TutorProfile,
  training: TrainingProfile,
  accuracyByGame: Record<string, number>
): ProgressSummary {
  let wins = 0, draws = 0, losses = 0;
  for (const g of games) {
    if (g.result === '1/2-1/2') draws++;
    else if ((g.result === '1-0') === (g.playerColor === 'w')) wins++;
    else losses++;
  }
  const trend = games
    .filter((g) => accuracyByGame[g.id] !== undefined)
    .map((g) => ({ dateIso: g.playedAt, accuracy: accuracyByGame[g.id] }))
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const avgAccuracy =
    trend.length > 0 ? trend.reduce((s, t) => s + t.accuracy, 0) / trend.length : null;
  const weakestThemes = Object.entries(training.themeStats)
    .map(([theme, s]) => ({
      theme,
      attempts: s.solved + s.failed,
      solveRate: s.solved + s.failed > 0 ? s.solved / (s.solved + s.failed) : 1,
    }))
    .filter((t) => t.attempts >= 3)
    .sort((a, b) => a.solveRate - b.solveRate)
    .slice(0, 5);
  const now = Date.now();
  const calibration = (['low', 'medium', 'high'] as const).map((level) => {
    const records = tutor.confidenceLog.filter((r) => r.firstAttempt && r.rating === level);
    return {
      level,
      count: records.length,
      accuracy:
        records.length > 0
          ? records.filter((r) => r.correct).length / records.length
          : 0,
    };
  });
  // Rating estimate: puzzle rating blended with accuracy-implied strength.
  const estimatedRating =
    avgAccuracy !== null
      ? Math.round(0.6 * training.puzzleRating + 0.4 * (400 + avgAccuracy * 18))
      : training.puzzlesSolved + training.puzzlesFailed >= 10
        ? training.puzzleRating
        : null;
  return {
    gamesPlayed: games.length,
    wins,
    draws,
    losses,
    avgAccuracy,
    accuracyTrend: trend,
    puzzleRating: training.puzzleRating,
    puzzlesSolved: training.puzzlesSolved,
    puzzlesFailed: training.puzzlesFailed,
    weakestThemes,
    lessonsMastered: tutor.reviews.filter((r) => r.stageIndex >= 3).length,
    lessonsDue: tutor.reviews.filter((r) => Date.parse(r.nextDueIso) <= now).length,
    mistakesDue: dueSrs(training, 'mistake').length,
    calibration,
    estimatedRating,
  };
}
